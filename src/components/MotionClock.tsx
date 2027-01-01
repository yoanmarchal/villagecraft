import { useEffect, useRef } from 'react';
import { useFrame, useThree } from '@react-three/fiber';
import { MOTION_FPS, motionUniforms } from '../render/motion';

/** Un peu moins que la période : l'image tombe au rafraîchissement d'écran qui suit. */
const WAIT_MS = 1000 / MOTION_FPS - 4;

/**
 * Fait avancer la scène animée (motion.ts) et redemande une image après
 * l'autre. Monté seulement quand l'option est active : sinon le rendu reste à
 * la demande, sans rien consommer au repos. Onglet caché : le navigateur ne
 * rend plus, le temps s'arrête avec lui.
 */
export function MotionClock() {
  const invalidate = useThree((state) => state.invalidate);
  const timer = useRef(0);
  useFrame((_, delta) => {
    motionUniforms.uMotion.value += Math.min(delta, 0.1);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => invalidate(), WAIT_MS);
  });
  useEffect(() => {
    invalidate();
    return () => window.clearTimeout(timer.current);
  }, [invalidate]);
  return null;
}
