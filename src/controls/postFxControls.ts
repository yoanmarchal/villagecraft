import type { Pane } from 'tweakpane';
import { registerStoreFolder } from './storeFolder';

export const registerPostFxControls = (pane: Pane) =>
  registerStoreFolder(pane, {
    title: 'Post-processing',
    fields: [
      ['renderStyle', { label: 'style', options: { Realistic: 'realistic', Painted: 'painted' } }],
      ['animated', { label: 'moving water, smoke, leaves' }],
      ['exposure', { label: 'exposure', min: 0.3, max: 2.5, step: 0.01 }],
      ['aoEnabled', { label: 'ambient occlusion' }],
      ['aoIntensity', { label: 'AO intensity', min: 0, max: 6, step: 0.1 }],
      ['aoRadius', { label: 'AO radius', min: 0.1, max: 2, step: 0.05 }],
      ['bloomEnabled', { label: 'bloom' }],
      ['bloomLuminanceThreshold', { label: 'bloom threshold', min: 0, max: 1, step: 0.01 }],
      ['bloomLuminanceSmoothing', { label: 'bloom smoothing', min: 0, max: 1, step: 0.01 }],
      ['bloomHeight', { label: 'bloom resolution', min: 50, max: 1000, step: 10 }],
      ['noiseOpacity', { label: 'film grain', min: 0, max: 1, step: 0.01 }],
      ['vignetteOffset', { label: 'vignette size', min: 0, max: 1, step: 0.01 }],
      ['vignetteDarkness', { label: 'vignette darkness', min: 0, max: 1, step: 0.01 }],
    ],
  });
