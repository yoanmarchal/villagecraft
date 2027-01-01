import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { bend } from '../town';
import { bendFlat, cutForBend } from './bendGeometry';

const areaOf = (geo: THREE.BufferGeometry) => {
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(geo.getAttribute('position'), geo.index!.getX(i));
  let area = 0;
  for (let i = 0; i < geo.index!.count; i += 3) area += new THREE.Triangle(at(i), at(i + 1), at(i + 2)).getArea();
  return area;
};

describe('cutForBend', () => {
  const wall = new THREE.BoxGeometry(1, 1, 0.1);
  const placed = new THREE.Matrix4().makeTranslation(7.5, 0.5, 2);

  it('coupe une plaque d’une case en tranches d’un tiers, sans rien perdre', () => {
    const cut = cutForBend(wall, placed);
    expect(areaOf(cut)).toBeCloseTo(areaOf(wall), 6);
    const position = cut.getAttribute('position');
    const normal = new THREE.Vector3();
    for (let i = 0; i < cut.index!.count; i += 3) {
      const corners = [0, 1, 2].map((k) => new THREE.Vector3().fromBufferAttribute(position, cut.index!.getX(i + k)));
      const xs = corners.map((corner) => corner.x);
      expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.3334);
      // Même sens qu'à l'origine : la face regarde toujours dehors.
      normal.fromBufferAttribute(cut.getAttribute('normal'), cut.index!.getX(i));
      expect(
        new THREE.Triangle(...(corners as [THREE.Vector3, THREE.Vector3, THREE.Vector3]))
          .getNormal(new THREE.Vector3())
          .dot(normal),
      ).toBeGreaterThan(0.99);
    }
  });

  it('partage la découpe d’une case à l’autre, et garde telles quelles les petites pièces', () => {
    expect(cutForBend(wall, new THREE.Matrix4().makeTranslation(31.5, 3, 7))).toBe(cutForBend(wall, placed));
    const stone = new THREE.BoxGeometry(0.4, 0.2, 0.1);
    expect(cutForBend(stone, placed)).toBe(stone);
  });
});

describe('bendFlat', () => {
  it('garde alignés trois points d’une même tranche, et suit le cercle aux plans de coupe', () => {
    for (const [X, Z, sectors] of [
      [8, 0, 22],
      [21, 1, 22],
      [40, 6, 63],
    ]) {
      const [a, middle, b] = [0, 0.1, 1 / 3 - 1e-9].map((dx) => bendFlat(X + dx, Z, sectors));
      const cross = (b[0] - a[0]) * (middle[1] - a[1]) - (b[1] - a[1]) * (middle[0] - a[0]);
      expect(Math.abs(cross)).toBeLessThan(1e-9);
      const exact = bend(X, Z, sectors);
      expect(Math.hypot(a[0] - exact[0], a[1] - exact[1])).toBeLessThan(1e-9);
    }
  });
});
