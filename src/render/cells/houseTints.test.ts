import { describe, expect, it } from 'vitest';
import { useControlStore } from '../../store/controlStore';
import { pickRenderSettings } from '../renderSettings';
import { houseSettings } from './houseTints';

const settings = pickRenderSettings(useControlStore.getState());

describe('houseSettings', () => {
  it('ne dépend pas de l’ordre des colonnes', () => {
    const columns = [
      { x: 1, z: 2 },
      { x: 2, z: 2 },
      { x: 2, z: 3 },
    ];
    expect(houseSettings(settings, columns)).toEqual(houseSettings(settings, [...columns].reverse()));
  });

  it('distingue deux quartiers voisins', () => {
    const at = (x: number, z: number) => houseSettings(settings, [{ x, z }]);
    for (let x = 0; x < 20; x += 4)
      for (let z = 0; z < 20; z += 4)
        for (const next of [at(x + 4, z), at(x, z + 4)]) {
          expect(next.wallBaseColor).not.toBe(at(x, z).wallBaseColor);
          expect(next.roofBaseColor).not.toBe(at(x, z).roofBaseColor);
        }
  });

  it('ne repeint pas une maison agrandie dans son quartier', () => {
    expect(houseSettings(settings, [{ x: 4, z: 4 }])).toEqual(
      houseSettings(settings, [
        { x: 4, z: 4 },
        { x: 5, z: 4 },
        { x: 6, z: 6 },
      ]),
    );
  });

  it('varie d’une maison à l’autre, et ne change que des couleurs valides', () => {
    const houses = Array.from({ length: 40 }, (_, i) =>
      houseSettings(settings, [{ x: (i % 8) * 4, z: Math.floor(i / 8) * 4 }]),
    );
    for (const key of ['wallBaseColor', 'roofBaseColor', 'spireColor'] as const) {
      expect(new Set(houses.map((house) => house[key])).size).toBeGreaterThan(2);
      for (const house of houses) expect(house[key]).toMatch(/^#[0-9a-f]{6}$/);
    }
    const shutters = houses.map((house) => house.shutterColor);
    expect(shutters).toContain(null);
    expect(new Set(shutters).size).toBeGreaterThan(3);
    const { wallBaseColor: _w, roofBaseColor: _r, spireColor: _s, shutterColor: _v, ...rest } = houses[0];
    expect(settings).toMatchObject(rest);
  });
});
