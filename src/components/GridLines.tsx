import { useEffect, useMemo } from 'react';
import { BufferAttribute, BufferGeometry } from 'three';
import { reliefHeight, type Relief } from '../render/relief';
import { TERRAIN_FINE_STEP } from '../render/terrainMesh';

/**
 * Quadrillage discret de la grille, drapé sur le terrain : ses sommets sont
 * ceux de la maille fine du terrain (Terrain.tsx), les lignes suivent donc
 * exactement la surface, juste au-dessus de l'herbe (évite le z-fighting).
 */
export function GridLines({ width, depth, relief }: { width: number; depth: number; relief: Relief }) {
  const geometry = useMemo(() => {
    const points: number[] = [];
    const line = (count: number, length: number, at: (index: number, along: number) => [number, number]) => {
      const steps = Math.round(length / TERRAIN_FINE_STEP);
      for (let index = 0; index <= count; index += 1) {
        for (let s = 0; s < steps; s += 1) {
          for (const along of [s, s + 1]) {
            const [x, z] = at(index, (along * length) / steps);
            points.push(x, reliefHeight(x, z, relief) + 0.004, z);
          }
        }
      }
    };
    line(width, depth, (index, along) => [index - width / 2, along - depth / 2]);
    line(depth, width, (index, along) => [along - width / 2, index - depth / 2]);
    const lines = new BufferGeometry();
    lines.setAttribute('position', new BufferAttribute(new Float32Array(points), 3));
    return lines;
  }, [width, depth, relief]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  return (
    <lineSegments geometry={geometry}>
      <lineBasicMaterial color="#000000" transparent opacity={0.08} depthWrite={false} />
    </lineSegments>
  );
}
