/** Monde de la promenade : ce que le promeneur heurte, et le sol où il marche. */

import { useMemo, useState } from 'react';
import { scatterTrees, scatterUndergrowth } from '../render/landscape';
import type { Relief } from '../render/relief';
import type { RoundTown } from '../town';
import { roundWorld } from '../walk/roundWorld';
import { treeTrunkBoxes } from '../walk/treeColliders';
import { createBoxWorld } from '../walk/walkWorld';

interface WalkWorldOptions {
  walking: boolean;
  gridSize: number;
  town: RoundTown | null;
  /** Relief du village affiché. */
  relief: Relief;
  flatRadius: number;
  reach: number;
  landAt: (x: number, z: number) => number;
  waterAt: (x: number, z: number) => number;
}

/** `walkWorld` : null hors promenade, et tant que les volumes (`setColliders`) ne sont pas livrés. */
export function useWalkWorld({
  walking,
  gridSize,
  town,
  relief,
  flatRadius,
  reach,
  landAt,
  waterAt,
}: WalkWorldOptions) {
  // Monde de collision du promeneur : les volumes livrés par le worker avec
  // le village affiché (walk/cellColliders.ts). Le worker ne les construit
  // qu'en mode Explorer : en entrant en promenade, on attend cette livraison.
  const [colliders, setColliders] = useState<Float32Array | null>(null);
  // Troncs d'arbres et rochers : les mêmes que Trees (semis déterministes).
  const trunks = useMemo(
    () =>
      walking
        ? treeTrunkBoxes([
            ...scatterTrees(gridSize, flatRadius, reach, relief),
            ...scatterUndergrowth(gridSize, flatRadius, relief),
          ])
        : [],
    [walking, gridSize, flatRadius, reach, relief],
  );
  const walkWorld = useMemo(() => {
    if (!walking || !colliders) return null;
    const boxes = new Float32Array(colliders.length + trunks.length);
    boxes.set(colliders);
    boxes.set(trunks, colliders.length);
    const world = createBoxWorld(boxes, landAt, flatRadius, waterAt);
    return town ? roundWorld(world, town) : world;
  }, [walking, colliders, trunks, landAt, waterAt, flatRadius, town]);
  return { walkWorld, setColliders };
}
