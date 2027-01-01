/**
 * Vise et clique dans la scène : bâtir, démolir, modeler le terrain, et la
 * case de l'aperçu. Les deux villes, carrée et ronde.
 */

import type { ThreeEvent } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { GRID_HEIGHT } from '../config/gridConfig';
import { raycastGround, type Ground } from '../render/ground';
import { isFlatRelief, reliefBound } from '../render/relief';
import { useUiStore } from '../store/uiStore';
import type { RoundTown } from '../town';
import type { GridCell } from '../types';
import { raycastTown, raycastVoxels, targetColumn } from '../utils/voxelRaycast';
import { GestureTracker, type GestureState } from './GestureTracker';

/** Au-delà de ce déplacement (px) entre pointerdown et pointerup, c'est un drag caméra, pas un clic. */
const CLICK_MAX_DRAG_PX = 5;

/**
 * Côté de la surface de clic invisible. Bien plus grande que la grille : un
 * rayon qui touche un bâtiment (voir raycastVoxels) doit aussi rencontrer le
 * plan, même quand il passe au ras d'une tour en bord de grille.
 */
const CLICK_PLANE_SIZE = 1000;

/** Clé numérique d'une case (côté ≤ 64 sur chaque axe). */
const voxelKey = (x: number, y: number, z: number) => x + 64 * (y + 64 * z);

interface ClickPlaneProps {
  /** Faux en promenade : la surface reste montée, sans réagir. */
  enabled: boolean;
  cells: GridCell[];
  ground: Ground;
  gridWidth: number;
  gridDepth: number;
  town: RoundTown | null;
  selectedHeight: number;
  getNextPlacementY: (x: number, z: number, minimumY: number) => number | null;
  onAddBlock: (x: number, y: number, z: number) => void;
  onRemoveColumn: (x: number, z: number) => void;
  /** Relève (`delta` > 0) ou creuse (`delta` < 0) le terrain à la case (x, z). */
  onSculpt: (x: number, z: number, delta: number) => void;
  onPreviewMove: (x: number, z: number) => void;
  onPreviewLeave: () => void;
}

export function ClickPlane({
  enabled,
  cells,
  ground,
  gridWidth,
  gridDepth,
  town,
  selectedHeight,
  getNextPlacementY,
  onAddBlock,
  onRemoveColumn,
  onSculpt,
  onPreviewMove,
  onPreviewLeave,
}: ClickPlaneProps) {
  const toolMode = useUiStore((state) => state.toolMode);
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
    <>
      <GestureTracker gesture={gestureRef} />
      {/* Surface de clic : invisible (ni couleur ni profondeur), seulement
          raycastée — c'est son rayon qui sert ensuite à viser les blocs et le
          terrain (pickColumn). Sous le creux le plus bas du relief, pour que
          tout rayon qui touche le sol la rencontre aussi. */}
      <mesh
        position={[0, -(reliefBound(ground.relief) + 0.5), 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        // En promenade, le clic sert au pointer lock : ni construction ni aperçu.
        onPointerMove={enabled ? handlePointerMove : undefined}
        onPointerDown={enabled ? handlePointerDown : undefined}
        onPointerUp={enabled ? handlePointerUp : undefined}
        onPointerOut={enabled ? onPreviewLeave : undefined}
      >
        <planeGeometry args={[CLICK_PLANE_SIZE, CLICK_PLANE_SIZE]} />
        <meshBasicMaterial colorWrite={false} depthWrite={false} />
      </mesh>
    </>
  );
}
