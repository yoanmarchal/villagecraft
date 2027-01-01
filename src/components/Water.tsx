/**
 * La rivière (river.ts) : un ruban plat et opaque au niveau de l'eau, jusqu'à
 * l'horizon ; le terrain, creusé, en dessine les rives en le recouvrant.
 *
 * Aucune transparence ni lecture de profondeur : le fond est une formule
 * (`vcGroundHeight`), dont la couleur de l'eau se déduit. Le reflet est celui
 * du ciel seul — redessiner la scène à l'envers en doublerait le coût.
 * L'eau est immobile, sauf scène animée (motion.ts) : le dessin glisse alors
 * dans le courant, en deux couches de vitesses différentes.
 */

import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RELIEF_GLSL, type Relief } from '../render/relief';
import {
  createReliefUniforms,
  disposeReliefUniforms,
  setRiverShader,
  updateReliefUniforms,
} from '../render/reliefUniforms';
import { riverCentre, WATER_LEVEL, WATER_MARGIN, type River } from '../render/river';
import { motionUniforms, setMotion } from '../render/motion';
import { injectPaint, setPainted } from '../render/paint/toneGlsl';
import { injectStreetLight } from '../render/streetLight';
import { injectWorldDetail } from '../render/surfaceDetail';

interface WaterProps {
  river: River;
  relief: Relief;
  /** Demi-longueur : au-delà du brouillard. */
  reach: number;
  skyTop: string;
  skyHorizon: string;
  painted: boolean;
  /** Scène animée (render/motion.ts). */
  animated: boolean;
}

const DECLARATIONS = `
  ${RELIEF_GLSL}
  uniform vec3 uSkyTop;
  uniform vec3 uSkyHorizon;
  #ifdef VC_MOTION
    uniform float uMotion;
  #endif
  vec3 vcReflection;
`;

const WATER_ALBEDO = `
  {
    vec2 waterPos = vDetailPos.xz;
    // Le long du courant (x), en travers (y).
    vec2 flow = mix(waterPos, waterPos.yx, uRiver.z);
    vec2 slowFlow = flow;
    vec2 fastFlow = flow;
    #ifdef VC_MOTION
      slowFlow.x -= uMotion * 0.11;
      fastFlow.x -= uMotion * 0.19;
    #endif
    float depth = ${WATER_LEVEL.toFixed(3)} - vcGroundHeight(waterPos);
    vec3 eye = normalize(cameraPosition - vDetailPos);
    float grazing = 1.0 - clamp(eye.y, 0.0, 1.0);
    vec3 sky = mix(uSkyHorizon, uSkyTop, 1.0 - exp(-max(eye.y, 0.0) * 3.6));
    #ifdef VC_PAINTED
    // Trois lavis selon la profondeur, puis un reflet du ciel en touches couchées dans le courant.
    float washed = depth + vcDab.z * 0.07 + vcDab.x * 0.03;
    vec3 water = mix(vec3(0.34, 0.4, 0.24), vec3(0.13, 0.3, 0.29), smoothstep(0.1, 0.13, washed));
    water = mix(water, vec3(0.065, 0.2, 0.235), smoothstep(0.3, 0.34, washed));
    vec4 stroke = vec4(texture2D(uDabs, slowFlow * vec2(0.06, 0.24)).rg, texture2D(uDabs, fastFlow * vec2(0.13, 0.62) + 0.31).rg) * 2.0 - 1.0;
    vec3 paleSky = mix(sky, vec3(1.0), 0.2);
    float shine = mix(0.16, 0.62, grazing * grazing);
    water = mix(water, paleSky * 0.75, shine * mix(0.45, 1.0, smoothstep(0.1, 0.16, stroke.x + stroke.y * 0.4)));
    float near = 1.0 - smoothstep(10.0, 30.0, length(vViewPosition));
    // Éclats par plages : partout, la rivière ne serait que du grain.
    water = mix(water, paleSky, near * 0.5 * smoothstep(0.5, 0.56, stroke.z) * smoothstep(0.0, 0.25, stroke.y) * smoothstep(0.12, 0.2, depth));
    // Liseré clair où l'eau touche la rive.
    float rim = smoothstep(0.0, 0.012, depth) * (1.0 - smoothstep(0.03, 0.045, depth + vcDab.x * 0.02));
    water = mix(water, vec3(0.72, 0.78, 0.7), 0.6 * rim * near);
    diffuseColor.rgb = water;
    vcReflection = vec3(0.0);
    vcMidTone = 0.94;
    vcShadeHue = vec3(1.25, 1.08, 0.58);
    vcInkId = 0.05;
    vcDetailHeight = 0.0;
    #else
    float murk = smoothstep(0.02, 0.34, depth + (vcFbm(vec3(flow.x * 0.8, 2.0, flow.y * 1.6)) - 0.44) * 0.16);
    diffuseColor.rgb = mix(vec3(0.2, 0.165, 0.095), vec3(0.03, 0.056, 0.042), murk);
    // Rides couchées en travers du courant ; lissées au loin, où elles scintilleraient.
    float calm = 1.0 - smoothstep(5.0, 26.0, length(vViewPosition));
    vcDetailHeight = (vcNoise(vec3(slowFlow.x * 3.2, 0.0, slowFlow.y * 5.5)) * 0.008 + vcNoise(vec3(fastFlow.x * 9.0, 4.0, fastFlow.y * 14.0)) * 0.0022) * calm;
    float fresnel = 0.03 + 0.97 * pow(grazing, 5.0);
    // Le ciel reflété, à peine brouillé par le courant.
    float streak = vcFbm(vec3(slowFlow.x * 0.35, 8.0, slowFlow.y * 2.2));
    vcReflection = sky * min(1.0, fresnel + 0.1) * (0.72 + 0.6 * streak);
    diffuseColor.rgb *= 1.0 - fresnel;
    #endif
  }
`;

/** Ruban le long de la ligne médiane ; ses bords passent sous le terrain. */
function ribbon(river: River, reach: number): THREE.BufferGeometry {
  const steps = Math.ceil(reach);
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = -steps; i <= steps; i += 1) {
    const { across, slope } = riverCentre(river, i);
    const half = (river.half + WATER_MARGIN) * Math.sqrt(1 + slope * slope);
    for (const over of [across - half, across + half])
      positions.push(...(river.axis === 'x' ? [i, WATER_LEVEL, over] : [over, WATER_LEVEL, i]));
    if (i === steps) continue;
    const a = (i + steps) * 2;
    // Faces vers le haut, quel que soit l'axe.
    index.push(
      ...(river.axis === 'x' ? [a, a + 1, a + 2, a + 1, a + 3, a + 2] : [a, a + 2, a + 1, a + 1, a + 2, a + 3]),
    );
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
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

export function Water({ river, relief, reach, skyTop, skyHorizon, painted, animated }: WaterProps) {
  const invalidate = useThree((state) => state.invalidate);
  const geometry = useMemo(() => ribbon(river, reach), [river, reach]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const [{ material, reliefUniforms, sky }] = useState(() => {
    const surface = new THREE.MeshStandardMaterial({ roughness: 0.16 });
    setRiverShader(surface, true);
    const uniforms = createReliefUniforms();
    const colors = { uSkyTop: { value: new THREE.Color() }, uSkyHorizon: { value: new THREE.Color() } };
    surface.onBeforeCompile = (shader) => {
      injectWorldDetail(shader, {
        albedo: WATER_ALBEDO,
        declarations: DECLARATIONS,
        uniforms: { ...uniforms, ...colors, ...motionUniforms },
      });
      injectStreetLight(shader, '2.0');
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        '#include <emissivemap_fragment>\n  totalEmissiveRadiance += vcReflection;',
      );
      injectPaint(shader, surface);
    };
    return { material: surface, reliefUniforms: uniforms, sky: colors };
  });
  useEffect(
    () => () => {
      material.dispose();
      disposeReliefUniforms(reliefUniforms);
    },
    [material, reliefUniforms],
  );
  useLayoutEffect(() => {
    setPainted(material, painted);
    setMotion(material, animated ? 1 : null);
  }, [material, painted, animated]);
  useLayoutEffect(() => {
    updateReliefUniforms(reliefUniforms, relief);
    sky.uSkyTop.value.set(skyTop);
    sky.uSkyHorizon.value.set(skyHorizon);
    invalidate();
  }, [reliefUniforms, relief, sky, skyTop, skyHorizon, invalidate]);

  return <mesh geometry={geometry} material={material} receiveShadow />;
}
