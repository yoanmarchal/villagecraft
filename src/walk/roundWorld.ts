/**
 * Collisions d'une ville ronde (town.ts). Les volumes restent des boîtes
 * droites : chacun est rangé dans la bande de son anneau, décalée de
 * `BAND_SHIFT` par anneau le long de x — loin de tout le reste. Une seule liste
 * de boîtes porte ainsi le monde (x petit) et les trois bandes.
 */

import { bend, PLACE_RADIUS, sectorsAt, type RoundTown } from '../town';
import { WALKER_RADIUS } from './walkConfig';
import type { WalkWorld } from './walkWorld';

const BAND_SHIFT = 1000;
/** Milieu des rues circulaires : d'un côté à l'autre, le promeneur change de bande. Une seule bande par anneau. */
const BAND_ENDS = [2.5, 5.5];

const bandAt = (z: number) => {
  const band = BAND_ENDS.findIndex((end) => z < end);
  return band < 0 ? BAND_ENDS.length : band;
};
/** Un rang bâti de chaque bande : il donne ses secteurs. */
const BAND_ROWS = [0, 3, 6];

/** Boîtes de la bande droite → rangées par anneau ; celles qui touchent la couture du tour y sont des deux côtés. */
export function bandBoxes(boxes: readonly number[]): number[] {
  const out: number[] = [];
  for (let b = 0; b + 5 < boxes.length; b += 6) {
    const [x0, y0, z0, x1, y1, z1] = boxes.slice(b, b + 6);
    const band = bandAt((z0 + z1) / 2);
    const sectors = sectorsAt(BAND_ROWS[band]);
    const origin = BAND_SHIFT * (band + 1);
    for (const turn of [-1, 0, 1]) {
      const shift = turn * sectors;
      if (x1 + shift < -1 || x0 + shift > sectors + 1) continue;
      out.push(origin + x0 + shift, y0, z0, origin + x1 + shift, y1, z1);
    }
  }
  return out;
}

/** Au cœur de la place (le puits) et hors de la ville, on marche en coordonnées du monde. */
const PLACE_CORE = 1.6;
const OUTSKIRTS = 0.5;
/** Un pas avant de les toucher, les volumes du monde l'emportent sur la bande. */
const REACH = WALKER_RADIUS + 0.05;

/** Monde de collision d'une ville ronde, d'après un monde dont les boîtes viennent de `bandBoxes`. */
export function roundWorld(world: WalkWorld, town: RoundTown): WalkWorld {
  const bands = BAND_ROWS.slice(0, town.rings).map(
    (row, band): { world: WalkWorld; sectors: number; origin: number } => {
      const sectors = sectorsAt(row);
      const origin = BAND_SHIFT * (band + 1);
      const place = (X: number, Z: number): [number, number] => {
        const [x, z] = bend(X - origin, Z, sectors);
        return [x, z];
      };
      const { waterAt } = world;
      return {
        sectors,
        origin,
        world: {
          groundAt: (X, Z) => world.groundAt(...place(X, Z)),
          ...(waterAt && { waterAt: (X: number, Z: number) => waterAt(...place(X, Z)) }),
          solidsIn: world.solidsIn,
          reach: Infinity,
        },
      };
    },
  );

  return {
    ...world,
    chartAt: (x, z) => {
      const r = Math.hypot(x, z);
      if (r < PLACE_CORE || r > town.radius + OUTSKIRTS) return null;
      // Un pont ou un ponton, seuls volumes du monde au milieu des anneaux : rien de bâti n'est à portée d'épaule.
      if (world.solidsIn(x - REACH, z - REACH, x + REACH, z + REACH).length > 0) return null;
      const { world: band, sectors, origin } = bands[Math.min(bands.length - 1, bandAt(r - PLACE_RADIUS))];
      const perRadian = sectors / (2 * Math.PI);
      const [sin, cos] = [x / r, z / r];
      return {
        world: band,
        toLocal: (wx, wz) => {
          const angle = Math.atan2(wx, wz);
          return [origin + (angle < 0 ? angle + 2 * Math.PI : angle) * perRadian, Math.hypot(wx, wz) - PLACE_RADIUS];
        },
        toWorld: (X, Z) => {
          const [wx, wz] = bend(X - origin, Z, sectors);
          return [wx, wz];
        },
        // Le long du tour, une unité du monde vaut plus ou moins d'une case selon le rayon.
        turn: (vx, vz) => [((vx * cos - vz * sin) * perRadian) / r, vx * sin + vz * cos],
        turnBack: (vX, vZ) => {
          const along = (vX * r) / perRadian;
          return [along * cos + vZ * sin, vZ * cos - along * sin];
        },
      };
    },
  };
}
