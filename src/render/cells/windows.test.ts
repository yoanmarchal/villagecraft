import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { VillageGrid } from '../../villageGrid';
import { buildVillage } from '../buildVillage';
import { pickRenderSettings } from '../renderSettings';
import { useControlStore } from '../../store/controlStore';
import { FACE_ROTATION_Y } from '../../utils/cellUtils';
import type { Part } from '../parts';
import type { CellContext } from './context';
import { doorSteps, openingScale } from './doors';

// Intercepte les murs percés d'une vraie construction.
const built: Array<{ ctx: CellContext; parts: Part[]; matrices: number }> = [];
vi.mock('./wallWindowCellParts', async (importOriginal) => {
  const original = await importOriginal<typeof import('./wallWindowCellParts')>();
  return {
    ...original,
    wallWindowCellParts: (ctx: CellContext) => {
      const parts = original.wallWindowCellParts(ctx);
      built.push({
        ctx,
        matrices: new Set(parts.map((p) => p.matrix)).size,
        parts: parts.map((p) => ({ ...p, matrix: p.matrix.clone() })),
      });
      return parts;
    },
  };
});

/** Boîte d'un part dans le repère de la face `rotation` (façade vers +z). */
function faceBox(p: Part, rotation: number): THREE.Box3 {
  const box = new THREE.Box3().setFromBufferAttribute(p.geo.getAttribute('position') as THREE.BufferAttribute);
  return box.applyMatrix4(p.matrix).applyMatrix4(new THREE.Matrix4().makeRotationY(-rotation));
}

function build(columns: Array<[number, number]>, exposedRadius: number, relief?: number) {
  built.length = 0;
  const grid = new VillageGrid(9, 10, 9);
  for (let pass = 0; pass < 2; pass += 1) for (const [x, z] of columns) grid.addBlock(x, 0, z);
  buildVillage(
    grid.getOccupiedCells(),
    (x, y, z) => grid.toWorldPosition(x, y, z),
    { ...pickRenderSettings(useControlStore.getState()), connectedWallExposedRadius: exposedRadius },
    relief === undefined ? undefined : { width: 9, depth: 9, relief },
  );
}

/** Fonds de volet, reconnus à leurs cotes (0,162 × 0,45). */
const shutterBacks = ({ parts }: { parts: Part[] }) =>
  parts.filter((p) => {
    p.geo.computeBoundingBox();
    const size = p.geo.boundingBox!.getSize(new THREE.Vector3());
    return Math.abs(size.x - 0.162) < 1e-6 && Math.abs(size.y - 0.45) < 1e-6;
  });

describe('fenêtres et perrons', () => {
  /** Maison de 3 × 2 cases (une seule rangée serait un rempart, à meurtrières). */
  const house = (x: number, z: number) =>
    [0, 1, 2].flatMap((i): Array<[number, number]> => [
      [x + i, z],
      [x + i, z + 1],
    ]);

  beforeEach(() => {
    built.length = 0;
  });

  it('pose une paire de volets par fenêtre, dans la case et devant les chaînages', () => {
    build(house(4, 1), 0.1); // quartiers (1, 0) : sans volets
    expect(built.every((cell) => !cell.ctx.settings.shutterColor)).toBe(true);
    expect(built.flatMap(shutterBacks)).toHaveLength(0);

    build(house(0, 1), 0.1); // quartier (0, 0) : volets peints
    const withShutters = built.filter((cell) => shutterBacks(cell).length > 0);
    expect(withShutters.length).toBeGreaterThan(0);
    for (const { ctx, parts } of withShutters) {
      const backs = shutterBacks({ parts });
      expect(backs.length % 2).toBe(0);
      for (const back of backs) {
        const boxes = ctx.exposedFaces.map((face) => faceBox(back, FACE_ROTATION_Y[face]));
        const box = boxes.reduce((best, b) => (b.max.z > best.max.z ? b : best));
        expect(Math.max(Math.abs(box.min.x), Math.abs(box.max.x))).toBeLessThan(0.5);
        expect(Math.min(Math.abs(box.min.x), Math.abs(box.max.x))).toBeGreaterThan(0.3);
        expect(box.min.z).toBeGreaterThan(0.534); // saillie des chaînages
      }
    }
  });

  it('donne à chaque part sa propre matrice', () => {
    // La fusion prémultiplie les matrices sur place : partagée, un volet finissait dans la prairie.
    build(house(0, 1), 0.1, 2.5);
    for (const { parts, matrices } of built) expect(matrices).toBe(parts.length);
  });

  it('ne pose pas de volets contre un coin très arrondi', () => {
    build(
      [
        [1, 1],
        [2, 1],
      ],
      0.3,
    );
    expect(built.length).toBeGreaterThan(0);
    expect(built.flatMap(shutterBacks)).toHaveLength(0);
  });

  it('garde le dessus des marches là où le promeneur les trouve', () => {
    build(house(0, 1), 0.1, 2.5);
    let checked = 0;
    for (const { ctx, parts } of built) {
      const face = ctx.doorFace;
      if (!face) continue;
      const boxes = parts.map((p) => faceBox(p, FACE_ROTATION_Y[face]));
      for (const step of doorSteps(ctx, face, openingScale(ctx.radii, face, 'door'))) {
        const middle = step.near + step.run / 2;
        const on = boxes.filter((b) => b.min.z < middle && b.max.z > middle && b.max.y < -0.45);
        expect(Math.max(...on.map((b) => b.max.y))).toBeCloseTo(step.top, 4);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });
});
