/**
 * Linge tendu au-dessus d'une rue, d'une façade à l'autre : une corde qui
 * pend un peu et des draps. Dérivé de la forme du village et des coordonnées
 * seules ; assez haut pour qu'on passe dessous, donc pas un obstacle.
 */

import { getCell, isHollowType, type CellLookup } from '../../utils/cellUtils';
import { meters } from '../../config/scale';
import { boxGeo, clothGeo } from '../geometryCache';
import { part, xform, type Part } from '../parts';
import type { HeightFn } from './drape';
import { townColumns, type PavedExtent } from './pavingParts';

/** Part des passages étroits qui reçoivent une corde. */
const LINE_DENSITY = 0.5;
/** Plus large (cases), la corde traverserait une place. */
const MAX_SPAN = 3;
/** Hauteurs essayées, de la préférée à la moins bonne : en pente, les deux murs ne sont pas au même niveau. */
const LINE_HEIGHTS = [3.1, 2.95, 2.8, 3.3, 3.6, 4].map(meters);
/** Lin, draps délavés, toile teinte : presque neutres, l'étalonnage les ravive. */
const CLOTHS = ['#e6dfd0', '#d9d2c2', '#aeb9bf', '#c2a08c', '#d3c3ae'];

/** Hash entier → [0, 1), stable. */
function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Corde le long de x, de −length/2 à length/2, attachée à `height`, et son linge. */
export function clothesLine(length: number, height: number, seed: number): Part[] {
  const sag = length * 0.03;
  const drop = (t: number) => height - sag * (1 - (2 * t - 1) ** 2);
  const parts: Part[] = [];
  const SEGMENTS = 4;
  for (let i = 0; i < SEGMENTS; i += 1) {
    const [a, b] = [i / SEGMENTS, (i + 1) / SEGMENTS];
    const rise = drop(b) - drop(a);
    const run = length / SEGMENTS;
    parts.push(
      part(
        boxGeo(+Math.hypot(run, rise).toFixed(3), meters(0.02), meters(0.02)),
        '#a8997c',
        { roughness: 1 },
        xform([(a + b - 1) * 0.5 * length, (drop(a) + drop(b)) / 2, 0], [0, 0, Math.atan2(rise, run)]),
      ),
    );
  }
  const count = Math.max(2, Math.floor(length / meters(0.8)));
  for (let i = 0; i < count; i += 1) {
    if (hash3(seed, i, 71) < 0.18) continue; // une place vide, çà et là
    const t = (i + 0.5) / count;
    const width = meters(hash3(seed, i, 72) < 0.5 ? 0.45 : 0.62);
    const fall = meters(hash3(seed, i, 73) < 0.5 ? 0.5 : 0.75);
    parts.push(
      part(
        clothGeo(+width.toFixed(3), +fall.toFixed(3), meters(0.025)),
        CLOTHS[Math.floor(hash3(seed, i, 74) * CLOTHS.length)],
        { roughness: 1, cloth: true },
        // Un peu gonflé d'un côté : un drap ne pend pas au fil à plomb.
        xform([(t - 0.5) * length, drop(t), 0], [(hash3(seed, i, 75) - 0.5) * 0.24, 0, 0]),
      ),
    );
  }
  return parts;
}

export function laundryParts(
  lookup: CellLookup,
  ground: PavedExtent,
  /** Terrain en pente : hauteur du sol autour de chaque case (absent : sol plat à y = 0). */
  groundOf?: (x: number, z: number) => HeightFn,
  /** Niveau (y monde) du pied de chaque bâtiment ; absent : 0. */
  baseOf?: (x: number, z: number) => number,
): Array<{ x: number; z: number; parts: Part[] }> {
  /** La corde, à la hauteur monde `y`, tombe-t-elle sur un mur de cette colonne ? */
  const holds = (x: number, z: number, y: number) => {
    const up = y - (baseOf?.(x, z) ?? 0);
    const cell = getCell(lookup, x, Math.floor(up), z);
    // Ni au pied du mur, ni sous l'égout du toit.
    return up > 0.3 && up % 1 < 0.95 && !!cell?.isOccupied && isHollowType(cell.type);
  };
  // Ville ronde : pas de corde d'un anneau à l'autre, leurs cases ne sont pas en face.
  const open = (x: number, z: number) =>
    !(ground.town && ground.town.ringAt(z) < 0) &&
    !ground.wet?.has(`${x},${z}`) &&
    ![0, 1].some((y) => getCell(lookup, x, y, z)?.isOccupied);

  const result: Array<{ x: number; z: number; parts: Part[] }> = [];
  for (const [dx, dz] of [
    [1, 0],
    [0, 1],
  ]) {
    for (const [x, z] of townColumns(ground)) {
      if (!getCell(lookup, x, 0, z)?.isOccupied || hash3(x, z, 61 + dx) >= LINE_DENSITY) continue;
      let span = 0;
      while (span <= MAX_SPAN && open(x + dx * (span + 1), z + dz * (span + 1))) span += 1;
      if (span === 0 || span > MAX_SPAN) continue;
      const middle = (span + 1) / 2;
      const lift = groundOf?.(x, z)(dx * middle, dz * middle) ?? 0;
      const height = LINE_HEIGHTS.find(
        (h) => holds(x, z, lift + h) && holds(x + dx * (span + 1), z + dz * (span + 1), lift + h),
      );
      if (height === undefined) continue;
      // Un peu plus longue que le vide : ses bouts se perdent dans la pierre.
      const parts = clothesLine(span + 0.06, height, x * 31 + z);
      const place = xform([dx * middle, lift, dz * middle], [0, dz ? Math.PI / 2 : 0, 0]);
      for (const p of parts) p.matrix.premultiply(place);
      result.push({ x, z, parts });
    }
  }
  return result;
}
