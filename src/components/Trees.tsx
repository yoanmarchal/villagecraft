/**
 * Paysage hors de la grille : arbres (`scatterTrees()`) et, entre eux, buissons,
 * rochers, herbes hautes et fleurs (`scatterUndergrowth()`, landscape.ts, déterministe). Décor pur — jamais raycasté :
 * les clics passent par le plan invisible de VoxelScene.
 *
 * Trois niveaux de détail selon la distance à la caméra (treeGeometry.ts), un
 * `InstancedMesh` par niveau et par essence ; les arbres changent de mesh quand
 * la caméra s'est assez déplacée. L'ombre vient d'un mesh à part, le même à
 * toute distance : tourner autour du village ne redessine pas la carte d'ombre.
 */

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import {
  scatterTrees,
  scatterUndergrowth,
  treeScale,
  type LandscapeInstance,
  type LandscapeKind,
} from '../render/landscape';
import type { Relief } from '../render/relief';
import { injectWorldDetail } from '../render/surfaceDetail';
import { injectSway, setMotion, SWAY } from '../render/motion';
import { injectPaint, setPainted } from '../render/paint/toneGlsl';
import { PAINTED_FOLIAGE_ALBEDO } from '../render/paint/foliageGlsl';
import { LOD_DISTANCES, treeShapes, undergrowthShapes, type TreeShapes } from '../render/treeGeometry';

interface TreesProps {
  gridSize: number;
  flatRadius: number;
  /** Rayon du semis : au-delà, le brouillard cache tout. */
  reach: number;
  /** Relief du terrain aux abords du village (relief.ts). */
  relief: Relief;
  /** Demi-côté couvert par la carte d'ombre : plus loin, un arbre n'en porte pas. */
  shadowHalf: number;
  /** Style peint (paint/toneGlsl.ts). */
  painted: boolean;
  /** Scène animée (render/motion.ts). */
  animated: boolean;
}

const FOLIAGE_ALBEDO = `
  #ifdef VC_PAINTED
  ${PAINTED_FOLIAGE_ALBEDO}
  #else
  {
    float leafMottle = vcFbm(vDetailPos * 3.1);
    float leafGrain = vcNoise(vDetailPos * 21.0) * (1.0 - smoothstep(6.0, 24.0, length(vViewPosition)));
    diffuseColor.rgb *= 0.74 + 0.6 * leafMottle + 0.16 * leafGrain;
    vcDetailHeight = leafMottle * 0.09 + leafGrain * 0.02;
  }
  #endif
`;

/** Déplacement de la caméra (unités) au bout duquel on refait la répartition des niveaux. */
const LOD_STEP = 1.5;
/** Instance réduite à rien : place d'un arbre dessiné à un autre niveau. */
const NOWHERE = new THREE.Matrix4().makeScale(0, 0, 0);

const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/** Matrice et teinte de chaque arbre d'une essence, prêtes à copier dans le mesh de son niveau. */
function placements(trees: LandscapeInstance[]) {
  return trees.map((tree) => {
    _position.set(tree.x, tree.y - 0.03, tree.z);
    _quaternion.setFromAxisAngle(_up, tree.rotation);
    // Les conifères sont plus élancés ; chaque arbre a ses proportions.
    const { girth, height } = treeScale(tree);
    _scale.set(girth, height, girth);
    return {
      tree,
      /** Niveau de détail où il est dessiné. */
      level: 2,
      matrix: new THREE.Matrix4().compose(_position, _quaternion, _scale),
      // Teinte : du vert sombre au vert doré, autour de la couleur de l'essence.
      color: new THREE.Color(0.8 + tree.tint * 0.42, 0.86 + ((tree.tint * 7) % 1) * 0.26, 0.74 + tree.tint * 0.3),
    };
  });
}

interface TreeGroupProps {
  kind: LandscapeKind;
  trees: LandscapeInstance[];
  shapes: TreeShapes;
  material: THREE.Material;
  /** À part : partagé avec un mesh sans teinte par instance, `material` changeait de programme à chaque image. */
  shadowMaterial: THREE.Material;
  shadowHalf: number;
}

function TreeGroup({ kind, trees, shapes, material, shadowMaterial, shadowHalf }: TreeGroupProps) {
  const levels = useRef<Array<THREE.InstancedMesh | null>>([]);
  const shadow = useRef<THREE.InstancedMesh>(null);
  /** Caméra de la dernière répartition ; null : à refaire. */
  const sortedFrom = useRef<THREE.Vector3 | null>(null);
  const invalidate = useThree((state) => state.invalidate);
  const placed = useMemo(() => placements(trees.filter((tree) => tree.kind === kind)), [trees, kind]);

  useLayoutEffect(() => {
    sortedFrom.current = null;
    const mesh = shadow.current;
    if (!mesh) return;
    // Soleil bas : un arbre hors de la carte peut encore y jeter son ombre.
    const casters = placed.filter(({ tree }) => Math.hypot(tree.x, tree.z) < shadowHalf * 1.5);
    casters.forEach(({ matrix }, i) => mesh.setMatrixAt(i, matrix));
    mesh.instanceMatrix.needsUpdate = true;
    mesh.count = casters.length;
    // Porte l'ombre sans jamais se montrer : aucune instance dans l'image elle-même.
    mesh.onBeforeRender = () => (mesh.count = 0);
    mesh.onAfterRender = () => (mesh.count = casters.length);
    invalidate();
  }, [placed, shadowHalf, invalidate]);

  useFrame(({ camera }) => {
    const first = sortedFrom.current === null;
    if (sortedFrom.current && sortedFrom.current.distanceTo(camera.position) < LOD_STEP) return;
    sortedFrom.current = (sortedFrom.current ?? new THREE.Vector3()).copy(camera.position);
    const [near, middle, far] = levels.current;
    if (!near || !middle || !far) return;

    // Le lointain garde une place fixe par arbre : on n'y réécrit que ceux qui
    // en sortent ou y rentrent.
    const { x, y, z } = camera.position;
    const [nearSquared, middleSquared] = LOD_DISTANCES[kind].map((distance) => distance ** 2);
    let closeChanged = first;
    placed.forEach((item, i) => {
      const { tree } = item;
      const squared = (tree.x - x) ** 2 + (tree.y - y) ** 2 + (tree.z - z) ** 2;
      const level = squared < nearSquared ? 0 : squared < middleSquared ? 1 : 2;
      if (first) far.setColorAt(i, item.color);
      else if (level === item.level) return;
      if (first || level === 2 || item.level === 2) {
        far.setMatrixAt(i, level === 2 ? item.matrix : NOWHERE);
        if (!first) far.instanceMatrix.addUpdateRange(i * 16, 16);
        far.instanceMatrix.needsUpdate = true;
      }
      item.level = level;
      closeChanged = true;
    });
    if (!closeChanged) return;
    if (first && far.instanceColor) far.instanceColor.needsUpdate = true;
    [near, middle].forEach((mesh, level) => {
      let count = 0;
      for (const item of placed) {
        if (item.level !== level) continue;
        mesh.setMatrixAt(count, item.matrix);
        mesh.setColorAt(count, item.color);
        count += 1;
      }
      mesh.count = count;
      mesh.visible = count > 0;
      if (count === 0 || !mesh.instanceColor) return;
      mesh.instanceMatrix.addUpdateRange(0, count * 16);
      mesh.instanceMatrix.needsUpdate = true;
      mesh.instanceColor.addUpdateRange(0, count * 3);
      mesh.instanceColor.needsUpdate = true;
    });
  });

  if (placed.length === 0) return null;
  // `key` : un InstancedMesh ne peut pas changer de capacité, il est recréé.
  // Sans culling : les arbres entourent la caméra, et leur sphère changerait à chaque répartition.
  return (
    <group key={placed.length}>
      {shapes.levels.map((geometry, level) => (
        <instancedMesh
          key={geometry.uuid}
          ref={(mesh) => {
            levels.current[level] = mesh;
          }}
          args={[geometry, material, placed.length]}
          frustumCulled={false}
          receiveShadow
        />
      ))}
      {shapes.shadow && (
        <instancedMesh
          ref={shadow}
          args={[shapes.shadow, shadowMaterial, placed.length]}
          frustumCulled={false}
          castShadow
        />
      )}
    </group>
  );
}

/** Feuillage, troncs et rochers : couleurs par sommet, des deux côtés. */
function foliageMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.92,
    // Feuilles et jupes ouvertes se voient des deux côtés…
    side: THREE.DoubleSide,
  });
  material.onBeforeCompile = (shader) => {
    injectWorldDetail(shader, { albedo: FOLIAGE_ALBEDO });
    // … avec la même normale (celle du houppier) : three la retourne au dos.
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\n  normal = normalize(vNormal);\n  nonPerturbedNormal = normal;',
    );
    injectSway(shader);
    injectPaint(shader, material);
  };
  return material;
}

/** Ce que le vent fait de chaque essence. */
const motionOf = (kind: LandscapeKind): 'tree' | 'low' | 'still' =>
  kind === 'rock' ? 'still' : kind === 'bush' || kind === 'grass' || kind === 'bloom' ? 'low' : 'tree';

export function Trees({ gridSize, flatRadius, reach, relief, shadowHalf, painted, animated }: TreesProps) {
  const trees = useMemo(
    () => [...scatterTrees(gridSize, flatRadius, reach, relief), ...scatterUndergrowth(gridSize, flatRadius, relief)],
    [gridSize, flatRadius, reach, relief],
  );

  const [assets] = useState(() => {
    // Un matériau par façon de bouger au vent (motion.ts) ; même programme tant que rien ne bouge.
    const materials = { tree: foliageMaterial(), low: foliageMaterial(), still: foliageMaterial() };
    const shadowMaterial = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    const shapes: Record<LandscapeKind, TreeShapes> = {
      broadleaf: treeShapes('broadleaf'),
      slender: treeShapes('slender'),
      conifer: treeShapes('conifer'),
      pine: treeShapes('pine'),
      bush: undergrowthShapes('bush'),
      rock: undergrowthShapes('rock'),
      grass: undergrowthShapes('grass'),
      bloom: undergrowthShapes('bloom'),
    };
    return { materials, shadowMaterial, shapes };
  });
  useLayoutEffect(() => {
    for (const material of Object.values(assets.materials)) setPainted(material, painted);
    setMotion(assets.materials.tree, animated ? SWAY.tree : null);
    setMotion(assets.materials.low, animated ? SWAY.low : null);
  }, [assets, painted, animated]);
  useEffect(
    () => () => {
      for (const material of Object.values(assets.materials)) material.dispose();
      assets.shadowMaterial.dispose();
      for (const { levels, shadow } of Object.values(assets.shapes))
        for (const geometry of [...levels, shadow]) geometry?.dispose();
    },
    [assets],
  );

  return (
    <>
      {(Object.keys(assets.shapes) as LandscapeKind[]).map((kind) => (
        <TreeGroup
          key={kind}
          kind={kind}
          trees={trees}
          shapes={assets.shapes[kind]}
          material={assets.materials[motionOf(kind)]}
          shadowMaterial={assets.shadowMaterial}
          shadowHalf={shadowHalf}
        />
      ))}
    </>
  );
}
