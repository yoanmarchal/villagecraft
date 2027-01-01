/**
 * Coques creuses des maisons : bloc − volume intérieur − ouvertures (CSG), et nappes de sol et de plafond.
 */

import * as THREE from 'three';
import { Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import { meters } from '../../config/scale';
import { FACE_ROTATION_Y, type CellFace, type CornerRadii, type HollowShape } from '../../utils/cellUtils';
import { pointInPolygon, type Point, type Polygon } from '../../utils/polygon';
import { getGeo, r3 } from '../geometryCache';
import { polygonKey, radiiKey, shapedBoxGeo, verticalPrism } from './prisms';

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
