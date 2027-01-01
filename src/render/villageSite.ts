/** Ce que tous les collecteurs partagent : cellules, réglages, terrain, rivière et ce qui la traverse. */

import { roundTown, type RoundTown } from '../town';
import type { GridCell } from '../types';
import { makeCellLookup, type CellLookup } from '../utils/cellUtils';
import { assignRoomLamps, type RoomLamp } from '../utils/roomLamps';
import { bridgeCell, bridgeSites, townBridges } from './cells/bridgeParts';
import type { HeightFn } from './cells/drape';
import { mooringSite, townMooring } from './cells/mooringParts';
import type { PavedExtent } from './cells/pavingParts';
import { createGround, type Ground, type ToWorld } from './ground';
import { isFlatRelief, reliefFor, type Relief } from './relief';
import type { RenderSettings } from './renderSettings';
import { riverCells, type River } from './river';

/** Emprise au sol de la grille, pour paver les ruelles autour des bâtiments. */
export interface GroundExtent {
  width: number;
  depth: number;
  /**
   * Relief du terrain (relief.ts), ou seulement l'amplitude de ses ondulations
   * d'origine ; absent, 0 ou relief plat : terrain plat.
   */
  relief?: number | Relief;
  /** Ville ronde de ce nombre d'anneaux (town.ts) ; absent ou 0 : ville carrée. */
  rings?: number;
}

export interface VillageSite {
  settings: RenderSettings;
  /** Explorer : portes mobiles et volumes de collision du promeneur. */
  explore: boolean;
  town: RoundTown | null;
  /** Ville ronde : cellules et repère de la bande droite (town.ts), courbée à la fusion. */
  cells: GridCell[];
  lookup: CellLookup;
  toWorldPosition: ToWorld;
  roomLamps: Map<GridCell, RoomLamp>;
  river: River | null;
  /** Sol à paver ; absent : bâtiments seuls. */
  extent: PavedExtent | undefined;
  /** Terrain en pente ; null : sol plat. */
  terrain: Ground | null;
  /** Hauteur du terrain au décalage (lx, lz) du centre de la case (x, z). */
  heightNear: (x: number, z: number, lx: number, lz: number) => number;
  /** Hauteur du terrain (y monde) autour de la case (x, z), en coordonnées locales ; absent : sol plat. */
  groundOf: ((x: number, z: number) => HeightFn) | undefined;
  /** Ce qui traverse la rivière : ville carrée (`bridges`, `mooring`) ou ronde (`spans`, `quay`). */
  bridges: ReturnType<typeof bridgeSites>;
  mooring: ReturnType<typeof mooringSite>;
  spans: ReturnType<typeof townBridges>;
  quay: ReturnType<typeof townMooring>;
}

export function villageSite(
  gridCells: GridCell[],
  gridToWorld: ToWorld,
  settings: RenderSettings,
  ground: GroundExtent | undefined,
  explore: boolean,
): VillageSite {
  // Ville ronde : tout se construit dans la bande droite (town.ts), courbée à la fusion.
  const town = roundTown(ground?.rings);
  const { cells, lookup } = town ? town.unroll(gridCells) : { cells: gridCells, lookup: makeCellLookup(gridCells) };
  const toWorldPosition: ToWorld = town ? (x, y, z) => [x + 0.5, y + 0.5, z + 0.5] : gridToWorld;
  // Un chandelier par pièce (ou par zone d'une grande salle), pas par cellule.
  const roomLamps = assignRoomLamps(cells, lookup);
  // Terrain en pente : niveau de chaque bâtiment et hauteur du sol (ground.ts).
  const relief =
    typeof ground?.relief === 'number'
      ? reliefFor(town?.extent ?? Math.max(ground.width, ground.depth), ground.relief)
      : ground?.relief;
  const river = relief?.river ?? null;
  const shores = ground && { ...ground, town, wet: riverCells(river, ground.width, ground.depth, town) };
  const bridges = river && shores && !town ? bridgeSites(lookup, shores, river) : [];
  const mooring = river && shores && !town ? mooringSite(lookup, shores, river, bridges) : null;
  // Ville ronde : ponts et ponton restent droits, placés dans le monde.
  const spans = river && shores && town ? townBridges(lookup, town, shores.wet, river) : [];
  const quay = river && shores && town ? townMooring(lookup, town, shores.wet, river, spans) : null;
  const extent = shores && {
    ...shores,
    landings: new Set([
      ...bridges.flatMap(({ line, from, to }) => [from, to].map((end) => bridgeCell(river!, line, end).join(','))),
      ...spans.flatMap(({ heads }) => heads),
      ...(quay ? [quay.foot] : []),
      ...(mooring ? [bridgeCell(river!, mooring.line, mooring.bank).join(',')] : []),
    ]),
  };
  const terrain = relief && !isFlatRelief(relief) ? createGround(gridCells, gridToWorld, relief, town) : null;
  /** Hauteur du terrain au décalage (lx, lz) du centre de la case (x, z). */
  const heightNear = (x: number, z: number, lx: number, lz: number) => {
    if (town) return terrain!.heightAt(...town.point(x, z, lx, lz));
    const [wx, , wz] = toWorldPosition(x, 0, z);
    return terrain!.heightAt(wx + lx, wz + lz);
  };
  /** Hauteur du terrain (y monde) autour de la case (x, z), en coordonnées locales à la case. */
  const groundOf = terrain ? (x: number, z: number) => (lx: number, lz: number) => heightNear(x, z, lx, lz) : undefined;
  return {
    settings,
    explore,
    town,
    cells,
    lookup,
    toWorldPosition,
    roomLamps,
    river,
    extent,
    terrain,
    heightNear,
    groundOf,
    bridges,
    mooring,
    spans,
    quay,
  };
}
