/**
 * Matériaux "grow" — variante de MeshStandardMaterial (+ MeshDepthMaterial
 * pour les ombres) qui rejoue une transition d'apparition par cellule.
 *
 * Le mesh du village est un seul BufferGeometry fusionné (voir buildVillage.ts),
 * donc on ne peut pas animer chaque bloc via sa transform d'objet : chaque
 * vertex porte à la place le pivot et la hauteur de chute de sa cellule
 * (`aCell`, entiers compacts) et son horodatage (`aSpawn`).
 *
 * Deux variantes selon la hauteur de chute :
 *  - 0 (murs/fondations/arches) : scale uniforme depuis le pivot de la
 *    cellule, normales inchangées. Part d'`WALL_MIN_SCALE` plutôt que 0 —
 *    un scale depuis un point rendait le pop trop violent.
 *  - > 0 (toits) : le mix depuis le pivot fait paraître le toit "gonfler"
 *    depuis son centre, peu lisible pour une forme aussi anguleuse — on
 *    laisse la géométrie à sa taille réelle et on la fait tomber d'une
 *    petite hauteur.
 *
 * Easing ease-out simple (jamais > 1) : un ease-out-back avec rebond
 * dépasse la valeur cible en cours de route, donc le scale des murs poke
 * temporairement dans les voisins et le toit s'enfonce dans le mur en
 * atterrissant — visuellement une fusion/débordement des blocs.
 */

import * as THREE from 'three';
import { ROUND_SECTORS_GLSL } from '../town';
import { createReliefUniforms, type ReliefUniforms } from './reliefUniforms';
import { FLOOR_T } from './geometry/shells';
import { INTERIOR_LAMP_Y } from './cells/interiorParts';
import { injectPaint } from './paint/toneGlsl';
import { injectStreetLight } from './streetLight';
import {
  DETAIL_ALBEDO_APPLY,
  DETAIL_FRAGMENT_DECLARATIONS,
  DETAIL_NORMAL_APPLY,
  DETAIL_ROUGHNESS_APPLY,
  DETAIL_VERTEX_APPLY,
  DETAIL_VERTEX_DECLARATIONS,
} from './surfaceDetail';
import { injectClothSway } from './motion';

export const POP_DURATION = 0.45;
/**
 * Distance (unités monde) au-delà de laquelle le détail fin est masqué : uniform
 * partagé par tous les matériaux (le mur y perd sa teinte mortier), réglé par
 * VillageMeshes depuis `detailMinPixels`.
 */
export const detailFarUniform = { value: 40 };
/** 1 dans une ville ronde, partagé par tous les matériaux : réglé par VillageMeshes avec le village livré. */
export const roundUniform = { value: 0 };
/** Hauteur de chute des toits (en unités monde, ~1 par bloc) — "pas haut". */
export const ROOF_DROP_HEIGHT = 0.6;
/** Échelle de départ des murs — 0 (point) rendait le pop trop violent. */
const WALL_MIN_SCALE = 0.65;

// aCell : Int16 (non normalisé, lu en flottants) = (pivot : x, z × 64 et y × 100 ; w) avec
// w = code × 4 + mode d'éclairage intérieur 0-2 ; code = chute × 100 (mode 0)
// ou décalage vers le chandelier de la pièce (voir mergeParts).
const GROW_DECLARATIONS = `
  attribute vec4 aCell;
  attribute float aSpawn;
  uniform float uTime;
  uniform float uEnabled;

  float growEaseOut(float x) {
    return 1.0 - pow(1.0 - x, 3.0);
  }
`;

const GROW_APPLY = `
  {
    float growAge = clamp((uTime - aSpawn) / ${POP_DURATION.toFixed(3)}, 0.0, 1.0);
    float growT = uEnabled > 0.5 ? growEaseOut(growAge) : 1.0;
    // Le code ne porte une chute que hors pièce (mode 0) ; dans une pièce, c'est le décalage du chandelier.
    float growFallHeight = mod(aCell.w, 4.0) > 0.5 ? 0.0 : floor(aCell.w * 0.25) * 0.01;
    if (growFallHeight > 0.0) {
      transformed.y += (1.0 - growT) * growFallHeight;
    } else {
      float growScale = mix(${WALL_MIN_SCALE.toFixed(3)}, 1.0, growT);
      transformed = mix(aCell.xyz * vec3(0.015625, 0.01, 0.015625), transformed, growScale);
    }
  }
`;

/**
 * Éclairage intérieur des blocs creux. Les murs arrêtent le soleil : sans
 * lui, une pièce vue par la fenêtre n'est éclairée que par l'ambiante, donc
 * noire — et le mobilier à venir illisible. On simule une lampe à la hauteur
 * des flammes du chandelier de la pièce (un par pièce, voir roomLamps.ts —
 * chaque cellule connaît le décalage vers le sien), atténuée avec la distance :
 * les parts marqués intérieurs (`InteriorKind` — aménagement, et faces de
 * cavité de la coque) reçoivent `uInteriorLight` × albédo selon leur
 * orientation vers la lampe. Pierres, chaînages, cadres : jamais. Pas
 * d'ombre ni de vraie lumière three : un terme d'émission, calculé par
 * fragment, gratuit quel que soit le nombre de maisons.
 */
/** Cavité de la coque : entre plancher et plafond… */
const CAVITY_HALF_HEIGHT = (0.5 - FLOOR_T + 0.005).toFixed(3);
/**
 * …et du côté intérieur des murs. Une face verticale de la coque est
 * extérieure quand sa normale horizontale s'éloigne de l'axe de la cellule
 * et que son plan passe à au moins `EXTERIOR_SUPPORT` de lui (`dot(n, p)`) :
 * le contour extérieur, convexe, contient le cercle de rayon 0,5. Les faces
 * de la cavité regardent l'axe (valeur négative) ; tableaux des ouvertures et
 * bords de trémie en sont bien plus près. L'ancien test — distance à l'axe
 * le long de la normale, < 0,5 − WALL_T — prenait pour la pièce le fond des
 * gorges d'une tour accolée en hauteur (voir `innerSectionXZ`) : enduit et
 * lumière de la lampe derrière les pierres, une bande jaune sur la façade.
 */
export const EXTERIOR_SUPPORT = 0.45;
const EXTERIOR_SUPPORT_GLSL = EXTERIOR_SUPPORT.toFixed(3);
const LAMP_Y = INTERIOR_LAMP_Y.toFixed(3);
/** Atténuation horizontale de la lampe : moitié de l'éclairage à 2 cases du chandelier. */
const LAMP_FALLOFF = '0.25';

const INTERIOR_VERTEX_DECLARATIONS = `
  uniform float uRound;
  varying vec3 vInteriorLocal;
  varying vec3 vInteriorLamp;
  varying vec3 vInteriorNormal;
  varying float vInteriorMode;
`;

// Le sommet ne fait que transmettre position (repère de la cellule), lampe,
// normale et mode : tout le calcul est par fragment. Calculé par sommet puis
// interpolé, l'éclairage suivait les grands triangles irréguliers que la CSG
// laisse sur les murs (bandes et triangles plus clairs sur les murs intérieurs).
const INTERIOR_VERTEX_APPLY = `
  {
    // Mode : 0 aucun, 1 coque (cavité seulement), 2 aménagement (voir InteriorKind).
    vInteriorMode = mod(aCell.w, 4.0);
    vInteriorLocal = transformed - aCell.xyz * vec3(0.015625, 0.01, 0.015625);
    // Chandelier de la pièce : décalage (en cases) codé dans aCell.w (voir mergeParts).
    float lampCode = floor(aCell.w * 0.25);
    vInteriorLamp = vec3(floor(lampCode / 32.0) - 16.0, ${LAMP_Y}, mod(lampCode, 32.0) - 16.0);
    vInteriorNormal = objectNormal;
    if (uRound > 0.5) {
      // Ville ronde : retour au repère droit de la cellule (town.ts), où décalages et épaisseurs sont en cases.
      vec2 pivot = aCell.xz * 0.015625;
      float pivotRadius = max(length(pivot), 1e-3);
      vec2 outward = pivot / pivotRadius;
      float sectors = ${ROUND_SECTORS_GLSL};
      vec2 tilt = vec2(dot(transformed.xz, vec2(outward.y, -outward.x)), dot(transformed.xz, outward));
      float radius = max(length(tilt), 1e-3);
      vInteriorLocal.xz = vec2(atan(tilt.x, tilt.y) * sectors * ${(1 / (2 * Math.PI)).toFixed(6)}, radius - pivotRadius);
      vec2 here = transformed.xz / max(length(transformed.xz), 1e-3);
      vInteriorNormal.xz = vec2(dot(objectNormal.xz, vec2(here.y, -here.x)), dot(objectNormal.xz, here));
    }
  }
`;

const INTERIOR_FRAGMENT_DECLARATIONS = `
  uniform vec3 uInteriorLight;
  varying vec3 vInteriorLocal;
  varying vec3 vInteriorLamp;
  varying vec3 vInteriorNormal;
  varying float vInteriorMode;
`;

const INTERIOR_FRAGMENT_APPLY = `
  if (vInteriorMode > 0.5) {
    // Cavité : face intérieure d'un mur, où qu'elle soit le long du mur (il
    // file jusqu'au bord de la cellule le long d'un côté ouvert), jamais une
    // face extérieure, même au fond d'une gorge (voir EXTERIOR_SUPPORT).
    vec3 interiorAxis = abs(vInteriorNormal);
    float interiorSupport = interiorAxis.y > max(interiorAxis.x, interiorAxis.z)
      ? 0.0 // plancher, plafond : seule la hauteur compte
      : dot(vInteriorNormal.xz, vInteriorLocal.xz) / max(length(vInteriorNormal.xz), 1e-4);
    bool inCavity = abs(vInteriorLocal.y) < ${CAVITY_HALF_HEIGHT} && interiorSupport < ${EXTERIOR_SUPPORT_GLSL};
    if (vInteriorMode > 1.5 || inCavity) {
      vec3 toLamp = vInteriorLamp - vInteriorLocal + vec3(1e-4);
      float lampDistance = length(toLamp.xz);
      // Rebond des murs clairs : une face tournée à l'opposé de la lampe n'est jamais noire.
      float interiorLight = mix(max(dot(normalize(vInteriorNormal), normalize(toLamp)), 0.0), 1.0, 0.14)
        / (1.0 + ${LAMP_FALLOFF} * lampDistance * lampDistance);
      #ifdef VC_PAINTED
      // Style peint : halos de lampe francs, au bord déchiré ; ambrés près d'elle, plus sourds au fond.
      float lampStep = log2(max(interiorLight, 1e-3)) * 1.4 + vcDab.z * 0.22 + vcDab.x * 0.12;
      float lampFloor = floor(lampStep);
      interiorLight = exp2((lampFloor + smoothstep(0.44, 0.56, lampStep - lampFloor)) / 1.4);
      totalEmissiveRadiance += diffuseColor.rgb * uInteriorLight * interiorLight
        * mix(vec3(0.92, 0.94, 1.12), vec3(1.08, 1.0, 0.84), smoothstep(0.15, 0.6, interiorLight));
      #else
      totalEmissiveRadiance += diffuseColor.rgb * uInteriorLight * interiorLight;
      #endif
    }
  }
`;

function injectInterior(shader: THREE.WebGLProgramParametersWithUniforms, interiorLight: { value: THREE.Color }): void {
  shader.uniforms.uInteriorLight = interiorLight;
  shader.uniforms.uRound = roundUniform;
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `${INTERIOR_VERTEX_DECLARATIONS}\n#include <common>`)
    .replace('#include <project_vertex>', `${INTERIOR_VERTEX_APPLY}\n#include <project_vertex>`);
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `${INTERIOR_FRAGMENT_DECLARATIONS}\n#include <common>`)
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${INTERIOR_FRAGMENT_APPLY}`);
}

/**
 * Détail de surface procédural (surfaceDetail.ts) : patine, grain et relief.
 * Après `injectInterior` (lit `vInteriorMode`) et `injectGrow` (la position
 * monde est celle du sommet une fois animé).
 */
function injectDetail(shader: THREE.WebGLProgramParametersWithUniforms, relief: ReliefUniforms): void {
  Object.assign(shader.uniforms, relief);
  shader.uniforms.uDetailFar = detailFarUniform;
  shader.vertexShader = shader.vertexShader
    .replace(
      '#include <common>',
      `${DETAIL_VERTEX_DECLARATIONS}
#include <common>`,
    )
    .replace(
      '#include <project_vertex>',
      `${DETAIL_VERTEX_APPLY}
#include <project_vertex>`,
    );
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `${DETAIL_FRAGMENT_DECLARATIONS}
#include <common>`,
    )
    .replace(
      '#include <color_fragment>',
      `#include <color_fragment>
${DETAIL_ALBEDO_APPLY}`,
    )
    .replace(
      '#include <roughnessmap_fragment>',
      `#include <roughnessmap_fragment>
${DETAIL_ROUGHNESS_APPLY}`,
    )
    .replace(
      '#include <normal_fragment_maps>',
      `#include <normal_fragment_maps>
${DETAIL_NORMAL_APPLY}`,
    );
}

interface GrowUniforms {
  uTime: { value: number };
  uEnabled: { value: number };
}

function injectGrow(shader: THREE.WebGLProgramParametersWithUniforms, uniforms: GrowUniforms): void {
  // `uTime` par défaut à 0 ferait calculer `growAge` comme 0 pour TOUTES les
  // cellules (même déjà posées depuis longtemps) le temps qu'`updateGrowTime`
  // tourne au prochain frame — un flash d'un frame où tout le groupe se
  // redessine "juste apparu". Ça se voit à chaque recompilation de shader,
  // donc à chaque rebuild de matériau (ex: on drag un slider qui régénère la
  // géométrie en continu). On amorce donc `uTime` à l'heure réelle de
  // création du matériau plutôt qu'à 0 — et on garde les mêmes objets d'une
  // compilation à l'autre (changement de style) : l'heure y est déjà à jour.
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `${GROW_DECLARATIONS}\n#include <common>`)
    .replace('#include <project_vertex>', `${GROW_APPLY}\n#include <project_vertex>`);
}

export interface GrowMaterialSet {
  material: THREE.MeshStandardMaterial;
  depthMaterial: THREE.MeshDepthMaterial;
  /** Lumière intérieure (couleur × intensité) : uniform partagé, à muter en place (`.value.copy(…)`). */
  interiorLight: { value: THREE.Color };
}

export interface GrowMaterialOptions {
  /**
   * Détail de surface procédural (patine, grain, relief). À couper pour les
   * vitres et les pièces lumineuses : un verre taché se lit comme sale.
   */
  detail?: boolean;
  /** Fond de mur teinté en mortier (voir `MaterialSpec.masonry`) ; suppose `detail`. */
  masonry?: boolean;
  /** Linge qui bouge au vent quand la scène est animée (voir `MaterialSpec.cloth`). */
  cloth?: boolean;
  /**
   * Relief du terrain (reliefUniforms.ts) : uniforms partagés, à
   * régler en place. Sert à salir le pied des murs au ras du sol réel.
   */
  relief?: ReliefUniforms;
}

export function createGrowMaterialSet(
  params: THREE.MeshStandardMaterialParameters,
  { detail = false, masonry = false, cloth = false, relief = createReliefUniforms() }: GrowMaterialOptions = {},
): GrowMaterialSet {
  const growUniforms: GrowUniforms = { uTime: { value: performance.now() / 1000 }, uEnabled: { value: 1 } };
  // Objet uniform créé ici et non à la compilation : une mise à jour avant
  // la première compilation du shader n'est ainsi jamais perdue.
  const interiorLight = { value: new THREE.Color(0, 0, 0) };

  const material = new THREE.MeshStandardMaterial(params);
  // three partage les programmes dont `onBeforeCompile` a le même texte :
  // sans clé distincte, les variantes avec et sans détail se confondraient.
  material.customProgramCacheKey = () =>
    `grow${detail ? '-detail' : ''}${masonry ? '-masonry' : ''}${cloth ? '-cloth' : ''}`;
  if (masonry) {
    // Les faces de cavité de la coque (même critère que l'éclairage intérieur) restent enduites.
    material.defines = { ...material.defines, VC_MASONRY: '', VC_EXTERIOR_SUPPORT: EXTERIOR_SUPPORT_GLSL };
  }
  material.onBeforeCompile = (shader) => {
    injectGrow(shader, growUniforms);
    injectInterior(shader, interiorLight);
    if (detail) {
      injectDetail(shader, relief);
      // Pavés et marches, au ras du sol : les pièces ont leur lampe, et un mur éclairé d'en bas semblait brûler.
      injectStreetLight(
        shader,
        `(1.0 - step(0.5, vInteriorMode)) * smoothstep(0.4, 0.7, vInteriorNormal.y)
          * (1.0 - smoothstep(0.15, 0.4, vDetailPos.y - vcGroundHeight(vDetailPos.xz)))`,
      );
      injectPaint(shader, material);
    }
    if (cloth) injectClothSway(shader);
    material.userData.shader = shader;
  };

  // Les ombres portées passent par un matériau de profondeur séparé : sans
  // le même décalage, l'ombre d'un bloc apparaîtrait instantanément en taille
  // finale pendant que le bloc lui-même grandit encore.
  const depthMaterial = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  depthMaterial.onBeforeCompile = (shader) => {
    injectGrow(shader, growUniforms);
    depthMaterial.userData.shader = shader;
  };

  return { material, depthMaterial, interiorLight };
}

export function updateGrowTime(set: GrowMaterialSet, time: number, enabled: boolean): void {
  const shader1 = set.material.userData.shader as THREE.WebGLProgramParametersWithUniforms | undefined;
  if (shader1) {
    shader1.uniforms.uTime.value = time;
    shader1.uniforms.uEnabled.value = enabled ? 1 : 0;
  }

  const shader2 = set.depthMaterial.userData.shader as THREE.WebGLProgramParametersWithUniforms | undefined;
  if (shader2) {
    shader2.uniforms.uTime.value = time;
    shader2.uniforms.uEnabled.value = enabled ? 1 : 0;
  }
}

export function disposeGrowMaterialSet(set: GrowMaterialSet): void {
  set.material.dispose();
  set.depthMaterial.dispose();
}
