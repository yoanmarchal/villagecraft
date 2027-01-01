/**
 * Scène animée, en option (`animated`, coupée par défaut) : vent dans le
 * feuillage et le linge, courant de la rivière, fumée des cheminées. Comme `VC_RIVER`, le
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

/** Balancement par unité de hauteur : un arbre plie à peine, l'herbe beaucoup ; un drap, par unité sous sa corde. */
export const SWAY = { tree: 0.016, low: 0.1, cloth: 0.5 } as const;

/** Rafale au point `root` (vec3, monde) : la même vague passe sur les arbres et sur le linge. */
const gustAt = (root: string) =>
  `0.35 + 0.5 * sin(uMotion * 1.1 - dot(${root}, wind) * 0.45) + 0.3 * sin(uMotion * 2.3 + ${root}.x * 1.7 + ${root}.z)`;

const WIND_GLSL = `vec3(${WIND[0].toFixed(2)}, 0.0, ${WIND[1].toFixed(2)})`;

const MOTION_DECLARATION = `#ifdef VC_MOTION
        uniform float uMotion;
      #endif
      #include <common>`;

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
  shader.vertexShader = shader.vertexShader.replace('#include <common>', MOTION_DECLARATION).replace(
    '#include <project_vertex>',
    `#ifdef VC_MOTION
      {
        vec3 wind = ${WIND_GLSL};
        vec3 swayRoot = instanceMatrix[3].xyz;
        float gust = ${gustAt('swayRoot')};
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

/** Pas de l'orientation d'un drap dans `aCell.w` (mergeParts) : un demi-tour en tant de crans. */
export const CLOTH_ANGLE_STEPS = 1024;

/**
 * Vent dans le linge (`MaterialSpec.cloth`). Chaque drap pivote sous sa corde,
 * du côté où souffle le vent, et ondule vers le bas. `aCell` porte son point
 * d'accroche et son orientation. La position au repos est rendue aussitôt le
 * sommet projeté : la carte d'ombre ne bouge pas, un drap qui lirait la sienne
 * ailleurs se couvrirait de taches. À injecter en dernier.
 */
export function injectClothSway(
  shader: Pick<THREE.WebGLProgramParametersWithUniforms, 'uniforms' | 'vertexShader'>,
): void {
  Object.assign(shader.uniforms, motionUniforms);
  shader.vertexShader = shader.vertexShader.replace('#include <common>', MOTION_DECLARATION).replace(
    '#include <project_vertex>',
    `#ifdef VC_MOTION
      vec3 clothRest = transformed;
      {
        vec3 wind = ${WIND_GLSL};
        vec3 hook = aCell.xyz * vec3(0.015625, 0.01, 0.015625);
        float clothAngle = floor(aCell.w * 0.25) * ${(Math.PI / CLOTH_ANGLE_STEPS).toFixed(8)};
        vec2 across = vec2(cos(clothAngle), sin(clothAngle));
        // Face au vent, un drap se gonfle ; de profil, il ne fait que battre.
        float facing = dot(across, wind.xz);
        float gust = ${gustAt('hook')};
        float drop = max(hook.y - transformed.y, 0.0);
        float flutter = sin(uMotion * 4.3 - drop * 14.0 + dot(transformed.xz, vec2(7.0, 9.0)));
        float swing = (gust * facing + 0.22 * flutter) * VC_MOTION;
        transformed.xz += across * swing * drop;
        transformed.y += 0.5 * swing * swing * drop;
      }
      #endif
      #include <project_vertex>
      #ifdef VC_MOTION
        transformed = clothRest;
      #endif`,
  );
}
