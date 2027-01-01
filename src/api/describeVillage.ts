/**
 * Description d'un village pour un agent (API `window.villagecraft`, serveur
 * MCP) : ce qu'il faut pour raisonner sur la grille sans la voir. Pure, sans
 * navigateur ni store.
 */

import { sectorsAt } from '../town';
import type { VillageGrid } from '../villageGrid';
import { getCell, isTowerColumn, makeCellLookup } from '../utils/cellUtils';

export interface BuildingSummary {
  /** Colonnes occupées (x, z) du bâtiment, 4-connexes. */
  columns: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  /** Étages habitables du plus haut point (le bloc du sommet devient le toit). */
  maxStoreys: number;
  towers: number;
}

export interface VillageDescription {
  /** Côté de la grille ; ville ronde : son diamètre. */
  gridSize: number;
  /** Ville ronde : nombre d'anneaux (x : secteur, le tour se referme ; z : rang depuis la place) ; 0 : carrée. */
  rings: number;
  /** Blocs posés (hors toits et arches automatiques). */
  blocks: number;
  /** Hauteur de chaque colonne en blocs posés, `heights[z][x]` (0 = libre). */
  heights: number[][];
  buildings: BuildingSummary[];
  /** Arches automatiques au-dessus des rues (cellules). */
  arches: number;
  /** Graine du relief et nombre de cases modelées à la main. */
  terrain: { seed: number; sculpted: number; river: boolean };
  /** Carte lisible : hauteurs en chiffres, `^` sous une arche, `~` rivière et berges, `.` libre ; et un résumé. */
  text: string;
}

export function describeVillage(grid: VillageGrid): VillageDescription {
  const { town } = grid;
  const size = grid.extent;
  const cells = grid.getOccupiedCells();
  const lookup = town ? town.unroll(cells).lookup : makeCellLookup(cells);
  const heights = Array.from({ length: town?.rows ?? size }, (_, z) =>
    Array<number>(town ? sectorsAt(z) : size).fill(0),
  );
  const archAbove = new Set<string>();
  let blocks = 0;
  let arches = 0;
  for (const cell of cells) {
    if (cell.isAutoArch) {
      arches += 1;
      archAbove.add(`${cell.x},${cell.z}`);
      continue;
    }
    if (cell.isAutoRoof) continue;
    blocks += 1;
    heights[cell.z][cell.x] = Math.max(heights[cell.z][cell.x], cell.y + 1);
  }

  // Bâtiments : colonnes bâties 4-connexes (même découpage que le cache de rendu).
  const seen = new Set<string>();
  const buildings: BuildingSummary[] = [];
  for (let z = 0; z < heights.length; z += 1) {
    for (let x = 0; x < heights[z].length; x += 1) {
      if (!heights[z][x] || seen.has(`${x},${z}`)) continue;
      const summary: BuildingSummary = { columns: 0, minX: x, maxX: x, minZ: z, maxZ: z, maxStoreys: 0, towers: 0 };
      const queue: Array<[number, number]> = [[x, z]];
      seen.add(`${x},${z}`);
      while (queue.length > 0) {
        const [cx, cz] = queue.pop()!;
        summary.columns += 1;
        summary.minX = Math.min(summary.minX, cx);
        summary.maxX = Math.max(summary.maxX, cx);
        summary.minZ = Math.min(summary.minZ, cz);
        summary.maxZ = Math.max(summary.maxZ, cz);
        // Le bloc du sommet d'une colonne est son toit : un étage de moins.
        summary.maxStoreys = Math.max(summary.maxStoreys, Math.max(1, heights[cz][cx] - 1));
        const base = getCell(lookup, cx, 0, cz);
        if (base && isTowerColumn(lookup, base)) summary.towers += 1;
        for (const [dx, dz] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ]) {
          const nz = cz + dz;
          const nx = town ? town.wrap(cx + dx, nz) : cx + dx;
          if (!heights[nz]?.[nx] || seen.has(`${nx},${nz}`)) continue;
          seen.add(`${nx},${nz}`);
          queue.push([nx, nz]);
        }
      }
      buildings.push(summary);
    }
  }

  const river = grid.riverCells;
  const map = heights
    .map((row, z) =>
      row
        .map((h, x) =>
          town && !town.isLot(x, z)
            ? ' '
            : h > 0
              ? h > 9
                ? '+'
                : String(h)
              : archAbove.has(`${x},${z}`)
                ? '^'
                : river.has(`${x},${z}`)
                  ? '~'
                  : '.',
        )
        .join(' '),
    )
    .map((line, z) => `${String(z).padStart(2)} ${line}`);
  const header = `   ${Array.from({ length: grid.width }, (_, x) => String(x % 10)).join(' ')}   (x →, z ↓)`;
  const towers = buildings.reduce((sum, b) => sum + b.towers, 0);
  const summary =
    `${town ? `Round town, ${town.rings} ring(s)` : `${size}×${size} grid`}, ${blocks} blocks, ${buildings.length} building(s), ${towers} tower column(s), ` +
    `${arches} arch cell(s). Digits = column height in blocks (the top block is the roof), ^ = arch over a lane.` +
    (town
      ? ' One line per row, from the central place outwards; x is the sector and wraps round; blank rows are circular streets (not buildable).'
      : '') +
    (river.size > 0 ? ' ~ = river and its banks: no street there, keep houses off it.' : '');
  return {
    gridSize: size,
    rings: grid.rings,
    blocks,
    heights,
    buildings,
    arches,
    terrain: { seed: grid.terrain.seed, sculpted: grid.terrain.sculpt.length, river: grid.terrain.river === true },
    text: [summary, header, ...map].join('\n'),
  };
}
