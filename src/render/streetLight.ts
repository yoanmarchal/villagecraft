/**
 * Lumière des fenêtres sur la rue, le soir : une carte d'un texel par case dit
 * combien chaque case vide reçoit des fenêtres du rez-de-chaussée voisines. Le
 * sol, les pavés et le pied des murs d'en face s'y réchauffent, sans une seule
 * vraie lampe (une par fenêtre coûterait bien plus que la scène entière).
 */

import * as THREE from 'three';
import type { RoundTown } from '../town';

/** Cases couvertes autour de la grille : la lueur d'un mur de bord tombe dans l'herbe. */
const MARGIN = 3;
/** Part reçue par la case au pied de la fenêtre, puis par les suivantes. */
const REACH = [1, 0.35];
/** Une fenêtre perchée (socle d'une maison en pente) éclaire de moins en moins le sol, par case de hauteur. */
const HEIGHT_LOSS = 1.3;

export interface StreetLightMap {
  data: Uint8Array<ArrayBuffer>;
  width: number;
  depth: number;
  /** Texels par unité du monde. */
  density: number;
}

/**
 * `built` : la case porte un bâtiment au sol ; `windows` : cases dont le
 * rez-de-chaussée a une fenêtre, et hauteur de son plancher au-dessus du sol.
 */
export function streetLightMap(
  built: (x: number, z: number) => boolean,
  windows: Iterable<{ x: number; z: number; lift: number }>,
  gridWidth: number,
  gridDepth: number,
): StreetLightMap {
  const width = gridWidth + 2 * MARGIN;
  const depth = gridDepth + 2 * MARGIN;
  const light = new Float32Array(width * depth);
  for (const { x, z, lift } of windows) {
    const strength = Math.exp(-HEIGHT_LOSS * Math.max(0, lift));
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      for (let step = 1; step <= REACH.length; step += 1) {
        const [cx, cz] = [x + dx * step, z + dz * step];
        if (built(cx, cz)) break;
        light[(cz + MARGIN) * width + cx + MARGIN] += REACH[step - 1] * strength;
      }
    }
  }
  // Deux façades face à face n'éclairent pas deux fois plus : la somme plafonne.
  return { data: Uint8Array.from(light, (sum) => Math.round(255 * (1 - Math.exp(-sum)))), width, depth, density: 1 };
}

/** Texels par unité dans une ville ronde, dont les cases ne sont pas alignées sur la carte. */
const ROUND_DENSITY = 3;

/** La même carte pour une ville ronde : lueur calculée par case, puis dessinée dans le monde. */
export function roundStreetLightMap(
  built: (x: number, z: number) => boolean,
  windows: Iterable<{ x: number; z: number; lift: number }>,
  town: RoundTown,
): StreetLightMap {
  const light = new Map<string, number>();
  for (const { x, z, lift } of windows) {
    const strength = Math.exp(-HEIGHT_LOSS * Math.max(0, lift));
    for (const [dx, dz] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      let [cx, cz] = [x, z];
      for (let step = 1; step <= REACH.length; step += 1) {
        [cx, cz] = town.neighbour(cx, cz, dx, dz);
        if (built(cx, cz)) break;
        const key = `${cx},${cz}`;
        light.set(key, (light.get(key) ?? 0) + REACH[step - 1] * strength);
      }
    }
  }
  const width = (town.extent + 2 * MARGIN) * ROUND_DENSITY;
  const data = new Uint8Array(width * width);
  for (let j = 0; j < width; j += 1) {
    for (let i = 0; i < width; i += 1) {
      const cell = town.cellAt(
        (i + 0.5) / ROUND_DENSITY - town.radius - MARGIN,
        (j + 0.5) / ROUND_DENSITY - town.radius - MARGIN,
      );
      data[j * width + i] = Math.round(255 * (1 - Math.exp(-(light.get(`${cell.x},${cell.z}`) ?? 0))));
    }
  }
  return { data, width, depth: width, density: ROUND_DENSITY };
}

const texture = (data: Uint8Array<ArrayBuffer>, width: number, depth: number) => {
  const map = new THREE.DataTexture(data, width, depth, THREE.RedFormat);
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearFilter;
  map.unpackAlignment = 1;
  map.needsUpdate = true;
  return map;
};

/** Partagés par le terrain, les touffes et le village, réglés en place par VoxelScene. */
export const streetLightUniforms = {
  uStreetMap: { value: texture(new Uint8Array(1), 1, 1) },
  uStreetSize: { value: new THREE.Vector2(1, 1) },
  /** Couleur × intensité ; noir le jour. */
  uStreetGlow: { value: new THREE.Color(0, 0, 0) },
};

export function updateStreetLight({ data, width, depth, density }: StreetLightMap): void {
  streetLightUniforms.uStreetMap.value.dispose();
  streetLightUniforms.uStreetMap.value = texture(data, width, depth);
  streetLightUniforms.uStreetSize.value.set(width / density, depth / density);
}

/**
 * Ajoute la lueur à un matériau standard qui a le varying `vDetailPos`.
 * `share` : expression GLSL de la part reçue (0 à 1) ; par défaut, tout.
 */
export function injectStreetLight(shader: { uniforms: object; fragmentShader: string }, share = '1.0'): void {
  Object.assign(shader.uniforms, streetLightUniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `uniform sampler2D uStreetMap;
      uniform vec2 uStreetSize;
      uniform vec3 uStreetGlow;
      #include <common>`,
    )
    .replace(
      '#include <emissivemap_fragment>',
      `#include <emissivemap_fragment>
      if (uStreetGlow.r > 0.0) {
        float street = textureLod(uStreetMap, vDetailPos.xz / uStreetSize + 0.5, 0.0).r;
        street *= ${share};
        #ifdef VC_PAINTED
          // Flaques de lumière à deux valeurs, au bord déchiré.
          float streetEdge = street + (vcDab.z * 0.1 + vcDab.x * 0.06) * step(0.01, street);
          street = 0.28 * smoothstep(0.12, 0.18, streetEdge) + 0.4 * smoothstep(0.34, 0.4, streetEdge);
        #endif
        totalEmissiveRadiance += diffuseColor.rgb * uStreetGlow * street;
      }`,
    );
}
