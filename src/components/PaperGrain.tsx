/**
 * Papier du style peint, à la place du grain photographique : un relief doux,
 * fixé à l'écran comme une feuille — la peinture bouge dessous. Après le tone
 * mapping, comme le grain (voir VoxelScene). Le papier se voit surtout dans les
 * tons moyens et clairs, où le lavis laisse passer ses creux.
 */

import { useEffect, useMemo } from 'react';
import { useThree } from '@react-three/fiber';
import { Uniform } from 'three';
import { BlendFunction, Effect } from 'postprocessing';

const FRAGMENT_SHADER = `
  uniform float uStrength;
  uniform float uPixel;

  float paperHash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  float paperNoise(vec2 p) {
    vec2 cell = floor(p);
    vec2 f = p - cell;
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(paperHash(cell), paperHash(cell + vec2(1.0, 0.0)), f.x),
      mix(paperHash(cell + vec2(0.0, 1.0)), paperHash(cell + vec2(1.0, 1.0)), f.x),
      f.y
    );
  }

  void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
    vec2 p = uv * resolution / uPixel;
    // Grain de la feuille, et quelques fibres couchées.
    float tooth = paperNoise(p * 0.55) * 0.6 + paperNoise(p * 0.21 + 17.0) * 0.4;
    float fibre = paperNoise(vec2(p.x * 0.05 + p.y * 0.02, p.y * 0.45));
    float grain = (tooth * 0.75 + fibre * 0.25 - 0.5) * uStrength;
    float light = dot(inputColor.rgb, vec3(0.2126, 0.7152, 0.0722));
    outputColor = vec4(inputColor.rgb * (1.0 + grain * smoothstep(0.0, 0.25, light)), inputColor.a);
  }
`;

class PaperEffect extends Effect {
  constructor() {
    super('PaperEffect', FRAGMENT_SHADER, {
      blendFunction: BlendFunction.NORMAL,
      uniforms: new Map([
        ['uStrength', new Uniform(0)],
        ['uPixel', new Uniform(1)],
      ]),
    });
  }
}

export function PaperGrain({ strength }: { strength: number }) {
  const effect = useMemo(() => new PaperEffect(), []);
  const dpr = useThree((state) => state.viewport.dpr);
  useEffect(() => () => effect.dispose(), [effect]);
  useEffect(() => {
    effect.uniforms.get('uStrength')!.value = strength;
    // En pixels CSS : la feuille garde son grain sur un écran dense.
    effect.uniforms.get('uPixel')!.value = dpr;
  }, [effect, strength, dpr]);
  return <primitive object={effect} dispose={null} />;
}
