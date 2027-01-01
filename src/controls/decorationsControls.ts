import type { Pane } from 'tweakpane';
import { registerStoreFolder } from './storeFolder';

export const registerDecorationsControls = (pane: Pane) =>
  registerStoreFolder(pane, {
    title: 'Decorations',
    fields: [
      ['windowStoneRoughness', { label: 'stone roughness', min: 0, max: 1, step: 0.01 }],
      ['quoinRoughness', { label: 'corner stone roughness', min: 0, max: 1, step: 0.01 }],
    ],
  });
