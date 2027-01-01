import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { drapeMatrix } from './drape';

describe('drapeMatrix', () => {
  it('garde l’emprise au sol sur une pente, et y colle', () => {
    const heightAt = (x: number, z: number) => 0.5 * x - 0.3 * z + 0.2;
    const matrix = drapeMatrix(heightAt, 0.1, -0.2);
    for (const [x, z] of [
      [0.4, 0.3],
      [-0.5, 0.1],
      [0.1, -0.2],
    ]) {
      const point = new THREE.Vector3(x, 0, z).applyMatrix4(matrix);
      expect(point.x).toBeCloseTo(x, 6);
      expect(point.z).toBeCloseTo(z, 6);
      expect(point.y).toBeCloseTo(heightAt(x, z), 6);
    }
  });
});
