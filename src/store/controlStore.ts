import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export type TownShape = 'square' | 'round';

export interface GridState {
  gridSize: number;
  /** Ville carrée (grille de `gridSize`), ou ronde (`townRings` anneaux autour d'une place). Chacune garde son village. */
  townShape: TownShape;
  townRings: number;
}

export interface LightingState {
  /** Lumière du ciel (hémisphérique, voir VoxelScene) : intensité et teinte. */
  ambientIntensity: number;
  ambientColor: string;
  directionalIntensity: number;
  directionalColor: string;
  directionalPosition: [number, number, number];
  shadowMapSize: number;
  shadowRadius: number;
  shadowBias: number;
  /** 0 = fenêtres éteintes, 1 = pleinement éclairées (soirée, nuit). */
  windowGlow: number;
  /**
   * Éclairage d'appoint de jour des pièces (lumière qui entre par les
   * fenêtres) ; le soir, `windowGlow` le remplace par la lampe, plus chaude.
   */
  interiorFill: number;
}

export interface SkyFogState {
  /** Ciel : dégradé du zénith à l'horizon (voir SkyDome). */
  skyTopColor: string;
  skyHorizonColor: string;
  fogColor: string;
  fogNear: number;
  fogFar: number;
  /** Teinte de base de la prairie (voir Terrain). */
  groundColor: string;
  groundRoughness: number;
  /** Amplitude du relief du terrain sous le village (relief.ts) ; 0 = plat. */
  terrainRelief: number;
}

export interface CameraState {
  /**
   * Pierres, tuiles, pavés et meubles sont masqués quand une pierre ferait
   * moins de ce nombre de pixels de haut à l'écran (VillageMeshes).
   */
  detailMinPixels: number;
  dampingFactor: number;
  maxPolarAngle: number;
  minDistance: number;
  maxDistance: number;
}

/** Mode promenade (vue à la première personne, docs/walk.md). */
export interface WalkState {
  /** Multiplicateur de la sensibilité de la souris (1 = 0,0022 rad par pixel). */
  walkMouseSensitivity: number;
  /** Souris vers le haut = regard vers le bas. */
  walkInvertY: boolean;
  /** Champ de vision vertical en promenade (degrés). */
  walkFov: number;
}

/** `painted` : tons plats et ombres colorées (render/paint/). */
export type RenderStyle = 'realistic' | 'painted';

export interface PostFxState {
  renderStyle: RenderStyle;
  /** Eau, fumée et feuillage animés : rendu en continu, donc coupé par défaut (batterie). */
  animated: boolean;
  aoEnabled: boolean;
  aoIntensity: number;
  aoRadius: number;
  bloomEnabled: boolean;
  bloomLuminanceThreshold: number;
  bloomLuminanceSmoothing: number;
  bloomHeight: number;
  noiseOpacity: number;
  /** Exposition avant tone mapping (1 = neutre). */
  exposure: number;
  vignetteOffset: number;
  vignetteDarkness: number;
}

export interface DebugState {
  showPerfMonitor: boolean;
}

export interface UiState {
  panelVisible: boolean;
}

export interface CellMaterialsState {
  wallRoughness: number;
  wallBaseColor: string;
  roofBaseColor: string;
  /** Ardoise des toitures de tours. */
  spireColor: string;
}

export interface CellDecorationsState {
  /** Rugosité des pierres du parement (masonryParts.ts). */
  windowStoneRoughness: number;
  quoinRoughness: number;
}

export interface CellRoofState {
  ridgeY: number;
  towerR: number;
  merlonCount: number;
  merlonR: number;
  merlonH: number;
  spireH: number;
}

export interface CellShapeState {
  isolatedWallRadius: number;
  connectedWallExposedRadius: number;
}

export interface CellTransitionState {
  blockTransitionEnabled: boolean;
}

export interface ControlState
  extends
    GridState,
    LightingState,
    SkyFogState,
    CameraState,
    WalkState,
    PostFxState,
    DebugState,
    UiState,
    CellMaterialsState,
    CellDecorationsState,
    CellRoofState,
    CellShapeState,
    CellTransitionState {
  setGridSize: (gridSize: number) => void;
  togglePanel: () => void;
  resetToDefaults: () => void;
  // Les autres réglages sont écrits directement par le panneau (controls/storeFolder.ts)
  // et les ambiances (setState), sans setter dédié par domaine.
}

const DEFAULT_STATE: GridState &
  LightingState &
  SkyFogState &
  CameraState &
  WalkState &
  PostFxState &
  DebugState &
  UiState &
  CellMaterialsState &
  CellDecorationsState &
  CellRoofState &
  CellShapeState &
  CellTransitionState = {
  gridSize: 4,
  townShape: 'square',
  townRings: 2,

  ambientIntensity: 1.1,
  ambientColor: '#dfe9ff',
  directionalIntensity: 3.4,
  directionalColor: '#ffe2bd',
  directionalPosition: [16, 11, 5],
  shadowMapSize: 2048,
  shadowRadius: 4,
  shadowBias: -0.0001,
  windowGlow: 0,
  interiorFill: 0.45,

  skyTopColor: '#3f86d9',
  skyHorizonColor: '#cfe4f5',
  fogColor: '#cfe4f5',
  fogNear: 22,
  fogFar: 110,
  groundColor: '#66804a',
  groundRoughness: 0.95,
  terrainRelief: 1,

  // Nouvelle clé : `persist` la fusionne dans les défauts, elle arrive seule.
  detailMinPixels: 1,
  dampingFactor: 0.08,
  maxPolarAngle: Math.PI / 2.08,
  minDistance: 6,
  maxDistance: 36,

  // Nouvelles clés : `persist` fusionne l'état enregistré dans les défauts, elles arrivent seules.
  walkMouseSensitivity: 1,
  walkInvertY: false,
  walkFov: 70,

  // Nouvelle clé : elle arrive seule elle aussi.
  renderStyle: 'painted',
  animated: false,
  aoEnabled: true,
  aoIntensity: 4,
  aoRadius: 1,
  bloomEnabled: true,
  bloomLuminanceThreshold: 0.85,
  bloomLuminanceSmoothing: 0.9,
  bloomHeight: 300,
  noiseOpacity: 0.02,
  exposure: 1.15,
  vignetteOffset: 0.1,
  vignetteDarkness: 0.5,

  showPerfMonitor: false,

  panelVisible: true,

  wallRoughness: 0.94,
  wallBaseColor: '#f5e6d3',
  roofBaseColor: '#8e5a45',
  spireColor: '#56606c',

  windowStoneRoughness: 0.85,
  quoinRoughness: 0.9,

  ridgeY: 0.22,
  towerR: 0.5,
  merlonCount: 6,
  merlonR: 0.1,
  merlonH: 0.28,
  spireH: 1.1,

  isolatedWallRadius: 0.22,
  connectedWallExposedRadius: 0.1,

  blockTransitionEnabled: true,
};

type PersistedState = Record<string, unknown>;

/**
 * v1 → v2 (refonte ciel/éclairage) : ces défauts ont changé. `persist`
 * enregistre tout l'état, donc sans migration un utilisateur existant
 * garderait les anciennes valeurs (image délavée, sol beige). On ne remplace
 * une valeur que si elle vaut encore l'ancien défaut : un réglage
 * personnalisé est conservé.
 */
const V1_CHANGED_DEFAULTS: PersistedState = {
  ambientIntensity: 1.3,
  directionalIntensity: 1.8,
  bloomLuminanceThreshold: 0.3,
  groundColor: '#f5e6d3',
  fogColor: '#d0e5f5',
  aoIntensity: 2,
  aoRadius: 0.6,
};

/** Réglages du ciel physique (drei Sky) et du plan de sol, supprimés en v2. */
const V1_REMOVED_KEYS = [
  'backgroundColor',
  'skyDistance',
  'skySunPosition',
  'skyInclination',
  'skyAzimuth',
  'skyTurbidity',
  'skyRayleigh',
  'groundOpacity',
];

/**
 * v2 → v3 (rendu réaliste : ciel en dôme, paysage, lumière hémisphérique,
 * tone mapping AgX) : l'éclairage par défaut a été refait pour ce pipeline —
 * soleil plus bas et plus chaud, ciel plus dense, brouillard bien plus
 * lointain (le paysage doit se voir), herbe et tuiles moins saturées.
 */
const V2_CHANGED_DEFAULTS: PersistedState = {
  ambientIntensity: 0.7,
  ambientColor: '#fffaed',
  directionalIntensity: 2.4,
  directionalColor: '#fffaed',
  directionalPosition: [12, 16, 10],
  skyTopColor: '#7fb6e8',
  skyHorizonColor: '#dcebf5',
  fogColor: '#dcebf5',
  fogNear: 30,
  fogFar: 60,
  groundColor: '#a9bd84',
  roofBaseColor: '#c85a3f',
};

const sameValue = (a: unknown, b: unknown) =>
  Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((v, i) => v === b[i]) : a === b;

export function migrateControlState(persisted: unknown, version: number): PersistedState {
  const state: PersistedState = { ...(persisted as PersistedState) };
  if (version < 2) {
    const defaults = DEFAULT_STATE as unknown as PersistedState;
    for (const [key, oldDefault] of Object.entries(V1_CHANGED_DEFAULTS)) {
      if (state[key] === oldDefault) state[key] = defaults[key];
    }
    for (const key of V1_REMOVED_KEYS) delete state[key];
  }
  // v3 → v4 : les pierres apparentes semées sur les murs ont laissé place à un
  // vrai parement de pierre ; leur nombre par face n'est plus un réglage.
  if (version < 4) delete state.windowStonesPerFace;
  // v4 → v5 : nuit éclaircie (arbres et toits étaient des silhouettes noires).
  // Le panneau avait pu enregistrer 0,8999… pour 0,9.
  if (
    version < 5 &&
    state.skyTopColor === '#070b1c' &&
    state.ambientIntensity === 0.4 &&
    Math.abs(Number(state.directionalIntensity) - 0.9) < 1e-6
  ) {
    state.ambientIntensity = 1.2;
    state.directionalIntensity = 1.6;
  }
  // v5 → v6 : tuiles moins saturées.
  if (version < 6 && state.roofBaseColor === '#a65238') state.roofBaseColor = DEFAULT_STATE.roofBaseColor;
  // v6 → v7 : le style peint devient le défaut des nouveaux venus ; qui avait
  // des réglages enregistrés d'avant les styles garde l'image qu'il connaît.
  if (version < 7) state.renderStyle ??= 'realistic';
  // v7 → v8 : les jonctions de deux cases sur une façade droite restent vives, ce n'est plus un réglage.
  if (version < 8) delete state.connectedWallInteriorRadius;
  if (version < 3) {
    const defaults = DEFAULT_STATE as unknown as PersistedState;
    for (const [key, oldDefault] of Object.entries(V2_CHANGED_DEFAULTS)) {
      if (sameValue(state[key], oldDefault)) state[key] = defaults[key];
    }
  }
  return state;
}

/** Anneaux de la ville choisie ; 0 : ville carrée. */
export const chosenRings = ({ townShape, townRings }: Pick<ControlState, 'townShape' | 'townRings'>): number =>
  townShape === 'round' ? townRings : 0;

export const useControlStore = create<ControlState>()(
  persist(
    (set) => ({
      ...DEFAULT_STATE,

      setGridSize: (gridSize) => set({ gridSize }),
      togglePanel: () => set((state) => ({ panelVisible: !state.panelVisible })),
      // La forme et la taille de la ville sont conservées : les changer recrée la grille et
      // rognerait le village, ce qu'on n'attend pas d'un reset de réglages.
      resetToDefaults: () =>
        set(({ gridSize, townShape, townRings }) => ({ ...DEFAULT_STATE, gridSize, townShape, townRings })),
    }),
    {
      name: 'voxel-control-panel',
      version: 8,
      migrate: (persisted, version) => migrateControlState(persisted, version) as unknown as ControlState,
    },
  ),
);
