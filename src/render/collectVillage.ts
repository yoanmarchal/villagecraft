/**
 * Collecteur : les parts de tout le village, posés dans le monde — bâtiments,
 * pavés, ponts, décor — et les volumes de collision du promeneur.
 */

import * as THREE from 'three';
import type { GridCell } from '../types';
import { bandBoxes } from '../walk/roundWorld';
import { buildingParts, buildingSignature, villageBuildings, type BuildingOutput } from './buildingParts';
import { bridgeBetween, bridgeParts } from './cells/bridgeParts';
import { laundryParts } from './cells/laundryParts';
import { mooringAt, mooringParts } from './cells/mooringParts';
import { pavingParts } from './cells/pavingParts';
import { placeWell, propsParts } from './cells/propsParts';
import type { ToWorld } from './ground';
import { placeParts, type CollectedPart } from './placeParts';
import type { RenderSettings } from './renderSettings';
import { villageSite, type GroundExtent, type VillageSite } from './villageSite';

/** Ce que rassemble le collecteur : les pièces du village, et les volumes de collision du promeneur. */
export interface Collected {
  parts: CollectedPart[];
  colliders: number[];
  chimneys: number[];
}

/**
 * Pièces déjà construites, par bâtiment (signature → pièces placées dans le
 * monde). Valables tant que l'environnement (réglages, relief, repère monde)
 * ne change pas.
 */
export interface BuildingCache {
  environment: string;
  buildings: Map<string, BuildingOutput>;
  /** Pavés par case (position et signature de ses voisines, voir pavingParts). */
  paving: Map<string, CollectedPart[]>;
}

export const emptyBuildingCache = (environment = ''): BuildingCache => ({
  environment,
  buildings: new Map(),
  paving: new Map(),
});

/** Centre au sol de la case (x, z), en monde. */
function groundCenter({ toWorldPosition }: VillageSite, x: number, z: number): THREE.Vector3 {
  const [wx, , wz] = toWorldPosition(x, 0, z);
  return new THREE.Vector3(wx, 0, wz);
}

/** Ville ronde : chaque volume se range dans la bande de l'anneau qui le porte, jamais d'après sa seule position. */
function fileColliders({ town }: VillageSite, out: Collected, boxes: number[], row: number): void {
  for (const value of town ? bandBoxes(boxes, row) : boxes) out.colliders.push(value);
}

/**
 * Bâtiment par bâtiment : un bâtiment inchangé (lui et l'anneau de cases qui
 * l'entoure) reprend ses pièces du cache, sans relancer contextes ni builders.
 */
function collectBuildings(site: VillageSite, out: Collected, cache?: BuildingCache): void {
  const { cells, lookup, terrain } = site;
  const fresh = new Map<string, BuildingOutput>();
  for (const building of villageBuildings(cells)) {
    const signature = cache ? buildingSignature(building, lookup, terrain) : '';
    const output = cache?.buildings.get(signature) ?? buildingParts(site, building.cells);
    if (cache) fresh.set(signature, output);
    out.parts.push(...output.parts);
    fileColliders(site, out, output.colliders, building.cells[0].z);
    out.chimneys.push(...output.chimneys);
  }
  if (cache) cache.buildings = fresh;
}

/** Pavés d'une case : repris du cache tant que ses voisines ne changent pas. */
function collectPaving(site: VillageSite, out: Collected, cache?: BuildingCache): void {
  const { lookup, extent, groundOf, town, explore } = site;
  if (!extent) return;
  const pavingKey = (x: number, z: number, signature: string) => `${x},${z}|${signature}`;
  const fresh = new Map<string, CollectedPart[]>();
  const reuse = cache
    ? (x: number, z: number, signature: string) => cache.paving.has(pavingKey(x, z, signature))
    : undefined;
  for (const { x, z, signature, parts } of pavingParts(lookup, extent, groundOf, reuse)) {
    const key = pavingKey(x, z, signature);
    let placed = cache?.paving.get(key);
    if (!placed) {
      placed = [];
      placeParts(placed, parts, { x, z, cellCenter: groundCenter(site, x, z), town, explore });
    }
    fresh.set(key, placed);
    out.parts.push(...placed);
  }
  if (cache) cache.paving = fresh;
}

/** Ponts et ponton d'une ville carrée, alignés sur la grille. */
function collectCrossings(site: VillageSite, out: Collected): void {
  const { extent, river, terrain, town, bridges, mooring, settings, explore } = site;
  if (!extent || !river || !terrain || town) return;
  const plan = (x: number, z: number): [number, number] => {
    const { x: wx, z: wz } = groundCenter(site, x, z);
    return [wx, wz];
  };
  const moored = mooring && mooringParts(mooring, extent, river, plan, terrain.heightAt);
  for (const { x, z, parts, colliders } of [
    ...bridgeParts(bridges, river, plan, terrain.heightAt, settings.wallBaseColor),
    ...(moored ? [moored] : []),
  ]) {
    placeParts(out.parts, parts, { x, z, cellCenter: groundCenter(site, x, z), town, explore });
    if (explore) for (const value of colliders) out.colliders.push(value);
  }
}

/** Décor posé sur les pavés, hors des rues (puits, charrettes, foin…), et linge au-dessus des rues. */
function collectProps(site: VillageSite, out: Collected): void {
  const { lookup, extent, settings, groundOf, terrain, town, explore } = site;
  if (!extent) return;
  for (const { x, z, parts } of [
    ...propsParts(lookup, extent, settings, groundOf),
    ...laundryParts(lookup, extent, groundOf, terrain ? (cx, cz) => terrain.baseAt(cx, cz) : undefined),
  ]) {
    const solids: number[] = [];
    placeParts(out.parts, parts, {
      x,
      z,
      cellCenter: groundCenter(site, x, z),
      town,
      explore,
      solids: explore ? solids : undefined,
    });
    fileColliders(site, out, solids, z);
  }
}

/** Ville ronde : ce qui est posé droit dans le monde — le puits de la place, les ponts et le ponton. */
function collectTownCentre(site: VillageSite, out: Collected): void {
  const { town, terrain, river, spans, quay, settings, explore } = site;
  if (!town) return;
  const place = { x: 0, z: -1, town, explore, sectors: 0 };
  placeParts(out.parts, placeWell(settings), {
    ...place,
    cellCenter: new THREE.Vector3(0, terrain ? terrain.heightAt(0, 0) : 0, 0),
    solids: explore ? out.colliders : undefined,
  });
  if (!river || !terrain) return;
  const moored = quay && mooringAt(quay, river, [0, 0], terrain.heightAt);
  const bridged = spans.map((span) => bridgeBetween(span, river, [0, 0], terrain.heightAt, settings.wallBaseColor));
  for (const { parts, colliders } of [...bridged, ...(moored ? [moored] : [])]) {
    placeParts(out.parts, parts, { ...place, cellCenter: new THREE.Vector3() });
    if (explore) for (const value of colliders) out.colliders.push(value);
  }
}

export function collectVillage(
  cells: GridCell[],
  toWorldPosition: ToWorld,
  settings: RenderSettings,
  ground?: GroundExtent,
  cache?: BuildingCache,
  explore = false,
): Collected {
  const site = villageSite(cells, toWorldPosition, settings, ground, explore);
  const out: Collected = { parts: [], colliders: [], chimneys: [] };
  collectBuildings(site, out, cache);
  collectPaving(site, out, cache);
  collectCrossings(site, out);
  collectProps(site, out);
  collectTownCentre(site, out);
  return out;
}
