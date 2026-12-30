import { describe, expect, it } from 'vitest';
import { moveCursor } from './keyboardCursor';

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
