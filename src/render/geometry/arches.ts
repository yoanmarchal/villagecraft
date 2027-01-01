/**
 * Arches : bloc maçonné évidé par un arc surbaissé, et ses claveaux.
 */

import * as THREE from 'three';
import { getGeo, r3 } from '../geometryCache';
import { STONE_JOINT } from './stones';

/**
 * Cercle de l'intrados d'un arc surbaissé de `span` cases, qui s'appuie sur
 * les bords bas de la rue (x = ±span/2, y = −0.5) et monte de `rise` en son
 * milieu. Coordonnées centrées sur le milieu de l'arche.
 */
export function archCircle(rise: number, span: number): { centerY: number; radius: number; springAngle: number } {
  const halfSpan = span / 2;
  const radius = (halfSpan * halfSpan + rise * rise) / (2 * rise);
  const centerY = -0.5 + rise - radius;
  const springAngle = Math.atan2(-0.5 - centerY, halfSpan); // angle du point d'appui droit
  return { centerY, radius, springAngle };
}

const ARC_SEGMENTS_PER_CELL = 24;

/**
 * Corps de l'arche, tranche n° `slice` (0 = côté x négatif) d'une arche de
 * `span` cases : la cellule entière en maçonnerie, dont le dessous est
 * creusé par l'arc (intrados) — comme un pont ou une porte de ville, et non
 * un portique sur piliers. Profil dans le plan XY (portée selon X), extrudé
 * sur Z (sens du passage), centré sur la cellule.
 */
export function archBodyGeo(rise: number, span = 1, slice = 0): THREE.BufferGeometry {
  return getGeo(`archBody|${r3(rise)}|${span}|${slice}`, () => {
    const { centerY, radius } = archCircle(rise, span);
    const x0 = -span / 2 + slice;
    const x1 = x0 + 1;
    const offset = x0 + 0.5; // centre de la tranche dans le repère de l'arche
    const intrados = (x: number) => Math.max(-0.5, centerY + Math.sqrt(Math.max(0, radius * radius - x * x)));

    const shape = new THREE.Shape();
    shape.moveTo(x1 - offset, intrados(x1));
    shape.lineTo(x1 - offset, 0.5);
    shape.lineTo(x0 - offset, 0.5);
    shape.lineTo(x0 - offset, intrados(x0));
    for (let i = 1; i < ARC_SEGMENTS_PER_CELL; i += 1) {
      const x = x0 + i / ARC_SEGMENTS_PER_CELL;
      shape.lineTo(x - offset, intrados(x));
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0, -0.5));
    geo.computeVertexNormals();
    return geo;
  });
}

/** Angle (radians, 0 = +X) du milieu du claveau n° `index` sur `count`. */
function archVoussoirMidAngle(rise: number, span: number, index: number, count: number): number {
  const { springAngle } = archCircle(rise, span);
  return springAngle + ((Math.PI - 2 * springAngle) * (index + 0.5)) / count;
}

/** Abscisse (repère centré sur l'arche) du milieu du claveau n° `index` — sert à le rattacher à une case. */
export function archVoussoirMidX(rise: number, span: number, index: number, count: number): number {
  const { radius } = archCircle(rise, span);
  return Math.cos(archVoussoirMidAngle(rise, span, index, count)) * radius;
}

/**
 * Claveau n° `index` (sur `count`) d'une arche de `span` cases : secteur de
 * couronne autour de l'intrados, d'épaisseur `depth` selon Z, centré en
 * z = 0, dans le repère centré sur l'arche. Un petit jour angulaire sépare
 * les claveaux ; `extraHeight` allonge la clé de voûte.
 */
export function archVoussoirGeo(
  rise: number,
  index: number,
  count: number,
  ringWidth: number,
  depth: number,
  extraHeight = 0,
  span = 1,
): THREE.BufferGeometry {
  const key = `voussoir|${r3(rise)}|${index}|${count}|${r3(ringWidth)}|${r3(depth)}|${r3(extraHeight)}|${span}`;
  return getGeo(key, () => {
    const { centerY, radius, springAngle } = archCircle(rise, span);
    const arc = Math.PI - 2 * springAngle;
    const gap = STONE_JOINT / radius; // même joint que le parement, quel que soit le rayon
    const a0 = springAngle + (arc * index) / count + gap / 2;
    const a1 = springAngle + (arc * (index + 1)) / count - gap / 2;
    const inner = radius;
    const outer = radius + ringWidth + extraHeight;

    const shape = new THREE.Shape();
    const steps = 4;
    for (let i = 0; i <= steps; i += 1) {
      const a = a0 + ((a1 - a0) * i) / steps;
      const point: [number, number] = [Math.cos(a) * inner, centerY + Math.sin(a) * inner];
      if (i === 0) shape.moveTo(...point);
      else shape.lineTo(...point);
    }
    for (let i = steps; i >= 0; i -= 1) {
      const a = a0 + ((a1 - a0) * i) / steps;
      shape.lineTo(Math.cos(a) * outer, centerY + Math.sin(a) * outer);
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0, -depth / 2));
    geo.computeVertexNormals();
    return geo;
  });
}
