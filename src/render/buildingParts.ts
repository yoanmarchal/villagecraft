/**
 * Un bâtiment (colonnes bâties 4-connexes) : ses contextes et ses plans
 * (portes, escaliers, cheminées, conduits), puis le builder de chaque cellule.
 */

import * as THREE from 'three';
import { bend, sectorsAt } from '../town';
import { BlockType, type GridCell } from '../types';
import {
  FACE_ROTATION_Y,
  getCell,
  getColumnTop,
  getCornerRadii,
  getExposedFaces,
  getHollowShape,
  isHollowType,
  isIsolatedBlock,
  isRampart,
  isTowerColumn,
  type CellLookup,
} from '../utils/cellUtils';
import { cellColliders } from '../walk/cellColliders';
import { archCellParts } from './cells/archCellParts';
import type { CellContext } from './cells/context';
import { FLUE_OFFSET, planFireplaces } from './cells/furnitureParts';
import { houseSettings } from './cells/houseTints';
import { planDoors } from './cells/openings';
import { plinthParts } from './cells/plinthParts';
import { FLUE_MOUTH, roofCellParts } from './cells/roofCellParts';
import { planStairs } from './cells/stairPlan';
import { standardCellParts } from './cells/standardCellParts';
import { wallWindowCellParts } from './cells/wallWindowCellParts';
import type { Ground } from './ground';
import { ROOF_DROP_HEIGHT } from './growMaterial';
import type { Part } from './parts';
import { placeParts, type CollectedPart } from './placeParts';
import type { VillageSite } from './villageSite';

/** Pièces d'un bâtiment et ses volumes de collision (monde, 6 nombres par boîte : min puis max). */
export interface BuildingOutput {
  parts: CollectedPart[];
  colliders: number[];
  /** Bouche de chaque conduit de cheminée (monde, 3 nombres). */
  chimneys: number[];
}

/** Un bâtiment : colonnes bâties 4-connexes (arches comprises), et ses cellules. */
export interface Building {
  columns: Array<[number, number]>;
  cells: GridCell[];
}

/**
 * Bâtiments du village. Tout ce qu'un builder lit d'une cellule (voisins,
 * faîtages, courtines, appuis d'arche, pièces, escaliers, cheminées) reste
 * dans son bâtiment, ou dans l'anneau de colonnes qui l'entoure (coins en
 * diagonale) — d'où le cache par bâtiment de VillageChunkCache.
 */
export function villageBuildings(cells: GridCell[]): Building[] {
  const columns = new Map<string, GridCell[]>();
  for (const cell of cells) {
    const key = `${cell.x},${cell.z}`;
    const list = columns.get(key);
    if (list) list.push(cell);
    else columns.set(key, [cell]);
  }
  const seen = new Set<string>();
  const buildings: Building[] = [];
  for (const start of columns.keys()) {
    if (seen.has(start)) continue;
    const building: Building = { columns: [], cells: [] };
    const queue = [start];
    seen.add(start);
    while (queue.length > 0) {
      const key = queue.pop()!;
      const [x, z] = key.split(',').map(Number);
      building.columns.push([x, z]);
      building.cells.push(...columns.get(key)!);
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const next = `${x + dx},${z + dz}`;
        if (columns.has(next) && !seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    }
    // Ordre stable : la sortie ne dépend pas de l'ordre de parcours.
    building.cells.sort((a, b) => a.x - b.x || a.z - b.z || a.y - b.y);
    buildings.push(building);
  }
  return buildings;
}

/**
 * Empreinte de tout ce dont dépendent les pièces d'un bâtiment : ses cellules
 * (type, cap ou arche automatique, horodatage d'apparition), le niveau de
 * chaque colonne sur le terrain, et les cellules de l'anneau de colonnes qui
 * l'entoure, diagonales comprises (rayons de coin, chaînages, parement).
 */
export function buildingSignature(building: Building, lookup: CellLookup, terrain: Ground | null): string {
  const inside = new Set(building.columns.map(([x, z]) => `${x},${z}`));
  const parts: string[] = [];
  for (const cell of building.cells) {
    parts.push(
      `${cell.x},${cell.y},${cell.z},${cell.type},${cell.isAutoRoof ? 1 : 0}${cell.isAutoArch ? 1 : 0},${cell.spawnedAt ?? 0}`,
    );
  }
  if (terrain) for (const [x, z] of building.columns) parts.push(`b${x},${z}:${terrain.baseAt(x, z)}`);
  const ring = new Set<string>();
  for (const [x, z] of building.columns) {
    for (let dx = -1; dx <= 1; dx += 1) {
      for (let dz = -1; dz <= 1; dz += 1) {
        const key = `${x + dx},${z + dz}`;
        if (!inside.has(key)) ring.add(key);
      }
    }
  }
  for (const key of [...ring].sort()) {
    const [x, z] = key.split(',').map(Number);
    for (let y = 0; ; y += 1) {
      const cell = getCell(lookup, x, y, z);
      if (!cell) break;
      if (cell.isOccupied) parts.push(`r${x},${y},${z},${cell.type}`);
    }
  }
  return parts.join(';');
}

/** Position monde du centre d'une cellule, relevée au niveau de son bâtiment. */
function cellWorld({ toWorldPosition, terrain }: VillageSite, cell: GridCell): [number, number, number] {
  const [wx, wy, wz] = toWorldPosition(cell.x, cell.y, cell.z);
  return [wx, wy + (terrain ? terrain.baseAt(cell.x, cell.z) : 0), wz];
}

/** Contexte de chaque cellule, plans du bâtiment compris. */
function buildingContexts(site: VillageSite, buildingCells: GridCell[]): CellContext[] {
  const { lookup, settings, roomLamps, terrain } = site;
  // Contextes d'abord : les cheminées se décident par pièce, avant les murs
  // (elles peuvent prendre la place d'une fenêtre).
  const ownSettings = houseSettings(settings, buildingCells);
  const contexts = buildingCells.map((cell): CellContext => {
    const lamp = roomLamps.get(cell);
    let groundAt: CellContext['groundAt'] = null;
    if (terrain) {
      const [, wy] = cellWorld(site, cell);
      groundAt = (lx, lz) => site.heightNear(cell.x, cell.z, lx, lz) - wy;
    }
    return {
      cell,
      lookup,
      groundAt,
      settings: ownSettings,
      exposedFaces: getExposedFaces(lookup, cell),
      radii: getCornerRadii(lookup, cell, settings),
      // Murs/fondations : propagation tour vers le bas. Toits : check local
      // non propagé. Asymétrie intentionnelle (voir AGENTS.md).
      isIsolated: cell.type === BlockType.Roof ? isIsolatedBlock(lookup, cell) : isTowerColumn(lookup, cell),
      isRampart: isRampart(lookup, getColumnTop(lookup, cell)),
      hollow: isHollowType(cell.type) ? getHollowShape(lookup, cell) : null,
      chandelier: lamp !== undefined && lamp.dx === 0 && lamp.dz === 0,
      doorFace: null,
      fireplaceFace: null,
      flues: [],
      stair: null,
      stairBelow: null,
    };
  });
  const doors = planDoors(contexts, roomLamps);
  for (const ctx of contexts) ctx.doorFace = doors.get(ctx.cell) ?? null;
  // Escaliers avant les cheminées : ils passent en premier, la cheminée s'écarte.
  const stairs = planStairs(contexts);
  for (const ctx of contexts) {
    ctx.stair = stairs.up.get(ctx.cell) ?? null;
    ctx.stairBelow = stairs.below.get(ctx.cell) ?? null;
  }
  const fireplaces = planFireplaces(contexts, roomLamps);
  // Conduit de chaque cheminée : il sort du toit de sa colonne, à l'aplomb
  // de la hotte (planFireplaces exige un toit à deux pans au sommet).
  const contextOf = new Map(contexts.map((ctx) => [ctx.cell, ctx]));
  for (const ctx of contexts) {
    const face = (ctx.fireplaceFace = fireplaces.get(ctx.cell) ?? null);
    if (!face) continue;
    const roof = contextOf.get(getColumnTop(lookup, ctx.cell));
    const angle = FACE_ROTATION_Y[face];
    const flue = { x: +(FLUE_OFFSET * Math.sin(angle)).toFixed(4), z: +(FLUE_OFFSET * Math.cos(angle)).toFixed(4) };
    // Deux cheminées superposées sur le même mur partagent leur conduit.
    if (roof && !roof.flues.some((f) => f.x === flue.x && f.z === flue.z)) roof.flues.push(flue);
  }
  return contexts;
}

function builderParts(ctx: CellContext): Part[] {
  switch (ctx.cell.type) {
    case BlockType.Roof:
      return roofCellParts(ctx);
    case BlockType.Arch:
      return archCellParts(ctx);
    case BlockType.WallWithWindow:
      return wallWindowCellParts(ctx);
    default: // Wall, Foundation
      return standardCellParts(ctx);
  }
}

export function buildingParts(site: VillageSite, buildingCells: GridCell[]): BuildingOutput {
  const { town, roomLamps, explore } = site;
  const out: CollectedPart[] = [];
  const solids: number[] = [];
  const mouths: number[] = [];
  const contexts = buildingContexts(site, buildingCells);

  for (const ctx of contexts) {
    const { cell } = ctx;
    const lamp = roomLamps.get(cell);
    const cellParts = builderParts(ctx);
    // Soubassement : du pied du bâtiment jusqu'au terrain, côté aval.
    if (cell.y === 0 && isHollowType(cell.type)) cellParts.push(...plinthParts(ctx));

    const [wx, wy, wz] = cellWorld(site, cell);
    const cellCenter = new THREE.Vector3(wx, wy, wz);
    const spawn = cell.spawnedAt ?? 0;
    for (const { x, z } of ctx.flues) {
      const [fx, fz] = town ? bend(wx + x, wz + z, sectorsAt(cell.z)) : [wx + x, wz + z];
      mouths.push(fx, wy + ctx.settings.ridgeY + FLUE_MOUTH, fz);
    }
    const fallHeight = cell.type === BlockType.Roof ? ROOF_DROP_HEIGHT : 0;

    placeParts(out, cellParts, {
      x: cell.x,
      z: cell.z,
      cellCenter,
      spawn,
      fallHeight,
      lamp,
      town,
      explore,
      solids: explore ? solids : undefined,
    });
    // Volumes de collision du promeneur, au même endroit (walk/cellColliders.ts) : en Explorer seulement.
    if (explore) {
      for (const [x0, y0, z0, x1, y1, z1] of cellColliders(ctx)) {
        solids.push(x0 + wx, y0 + wy, z0 + wz, x1 + wx, y1 + wy, z1 + wz);
      }
    }
  }
  return { parts: out, colliders: solids, chimneys: mouths };
}
