import { describe, expect, it } from 'vitest';
import { createQualityGovernor, JUDGED_FRAMES, QUALITY_LEVELS, SETTLE_FRAMES } from './qualityBudget';

const LAST = QUALITY_LEVELS.length - 1;

/** Fait tourner la machine `rounds` jugements ; `cost` : temps d'image selon le niveau. */
function run(start: number, cost: (level: number) => number, rounds = 10): number {
  const sample = createQualityGovernor(start);
  let level = start;
  for (let i = 0; i < rounds * (JUDGED_FRAMES + SETTLE_FRAMES); i += 1) level = sample(cost(level));
  return level;
}

describe('createQualityGovernor', () => {
  it('garde la pleine qualité sur une machine qui suit', () => {
    expect(run(0, () => 16.7)).toBe(0);
  });

  it("s'arrête au premier niveau qui tient le budget", () => {
    expect(run(0, (level) => [40, 30, 18, 12][level])).toBe(2);
  });

  it('descend au plus léger si rien ne tient', () => {
    expect(run(1, (level) => [120, 90, 60, 40][level])).toBe(LAST);
  });

  it('réagit en quelques images sur une machine très lente', () => {
    const sample = createQualityGovernor(1);
    let level = 1;
    for (let i = 0; i < 25; i += 1) level = sample(700);
    expect(level).toBe(LAST);
  });

  it('revient au départ quand l’écran est bridé : réduire n’accélère rien', () => {
    expect(run(1, () => 33.3)).toBe(1);
  });

  it('ignore quelques images lentes isolées (clic, onglet masqué)', () => {
    let i = 0;
    expect(run(0, () => (i++ % 5 === 0 ? 400 : 16.7))).toBe(0);
  });
});

describe('QUALITY_LEVELS', () => {
  it("n'ajoute jamais un effet en descendant d'un cran", () => {
    for (let i = 1; i < QUALITY_LEVELS.length; i += 1) {
      const above = QUALITY_LEVELS[i - 1];
      const below = QUALITY_LEVELS[i];
      expect(below.dpr).toBeLessThan(above.dpr);
      for (const effect of ['ambientOcclusion', 'tufts', 'ink', 'brush'] as const) {
        expect(Number(below[effect])).toBeLessThanOrEqual(Number(above[effect]));
      }
    }
  });

  it('réserve le filtre pinceau au premier cran : un téléphone part du deuxième', () => {
    expect(QUALITY_LEVELS.map((level) => level.brush)).toEqual([true, false, false, false]);
  });
});
