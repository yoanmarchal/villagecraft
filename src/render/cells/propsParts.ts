/**
 * Décor du village : de quoi meubler les cases pavées laissées libres entre
 * et autour des bâtiments — un puits en pierre dans chaque cour fermée, et
 * alentour charrettes, meules de foin, tas de bûches, tonneaux et caisses,
 * potagers clos, linge qui sèche, buissons et petits arbres. Partout dans la grille, même sans bâtiment.
 *
 * Purement décoratif et entièrement dérivé de la grille (hash des
 * coordonnées, jamais Math.random) : bâtir sur une case fait disparaître
 * son objet, comme les pavés. Tout est posé SUR le pavage (`PAVING_TOP`),
 * jamais sur une case bâtie ni dans une rue (`streetCells` : la rue qui
 * longe les bâtiments reste libre).
 *
 * Les clics ne voient pas ces objets : ils passent par le plan invisible et
 * la grille de voxels (voxelRaycast.ts).
 */

import * as THREE from 'three';
import { varyColorBrightness } from '../../colorPalettes';
import type { CellLookup } from '../../utils/cellUtils';
import { boxGeo, cylinderGeo, roundedBoxGeo, sphereGeo, torusArcGeo } from '../geometryCache';
import { asObstacle, mul, part, xform, type Part } from '../parts';
import type { RenderSettings } from '../renderSettings';
import { isYardCell, PAVING_TOP, streetCells, townColumns, type PavedExtent } from './pavingParts';
import { slopeAt, type HeightFn } from './drape';
import { clothesLine } from './laundryParts';
import { HUMAN_SCALE } from '../../config/scale';
import { PLACE_RADIUS, PLACE_ROWS } from '../../town';

/** Part des cases de cour qui reçoivent un objet. */
const PROP_DENSITY = 0.34;
/**
 * Terrain en pente : les objets restent d'aplomb, posés à la hauteur du sol
 * sous leur centre et enfoncés de ce que la pente fait perdre à ce rayon —
 * leur côté aval ne flotte pas.
 */
const PROP_FOOT = 0.14;
/** Demi-emprise du potager (barrière), avant mise à l'échelle. */
const GARDEN_HALF = [0.47, 0.4] as const;
/** Terrain en pente : épaisseur de terre ajoutée sous le potager. */
const GARDEN_SUNK = 0.06;

const WOOD = '#7a5a3c';
const WOOD_DARK = '#5a4230';
const WOOD_LIGHT = '#a07c52';
const IRON = '#2f2b28';
const HAY = '#c9a650';
const LEAVES = ['#5d8239', '#6a9440', '#4f7634'];
const WOOD_MAT = { roughness: 0.9 };
const IRON_MAT = { roughness: 0.55, metalness: 0.5 };
const LEAF_MAT = { roughness: 0.95 };

/** Hash entier → [0, 1), stable. */
function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(a, 374761393) ^ Math.imul(b, 668265263) ^ Math.imul(c, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const key = (x: number, z: number) => `${x},${z}`;

/** Cylindre couché le long de z. */
const LYING = new THREE.Matrix4().makeRotationX(Math.PI / 2);

// ── Objets (repère local : posés sur y = 0, centrés) ─────────────────────────

/**
 * Puits : margelle ronde montée en trois assises de pierres (teinte des
 * murs), eau sombre au fond, deux poteaux, un treuil, un seau au bout de sa
 * corde, et un petit toit à deux pans couvert comme les maisons.
 */
function well(settings: RenderSettings): Part[] {
  const parts: Part[] = [];
  const stone = varyColorBrightness(settings.wallBaseColor, -0.08);
  const radius = 0.19;
  const stones = 10;
  const courseH = 0.072;
  const blockGeo = roundedBoxGeo(
    +(((2 * Math.PI * radius) / stones) * 0.94).toFixed(3),
    courseH - 0.006,
    0.07,
    0.012,
    2,
  );
  for (let course = 0; course < 3; course += 1) {
    for (let i = 0; i < stones; i += 1) {
      // Joints décalés d'une assise à l'autre.
      const angle = ((i + (course % 2) * 0.5) / stones) * Math.PI * 2;
      parts.push(
        part(
          blockGeo,
          varyColorBrightness(stone, ((i * 5 + course * 3) % 5) * 0.035 - 0.07),
          { roughness: 0.9 },
          xform([Math.sin(angle) * radius, courseH * (course + 0.5), Math.cos(angle) * radius], [0, angle, 0]),
        ),
      );
    }
  }
  parts.push(
    // Cœur de maçonnerie sombre, puis l'eau.
    part(
      cylinderGeo(radius - 0.02, radius - 0.02, 0.1, 14),
      varyColorBrightness(stone, -0.45),
      { roughness: 1 },
      xform([0, 0.05, 0]),
    ),
    part(
      cylinderGeo(radius - 0.03, radius - 0.03, 0.008, 14),
      '#27404d',
      { roughness: 0.15, metalness: 0.1 },
      xform([0, 0.104, 0]),
    ),
  );
  // Poteaux, treuil et manivelle.
  for (const x of [-radius, radius]) {
    parts.push(part(boxGeo(0.034, 0.5, 0.034), WOOD_DARK, WOOD_MAT, xform([x, 0.25, 0])));
  }
  parts.push(
    part(cylinderGeo(0.02, 0.02, radius * 2 + 0.08, 8), WOOD, WOOD_MAT, xform([0, 0.4, 0], [0, 0, Math.PI / 2])),
    part(boxGeo(0.008, 0.07, 0.008), IRON, IRON_MAT, xform([radius + 0.045, 0.37, 0])),
    // Corde et seau.
    part(boxGeo(0.006, 0.13, 0.006), '#b9a37a', { roughness: 1 }, xform([0.03, 0.335, 0])),
    part(cylinderGeo(0.036, 0.028, 0.055, 8), WOOD_LIGHT, WOOD_MAT, xform([0.03, 0.245, 0])),
    part(cylinderGeo(0.037, 0.037, 0.008, 8), IRON, IRON_MAT, xform([0.03, 0.262, 0])),
  );
  // Toit : deux pans (faîtage le long de x), teinte des toits du village.
  const roof = varyColorBrightness(settings.roofBaseColor, -0.06);
  for (const side of [1, -1]) {
    parts.push(
      part(
        boxGeo(radius * 2 + 0.16, 0.018, 0.2),
        side > 0 ? roof : varyColorBrightness(roof, 0.07),
        { roughness: 0.86 },
        xform([0, 0.545, side * 0.075], [side * 0.62, 0, 0]),
      ),
    );
  }
  parts.push(
    part(
      boxGeo(radius * 2 + 0.18, 0.022, 0.03),
      varyColorBrightness(roof, -0.18),
      { roughness: 0.88 },
      xform([0, 0.602, 0]),
    ),
  );
  return parts;
}

/** Charrette à bras : plateau, ridelles, deux roues cerclées, brancards, et un chargement de foin ou de sacs. */
function cart(seed: number): Part[] {
  const bedY = 0.15;
  const parts: Part[] = [
    part(boxGeo(0.36, 0.022, 0.2), WOOD, WOOD_MAT, xform([0, bedY, 0])),
    part(boxGeo(0.36, 0.06, 0.012), WOOD_DARK, WOOD_MAT, xform([0, bedY + 0.04, 0.094])),
    part(boxGeo(0.36, 0.06, 0.012), WOOD_DARK, WOOD_MAT, xform([0, bedY + 0.04, -0.094])),
    part(boxGeo(0.012, 0.06, 0.2), WOOD_DARK, WOOD_MAT, xform([-0.174, bedY + 0.04, 0])),
    // Essieu.
    part(cylinderGeo(0.012, 0.012, 0.27, 6), IRON, IRON_MAT, mul(xform([0.02, 0.1, 0]), LYING)),
  ];
  for (const z of [0.128, -0.128]) {
    parts.push(
      part(cylinderGeo(0.1, 0.1, 0.022, 12), WOOD_DARK, WOOD_MAT, mul(xform([0.02, 0.1, z]), LYING)),
      part(cylinderGeo(0.104, 0.104, 0.012, 12), IRON, IRON_MAT, mul(xform([0.02, 0.1, z]), LYING)),
      part(cylinderGeo(0.022, 0.022, 0.03, 8), WOOD_LIGHT, WOOD_MAT, mul(xform([0.02, 0.1, z]), LYING)),
      // Brancards, qui reposent au sol devant.
      part(boxGeo(0.26, 0.016, 0.016), WOOD, WOOD_MAT, xform([0.29, 0.085, z * 0.62], [0, 0, -0.5])),
    );
  }
  if (seed % 2 === 0) {
    parts.push(part(roundedBoxGeo(0.3, 0.11, 0.16, 0.04, 2), HAY, { roughness: 1 }, xform([-0.01, bedY + 0.066, 0])));
  } else {
    for (const [x, z, tone] of [
      [-0.09, 0.03, 0],
      [0.03, -0.03, -0.06],
      [0.1, 0.04, 0.05],
    ] as const) {
      parts.push(
        part(
          roundedBoxGeo(0.1, 0.07, 0.085, 0.03, 2),
          varyColorBrightness('#b8a888', tone),
          { roughness: 1 },
          xform([x, bedY + 0.046, z]),
        ),
      );
    }
  }
  return parts;
}

/** Meule : bottes de foin rondes, deux au sol et une dessus, et une fourche plantée. */
function hay(): Part[] {
  const bale = cylinderGeo(0.085, 0.085, 0.17, 10);
  return [
    part(bale, HAY, { roughness: 1 }, mul(xform([-0.09, 0.085, 0]), LYING)),
    part(bale, varyColorBrightness(HAY, -0.07), { roughness: 1 }, mul(xform([0.09, 0.085, 0.01]), LYING)),
    part(bale, varyColorBrightness(HAY, 0.05), { roughness: 1 }, mul(xform([0, 0.232, 0]), LYING)),
    // Fourche.
    part(boxGeo(0.012, 0.36, 0.012), WOOD_LIGHT, WOOD_MAT, xform([0.2, 0.17, -0.08], [0.12, 0, -0.2])),
    part(boxGeo(0.05, 0.008, 0.008), IRON, IRON_MAT, xform([0.236, 0.345, -0.1])),
  ];
}

/** Tas de bûches (3 – 2 – 1) et billot, la hache plantée dedans. */
function logs(): Part[] {
  const log = cylinderGeo(0.036, 0.036, 0.3, 8);
  const parts: Part[] = [];
  const rows = [3, 2, 1];
  rows.forEach((count, row) => {
    for (let i = 0; i < count; i += 1) {
      parts.push(
        part(
          log,
          varyColorBrightness(WOOD, ((i + row) % 3) * 0.06 - 0.06),
          WOOD_MAT,
          mul(xform([-0.1 + (i - (count - 1) / 2) * 0.074, 0.036 + row * 0.063, 0]), LYING),
        ),
      );
    }
  });
  parts.push(
    part(cylinderGeo(0.065, 0.07, 0.1, 10), WOOD_LIGHT, WOOD_MAT, xform([0.16, 0.05, 0.03])),
    part(boxGeo(0.012, 0.2, 0.012), WOOD_DARK, WOOD_MAT, xform([0.185, 0.17, 0.03], [0, 0, -0.5])),
    part(boxGeo(0.05, 0.045, 0.012), IRON, IRON_MAT, xform([0.15, 0.115, 0.03], [0, 0, -0.5])),
  );
  return parts;
}

/** Tonneaux cerclés, caisses et un sac. */
function barrels(seed: number): Part[] {
  const parts: Part[] = [];
  const barrel = (x: number, z: number, tone: number) => {
    parts.push(
      part(cylinderGeo(0.062, 0.058, 0.18, 10), varyColorBrightness(WOOD, tone), WOOD_MAT, xform([x, 0.09, z])),
    );
    for (const y of [0.04, 0.14]) {
      parts.push(part(cylinderGeo(0.066, 0.066, 0.012, 10), IRON, IRON_MAT, xform([x, y, z])));
    }
  };
  barrel(-0.11, -0.05, 0);
  barrel(0.03, -0.1, -0.08);
  const crate = (x: number, y: number, z: number, turn: number) => {
    const m = xform([x, y, z], [0, turn, 0]);
    parts.push(
      part(boxGeo(0.13, 0.11, 0.13), WOOD_LIGHT, WOOD_MAT, m),
      part(boxGeo(0.136, 0.02, 0.136), WOOD, WOOD_MAT, mul(m, xform([0, 0.045, 0]))),
      part(boxGeo(0.136, 0.02, 0.136), WOOD, WOOD_MAT, mul(m, xform([0, -0.045, 0]))),
    );
  };
  crate(0.1, 0.055, 0.09, 0.3);
  if (seed % 2 === 0) crate(0.09, 0.165, 0.085, -0.2);
  parts.push(
    part(
      roundedBoxGeo(0.11, 0.075, 0.09, 0.03, 2),
      '#b8a888',
      { roughness: 1 },
      xform([-0.08, 0.036, 0.11], [0, 0.5, 0]),
    ),
  );
  return parts;
}

/** Massif de buissons : trois masses de feuillage, aplaties. */
function bushes(seed: number): Part[] {
  const blob = sphereGeo(0.1, 8, 6);
  return [
    [-0.09, 0.02, 1.15],
    [0.07, -0.05, 0.9],
    [0.02, 0.1, 0.75],
  ].map(([x, z, scale], i) =>
    part(
      blob,
      LEAVES[(seed + i) % LEAVES.length],
      LEAF_MAT,
      xform([x, 0.065 * scale, z], [0, 0, 0], [scale, scale * 0.8, scale]),
    ),
  );
}

/** Petit arbre fruitier : tronc et houppier en trois masses. */
function tree(seed: number): Part[] {
  const blob = sphereGeo(0.16, 8, 6);
  const parts: Part[] = [part(cylinderGeo(0.028, 0.045, 0.34, 7), WOOD_DARK, WOOD_MAT, xform([0, 0.17, 0]))];
  for (const [i, [x, y, z, scale]] of [
    [0.01, 0.68, 0.01, 0.72],
    [0.17, 0.52, 0.06, 0.66],
    [-0.15, 0.55, -0.08, 0.72],
    [0, 0.47, 0.17, 0.56],
    [0.04, 0.5, -0.18, 0.58],
  ].entries()) {
    // Une branche par masse, depuis la fourche du tronc.
    const reach = Math.hypot(x, y - 0.32, z);
    parts.push(
      part(
        boxGeo(0.02, 0.18, 0.02),
        WOOD_DARK,
        WOOD_MAT,
        xform([x / 2, (y + 0.32) / 2, z / 2], [Math.asin(z / reach), 0, -Math.asin(x / reach)]),
      ),
      part(
        blob,
        LEAVES[(seed + i) % LEAVES.length],
        LEAF_MAT,
        xform([x, y, z], [0, 0, 0], [scale, scale * 0.9, scale]),
      ),
    );
  }
  return parts;
}

/** Banc de pierre et son anneau d'attache (pour les abords des rues). */
function trough(settings: RenderSettings): Part[] {
  const stone = varyColorBrightness(settings.wallBaseColor, -0.14);
  return [
    // Abreuvoir : auge de pierre, eau à fleur.
    part(roundedBoxGeo(0.36, 0.12, 0.17, 0.02, 2), stone, { roughness: 0.92 }, xform([0, 0.06, 0])),
    part(boxGeo(0.31, 0.01, 0.12), '#27404d', { roughness: 0.15, metalness: 0.1 }, xform([0, 0.122, 0])),
    // Poteau d'attache et son anneau.
    part(boxGeo(0.03, 0.26, 0.03), WOOD_DARK, WOOD_MAT, xform([0.25, 0.13, 0])),
    part(torusArcGeo(0.022, 0.005, 5, 10, Math.PI * 2), IRON, IRON_MAT, xform([0.25, 0.2, 0.02])),
  ];
}

/**
 * Potager : carré de terre bêchée en sillons, choux et rames de haricots, clos d'une barrière ouverte d'un côté.
 * `sunk` : ce dont la terre descend sous y = 0, pour un sol bombé ou creux dessous.
 */
function garden(seed: number, sunk: number): Part[] {
  const [halfX, halfZ] = GARDEN_HALF;
  const soil = '#6b5440';
  const parts: Part[] = [
    part(boxGeo(0.84, 0.07 + sunk, 0.7), soil, { roughness: 1 }, xform([0, (0.07 - sunk) / 2, 0])),
  ];
  const rows = [-0.24, -0.08, 0.08, 0.24];
  rows.forEach((z, row) => {
    parts.push(
      part(
        roundedBoxGeo(0.78, 0.05, 0.1, 0.02, 1),
        varyColorBrightness(soil, 0.08),
        { roughness: 1 },
        xform([0, 0.07, z]),
      ),
    );
    if ((row + seed) % 4 === 0) {
      // Rames : deux perches croisées et leur feuillage.
      for (let i = 0; i < 4; i += 1) {
        const x = -0.28 + i * 0.187;
        parts.push(
          part(boxGeo(0.01, 0.34, 0.01), WOOD_LIGHT, WOOD_MAT, xform([x, 0.22, z], [0.16, 0, 0])),
          part(
            sphereGeo(0.1, 8, 6),
            LEAVES[(seed + i) % LEAVES.length],
            LEAF_MAT,
            xform([x, 0.15, z - 0.01], [0, i, 0], [0.5, 0.62, 0.44]),
          ),
          part(
            sphereGeo(0.1, 8, 6),
            LEAVES[(seed + i + 1) % LEAVES.length],
            LEAF_MAT,
            xform([x + 0.01, 0.25, z + 0.012], [0, i, 0.3], [0.34, 0.6, 0.3]),
          ),
        );
      }
      return;
    }
    for (let i = 0; i < 5; i += 1) {
      if (hash3(seed, row, i) < 0.15) continue; // déjà récolté
      const size = 0.34 + 0.16 * hash3(seed, row, i + 9);
      parts.push(
        part(
          sphereGeo(0.1, 8, 6),
          LEAVES[(row + seed) % LEAVES.length],
          LEAF_MAT,
          xform([-0.31 + i * 0.155, 0.1, z], [0, 0, 0], [size, size * 0.75, size]),
        ),
      );
    }
  });
  // Barrière : piquets un peu de guingois et deux lisses ; l'entrée prend la moitié d'un long côté.
  const post = (x: number, z: number) =>
    part(
      boxGeo(0.026, 0.25, 0.026),
      WOOD_DARK,
      WOOD_MAT,
      xform(
        [x, 0.125, z],
        [(hash3(seed, Math.round(x * 50), 81) - 0.5) * 0.14, 0, (hash3(seed, Math.round(z * 50), 82) - 0.5) * 0.14],
      ),
    );
  for (const x of [-halfX, 0, halfX]) for (const z of [-halfZ, halfZ]) parts.push(post(x, z));
  for (const x of [-halfX, halfX]) parts.push(post(x, 0));
  for (const y of [0.1, 0.19]) {
    const rail = (length: number, x: number, z: number, turn: number) =>
      part(boxGeo(length, 0.022, 0.012), WOOD, WOOD_MAT, xform([x, y, z], [0, turn, 0]));
    parts.push(
      rail(halfX * 2 + 0.05, 0, -halfZ, 0),
      rail(halfX + 0.03, -halfX / 2, halfZ, 0),
      rail(halfZ * 2 + 0.05, -halfX, 0, Math.PI / 2),
      rail(halfZ * 2 + 0.05, halfX, 0, Math.PI / 2),
    );
  }
  return parts;
}

/** Linge qui sèche dans une cour : deux poteaux, une corde, et la corbeille au pied. */
function washing(seed: number): Part[] {
  const posts = [-0.38, 0.38].flatMap((x) => [
    part(boxGeo(0.03, 0.66, 0.03), WOOD_DARK, WOOD_MAT, xform([x, 0.33, 0])),
    part(boxGeo(0.02, 0.02, 0.12), WOOD_DARK, WOOD_MAT, xform([x, 0.63, 0])),
  ]);
  return [
    ...posts,
    ...clothesLine(0.76, 0.63, seed),
    part(cylinderGeo(0.07, 0.055, 0.07, 10), WOOD_LIGHT, WOOD_MAT, xform([0.14, 0.035, 0.16])),
  ];
}

// ── Placement ────────────────────────────────────────────────────────────────

/**
 * Cases qui reçoivent un puits : la case la plus centrale de chaque cour
 * fermée (zone hors rue qui ne touche pas le bord de la grille) ; à défaut de
 * cour, la case de cour la plus proche du centre du village (de la grille,
 * sans bâtiment).
 */
function wellCells(yards: Set<string>, streets: Set<string>, width: number, depth: number): Set<string> {
  const wells = new Set<string>();
  const seen = new Set<string>();
  for (const start of yards) {
    if (seen.has(start)) continue;
    // Zone d'herbe d'un seul tenant (4-connexe).
    const region: Array<[number, number]> = [];
    const queue = [start];
    seen.add(start);
    let enclosed = true;
    while (queue.length > 0) {
      const [x, z] = queue.pop()!.split(',').map(Number);
      region.push([x, z]);
      if (x === 0 || z === 0 || x === width - 1 || z === depth - 1) enclosed = false;
      for (const [nx, nz] of [
        [x - 1, z],
        [x + 1, z],
        [x, z - 1],
        [x, z + 1],
      ]) {
        const k = key(nx, nz);
        if (yards.has(k) && !seen.has(k)) {
          seen.add(k);
          queue.push(k);
        }
      }
    }
    if (!enclosed) continue;
    const cx = region.reduce((sum, [x]) => sum + x, 0) / region.length;
    const cz = region.reduce((sum, [, z]) => sum + z, 0) / region.length;
    const [bx, bz] = region.reduce((best, cell) =>
      Math.hypot(cell[0] - cx, cell[1] - cz) < Math.hypot(best[0] - cx, best[1] - cz) ? cell : best,
    );
    wells.add(key(bx, bz));
  }
  if (wells.size > 0) return wells;

  // Pas de cour fermée : un puits quand même, au plus près du cœur du village.
  let cx = (width - 1) / 2;
  let cz = (depth - 1) / 2;
  if (streets.size > 0) {
    cx = 0;
    cz = 0;
    for (const k of streets) {
      const [x, z] = k.split(',').map(Number);
      cx += x / streets.size;
      cz += z / streets.size;
    }
  }
  let best: string | null = null;
  let bestDistance = Infinity;
  for (const k of yards) {
    const [x, z] = k.split(',').map(Number);
    const distance = Math.hypot(x - cx, z - cz) + hash3(x, z, 3) * 0.01; // départage stable
    if (distance < bestDistance) {
      bestDistance = distance;
      best = k;
    }
  }
  if (best) wells.add(best);
  return wells;
}

/** Puits de la place d'une ville ronde, sur son socle rond, centré sur l'origine et posé sur y = 0. */
export function placeWell(settings: RenderSettings): Part[] {
  const stone = varyColorBrightness(settings.wallBaseColor, -0.2);
  const steps = [
    [PLACE_RADIUS - PLACE_ROWS + 0.02, 0.06],
    [PLACE_RADIUS - PLACE_ROWS - 0.1, 0.1],
  ].map(([radius, height], i) =>
    part(
      cylinderGeo(radius, radius, height, 40),
      varyColorBrightness(stone, i * 0.08),
      { roughness: 0.92 },
      xform([0, height / 2, 0]),
    ),
  );
  const lift = xform([0, 0.1, 0], [0, Math.PI / 5, 0], [HUMAN_SCALE, HUMAN_SCALE, HUMAN_SCALE]);
  const parts = well(settings);
  for (const p of parts) p.matrix.premultiply(lift);
  return asObstacle([...steps, ...parts]);
}

export function propsParts(
  lookup: CellLookup,
  ground: PavedExtent,
  settings: RenderSettings,
  /** Terrain en pente : hauteur du sol autour de chaque case (absent : sol plat à y = 0). */
  groundOf?: (x: number, z: number) => HeightFn,
): Array<{ x: number; z: number; parts: Part[] }> {
  const { width, depth } = ground;
  const streets = streetCells(lookup, ground);

  // Cases pavées hors des rues : tout ce qui peut recevoir un objet.
  const yards = new Set<string>();
  for (const [x, z] of townColumns(ground)) {
    if (isYardCell(lookup, streets, x, z)) yards.add(key(x, z));
  }

  // Une ville ronde a le sien sur la place (`placeWell`).
  const wells = ground.town ? new Set<string>() : wellCells(yards, streets, width, depth);
  const result: Array<{ x: number; z: number; parts: Part[] }> = [];
  const place = (x: number, z: number, parts: Part[], matrix: THREE.Matrix4) => {
    // Dessinés pour une case de 2,8 m : posés à leur taille réelle (config/scale.ts).
    matrix.multiply(new THREE.Matrix4().makeScale(HUMAN_SCALE, HUMAN_SCALE, HUMAN_SCALE));
    // Posés sur le pavage, pas dedans.
    let lift = PAVING_TOP;
    const heightAt = groundOf?.(x, z);
    if (heightAt) {
      const px = matrix.elements[12];
      const pz = matrix.elements[14];
      const [sx, sz] = slopeAt(heightAt, px, pz);
      lift += heightAt(px, pz) - Math.hypot(sx, sz) * PROP_FOOT;
    }
    matrix.premultiply(xform([0, lift, 0]));
    for (const p of parts) p.matrix.premultiply(matrix);
    // Puits, charrette, tas de bois… : un obstacle pour le promeneur.
    result.push({ x, z, parts: asObstacle(parts) });
  };

  /**
   * Trop large pour rester de niveau : le potager suit la pente par
   * cisaillement vertical (terre et lisses penchent, les piquets restent droits).
   */
  const layOnSlope = (x: number, z: number, parts: Part[], matrix: THREE.Matrix4, heightAt: HeightFn) => {
    const reach = GARDEN_HALF[1] * HUMAN_SCALE;
    const [east, west, south, north] = [
      heightAt(reach, 0),
      heightAt(-reach, 0),
      heightAt(0, reach),
      heightAt(0, -reach),
    ];
    const [sx, sz] = [(east - west) / (2 * reach), (south - north) / (2 * reach)];
    const lift = PAVING_TOP + (east + west + south + north) / 4;
    matrix.multiply(new THREE.Matrix4().makeScale(HUMAN_SCALE, HUMAN_SCALE, HUMAN_SCALE));
    matrix.premultiply(new THREE.Matrix4().set(1, 0, 0, 0, sx, 1, sz, lift, 0, 0, 1, 0, 0, 0, 0, 1));
    for (const p of parts) p.matrix.premultiply(matrix);
    result.push({ x, z, parts: asObstacle(parts) });
  };

  for (const k of wells) {
    const [x, z] = k.split(',').map(Number);
    place(x, z, well(settings), xform([0, 0, 0], [0, hash3(x, z, 5) < 0.5 ? 0 : Math.PI / 2, 0]));
  }

  // Le puits garde ses abords dégagés.
  const free = [...yards]
    .map((k) => k.split(',').map(Number))
    .filter(([x, z]) => ![-1, 0, 1].some((dx) => [-1, 0, 1].some((dz) => wells.has(key(x + dx, z + dz)))));
  // Dès qu'il reste deux cases de cour, le village a son potager et son linge, quel que soit le tirage.
  free.sort((a, b) => hash3(a[0], a[1], 29) - hash3(b[0], b[1], 29));
  const [plot, line] = free.length > 1 ? free : [];

  for (const cell of free) {
    const [x, z] = cell;
    const chosen = cell === plot || cell === line;
    if (!chosen && hash3(x, z, 7) >= PROP_DENSITY) continue;

    const seed = Math.floor(hash3(x, z, 11) * 1000);
    const pick = cell === plot ? 0.8 : cell === line ? 0.95 : hash3(x, z, 13);
    const parts =
      pick < 0.15
        ? bushes(seed)
        : pick < 0.27
          ? tree(seed)
          : pick < 0.37
            ? hay()
            : pick < 0.48
              ? logs()
              : pick < 0.59
                ? barrels(seed)
                : pick < 0.67
                  ? cart(seed)
                  : pick < 0.72
                    ? trough(settings)
                    : pick < 0.88
                      ? garden(seed, groundOf ? GARDEN_SUNK : 0)
                      : washing(seed);
    // Un potager emplit sa case : d'équerre, l'entrée d'un côté ou de l'autre.
    if (pick >= 0.72 && pick < 0.88) {
      const turn = xform([0, 0, 0], [0, (seed % 4) * (Math.PI / 2), 0]);
      const heightAt = groundOf?.(x, z);
      if (heightAt) layOnSlope(x, z, parts, turn, heightAt);
      else place(x, z, parts, turn);
      continue;
    }
    // Légèrement décalé et tourné : jamais au cordeau, mais toujours dans sa case.
    place(
      x,
      z,
      parts,
      xform([(hash3(x, z, 17) - 0.5) * 0.12, 0, (hash3(x, z, 19) - 0.5) * 0.12], [0, hash3(x, z, 23) * Math.PI * 2, 0]),
    );
  }

  return result;
}
