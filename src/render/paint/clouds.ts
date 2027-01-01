/**
 * Bande de cumulus du style peint, dessinée une fois : chaque nuage est un tas
 * de têtes rondes, elles-mêmes faites de têtes plus petites, à pied dissous.
 * La texture ne porte que des valeurs — clarté (r) et présence (g) : les
 * couleurs viennent de l'ambiance (SkyDome.tsx), rien n'est à redessiner quand
 * elle change. Immobile : l'image reste fixe au repos.
 */

import * as THREE from 'three';
import { hash3 } from '../../utils/noise';

/** Raccordable en largeur (azimut) ; en hauteur, de l'horizon à `CLOUD_TOP` (radians). */
export const CLOUD_WIDTH = 2048;
export const CLOUD_HEIGHT = 512;
export const CLOUD_TOP = 0.85;

/** Nuages du plus lointain (petit, bas) au plus proche. */
const CLOUD_COUNT = 11;
/** Lumière venue d'en haut à gauche. */
const LIGHT = [-0.48, 0.72, 0.5];

export function paintClouds(width = CLOUD_WIDTH, height = CLOUD_HEIGHT): Uint8Array<ArrayBuffer> {
  const data = new Uint8Array(width * height * 2);
  let salt = 0;
  const random = () => hash3((salt += 1), 77, 3);

  /** Une tête : sphère éclairée, fondue au-dessous de `foot`. */
  const head = (cx: number, cy: number, radius: number, foot: number, tall: number) => {
    const reach = Math.ceil(radius * 1.1);
    for (let y = Math.max(0, Math.floor(cy) - reach); y <= Math.min(height - 1, cy + reach); y += 1) {
      const sink = Math.min(1, Math.max(0, (y - foot) / (tall * 0.22) + 0.5));
      if (sink <= 0) continue;
      for (let x = Math.floor(cx) - reach; x <= cx + reach; x += 1) {
        const [dx, dy] = [(x - cx) / radius, (y - cy) / radius];
        const distance = Math.hypot(dx, dy);
        const cover = Math.min(1, Math.max(0, (1.08 - distance) * 5)) * sink;
        if (cover <= 0) continue;
        const facing = dx * LIGHT[0] + dy * LIGHT[1] + Math.sqrt(Math.max(0, 1 - distance * distance)) * LIGHT[2];
        const rise = Math.min(1, Math.max(0, (y - foot) / tall));
        const tone = 255 * Math.min(1, Math.max(0, 0.18 + 0.42 * facing + 0.42 * rise));
        const at = (y * width + (((x % width) + width) % width)) * 2;
        data[at] += (tone - data[at]) * Math.min(1, cover * 1.6);
        data[at + 1] = Math.max(data[at + 1], cover * 255);
      }
    }
  };

  for (let i = 0; i < CLOUD_COUNT; i += 1) {
    const near = i / (CLOUD_COUNT - 1);
    const span = width * (0.045 + 0.1 * near) * (0.75 + 0.5 * random());
    const tall = span * (0.34 + 0.2 * random());
    const foot = height * (0.07 + 0.42 * near * (0.6 + 0.4 * random()));
    const cx = width * (((i * 0.618) % 1) + 0.05 * random());
    const heads = 5 + Math.floor(near * 4);
    for (let k = 0; k < heads; k += 1) {
      const t = (k + 0.5) / heads - 0.5;
      const bell = 1 - (2 * Math.abs(t)) ** 2;
      const radius = tall * (0.24 + 0.3 * bell * (0.6 + 0.6 * random()));
      const x = cx + t * span;
      const y = foot + tall * bell * (0.25 + 0.35 * random());
      head(x, y, radius, foot, tall);
      for (let j = 0; j < 7; j += 1) {
        const angle = Math.PI * (0.02 + 0.96 * ((j + random()) / 7));
        head(
          x + Math.cos(angle) * radius * 0.85,
          y + Math.sin(angle) * radius * 0.8,
          radius * (0.22 + 0.26 * random()),
          foot,
          tall,
        );
      }
    }
  }
  return data;
}

export function createCloudTexture(): THREE.DataTexture {
  const texture = new THREE.DataTexture(paintClouds(), CLOUD_WIDTH, CLOUD_HEIGHT, THREE.RGFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Couleur du ciel peint. Suppose `direction`, `elevation`, `night`, les
 * uniforms du dôme et `uDabs` / `uClouds` ; écrit `color` et `cloud`.
 */
export const PAINTED_SKY = `
    vec2 skyDab = texture2D(uDabs, direction.xz / (direction.y + 0.35) * 0.42).rg * 2.0 - 1.0;
    // Dégradé en lavis : des paliers à bord irrégulier, inclinés d'une bande à l'autre.
    float skyRise = (1.0 - exp(-elevation * 3.0)) * 6.0
      + (vcNoise(direction * 3.1 + 4.0) - 0.5) * 1.5 + skyDab.x * 0.22;
    float skyStep = floor(skyRise);
    skyRise = (skyStep + smoothstep(0.22, 0.78, skyRise - skyStep)) / 6.0;
    vec3 color = mix(uHorizon, uTop, clamp(skyRise, 0.0, 1.0));

    // Deux tours de bande : l'azimut se répète à l'opposé, jamais dans la même image.
    vec2 cloudUv = vec2(atan(direction.z, direction.x) * ${(1 / Math.PI).toFixed(6)}, asin(clamp(direction.y, 0.0, 1.0)) / ${CLOUD_TOP.toFixed(3)});
    cloudUv += skyDab.yx * vec2(0.0035, 0.007);
    vec2 cloudValue = textureLod(uClouds, vec2(cloudUv.x, min(cloudUv.y, 0.995)), 0.0).rg;
    float cloud = smoothstep(0.42, 0.6, cloudValue.g) * step(cloudUv.y, 0.99) * smoothstep(0.0, 0.05, direction.y);
    float cloudTone = cloudValue.r + skyDab.y * 0.045;
    // Blancs teintés par le soleil : crème à midi, pêche au couchant.
    vec3 skySun = mix(vec3(1.0), uSunLight / max(max(uSunLight.r, uSunLight.g), max(uSunLight.b, 1e-3)), 0.8);
    vec3 cloudLight = mix(uHorizon, skySun, 0.72 * (1.0 - night)) * (1.08 - 0.5 * night);
    vec3 cloudShade = mix(uTop, uHorizon, 0.72) * mix(vec3(0.86, 0.87, 0.94), vec3(1.15), night);
    vec3 cloudColor = mix(cloudShade, mix(cloudShade, cloudLight, 0.42), smoothstep(0.3, 0.34, cloudTone));
    cloudColor = mix(cloudColor, mix(cloudShade, cloudLight, 0.78), smoothstep(0.5, 0.54, cloudTone));
    cloudColor = mix(cloudColor, cloudLight, smoothstep(0.7, 0.74, cloudTone));
    color = mix(color, cloudColor, cloud * (0.96 - 0.3 * night));
`;
