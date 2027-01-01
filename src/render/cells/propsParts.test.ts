import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { VillageGrid } from '../../villageGrid';
import { makeCellLookup } from '../../utils/cellUtils';
import { pickRenderSettings } from '../renderSettings';
import { useControlStore } from '../../store/controlStore';
import { PAVING_TOP, streetCells } from './pavingParts';
import { propsParts } from './propsParts';
import type { Part } from '../parts';

const SETTINGS = pickRenderSettings(useControlStore.getState());

/** Point le plus bas d'un part (sans toucher à la géométrie partagée). */
function lowest(p: Part): number {
  const position = p.geo.getAttribute('position');
  const v = new THREE.Vector3();
  let min = Infinity;
  for (let i = 0; i < position.count; i += 1) {
    min = Math.min(min, v.fromBufferAttribute(position, i).applyMatrix4(p.matrix).y);
  }
  return min;
}

describe('propsParts', () => {
  it('meuble une grille sans bâtiment', () => {
    const grid = new VillageGrid(8, 10, 8);
    expect(
      propsParts(makeCellLookup(grid.getOccupiedCells()), { width: 8, depth: 8 }, SETTINGS).length,
    ).toBeGreaterThan(0);
  });

  it('donne toujours un potager et du linge, même à une petite cour', () => {
    for (const size of [5, 6, 7, 8]) {
      const grid = new VillageGrid(size, 10, size);
      const props = propsParts(makeCellLookup(grid.getOccupiedCells()), { width: size, depth: size }, SETTINGS);
      for (const color of ['#6b5440', '#a8997c'])
        expect(props.some(({ parts }) => parts.some((p) => p.color === color))).toBe(true);
    }
  });

  it('laisse les rues et les cases bâties libres', () => {
    const grid = new VillageGrid(10, 10, 10);
    for (const [x, z] of [
      [3, 3],
      [3, 4],
      [6, 6],
    ])
      grid.addBlock(x, 0, z);
    const lookup = makeCellLookup(grid.getOccupiedCells());
    const streets = streetCells(lookup, { width: 10, depth: 10 });
    const props = propsParts(lookup, { width: 10, depth: 10 }, SETTINGS);
    expect(props.length).toBeGreaterThan(0);
    for (const { x, z } of props) {
      expect(streets.has(`${x},${z}`)).toBe(false);
      expect(grid.getOccupiedCells().some((c) => c.x === x && c.z === z)).toBe(false);
    }
  });

  it('pose le décor sur le pavage, pas dedans', () => {
    const grid = new VillageGrid(10, 10, 10);
    for (const { parts } of propsParts(makeCellLookup(grid.getOccupiedCells()), { width: 10, depth: 10 }, SETTINGS)) {
      // Chaque objet touche le dessus des pavés (buissons et troncs y sont dessinés à peine enfoncés).
      const foot = Math.min(...parts.map(lowest));
      expect(foot).toBeGreaterThan(PAVING_TOP - 0.02);
      expect(foot).toBeLessThan(PAVING_TOP + 0.05);
    }
  });
});
