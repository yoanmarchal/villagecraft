import { OrbitControls } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { Color, type DirectionalLight } from 'three';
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
import { QualityGovernor } from './QualityGovernor';
import { QUALITY_LEVELS } from '../render/qualityBudget';
import { isTouchOnly } from '../utils/device';
import { ClickPlane } from './ClickPlane';
import { GridLines } from './GridLines';
import { PostProcessing } from './PostProcessing';
import { useWalkWorld } from './useWalkWorld';
import { CameraBridge, ScreenshotBridge } from './SceneBridges';
import { useControlStore, type ControlState } from '../store/controlStore';
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useUiStore } from '../store/uiStore';
import { initialCameraScale, sceneScale, shadowCameraHalfSize } from '../config/gridConfig';
import { createGround } from '../render/ground';
import { groundHeight } from '../render/landscape';
import { reliefFor } from '../render/relief';
import { requestShadowUpdate } from '../render/shadowRefresh';
import { roundStreetLightMap, streetLightMap, updateStreetLight } from '../render/streetLight';
import { paintLight } from '../render/paint/paintLight';
import { paintUniforms } from '../render/paint/toneGlsl';
import type { TerrainShape } from '../terrainShape';
import { roundTown } from '../town';

// Chargé seulement quand le moniteur est activé (Debug) : hors du bundle initial.
const Perf = lazy(() => import('r3f-perf').then((module) => ({ default: module.Perf })));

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
  const { renderStyle, animated } = useControlStore(
    useShallow((state) => ({ renderStyle: state.renderStyle, animated: state.animated })),
  );

  const skyLight = useMemo(
    () => skyLightColors(ambientColor, skyTopColor, groundColor, directionalColor),
    [ambientColor, skyTopColor, groundColor, directionalColor],
  );
  const painted = renderStyle === 'painted';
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
  const { walkWorld, setColliders } = useWalkWorld({
    walking,
    gridSize,
    town,
    relief: shownRelief,
    flatRadius,
    reach: landscapeReach,
    landAt,
    waterAt,
  });
  const cameraFloor = useMemo(() => (x: number, z: number) => Math.max(landAt(x, z), waterAt(x, z)), [landAt, waterAt]);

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
        gridSize={gridSize}
        flatRadius={flatRadius}
        reach={landscapeReach}
        relief={shownRelief}
        shadowHalf={shadowHalf}
        painted={painted}
        animated={animated}
      />
      <GridLines width={gridWidth} depth={gridDepth} relief={shownRelief} rings={rings} />
      {walkWorld ? <WalkControls world={walkWorld} /> : <CameraFloor heightAt={cameraFloor} />}
      <ClickPlane
        enabled={!walking}
        cells={cells}
        ground={ground}
        gridWidth={gridWidth}
        gridDepth={gridDepth}
        town={town}
        selectedHeight={selectedHeight}
        getNextPlacementY={getNextPlacementY}
        onAddBlock={onAddBlock}
        onRemoveColumn={onRemoveColumn}
        onSculpt={onSculpt}
        onPreviewMove={onPreviewMove}
        onPreviewLeave={onPreviewLeave}
      />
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
      <PostProcessing quality={quality} />
    </Canvas>
  );
}
