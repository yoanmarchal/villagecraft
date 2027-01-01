/**
 * Ville ronde : des anneaux de maisons autour d'une place, séparés par des
 * rues circulaires. Ici, et seulement ici, le passage entre la grille et le
 * monde.
 *
 * La grille reste une grille : `x` est le secteur (le tour se referme, le
 * dernier touche le premier), `z` le rang en partant du centre, `y` l'étage.
 * Le rang `z` couvre les rayons [PLACE_RADIUS + z, PLACE_RADIUS + z + 1]. Chaque
 * rang a son nombre de secteurs, pour que ses cases gardent à peu près une
 * unité de large ; les rangs d'un même anneau ont le même. Entre deux anneaux,
 * un rang de rue : aucune maison n'enjambe deux découpages.
 *
 * Le village se construit donc DROIT, avec les règles et les builders de la
 * ville carrée, dans la « bande » : (X, Z) continus, la case (x, z) couvre
 * [x, x + 1] × [z, z + 1]. La géométrie finale est courbée à la fusion
 * (`bend`, buildVillage.ts). Pur, sans DOM : tourne aussi dans le worker.
 */

import type { GridCell } from './types';
import { cellKey, type CellLookup } from './utils/cellUtils';

/** Nombre d'anneaux : petite, moyenne ou grande ville. */
export const TOWN_RINGS_MAX = 3;

/** Rayon de la place centrale. */
export const PLACE_RADIUS = 2.5;
/** Rangs pavés de la place (`z` négatifs) ; en deçà, le socle du puits. */
export const PLACE_ROWS = 2;

/** Anneaux bâtis : premier rang, nombre de rangs, secteurs. */
const RINGS = [
  { from: 0, depth: 2, sectors: 22 },
  { from: 3, depth: 2, sectors: 41 },
  { from: 6, depth: 3, sectors: 63 },
] as const;

/** Secteurs de l'anneau d'un pivot de cellule, au rayon `pivotRadius`. */
export const ROUND_SECTORS_GLSL = RINGS.slice(0, -1).reduceRight(
  (glsl, { from, depth, sectors }) =>
    `(pivotRadius < ${(PLACE_RADIUS + from + depth + 0.5).toFixed(1)} ? ${sectors.toFixed(1)} : ${glsl})`,
  RINGS[RINGS.length - 1].sectors.toFixed(1),
);

const TURN = 2 * Math.PI;
const modulo = (value: number, n: number) => ((value % n) + n) % n;

/** Secteurs du rang `z`. */
export function sectorsAt(z: number): number {
  const ring = RINGS.find(({ from, depth }) => z >= from && z < from + depth);
  // Rue ou place : des cases d'environ une unité de large, à mi-rang.
  return ring ? ring.sectors : Math.max(1, Math.round(TURN * (PLACE_RADIUS + z + 0.5)));
}

/** Courbe un point (X, Z) de la bande, dans un rang de `sectors` secteurs : sa place dans le monde, et le sin et cos de son angle. */
export function bend(X: number, Z: number, sectors: number): [x: number, z: number, sin: number, cos: number] {
  const angle = (X * TURN) / sectors;
  const sin = Math.sin(angle);
  const cos = Math.cos(angle);
  const r = PLACE_RADIUS + Z;
  return [r * sin, r * cos, sin, cos];
}

export class RoundTown {
  /** Rangs de la grille (rues comprises), et secteurs du rang le plus large. */
  readonly rows: number;
  readonly width: number;
  /** Rayon de la ville, et son diamètre : sa taille, comme le côté d'une ville carrée. */
  readonly radius: number;
  readonly extent: number;

  constructor(readonly rings: number) {
    const last = RINGS[rings - 1];
    this.rows = last.from + last.depth;
    this.width = last.sectors;
    this.radius = PLACE_RADIUS + this.rows;
    this.extent = 2 * this.radius;
  }

  /** Anneau bâti du rang `z`, ou −1 (rue, place, dehors). */
  ringAt(z: number): number {
    return RINGS.findIndex(({ from, depth }, i) => i < this.rings && z >= from && z < from + depth);
  }

  /** La case se bâtit : dans un anneau, secteur dans le tour. */
  isLot(x: number, z: number): boolean {
    return this.ringAt(z) >= 0 && x >= 0 && x < sectorsAt(z);
  }

  /** La case fait partie de la ville : lot, rue ou place. */
  has(z: number): boolean {
    return z >= -PLACE_ROWS && z < this.rows;
  }

  /** Secteur ramené dans le tour. */
  wrap(x: number, z: number): number {
    return modulo(x, sectorsAt(z));
  }

  /** Case voisine : le tour se referme, et d'un rang à l'autre on reste au même angle. */
  neighbour(x: number, z: number, dx: number, dz: number): [x: number, z: number] {
    const row = z + dz;
    const from = sectorsAt(z);
    const to = sectorsAt(row);
    return [this.wrap((from === to ? x : Math.floor(((x + 0.5) * to) / from)) + dx, row), row];
  }

  /** Part de ville où ranger la géométrie d'une case (chunk de rendu) : l'anneau, et un arc d’environ 6 cases. */
  sliceOf(x: number, z: number): string {
    const ring = Math.max(
      0,
      RINGS.findIndex(({ from, depth }) => z < from + depth),
    );
    const slices = Math.round(RINGS[ring].sectors / 6);
    return `r${ring},${Math.floor((this.wrap(x, z) * slices) / sectorsAt(z))}`;
  }

  /** Toutes les cases de la ville, rues et place comprises. */
  columns(): Array<[x: number, z: number]> {
    const list: Array<[number, number]> = [];
    for (let z = -PLACE_ROWS; z < this.rows; z += 1) for (let x = 0; x < sectorsAt(z); x += 1) list.push([x, z]);
    return list;
  }

  /** Point du monde au décalage (lx, lz) du centre de la case (x, z). */
  point(x: number, z: number, lx = 0, lz = 0): [x: number, z: number] {
    const [wx, wz] = bend(x + 0.5 + lx, z + 0.5 + lz, sectorsAt(z));
    return [wx, wz];
  }

  /** Case sous un point du monde (pas forcément dans la ville : voir `has`, `isLot`). */
  cellAt(worldX: number, worldZ: number): { x: number; z: number } {
    const z = Math.floor(Math.hypot(worldX, worldZ) - PLACE_RADIUS);
    const sectors = sectorsAt(z);
    const X = (modulo(Math.atan2(worldX, worldZ), TURN) * sectors) / TURN;
    return { x: Math.min(sectors - 1, Math.floor(X)), z };
  }

  /**
   * Cellules « dépliées », et leur voisinage. Les builders lisent `x ± 1` :
   * dans la bande, un bâtiment à cheval sur la couture du tour aurait ses deux
   * moitiés aux deux bouts. Chaque bâtiment reçoit donc des `x` qui se suivent
   * (quitte à dépasser le tour), et le voisinage contient les images de toute
   * cellule un tour avant et après. Un bâtiment qui fait le tour complet est
   * coupé sous une arche s'il en a une.
   */
  unroll(cells: readonly GridCell[]): { cells: GridCell[]; lookup: CellLookup } {
    const grounded = new Map<string, boolean>();
    for (const { x, y, z } of cells) grounded.set(`${x},${z}`, y === 0 || (grounded.get(`${x},${z}`) ?? false));

    const shifted = new Map<string, number>();
    for (const start of grounded.keys()) {
      if (shifted.has(start)) continue;
      const [x0, z0] = start.split(',').map(Number);
      const sectors = sectorsAt(z0);
      const group: Array<[x: number, z: number]> = [[x0, z0]];
      shifted.set(start, x0);
      let closed = false;
      for (let i = 0; i < group.length; i += 1) {
        const [x, z] = group[i];
        for (const [dx, dz] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const key = `${modulo(x + dx, sectors)},${z + dz}`;
          if (!grounded.has(key)) continue;
          const known = shifted.get(key);
          if (known === undefined) {
            shifted.set(key, x + dx);
            group.push([x + dx, z + dz]);
          } else if (known !== x + dx) closed = true;
        }
      }
      if (closed) {
        const inTour = group.map(([x, z]): [number, number] => [modulo(x, sectors), z]);
        const built = new Set(inTour.filter(([x, z]) => grounded.get(`${x},${z}`)).map(([x]) => x));
        const cut = Math.max(
          0,
          Array.from({ length: sectors }, (_, x) => x).findIndex((x) => !built.has(x)),
        );
        for (const [x, z] of inTour) shifted.set(`${x},${z}`, x < cut ? x + sectors : x);
      } else {
        const first = Math.min(...group.map(([x]) => x));
        const turn = Math.floor(first / sectors) * sectors;
        for (const [x, z] of group) shifted.set(`${modulo(x, sectors)},${z}`, x - turn);
      }
    }

    const lookup: CellLookup = {};
    for (const cell of cells) {
      const sectors = sectorsAt(cell.z);
      for (let turn = -1; turn <= 2; turn += 1) {
        const x = cell.x + turn * sectors;
        lookup[cellKey(x, cell.y, cell.z)] = { ...cell, x };
      }
    }
    const unrolled = cells.map((cell) => {
      const own = { ...cell, x: shifted.get(`${cell.x},${cell.z}`)! };
      lookup[cellKey(own.x, own.y, own.z)] = own;
      return own;
    });
    return { cells: unrolled, lookup };
  }
}

const towns = Array.from({ length: TOWN_RINGS_MAX }, (_, i) => new RoundTown(i + 1));

/** La ville de `rings` anneaux (toujours le même objet) ; null pour 0 ou rien : ville carrée. */
export function roundTown(rings: number | undefined): RoundTown | null {
  return rings ? (towns[rings - 1] ?? null) : null;
}
