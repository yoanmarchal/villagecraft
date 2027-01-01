/**
 * Ponts de pierre sur la rivière (river.ts). Automatiques, comme les arches :
 * ils se posent là où une rangée de la grille est libre d'une rive à l'autre,
 * de préférence dans l'axe de la rue la plus longue. Ne dépendent que de la
 * forme du village ; bâtir sur une tête de pont le déplace ou le retire.
 *
 * Un seul arc segmentaire, tablier pavé en dos d'âne, deux parapets. Décrit
 * dans un repère propre : u le long du pont (x local), y monde, largeur en z.
 */

import { varyColorBrightness } from '../../colorPalettes';
import { meters } from '../../config/scale';
import type { RoundTown } from '../../town';
import { hasOccupiedCell, type CellLookup } from '../../utils/cellUtils';
import type { Polygon } from '../../utils/polygon';
import { boxGeo, prismGeo, stoneBlockGeo } from '../geometryCache';
import { mul, part, xform, type Part } from '../parts';
import { riverCentre, RIVER_BED, WATER_LEVEL, type River } from '../river';
import { PAVING_TOP, type PavedExtent } from './pavingParts';

/** Deux têtes de pont (cases de rive) sur une même rangée, le long de la grille. */
export interface BridgeSite {
  /** Rangée : z si la rivière suit z, x si elle suit x. */
  line: number;
  from: number;
  to: number;
}

const WIDTH = meters(2.6);
const PARAPET_T = meters(0.28);
const PARAPET_TOP = meters(0.85);
/** Le tablier mord sur les pavés de chaque rive. */
const OVERLAP = 0.16;
/** Flèche du tablier au milieu, et épaisseur de pierre à la clé. */
const HUMP = 0.34;
const CROWN = 0.15;
/** Naissance de l'arc, sous l'eau. */
const SPRING = WATER_LEVEL - 0.08;
const RING = 0.12;
/** Deux ponts ne se touchent pas presque : au moins ce nombre de cases entre eux. */
const SPACING = 7;
const STONE_MAT = { roughness: 0.92 };
/** Toutes les arêtes de `stoneBlockGeo`. */
const ALL_EDGES = 15;

/** Hash entier → [0, 1), stable. */
function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Case (x, z) à la position `across` de la rangée `line`. */
export const bridgeCell = (river: River, line: number, across: number): [number, number] =>
  river.axis === 'x' ? [line, across] : [across, line];

export function bridgeSites(lookup: CellLookup, { width, depth, wet }: PavedExtent, river: River): BridgeSite[] {
  const [lines, span] = river.axis === 'x' ? [width, depth] : [depth, width];
  const isWet = (line: number, across: number) => wet?.has(bridgeCell(river, line, across).join(',')) ?? false;
  const isFree = (line: number, across: number) => {
    const [x, z] = bridgeCell(river, line, across);
    return across >= 0 && across < span && !hasOccupiedCell(lookup, x, 0, z) && !hasOccupiedCell(lookup, x, 1, z);
  };
  const candidates: Array<BridgeSite & { score: number }> = [];
  for (let line = 0; line < lines; line += 1) {
    const middle = Math.floor(riverCentre(river, line + 0.5 - lines / 2).across + span / 2);
    if (!isWet(line, middle)) continue;
    let from = middle;
    while (isWet(line, from) && isFree(line, from)) from -= 1;
    let to = middle;
    while (isWet(line, to) && isFree(line, to)) to += 1;
    if (isWet(line, from) || isWet(line, to) || !isFree(line, from) || !isFree(line, to)) continue;
    // Longueur de rue dans l'axe, de chaque côté : un pont mène quelque part.
    let before = 0;
    while (isFree(line, from - before - 1)) before += 1;
    let after = 0;
    while (isFree(line, to + after + 1)) after += 1;
    const score = Math.min(before, 4) + Math.min(after, 4) - 0.5 * Math.abs(line + 0.5 - lines / 2);
    candidates.push({ line, from, to, score });
  }
  candidates.sort((a, b) => b.score - a.score || a.line - b.line);
  const chosen: BridgeSite[] = [];
  for (const { line, from, to } of candidates) {
    if (chosen.every((other) => Math.abs(other.line - line) >= SPACING)) chosen.push({ line, from, to });
    if (chosen.length === 2) break;
  }
  return chosen;
}

/** Emprise d'un pont dans le monde : `fixed` le long du courant, de `start` à `end` en travers. */
interface BridgeSpan {
  fixed: number;
  start: number;
  end: number;
  seed: number;
}

/** Pont d'une ville ronde (town.ts), droit au milieu des anneaux ; `heads` : ses deux têtes ("x,z"). */
export interface TownBridge extends BridgeSpan {
  heads: [string, string];
}

/** Largeur dégagée de part et d'autre de l'axe, et au-delà des têtes. */
const TOWN_CLEARANCE = WIDTH / 2 + 0.25;
const TOWN_LANDING = 0.5;
const TOWN_LENGTH_MAX = 5;

/** Point du monde à `along` le long du courant et `across` en travers. */
export const riverPoint = (river: River, along: number, across: number): [x: number, z: number] =>
  river.axis === 'x' ? [along, across] : [across, along];

/** Ce qu'il y a sous un point d'une ville ronde : de l'eau ou sa berge, de quoi passer, ou rien de tel. */
export function townGround(
  lookup: CellLookup,
  town: RoundTown,
  wet: ReadonlySet<string>,
  point: [x: number, z: number],
): 'wet' | 'free' | 'blocked' {
  const { x, z } = town.cellAt(...point);
  if (!town.has(z) || hasOccupiedCell(lookup, x, 0, z) || hasOccupiedCell(lookup, x, 1, z)) return 'blocked';
  return wet.has(`${x},${z}`) ? 'wet' : 'free';
}

/**
 * Les mêmes ponts dans une ville ronde : ses cases ne s'alignent pas sur le
 * courant, on cherche donc dans le monde, tous les demi-pas, un passage libre
 * d'une rive pavée à l'autre.
 */
export function townBridges(lookup: CellLookup, town: RoundTown, wet: ReadonlySet<string>, river: River): TownBridge[] {
  const STEP = 0.1;
  const groundAt = (along: number, across: number) => {
    const found = [-1, 0, 1].map((side) =>
      townGround(lookup, town, wet, riverPoint(river, along + side * TOWN_CLEARANCE, across)),
    );
    return found.includes('blocked') ? 'blocked' : found.includes('wet') ? 'wet' : 'free';
  };
  const candidates: Array<TownBridge & { score: number }> = [];
  for (let fixed = -Math.floor(town.radius); fixed <= town.radius; fixed += 0.5) {
    const middle = riverCentre(river, fixed).across;
    const ends = [-1, 1].map((side) => {
      let head = middle;
      while (groundAt(fixed, head) === 'wet') head += side * STEP;
      let free = 0;
      while (free < 4 && groundAt(fixed, head + side * free) === 'free') free += STEP;
      return { head, free };
    });
    const [before, after] = ends;
    if (Math.min(before.free, after.free) < TOWN_LANDING || after.head - before.head > TOWN_LENGTH_MAX) continue;
    const [start, end] = [before.head - OVERLAP, after.head + OVERLAP];
    const heads = [start, end].map((across) => {
      const { x, z } = town.cellAt(...riverPoint(river, fixed, across));
      return `${x},${z}`;
    }) as [string, string];
    const score = before.free + after.free - (end - start) - 0.3 * Math.abs(fixed);
    candidates.push({ fixed, start, end, heads, seed: Math.round(fixed * 2) * 31, score });
  }
  candidates.sort((a, b) => b.score - a.score || a.fixed - b.fixed);
  const chosen: TownBridge[] = [];
  for (const { score: _, ...bridge } of candidates) {
    if (chosen.every((other) => Math.abs(other.fixed - bridge.fixed) >= SPACING)) chosen.push(bridge);
    if (chosen.length === 2) break;
  }
  return chosen;
}

/** Profil d'un pont : tablier et arc, en fonction de u (0 au milieu). */
interface Profile {
  length: number;
  deckAt: (u: number) => number;
  /** Centre et rayon de l'arc ; demi-ouverture à sa naissance. */
  arch: { u: number; y: number; radius: number; half: number };
}

function profileOf(length: number, start: number, end: number, archU: number, half: number): Profile {
  const deckAt = (u: number) => {
    const t = Math.min(1, Math.max(0, u / length + 0.5));
    // Dos d'âne : pentes nulles aux deux bouts, raccord sans marche avec les pavés.
    return start + (end - start) * t + HUMP * Math.sin(Math.PI * t) ** 2;
  };
  const rise = deckAt(archU) - CROWN - SPRING;
  const radius = (half * half + rise * rise) / (2 * rise);
  return { length, deckAt, arch: { u: archU, y: SPRING + rise - radius, radius, half } };
}

/** Volumes de marche d'un pont en repère local (u, y, z) : tablier par petites marches, parapets. */
function bridgeBoxes({ length, deckAt }: Profile): number[][] {
  const boxes: number[][] = [];
  const count = Math.ceil(length / 0.12);
  for (let i = 0; i < count; i += 1) {
    const [u0, u1] = [-length / 2 + (i * length) / count, -length / 2 + ((i + 1) * length) / count];
    const top = deckAt((u0 + u1) / 2);
    boxes.push([u0, top - 0.1, -WIDTH / 2, u1, top, WIDTH / 2]);
    for (const side of [-1, 1]) {
      const [z0, z1] = [(side * WIDTH) / 2, side * (WIDTH / 2 - PARAPET_T)];
      boxes.push([u0, top, Math.min(z0, z1), u1, top + PARAPET_TOP, Math.max(z0, z1)]);
    }
  }
  return boxes;
}

function bridgeStones(profile: Profile, wallColor: string, seed: number): Part[] {
  const { length, deckAt, arch } = profile;
  const parts: Part[] = [];
  const stone = (tone: number) => varyColorBrightness(wallColor, tone);

  // Corps : section pleine, évidée par l'arc. Mortier sombre, vu entre les pierres.
  const section: Polygon = [];
  const STEPS = 20;
  for (let i = 0; i <= STEPS; i += 1) {
    const u = -length / 2 + (i * length) / STEPS;
    section.push([u, -(deckAt(u) - 0.03)]);
  }
  section.push([length / 2, 0.35], [arch.u + arch.half, -RIVER_BED + 0.05], [arch.u + arch.half, -SPRING]);
  const sweep = Math.asin(Math.min(1, arch.half / arch.radius));
  const ARC = 14;
  for (let i = 1; i < ARC; i += 1) {
    const angle = sweep * (1 - (2 * i) / ARC);
    section.push([arch.u + arch.radius * Math.sin(angle), -(arch.y + arch.radius * Math.cos(angle))]);
  }
  section.push([arch.u - arch.half, -SPRING], [arch.u - arch.half, -RIVER_BED + 0.05], [-length / 2, 0.35]);
  // Prisme vertical couché : sa hauteur devient la largeur du pont.
  parts.push(
    part(
      prismGeo(section, WIDTH - 0.04),
      stone(-0.3),
      { roughness: 1 },
      xform([0, 0, -WIDTH / 2 + 0.02], [Math.PI / 2, 0, 0]),
    ),
  );

  // Claveaux d'un seul tenant d'une tête à l'autre : ils forment aussi la voûte.
  const count = 13;
  const wedge = (2 * sweep * (arch.radius + RING / 2)) / count;
  for (let i = 0; i < count; i += 1) {
    const angle = sweep * (((i + 0.5) * 2) / count - 1);
    const key = i === (count - 1) / 2;
    const r = arch.radius + RING / 2 - 0.012 + (key ? 0.012 : 0);
    parts.push(
      part(
        boxGeo(+(wedge - 0.008).toFixed(3), RING + (key ? 0.03 : 0), +(WIDTH + 0.05).toFixed(3)),
        stone(key ? -0.06 : -0.1 - 0.1 * hash3(seed, i, 1)),
        STONE_MAT,
        xform([arch.u + r * Math.sin(angle), arch.y + r * Math.cos(angle), 0], [0, 0, -angle]),
      ),
    );
  }

  // Parement des deux têtes, en assises, entre l'arc et le tablier.
  const COURSE = 0.115;
  const extrados = arch.radius + RING;
  for (const side of [-1, 1]) {
    for (let row = 0; row * COURSE < 1.4; row += 1) {
      const y = RIVER_BED + (row + 0.5) * COURSE;
      for (let u = -length / 2 - 0.2 * hash3(seed, row, 2), i = 0; u < length / 2; i += 1) {
        const w = 0.17 + 0.14 * hash3(seed + row, i, 3 + side);
        const centre = u + w / 2;
        u += w;
        const left = Math.max(centre - w / 2, -length / 2);
        const right = Math.min(centre + w / 2, length / 2);
        if (right - left < 0.05) continue;
        // Sous l'arc, ou déjà au-dessus du tablier : pas de pierre ; à cheval, elle est rognée.
        const inner = Math.min(Math.abs(left - arch.u), Math.abs(right - arch.u));
        const outer = Math.hypot(Math.max(0, inner), Math.max(0, y + COURSE / 2 - arch.y));
        if (outer < extrados && inner < arch.half + RING) continue;
        const top = Math.min(y + COURSE / 2, deckAt(left), deckAt(right));
        const bottom = y - COURSE / 2;
        if (top - bottom < 0.03) continue;
        parts.push({
          ...part(
            stoneBlockGeo(ALL_EDGES),
            stone(-0.16 + 0.2 * hash3(seed + row, i, 7)),
            STONE_MAT,
            xform(
              [(left + right) / 2, (top + bottom) / 2, side * (WIDTH / 2 + 0.005)],
              [0, side > 0 ? 0 : Math.PI, 0],
              [right - left - 0.006, top - bottom - 0.006, 0.05],
            ),
          ),
          rigidNormals: true,
        });
      }
    }
  }

  // Parapets : un rang de pierres, puis un chaperon, qui suivent le dos d'âne.
  const along = (from: number, to: number) => {
    const rise = deckAt(to) - deckAt(from);
    return {
      u: (from + to) / 2,
      y: (deckAt(from) + deckAt(to)) / 2,
      run: Math.hypot(to - from, rise),
      tilt: Math.atan2(rise, to - from),
    };
  };
  const blocks = Math.round(length / 0.27);
  for (const side of [-1, 1]) {
    const z = side * (WIDTH / 2 - PARAPET_T / 2);
    for (let i = 0; i < blocks; i += 1) {
      const at = along(-length / 2 + (i * length) / blocks, -length / 2 + ((i + 1) * length) / blocks);
      const wall = PARAPET_TOP - 0.045;
      parts.push(
        part(
          boxGeo(0.26, +(wall + 0.06).toFixed(3), +PARAPET_T.toFixed(3)),
          stone(-0.14 + 0.14 * hash3(seed, i, 9 + side)),
          STONE_MAT,
          xform([at.u, at.y + wall / 2 - 0.03, z], [0, 0, at.tilt], [(at.run + 0.006) / 0.26, 1, 1]),
        ),
        part(
          boxGeo(0.26, 0.045, +(PARAPET_T + 0.03).toFixed(3)),
          stone(-0.02 + 0.08 * hash3(seed, i, 12 + side)),
          STONE_MAT,
          xform([at.u, at.y + PARAPET_TOP - 0.022, z], [0, 0, at.tilt], [(at.run - 0.006) / 0.26, 1, 1]),
        ),
      );
    }
  }

  // Chaussée : gros pavés en rangs, entre les parapets.
  const rows = Math.round(length / 0.15);
  const inside = WIDTH - 2 * PARAPET_T;
  for (let r = 0; r < rows; r += 1) {
    const at = along(-length / 2 + (r * length) / rows, -length / 2 + ((r + 1) * length) / rows);
    const shift = (r % 2) * 0.5;
    const LANES = 4;
    for (let lane = 0; lane <= LANES; lane += 1) {
      const z0 = Math.max(-inside / 2, -inside / 2 + ((lane - shift) * inside) / LANES);
      const z1 = Math.min(inside / 2, -inside / 2 + ((lane + 1 - shift) * inside) / LANES);
      if (z1 - z0 < 0.03) continue;
      parts.push({
        ...part(
          stoneBlockGeo(ALL_EDGES),
          varyColorBrightness('#9c958a', -0.12 + 0.24 * hash3(seed + r, lane, 17)),
          STONE_MAT,
          mul(
            xform([at.u, at.y - 0.015, (z0 + z1) / 2], [0, 0, at.tilt]),
            xform([0, 0, 0], [-Math.PI / 2, 0, 0], [at.run - 0.01, z1 - z0 - 0.01, 0.04]),
          ),
        ),
        rigidNormals: true,
        lod: 'detail',
      });
    }
  }
  return parts;
}

/**
 * Ponts du village, pièces en repère monde centré sur la case (x, z) du
 * milieu, et volumes de marche (monde, 6 nombres par boîte).
 */
export function bridgeParts(
  sites: readonly BridgeSite[],
  river: River,
  toWorld: (x: number, z: number) => [number, number],
  heightAt: (worldX: number, worldZ: number) => number,
  wallColor: string,
): Array<{ x: number; z: number; parts: Part[]; colliders: number[] }> {
  return sites.map(({ line, from, to }) => {
    const [x, z] = bridgeCell(river, line, Math.round((from + to) / 2));
    const origin = toWorld(x, z);
    /** Monde d'un point du pont : `across` le long du tablier, `side` en largeur. */
    const alongZ = river.axis === 'x';
    const [first, last] = [bridgeCell(river, line, from), bridgeCell(river, line, to)].map((c) => toWorld(...c));
    const start = (alongZ ? first[1] : first[0]) + 0.5 - OVERLAP;
    const end = (alongZ ? last[1] : last[0]) - 0.5 + OVERLAP;
    const fixed = alongZ ? first[0] : first[1];
    return {
      x,
      z,
      ...bridgeBetween({ fixed, start, end, seed: line * 31 + from }, river, origin, heightAt, wallColor),
    };
  });
}

/** Un pont : pièces en repère monde centré sur `origin`, et volumes de marche (monde). */
export function bridgeBetween(
  { fixed, start, end, seed }: BridgeSpan,
  river: River,
  origin: readonly [number, number],
  heightAt: (worldX: number, worldZ: number) => number,
  wallColor: string,
): { parts: Part[]; colliders: number[] } {
  const alongZ = river.axis === 'x';
  const middle = (start + end) / 2;
  const groundAt = (across: number) => (alongZ ? heightAt(fixed, across) : heightAt(across, fixed)) + PAVING_TOP;
  const centre = riverCentre(river, fixed);
  const half = Math.min((river.half + 0.16) * Math.sqrt(1 + centre.slope ** 2), (end - start) / 2 - 0.25);
  const reach = (end - start) / 2 - 0.2 - half;
  const archU = Math.min(reach, Math.max(-reach, centre.across - middle));
  const profile = profileOf(end - start, groundAt(start), groundAt(end), archU, half);

  const parts = bridgeStones(profile, wallColor, seed);
  // u suit +x, ou +z après un quart de tour.
  const place = xform(
    alongZ ? [fixed - origin[0], 0, middle - origin[1]] : [middle - origin[0], 0, fixed - origin[1]],
    [0, alongZ ? -Math.PI / 2 : 0, 0],
  );
  for (const p of parts) p.matrix.premultiply(place);
  const colliders = bridgeBoxes(profile).flatMap(([u0, y0, s0, u1, y1, s1]) =>
    alongZ
      ? [fixed + s0, y0, middle + u0, fixed + s1, y1, middle + u1]
      : [middle + u0, y0, fixed + s0, middle + u1, y1, fixed + s1],
  );
  return { parts, colliders };
}
