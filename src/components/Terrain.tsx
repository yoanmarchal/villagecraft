/**
 * Terrain : une prairie qui file jusqu'à l'horizon — doucement vallonnée sous
 * le village (relief.ts : les bâtiments s'y posent de niveau, les rues
 * suivent la pente), plate dans le reste de la zone où la caméra orbite, puis
 * en collines (landscape.ts) que le brouillard fond dans le ciel. Remplace
 * l'ancien socle "diorama", qui flottait dans le vide.
 *
 * L'herbe est procédurale (grass.ts) : grandes plages plus sèches ou plus
 * grasses, marbrures, brins fins de près, terre battue aux abords du village ;
 * de vraies touffes y poussent (GrassTufts.tsx).
 */

import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { reliefReach, type Relief } from '../render/relief';
import { applyRelief, terrainMesh } from '../render/terrainMesh';
import { GRASS_ALBEDO, WEAR_GLSL, type WearMap } from '../render/grass';
import { createWearUniforms, updateWearUniforms } from '../render/wearUniforms';
import { injectStreetLight } from '../render/streetLight';
import { injectWorldDetail } from '../render/surfaceDetail';
import { injectPaint, setPainted } from '../render/paint/toneGlsl';
import { setRiverShader, updateRiverUniforms } from '../render/reliefUniforms';
import { GrassTufts } from './GrassTufts';

interface TerrainProps {
  grassColor: string;
  roughness: number;
  /** Rayon parfaitement plat autour du centre (voir landscape.ts). */
  flatRadius: number;
  /** Demi-côté du terrain : au-delà du brouillard, donc jamais visible. */
  reach: number;
  /** Relief sous le village (relief.ts). */
  relief: Relief;
  gridWidth: number;
  gridDepth: number;
  /** Ville ronde : nombre d'anneaux ; 0 : ville carrée. */
  rings: number;
  /** Usure de l'herbe autour du village (grass.ts). */
  wear: WearMap;
  /** Touffes d'herbe (coupées au plus bas niveau de qualité). */
  tufts: boolean;
  /** Style peint (paint/toneGlsl.ts). */
  painted: boolean;
  /** Scène animée (render/motion.ts). */
  animated: boolean;
}

export function Terrain({
  grassColor,
  roughness,
  flatRadius,
  reach,
  relief,
  gridWidth,
  gridDepth,
  rings,
  wear,
  tufts,
  painted,
  animated,
}: TerrainProps) {
  // Étendue de la maille fine : ne dépend que de la taille de la grille, pas de la graine.
  const fine = Math.min(Math.ceil(reliefReach(relief)), reach - 1);
  const { river } = relief;
  const mesh = useMemo(() => terrainMesh(reach, flatRadius, fine, river), [reach, flatRadius, fine, river]);
  const geometry = mesh.geometry;
  const invalidate = useThree((state) => state.invalidate);
  // Avant la frame suivante : le sol change dans la même image que le village (voir VoxelScene).
  useLayoutEffect(() => {
    applyRelief(mesh, relief);
    invalidate();
  }, [mesh, relief, invalidate]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const [wearUniforms] = useState(createWearUniforms);
  useLayoutEffect(() => {
    updateWearUniforms(wearUniforms, wear);
    invalidate();
  }, [wear, wearUniforms, invalidate]);
  useLayoutEffect(() => {
    updateRiverUniforms(wearUniforms, river);
  }, [river, wearUniforms]);
  useEffect(() => () => wearUniforms.uWear.value.dispose(), [wearUniforms]);

  const [material] = useState(() => {
    const grass = new THREE.MeshStandardMaterial();
    grass.onBeforeCompile = (shader) => {
      injectWorldDetail(shader, { albedo: GRASS_ALBEDO, declarations: WEAR_GLSL, uniforms: { ...wearUniforms } });
      injectStreetLight(shader);
      injectPaint(shader, grass);
    };
    return grass;
  });
  useEffect(() => () => material.dispose(), [material]);
  useLayoutEffect(() => setPainted(material, painted), [material, painted]);
  useLayoutEffect(() => setRiverShader(material, river !== null), [material, river]);

  return (
    <>
      <mesh
        geometry={geometry}
        material={material}
        material-color={grassColor}
        material-roughness={roughness}
        receiveShadow
      />
      {tufts && (
        <GrassTufts
          gridWidth={gridWidth}
          gridDepth={gridDepth}
          rings={rings}
          flatRadius={flatRadius}
          relief={relief}
          grassColor={grassColor}
          roughness={roughness}
          wearUniforms={wearUniforms}
          painted={painted}
          animated={animated}
        />
      )}
    </>
  );
}
