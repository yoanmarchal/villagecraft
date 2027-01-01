/**
 * Prismes verticaux : contour du plan XZ extrudé en hauteur (corps de cellule, marches, raccords d'angle).
 */

import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getRoundedRectContourPoints, type CornerRadii } from '../../utils/cellUtils';
import type { Polygon } from '../../utils/polygon';
import { getGeo, r3 } from '../geometryCache';

/**
 * Angle de pli des contours extrudés : en deçà, deux facettes voisines
 * partagent leurs normales. Les arcs des tours et des coins arrondis (10
 * segments par quart de tour, 9° entre facettes) sont ainsi lissés — à plat,
 * chaque facette se lisait comme une bande verticale sous la lumière du ciel —
 * tandis que les angles droits et les arêtes haut/bas restent vifs.
 */
const CONTOUR_CREASE_ANGLE = Math.PI / 6;

export const radiiKey = (radii: CornerRadii) =>
  `${r3(radii.backLeft)},${r3(radii.backRight)},${r3(radii.frontLeft)},${r3(radii.frontRight)}`;

/** Clé d'un polygone (trémie) : ses sommets au millimètre. */
export const polygonKey = (polygon: Polygon | undefined) =>
  polygon ? polygon.map(([x, z]) => `${r3(x)}:${r3(z)}`).join(';') : '';

/** Prisme vertical de section `sectionXZ` (coordonnées scène), de y0 à y1, percé des polygones `holesXZ`. */
export function verticalPrism(
  sectionXZ: Array<[number, number]>,
  y0: number,
  y1: number,
  holesXZ: Array<Array<[number, number]>> = [],
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Plan de la shape XY → scène XZ avec z = −y (même convention que shapedBoxGeo).
  sectionXZ.forEach(([x, z], i) => (i === 0 ? shape.moveTo(x, -z) : shape.lineTo(x, -z)));
  shape.closePath();
  for (const holeXZ of holesXZ) {
    const path = new THREE.Path();
    holeXZ.forEach(([x, z], i) => (i === 0 ? path.moveTo(x, -z) : path.lineTo(x, -z)));
    path.closePath();
    shape.holes.push(path);
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false });
  geo.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
  geo.applyMatrix4(new THREE.Matrix4().makeTranslation(0, y0, 0));
  return toCreasedNormals(geo, CONTOUR_CREASE_ANGLE);
}

/**
 * Ex-ShapedBox : section XZ à radii par coin, extrudée sur Y et recentrée.
 * Coins exposés → arrondis (tour), coins joints → angle droit.
 */
export function shapedBoxGeo(w: number, h: number, d: number, radii: CornerRadii): THREE.BufferGeometry {
  return getGeo(`shaped|${r3(w)}|${r3(h)}|${r3(d)}|${radiiKey(radii)}`, () => {
    const points = getRoundedRectContourPoints(w / 2, d / 2, radii);
    const shape = new THREE.Shape();
    points.forEach(([px, py], i) => (i === 0 ? shape.moveTo(px, py) : shape.lineTo(px, py)));
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
    // Plan shape XY → scène XZ, extrusion Z → hauteur Y, recentrée.
    geo.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(0, -h / 2, 0));
    return toCreasedNormals(geo, CONTOUR_CREASE_ANGLE);
  });
}

/**
 * Prisme vertical de section `section` (polygone XZ, dans un sens ou dans
 * l'autre), de y = 0 à y = `height` : marches dansantes d'un quart tournant.
 */
export function prismGeo(section: Polygon, height: number): THREE.BufferGeometry {
  return getGeo(`prism|${polygonKey(section)}|${r3(height)}`, () => verticalPrism(section, 0, height));
}

/**
 * Marche de vis (escalier en colimaçon) : prisme trapézoïdal entre les rayons
 * `r0` (noyau) et `r1` (bord extérieur), ouvert de `angle` autour de +Z
 * (de −angle/2 à +angle/2, direction (sin a, cos a)), épais de `height`
 * et centré en hauteur — une rotation Y de φ l'oriente vers (sin φ, cos φ).
 */
export function wedgeGeo(r0: number, r1: number, angle: number, height: number): THREE.BufferGeometry {
  return getGeo(`wedge|${r3(r0)}|${r3(r1)}|${r3(angle)}|${r3(height)}`, () => {
    const half = angle / 2;
    const point = (r: number, a: number): [number, number] => [r * Math.sin(a), r * Math.cos(a)];
    return verticalPrism(
      [point(r0, -half), point(r1, -half), point(r1, half), point(r0, half)],
      -height / 2,
      height / 2,
    );
  });
}

/**
 * Prisme vertical (y de 0 à `height`) dont la section est le "coin" laissé
 * par un arrondi de rayon `r` : le carré [0, r]² moins le quart de disque
 * centré en (r, r). Le coin carré est à l'origine, le prisme s'étend vers +X
 * et +Z. Sert à faire épouser à une maçonnerie plate (arche, parapet) le
 * contour arrondi d'une tour contre laquelle elle s'appuie.
 */
export function cornerFilletGeo(r: number, height: number): THREE.BufferGeometry {
  return getGeo(`fillet|${r3(r)}|${r3(height)}`, () => {
    const section: Array<[number, number]> = [
      [0, 0],
      [r, 0],
    ];
    // Même découpage que getRoundedRectContourPoints (10 segments par quart) :
    // l'arc du raccord tombe pile sur les sommets du contour de la tour.
    const ARC_SEGS = 10;
    // Arc du point (r, 0) au point (0, r), côté de l'origine (angles 270° → 180°).
    for (let i = 1; i < ARC_SEGS; i += 1) {
      const a = (3 * Math.PI) / 2 - (Math.PI / 2) * (i / ARC_SEGS);
      section.push([r + Math.cos(a) * r, r + Math.sin(a) * r]);
    }
    section.push([0, r]);
    const geo = verticalPrism(section, 0, height);
    geo.computeVertexNormals();
    return geo;
  });
}
