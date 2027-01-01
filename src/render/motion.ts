/**
 * Scène animée, en option (`animated`, coupée par défaut) : vent dans le
 * feuillage, courant de la rivière, fumée des cheminées. Comme `VC_RIVER`, le
 * mouvement n'est compilé que demandé (`VC_MOTION`) : coupé, l'image et son
 * coût restent ceux d'une scène fixe. Les ombres, elles, ne bougent pas : la
 * carte d'ombre serait à redessiner à chaque image (shadowRefresh.ts).
 */

import type * as THREE from 'three';

/** Secondes de mouvement écoulées, partagées par tous les matériaux (MotionClock). */
export const motionUniforms = { uMotion: { value: 0 } };

/** Images par seconde visées quand rien d'autre ne bouge : un vent lent n'en demande pas plus. */
export const MOTION_FPS = 30;

/** Sens du vent (monde, normalisé). */
export const WIND = [0.8, 0.6] as const;

/** Balancement par unité de hauteur : un arbre plie à peine, l'herbe beaucoup. */
export const SWAY = { tree: 0.016, low: 0.1 } as const;

/** Bascule un matériau ; `amount` : valeur de `VC_MOTION` dans le shader, `null` : immobile. */
export function setMotion(material: THREE.Material, amount: number | null): void {
  const value = amount === null ? undefined : amount.toFixed(4);
  if (material.defines?.VC_MOTION === value) return;
  const { VC_MOTION: _removed, ...defines } = material.defines ?? {};
  material.defines = value === undefined ? defines : { ...defines, VC_MOTION: value };
  material.needsUpdate = true;
}

/**
 * Vent sur un mesh instancé : tout plie avec la hauteur, le pied reste en
 * place ; les feuilles (plus de vert que de rouge) frémissent une à une, leur
 * normale commune servant de phase.
 */
export function injectSway(shader: Pick<THREE.WebGLProgramParametersWithUniforms, 'uniforms' | 'vertexShader'>): void {
  Object.assign(shader.uniforms, motionUniforms);
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `#ifdef VC_MOTION
        uniform float uMotion;
      #endif
      #include <common>`,
    )
    .replace(
      '#include <project_vertex>',
      `#ifdef VC_MOTION
      {
        vec3 wind = vec3(${WIND[0].toFixed(2)}, 0.0, ${WIND[1].toFixed(2)});
        vec3 swayRoot = instanceMatrix[3].xyz;
        float gust = 0.35 + 0.5 * sin(uMotion * 1.1 - dot(swayRoot, wind) * 0.45) + 0.3 * sin(uMotion * 2.3 + swayRoot.x * 1.7 + swayRoot.z);
        // Vent ramené dans le repère de l'instance (tournée, mise à l'échelle ; une échelle nulle la cache).
        vec3 local = (vec4(wind, 0.0) * instanceMatrix).xyz / max(dot(instanceMatrix[0], instanceMatrix[0]), 1e-4);
        transformed += local * gust * VC_MOTION * max(transformed.y, 0.0);
        float leaf = step(color.r, color.g - 1e-4);
        transformed += leaf * 0.007 * sin(uMotion * 4.0 + normal * 9.0 + swayRoot.zxy * 2.0) * min(transformed.y, 1.0);
      }
      #endif
      #include <project_vertex>`,
    );
}
