/**
 * Pipeline "parts" — cœur du rendu génératif performant.
 *
 * Chaque type de cellule est un builder pur qui émet des `Part` :
 *   { géométrie (cachée, partagée), matrice locale, couleur, spec matériau }.
 * Le collecteur (buildVillage.ts) fusionne ensuite tous les parts par groupe
 * de matériau en un seul BufferGeometry avec couleurs par vertex.
 *
 * Résultat : quelques draw calls pour tout le village, reconstruits
 * uniquement quand la grille change (add/remove), jamais par frame.
 */

import * as THREE from 'three';

export interface MaterialSpec {
  roughness: number;
  metalness?: number;
  transparent?: boolean;
  opacity?: number;
  /**
   * Pièce qui s'allume le soir (vitres, meurtrières) : son groupe fusionné
   * reçoit une émission chaude réglée par `windowGlow`, sans reconstruction.
   */
  glow?: boolean;
  /**
   * Dessine aussi le dos des faces. Réservé au corps des coques creuses :
   * une caméra qui entre dans l'épaisseur d'un mur ou d'un plancher (8 / 6 cm,
   * moins que le plan proche) verrait sinon à travers, faces arrière éliminées.
   */
  doubleSide?: boolean;
  /**
   * Fond de mur maçonné (coque des blocs, corps des arches, noyau des
   * parapets, merlons et souches) : ses faces verticales extérieures sont
   * teintées en mortier par le shader (surfaceDetail.ts). Il ne se voit
   * qu'entre les pierres, qui sont de vrais blocs posés devant lui
   * (masonryParts.ts). Jamais sur les menuiseries, pierres de taille, cadres…
   */
  masonry?: boolean;
  /**
   * Linge, qui bouge au vent quand la scène est animée (motion.ts) : groupe à part,
   * pour que le reste du village n'en paie rien. Géométrie pendue sous son origine (`clothGeo`).
   */
  cloth?: boolean;
}

/**
 * Part éclairé par la lampe de la pièce (voir growMaterial.ts), dans une
 * cellule creuse seulement :
 *  - `room`  : aménagement intérieur (parquet, plafond, poutre, chandelier,
 *    mobilier) — toutes ses faces tournées vers la lampe ;
 *  - `shell` : la coque, qui a aussi des faces extérieures — seules celles
 *    de la cavité (hors épaisseur des murs) sont éclairées.
 * Tout le reste (pierres, chaînages, cadres…) ne l'est jamais : une face
 * extérieure n'a pas à recevoir la lumière d'une pièce.
 */
export type InteriorKind = 'room' | 'shell';

export interface Part {
  /** Géométrie issue du cache (geometryCache.ts) — ne JAMAIS la muter. */
  geo: THREE.BufferGeometry;
  /** Transformation locale à la cellule (le collecteur pré-multiplie la position monde). */
  matrix: THREE.Matrix4;
  color: string;
  mat: MaterialSpec;
  interior?: InteriorKind;
  /**
   * Normales de la géométrie écrites pour le part à sa taille finale : la
   * fusion ne leur applique que la rotation de `matrix`, pas sa mise à
   * l'échelle (pierres de parement : un bloc unité aux normales lissées,
   * étiré très inégalement — voir `stoneBlockGeo`).
   */
  rigidNormals?: boolean;
  /**
   * Pièce mobile d'une porte (vantail, planches, pentures, anneau) : rendue
   * à part, un groupe par porte, que la page fait pivoter (voir doors.ts).
   */
  door?: DoorHinge;
  /**
   * Meuble, cheminée, puits… : un obstacle pour le promeneur. Les parts qui
   * partagent le même objet forment UNE boîte (leur emprise englobante), voir
   * `asObstacle` et walk/cellColliders.ts.
   */
  obstacle?: Obstacle;
  /**
   * Détail fin (pierres du parement, tuiles, ardoises, pavés, meubles) : rangé
   * dans un groupe à part de son chunk, que la page masque au loin (voir
   * VillageMeshes, `detailMinPixels`). Ce qu'il recouvre doit rester juste sans
   * lui : une base à la couleur moyenne du détail, dessous.
   */
  lod?: 'detail';
}

/** Marque des parts comme détail fin, masqué au loin (voir `Part.lod`). */
export function asDetail(parts: Part[]): Part[] {
  for (const p of parts) p.lod = 'detail';
  return parts;
}

/** Identité d'un obstacle : les parts qui la partagent sont englobés ensemble. */
export interface Obstacle {
  readonly obstacle: true;
}

/** Fait des parts un seul obstacle pour le promeneur (leur boîte englobante). */
export function asObstacle(parts: Part[]): Part[] {
  const obstacle: Obstacle = { obstacle: true };
  for (const p of parts) p.obstacle = obstacle;
  return parts;
}

/**
 * Charnière d'une porte, en repère de cellule (le collecteur la passe en
 * monde) : axe vertical par `hinge`, ouverture vers l'intérieur dans le sens
 * `sign` (rotation autour de +y) ; `center` = milieu de l'ouverture.
 */
export interface DoorHinge {
  hinge: Vec3;
  center: Vec3;
  sign: 1 | -1;
}

/** Marque des parts comme intérieurs (voir `InteriorKind`). */
export function asInterior(kind: InteriorKind, parts: Part[]): Part[] {
  for (const p of parts) p.interior = kind;
  return parts;
}

/**
 * Part positionné dans le monde par le collecteur (buildVillage.ts), avec le
 * pivot et l'horodatage de sa cellule — sert à rejouer l'animation
 * d'apparition/transition par cellule dans le vertex shader (growMaterial.ts).
 */
export interface PositionedPart extends Part {
  cellCenter: THREE.Vector3;
  spawn: number;
  /** > 0 pour les toits : tombe de cette hauteur au lieu de "gonfler" depuis le pivot. */
  fallHeight: number;
  /**
   * Éclairage de la pièce (growMaterial.ts) : 0 aucun, 1 coque (cavité
   * seulement), 2 aménagement. Non nul seulement dans une cellule creuse.
   */
  interiorMode: 0 | 1 | 2;
  /** Décalage (en cases) vers la cellule du chandelier qui éclaire la pièce (voir roomLamps.ts). */
  lampDx: number;
  lampDz: number;
  /** Ville ronde (town.ts) : secteurs du tour où courber ce part, posé dans la bande droite ; 0 : tel quel. */
  sectors: number;
}

export type Vec3 = [number, number, number];

/**
 * Quantifie roughness/metalness au 0.05 près pour limiter le nombre de
 * groupes de matériaux (donc de draw calls) sans différence visible.
 */
const quantize = (v: number) => Math.round(v * 20) / 20;

export function matKey(m: MaterialSpec): string {
  const t = m.transparent ? `t${m.opacity ?? 1}` : 'o';
  return `${quantize(m.roughness)}|${quantize(m.metalness ?? 0)}|${t}${m.glow ? '|glow' : ''}${m.doubleSide ? '|ds' : ''}${m.masonry ? '|m' : ''}${m.cloth ? '|cloth' : ''}`;
}

const _euler = new THREE.Euler();
const _quat = new THREE.Quaternion();
const _pos = new THREE.Vector3();
const _scl = new THREE.Vector3();

/** Matrice T·R·S à partir de position / rotation (euler XYZ) / scale. */
export function xform(pos: Vec3 = [0, 0, 0], rot: Vec3 = [0, 0, 0], scale: Vec3 = [1, 1, 1]): THREE.Matrix4 {
  _euler.set(rot[0], rot[1], rot[2]);
  _quat.setFromEuler(_euler);
  _pos.set(pos[0], pos[1], pos[2]);
  _scl.set(scale[0], scale[1], scale[2]);
  return new THREE.Matrix4().compose(_pos, _quat, _scl);
}

/** Compose des matrices parent → enfant (équivalent des groupes imbriqués JSX). */
export function mul(first: THREE.Matrix4, ...rest: THREE.Matrix4[]): THREE.Matrix4 {
  const out = first.clone();
  for (const m of rest) out.multiply(m);
  return out;
}

export function part(
  geo: THREE.BufferGeometry,
  color: string,
  mat: MaterialSpec,
  matrix: THREE.Matrix4 = new THREE.Matrix4(),
): Part {
  return { geo, matrix, color, mat };
}
