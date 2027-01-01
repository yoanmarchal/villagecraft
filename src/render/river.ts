/**
 * Rivière à travers le village : un lit presque droit, selon X ou Z, qui
 * serpente doucement près du centre de la grille et file jusqu'à l'horizon.
 * Tout se déduit de la graine du terrain et de la taille de la grille ; le
 * village ne retient que sa présence (`TerrainShape.river`).
 *
 * Deux sinusoïdes, comme le relief : `RIVER_GLSL` est la jumelle de
 * `riverHeight()` — changer les deux ensemble. Pur et déterministe.
 */

import type { TerrainShape } from '../terrainShape';
import { bend, PLACE_RADIUS, PLACE_ROWS, sectorsAt, type RoundTown } from '../town';
import { seededRandom } from '../utils/noise';

export interface River {
  /** Axe monde que suit le courant. */
  axis: 'x' | 'z';
  /** Décalage de la ligne médiane par rapport au centre du village. */
  offset: number;
  /** Méandres : amplitude, nombre d'onde, phase. */
  bends: ReadonlyArray<readonly [a: number, k: number, phase: number]>;
  /** Demi-largeur de l'eau. */
  half: number;
}

/** Niveau de l'eau et fond du lit (y monde) ; les rives sont à 0. */
export const WATER_LEVEL = -0.28;
export const RIVER_BED = -0.72;
/** Largeur de la berge, du bord de l'eau au terrain plat. */
export const BANK = 0.5;
/** Début de la pente, en deçà du bord de l'eau. */
const BED_EDGE = 0.45;
/** Au-delà de la berge, le relief reste plat sur `PLAIN`, puis revient sur `PLAIN_FADE`. */
const PLAIN = 1.5;
const PLAIN_FADE = 4;
/** Demi-largeur de la nappe d'eau au-delà du bord : creuser la rive, jusque-là, la fait entrer. */
export const WATER_MARGIN = BANK + PLAIN;
/** Part basse de la berge que les pavés ne couvrent pas. */
const PAVED_BANK = 0.12;

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export function riverFor(gridSize: number, shape: TerrainShape, town: RoundTown | null = null): River | null {
  if (!shape.river) return null;
  const random = seededRandom((shape.seed ^ 0x52495645) >>> 0);
  // Une petite grille garde une place à bâtir de chaque côté.
  const room = Math.min(1, gridSize / 12);
  const axis = random() < 0.5 ? 'x' : 'z';
  return {
    axis,
    // Sur une très petite grille, l'eau longe un bord : au milieu, elle prendrait tout.
    // Ville ronde : elle passe à côté de la place, pas dans son puits.
    offset: town
      ? (random() < 0.5 ? -1 : 1) * (PLACE_RADIUS + ROUND_OFFSET)
      : gridSize < 5
        ? random() < 0.5
          ? -0.85
          : 0.85
        : (random() - 0.5) * 2.4 * room,
    bends: [
      [1.15 * room * (0.7 + 0.3 * random()), (2 * Math.PI) / (26 + 10 * random()), random() * 2 * Math.PI],
      [0.3 * room, (2 * Math.PI) / (15 + 4 * random()), random() * 2 * Math.PI],
    ],
    half: Math.max(0.45, room),
  };
}

/** Ligne médiane : position en travers, et pente, à l'abscisse `along`. */
export function riverCentre(river: River, along: number): { across: number; slope: number } {
  let across = river.offset;
  let slope = 0;
  for (const [a, k, phase] of river.bends) {
    across += a * Math.sin(k * along + phase);
    slope += a * k * Math.cos(k * along + phase);
  }
  return { across, slope };
}

/** Distance (approchée, exacte sur un tronçon droit) du point monde à la ligne médiane. */
export function riverDistance(river: River, x: number, z: number): number {
  const [along, side] = river.axis === 'x' ? [x, z] : [z, x];
  const { across, slope } = riverCentre(river, along);
  return Math.abs(side - across) / Math.sqrt(1 + slope * slope);
}

/** Hauteur du terrain en (x, z), lit et berges compris, là où le relief seul donnerait `height`. */
export function riverHeight(height: number, x: number, z: number, river: River): number {
  const d = riverDistance(river, x, z) - river.half;
  const plain = height * smoothstep(WATER_MARGIN, WATER_MARGIN + PLAIN_FADE, d);
  const carve = 1 - smoothstep(-BED_EDGE, BANK, d);
  return plain + (RIVER_BED - plain) * carve;
}

/** Niveau de l'eau en (x, z), ou −∞ hors de la nappe. */
export function waterLevelAt(river: River | null, x: number, z: number): number {
  return river && riverDistance(river, x, z) < river.half + WATER_MARGIN ? WATER_LEVEL : -Infinity;
}

const cellCache = new WeakMap<River, Map<string, Set<string>>>();

/** Ville ronde : ligne médiane de la rivière, au-delà du bord de la place. */
const ROUND_OFFSET = 0.9;

/** Cases ("x,z") de la grille que l'eau ou ses berges recouvrent : ni pavées, ni bâties à la génération. */
export function riverCells(
  river: River | null,
  width: number,
  depth: number,
  town: RoundTown | null = null,
): ReadonlySet<string> {
  if (!river) return new Set();
  const byExtent = cellCache.get(river) ?? new Map<string, Set<string>>();
  cellCache.set(river, byExtent);
  const extent = `${width}x${depth}${town ? 'r' : ''}`;
  let cells = byExtent.get(extent);
  if (cells) return cells;
  cells = new Set();
  const reach = river.half + BANK - PAVED_BANK;
  // Ville ronde : rues et place comprises (rangs négatifs).
  for (let z = -PLACE_ROWS; town && z < town.rows; z += 1) {
    const sectors = sectorsAt(z);
    for (let x = 0; x < sectors; x += 1) {
      let nearest = Infinity;
      for (let i = 0; i <= 4; i += 1)
        for (let j = 0; j <= 4; j += 1) {
          const [wx, wz] = bend(x + i / 4, z + j / 4, sectors);
          nearest = Math.min(nearest, riverDistance(river, wx, wz));
        }
      if (nearest < reach) cells.add(`${x},${z}`);
    }
  }
  for (let x = 0; !town && x < width; x += 1) {
    for (let z = 0; z < depth; z += 1) {
      let nearest = Infinity;
      for (let i = 0; i <= 4; i += 1)
        for (let j = 0; j <= 4; j += 1)
          nearest = Math.min(nearest, riverDistance(river, x - width / 2 + i / 4, z - depth / 2 + j / 4));
      if (nearest < reach) cells.add(`${x},${z}`);
    }
  }
  byExtent.set(extent, cells);
  return cells;
}

/** Passage de la place d'une ville ronde vers l'autre rive ("x,z") : laissé libre à la génération, pour un pont. */
export function townCrossing(river: River | null, town: RoundTown): ReadonlySet<string> {
  const cells = new Set<string>();
  if (!river) return cells;
  const side = Math.sign(river.offset);
  const far = Math.abs(riverCentre(river, 0).across) + river.half + CROSSING_LANDING;
  for (let along = -CROSSING_HALF; along <= CROSSING_HALF; along += CROSSING_HALF / 4) {
    for (let across = 1; across <= far; across += 0.2) {
      const { x, z } = river.axis === 'x' ? town.cellAt(along, side * across) : town.cellAt(side * across, along);
      cells.add(`${x},${z}`);
    }
  }
  return cells;
}

/** Demi-largeur de ce passage, et ce qu'il dégage au-delà de l'eau : berge, case entamée par elle, tête de pont. */
const CROSSING_HALF = 0.7;
const CROSSING_LANDING = 2.4;

/** Nombre de méandres (taille du tableau d'uniforms). */
export const BEND_COUNT = 2;

/** `vcRiverHeight(hauteur du relief, xz monde)` : jumelle de `riverHeight`.
 * Compilée seulement sous `VC_RIVER` (`setRiverShader`) : évaluée à chaque
 * pixel du sol et des murs, elle coûtait ~15 % d'images/s aux villages à sec. */
export const RIVER_GLSL = `
  #ifdef VC_RIVER
  // (demi-largeur, décalage, 1 si le courant suit z)
  uniform vec3 uRiver;
  // Par méandre : (amplitude, nombre d'onde, phase)
  uniform vec3 uRiverBends[${BEND_COUNT}];

  float vcRiverDistance(vec2 p) {
    vec2 q = mix(p, p.yx, uRiver.z);
    float across = uRiver.y;
    float slope = 0.0;
    for (int i = 0; i < ${BEND_COUNT}; i++) {
      vec3 bend = uRiverBends[i];
      across += bend.x * sin(bend.y * q.x + bend.z);
      slope += bend.x * bend.y * cos(bend.y * q.x + bend.z);
    }
    return abs(q.y - across) / sqrt(1.0 + slope * slope);
  }

  float vcRiverHeight(float height, vec2 p) {
    float d = vcRiverDistance(p) - uRiver.x;
    float plain = height * smoothstep(${WATER_MARGIN.toFixed(3)}, ${(WATER_MARGIN + PLAIN_FADE).toFixed(3)}, d);
    float carve = 1.0 - smoothstep(${(-BED_EDGE).toFixed(3)}, ${BANK.toFixed(3)}, d);
    return mix(plain, ${RIVER_BED.toFixed(3)}, carve);
  }
  #else
  float vcRiverHeight(float height, vec2 p) {
    return height;
  }
  #endif
`;
