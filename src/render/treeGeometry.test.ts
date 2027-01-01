import { describe, expect, it } from 'vitest';
import { paintedBroadleafMiddle, treeShapes, undergrowthShapes } from './treeGeometry';

const triangles = (geometry: { index: { count: number } | null }) => geometry.index!.count / 3;

describe.each(['broadleaf', 'conifer'] as const)('treeShapes(%s)', (kind) => {
  const { levels, shadow } = treeShapes(kind);

  it('tient son budget de triangles à chaque niveau', () => {
    // Un millier d'arbres se partagent le niveau 2, une centaine le 1, une dizaine le 0.
    expect(triangles(levels[0])).toBeLessThan(10000);
    expect(triangles(levels[1])).toBeLessThan(750);
    expect(triangles(levels[2])).toBeLessThan(130);
    expect(triangles(shadow)).toBeLessThan(750);
  });

  it('garde la même stature d’un niveau à l’autre', () => {
    const boxes = levels.map((level) => (level.computeBoundingBox(), level.boundingBox!));
    for (const box of boxes) {
      expect(box.min.y).toBeCloseTo(0, 1);
      expect(Math.abs(box.max.y - boxes[0].max.y)).toBeLessThan(0.4);
      expect(Math.abs(box.max.x - boxes[0].max.x)).toBeLessThan(0.4);
    }
  });

  it('ne contient aucun sommet invalide', () => {
    for (const { attributes } of [...levels, shadow])
      for (const name of ['position', 'normal', 'color'])
        expect([...attributes[name].array].every(Number.isFinite)).toBe(true);
  });
});

describe('paintedBroadleafMiddle', () => {
  it('tient le budget et la stature des masses qu’il remplace', () => {
    const painted = paintedBroadleafMiddle();
    const plain = treeShapes('broadleaf').levels[1];
    expect(triangles(painted)).toBeLessThan(750);
    for (const geometry of [painted, plain]) geometry.computeBoundingBox();
    expect(Math.abs(painted.boundingBox!.max.y - plain.boundingBox!.max.y)).toBeLessThan(0.3);
    expect([...painted.attributes.position.array].every(Number.isFinite)).toBe(true);
  });
});

describe.each(['bush', 'rock', 'grass', 'bloom'] as const)('undergrowthShapes(%s)', (kind) => {
  const { levels, shadow } = undergrowthShapes(kind);

  it('tient son budget de triangles à chaque niveau', () => {
    expect(triangles(levels[0])).toBeLessThan(2200);
    expect(triangles(levels[1])).toBeLessThan(520);
    expect(triangles(levels[2])).toBeLessThan(200);
  });

  it('ne dessine aucune facette sans normale : un pixel invalide noircit toute l’image', () => {
    for (const geometry of shadow ? [...levels, shadow] : levels) {
      const { normal, position } = geometry.attributes;
      for (const i of geometry.index!.array) {
        const length = Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i));
        expect(length).toBeGreaterThan(0.5);
        expect(Number.isFinite(position.getX(i) + position.getY(i) + position.getZ(i))).toBe(true);
      }
    }
  });
});
