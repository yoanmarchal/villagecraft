import { describe, expect, it } from 'vitest';
import { roundTown } from '../town';
import { moveCursor, moveTownCursor } from './keyboardCursor';

const from = { x: 2, z: 2 };
const view = (x: number, z: number) => ({
  position: [x, 8, z] as [number, number, number],
  target: [0, 0, 0] as [number, number, number],
});

describe('moveCursor', () => {
  it('suit l’écran : haut = loin de la caméra, droite = à droite de l’image', () => {
    const camera = view(0, 15);
    expect(moveCursor('ArrowUp', from, 5, camera)).toEqual({ x: 2, z: 1 });
    expect(moveCursor('ArrowDown', from, 5, camera)).toEqual({ x: 2, z: 3 });
    expect(moveCursor('ArrowRight', from, 5, camera)).toEqual({ x: 3, z: 2 });
    expect(moveCursor('ArrowLeft', from, 5, camera)).toEqual({ x: 1, z: 2 });
  });

  it('tourne avec la caméra', () => {
    // Caméra à l'est, regard vers l'ouest : le nord est à droite.
    expect(moveCursor('ArrowUp', from, 5, view(15, 0))).toEqual({ x: 1, z: 2 });
    expect(moveCursor('ArrowRight', from, 5, view(15, 0))).toEqual({ x: 2, z: 1 });
  });

  it('reste dans la grille et ignore les autres touches', () => {
    expect(moveCursor('ArrowUp', { x: 0, z: 0 }, 5, view(0, 15))).toEqual({ x: 0, z: 0 });
    expect(moveCursor('Enter', from, 5, view(0, 15))).toBeNull();
  });
});

describe('moveTownCursor', () => {
  const town = roundTown(3)!;
  const keys = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];

  it('atteint toutes les cases à bâtir, rues franchies et couture comprise', () => {
    for (const camera of [view(0, 15), view(9, 9)]) {
      const seen = new Set(['0,0']);
      const queue = [{ x: 0, z: 0 }];
      for (const cell of queue) {
        for (const key of keys) {
          const next = moveTownCursor(key, cell, town, camera)!;
          expect(town.isLot(next.x, next.z)).toBe(true);
          if (!seen.has(`${next.x},${next.z}`)) queue.push(next);
          seen.add(`${next.x},${next.z}`);
        }
      }
      expect(seen.size).toBe(town.columns().filter(([x, z]) => town.isLot(x, z)).length);
    }
  });

  it('va dans le sens de la flèche, et ignore les autres touches', () => {
    // Devant la caméra (+z), « haut » mène vers la place.
    expect(moveTownCursor('ArrowUp', { x: 0, z: 1 }, town, view(0, 15))).toEqual({ x: 0, z: 0 });
    expect(moveTownCursor('a', { x: 0, z: 1 }, town, view(0, 15))).toBeNull();
  });
});
