/**
 * Effets d'image, dans l'ordre : occlusion ambiante, pinceau et encre (style
 * peint), bloom, tone mapping, étalonnage, grain, vignette.
 */

import { useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, Noise, ToneMapping, Vignette } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import { useEffect, useState, type ComponentType } from 'react';
import { Color, MathUtils } from 'three';
import { useShallow } from 'zustand/react/shallow';
import type { Quality } from '../render/qualityBudget';
import { useControlStore, type ControlState } from '../store/controlStore';
import { Brush } from './Brush';
import { ColorGrade } from './ColorGrade';
import { Ink } from './Ink';
import { PaperGrain } from './PaperGrain';

/** Étalonnage appliqué après le tone mapping AgX (voir ColorGrade). */
const GRADE_CONTRAST = 1.22;
const GRADE_SATURATION = 1.16;
/** Style peint : l'occlusion, grise, salit les lavis — elle ne fait plus qu'ancrer les volumes. */
const PAINTED_AO = 0.4;
/** Les tons du style peint sont déjà choisis : l'étalonnage les pousse moins. */
const PAINTED_GRADE = { contrast: 1.16, saturation: 0.98 };
/** Une peinture n'a ni objectif ni halo : bloom et vignette réduits. */
const PAINTED_BLOOM = 0.6;
const PAINTED_VIGNETTE = 0.5;
/** La nuit peinte a déjà ses bleus (paintLight.ts) : la vision nocturne les grisait. */
const PAINTED_NIGHT = 0.3;
const PAPER_STRENGTH = 0.13;

/** 1 quand le zénith est noir, 0 le jour : même seuil que les étoiles (SkyDome). */
function nightAmount(skyTopColor: string): number {
  const { r, g, b } = new Color(skyTopColor);
  return 1 - MathUtils.smoothstep(0.2126 * r + 0.7152 * g + 0.0722 * b, 0.015, 0.09);
}

/** Exposition du tone mapping : réglage impératif du renderer → frame à demander. */
function Exposure({ value }: { value: number }) {
  const gl = useThree((state) => state.gl);
  const invalidate = useThree((state) => state.invalidate);
  useEffect(() => {
    // Le renderer est un objet impératif de three, pas un état React : son
    // exposition ne peut être réglée que par affectation.
    // eslint-disable-next-line react-hooks/immutability
    gl.toneMappingExposure = value;
    invalidate();
  }, [gl, value, invalidate]);
  return null;
}

const selectPostFx = (state: ControlState) => ({
  renderStyle: state.renderStyle,
  skyTopColor: state.skyTopColor,
  aoEnabled: state.aoEnabled,
  aoIntensity: state.aoIntensity,
  aoRadius: state.aoRadius,
  bloomEnabled: state.bloomEnabled,
  bloomLuminanceThreshold: state.bloomLuminanceThreshold,
  bloomLuminanceSmoothing: state.bloomLuminanceSmoothing,
  bloomHeight: state.bloomHeight,
  noiseOpacity: state.noiseOpacity,
  exposure: state.exposure,
  vignetteOffset: state.vignetteOffset,
  vignetteDarkness: state.vignetteDarkness,
});

export function PostProcessing({ quality }: { quality: Quality }) {
  const {
    renderStyle,
    skyTopColor,
    aoEnabled,
    aoIntensity,
    aoRadius,
    bloomEnabled,
    bloomLuminanceThreshold,
    bloomLuminanceSmoothing,
    bloomHeight,
    noiseOpacity,
    exposure,
    vignetteOffset,
    vignetteDarkness,
  } = useControlStore(useShallow(selectPostFx));
  const painted = renderStyle === 'painted';
  const inked = painted && quality.ink;
  const brushed = painted && quality.brush;

  // N8AO (~85 kB gzip) n'est chargé qu'une fois l'effet activé. Pas de
  // React.lazy + Suspense ici : l'EffectComposer ne recalcule ses passes que
  // quand ses enfants changent, il faut donc monter le composant une fois
  // le module arrivé (même mécanique que l'activation/désactivation du bloom).
  const [AmbientOcclusion, setAmbientOcclusion] = useState<ComponentType<{ intensity: number; radius: number }> | null>(
    null,
  );
  useEffect(() => {
    if (!aoEnabled || AmbientOcclusion) return;
    let cancelled = false;
    void import('./AmbientOcclusion').then((module) => {
      if (!cancelled) setAmbientOcclusion(() => module.default);
    });
    return () => {
      cancelled = true;
    };
  }, [aoEnabled, AmbientOcclusion]);
  const showAo = aoEnabled && quality.ambientOcclusion && AmbientOcclusion !== null;

  return (
    <>
      <Exposure value={exposure} />
      {/* `key` : le composer est recréé quand la passe AO apparaît/disparaît.
          N8AO réclame une depth texture ; ajoutée à un composer qui a déjà
          rendu (chunk AO arrivé après les premières frames, ou AO réactivée),
          le renderbuffer MSAA reste en DEPTH24 alors que la texture est en
          DEPTH32F, et la résolution MSAA (blitFramebuffer) échoue à chaque
          frame sur les pilotes stricts (Metal/macOS) : GL_INVALID_OPERATION. */}
      <EffectComposer key={`${showAo ? 'ao' : 'plain'}${inked ? '-ink' : ''}${brushed ? '-brush' : ''}`}>
        {/* Occlusion ambiante en premier : elle doit assombrir la scène avant
            que bloom/vignette ne s'appliquent. */}
        {showAo && AmbientOcclusion ? (
          <AmbientOcclusion intensity={painted ? aoIntensity * PAINTED_AO : aoIntensity} radius={aoRadius} />
        ) : (
          <></>
        )}
        {/* Avant le bloom : une fenêtre allumée déborde sur le trait, pas l'inverse. */}
        {brushed ? <Brush /> : <></>}
        {inked ? <Ink /> : <></>}
        {bloomEnabled ? (
          <Bloom
            mipmapBlur
            luminanceThreshold={bloomLuminanceThreshold}
            luminanceSmoothing={bloomLuminanceSmoothing}
            height={bloomHeight}
            intensity={painted ? PAINTED_BLOOM : 1}
          />
        ) : (
          <></>
        )}
        {/* AO et bloom travaillent en linéaire HDR (tampon demi-flottant) ; le
            tone mapping ramène l'image dans [0, 1], puis viennent
            l'étalonnage et la finition. Le grain passe après : ajouté avant,
            en HDR, il ressortait en points blancs dans les ombres de nuit. */}
        <ToneMapping mode={ToneMappingMode.AGX} />
        <ColorGrade
          contrast={painted ? PAINTED_GRADE.contrast : GRADE_CONTRAST}
          saturation={painted ? PAINTED_GRADE.saturation : GRADE_SATURATION}
          night={nightAmount(skyTopColor) * (painted ? PAINTED_NIGHT : 1)}
        />
        {noiseOpacity <= 0 ? (
          <></>
        ) : painted ? (
          <PaperGrain strength={PAPER_STRENGTH} />
        ) : (
          <Noise opacity={noiseOpacity} />
        )}
        <Vignette
          eskil={false}
          offset={vignetteOffset}
          darkness={painted ? vignetteDarkness * PAINTED_VIGNETTE : vignetteDarkness}
        />
      </EffectComposer>
    </>
  );
}
