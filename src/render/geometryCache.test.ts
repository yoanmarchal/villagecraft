import { describe, expect, it } from 'vitest';
import type { HollowShape } from '../utils/cellUtils';
import { signedArea, type Polygon } from '../utils/polygon';
import { boxGeo } from './geometry/primitives';
import { hollowSheetGeo, innerContourXZ } from './geometry/shells';
import { geometryCacheSize, MAX_CACHED_GEOMETRIES } from './geometryCache';

describe('geometryCache', () => {
  it('partage la même géométrie pour les mêmes paramètres', () => {
    expect(boxGeo(1, 2, 3)).toBe(boxGeo(1, 2, 3));
  });

  it('reste borné et garde les géométries récemment utilisées', () => {
    const hot = boxGeo(0.123, 0.456, 0.789);
    for (let i = 0; i < 5000; i += 1) {
      boxGeo(1 + i / 10000, 1, 1);
      if (i % 100 === 0) boxGeo(0.123, 0.456, 0.789); // toujours "chaude"
    }

    expect(geometryCacheSize()).toBeLessThanOrEqual(MAX_CACHED_GEOMETRIES);
    expect(boxGeo(0.123, 0.456, 0.789)).toBe(hot);
  });
});

describe('hollowSheetGeo', () => {
  // Trémie d'un escalier en L, à 3 mm des murs : son coin sort de l'angle arrondi de la pièce.
  const L: Polygon = [
    [0.263, 0.115],
    [0.263, 0.417],
    [-0.417, 0.417],
    [-0.417, -0.39],
    [-0.095, -0.39],
    [-0.095, 0.115],
  ];
  const radii = { backLeft: 0.1, backRight: 0.1, frontLeft: 0.1, frontRight: 0.1, max: 0.1, uniform: true };
  const pillars = { backLeft: false, backRight: false, frontLeft: false, frontRight: false };

  /** Aire du dessus de la nappe. */
  const topArea = (shape: HollowShape, hole?: Polygon) => {
    const geo = hollowSheetGeo(radii, shape, 0.01, hole);
    const p = geo.getAttribute('position');
    let area = 0;
    for (let i = 0; i < geo.index!.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => geo.index!.getX(i + k));
      if ([a, b, c].some((v) => Math.abs(p.getY(v) - 0.01) > 1e-5)) continue;
      area += Math.abs(signedArea([a, b, c].map((v): [number, number] => [p.getX(v), p.getZ(v)])));
    }
    return area;
  };

  it('laisse la trémie ouverte dans chaque angle de la pièce, des deux côtés', () => {
    for (const sx of [1, -1] as const)
      for (const sz of [1, -1] as const)
        for (const turned of [false, true]) {
          const hole = L.map(([x, z]): [number, number] => (turned ? [-z * sx, -x * sz] : [x * sx, z * sz]));
          const shape: HollowShape = {
            sides: {
              left: sx > 0 ? 'exterior' : 'open',
              right: sx > 0 ? 'open' : 'exterior',
              front: sz > 0 ? 'exterior' : 'open',
              back: sz > 0 ? 'open' : 'exterior',
            },
            pillars,
          };
          const wanted = Math.abs(signedArea(innerContourXZ(shape, radii))) - Math.abs(signedArea(L));
          expect(Math.abs(topArea(shape, hole) - wanted), `${sx} ${sz} ${turned}`).toBeLessThan(0.002);
        }
  });
});
