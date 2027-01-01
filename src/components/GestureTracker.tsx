import { useEffect, type RefObject } from 'react';
import { useThree } from '@react-three/fiber';

/** Pointeurs enfoncés, et si le geste en cours en a compté plusieurs (pinch). */
export interface GestureState {
  active: Set<number>;
  multiTouch: boolean;
}

/**
 * Suit les pointeurs enfoncés sur le canvas, en phase de capture sur
 * `window` : passe avant les handlers R3F, et voit aussi les pointerup
 * capturés par OrbitControls. Un geste à plusieurs doigts (pinch) n'est
 * jamais un tap, même si l'un des doigts se relève là où il s'est posé.
 */
export function GestureTracker({ gesture }: { gesture: RefObject<GestureState> }) {
  const gl = useThree((state) => state.gl);

  useEffect(() => {
    const root = gl.domElement.parentElement ?? gl.domElement;
    const onDown = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || !root.contains(event.target)) return;
      const state = gesture.current;
      if (state.active.size === 0) state.multiTouch = false;
      state.active.add(event.pointerId);
      if (state.active.size > 1) state.multiTouch = true;
    };
    const onUp = (event: PointerEvent) => gesture.current.active.delete(event.pointerId);
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    return () => {
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
    };
  }, [gl, gesture]);

  return null;
}
