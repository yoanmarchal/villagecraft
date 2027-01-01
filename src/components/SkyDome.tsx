/**
 * Ciel : dôme en espace monde, dessiné au plan lointain derrière toute la
 * scène. Dégradé zénith → horizon (`skyTopColor` → `skyHorizonColor`), disque
 * et halo du soleil dans la direction de la lumière directionnelle (la lune,
 * dans l'ambiance de nuit : même lumière, bleutée), nuages procéduraux et
 * étoiles quand le ciel est sombre.
 *
 * Remplace le dégradé en espace écran : avec le terrain qui file jusqu'à
 * l'horizon, le ciel doit rester fixe quand la caméra tourne. Aucune texture :
 * tout est calculé par fragment, sur un seul triangle-écran de sphère.
 */

import { useEffect, useLayoutEffect, useState } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { NOISE_GLSL } from '../render/surfaceDetail';
import { createCloudTexture, PAINTED_SKY } from '../render/paint/clouds';
import { paintUniforms, setPainted } from '../render/paint/toneGlsl';

interface SkyDomeProps {
  top: string;
  horizon: string;
  /** Position de la lumière directionnelle (le dôme n'en garde que la direction). */
  sunPosition: [number, number, number];
  sunColor: string;
  sunIntensity: number;
  /** Style peint : lavis et cumulus (render/paint/clouds.ts). */
  painted: boolean;
}

const VERTEX_SHADER = `
  varying vec3 vSkyDirection;

  void main() {
    vSkyDirection = position;
    // Rotation de la caméra seulement : le dôme la suit, à distance infinie.
    vec4 clip = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);
    gl_Position = clip.xyww; // profondeur = plan lointain
  }
`;

const FRAGMENT_SHADER = `
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  uniform vec3 uSunDirection;
  uniform vec3 uSunLight; // couleur × intensité de la lumière directionnelle
  varying vec3 vSkyDirection;
  #ifdef VC_PAINTED
    uniform sampler2D uDabs;
    uniform sampler2D uClouds;
  #endif

  ${NOISE_GLSL}

  void main() {
    vec3 direction = normalize(vSkyDirection);
    float elevation = max(direction.y, 0.0);

    float sunAlignment = max(dot(direction, uSunDirection), 0.0);
    float skyLuminance = dot(uTop, vec3(0.2126, 0.7152, 0.0722));
    float night = 1.0 - smoothstep(0.015, 0.09, skyLuminance);

    #ifdef VC_PAINTED
${PAINTED_SKY}
    #else
    // Dégradé : l'horizon s'éclaircit vite, le zénith sature lentement.
    vec3 color = mix(uHorizon, uTop, 1.0 - exp(-elevation * 3.6));

    // Nuages : bruit projeté sur un plan d'altitude, estompé vers l'horizon.
    vec2 cloudUv = direction.xz / (direction.y + 0.16);
    float cloudDensity = vcFbm(vec3(cloudUv * 0.85, 4.2)) + 0.35 * vcNoise(vec3(cloudUv * 3.4, 9.1)) * 0.5;
    float cloud = smoothstep(0.54, 0.8, cloudDensity) * smoothstep(0.015, 0.22, direction.y);
    vec3 cloudColor = mix(uHorizon, vec3(1.0), 0.35 * (1.0 - night)) * 1.05
      + uSunLight * (0.07 + 0.2 * pow(sunAlignment, 6.0)) * (1.0 - 0.8 * night);
    // Dessous des nuages un peu plus sombre : du volume sans raymarching.
    cloudColor *= 0.86 + 0.14 * smoothstep(0.5, 0.9, cloudDensity);
    color = mix(color, cloudColor, cloud * 0.82);
    #endif

    // Étoiles : une par cellule d'un réseau sur la sphère, masquées par les nuages.
    vec3 starCell = direction * 190.0;
    float star = step(0.9965, vcHash(floor(starCell)))
      * smoothstep(0.32, 0.0, length(fract(starCell) - 0.5));
    color += vec3(0.9, 0.95, 1.0) * star * night * (1.0 - cloud) * smoothstep(0.0, 0.3, direction.y) * 1.6;

    // Soleil (ou lune) : disque net, couronne serrée, large halo.
    // ~1,2° de diamètre : le vrai soleil (0,5°) se perdrait dans le bloom, 3° faisait un ballon.
    float disc = smoothstep(0.999945, 0.999962, sunAlignment);
    float halo = pow(sunAlignment, 1400.0) * 0.6 + pow(sunAlignment, 14.0) * 0.12;
    color += uSunLight * (disc * 2.5 + halo) * (1.0 - cloud * 0.75);

    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function SkyDome({ top, horizon, sunPosition, sunColor, sunIntensity, painted }: SkyDomeProps) {
  const invalidate = useThree((state) => state.invalidate);
  const [material] = useState(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: VERTEX_SHADER,
        fragmentShader: FRAGMENT_SHADER,
        uniforms: {
          uTop: { value: new THREE.Color() },
          uHorizon: { value: new THREE.Color() },
          uSunDirection: { value: new THREE.Vector3(0, 1, 0) },
          uSunLight: { value: new THREE.Color() },
          uDabs: paintUniforms.uDabs,
          uClouds: { value: null as THREE.Texture | null },
        },
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
  );
  useEffect(
    () => () => {
      (material.uniforms.uClouds.value as THREE.Texture | null)?.dispose();
      material.dispose();
    },
    [material],
  );
  useLayoutEffect(() => {
    // Un uniform se règle par affectation ; la bande n'est peinte qu'au premier passage en style peint.
    // eslint-disable-next-line react-hooks/immutability
    if (painted) material.uniforms.uClouds.value ??= createCloudTexture();
    setPainted(material, painted);
    invalidate();
  }, [material, painted, invalidate]);

  // Changement impératif → frame à demander (frameloop "demand").
  const [sunX, sunY, sunZ] = sunPosition;
  useEffect(() => {
    const { uniforms } = material;
    (uniforms.uTop.value as THREE.Color).set(top);
    (uniforms.uHorizon.value as THREE.Color).set(horizon);
    (uniforms.uSunDirection.value as THREE.Vector3).set(sunX, sunY, sunZ).normalize();
    (uniforms.uSunLight.value as THREE.Color).set(sunColor).multiplyScalar(sunIntensity);
    invalidate();
  }, [material, top, horizon, sunX, sunY, sunZ, sunColor, sunIntensity, invalidate]);

  // Dessiné après les objets opaques (renderOrder) : au plan lointain, il ne
  // remplit que les pixels restés vides.
  return (
    <mesh material={material} frustumCulled={false} renderOrder={1000}>
      <icosahedronGeometry args={[1, 3]} />
    </mesh>
  );
}
