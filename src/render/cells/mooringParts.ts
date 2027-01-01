/**
 * Ponton de bois et barque amarrée, sur une rive dégagée, loin des ponts.
 * Comme eux, ne dépendent que de la forme du village. Une seule amarre : au
 * plus près du milieu de la grille, là où une case de rive est libre.
 */

import { varyColorBrightness } from '../../colorPalettes';
import { meters } from '../../config/scale';
import { hasOccupiedCell, type CellLookup } from '../../utils/cellUtils';
import { boxGeo, cylinderGeo } from '../geometry/primitives';
import { part, xform, type Part } from '../parts';
import { riverCentre, WATER_LEVEL, type River } from '../river';
import type { RoundTown } from '../../town';
import { bridgeCell, riverPoint, townGround, type BridgeSite, type TownBridge } from './bridgeParts';
import type { PavedExtent } from './pavingParts';

/** Amarre : rangée de la grille et rive (−1 ou 1, en travers du courant). */
export interface MooringSite {
  line: number;
  side: -1 | 1;
  /** Case de rive, à la position `bank` de la rangée. */
  bank: number;
}

const WOOD = '#75654f';
const WOOD_MAT = { roughness: 0.9 };
/** Dessus du ponton : deux bonnes mains au-dessus de l'eau. */
export const JETTY_TOP = WATER_LEVEL + meters(0.72);
const JETTY_W = meters(1.2);
const PLANK_T = meters(0.06);
const BOAT = { length: meters(3.4), beam: meters(1.3), depth: meters(0.5) };
/** Rangées laissées libres autour d'un pont. */
const CLEAR = 2;

export function mooringSite(
  lookup: CellLookup,
  { width, depth, wet }: PavedExtent,
  river: River,
  bridges: readonly BridgeSite[],
): MooringSite | null {
  const [lines, span] = river.axis === 'x' ? [width, depth] : [depth, width];
  const has = (line: number, across: number) => wet?.has(bridgeCell(river, line, across).join(',')) ?? false;
  const free = (line: number, across: number) => {
    const [x, z] = bridgeCell(river, line, across);
    return !hasOccupiedCell(lookup, x, 0, z) && !hasOccupiedCell(lookup, x, 1, z);
  };
  let best: (MooringSite & { score: number }) | null = null;
  for (let line = 1; line < lines - 1; line += 1) {
    if (bridges.some((bridge) => Math.abs(bridge.line - line) <= CLEAR)) continue;
    const middle = Math.floor(riverCentre(river, line + 0.5 - lines / 2).across + span / 2);
    for (const side of [-1, 1] as const) {
      let bank = middle;
      while (has(line, bank) && free(line, bank)) bank += side;
      // La case de rive, et l'eau de part et d'autre où flotte la barque.
      if (has(line, bank) || bank < 0 || bank >= span || !free(line, bank)) continue;
      if (!free(line - 1, middle) || !free(line + 1, middle)) continue;
      const score = Math.abs(line + 0.5 - lines / 2) + (side < 0 ? 0.25 : 0);
      if (!best || score < best.score) best = { line, side, bank, score };
    }
  }
  return best && { line: best.line, side: best.side, bank: best.bank };
}

/** Amarre d'une ville ronde : position le long du courant, rive, et case au pied du ponton ("x,z"). */
export interface TownMooring {
  along: number;
  side: -1 | 1;
  foot: string;
}

/** La même amarre dans une ville ronde, dont les cases ne s'alignent pas sur le courant. */
export function townMooring(
  lookup: CellLookup,
  town: RoundTown,
  wet: ReadonlySet<string>,
  river: River,
  bridges: readonly TownBridge[],
): TownMooring | null {
  let best: (TownMooring & { score: number }) | null = null;
  for (let along = -Math.floor(town.radius); along <= town.radius; along += 0.5) {
    if (bridges.some((bridge) => Math.abs(bridge.fixed - along) <= CLEAR + 0.5)) continue;
    const { across } = riverCentre(river, along);
    for (const side of [-1, 1] as const) {
      const groundAt = (shift: number, distance: number) =>
        townGround(lookup, town, wet, riverPoint(river, along + shift, across + side * distance));
      // L'eau où flotte la barque, puis la rive jusqu'aux premiers pavés.
      if ([-0.9, 0, 0.9].some((shift) => groundAt(shift, 0) !== 'wet')) continue;
      let bank = 0;
      while (groundAt(0, bank) === 'wet') bank += 0.1;
      if (groundAt(0, bank) !== 'free' || [-0.35, 0.35].some((shift) => groundAt(shift, bank) === 'blocked')) continue;
      const { x, z } = town.cellAt(...riverPoint(river, along, across + side * (bank + 0.1)));
      const score = Math.abs(along) + (side < 0 ? 0.25 : 0);
      if (!best || score < best.score) best = { along, side, foot: `${x},${z}`, score };
    }
  }
  return best && { along: best.along, side: best.side, foot: best.foot };
}

/** Ponton : u va de la rive (0) vers l'eau (`length`), z en largeur. */
function jettyParts(length: number): Part[] {
  const parts: Part[] = [];
  const planks = Math.round(length / meters(0.24));
  for (let i = 0; i < planks; i += 1) {
    parts.push(
      part(
        boxGeo(+(length / planks - meters(0.025)).toFixed(4), PLANK_T, JETTY_W),
        varyColorBrightness(WOOD, ((i * 7) % 5) * 0.045 - 0.08),
        WOOD_MAT,
        xform([((i + 0.5) * length) / planks, JETTY_TOP - PLANK_T / 2, (((i * 3) % 4) - 1.5) * 0.006]),
      ),
    );
  }
  const post = 0.62;
  for (const side of [-1, 1]) {
    const z = side * (JETTY_W / 2 - 0.03);
    parts.push(
      part(
        boxGeo(+length.toFixed(3), 0.03, 0.03),
        varyColorBrightness(WOOD, -0.2),
        WOOD_MAT,
        xform([length / 2, JETTY_TOP - PLANK_T - 0.014, z]),
      ),
    );
    for (const u of [length * 0.45, length - 0.04])
      parts.push(
        part(
          cylinderGeo(0.024, 0.028, post, 8),
          varyColorBrightness(WOOD, -0.16),
          WOOD_MAT,
          xform([u, JETTY_TOP + 0.09 - post / 2, side * (JETTY_W / 2 + 0.012)]),
        ),
      );
  }
  return parts;
}

/** Barque à clins, étrave vers +x, flottant au niveau de l'eau. */
function boatParts(): Part[] {
  const parts: Part[] = [];
  const { length, beam, depth } = BOAT;
  const STATIONS = 7;
  const STRAKES = 3;
  const keel = WATER_LEVEL - depth * 0.35;
  /** Demi-largeur à la station `t` (0 : tableau arrière, 1 : étrave), au bordé `s` (0 en bas, 1 en haut). */
  const halfAt = (t: number, s: number) => (beam / 2) * (0.62 + 0.38 * s) * Math.min(1, 0.78 + t) * (1 - t ** 3.2);
  const plank = boxGeo(1, 1, 1);
  for (const side of [-1, 1]) {
    for (let strake = 0; strake < STRAKES; strake += 1) {
      const s = (strake + 0.5) / STRAKES;
      for (let i = 0; i < STATIONS; i += 1) {
        const [t0, t1] = [i / STATIONS, (i + 1) / STATIONS];
        const [z0, z1] = [halfAt(t0, s), halfAt(t1, s)];
        const run = Math.hypot(length / STATIONS, z1 - z0);
        // Le bord se relève vers l'étrave.
        const sheer = depth * 0.22 * ((t0 + t1) / 2) ** 2;
        parts.push(
          part(
            plank,
            varyColorBrightness(WOOD, strake === STRAKES - 1 ? 0.12 : -0.05 - 0.05 * (i % 2)),
            WOOD_MAT,
            xform(
              [((t0 + t1) / 2 - 0.5) * length, keel + s * depth + sheer, (side * (z0 + z1)) / 2],
              [side * 0.28, side * Math.atan2(z0 - z1, length / STATIONS), 0],
              [run + 0.006, depth / STRAKES + 0.014, 0.014],
            ),
          ),
        );
      }
    }
  }
  const across = (t: number, y: number, run: number, thick: number, tone: number, s: number) =>
    parts.push(
      part(
        plank,
        varyColorBrightness(WOOD, tone),
        WOOD_MAT,
        xform([(t - 0.5) * length, y, 0], [0, 0, 0], [run, thick, 2 * halfAt(t, s)]),
      ),
    );
  // Tableau arrière, fond (au-dessus de l'eau : elle n'entre pas) et trois bancs.
  across(0.01, keel + depth / 2, 0.016, depth, -0.04, 0.6);
  for (let i = 0; i < 6; i += 1)
    across((i + 0.5) / 6.6, WATER_LEVEL + 0.018, length / 6.6 + 0.004, 0.016, -0.14 + 0.04 * (i % 2), 0.45);
  for (const t of [0.14, 0.45, 0.72]) across(t, keel + depth * 0.8, meters(0.24), 0.016, 0.08, 0.85);
  // Rames posées sur les bancs.
  for (const side of [-1, 1]) {
    parts.push(
      part(
        boxGeo(0.62, 0.012, 0.012),
        varyColorBrightness(WOOD, 0.16),
        WOOD_MAT,
        xform([-0.02, keel + depth * 0.8 + 0.016, side * 0.05], [0, side * 0.06, 0]),
      ),
      part(
        boxGeo(0.14, 0.008, 0.036),
        varyColorBrightness(WOOD, 0.16),
        WOOD_MAT,
        xform([-0.36, keel + depth * 0.8 + 0.016, side * 0.07], [0, side * 0.06, 0]),
      ),
    );
  }
  return parts;
}

/** Ponton et barque, en repère monde centré sur la case (x, z), et leurs volumes de marche (monde). */
export function mooringParts(
  site: MooringSite,
  extent: PavedExtent,
  river: River,
  toWorld: (x: number, z: number) => [number, number],
  heightAt: (worldX: number, worldZ: number) => number,
): { x: number; z: number; parts: Part[]; colliders: number[] } | null {
  const alongX = river.axis === 'x';
  const span = alongX ? extent.depth : extent.width;
  const [x, z] = bridgeCell(river, site.line, Math.floor(span / 2));
  const origin = toWorld(x, z);
  const moored = mooringAt({ along: alongX ? origin[0] : origin[1], side: site.side }, river, origin, heightAt);
  return moored && { x, z, ...moored };
}

/** L'amarre à l'abscisse `along` du courant : pièces en repère monde centré sur `origin`, volumes de marche (monde). */
export function mooringAt(
  site: Pick<TownMooring, 'along' | 'side'>,
  river: River,
  origin: readonly [number, number],
  heightAt: (worldX: number, worldZ: number) => number,
): { parts: Part[]; colliders: number[] } | null {
  const alongX = river.axis === 'x';
  const { along } = site;
  const { slope } = riverCentre(river, along);
  const stretch = Math.sqrt(1 + slope * slope);
  /** Point monde à `distance` de la ligne médiane, du côté de la rive, décalé de `shift` le long du courant. */
  const world = (distance: number, shift = 0): [number, number] => {
    const over = riverCentre(river, along + shift).across + site.side * distance * stretch;
    return alongX ? [along + shift, over] : [over, along + shift];
  };
  const shore = river.half + 0.42;
  const tip = Math.max(river.half - 0.5, 0.3);
  // Rive remodelée à la main, ou lit comblé : pas d'amarre.
  if (Math.abs(heightAt(...world(shore))) > 0.15 || heightAt(...world(tip - 0.25)) > WATER_LEVEL - 0.15) return null;

  const length = (shore - tip) * stretch;
  // u (x local) va de la rive vers l'eau : quart de tour selon l'axe et la rive.
  const yaw = alongX ? (site.side > 0 ? Math.PI / 2 : -Math.PI / 2) : site.side > 0 ? Math.PI : 0;
  const start = world(shore);
  const jetty = jettyParts(length);
  for (const p of jetty) p.matrix.premultiply(xform([start[0] - origin[0], 0, start[1] - origin[1]], [0, yaw, 0]));

  const moored = tip - BOAT.beam / 2 - 0.04;
  const centre = world(moored, 0.12);
  const heading = Math.atan(slope);
  const boat = boatParts();
  // Étrave vers +x ou +z, tournée avec le courant.
  for (const p of boat)
    p.matrix.premultiply(
      xform([centre[0] - origin[0], 0, centre[1] - origin[1]], [0, alongX ? -heading : heading - Math.PI / 2, 0]),
    );

  const end = world(tip);
  const box = (a: [number, number], b: [number, number], y0: number, y1: number, pad: [number, number]) => [
    Math.min(a[0], b[0]) - pad[0],
    y0,
    Math.min(a[1], b[1]) - pad[1],
    Math.max(a[0], b[0]) + pad[0],
    y1,
    Math.max(a[1], b[1]) + pad[1],
  ];
  const gunwale = WATER_LEVEL + BOAT.depth * 0.65;
  const [long, wide] = [BOAT.length / 2, BOAT.beam / 2];
  return {
    parts: [...jetty, ...boat],
    colliders: [
      ...box(start, end, JETTY_TOP - 0.1, JETTY_TOP, alongX ? [JETTY_W / 2, 0] : [0, JETTY_W / 2]),
      ...box(centre, centre, WATER_LEVEL - 0.1, gunwale, alongX ? [long, wide] : [wide, long]),
    ],
  };
}
