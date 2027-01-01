/**
 * Sol pavé : toute case vide au sol de la grille reçoit des pavés — rues,
 * passages sous les arches, cours et places ; hors de la grille, l'herbe du
 * terrain. Le décor (propsParts.ts) se pose dessus, hors des rues. Calculé à
 * chaque reconstruction, comme le reste.
 *
 * Chaque pavé est un vrai bloc aux arêtes arrondies (`cobbleGeo`, 16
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
import { CELL_METERS, meters } from '../../config/scale';
import { boxGeo, COBBLE_SHAPES, cobbleGeo, EARTH_HEMS, earthHemGeo, STONE_EDGE } from '../geometryCache';
import { mul, part, xform, type Part } from '../parts';
import { drapeMatrix, type HeightFn } from './drape';
import { sectorsAt, type RoundTown } from '../../town';

/** Lit de terre et de sable, visible entre les pavés. */
const BEDDING_COLOR = '#857a6a';
/** Pavage vu de loin, sans ses pavés (détail masqué) : leur teinte moyenne. */
const FAR_PAVING_COLOR = '#9c958a';
const BEDDING_H = 0.014;
/** Teintes des pavés : grès gris, plus ou moins chaud, plus ou moins clair. */
const COBBLE_TONES = ['#a39c90', '#958f86', '#aea597', '#8c877f', '#9f9585', '#b3ab9e', '#857f76'];
/**
 * Rangs par case, en travers (selon z), d'environ 33 cm ; ils tombent juste
 * sur les limites de case. Nombre pair : les gros pavés couvrent deux rangs.
 * À l'échelle d'une personne : à un demi-mètre, les pavés rapetissaient le promeneur.
 */
const ROWS = 2 * Math.round(CELL_METERS / 0.66);
/** Écart d'un joint de rang à sa place, en fraction du rang. */
const ROW_WOBBLE = 0.3;
/** Largeur des pavés d'un rang : de la plus étroite à la plus large. */
const WIDTH_MIN = meters(0.31);
const WIDTH_MAX = meters(0.42);
/** Joint entre deux pavés. */
const JOINT = meters(0.012);
/**
 * Hauteur d'un pavé au-dessus du sol : chacun la sienne. Au plus près du lit
 * de pose (des joints de 3 à 5 cm de creux, pas des tranchées) et du sol :
 * le promeneur marche sur le terrain, un pavage épais lui monterait aux chevilles.
 */
const HEIGHT_MIN = BEDDING_H + meters(0.028);
const HEIGHT_MAX = BEDDING_H + meters(0.048);
/** Dessus du pavage (le plus haut des pavés) : le décor se pose à cette hauteur, jamais dedans. */
export const PAVING_TOP = HEIGHT_MAX;
/** Enfoncement dans le sol (évite un jour sous le pavé). */
const SUNK = 0.006;
/** Largeur de la lisière, côté herbe, où le pavage se défait ; part des pavés qui y manquent. */
const FRINGE = 0.17;
const FRINGE_MISSING = 0.42;
/** Retrait du lit de pose côté herbe : la lisière moins un demi-rang, son bord se cache sous les pavés. */
const BEDDING_INSET = FRINGE - 0.5 / ROWS;
/** Un pavé n'est jamais tout à fait d'équerre : pivot, d'un extrême à l'autre (rad). */
const COBBLE_TURN = 0.08;
/** En deçà, un bout de pavé (reste d'une coupe en limite de case) n'est pas posé. */
const MIN_PIECE = meters(0.06);
/** Profondeur où finit, sous le sol, l'ourlet de terre du lit de pose. */
const HEM_SUNK = 0.008;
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

/** Largeur moyenne des pavés du rang `row`. */
const cobbleWidth = (row: number) => WIDTH_MIN + (WIDTH_MAX - WIDTH_MIN) * hash3(row, 1, 5);

/** Abscisse (repère grille) du joint n° c du rang `row` : module et décalage propres à chaque rang. */
function cobbleHead(c: number, row: number): number {
  const width = cobbleWidth(row);
  return (c + hash3(row, 2, 5) + (hash3(c, row, 7) - 0.5) * 0.4) * width;
}

function columnAt(u: number, row: number): number {
  const width = cobbleWidth(row);
  let c = Math.floor(u / width - hash3(row, 2, 5));
  while (cobbleHead(c, row) > u) c -= 1;
  while (cobbleHead(c + 1, row) <= u) c += 1;
  return c;
}

/**
 * Gros pavé, sur deux rangs : un sur cinq environ, dans un rang sur deux
 * (les rangs pairs de la case, sauf les deux derniers). Le rang d'après
 * s'interrompt à son endroit : sans eux, les joints des rangs traçaient de
 * longues lignes droites d'un bout à l'autre de la rue.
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

    // Ourlet de terre côté herbe : le lit de pose se perd dans le sol.
    const hem = (side: number, turn: number, from: number, to: number, at: number, alongX: boolean) => {
      const step = (to - from) / BEDDING_PATCHES;
      for (let i = 0; i < BEDDING_PATCHES; i += 1) {
        const along = from + (i + 0.5) * step;
        const [px, pz] = alongX ? [along, at] : [at, along];
        const shape = Math.floor(hash3(x * 4 + side, z * BEDDING_PATCHES + i, 31) * EARTH_HEMS);
        const geo = earthHemGeo(shape, BEDDING_H + HEM_SUNK);
        const piece = part(
          geo,
          BEDDING_COLOR,
          { roughness: 1 },
          xform([px, BEDDING_H, pz], [0, turn, 0], [step, 1, 1]),
        );
        if (heightAt) piece.matrix.premultiply(drapeMatrix(heightAt, px, pz));
        parts.push({ ...piece, lod: 'detail' });
      }
    };
    if (grass.front) hem(0, 0, x0, x1, z1, true);
    if (grass.back) hem(1, Math.PI, x0, x1, z0, true);
    if (grass.right) hem(2, Math.PI / 2, z0, z1, x1, false);
    if (grass.left) hem(3, -Math.PI / 2, z0, z1, x0, false);

    // Rangs inégaux ; ceux du bord tombent sur la limite de case, quelle que soit la voisine.
    const rowEdge = (r: number) =>
      -0.5 + (r + (r > 0 && r < ROWS ? (hash3(z * ROWS + r, 3, 5) - 0.5) * ROW_WOBBLE : 0)) / ROWS;
    for (let r = 0; r < ROWS; r += 1) {
      const row = z * ROWS + r;
      const rowZ0 = rowEdge(r);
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
        const rowZ1 = rowEdge(r + (big ? 2 : 1));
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
        // Un reste trop mince chez la voisine n'y est pas posé : le pavé s'arrête ici, arrondi.
        const split0 = -0.5 - from - JOINT / 2 >= MIN_PIECE;
        const split1 = to - 0.5 - JOINT / 2 >= MIN_PIECE;
        // Une coupe n'est interne (ni joint ni arrondi) que si la rue continue de l'autre côté.
        // (Couture d'une ville ronde : l'appareil n'y boucle pas, elle fait un joint.)
        const joined0 = split0 && pavedAt(x, z, -1) && !(town && x === 0);
        const joined1 = split1 && pavedAt(x, z, 1) && !(town && x === sectorsAt(z) - 1);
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
        const shape = Math.floor(hash3(column, row, 23) * COBBLE_SHAPES);
        // De guingois, sauf coupé : ses deux moitiés doivent se raccorder.
        const turn = joined0 || joined1 ? 0 : (hash3(column, row, 29) - 0.5) * COBBLE_TURN;
        const matrix = mul(
          xform([(px0 + px1) / 2, (height - SUNK) / 2, centreZ], [0, turn, 0]),
          FLAT,
          xform([0, 0, 0], [0, 0, 0], [px1 - px0, rowZ1 - rowZ0 - JOINT, height + SUNK]),
        );
        // Couché sur la pente, autour du centre du pavé ENTIER : ses deux
        // moitiés (une par case) reçoivent exactement la même pose.
        if (heightAt) matrix.premultiply(drapeMatrix(heightAt, centreX, centreZ));
        parts.push({ ...part(cobbleGeo(mask, shape, big), tone, mat, matrix), rigidNormals: true, lod: 'detail' });
      }
    }

    result.push({ x, z, signature, parts });
  }

  return result;
}
