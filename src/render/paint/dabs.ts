/**
 * Texture de coups de pinceau, raccordable : chaque touche est un rectangle
 * allongé d'une seule valeur, à bout sec. Elle déchire les bords entre tons
 * (toneGlsl.ts) ; sa moyenne reste à 0,5, donc de loin — par les mipmaps — les
 * bords redeviennent nets. Dessinée une fois, par le processeur : pas d'état
 * WebGL à préserver, et rien n'est calculé tant que le style peint n'a pas servi.
 */

import * as THREE from 'three';
import { hash3 } from '../../utils/noise';

export const DAB_TEXTURE_SIZE = 512;

/** Nombre de touches et longueur (fraction du motif), des plus grandes aux plus petites. */
const DAB_SIZES: ReadonlyArray<readonly [count: number, length: number]> = [
  [70, 0.17],
  [170, 0.085],
  [420, 0.042],
  [700, 0.02],
];

/** Deux couches indépendantes (r, g) de touches, 0 – 255. */
export function paintDabs(size = DAB_TEXTURE_SIZE): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(size * size * 2).fill(128);
  for (let layer = 0; layer < 2; layer += 1) {
    let seed = layer * 5000;
    for (const [count, length] of DAB_SIZES) {
      for (let i = 0; i < count; i += 1, seed += 1) {
        const cx = hash3(seed, 1, 0) * size;
        const cy = hash3(seed, 2, 0) * size;
        const angle = (hash3(seed, 3, 0) - 0.5) * 1.3;
        const value = hash3(seed, 4, 0) * 255;
        const halfLength = (length * size * (0.7 + 0.6 * hash3(seed, 5, 0))) / 2;
        const halfWidth = halfLength * 0.42;
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        const reach = Math.ceil(halfLength + halfWidth);
        for (let y = Math.floor(cy) - reach; y <= cy + reach; y += 1) {
          for (let x = Math.floor(cx) - reach; x <= cx + reach; x += 1) {
            const along = ((x - cx) * cos + (y - cy) * sin) / halfLength;
            const across = ((y - cy) * cos - (x - cx) * sin) / halfWidth;
            // Bout sec : chaque poil du pinceau s'arrête à sa propre distance.
            const bristle = hash3(seed, 10 + Math.round((across + 1) * 5), 0);
            const body = 1 - Math.max(Math.abs(across), along > 0 ? along / (0.7 + 0.3 * bristle) : -along);
            const cover = Math.min(1, body * 6);
            if (cover <= 0) continue;
            const at = (((y + size) % size) * size + ((x + size) % size)) * 2 + layer;
            data[at] += (value - data[at]) * cover;
          }
        }
      }
    }
  }
  return data;
}

export function createDabTexture(): THREE.DataTexture {
  const texture = new THREE.DataTexture(paintDabs(), DAB_TEXTURE_SIZE, DAB_TEXTURE_SIZE, THREE.RGFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}
