import { sectorsAt, type RoundTown } from './town';
import { BlockType, type GridCell } from './types';

/** Largeur maximale (en cases) d'une rue enjambée par une arche automatique. */
const MAX_ARCH_SPAN = 2;

/** Ce que les règles lisent et modifient de la grille (`VillageGrid`). */
export interface RuleGrid {
  readonly town: RoundTown | null;
  readonly sizeX: number;
  readonly sizeY: number;
  readonly sizeZ: number;
  readonly cells: GridCell[][][];
  /** Case constructible à ces coordonnées exactes, ou null. */
  cellAt(x: number, y: number, z: number): GridCell | null;
  /** Rang de pose suivant : un cap de toit qui devient un vrai bloc en prend un. */
  takePlacementOrder(): number;
}

/** Comme `cellAt`, mais le tour d'une ville ronde se referme. */
function neighbour(grid: RuleGrid, x: number, y: number, z: number): GridCell | null {
  return grid.cellAt(grid.town ? grid.town.wrap(x, z) : x, y, z);
}

/**
 * Une colonne réduite à son seul rez-de-chaussée (y=0) ne peut jamais
 * devenir un toit via la règle "sommet de colonne" normale, puisque y=0
 * est toujours forcé en Foundation/Mur. On lui ajoute donc ici un cap de
 * toit auto-généré à y=1 pour qu'un bâtiment d'un seul étage soit quand
 * même coiffé automatiquement, sans que l'utilisateur ait à cliquer une
 * seconde fois. Dès qu'un vrai bloc est posé plus haut (colonne à 2+
 * étages), la règle normale prend le relais et ce cap est retiré.
 */
function syncAutoRoofs(grid: RuleGrid): void {
  for (let x = 0; x < grid.sizeX; x += 1) {
    for (let z = 0; z < grid.sizeZ; z += 1) {
      let topOccupiedY = -1;
      for (let y = grid.sizeY - 1; y >= 0; y -= 1) {
        if (grid.cells[x][y][z].isOccupied && !grid.cells[x][y][z].isAutoArch) {
          topOccupiedY = y;
          break;
        }
      }

      // Un cap n'est plus "au sommet" dès qu'un vrai bloc a été construit
      // par-dessus (cf getTopOccupiedY, qui laisse toujours placer au-dessus
      // du cap plutôt que de le réclamer sur place) : il devient alors un
      // mur permanent, pas juste un cap qu'on retire.
      for (let y = 0; y < topOccupiedY; y += 1) {
        const cell = grid.cells[x][y][z];
        if (cell.isAutoRoof) {
          cell.isAutoRoof = false;
          cell.placementOrder = grid.takePlacementOrder();
        }
      }

      let realTopY = -1;
      for (let y = grid.sizeY - 1; y >= 0; y -= 1) {
        const cell = grid.cells[x][y][z];
        if (cell.isOccupied && !cell.isAutoRoof && !cell.isAutoArch) {
          realTopY = y;
          break;
        }
      }

      const autoRoofY = realTopY === 0 && grid.cellAt(x, 1, z) ? 1 : null;

      for (let y = 0; y < grid.sizeY; y += 1) {
        const cell = grid.cells[x][y][z];
        if (!cell.isAutoRoof || y === autoRoofY) {
          continue;
        }
        // Cap devenu obsolète (colonne démolie).
        cell.isOccupied = false;
        cell.isAutoRoof = false;
        cell.type = BlockType.Empty;
      }

      if (autoRoofY !== null) {
        const cell = grid.cells[x][autoRoofY][z];
        if (!cell.isOccupied) {
          cell.isOccupied = true;
          cell.isAutoRoof = true;
        }
      }
    }
  }
}

/**
 * Arches automatiques. Une rue de 1 à MAX_ARCH_SPAN cases (jamais plus), ouverte au sol,
 * entre deux bâtiments qui se font face avec un mur au premier étage
 * (occupés en y = 0, 1 et 2 : le premier étage n'est pas leur toit) est
 * enjambée par une arche au premier étage, à hauteur de leurs murs. Une seule arche par
 * tronçon de rue, au milieu, pour ne pas transformer la rue en tunnel.
 *
 * Comme les caps de toit, ce ne sont pas des blocs de l'utilisateur : elles
 * apparaissent et disparaissent avec les bâtiments qui les portent, ne sont
 * pas sauvegardées, et un clic dans la ruelle bâtit toujours au sol.
 */
function syncAutoArches(grid: RuleGrid): void {
  const ARCH_Y = 1;
  if (grid.sizeY < ARCH_Y + 1) return;

  // Occupation "réelle" pour la règle : les arches auto elles-mêmes ne comptent pas.
  const solid = (x: number, y: number, z: number) => {
    const cell = neighbour(grid, x, y, z);
    return !!cell && cell.isOccupied && !cell.isAutoArch;
  };

  // Porteur : un MUR à hauteur de l'arche, donc bâti au sol, au premier étage
  // et au-dessus (sinon le premier étage est le toit de la colonne). Une
  // arche posée entre deux toits de maisons de plain-pied dépassait leurs
  // murs d'un étage entier, avec son propre toit : une maçonnerie portée
  // par des toitures. Passage : vide aux deux niveaux.
  const support = (x: number, z: number) => solid(x, 0, z) && solid(x, ARCH_Y, z) && solid(x, ARCH_Y + 1, z);
  const open = (x: number, z: number) => !!grid.cellAt(x, 0, z) && !solid(x, 0, z) && !solid(x, ARCH_Y, z);

  const wanted = new Set<string>();
  /**
   * Rues enjambées selon un axe. `at(o, i)` → (x, z), `i` le long de la
   * portée, `o` le long de la rue. Dans chaque rangée, un passage = cases
   * ouvertes consécutives (1 à MAX_ARCH_SPAN) bordées par deux porteurs ; les
   * passages identiques de rangées voisines forment un tronçon de rue, dont
   * on couvre la rangée du milieu.
   */
  const collect = (outer: number, inner: number, at: (o: number, i: number) => [number, number]) => {
    const gapsByRow: Array<Array<[number, number]>> = [];
    for (let o = 0; o < outer; o += 1) {
      const gaps: Array<[number, number]> = [];
      for (let i = 1; i < inner - 1; i += 1) {
        if (!support(...at(o, i - 1)) || !open(...at(o, i))) continue;
        let end = i;
        while (end + 1 < inner && open(...at(o, end + 1))) end += 1;
        if (end + 1 < inner && support(...at(o, end + 1)) && end - i + 1 <= MAX_ARCH_SPAN) {
          gaps.push([i, end]);
        }
        i = end;
      }
      gapsByRow.push(gaps);
    }

    const taken = (o: number, [a, b]: [number, number]) => {
      for (let i = a; i <= b; i += 1) if (wanted.has(at(o, i).join(','))) return true;
      return false;
    };
    const done = new Set<string>();
    for (let o = 0; o < outer; o += 1) {
      for (const gap of gapsByRow[o]) {
        const id = `${gap[0]}-${gap[1]}`;
        if (done.has(`${o}|${id}`)) continue;
        let last = o;
        while (last + 1 < outer && gapsByRow[last + 1].some(([a, b]) => `${a}-${b}` === id)) last += 1;
        for (let r = o; r <= last; r += 1) done.add(`${r}|${id}`);
        const row = o + Math.floor((last - o) / 2);
        if (taken(row, gap)) continue; // carrefour : déjà couvert dans l'autre sens
        for (let i = gap[0]; i <= gap[1]; i += 1) wanted.add(at(row, i).join(','));
      }
    }
  };
  if (grid.town) {
    for (const key of roundArches(grid.town, support, open)) wanted.add(key);
  } else {
    collect(grid.sizeZ, grid.sizeX, (z, x) => [x, z]); // portée selon X
    collect(grid.sizeX, grid.sizeZ, (x, z) => [x, z]); // portée selon Z
  }

  for (let x = 0; x < grid.sizeX; x += 1) {
    for (let z = 0; z < grid.sizeZ; z += 1) {
      const cell = grid.cells[x][ARCH_Y][z];
      const want = wanted.has(`${x},${z}`);
      if (cell.isAutoArch && !want) {
        cell.isOccupied = false;
        cell.isAutoArch = false;
        cell.type = BlockType.Empty;
      } else if (want && !cell.isOccupied) {
        cell.isOccupied = true;
        cell.isAutoArch = true;
      }
    }
  }
}

/**
 * Les mêmes arches dans une ville ronde, anneau par anneau. Le tour n'a ni
 * début ni fin : une rue en rayon (portée selon X) se cherche à partir de
 * chaque secteur, et un tronçon le long du tour (portée selon Z) commence là
 * où le secteur d'avant n'a pas le même passage — tourner la ville ne change rien.
 */
function roundArches(
  town: RoundTown,
  support: (x: number, z: number) => boolean,
  open: (x: number, z: number) => boolean,
): Set<string> {
  const wanted = new Set<string>();
  for (let first = 0; first < town.rows; first += 1) {
    const ring = town.ringAt(first);
    if (ring < 0 || town.ringAt(first - 1) === ring) continue;
    const sectors = sectorsAt(first);
    let last = first;
    while (town.ringAt(last + 1) === ring) last += 1;
    const wrap = (x: number) => town.wrap(x, first);

    // Portée selon X : `span(x, z)` cases ouvertes à partir de x, entre deux porteurs ; 0 sinon.
    const span = (x: number, z: number) => {
      if (z < first || z > last || !support(wrap(x - 1), z)) return 0;
      let n = 0;
      while (n <= MAX_ARCH_SPAN && open(wrap(x + n), z)) n += 1;
      return n >= 1 && n <= MAX_ARCH_SPAN && support(wrap(x + n), z) ? n : 0;
    };
    for (let x = 0; x < sectors; x += 1) {
      for (let z = first; z <= last; z += 1) {
        const n = span(x, z);
        if (n === 0 || span(x, z - 1) === n) continue;
        let end = z;
        while (span(x, end + 1) === n) end += 1;
        const row = z + Math.floor((end - z) / 2);
        for (let i = 0; i < n; i += 1) wanted.add(`${wrap(x + i)},${row}`);
      }
    }

    // Portée selon Z : passages ("premier rang-dernier rang") de chaque secteur.
    const gaps = Array.from({ length: sectors }, (_, x) => {
      const found = new Set<string>();
      for (let z = first + 1; z < last; z += 1) {
        if (!support(x, z - 1) || !open(x, z)) continue;
        let end = z;
        while (end + 1 <= last && open(x, end + 1)) end += 1;
        if (end < last && support(x, end + 1) && end - z + 1 <= MAX_ARCH_SPAN) found.add(`${z}-${end}`);
        z = end;
      }
      return found;
    });
    const cover = (x: number, id: string) => {
      const [from, to] = id.split('-').map(Number);
      const keys = Array.from({ length: to - from + 1 }, (_, i) => `${x},${from + i}`);
      if (!keys.some((key) => wanted.has(key))) for (const key of keys) wanted.add(key);
    };
    for (let x = 0; x < sectors; x += 1) {
      for (const id of gaps[x]) {
        if (gaps[wrap(x - 1)].has(id)) {
          // Passage qui fait tout le tour : une seule arche, au premier secteur.
          if (x === 0 && gaps.every((found) => found.has(id))) cover(0, id);
          continue;
        }
        let length = 1;
        while (gaps[wrap(x + length)].has(id)) length += 1;
        cover(wrap(x + Math.floor((length - 1) / 2)), id);
      }
    }
  }
  return wanted;
}

/**
 * Colonnes dans l'ordre où la règle des fenêtres les visite (glouton). Ville
 * ronde : chaque étage de chaque anneau part d'un secteur vide, sinon le
 * résultat dépendrait de l'endroit où le tour commence.
 */
function* recomputeOrder(grid: RuleGrid): Generator<[x: number, y: number, z: number]> {
  const { town } = grid;
  if (!town) {
    for (let x = 0; x < grid.sizeX; x += 1)
      for (let y = 0; y < grid.sizeY; y += 1) for (let z = 0; z < grid.sizeZ; z += 1) yield [x, y, z];
    return;
  }
  for (let first = 0; first < town.rows; first += 1) {
    const ring = town.ringAt(first);
    if (ring < 0 || town.ringAt(first - 1) === ring) continue;
    const sectors = sectorsAt(first);
    let depth = 1;
    while (town.ringAt(first + depth) === ring) depth += 1;
    for (let y = 0; y < grid.sizeY; y += 1) {
      let start = 0;
      for (let x = 0; x < sectors; x += 1) {
        if (Array.from({ length: depth }, (_, i) => first + i).every((z) => !grid.cells[x][y][z].isOccupied)) {
          start = x;
          break;
        }
      }
      for (let i = 0; i < sectors; i += 1)
        for (let z = first; z < first + depth; z += 1) yield [(start + i) % sectors, y, z];
    }
  }
}

/** Coiffe, enjambe puis type toute la grille : le résultat ne dépend que de la forme du village. */
export function applyVillageRules(grid: RuleGrid): void {
  // Toits → arches → toits : les caps sont à jour avant de chercher les
  // appuis, et une arche qui disparaît (passage bâti au sol) doit laisser
  // sa place au cap de la nouvelle colonne dans la même passe — sinon le
  // résultat dépendrait de l'ordre des clics. (Les arches ne s'appuient plus
  // sur les caps : il leur faut un mur au premier étage.)
  syncAutoRoofs(grid);
  syncAutoArches(grid);
  syncAutoRoofs(grid);

  const now = performance.now() / 1000;
  // Cellules déjà typées pendant cette passe (hasWindowOnSameFloor).
  const visited = new Set<GridCell>();

  for (const [x, y, z] of recomputeOrder(grid)) {
    const cell = grid.cells[x][y][z];

    if (!cell.isOccupied) {
      cell.type = BlockType.Empty;
      continue;
    }
    visited.add(cell);

    const prevType = cell.type;

    const cellAbove = neighbour(grid, x, y + 1, z);
    const cellLeft = neighbour(grid, x - 1, y, z);
    const cellRight = neighbour(grid, x + 1, y, z);
    const cellFront = neighbour(grid, x, y, z - 1);
    const cellBack = neighbour(grid, x, y, z + 1);

    const hasLeftNeighbor = cellLeft?.isOccupied ?? false;
    const hasRightNeighbor = cellRight?.isOccupied ?? false;
    const hasFrontNeighbor = cellFront?.isOccupied ?? false;
    const hasBackNeighbor = cellBack?.isOccupied ?? false;

    const horizontalNeighborCount = [hasLeftNeighbor, hasRightNeighbor, hasFrontNeighbor, hasBackNeighbor].filter(
      Boolean,
    ).length;

    const isTopMost = !cellAbove?.isOccupied;

    // Logique simplifiée pour les arches
    const isArch = isSimpleArch(grid, x, y, z, hasLeftNeighbor, hasRightNeighbor, hasFrontNeighbor, hasBackNeighbor);

    if (y === 0) {
      // Au sol : fondation ou mur avec fenêtre selon les faces exposées
      const hasExposedFace = !hasLeftNeighbor || !hasRightNeighbor || !hasFrontNeighbor || !hasBackNeighbor;
      cell.type = hasExposedFace ? BlockType.WallWithWindow : BlockType.Foundation;
    } else if (isArch) {
      cell.type = BlockType.Arch;
    } else if (isTopMost) {
      // Bloc le plus haut d'une colonne → toit
      cell.type = BlockType.Roof;
    } else if (horizontalNeighborCount < 4) {
      // NEW RULE: Only show windows on one block per floor when adjacent
      // Check if there's already a window on this floor in adjacent columns
      cell.type = hasWindowOnSameFloor(grid, x, y, z, visited) ? BlockType.Wall : BlockType.WallWithWindow;
    } else {
      // Murs pleins pour les intérieurs
      cell.type = BlockType.Wall;
    }

    // Bloc neuf ou dont la forme a changé (ex: mur devenu toit après
    // démolition du voisin) → rejoue la transition d'apparition.
    if (cell.type !== prevType) {
      cell.spawnedAt = now;
    }
  }
}

function isSimpleArch(
  grid: RuleGrid,
  x: number,
  y: number,
  z: number,
  hasLeft: boolean,
  hasRight: boolean,
  hasFront: boolean,
  hasBack: boolean,
): boolean {
  // Deux voisins opposés sur un seul axe, et rien dessous (le passage).
  // Pas d'exigence de murs au-dessus : entre deux maisons d'un étage, le
  // voisin porteur est un toit (cap auto) — l'arche s'y adosse quand même.
  const oppositePairs = (hasLeft && hasRight ? 1 : 0) + (hasFront && hasBack ? 1 : 0);

  if (oppositePairs !== 1) return false;

  const hasSupportBelow = neighbour(grid, x, y - 1, z)?.isOccupied ?? false;
  if (hasSupportBelow) return false;

  return true;
}

/**
 * Règle "une seule fenêtre par étage entre blocs adjacents", appliquée en
 * glouton dans l'ordre de parcours de `applyVillageRules` (x, puis
 * y, puis z). On ne regarde donc que les voisins (x-1) et (z-1), déjà typés
 * pendant CETTE passe : les voisins (x+1)/(z+1) portent encore le type de
 * la passe précédente, ce qui faisait dépendre les fenêtres de l'ordre des
 * clics. Ainsi le résultat ne dépend que de la forme du village. Les
 * voisins (x+1)/(z+1) feront à leur tour le test contre cette cellule.
 */
function hasWindowOnSameFloor(
  grid: RuleGrid,
  x: number,
  y: number,
  z: number,
  visited: ReadonlySet<GridCell>,
): boolean {
  const leftCell = neighbour(grid, x - 1, y, z);
  const frontCell = neighbour(grid, x, y, z - 1);
  return [leftCell, frontCell].some(
    (cell) => cell !== null && visited.has(cell) && cell.type === BlockType.WallWithWindow,
  );
}
