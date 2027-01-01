import { OrbitControls } from '@react-three/drei';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { Color, MathUtils, type DirectionalLight } from 'three';
import { useShallow } from 'zustand/react/shallow';
import { BlockType, type GridCell } from '../types';
import { VillageMeshes } from './VillageMeshes';
import { PlacementPreview } from './PlacementPreview';
import { SkyDome } from './SkyDome';
import { roundWearMap, wearMap } from '../render/grass';
import { Terrain } from './Terrain';
import { Water } from './Water';
import { riverCells, waterLevelAt } from '../render/river';
import { Trees } from './Trees';
import { WalkControls } from './WalkControls';
import { CameraFloor } from './CameraFloor';
import { MotionClock } from './MotionClock';
import { GestureTracker, type GestureState } from './GestureTracker';
import { QualityGovernor } from './QualityGovernor';
import { QUALITY_LEVELS } from '../render/qualityBudget';
import { isTouchOnly } from '../utils/device';
import { GridLines } from './GridLines';
import { CameraBridge, ScreenshotBridge } from './SceneBridges';
import { createBoxWorld } from '../walk/walkWorld';
import { treeTrunkBoxes } from '../walk/treeColliders';
import { Bloom, EffectComposer, Noise, ToneMapping, Vignette } from '@react-three/postprocessing';
import { ColorGrade } from './ColorGrade';
import { Brush } from './Brush';
import { Ink } from './Ink';
import { PaperGrain } from './PaperGrain';
import { ToneMappingMode } from 'postprocessing';
import { useControlStore, type ControlState } from '../store/controlStore';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentType } from 'react';
import { useUiStore } from '../store/uiStore';
import { GRID_HEIGHT, initialCameraScale, sceneScale, shadowCameraHalfSize } from '../config/gridConfig';
import { raycastTown, raycastVoxels, targetColumn } from '../utils/voxelRaycast';
import { createGround, raycastGround } from '../render/ground';
import { groundHeight, scatterTrees, scatterUndergrowth } from '../render/landscape';
import { isFlatRelief, reliefBound, reliefFor } from '../render/relief';
import { requestShadowUpdate } from '../render/shadowRefresh';
import { roundStreetLightMap, streetLightMap, updateStreetLight } from '../render/streetLight';
import { paintLight } from '../render/paint/paintLight';
import { paintUniforms } from '../render/paint/toneGlsl';
import type { TerrainShape } from '../terrainShape';
import { roundTown } from '../town';
import { roundWorld } from '../walk/roundWorld';

// Chargé seulement quand le moniteur est activé (Debug) : hors du bundle initial.
const Perf = lazy(() => import('r3f-perf').then((module) => ({ default: module.Perf })));

/** Étalonnage appliqué après le tone mapping AgX (voir ColorGrade). */
const GRADE_CONTRAST = 1.22;
const GRADE_SATURATION = 1.16;
/** Style peint : l'occlusion, grise, salit les lavis — elle ne fait plus qu'ancrer les volumes. */
const PAINTED_AO = 0.4;
/** Les tons du style peint sont déjà choisis : l'étalonnage les pousse moins. */
const PAINTED_GRADE = { contrast: 1.16, saturation: 0.98 };
/** Une peinture n'a ni objectif ni halo : bloom et vignette réduits. */
const PAINTED_BLOOM = 0.6;
const PAINTED_VIGNETTE = 0.5;
/** La nuit peinte a déjà ses bleus (paintLight.ts) : la vision nocturne les grisait. */
const PAINTED_NIGHT = 0.3;
const PAPER_STRENGTH = 0.13;
/** Pierre éclairée qui renvoie sa lumière dans les rues (skyLightColors). */
const STONE_BOUNCE = '#c9b594';

// Vue assez basse pour montrer l'horizon et le ciel dès l'arrivée.
const BASE_CAMERA_POSITION: [number, number, number] = [11, 8, 15];

/**
 * Position initiale de la caméra. Le FOV (45°) est vertical : sur un écran
 * en portrait le champ horizontal se resserre et coupe le village, on
 * recule donc la caméra en proportion (plafonné).
 */
function initialCameraPosition(gridSize: number): [number, number, number] {
  const aspect = window.innerWidth / window.innerHeight;
  // Plafonné pour rester en deçà du début du brouillard par défaut.
  const factor = aspect < 1 ? Math.min(1.4, 1 / aspect) : 1;
  const scale = initialCameraScale(gridSize);
  return BASE_CAMERA_POSITION.map((v) => v * factor * scale) as [number, number, number];
}

/** Au-delà de ce déplacement (px) entre pointerdown et pointerup, c'est un drag caméra, pas un clic. */
const CLICK_MAX_DRAG_PX = 5;

/**
 * Côté de la surface de clic invisible. Bien plus grande que la grille : un
 * rayon qui touche un bâtiment (voir raycastVoxels) doit aussi rencontrer le
 * plan, même quand il passe au ras d'une tour en bord de grille.
 */
const CLICK_PLANE_SIZE = 1000;

/**
 * Lumière du ciel (hémisphérique) : le dessus des volumes prend la teinte du
 * ciel, le dessous celle du sol éclairé — des ombres bleutées et des débords
 * de toit réchauffés par le rebond, là où une ambiante uniforme aplatit tout.
 * Dans une rue, ce rebond vient surtout des murs et des pavés, pas de l'herbe :
 * une part de pierre claire l'empêche de verdir et réchauffe l'ombre.
 */
function skyLightColors(ambientColor: string, skyTopColor: string, groundColor: string, sunColor: string) {
  const sky = new Color(ambientColor).lerp(new Color(skyTopColor), 0.3);
  const bounce = new Color(groundColor)
    .lerp(new Color(STONE_BOUNCE), 0.4)
    .multiply(new Color(sunColor))
    .multiplyScalar(0.55);
  return { sky, bounce };
}

/** 1 quand le zénith est noir, 0 le jour : même seuil que les étoiles (SkyDome). */
function nightAmount(skyTopColor: string): number {
  const { r, g, b } = new Color(skyTopColor);
  return 1 - MathUtils.smoothstep(0.2126 * r + 0.7152 * g + 0.0722 * b, 0.015, 0.09);
}

/** Exposition du tone mapping : réglage impératif du renderer → frame à demander. */
function Exposure({ value }: { value: number }) {
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    // Le renderer est un objet impératif de three, pas un état React : son
    // exposition ne peut être réglée que par affectation.
    // eslint-disable-next-line react-hooks/immutability
    gl.toneMappingExposure = value;
    invalidate();
  }, [gl, value, invalidate]);
  return null;
}

/** Clé numérique d'une case (côté ≤ 64 sur chaque axe). */
const voxelKey = (x: number, y: number, z: number) => x + 64 * (y + 64 * z);

interface VoxelSceneProps {
  cells: GridCell[];
  gridWidth: number;
  gridDepth: number;
  /** Ville ronde : nombre d'anneaux (`gridWidth` : son diamètre) ; 0 : ville carrée. */
  rings: number;
  selectedHeight: number;
  onAddBlock: (x: number, y: number, z: number) => void;
  onRemoveColumn: (x: number, z: number) => void;
  /** Relève (`delta` > 0) ou creuse (`delta` < 0) le terrain à la case (x, z). */
  onSculpt: (x: number, z: number, delta: number) => void;
  /** Forme du terrain du village : graine des ondulations et modelage (terrainShape.ts). */
  terrain: TerrainShape;
  onPreviewMove: (x: number, z: number) => void;
  onPreviewLeave: () => void;
  previewCell: { x: number; z: number } | null;
  toWorldPosition: (x: number, y: number, z: number) => [number, number, number];
  getNextPlacementY: (x: number, z: number, minimumY: number) => number | null;
  /** Y du bloc que la démolition retirerait dans la colonne (null si vide). */
  getRemovalY: (x: number, z: number) => number | null;
}

const selectLighting = (state: ControlState) => ({
  ambientIntensity: state.ambientIntensity,
  ambientColor: state.ambientColor,
  directionalIntensity: state.directionalIntensity,
  directionalColor: state.directionalColor,
  directionalPosition: state.directionalPosition,
  shadowMapSize: state.shadowMapSize,
  shadowRadius: state.shadowRadius,
  shadowBias: state.shadowBias,
});

const selectSkyFog = (state: ControlState) => ({
  skyTopColor: state.skyTopColor,
  skyHorizonColor: state.skyHorizonColor,
  fogColor: state.fogColor,
  fogNear: state.fogNear,
  fogFar: state.fogFar,
  groundColor: state.groundColor,
  groundRoughness: state.groundRoughness,
  terrainRelief: state.terrainRelief,
});

const selectCamera = (state: ControlState) => ({
  dampingFactor: state.dampingFactor,
  maxPolarAngle: state.maxPolarAngle,
  minDistance: state.minDistance,
  maxDistance: state.maxDistance,
});

const selectPostFx = (state: ControlState) => ({
  renderStyle: state.renderStyle,
  animated: state.animated,
  aoEnabled: state.aoEnabled,
  aoIntensity: state.aoIntensity,
  aoRadius: state.aoRadius,
  bloomEnabled: state.bloomEnabled,
  bloomLuminanceThreshold: state.bloomLuminanceThreshold,
  bloomLuminanceSmoothing: state.bloomLuminanceSmoothing,
  bloomHeight: state.bloomHeight,
  noiseOpacity: state.noiseOpacity,
  exposure: state.exposure,
  vignetteOffset: state.vignetteOffset,
  vignetteDarkness: state.vignetteDarkness,
});

export function VoxelScene({
  cells,
  gridWidth,
  gridDepth,
  rings,
  selectedHeight,
  onAddBlock,
  onRemoveColumn,
  onSculpt,
  terrain,
  onPreviewMove,
  onPreviewLeave,
  previewCell,
  toWorldPosition,
  getNextPlacementY,
  getRemovalY,
}: VoxelSceneProps) {
  const toolMode = useUiStore((state) => state.toolMode);
  const walking = useUiStore((state) => state.viewMode === 'walk');
  // Calculée une seule fois : R3F réapplique les options caméra si elles changent.
  const gridSize = Math.max(gridWidth, gridDepth);
  const town = roundTown(rings);
  const [cameraPosition] = useState(() => initialCameraPosition(gridSize));
  // Distances caméra/brouillard étirées pour les grandes grilles (voir gridConfig).
  const scale = sceneScale(gridSize);
  const shadowHalf = shadowCameraHalfSize(gridSize);
  const sunRef = useRef<DirectionalLight>(null);

  // Les bornes de la caméra d'ombre sont posées via props : il faut
  // recalculer sa projection nous-mêmes quand elles changent.
  useEffect(() => {
    sunRef.current?.shadow.camera.updateProjectionMatrix();
  }, [shadowHalf]);
  // Sans dépendances, exprès : lumière, arbres ou relief, tout changement de la
  // scène passe par un rendu d'ici — jamais les mouvements de la caméra.
  useLayoutEffect(requestShadowUpdate);
  // Budget d'image (qualityBudget.ts) : un téléphone part un cran plus bas, puis on mesure.
  const [startLevel] = useState(() => (isTouchOnly() ? 1 : 0));
  const [qualityLevel, setQualityLevel] = useState(startLevel);
  const quality = QUALITY_LEVELS[qualityLevel];
  const showPerfMonitor = useControlStore((state) => state.showPerfMonitor);
  const {
    ambientIntensity,
    ambientColor,
    directionalIntensity,
    directionalColor,
    directionalPosition,
    shadowMapSize,
    shadowRadius,
    shadowBias,
  } = useControlStore(useShallow(selectLighting));
  const { skyTopColor, skyHorizonColor, fogColor, fogNear, fogFar, groundColor, groundRoughness, terrainRelief } =
    useControlStore(useShallow(selectSkyFog));
  const { dampingFactor, maxPolarAngle, minDistance, maxDistance } = useControlStore(useShallow(selectCamera));
  const {
    renderStyle,
    animated,
    aoEnabled,
    aoIntensity,
    aoRadius,
    bloomEnabled,
    bloomLuminanceThreshold,
    bloomLuminanceSmoothing,
    bloomHeight,
    noiseOpacity,
    exposure,
    vignetteOffset,
    vignetteDarkness,
  } = useControlStore(useShallow(selectPostFx));

  const skyLight = useMemo(
    () => skyLightColors(ambientColor, skyTopColor, groundColor, directionalColor),
    [ambientColor, skyTopColor, groundColor, directionalColor],
  );
  const painted = renderStyle === 'painted';
  const inked = painted && quality.ink;
  const brushed = painted && quality.brush;
  useLayoutEffect(() => {
    const { sun, shade } = paintLight({
      ambientIntensity,
      ambientColor,
      directionalIntensity,
      directionalColor,
      directionalPosition,
    });
    paintUniforms.uPaintSun.value.copy(sun);
    paintUniforms.uPaintShade.value.copy(shade);
  }, [ambientIntensity, ambientColor, directionalIntensity, directionalColor, directionalPosition]);
  // Paysage : sans colline partout où la caméra peut orbiter, visible jusqu'au bout du brouillard.
  const flatRadius = maxDistance * scale + 4;
  const landscapeReach = Math.max(fogFar * scale, flatRadius + 20);
  // Relief sous le village, et niveau de chaque bâtiment posé dessus (ground.ts).
  const relief = useMemo(
    () => reliefFor(gridSize, terrainRelief, terrain, rings),
    [gridSize, terrainRelief, terrain, rings],
  );
  // Relief du village affiché : le village se construit dans un worker, le sol
  // et les arbres attendent sa livraison pour changer avec lui (sinon, à la
  // génération, le nouveau terrain s'affichait sous l'ancien village).
  const [shownRelief, setShownRelief] = useState(relief);
  const ground = useMemo(
    () => createGround(cells, toWorldPosition, relief, town),
    [cells, toWorldPosition, relief, town],
  );
  const wear = useMemo(() => {
    const built = new Set(cells.filter(({ y }) => y === 0).map(({ x, z }) => `${x},${z}`));
    const builtAt = (x: number, z: number) => built.has(`${x},${z}`);
    const wet = riverCells(relief.river, gridWidth, gridDepth, town);
    return town ? roundWearMap(builtAt, town, wet) : wearMap(builtAt, gridWidth, gridDepth, wet);
  }, [cells, gridWidth, gridDepth, town, relief]);
  const streetLight = useMemo(() => {
    const footprint = cells.filter(({ y }) => y === 0);
    const built = new Set(footprint.map(({ x, z }) => `${x},${z}`));
    const windows = footprint
      .filter(({ type }) => type === BlockType.WallWithWindow)
      .map(({ x, z }) => {
        const [worldX, , worldZ] = toWorldPosition(x, 0, z);
        return { x, z, lift: ground.baseAt(x, z) - ground.heightAt(worldX, worldZ) };
      });
    const builtAt = (x: number, z: number) => built.has(`${x},${z}`);
    return town ? roundStreetLightMap(builtAt, windows, town) : streetLightMap(builtAt, windows, gridWidth, gridDepth);
  }, [cells, ground, toWorldPosition, gridWidth, gridDepth, town]);
  useLayoutEffect(() => updateStreetLight(streetLight), [streetLight]);
  const landAt = useMemo(
    () => (x: number, z: number) => groundHeight(x, z, flatRadius, shownRelief),
    [flatRadius, shownRelief],
  );
  const waterAt = useMemo(() => (x: number, z: number) => waterLevelAt(shownRelief.river, x, z), [shownRelief]);
  const cameraFloor = useMemo(() => (x: number, z: number) => Math.max(landAt(x, z), waterAt(x, z)), [landAt, waterAt]);
  // Monde de collision du promeneur : les volumes livrés par le worker avec
  // le village affiché (walk/cellColliders.ts). Le worker ne les construit
  // qu'en mode Explorer : en entrant en promenade, on attend cette livraison.
  const [colliders, setColliders] = useState<Float32Array | null>(null);
  // Troncs d'arbres et rochers : les mêmes que Trees (semis déterministes).
  const trunks = useMemo(
    () =>
      walking
        ? treeTrunkBoxes([
            ...scatterTrees(Math.max(gridWidth, gridDepth), flatRadius, landscapeReach, shownRelief),
            ...scatterUndergrowth(Math.max(gridWidth, gridDepth), flatRadius, shownRelief),
          ])
        : [],
    [walking, gridWidth, gridDepth, flatRadius, landscapeReach, shownRelief],
  );
  const walkWorld = useMemo(() => {
    if (!walking || !colliders) return null;
    const boxes = new Float32Array(colliders.length + trunks.length);
    boxes.set(colliders);
    boxes.set(trunks, colliders.length);
    const world = createBoxWorld(boxes, landAt, flatRadius, waterAt);
    return town ? roundWorld(world, town) : world;
  }, [walking, colliders, trunks, landAt, waterAt, flatRadius, town]);

  // N8AO (~85 kB gzip) n'est chargé qu'une fois l'effet activé. Pas de
  // React.lazy + Suspense ici : l'EffectComposer ne recalcule ses passes que
  // quand ses enfants changent, il faut donc monter le composant une fois
  // le module arrivé (même mécanique que l'activation/désactivation du bloom).
  const [AmbientOcclusion, setAmbientOcclusion] = useState<ComponentType<{ intensity: number; radius: number }> | null>(
    null,
  );
  useEffect(() => {
    if (!aoEnabled || AmbientOcclusion) return;
    let cancelled = false;
    void import('./AmbientOcclusion').then((module) => {
      if (!cancelled) setAmbientOcclusion(() => module.default);
    });
    return () => {
      cancelled = true;
    };
  }, [aoEnabled, AmbientOcclusion]);
  const showAo = aoEnabled && quality.ambientOcclusion && AmbientOcclusion !== null;

  // Position écran du pointerdown : le clic gauche/droit glissé sert aussi à
  // OrbitControls (rotation/pan), on n'agit donc qu'au pointerup, et
  // seulement si le pointeur n'a quasiment pas bougé entre-temps.
  const pointerDownRef = useRef<{ x: number; y: number; button: number; pointerId: number } | null>(null);
  const gestureRef = useRef<GestureState>({ active: new Set(), multiTouch: false });

  // Cases occupées (caps de toit et arches auto compris), pour viser le bloc sous le curseur.
  const solidCells = useMemo(() => new Set(cells.map(({ x, y, z }) => voxelKey(x, y, z))), [cells]);

  /**
   * Colonne visée : le premier bloc que traverse le rayon du pointeur (sur
   * un flanc, en construction, la colonne voisine — on bâtit contre le mur) ;
   * à défaut, la case du terrain sous le pointeur (le terrain, en pente,
   * peut aussi masquer un bloc : le plus proche des deux l'emporte).
   */
  const pickColumn = (event: ThreeEvent<PointerEvent>, build: boolean) => {
    const { origin, direction } = event.ray;
    const solid = (x: number, y: number, z: number) => solidCells.has(voxelKey(x, y, z));
    const baseOf = isFlatRelief(ground.relief) ? undefined : ground.baseAt;
    if (town) {
      const from: [number, number, number] = [origin.x, origin.y, origin.z];
      const towards: [number, number, number] = [direction.x, direction.y, direction.z];
      const block = raycastTown(town, from, towards, GRID_HEIGHT, solid, baseOf);
      const soil = raycastGround(ground, from, towards);
      if (block && (!soil || block.t <= soil.t + 1e-6)) {
        const { x, z } = (build && block.from) || block;
        return { gridX: x, gridZ: z };
      }
      const { x, z } = town.cellAt(soil?.x ?? event.point.x, soil?.z ?? event.point.z);
      return { gridX: x, gridZ: z };
    }
    const hit = raycastVoxels(
      [origin.x + gridWidth / 2, origin.y, origin.z + gridDepth / 2],
      [direction.x, direction.y, direction.z],
      [gridWidth, GRID_HEIGHT, gridDepth],
      solid,
      baseOf,
    );
    const soil = raycastGround(ground, [origin.x, origin.y, origin.z], [direction.x, direction.y, direction.z]);
    if (hit && (!soil || hit.t <= soil.t + 1e-6)) {
      const { x, z } = targetColumn(hit, build, gridWidth, gridDepth);
      return { gridX: x, gridZ: z };
    }
    const point = soil ?? event.point;
    return {
      gridX: Math.floor(point.x + gridWidth / 2),
      gridZ: Math.floor(point.z + gridDepth / 2),
    };
  };

  const handlePointerMove = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    const { gridX, gridZ } = pickColumn(event, toolMode === 'build');
    onPreviewMove(gridX, gridZ);
  };

  const sculpting = toolMode === 'raise' || toolMode === 'lower';

  const handlePointerDown = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    const { clientX, clientY, pointerId } = event.nativeEvent;
    pointerDownRef.current = { x: clientX, y: clientY, button: event.button, pointerId };
  };

  const handlePointerUp = (event: ThreeEvent<PointerEvent>) => {
    event.stopPropagation();
    const down = pointerDownRef.current;
    pointerDownRef.current = null;
    if (!down || down.button !== event.button || down.pointerId !== event.nativeEvent.pointerId) return;
    if (gestureRef.current.multiTouch) return;

    const dragDistance = Math.hypot(event.nativeEvent.clientX - down.x, event.nativeEvent.clientY - down.y);
    if (dragDistance > CLICK_MAX_DRAG_PX) return;

    // Outils du terrain : le clic gauche / tap relève ou creuse la case visée
    // (celle du bloc sous le curseur, s'il y en a un), le clic droit fait l'inverse.
    if (sculpting) {
      if (event.button !== 0 && event.button !== 2) return;
      const { gridX, gridZ } = pickColumn(event, false);
      onPreviewMove(gridX, gridZ);
      onSculpt(gridX, gridZ, (toolMode === 'raise') === (event.button === 0) ? 1 : -1);
      return;
    }

    // Clic droit : toujours démolir. Clic gauche / tap : selon l'outil actif.
    const demolish = event.button === 2 || (event.button === 0 && toolMode === 'demolish');
    const { gridX, gridZ } = pickColumn(event, !demolish);
    onPreviewMove(gridX, gridZ);

    if (demolish) {
      onRemoveColumn(gridX, gridZ);
      return;
    }

    if (event.button === 0) {
      const placementY = getNextPlacementY(gridX, gridZ, selectedHeight);
      if (placementY !== null) {
        onAddBlock(gridX, placementY, gridZ);
      }
    }
  };

  return (
    <Canvas
      shadows="percentage"
      // Rendu à la demande : une frame seulement quand quelque chose change
      // (props R3F, OrbitControls, animation d'apparition — voir VillageMeshes).
      // Sauf avec le moniteur de perf : r3f-perf échantillonne via les
      // callbacks globaux de la boucle, qui ne tournent que si une frame est
      // rendue — à la demande, il ne s'affiche presque jamais. Il rend donc en
      // continu (~200 frames/s pour une scène immobile) : à couper avant de
      // profiler (son libellé le dit, voir debugControls.ts).
      frameloop={showPerfMonitor ? 'always' : 'demand'}
      dpr={[1, quality.dpr]}
      camera={{ position: cameraPosition, fov: 45, near: 0.1, far: 1000 }}
      gl={{ antialias: true }}
      onContextMenu={(event) => event.preventDefault()}
    >
      <SkyDome
        top={skyTopColor}
        horizon={skyHorizonColor}
        sunPosition={directionalPosition}
        sunColor={directionalColor}
        sunIntensity={directionalIntensity}
        painted={painted}
      />
      <Exposure value={exposure} />
      <fog attach="fog" args={[fogColor, fogNear * scale, fogFar * scale]} />
      {showPerfMonitor && (
        <Suspense fallback={null}>
          <Perf position="top-left" />
        </Suspense>
      )}
      <hemisphereLight args={[skyLight.sky, skyLight.bounce, ambientIntensity]} />
      <directionalLight
        ref={sunRef}
        position={directionalPosition}
        intensity={directionalIntensity}
        color={directionalColor}
        castShadow
        shadow-mapSize-width={shadowMapSize}
        shadow-mapSize-height={shadowMapSize}
        shadow-radius={shadowRadius}
        shadow-bias={shadowBias}
        shadow-camera-left={-shadowHalf}
        shadow-camera-right={shadowHalf}
        shadow-camera-top={shadowHalf}
        shadow-camera-bottom={-shadowHalf}
        shadow-camera-near={0.5}
        shadow-camera-far={100}
      />
      <ScreenshotBridge />
      <CameraBridge />
      <GestureTracker gesture={gestureRef} />
      {/* Mesure refaite à chaque style : ils ne coûtent pas pareil, et la bascule elle-même est lente. */}
      <QualityGovernor key={renderStyle} startLevel={startLevel} onLevel={setQualityLevel} />
      {animated && <MotionClock />}
      <Terrain
        grassColor={groundColor}
        roughness={groundRoughness}
        flatRadius={flatRadius}
        reach={landscapeReach}
        relief={shownRelief}
        gridWidth={gridWidth}
        gridDepth={gridDepth}
        rings={rings}
        wear={wear}
        tufts={quality.tufts}
        painted={painted}
        animated={animated}
      />
      {shownRelief.river && (
        <Water
          river={shownRelief.river}
          relief={shownRelief}
          reach={landscapeReach}
          skyTop={skyTopColor}
          skyHorizon={skyHorizonColor}
          painted={painted}
          animated={animated}
        />
      )}
      <Trees
        gridSize={Math.max(gridWidth, gridDepth)}
        flatRadius={flatRadius}
        reach={landscapeReach}
        relief={shownRelief}
        shadowHalf={shadowHalf}
        painted={painted}
        animated={animated}
      />
      <GridLines width={gridWidth} depth={gridDepth} relief={shownRelief} rings={rings} />
      {walkWorld ? <WalkControls world={walkWorld} /> : <CameraFloor heightAt={cameraFloor} />}
      {/* Surface de clic : invisible (ni couleur ni profondeur), seulement
          raycastée — c'est son rayon qui sert ensuite à viser les blocs et le
          terrain (pickColumn). Sous le creux le plus bas du relief, pour que
          tout rayon qui touche le sol la rencontre aussi. */}
      <mesh
        position={[0, -(reliefBound(relief) + 0.5), 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        // En promenade, le clic sert au pointer lock : ni construction ni aperçu.
        onPointerMove={walking ? undefined : handlePointerMove}
        onPointerDown={walking ? undefined : handlePointerDown}
        onPointerUp={walking ? undefined : handlePointerUp}
        onPointerOut={walking ? undefined : onPreviewLeave}
      >
        <planeGeometry args={[CLICK_PLANE_SIZE, CLICK_PLANE_SIZE]} />
        <meshBasicMaterial colorWrite={false} depthWrite={false} />
      </mesh>
      <VillageMeshes
        cells={cells}
        toWorldPosition={toWorldPosition}
        gridWidth={gridWidth}
        gridDepth={gridDepth}
        rings={rings}
        relief={relief}
        onPresent={setShownRelief}
        explore={walking}
        onColliders={setColliders}
      />
      <PlacementPreview
        previewCell={walking ? null : previewCell}
        mode={toolMode}
        toWorldPosition={toWorldPosition}
        getNextPlacementY={getNextPlacementY}
        getRemovalY={getRemovalY}
        baseAt={ground.baseAt}
        heightAt={ground.heightAt}
        town={town}
      />
      {/* Désactivé (pas démonté) en promenade : il garde son point visé pour le retour. */}
      <OrbitControls
        makeDefault
        enabled={!walking}
        enableDamping
        dampingFactor={dampingFactor}
        maxPolarAngle={maxPolarAngle}
        minDistance={minDistance}
        maxDistance={maxDistance * scale}
      />
      {/* `key` : le composer est recréé quand la passe AO apparaît/disparaît.
          N8AO réclame une depth texture ; ajoutée à un composer qui a déjà
          rendu (chunk AO arrivé après les premières frames, ou AO réactivée),
          le renderbuffer MSAA reste en DEPTH24 alors que la texture est en
          DEPTH32F, et la résolution MSAA (blitFramebuffer) échoue à chaque
          frame sur les pilotes stricts (Metal/macOS) : GL_INVALID_OPERATION. */}
      <EffectComposer key={`${showAo ? 'ao' : 'plain'}${inked ? '-ink' : ''}${brushed ? '-brush' : ''}`}>
        {/* Occlusion ambiante en premier : elle doit assombrir la scène avant
            que bloom/vignette ne s'appliquent. */}
        {showAo && AmbientOcclusion ? (
          <AmbientOcclusion intensity={painted ? aoIntensity * PAINTED_AO : aoIntensity} radius={aoRadius} />
        ) : (
          <></>
        )}
        {/* Avant le bloom : une fenêtre allumée déborde sur le trait, pas l'inverse. */}
        {brushed ? <Brush /> : <></>}
        {inked ? <Ink /> : <></>}
        {bloomEnabled ? (
          <Bloom
            mipmapBlur
            luminanceThreshold={bloomLuminanceThreshold}
            luminanceSmoothing={bloomLuminanceSmoothing}
            height={bloomHeight}
            intensity={painted ? PAINTED_BLOOM : 1}
          />
        ) : (
          <></>
        )}
        {/* AO et bloom travaillent en linéaire HDR (tampon demi-flottant) ; le
            tone mapping ramène l'image dans [0, 1], puis viennent
            l'étalonnage et la finition. Le grain passe après : ajouté avant,
            en HDR, il ressortait en points blancs dans les ombres de nuit. */}
        <ToneMapping mode={ToneMappingMode.AGX} />
        <ColorGrade
          contrast={painted ? PAINTED_GRADE.contrast : GRADE_CONTRAST}
          saturation={painted ? PAINTED_GRADE.saturation : GRADE_SATURATION}
          night={nightAmount(skyTopColor) * (painted ? PAINTED_NIGHT : 1)}
        />
        {noiseOpacity <= 0 ? (
          <></>
        ) : painted ? (
          <PaperGrain strength={PAPER_STRENGTH} />
        ) : (
          <Noise opacity={noiseOpacity} />
        )}
        <Vignette
          eskil={false}
          offset={vignetteOffset}
          darkness={painted ? vignetteDarkness * PAINTED_VIGNETTE : vignetteDarkness}
        />
      </EffectComposer>
    </Canvas>
  );
}
