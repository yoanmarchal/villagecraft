import { describe, expect, it } from 'vitest';
import { streetLightMap } from './streetLight';

describe('streetLightMap', () => {
  // Rangée de maisons en z = 0, une seule fenêtre en (1, 0) ; un mur en (1, 2) barre la lueur.
  const built = (x: number, z: number) => (z === 0 && x >= 0 && x < 3) || (x === 1 && z === 2);
  const map = streetLightMap(built, [{ x: 1, z: 0, lift: 0 }], 4, 4);
  const at = (x: number, z: number) => map.data[(z + 3) * map.width + x + 3];

  it('éclaire la rue devant la fenêtre, des deux côtés de la maison', () => {
    expect(at(1, 1)).toBeGreaterThan(100);
    expect(at(1, -1)).toBeGreaterThan(at(1, -2));
    expect(at(1, -2)).toBeGreaterThan(0);
  });

  it('faiblit quand la fenêtre est perchée sur un socle', () => {
    const raised = streetLightMap(built, [{ x: 1, z: 0, lift: 1 }], 4, 4);
    const i = 4 * map.width + 4;
    expect(raised.data[i]).toBeGreaterThan(0);
    expect(raised.data[i]).toBeLessThan(map.data[i] / 2);
  });

  it("s'arrête au premier bâtiment et laisse le reste dans le noir", () => {
    expect(at(1, 2)).toBe(0);
    expect(at(1, 3)).toBe(0);
    expect(at(0, 0)).toBe(0);
    expect(at(3, 3)).toBe(0);
  });
});
