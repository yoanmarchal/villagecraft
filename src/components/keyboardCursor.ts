/**
 * Curseur clavier sur la grille : les flèches déplacent la case visée dans le
 * sens où on la voit à l'écran, quelle que soit l'orientation de la caméra.
 */

import type { CameraView } from '../api/sceneBridge';
import type { RoundTown } from '../town';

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

/** Écart (cosinus) toléré entre la flèche et la case voisine dans une ville ronde. */
const TOWARDS = 0.35;

/**
 * La même chose dans une ville ronde : parmi les cases voisines (le tour se
 * referme, une rue circulaire se franchit d'un coup), celle qui part le plus
 * dans le sens de la flèche vu de la caméra ; la même case s'il n'y en a pas.
 */
export function moveTownCursor(
  key: string,
  from: GridSlot,
  town: RoundTown,
  { position, target }: CameraView,
): GridSlot | null {
  const turns: Partial<Record<string, number>> = { ArrowUp: 0, ArrowRight: 1, ArrowDown: 2, ArrowLeft: 3 };
  const turn = turns[key];
  if (turn === undefined) return null;
  let [dx, dz] = [target[0] - position[0], target[2] - position[2]];
  if (Math.hypot(dx, dz) < 1e-6) dz = -1;
  for (let i = 0; i < turn; i += 1) [dx, dz] = [-dz, dx];
  const length = Math.hypot(dx, dz);
  const [x0, z0] = town.point(from.x, from.z);
  let best = from;
  let bestScore = TOWARDS;
  for (const [stepX, stepZ] of [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ]) {
    let [x, z] = town.neighbour(from.x, from.z, stepX, stepZ);
    if (stepZ !== 0 && town.ringAt(z) < 0) [x, z] = town.neighbour(from.x, from.z, 0, 2 * stepZ);
    if (!town.isLot(x, z)) continue;
    const [x1, z1] = town.point(x, z);
    const score = ((x1 - x0) * dx + (z1 - z0) * dz) / (length * Math.hypot(x1 - x0, z1 - z0));
    if (score > bestScore) [best, bestScore] = [{ x, z }, score];
  }
  return best;
}
