import { LARGE_GRID } from './config/gridConfig';
import { sectorsAt, type RoundTown } from './town';
import type { TerrainShape } from './terrainShape';
import { riverFor, townCrossing } from './render/river';
import { createValueNoise, seededRandom } from './utils/noise';

/** Taille (en cases) des "taches" du bruit : des îlots de ~3-4 cases. */
const NOISE_CELL_SCALE = 3.5;
/** Densité de bruit sous laquelle une case reste vide. */
const OCCUPANCY_THRESHOLD = 0.42;
/** Part minimale des cases constructibles (hors rues) à occuper. */
const MIN_OCCUPANCY = 0.4;
/** Probabilité qu'une colonne soit rehaussée de 2 étages. */
const LANDMARK_CHANCE = 0.06;
/** Grandes grilles : hauteur maximale (2 + taille / 4 montait à 7), et part des colonnes isolées laissées en tours. */
const LARGE_MAX_HEIGHT = 6;
const LARGE_TOWER_SHARE = 0.35;

/**
 * Indices de rangées laissées vides en guise de rues (grilles ≥ 6) : une
 * tous les 4-5 cases, avec un départ aléatoire.
 */
function pickStreets(size: number, random: () => number): Set<number> {
  const streets = new Set<number>();
  if (size < 6) return streets;
  for (let i = 2 + Math.floor(random() * 2); i < size - 1; i += 4 + Math.floor(random() * 2)) {
    streets.add(i);
  }
  return streets;
}

/** Ville ronde : rues en rayon, à ces quarts de tour puis entre eux à partir du deuxième anneau. */
const MAIN_STREETS = 4;
/** Îlot plus long (cases) : une ruelle le coupe en deux. */
const LONGEST_BLOCK = 6;
/** Façades serrées le long des rues circulaires : part minimale de lots bâtis. */
const ROUND_OCCUPANCY = 0.68;

/** Rues en rayon d'une ville ronde ("x,z") : alignées d'un anneau à l'autre. */
function pickRadialStreets(town: RoundTown, random: () => number): Set<string> {
  const streets = new Set<string>();
  const start = random();
  for (let z = 0; z < town.rows; z += 1) {
    const ring = town.ringAt(z);
    if (ring < 0 || town.ringAt(z - 1) === ring) continue;
    const sectors = sectorsAt(z);
    const count = ring === 0 ? MAIN_STREETS : 2 * MAIN_STREETS;
    // `start` décale tous les anneaux du même angle : ces rues filent de la place aux champs.
    const at = Array.from(
      { length: count },
      (_, i) => Math.floor((start / MAIN_STREETS + i / count) * sectors) % sectors,
    );
    for (const [i, x] of [...at].entries()) {
      const length = (at[(i + 1) % at.length] - x + sectors) % sectors;
      if (length - 1 > LONGEST_BLOCK) at.push((x + Math.floor(length / 2) + (random() < 0.5 ? 0 : 1)) % sectors);
    }
    for (let row = z; town.ringAt(row) === ring; row += 1) for (const x of at) streets.add(`${x},${row}`);
  }
  return streets;
}

/** Ce que la génération lit de la grille à remplir (`VillageGrid`). */
export interface GenerationSite {
  readonly town: RoundTown | null;
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly terrain: TerrainShape;
  readonly riverCells: ReadonlySet<string>;
  hasColumn(x: number, z: number): boolean;
  neighbourColumn(x: number, z: number, dx: number, dz: number): { x: number; z: number } | null;
}

/**
 * Blocs [x, y, z] d'un village procédural (voir `VillageGrid.generateTerrain`) :
 * ne dépend que du site et de la graine, ne modifie rien.
 */
export function generateBlocks(grid: GenerationSite, gridSize: number, seed: number): Array<[number, number, number]> {
  const { town } = grid;
  const wet = grid.riverCells;
  const size = town ? grid.width : Math.max(1, Math.min(gridSize, grid.width, grid.depth));
  const large = town ? true : size > LARGE_GRID;
  const random = seededRandom(seed);
  const noise = createValueNoise(seed);

  const streetsX = town ? new Set<number>() : pickStreets(size, random);
  const streetsZ = town ? new Set<number>() : pickStreets(size, random);
  const radial = town ? pickRadialStreets(town, random) : new Set<string>();
  const crossing = town ? townCrossing(riverFor(town.extent, grid.terrain, town), town) : new Set<string>();
  const isStreet = (x: number, z: number) =>
    streetsX.has(x) || streetsZ.has(z) || radial.has(`${x},${z}`) || crossing.has(`${x},${z}`);
  // Hauteur max qui croît avec la grille (3 étages à 5, 5 à 12), sous le plafond de la grille.
  const maxHeight = Math.max(
    1,
    Math.min(grid.height - 1, town ? 3 + town.rings : 2 + Math.floor(size / 4), large ? LARGE_MAX_HEIGHT : Infinity),
  );

  const blocks: Array<[number, number, number]> = [];
  const addColumn = (x: number, z: number, height: number) => {
    for (let y = 0; y < height; y += 1) blocks.push([x, y, z]);
  };

  const lots: Array<{ x: number; z: number; density: number }> = [];
  for (let x = 0; x < size; x += 1) {
    for (let z = 0; z < size; z += 1) {
      if (!grid.hasColumn(x, z) || isStreet(x, z) || wet.has(`${x},${z}`)) continue;
      // Ville ronde : bruit lu dans le monde, il n'a pas de couture.
      const [nx, nz] = town ? town.point(x, z) : [x, z];
      lots.push({ x, z, density: noise(nx / NOISE_CELL_SCALE, nz / NOISE_CELL_SCALE) });
    }
  }

  // Seuil abaissé si le bruit est trop "creux" sur cette graine : sur une
  // petite grille, une seule tache basse laisserait la parcelle presque vide.
  const byDensity = lots.map((lot) => lot.density).sort((a, b) => b - a);
  const minOccupied = Math.ceil(lots.length * (town ? ROUND_OCCUPANCY : MIN_OCCUPANCY));
  const threshold = Math.min(OCCUPANCY_THRESHOLD, byDensity[minOccupied - 1] ?? OCCUPANCY_THRESHOLD);

  for (const { x, z, density } of lots) {
    if (density < threshold) continue;

    const t = (density - threshold) / (1 - threshold);
    let height = 1 + Math.floor(t * maxHeight);
    // Quelques colonnes plus hautes, pour des repères (clochers, tours).
    if (random() < LANDMARK_CHANCE) height += 2;
    addColumn(x, z, Math.min(height, grid.height - 1));
  }

  // Grandes grilles : chaque colonne isolée devenait une tour (21 pour 25
  // bâtiments à 20 × 20). On en garde une sur trois environ ; les autres
  // s'adossent à une colonne voisine un peu plus basse, en petite maison.
  if (large) {
    const heights = new Map<string, number>();
    for (const [x, y, z] of blocks) heights.set(`${x},${z}`, Math.max(heights.get(`${x},${z}`) ?? 0, y + 1));
    const beside = (x: number, z: number, [dx, dz]: readonly [number, number]) => {
      const next = grid.neighbourColumn(x, z, dx, dz);
      return next && next.x < size && next.z < size ? next : null;
    };
    const heightBeside = (x: number, z: number, side: readonly [number, number]) => {
      const next = beside(x, z, side);
      return next ? heights.get(`${next.x},${next.z}`) : undefined;
    };
    const sides = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ] as const;
    for (const [key, height] of [...heights].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const [x, z] = key.split(',').map(Number);
      if (sides.some((side) => heightBeside(x, z, side) !== undefined)) continue;
      if (random() < LARGE_TOWER_SHARE) continue;
      const start = Math.floor(random() * sides.length);
      for (let i = 0; i < sides.length; i += 1) {
        const next = beside(x, z, sides[(start + i) % sides.length]);
        if (!next || wet.has(`${next.x},${next.z}`) || isStreet(next.x, next.z)) continue;
        if (heights.has(`${next.x},${next.z}`)) continue;
        const wing = Math.max(1, height - 1);
        addColumn(next.x, next.z, wing);
        heights.set(`${next.x},${next.z}`, wing);
        break;
      }
    }

    // Une colonne plus haute que toutes ses voisines a son dernier étage
    // isolé : elle devient tour sur toute sa hauteur (isTowerColumn). Sur une
    // grande grille, les variations de hauteur en semaient partout ; on garde
    // la même part de ces pics, les autres sont arasés à leur plus haute voisine.
    const capped = new Map<string, number>();
    for (const [key, height] of [...heights].sort(([a], [b]) => (a < b ? -1 : 1))) {
      const [x, z] = key.split(',').map(Number);
      const tallest = Math.max(0, ...sides.map((side) => heightBeside(x, z, side) ?? 0));
      if (tallest === 0 || height <= tallest) continue;
      if (random() < LARGE_TOWER_SHARE) continue;
      capped.set(key, tallest);
    }
    if (capped.size > 0) {
      const kept = blocks.filter(([x, y, z]) => y < (capped.get(`${x},${z}`) ?? Infinity));
      blocks.length = 0;
      blocks.push(...kept);
    }
  }

  // Jamais de parcelle vide : une colonne au centre à défaut.
  if (blocks.length === 0) {
    const center = Math.floor(size / 2);
    const dry = ((town || wet.has(`${center},${center}`)) && lots[0]) || { x: center, z: center };
    addColumn(dry.x, dry.z, Math.min(2, grid.height - 1));
  }

  return blocks;
}
