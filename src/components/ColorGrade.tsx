/**
 * Étalonnage final, après le tone mapping : AgX rend une image volontairement
 * "à plat" (hautes lumières préservées, couleurs désaturées), pensée pour
 * être étalonnée ensuite. On lui redonne du contraste — courbe en puissance
 * pivotée sur le gris moyen, donc sans décaler l'exposition — et de la
 * saturation.
 *
 * Effet maison plutôt que `BrightnessContrast` + `HueSaturation` : enchaînés
 * derrière AgX, ils sortaient de [0, 1] et brûlaient en blanc pur les zones
 * éclairées (toits au soleil, arbres au couchant). Ici l'entrée et la sortie
 * sont bornées.
 *
 * La nuit, l'œil ne voit presque plus les couleurs : l'herbe et les toits
 * tirent vers un gris bleuté, seules les lumières chaudes gardent leur teinte.
 */

import { useEffect, useMemo } from 'react';
import { Uniform } from 'three';
import { Effect } from 'postprocessing';

const FRAGMENT_SHADER = `
  uniform float uContrast;
  uniform float uSaturation;
  uniform float uNight;

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec3 color = clamp(inputColor.rgb, 0.0, 1.0);
    color = 0.18 * pow(color / 0.18, vec3(uContrast));
    float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
    color = mix(vec3(luminance), color, uSaturation);
    // Teinte relative : une pièce éclairée à la bougie reste chaude jusque dans
    // ses ombres, et le bleu du ciel n'a pas à être refroidi.
    // Rouge au-dessus du vert aussi : l'herbe sèche, jaune, n'est pas une lumière.
    float warm = smoothstep(0.05, 0.3, (color.r - color.b) / max(color.r, 0.001))
      * smoothstep(0.0, 0.12, (color.r - color.g) / max(color.r, 0.001));
    float blue = smoothstep(0.3, 0.6, (color.b - max(color.r, color.g)) / max(color.b, 0.001));
    color = mix(color, luminance * vec3(0.72, 0.98, 1.6), uNight * (1.0 - warm) * (1.0 - blue) * 0.65);
    outputColor = vec4(clamp(color, 0.0, 1.0), 1.0); // l'alpha a pu porter les numéros de l'encre (Ink.tsx)
  }
`;

class ColorGradeEffect extends Effect {
  constructor() {
    super('ColorGradeEffect', FRAGMENT_SHADER, {
      uniforms: new Map([
        ['uContrast', new Uniform(1)],
        ['uSaturation', new Uniform(1)],
        ['uNight', new Uniform(0)],
      ]),
    });
  }
}

interface ColorGradeProps {
  /** Exposant de la courbe de contraste (1 = neutre). */
  contrast: number;
  /** 1 = neutre, 0 = noir et blanc. */
  saturation: number;
  /** 0 = jour, 1 = vision nocturne. */
  night: number;
}

export function ColorGrade({ contrast, saturation, night }: ColorGradeProps) {
  const effect = useMemo(() => new ColorGradeEffect(), []);
  useEffect(() => () => effect.dispose(), [effect]);
  useEffect(() => {
    effect.uniforms.get('uContrast')!.value = contrast;
    effect.uniforms.get('uSaturation')!.value = saturation;
    effect.uniforms.get('uNight')!.value = night;
  }, [effect, contrast, saturation, night]);
  return <primitive object={effect} dispose={null} />;
}
