/**
 * Formes des arbres (Trees.tsx), en trois niveaux de détail : de près, un
 * vrai feuillage — des feuilles une à une autour d'un cœur sombre, des
 * branches de sapin ; à mi-distance des masses ; au loin une silhouette.
 *
 * Couleurs par sommet, assombries vers le bas et le cœur (fausse occlusion).
 * Les normales du feuillage partent du centre du houppier, pas de la feuille :
 * il s'éclaire comme un volume, sans papillotement.
 */

import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { ROCK_SIZE, TREE_TRUNKS, type LandscapeKind, type TreeKind, type UndergrowthKind } from './landscape';

export interface TreeShapes {
  /** Du plus détaillé au plus simple, voir `LOD_DISTANCES`. */
  levels: readonly [THREE.BufferGeometry, THREE.BufferGeometry, THREE.BufferGeometry];
  /** Porte l'ombre de tous les niveaux, un peu en retrait du feuillage pour ne pas le tacher ; `null` : trop fin pour la carte. */
  shadow: THREE.BufferGeometry | null;
}

/** Distance caméra où finit le niveau 0, puis le niveau 1. */
export const LOD_DISTANCES: Record<LandscapeKind, readonly [number, number]> = {
  broadleaf: [20, 46],
  slender: [20, 46],
  conifer: [20, 46],
  pine: [20, 46],
  bush: [9, 21],
  rock: [14, 28],
  grass: [8, 18],
  bloom: [8, 18],
};

const TRUNK_COLOR = new THREE.Color('#564c40');
const BROADLEAF_COLOR = new THREE.Color('#5f7d3c');
const CONIFER_COLOR = new THREE.Color('#466b49');
const PINE_COLOR = new THREE.Color('#587a52');
const PINE_TRUNK_COLOR = new THREE.Color('#74563f');

const { smoothstep } = THREE.MathUtils;

/** Pseudo-aléatoire stable (jamais Math.random : géométrie identique d'un montage à l'autre). */
const hash = (x: number, y: number, z: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Bosses lisses (somme de sinus) : un houppier modelé, pas hérissé. */
const lump = (x: number, y: number, z: number) =>
  Math.sin(x * 5.3 + y * 1.7) * Math.sin(y * 4.1 + z * 2.3) * Math.sin(z * 4.7 + x * 1.3);

/** Colore tous les sommets ; `shade(y)` module la luminosité selon la hauteur. */
function paint(geometry: THREE.BufferGeometry, color: THREE.Color, shade: (y: number) => number = () => 1) {
  const position = geometry.attributes.position;
  const colors = new Float32Array(position.count * 3);
  for (let i = 0; i < position.count; i += 1) {
    const k = shade(position.getY(i));
    colors.set([color.r * k, color.g * k, color.b * k], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geometry;
}

/** Fusionne des volumes : position + couleur, soudés, normales lissées. */
function solid(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  for (const part of parts) {
    part.deleteAttribute('uv');
    part.deleteAttribute('normal');
  }
  const flat = parts.map((part) => (part.index ? part.toNonIndexed() : part));
  const merged = mergeVertices(mergeGeometries(flat));
  merged.computeVertexNormals();
  for (const part of [...parts, ...flat]) part.dispose();
  return merged;
}

/** Feuillage en petites facettes : sommets, normales et teintes écrits un à un. */
class Foliage {
  private positions: number[] = [];
  private normals: number[] = [];
  private colors: number[] = [];
  private index: number[] = [];

  /** Ajoute un éventail de triangles (`points[0]` = pivot) d'une seule teinte et d'une seule normale. */
  fan(points: THREE.Vector3[], normal: THREE.Vector3, color: THREE.Color, shades: number[]): void {
    const first = this.positions.length / 3;
    points.forEach((p, i) => {
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(normal.x, normal.y, normal.z);
      this.colors.push(color.r * shades[i], color.g * shades[i], color.b * shades[i]);
      if (i >= 2) this.index.push(first, first + i - 1, first + i);
    });
  }

  build(): THREE.BufferGeometry {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geometry.setIndex(this.index);
    return geometry;
  }
}

/** Réunit un volume et son feuillage (mêmes attributs, normales gardées telles quelles). */
function withFoliage(volume: THREE.BufferGeometry, foliage: Foliage): THREE.BufferGeometry {
  const leaves = foliage.build();
  const merged = mergeGeometries([volume, leaves]);
  volume.dispose();
  leaves.dispose();
  return merged;
}

/** Arbres à branches : un chêne étalé, un arbre élancé et un pin, nu jusqu'à ses plateaux d'aiguilles. */
type Broadleaf = Exclude<TreeKind, 'conifer'>;

/**
 * Houppier d'un feuillu : des masses (centre, rayon) portées chacune par une
 * branche partie de la fourche du tronc. Elles ne se touchent qu'à peine : le
 * ciel passe entre elles, sinon l'arbre se lit comme une boule sur un bâton.
 */
interface Crown {
  masses: ReadonlyArray<readonly [number, number, number, number]>;
  /** Hauteur où partent les branches. */
  fork: number;
  /** Aplatissement vertical des masses. */
  flat: number;
  /** Centre du volume, d'où partent les normales. */
  centre: number;
  /** Du plus sombre (dessous) au plus clair (sommet). */
  shade: readonly [number, number];
  color: THREE.Color;
  trunk: THREE.Color;
}
const CROWNS: Record<Broadleaf, Crown> = {
  broadleaf: {
    masses: [
      [0.06, 2.42, -0.04, 0.5],
      [0.78, 1.92, 0.2, 0.46],
      [-0.74, 2.02, -0.26, 0.5],
      [0.14, 1.72, 0.78, 0.4],
      [-0.16, 1.82, -0.8, 0.42],
      [-0.5, 1.5, 0.5, 0.3],
    ],
    fork: 0.85,
    flat: 0.74,
    centre: 1.65,
    shade: [1.2, 2.6],
    color: BROADLEAF_COLOR,
    trunk: TRUNK_COLOR,
  },
  slender: {
    masses: [
      [0.04, 2.95, 0.02, 0.34],
      [0.26, 2.42, 0.14, 0.4],
      [-0.3, 2.2, -0.1, 0.4],
      [0.12, 1.84, -0.34, 0.36],
      [-0.1, 1.6, 0.36, 0.34],
      [0.4, 1.56, 0.02, 0.28],
    ],
    fork: 1.1,
    flat: 1.02,
    centre: 2.1,
    shade: [1.3, 3],
    color: BROADLEAF_COLOR,
    trunk: TRUNK_COLOR,
  },
  pine: {
    masses: [
      [0.08, 3.05, -0.04, 0.46],
      [0.56, 2.66, 0.2, 0.44],
      [-0.52, 2.52, 0.18, 0.46],
      [0.02, 2.44, -0.56, 0.4],
      [0.46, 2.08, -0.3, 0.3],
      [-0.34, 2.02, -0.36, 0.26],
    ],
    fork: 1.72,
    flat: 0.42,
    centre: 2.1,
    shade: [1.9, 3.1],
    color: PINE_COLOR,
    trunk: PINE_TRUNK_COLOR,
  },
};
/** Plus sombre dessous et au cœur, plus clair au sommet. */
const canopyShade = ({ shade }: Crown, y: number) => 0.5 + 0.5 * smoothstep(y, ...shade);

/** `detail` : subdivisions de l'icosaèdre ; `null` : un simple octaèdre, pour le lointain. */
function blobs(crown: Crown, detail: number | null, scale: number, dim: number): THREE.BufferGeometry[] {
  return crown.masses.map(([x, y, z, radius]) => {
    const blob =
      detail === null
        ? new THREE.OctahedronGeometry(radius * scale)
        : new THREE.IcosahedronGeometry(radius * scale, detail);
    const position = blob.attributes.position;
    for (let k = 0; k < position.count; k += 1) {
      const [px, py, pz] = [position.getX(k), position.getY(k), position.getZ(k)];
      const noise = hash(Math.round(px * 99) + x, Math.round(py * 99) + y, Math.round(pz * 99) + z) - 0.5;
      const bump = 1 + 0.2 * lump(px + x, py + y, pz + z) + 0.16 * noise;
      position.setXYZ(k, px * bump + x, py * bump * crown.flat + y, pz * bump + z);
    }
    return paint(blob, crown.color, (h) => dim * canopyShade(crown, h));
  });
}

function trunkOf(kind: TreeKind, sides: number): THREE.BufferGeometry {
  const { radius, top, height } = TREE_TRUNKS[kind];
  const trunk = new THREE.CylinderGeometry(top, radius, height, sides, sides > 5 ? 4 : 1, true);
  return paint(trunk.translate(0, height / 2, 0), kind === 'conifer' ? TRUNK_COLOR : CROWNS[kind].trunk);
}

/** Une branche par masse, de la fourche au cœur du feuillage. */
function limbs({ masses, fork, trunk }: Crown, sides: number): THREE.BufferGeometry[] {
  return masses.map(([x, y, z, radius], i) => {
    const from = new THREE.Vector3(0, fork + 0.06 * (i % 3), 0);
    const to = new THREE.Vector3(x, y - radius * 0.2, z);
    const limb = new THREE.CylinderGeometry(0.026, 0.062, from.distanceTo(to), sides, 1, true);
    const turn = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      to.clone().sub(from).normalize(),
    );
    limb.applyQuaternion(turn).translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
    return paint(limb, trunk);
  });
}

function broadleafNear(kind: Broadleaf): THREE.BufferGeometry {
  const crown = CROWNS[kind];
  const volume = solid([trunkOf(kind, 9), ...limbs(crown, 5), ...blobs(crown, 1, 0.66, 0.3)]);

  const foliage = new Foliage();
  const centre = new THREE.Vector3(0, crown.centre, 0);
  const out = new THREE.Vector3();
  const base = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const along = new THREE.Vector3();
  const across = new THREE.Vector3();
  crown.masses.forEach(([bx, by, bz, radius], b) => {
    const sprigs = Math.round(640 * radius * radius);
    for (let i = 0; i < sprigs; i += 1) {
      // Répartition régulière sur la sphère (spirale de Fibonacci).
      const v = 1 - (2 * (i + 0.5)) / sprigs;
      const ring = Math.sqrt(1 - v * v);
      const turn = i * 2.39996 + b;
      out.set(Math.cos(turn) * ring, v, Math.sin(turn) * ring);
      const reach = radius * (0.74 + 0.36 * hash(i, b, 1)) * (1 + 0.2 * lump(out.x + bx, out.y + by, out.z + bz));
      base.set(bx + out.x * reach, by + out.y * reach * crown.flat, bz + out.z * reach);
      // Cachée au cœur d'une masse voisine : inutile de la dessiner.
      const buried = crown.masses.some(
        ([x, y, z, r], other) => other !== b && Math.hypot(base.x - x, (base.y - y) / crown.flat, base.z - z) < r * 0.8,
      );
      if (buried) continue;
      normal.copy(base).sub(centre).normalize().lerp(out, 0.5).normalize();
      for (let leaf = 0; leaf < 5; leaf += 1) {
        const a = hash(i, b, leaf + 2) * Math.PI * 2;
        const length = 0.075 + 0.055 * hash(i, b, leaf + 9);
        // La feuille part dans le plan tangent, un peu vers l'extérieur, et retombe.
        across.set(Math.cos(a), hash(i, b, leaf + 5) - 0.7, Math.sin(a)).normalize();
        along.copy(across).addScaledVector(out, 0.45).normalize();
        across.crossVectors(along, normal).normalize();
        const tone =
          canopyShade(crown, base.y) * smoothstep(reach / radius, 0.45, 1.1) * (0.95 + 0.5 * hash(i, b, leaf + 13));
        const at = (t: number, w: number) =>
          base
            .clone()
            .addScaledVector(along, length * t)
            .addScaledVector(across, length * w);
        foliage.fan([at(0, 0), at(0.5, 0.3), at(1, 0), at(0.5, -0.3)], normal, crown.color, [
          tone * 0.75,
          tone,
          tone * 1.15,
          tone,
        ]);
      }
    }
  });
  return withFoliage(volume, foliage);
}

/** Étages d'un conifère : hauteur, rayon et tombée des branches. */
const TIERS = 15;
const tier = (i: number) => {
  const t = i / (TIERS - 1);
  return { y: 0.72 + 2.35 * t ** 0.92, radius: 0.74 * (1 - t) ** 0.85 + 0.07, droop: 0.3 - 0.12 * t };
};
const CONIFER_TOP = 3.3;
const coniferShade = (y: number) => 0.55 + 0.45 * smoothstep(y, 0.5, 3);

/** Cônes emboîtés : le cœur d'un sapin de près, et toute sa forme de loin. */
function cones(count: number, sides: number, scale: number, dim: number): THREE.BufferGeometry[] {
  const bottom = 0.5;
  return Array.from({ length: count }, (_, i) => {
    const t = i / count;
    const y0 = bottom + (CONIFER_TOP - bottom) * t;
    const height = ((CONIFER_TOP - bottom) / count) * (i === count - 1 ? 1 : 1.55);
    const radius = scale * (0.8 * (1 - t) ** 0.85 + 0.05);
    const cone = new THREE.ConeGeometry(radius, height, sides, 1, true);
    const position = cone.attributes.position;
    for (let k = 0; k < position.count; k += 1) {
      // Bord dentelé : une pointe sur deux retombe.
      if (position.getY(k) > 0) continue;
      const angle = Math.atan2(position.getZ(k), position.getX(k));
      const tooth = 1 + 0.16 * Math.sin((angle * sides) / 2 + i * 1.9);
      position.setXYZ(k, position.getX(k) * tooth, position.getY(k) - 0.1 * (tooth - 1) * 4, position.getZ(k) * tooth);
    }
    cone.rotateY(i * 1.1).translate(0, y0 + height / 2, 0);
    return paint(cone, CONIFER_COLOR, (y) => dim * coniferShade(y) * (0.62 + 0.38 * smoothstep(y, y0, y0 + height)));
  });
}

function coniferNear(): THREE.BufferGeometry {
  const volume = solid([trunkOf('conifer', 7), ...cones(5, 9, 0.38, 0.28)]);
  const foliage = new Foliage();
  const normal = new THREE.Vector3();
  for (let i = 0; i < TIERS; i += 1) {
    const { y, radius, droop } = tier(i);
    const branches = Math.round(8 + 9 * radius);
    for (let j = 0; j < branches; j += 1) {
      const angle = ((j + 0.5 * (i % 2) + 0.5 * (hash(i, j, 1) - 0.5)) / branches) * Math.PI * 2;
      const length = radius * (0.85 + 0.3 * hash(i, j, 2));
      const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
      const lift = 0.05 * (hash(i, j, 3) - 0.5);
      /** Point de la branche : `t` le long, `w` en travers ; elle retombe puis se redresse à la pointe. */
      const at = (t: number, w: number, dy = 0) =>
        new THREE.Vector3(
          dx * length * t - dz * w,
          y + lift + dy - droop * length * (1.5 * t - 0.5 * t * t) * 1.6,
          dz * length * t + dx * w,
        );
      normal.set(dx * 0.75, 0.65, dz * 0.75).normalize();
      const tone = coniferShade(y) * (0.8 + 0.4 * hash(i, j, 4));
      // Rameaux de part et d'autre, de plus en plus courts vers la pointe.
      const RAMEAUX = 4;
      for (let k = 0; k < RAMEAUX; k += 1) {
        const t = 0.22 + (0.62 * k) / (RAMEAUX - 1);
        const w = length * 0.42 * (1.1 - t);
        for (const side of [-1, 1]) {
          foliage.fan(
            [at(t - 0.13, 0, 0.012), at(t + 0.24, side * w, -0.03), at(t + 0.17, 0, 0.012)],
            normal,
            CONIFER_COLOR,
            [tone * (0.45 + 0.4 * t), tone * 1.12, tone * (0.6 + 0.4 * t)],
          );
        }
      }
      foliage.fan([at(0.8, -0.03), at(1.06, 0), at(0.8, 0.03)], normal, CONIFER_COLOR, [tone, tone * 1.25, tone]);
    }
  }
  // Flèche.
  for (let j = 0; j < 3; j += 1) {
    const a = (j / 3) * Math.PI;
    const w = new THREE.Vector3(Math.cos(a) * 0.05, 3.0, Math.sin(a) * 0.05);
    foliage.fan(
      [w, new THREE.Vector3(0, CONIFER_TOP + 0.1, 0), new THREE.Vector3(-w.x, 3.0, -w.z)],
      normal.set(0, 1, 0),
      CONIFER_COLOR,
      [1, 1.2, 1],
    );
  }
  return withFoliage(volume, foliage);
}

/**
 * Feuillu à mi-distance et au loin : de grandes feuilles (`density` par unité
 * de surface, longueur `size`) autour d'un cœur sombre ; des masses lisses
 * feraient des ballons.
 */
function leafyCrown(crown: Crown, volume: THREE.BufferGeometry, density: number, size: number): THREE.BufferGeometry {
  const foliage = new Foliage();
  const centre = new THREE.Vector3(0, crown.centre, 0);
  const out = new THREE.Vector3();
  const base = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const along = new THREE.Vector3();
  const across = new THREE.Vector3();
  crown.masses.forEach(([bx, by, bz, radius], b) => {
    const sprigs = Math.round(density * radius * radius);
    for (let i = 0; i < sprigs; i += 1) {
      const v = 1 - (2 * (i + 0.5)) / sprigs;
      const ring = Math.sqrt(1 - v * v);
      const turn = i * 2.39996 + b;
      out.set(Math.cos(turn) * ring, v, Math.sin(turn) * ring);
      const reach = radius * (0.88 + 0.2 * hash(i, b, 1));
      base.set(bx + out.x * reach, by + out.y * reach * crown.flat, bz + out.z * reach);
      normal.copy(base).sub(centre).normalize().lerp(out, 0.5).normalize();
      const a = hash(i, b, 2) * Math.PI * 2;
      across.set(Math.cos(a), hash(i, b, 5) - 0.7, Math.sin(a)).normalize();
      along.copy(across).addScaledVector(out, 0.35).normalize();
      across.crossVectors(along, normal).normalize();
      const length = size * (1 + 0.5 * hash(i, b, 9));
      const tone = canopyShade(crown, base.y) * (0.85 + 0.4 * hash(i, b, 13));
      const at = (t: number, w: number) =>
        base
          .clone()
          .addScaledVector(along, length * t)
          .addScaledVector(across, length * w);
      foliage.fan([at(-0.5, 0), at(0, 0.36), at(0.5, 0), at(0, -0.36)], normal, crown.color, [tone, tone, tone, tone]);
    }
  });
  return withFoliage(volume, foliage);
}

/**
 * Sapin à mi-distance et au loin : `tiers` étages d'une branche par quadrilatère,
 * autour d'un cône sombre. Des jupes lisses se lisent comme des chapeaux pointus.
 */
function coniferBoughs(volume: THREE.BufferGeometry, tiers: number, perTier: number): THREE.BufferGeometry {
  const foliage = new Foliage();
  const normal = new THREE.Vector3();
  for (let i = 0; i < tiers; i += 1) {
    const { y, radius, droop } = tier((i * (TIERS - 1)) / tiers);
    const boughs = Math.max(4, Math.round(perTier * (0.45 + radius)));
    for (let j = 0; j < boughs; j += 1) {
      const angle = ((j + 0.5 * (i % 2) + 0.5 * (hash(i, j, 21) - 0.5)) / boughs) * Math.PI * 2;
      const length = radius * (0.95 + 0.35 * hash(i, j, 22));
      const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
      const width = Math.min(length * 0.5, (length * 2.6) / boughs);
      const at = (t: number, w: number) =>
        new THREE.Vector3(dx * length * t - dz * w, y + 0.06 - droop * length * 1.7 * t, dz * length * t + dx * w);
      const tone = coniferShade(y) * (0.85 + 0.4 * hash(i, j, 24));
      normal.set(dx * 0.75, 0.65, dz * 0.75).normalize();
      foliage.fan([at(0.1, 0), at(0.72, width), at(1.06, 0), at(0.72, -width)], normal, CONIFER_COLOR, [
        tone * 0.7,
        tone,
        tone * 1.2,
        tone,
      ]);
    }
  }
  return withFoliage(volume, foliage);
}

export function treeShapes(kind: TreeKind): TreeShapes & { shadow: THREE.BufferGeometry } {
  if (kind !== 'conifer') {
    const crown = CROWNS[kind];
    return {
      levels: [
        broadleafNear(kind),
        leafyCrown(crown, solid([trunkOf(kind, 4), ...limbs(crown, 3), ...blobs(crown, 0, 0.84, 0.62)]), 140, 0.27),
        leafyCrown(crown, solid([trunkOf(kind, 3), ...blobs(crown, null, 0.95, 0.66)]), 32, 0.52),
      ],
      shadow: solid([trunkOf(kind, 4), ...limbs(crown, 3), ...blobs(crown, 1, 0.86, 1)]),
    };
  }
  return {
    levels: [
      coniferNear(),
      coniferBoughs(solid([trunkOf(kind, 4), ...cones(6, 9, 0.66, 0.6)]), 12, 11),
      coniferBoughs(solid([trunkOf(kind, 3), ...cones(3, 5, 0.74, 0.7)]), 6, 6),
    ],
    shadow: solid([trunkOf(kind, 4), ...cones(6, 10, 0.72, 1)]),
  };
}

/** Masses d'un buisson : centre et rayon ; posées au sol, sans tronc. */
const BUSH_BLOBS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 0.24, 0, 0.3],
  [0.3, 0.16, 0.08, 0.21],
  [-0.24, 0.17, 0.16, 0.22],
  [-0.06, 0.15, -0.28, 0.2],
];
const BUSH_COLOR = new THREE.Color('#4f7440');
const bushShade = (y: number) => 0.42 + 0.62 * smoothstep(y, 0, 0.5);

/** Feuillage d'un buisson : `density` rameaux par unité de surface, feuilles de longueur `size`. */
function bush(density: number, size: number, detail: number, masses = BUSH_BLOBS.length): THREE.BufferGeometry {
  const core = solid(
    BUSH_BLOBS.slice(0, masses).map(([x, y, z, radius]) =>
      paint(
        new THREE.IcosahedronGeometry(radius * 0.8, detail).scale(1, 0.85, 1).translate(x, y, z),
        BUSH_COLOR,
        (h) => 0.7 * bushShade(h),
      ),
    ),
  );
  const foliage = new Foliage();
  const out = new THREE.Vector3();
  const base = new THREE.Vector3();
  const normal = new THREE.Vector3();
  const along = new THREE.Vector3();
  const across = new THREE.Vector3();
  const centre = new THREE.Vector3(0, 0.05, 0);
  BUSH_BLOBS.forEach(([bx, by, bz, radius], b) => {
    const leaves = Math.round(density * radius * radius);
    for (let i = 0; i < leaves; i += 1) {
      const v = 1 - (1.5 * (i + 0.5)) / leaves; // pas dessous
      const ring = Math.sqrt(Math.max(0, 1 - v * v));
      const turn = i * 2.39996 + b;
      out.set(Math.cos(turn) * ring, v, Math.sin(turn) * ring);
      const reach = radius * (0.8 + 0.3 * hash(i, b, 41));
      base.set(bx + out.x * reach, Math.max(0.02, by + out.y * reach * 0.85), bz + out.z * reach);
      normal.copy(base).sub(centre).normalize().lerp(out, 0.5).normalize();
      const a = hash(i, b, 42) * Math.PI * 2;
      across.set(Math.cos(a), hash(i, b, 43) - 0.4, Math.sin(a)).normalize();
      along.copy(across).addScaledVector(out, 0.5).normalize();
      across.crossVectors(along, normal).normalize();
      const length = size * (0.75 + 0.5 * hash(i, b, 44));
      const tone = bushShade(base.y) * (0.85 + 0.4 * hash(i, b, 45));
      const at = (t: number, w: number) =>
        base
          .clone()
          .addScaledVector(along, length * t)
          .addScaledVector(across, length * w);
      foliage.fan([at(-0.4, 0), at(0.1, 0.34), at(0.6, 0), at(0.1, -0.34)], normal, BUSH_COLOR, [
        tone,
        tone,
        tone,
        tone,
      ]);
    }
  });
  return withFoliage(core, foliage);
}

const ROCK_COLOR = new THREE.Color('#a3957d');

/**
 * Affleurement : un gros bloc et ses éclats. Chaque bloc est une boule coupée
 * par quelques plans : de grandes facettes franches, comme la pierre du village.
 */
function rock(detail: number, stones: number): THREE.BufferGeometry {
  const parts = (
    [
      [0, 0, ROCK_SIZE.radius, ROCK_SIZE.height, 1],
      [0.36, 0.14, 0.17, 0.17, 2],
      [-0.2, 0.34, 0.12, 0.1, 3],
    ] as const
  )
    .slice(0, stones)
    .map(([x, z, radius, height, seed]) => {
      const ball = new THREE.IcosahedronGeometry(1, detail);
      const position = ball.attributes.position;
      const planes = Array.from({ length: 7 }, (_, i) => {
        const a = (i / 7) * Math.PI * 2 + hash(i, seed, 51);
        const normal = new THREE.Vector3(Math.cos(a), i % 2 ? 0.75 : 0.15, Math.sin(a)).normalize();
        return { normal, distance: 0.66 + 0.24 * hash(i, seed, 52) };
      });
      // Dessus plat, un peu penché.
      planes.push({ normal: new THREE.Vector3(0.22, 1, -0.16).normalize(), distance: 0.74 });
      const p = new THREE.Vector3();
      for (let k = 0; k < position.count; k += 1) {
        p.fromBufferAttribute(position, k);
        for (const { normal, distance } of planes) {
          const over = p.dot(normal) - distance;
          if (over > 0) p.addScaledVector(normal, -over);
        }
        position.setXYZ(k, x + p.x * radius, Math.max(-0.06, p.y * height * 1.25), z + p.z * radius * 0.85);
      }
      // `IcosahedronGeometry` n'est pas indexée : chaque facette garde sa normale.
      ball.deleteAttribute('uv');
      ball.computeVertexNormals();
      return paint(ball, ROCK_COLOR, (y) => 0.62 + 0.42 * smoothstep(y, 0, height * 0.9));
    });
  const merged = mergeGeometries(parts);
  // Une facette écrasée par un plan de coupe n'a plus de normale : un pixel invalide noircit toute l'image.
  const normals = merged.attributes.normal;
  const index: number[] = [];
  for (let k = 0; k < normals.count; k += 3)
    if (Math.hypot(normals.getX(k), normals.getY(k), normals.getZ(k)) > 0.5) index.push(k, k + 1, k + 2);
  merged.setIndex(index);
  for (const part of parts) part.dispose();
  return merged;
}

const GRASS_COLOR = new THREE.Color('#6c8a3e');
/** Têtes des fleurs, une espèce par tige ; jamais plus vertes que rouges : le shader y verrait des feuilles. */
const BLOOM_COLORS = ['#efe8d8', '#e0a93a', '#a58fd0'].map((color) => new THREE.Color(color));

/** Herbes hautes : des brins larges, courbés, qui se lisent comme des coups de pinceau ; `blooms` : tiges fleuries. */
function tallGrass(blades: number, blooms: number): THREE.BufferGeometry {
  const foliage = new Foliage();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < blades; i += 1) {
    const a = i * 2.39996;
    const root = 0.13 * Math.sqrt((i + 0.5) / blades);
    const height = (blooms > 0 ? 0.16 : 0.26) * (0.6 + 0.6 * hash(i, blades, 61));
    const lean = height * (0.25 + 0.55 * hash(i, blades, 62));
    const width = 0.016 + 0.012 * hash(i, blades, 63);
    const [dx, dz] = [Math.cos(a), Math.sin(a)];
    const at = (out: number, y: number, w: number) =>
      new THREE.Vector3(dx * (root + out) - dz * w, y, dz * (root + out) + dx * w);
    foliage.fan(
      [at(0, -0.03, -width), at(0, -0.03, width), at(lean * 0.4, height * 0.62, width * 0.8), at(lean, height, 0)],
      up,
      GRASS_COLOR,
      [0.55, 0.55, 0.9, 1.15],
    );
  }
  for (let i = 0; i < blooms; i += 1) {
    const a = i * 2.39996 + 1;
    const out = 0.2 * Math.sqrt((i + 0.5) / blooms);
    const head = new THREE.Vector3(Math.cos(a) * out, 0.15 + 0.1 * hash(i, blooms, 64), Math.sin(a) * out);
    const petal = 0.022 + 0.01 * hash(i, blooms, 65);
    const corner = (t: number) =>
      head.clone().add(new THREE.Vector3(Math.cos(t) * petal, 0.012 * Math.sin(t * 2), Math.sin(t) * petal));
    foliage.fan(
      [0, 1, 2, 3, 4].map((k) => corner((k / 5) * Math.PI * 2)),
      up,
      BLOOM_COLORS[Math.floor(hash(i, blooms, 66) * BLOOM_COLORS.length)],
      [1, 1, 1, 1, 1],
    );
  }
  return foliage.build();
}

export function undergrowthShapes(kind: UndergrowthKind): TreeShapes {
  switch (kind) {
    case 'bush':
      return { levels: [bush(2200, 0.11, 1), bush(560, 0.16, 0), bush(110, 0.24, 0, 3)], shadow: bush(0, 1, 0, 3) };
    case 'rock':
      return { levels: [rock(2, 3), rock(1, 3), rock(0, 1)], shadow: rock(1, 3) };
    case 'grass':
      return { levels: [tallGrass(24, 0), tallGrass(11, 0), tallGrass(4, 0)], shadow: null };
    case 'bloom':
      return { levels: [tallGrass(14, 14), tallGrass(5, 9), tallGrass(0, 5)], shadow: null };
  }
}
