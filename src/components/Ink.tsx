/**
 * Encre du style peint : un trait brun et fin autour des volumes, jamais noir.
 *
 * Tout tient dans la passe d'effets qui existe déjà : ni seconde passe de
 * géométrie, ni attribut de plus. La silhouette vient de la profondeur — la
 * profondeur brute est linéaire à l'écran sur un plan, donc sa dérivée seconde
 * est nulle sur un mur ou un sol vus en biais, et ne réagit qu'aux vrais bords.
 * Les arêtes entre deux faces viennent du canal alpha, où les matériaux peints
 * écrivent leur famille et leur orientation (`vcInkId`, toneGlsl.ts).
 * L'étalonnage remet l'alpha à 1 (ColorGrade.tsx).
 */

import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { Matrix4, PerspectiveCamera, Uniform, Vector2, type Texture } from 'three';
import { Effect, EffectAttribute } from 'postprocessing';
import { paintUniforms } from '../render/paint/toneGlsl';

const FRAGMENT_SHADER = `
  uniform sampler2D uDabs;
  uniform mat4 uInkWorld;
  uniform vec2 uInkFrustum;
  uniform vec2 uInkPlanes;
  uniform float uInkWidth;

  // Inverse de la distance (le long de l'axe de vue), linéaire à l'écran sur un plan.
  float inkNear(vec2 uv) {
    float raw = readDepth(uv);
    return (1.0 - raw * (uInkPlanes.y - uInkPlanes.x) / uInkPlanes.y) / uInkPlanes.x;
  }

  // Arête : au plus grand numéro de la tracer, pour un trait d'un seul côté.
  float inkFace(float here, float there) {
    return smoothstep(0.07, 0.13, here - there) * step(there, 0.93);
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
    float here = max(inkNear(uv), 1e-4);
    float distanceHere = 1.0 / here;
    // Pression : irrégulière, accrochée au monde — à l'écran, elle glisserait quand la caméra tourne.
    vec3 viewPosition = vec3((uv * 2.0 - 1.0) * uInkFrustum, -1.0) * distanceHere;
    vec3 world = (uInkWorld * vec4(viewPosition, 1.0)).xyz;
    // Au loin, des appuis plus longs : à pas constant, le trait serait haché.
    float hand = textureLod(uDabs, (world.xz + world.y * vec2(0.73, 0.41)) * 0.14, 2.0).r;
    // La plume s'écrase : le trait gonfle et s'affine, sans échantillon de plus.
    float nib = uInkWidth * mix(0.75, 2.1, smoothstep(0.3, 0.7, hand));
    vec2 stepX = vec2(texelSize.x * nib, 0.0);
    vec2 stepY = vec2(0.0, texelSize.y * nib);
    float left = inkNear(uv - stepX);
    float right = inkNear(uv + stepX);
    float down = inkNear(uv - stepY);
    float up = inkNear(uv + stepY);
    // Négatif du côté le plus proche seulement : il porte le trait, une fois.
    float bend = max(2.0 * here - left - right, 2.0 * here - down - up) * distanceHere;

    float id = inputColor.a;
    // Bornes larges : au bord d'une feuille, l'anticrénelage mélange son numéro (0,3) à celui du sol (0,15).
    float leafy = step(0.16, id) * step(id, 0.42);
    // Un feuillage ne reçoit que sa silhouette : cerner chaque masse scintille quand la caméra tourne.
    float outline = smoothstep(mix(0.006, 0.11, leafy), mix(0.02, 0.32, leafy), bend);
    float crease = max(
      max(inkFace(id, texture2D(inputBuffer, uv - stepX).a), inkFace(id, texture2D(inputBuffer, uv + stepX).a)),
      max(inkFace(id, texture2D(inputBuffer, uv - stepY).a), inkFace(id, texture2D(inputBuffer, uv + stepY).a))
    ) * step(id, 0.93);

    float light = dot(inputColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    float press = mix(0.7, 1.2, hand) * mix(1.1, 0.8, smoothstep(0.1, 0.6, light));
    // Au loin, une feuille fait un pixel : son trait clignoterait à chaque image d'une orbite.
    float leafInk = mix(0.7, 0.0, smoothstep(10.0, 28.0, distanceHere));
    // Les arêtes s'effacent avant les silhouettes, tout s'efface dans l'air du lointain.
    float ink = max(
      outline * (1.0 - smoothstep(45.0, 120.0, distanceHere)) * mix(1.0, leafInk, leafy),
      crease * 0.75 * (1.0 - smoothstep(7.0, 20.0, distanceHere))
    );
    ink = clamp(ink * press, 0.0, 1.0) * 0.8 * step(1.0 / uInkPlanes.y * 1.5, here);

    // Prend la teinte de ce qu'elle borde ; la nuit, elle reste plus sombre que lui.
    vec3 pigment = min(mix(vec3(0.03, 0.019, 0.013), inputColor.rgb * 0.14, 0.55), inputColor.rgb * 0.45);
    outputColor = vec4(mix(inputColor.rgb, pigment, ink), id);
  }
`;

class InkEffect extends Effect {
  constructor() {
    super('InkEffect', FRAGMENT_SHADER, {
      attributes: EffectAttribute.DEPTH,
      uniforms: new Map<string, Uniform>([
        ['uDabs', new Uniform(null as Texture | null)],
        ['uInkWorld', new Uniform(new Matrix4())],
        ['uInkFrustum', new Uniform(new Vector2(1, 1))],
        ['uInkPlanes', new Uniform(new Vector2(0.1, 1000))],
        ['uInkWidth', new Uniform(1)],
      ]),
    });
  }
}

export function Ink() {
  const effect = useMemo(() => new InkEffect(), []);
  useEffect(() => () => effect.dispose(), [effect]);
  useFrame(({ camera, size, viewport }) => {
    if (!(camera instanceof PerspectiveCamera)) return;
    const { uniforms } = effect;
    camera.updateMatrixWorld();
    const tan = Math.tan((camera.fov * Math.PI) / 360) / camera.zoom;
    (uniforms.get('uInkWorld')!.value as Matrix4).copy(camera.matrixWorld);
    (uniforms.get('uInkFrustum')!.value as Vector2).set(tan * camera.aspect, tan);
    (uniforms.get('uInkPlanes')!.value as Vector2).set(camera.near, camera.far);
    // Même épaisseur apparente sur un écran dense.
    uniforms.get('uInkWidth')!.value = Math.max(1, (size.height * viewport.dpr) / 1000);
    uniforms.get('uDabs')!.value = paintUniforms.uDabs.value;
  });
  return <primitive object={effect} dispose={null} />;
}
