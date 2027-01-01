import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { useControlStore } from '../store/controlStore';
import { VillageGrid } from '../villageGrid';
import { VillageChunkCache } from './buildVillage';
import { CLOTH_ANGLE_STEPS, injectClothSway, injectSway, setMotion } from './motion';
import { pickRenderSettings } from './renderSettings';

describe('scène animée', () => {
  it('est coupée par défaut', () => {
    expect(useControlStore.getInitialState().animated).toBe(false);
  });

  it('ne recompile un matériau que quand son mouvement change, et le rend tel quel', () => {
    const material = new THREE.MeshStandardMaterial();
    const defines = { ...material.defines };
    const { version } = material;
    setMotion(material, null);
    expect(material.version).toBe(version);
    setMotion(material, 0.1);
    setMotion(material, 0.1);
    expect(material.version).toBe(version + 1);
    expect(material.defines).toEqual({ ...defines, VC_MOTION: '0.1000' });
    setMotion(material, null);
    expect(material.defines).toEqual(defines);
  });

  it('n’ajoute au shader que du code sous VC_MOTION', () => {
    const before = THREE.ShaderLib.standard.vertexShader;
    for (const inject of [injectSway, injectClothSway]) {
      const shader = { uniforms: {}, vertexShader: before };
      inject(shader);
      const still = shader.vertexShader.replace(/#ifdef VC_MOTION[\s\S]*?#endif/g, '');
      expect(shader.vertexShader).not.toBe(before);
      expect(still.replace(/\s+/g, ' ')).toBe(before.replace(/\s+/g, ' '));
    }
  });
});

describe('bouches de cheminée', () => {
  const settings = pickRenderSettings(useControlStore.getState());
  const grid = new VillageGrid(12, 10, 12);
  grid.generateTerrain(12, 3);
  const cache = new VillageChunkCache();
  const build = () => {
    cache.build(grid.getOccupiedCells(), (x, y, z) => grid.toWorldPosition(x, y, z), settings, {
      width: 12,
      depth: 12,
    });
    return [...cache.chimneys];
  };

  it('sont au-dessus du village, et les mêmes quand les bâtiments viennent du cache', () => {
    const first = build();
    expect(first.length).toBeGreaterThan(0);
    expect(first.length % 3).toBe(0);
    for (let i = 0; i < first.length; i += 3) {
      const [x, y, z] = first.slice(i, i + 3);
      const under = grid.getOccupiedCells().filter((cell) => {
        const [cx, , cz] = grid.toWorldPosition(cell.x, 0, cell.z);
        return Math.abs(cx - x) <= 0.5 && Math.abs(cz - z) <= 0.5;
      });
      const top = Math.max(...under.map((cell) => grid.toWorldPosition(cell.x, cell.y, cell.z)[1]));
      expect(y).toBeGreaterThan(top);
      expect(y).toBeLessThan(top + 1.5);
    }
    expect(build()).toEqual(first);
  });
});

describe('linge', () => {
  const settings = pickRenderSettings(useControlStore.getState());

  for (const [town, grid] of [
    ['carrée', new VillageGrid(12, 10, 12)],
    ['ronde', VillageGrid.round(2, 10)],
  ] as const) {
    it(`forme son propre groupe, chaque drap pendu sous son point d’accroche (ville ${town})`, () => {
      grid.generateTerrain(undefined, 3);
      const extent = { width: grid.extent, depth: grid.extent, rings: grid.rings };
      const groups = new VillageChunkCache()
        .build(grid.getOccupiedCells(), (x, y, z) => grid.toWorldPosition(x, y, z), settings, extent)
        .filter(({ mat }) => mat.cloth);
      let cloths = 0;
      for (const { geometry } of groups) {
        const position = geometry.getAttribute('position');
        const normal = geometry.getAttribute('normal');
        const cell = geometry.getAttribute('aCell');
        for (let i = 0; i < position.count; i += 1) {
          const [hx, hy, hz] = [cell.getX(i) / 64, cell.getY(i) / 100, cell.getZ(i) / 64];
          // Un drap est centré sous son point d'accroche, et pend sous sa corde.
          expect(Math.hypot(position.getX(i) - hx, position.getZ(i) - hz)).toBeLessThan(0.16);
          expect(position.getY(i)).toBeLessThan(hy + 0.02);
          // Le code est l'orientation de sa grande face : aucune normale horizontale n'est de biais.
          const angle = (Math.floor(cell.getW(i) / 4) * Math.PI) / CLOTH_ANGLE_STEPS;
          const flat = Math.hypot(normal.getX(i), normal.getZ(i));
          if (flat < 0.9) continue;
          const across = Math.abs((normal.getX(i) * Math.cos(angle) + normal.getZ(i) * Math.sin(angle)) / flat);
          expect(Math.min(across, 1 - across)).toBeLessThan(0.08);
          cloths += 1;
        }
      }
      expect(cloths).toBeGreaterThan(0);
    });
  }
});
