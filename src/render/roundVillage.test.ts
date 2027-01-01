import { describe, expect, it } from 'vitest';
import { GRID_HEIGHT } from '../config/gridConfig';
import { useControlStore } from '../store/controlStore';
import { roundTown } from '../town';
import { raycastTown } from '../utils/voxelRaycast';
import { VillageGrid } from '../villageGrid';
import { buildVillage, VillageChunkCache, type MergedGroup } from './buildVillage';
import { townBridges } from './cells/bridgeParts';
import { pickRenderSettings } from './renderSettings';
import { riverFor } from './river';

const settings = pickRenderSettings(useControlStore.getState());

function generated(rings: number, seed: number, river = false) {
  const grid = VillageGrid.round(rings, GRID_HEIGHT);
  grid.setRiver(river);
  grid.generateTerrain(undefined, seed);
  return grid;
}
const build = (grid: VillageGrid, cache?: VillageChunkCache): MergedGroup[] => {
  const ground = { width: grid.extent, depth: grid.extent, rings: grid.rings, relief: 1 };
  const toWorld = (x: number, y: number, z: number) => grid.toWorldPosition(x, y, z);
  return cache
    ? cache.build(grid.getOccupiedCells(), toWorld, settings, ground)
    : buildVillage(grid.getOccupiedCells(), toWorld, settings, ground);
};

describe('construction d’une ville ronde', () => {
  it('tient dans son cercle, sans sommet invalide', { timeout: 20_000 }, () => {
    const grid = generated(2, 3);
    let farthest = 0;
    for (const { geometry } of build(grid)) {
      const p = geometry.getAttribute('position');
      for (let i = 0; i < p.count; i += 1) {
        const r = Math.hypot(p.getX(i), p.getZ(i));
        if (!Number.isFinite(r + p.getY(i))) throw new Error('sommet invalide');
        farthest = Math.max(farthest, r);
      }
    }
    expect(farthest).toBeGreaterThan(grid.town!.radius - 0.2);
    expect(farthest).toBeLessThan(grid.town!.radius + 0.6);
  });

  it('donne la même maison où qu’elle soit sur le tour, couture comprise', { timeout: 20_000 }, () => {
    // Murs et pente du toit seulement : les cheminées et le décor des rues changent d'une case à l'autre.
    const spans = [5, 21].map((first) => {
      const grid = VillageGrid.round(1, GRID_HEIGHT);
      for (const dx of [0, 1, 2]) for (let y = 0; y < 3; y += 1) grid.addBlock((first + dx) % 22, y, 0);
      const turn = ((first + 1.5) * 2 * Math.PI) / 22;
      let [side, near, far] = [0, Infinity, 0];
      for (const { geometry } of build(grid)) {
        const p = geometry.getAttribute('position');
        for (let i = 0; i < p.count; i += 1) {
          if (p.getY(i) < 1.2 || p.getY(i) > 2.2) continue;
          const r = Math.hypot(p.getX(i), p.getZ(i));
          const angle = Math.atan2(p.getX(i), p.getZ(i)) - turn;
          side = Math.max(side, Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle))));
          [near, far] = [Math.min(near, r), Math.max(far, r)];
        }
      }
      return [side, near, far];
    });
    spans[0].forEach((value, i) => expect(Math.abs(value - spans[1][i])).toBeLessThan(0.12));
  });

  it('un clic ne refusionne que les environs de la maison', { timeout: 20_000 }, () => {
    const grid = generated(3, 3);
    const cache = new VillageChunkCache();
    const before = new Map(build(grid, cache).map((group) => [group.key, group.geometry]));
    const [x, , z] = grid.exportBlocks()[0];
    grid.addBlockInColumn(x, z);
    const after = build(grid, cache);
    const remerged = after.filter((group) => before.get(group.key) !== group.geometry).length;
    expect(remerged).toBeGreaterThan(0);
    expect(remerged).toBeLessThan(after.length / 2);
    const count = (groups: MergedGroup[]) =>
      groups.reduce((sum, { geometry }) => sum + geometry.getAttribute('position').count, 0);
    expect(count(after)).toBe(count(build(grid)));
  });

  it('jette des ponts d’une rive à l’autre, sans dépendre de l’ordre des clics', { timeout: 20_000 }, () => {
    let bridges = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const grid = generated(3, seed, true);
      const sites = (of: VillageGrid) => {
        const river = riverFor(of.extent, of.terrain, of.town)!;
        return townBridges(of.town!.unroll(of.getOccupiedCells()).lookup, of.town!, of.riverCells, river);
      };
      const found = sites(grid);
      bridges += found.length;
      const other = VillageGrid.round(3, GRID_HEIGHT);
      other.setTerrain(grid.terrain);
      other.importBlocks(grid.exportBlocks().reverse());
      expect(sites(other)).toEqual(found);
      for (const { heads } of found) for (const head of heads) expect(grid.riverCells.has(head)).toBe(false);
    }
    expect(bridges).toBeGreaterThan(5);
  });
});

describe('raycastTown', () => {
  it('trouve la case visée, de dessus et de côté, et celle d’où vient le rayon', () => {
    const town = roundTown(3)!;
    const solid = new Set<string>();
    for (const [x, z] of town.columns()) if (town.isLot(x, z) && (x + z) % 3 === 0) solid.add(`${x},${z}`);
    const isSolid = (x: number, y: number, z: number) => y < 2 && solid.has(`${x},${z}`);
    for (const key of solid) {
      const [x, z] = key.split(',').map(Number);
      const [wx, wz] = town.point(x, z);
      for (const [ox, oz] of [
        [0, 0.01],
        [3, 2],
        [-2, 3],
      ]) {
        const hit = raycastTown(town, [wx + ox, 20, wz + oz], [-ox, -18, -oz], GRID_HEIGHT, isSolid);
        expect(hit).toMatchObject({ x, y: 1, z });
      }
    }
    // De la place vers l'extérieur, à hauteur d'homme : la maison de face, et la case de la place d'où l'on vise.
    const isHouse = (x: number, y: number, z: number) => x === 4 && y < 2 && z === 1;
    const [dx, dz] = town.point(4, 1);
    const hit = raycastTown(town, [0, 0.5, 0], [dx, 0, dz], GRID_HEIGHT, isHouse)!;
    expect(hit).toMatchObject({ x: 4, y: 0, z: 1, from: { x: 4, z: 0 } });
    expect(raycastTown(town, [0, 0.5, 0], [-dx, 0, -dz], GRID_HEIGHT, isHouse)).toBeNull();
    expect(raycastTown(town, [20, 5, 0], [0, -1, 0], GRID_HEIGHT, () => true)).toBeNull();
  });
});
