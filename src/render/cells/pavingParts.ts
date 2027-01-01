/**
 * Sol pavé : toute case vide au sol de la grille reçoit des pavés — rues,
 * passages sous les arches, cours et places ; hors de la grille, l'herbe du
 * terrain. Le décor (propsParts.ts) se pose dessus, hors des rues. Calculé à
 * chaque reconstruction, comme le reste.
 *
 * Chaque pavé est un vrai bloc aux arêtes arrondies (`stoneBlockGeo`, 12
 * sommets), posé à plat, bien d'aplomb : rangs réguliers en travers de la
 * rue, pavés de longueurs variables, joints décalés d'un rang à l'autre,
 * hauteurs et teintes légèrement inégales. Comme pour les murs
 * (masonryParts.ts), l'appareil est calculé dans le repère de la GRILLE : un
 * pavé à cheval sur deux cases est dessiné pour moitié par chacune, et une
 * rue ne montre aucune limite de case.
 *
 * En lisière d'herbe, le pavage se défait : le lit de pose s'arrête en
 * retrait et une partie des pavés du bord manque, l'herbe poussant entre
 * les autres — plus de bord tiré au cordeau.
 */

import * as THREE from 'three';
import { hasOccupiedCell, type CellLookup } from '../../utils/cellUtils';
import { boxGeo, STONE_EDGE, stoneBlockGeo } from '../geometryCache';
import { mul, part, xform, type Part } from '../parts';
import { drapeMatrix, type HeightFn } from './drape';
import { sectorsAt, type RoundTown } from '../../town';

/** Lit de terre et de sable, visible entre les pavés. */
const BEDDING_COLOR = '#5f574c';
/** Pavage vu de loin, sans ses pavés (détail masqué) : leur teinte moyenne. */
const FAR_PAVING_COLOR = '#9c958a';
const BEDDING_H = 0.014;
/** Teintes des pavés : grès gris, plus ou moins chaud, plus ou moins clair. */
const COBBLE_TONES = ['#a39c90', '#958f86', '#aea597', '#8c877f', '#9f9585', '#b3ab9e', '#857f76'];
/** Rangs par case, en travers (selon z) ; ils tombent juste sur les limites de case. */
const ROWS = 7;
/** Joint entre deux pavés. */
const JOINT = 0.014;
/** Hauteur d'un pavé au-dessus du sol : chacun la sienne. */
const HEIGHT_MIN = 0.03;
const HEIGHT_MAX = 0.044;
/** Dessus du pavage (le plus haut des pavés) : le décor se pose à cette hauteur, jamais dedans. */
export const PAVING_TOP = HEIGHT_MAX;
/** Enfoncement dans le sol (évite un jour sous le pavé). */
const SUNK = 0.006;
/** Largeur de la lisière, côté herbe, où le pavage se défait ; part des pavés qui y manquent. */
const FRINGE = 0.17;
const FRINGE_MISSING = 0.42;
/** Retrait du lit de pose côté herbe : toute la lisière, pour que l'herbe (et non la terre) se voie là où un pavé manque. */
const BEDDING_INSET = FRINGE;
/** En deçà, un bout de pavé (reste d'une coupe en limite de case) n'est pas posé. */
const MIN_PIECE = 0.03;
/**
 * Terrain en pente : le lit de pose est découpé en dalles (par côté de case),
 * chacune couchée sur la pente — une seule dalle plane décollerait du sol
 * courbe, ou s'y enfoncerait.
 */
const BEDDING_PATCHES = 3;
/** Ville ronde : dalles du lit de pose sur un tour complet (un pas de 6°). */
const BEND_PATCHES = 60;

/** Hash entier → [0, 1), stable (jamais Math.random : même village → mêmes pavés). */
function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Abscisse (repère grille) du joint n° c du rang `row` : module et décalage propres à chaque rang. */
function cobbleHead(c: number, row: number): number {
  const width = 0.13 + 0.05 * hash3(row, 1, 5);
  return (c + hash3(row, 2, 5) + (hash3(c, row, 7) - 0.5) * 0.4) * width;
}

function columnAt(u: number, row: number): number {
  const width = 0.13 + 0.05 * hash3(row, 1, 5);
  let c = Math.floor(u / width - hash3(row, 2, 5));
  while (cobbleHead(c, row) > u) c -= 1;
  while (cobbleHead(c + 1, row) <= u) c += 1;
  return c;
}

/**
 * Gros pavé, sur deux rangs : un sur cinq environ, dans un rang sur deux
 * (rangs 0, 2, 4 de la case — jamais le dernier, il déborderait sur la case
 * suivante). Le rang d'après s'interrompt à son endroit : sans eux, les
 * joints des rangs traçaient de longues lignes droites d'un bout à l'autre
 * de la rue.
 */
const isBig = (column: number, row: number, r: number) => r % 2 === 0 && r < ROWS - 2 && hash3(column, row, 19) < 0.2;

/** Bloc posé à plat : son épaisseur (z local) devient la verticale. */
const FLAT = new THREE.Matrix4().makeRotationX(-Math.PI / 2);

/** Emprise de la grille ; `wet` : cases de la rivière (river.ts), ni pavées ni meublées. */
export interface PavedExtent {
  width: number;
  depth: number;
  wet?: ReadonlySet<string>;
  /** Têtes de pont et pied du ponton : pavés, mais laissés dégagés comme une rue. */
  landings?: ReadonlySet<string>;
  /** Ville ronde (town.ts) : ses cases remplacent le rectangle `width` × `depth`. */
  town?: RoundTown | null;
}

/** Toutes les cases de la ville, rues et place d'une ville ronde comprises. */
export function townColumns({ width, depth, town }: PavedExtent): Array<[x: number, z: number]> {
  if (town) return town.columns();
  const list: Array<[number, number]> = [];
  for (let x = 0; x < width; x += 1) for (let z = 0; z < depth; z += 1) list.push([x, z]);
  return list;
}

/**
 * Rues ("x,z") : les cases vides au sol qui touchent un bâtiment, diagonales
 * comprises, et celles sous une arche. Pavées comme le reste, mais le décor
 * les laisse dégagées — comme la rivière, comptée ici.
 */
export function streetCells(lookup: CellLookup, extent: PavedExtent): Set<string> {
  const { wet, landings, town } = extent;
  const builtAt = (x: number, z: number) => hasOccupiedCell(lookup, x, 0, z);
  const streets = new Set<string>([...(wet ?? []), ...(landings ?? [])]);
  for (const [x, z] of townColumns(extent)) {
    if (builtAt(x, z)) continue;
    // Sous une arche (rue large : la case du milieu ne touche aucun bâtiment) ; rues circulaires et place d'une ville ronde.
    let nearBuilding = hasOccupiedCell(lookup, x, 1, z) || (!!town && !town.isLot(x, z));
    for (let dx = -1; dx <= 1 && !nearBuilding; dx += 1) {
      for (let dz = -1; dz <= 1 && !nearBuilding; dz += 1) {
        nearBuilding = builtAt(x + dx, z + dz);
      }
    }
    if (nearBuilding) streets.add(`${x},${z}`);
  }
  return streets;
}

/** Cases pavées ("x,z") : toutes les cases vides au sol de la grille, hors de la rivière. */
export function pavedCells(lookup: CellLookup, extent: PavedExtent): Set<string> {
  const paved = new Set<string>();
  for (const [x, z] of townColumns(extent)) {
    if (!hasOccupiedCell(lookup, x, 0, z) && !extent.wet?.has(`${x},${z}`)) paved.add(`${x},${z}`);
  }
  return paved;
}

/** La case reçoit du décor (propsParts.ts) : pavée, hors des rues — ni bâtie, ni sous une arche. */
export function isYardCell(lookup: CellLookup, streets: Set<string>, x: number, z: number): boolean {
  return !streets.has(`${x},${z}`) && !hasOccupiedCell(lookup, x, 0, z) && !hasOccupiedCell(lookup, x, 1, z);
}

export function pavingParts(
  lookup: CellLookup,
  ground: PavedExtent,
  /** Terrain en pente : hauteur du sol autour de chaque case (absent : sol plat à y = 0). */
  groundOf?: (x: number, z: number) => HeightFn,
  /**
   * Réutilisation : les pavés d'une case ne dépendent que d'elle, de ses
   * quatre voisines (`signature` : herbe, rue) et du terrain. Si `reuse`
   * répond oui, la case est rendue sans ses pièces (`parts` vide), à reprendre
   * du cache de l'appelant.
   */
  reuse?: (x: number, z: number, signature: string) => boolean,
): Array<{ x: number; z: number; signature: string; parts: Part[] }> {
  const builtAt = (x: number, z: number) => hasOccupiedCell(lookup, x, 0, z);
  // Cases pavées d'abord : la lisière dépend des voisines.
  const paved = pavedCells(lookup, ground);
  const { town } = ground;
  const beside = (x: number, z: number, dx: number, dz: number) =>
    town ? town.neighbour(x, z, dx, dz) : ([x + dx, z + dz] as const);
  /** La case voisine est de l'herbe : ni pavée, ni bâtie (le socle du puits d'une ville ronde n'en est pas). */
  const grassAt = (x: number, z: number, dx: number, dz: number) => {
    const [nx, nz] = beside(x, z, dx, dz);
    return !paved.has(`${nx},${nz}`) && !builtAt(nx, nz) && !(town && nz < 0 && !town.has(nz));
  };
  const pavedAt = (x: number, z: number, dx: number) => paved.has(beside(x, z, dx, 0).join(','));
  const mat = { roughness: 0.92 };
  const result: Array<{ x: number; z: number; signature: string; parts: Part[] }> = [];

  for (const key of paved) {
    const [x, z] = key.split(',').map(Number);
    const grass = {
      left: grassAt(x, z, -1, 0),
      right: grassAt(x, z, 1, 0),
      back: grassAt(x, z, 0, -1),
      front: grassAt(x, z, 0, 1),
    };
    const signature =
      `${+grass.left}${+grass.right}${+grass.back}${+grass.front}` + `${+pavedAt(x, z, -1)}${+pavedAt(x, z, 1)}`;
    if (reuse?.(x, z, signature)) {
      result.push({ x, z, signature, parts: [] });
      continue;
    }

    // Lit de pose, en retrait côté herbe.
    const x0 = -0.5 + (grass.left ? BEDDING_INSET : 0);
    const x1 = 0.5 - (grass.right ? BEDDING_INSET : 0);
    const z0 = -0.5 + (grass.back ? BEDDING_INSET : 0);
    const z1 = 0.5 - (grass.front ? BEDDING_INSET : 0);
    const heightAt = groundOf?.(x, z);
    const parts: Part[] = [];
    const patches = heightAt ? BEDDING_PATCHES : 1;
    // Ville ronde : assez de dalles en travers pour suivre la courbe.
    const across = town ? Math.max(patches, Math.ceil(BEND_PATCHES / sectorsAt(z))) : patches;
    const patchGeo = boxGeo(+((x1 - x0) / across).toFixed(3), BEDDING_H, +((z1 - z0) / patches).toFixed(3));
    for (let i = 0; i < across; i += 1) {
      for (let j = 0; j < patches; j += 1) {
        const px = x0 + ((i + 0.5) * (x1 - x0)) / across;
        const pz = z0 + ((j + 0.5) * (z1 - z0)) / patches;
        // Lit de pose : détail fin avec les pavés. Au loin, une plaque à leur
        // teinte moyenne, juste dessous (cachée de près par le lit), en tient lieu.
        const bedding = part(patchGeo, BEDDING_COLOR, { roughness: 1 }, xform([px, BEDDING_H / 2, pz]));
        const base = part(patchGeo, FAR_PAVING_COLOR, { roughness: 0.92 }, xform([px, BEDDING_H / 2 - 0.002, pz]));
        if (heightAt) {
          bedding.matrix.premultiply(drapeMatrix(heightAt, px, pz));
          base.matrix.premultiply(drapeMatrix(heightAt, px, pz));
        }
        parts.push({ ...bedding, lod: 'detail' }, base);
      }
    }

    for (let r = 0; r < ROWS; r += 1) {
      const row = z * ROWS + r;
      const rowZ0 = -0.5 + r / ROWS;
      const last = columnAt(x + 1 - 1e-6, row);

      // Gros pavés du rang précédent : ils occupent déjà leur place dans celui-ci.
      const blockers: Array<[number, number]> = [];
      if (r > 0) {
        const blockLast = columnAt(x + 1 - 1e-6, row - 1);
        for (let column = columnAt(x, row - 1); column <= blockLast; column += 1) {
          if (isBig(column, row - 1, r - 1)) {
            blockers.push([cobbleHead(column, row - 1) - x - 0.5, cobbleHead(column + 1, row - 1) - x - 0.5]);
          }
        }
      }

      for (let column = columnAt(x, row); column <= last; column += 1) {
        const big = isBig(column, row, r);
        const rowZ1 = -0.5 + (r + (big ? 2 : 1)) / ROWS;
        // Pavé entier (repère de la case), puis rogné aux limites de la case
        // et aux gros pavés du rang précédent.
        const full0 = cobbleHead(column, row) - x - 0.5;
        const full1 = cobbleHead(column + 1, row) - x - 0.5;
        let from = full0;
        let to = full1;
        for (const [b0, b1] of blockers) {
          if (b1 <= from || b0 >= to) continue;
          // On garde le plus grand des deux restes, de part et d'autre du gros pavé.
          if (b0 - from >= to - b1) to = b0;
          else from = b1;
        }
        const cut0 = from < -0.5;
        const cut1 = to > 0.5;
        // Une coupe n'est interne (ni joint ni arrondi) que si la rue continue de l'autre côté.
        // (Couture d'une ville ronde : l'appareil n'y boucle pas, elle fait un joint.)
        const joined0 = cut0 && pavedAt(x, z, -1) && !(town && x === 0);
        const joined1 = cut1 && pavedAt(x, z, 1) && !(town && x === sectorsAt(z) - 1);
        const px0 = Math.max(from, -0.5) + (joined0 ? 0 : JOINT / 2);
        const px1 = Math.min(to, 0.5) - (joined1 ? 0 : JOINT / 2);
        if (px1 - px0 < MIN_PIECE) continue;

        // Lisière : jugée sur le pavé entier, pour que ses deux moitiés aient le même sort.
        const centreX = (full0 + full1) / 2;
        const centreZ = (rowZ0 + rowZ1) / 2;
        const inFringe =
          (grass.left && centreX < -0.5 + FRINGE) ||
          (grass.right && centreX > 0.5 - FRINGE) ||
          (grass.back && centreZ < -0.5 + FRINGE) ||
          (grass.front && centreZ > 0.5 - FRINGE);
        if (inFringe && hash3(column, row, 11) < FRINGE_MISSING) continue;

        const height = HEIGHT_MIN + (HEIGHT_MAX - HEIGHT_MIN) * hash3(column, row, 13);
        const tone = COBBLE_TONES[Math.floor(hash3(column, row, 17) * COBBLE_TONES.length) % COBBLE_TONES.length];
        // Bloc à plat : son « haut » (y local) regarde vers −z, son « bas » vers +z.
        const mask =
          (joined0 ? 0 : STONE_EDGE.left) | (joined1 ? 0 : STONE_EDGE.right) | STONE_EDGE.top | STONE_EDGE.bottom;
        const matrix = mul(
          xform([(px0 + px1) / 2, (height - SUNK) / 2, centreZ]),
          FLAT,
          xform([0, 0, 0], [0, 0, 0], [px1 - px0, rowZ1 - rowZ0 - JOINT, height + SUNK]),
        );
        // Couché sur la pente, autour du centre du pavé ENTIER : ses deux
        // moitiés (une par case) reçoivent exactement la même pose.
        if (heightAt) matrix.premultiply(drapeMatrix(heightAt, centreX, centreZ));
        parts.push({ ...part(stoneBlockGeo(mask), tone, mat, matrix), rigidNormals: true, lod: 'detail' });
      }
    }

    result.push({ x, z, signature, parts });
  }

  return result;
}
