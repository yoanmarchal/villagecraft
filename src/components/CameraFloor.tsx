import { useFrame } from '@react-three/fiber';

/** Garde de la caméra au-dessus du terrain. */
const CAMERA_CLEARANCE = 0.4;

/**
 * Le terrain n'est plus plat sous la caméra : après OrbitControls (priorité
 * −1), on la remonte si elle passerait sous le sol.
 */
export function CameraFloor({ heightAt }: { heightAt: (x: number, z: number) => number }) {
  useFrame(({ camera }) => {
    const floor = heightAt(camera.position.x, camera.position.z) + CAMERA_CLEARANCE;
    if (camera.position.y < floor) camera.position.y = floor;
  });
  return null;
}
