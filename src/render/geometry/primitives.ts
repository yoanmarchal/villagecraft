/**
 * Formes simples (boîtes, cylindres, sphères, aplats de sol, cadres), par le cache de geometryCache.ts.
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three-stdlib';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getGeo, r3 } from '../geometryCache';

export function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  return getGeo(`box|${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d));
}

/** Drap pendu sous l'origine, assez découpé pour onduler au vent (motion.ts). */
export function clothGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  return getGeo(`cloth|${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d, 2, 4, 1).translate(0, -h / 2, 0));
}

/** Boîte d'un assemblage : centre (x, y, z), puis cotes (largeur, hauteur, profondeur). */
export type BoxSpec = readonly [x: number, y: number, z: number, w: number, h: number, d: number];

/**
 * Plusieurs boîtes en une seule géométrie (menuiserie d'une fenêtre, volet) :
 * un part au lieu d'une dizaine, dans la construction comme dans la fusion.
 */
export function boxesGeo(boxes: readonly BoxSpec[]): THREE.BufferGeometry {
  return getGeo(`boxes|${boxes.map((box) => box.map((v) => +v.toFixed(4)).join()).join(';')}`, () =>
    mergeGeometries(boxes.map(([x, y, z, w, h, d]) => new THREE.BoxGeometry(w, h, d).translate(x, y, z))),
  );
}

/** Aplat de sol : rectangle horizontal à la hauteur `y`, sa teinte multipliée par `shade`. */
export type FloorPatch = readonly [x0: number, z0: number, x1: number, z1: number, y: number, shade: number];

/** Rectangles horizontaux tournés vers le haut ; `corners` = 4 sommets [x, y, z, teinte] dans l'ordre du contour. */
function shadedQuads(quads: Array<Array<readonly [number, number, number, number]>>): THREE.BufferGeometry {
  const corners = quads.flat();
  const geo = new THREE.BufferGeometry();
  const set = (name: string, size: number, values: number[]) =>
    geo.setAttribute(name, new THREE.Float32BufferAttribute(values, size));
  set(
    'position',
    3,
    corners.flatMap(([x, y, z]) => [x, y, z]),
  );
  set(
    'normal',
    3,
    corners.flatMap(() => [0, 1, 0]),
  );
  // Lu par la fusion (mergeParts) : multiplie la couleur du part, sommet par sommet.
  set(
    'shade',
    1,
    corners.map(([, , , shade]) => shade),
  );
  geo.setIndex(quads.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)));
  return geo;
}

/** Motif de sol (joints et teintes des dalles ou des lames) : une géométrie par `key`, calculée au premier besoin. */
export function floorPatchesGeo(key: string, patches: () => FloorPatch[]): THREE.BufferGeometry {
  return getGeo(`patches|${key}`, () =>
    shadedQuads(
      patches().map(([x0, z0, x1, z1, y, shade]) => [
        [x0, y, z0, shade],
        [x0, y, z1, shade],
        [x1, y, z1, shade],
        [x1, y, z0, shade],
      ]),
    ),
  );
}

/** Rectangle au sol [x0, z0, x1, z1]. */
export type FloorRect = readonly [x0: number, z0: number, x1: number, z1: number];

/** Ombre de contact : `shade` sous le meuble (`inner`), fondue jusqu'à la teinte du sol au bord de `outer`. */
export function contactShadowGeo(inner: FloorRect, outer: FloorRect, shade: number): THREE.BufferGeometry {
  return getGeo(`contact|${[...inner, ...outer].map(r3).join()}|${shade}`, () => {
    const ring = ([x0, z0, x1, z1]: FloorRect, value: number) =>
      [
        [x0, 0, z0, value],
        [x0, 0, z1, value],
        [x1, 0, z1, value],
        [x1, 0, z0, value],
      ] as const;
    const a = ring(inner, shade);
    const b = ring(outer, 1);
    return shadedQuads([[...a], ...[0, 1, 2, 3].map((i) => [b[i], b[(i + 1) % 4], a[(i + 1) % 4], a[i]])]);
  });
}

/**
 * Budget de détail des arrondis. Un RoundedBoxGeometry coûte 6·6·(2s+1)²
 * sommets (non indexé) : 324 à s=1, 900 à s=2, 2 916 à s=4, 6 084 à s=6.
 * Toutes les petites pièces du village (pierres, quoins, cadres, portes…)
 * ont des rayons de l'ordre du centimètre, soit moins d'un pixel à distance
 * de vue : au-delà d'un segment (simple chanfrein aux normales lissées) le
 * surcoût est invisible — il représentait ~94 % des sommets du village.
 */
function roundedBoxSegments(radius: number, requested: number): number {
  if (radius <= 0.015) return 1;
  return Math.min(requested, 2);
}

export function roundedBoxGeo(w: number, h: number, d: number, radius: number, smoothness = 2): THREE.BufferGeometry {
  const segments = roundedBoxSegments(radius, smoothness);
  return getGeo(
    `rbox|${w}|${h}|${d}|${r3(radius)}|${segments}`,
    () => new RoundedBoxGeometry(w, h, d, segments, radius),
  );
}

export function cylinderGeo(rTop: number, rBottom: number, h: number, segments: number): THREE.BufferGeometry {
  return getGeo(
    `cyl|${rTop}|${rBottom}|${h}|${segments}`,
    () => new THREE.CylinderGeometry(rTop, rBottom, h, segments),
  );
}

export function sphereGeo(r: number, ws = 12, hs = 12): THREE.BufferGeometry {
  return getGeo(`sph|${r}|${ws}|${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
}

export function torusArcGeo(
  r: number,
  tube: number,
  radialSegs: number,
  tubularSegs: number,
  arc: number,
): THREE.BufferGeometry {
  return getGeo(
    `torus|${r}|${tube}|${radialSegs}|${tubularSegs}|${r3(arc)}`,
    () => new THREE.TorusGeometry(r, tube, radialSegs, tubularSegs, arc),
  );
}

function roundedRectShape<T extends THREE.Shape | THREE.Path>(target: T, w: number, h: number, r: number): T {
  const hw = w / 2;
  const hh = h / 2;
  const rr = Math.min(r, hw, hh);
  target.moveTo(-hw + rr, -hh);
  target.lineTo(hw - rr, -hh);
  target.absarc(hw - rr, -hh + rr, rr, -Math.PI / 2, 0, false);
  target.lineTo(hw, hh - rr);
  target.absarc(hw - rr, hh - rr, rr, 0, Math.PI / 2, false);
  target.lineTo(-hw + rr, hh);
  target.absarc(-hw + rr, hh - rr, rr, Math.PI / 2, Math.PI, false);
  target.lineTo(-hw, -hh + rr);
  target.absarc(-hw + rr, -hh + rr, rr, Math.PI, Math.PI * 1.5, false);
  return target;
}

/** Divisions d'un quart d'arc de cadre : ExtrudeGeometry en fait le double sur un arc. */
const FRAME_CURVE_SEGMENTS = 2;

/**
 * Plaque rectangulaire arrondie percée d'une ouverture arrondie, extrudée sur
 * Z et centrée. Équivalent visuel du CSG Base−Subtraction utilisé avant pour
 * les cadres de fenêtres, pour une fraction du coût.
 */
export function frameWithHoleGeo(
  outerW: number,
  outerH: number,
  outerR: number,
  innerW: number,
  innerH: number,
  innerR: number,
  depth: number,
): THREE.BufferGeometry {
  const key = `frame|${outerW}|${outerH}|${r3(outerR)}|${innerW}|${innerH}|${r3(innerR)}|${depth}`;
  return getGeo(key, () => {
    const shape = roundedRectShape(new THREE.Shape(), outerW, outerH, outerR);
    shape.holes.push(roundedRectShape(new THREE.Path(), innerW, innerH, innerR));
    // Coins de quelques centimètres : 4 segments par arc suffisent (les 24 par
    // défaut d'ExtrudeGeometry faisaient 1 200 sommets par cadre).
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: FRAME_CURVE_SEGMENTS });
    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0, -depth / 2));
    geo.computeVertexNormals();
    return geo;
  });
}
