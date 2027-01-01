/**
 * Cache global de géométries partagées.
 *
 * Toutes les géométries du village passent par ici : chaque combinaison de
 * paramètres n'est construite qu'UNE seule fois puis réutilisée par tous les
 * parts qui en ont besoin (le merge clone les attributs, jamais la géométrie).
 *
 * Toutes les géométries sont :
 *  - indexées, sommets soudés (`toIndexed` dans `getGeo`) — le merge recopie
 *    l'index en le décalant,
 *  - centrées sur l'origine,
 *  - munies de position + normal (les matériaux n'utilisent pas de texture).
 */

import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three-stdlib';
import { mergeGeometries, mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import type { CellFace, CornerRadii, HollowShape } from '../utils/cellUtils';
import { FACE_ROTATION_Y, getRoundedRectContourPoints } from '../utils/cellUtils';
import { pointInPolygon, type Point, type Polygon } from '../utils/polygon';
import { meters } from '../config/scale';

/**
 * Borne du cache (LRU). Un village complet utilise jusqu'à ~1000 géométries
 * (trop petite, la borne fait recalculer des coques en CSG à chaque clic), mais chaque cran d'un slider de forme (rayons, flèche…) en
 * crée de nouvelles : sans borne, le cache grossit indéfiniment pendant qu'on
 * les manipule. Les géométries du cache ne sont jamais rendues directement
 * (le merge copie leurs attributs), donc pas de ressource GPU à libérer :
 * les oublier suffit.
 */
export const MAX_CACHED_GEOMETRIES = 4000;

// Map = ordre d'insertion : la première clé est la moins récemment utilisée.
const cache = new Map<string, THREE.BufferGeometry>();

/**
 * Ne garde que position + normal (les UV des primitives three ne servent
 * pas) et soude les sommets identiques : seuls ~36 % des sommets d'un village
 * sont uniques, le reste étant des coins de triangles répétés. Les arêtes
 * vives restent vives (normales différentes → sommets distincts).
 */
function toIndexed(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  // Aplats de sol (`shadedQuads`) : déjà indexés, et la soudure coûterait plus que le reste.
  if (geo.hasAttribute('shade')) return geo;
  const lean = new THREE.BufferGeometry();
  lean.setAttribute('position', geo.getAttribute('position'));
  lean.setAttribute('normal', geo.getAttribute('normal'));
  if (geo.index) lean.setIndex(geo.index);
  return mergeVertices(lean);
}

function getGeo(key: string, build: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let geo = cache.get(key);
  if (geo) {
    cache.delete(key);
  } else {
    geo = toIndexed(build());
  }
  cache.set(key, geo);

  if (cache.size > MAX_CACHED_GEOMETRIES) {
    cache.delete(cache.keys().next().value!);
  }
  return geo;
}

/** Nombre de géométries en cache (tests / debug). */
export function geometryCacheSize(): number {
  return cache.size;
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

// ── Primitives ───────────────────────────────────────────────────────────────

export function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  return getGeo(`box|${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d));
}

/** Drap pendu sous l'origine, assez découpé pour onduler au vent (motion.ts). */
export function clothGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  return getGeo(`cloth|${w}|${h}|${d}`, () => new THREE.BoxGeometry(w, h, d, 2, 4, 1).translate(0, -h / 2, 0));
}

/** Boîte d'un assemblage : centre (x, y, z), puis cotes (largeur, hauteur, profondeur). */
export type BoxSpec = readonly [x: number, y: number, z: number, w: number, h: number, d: number];

/**
 * Plusieurs boîtes en une seule géométrie (menuiserie d'une fenêtre, volet) :
 * un part au lieu d'une dizaine, dans la construction comme dans la fusion.
 */
export function boxesGeo(boxes: readonly BoxSpec[]): THREE.BufferGeometry {
  return getGeo(`boxes|${boxes.map((box) => box.map((v) => +v.toFixed(4)).join()).join(';')}`, () =>
    mergeGeometries(boxes.map(([x, y, z, w, h, d]) => new THREE.BoxGeometry(w, h, d).translate(x, y, z))),
  );
}

/** Aplat de sol : rectangle horizontal à la hauteur `y`, sa teinte multipliée par `shade`. */
export type FloorPatch = readonly [x0: number, z0: number, x1: number, z1: number, y: number, shade: number];

/** Rectangles horizontaux tournés vers le haut ; `corners` = 4 sommets [x, y, z, teinte] dans l'ordre du contour. */
function shadedQuads(quads: Array<Array<readonly [number, number, number, number]>>): THREE.BufferGeometry {
  const corners = quads.flat();
  const geo = new THREE.BufferGeometry();
  const set = (name: string, size: number, values: number[]) =>
    geo.setAttribute(name, new THREE.Float32BufferAttribute(values, size));
  set(
    'position',
    3,
    corners.flatMap(([x, y, z]) => [x, y, z]),
  );
  set(
    'normal',
    3,
    corners.flatMap(() => [0, 1, 0]),
  );
  // Lu par la fusion (mergeParts) : multiplie la couleur du part, sommet par sommet.
  set(
    'shade',
    1,
    corners.map(([, , , shade]) => shade),
  );
  geo.setIndex(quads.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)));
  return geo;
}

/** Motif de sol (joints et teintes des dalles ou des lames) : une géométrie par `key`, calculée au premier besoin. */
export function floorPatchesGeo(key: string, patches: () => FloorPatch[]): THREE.BufferGeometry {
  return getGeo(`patches|${key}`, () =>
    shadedQuads(
      patches().map(([x0, z0, x1, z1, y, shade]) => [
        [x0, y, z0, shade],
        [x0, y, z1, shade],
        [x1, y, z1, shade],
        [x1, y, z0, shade],
      ]),
    ),
  );
}

/** Rectangle au sol [x0, z0, x1, z1]. */
export type FloorRect = readonly [x0: number, z0: number, x1: number, z1: number];

/** Ombre de contact : `shade` sous le meuble (`inner`), fondue jusqu'à la teinte du sol au bord de `outer`. */
export function contactShadowGeo(inner: FloorRect, outer: FloorRect, shade: number): THREE.BufferGeometry {
  return getGeo(`contact|${[...inner, ...outer].map(r3).join()}|${shade}`, () => {
    const ring = ([x0, z0, x1, z1]: FloorRect, value: number) =>
      [
        [x0, 0, z0, value],
        [x0, 0, z1, value],
        [x1, 0, z1, value],
        [x1, 0, z0, value],
      ] as const;
    const a = ring(inner, shade);
    const b = ring(outer, 1);
    return shadedQuads([[...a], ...[0, 1, 2, 3].map((i) => [b[i], b[(i + 1) % 4], a[(i + 1) % 4], a[i]])]);
  });
}

/**
 * Budget de détail des arrondis. Un RoundedBoxGeometry coûte 6·6·(2s+1)²
 * sommets (non indexé) : 324 à s=1, 900 à s=2, 2 916 à s=4, 6 084 à s=6.
 * Toutes les petites pièces du village (pierres, quoins, cadres, portes…)
 * ont des rayons de l'ordre du centimètre, soit moins d'un pixel à distance
 * de vue : au-delà d'un segment (simple chanfrein aux normales lissées) le
 * surcoût est invisible — il représentait ~94 % des sommets du village.
 */
function roundedBoxSegments(radius: number, requested: number): number {
  if (radius <= 0.015) return 1;
  return Math.min(requested, 2);
}

export function roundedBoxGeo(w: number, h: number, d: number, radius: number, smoothness = 2): THREE.BufferGeometry {
  const segments = roundedBoxSegments(radius, smoothness);
  return getGeo(
    `rbox|${w}|${h}|${d}|${r3(radius)}|${segments}`,
    () => new RoundedBoxGeometry(w, h, d, segments, radius),
  );
}

export function cylinderGeo(rTop: number, rBottom: number, h: number, segments: number): THREE.BufferGeometry {
  return getGeo(
    `cyl|${rTop}|${rBottom}|${h}|${segments}`,
    () => new THREE.CylinderGeometry(rTop, rBottom, h, segments),
  );
}

export function sphereGeo(r: number, ws = 12, hs = 12): THREE.BufferGeometry {
  return getGeo(`sph|${r}|${ws}|${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
}

export function torusArcGeo(
  r: number,
  tube: number,
  radialSegs: number,
  tubularSegs: number,
  arc: number,
): THREE.BufferGeometry {
  return getGeo(
    `torus|${r}|${tube}|${radialSegs}|${tubularSegs}|${r3(arc)}`,
    () => new THREE.TorusGeometry(r, tube, radialSegs, tubularSegs, arc),
  );
}

/**
 * Angle de pli des contours extrudés : en deçà, deux facettes voisines
 * partagent leurs normales. Les arcs des tours et des coins arrondis (10
 * segments par quart de tour, 9° entre facettes) sont ainsi lissés — à plat,
 * chaque facette se lisait comme une bande verticale sous la lumière du ciel —
 * tandis que les angles droits et les arêtes haut/bas restent vifs.
 */
const CONTOUR_CREASE_ANGLE = Math.PI / 6;

// ── Corps de cellule : contour "carré à coins arrondis" extrudé ──────────────

const radiiKey = (radii: CornerRadii) =>
  `${r3(radii.backLeft)},${r3(radii.backRight)},${r3(radii.frontLeft)},${r3(radii.frontRight)}`;

/**
 * Ex-ShapedBox : section XZ à radii par coin, extrudée sur Y et recentrée.
 * Coins exposés → arrondis (tour), coins joints → angle droit.
 */
export function shapedBoxGeo(w: number, h: number, d: number, radii: CornerRadii): THREE.BufferGeometry {
  return getGeo(`shaped|${r3(w)}|${r3(h)}|${r3(d)}|${radiiKey(radii)}`, () => {
    const points = getRoundedRectContourPoints(w / 2, d / 2, radii);
    const shape = new THREE.Shape();
    points.forEach(([px, py], i) => (i === 0 ? shape.moveTo(px, py) : shape.lineTo(px, py)));
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false });
    // Plan shape XY → scène XZ, extrusion Z → hauteur Y, recentrée.
    geo.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(0, -h / 2, 0));
    return toCreasedNormals(geo, CONTOUR_CREASE_ANGLE);
  });
}

// ── Coque creuse : bloc − volume intérieur − ouvertures (CSG) ────────────────

/** Épaisseur des murs d'un bloc creux. */
export const WALL_T = 0.08;
/**
 * Épaisseur du plancher et du plafond d'un bloc creux. Chaque bloc a les
 * deux, même sous un autre bloc creux (dalle de 2 × FLOOR_T entre étages) :
 * tous les plafonds d'un étage sont ainsi à la même hauteur. Un plafond
 * ouvert sous les étages et fermé sous les toits faisait un ressaut de
 * FLOOR_T, où pendaient les bords des toits adossés (égouts, pans) —
 * enfouis jusque-là dans les blocs pleins.
 */
export const FLOOR_T = 0.06;
/** Débord des volumes soustraits au-delà des faces, pour éviter les faces coplanaires en CSG. */
const CSG_EPS = 0.02;

export type OpeningKind = 'window' | 'door' | 'slit';

/** Ouverture traversante sur une face extérieure ; `scale` rétrécit sa largeur (coins arrondis). */
export interface OpeningSpec {
  face: CellFace;
  kind: OpeningKind;
  scale: number;
}

/**
 * Porte : à la taille d'une personne (~1,12 × 2 m) quelle que soit la case
 * (config/scale.ts) ; son pied reste au ras du plancher.
 */
const DOOR_W = meters(1.12);
const DOOR_H = meters(1.99);
const DOOR_SILL = -0.45;

/**
 * Dimensions (largeur nominale, hauteur, centre Y) des ouvertures — les
 * mêmes que les vitres/vantaux des builders, qui viennent s'y loger. La
 * porte descend jusqu'au plancher.
 *
 * Les ouvertures sont percées à angles VIFS : un volume de découpe arrondi
 * (12 segments par coin) faisait exploser le découpage CSG — ~14 000 sommets
 * pour une coque à 4 fenêtres contre ~1 600 en rectangle. Côté rue, les coins
 * sont de toute façon couverts par le cadre arrondi.
 */
export const OPENING_SIZES: Record<OpeningKind, { w: number; h: number; y: number }> = {
  window: { w: 0.54, h: 0.44, y: 0 },
  door: { w: DOOR_W, h: DOOR_H, y: DOOR_SILL + DOOR_H / 2 },
  slit: { w: 0.08, h: 0.32, y: 0 },
};

type CornerName = 'backLeft' | 'backRight' | 'frontLeft' | 'frontRight';

const INNER_CORNERS: ReadonlyArray<{
  name: CornerName;
  sx: 1 | -1;
  sz: 1 | -1;
  xSide: CellFace;
  zSide: CellFace;
  incomingX: boolean;
}> = [
  { name: 'backRight', sx: 1, sz: -1, xSide: 'right', zSide: 'back', incomingX: false },
  { name: 'frontRight', sx: 1, sz: 1, xSide: 'right', zSide: 'front', incomingX: true },
  { name: 'frontLeft', sx: -1, sz: 1, xSide: 'left', zSide: 'front', incomingX: false },
  { name: 'backLeft', sx: -1, sz: -1, xSide: 'left', zSide: 'back', incomingX: true },
];

/** Passage minimal vers le voisin, le long d'un côté ouvert pris entre deux gorges : en deçà, ce côté est muré. */
const MIN_PASSAGE = 0.06;

/**
 * Section XZ (scène) du volume intérieur : rectangle borné à `0.5 − WALL_T`
 * côté mur, prolongé au-delà de la cellule côté `open`, avec coins arrondis
 * (rayon du mur − épaisseur) entre deux murs, ou entaillés d'un pilier
 * d'angle (coin rentrant). Parcours BR → FR → FL → BL.
 *
 * Coin de jonction (un côté ouvert, l'autre fermé, coin extérieur arrondi) :
 * une tour garde en haut le rayon de sa base, même accolée plus haut à une
 * maison bâtie sur une arche. La façade y fait une gorge jusqu'au voisin. La cavité la contourne en gardant un mur de `WALL_T` (arc
 * intérieur, puis quart de cercle autour du fond de la gorge) et ne rejoint
 * le voisin qu'en deçà ; carrée jusqu'au bord, elle crevait le mur. Si les
 * gorges des deux coins d'un côté ouvert ne laissent plus de passage
 * (`MIN_PASSAGE`), ce côté est muré comme un mur extérieur.
 */
function innerSectionXZ(shape: HollowShape, radii: CornerRadii, openBound = 0.5 + CSG_EPS): Array<[number, number]> {
  const inner = 0.5 - WALL_T;
  const isRound = (name: CornerName) => radii[name] > 0.001;

  // Côtés ouverts réellement praticables, entre les gorges de leurs deux coins.
  const sides = { ...shape.sides };
  for (const face of ['front', 'back', 'left', 'right'] as const) {
    if (shape.sides[face] !== 'open') continue;
    let passage = 1;
    for (const { name, xSide, zSide } of INNER_CORNERS) {
      if (xSide !== face && zSide !== face) continue;
      const other = xSide === face ? zSide : xSide;
      if (shape.sides[other] === 'open') passage -= shape.pillars[name] ? WALL_T : 0;
      else passage -= isRound(name) ? radii[name] + WALL_T : WALL_T;
    }
    if (passage < MIN_PASSAGE) sides[face] = 'partition';
  }

  const bound = (face: CellFace) => (sides[face] === 'open' ? openBound : inner);
  const xMax = bound('right');
  const xMin = -bound('left');
  const zMax = bound('front');
  const zMin = -bound('back');
  const ARC_SEGS = 8;

  const points: Array<[number, number]> = [];
  for (const { name, sx, sz, xSide, zSide, incomingX } of INNER_CORNERS) {
    const cx = sx > 0 ? xMax : xMin;
    const cz = sz > 0 ? zMax : zMin;
    const xOpen = sides[xSide] === 'open';
    const zOpen = sides[zSide] === 'open';
    const r = !xOpen && !zOpen ? Math.max(0, radii[name] - WALL_T) : 0;

    if (xOpen && zOpen && shape.pillars[name]) {
      const px = sx * inner;
      const pz = sz * inner;
      points.push(
        ...(incomingX
          ? ([
              [cx, pz],
              [px, pz],
              [px, cz],
            ] as Array<[number, number]>)
          : ([
              [px, cz],
              [px, pz],
              [cx, pz],
            ] as Array<[number, number]>)),
      );
    } else if (xOpen !== zOpen && isRound(name)) {
      // Jonction. Repère (u, v) du coin : u vers le côté ouvert, v vers le
      // côté fermé ; points listés du côté fermé vers le côté ouvert.
      const R = radii[name];
      const cuspV = 0.5 - R; // fond de la gorge, sur le bord de la cellule
      const local: Array<[number, number]> = [];
      let start: number;
      if (R - WALL_T > 0.001) {
        // Arc intérieur, parallèle à celui de la façade.
        const o = 0.5 - R;
        const ri = R - WALL_T;
        for (let i = 0; i <= ARC_SEGS; i += 1) {
          const a = Math.PI / 2 - (Math.PI / 2) * (i / ARC_SEGS);
          local.push([o + ri * Math.cos(a), o + ri * Math.sin(a)]);
        }
        start = Math.PI;
      } else {
        // Gorge moins profonde que le mur : le nu du mur rejoint directement le cercle.
        start = Math.PI - Math.asin((inner - cuspV) / WALL_T);
        local.push([0.5 + WALL_T * Math.cos(start), 0.5 - R + WALL_T * Math.sin(start)]);
      }
      // Quart de cercle de rayon WALL_T autour du fond de la gorge, jusqu'au bord de la cellule.
      const CUSP_SEGS = 4;
      for (let i = 1; i <= CUSP_SEGS; i += 1) {
        const a = start + ((1.5 * Math.PI - start) * i) / CUSP_SEGS;
        local.push([0.5 + WALL_T * Math.cos(a), cuspV + WALL_T * Math.sin(a)]);
      }
      // Puis le long du passage, jusqu'au prolongement côté ouvert (au-delà de la cellule).
      local.push([openBound, cuspV - WALL_T]);
      const mapped = local.map(([u, v]): [number, number] => (xOpen ? [sx * u, sz * v] : [sx * v, sz * u]));
      points.push(...(xOpen === incomingX ? mapped.reverse() : mapped));
    } else if (r > 0.001) {
      // Arc du point tangent au côté X (direction (sx, 0)) au point tangent au côté Z (direction (0, sz)).
      const ox = cx - sx * r;
      const oz = cz - sz * r;
      const aX = sx > 0 ? 0 : Math.PI;
      const aZ = aX + (sx * sz > 0 ? Math.PI / 2 : -Math.PI / 2);
      const [a0, a1] = incomingX ? [aX, aZ] : [aZ, aX];
      for (let i = 0; i <= ARC_SEGS; i += 1) {
        const a = a0 + ((a1 - a0) * i) / ARC_SEGS;
        points.push([ox + Math.cos(a) * r, oz + Math.sin(a) * r]);
      }
    } else {
      points.push([cx, cz]);
    }
  }
  return points;
}

/** Prisme vertical de section `sectionXZ` (coordonnées scène), de y0 à y1, percé des polygones `holesXZ`. */
function verticalPrism(
  sectionXZ: Array<[number, number]>,
  y0: number,
  y1: number,
  holesXZ: Array<Array<[number, number]>> = [],
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  // Plan de la shape XY → scène XZ avec z = −y (même convention que shapedBoxGeo).
  sectionXZ.forEach(([x, z], i) => (i === 0 ? shape.moveTo(x, -z) : shape.lineTo(x, -z)));
  shape.closePath();
  for (const holeXZ of holesXZ) {
    const path = new THREE.Path();
    holeXZ.forEach(([x, z], i) => (i === 0 ? path.moveTo(x, -z) : path.lineTo(x, -z)));
    path.closePath();
    shape.holes.push(path);
  }
  const geo = new THREE.ExtrudeGeometry(shape, { depth: y1 - y0, bevelEnabled: false });
  geo.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2));
  geo.applyMatrix4(new THREE.Matrix4().makeTranslation(0, y0, 0));
  return toCreasedNormals(geo, CONTOUR_CREASE_ANGLE);
}

/** Volume qui perce une ouverture de part en part dans le mur de la face `face`. */
function openingCutter({ face, kind, scale }: OpeningSpec): THREE.BufferGeometry {
  const { w, h, y } = OPENING_SIZES[kind];
  const z0 = 0.5 - WALL_T - CSG_EPS;
  const z1 = 0.5 + 0.06;
  const geo = new THREE.BoxGeometry(w * scale, h, z1 - z0);
  geo.applyMatrix4(new THREE.Matrix4().makeTranslation(0, y, (z0 + z1) / 2));
  geo.applyMatrix4(new THREE.Matrix4().makeRotationY(FACE_ROTATION_Y[face]));
  return geo;
}

const csgEvaluator = new Evaluator();
csgEvaluator.attributes = ['position', 'normal'];
csgEvaluator.useGroups = false;

/** Brush CSG sur une COPIE des attributs : le CSG attache un BVH à sa géométrie, jamais à celle du cache. */
function toBrush(geo: THREE.BufferGeometry): Brush {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', geo.getAttribute('position').clone());
  g.setAttribute('normal', geo.getAttribute('normal').clone());
  if (geo.index) g.setIndex(geo.index.clone());
  const brush = new Brush(g);
  brush.updateMatrixWorld();
  return brush;
}

const openingKey = (o: OpeningSpec) => `${o.face[0]}${o.kind[0]}${r3(o.scale)}`;

/** Clé d'un polygone (trémie) : ses sommets au millimètre. */
const polygonKey = (polygon: Polygon | undefined) =>
  polygon ? polygon.map(([x, z]) => `${r3(x)}:${r3(z)}`).join(';') : '';

/**
 * Contour intérieur d'une coque creuse dans le plan XZ (repère de la
 * cellule) : nu des murs, bord de la cellule côté `open`, coins arrondis et
 * piliers d'angle compris — ce que suivent parquet et plafond.
 */
export function innerContourXZ(shape: HollowShape, radii: CornerRadii): Polygon {
  return innerSectionXZ(shape, radii, 0.5);
}

/**
 * Trémies percées dans les dalles d'un bloc creux (escaliers, trappe du
 * grenier), en polygones XZ du repère de la cellule : `floor` dans le
 * plancher (l'escalier de l'étage du dessous débouche ici), `ceiling` dans le
 * plafond (l'escalier de la cellule monte par là). Elles restent à quelques
 * millimètres du nu des murs, pour ne jamais partager un plan avec eux en CSG.
 */
export interface SlabHoles {
  floor?: Polygon;
  ceiling?: Polygon;
}

/**
 * Coque maçonnée d'un bloc creux : le corps plein (`shapedBoxGeo`, même
 * contour qu'avant, pour que pierres et quoins restent alignés) moins le
 * volume intérieur (plancher et plafond `FLOOR_T`, murs `WALL_T`, ouvert
 * vers les voisins creux) moins les
 * ouvertures traversantes et les trémies. CSG calculé une seule fois par combinaison.
 */
export function hollowShellGeo(
  radii: CornerRadii,
  shape: HollowShape,
  openings: OpeningSpec[],
  holes: SlabHoles = {},
): THREE.BufferGeometry {
  const { sides, pillars } = shape;
  const sidesKey = (['front', 'back', 'left', 'right'] as const).map((f) => sides[f][0]).join('');
  const pillarsKey = (['backLeft', 'backRight', 'frontLeft', 'frontRight'] as const)
    .map((c) => (pillars[c] ? 1 : 0))
    .join('');
  const openingsKey = openings.map(openingKey).sort().join(',');
  const holesKey = `${polygonKey(holes.floor)}/${polygonKey(holes.ceiling)}`;
  const key = `hollow|${radiiKey(radii)}|${sidesKey}|${pillarsKey}|${openingsKey}|${holesKey}`;

  return getGeo(key, () => {
    const cutters = [
      verticalPrism(innerSectionXZ(shape, radii), -0.5 + FLOOR_T, 0.5 - FLOOR_T),
      ...openings.map(openingCutter),
      // Trémies : de la cavité (déjà vide) jusqu'au-delà de la face de la dalle.
      ...(holes.floor ? [verticalPrism(holes.floor, -0.5 - CSG_EPS, -0.5 + FLOOR_T + CSG_EPS)] : []),
      ...(holes.ceiling ? [verticalPrism(holes.ceiling, 0.5 - FLOOR_T - CSG_EPS, 0.5 + CSG_EPS)] : []),
    ];
    let result = toBrush(shapedBoxGeo(1, 1, 1, radii));
    for (const cutter of cutters) {
      const next = csgEvaluator.evaluate(result, toBrush(cutter), SUBTRACTION);
      result.geometry.dispose();
      result = next;
      cutter.dispose();
    }

    const src = result.geometry.index ? result.geometry.toNonIndexed() : result.geometry;
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', src.getAttribute('position'));
    out.setAttribute('normal', src.getAttribute('normal'));
    return out;
  });
}

/** Clé du contour intérieur d'une cellule creuse et de sa trémie : ce qui découpe un sol ou un plafond. */
export function hollowKey(radii: CornerRadii, { sides, pillars }: HollowShape, hole?: Polygon): string {
  const sidesKey = (['front', 'back', 'left', 'right'] as const).map((f) => sides[f][0]).join('');
  const pillarsKey = (['backLeft', 'backRight', 'frontLeft', 'frontRight'] as const)
    .map((c) => (pillars[c] ? 1 : 0))
    .join('');
  return `${radiiKey(radii)}|${sidesKey}|${pillarsKey}|${polygonKey(hole)}`;
}

/**
 * `hole`, coins rabattus là où ils dépassent de `section` : une trémie longe
 * les murs à 3 mm près, et son coin carré sortait de l'angle arrondi de la
 * pièce. La triangulation bouchait alors tout le trou, selon son orientation.
 */
function holeWithin(hole: Polygon, section: Polygon): Polygon {
  return hole.flatMap((corner, i) => {
    if (pointInPolygon(corner, section)) return [corner];
    const toward = ([x, z]: Point, cut: number): Point => {
      const [dx, dz] = [x - corner[0], z - corner[1]];
      const ratio = Math.min(0.5, cut / Math.hypot(dx, dz));
      return [corner[0] + dx * ratio, corner[1] + dz * ratio];
    };
    const [before, after] = [hole[(i + hole.length - 1) % hole.length], hole[(i + 1) % hole.length]];
    for (let cut = 0.01; cut < 0.5; cut += 0.01) {
      const ends = [toward(before, cut), toward(after, cut)];
      if (ends.every((end) => pointInPolygon(end, section))) return ends;
    }
    return [corner];
  });
}

/**
 * Nappe horizontale épousant l'intérieur d'une coque creuse (contour arrondi
 * des tours, piliers d'angle compris), arrêtée pile au bord de la cellule
 * côté `open` pour se raccorder sans chevauchement à celle du voisin.
 * Épaisseur `thickness`, de y = 0 à y = thickness, percée de la trémie
 * `hole` s'il y en a une. Sert au parquet et au plafond des intérieurs.
 */
export function hollowSheetGeo(
  radii: CornerRadii,
  shape: HollowShape,
  thickness: number,
  hole?: Polygon,
): THREE.BufferGeometry {
  return getGeo(`sheet|${hollowKey(radii, shape, hole)}|${r3(thickness)}`, () => {
    const section = innerSectionXZ(shape, radii, 0.5);
    const geo = verticalPrism(section, 0, thickness, hole ? [holeWithin(hole, section)] : []);
    geo.computeVertexNormals();
    return geo;
  });
}

/**
 * Prisme vertical de section `section` (polygone XZ, dans un sens ou dans
 * l'autre), de y = 0 à y = `height` : marches dansantes d'un quart tournant.
 */
export function prismGeo(section: Polygon, height: number): THREE.BufferGeometry {
  return getGeo(`prism|${polygonKey(section)}|${r3(height)}`, () => verticalPrism(section, 0, height));
}

/**
 * Marche de vis (escalier en colimaçon) : prisme trapézoïdal entre les rayons
 * `r0` (noyau) et `r1` (bord extérieur), ouvert de `angle` autour de +Z
 * (de −angle/2 à +angle/2, direction (sin a, cos a)), épais de `height`
 * et centré en hauteur — une rotation Y de φ l'oriente vers (sin φ, cos φ).
 */
export function wedgeGeo(r0: number, r1: number, angle: number, height: number): THREE.BufferGeometry {
  return getGeo(`wedge|${r3(r0)}|${r3(r1)}|${r3(angle)}|${r3(height)}`, () => {
    const half = angle / 2;
    const point = (r: number, a: number): [number, number] => [r * Math.sin(a), r * Math.cos(a)];
    return verticalPrism(
      [point(r0, -half), point(r1, -half), point(r1, half), point(r0, half)],
      -height / 2,
      height / 2,
    );
  });
}

// ── Raccord d'angle : comble le coin arrondi d'un voisin ─────────────────────

/**
 * Prisme vertical (y de 0 à `height`) dont la section est le "coin" laissé
 * par un arrondi de rayon `r` : le carré [0, r]² moins le quart de disque
 * centré en (r, r). Le coin carré est à l'origine, le prisme s'étend vers +X
 * et +Z. Sert à faire épouser à une maçonnerie plate (arche, parapet) le
 * contour arrondi d'une tour contre laquelle elle s'appuie.
 */
export function cornerFilletGeo(r: number, height: number): THREE.BufferGeometry {
  return getGeo(`fillet|${r3(r)}|${r3(height)}`, () => {
    const section: Array<[number, number]> = [
      [0, 0],
      [r, 0],
    ];
    // Même découpage que getRoundedRectContourPoints (10 segments par quart) :
    // l'arc du raccord tombe pile sur les sommets du contour de la tour.
    const ARC_SEGS = 10;
    // Arc du point (r, 0) au point (0, r), côté de l'origine (angles 270° → 180°).
    for (let i = 1; i < ARC_SEGS; i += 1) {
      const a = (3 * Math.PI) / 2 - (Math.PI / 2) * (i / ARC_SEGS);
      section.push([r + Math.cos(a) * r, r + Math.sin(a) * r]);
    }
    section.push([0, r]);
    const geo = verticalPrism(section, 0, height);
    geo.computeVertexNormals();
    return geo;
  });
}

// ── Toiture de tour : surfaces entre anneaux homothétiques du contour ───────

/**
 * Contour de la tour dans le plan XZ, avec la même orientation que
 * `shapedBoxGeo` (plan XY de la shape → scène XZ, z = −y) pour que les coins
 * arrondis de la toiture tombent pile sur ceux du mur.
 */
function towerContourXZ(halfSize: number, radii: CornerRadii): Array<[number, number]> {
  return getRoundedRectContourPoints(halfSize, halfSize, radii).map(([x, y]) => [x, -y]);
}

/** Ajoute un triangle en l'orientant pour que sa face regarde du côté de `facing`. */
function pushTriangle(
  positions: number[],
  normals: number[],
  vertices: [THREE.Vector3, THREE.Vector3, THREE.Vector3],
  vertexNormals: [THREE.Vector3, THREE.Vector3, THREE.Vector3],
  facing: THREE.Vector3,
): void {
  const [a, b, c] = vertices;
  const faceNormal = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
  const order = faceNormal.dot(facing) >= 0 ? [0, 1, 2] : [0, 2, 1];
  for (const i of order) {
    positions.push(vertices[i].x, vertices[i].y, vertices[i].z);
    normals.push(vertexNormals[i].x, vertexNormals[i].y, vertexNormals[i].z);
  }
}

/**
 * Bande de toiture de tour : surface réglée entre deux anneaux du contour
 * de la tour, à l'échelle s0 (hauteur y0) et s1 (hauteur y1). s1 = 0 ferme
 * la bande en pointe. Empiler des bandes de pentes différentes donne un
 * profil à coyau (égout évasé puis cône raide), comme les toits de tours en
 * ardoise. Normales analytiques : lisses le long du contour, vives entre
 * deux bandes de pentes différentes (cassure du coyau).
 */
export function spireBandGeo(
  halfSize: number,
  radii: CornerRadii,
  y0: number,
  s0: number,
  y1: number,
  s1: number,
): THREE.BufferGeometry {
  const key = `spire|${r3(halfSize)}|${radiiKey(radii)}|${r3(y0)}|${r3(s0)}|${r3(y1)}|${r3(s1)}`;
  return getGeo(key, () => {
    const contour = towerContourXZ(halfSize, radii);
    const n = contour.length;

    const ring = (s: number, y: number) => contour.map(([x, z]) => new THREE.Vector3(x * s, y, z * s));
    const lower = ring(s0, y0);
    const upper = ring(s1, y1);

    // Normale par colonne : produit vectoriel de la tangente au contour et
    // de la génératrice (lower → upper), orientée vers l'extérieur.
    const columnNormals = contour.map(([x, z], j) => {
      const [xp, zp] = contour[(j - 1 + n) % n];
      const [xn, zn] = contour[(j + 1) % n];
      const tangent = new THREE.Vector3(xn - xp, 0, zn - zp);
      const generatrix = new THREE.Vector3(x * (s1 - s0), y1 - y0, z * (s1 - s0));
      const normal = new THREE.Vector3().crossVectors(tangent, generatrix).normalize();
      if (normal.x * x + normal.z * z < 0) normal.negate();
      return normal;
    });

    const positions: number[] = [];
    const normals: number[] = [];
    for (let j = 0; j < n; j += 1) {
      const k = (j + 1) % n;
      const facing = columnNormals[j].clone().add(columnNormals[k]);
      pushTriangle(
        positions,
        normals,
        [lower[j], lower[k], upper[k]],
        [columnNormals[j], columnNormals[k], columnNormals[k]],
        facing,
      );
      pushTriangle(
        positions,
        normals,
        [lower[j], upper[k], upper[j]],
        [columnNormals[j], columnNormals[k], columnNormals[j]],
        facing,
      );
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    return geo;
  });
}

/** Disque plat du contour de la tour (échelle s, hauteur y), tourné vers le bas : dessous de l'avant-toit. */
export function towerSoffitGeo(halfSize: number, radii: CornerRadii, y: number, s: number): THREE.BufferGeometry {
  return getGeo(`soffit|${r3(halfSize)}|${radiiKey(radii)}|${r3(y)}|${r3(s)}`, () => {
    const contour = towerContourXZ(halfSize, radii).map(([x, z]) => new THREE.Vector3(x * s, y, z * s));
    const center = new THREE.Vector3(0, y, 0);
    const down = new THREE.Vector3(0, -1, 0);
    const positions: number[] = [];
    const normals: number[] = [];
    contour.forEach((point, j) => {
      const next = contour[(j + 1) % contour.length];
      pushTriangle(positions, normals, [center, point, next], [down, down, down], down);
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    return geo;
  });
}

// ── Arche : bloc maçonné évidé par un arc surbaissé ──────────────────────────

/**
 * Cercle de l'intrados d'un arc surbaissé de `span` cases, qui s'appuie sur
 * les bords bas de la rue (x = ±span/2, y = −0.5) et monte de `rise` en son
 * milieu. Coordonnées centrées sur le milieu de l'arche.
 */
export function archCircle(rise: number, span: number): { centerY: number; radius: number; springAngle: number } {
  const halfSpan = span / 2;
  const radius = (halfSpan * halfSpan + rise * rise) / (2 * rise);
  const centerY = -0.5 + rise - radius;
  const springAngle = Math.atan2(-0.5 - centerY, halfSpan); // angle du point d'appui droit
  return { centerY, radius, springAngle };
}

const ARC_SEGMENTS_PER_CELL = 24;

/**
 * Corps de l'arche, tranche n° `slice` (0 = côté x négatif) d'une arche de
 * `span` cases : la cellule entière en maçonnerie, dont le dessous est
 * creusé par l'arc (intrados) — comme un pont ou une porte de ville, et non
 * un portique sur piliers. Profil dans le plan XY (portée selon X), extrudé
 * sur Z (sens du passage), centré sur la cellule.
 */
export function archBodyGeo(rise: number, span = 1, slice = 0): THREE.BufferGeometry {
  return getGeo(`archBody|${r3(rise)}|${span}|${slice}`, () => {
    const { centerY, radius } = archCircle(rise, span);
    const x0 = -span / 2 + slice;
    const x1 = x0 + 1;
    const offset = x0 + 0.5; // centre de la tranche dans le repère de l'arche
    const intrados = (x: number) => Math.max(-0.5, centerY + Math.sqrt(Math.max(0, radius * radius - x * x)));

    const shape = new THREE.Shape();
    shape.moveTo(x1 - offset, intrados(x1));
    shape.lineTo(x1 - offset, 0.5);
    shape.lineTo(x0 - offset, 0.5);
    shape.lineTo(x0 - offset, intrados(x0));
    for (let i = 1; i < ARC_SEGMENTS_PER_CELL; i += 1) {
      const x = x0 + i / ARC_SEGMENTS_PER_CELL;
      shape.lineTo(x - offset, intrados(x));
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false });
    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0, -0.5));
    geo.computeVertexNormals();
    return geo;
  });
}

/** Angle (radians, 0 = +X) du milieu du claveau n° `index` sur `count`. */
function archVoussoirMidAngle(rise: number, span: number, index: number, count: number): number {
  const { springAngle } = archCircle(rise, span);
  return springAngle + ((Math.PI - 2 * springAngle) * (index + 0.5)) / count;
}

/** Abscisse (repère centré sur l'arche) du milieu du claveau n° `index` — sert à le rattacher à une case. */
export function archVoussoirMidX(rise: number, span: number, index: number, count: number): number {
  const { radius } = archCircle(rise, span);
  return Math.cos(archVoussoirMidAngle(rise, span, index, count)) * radius;
}

/**
 * Claveau n° `index` (sur `count`) d'une arche de `span` cases : secteur de
 * couronne autour de l'intrados, d'épaisseur `depth` selon Z, centré en
 * z = 0, dans le repère centré sur l'arche. Un petit jour angulaire sépare
 * les claveaux ; `extraHeight` allonge la clé de voûte.
 */
export function archVoussoirGeo(
  rise: number,
  index: number,
  count: number,
  ringWidth: number,
  depth: number,
  extraHeight = 0,
  span = 1,
): THREE.BufferGeometry {
  const key = `voussoir|${r3(rise)}|${index}|${count}|${r3(ringWidth)}|${r3(depth)}|${r3(extraHeight)}|${span}`;
  return getGeo(key, () => {
    const { centerY, radius, springAngle } = archCircle(rise, span);
    const arc = Math.PI - 2 * springAngle;
    const gap = STONE_JOINT / radius; // même joint que le parement, quel que soit le rayon
    const a0 = springAngle + (arc * index) / count + gap / 2;
    const a1 = springAngle + (arc * (index + 1)) / count - gap / 2;
    const inner = radius;
    const outer = radius + ringWidth + extraHeight;

    const shape = new THREE.Shape();
    const steps = 4;
    for (let i = 0; i <= steps; i += 1) {
      const a = a0 + ((a1 - a0) * i) / steps;
      const point: [number, number] = [Math.cos(a) * inner, centerY + Math.sin(a) * inner];
      if (i === 0) shape.moveTo(...point);
      else shape.lineTo(...point);
    }
    for (let i = steps; i >= 0; i -= 1) {
      const a = a0 + ((a1 - a0) * i) / steps;
      shape.lineTo(Math.cos(a) * outer, centerY + Math.sin(a) * outer);
    }
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0, -depth / 2));
    geo.computeVertexNormals();
    return geo;
  });
}

// ── Cadre percé (fenêtres) : remplace le CSG runtime ─────────────────────────

function roundedRectShape<T extends THREE.Shape | THREE.Path>(target: T, w: number, h: number, r: number): T {
  const hw = w / 2;
  const hh = h / 2;
  const rr = Math.min(r, hw, hh);
  target.moveTo(-hw + rr, -hh);
  target.lineTo(hw - rr, -hh);
  target.absarc(hw - rr, -hh + rr, rr, -Math.PI / 2, 0, false);
  target.lineTo(hw, hh - rr);
  target.absarc(hw - rr, hh - rr, rr, 0, Math.PI / 2, false);
  target.lineTo(-hw + rr, hh);
  target.absarc(-hw + rr, hh - rr, rr, Math.PI / 2, Math.PI, false);
  target.lineTo(-hw, -hh + rr);
  target.absarc(-hw + rr, -hh + rr, rr, Math.PI, Math.PI * 1.5, false);
  return target;
}

/** Divisions d'un quart d'arc de cadre : ExtrudeGeometry en fait le double sur un arc. */
const FRAME_CURVE_SEGMENTS = 2;

/**
 * Plaque rectangulaire arrondie percée d'une ouverture arrondie, extrudée sur
 * Z et centrée. Équivalent visuel du CSG Base−Subtraction utilisé avant pour
 * les cadres de fenêtres, pour une fraction du coût.
 */
export function frameWithHoleGeo(
  outerW: number,
  outerH: number,
  outerR: number,
  innerW: number,
  innerH: number,
  innerR: number,
  depth: number,
): THREE.BufferGeometry {
  const key = `frame|${outerW}|${outerH}|${r3(outerR)}|${innerW}|${innerH}|${r3(innerR)}|${depth}`;
  return getGeo(key, () => {
    const shape = roundedRectShape(new THREE.Shape(), outerW, outerH, outerR);
    shape.holes.push(roundedRectShape(new THREE.Path(), innerW, innerH, innerR));
    // Coins de quelques centimètres : 4 segments par arc suffisent (les 24 par
    // défaut d'ExtrudeGeometry faisaient 1 200 sommets par cadre).
    const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: FRAME_CURVE_SEGMENTS });
    geo.applyMatrix4(new THREE.Matrix4().makeTranslation(0, 0, -depth / 2));
    geo.computeVertexNormals();
    return geo;
  });
}

// ── Pignon de toit (prisme triangulaire) ─────────────────────────────────────

/**
 * Prisme triangulaire du pignon (ex-buildGableGeometry de RoofCell).
 * eaveY/ridgeY en espace local cellule.
 */
export function gableGeo(eaveY: number, ridgeY: number): THREE.BufferGeometry {
  return getGeo(`gable|${r3(eaveY)}|${r3(ridgeY)}`, () => {
    const hw = 0.525; // demi-largeur de base (léger débord)
    const hd = 0.035; // demi-épaisseur

    // Chaque face a ses propres copies de sommets pour des arêtes nettes.
    const pos = new Float32Array([
      // Face avant (z = +hd)
      -hw,
      eaveY,
      hd,
      hw,
      eaveY,
      hd,
      0,
      ridgeY,
      hd,
      // Face arrière (z = -hd)
      hw,
      eaveY,
      -hd,
      -hw,
      eaveY,
      -hd,
      0,
      ridgeY,
      -hd,
      // Dessous
      -hw,
      eaveY,
      hd,
      -hw,
      eaveY,
      -hd,
      hw,
      eaveY,
      -hd,
      hw,
      eaveY,
      hd,
      // Pan gauche
      -hw,
      eaveY,
      hd,
      0,
      ridgeY,
      hd,
      0,
      ridgeY,
      -hd,
      -hw,
      eaveY,
      -hd,
      // Pan droit
      hw,
      eaveY,
      hd,
      hw,
      eaveY,
      -hd,
      0,
      ridgeY,
      -hd,
      0,
      ridgeY,
      hd,
    ]);

    const idx = new Uint16Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 6, 8, 9, 10, 11, 12, 10, 12, 13, 14, 15, 16, 14, 16, 17]);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    geo.computeVertexNormals();
    return geo;
  });
}

// ── Pierre de maçonnerie ─────────────────────────────────────────────────────

/**
 * Joint de mortier entre deux pierres du parement et des petits ouvrages,
 * et entre deux voussoirs (~4 mm) : l'utilisateur veut des pierres aussi
 * jointives que possible. Les chaînes d'angle gardent le leur (QUOIN_JOINT).
 */
export const STONE_JOINT = 0.0012;

/** Côtés d'une pierre qui sont de vrais bords (joint, chanfrein) — les autres sont des coupes internes. */
export const STONE_EDGE = { left: 1, right: 2, top: 4, bottom: 8 } as const;

/** Rayon de l'arête arrondie des pierres du parement : celui des pierres d'angle (roundedBoxGeo à 0,01). */
export const ASHLAR_ROUND = 0.01;
/**
 * Retraits possibles (fraction d'une cote), en progression géométrique : le
 * rayon reste à ±20 % de `ASHLAR_ROUND` et les variantes restent peu
 * nombreuses. Arrondis au centième, elles saturaient le cache de géométries
 * (1 500) : évictions, nouvelles géométries, chunks refusionnés à chaque clic.
 */
const ASHLAR_STEPS = [0.03, 0.045, 0.065, 0.09, 0.13, 0.18, 0.26];
const ASHLAR_SHOULDERS = [0.2, 0.3, 0.42];
const snapTo = (steps: readonly number[], value: number) =>
  steps.reduce((best, step) => (Math.abs(Math.log(step / value)) < Math.abs(Math.log(best / value)) ? step : best));

/**
 * Pierre du parement (masonryParts.ts), taillée comme une pierre d'angle :
 * arête arrondie d'un rayon fixe (`ASHLAR_ROUND`, quelle que soit la taille
 * de la pierre), face plate. Bloc unité mis à l'échelle (largeur, hauteur,
 * épaisseur) : les retraits sont donc donnés en fraction de chaque cote,
 * pris sur une courte échelle (`ASHLAR_STEPS`) pour garder peu de variantes. Trois anneaux : dos,
 * épaulement (normales vers le côté), face (normales vers l'avant) — entre
 * les deux, l'éclairage tourne d'un quart de tour comme sur l'arrondi d'un
 * roundedBoxGeo à un segment. Le parement bombé de `stoneBlockGeo` (normales
 * de face inclinées vers les bords, arrondi proportionnel à la pierre) se
 * lisait comme un large chanfrein et creusait les joints. 12 sommets ;
 * `rigidNormals` obligatoire, comme pour `stoneBlockGeo`.
 */
export function ashlarStoneGeo(mask: number, width: number, height: number, thickness: number): THREE.BufferGeometry {
  const fraction = (length: number) => snapTo(ASHLAR_STEPS, ASHLAR_ROUND / length);
  const insetX = fraction(width);
  const insetY = fraction(height);
  const shoulder = 0.5 - snapTo(ASHLAR_SHOULDERS, ASHLAR_ROUND / thickness);
  return getGeo(`ashlar|${mask}|${insetX}|${insetY}|${shoulder}`, () =>
    blockWithEdges(mask, insetX, insetY, [
      { z: -0.5, inset: 0, tilt: 1, forward: 0 },
      { z: shoulder, inset: 0, tilt: 1, forward: 0 },
      { z: 0.5, inset: 1, tilt: 0, forward: 1 },
    ]),
  );
}

/** Retrait de la face avant sur un bord, en fraction de la largeur / de la hauteur du bloc. */
const STONE_INSET_X = 0.06;
const STONE_INSET_Y = 0.1;
/** Cote (bloc unité, dos à −0,5 et face à +0,5) où le flanc droit laisse place à l'arrondi. */
const STONE_SHOULDER_Z = 0.08;

/**
 * Bloc unité d'une pierre de parement (masonryParts.ts la met à l'échelle) :
 * dos en z = −0,5 (dans le mur), flancs droits jusqu'à l'épaulement, puis
 * une face avant en retrait sur les côtés `mask` (STONE_EDGE). Les normales
 * ne sont pas celles des facettes : elles sont lissées d'un anneau à l'autre
 * — tournées vers l'extérieur sur l'épaulement, à mi-chemin sur le pourtour
 * de la face —, ce qui donne à l'éclairage une pierre aux arêtes arrondies et
 * au parement légèrement bombé pour 12 sommets seulement. Elles sont écrites
 * pour le bloc à sa taille finale : le part doit porter `rigidNormals` (la
 * mise à l'échelle, très inégale, les aplatirait toutes vers l'avant).
 *
 * Un côté hors masque est une coupe interne (pierre à cheval sur deux
 * cellules, tronçon d'arc) : ni retrait, ni flanc, ni inclinaison de normale,
 * le morceau voisin s'y raccorde bord à bord, sans arête visible. Pas de dos.
 * 16 variantes en cache.
 */
export function stoneBlockGeo(mask: number): THREE.BufferGeometry {
  return getGeo(`stoneBlock|${mask}`, () =>
    blockWithEdges(mask, STONE_INSET_X, STONE_INSET_Y, [
      { z: -0.5, inset: 0, tilt: 1, forward: 0 },
      { z: STONE_SHOULDER_Z, inset: 0, tilt: 1, forward: 0.75 },
      { z: 0.5, inset: 1, tilt: 0.42, forward: 1 },
    ]),
  );
}

/** Silhouettes de pavé par combinaison de bords (voir `cobbleGeo`). */
export const COBBLE_SHAPES = 6;
/** Coins abattus d'un pavé, en fraction de sa taille : du moins au plus. */
const COBBLE_CORNER = [0.08, 0.24];
/** Irrégularité de son contour, vers l'intérieur. */
const COBBLE_WOBBLE = 0.04;
/** Retrait du dessus, du pied au sommet du pavé. */
const COBBLE_INSET = 0.07;

/**
 * Bloc unité d'un pavé (pavingParts.ts), dessus en z = +0,5 : huit côtés aux
 * coins abattus et au contour inégal (`shape`, 0 à COBBLE_SHAPES − 1), un
 * dessus en retrait, des normales qui tournent du bord vers le haut — un
 * galet usé, en 16 sommets. Avec quatre coins vifs, une rue de petits pavés
 * ressemblait à un clavier. `double` : pavé sur deux rangs, mêmes arrondis.
 * Mêmes règles que `stoneBlockGeo` : `mask`, `rigidNormals` ; un côté hors
 * masque est une coupe droite, raccordée au morceau voisin.
 */
export function cobbleGeo(mask: number, shape = 0, double = false): THREE.BufferGeometry {
  return getGeo(`cobble|${mask}|${shape}|${double}`, () => {
    const random = (k: number) => {
      const v = Math.sin(shape * 127.1 + k * 311.7) * 43758.5453;
      return v - Math.floor(v);
    };
    const tall = double ? 0.5 : 1;
    const outline: Array<[x: number, y: number, edgeX: boolean, edgeY: boolean]> = [];
    const corners: Array<[-1 | 1, -1 | 1]> = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ];
    corners.forEach(([sx, sy], k) => {
      const edgeX = (mask & (sx < 0 ? STONE_EDGE.left : STONE_EDGE.right)) !== 0;
      const edgeY = (mask & (sy < 0 ? STONE_EDGE.bottom : STONE_EDGE.top)) !== 0;
      if (!edgeX || !edgeY) {
        outline.push([sx * 0.5, sy * 0.5, edgeX, edgeY]);
        return;
      }
      const cut = COBBLE_CORNER[0] + (COBBLE_CORNER[1] - COBBLE_CORNER[0]) * random(k);
      const beside: (typeof outline)[number] = [
        sx * (0.5 - COBBLE_WOBBLE * random(k + 4)),
        sy * (0.5 - cut * tall),
        true,
        true,
      ];
      const across: (typeof outline)[number] = [
        sx * (0.5 - cut),
        sy * (0.5 - COBBLE_WOBBLE * tall * random(k + 8)),
        true,
        true,
      ];
      // Contour parcouru dans le sens direct, vu du dessus.
      outline.push(...(sx === sy ? [beside, across] : [across, beside]));
    });
    const positions: number[] = [];
    const normals: number[] = [];
    const normal = new THREE.Vector3();
    for (const top of [false, true]) {
      for (const [x, y, edgeX, edgeY] of outline) {
        positions.push(
          edgeX && top ? x - Math.sign(x) * COBBLE_INSET : x,
          edgeY && top ? y - Math.sign(y) * COBBLE_INSET * tall : y,
          top ? 0.5 : -0.5,
        );
        const lean = top ? 0.7 : 2;
        normal.set(edgeX ? x * lean : 0, edgeY ? y * lean : 0, top ? 1 : 0.5).normalize();
        normals.push(normal.x, normal.y, normal.z);
      }
    }
    const n = outline.length;
    const index: number[] = [];
    for (let k = 1; k < n - 1; k += 1) index.push(n, n + k, n + k + 1);
    for (let k = 0; k < n; k += 1) {
      const next = (k + 1) % n;
      // Ni flanc ni arrondi le long d'une coupe interne.
      if (!outline[k][2] && !outline[next][2] && Math.sign(outline[k][0]) === Math.sign(outline[next][0])) continue;
      if (!outline[k][3] && !outline[next][3] && Math.sign(outline[k][1]) === Math.sign(outline[next][1])) continue;
      index.push(k, next, n + next, k, n + next, n + k);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setIndex(index);
    return geo;
  });
}

/** Contours d'ourlet de terre en cache (voir `earthHemGeo`). */
export const EARTH_HEMS = 8;
/** Avancée de l'ourlet : à ses bouts (communs à tous, ils se raccordent), et entre eux. */
const HEM_END = 0.07;
const HEM_REACH = [0.02, 0.17];
const HEM_POINTS = 6;

/**
 * Ourlet du lit de pose des pavés (pavingParts.ts), long de 1 selon x : il
 * descend du bord du lit (z = 0, y = 0) jusque sous le sol (y = −`drop`) en un
 * contour déchiqueté. Sans lui, la terre s'arrêtait net, en marche droite.
 */
export function earthHemGeo(shape: number, drop: number): THREE.BufferGeometry {
  return getGeo(`hem|${shape}|${r3(drop)}`, () => {
    const positions: number[] = [];
    const normals: number[] = [];
    const index: number[] = [];
    for (let i = 0; i <= HEM_POINTS; i += 1) {
      const v = Math.sin(shape * 91.7 + i * 47.3) * 43758.5453;
      const inside = i > 0 && i < HEM_POINTS;
      const reach = inside ? HEM_REACH[0] + (HEM_REACH[1] - HEM_REACH[0]) * (v - Math.floor(v)) : HEM_END;
      const x = i / HEM_POINTS - 0.5;
      positions.push(x, 0, 0, x, -drop, reach);
      normals.push(0, 1, 0, 0, 1, 0);
      if (i > 0) index.push(2 * i - 2, 2 * i - 1, 2 * i + 1, 2 * i - 2, 2 * i + 1, 2 * i);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setIndex(index);
    return geo;
  });
}

/** Anneau d'un bloc à bords (voir `blockWithEdges`) : cote, part du retrait, normale (vers le côté, vers l'avant). */
interface BlockRing {
  z: number;
  inset: number;
  tilt: number;
  forward: number;
}

/**
 * Bloc unité à trois anneaux de quatre sommets (dos, épaulement, face) dont
 * la face recule de `insetX` / `insetY` sur les côtés `mask` : partagé par
 * `stoneBlockGeo` et `ashlarStoneGeo`, qui ne diffèrent que par leurs anneaux.
 */
function blockWithEdges(mask: number, insetX: number, insetY: number, rings: BlockRing[]): THREE.BufferGeometry {
  const left = (mask & STONE_EDGE.left) !== 0;
  const right = (mask & STONE_EDGE.right) !== 0;
  const top = (mask & STONE_EDGE.top) !== 0;
  const bottom = (mask & STONE_EDGE.bottom) !== 0;

  // Trois anneaux de quatre sommets (bas-gauche, bas-droite, haut-droite,
  // haut-gauche) : dos, épaulement, face. `tilt` : part de la normale
  // tournée vers l'extérieur du côté ; `forward` : part tournée vers l'avant.
  const corners: Array<[-1 | 1, -1 | 1]> = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const normal = new THREE.Vector3();
  for (const ring of rings) {
    for (const [sx, sy] of corners) {
      const edgeX = sx < 0 ? left : right;
      const edgeY = sy < 0 ? bottom : top;
      positions.push(
        sx * (0.5 - (edgeX ? insetX * ring.inset : 0)),
        sy * (0.5 - (edgeY ? insetY * ring.inset : 0)),
        ring.z,
      );
      normal.set(edgeX ? sx * ring.tilt : 0, edgeY ? sy * ring.tilt : 0, ring.forward);
      if (normal.lengthSq() === 0) normal.set(0, 0, 1);
      normal.normalize();
      normals.push(normal.x, normal.y, normal.z);
    }
  }

  // Faces : avant, puis pour chaque côté qui est un vrai bord, le flanc
  // (dos → épaulement) et l'arrondi (épaulement → face).
  const index: number[] = [8, 9, 10, 8, 10, 11];
  const sides: Array<[number, number, boolean]> = [
    [0, 1, bottom],
    [1, 2, right],
    [2, 3, top],
    [3, 0, left],
  ];
  for (const [a, b, edge] of sides) {
    if (!edge) continue;
    for (const base of [0, 4]) {
      index.push(base + a, base + b, base + 4 + b, base + a, base + 4 + b, base + 4 + a);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setIndex(index);
  return geo;
}
