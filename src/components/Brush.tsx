/**
 * Coup de pinceau du style peint : filtre de Kuwahara. Chaque pixel prend la
 * moyenne du quartier voisin le plus uni, donc les petits détails se fondent en
 * touches et les bords restent nets. Sous l'encre, qui garde son trait net, et
 * au premier cran de qualité seulement (36 lectures par pixel).
 */

import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import { Uniform } from 'three';
import { Effect, EffectAttribute } from 'postprocessing';

const FRAGMENT_SHADER = `
  uniform float uStep;

  void brushQuarter(vec2 uv, vec2 direction, inout float best, inout vec3 color) {
    vec3 sum = vec3(0.0);
    float mean = 0.0;
    float square = 0.0;
    for (int x = 0; x < 3; x++) {
      for (int y = 0; y < 3; y++) {
        vec3 texel = texture2D(inputBuffer, uv + vec2(float(x), float(y)) * direction * texelSize * uStep).rgb;
        // Comparé en tons d'écran : l'image est encore linéaire, sans plafond.
        float tone = dot(texel, vec3(0.2126, 0.7152, 0.0722));
        tone = sqrt(tone / (1.0 + tone));
        sum += texel;
        mean += tone;
        square += tone * tone;
      }
    }
    float spread = square / 9.0 - (mean / 9.0) * (mean / 9.0);
    if (spread < best) {
      best = spread;
      color = sum / 9.0;
    }
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    float best = 1e6;
    vec3 color = inputColor.rgb;
    brushQuarter(uv, vec2(1.0, 1.0), best, color);
    brushQuarter(uv, vec2(-1.0, 1.0), best, color);
    brushQuarter(uv, vec2(1.0, -1.0), best, color);
    brushQuarter(uv, vec2(-1.0, -1.0), best, color);
    // Alpha du pixel lui-même : les numéros de l'encre (Ink.tsx) ne se mélangent pas.
    outputColor = vec4(mix(inputColor.rgb, color, 0.8), inputColor.a);
  }
`;

class BrushEffect extends Effect {
  constructor() {
    super('BrushEffect', FRAGMENT_SHADER, {
      attributes: EffectAttribute.CONVOLUTION,
      uniforms: new Map([['uStep', new Uniform(1)]]),
    });
  }
}

export function Brush() {
  const effect = useMemo(() => new BrushEffect(), []);
  useEffect(() => () => effect.dispose(), [effect]);
  useFrame(({ size, viewport }) => {
    // Même largeur de touche à l'écran, quelle que soit la résolution.
    effect.uniforms.get('uStep')!.value = Math.max(0.75, (size.height * viewport.dpr) / 1080);
  });
  return <primitive object={effect} dispose={null} />;
}
