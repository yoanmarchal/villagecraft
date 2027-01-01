/**
 * Sauvegarde locale du village (blocs réels dans leur ordre de pose). Séparée
 * de `controlStore` : ce sont des données de la grille, pas des réglages, et
 * elles ne doivent pas être touchées par "Reset to Defaults".
 */

import { parseTerrain, type TerrainShape } from '../terrainShape';
import { roundTown } from '../town';
import type { VillageGrid } from '../villageGrid';

/** La ville carrée et la ronde ont chacune leur sauvegarde : passer de l'une à l'autre ne perd rien. */
const storageKey = (round: boolean) => (round ? 'villagecraft-village-round' : 'villagecraft-village');
const VERSION = 1;

export type SavedBlock = [number, number, number];

export interface SavedVillage {
  /** Côté de la grille ; ville ronde : son diamètre. */
  gridSize: number;
  /** Ville ronde (town.ts) : nombre d'anneaux. Absent : ville carrée. */
  rings?: number;
  blocks: SavedBlock[];
  /** Forme du terrain ; absente des sauvegardes d'avant le relief aléatoire (terrain d'origine). */
  terrain?: TerrainShape;
}

const isSavedBlock = (value: unknown): value is SavedBlock =>
  Array.isArray(value) && value.length === 3 && value.every(Number.isInteger);

/**
 * Retire les blocs qui flotteraient : un clic empile toujours depuis le sol,
 * donc un bloc réel a toute sa colonne occupée en dessous. Seuls un lien de
 * partage forgé ou une sauvegarde abîmée peuvent en contenir. L'ordre de
 * pose est conservé (il n'est pas forcément de bas en haut : un cap de toit
 * promu en mur reçoit son numéro après le bloc posé dessus).
 */
export function dropFloatingBlocks(blocks: SavedBlock[]): SavedBlock[] {
  const occupied = new Set(blocks.map((block) => block.join(',')));
  return blocks.filter(([x, y, z]) => {
    for (let below = 0; below < y; below += 1) {
      if (!occupied.has(`${x},${below},${z}`)) return false;
    }
    return true;
  });
}

/** Le village de `grid`, tel qu'on le sauvegarde et le partage. */
export function villageOf(grid: VillageGrid): SavedVillage {
  const { rings, extent, terrain } = grid;
  return { gridSize: extent, ...(rings > 0 && { rings }), blocks: grid.exportBlocks(), terrain };
}

/** Cases d'une ville ronde : bornes larges, celles hors des anneaux sont omises à l'import. */
export const ROUND_SLOTS = 64;

export function loadVillage(round = false): SavedVillage | null {
  try {
    const raw = localStorage.getItem(storageKey(round));
    if (!raw) return null;
    const data = JSON.parse(raw) as {
      version?: unknown;
      gridSize?: unknown;
      rings?: unknown;
      blocks?: unknown;
      terrain?: unknown;
    } | null;
    if (data?.version !== VERSION || typeof data.gridSize !== 'number' || !Number.isInteger(data.gridSize)) return null;
    if (!Array.isArray(data.blocks)) return null;
    const town = typeof data.rings === 'number' ? roundTown(data.rings) : null;
    if (round !== (town !== null)) return null;
    return {
      gridSize: data.gridSize,
      ...(town && { rings: town.rings }),
      blocks: dropFloatingBlocks(data.blocks.filter(isSavedBlock)),
      terrain: parseTerrain(data.terrain, town ? ROUND_SLOTS : data.gridSize),
    };
  } catch {
    return null;
  }
}

export function saveVillage(village: SavedVillage): void {
  try {
    localStorage.setItem(storageKey(Boolean(village.rings)), JSON.stringify({ version: VERSION, ...village }));
  } catch {
    // Stockage indisponible (navigation privée, quota…) : le village reste en mémoire.
  }
}
