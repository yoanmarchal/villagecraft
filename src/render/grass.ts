/**
 * L'herbe autour du village : son usure et ses touffes. Pur et déterministe.
 *
 * Toute case vide de la grille est pavée : l'herbe commence au bord de la
 * grille. On y passe et on y piétine — terre battue au pied des murs, sentier
 * au débouché de chaque rue. Une carte d'un texel par case le dit au shader
 * (`GRASS_ALBEDO`), qui en brouille le bord avec son bruit.
 */

import type { RoundTown } from '../town';
import { createValueNoise } from '../utils/noise';
import { hash3 } from '../utils/noise';
import { groundHeight } from './landscape';
import type { Relief } from './relief';
import { RIVER_GLSL, riverCells, WATER_LEVEL, WATER_MARGIN, waterLevelAt } from './river';
import { meters } from '../config/scale';
import { MEADOW_ALBEDO } from './paint/meadowGlsl';

/** Cases d'herbe couvertes par la carte autour de la grille. */
export const WEAR_MARGIN = 6;
/** Usure au bord de la grille (contre un mur, contre une cour), et au départ d'un sentier. */
const WEAR_EDGE = 0.5;
const WEAR_PATH = 0.95;
/** Longueur d'un sentier (cases) avant que l'herbe ne se referme. */
const PATH_LENGTH = 5;

export interface WearMap {
  /** Usure 0 – 255, ligne par ligne (z puis x), marge comprise. */
  data: Uint8Array<ArrayBuffer>;
  width: number;
  depth: number;
}

/** `builtAt` : la case (de la grille) porte un bâtiment au sol ; `wet` : cases de la rivière, dont l'herbe reste haute. */
export function wearMap(
  builtAt: (x: number, z: number) => boolean,
  gridWidth: number,
  gridDepth: number,
  wet: ReadonlySet<string> = new Set(),
): WearMap {
  const width = gridWidth + 2 * WEAR_MARGIN;
  const depth = gridDepth + 2 * WEAR_MARGIN;
  const data = new Uint8Array(width * depth);
  const raise = (x: number, z: number, wear: number) => {
    const i = (z + WEAR_MARGIN) * width + x + WEAR_MARGIN;
    data[i] = Math.max(data[i], Math.round(255 * wear));
  };
  for (let z = -1; z <= gridDepth; z += 1) for (let x = -1; x <= gridWidth; x += 1) raise(x, z, WEAR_EDGE);

  // Débouché d'une rue : case de bord vide, serrée contre un bâtiment du même bord.
  const exits = (length: number, at: (i: number) => boolean, path: (i: number, step: number, wear: number) => void) => {
    for (let i = 0; i < length; i += 1) {
      if (at(i) || !((i > 0 && at(i - 1)) || (i < length - 1 && at(i + 1)))) continue;
      for (let step = 0; step <= PATH_LENGTH; step += 1) path(i, step, WEAR_PATH * (1 - step / (PATH_LENGTH + 1)));
    }
  };
  const lastX = gridWidth - 1;
  const lastZ = gridDepth - 1;
  exits(
    gridWidth,
    (x) => builtAt(x, 0),
    (x, step, wear) => raise(x, -step, wear),
  );
  exits(
    gridWidth,
    (x) => builtAt(x, lastZ),
    (x, step, wear) => raise(x, lastZ + step, wear),
  );
  exits(
    gridDepth,
    (z) => builtAt(0, z),
    (z, step, wear) => raise(-step, z, wear),
  );
  exits(
    gridDepth,
    (z) => builtAt(lastX, z),
    (z, step, wear) => raise(lastX + step, z, wear),
  );
  for (const key of wet) {
    const [x, z] = key.split(',').map(Number);
    data[(z + WEAR_MARGIN) * width + x + WEAR_MARGIN] = 0;
  }
  return { data, width, depth };
}

/** La même carte autour d'une ville ronde : une couronne usée, et un sentier au bout de chaque rue en rayon. */
export function roundWearMap(
  builtAt: (x: number, z: number) => boolean,
  town: RoundTown,
  wet: ReadonlySet<string> = new Set(),
): WearMap {
  const width = town.extent + 2 * WEAR_MARGIN;
  const data = new Uint8Array(width * width);
  const texel = (x: number, z: number) => Math.floor(z + width / 2) * width + Math.floor(x + width / 2);
  const raise = (i: number, wear: number) => (data[i] = Math.max(data[i], Math.round(255 * wear)));
  for (let j = 0; j < width; j += 1)
    for (let i = 0; i < width; i += 1)
      if (Math.hypot(i + 0.5 - width / 2, j + 0.5 - width / 2) < town.radius + 1) raise(j * width + i, WEAR_EDGE);
  const last = town.rows - 1;
  for (const [x, z] of town.columns()) {
    if (z !== last || builtAt(x, z) || ![-1, 1].some((dx) => builtAt(town.wrap(x + dx, z), z))) continue;
    for (let step = 0; step <= PATH_LENGTH; step += 0.5)
      raise(texel(...town.point(x, z, 0, step)), WEAR_PATH * (1 - step / (PATH_LENGTH + 1)));
  }
  for (const key of wet) {
    const [x, z] = key.split(',').map(Number);
    data[texel(...town.point(x, z))] = 0;
  }
  return { data, width, depth: width };
}

/** Une touffe : pied (monde), échelle et orientation. */
export interface Tuft {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotation: number;
}

/** Largeur (monde) de la couronne de touffes autour de la grille. */
const TUFT_RING = 6;
/** Pas du semis : une touffe candidate par maille. */
const TUFT_SPACING = 0.3;
/** Les touffes poussent par plaques : semées au hasard, elles se lisaient comme des points. */
const clumpNoise = createValueNoise(52361);

export function scatterTufts(
  gridWidth: number,
  gridDepth: number,
  flatRadius: number,
  relief: Relief,
  town: RoundTown | null = null,
): Tuft[] {
  const tufts: Tuft[] = [];
  const halfX = gridWidth / 2;
  const halfZ = gridDepth / 2;
  const { river } = relief;
  const wet = riverCells(river, gridWidth, gridDepth, town);
  const cellAt = (x: number, z: number) =>
    town ? town.cellAt(x, z) : { x: Math.floor(x + halfX), z: Math.floor(z + halfZ) };
  const nx = Math.ceil((halfX + TUFT_RING) / TUFT_SPACING);
  const nz = Math.ceil((halfZ + TUFT_RING) / TUFT_SPACING);
  for (let iz = -nz; iz <= nz; iz += 1) {
    for (let ix = -nx; ix <= nx; ix += 1) {
      const x = (ix + hash3(ix, iz, 21) - 0.5) * TUFT_SPACING;
      const z = (iz + hash3(ix, iz, 22) - 0.5) * TUFT_SPACING;
      const edge = town ? Math.hypot(x, z) - town.radius : Math.max(Math.abs(x) - halfX, Math.abs(z) - halfZ);
      if (edge > TUFT_RING) continue;
      // Dans la grille, l'herbe ne pousse que sur les berges.
      if (edge < 0.06) {
        const cell = cellAt(x, z);
        if (!wet.has(`${cell.x},${cell.z}`)) continue;
      }
      // Plus clairsemées en s'éloignant : la couronne n'a pas de bord visible.
      const clump = Math.max(0, clumpNoise(x * 0.9, z * 0.9) - 0.42) * 3.5;
      if (hash3(ix, iz, 23) > clump * (1 - Math.max(0, edge) / TUFT_RING)) continue;
      const y = groundHeight(x, z, flatRadius, relief);
      if (y < waterLevelAt(river, x, z) + 0.06) continue;
      const scale = 0.5 + 0.35 * Math.min(1, clump) + 0.45 * hash3(ix, iz, 24);
      tufts.push({ x, y, z, scale, rotation: hash3(ix, iz, 25) * Math.PI * 2 });
    }
  }
  return tufts;
}

/** Distance caméra où les touffes commencent à rentrer dans le sol, puis où il n'en reste rien. */
export const TUFT_FADE = [8, 13] as const;

/** Une touffe peut-elle encore se voir d'ici ? Sinon le mesh entier n'est pas dessiné. */
export function tuftsInSight(x: number, y: number, z: number, gridWidth: number, gridDepth: number): boolean {
  const dx = Math.max(0, Math.abs(x) - gridWidth / 2 - TUFT_RING);
  const dz = Math.max(0, Math.abs(z) - gridDepth / 2 - TUFT_RING);
  // Sol modelé au plus haut (SCULPT_MAX_STEPS) compris.
  return Math.hypot(dx, Math.max(0, y - 4), dz) < TUFT_FADE[1];
}

/** Hauteur d'une touffe à l'échelle 1. */
export const TUFT_HEIGHT = meters(0.38);

/** Lecture de la carte d'usure (déclarations communes aux deux étages du shader). */
export const WEAR_GLSL = `
  uniform sampler2D uWear;
  // Taille de la carte (cases), centrée sur le village.
  uniform vec2 uWearSize;
  ${RIVER_GLSL}
  float vcWear(vec2 p) {
    return textureLod(uWear, p / uWearSize + 0.5, 0.0).r;
  }
  // Terre mouillée au ras de l'eau, limon dessous ; ragged déchire le bord.
  vec3 vcShore(vec3 color, vec3 p, float ragged) {
    #ifdef VC_RIVER
    float above = p.y - (${WATER_LEVEL.toFixed(3)});
    // Les autres creux du terrain restent en herbe.
    float mud = step(vcRiverDistance(p.xz), uRiver.x + ${WATER_MARGIN.toFixed(3)});
    mud *= 1.0 - smoothstep(0.05, 0.13, above + ragged);
    return mix(color, mix(vec3(0.05, 0.05, 0.03), vec3(0.15, 0.115, 0.07), smoothstep(-0.2, 0.05, above)), mud * 0.92);
    #else
    return color;
    #endif
  }
`;

/** Albédo de l'herbe : terrain et touffes, pour que l'une se fonde dans l'autre. */
export const GRASS_ALBEDO = `
  #ifdef VC_PAINTED
  ${MEADOW_ALBEDO}
  #else
  {
    float grassNear = 1.0 - smoothstep(4.0, 22.0, length(vViewPosition));
    float flowerNear = 1.0 - smoothstep(3.0, 11.0, length(vViewPosition));
    vec3 grassPos = vec3(vDetailPos.x, 0.0, vDetailPos.z);
    float grassField = vcFbm(grassPos * 0.07 + 5.3);
    float grassMottle = vcFbm(grassPos * 0.9 + 1.7);
    float grassBlade = vcNoise(grassPos * 46.0) * grassNear;

    // Plages plus sèches (jaunies) ou plus grasses (sombres), à l'échelle d'un pré.
    vec3 grassDry = diffuseColor.rgb * vec3(1.04, 1.0, 0.8);
    vec3 grassLush = diffuseColor.rgb * vec3(0.6, 0.8, 0.58);
    diffuseColor.rgb = mix(grassLush, grassDry, smoothstep(0.3, 0.68, grassField));

    // Usure : herbe rase et jaunie, puis terre battue, à bord déchiqueté.
    float wear = vcWear(vDetailPos.xz);
    float wearEdge = wear + ((grassMottle - 0.44) * 1.1 + (grassBlade - 0.5 * grassNear) * 0.12) * step(0.001, wear);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17, 0.165, 0.075), smoothstep(0.12, 0.45, wearEdge) * 0.6);
    float bare = smoothstep(0.38, 0.62, wearEdge);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.2, 0.152, 0.1), bare * 0.88);
    diffuseColor.rgb = vcShore(diffuseColor.rgb, vDetailPos, (grassMottle - 0.44) * 0.16);

    diffuseColor.rgb *= 0.62 + 0.56 * grassMottle + (grassBlade - 0.5 * grassNear) * 0.3;

    // Semis de fleurs des champs, de près seulement (un point par cellule de bruit).
    vec3 flowerCell = grassPos * 30.0;
    float flowerSeed = vcHash(floor(flowerCell));
    float flower = step(0.988, flowerSeed) * smoothstep(0.26, 0.16, length(fract(flowerCell).xz - 0.5))
      * flowerNear * smoothstep(0.4, 0.6, grassMottle) * (1.0 - bare);
    diffuseColor.rgb = mix(diffuseColor.rgb, flowerSeed > 0.994 ? vec3(0.95, 0.9, 0.78) : vec3(0.92, 0.74, 0.2), flower);

    vcDetailHeight = grassMottle * 0.05 + grassBlade * 0.004;
  }
  #endif
`;
