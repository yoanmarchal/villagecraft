/**
 * Curseur clavier sur la grille : les flèches déplacent la case visée dans le
 * sens où on la voit à l'écran, quelle que soit l'orientation de la caméra.
 */

import type { CameraView } from '../api/sceneBridge';

export interface GridSlot {
  x: number;
  z: number;
}

/** Case voisine de `from` pour une flèche (bornée à la grille), ou null si `key` n'en est pas une. */
export function moveCursor(
  key: string,
  from: GridSlot,
  size: number,
  { position, target }: CameraView,
): GridSlot | null {
  const dx = target[0] - position[0];
  const dz = target[2] - position[2];
  // Axe de la grille le plus proche du regard : « vers le haut » = s'éloigner de la caméra.
  const forward = Math.abs(dx) > Math.abs(dz) ? [Math.sign(dx), 0] : [0, Math.sign(dz) || -1];
  const right = [-forward[1], forward[0]];
  const steps: Partial<Record<string, number[]>> = {
    ArrowUp: forward,
    ArrowDown: [-forward[0], -forward[1]],
    ArrowRight: right,
    ArrowLeft: [-right[0], -right[1]],
  };
  const step = steps[key];
  if (!step) return null;
  const clamp = (value: number) => Math.max(0, Math.min(size - 1, value));
  return { x: clamp(from.x + step[0]), z: clamp(from.z + step[1]) };
}
