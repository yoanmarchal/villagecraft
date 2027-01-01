/**
 * Fumée des cheminées (scène animée, voir motion.ts) : quelques bouffées par
 * conduit, en un seul appel de dessin ; leur vie entière se calcule dans le
 * vertex shader à partir de l'heure.
 */

import { useEffect, useLayoutEffect, useMemo } from 'react';
import * as THREE from 'three';
import { motionUniforms, WIND } from '../render/motion';

/** Bouffées en vol par conduit, et durée de vie de chacune (s). */
const PUFFS = 18;
const LIFE = 8;

const VERTEX = `
  attribute vec3 aFlue;
  attribute vec2 aPuff; // (décalage dans la vie, hasard)
  uniform float uMotion;
  varying vec2 vPuffUv;
  varying float vPuffAge;
  varying float vPuffSeed;
  #include <fog_pars_vertex>
  void main() {
    float age = fract(uMotion / ${LIFE.toFixed(1)} + aPuff.x);
    float turn = aPuff.y * 6.283;
    vec3 wind = vec3(${WIND[0].toFixed(2)}, 0.0, ${WIND[1].toFixed(2)});
    vec3 centre = aFlue + vec3(0.0, 1.5 * age * (1.4 - 0.4 * age), 0.0) + wind * 1.1 * age * age;
    centre.xz += 0.12 * age * vec2(sin(turn + age * 5.0), cos(turn * 1.7 + age * 4.0));
    vPuffUv = position.xy * 2.0;
    vPuffAge = age;
    vPuffSeed = turn;
    vec4 mvPosition = viewMatrix * vec4(centre, 1.0);
    mvPosition.xy += position.xy * mix(0.16, 0.85, sqrt(age));
    gl_Position = projectionMatrix * mvPosition;
    #include <fog_vertex>
  }
`;

const FRAGMENT = `
  uniform vec3 uSmokeColor;
  uniform float uPainted;
  varying vec2 vPuffUv;
  varying float vPuffAge;
  varying float vPuffSeed;
  #include <fog_pars_fragment>
  void main() {
    // Bord bosselé : deux ondulations croisées, propres à chaque bouffée.
    float bumps = sin(vPuffUv.x * 5.0 + vPuffSeed) * sin(vPuffUv.y * 5.0 + vPuffSeed * 1.7);
    float reach = length(vPuffUv) + 0.14 * bumps;
    // Douce en réaliste, à bord franc en peint.
    float body = 1.0 - smoothstep(mix(0.05, 0.62, uPainted), mix(0.86, 0.74, uPainted), reach);
    float alpha = body * smoothstep(0.0, 0.08, vPuffAge) * (1.0 - vPuffAge) * (1.0 - vPuffAge) * mix(0.42, 0.36, uPainted);
    float light = mix(0.82, 1.08, smoothstep(-0.5, 0.6, vPuffUv.y + 0.3 * bumps));
    gl_FragColor = vec4(uSmokeColor * light, alpha);
    #include <fog_fragment>
  }
`;

function plumes(chimneys: Float32Array): THREE.InstancedBufferGeometry {
  const quad = new THREE.PlaneGeometry(1, 1);
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setIndex(quad.getIndex());
  geometry.setAttribute('position', quad.getAttribute('position'));
  const count = chimneys.length / 3;
  const flues = new Float32Array(count * PUFFS * 3);
  const puffs = new Float32Array(count * PUFFS * 2);
  for (let i = 0; i < count * PUFFS; i += 1) {
    const flue = Math.floor(i / PUFFS);
    flues.set(chimneys.subarray(flue * 3, flue * 3 + 3), i * 3);
    // Cheminées décalées entre elles, bouffées presque régulières.
    const seed = (i * 0.618034) % 1;
    puffs.set([(((i % PUFFS) + 0.5 * seed) / PUFFS + flue * 0.37) % 1, seed], i * 2);
  }
  geometry.setAttribute('aFlue', new THREE.InstancedBufferAttribute(flues, 3));
  geometry.setAttribute('aPuff', new THREE.InstancedBufferAttribute(puffs, 2));
  geometry.instanceCount = count * PUFFS;
  return geometry;
}

interface SmokeProps {
  /** Haut des conduits, en monde : 3 nombres par cheminée. */
  chimneys: Float32Array;
  /** La fumée prend la clarté du ciel : pâle le jour, sombre la nuit. */
  skyHorizon: string;
  painted: boolean;
}

export function Smoke({ chimneys, skyHorizon, painted }: SmokeProps) {
  const geometry = useMemo(() => plumes(chimneys), [chimneys]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const material = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: VERTEX,
        fragmentShader: FRAGMENT,
        uniforms: {
          ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
          ...motionUniforms,
          uSmokeColor: { value: new THREE.Color() },
          uPainted: { value: painted ? 1 : 0 },
        },
        fog: true,
        transparent: true,
        depthWrite: false,
        // L'alpha de l'image porte les identifiants d'encre (Ink.tsx) : la fumée n'y touche pas.
        blending: THREE.CustomBlending,
        blendSrc: THREE.SrcAlphaFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.ZeroFactor,
        blendDstAlpha: THREE.OneFactor,
      }),
    [painted],
  );
  useEffect(() => () => material.dispose(), [material]);
  useLayoutEffect(() => {
    (material.uniforms.uSmokeColor.value as THREE.Color).set(skyHorizon).multiplyScalar(1.1).addScalar(0.045);
  }, [material, skyHorizon]);

  if (chimneys.length === 0) return null;
  // Après les vitres et les touffes ; sans culling : la sphère de la géométrie est celle d'un seul quad.
  return <mesh name="smoke" geometry={geometry} material={material} frustumCulled={false} renderOrder={2} />;
}
