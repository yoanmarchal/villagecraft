import { describe, expect, it } from 'vitest';
import { VillageGrid } from '../../villageGrid';
import { makeCellLookup } from '../../utils/cellUtils';
import { meters } from '../../config/scale';
import { laundryParts } from './laundryParts';

const GROUND = { width: 16, depth: 16 };

/** Deux rangées de maisons face à face, séparées par `gap` cases. */
function street(gap: number) {
  const grid = new VillageGrid(16, 10, 16);
  for (let z = 1; z < 15; z += 1) for (const x of [3, 4 + gap]) for (let y = 0; y < 2; y += 1) grid.addBlock(x, y, z);
  return makeCellLookup(grid.getOccupiedCells());
}

describe('laundryParts', () => {
  it('tend du linge entre deux façades, toujours au même endroit', () => {
    const lines = laundryParts(street(2), GROUND);
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThan(14);
    const places = (found: typeof lines) => found.map(({ x, z, parts }) => [x, z, parts.map((p) => p.matrix.elements)]);
    expect(places(laundryParts(street(2), GROUND))).toEqual(places(lines));
  });

  it('n’en tend pas au-dessus d’une place, ni sans mur en face', () => {
    expect(laundryParts(street(5), GROUND)).toEqual([]);
    expect(laundryParts(makeCellLookup(new VillageGrid(16, 10, 16).getOccupiedCells()), GROUND)).toEqual([]);
  });

  it('suit la pente : pas de corde si elle passe au-dessus d’un des deux murs', () => {
    const flat = () => () => 0;
    const level = laundryParts(street(2), GROUND, flat, () => 0);
    expect(level.length).toBe(laundryParts(street(2), GROUND).length);
    // La rangée d'en face est bâtie deux étages plus bas : son mur s'arrête sous la corde.
    expect(laundryParts(street(2), GROUND, flat, (x) => (x > 4 ? -2 : 0))).toEqual([]);
  });

  it('laisse la hauteur d’un homme dessous', () => {
    for (const { parts } of laundryParts(street(3), GROUND)) {
      for (const { geo, matrix } of parts) {
        const position = geo.getAttribute('position');
        let low = Infinity;
        for (let i = 0; i < position.count; i += 1) {
          const e = matrix.elements;
          low = Math.min(low, e[1] * position.getX(i) + e[5] * position.getY(i) + e[9] * position.getZ(i) + e[13]);
        }
        expect(low).toBeGreaterThan(meters(1.7));
      }
    }
  });
});
