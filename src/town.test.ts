import { describe, expect, it } from 'vitest';
import { bend, roundTown, sectorsAt } from './town';
import { BlockType } from './types';
import { makeCellLookup } from './utils/cellUtils';
import { VillageGrid } from './villageGrid';

const signature = (grid: VillageGrid, turn = 0) =>
  grid
    .getOccupiedCells()
    .map(({ x, y, z, type, isAutoArch, isAutoRoof }) =>
      [(x + turn) % sectorsAt(z), y, z, type, !!isAutoArch, !!isAutoRoof].join(','),
    )
    .sort();

describe('ville ronde : repère', () => {
  it('rend chaque case à son centre', () => {
    for (const rings of [1, 2, 3]) {
      const town = roundTown(rings)!;
      for (const [x, z] of town.columns()) {
        expect(town.cellAt(...town.point(x, z))).toEqual({ x, z });
        expect(town.cellAt(...town.point(x, z, -0.49, 0.49))).toEqual({ x, z });
      }
    }
  });

  it('garde des cases d’à peu près une unité de large, et 315 lots au plus', () => {
    const town = roundTown(3)!;
    expect(town.columns().filter(([x, z]) => town.isLot(x, z))).toHaveLength(315);
    for (const [x, z] of town.columns()) {
      const [[ax, az], [bx, bz]] = [town.point(x, z, -0.5), town.point(x, z, 0.5)];
      const width = Math.hypot(bx - ax, bz - az);
      expect(width).toBeGreaterThan(0.75);
      expect(width).toBeLessThan(1.25);
    }
  });

  it('courbe sans retourner : x vers la droite, z vers l’extérieur', () => {
    const [x, z] = bend(0, 0, 22);
    const [nextX] = bend(1, 0, 22);
    const [, out] = bend(0, 1, 22);
    expect(nextX).toBeGreaterThan(x);
    expect(out).toBeGreaterThan(z);
  });
});

describe('ville ronde : grille', () => {
  it('ne bâtit ni les rues circulaires ni la place', () => {
    const grid = VillageGrid.round(3, 10);
    for (const z of [-1, 2, 5, 9]) grid.addBlock(0, 0, z);
    grid.addBlock(22, 0, 0); // un seul tour : ce secteur n'existe pas
    expect(grid.getOccupiedCells()).toHaveLength(0);
  });

  it('le dernier secteur touche le premier', () => {
    const grid = VillageGrid.round(1, 10);
    for (const x of [21, 0]) for (const z of [0, 1]) for (let y = 0; y < 3; y += 1) grid.addBlock(x, y, z);
    const { lookup, cells } = grid.town!.unroll(grid.getOccupiedCells());
    expect([...new Set(cells.map(({ x }) => x))].sort((a, b) => a - b)).toEqual([21, 22]);
    for (const cell of cells) expect(lookup[`${cell.x}:${cell.y}:${cell.z}`]).toBe(cell);
  });

  it('tourner la ville d’un secteur ne change aucune forme', () => {
    for (const seed of [1, 2, 3, 4]) {
      const grid = VillageGrid.round(3, 10);
      grid.generateTerrain(undefined, seed);
      const blocks = grid.exportBlocks();
      for (const turn of [1, 17]) {
        const turned = VillageGrid.round(3, 10);
        turned.importBlocks(blocks.map(([x, y, z]) => [(x + turn) % sectorsAt(z), y, z]));
        expect(signature(turned)).toEqual(signature(grid, turn));
      }
    }
  });

  it('ne dépend pas de l’ordre des clics', () => {
    const grid = VillageGrid.round(2, 10);
    grid.generateTerrain(undefined, 9);
    const other = VillageGrid.round(2, 10);
    for (const [x, y, z] of [...grid.exportBlocks()].sort((a, b) => a[1] - b[1] || b[0] - a[0]))
      other.addBlock(x, y, z);
    expect(signature(other)).toEqual(signature(grid));
  });

  it('enjambe une rue en rayon, même sur la couture du tour', () => {
    const grid = VillageGrid.round(1, 10);
    for (const x of [21, 1]) for (let y = 0; y < 3; y += 1) grid.addBlock(x, y, 0);
    const arches = grid.getOccupiedCells().filter(({ type }) => type === BlockType.Arch);
    expect(arches.map(({ x, y, z }) => [x, y, z])).toEqual([[0, 1, 0]]);
  });

  it('génère une ville dense, percée de rues en rayon jusqu’à la place', () => {
    for (let seed = 1; seed <= 12; seed += 1) {
      for (const rings of [1, 2, 3]) {
        const grid = VillageGrid.round(rings, 10);
        grid.generateTerrain(undefined, seed);
        const built = new Set(grid.exportBlocks().map(([x, , z]) => `${x},${z}`));
        const town = grid.town!;
        const lots = town.columns().filter(([x, z]) => town.isLot(x, z));
        expect(built.size / lots.length).toBeGreaterThan(0.4);
        for (const first of [0, 3, 6].slice(0, rings)) {
          const open = Array.from({ length: sectorsAt(first) }, (_, x) => x).filter((x) =>
            [0, 1].every((dz) => !built.has(`${x},${first + dz}`)),
          );
          expect(open.length).toBeGreaterThanOrEqual(3);
        }
      }
    }
  });

  it('une maison qui fait tout le tour se déplie sans se perdre', () => {
    const grid = VillageGrid.round(1, 10);
    for (let x = 0; x < 22; x += 1) for (let y = 0; y < 2; y += 1) grid.addBlock(x, y, 0);
    const cells = grid.getOccupiedCells();
    const unrolled = grid.town!.unroll(cells).cells;
    expect(new Set(unrolled.map(({ x }) => x)).size).toBe(22);
    expect(Object.keys(makeCellLookup(unrolled))).toHaveLength(cells.length);
  });
});
