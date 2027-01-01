/**
 * Collecteur + merge statique.
 *
 * 1. Pour chaque cellule occupée : calcule le CellContext (faces exposées,
 *    radii, isolement) UNE fois, dispatch vers le builder du BlockType,
 *    et pré-multiplie la position monde sur chaque part.
 * 2. Groupe tous les parts par spec de matériau (roughness/metalness/
 *    transparence quantifiés) — et, pour `VillageChunkCache`, par chunk de
 *    colonnes.
 * 3. Fusionne chaque groupe en un seul BufferGeometry non-indexé
 *    (position + normal + couleur par vertex).
 *
 * → une dizaine de draw calls par chunk, reconstruits uniquement quand la
 *   grille change, et seulement pour les chunks touchés.
 */

import type * as THREE from 'three';
import type { GridCell } from '../types';
import { collectVillage, emptyBuildingCache } from './collectVillage';
import type { ToWorld } from './ground';
import { hashParts, mergeParts } from './mergeParts';
import type { DoorHinge, MaterialSpec, PositionedPart } from './parts';
import type { CollectedPart } from './placeParts';
import type { RenderSettings } from './renderSettings';
import type { GroundExtent } from './villageSite';

export interface MergedGroup {
  key: string;
  mat: MaterialSpec;
  geometry: THREE.BufferGeometry;
  /** Pièces mobiles d'une porte (un groupe par porte et matériau) : charnière en monde, voir doors.ts. */
  door?: DoorHinge;
  /** Détail fin du chunk (`Part.lod`) : la page le masque au loin. */
  detail?: true;
}

/** Groupe de fusion d'un part : son matériau, et sa porte si c'est une pièce mobile. */
const groupKey = (p: CollectedPart) => (p.doorId ? `door:${p.doorId}|${p.key}` : p.key);

export function buildVillage(
  cells: GridCell[],
  toWorldPosition: ToWorld,
  settings: RenderSettings,
  ground?: GroundExtent,
  explore = false,
): MergedGroup[] {
  const groups = new Map<string, { mat: MaterialSpec; parts: PositionedPart[]; door?: DoorHinge }>();
  for (const p of collectVillage(cells, toWorldPosition, settings, ground, undefined, explore).parts) {
    const key = groupKey(p);
    let group = groups.get(key);
    if (!group) {
      group = { mat: p.mat, parts: [], door: p.door };
      groups.set(key, group);
    }
    group.parts.push(p);
  }

  const merged: MergedGroup[] = [];
  for (const [key, { mat, parts, door }] of groups) {
    merged.push({ key, mat, geometry: mergeParts(parts), ...(door ? { door } : {}) });
  }
  return merged;
}

/**
 * Reconstruction incrémentale : même résultat que `buildVillage`, mais
 * découpé en chunks de CHUNK_SIZE × CHUNK_SIZE colonnes × groupe de matériau,
 * et chaque chunk n'est refusionné que si ses parts ont changé.
 *
 * Les builders tournent toujours pour toute la grille (~20 % du coût) : la
 * forme d'une cellule dépend de cases parfois lointaines (faîtage d'un bloc
 * entier, courtines, portée des arches), donc deviner ce qu'un clic touche
 * serait fragile. On compare plutôt leur *sortie* : une empreinte de chaque
 * chunk (géométrie, matrice, couleur, horodatage d'apparition de chaque part).
 * Identique → on réutilise la géométrie fusionnée, et le GPU n'a rien à
 * recharger. Un clic ne refusionne ainsi qu'un ou deux chunks.
 */
export class VillageChunkCache {
  private chunks = new Map<string, { hash: string; group: MergedGroup }>();
  /** Pièces par bâtiment, une mise en cache par mode : passer de l'un à l'autre ne vide pas l'autre. */
  private buildings = { edit: emptyBuildingCache(), explore: emptyBuildingCache() };
  /** Volumes de collision du promeneur au dernier `build` en mode Explorer (monde, 6 nombres par boîte, voir cellColliders). */
  colliders = new Float32Array(0);
  /** Bouches des conduits de cheminée au dernier `build` (monde, 3 nombres chacune), d'où part la fumée. */
  chimneys = new Float32Array(0);

  /**
   * `explore` : mode Explorer (promenade). Ajoute ce que seule la visite à
   * pied utilise — volumes de collision, vantaux de porte en groupes à part
   * (la page les ouvre) — et que le Builder ne paie plus à chaque clic.
   */
  build(
    cells: GridCell[],
    toWorldPosition: ToWorld,
    settings: RenderSettings,
    ground?: GroundExtent,
    explore = false,
  ): MergedGroup[] {
    const mode = explore ? 'explore' : 'edit';
    // Réglages, relief ou repère monde changés : tous les bâtiments sont à refaire.
    const environment = environmentKey(toWorldPosition, settings, ground);
    if (environment !== this.buildings[mode].environment) this.buildings[mode] = emptyBuildingCache(environment);

    const buckets = new Map<string, CollectedPart[]>();
    const collected = collectVillage(cells, toWorldPosition, settings, ground, this.buildings[mode], explore);
    this.colliders = new Float32Array(collected.colliders);
    this.chimneys = new Float32Array(collected.chimneys);
    for (const p of collected.parts) {
      let bucket = buckets.get(p.chunk);
      if (!bucket) {
        bucket = [];
        buckets.set(p.chunk, bucket);
      }
      bucket.push(p);
    }

    const next = new Map<string, { hash: string; group: MergedGroup }>();
    for (const [id, parts] of buckets) {
      const hash = hashParts(parts);
      const previous = this.chunks.get(id);
      const group =
        previous && previous.hash === hash
          ? previous.group
          : {
              key: id,
              mat: parts[0].mat,
              geometry: mergeParts(parts),
              ...(parts[0].door ? { door: parts[0].door } : {}),
              ...(parts[0].lod && !parts[0].door ? { detail: true as const } : {}),
            };
      next.set(id, { hash, group });
    }
    this.chunks = next;
    return [...next.values()].map(({ group }) => group);
  }
}

const reliefIds = new WeakMap<object, number>();
let nextReliefId = 1;

/** Ce qui, s'il change, invalide tous les bâtiments en cache : réglages, relief, emprise, repère monde. */
function environmentKey(toWorldPosition: ToWorld, settings: RenderSettings, ground?: GroundExtent): string {
  let relief: string = 'flat';
  if (typeof ground?.relief === 'number') relief = `a${ground.relief}`;
  else if (ground?.relief) {
    let id = reliefIds.get(ground.relief);
    if (id === undefined) {
      id = nextReliefId++;
      reliefIds.set(ground.relief, id);
    }
    relief = `r${id}`;
  }
  return [
    JSON.stringify(settings),
    relief,
    ground ? `${ground.width}x${ground.depth}r${ground.rings ?? 0}` : 'none',
    toWorldPosition(0, 0, 0).join(','),
    toWorldPosition(1, 1, 1).join(','),
  ].join('|');
}
