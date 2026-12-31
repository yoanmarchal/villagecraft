/**
 * Couleurs de la lumière du style peint, tirées de l'ambiance : un soleil
 * ivoire et une ombre bleu violacé, plus chaud et plus froide quand le soleil
 * est bas. L'ombre est un lavis coloré, jamais du gris ni du noir.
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

/** Lumière (× albédo, linéaire) d'une surface en plein soleil et d'une surface à l'ombre. */
export function paintLight(settings: PaintLightSettings): { sun: THREE.Color; shade: THREE.Color } {
  const [x, y, z] = settings.directionalPosition;
  const altitude = THREE.MathUtils.radToDeg(Math.atan2(y, Math.hypot(x, z)));
  const low = 1 - THREE.MathUtils.smoothstep(altitude, 14, 46);
  const ambient = (settings.ambientIntensity / Math.PI) * luminance(new THREE.Color(settings.ambientColor));
  const direct = (settings.directionalIntensity / Math.PI) * luminance(new THREE.Color(settings.directionalColor));
  const level = ambient * 0.85 + direct * 0.95;
  // Temps gris : peu de soleil, l'ombre est presque aussi claire que le reste.
  const share = THREE.MathUtils.clamp((1.4 * ambient) / Math.max(ambient + direct, 1e-3), 0.36, 0.72);

  const sun = hue(new THREE.Color(settings.directionalColor))
    .lerp(new THREE.Color(1, 1, 1), 0.35)
    .multiply(new THREE.Color(1.02, 1 - 0.05 * low, 0.97 - 0.12 * low))
    .multiplyScalar(level);
  const shade = hue(new THREE.Color(settings.ambientColor))
    .lerp(new THREE.Color(1, 1, 1), 0.5)
    .multiply(hue(new THREE.Color(0.7 - 0.06 * low, 0.72 - 0.08 * low, 0.98 - 0.02 * low)))
    .multiplyScalar(level * share);
  return { sun, shade };
}
