import { describe, expect, it } from 'vitest';
import { inputFromStick, RUN_REACH } from './walkTouch';
import { createWalker, stepWalker } from './walker';
import { createBoxWorld } from './walkWorld';

describe('inputFromStick', () => {
  const stick = (x: number, y: number) => inputFromStick({ x, y }, 0.5, false);

  it('ne bouge pas tant que le pouce est seulement posé', () => {
    expect(stick(0, 0)).toEqual({ forward: 0, strafe: 0, yaw: 0.5, run: false, jump: false });
    expect(stick(0.1, -0.05)).toMatchObject({ forward: 0, strafe: 0 });
  });

  it('pousse vers le haut pour avancer, vers la droite pour un pas de côté, à l’allure de l’écart', () => {
    expect(stick(0, -1).forward).toBeCloseTo(1);
    expect(stick(1, 0).strafe).toBeCloseTo(1);
    expect(stick(0, 1).forward).toBeCloseTo(-1);
    const slow = stick(0, -0.5).forward;
    expect(slow).toBeGreaterThan(0.2);
    expect(slow).toBeLessThan(0.6);
    // En diagonale, ou hors du cercle : jamais plus vite.
    const far = stick(3, -3);
    expect(Math.hypot(far.forward, far.strafe)).toBeCloseTo(1);
  });

  it('ne court que hors du cercle', () => {
    expect(stick(0, -1).run).toBe(false);
    expect(stick(0, -RUN_REACH - 0.05).run).toBe(true);
  });

  it('fait marcher le promeneur moins vite à mi-course, plus vite en courant', () => {
    const world = createBoxWorld([], () => 0, 50);
    const travel = (y: number) => {
      let state = createWalker([0, 0, 0]);
      for (let i = 0; i < 60; i += 1) state = stepWalker(world, state, inputFromStick({ x: 0, y }, 0, false), 1 / 60);
      return -state.position[2];
    };
    expect(travel(-0.5)).toBeGreaterThan(0);
    expect(travel(-1)).toBeGreaterThan(travel(-0.5) * 1.5);
    expect(travel(-1.6)).toBeGreaterThan(travel(-1) * 2);
  });
});
