import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { VillageGrid } from '../../villageGrid';
import { buildVillage } from '../buildVillage';
import { pickRenderSettings } from '../renderSettings';
import { useControlStore } from '../../store/controlStore';
import type { Part } from '../parts';
import type { CellContext } from './context';

// Intercepte les toits d'une vraie construction (maisons et dessus d'arches).
const tiles: THREE.Box3[] = [];
function keepTiles({ cell }: CellContext, parts: Part[]): Part[] {
  for (const p of parts) {
    // Les pierres de parement des arches sont, elles aussi, des blocs de détail.
    if (!p.rigidNormals || p.mat.roughness !== 0.86) continue;
    const box = new THREE.Box3().setFromBufferAttribute(p.geo.getAttribute('position') as THREE.BufferAttribute);
    tiles.push(box.applyMatrix4(p.matrix).translate(new THREE.Vector3(cell.x, cell.y, cell.z)));
  }
  return parts;
}
vi.mock('./roofCellParts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./roofCellParts')>();
  return { ...original, roofCellParts: (ctx: CellContext) => keepTiles(ctx, original.roofCellParts(ctx)) };
});
vi.mock('./archCellParts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./archCellParts')>();
  return { ...original, archCellParts: (ctx: CellContext) => keepTiles(ctx, original.archCellParts(ctx)) };
});

beforeEach(() => {
  tiles.length = 0;
});

function build(columns: Array<[number, number]>, levels = 3) {
  const grid = new VillageGrid(9, 10, 9);
  for (const [x, z] of columns) for (let y = 0; y < levels; y += 1) grid.addBlock(x, y, z);
  buildVillage(
    grid.getOccupiedCells(),
    (x, y, z) => grid.toWorldPosition(x, y, z),
    pickRenderSettings(useControlStore.getState()),
  );
}

/** Tuiles regroupées par rang (même hauteur, même pan), dans l'ordre du faîtage `axis`. */
function rows(axis: 'x' | 'z'): THREE.Box3[][] {
  const across = axis === 'x' ? 'z' : 'x';
  const found = new Map<string, THREE.Box3[]>();
  for (const box of tiles) {
    // Au centième, décalé : une cote pile entre deux arrondis séparerait un rang.
    const key = [box.min.y, box.min[across]].map((v) => Math.round(v * 100 + 0.137)).join('|');
    found.set(key, [...(found.get(key) ?? []), box]);
  }
  return [...found.values()].map((row) => row.sort((a, b) => a.min[axis] - b.min[axis]));
}

describe('tuiles des toits', () => {
  for (const axis of ['x', 'z'] as const) {
    const along = (...cells: number[]): Array<[number, number]> => cells.map((k) => (axis === 'x' ? [k, 4] : [4, k]));
    for (const [name, cells] of [
      ['une rangée de maisons', [2, 3, 4, 5]],
      ['une arche entre deux maisons', [1, 2, 4, 5]],
      ['une arche large', [1, 2, 5, 6]],
    ] as const) {
      it(`se suivent sans se chevaucher ni laisser de trou : ${name}, selon ${axis}`, () => {
        build(along(...cells));
        const all = rows(axis);
        expect(all.length).toBeGreaterThan(10);
        for (const row of all) {
          // D'un pignon à l'autre, arche comprise.
          expect(row[0].min[axis]).toBeCloseTo(cells[0] - 0.54, 1);
          expect(row[row.length - 1].max[axis]).toBeCloseTo(cells[cells.length - 1] + 0.54, 1);
          for (let i = 1; i < row.length; i += 1) {
            const gap = row[i].min[axis] - row[i - 1].max[axis];
            expect(gap).toBeGreaterThan(0);
            expect(gap).toBeLessThan(0.01);
          }
        }
      });
    }
  }
});
