/**
 * Pierres du parement, pavés et ourlet de terre, par le cache de geometryCache.ts.
 */

import * as THREE from 'three';
import { getGeo, r3 } from '../geometryCache';

/**
 * Joint de mortier entre deux pierres du parement et des petits ouvrages,
 * et entre deux voussoirs (~4 mm) : l'utilisateur veut des pierres aussi
 * jointives que possible. Les chaînes d'angle gardent le leur (QUOIN_JOINT).
 */
export const STONE_JOINT = 0.0012;

/** Côtés d'une pierre qui sont de vrais bords (joint, chanfrein) — les autres sont des coupes internes. */
export const STONE_EDGE = { left: 1, right: 2, top: 4, bottom: 8 } as const;

/** Rayon de l'arête arrondie des pierres du parement : celui des pierres d'angle (roundedBoxGeo à 0,01). */
export const ASHLAR_ROUND = 0.01;
/**
 * Retraits possibles (fraction d'une cote), en progression géométrique : le
 * rayon reste à ±20 % de `ASHLAR_ROUND` et les variantes restent peu
 * nombreuses. Arrondis au centième, elles saturaient le cache de géométries
 * (1 500) : évictions, nouvelles géométries, chunks refusionnés à chaque clic.
 */
const ASHLAR_STEPS = [0.03, 0.045, 0.065, 0.09, 0.13, 0.18, 0.26];
const ASHLAR_SHOULDERS = [0.2, 0.3, 0.42];
const snapTo = (steps: readonly number[], value: number) =>
  steps.reduce((best, step) => (Math.abs(Math.log(step / value)) < Math.abs(Math.log(best / value)) ? step : best));

/**
 * Pierre du parement (masonryParts.ts), taillée comme une pierre d'angle :
 * arête arrondie d'un rayon fixe (`ASHLAR_ROUND`, quelle que soit la taille
 * de la pierre), face plate. Bloc unité mis à l'échelle (largeur, hauteur,
 * épaisseur) : les retraits sont donc donnés en fraction de chaque cote,
 * pris sur une courte échelle (`ASHLAR_STEPS`) pour garder peu de variantes. Trois anneaux : dos,
 * épaulement (normales vers le côté), face (normales vers l'avant) — entre
 * les deux, l'éclairage tourne d'un quart de tour comme sur l'arrondi d'un
 * roundedBoxGeo à un segment. Le parement bombé de `stoneBlockGeo` (normales
 * de face inclinées vers les bords, arrondi proportionnel à la pierre) se
 * lisait comme un large chanfrein et creusait les joints. 12 sommets ;
 * `rigidNormals` obligatoire, comme pour `stoneBlockGeo`.
 */
export function ashlarStoneGeo(mask: number, width: number, height: number, thickness: number): THREE.BufferGeometry {
  const fraction = (length: number) => snapTo(ASHLAR_STEPS, ASHLAR_ROUND / length);
  const insetX = fraction(width);
  const insetY = fraction(height);
  const shoulder = 0.5 - snapTo(ASHLAR_SHOULDERS, ASHLAR_ROUND / thickness);
  return getGeo(`ashlar|${mask}|${insetX}|${insetY}|${shoulder}`, () =>
    blockWithEdges(mask, insetX, insetY, [
      { z: -0.5, inset: 0, tilt: 1, forward: 0 },
      { z: shoulder, inset: 0, tilt: 1, forward: 0 },
      { z: 0.5, inset: 1, tilt: 0, forward: 1 },
    ]),
  );
}

/** Retrait de la face avant sur un bord, en fraction de la largeur / de la hauteur du bloc. */
const STONE_INSET_X = 0.06;
const STONE_INSET_Y = 0.1;
/** Cote (bloc unité, dos à −0,5 et face à +0,5) où le flanc droit laisse place à l'arrondi. */
const STONE_SHOULDER_Z = 0.08;

/**
 * Bloc unité d'une pierre de parement (masonryParts.ts la met à l'échelle) :
 * dos en z = −0,5 (dans le mur), flancs droits jusqu'à l'épaulement, puis
 * une face avant en retrait sur les côtés `mask` (STONE_EDGE). Les normales
 * ne sont pas celles des facettes : elles sont lissées d'un anneau à l'autre
 * — tournées vers l'extérieur sur l'épaulement, à mi-chemin sur le pourtour
 * de la face —, ce qui donne à l'éclairage une pierre aux arêtes arrondies et
 * au parement légèrement bombé pour 12 sommets seulement. Elles sont écrites
 * pour le bloc à sa taille finale : le part doit porter `rigidNormals` (la
 * mise à l'échelle, très inégale, les aplatirait toutes vers l'avant).
 *
 * Un côté hors masque est une coupe interne (pierre à cheval sur deux
 * cellules, tronçon d'arc) : ni retrait, ni flanc, ni inclinaison de normale,
 * le morceau voisin s'y raccorde bord à bord, sans arête visible. Pas de dos.
 * 16 variantes en cache.
 */
export function stoneBlockGeo(mask: number): THREE.BufferGeometry {
  return getGeo(`stoneBlock|${mask}`, () =>
    blockWithEdges(mask, STONE_INSET_X, STONE_INSET_Y, [
      { z: -0.5, inset: 0, tilt: 1, forward: 0 },
      { z: STONE_SHOULDER_Z, inset: 0, tilt: 1, forward: 0.75 },
      { z: 0.5, inset: 1, tilt: 0.42, forward: 1 },
    ]),
  );
}

/** Silhouettes de pavé par combinaison de bords (voir `cobbleGeo`). */
export const COBBLE_SHAPES = 6;
/** Coins abattus d'un pavé, en fraction de sa taille : du moins au plus. */
const COBBLE_CORNER = [0.08, 0.24];
/** Irrégularité de son contour, vers l'intérieur. */
const COBBLE_WOBBLE = 0.04;
/** Retrait du dessus, du pied au sommet du pavé. */
const COBBLE_INSET = 0.07;

/**
 * Bloc unité d'un pavé (pavingParts.ts), dessus en z = +0,5 : huit côtés aux
 * coins abattus et au contour inégal (`shape`, 0 à COBBLE_SHAPES − 1), un
 * dessus en retrait, des normales qui tournent du bord vers le haut — un
 * galet usé, en 16 sommets. Avec quatre coins vifs, une rue de petits pavés
 * ressemblait à un clavier. `double` : pavé sur deux rangs, mêmes arrondis.
 * Mêmes règles que `stoneBlockGeo` : `mask`, `rigidNormals` ; un côté hors
 * masque est une coupe droite, raccordée au morceau voisin.
 */
export function cobbleGeo(mask: number, shape = 0, double = false): THREE.BufferGeometry {
  return getGeo(`cobble|${mask}|${shape}|${double}`, () => {
    const random = (k: number) => {
      const v = Math.sin(shape * 127.1 + k * 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    const tall = double ? 0.5 : 1;
    const outline: Array<[x: number, y: number, edgeX: boolean, edgeY: boolean]> = [];
    const corners: Array<[-1 | 1, -1 | 1]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    corners.forEach(([sx, sy], k) => {
      const edgeX = (mask & (sx < 0 ? STONE_EDGE.left : STONE_EDGE.right)) !== 0;
      const edgeY = (mask & (sy < 0 ? STONE_EDGE.bottom : STONE_EDGE.top)) !== 0;
      if (!edgeX || !edgeY) {
        outline.push([sx * 0.5, sy * 0.5, edgeX, edgeY]);
        return;
      }
      const cut = COBBLE_CORNER[0] + (COBBLE_CORNER[1] - COBBLE_CORNER[0]) * random(k);
      const beside: (typeof outline)[number] = [
        sx * (0.5 - COBBLE_WOBBLE * random(k + 4)),
        sy * (0.5 - cut * tall),
        true,
        true,
      ];
      const across: (typeof outline)[number] = [
        sx * (0.5 - cut),
        sy * (0.5 - COBBLE_WOBBLE * tall * random(k + 8)),
        true,
        true,
      ];
      // Contour parcouru dans le sens direct, vu du dessus.
      outline.push(...(sx === sy ? [beside, across] : [across, beside]));
    });
    const positions: number[] = [];
    const normals: number[] = [];
    const normal = new THREE.Vector3();
    for (const top of [false, true]) {
      for (const [x, y, edgeX, edgeY] of outline) {
        positions.push(
          edgeX && top ? x - Math.sign(x) * COBBLE_INSET : x,
          edgeY && top ? y - Math.sign(y) * COBBLE_INSET * tall : y,
          top ? 0.5 : -0.5,
        );
        const lean = top ? 0.7 : 2;
        normal.set(edgeX ? x * lean : 0, edgeY ? y * lean : 0, top ? 1 : 0.5).normalize();
        normals.push(normal.x, normal.y, normal.z);
      }
    }
    const n = outline.length;
    const index: number[] = [];
    for (let k = 1; k < n - 1; k += 1) index.push(n, n + k, n + k + 1);
    for (let k = 0; k < n; k += 1) {
      const next = (k + 1) % n;
      // Ni flanc ni arrondi le long d'une coupe interne.
      if (!outline[k][2] && !outline[next][2] && Math.sign(outline[k][0]) === Math.sign(outline[next][0])) continue;
      if (!outline[k][3] && !outline[next][3] && Math.sign(outline[k][1]) === Math.sign(outline[next][1])) continue;
      index.push(k, next, n + next, k, n + next, n + k);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setIndex(index);
    return geo;
  });
}

/** Contours d'ourlet de terre en cache (voir `earthHemGeo`). */
export const EARTH_HEMS = 8;
/** Avancée de l'ourlet : à ses bouts (communs à tous, ils se raccordent), et entre eux. */
const HEM_END = 0.07;
const HEM_REACH = [0.02, 0.17];
const HEM_POINTS = 6;

/**
 * Ourlet du lit de pose des pavés (pavingParts.ts), long de 1 selon x : il
 * descend du bord du lit (z = 0, y = 0) jusque sous le sol (y = −`drop`) en un
 * contour déchiqueté. Sans lui, la terre s'arrêtait net, en marche droite.
 */
export function earthHemGeo(shape: number, drop: number): THREE.BufferGeometry {
  return getGeo(`hem|${shape}|${r3(drop)}`, () => {
    const positions: number[] = [];
    const normals: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= HEM_POINTS; i += 1) {
      const v = Math.sin(shape * 91.7 + i * 47.3) * 43758.5453;
      const inside = i > 0 && i < HEM_POINTS;
      const reach = inside ? HEM_REACH[0] + (HEM_REACH[1] - HEM_REACH[0]) * (v - Math.floor(v)) : HEM_END;
      const x = i / HEM_POINTS - 0.5;
      positions.push(x, 0, 0, x, -drop, reach);
      normals.push(0, 1, 0, 0, 1, 0);
      if (i > 0) index.push(2 * i - 2, 2 * i - 1, 2 * i + 1, 2 * i - 2, 2 * i + 1, 2 * i);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setIndex(index);
    return geo;
  });
}

/** Anneau d'un bloc à bords (voir `blockWithEdges`) : cote, part du retrait, normale (vers le côté, vers l'avant). */
interface BlockRing {
  z: number;
  inset: number;
  tilt: number;
  forward: number;
}

/**
 * Bloc unité à trois anneaux de quatre sommets (dos, épaulement, face) dont
 * la face recule de `insetX` / `insetY` sur les côtés `mask` : partagé par
 * `stoneBlockGeo` et `ashlarStoneGeo`, qui ne diffèrent que par leurs anneaux.
 */
function blockWithEdges(mask: number, insetX: number, insetY: number, rings: BlockRing[]): THREE.BufferGeometry {
  const left = (mask & STONE_EDGE.left) !== 0;
  const right = (mask & STONE_EDGE.right) !== 0;
  const top = (mask & STONE_EDGE.top) !== 0;
  const bottom = (mask & STONE_EDGE.bottom) !== 0;

  // Trois anneaux de quatre sommets (bas-gauche, bas-droite, haut-droite,
  // haut-gauche) : dos, épaulement, face. `tilt` : part de la normale
  // tournée vers l'extérieur du côté ; `forward` : part tournée vers l'avant.
  const corners: Array<[-1 | 1, -1 | 1]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const normal = new THREE.Vector3();
  for (const ring of rings) {
    for (const [sx, sy] of corners) {
      const edgeX = sx < 0 ? left : right;
      const edgeY = sy < 0 ? bottom : top;
      positions.push(
        sx * (0.5 - (edgeX ? insetX * ring.inset : 0)),
        sy * (0.5 - (edgeY ? insetY * ring.inset : 0)),
        ring.z,
      );
      normal.set(edgeX ? sx * ring.tilt : 0, edgeY ? sy * ring.tilt : 0, ring.forward);
      if (normal.lengthSq() === 0) normal.set(0, 0, 1);
      normal.normalize();
      normals.push(normal.x, normal.y, normal.z);
    }
  }

  // Faces : avant, puis pour chaque côté qui est un vrai bord, le flanc
  // (dos → épaulement) et l'arrondi (épaulement → face).
  const index: number[] = [8, 9, 10, 8, 10, 11];
  const sides: Array<[number, number, boolean]> = [
    [0, 1, bottom],
    [1, 2, right],
    [2, 3, top],
    [3, 0, left],
  ];
  for (const [a, b, edge] of sides) {
    if (!edge) continue;
    for (const base of [0, 4]) {
      index.push(base + a, base + b, base + 4 + b, base + a, base + 4 + b, base + 4 + a);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(index);
  return geo;
}
