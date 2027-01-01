import {
  lazy,
  Suspense,
  useState,
  useEffect,
  useMemo,
  useCallback,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { VillageGrid } from './villageGrid';
import { VoxelScene } from './components/VoxelScene';

// Tweakpane (~30 kB gzip) hors du chemin critique : le panneau, replié par
// défaut, arrive juste après le premier rendu de la scène.
const TweakpanePanel = lazy(() =>
  import('./components/TweakpanePanel').then((module) => ({ default: module.TweakpanePanel })),
);
import { Toolbar } from './components/Toolbar';
import { HintCard } from './components/HintCard';
import { WalkOverlay } from './components/WalkOverlay';
import { chosenRings, useControlStore } from './store/controlStore';
import { useGridControllerStore } from './store/gridControllerStore';
import { useUiStore } from './store/uiStore';
import { loadVillage, saveVillage, villageOf, type SavedVillage } from './store/villageStorage';
import { GRID_HEIGHT } from './config/gridConfig';
import { sceneBridge } from './api/sceneBridge';
import { moveCursor, moveTownCursor } from './components/keyboardCursor';

/** Ne pas détourner Ctrl+Z/Y quand l'utilisateur tape dans un champ (ex: couleur hex du panneau). */
const isEditableTarget = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/** Décalage qui garde le village centré quand la grille passe de `from` à `to` cases de côté. */
const centeringOffset = (from: number, to: number) => Math.floor((to - from) / 2);

/** Nouvelle grille de côté `size` (ou de `rings` anneaux : le centre ne bouge pas) contenant les blocs de `village`, recentrés (ceux qui débordent sont ignorés). */
function gridFromVillage(village: SavedVillage, size: number, rings: number): VillageGrid {
  const next = emptyGrid(size, rings);
  const offset = rings > 0 ? 0 : centeringOffset(village.gridSize, size);
  next.importBlocks(village.blocks, offset, offset);
  if (village.terrain) next.setTerrain(village.terrain, offset, offset);
  return next;
}

const emptyGrid = (size: number, rings: number) =>
  rings > 0 ? VillageGrid.round(rings, GRID_HEIGHT) : new VillageGrid(size, GRID_HEIGHT, size);

/** La grille de départ d'une forme de ville : son village sauvegardé, sinon un village généré. */
function startingGrid(saved: SavedVillage | null, size: number, rings: number): VillageGrid {
  if (saved) return gridFromVillage(saved, size, rings);
  const initial = emptyGrid(size, rings);
  initial.generateTerrain(size);
  return initial;
}

/** `village` n'a pas la taille de la grille affichée (des blocs peuvent en dépasser). */
const isResized = (village: SavedVillage, size: number, rings: number) =>
  rings > 0 ? village.rings !== rings : village.gridSize !== size;

export function App() {
  const [renderTick, setRenderTick] = useState(0);
  const [previewCell, setPreviewCell] = useState<{ x: number; z: number } | null>(null);
  const gridSize = useControlStore((state) => state.gridSize);
  const rings = useControlStore(chosenRings);

  // Grille initiale restaurée depuis la sauvegarde locale ; au tout premier
  // lancement (aucune sauvegarde, même vide), un petit village généré pour ne
  // pas accueillir l'utilisateur sur une grille vide.
  const [saved] = useState(() => loadVillage(rings > 0));
  const [grid, setGrid] = useState(() => startingGrid(saved, gridSize, rings));

  // Village tel qu'il était avant une série de redimensionnements : chaque
  // nouvelle taille repart de lui, pas de la grille précédente. Glisser le
  // slider de 12 à 4 puis revenir à 12 rend donc tous les blocs, au lieu de
  // rogner un peu plus à chaque cran. Oublié à la première vraie modification. C'est lui qu'on sauvegarde
  // en attendant : sa taille diffère alors de `gridSize`, et un rechargement
  // retrouve les blocs hors de la grille au lieu de les perdre.
  const [resizeSource, setResizeSource] = useState<SavedVillage | null>(() =>
    saved && isResized(saved, gridSize, rings) ? saved : null,
  );

  // Changement de taille : on recrée la grille en y recopiant les blocs,
  // recentrés. Fait pendant le rendu ("ajuster l'état quand une prop
  // change") plutôt que dans un effet : React relance aussitôt le rendu avec
  // la nouvelle grille, sans jamais afficher une frame où `gridSize` et la
  // grille divergent.
  if (grid.rings > 0 !== rings > 0) {
    // Autre forme de ville : celle qu'on quitte est déjà sauvegardée, on reprend l'autre où on l'avait laissée.
    const other = loadVillage(rings > 0);
    setResizeSource(other && isResized(other, gridSize, rings) ? other : null);
    setGrid(startingGrid(other, gridSize, rings));
    setPreviewCell(null);
  } else if (grid.rings !== rings || (rings === 0 && grid.width !== gridSize)) {
    const source = resizeSource ?? villageOf(grid);
    setResizeSource(source);
    setGrid(gridFromVillage(source, gridSize, rings));
    setPreviewCell(null);
  }

  // Prévient quand la nouvelle taille laisse des blocs hors de la grille.
  useEffect(() => {
    if (!resizeSource) return;
    const hidden = resizeSource.blocks.length - grid.exportBlocks().length;
    if (hidden > 0) {
      useUiStore
        .getState()
        .showToast(`${hidden} block${hidden > 1 ? 's' : ''} outside the grid — enlarge it to bring them back`);
    }
  }, [grid, resizeSource]);

  const refreshScene = useCallback(() => {
    setRenderTick((tick) => tick + 1);
    setResizeSource(null);
  }, []);

  // Sauvegarde après chaque mutation de la grille.
  useEffect(() => {
    saveVillage(resizeSource ?? villageOf(grid));
  }, [grid, renderTick, resizeSource]);

  // Bridge the imperative grid instance + refresh callback to the Tweakpane Actions module.
  useEffect(() => {
    useGridControllerStore.getState().setGrid(grid);
    useGridControllerStore.getState().setOnMutate(refreshScene);
  }, [grid, refreshScene]);

  // Raccourcis globaux : B / D / R / L (outils), F (promenade), Ctrl+O (panneau),
  // Ctrl+Z (annuler), Ctrl+Y / Ctrl+Shift+Z (rétablir). Jamais pendant la saisie
  // dans un champ, ni avec Alt (AltGr compris). En promenade, les lettres déplacent le promeneur (WASD / ZQSD,
  // WalkControls) : seul F reste un raccourci.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isEditableTarget(event.target) || event.altKey) return;
      const key = event.key.toLowerCase();

      if (!event.ctrlKey && !event.metaKey) {
        const ui = useUiStore.getState();
        if (key === 'f') ui.setViewMode(ui.viewMode === 'walk' ? 'orbit' : 'walk');
        if (ui.viewMode === 'walk') return;
        if (key === 'b') useUiStore.getState().setToolMode('build');
        else if (key === 'd') useUiStore.getState().setToolMode('demolish');
        else if (key === 'r') useUiStore.getState().setToolMode('raise');
        else if (key === 'l') useUiStore.getState().setToolMode('lower');
        return;
      }

      if (event.ctrlKey && key === 'o') {
        event.preventDefault();
        useControlStore.getState().togglePanel();
        return;
      }

      const controller = useGridControllerStore.getState();
      if (key === 'z' && !event.shiftKey) {
        event.preventDefault();
        controller.undo();
      } else if (key === 'y' || (key === 'z' && event.shiftKey)) {
        event.preventDefault();
        controller.redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleAddBlock = (x: number, y: number, z: number) => {
    grid.addBlock(x, y, z);
    useGridControllerStore.getState().commit();
  };

  const handleRemoveColumn = (x: number, z: number) => {
    // Colonne vide ou hors grille : rien à reconstruire.
    if (grid.removeTopBlockInColumn(x, z) === null) return;
    useGridControllerStore.getState().commit();
  };

  const handleSculpt = (x: number, z: number, delta: number) => {
    useGridControllerStore.getState().sculpt(x, z, delta);
  };

  // Vue 3D au clavier : flèches pour viser une case, Entrée / Espace pour
  // l'outil actif, Suppr pour démolir. Chaque effet est annoncé aux lecteurs d'écran.
  const [announcement, setAnnouncement] = useState('');
  const handleCanvasKeyDown = (event: ReactKeyboardEvent) => {
    const { viewMode, toolMode } = useUiStore.getState();
    if (viewMode === 'walk' || event.ctrlKey || event.metaKey || event.altKey) return;
    const { town } = grid;
    const middle = town ? 0 : Math.floor(gridSize / 2);
    const cell = previewCell ?? { x: middle, z: middle };
    const camera = sceneBridge.getCamera?.();
    const moved = !camera
      ? null
      : town
        ? moveTownCursor(event.key, cell, town, camera)
        : moveCursor(event.key, cell, gridSize, camera);
    const demolish = event.key === 'Delete' || event.key === 'Backspace';
    const act = event.key === 'Enter' || event.key === ' ';
    if (!moved && !demolish && !act) return;
    event.preventDefault();
    // Première flèche : montre le curseur au centre, sans le déplacer.
    const next = moved && previewCell ? moved : cell;
    setPreviewCell(next);
    if (!moved && !event.repeat) {
      if (demolish || toolMode === 'demolish') handleRemoveColumn(next.x, next.z);
      else if (toolMode === 'build') {
        const y = grid.getNextPlacementY(next.x, next.z, 0);
        if (y !== null) handleAddBlock(next.x, y, next.z);
      } else handleSculpt(next.x, next.z, toolMode === 'raise' ? 1 : -1);
    }
    const height = (grid.getTopRealOccupiedY(next.x, next.z) ?? -1) + 1;
    setAnnouncement(`Column ${next.x + 1}, ${next.z + 1}: ${height} block${height === 1 ? '' : 's'}`);
  };

  // ⚡ Références stables : le merge statique (VillageMeshes) ne doit être
  // reconstruit que lorsque la grille change réellement (renderTick), pas à
  // chaque re-render de App (ex: survol souris → previewCell).
  // `renderTick` n'est pas lu dans le calcul : c'est justement le signal
  // "la grille (objet mutable) a changé" qui doit invalider ce memo.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const cells = useMemo(() => grid.getOccupiedCells(), [grid, renderTick]);
  // Forme du terrain : valeur immuable de la grille, le même objet tant qu'elle ne change pas.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const terrain = useMemo(() => grid.terrain, [grid, renderTick]);
  const toWorldPosition = useCallback((x: number, y: number, z: number) => grid.toWorldPosition(x, y, z), [grid]);

  return (
    <main className="app-shell">
      <h1 className="visually-hidden">VillageCraft</h1>
      <div className="visually-hidden" role="status">
        {announcement}
      </div>
      <div
        className="canvas-frame"
        role="application"
        aria-label="Village. Arrow keys: choose a column. Enter: use the current tool. Delete: demolish."
        tabIndex={0}
        onKeyDown={handleCanvasKeyDown}
      >
        <VoxelScene
          cells={cells}
          gridWidth={grid.extent}
          gridDepth={grid.extent}
          rings={grid.rings}
          selectedHeight={0}
          onAddBlock={handleAddBlock}
          onRemoveColumn={handleRemoveColumn}
          onSculpt={handleSculpt}
          terrain={terrain}
          onPreviewMove={(x, z) => {
            const inside = grid.hasColumn(x, z);
            // Même case : même objet, donc ni rendu React ni nouvelle image à chaque mouvement de souris.
            setPreviewCell((cell) => (!inside ? null : cell?.x === x && cell.z === z ? cell : { x, z }));
          }}
          onPreviewLeave={() => setPreviewCell(null)}
          previewCell={previewCell}
          toWorldPosition={toWorldPosition}
          getNextPlacementY={(x, z, minimumY) => grid.getNextPlacementY(x, z, minimumY)}
          getRemovalY={(x, z) => grid.getTopOccupiedY(x, z)}
        />
      </div>
      <HintCard />
      <WalkOverlay />
      <Toolbar />
      <Suspense fallback={null}>
        <TweakpanePanel />
      </Suspense>
    </main>
  );
}
