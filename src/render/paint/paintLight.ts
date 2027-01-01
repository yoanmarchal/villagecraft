/**
 * Couleurs de la lumière du style peint, tirées de l'ambiance : un soleil
 * doré et une ombre violette, plus chaud et plus froide quand le soleil est
 * bas. L'ombre est un lavis coloré, jamais du gris ni du noir. La nuit, tout
 * passe au bleu et s'assombrit : les fenêtres doivent rester le point clair.
 */

import * as THREE from 'three';

export interface PaintLightSettings {
  ambientIntensity: number;
  ambientColor: string;
  directionalIntensity: number;
  directionalColor: string;
  directionalPosition: readonly [number, number, number];
}

const luminance = ({ r, g, b }: THREE.Color) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Même teinte, luminance ramenée à 1 : la clarté est réglée à part (`level`). */
const hue = (color: THREE.Color) => color.multiplyScalar(1 / Math.max(luminance(color), 1e-3));

const { clamp, lerp, radToDeg, smoothstep } = THREE.MathUtils;

/** Lumière (× albédo, linéaire) d'une surface en plein soleil et d'une surface à l'ombre. */
export function paintLight(settings: PaintLightSettings): { sun: THREE.Color; shade: THREE.Color } {
  const [x, y, z] = settings.directionalPosition;
  const altitude = radToDeg(Math.atan2(y, Math.hypot(x, z)));
  const direct = new THREE.Color(settings.directionalColor);
  // Lumière bleue : c'est la lune.
  const moon = smoothstep(direct.b - direct.r, 0.1, 0.35);
  const low = (1 - smoothstep(altitude, 14, 46)) * (1 - moon);
  const ambientLevel = (settings.ambientIntensity / Math.PI) * luminance(new THREE.Color(settings.ambientColor));
  const directLevel = (settings.directionalIntensity / Math.PI) * luminance(direct);
  const level = (ambientLevel * 0.85 + directLevel * 0.95) * lerp(1, 0.62, moon);
  // Temps gris : peu de soleil, l'ombre est presque aussi claire que le reste.
  const share = clamp((1.5 * ambientLevel) / Math.max(ambientLevel + directLevel, 1e-3), 0.4, 0.74);

  const sun = hue(direct)
    .lerp(new THREE.Color(1, 1, 1), 0.2 + 0.3 * low)
    .multiply(new THREE.Color(1.05, 1 - 0.04 * low, 0.9 - 0.1 * low))
    .lerp(new THREE.Color(0.45, 0.82, 2.8), moon * 0.75)
    .multiplyScalar(level);
  const shade = hue(new THREE.Color(settings.ambientColor))
    .lerp(new THREE.Color(1, 1, 1), 0.5)
    .multiply(hue(new THREE.Color(0.72 - 0.02 * low, 0.66 - 0.06 * low, 1 + 0.06 * low)))
    .lerp(new THREE.Color(0.42, 0.72, 3.4), moon * 0.8)
    .multiplyScalar(level * share);
  return { sun, shade };
}
