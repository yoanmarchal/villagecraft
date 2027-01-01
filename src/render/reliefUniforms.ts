/**
 * Uniforms du relief (`RELIEF_GLSL`, relief.ts), partagés par tous les
 * matériaux du village et réglés en place quand le terrain change.
 */

import * as THREE from 'three';
import { WAVE_COUNT, type Relief } from './relief';
import { BEND_COUNT, type River } from './river';

/** Uniforms de la rivière (`RIVER_GLSL`, river.ts). */
export interface RiverUniforms {
  /** (demi-largeur — 0 : pas de rivière —, décalage, 1 si elle suit z). */
  uRiver: { value: THREE.Vector3 };
  /** Par méandre : (amplitude, nombre d'onde, phase). */
  uRiverBends: { value: THREE.Vector3[] };
}

export const createRiverUniforms = (): RiverUniforms => ({
  uRiver: { value: new THREE.Vector3() },
  uRiverBends: { value: Array.from({ length: BEND_COUNT }, () => new THREE.Vector3()) },
});

/** Compile, ou non, la formule de la rivière (`VC_RIVER`) dans un matériau qui lit le relief ou l'usure du sol. */
export function setRiverShader(material: THREE.Material, river: boolean): void {
  if ('VC_RIVER' in (material.defines ?? {}) === river) return;
  const { VC_RIVER: _removed, ...defines } = material.defines ?? {};
  material.defines = river ? { ...defines, VC_RIVER: '' } : defines;
  material.needsUpdate = true;
}

export function updateRiverUniforms(uniforms: RiverUniforms, river: River | null): void {
  uniforms.uRiver.value.set(river?.half ?? 0, river?.offset ?? 0, river?.axis === 'z' ? 1 : 0);
  uniforms.uRiverBends.value.forEach((bend, i) => bend.set(...(river?.bends[i] ?? [0, 0, 0])));
}

export interface ReliefUniforms extends RiverUniforms {
  /** (amplitude, rayon intérieur, rayon extérieur). */
  uRelief: { value: THREE.Vector3 };
  /** Par ondulation : (kx, kz, phase, amplitude). */
  uReliefWaves: { value: THREE.Vector4[] };
  /** Modelage cuit (canal rouge, demi-flottant) ; un texel nul sans modelage. */
  uSculpt: { value: THREE.DataTexture };
  /** (demi-côté du treillis, nœuds par côté). */
  uSculptMap: { value: THREE.Vector2 };
}

/**
 * Texture du modelage : demi-flottants (filtrage linéaire garanti en WebGL 2,
 * contrairement aux flottants 32 bits), un texel par nœud du treillis.
 */
function sculptTexture(heights: Float32Array | null, n: number): THREE.DataTexture {
  const data = new Uint16Array(n * n);
  if (heights) for (let i = 0; i < data.length; i += 1) data[i] = THREE.DataUtils.toHalfFloat(heights[i]);
  const texture = new THREE.DataTexture(data, n, n, THREE.RedFormat, THREE.HalfFloatType);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function createReliefUniforms(): ReliefUniforms {
  return {
    uRelief: { value: new THREE.Vector3(0, 1, 2) },
    uReliefWaves: { value: Array.from({ length: WAVE_COUNT }, () => new THREE.Vector4()) },
    uSculpt: { value: sculptTexture(null, 1) },
    uSculptMap: { value: new THREE.Vector2(0, 1) },
    ...createRiverUniforms(),
  };
}

export function updateReliefUniforms(uniforms: ReliefUniforms, relief: Relief): void {
  uniforms.uRelief.value.set(relief.amplitude, relief.inner, relief.outer);
  relief.waves.forEach(({ a, kx, kz, phase }, i) => uniforms.uReliefWaves.value[i].set(kx, kz, phase, a));
  uniforms.uSculpt.value.dispose();
  uniforms.uSculpt.value = sculptTexture(relief.sculpt?.heights ?? null, relief.sculpt?.n ?? 1);
  uniforms.uSculptMap.value.set(relief.sculpt?.half ?? 0, relief.sculpt?.n ?? 1);
  updateRiverUniforms(uniforms, relief.river);
}

export function disposeReliefUniforms(uniforms: ReliefUniforms): void {
  uniforms.uSculpt.value.dispose();
}
