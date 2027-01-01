/**
 * Fusion des parts d'un groupe en une géométrie compacte, et empreinte de ce
 * que la fusion en lit : un nouveau champ lu par `mergeParts` s'ajoute à
 * `partDigest`, sinon un chunk modifié garderait son ancienne géométrie.
 */

import * as THREE from 'three';
import { bend } from '../town';
import { bendFlat } from './bendGeometry';
import { CLOTH_ANGLE_STEPS } from './motion';
import type { Part, PositionedPart } from './parts';

/** Part et son empreinte, calculée au premier besoin. */
type DigestedPart = PositionedPart & { digest: [number, number] | null };

/** Empreinte (2 × 32 bits, FNV-1a et variante) de tout ce que `mergeParts` lit dans les parts d'un chunk. */
export function hashParts(parts: DigestedPart[]): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (const p of parts) {
    const [d1, d2] = partDigest(p);
    h1 = Math.imul(h1 ^ d1, 0x01000193);
    h2 = Math.imul(h2 ^ d2, 0x5bd1e995) ^ (h2 >>> 15);
  }
  return `${parts.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
}

const digestFloat = new Float64Array(1);
const digestWords = new Uint32Array(digestFloat.buffer);

/** Empreinte d'un part, calculée une fois : un part n'est plus modifié après le collecteur. */
function partDigest(p: DigestedPart): [number, number] {
  if (p.digest) return p.digest;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  const mix = (word: number) => {
    h1 = Math.imul(h1 ^ word, 0x01000193);
    h2 = Math.imul(h2 ^ word, 0x5bd1e995) ^ (h2 >>> 15);
  };
  const num = (value: number) => {
    digestFloat[0] = value;
    mix(digestWords[0]);
    mix(digestWords[1]);
  };
  num(p.geo.id);
  for (const e of p.matrix.elements) num(e);
  for (let i = 0; i < p.color.length; i += 1) mix(p.color.charCodeAt(i));
  num(p.cellCenter.x);
  num(p.cellCenter.y);
  num(p.cellCenter.z);
  num(p.spawn);
  num(p.fallHeight);
  num(p.interiorMode);
  num(p.lampDx);
  num(p.lampDz);
  num(p.sectors);
  mix(p.rigidNormals ? 1 : 0);
  if (p.door) for (const v of [...p.door.hinge, ...p.door.center, p.door.sign]) num(v);
  p.digest = [h1, h2];
  return p.digest;
}

/** Un part avec une matrice non-finie (NaN/Infinity) corromprait tout le groupe fusionné. */
function isFinitePart(p: Part): boolean {
  const e = p.matrix.elements;
  for (let i = 0; i < 16; i++) {
    if (!Number.isFinite(e[i])) return false;
  }
  return true;
}

/** Orientation (modulo un demi-tour) de la normale d'un drap, en monde, en crans de `CLOTH_ANGLE_STEPS`. */
function clothAngleCode({ matrix, sectors }: PositionedPart): number {
  const e = matrix.elements;
  let [x, z] = [e[8], e[10]];
  if (sectors) {
    const [, , sin, cos] = bend(e[12], e[14], sectors);
    [x, z] = [x * cos + z * sin, z * cos - x * sin];
  }
  const steps = Math.round((Math.atan2(z, x) / Math.PI) * CLOTH_ANGLE_STEPS);
  return ((steps % CLOTH_ANGLE_STEPS) + CLOTH_ANGLE_STEPS) % CLOTH_ANGLE_STEPS;
}

/**
 * Fusionne des parts en un BufferGeometry unique, en écrivant directement
 * dans des tableaux typés (pas de clone de géométrie intermédiaire). Les
 * géométries sources (cache) sont indexées avec position + normal : leur
 * index est recopié, décalé.
 *
 * Format compact — 33 octets par sommet au lieu de 56 :
 *  - position : Float32 × 3 ;
 *  - normal   : Int8 normalisé × 3 (précision 1/127, invisible à l'éclairage) ;
 *  - color    : Uint8 normalisé × 3 (couleur plate par part, × l'attribut
 *    `shade` de la géométrie si elle en a un : sols, ombres de contact) ;
 *  - aCell    : Int16 × 4 = (pivot de la cellule : x et z × 64, y × 100 ; w) avec
 *    w = code × 4 + mode d'éclairage intérieur (0, 1 coque, 2 aménagement) ;
 *    code = hauteur de chute × 100 (mode 0) ou décalage vers le chandelier
 *    de la pièce, (dx + 16) × 32 + (dz + 16) (mode > 0 : une pièce ne tombe pas) ;
 *    pour le linge, pivot = point d'accroche et code = orientation (motion.ts).
 *    En plan les pivots sont sur des demi-unités (toWorldPosition), exacts ;
 *    au 64e d'unité dans une ville ronde, où la géométrie est courbée ici ; en
 *    hauteur, au centième (niveau du bâtiment sur un terrain en pente, voir
 *    ground.ts) : exacts ; lu en flottants par le shader (growMaterial.ts) ;
 *  - aSpawn   : Float32 (horodatage en secondes, a besoin de la précision).
 */
export function mergeParts(allParts: PositionedPart[]): THREE.BufferGeometry {
  const parts = allParts.filter(isFinitePart);
  if (parts.length !== allParts.length) {
    console.warn(`buildVillage: ${allParts.length - parts.length} part(s) ignoré(s) (matrice non-finie)`);
  }

  let total = 0;
  let indexTotal = 0;
  for (const p of parts) {
    const count = p.geo.attributes.position.count;
    total += count;
    indexTotal += p.geo.index?.count ?? count;
  }

  // Index 16 bits tant qu'il suffit (chunks modestes), 32 sinon.
  const indices = total <= 0xffff ? new Uint16Array(indexTotal) : new Uint32Array(indexTotal);
  const positions = new Float32Array(total * 3);
  const normals = new Int8Array(total * 3);
  const colors = new Uint8Array(total * 3);
  const cellData = new Int16Array(total * 4);
  const spawns = new Float32Array(total);

  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  const color = new THREE.Color();
  const normalMatrix = new THREE.Matrix3();

  let offset = 0;
  let indexOffset = 0;
  for (const p of parts) {
    const posAttr = p.geo.attributes.position;
    const norAttr = p.geo.attributes.normal;
    const count = posAttr.count;

    const index = p.geo.index;
    if (index) {
      for (let i = 0; i < index.count; i++) indices[indexOffset + i] = offset + index.getX(i);
      indexOffset += index.count;
    } else {
      for (let i = 0; i < count; i++) indices[indexOffset + i] = offset + i;
      indexOffset += count;
    }

    if (p.rigidNormals) {
      // Rotation seule : les colonnes de la matrice, ramenées à l'unité.
      normalMatrix.setFromMatrix4(p.matrix);
      const e = normalMatrix.elements;
      for (let column = 0; column < 3; column += 1) {
        const length = Math.hypot(e[column * 3], e[column * 3 + 1], e[column * 3 + 2]) || 1;
        for (let row = 0; row < 3; row += 1) e[column * 3 + row] /= length;
      }
    } else {
      normalMatrix.getNormalMatrix(p.matrix);
    }
    color.set(p.color);
    const r = Math.round(color.r * 255);
    const g = Math.round(color.g * 255);
    const b = Math.round(color.b * 255);
    // Linge : le pivot est le point d'accroche du drap, et le code son orientation (motion.ts).
    const pivot = p.mat.cloth ? v.setFromMatrixPosition(p.matrix) : p.cellCenter;
    const [pivotX, pivotZ] = p.sectors ? bend(pivot.x, pivot.z, p.sectors) : [pivot.x, pivot.z];
    const cx = Math.round(pivotX * 64);
    const cy = Math.round(pivot.y * 100);
    const cz = Math.round(pivotZ * 64);
    // w = code × 4 + mode d'éclairage intérieur (décodé dans growMaterial.ts).
    // Code : hauteur de chute × 100 hors pièces (seuls les toits tombent) ;
    // dans une pièce, le décalage vers son chandelier ((dx+16) × 32 + dz+16).
    const fall =
      p.interiorMode > 0
        ? ((p.lampDx + 16) * 32 + (p.lampDz + 16)) * 4 + p.interiorMode
        : (p.mat.cloth ? clothAngleCode(p) : Math.round(p.fallHeight * 100)) * 4;

    for (let i = 0; i < count; i++) {
      const o = (offset + i) * 3;

      v.fromBufferAttribute(posAttr, i).applyMatrix4(p.matrix);
      let sin = 0;
      let cos = 1;
      if (p.sectors) [v.x, v.z, sin, cos] = bendFlat(v.x, v.z, p.sectors);
      positions[o] = v.x;
      positions[o + 1] = v.y;
      positions[o + 2] = v.z;

      n.fromBufferAttribute(norAttr, i).applyMatrix3(normalMatrix).normalize();
      if (p.sectors) n.set(n.x * cos + n.z * sin, n.y, n.z * cos - n.x * sin);
      normals[o] = Math.round(n.x * 127);
      normals[o + 1] = Math.round(n.y * 127);
      normals[o + 2] = Math.round(n.z * 127);

      colors[o] = r;
      colors[o + 1] = g;
      colors[o + 2] = b;

      const c = (offset + i) * 4;
      cellData[c] = cx;
      cellData[c + 1] = cy;
      cellData[c + 2] = cz;
      cellData[c + 3] = fall;

      spawns[offset + i] = p.spawn;
    }
    // Teinte par sommet (motifs de sol, ombres de contact) : multiplie la couleur du part.
    const shade = p.geo.attributes.shade;
    if (shade) {
      for (let i = 0; i < count; i++) {
        const o = (offset + i) * 3;
        const k = shade.getX(i);
        colors[o] = Math.min(255, Math.round(color.r * 255 * k));
        colors[o + 1] = Math.min(255, Math.round(color.g * 255 * k));
        colors[o + 2] = Math.min(255, Math.round(color.b * 255 * k));
      }
    }
    offset += count;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3, true));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3, true));
  geometry.setAttribute('aCell', new THREE.BufferAttribute(cellData, 4));
  geometry.setAttribute('aSpawn', new THREE.BufferAttribute(spawns, 1));
  return geometry;
}
