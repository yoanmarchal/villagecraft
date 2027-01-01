/** Pose des parts d'un builder dans le monde, rangés par chunk et par matériau. */

import * as THREE from 'three';
import { sectorsAt, type RoundTown } from '../town';
import type { RoomLamp } from '../utils/roomLamps';
import { bendFlat, cutForBend } from './bendGeometry';
import { matKey, type DoorHinge, type Obstacle, type Part, type PositionedPart, type Vec3 } from './parts';

/** Côté (en colonnes) d'un chunk de `VillageChunkCache`. */
export const CHUNK_SIZE = 4;

/** Part positionné dans le monde, avec la colonne de grille qui l'a émis (pour le découpage en chunks). */
export interface CollectedPart extends PositionedPart {
  x: number;
  z: number;
  key: string;
  /** Porte dont le part est une pièce mobile (identifiant de sa cellule) : groupe à part. */
  doorId?: string;
  /**
   * Chunk de `VillageChunkCache` où il se range, et son empreinte (`partDigest`,
   * calculée au premier besoin) : gardés avec le part. Un bâtiment repris du
   * cache rend les mêmes objets, un clic ne recalcule donc que les parts neufs.
   */
  chunk: string;
  digest: [number, number] | null;
}

/** Où et comment poser des parts : leur case, et l'origine de leur repère (monde). */
export interface Placement {
  x: number;
  z: number;
  /** Origine des parts, et pivot de leur animation d'apparition. */
  cellCenter: THREE.Vector3;
  /** Horodatage d'apparition ; 0 : déjà posé, sans animation. */
  spawn?: number;
  fallHeight?: number;
  lamp?: RoomLamp;
  town: RoundTown | null;
  /** Explorer : les pièces mobiles d'une porte forment un groupe à part. */
  explore: boolean;
  /** Reçoit la boîte englobante (monde) de chaque obstacle du promeneur. */
  solids?: number[];
  /** Ville ronde : secteurs où courber ; 0 pour ce qui est déjà posé dans le monde. */
  sectors?: number;
}

const translation = new THREE.Matrix4();

export function placeParts(into: CollectedPart[], parts: Part[], placement: Placement): void {
  const { x, z, cellCenter, spawn = 0, fallHeight = 0, lamp, town, explore, solids } = placement;
  const sectors = placement.sectors ?? (town ? sectorsAt(z) : 0);
  translation.makeTranslation(cellCenter);
  // Obstacles du promeneur (meubles, puits…) : boîte englobante de leurs parts, en monde.
  const obstacles = new Map<Obstacle, number[]>();
  // Charnières de porte en monde : une par porte (ses pièces mobiles partagent la même).
  const doors = new Map<DoorHinge, DoorHinge>();
  const toWorld = ([a, b, c]: Vec3): Vec3 => {
    const [px, py, pz] = [a + cellCenter.x, b + cellCenter.y, c + cellCenter.z];
    if (!sectors) return [px, py, pz];
    const [wx, wz] = bendFlat(px, pz, sectors);
    return [wx, py, wz];
  };
  // Ville ronde : un chunk est une part de l'anneau, rue intérieure comprise (les rangs n'ont pas tous les mêmes secteurs).
  const chunkColumn = town ? town.sliceOf(x, z) : `${Math.floor(x / CHUNK_SIZE)},${Math.floor(z / CHUNK_SIZE)}`;
  for (const p of parts) {
    p.matrix.premultiply(translation);
    if (sectors) p.geo = cutForBend(p.geo, p.matrix);
    const interiorMode = !lamp || !p.interior ? 0 : p.interior === 'shell' ? 1 : 2;
    const lampDx = lamp?.dx ?? 0;
    const lampDz = lamp?.dz ?? 0;
    let door: DoorHinge | undefined;
    // Builder : le vantail reste fusionné avec le reste (porte fermée), sans groupe à part.
    if (p.door && explore) {
      door = doors.get(p.door) ?? { hinge: toWorld(p.door.hinge), center: toWorld(p.door.center), sign: p.door.sign };
      doors.set(p.door, door);
    }
    const doorId = door ? `${x},${Math.round(cellCenter.y * 100)},${z}` : undefined;
    const key = matKey(p.mat);
    // Les pièces mobiles d'une porte forment leur propre groupe (la page les fait pivoter).
    const chunk = doorId ? `door:${doorId}|${key}` : `${chunkColumn}|${key}${p.lod ? '|detail' : ''}`;
    if (p.obstacle && solids) {
      const box = worldBounds(p);
      const union = obstacles.get(p.obstacle);
      if (!union) obstacles.set(p.obstacle, box);
      else
        for (let i = 0; i < 3; i += 1)
          [union[i], union[i + 3]] = [Math.min(union[i], box[i]), Math.max(union[i + 3], box[i + 3])];
    }
    into.push({
      ...p,
      // Champs toujours présents (même indéfinis) : une seule forme d'objet pour
      // toute la fusion — des parts aux formes variées la ralentissaient de ~7 %.
      obstacle: p.obstacle,
      door,
      doorId,
      x,
      z,
      key,
      chunk,
      digest: null,
      cellCenter,
      spawn,
      fallHeight,
      interiorMode,
      lampDx,
      lampDz,
      sectors,
    });
  }
  for (const box of obstacles.values()) solids?.push(...box);
}

/** Boîte englobante de chaque géométrie du cache (calculée à part : on ne touche pas aux géométries partagées). */
const geometryBounds = new WeakMap<THREE.BufferGeometry, number[]>();

/** Boîte englobante (min puis max) d'un part, en monde : les 8 coins de celle de sa géométrie, transformés. */
function worldBounds(p: Part): number[] {
  let local = geometryBounds.get(p.geo);
  if (!local) {
    const position = p.geo.getAttribute('position');
    local = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = 0; i < position.count; i += 1) {
      const v = [position.getX(i), position.getY(i), position.getZ(i)];
      for (let a = 0; a < 3; a += 1)
        [local[a], local[a + 3]] = [Math.min(local[a], v[a]), Math.max(local[a + 3], v[a])];
    }
    geometryBounds.set(p.geo, local);
  }
  const out = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const corner = new THREE.Vector3();
  for (let k = 0; k < 8; k += 1) {
    corner.set(local[k & 1 ? 3 : 0], local[k & 2 ? 4 : 1], local[k & 4 ? 5 : 2]).applyMatrix4(p.matrix);
    const v = [corner.x, corner.y, corner.z];
    for (let a = 0; a < 3; a += 1) [out[a], out[a + 3]] = [Math.min(out[a], v[a]), Math.max(out[a + 3], v[a])];
  }
  return out;
}
