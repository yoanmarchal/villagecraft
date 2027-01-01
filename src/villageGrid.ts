import { BlockType, type CellCoordinate, type GridCell } from './types';
import { roundTown, type RoundTown } from './town';
import { riverCells, riverFor } from './render/river';
import {
  DEFAULT_TERRAIN,
  sculptTerrain,
  shiftTerrain,
  terrainSeed,
  withRiver,
  type TerrainShape,
} from './terrainShape';
import { generateBlocks } from './villageGeneration';
import { applyVillageRules } from './villageRules';

export class VillageGrid {
  /** Ville ronde (town.ts), ou null : ville carrée. */
  public readonly town: RoundTown | null = null;
  private readonly sizeX: number;
  private readonly sizeY: number;
  private readonly sizeZ: number;
  private readonly grid: GridCell[][][];
  private nextPlacementOrder: number = 0;
  private terrainShape: TerrainShape = DEFAULT_TERRAIN;

  /** `rings` : ville ronde de ce nombre d'anneaux (`sizeX` × `sizeZ` : voir `VillageGrid.round`). */
  constructor(sizeX: number, sizeY: number, sizeZ: number, rings = 0) {
    this.town = roundTown(rings);
    this.sizeX = sizeX;
    this.sizeY = sizeY;
    this.sizeZ = sizeZ;
    this.grid = this.createEmptyGrid();
  }

  /** Ville ronde vide de `rings` anneaux. */
  public static round(rings: number, sizeY: number): VillageGrid {
    const town = roundTown(rings);
    if (!town) throw new Error(`VillageGrid: no round town of ${rings} ring(s)`);
    return new VillageGrid(town.width, sizeY, town.rows, rings);
  }

  /** Nombre d'anneaux, 0 pour une ville carrée. */
  public get rings(): number {
    return this.town?.rings ?? 0;
  }

  /** Taille de la ville dans le monde : côté, ou diamètre. */
  public get extent(): number {
    return this.town?.extent ?? Math.max(this.sizeX, this.sizeZ);
  }

  /** La colonne (x, z) existe et se bâtit. */
  public hasColumn(x: number, z: number): boolean {
    return this.isValidCoordinate(x, 0, z);
  }

  /** Colonne voisine, ou null au bord ; dans une ville ronde, le tour se referme. */
  public neighbourColumn(x: number, z: number, dx: number, dz: number): { x: number; z: number } | null {
    const next = { x: this.town ? this.town.wrap(x + dx, z + dz) : x + dx, z: z + dz };
    return this.hasColumn(next.x, next.z) ? next : null;
  }

  public addBlock(x: number, y: number, z: number): void {
    if (!this.isValidCoordinate(x, y, z)) {
      return;
    }

    const cell = this.grid[x][y][z];
    this.occupy(cell);
    this.recomputeProceduralLogic();
  }

  public addBlockInColumn(x: number, z: number, minimumY = 0): number | null {
    if (!this.isValidCoordinate(x, minimumY, z)) {
      return null;
    }

    let targetY = minimumY;

    for (let y = minimumY; y < this.sizeY; y += 1) {
      if (!this.grid[x][y][z].isOccupied) {
        targetY = y;
        break;
      }

      targetY = y + 1;
    }

    if (!this.isValidCoordinate(x, targetY, z)) {
      return null;
    }

    const cell = this.grid[x][targetY][z];
    this.occupy(cell);
    this.recomputeProceduralLogic();
    return targetY;
  }

  public removeBlock(x: number, y: number, z: number): void {
    if (!this.isValidCoordinate(x, y, z)) {
      return;
    }

    this.grid[x][y][z].isOccupied = false;
    this.grid[x][y][z].type = BlockType.Empty;
    this.grid[x][y][z].placementOrder = -1;
    this.grid[x][y][z].isAutoRoof = false;
    this.grid[x][y][z].isAutoArch = false;
    this.recomputeProceduralLogic();
  }

  /**
   * Retire le bloc réel visible en haut de la colonne (jamais un cap de toit
   * auto-généré — il disparaît de lui-même au recalcul si plus rien ne le
   * justifie).
   *
   * Cas piégeux : si la colonne n'a que 2 étages réels, retirer le sommet la
   * laisse à 1 seul étage réel — ce qui fait *immédiatement* regénérer un cap
   * auto au même Y (règle "une colonne à 1 étage est toujours coiffée",
   * voir syncAutoRoofs, villageRules.ts). Le rendu est alors pixel-identique à avant le
   * retrait (les deux se dessinent en toit), donc le clic paraît n'avoir
   * rien fait — et il fallait auparavant re-cliquer pour voir un changement.
   * On détecte ce cas et on continue le retrait jusqu'à un changement
   * visible (ou colonne vide), pour qu'un clic = un changement visible, toujours.
   */
  public removeTopBlockInColumn(x: number, z: number): number | null {
    const firstY = this.getTopRealOccupiedY(x, z);
    if (firstY === null) {
      return null;
    }

    let y: number | null = firstY;
    while (y !== null) {
      this.removeBlock(x, y, z);
      if (!this.grid[x][y][z].isAutoRoof) {
        break;
      }
      y = this.getTopRealOccupiedY(x, z);
    }

    return firstY;
  }

  /**
   * Topmost occupied cell in the column, auto-roof cap included — used to
   * decide where the next real block goes: it always builds strictly above
   * whatever is currently there, cap or not, so adding a block on a capped
   * single-story column visibly grows it (the old cap gets promoted to a
   * real wall by `syncAutoRoofs` once something real sits above it).
   */
  public getTopOccupiedY(x: number, z: number): number | null {
    if (!this.isValidCoordinate(x, 0, z)) {
      return null;
    }

    for (let y = this.sizeY - 1; y >= 0; y -= 1) {
      const cell = this.grid[x][y][z];
      if (cell.isOccupied && !cell.isAutoArch) {
        return y;
      }
    }

    return null;
  }

  /**
   * Topmost *real* (user-placed) cell in the column, ignoring any
   * auto-generated roof cap — used for removal, so "remove the top block"
   * always demolishes an actual wall instead of fighting the self-healing
   * cap (which would just regrow on the next recompute).
   */
  public getTopRealOccupiedY(x: number, z: number): number | null {
    if (!this.isValidCoordinate(x, 0, z)) {
      return null;
    }

    for (let y = this.sizeY - 1; y >= 0; y -= 1) {
      const cell = this.grid[x][y][z];
      if (cell.isOccupied && !cell.isAutoRoof && !cell.isAutoArch) {
        return y;
      }
    }

    return null;
  }

  public getNextPlacementY(x: number, z: number, minimumY = 0): number | null {
    if (!this.isValidCoordinate(x, minimumY, z)) {
      return null;
    }

    const topY = this.getTopOccupiedY(x, z);
    const targetY = topY === null ? minimumY : topY + 1;

    if (!this.isValidCoordinate(x, targetY, z)) {
      return null;
    }

    return targetY;
  }

  public clear(): void {
    this.nextPlacementOrder = 0;
    for (let x = 0; x < this.sizeX; x += 1) {
      for (let y = 0; y < this.sizeY; y += 1) {
        for (let z = 0; z < this.sizeZ; z += 1) {
          this.grid[x][y][z].isOccupied = false;
          this.grid[x][y][z].type = BlockType.Empty;
          this.grid[x][y][z].placementOrder = -1;
          this.grid[x][y][z].isAutoRoof = false;
          this.grid[x][y][z].isAutoArch = false;
        }
      }
    }
  }

  /**
   * Génère un village procédural sur les `gridSize` × `gridSize` premières
   * cases. Un bruit de valeur lissé décide de l'occupation et de la hauteur,
   * ce qui forme des îlots de bâtiments plutôt qu'un semis aléatoire ; sur
   * les grandes grilles, quelques rangées vides font office de rues. Même
   * graine → même village.
   */
  public generateTerrain(gridSize: number = this.sizeX, seed: number = Math.floor(Math.random() * 2 ** 32)): void {
    this.clear();
    // Nouveau village, nouveau terrain : d'autres vallons, sans le modelage du précédent.
    // La rivière, elle, est un choix : elle reste, dans un autre lit.
    this.terrainShape = withRiver({ seed: terrainSeed(seed), sculpt: [] }, this.terrainShape.river === true);
    this.importBlocks(generateBlocks(this, gridSize, seed));
  }

  /**
   * Forme du terrain sous le village (terrainShape.ts) : valeur immuable,
   * remplacée à chaque modification — même objet tant que rien ne change.
   */
  public get terrain(): TerrainShape {
    return this.terrainShape;
  }

  /** Remplace la forme du terrain (restauration, annuler/rétablir) ; `offset` : décalage du modelage, comme `importBlocks`. */
  public setTerrain(terrain: TerrainShape, offsetX = 0, offsetZ = 0): void {
    this.terrainShape =
      offsetX === 0 && offsetZ === 0
        ? terrain
        : shiftTerrain(terrain, offsetX, offsetZ, Math.min(this.sizeX, this.sizeZ));
    // Ville ronde rétrécie : le modelage hors des anneaux est omis.
    if (this.town) {
      const { sculpt } = this.terrainShape;
      const kept = sculpt.filter(([x, z]) => this.hasColumn(x, z));
      if (kept.length < sculpt.length) this.terrainShape = { ...this.terrainShape, sculpt: kept };
    }
  }

  /** Cases ("x,z") prises par la rivière et ses berges ; vide sans rivière. */
  public get riverCells(): ReadonlySet<string> {
    return riverCells(riverFor(this.extent, this.terrainShape, this.town), this.sizeX, this.sizeZ, this.town);
  }

  /** Ajoute ou retire la rivière ; son lit emporte ce qui y était bâti. */
  public setRiver(river: boolean): void {
    this.terrainShape = withRiver(this.terrainShape, river);
    const wet = this.riverCells;
    this.replaceBlocks(this.exportBlocks().filter(([x, , z]) => !wet.has(`${x},${z}`)));
  }

  /** Relève (`delta` > 0) ou creuse (`delta` < 0) le terrain à la case (x, z). Rend false si rien ne change. */
  public sculptTerrain(x: number, z: number, delta: number): boolean {
    if (!this.isValidCoordinate(x, 0, z)) return false;
    const next = sculptTerrain(this.terrainShape, x, z, delta);
    if (next === this.terrainShape) return false;
    this.terrainShape = next;
    return true;
  }

  public get width(): number {
    return this.sizeX;
  }

  public get height(): number {
    return this.sizeY;
  }

  public get depth(): number {
    return this.sizeZ;
  }

  /**
   * Blocs réels (hors caps de toit auto) dans leur ordre de pose — de quoi
   * reconstruire la grille à l'identique via `importBlocks` (sauvegarde,
   * redimensionnement).
   */
  public exportBlocks(): Array<[number, number, number]> {
    return this.getOccupiedCells()
      .filter((cell) => !cell.isAutoRoof && !cell.isAutoArch)
      .sort((a, b) => a.placementOrder - b.placementOrder)
      .map((cell) => [cell.x, cell.y, cell.z]);
  }

  /**
   * Pose une liste de blocs (dans l'ordre donné) décalés de (offsetX, offsetZ),
   * en ignorant ceux hors grille, puis ne recalcule qu'une seule fois.
   */
  public importBlocks(blocks: ReadonlyArray<readonly [number, number, number]>, offsetX = 0, offsetZ = 0): void {
    for (const [bx, y, bz] of blocks) {
      const x = bx + offsetX;
      const z = bz + offsetZ;
      if (!this.isValidCoordinate(x, y, z)) {
        continue;
      }
      this.occupy(this.grid[x][y][z]);
    }
    this.recomputeProceduralLogic();
  }

  /**
   * Remplace tout le contenu par `blocks` (annuler/rétablir). Contrairement à
   * `clear()` + `importBlocks()`, les types des cellules sont conservés
   * jusqu'au recalcul : seules les cellules qui changent réellement rejouent
   * leur animation d'apparition.
   */
  public replaceBlocks(blocks: ReadonlyArray<readonly [number, number, number]>): void {
    this.nextPlacementOrder = 0;
    for (let x = 0; x < this.sizeX; x += 1) {
      for (let y = 0; y < this.sizeY; y += 1) {
        for (let z = 0; z < this.sizeZ; z += 1) {
          const cell = this.grid[x][y][z];
          cell.isOccupied = false;
          cell.isAutoRoof = false;
          cell.isAutoArch = false;
          cell.placementOrder = -1;
        }
      }
    }
    this.importBlocks(blocks);
  }

  public getGrid(): GridCell[][][] {
    return this.grid;
  }

  public getCell({ x, y, z }: CellCoordinate): GridCell | null {
    if (!this.isValidCoordinate(x, y, z)) {
      return null;
    }

    return this.grid[x][y][z];
  }

  public getOccupiedCells(): GridCell[] {
    const cells: GridCell[] = [];

    for (let x = 0; x < this.sizeX; x += 1) {
      for (let y = 0; y < this.sizeY; y += 1) {
        for (let z = 0; z < this.sizeZ; z += 1) {
          const cell = this.grid[x][y][z];
          if (cell.isOccupied) {
            cells.push(cell);
          }
        }
      }
    }

    return cells;
  }

  public toWorldPosition(x: number, y: number, z: number): [number, number, number] {
    if (this.town) {
      const [wx, wz] = this.town.point(x, z);
      return [wx, y + 0.5, wz];
    }
    return [x - this.sizeX / 2 + 0.5, y + 0.5, z - this.sizeZ / 2 + 0.5];
  }

  public fromWorldPosition(worldX: number, worldZ: number): { x: number; z: number } {
    if (this.town) return this.town.cellAt(worldX, worldZ);
    return {
      x: Math.floor(worldX + this.sizeX / 2),
      z: Math.floor(worldZ + this.sizeZ / 2),
    };
  }

  /**
   * Marque la cellule comme bloc réel posé par l'utilisateur. Un cap de toit
   * auto à cet endroit est "réclamé" : il devient un vrai bloc (sinon il
   * resterait exclu de la sauvegarde et ignoré par la démolition).
   */
  private occupy(cell: GridCell): void {
    if (cell.isOccupied && !cell.isAutoRoof && !cell.isAutoArch) {
      return;
    }
    cell.isOccupied = true;
    cell.isAutoRoof = false;
    cell.isAutoArch = false;
    cell.placementOrder = this.takePlacementOrder();
  }

  private takePlacementOrder(): number {
    const order = this.nextPlacementOrder;
    this.nextPlacementOrder += 1;
    return order;
  }

  /** À rappeler après toute modification de la grille (règles : villageRules.ts). */
  private recomputeProceduralLogic(): void {
    applyVillageRules({
      town: this.town,
      sizeX: this.sizeX,
      sizeY: this.sizeY,
      sizeZ: this.sizeZ,
      cells: this.grid,
      cellAt: (x, y, z) => this.getCell({ x, y, z }),
      takePlacementOrder: () => this.takePlacementOrder(),
    });
  }

  private createEmptyGrid(): GridCell[][][] {
    const grid: GridCell[][][] = [];

    for (let x = 0; x < this.sizeX; x += 1) {
      grid[x] = [];
      for (let y = 0; y < this.sizeY; y += 1) {
        grid[x][y] = [];
        for (let z = 0; z < this.sizeZ; z += 1) {
          grid[x][y][z] = { x, y, z, isOccupied: false, type: BlockType.Empty, placementOrder: -1 };
        }
      }
    }

    return grid;
  }

  private isValidCoordinate(x: number, y: number, z: number): boolean {
    return (
      x >= 0 &&
      x < this.sizeX &&
      y >= 0 &&
      y < this.sizeY &&
      z >= 0 &&
      z < this.sizeZ &&
      (!this.town || this.town.isLot(x, z))
    );
  }
}

// La grille vit dans un useState d'App : un remplacement à chaud garderait
// l'instance existante, donc l'ancien code des règles (arches, toits…).
// Toute modification de ce module, des règles ou de la génération recharge donc la page.
import.meta.hot?.accept(() => window.location.reload());
