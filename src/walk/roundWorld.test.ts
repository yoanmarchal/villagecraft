import { describe, expect, it, vi } from 'vitest';
import { GRID_HEIGHT } from '../config/gridConfig';
import { VillageChunkCache } from '../render/buildVillage';
import type { CellContext } from '../render/cells/context';
import { L_LAYOUT, L_STAIR, lStairPoint, STAIR_FLOOR_Y, STAIR_INNER } from '../render/cells/stairPlan';
import { townBridges } from '../render/cells/bridgeParts';
import { groundHeight } from '../render/landscape';
import { reliefFor } from '../render/relief';
import { pickRenderSettings } from '../render/renderSettings';
import { riverFor, WATER_LEVEL, waterLevelAt } from '../render/river';
import { useControlStore } from '../store/controlStore';
import { bend, sectorsAt } from '../town';
import type { CellFace } from '../utils/cellUtils';
import { VillageGrid } from '../villageGrid';
import { bandBoxes, roundWorld } from './roundWorld';
import { WALKER_RADIUS } from './walkConfig';
import { createWalker, findSpawn, isFree, stepWalker, type WalkerState } from './walker';
import { createBoxWorld, type Vec3, type WalkWorld } from './walkWorld';

const contexts: CellContext[] = [];
vi.mock('./cellColliders', async (importOriginal) => {
  const original = await importOriginal<typeof import('./cellColliders')>();
  return {
    ...original,
    cellColliders: (ctx: CellContext) => {
      contexts.push(ctx);
      return original.cellColliders(ctx);
    },
  };
});

const settings = pickRenderSettings(useControlStore.getState());
const OUT: Record<CellFace, [number, number]> = { front: [0, 1], back: [0, -1], left: [-1, 0], right: [1, 0] };

/** Ville ronde bâtie, et son monde de collision ; `at` : point monde d'un point du repère d'une cellule. */
function town(rings: number, columns: Array<[number, number]>, levels = 3) {
  const grid = VillageGrid.round(rings, GRID_HEIGHT);
  for (const [x, z] of columns) for (let y = 0; y < levels; y += 1) grid.addBlock(x, y, z);
  contexts.length = 0;
  const cache = new VillageChunkCache();
  const ground = { width: grid.extent, depth: grid.extent, rings };
  cache.build(grid.getOccupiedCells(), (x, y, z) => grid.toWorldPosition(x, y, z), settings, ground, true);
  const at = ({ cell }: CellContext, [lx, lz]: [number, number]): Vec3 => {
    const [x, z] = bend(cell.x + 0.5 + lx, cell.z + 0.5 + lz, sectorsAt(cell.z));
    return [x, cell.y + 0.5 + STAIR_FLOOR_Y, z];
  };
  return {
    world: roundWorld(
      createBoxWorld(cache.colliders, () => 0, 50),
      grid.town!,
    ),
    contexts: [...contexts],
    at,
  };
}

function follow(world: WalkWorld, start: Vec3, waypoints: Vec3[]): { state: WalkerState; reached: number } {
  let state = createWalker(start);
  for (let i = 0; i < waypoints.length; i += 1) {
    const [tx, , tz] = waypoints[i];
    for (let steps = 0; ; steps += 1) {
      const [x, , z] = state.position;
      if (Math.hypot(tx - x, tz - z) < 0.03) break;
      if (steps > 600) return { state, reached: i };
      const yaw = Math.atan2(x - tx, z - tz);
      state = stepWalker(world, state, { forward: 1, strafe: 0, yaw, run: false, jump: false }, 1 / 60);
    }
  }
  return { state, reached: waypoints.length };
}

/** Une maison de 3 × 2 par anneau, dont une à cheval sur la couture du tour. */
const HOUSES: Array<[name: string, rings: number, columns: Array<[number, number]>]> = [
  [
    'anneau 1',
    1,
    [8, 9, 10].flatMap((x): Array<[number, number]> => [
      [x, 0],
      [x, 1],
    ]),
  ],
  [
    'anneau 2',
    2,
    [25, 26, 27].flatMap((x): Array<[number, number]> => [
      [x, 3],
      [x, 4],
    ]),
  ],
  [
    'anneau 3',
    3,
    [40, 41, 42].flatMap((x): Array<[number, number]> => [
      [x, 6],
      [x, 7],
    ]),
  ],
  [
    'couture',
    1,
    [21, 0, 1].flatMap((x): Array<[number, number]> => [
      [x, 0],
      [x, 1],
    ]),
  ],
];

describe('marcher dans une ville ronde', () => {
  it.each(HOUSES)('entre dans une maison par sa porte, et pas à travers ses murs (%s)', (_, rings, columns) => {
    const { world, contexts: all, at } = town(rings, columns);
    const door = all.find((ctx) => ctx.doorFace)!;
    const [ox, oz] = OUT[door.doorFace!];
    const outside = at(door, [ox * 0.9, oz * 0.9]);
    outside[1] = 0;
    const entered = follow(world, outside, [at(door, [ox * 0.6, oz * 0.6]), at(door, [ox * 0.3, oz * 0.3])]);
    expect(entered.reached).toBe(2);
    expect(entered.state.position[1]).toBeCloseTo(at(door, [0, 0])[1], 6);

    const walled = all.find((ctx) => ctx.cell.y === 0 && ctx.exposedFaces.length > 0 && !ctx.doorFace)!;
    const [wx, wz] = OUT[walled.exposedFaces[0]];
    const street = at(walled, [wx * 0.9, wz * 0.9]);
    street[1] = 0;
    expect(follow(world, street, [at(walled, [0, 0])]).reached).toBe(0);
  });

  it.each(HOUSES)('monte l’escalier jusqu’à l’étage (%s)', (_, rings, columns) => {
    const { world, contexts: all, at } = town(rings, columns);
    const ground = all.find((ctx) => ctx.stair?.kind === 'L')!;
    const plan = ground.stair!;
    if (plan.kind !== 'L') throw new Error('escalier en L attendu');
    const { inner, outer, start } = L_LAYOUT;
    const mid = (inner + outer) / 2;
    const route = ([a, b]: [number, number]) => at(ground, lStairPoint(plan, a, b));
    const foot = start + 2 * L_STAIR.tread - WALKER_RADIUS - 0.01;
    const landing = -STAIR_INNER + WALKER_RADIUS + 0.002;
    const { state, reached } = follow(world, route([0, foot]), [
      route([mid, foot]),
      route([mid, mid]),
      route([landing + 0.02, mid]),
      route([landing + 0.02, -0.1]),
    ]);
    expect(reached).toBe(4);
    expect(state.position[1]).toBeCloseTo(route([0, 0])[1] + 1, 6);
  });

  it('fait le tour de la ville par la rue circulaire, sans accroc à la couture', () => {
    const { world } = town(2, HOUSES[0][2]);
    const r = 2.5 + 2.5;
    const point = (i: number): Vec3 => [r * Math.sin(i / 8), 0, r * Math.cos(i / 8)];
    const { reached } = follow(
      world,
      point(0),
      Array.from({ length: 51 }, (_, i) => point(i + 1)),
    );
    expect(reached).toBe(51);
  });

  it('un perron qui dépasse le milieu de la rue arrête là où on le voit, et nulle part ailleurs', () => {
    // Anneau 2 (rang 3) : trois marches vers le centre, au-delà de la limite entre les deux bandes (2,5).
    const steps = [0, 1, 2].flatMap((i) => [10.25, 0, 2.2 + i * 0.25, 10.75, 0.6, 2.45 + i * 0.25]);
    const { town: round } = VillageGrid.round(2, GRID_HEIGHT);
    const world = roundWorld(
      createBoxWorld(bandBoxes(steps, 3), () => 0, 50),
      round!,
    );
    for (const z of [2.3, 2.45, 2.55, 2.8]) {
      for (let sector = 0; sector < 41; sector += 0.5) {
        const [x, wz] = bend(sector, z, sectorsAt(3));
        expect(isFree(world, x, 0, wz), `secteur ${sector}, rang ${z}`).toBe(sector !== 10.5);
      }
    }
  });

  it('bute sur le puits de la place, et réapparaît à côté', () => {
    const { world } = town(1, []);
    expect(isFree(world, 0, 0, 0)).toBe(false);
    const [x, y, z] = findSpawn(world, 0, 0);
    expect(isFree(world, x, y, z)).toBe(true);
    expect(Math.hypot(x, z)).toBeLessThan(1.5);
    expect(follow(world, [0, 0, 2], [[0, 0, 0]]).reached).toBe(0);
  });

  it('traverse la rivière par les ponts', { timeout: 20_000 }, () => {
    let crossed = 0;
    for (const [rings, seed] of [
      [2, 3],
      [3, 3],
      [3, 4],
      [3, 5],
    ]) {
      const grid = VillageGrid.round(rings, GRID_HEIGHT);
      grid.setRiver(true);
      grid.generateTerrain(undefined, seed);
      const river = riverFor(grid.extent, grid.terrain, grid.town)!;
      const relief = reliefFor(grid.extent, 1, grid.terrain, rings);
      const cache = new VillageChunkCache();
      const cells = grid.getOccupiedCells();
      const ground = { width: grid.extent, depth: grid.extent, rings, relief };
      cache.build(cells, (x, y, z) => grid.toWorldPosition(x, y, z), settings, ground, true);
      const groundAt = (x: number, z: number) => groundHeight(x, z, 30, relief);
      const boxes = createBoxWorld(cache.colliders, groundAt, 50, (x, z) => waterLevelAt(river, x, z));
      const world = roundWorld(boxes, grid.town!);
      for (const { fixed, start, end } of townBridges(
        grid.town!.unroll(cells).lookup,
        grid.town!,
        grid.riverCells,
        river,
      )) {
        const plan = (across: number): Vec3 => {
          const [x, z] = river.axis === 'x' ? [fixed, across] : [across, fixed];
          return [x, groundAt(x, z) + 0.1, z];
        };
        const { state, reached } = follow(world, plan(start - 0.15), [plan((start + end) / 2), plan(end + 0.15)]);
        expect(reached, `${rings} anneaux, graine ${seed}`).toBe(2);
        expect(state.position[1]).toBeGreaterThan(WATER_LEVEL);
        crossed += 1;
      }
    }
    expect(crossed).toBeGreaterThan(3);
  });
});
