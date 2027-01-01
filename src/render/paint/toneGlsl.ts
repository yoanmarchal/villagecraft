/**
 * Style peint : la lumière ne dégrade plus une couleur, elle choisit un ton
 * parmi quatre — deux au soleil, deux à l'ombre — aux bords déchirés par des
 * coups de pinceau (dabs.ts). Idée reprise de Shadeland
 * (https://github.com/xikhar/shadeland), réécrite pour nos matériaux.
 *
 * Branché sur un MeshStandardMaterial par `injectPaint()` et activé par
 * `setPainted()` : un `define` choisit le programme, donc le shader réaliste
 * reste exactement le même texte.
 */

import * as THREE from 'three';
import { createDabTexture } from './dabs';

/** Partagés par tous les matériaux, réglés en place par VoxelScene. */
export const paintUniforms = {
  uDabs: { value: null as THREE.Texture | null },
  uPaintSun: { value: new THREE.Color(1, 1, 1) },
  uPaintShade: { value: new THREE.Color(0.4, 0.4, 0.5) },
};

const DECLARATIONS = `
  uniform sampler2D uDabs;
  uniform vec3 uPaintSun;
  uniform vec3 uPaintShade;
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
    uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
  #endif
  // Coups de pinceau (-1 à 1), ancrés au monde : fins (xy) et larges (zw).
  vec4 vcDab;
  // 1 : les ombres portées ont un bord déchiré ; 0 dans les pièces (surfaceDetail.ts).
  float vcRagged;
  // Clarté du second ton au soleil (surface qui s'en détourne).
  float vcMidTone;
  // Déchirure des bords entre tons, soleil tourné vers le spectateur, teinte propre de l'ombre.
  float vcEdgeAmount;
  float vcSunBend;
  vec3 vcShadeHue;
  // Numéro lu par l'encre (Ink.tsx) dans l'alpha : 0,15 sol, 0,3 feuillage, 0,45 – 0,9 bâti selon la face.
  float vcInkId;

  // Projection oblique : aucune face droite n'y dégénère, et pas de couture entre faces.
  vec2 vcDabUv(vec3 p) {
    return p.xz + p.y * vec2(0.73, 0.41);
  }
`;

const START = `
  vcRagged = 1.0;
  vcMidTone = 0.76;
  vcEdgeAmount = 1.0;
  vcSunBend = 0.0;
  vcShadeHue = vec3(1.0);
  vcInkId = 0.15;
  vcDab = vec4(texture2D(uDabs, vcDabUv(vDetailPos) * 0.55).rg, texture2D(uDabs, vcDabUv(vDetailPos) * 0.13 + 0.37).rg) * 2.0 - 1.0;
`;

// Le bord d'une ombre suit les coups de pinceau : le point est déplacé dans le
// plan de la surface (hors du plan, elle s'ombrerait elle-même).
const SHADOW_SHIFT = `
  vec4 vcShadowShift = vec4(0.0);
  #if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  {
    vec3 paintWorldNormal = inverseTransformDirection(nonPerturbedNormal, viewMatrix);
    vec3 paintShift = vec3(vcDab.x, vcDab.y, -vcDab.x) * 0.045 + vec3(vcDab.z, vcDab.w, -vcDab.z) * 0.03;
    paintShift -= paintWorldNormal * dot(paintShift, paintWorldNormal);
    vcShadowShift = directionalShadowMatrix[ 0 ] * vec4(paintShift * vcRagged, 0.0);
  }
  #endif
`;

const TONES = `
  #if NUM_DIR_LIGHTS > 0
  {
    vec3 paintSunDirection = normalize(mix(directionalLights[ 0 ].direction, vec3(-0.25, 0.45, 0.86), vcSunBend));
    // Après la boucle de three, directLight porte encore la couleur du soleil × l'ombre portée.
    float paintCast = directLight.color.g / max(directionalLights[ 0 ].color.g, 1e-4);
    float paintFacing = dot(nonPerturbedNormal, paintSunDirection);
    // De loin, les touches fines ne feraient que moucheter : seules les larges restent.
    float paintNear = 1.0 - smoothstep(6.0, 20.0, length(vViewPosition));
    float paintEdge = (vcDab.x * 0.07 * paintNear + vcDab.z * 0.09) * vcEdgeAmount;
    float paintLit = smoothstep(0.12, 0.88, paintCast) * smoothstep(0.0, 0.07, paintFacing + paintEdge * 0.35);
    float paintLight = smoothstep(0.34, 0.4, paintFacing + paintEdge);
    // À l'ombre, une lumière d'appoint venue de la gauche de l'image garde leur volume aux façades.
    float paintFill = dot(nonPerturbedNormal, vec3(-0.68, 0.49, 0.54));
    float paintOpen = smoothstep(0.24, 0.32, paintFill + paintEdge);
    vec3 paintSunny = uPaintSun * mix(vcMidTone, 1.0, paintLight);
    vec3 paintShady = uPaintShade * vcShadeHue * mix(vec3(0.74, 0.76, 0.84), vec3(1.0), paintOpen);
    // Un pigment franc, plus encore à l'ombre : elle perd de la clarté, jamais sa couleur.
    // Sauf sous la lune (lumière bleue), où tout se fond dans le bleu.
    float paintVivid = mix(1.32, 1.14, paintLit);
    paintVivid = mix(paintVivid, 1.0, step(uPaintSun.r, uPaintSun.b));
    float paintLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    vec3 paintPigment = max(mix(vec3(paintLuma), diffuseColor.rgb, paintVivid), 0.0);
    reflectedLight.directDiffuse = paintPigment * mix(paintShady, paintSunny, paintLit);
    reflectedLight.indirectDiffuse = vec3(0.0);
    reflectedLight.directSpecular = vec3(0.0);
    reflectedLight.indirectSpecular = vec3(0.0);
  }
  #endif
`;

// Air : le lointain perd d'abord ses couleurs chaudes, puis pâlit, par paliers au bord déchiré.
const AIR = `
  #ifdef USE_FOG
  {
    float airDepth = smoothstep(fogNear, fogFar, vFogDepth);
    float airRise = airDepth * 9.0 + (vcDab.z + vcDab.w) * 0.22;
    float airStep = floor(airRise);
    float air = clamp((airStep + smoothstep(0.25, 0.75, airRise - airStep)) / 9.0, 0.0, 1.0);
    // Rejoint le vrai brouillard au bout, où le terrain doit se perdre dans l'horizon.
    air = mix(air, airDepth, smoothstep(0.75, 1.0, airDepth));
    float airLuminance = dot(gl_FragColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    gl_FragColor.rgb = mix(gl_FragColor.rgb, airLuminance * vec3(0.82, 1.03, 1.12), smoothstep(0.0, 0.45, air) * 0.6);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, air);
  }
  #endif
  gl_FragColor.a = vcInkId;
`;

const LIGHTS = THREE.ShaderChunk.lights_fragment_begin.replace(
  'vDirectionalShadowCoord[ i ]',
  '( vDirectionalShadowCoord[ i ] + vcShadowShift )',
);

/** Le shader compilé est-il celui du style peint ? */
export const isPainted = (material: THREE.Material): boolean => material.defines?.VC_PAINTED !== undefined;

/**
 * À appeler en dernier dans `onBeforeCompile` ; suppose le varying
 * `vDetailPos` (surfaceDetail.ts). Les uniforms sont branchés dans les deux
 * styles : three garde ceux de la dernière compilation quand il reprend un
 * programme déjà compilé.
 */
export function injectPaint(
  shader: Pick<THREE.WebGLProgramParametersWithUniforms, 'uniforms' | 'fragmentShader'>,
  material: THREE.Material,
): void {
  Object.assign(shader.uniforms, paintUniforms);
  if (!isPainted(material)) return;
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', `${DECLARATIONS}\nvoid main() {\n${START}`)
    .replace('#include <lights_fragment_begin>', `${SHADOW_SHIFT}\n${LIGHTS}`)
    .replace('#include <fog_fragment>', AIR)
    .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>\n${TONES}`);
}

/** Bascule un matériau (voir `injectPaint`) d'un style à l'autre. */
export function setPainted(material: THREE.Material, painted: boolean): void {
  if (isPainted(material) === painted) return;
  if (painted) {
    paintUniforms.uDabs.value ??= createDabTexture();
    material.defines = { ...material.defines, VC_PAINTED: '' };
  } else {
    const { VC_PAINTED: _removed, ...defines } = material.defines ?? {};
    material.defines = defines;
  }
  material.needsUpdate = true;
}
