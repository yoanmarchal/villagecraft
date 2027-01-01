import type { Pane } from 'tweakpane';
import { registerStoreFolder } from './storeFolder';
import { GRID_SIZE_MAX, GRID_SIZE_MIN } from '../config/gridConfig';
import { TOWN_RINGS_MAX } from '../town';

export const registerGridControls = (pane: Pane) =>
  registerStoreFolder(pane, {
    title: 'Grid',
    expanded: true,
    fields: [
      ['townShape', { label: 'town', options: { Square: 'square', Round: 'round' } }],
      ['gridSize', { label: 'size (square)', min: GRID_SIZE_MIN, max: GRID_SIZE_MAX, step: 1 }],
      ['townRings', { label: 'rings (round)', min: 1, max: TOWN_RINGS_MAX, step: 1 }],
    ],
  });
