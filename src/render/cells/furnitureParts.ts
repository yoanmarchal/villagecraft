/**
 * Mobilier procédural des pièces, vu depuis la rue par les fenêtres.
 *
 * Par cellule creuse, de façon déterministe (hash des coordonnées) :
 *  - au milieu d'une grande salle : un poteau à aisseliers sous la poutre dans
 *    les cellules sans mur, un établi, des provisions, un rouet (rez-de-chaussée),
 *    un métier à tisser, un berceau ou un coin de lecture (étage) dans les autres
 *    — jamais dans une case en couloir, ni devant une porte ou un escalier ;
 *  - au centre de la cellule qui porte le chandelier de la pièce : une table
 *    et ses bancs au rez-de-chaussée, un tapis à l'étage ;
 *  - contre les murs (côtés `exterior` / `partition`, jamais `open`), un
 *    emplacement par coin : coffre, buffet, tonneaux, établi (rez-de-chaussée),
 *    lit, table à écrire (étage), étagères, tenture sur les murs aveugles —
 *    ou rien, pour ne pas encombrer.
 *
 * Contraintes : rien contre le mur d'une porte ; sous une fenêtre ou une
 * meurtrière, seulement des meubles plus bas que l'appui (`LOW_MAX_H`) ;
 * rien sur l'emprise d'un escalier ni au bord d'une trémie (`stairObstacles`) ;
 * un meuble par coin (un lit, qui traverse la pièce, en prend deux) ; pas de
 * meuble mural dans un coin arrondi de tour (il traverserait la courbe).
 * Tout reste dans la cavité de la coque (testé dans buildVillage.test.ts).
 *
 * Échelle : les meubles sont dessinés pour une case de 2,8 m
 * (`DESIGN_CELL_METERS`) et posés avec `HUMAN_SCALE` : ils gardent leur
 * taille réelle quand la case change (config/scale.ts). La cheminée, elle,
 * suit la case : elle monte au plafond, sa hotte s'aligne sur le conduit du
 * toit. Chaque meuble pose une ombre de contact sur le sol (la lampe de la
 * pièce n'en projette pas). Uniquement des boîtes et des cylindres à 8 segments : ~24 sommets
 * par boîte soudée.
 */

import * as THREE from 'three';
import type { CellFace } from '../../utils/cellUtils';
import { FACE_ROTATION_Y, getColumnTop, isGableRoofCell } from '../../utils/cellUtils';
import { varyColorBrightness } from '../../colorPalettes';
import {
  boxesGeo,
  boxGeo,
  contactShadowGeo,
  cylinderGeo,
  torusArcGeo,
  type BoxSpec,
  type FloorRect,
} from '../geometry/primitives';
import { FLOOR_T, OPENING_SIZES, WALL_T, type OpeningSpec } from '../geometry/shells';
import { asDetail, asObstacle, mul, part, xform, type Part } from '../parts';
import type { GridCell } from '../../types';
import type { RoomLamp } from '../../utils/roomLamps';
import { offsetPolygon, polygonsOverlap, rect, type Polygon } from '../../utils/polygon';
import type { CellContext } from './context';
import { lampZones, openingKindsOf } from './openings';
import { faceZone, stairObstacles } from './stairPlan';
import { HUMAN_SCALE, meters } from '../../config/scale';

/** Pose un meuble dessiné à l'échelle de référence à sa taille réelle (config/scale.ts). */
const humanSized = (matrix: THREE.Matrix4) =>
  mul(matrix, new THREE.Matrix4().makeScale(HUMAN_SCALE, HUMAN_SCALE, HUMAN_SCALE));

/** Sols et charpente (interiorParts) : ici pour que l'ombre d'un meuble ait la teinte du sol. */
export const FLAGSTONE = '#8c8273';
export const FLOOR_WOOD = '#8c745a';
export const BEAM_WOOD = '#716050';
// Teintes ternes : l'étalonnage de l'image (ColorGrade) rendait criards le bois roux et les draps francs.
const FURNITURE_WOOD = '#6c5847';
const LIGHT_WOOD = '#8f7b60';
const IRON = '#2f2b28';
const LINEN = '#e6dcc6';
const BLANKETS = ['#75584f', '#5f656c', '#666b5c', '#8a7d66'];
const RUGS = ['#6b4f49', '#4f5665', '#6b614e'];
const PEWTER = '#8d9094';
const BREAD = '#a58358';
const WAX = '#efe6d2';
const SACKING = '#a3957c';
/** Tentures : fond, puis bordure et motif (plus clairs). */
const TAPESTRIES = ['#634a48', '#51575f', '#525a50', '#625540'];
const WOOD_MAT = { roughness: 0.85 };
const PEWTER_MAT = { roughness: 0.45, metalness: 0.6 };
const CLOTH_MAT = { roughness: 1 };
const IRON_MAT = { roughness: 0.6, metalness: 0.4 };

/** Dessus du parquet (interiorParts : dalle FLOOR_T + lames 8 mm). */
const FLOOR_Y = -0.5 + FLOOR_T + 0.008;
/** Nu intérieur des murs. */
const INNER = 0.5 - WALL_T;
/** Un meuble du milieu s'arrête là du côté d'une case voisine : on passe de l'une à l'autre. */
const OPEN_SIDE_LIMIT = 0.355;
/** Un peu plus loin pour la table écartée d'une porte : de quoi entrer tout droit sans la heurter. */
const ASIDE_LIMIT = 0.395;
const OPPOSITE: Record<CellFace, CellFace> = { front: 'back', back: 'front', left: 'right', right: 'left' };
/** Hauteur maximale d'un meuble sous une fenêtre : appui à `y - h/2` de l'ouverture, moins une marge. */
const LOW_MAX_H = OPENING_SIZES.window.y - OPENING_SIZES.window.h / 2 - FLOOR_Y - 0.02;
/** Décalage le long du mur des deux emplacements (un par coin). */
const SLOT_OFFSET = 0.2;
/** Jeu entre le dos d'un meuble et le mur : couvre les débords (couvercle, ferrures) de ~6 mm. */
const WALL_GAP = 0.012;
/** Hotte : profondeur depuis le mur, largeur. */
const HOOD_D = 0.09;
const HOOD_W = 0.28;
/** Distance, depuis le nu intérieur du mur, à laquelle la hotte s'arrête : une poutre qui aboutit à ce mur s'arrête là. */
export const HOOD_REACH = WALL_GAP + HOOD_D;
/** Distance du centre de la cellule à l'axe de la hotte (et du conduit qui sort du toit). */
export const FLUE_OFFSET = INNER - WALL_GAP - HOOD_D / 2;
/** Sous-face du plafond enduit (interiorParts : `0.5 − FLOOR_T − CEILING_T`). */
const CEILING_BOTTOM_Y = 0.5 - FLOOR_T - 0.006;
/** Sous-face de la poutre (interiorParts : `BEAM_H`). */
const BEAM_BOTTOM_Y = CEILING_BOTTOM_Y - 0.05;

type Corner = 'backLeft' | 'backRight' | 'frontLeft' | 'frontRight';

/** Un meuble : ses parts (repère local, dos contre le mur en +z, posé sur y = 0) et son encombrement. */
interface Piece {
  parts: Part[];
  /** Profondeur depuis le mur. */
  depth: number;
  height: number;
}

function hashOf(x: number, y: number, z: number, salt: number): number {
  return Math.abs(
    Math.imul(x + salt, 73856093) ^ Math.imul(y + 3 * salt, 19349663) ^ Math.imul(z + 7 * salt, 83492791),
  );
}

const box = (w: number, h: number, d: number, color: string, mat: Part['mat'], pos: [number, number, number]) =>
  part(boxGeo(w, h, d), color, mat, xform(pos));

/** Assemblage de boîtes d'une même teinte : un seul part. */
const boxes = (color: string, mat: Part['mat'], specs: BoxSpec[]) => part(boxesGeo(specs), color, mat, xform());

/** Emprise au sol [x0, z0, x1, z1] (repère de la cellule) de parts posés par `matrix`. */
function footprintOf(parts: Part[], matrix: ReturnType<typeof xform>): FloorRect {
  let x0 = Infinity;
  let x1 = -Infinity;
  let z0 = Infinity;
  let z1 = -Infinity;
  const bounds = new THREE.Box3();
  const toCell = new THREE.Matrix4();
  for (const p of parts) {
    if (!p.geo.boundingBox) p.geo.computeBoundingBox();
    bounds.copy(p.geo.boundingBox!).applyMatrix4(toCell.multiplyMatrices(matrix, p.matrix));
    x0 = Math.min(x0, bounds.min.x);
    x1 = Math.max(x1, bounds.max.x);
    z0 = Math.min(z0, bounds.min.z);
    z1 = Math.max(z1, bounds.max.z);
  }
  return [x0, z0, x1, z1];
}

/** Ombre de contact : débord autour du meuble, teinte du sol dessous (plein, ou sur pieds). */
const SHADOW_SPREAD = meters(0.16);
const SHADOW_SHADE = { solid: 0.4, legs: 0.62 };
/** Au-dessus des teintes du sol, sous ses joints (interiorParts). */
const SHADOW_Y = FLOOR_Y + 0.0008;

/** Écart minimal entre un meuble du milieu de la salle et ceux des murs. */
const CENTRE_GAP = meters(0.1);
/** Jeu laissé entre un meuble et un escalier ou le garde-corps d'une trémie. */
const STAIR_GAP = 0.015;

/**
 * Meubles déjà dessinés, par sorte et variante : leurs parts ne sont jamais
 * modifiés (`place` les copie), un clic n'a donc pas à les recomposer.
 */
const drawn = new Map<string, Piece | Part[]>();
function drawnOnce<T extends Piece | Part[]>(key: string, draw: () => T): T {
  let piece = drawn.get(key) as T | undefined;
  if (!piece) {
    piece = draw();
    drawn.set(key, piece);
  }
  return piece;
}

// ── Meubles ───────────────────────────────────────────────────────────────

function chest(shade: number): Piece {
  const w = 0.26;
  const d = 0.13;
  const h = 0.14;
  const wood = varyColorBrightness(FURNITURE_WOOD, shade);
  return {
    depth: d,
    height: h,
    parts: [
      box(w, h - 0.025, d, wood, WOOD_MAT, [0, (h - 0.025) / 2, 0]),
      box(w + 0.01, 0.025, d + 0.01, varyColorBrightness(wood, 0.06), WOOD_MAT, [0, h - 0.0125, 0]),
      box(0.012, h - 0.01, d + 0.012, IRON, IRON_MAT, [-w / 2 + 0.04, (h - 0.01) / 2, 0]),
      box(0.012, h - 0.01, d + 0.012, IRON, IRON_MAT, [w / 2 - 0.04, (h - 0.01) / 2, 0]),
    ],
  };
}

function cupboard(shade: number): Piece {
  const w = 0.26;
  const d = 0.12;
  const h = 0.5;
  const wood = varyColorBrightness(LIGHT_WOOD, shade);
  return {
    depth: d,
    height: h,
    parts: [
      box(w, h, d, wood, WOOD_MAT, [0, h / 2, 0]),
      // Corniche : déborde vers l'avant (-z), jamais dans le mur.
      box(w + 0.02, 0.025, d + 0.015, varyColorBrightness(wood, -0.1), WOOD_MAT, [0, h + 0.0125, -0.0075]),
      // Deux portes, séparées par un montant sombre.
      box(0.01, h - 0.06, 0.006, varyColorBrightness(wood, -0.3), WOOD_MAT, [0, h / 2, -d / 2 - 0.003]),
      box(w - 0.04, 0.01, 0.006, varyColorBrightness(wood, -0.3), WOOD_MAT, [0, h * 0.35, -d / 2 - 0.003]),
    ],
  };
}

function barrels(): Piece {
  const r = 0.06;
  const h = 0.18;
  const parts: Part[] = [];
  for (const [x, z] of [
    [-0.065, 0],
    [0.065, 0],
  ] as const) {
    parts.push(part(cylinderGeo(r, r, h, 8), FURNITURE_WOOD, WOOD_MAT, xform([x, h / 2, z])));
    for (const y of [0.035, h - 0.035]) {
      parts.push(part(cylinderGeo(r + 0.004, r + 0.004, 0.012, 8), IRON, IRON_MAT, xform([x, y, z])));
    }
  }
  return { depth: 2 * r + 0.01, height: h, parts };
}

function bed(blanket: string): Piece {
  const w = 0.26;
  const length = 0.6;
  const frameH = 0.08;
  return {
    depth: length,
    height: 0.2,
    parts: [
      box(w, frameH, length, FURNITURE_WOOD, WOOD_MAT, [0, frameH / 2, 0]),
      // Tête de lit contre le mur, pied de lit plus bas.
      box(w + 0.02, 0.2, 0.025, varyColorBrightness(FURNITURE_WOOD, -0.1), WOOD_MAT, [0, 0.1, length / 2 - 0.0125]),
      box(w + 0.02, 0.13, 0.02, varyColorBrightness(FURNITURE_WOOD, -0.1), WOOD_MAT, [0, 0.065, -length / 2 + 0.01]),
      // Drap, oreiller, couverture rabattue (liseré clair).
      box(w - 0.02, 0.03, 0.12, LINEN, CLOTH_MAT, [0, frameH + 0.015, length / 2 - 0.09]),
      box(w - 0.08, 0.022, 0.07, varyColorBrightness(LINEN, 0.06), CLOTH_MAT, [0, frameH + 0.041, length / 2 - 0.075]),
      box(w + 0.006, 0.035, length - 0.2, blanket, CLOTH_MAT, [0, frameH + 0.0175, -0.08]),
      box(w + 0.008, 0.037, 0.03, varyColorBrightness(blanket, 0.25), CLOTH_MAT, [
        0,
        frameH + 0.0185,
        length / 2 - 0.165,
      ]),
    ],
  };
}

const BOOK_COLORS = ['#6b4540', '#44505f', '#525c46', '#64533f', '#54495c', '#93815d'];
const POTTERY = '#96705a';

/** Étagère garnie : trois planches, quelques livres et un pot (choisis par `seed`). */
function shelves(seed: number): Piece {
  const w = 0.26;
  const d = 0.08;
  const h = 0.46;
  const parts: Part[] = [
    box(0.015, h, d, FURNITURE_WOOD, WOOD_MAT, [-w / 2 + 0.0075, h / 2, 0]),
    box(0.015, h, d, FURNITURE_WOOD, WOOD_MAT, [w / 2 - 0.0075, h / 2, 0]),
  ];
  const boards = [0.02, 0.17, 0.32, h - 0.006];
  for (const y of boards) parts.push(box(w - 0.03, 0.012, d, LIGHT_WOOD, WOOD_MAT, [0, y, 0]));
  // Garniture des trois rayons du bas : livres serrés à gauche ou à droite, un pot parfois.
  for (let shelf = 0; shelf < 3; shelf += 1) {
    const s = (seed >> (shelf * 3)) & 7;
    if (s === 0) continue;
    const baseY = boards[shelf] + 0.006;
    const dir = s & 1 ? 1 : -1;
    const books = 2 + (s % 3);
    for (let b = 0; b < books; b += 1) {
      const bh = 0.08 + ((s + b) % 3) * 0.015;
      parts.push(
        box(0.022, bh, d - 0.02, BOOK_COLORS[(s + b * 2) % BOOK_COLORS.length], CLOTH_MAT, [
          dir * (w / 2 - 0.04 - b * 0.025),
          baseY + bh / 2,
          0,
        ]),
      );
    }
    if (s > 4) {
      parts.push(
        part(
          cylinderGeo(0.022, 0.018, 0.06, 8),
          POTTERY,
          { roughness: 0.9 },
          xform([-dir * (w / 2 - 0.06), baseY + 0.03, 0]),
        ),
      );
    }
  }
  return { depth: d, height: h, parts };
}

/** Établi : plateau épais, tablette basse, un outil et un pot posés dessus. */
function workbench(seed: number): Piece {
  const w = 0.3;
  const d = 0.13;
  const top = 0.3;
  const parts: Part[] = [box(w, 0.025, d, LIGHT_WOOD, WOOD_MAT, [0, top - 0.0125, 0])];
  for (const x of [-w / 2 + 0.02, w / 2 - 0.02]) {
    for (const z of [-d / 2 + 0.02, d / 2 - 0.02])
      parts.push(box(0.025, top - 0.025, 0.025, FURNITURE_WOOD, WOOD_MAT, [x, (top - 0.025) / 2, z]));
  }
  parts.push(box(w - 0.04, 0.012, d - 0.03, FURNITURE_WOOD, WOOD_MAT, [0, 0.07, 0]));
  const side = seed & 1 ? 1 : -1;
  // Maillet (manche + tête) et pot.
  parts.push(box(0.09, 0.012, 0.012, FURNITURE_WOOD, WOOD_MAT, [side * 0.06, top + 0.006, -0.02]));
  parts.push(box(0.03, 0.03, 0.035, IRON, IRON_MAT, [side * 0.1, top + 0.015, -0.02]));
  parts.push(
    part(cylinderGeo(0.02, 0.02, 0.05, 8), POTTERY, { roughness: 0.9 }, xform([-side * 0.09, top + 0.025, 0.02])),
  );
  return { depth: d, height: top + 0.03, parts };
}

/**
 * Cheminée centrée sur son mur : jambages et manteau de pierre, foyer sombre,
 * bûches et braises (groupe "glow" : elles rougeoient le soir), âtre en
 * avant, hotte jusqu'au plafond (`ceilingTop`, hauteur locale).
 */
function fireplace(stone: string, ceilingTop: number): Piece {
  const bodyD = 0.12;
  const hearthD = 0.06;
  const depth = bodyD + hearthD;
  const bodyZ = depth / 2 - bodyD / 2; // corps contre le mur (+z)
  const openingH = 0.2;
  const mantelY = openingH + 0.015;
  const dark = varyColorBrightness(stone, -0.35);
  const parts: Part[] = [
    // Jambages, fond du foyer, manteau.
    box(0.06, openingH, bodyD, stone, WOOD_MAT, [-0.13, openingH / 2, bodyZ]),
    box(0.06, openingH, bodyD, stone, WOOD_MAT, [0.13, openingH / 2, bodyZ]),
    box(0.2, openingH, 0.02, '#1c1714', CLOTH_MAT, [0, openingH / 2, depth / 2 - 0.01]),
    box(0.36, 0.03, bodyD + 0.02, dark, WOOD_MAT, [0, mantelY, bodyZ - 0.01]),
    // Hotte jusqu'au plafond.
    box(HOOD_W, ceilingTop - mantelY - 0.015, HOOD_D, stone, WOOD_MAT, [
      0,
      (ceilingTop + mantelY + 0.015) / 2,
      depth / 2 - HOOD_D / 2,
    ]),
    // Âtre devant le foyer.
    box(0.36, 0.012, hearthD, dark, WOOD_MAT, [0, 0.006, -depth / 2 + hearthD / 2]),
    // Braises (s'allument le soir avec les fenêtres), bûches croisées.
    box(0.13, 0.02, 0.06, '#3a1f12', { roughness: 1, glow: true }, [0, 0.01, bodyZ - 0.005]),
    // Flammes : sombres le jour comme les mèches du chandelier, vives le soir (groupe "glow").
    part(cylinderGeo(0, 0.022, 0.07, 5), '#4a2410', { roughness: 1, glow: true }, xform([-0.025, 0.075, bodyZ])),
    part(cylinderGeo(0, 0.016, 0.05, 5), '#4a2410', { roughness: 1, glow: true }, xform([0.03, 0.065, bodyZ - 0.01])),
    // Marmite suspendue à sa crémaillère.
    box(0.006, openingH - 0.125, 0.006, IRON, IRON_MAT, [0.005, (openingH + 0.125) / 2, bodyZ]),
    part(cylinderGeo(0.036, 0.028, 0.045, 8), IRON, IRON_MAT, xform([0.005, 0.105, bodyZ])),
    // Réserve de bûches, sur l'âtre.
    ...(
      [
        [-0.15, 0.024, 0.025, '#5a3d26'],
        [-0.125, 0.024, 0.03, '#6b4a2f'],
        [-0.137, 0.046, 0.028, '#5a3d26'],
      ] as const
    ).map(([x, y, dz, color]) =>
      part(cylinderGeo(0.012, 0.012, 0.1, 6), color, WOOD_MAT, xform([x, y, -depth / 2 + dz], [Math.PI / 2, 0, 0])),
    ),
  ];
  for (const angle of [0.35, -0.35]) {
    parts.push(
      part(
        cylinderGeo(0.013, 0.013, 0.15, 8),
        '#4a3220',
        WOOD_MAT,
        xform([0, 0.033, bodyZ - 0.005], [0, angle, Math.PI / 2]),
      ),
    );
  }
  return { depth, height: ceilingTop, parts };
}

/** Table et deux bancs, centrés sur la cellule, long côté selon X. */
function diningSet(): Part[] {
  const top = 0.27;
  const parts: Part[] = [box(0.38, 0.025, 0.22, LIGHT_WOOD, WOOD_MAT, [0, top - 0.0125, 0])];
  for (const x of [-0.16, 0.16]) {
    for (const z of [-0.08, 0.08])
      parts.push(box(0.025, top - 0.025, 0.025, FURNITURE_WOOD, WOOD_MAT, [x, (top - 0.025) / 2, z]));
  }
  const seat = 0.15;
  for (const z of [-0.18, 0.18]) {
    parts.push(box(0.32, 0.02, 0.06, LIGHT_WOOD, WOOD_MAT, [0, seat - 0.01, z]));
    for (const x of [-0.13, 0.13])
      parts.push(box(0.02, seat - 0.02, 0.05, FURNITURE_WOOD, WOOD_MAT, [x, (seat - 0.02) / 2, z]));
  }
  // Couvert : écuelles et chopes d'étain, miche, bougeoir (éteint : la lumière vient du chandelier).
  for (const [x, z] of [
    [-0.1, -0.06],
    [0.09, 0.06],
  ] as const) {
    parts.push(part(cylinderGeo(0.03, 0.022, 0.008, 8), PEWTER, PEWTER_MAT, xform([x, top + 0.004, z])));
    parts.push(part(cylinderGeo(0.013, 0.015, 0.035, 8), PEWTER, PEWTER_MAT, xform([x + 0.05, top + 0.0175, z])));
  }
  parts.push(box(0.07, 0.028, 0.04, BREAD, CLOTH_MAT, [0.11, top + 0.014, -0.05]));
  parts.push(part(cylinderGeo(0.018, 0.022, 0.008, 8), IRON, IRON_MAT, xform([0, top + 0.004, 0])));
  parts.push(part(cylinderGeo(0.008, 0.008, 0.05, 6), WAX, CLOTH_MAT, xform([0, top + 0.033, 0])));
  return parts;
}

/** Tenture pendue à sa tringle, contre un mur aveugle : fond, bordures, médaillon. */
function tapestry(color: string): Piece {
  const w = 0.24;
  const top = 0.66;
  const drop = 0.36;
  const gold = '#93825f';
  return {
    depth: 0.014,
    height: top + 0.01,
    parts: [
      box(w + 0.04, 0.012, 0.012, IRON, IRON_MAT, [0, top, 0]),
      box(w, drop, 0.006, color, CLOTH_MAT, [0, top - drop / 2, 0.002]),
      box(w, 0.025, 0.007, gold, CLOTH_MAT, [0, top - 0.03, 0.002]),
      box(w, 0.025, 0.007, gold, CLOTH_MAT, [0, top - drop + 0.02, 0.002]),
      // Médaillon en losange.
      part(
        boxGeo(0.085, 0.085, 0.007),
        varyColorBrightness(color, 0.3),
        CLOTH_MAT,
        xform([0, top - drop / 2, 0.002], [0, 0, Math.PI / 4]),
      ),
    ],
  };
}

/** Table à écrire et son tabouret : livre ouvert, encrier, bougeoir. */
function desk(seed: number): Piece {
  const w = 0.28;
  const d = 0.13;
  const top = 0.27;
  const stool = 0.08;
  const depth = d + 0.02 + stool;
  const z = depth / 2 - d / 2; // table contre le mur (+z), tabouret devant
  const side = seed & 1 ? 1 : -1;
  const dark = varyColorBrightness(FURNITURE_WOOD, -0.08);
  const parts: Part[] = [box(w, 0.022, d, FURNITURE_WOOD, WOOD_MAT, [0, top - 0.011, z])];
  for (const x of [-w / 2 + 0.018, w / 2 - 0.018]) {
    parts.push(box(0.022, top - 0.022, d - 0.02, dark, WOOD_MAT, [x, (top - 0.022) / 2, z]));
  }
  parts.push(
    // Livre ouvert : deux pages claires sur une reliure.
    box(0.1, 0.006, 0.07, BOOK_COLORS[seed % BOOK_COLORS.length], CLOTH_MAT, [-side * 0.04, top + 0.003, z - 0.01]),
    box(0.044, 0.004, 0.06, LINEN, CLOTH_MAT, [-side * 0.04 - 0.024, top + 0.008, z - 0.01]),
    box(0.044, 0.004, 0.06, LINEN, CLOTH_MAT, [-side * 0.04 + 0.024, top + 0.008, z - 0.01]),
    part(cylinderGeo(0.012, 0.014, 0.022, 6), IRON, IRON_MAT, xform([side * 0.07, top + 0.011, z + 0.03])),
    part(cylinderGeo(0.008, 0.008, 0.05, 6), WAX, CLOTH_MAT, xform([side * 0.11, top + 0.025, z - 0.02])),
    // Tabouret.
    box(stool, 0.016, stool, LIGHT_WOOD, WOOD_MAT, [0, 0.142, -depth / 2 + stool / 2]),
    box(stool - 0.02, 0.134, stool - 0.02, dark, WOOD_MAT, [0, 0.067, -depth / 2 + stool / 2]),
  );
  return { depth, height: top + 0.05, parts };
}

/** Banc à dossier bas, sous une fenêtre. */
function settle(shade: number): Piece {
  const wood = varyColorBrightness(FURNITURE_WOOD, shade);
  return {
    depth: 0.12,
    height: 0.2,
    parts: [
      box(0.32, 0.02, 0.11, varyColorBrightness(LIGHT_WOOD, shade), WOOD_MAT, [0, 0.14, -0.005]),
      boxes(wood, WOOD_MAT, [
        [-0.14, 0.065, 0, 0.02, 0.13, 0.1],
        [0.14, 0.065, 0, 0.02, 0.13, 0.1],
        [0, 0.1, 0.045, 0.32, 0.2, 0.015],
      ]),
    ],
  };
}

/** Sacs de grain debout, ficelés. */
function sacks(shade: number): Piece {
  const parts: Part[] = [];
  for (const [x, z, k] of [
    [-0.075, 0.005, 1],
    [0.03, 0.01, 0.9],
    [0.1, -0.012, 0.75],
  ] as const) {
    const color = varyColorBrightness(SACKING, shade + (k - 0.9) * 0.5);
    parts.push(
      part(cylinderGeo(0.032, 0.05, 0.12, 8), color, CLOTH_MAT, xform([x, 0.06 * k, z], [0, 0, 0], [k, k, k])),
      part(cylinderGeo(0.028, 0.012, 0.025, 8), color, CLOTH_MAT, xform([x, 0.132 * k, z], [0, 0, 0], [k, k, k])),
    );
  }
  return { depth: 0.12, height: 0.15, parts };
}

// ── Milieu d'une grande salle ─────────────────────────────────────────────

/** Table sur tréteaux, garnie : pain, jarre, écuelles. */
function trestleTable(seed: number): Part[] {
  const top = 0.27;
  const side = seed & 1 ? 1 : -1;
  return [
    box(0.4, 0.022, 0.18, LIGHT_WOOD, WOOD_MAT, [0, top - 0.011, 0]),
    boxes(FURNITURE_WOOD, WOOD_MAT, [
      ...[-0.14, 0.14].flatMap((x): BoxSpec[] => [
        [x, (top - 0.022) / 2, -0.06, 0.02, top - 0.022, 0.02],
        [x, (top - 0.022) / 2, 0.06, 0.02, top - 0.022, 0.02],
        [x, 0.08, 0, 0.016, 0.016, 0.12],
      ]),
      [0, 0.1, 0, 0.28, 0.016, 0.016],
    ]),
    boxes(BREAD, CLOTH_MAT, [
      [side * 0.12, top + 0.014, -0.03, 0.07, 0.028, 0.04],
      [side * 0.13, top + 0.013, 0.035, 0.05, 0.026, 0.04],
    ]),
    part(cylinderGeo(0.024, 0.03, 0.075, 8), POTTERY, { roughness: 0.9 }, xform([-side * 0.12, top + 0.0375, 0.02])),
    part(cylinderGeo(0.036, 0.024, 0.016, 8), PEWTER, PEWTER_MAT, xform([-side * 0.03, top + 0.008, -0.03])),
  ];
}

/** Provisions : deux caisses, un tonneau, des sacs. */
function stores(seed: number): Part[] {
  const crate = (x: number, y: number, z: number): BoxSpec[] => [
    [x, y + 0.055, z, 0.13, 0.11, 0.13],
    [x, y + 0.095, z, 0.137, 0.018, 0.137],
    [x, y + 0.015, z, 0.137, 0.018, 0.137],
  ];
  return [
    boxes(LIGHT_WOOD, WOOD_MAT, [...crate(-0.09, 0, -0.07), ...(seed & 1 ? crate(-0.085, 0.11, -0.065) : [])]),
    part(cylinderGeo(0.058, 0.058, 0.18, 8), FURNITURE_WOOD, WOOD_MAT, xform([0.08, 0.09, -0.07])),
    part(cylinderGeo(0.062, 0.062, 0.012, 8), IRON, IRON_MAT, xform([0.08, 0.14, -0.07])),
    part(cylinderGeo(0.062, 0.062, 0.012, 8), IRON, IRON_MAT, xform([0.08, 0.04, -0.07])),
    ...sacks(0).parts.map((p) => ({ ...p, matrix: mul(xform([-0.01, 0, 0.07]), p.matrix) })),
  ];
}

/** Rouet et son tabouret. */
function spinningWheel(): Part[] {
  const hub = 0.2;
  return [
    boxes(FURNITURE_WOOD, WOOD_MAT, [
      [0.02, 0.09, 0, 0.3, 0.018, 0.05],
      [-0.1, 0.04, 0.03, 0.014, 0.08, 0.014],
      [-0.1, 0.04, -0.03, 0.014, 0.08, 0.014],
      [0.14, 0.04, 0, 0.014, 0.08, 0.014],
      // Montants de la roue, quenouille.
      [0.06, 0.15, 0.024, 0.014, 0.12, 0.01],
      [0.06, 0.15, -0.024, 0.014, 0.12, 0.01],
      [-0.1, 0.18, 0, 0.01, 0.18, 0.01],
    ]),
    part(torusArcGeo(0.1, 0.008, 4, 14, Math.PI * 2), LIGHT_WOOD, WOOD_MAT, xform([0.06, hub, 0])),
    ...[0, 1, 2].map((i) =>
      part(boxGeo(0.196, 0.008, 0.008), LIGHT_WOOD, WOOD_MAT, xform([0.06, hub, 0], [0, 0, (i * Math.PI) / 3])),
    ),
    part(cylinderGeo(0.006, 0.018, 0.06, 7), SACKING, CLOTH_MAT, xform([-0.1, 0.27, 0])),
    boxes(FURNITURE_WOOD, WOOD_MAT, [
      [-0.03, 0.142, 0.14, 0.08, 0.016, 0.08],
      [-0.03, 0.067, 0.14, 0.055, 0.134, 0.055],
    ]),
  ];
}

/** Métier à tisser : bâti, ensouples, chaîne claire et toile tissée. */
function loom(cloth: string): Part[] {
  const h = 0.5;
  return [
    boxes(FURNITURE_WOOD, WOOD_MAT, [
      ...[-0.17, 0.17].flatMap((x): BoxSpec[] => [
        [x, h / 2, 0.09, 0.022, h, 0.022],
        [x, h / 2, -0.03, 0.022, h, 0.022],
        [x, 0.09, 0.0, 0.018, 0.018, 0.24],
        [x, h - 0.012, 0.03, 0.018, 0.02, 0.14],
        [x, 0.13, -0.11, 0.022, 0.26, 0.022],
      ]),
      [0, 0.25, -0.11, 0.36, 0.026, 0.026],
      [0, 0.25, 0.09, 0.36, 0.026, 0.026],
      [0, h - 0.04, 0.03, 0.36, 0.022, 0.022],
      [0, 0.31, 0.01, 0.32, 0.05, 0.01],
    ]),
    box(0.29, 0.004, 0.1, cloth, CLOTH_MAT, [0, 0.264, -0.055]),
    box(0.29, 0.004, 0.09, LINEN, CLOTH_MAT, [0, 0.264, 0.045]),
    // Toile enroulée devant.
    part(cylinderGeo(0.02, 0.02, 0.29, 8), cloth, CLOTH_MAT, xform([0, 0.25, -0.115], [0, 0, Math.PI / 2])),
  ];
}

/** Berceau sur ses patins. */
function cradle(blanket: string): Part[] {
  return [
    boxes(FURNITURE_WOOD, WOOD_MAT, [
      [0, 0.055, 0, 0.21, 0.012, 0.1],
      [0, 0.095, 0.054, 0.22, 0.08, 0.01],
      [0, 0.095, -0.054, 0.22, 0.08, 0.01],
      [-0.11, 0.115, 0, 0.012, 0.13, 0.118],
      [0.11, 0.095, 0, 0.012, 0.09, 0.118],
      [-0.08, 0.022, 0, 0.014, 0.022, 0.16],
      [0.08, 0.022, 0, 0.014, 0.022, 0.16],
    ]),
    box(0.15, 0.045, 0.094, blanket, CLOTH_MAT, [0.025, 0.088, 0]),
    box(0.045, 0.03, 0.08, LINEN, CLOTH_MAT, [-0.078, 0.09, 0]),
  ];
}

/** Guéridon et deux tabourets sur un tapis. */
function readingCorner(seed: number): Part[] {
  const top = 0.24;
  return [
    ...rug(RUGS[seed % RUGS.length]),
    part(cylinderGeo(0.09, 0.09, 0.016, 10), LIGHT_WOOD, WOOD_MAT, xform([0, top - 0.008, 0])),
    part(cylinderGeo(0.014, 0.03, top - 0.016, 8), FURNITURE_WOOD, WOOD_MAT, xform([0, (top - 0.016) / 2, 0])),
    boxes(FURNITURE_WOOD, WOOD_MAT, [
      [-0.16, 0.142, 0, 0.08, 0.016, 0.08],
      [-0.16, 0.069, 0, 0.055, 0.13, 0.055],
      [0.16, 0.142, 0, 0.08, 0.016, 0.08],
      [0.16, 0.069, 0, 0.055, 0.13, 0.055],
    ]),
    box(0.06, 0.014, 0.045, BOOK_COLORS[seed % BOOK_COLORS.length], CLOTH_MAT, [0.02, top + 0.007, 0.015]),
    part(cylinderGeo(0.008, 0.008, 0.05, 6), WAX, CLOTH_MAT, xform([-0.03, top + 0.025, -0.02])),
  ];
}

/** Poteau sous la poutre (selon X) d'une salle sans mur : dé de pierre, fût, deux aisseliers. Suit la case. */
function postParts(): { solid: Part[]; braces: Part[] } {
  const w = meters(0.19);
  const height = BEAM_BOTTOM_Y - FLOOR_Y;
  const baseH = meters(0.22);
  const arm = 0.15;
  return {
    solid: [
      box(w * 1.5, baseH, w * 1.5, FLAGSTONE, WOOD_MAT, [0, baseH / 2, 0]),
      box(w, height - baseH, w, BEAM_WOOD, WOOD_MAT, [0, (height + baseH) / 2, 0]),
    ],
    braces: [1, -1].map((side) =>
      part(
        boxGeo(arm * Math.SQRT2, w * 0.7, w * 0.7),
        BEAM_WOOD,
        WOOD_MAT,
        xform([side * (arm / 2 + w * 0.3), height - arm / 2 - w * 0.2, 0], [0, 0, (side * Math.PI) / 4]),
      ),
    ),
  };
}

function rug(color: string): Part[] {
  return [
    box(0.44, 0.004, 0.3, color, CLOTH_MAT, [0, 0.002, 0]),
    box(0.36, 0.0045, 0.22, varyColorBrightness(color, 0.15), CLOTH_MAT, [0, 0.00225, 0]),
  ];
}

// ── Placement ─────────────────────────────────────────────────────────────

/** Coin (repère de la cellule) atteint en partant de la face `face` vers le côté `side` (±1, repère de la face). */
function cornerOf(face: CellFace, side: number, towardsWall: boolean): Corner {
  const angle = FACE_ROTATION_Y[face];
  const lx = side;
  const lz = towardsWall ? 1 : -1;
  const x = lx * Math.cos(angle) + lz * Math.sin(angle);
  const z = -lx * Math.sin(angle) + lz * Math.cos(angle);
  return `${z > 0 ? 'front' : 'back'}${x > 0 ? 'Right' : 'Left'}` as Corner;
}

/** Face du côté `side` (±1, repère de la face) d'une face. */
function sideFace(face: CellFace, side: number): CellFace {
  const order: CellFace[] = ['front', 'right', 'back', 'left'];
  return order[(order.indexOf(face) + side + 4) % 4];
}

/** Demi-largeur de la cheminée (manteau). */
const FIREPLACE_HALF_W = 0.18;

/** Part de pièces (zone d'un chandelier) qui reçoivent une cheminée. */
const FIREPLACE_CHANCE = { ground: 90, upper: 50 };

/**
 * Cheminées : une au plus par zone de chandelier (voir assignRoomLamps),
 * décidée avant la construction des murs, car elle peut prendre la place
 * d'une fenêtre. Au rez-de-chaussée, toute face extérieure a une porte ou
 * une fenêtre : en n'acceptant que des murs déjà aveugles, aucune pièce du
 * rez-de-chaussée n'avait de cheminée.
 *
 * Mur retenu, dans la cellule la plus proche du chandelier : jamais un côté
 * ouvert, une porte, une meurtrière ni un coin arrondi ; aveugle de
 * préférence, sinon une fenêtre qu'on supprime — à condition que la pièce en
 * garde une autre, pour la voir depuis la rue (une cellule du pourtour d'un
 * bloc n'a souvent qu'une face extérieure). La colonne doit finir par un toit
 * à deux pans : le conduit y sort, à l'aplomb de la hotte (`FLUE_OFFSET`,
 * voir roofCellParts). Si la poutre aboutit à ce mur, elle s'arrête contre la
 * hotte (interiorParts, `HOOD_REACH`). Les premières versions n'acceptaient
 * que les murs parallèles à la poutre : une rangée d'une case de large n'avait
 * alors que ses deux murs pignons, presque toujours percés.
 */
export function planFireplaces(contexts: CellContext[], lamps: Map<GridCell, RoomLamp>): Map<GridCell, CellFace> {
  const plan = new Map<GridCell, CellFace>();
  for (const zone of lampZones(contexts, lamps).values()) {
    // Une tour (pièce d'une case) garde son pourtour dégagé.
    if (zone[0].isIsolated) continue;
    const { cell: first } = zone[0];
    const lamp = lamps.get(first)!;
    const hx = first.x + lamp.dx;
    const hz = first.z + lamp.dz;
    const chance = first.y === 0 ? FIREPLACE_CHANCE.ground : FIREPLACE_CHANCE.upper;
    if (hashOf(hx, first.y, hz, 40) % 100 >= chance) continue;

    const byDistance = [...zone].sort(
      (a, b) =>
        Math.hypot(a.cell.x - hx, a.cell.z - hz) - Math.hypot(b.cell.x - hx, b.cell.z - hz) ||
        a.cell.x - b.cell.x ||
        a.cell.z - b.cell.z,
    );

    // Fenêtres de toute la pièce : on peut en sacrifier une s'il en reste une autre.
    const kindsOf = new Map(zone.map((ctx) => [ctx, openingKindsOf(ctx)]));
    const windows = [...kindsOf.values()].reduce(
      (sum, kinds) => sum + [...kinds.values()].filter((kind) => kind === 'window').length,
      0,
    );

    let best: { ctx: CellContext; face: CellFace; rank: number } | null = null;
    for (const [order, ctx] of byDistance.entries()) {
      const { hollow, radii, cell, lookup } = ctx;
      if (!isGableRoofCell(lookup, getColumnTop(lookup, cell))) continue;
      const kinds = kindsOf.get(ctx)!;
      // Escaliers planifiés avant : la cheminée (jusqu'à la hotte, au plafond) s'en écarte.
      const obstacles = stairObstacles(ctx);
      const faces: CellFace[] = ['front', 'back', 'left', 'right'];
      if (hashOf(cell.x, cell.y, cell.z, 41) % 2) faces.reverse();
      for (const face of faces) {
        if (hollow!.sides[face] === 'open') continue;
        if ([1, -1].some((side) => radii[cornerOf(face, side, true)] > WALL_T + 0.02)) continue;
        const kind = kinds.get(face);
        if (kind === 'door' || kind === 'slit' || (kind === 'window' && windows < 2)) continue;
        const hearth = faceZone(face, -FIREPLACE_HALF_W - STAIR_GAP, FIREPLACE_HALF_W + STAIR_GAP, INNER - 0.22, INNER);
        if (obstacles.some((obstacle) => polygonsOverlap(hearth, obstacle))) continue;
        // Mur aveugle d'abord (rang 0), fenêtre ensuite ; puis la cellule la plus proche du chandelier.
        const rank = (kind ? 1000 : 0) + order;
        if (!best || rank < best.rank) best = { ctx, face, rank };
      }
    }
    if (best) plan.set(best.ctx.cell, best.face);
  }
  return plan;
}

export function furnitureParts(ctx: CellContext, openings: OpeningSpec[]): Part[] {
  const { cell, hollow, radii, isIsolated } = ctx;
  if (!hollow) return [];

  const parts: Part[] = [];
  const isRounded = (corner: Corner) => radii[corner] > WALL_T + 0.02;
  const ground = cell.y === 0;
  const h = hashOf(cell.x, cell.y, cell.z, 0);
  // Chaque meuble posé est un obstacle pour le promeneur (sa boîte englobante).
  const placed: Polygon[] = [];
  const place = (pieceParts: Part[], matrix: ReturnType<typeof xform>, shade?: number) => {
    const inner = footprintOf(pieceParts, matrix);
    placed.push(rect(...inner));
    if (shade) {
      // Fondue autour du meuble, arrêtée au mur ; pas d'ombre au-dessus du vide d'une trémie.
      const edge = INNER - 0.001;
      const outer: FloorRect = [
        Math.max(-edge, inner[0] - SHADOW_SPREAD),
        Math.max(-edge, inner[1] - SHADOW_SPREAD),
        Math.min(edge, inner[2] + SHADOW_SPREAD),
        Math.min(edge, inner[3] + SHADOW_SPREAD),
      ];
      const hole = ctx.stairBelow?.opening.points;
      if (!hole || !polygonsOverlap(rect(...outer), hole)) {
        const floor = ground ? FLAGSTONE : FLOOR_WOOD;
        // Géométrie centrée sur le meuble : la même pour tous les meubles d'une sorte.
        const cx = (inner[0] + inner[2]) / 2;
        const cz = (inner[1] + inner[3]) / 2;
        const centred = ([x0, z0, x1, z1]: FloorRect): FloorRect => [x0 - cx, z0 - cz, x1 - cx, z1 - cz];
        const geo = contactShadowGeo(centred(inner), centred(outer), shade);
        parts.push(...asDetail([part(geo, floor, WOOD_MAT, xform([cx, SHADOW_Y, cz]))]));
      }
    }
    // Obstacle du promeneur, et détail fin masqué au loin.
    parts.push(...asDetail(asObstacle(pieceParts.map((p) => ({ ...p, matrix: mul(matrix, p.matrix) })))));
  };
  // Escalier de la cellule, trémie de celui qui arrive : rien ne s'y pose.
  const obstacles = stairObstacles(ctx).map((obstacle) => offsetPolygon(obstacle, STAIR_GAP));
  const blocked = (pieceParts: Part[], matrix: ReturnType<typeof xform>) =>
    obstacles.length > 0 &&
    obstacles.some((obstacle) => polygonsOverlap(rect(...footprintOf(pieceParts, matrix)), obstacle));

  // Centre : sous le chandelier de la pièce — tourné d'un quart si l'escalier
  // gêne, ou rien (noyau d'une vis, trémie au milieu de la pièce).
  if (ctx.chandelier && ctx.doorFace) {
    // La porte s'ouvre ici : la table libère l'entrée. Contre le mur du fond, sinon dans un coin du fond, hors de l'axe de la porte, sinon pas de table.
    const set = drawnOnce('dining', diningSet);
    const [, , halfX, halfZ] = footprintOf(set, humanSized(xform([0, 0, 0])));
    const back = OPPOSITE[ctx.doorFace];
    const spot = (along: number, towards: number) =>
      humanSized(mul(xform([0, 0, 0], [0, FACE_ROTATION_Y[back], 0]), xform([along, FLOOR_Y, towards])));
    const spots: THREE.Matrix4[] = [];
    if (hollow.sides[back] !== 'open') {
      // Coin arrondi (tour) : on s'avance jusqu'à ce que la table y tienne.
      const limits = [1, -1].map((side) => {
        const ri = Math.max(0, radii[cornerOf(back, side, true)] - WALL_T);
        const into = Math.max(0, halfX + WALL_GAP - (INNER - ri));
        return INNER - ri + Math.sqrt(Math.max(0, ri * ri - into * into));
      });
      spots.push(spot(0, Math.min(...limits) - halfZ - WALL_GAP));
    } else {
      const sides = h % 2 === 0 ? [1, -1] : [-1, 1];
      const isOpen = (side: number) => hollow.sides[sideFace(back, side)] === 'open';
      for (const side of sides.sort((a, b) => Number(isOpen(a)) - Number(isOpen(b)))) {
        if (ctx.fireplaceFace === sideFace(back, side) || isRounded(cornerOf(back, side, true))) continue;
        const end = isOpen(side) ? ASIDE_LIMIT : INNER - WALL_GAP;
        spots.push(spot(side * (end - halfX), OPEN_SIDE_LIMIT - halfZ));
      }
    }
    const free = spots.find((matrix) => ctx.fireplaceFace !== back && !blocked(set, matrix));
    if (free) {
      place(set, free, SHADOW_SHADE.legs);
      obstacles.push(offsetPolygon(rect(...footprintOf(set, free)), STAIR_GAP));
    }
  } else if (ctx.chandelier) {
    const piece = ground
      ? drawnOnce('dining', diningSet)
      : drawnOnce(`rug${h % RUGS.length}`, () => rug(RUGS[h % RUGS.length]));
    const turns = h % 2 === 0 ? [0, Math.PI / 2] : [Math.PI / 2, 0];
    const centre = turns
      .map((turn) => humanSized(xform([0, FLOOR_Y, 0], [0, turn, 0])))
      .find((m) => !blocked(piece, m));
    if (centre) place(piece, centre, ground ? SHADOW_SHADE.legs : undefined);
  }

  const closed = (['front', 'back', 'left', 'right'] as const).filter((face) => hollow.sides[face] !== 'open');
  if (closed.length === 0 && !ctx.chandelier && obstacles.length === 0) {
    const post = postParts();
    const foot = () => xform([0, FLOOR_Y, 0]);
    place(post.solid, foot(), SHADOW_SHADE.solid);
    parts.push(...asDetail(post.braces.map((p) => ({ ...p, matrix: mul(foot(), p.matrix) }))));
  }

  // Murs : une tour garde son pourtour dégagé (coins arrondis, meurtrières).
  if (isIsolated) return parts;

  const used = new Set<Corner>();

  // Cheminée de la pièce, si planFireplaces l'a placée dans cette cellule.
  if (ctx.fireplaceFace) {
    const face = ctx.fireplaceFace;
    const stone = varyColorBrightness(ctx.settings.wallBaseColor, -0.18);
    const piece = fireplace(stone, CEILING_BOTTOM_Y - FLOOR_Y - 0.002);
    const faceRot = xform([0, 0, 0], [0, FACE_ROTATION_Y[face], 0]);
    place(piece.parts, mul(faceRot, xform([0, FLOOR_Y, INNER - piece.depth / 2 - WALL_GAP])), SHADOW_SHADE.solid);
    used.add(cornerOf(face, 1, true));
    used.add(cornerOf(face, -1, true));
  }

  let hasBed = false;
  const faces: CellFace[] = ['front', 'right', 'back', 'left'];
  const start = h % 4;
  for (let i = 0; i < 4; i += 1) {
    const face = faces[(start + i) % 4];
    if (hollow.sides[face] === 'open') continue;
    const opening = openings.find((o) => o.face === face);
    if (opening?.kind === 'door') continue;

    for (const side of h & (1 << i) ? [1, -1] : [-1, 1]) {
      const near = cornerOf(face, side, true);
      if (used.has(near) || isRounded(near)) continue;

      const slotSeed = hashOf(cell.x, cell.y, cell.z, 1 + i * 2 + (side > 0 ? 1 : 0));
      const roll = slotSeed % 10;
      const shade = ((roll % 5) - 2) * 0.03;
      const variant = slotSeed >> 4;
      const tone = roll % 5;
      const tapestryColor = variant % TAPESTRIES.length;
      let draw: [key: string, draw: () => Piece] | null = null;
      const tinted = (key: string, make: (shade: number) => Piece): typeof draw => [`${key}${tone}`, () => make(shade)];
      if (opening) {
        // Sous une fenêtre : meubles bas seulement.
        if (roll < 2) draw = ground ? ['barrels', barrels] : tinted('settle', settle);
        else if (roll < 4) draw = tinted('chest', chest);
        else if (roll < 6) draw = tinted('settle', settle);
        else if (roll < 7 && ground) draw = tinted('sacks', sacks);
      } else if (ground) {
        if (roll < 2) draw = tinted('cupboard', cupboard);
        else if (roll < 3) draw = ['barrels', barrels];
        else if (roll < 4) draw = tinted('chest', chest);
        else if (roll < 5) draw = [`shelves${variant & 511}`, () => shelves(variant)];
        else if (roll < 7) draw = [`workbench${variant & 1}`, () => workbench(variant)];
        else if (roll < 9) draw = [`tapestry${tapestryColor}`, () => tapestry(TAPESTRIES[tapestryColor])];
        else draw = tinted('sacks', sacks);
      } else if (!hasBed && roll < 5) {
        draw = [`bed${roll % BLANKETS.length}`, () => bed(BLANKETS[roll % BLANKETS.length])];
      } else if (roll < 8) {
        const pick = roll % 4;
        if (pick === 0) draw = tinted('cupboard', cupboard);
        else if (pick === 1) draw = tinted('chest', chest);
        else if (pick === 2) draw = [`shelves${variant & 511}`, () => shelves(variant)];
        else draw = [`desk${variant % BOOK_COLORS.length}`, () => desk(variant)];
      } else {
        draw = [`tapestry${tapestryColor}`, () => tapestry(TAPESTRIES[tapestryColor])];
      }
      const piece = draw && drawnOnce(...draw);
      if (!piece || (opening && piece.height * HUMAN_SCALE > LOW_MAX_H)) continue;

      const faceRot = xform([0, 0, 0], [0, FACE_ROTATION_Y[face], 0]);
      const depth = piece.depth * HUMAN_SCALE;
      const matrix = humanSized(mul(faceRot, xform([side * SLOT_OFFSET, FLOOR_Y, INNER - depth / 2 - WALL_GAP])));
      if (blocked(piece.parts, matrix)) continue;

      // Un lit traverse la pièce : il prend aussi le coin opposé de ce côté.
      const far = cornerOf(face, side, false);
      if (piece.depth > 0.3) {
        if (used.has(far) || radii[far] > WALL_T + 0.02) continue;
        used.add(far);
        hasBed = true;
      }
      used.add(near);

      // Une tenture pend au mur : pas d'ombre au sol.
      place(piece.parts, matrix, piece.depth > 0.02 ? SHADOW_SHADE.solid : undefined);
    }
  }

  // Milieu d'une grande salle, au bord ou dans un coin : on en fait le tour par
  // les côtés ouverts. Rien dans une case en couloir (deux murs face à face),
  // ni sur le chemin d'une porte ou d'un escalier.
  const corridor =
    (closed.includes('front') && closed.includes('back')) || (closed.includes('left') && closed.includes('right'));
  if (closed.length > 0 && !corridor && !ctx.chandelier && !ctx.doorFace && obstacles.length === 0) {
    const seed = hashOf(cell.x, cell.y, cell.z, 60);
    const pick = seed % 8;
    const variant = seed >> 4;
    const book = variant % BOOK_COLORS.length;
    const blanket = variant % BLANKETS.length;
    let piece: Part[] | null = null;
    if (ground) {
      if (pick < 2) piece = drawnOnce(`trestle${variant & 1}`, () => trestleTable(variant));
      else if (pick < 4) piece = drawnOnce(`stores${variant & 1}`, () => stores(variant));
      else if (pick < 5) piece = drawnOnce('wheel', spinningWheel);
    } else if (pick < 2) piece = drawnOnce(`reading${book}`, () => readingCorner(book));
    else if (pick < 3) piece = drawnOnce(`loom${blanket}`, () => loom(BLANKETS[blanket]));
    else if (pick < 4) piece = drawnOnce(`cradle${blanket}`, () => cradle(BLANKETS[blanket]));
    if (piece) {
      // Parallèle à la poutre ou en travers, à l'écart des meubles déjà posés.
      const matrix = humanSized(xform([0, FLOOR_Y, 0], [0, ((variant >> 3) % 4) * (Math.PI / 2), 0]));
      const footprint = offsetPolygon(rect(...footprintOf(piece, matrix)), CENTRE_GAP);
      if (!placed.some((other) => polygonsOverlap(footprint, other))) place(piece, matrix, SHADOW_SHADE.legs);
    }
  }

  return parts;
}
