/** Uniforms de l'usure de l'herbe (`WEAR_GLSL`, grass.ts), partagés par le terrain et les touffes. */

import * as THREE from 'three';
import type { WearMap } from './grass';
import { createRiverUniforms, type RiverUniforms } from './reliefUniforms';

export interface WearUniforms extends RiverUniforms {
  uWear: { value: THREE.DataTexture };
  uWearSize: { value: THREE.Vector2 };
}

function wearTexture({ data, width, depth }: WearMap): THREE.DataTexture {
  const texture = new THREE.DataTexture(data, width, depth, THREE.RedFormat);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  // Un octet par texel : lignes sans bourrage à 4 octets.
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

export function createWearUniforms(): WearUniforms {
  return {
    uWear: { value: wearTexture({ data: new Uint8Array(1), width: 1, depth: 1 }) },
    uWearSize: { value: new THREE.Vector2(1, 1) },
    ...createRiverUniforms(),
  };
}

export function updateWearUniforms(uniforms: WearUniforms, wear: WearMap): void {
  uniforms.uWear.value.dispose();
  uniforms.uWear.value = wearTexture(wear);
  uniforms.uWearSize.value.set(wear.width, wear.depth);
}
