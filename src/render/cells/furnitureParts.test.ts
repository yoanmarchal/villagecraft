import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { VillageGrid } from '../../villageGrid';
import { buildVillage } from '../buildVillage';
import { pickRenderSettings } from '../renderSettings';
import { useControlStore } from '../../store/controlStore';
import { FACE_ROTATION_Y, getColumnTop, type CellFace } from '../../utils/cellUtils';
import { FLOOR_T, OPENING_SIZES, WALL_T, type OpeningSpec } from '../geometry/shells';
import type { Part } from '../parts';
import type { CellContext } from './context';
import { interiorParts } from './interiorParts';
import { assignRoomLamps, findRooms } from '../../utils/roomLamps';
import type { Polygon } from '../../utils/polygon';
import { meters } from '../../config/scale';
import { WALKER_RADIUS } from '../../walk/walkConfig';
import { BEAM_WOOD, FLUE_OFFSET, HOOD_REACH } from './furnitureParts';

// Intercepte chaque appel pendant une vraie construction : contexte,
// ouvertures exactes de la cellule et meubles produits (repère cellule).
const calls: Array<{ ctx: CellContext; openings: OpeningSpec[]; parts: Part[] }> = [];
vi.mock('./furnitureParts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./furnitureParts')>();
  return {
    ...original,
    furnitureParts: (ctx: CellContext, openings: OpeningSpec[]) => {
      const parts = original.furnitureParts(ctx, openings);
      // Copie des matrices : buildVillage les décale ensuite en place vers le monde.
      calls.push({ ctx, openings, parts: parts.map((p) => ({ ...p, matrix: p.matrix.clone() })) });
      return parts;
    },
  };
});

// Toits : contexte (conduits demandés) et parts produits.
const roofs: Array<{ ctx: CellContext; parts: Part[] }> = [];
vi.mock('./roofCellParts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./roofCellParts')>();
  return {
    ...original,
    roofCellParts: (ctx: CellContext) => {
      const parts = original.roofCellParts(ctx);
      roofs.push({ ctx, parts: parts.map((p) => ({ ...p, matrix: p.matrix.clone() })) });
      return parts;
    },
  };
});

const INNER = 0.5 - WALL_T;
const FLOOR_Y = -0.5 + FLOOR_T + 0.008;
const SILL_Y = OPENING_SIZES.window.y - OPENING_SIZES.window.h / 2;
const FACES: CellFace[] = ['front', 'back', 'left', 'right'];

/** Sommets d'un meuble dans le repère de la cellule. */
function verticesOf(parts: Part[]): THREE.Vector3[] {
  const out: THREE.Vector3[] = [];
  for (const p of parts) {
    const position = p.geo.getAttribute('position');
    for (let i = 0; i < position.count; i += 1) {
      out.push(new THREE.Vector3(position.getX(i), position.getY(i), position.getZ(i)).applyMatrix4(p.matrix));
    }
  }
  return out;
}

/** Coordonnée d'un point vers la face (`+` = vers le mur de cette face). */
const towards = (v: THREE.Vector3, face: CellFace) => {
  const a = FACE_ROTATION_Y[face];
  return v.x * Math.sin(a) + v.z * Math.cos(a);
};

/** Coordonnée d'un point le long du mur de la face. */
const along = (v: THREE.Vector3, face: CellFace) => {
  const a = FACE_ROTATION_Y[face];
  return v.x * Math.cos(a) - v.z * Math.sin(a);
};

/** La bougie posée sur la table peut dépasser l'appui d'une fenêtre. */
const TABLEWARE = meters(0.15);

/** Demi-largeur du passage à garder libre devant une porte. */
const DOOR_CLEAR = OPENING_SIZES.door.w / 2 + 0.05;

/** Pièces de tous les villages construits : appels reliés par leurs côtés ouverts. */
function roomsOf(all: typeof calls): Array<typeof calls> {
  const byLookup = new Map<unknown, typeof calls>();
  for (const call of all) byLookup.set(call.ctx.lookup, [...(byLookup.get(call.ctx.lookup) ?? []), call]);
  return [...byLookup.values()].flatMap((calls) => {
    const callOf = new Map(calls.map((call) => [call.ctx.cell, call]));
    return findRooms([...callOf.keys()], calls[0].ctx.lookup).map((room) => room.map((cell) => callOf.get(cell)!));
  });
}

function insidePolygon([x, z]: [number, number], polygon: Polygon): boolean {
  let inside = false;
  polygon.forEach(([x0, z0], i) => {
    const [x1, z1] = polygon[(i + 1) % polygon.length];
    if (z0 > z !== z1 > z && x < x0 + ((z - z0) / (z1 - z0)) * (x1 - x0)) inside = !inside;
  });
  return inside;
}

function buildVillages() {
  calls.length = 0;
  roofs.length = 0;
  const settings = pickRenderSettings(useControlStore.getState());
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const grid = new VillageGrid(8, 10, 8);
    grid.generateTerrain(8, seed);
    buildVillage(grid.getOccupiedCells(), (x, y, z) => grid.toWorldPosition(x, y, z), settings, { width: 8, depth: 8 });
  }
  return calls.filter(({ parts }) => parts.length > 0);
}

describe('furnitureParts', () => {
  let furnished: ReturnType<typeof buildVillages>;
  beforeEach(() => {
    furnished = buildVillages();
  });

  it('furnishes the villages, with a modest vertex budget', () => {
    const hollowCells = calls.length;
    const vertexCount = furnished.reduce(
      (sum, { parts }) => sum + parts.reduce((s, p) => s + p.geo.getAttribute('position').count, 0),
      0,
    );
    expect(furnished.length).toBeGreaterThan(hollowCells / 3);
    expect(vertexCount / hollowCells).toBeLessThan(400);
  });

  it('stays on the floor, inside the cavity, clear of rounded corners', () => {
    for (const { ctx, parts } of furnished) {
      for (const v of verticesOf(parts)) {
        expect(v.y).toBeGreaterThan(FLOOR_Y - 0.001);
        expect(v.y).toBeLessThan(0.5 - FLOOR_T);
        expect(Math.max(Math.abs(v.x), Math.abs(v.z))).toBeLessThan(INNER);
        // Coin arrondi (tour) : rester dans le quart de cercle intérieur.
        const corner = `${v.z > 0 ? 'front' : 'back'}${v.x > 0 ? 'Right' : 'Left'}` as 'frontLeft';
        const ri = ctx.radii[corner] - WALL_T;
        const ax = Math.abs(v.x) - (INNER - ri);
        const az = Math.abs(v.z) - (INNER - ri);
        if (ri > 0 && ax > 0 && az > 0) expect(Math.hypot(ax, az)).toBeLessThan(ri + 0.001);
      }
    }
  });

  it('keeps door walls clear, only low pieces under windows, nothing against open sides', () => {
    let checkedDoors = 0;
    let checkedWindows = 0;
    for (const { ctx, openings, parts } of furnished) {
      // Une ombre au sol ne gêne personne.
      const vertices = verticesOf(parts.filter((p) => !p.geo.hasAttribute('shade')));
      for (const face of FACES) {
        const opening = openings.find((o) => o.face === face);
        const nearWall = vertices.filter((v) => towards(v, face) > INNER - 0.18);
        if (opening?.kind === 'door') {
          checkedDoors += 1;
          // Un meuble peut occuper le coin voisin, jamais le passage de la porte.
          expect(nearWall.filter((v) => Math.abs(along(v, face)) < DOOR_CLEAR)).toEqual([]);
        } else if (opening) {
          checkedWindows += 1;
          // Devant la fenêtre (sa largeur), rien ne monte au-dessus de l'appui ;
          // un buffet haut peut se tenir dans le coin voisin.
          const halfWidth = (OPENING_SIZES[opening.kind].w * opening.scale) / 2;
          for (const v of nearWall)
            if (Math.abs(along(v, face)) < halfWidth) expect(v.y).toBeLessThan(SILL_Y + TABLEWARE);
        }
        if (ctx.hollow!.sides[face] === 'open') {
          // Table écartée d'une porte : un peu plus près de la case voisine.
          expect(vertices.filter((v) => towards(v, face) > (ctx.doorFace ? 0.4 : 0.36))).toEqual([]);
        }
      }
    }
    expect(checkedDoors).toBeGreaterThan(0);
    expect(checkedWindows).toBeGreaterThan(0);
  });

  it('leaves the way in clear behind every door', () => {
    let doors = 0;
    let tables = 0;
    for (const { ctx, parts } of furnished) {
      const face = ctx.doorFace;
      if (!face) continue;
      doors += 1;
      const pieces = new Map<unknown, THREE.Vector3[]>();
      for (const p of parts)
        if (p.obstacle) pieces.set(p.obstacle, [...(pieces.get(p.obstacle) ?? []), ...verticesOf([p])]);
      if (ctx.chandelier && pieces.size > 0) tables += 1;
      // Du seuil au milieu de la pièce, sur la largeur de la porte : rien que l'on heurte.
      for (const all of pieces.values()) {
        const vertices = all.filter((v) => v.y > FLOOR_Y + 0.02);
        if (vertices.length === 0) continue;
        const side = vertices.map((v) => along(v, face));
        if (Math.max(...vertices.map((v) => towards(v, face))) < 0) continue;
        expect(Math.min(...side) > WALKER_RADIUS || Math.max(...side) < -WALKER_RADIUS).toBe(true);
      }
    }
    expect(doors).toBeGreaterThan(5);
    expect(tables).toBeGreaterThan(0);
  });

  it('places shelves and workbenches somewhere', () => {
    const colors = new Set(furnished.flatMap(({ parts }) => parts.map((p) => p.color)));
    expect(colors.has('#96705a')).toBe(true); // pots : établis, étagères
    expect(colors.has('#44505f')).toBe(true); // livres
  });

  it('fills the middle of large rooms and still lets one walk all around them', () => {
    const open = (ctx: CellContext) => FACES.filter((face) => ctx.hollow!.sides[face] === 'open');
    expect(
      calls.filter(({ ctx, parts }) => open(ctx).length === 4 && parts.some((p) => p.color === BEAM_WOOD)),
    ).not.toEqual([]);

    // Plan de chaque étage à 5 cm près : ce qu'un promeneur peut atteindre sans heurter un meuble ni un mur.
    const STEP = 1 / 32;
    const RADIUS = WALKER_RADIUS;
    for (const room of roomsOf(calls)) {
      const solid = new Map<string, Array<[number, number, number, number]>>();
      for (const { ctx, parts } of room) {
        const byObstacle = new Map<unknown, THREE.Box2>();
        for (const p of parts) {
          if (!p.obstacle) continue;
          const box = byObstacle.get(p.obstacle) ?? new THREE.Box2();
          // Un tapis s'enjambe, une tenture pend au mur.
          for (const v of verticesOf([p])) if (v.y > FLOOR_Y + 0.02) box.expandByPoint(new THREE.Vector2(v.x, v.z));
          byObstacle.set(p.obstacle, box);
        }
        solid.set(
          `${ctx.cell.x},${ctx.cell.z}`,
          [...byObstacle.values()].filter((b) => !b.isEmpty()).map((b) => [b.min.x, b.min.y, b.max.x, b.max.y]),
        );
      }
      const cellOf = new Map(room.map((call) => [`${call.ctx.cell.x},${call.ctx.cell.z}`, call.ctx]));
      const free = (wx: number, wz: number) => {
        const [x, z] = [Math.round(wx), Math.round(wz)];
        const ctx = cellOf.get(`${x},${z}`);
        if (!ctx) return false;
        const [lx, lz] = [wx - x, wz - z];
        const limit = INNER - RADIUS;
        const { sides } = ctx.hollow!;
        if ((sides.right !== 'open' && lx > limit) || (sides.left !== 'open' && lx < -limit)) return false;
        if ((sides.front !== 'open' && lz > limit) || (sides.back !== 'open' && lz < -limit)) return false;
        return !solid
          .get(`${x},${z}`)!
          .some(([x0, z0, x1, z1]) => lx > x0 - RADIUS && lx < x1 + RADIUS && lz > z0 - RADIUS && lz < z1 + RADIUS);
      };
      // Départ : le bord partagé de la première cellule, puis diffusion.
      const key = (i: number, j: number) => `${i},${j}`;
      const starts = room.flatMap(({ ctx }) =>
        open(ctx).map((face) => [
          Math.round((ctx.cell.x + 0.5 * Math.sin(FACE_ROTATION_Y[face])) / STEP),
          Math.round((ctx.cell.z + 0.5 * Math.cos(FACE_ROTATION_Y[face])) / STEP),
        ]),
      );
      if (starts.length === 0) continue;
      const seen = new Set([key(starts[0][0], starts[0][1])]);
      const queue = [starts[0]];
      while (queue.length > 0) {
        const [i, j] = queue.pop()!;
        for (const [di, dj] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const next = key(i + di, j + dj);
          if (seen.has(next) || !free((i + di) * STEP, (j + dj) * STEP)) continue;
          seen.add(next);
          queue.push([i + di, j + dj]);
        }
      }
      // Toutes les ouvertures entre cellules de la pièce sont atteintes.
      expect(starts.filter(([i, j]) => !seen.has(key(i, j)))).toEqual([]);
    }
  });

  it('grounds furniture with a contact shadow that never hangs over a stairwell', () => {
    const shadows = furnished.flatMap(({ ctx, parts }) =>
      parts.filter((p) => p.geo.getAttribute('shade')).map((p) => ({ ctx, p })),
    );
    expect(shadows.length).toBeGreaterThan(20);
    for (const { ctx, p } of shadows) {
      const shade = p.geo.getAttribute('shade');
      const values = Array.from({ length: shade.count }, (_, i) => shade.getX(i));
      expect(Math.max(...values)).toBe(1);
      expect(Math.min(...values)).toBeLessThan(0.7);
      // Un aplat vu du dessus : ses triangles tournent vers le haut.
      expect(p.obstacle).toBeUndefined();
      const [a, b, c] = [0, 1, 2].map((i) =>
        new THREE.Vector3().fromBufferAttribute(p.geo.getAttribute('position'), p.geo.index!.getX(i)),
      );
      expect(b.sub(a).cross(c.sub(a)).y).toBeGreaterThan(0);
      const hole = ctx.stairBelow?.opening.points;
      if (hole) for (const v of verticesOf([p])) expect(insidePolygon([v.x, v.z], hole)).toBe(false);
    }
  });

  it('gives most ground-floor rooms a fireplace, on a wall with no opening', () => {
    const withFire = furnished.filter(({ parts }) => parts.some((p) => p.mat.glow));
    for (const { ctx, openings } of withFire) {
      expect(ctx.fireplaceFace).not.toBeNull();
      // Une fenêtre à cet endroit a été supprimée ; jamais une porte.
      expect(openings.some((o) => o.face === ctx.fireplaceFace)).toBe(false);
    }
    // Au plus une par chandelier (zone de pièce).
    const zones = withFire.map(({ ctx }) => {
      const near = calls.find(
        ({ ctx: other }) =>
          other.chandelier &&
          other.cell.y === ctx.cell.y &&
          Math.max(Math.abs(other.cell.x - ctx.cell.x), Math.abs(other.cell.z - ctx.cell.z)) <= 2,
      );
      return near ? `${near.ctx.cell.x},${near.ctx.cell.y},${near.ctx.cell.z}` : '?';
    });
    expect(zones).not.toContain('?');

    // Rez-de-chaussée : toutes les faces extérieures y ont une porte ou une
    // fenêtre — la première version, limitée aux murs aveugles, n'y en mettait jamais.
    const groundRooms = calls.filter(({ ctx }) => ctx.chandelier && ctx.cell.y === 0 && !ctx.isIsolated).length;
    const groundFires = withFire.filter(({ ctx }) => ctx.cell.y === 0).length;
    expect(groundFires / groundRooms).toBeGreaterThan(0.4);
  });

  it('stops a ceiling beam against the chimney hood', () => {
    const fires = furnished.filter(({ ctx }) => ctx.fireplaceFace);
    let stopped = 0;
    for (const { ctx, openings } of fires) {
      const face = ctx.fireplaceFace!;
      // interiorParts appelle furnitureParts (intercepté) : on ne garde que la poutre.
      const beam = interiorParts(ctx, openings).filter((p) => p.color === BEAM_WOOD);
      const reach = Math.max(...verticesOf(beam).map((v) => towards(v, face)));
      expect(reach).toBeLessThan(INNER - HOOD_REACH + 0.006);
      if (reach > INNER - HOOD_REACH - 0.01) stopped += 1;
    }
    // Des poutres aboutissent bien à des hottes (murs perpendiculaires acceptés).
    expect(stopped).toBeGreaterThan(0);
  });

  it('brings every fireplace flue out of its roof, and no flue without a fireplace', () => {
    const fires = calls.filter(({ ctx }) => ctx.fireplaceFace);
    const expected = new Set<string>();
    for (const { ctx } of fires) {
      const top = getColumnTop(ctx.lookup, ctx.cell);
      const a = FACE_ROTATION_Y[ctx.fireplaceFace!];
      const x = +(FLUE_OFFSET * Math.sin(a)).toFixed(4);
      const z = +(FLUE_OFFSET * Math.cos(a)).toFixed(4);
      const roof = roofs.find(({ ctx: r }) => r.cell === top);
      expect(roof).toBeDefined();
      expect(roof!.ctx.flues).toContainEqual({ x, z });
      expect(roof!.ctx.isIsolated || roof!.ctx.isRampart).toBe(false);
      expected.add(`${top.x},${top.y},${top.z}:${x},${z}`);
    }
    expect(expected.size).toBeGreaterThan(0);
    const flues = roofs.flatMap(({ ctx }) => ctx.flues);
    expect(flues.length).toBe(expected.size);
    // Une souche par conduit, dans le toit, et qui dépasse le faîtage.
    const stacks = roofs.flatMap(({ parts }) => parts.filter((p) => p.color === '#a09080'));
    expect(stacks.length).toBe(flues.length);
    for (const { ctx, parts } of roofs) {
      for (const stack of parts.filter((p) => p.color === '#a09080')) {
        const centre = new THREE.Vector3().applyMatrix4(stack.matrix);
        expect(ctx.flues.some((f) => Math.abs(f.x - centre.x) < 1e-6 && Math.abs(f.z - centre.z) < 1e-6)).toBe(true);
        const ys = verticesOf([stack]).map((v) => v.y);
        expect(Math.min(...ys)).toBeGreaterThan(-0.5);
        expect(Math.max(...ys)).toBeGreaterThan(ctx.settings.ridgeY);
      }
    }
  });

  it('opens one door per room on the ground floor, not one per cell', () => {
    // Rangée de cinq maisons accolées (deux niveaux) : une seule porte.
    calls.length = 0;
    const settings = pickRenderSettings(useControlStore.getState());
    const grid = new VillageGrid(8, 10, 8);
    for (let x = 1; x <= 5; x += 1) {
      grid.addBlock(x, 0, 3);
      grid.addBlock(x, 1, 3);
    }
    buildVillage(grid.getOccupiedCells(), (x, y, z) => grid.toWorldPosition(x, y, z), settings, { width: 8, depth: 8 });
    const ground = calls.filter(({ ctx }) => ctx.cell.y === 0);
    expect(ground).toHaveLength(5);
    expect(ground.flatMap(({ openings }) => openings.filter((o) => o.kind === 'door'))).toHaveLength(1);

    // Villages générés : au plus une porte par zone de chandelier.
    const doorsByZone = new Map<string, number>();
    const villages = new Map<unknown, ReturnType<typeof assignRoomLamps>>();
    buildVillages();
    for (const { ctx, openings } of calls) {
      const doors = openings.filter((o) => o.kind === 'door').length;
      if (!doors) continue;
      expect(ctx.doorFace).not.toBeNull();
      // Zones de chandelier recalculées sur les cellules creuses du même village.
      if (!villages.has(ctx.lookup)) {
        const cells = calls.filter(({ ctx: other }) => other.lookup === ctx.lookup).map(({ ctx: other }) => other.cell);
        villages.set(ctx.lookup, assignRoomLamps(cells, ctx.lookup));
      }
      const lamp = villages.get(ctx.lookup)!.get(ctx.cell)!;
      const key = `${[...villages.keys()].indexOf(ctx.lookup)}:${ctx.cell.x + lamp.dx},${ctx.cell.z + lamp.dz}`;
      doorsByZone.set(key, (doorsByZone.get(key) ?? 0) + doors);
    }
    expect(doorsByZone.size).toBeGreaterThan(10);
    expect(Math.max(...doorsByZone.values())).toBe(1);
  });

  it('is deterministic', () => {
    const signature = (list: typeof calls) =>
      list.map(({ ctx, parts }) => `${ctx.cell.x},${ctx.cell.y},${ctx.cell.z}:${verticesOf(parts).length}`).join('|');
    const first = signature(furnished);
    expect(signature(buildVillages())).toBe(first);
  });
});
