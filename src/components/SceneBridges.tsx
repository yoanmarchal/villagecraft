/** Ce que la scène expose hors du Canvas : capture d'image et caméra pilotable. */

import { useEffect } from 'react';
import { useThree } from '@react-three/fiber';
import type { Vector3 } from 'three';
import { sceneBridge } from '../api/sceneBridge';
import { useUiStore } from '../store/uiStore';

/**
 * Expose à l'UI une capture PNG du canvas. `advance()` rend une frame de
 * façon synchrone (post-processing compris) : le buffer est donc encore
 * valide au moment de `toDataURL`, sans `preserveDrawingBuffer` (coûteux).
 */
export function ScreenshotBridge() {
  const gl = useThree((state) => state.gl);
  const advance = useThree((state) => state.advance);

  useEffect(() => {
    const { setCaptureScreenshot } = useUiStore.getState();
    setCaptureScreenshot(() => {
      advance(performance.now());
      return gl.domElement.toDataURL('image/png');
    });
    return () => setCaptureScreenshot(null);
  }, [gl, advance]);

  return null;
}

/**
 * Caméra pilotable par l'API (window.villagecraft) : position et point visé,
 * lus et posés à travers OrbitControls (makeDefault), qui garde la main.
 */
export function CameraBridge() {
  const camera = useThree((state) => state.camera);
  const controls = useThree((state) => state.controls) as unknown as {
    target: Vector3;
    update: () => void;
  } | null;
  const invalidate = useThree((state) => state.invalidate);

  useEffect(() => {
    sceneBridge.getCamera = () => ({
      position: camera.position.toArray(),
      target: controls ? controls.target.toArray() : [0, 0, 0],
    });
    sceneBridge.setCamera = ({ position, target }) => {
      if (position) camera.position.set(...position);
      if (target && controls) controls.target.set(...target);
      if (controls) controls.update();
      else camera.lookAt(...(target ?? [0, 0, 0]));
      invalidate();
    };
    return () => {
      sceneBridge.getCamera = null;
      sceneBridge.setCamera = null;
    };
  }, [camera, controls, invalidate]);

  return null;
}
