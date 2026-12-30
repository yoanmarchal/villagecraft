import type { Pane } from 'tweakpane';
import { registerStoreFolder } from './storeFolder';

export const registerSkyFogControls = (pane: Pane) =>
  registerStoreFolder(pane, {
    title: 'Sky, Fog & Ground',
    fields: [
      ['skyTopColor', { label: 'sky (top)' }],
      ['skyHorizonColor', { label: 'sky (horizon)' }],
      ['fogColor', { label: 'fog color' }],
      ['fogNear', { label: 'fog start', min: 0, max: 100, step: 1 }],
      ['fogFar', { label: 'fog end', min: 0, max: 200, step: 1 }],
      ['groundColor', { label: 'grass' }],
      ['groundRoughness', { label: 'grass roughness', min: 0, max: 1, step: 0.01 }],
      ['terrainRelief', { label: 'relief', min: 0, max: 2, step: 0.05 }],
    ],
  });
