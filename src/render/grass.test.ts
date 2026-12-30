import { describe, expect, it } from 'vitest';
import { scatterTufts, wearMap, WEAR_MARGIN } from './grass';
import { FLAT_RELIEF } from './relief';

describe('wearMap', () => {
  // Deux maisons au bord z = 0 (x = 0 et 2), une rue entre elles.
  const map = wearMap((x, z) => z === 0 && (x === 0 || x === 2), 6, 4);
  const at = (x: number, z: number) => map.data[(z + WEAR_MARGIN) * map.width + x + WEAR_MARGIN];

  it('trace un sentier au débouché de la rue, qui s’efface', () => {
    expect(at(1, -1)).toBeGreaterThan(at(0, -1));
    expect(at(1, -3)).toBeGreaterThan(0);
    expect(at(1, -3)).toBeLessThan(at(1, -1));
    expect(at(0, -3)).toBe(0);
  });

  it('use le tour de la grille et laisse le bord de la carte intact', () => {
    expect(at(6, 2)).toBeGreaterThan(0);
    for (let x = -WEAR_MARGIN; x < 6 + WEAR_MARGIN; x += 1) expect(at(x, -WEAR_MARGIN)).toBe(0);
  });
});

describe('scatterTufts', () => {
  it('sème hors de la grille, toujours pareil', () => {
    const tufts = scatterTufts(12, 8, 40, FLAT_RELIEF);
    expect(tufts.length).toBeGreaterThan(500);
    for (const { x, z } of tufts) expect(Math.abs(x) > 6 || Math.abs(z) > 4).toBe(true);
    expect(scatterTufts(12, 8, 40, FLAT_RELIEF)).toEqual(tufts);
  });
});
