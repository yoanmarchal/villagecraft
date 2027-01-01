/**
 * Paysage autour du village : relief lointain et semis d'arbres. Pur et
 * déterministe (mêmes paramètres → même paysage), sans three.js : utilisé par
 * `Terrain.tsx` et `Trees.tsx`, et testé.
 *
 * Hors du relief propre au village (relief.ts, qui s'éteint à ses abords), le
 * terrain est parfaitement plat jusqu'à `flatRadius` (toute la zone où la
 * caméra peut orbiter : elle ne doit jamais passer sous une colline), puis
 * ondule doucement vers l'horizon, où le brouillard le fond dans le ciel.
 */

import { createValueNoise } from '../utils/noise';
import { FLAT_RELIEF, reliefHeight, type Relief } from './relief';
import { BANK, riverCentre, riverDistance, WATER_LEVEL, type River } from './river';

const hillNoise = createValueNoise(7919);
const forestNoise = createValueNoise(104729);
const speciesNoise = createValueNoise(1299709);

const smoothstep = (edge0: number, edge1: number, value: number) => {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/** Hash entier → [0, 1), stable (jamais Math.random : le paysage ne doit pas changer d'un rendu à l'autre). */
export function hash2(x: number, z: number, salt: number): number {
  let h = Math.imul(x, 374761393) ^ Math.imul(z, 668265263) ^ Math.imul(salt, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Hauteur du terrain en (x, z) monde : 0 jusqu'à `flatRadius`, collines au-delà. */
export function terrainHeight(x: number, z: number, flatRadius: number): number {
  const r = Math.hypot(x, z);
  if (r <= flatRadius) return 0;
  const rise = smoothstep(flatRadius, flatRadius * 2.2, r);
  // Longueur d'onde proportionnelle à la scène : les collines gardent leur allure sur une grande grille.
  const frequency = 1.4 / flatRadius;
  return rise * hillNoise(x * frequency + 31.7, z * frequency + 11.3) * flatRadius * 0.22;
}

/** Part des collines que garde le voisinage de la rivière : elle coule au fond d'une vallée, jamais sous une butte. */
export function valleyShare(x: number, z: number, flatRadius: number, river: River | null): number {
  if (!river) return 1;
  const bank = river.half + BANK;
  return smoothstep(bank + 2, bank + 2 + flatRadius * 0.7, riverDistance(river, x, z));
}

/**
 * Hauteur du sol en (x, z) monde, relief du village compris (relief.ts) : il
 * s'éteint bien avant `flatRadius`, les deux ne se recouvrent pas.
 */
export function groundHeight(x: number, z: number, flatRadius: number, relief: Relief): number {
  return terrainHeight(x, z, flatRadius) * valleyShare(x, z, flatRadius, relief.river) + reliefHeight(x, z, relief);
}

/** Feuillu étalé, feuillu élancé, sapin, pin à plateaux. */
export type TreeKind = 'broadleaf' | 'slender' | 'conifer' | 'pine';
/** Ce qui pousse ou affleure entre les arbres. */
export type UndergrowthKind = 'bush' | 'rock' | 'grass' | 'bloom';
export type LandscapeKind = TreeKind | UndergrowthKind;

export interface LandscapeInstance<Kind extends LandscapeKind = LandscapeKind> {
  kind: Kind;
  x: number;
  y: number;
  z: number;
  /** Échelle uniforme (1 = arbre de référence, ~2,6 unités de haut). */
  scale: number;
  /** Rotation autour de la verticale, en radians. */
  rotation: number;
  /** Variation de teinte du feuillage, dans [0, 1). */
  tint: number;
}

export type TreeInstance = LandscapeInstance<TreeKind>;

/**
 * Tronc de chaque essence, dans le repère de l'arbre (avant mise à
 * l'échelle) : rayons au pied et en tête, hauteur. Partagé par le rendu
 * (Trees.tsx) et les collisions du promeneur (walk/treeColliders.ts).
 */
export const TREE_TRUNKS: Record<TreeKind, { radius: number; top: number; height: number }> = {
  broadleaf: { radius: 0.15, top: 0.075, height: 1.25 },
  slender: { radius: 0.11, top: 0.06, height: 1.4 },
  conifer: { radius: 0.1, top: 0.045, height: 1 },
  pine: { radius: 0.11, top: 0.06, height: 1.9 },
};

/** Boîte d'un rocher à l'échelle 1 (repère local), pour le rendu et les collisions. */
export const ROCK_SIZE = { radius: 0.34, height: 0.36 };

/** Échelle d'un arbre : horizontale (`girth`, son tronc s'épaissit avec la teinte) et verticale. */
export function treeScale(tree: Pick<LandscapeInstance, 'kind' | 'scale' | 'tint'>): { girth: number; height: number } {
  if (tree.kind !== 'conifer') return { girth: tree.scale * (0.85 + tree.tint * 0.3), height: tree.scale };
  // Du sapin en colonne au sapin trapu : sans cela, une sapinière répète une seule silhouette.
  const slim = (tree.tint * 13) % 1;
  return { girth: tree.scale * (1.25 - 0.6 * slim), height: tree.scale * (1 + 0.4 * slim) };
}

/** Les arbres ne s'approchent pas à moins de cette distance (en cases) du bord de la grille. */
export const TREE_CLEARANCE = 2.5;
/** Maille du semis : dans un bosquet, les houppiers se touchent. */
const TREE_SPACING = 1.9;
/** Distance au village (cases) jusqu'où les bosquets sont pleins. */
const THICK_REACH = 28;
/** Plafond du nombre d'arbres, quelle que soit l'étendue du paysage. */
export const MAX_TREES = 2600;

/**
 * Semis d'arbres hors de la grille : bosquets (bruit basse fréquence), rares
 * près du village — ils masqueraient les façades vues en rase-mottes — puis
 * de plus en plus denses, jusqu'à `reach`.
 */
export function scatterTrees(
  gridSize: number,
  flatRadius: number,
  reach: number,
  relief: Relief = FLAT_RELIEF,
): TreeInstance[] {
  const half = gridSize / 2;
  const spacing = TREE_SPACING;
  /** Part des arbres gardée à l'horizon : moindre sur un grand paysage, pour un nombre borné. */
  const horizon = 0.06 * Math.min(1, (150 / reach) ** 2);
  const steps = Math.ceil(reach / spacing);
  const trees: TreeInstance[] = [];

  for (let iz = -steps; iz <= steps; iz += 1) {
    for (let ix = -steps; ix <= steps; ix += 1) {
      const x = (ix + (hash2(ix, iz, 1) - 0.5) * 0.9) * spacing;
      const z = (iz + (hash2(ix, iz, 2) - 0.5) * 0.9) * spacing;
      if (Math.hypot(x, z) > reach) continue;
      const edge = Math.max(Math.abs(x), Math.abs(z)) - half;
      if (edge < TREE_CLEARANCE) continue;
      if (relief.river && riverDistance(relief.river, x, z) < relief.river.half + BANK + 0.4) continue;

      const grove = smoothstep(0.5, 0.6, forestNoise(x * 0.045, z * 0.045));
      const approach = 0.1 + 0.9 * smoothstep(0, 12, edge - TREE_CLEARANCE);
      // Le nombre d'arbres reste borné : la brume cache que le lointain s'éclaircit.
      const far = Math.min(1, (THICK_REACH / Math.max(1, edge)) ** 2) * (1 - horizon) + horizon;
      if (hash2(ix, iz, 3) > approach * far * (0.012 + 0.8 * grove)) continue;

      const conifer = speciesNoise(x * 0.03, z * 0.03) + (hash2(ix, iz, 4) - 0.5) * 0.42 > 0.64;
      trees.push({
        kind: conifer
          ? hash2(ix, iz, 9) < 0.3
            ? 'pine'
            : 'conifer'
          : hash2(ix, iz, 8) < 0.35
            ? 'slender'
            : 'broadleaf',
        x,
        y: groundHeight(x, z, flatRadius, relief),
        z,
        scale: 0.75 + hash2(ix, iz, 5) * 0.6,
        rotation: hash2(ix, iz, 6) * Math.PI * 2,
        tint: hash2(ix, iz, 7),
      });
      if (trees.length >= MAX_TREES) return trees;
    }
  }
  return trees;
}

/** Rien ne pousse plus près du bord de la grille (cases) : on y passe, et un buisson masquerait les façades. */
const UNDERGROWTH_CLEARANCE: Record<UndergrowthKind, number> = { bush: 3, rock: 2.5, grass: 0.8, bloom: 0.8 };
/** Au-delà (cases depuis le bord de la grille), la brume et la distance effacent ces détails. */
const UNDERGROWTH_REACH = 42;
const UNDERGROWTH_SPACING = 0.95;
const thicketNoise = createValueNoise(611953);
const rubbleNoise = createValueNoise(86028121);

/**
 * Entre les arbres : buissons en lisière des bosquets et en fourrés, rochers
 * par affleurements, herbes hautes et fleurs par plaques. Sans eux, la prairie
 * est un tapis vide entre le village et l'horizon.
 */
export function scatterUndergrowth(
  gridSize: number,
  flatRadius: number,
  relief: Relief = FLAT_RELIEF,
): Array<LandscapeInstance<UndergrowthKind>> {
  const half = gridSize / 2;
  const steps = Math.ceil((half + UNDERGROWTH_REACH) / UNDERGROWTH_SPACING);
  const found: Array<LandscapeInstance<UndergrowthKind>> = [];
  for (let iz = -steps; iz <= steps; iz += 1) {
    for (let ix = -steps; ix <= steps; ix += 1) {
      const x = (ix + hash2(ix, iz, 31) - 0.5) * UNDERGROWTH_SPACING;
      const z = (iz + hash2(ix, iz, 32) - 0.5) * UNDERGROWTH_SPACING;
      const edge = Math.max(Math.abs(x), Math.abs(z)) - half;
      if (edge < 0 || Math.hypot(x, z) > half + UNDERGROWTH_REACH) continue;
      if (relief.river && riverDistance(relief.river, x, z) < relief.river.half + BANK) continue;

      const forest = forestNoise(x * 0.045, z * 0.045);
      const fringe = smoothstep(0.4, 0.5, forest) * (1 - smoothstep(0.54, 0.62, forest));
      const thicket = smoothstep(0.66, 0.74, thicketNoise(x * 0.11, z * 0.11));
      const rubble = smoothstep(0.72, 0.8, rubbleNoise(x * 0.12, z * 0.12));
      const meadow = smoothstep(0.42, 0.72, thicketNoise(x * 0.21 + 40, z * 0.21 + 9));
      const flowers = smoothstep(0.55, 0.68, rubbleNoise(x * 0.15 + 23, z * 0.15 + 71));
      // Plus clairsemé au loin : là-bas, seul un point sur deux se distingue encore.
      const far = 1 - 0.75 * smoothstep(6, UNDERGROWTH_REACH, edge);

      const chances: Array<[UndergrowthKind, number]> = [
        ['bush', 0.004 + 0.07 * fringe + 0.5 * thicket],
        ['rock', 0.005 + 0.3 * rubble],
        ['bloom', 0.5 * flowers],
        ['grass', 0.03 + 0.4 * meadow],
      ];
      let draw = hash2(ix, iz, 33) / far;
      const pick = chances.find(([, chance]) => (draw -= chance) < 0);
      if (!pick || edge < UNDERGROWTH_CLEARANCE[pick[0]]) continue;
      const size = hash2(ix, iz, 34);
      found.push({
        kind: pick[0],
        x,
        y: groundHeight(x, z, flatRadius, relief),
        z,
        // Beaucoup de petits, quelques gros.
        scale: 0.55 + 1.15 * size * size,
        rotation: hash2(ix, iz, 35) * Math.PI * 2,
        tint: hash2(ix, iz, 36),
      });
    }
  }
  if (relief.river) found.push(...scatterShore(relief.river, half + UNDERGROWTH_REACH, flatRadius, relief));
  return found;
}

/** Pas du semis des rives, le long du courant. */
const SHORE_SPACING = 0.3;

/** Roseaux par touffes et galets au bord de l'eau, sur les deux rives — dans le village aussi. */
function scatterShore(
  river: River,
  reach: number,
  flatRadius: number,
  relief: Relief,
): Array<LandscapeInstance<UndergrowthKind>> {
  const found: Array<LandscapeInstance<UndergrowthKind>> = [];
  const steps = Math.ceil(reach / SHORE_SPACING);
  for (const side of [-1, 1]) {
    for (let i = -steps; i <= steps; i += 1) {
      const along = (i + hash2(i, side, 41) - 0.5) * SHORE_SPACING;
      const reeds = smoothstep(0.5, 0.66, thicketNoise(along * 0.5, side * 17));
      const draw = hash2(i, side, 42);
      const rock = draw > 0.95;
      if (!rock && draw > 0.7 * reeds) continue;
      const { across, slope } = riverCentre(river, along);
      const out = river.half + (rock ? 0.02 : -0.14) + 0.3 * hash2(i, side, 43);
      const over = across + side * out * Math.sqrt(1 + slope * slope);
      const [x, z] = river.axis === 'x' ? [along, over] : [over, along];
      const y = groundHeight(x, z, flatRadius, relief);
      // Berge relevée ou creusée à la main : le bord de l'eau n'est plus là.
      if (y < WATER_LEVEL - 0.12 || y > WATER_LEVEL + 0.25) continue;
      found.push({
        kind: rock ? 'rock' : 'grass',
        x,
        y,
        z,
        scale: rock ? 0.25 + 0.4 * hash2(i, side, 44) : 0.7 + 0.7 * hash2(i, side, 44),
        rotation: hash2(i, side, 45) * Math.PI * 2,
        tint: hash2(i, side, 46),
      });
    }
  }
  return found;
}
