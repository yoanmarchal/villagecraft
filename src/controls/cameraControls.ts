import type { Pane } from 'tweakpane';
import { registerStoreFolder } from './storeFolder';

export const registerCameraControls = (pane: Pane) =>
  registerStoreFolder(pane, {
    title: 'Camera',
    fields: [
      ['detailMinPixels', { label: 'hide detail under (px)', min: 0.5, max: 6, step: 0.1 }],
      ['dampingFactor', { label: 'glide', min: 0, max: 1, step: 0.01 }],
      ['maxPolarAngle', { label: 'lowest angle', min: 0, max: Math.PI, step: 0.01 }],
      ['minDistance', { label: 'closest zoom', min: 1, max: 50, step: 0.5 }],
      ['maxDistance', { label: 'farthest zoom', min: 1, max: 100, step: 0.5 }],
    ],
  });
