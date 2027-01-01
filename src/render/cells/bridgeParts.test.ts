import { describe, expect, it } from 'vitest';
import { VillageGrid } from '../../villageGrid';
import { makeCellLookup } from '../../utils/cellUtils';
import { pickRenderSettings } from '../renderSettings';
import { useControlStore } from '../../store/controlStore';
import { reliefFor } from '../relief';
import { groundHeight } from '../landscape';
import { riverFor, WATER_LEVEL, waterLevelAt } from '../river';
import { VillageChunkCache } from '../buildVillage';
import { createWalker, stepWalker } from '../../walk/walker';
import { createBoxWorld } from '../../walk/walkWorld';
import { bridgeCell, bridgeSites } from './bridgeParts';
import { JETTY_TOP, mooringSite } from './mooringParts';
import { pavedCells, pavingParts } from './pavingParts';
import { laundryParts } from './laundryParts';
import { propsParts } from './propsParts';

const settings = pickRenderSettings(useControlStore.getState());

function riverside(seed: number, size = 12) {
  const grid = new VillageGrid(size, 10, size);
  grid.setRiver(true);
  grid.generateTerrain(size, seed);
  return grid;
}

function sitesOf(grid: VillageGrid) {
  const river = riverFor(grid.width, grid.terrain)!;
  const extent = { width: grid.width, depth: grid.width, wet: grid.riverCells };
  const lookup = makeCellLookup(grid.getOccupiedCells());
  return { river, extent, lookup, sites: bridgeSites(lookup, extent, river) };
}

describe('village au bord de l’eau', () => {
  it('ne bâtit, ne pave et ne meuble jamais la rivière', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const grid = riverside(seed);
      const { lookup, extent } = sitesOf(grid);
      const blocks = grid.exportBlocks();
      expect(blocks.length).toBeGreaterThan(20);
      expect(blocks.some(([x, , z]) => extent.wet.has(`${x},${z}`))).toBe(false);
      const used = [
        ...pavingParts(lookup, extent),
        ...propsParts(lookup, extent, settings),
        ...laundryParts(lookup, extent),
      ].map(({ x, z }) => `${x},${z}`);
      expect(used.some((cell) => extent.wet.has(cell))).toBe(false);
      expect([...pavedCells(lookup, extent)].some((cell) => extent.wet.has(cell))).toBe(false);
    }
  });

  it('emporte ce qui est bâti dans son lit quand on l’ajoute, et rien d’autre', () => {
    const grid = new VillageGrid(8, 10, 8);
    for (let x = 0; x < 8; x += 1) for (let z = 0; z < 8; z += 1) grid.addBlock(x, 0, z);
    grid.setRiver(true);
    const wet = grid.riverCells;
    const columns = new Set(grid.exportBlocks().map(([x, , z]) => `${x},${z}`));
    expect(wet.size).toBeGreaterThan(0);
    expect(columns.size).toBe(64 - wet.size);
  });
});

describe('ponts', () => {
  it('enjambe l’eau d’une rive libre à l’autre, sans dépendre de l’ordre des clics', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const grid = riverside(seed);
      const { river, sites } = sitesOf(grid);
      expect(sites.length, `graine ${seed}`).toBeGreaterThan(0);
      const other = new VillageGrid(12, 10, 12);
      other.setTerrain(grid.terrain);
      // Colonnes posées dans l'ordre inverse, chacune de bas en haut.
      const blocks = grid.exportBlocks().sort((a, b) => b[0] - a[0] || b[2] - a[2] || a[1] - b[1]);
      for (const [x, y, z] of blocks) other.addBlock(x, y, z);
      expect(sitesOf(other).sites).toEqual(sites);
      for (const { line, from, to } of sites)
        for (const end of [from, to]) expect(grid.riverCells.has(bridgeCell(river, line, end).join(','))).toBe(false);
    }
  });

  it('se retire d’une rangée quand on bâtit sur sa tête de pont', () => {
    const grid = riverside(3);
    const { river, sites } = sitesOf(grid);
    const [x, z] = bridgeCell(river, sites[0].line, sites[0].from);
    grid.addBlock(x, 0, z);
    expect(sitesOf(grid).sites.some(({ line }) => line === sites[0].line)).toBe(false);
  });

  it('se traverse à pied, et l’eau arrête le marcheur à côté', { timeout: 20_000 }, () => {
    // Courant selon X (3, 4) et selon Z (5) ; en 4, un décor barrait la tête de pont.
    for (const seed of [3, 4, 5]) {
      const grid = riverside(seed);
      const { river, sites } = sitesOf(grid);
      const relief = reliefFor(12, 1, grid.terrain);
      const cache = new VillageChunkCache();
      cache.build(
        grid.getOccupiedCells(),
        (x, y, z) => grid.toWorldPosition(x, y, z),
        settings,
        { width: 12, depth: 12, relief },
        true,
      );
      const groundAt = (x: number, z: number) => groundHeight(x, z, 30, relief);
      const world = createBoxWorld(cache.colliders, groundAt, 50, (x, z) => waterLevelAt(river, x, z));
      const { line, from, to } = sites[0];
      const plan = (across: number) => {
        const [x, z] = bridgeCell(river, line, across);
        const [wx, , wz] = grid.toWorldPosition(x, 0, z);
        return [wx, wz];
      };
      const [start, goal] = [plan(from), plan(to)];
      const yaw = Math.atan2(start[0] - goal[0], start[1] - goal[1]);
      const gap = Math.hypot(goal[0] - start[0], goal[1] - start[1]);
      const walk = (at: number[]) => {
        let state = createWalker([at[0], groundAt(at[0], at[1]) + 0.1, at[1]]);
        let lowest = Infinity;
        for (let i = 0; i < 900; i += 1) {
          state = stepWalker(world, state, { forward: 1, strafe: 0, yaw, run: false, jump: false }, 1 / 60);
          lowest = Math.min(lowest, state.position[1]);
          if (Math.hypot(state.position[0] - at[0], state.position[2] - at[1]) > gap) break;
        }
        return { went: Math.hypot(state.position[0] - at[0], state.position[2] - at[1]), lowest };
      };
      const over = walk(start);
      expect(over.went, `graine ${seed}`).toBeGreaterThan(gap - 0.05);
      expect(over.lowest).toBeGreaterThan(WATER_LEVEL);

      // Le même trajet hors du pont, sans rien de bâti : on s'arrête au bord de l'eau.
      const bare = createBoxWorld([], groundAt, 50, (x, z) => waterLevelAt(river, x, z));
      let state = createWalker([start[0], groundAt(start[0], start[1]), start[1]]);
      for (let i = 0; i < 900; i += 1)
        state = stepWalker(bare, state, { forward: 1, strafe: 0, yaw, run: false, jump: false }, 1 / 60);
      expect(Math.hypot(state.position[0] - start[0], state.position[2] - start[1])).toBeLessThan(gap / 2);
      expect(state.position[1]).toBeGreaterThan(WATER_LEVEL - 0.15);
    }
  });
});

describe('ponton', () => {
  it('s’amarre à une rive libre, loin des ponts', () => {
    let found = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const { lookup, extent, river, sites } = sitesOf(riverside(seed));
      const site = mooringSite(lookup, extent, river, sites);
      if (!site) continue;
      found += 1;
      for (const { line } of sites) expect(Math.abs(line - site.line)).toBeGreaterThan(2);
    }
    expect(found).toBeGreaterThan(3);
    expect(JETTY_TOP).toBeGreaterThan(WATER_LEVEL);
    expect(JETTY_TOP).toBeLessThan(0);
  });
});
