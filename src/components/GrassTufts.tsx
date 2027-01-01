/**
 * Touffes d'herbe autour du village : un seul `InstancedMesh`, semé par
 * `scatterTufts()` (grass.ts). Le semis ne dépend que de la grille et du
 * relief ; les sentiers le couchent dans le vertex shader (carte d'usure),
 * si bien qu'un bloc posé ne le recalcule jamais. Sans ombre portée : trop
 * fines pour la carte d'ombre, elles ne feraient qu'y coûter.
 */

import { roundTown } from '../town';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { GRASS_ALBEDO, scatterTufts, TUFT_FADE, TUFT_HEIGHT, tuftsInSight, WEAR_GLSL } from '../render/grass';
import type { Relief } from '../render/relief';
import type { WearUniforms } from '../render/wearUniforms';
import { injectStreetLight } from '../render/streetLight';
import { injectWorldDetail } from '../render/surfaceDetail';
import { setRiverShader } from '../render/reliefUniforms';
import { injectSway, setMotion, SWAY } from '../render/motion';
import { injectPaint, setPainted } from '../render/paint/toneGlsl';

interface GrassTuftsProps {
  gridWidth: number;
  gridDepth: number;
  rings: number;
  flatRadius: number;
  relief: Relief;
  grassColor: string;
  roughness: number;
  /** Carte d'usure, partagée avec le terrain (Terrain.tsx). */
  wearUniforms: WearUniforms;
  painted: boolean;
  /** Scène animée (render/motion.ts). */
  animated: boolean;
}

const BLADES = 7;

/** Une touffe : brins effilés qui s'écartent, en éventail. Normales vers le haut : éclairée comme le sol. */
function tuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  const index: number[] = [];
  for (let i = 0; i < BLADES; i += 1) {
    const angle = (i / BLADES) * Math.PI * 2 + (i % 3) * 0.4;
    const height = TUFT_HEIGHT * (0.62 + 0.38 * ((i * 0.618) % 1));
    const lean = TUFT_HEIGHT * (0.25 + 0.4 * ((i * 0.37) % 1));
    const half = TUFT_HEIGHT * 0.055;
    const [dx, dz] = [Math.cos(angle), Math.sin(angle)];
    const root = TUFT_HEIGHT * 0.3 * ((i * 0.73) % 1);
    const first = positions.length / 3;
    // Pied (2), mi-hauteur (2), pointe : le brin se courbe vers l'extérieur.
    for (const [out, y, w, shade] of [
      [root, -0.02, half, 1.0],
      [root + lean * 0.35, height * 0.6, half * 0.75, 1.5],
      [root + lean, height, 0, 2.0],
    ]) {
      for (const side of w > 0 ? [-1, 1] : [0]) {
        positions.push(dx * out - dz * w * side, y, dz * out + dx * w * side);
        colors.push(shade, shade, shade);
      }
    }
    // Deux faces par triangle plutôt que DoubleSide, qui retournerait la normale au dos.
    for (const [a, b, c] of [
      [0, 1, 2],
      [1, 3, 2],
      [2, 3, 4],
    ]) {
      index.push(first + a, first + b, first + c, first + a, first + c, first + b);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute(
    'normal',
    new THREE.Float32BufferAttribute(
      positions.map((_, i) => (i % 3 === 1 ? 1 : 0)),
      3,
    ),
  );
  geometry.setIndex(index);
  return geometry;
}

const _matrix = new THREE.Matrix4();
const _position = new THREE.Vector3();
const _quaternion = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

export function GrassTufts({
  gridWidth,
  gridDepth,
  rings,
  flatRadius,
  relief,
  grassColor,
  roughness,
  wearUniforms,
  painted,
  animated,
}: GrassTuftsProps) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const invalidate = useThree((state) => state.invalidate);
  const tufts = useMemo(
    () => scatterTufts(gridWidth, gridDepth, flatRadius, relief, roundTown(rings)),
    [gridWidth, gridDepth, rings, flatRadius, relief],
  );

  const [{ geometry, material }] = useState(() => {
    // Hors du tampon de profondeur : N8AO noircissait ces brins d'un pixel, qui
    // se lisaient de loin comme des points sombres. Dessinées après le reste (`renderOrder`).
    const blades = new THREE.MeshStandardMaterial({ vertexColors: true, depthWrite: false });
    blades.onBeforeCompile = (shader) => {
      injectWorldDetail(shader, {
        albedo: `${GRASS_ALBEDO}\n  vcDetailHeight = 0.0;`,
        declarations: WEAR_GLSL,
        uniforms: { ...wearUniforms },
      });
      shader.vertexShader = shader.vertexShader.replace('#include <common>', `${WEAR_GLSL}\n#include <common>`).replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
          {
            // Couchée sur les sentiers et la terre battue ; rentrée au loin, où elle scintillerait.
            vec3 tuftRoot = instanceMatrix[3].xyz;
            float tuftWear = vcWear(tuftRoot.xz);
            float tuftFar = smoothstep(${TUFT_FADE[0].toFixed(1)}, ${TUFT_FADE[1].toFixed(1)}, distance(cameraPosition, tuftRoot));
            #ifdef VC_PAINTED
              // Touches un peu plus larges qu'un vrai brin : fines, elles ne seraient que du grain.
              transformed *= vec3(1.35, 1.2, 1.35);
            #endif
            transformed *= (1.0 - smoothstep(0.35, 0.75, tuftWear)) * (1.0 - tuftFar);
          }`,
      );
      injectSway(shader);
      injectStreetLight(shader);
      injectPaint(shader, blades);
    };
    return { geometry: tuftGeometry(), material: blades };
  });
  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  useLayoutEffect(() => setPainted(material, painted), [material, painted]);
  useLayoutEffect(() => setMotion(material, animated ? SWAY.low : null), [material, animated]);
  useLayoutEffect(() => setRiverShader(material, relief.river !== null), [material, relief]);

  useLayoutEffect(() => {
    const mesh = ref.current;
    if (!mesh) return;
    tufts.forEach((tuft, i) => {
      _position.set(tuft.x, tuft.y, tuft.z);
      _quaternion.setFromAxisAngle(_up, tuft.rotation);
      mesh.setMatrixAt(i, _matrix.compose(_position, _quaternion, _scale.setScalar(tuft.scale)));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    invalidate();
  }, [tufts, invalidate]);

  useFrame(({ camera: { position } }) => {
    if (ref.current) ref.current.visible = tuftsInSight(position.x, position.y, position.z, gridWidth, gridDepth);
  });

  // `key` : un InstancedMesh ne peut pas changer de capacité, il est recréé.
  return (
    <instancedMesh
      key={tufts.length}
      ref={ref}
      args={[geometry, material, tufts.length]}
      material-color={grassColor}
      material-roughness={roughness}
      renderOrder={1}
      receiveShadow
    />
  );
}
