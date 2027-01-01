/**
 * Budget d'image : la même scène doit rester fluide sur un téléphone comme sur
 * un PC. On mesure le temps d'image réel et on descend d'un cran de qualité
 * tant que la machine ne suit pas. Pur (sans three.js ni DOM), testé.
 */

export interface Quality {
  /** Plafond de résolution (pixels physiques par pixel CSS). */
  dpr: number;
  ambientOcclusion: boolean;
  tufts: boolean;
  /** Trait d'encre (style peint seulement). */
  ink: boolean;
  /** Filtre pinceau (style peint seulement) : 36 lectures par pixel, PC à l'aise uniquement. */
  brush: boolean;
}

/** Du plus beau au plus léger : la résolution d'abord, le coût qui se voit le moins sur un écran dense. */
export const QUALITY_LEVELS: readonly Quality[] = [
  { dpr: 2, ambientOcclusion: true, tufts: true, ink: true, brush: true },
  { dpr: 1.5, ambientOcclusion: true, tufts: true, ink: true, brush: false },
  { dpr: 1.25, ambientOcclusion: false, tufts: true, ink: true, brush: false },
  { dpr: 1, ambientOcclusion: false, tufts: false, ink: false, brush: false },
];

/** Temps d'image médian à ne pas dépasser (ms) : 60 images/s visées, 45 tolérées. */
export const FRAME_BUDGET_MS = 1000 / 45;
/** Images mesurées avant de juger ; les premières après un changement (tampons, shaders) ne comptent pas. */
export const JUDGED_FRAMES = 30;
export const SETTLE_FRAMES = 5;
/** Machine très lente : on juge dès ce temps cumulé (ms), sans attendre toutes les images. */
const JUDGED_MS = 1500;
const MIN_JUDGED_FRAMES = 7;

/**
 * Régulateur : `sample(ms)` à chaque image, rend le niveau à appliquer. Ne
 * remonte jamais en cours de route (la qualité oscillerait) — sauf si le plus
 * léger ne va pas plus vite que le premier : c'est que l'écran est bridé
 * (économie d'énergie à 30 Hz), autant garder la belle image.
 */
export function createQualityGovernor(startLevel: number): (frameMs: number) => number {
  const last = QUALITY_LEVELS.length - 1;
  let level = startLevel;
  let settled = false;
  let firstMedian: number | null = null;
  let skip = SETTLE_FRAMES;
  let frames: number[] = [];

  return (frameMs) => {
    if (settled) return level;
    if (skip > 0) {
      skip -= 1;
      return level;
    }
    frames.push(frameMs);
    const total = frames.reduce((sum, ms) => sum + ms, 0);
    if (frames.length < (total > JUDGED_MS ? MIN_JUDGED_FRAMES : JUDGED_FRAMES)) return level;
    const median = frames.sort((a, b) => a - b)[frames.length >> 1];
    frames = [];
    if (level === last) {
      if (firstMedian !== null && median > firstMedian * 0.9) level = startLevel;
      settled = true;
    } else if (median > FRAME_BUDGET_MS) {
      firstMedian ??= median;
      level += 1;
      skip = SETTLE_FRAMES;
    }
    return level;
  };
}
