import { describe, expect, it } from 'vitest';
import { decodeVillage, encodeVillage } from './shareLink';
import type { SavedVillage } from './villageStorage';

describe('encodeVillage / decodeVillage', () => {
  it('aller-retour sans perte, ordre des blocs compris', () => {
    const village: SavedVillage = {
      gridSize: 5,
      blocks: [
        [4, 0, 4],
        [0, 0, 0],
        [0, 1, 0],
        [4, 1, 4],
        [4, 9, 4],
      ],
      terrain: {
        seed: 0xfedcba98,
        sculpt: [
          [0, 0, -8],
          [4, 2, 3],
        ],
      },
    };
    expect(decodeVillage(encodeVillage(village))).toEqual(village);
  });

  it('garde plus de 255 cases modelées', () => {
    const sculpt: Array<[number, number, number]> = [];
    for (let z = 0; z < 20; z += 1) for (let x = 0; x < 20; x += 1) sculpt.push([x, z, 1]);
    const village: SavedVillage = { gridSize: 20, blocks: [[1, 0, 1]], terrain: { seed: 5, sculpt } };
    expect(decodeVillage(encodeVillage(village))).toEqual(village);
  });

  it('garde la rivière, et ne change pas le code des villages qui n’en ont pas', () => {
    const dry = { seed: 9, sculpt: [[1, 2, -3]] as Array<[number, number, number]> };
    const village: SavedVillage = { gridSize: 5, blocks: [[1, 0, 1]], terrain: { ...dry, river: true } };
    expect(decodeVillage(encodeVillage(village))).toEqual(village);
    const code = encodeVillage({ ...village, terrain: dry });
    expect(atob(code.replace(/-/g, '+').replace(/_/g, '/')).charCodeAt(0)).toBe(2);
  });

  it('garde une ville ronde, avec ou sans rivière, et refuse un bloc dans une rue', () => {
    const blocks: SavedVillage['blocks'] = [
      [40, 0, 4],
      [0, 0, 0],
    ];
    const sculpt: Array<[number, number, number]> = [[30, 3, -2]];
    for (const river of [{}, { river: true as const }]) {
      const village: SavedVillage = { gridSize: 15, rings: 2, blocks, terrain: { seed: 7, sculpt, ...river } };
      expect(decodeVillage(encodeVillage(village))).toEqual(village);
    }
    expect(decodeVillage(encodeVillage({ gridSize: 15, rings: 2, blocks: [[0, 0, 2]] }))).toBeNull();
    expect(decodeVillage(encodeVillage({ gridSize: 15, rings: 9, blocks: [] }))).toBeNull();
  });

  it('gère un village vide', () => {
    expect(decodeVillage(encodeVillage({ gridSize: 3, blocks: [] }))).toEqual({
      gridSize: 3,
      blocks: [],
      terrain: { seed: 0, sculpt: [] },
    });
  });

  it('lit encore les liens d’avant le terrain (v1)', () => {
    // [1, 3, (0, 0, 0), (2, 1, 2)]
    expect(decodeVillage(btoa(String.fromCharCode(1, 3, 0, 0, 0, 2, 1, 2)))).toEqual({
      gridSize: 3,
      blocks: [
        [0, 0, 0],
        [2, 1, 2],
      ],
      terrain: { seed: 0, sculpt: [] },
    });
  });

  it('produit un code utilisable tel quel dans une URL', () => {
    const blocks: SavedVillage['blocks'] = [];
    for (let x = 0; x < 5; x += 1)
      for (let z = 0; z < 5; z += 1) for (let y = 0; y < 10; y += 1) blocks.push([x, y, z]);
    const code = encodeVillage({ gridSize: 5, blocks });

    expect(code).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(code.length).toBeLessThan(1100);
  });

  it.each([
    ['garbage', '%%%'],
    ['mauvaise version', encodeVillage({ gridSize: 3, blocks: [] }).replace(/^A/, 'B')],
    ['taille de grille hors bornes', encodeVillage({ gridSize: 99, blocks: [] })],
    ['bloc hors grille', encodeVillage({ gridSize: 3, blocks: [[3, 0, 0]] })],
    ['modelage hors grille', encodeVillage({ gridSize: 3, blocks: [], terrain: { seed: 1, sculpt: [[3, 0, 1]] } })],
    ['bloc trop haut', encodeVillage({ gridSize: 3, blocks: [[0, 10, 0]] })],
  ])('rejette un code invalide (%s)', (_label, code) => {
    expect(decodeVillage(code)).toBeNull();
  });
});
