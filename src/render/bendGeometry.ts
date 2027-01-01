/**
 * Découpe d'une géométrie avant sa courbure (ville ronde, town.ts). La fusion
 * ne courbe que des sommets : une plaque d'une case de large y resterait une
 * corde, en retrait de ses pierres côté rue et devant elles côté place. Les
 * triangles sont donc coupés aux mêmes plans pour toute la bande (x multiple
 * de `BEND_STEP`) : deux pièces voisines se raccordent sans fente.
 */

import * as THREE from 'three';
import { bend, PLACE_RADIUS, sectorsAt } from '../town';

const BEND_STEP = 1 / 3;
/** En deçà de cette largeur, la corde ne se voit pas : la pièce reste telle quelle. */
const STRAIGHT_WIDTH = 0.52;
const EPSILON = 1e-4;

/** Dernière tranche courbée (les sommets d'une pièce se suivent dans la même), et le sin et cos de ses deux bords. */
let sliceIndex = NaN;
let sliceSectors = 0;
let [sin0, cos0, sin1, cos1] = [0, 1, 0, 1];
const RING_SECTORS = sectorsAt(0);

/**
 * `bend`, par tranches plates de `BEND_STEP` : entre deux plans de coupe, ce
 * qui était aligné le reste. Courbé exactement, un sommet posé au milieu de
 * l'arête d'un triangle voisin (le CSG des murs en laisse) s'en écartait, et
 * un jour s'ouvrait. Sur la place, les tranches seraient trop larges : elle
 * garde la courbe exacte.
 */
export function bendFlat(X: number, Z: number, sectors: number): ReturnType<typeof bend> {
  if (sectors < RING_SECTORS) return bend(X, Z, sectors);
  const index = Math.floor(X / BEND_STEP);
  if (index !== sliceIndex || sectors !== sliceSectors) {
    [, , sin0, cos0] = bend(index * BEND_STEP, 0, sectors);
    [, , sin1, cos1] = bend((index + 1) * BEND_STEP, 0, sectors);
    sliceIndex = index;
    sliceSectors = sectors;
  }
  const t = X / BEND_STEP - index;
  // À 0,1 % près de l'unité : invisible dans une normale sur 8 bits.
  const sin = sin0 + (sin1 - sin0) * t;
  const cos = cos0 + (cos1 - cos0) * t;
  const r = PLACE_RADIUS + Z;
  return [r * sin, r * cos, sin, cos];
}

/** Une géométrie partagée donne une seule découpe par orientation et position dans la case. */
const cuts = new WeakMap<THREE.BufferGeometry, Map<string, THREE.BufferGeometry>>();

/** `geo`, découpée pour être courbée une fois placée par `matrix` dans la bande. Partagée : ne pas la modifier. */
export function cutForBend(geo: THREE.BufferGeometry, matrix: THREE.Matrix4): THREE.BufferGeometry {
  const e = matrix.elements;
  // Abscisse dans la bande d'un point (x, y, z) de la géométrie, à un nombre entier de cases près.
  const row = [e[0], e[4], e[8], e[12] - Math.floor(e[12] + EPSILON)];
  const key = row.map((value) => Math.round(value * 1e4)).join(',');
  let known = cuts.get(geo);
  if (!known) cuts.set(geo, (known = new Map<string, THREE.BufferGeometry>()));
  let cut = known.get(key);
  if (!cut) known.set(key, (cut = cutAlong(geo, row)));
  return cut;
}

function cutAlong(geo: THREE.BufferGeometry, [a, b, c, d]: number[]): THREE.BufferGeometry {
  const position = geo.getAttribute('position');
  const along: number[] = [];
  let [min, max] = [Infinity, -Infinity];
  for (let i = 0; i < position.count; i += 1) {
    const x = a * position.getX(i) + b * position.getY(i) + c * position.getZ(i) + d;
    along.push(x);
    min = Math.min(min, x);
    max = Math.max(max, x);
  }
  if (max - min < STRAIGHT_WIDTH) return geo;

  const names = Object.keys(geo.attributes);
  const sizes = names.map((name) => geo.getAttribute(name).itemSize);
  const values = names.map((name, n) => {
    const attribute = geo.getAttribute(name);
    const list: number[] = [];
    for (let i = 0; i < attribute.count; i += 1)
      for (let k = 0; k < sizes[n]; k += 1) list.push(attribute.getComponent(i, k));
    return list;
  });
  const indices: number[] = [];
  const middles = new Map<string, number>();
  /** Sommet où l'arête (i, j) coupe le plan `at`. */
  const middle = (i: number, j: number, at: number) => {
    const [from, to] = i < j ? [i, j] : [j, i];
    const edge = `${from},${to},${at}`;
    const existing = middles.get(edge);
    if (existing !== undefined) return existing;
    const t = (at - along[from]) / (along[to] - along[from]);
    values.forEach((list, n) => {
      for (let k = 0; k < sizes[n]; k += 1)
        list.push(list[from * sizes[n] + k] * (1 - t) + list[to * sizes[n] + k] * t);
    });
    along.push(at);
    middles.set(edge, along.length - 1);
    return along.length - 1;
  };

  const count = geo.index?.count ?? position.count;
  for (let i = 0; i < count; i += 3) {
    let polygon = [i, i + 1, i + 2].map((corner) => (geo.index ? geo.index.getX(corner) : corner));
    const highest = Math.max(...polygon.map((v) => along[v]));
    const lowest = Math.min(...polygon.map((v) => along[v]));
    const emit = (corners: number[]) => {
      for (let k = 2; k < corners.length; k += 1) indices.push(corners[0], corners[k - 1], corners[k]);
    };
    // Tranche après tranche : ce qui est sous le plan est rendu, le reste continue.
    for (let plane = Math.floor(lowest / BEND_STEP + EPSILON) + 1; plane * BEND_STEP < highest - EPSILON; plane += 1) {
      const at = plane * BEND_STEP;
      const below: number[] = [];
      const above: number[] = [];
      polygon.forEach((v, k) => {
        const next = polygon[(k + 1) % polygon.length];
        const side = along[v] - at;
        const nextSide = along[next] - at;
        if (side <= EPSILON) below.push(v);
        if (side >= -EPSILON) above.push(v);
        if ((side < -EPSILON && nextSide > EPSILON) || (side > EPSILON && nextSide < -EPSILON)) {
          const cut = middle(v, next, at);
          below.push(cut);
          above.push(cut);
        }
      });
      emit(below);
      polygon = above;
    }
    emit(polygon);
  }

  const cut = new THREE.BufferGeometry();
  names.forEach((name, n) => cut.setAttribute(name, new THREE.Float32BufferAttribute(values[n], sizes[n])));
  cut.setIndex(indices);
  return cut;
}
