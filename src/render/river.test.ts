import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { parseTerrain, shiftTerrain, terrainEquals, withRiver, type TerrainShape } from '../terrainShape';
import { groundHeight } from './landscape';
import { reliefFor } from './relief';
import { setRiverShader } from './reliefUniforms';
import { BANK, riverCells, riverCentre, riverDistance, riverFor, RIVER_BED, WATER_LEVEL, waterLevelAt } from './river';

const wet = (seed: number): TerrainShape => ({ seed, sculpt: [], river: true });
const SEEDS = [1, 2, 3, 7, 42, 99, 1234, 0xfedcba98];
const SIZES = [3, 5, 8, 12, 16, 20];

describe('river', () => {
  it('n’existe que si le terrain la demande', () => {
    expect(riverFor(12, { seed: 3, sculpt: [] })).toBeNull();
    expect(riverCells(null, 12, 12).size).toBe(0);
    expect(waterLevelAt(null, 0, 0)).toBe(-Infinity);
  });

  it('coupe toujours la grille en deux rives où bâtir', () => {
    for (const seed of SEEDS)
      for (const size of SIZES) {
        const river = riverFor(size, wet(seed))!;
        const cells = riverCells(river, size, size);
        for (let line = 0; line < size; line += 1) {
          const row = Array.from({ length: size }, (_, i) =>
            cells.has(river.axis === 'x' ? `${line},${i}` : `${i},${line}`),
          );
          expect(row.includes(true), `${seed}/${size}`).toBe(true);
        }
        // De la place sur chaque rive, en moyenne.
        expect(cells.size, `${seed}/${size}`).toBeLessThan(size * size * (size < 5 ? 1 : 0.65));
      }
  });

  it('creuse un lit sous l’eau et laisse les rives au sec', () => {
    for (const seed of SEEDS) {
      const relief = reliefFor(12, 1, wet(seed));
      const river = relief.river!;
      for (let along = -8; along <= 8; along += 1) {
        const { across } = riverCentre(river, along);
        const at = (over: number): [number, number] => (river.axis === 'x' ? [along, over] : [over, along]);
        expect(groundHeight(...at(across), 30, relief)).toBeCloseTo(RIVER_BED, 5);
        const [x, z] = at(across + (river.half + BANK) * 1.15);
        expect(riverDistance(river, x, z)).toBeGreaterThan(river.half);
        expect(groundHeight(x, z, 30, relief)).toBeGreaterThan(WATER_LEVEL);
      }
    }
  });

  it('ne compile sa formule dans les shaders que s’il y a une rivière', () => {
    const material = new THREE.MeshStandardMaterial();
    const dry = { ...material.defines };
    setRiverShader(material, true);
    expect(material.defines).toHaveProperty('VC_RIVER');
    setRiverShader(material, false);
    expect(material.defines).toEqual(dry);
  });

  it('accompagne la forme du terrain : lecture, égalité, redimensionnement', () => {
    const shape = wet(5);
    expect(parseTerrain(JSON.parse(JSON.stringify(shape)), 12)).toEqual(shape);
    expect(parseTerrain({ seed: 5, sculpt: [], river: 'yes' }, 12)).toEqual({ seed: 5, sculpt: [] });
    expect(terrainEquals(shape, withRiver(shape, false))).toBe(false);
    expect(terrainEquals(shape, wet(5))).toBe(true);
    expect(shiftTerrain(shape, 1, 1, 14).river).toBe(true);
  });
});
