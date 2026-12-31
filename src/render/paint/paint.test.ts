import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { AMBIENCE_PRESETS } from '../../config/ambiencePresets';
import { paintDabs } from './dabs';
import { paintLight } from './paintLight';
import { injectPaint, paintUniforms, setPainted } from './toneGlsl';

const luminance = ({ r, g, b }: THREE.Color) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

describe('paintLight', () => {
  it.each(AMBIENCE_PRESETS.map(({ id, settings }) => [id, settings] as const))(
    "ombre plus sombre et plus bleue que le soleil, jamais noire (ambiance '%s')",
    (_, settings) => {
      const { sun, shade } = paintLight(settings);
      const share = luminance(shade) / luminance(sun);
      expect(share).toBeGreaterThan(0.3);
      expect(share).toBeLessThan(0.8);
      expect(shade.b / shade.r).toBeGreaterThan(sun.b / sun.r);
    },
  );

  it('reste finie sans aucune lumière', () => {
    const { sun, shade } = paintLight({
      ambientIntensity: 0,
      ambientColor: '#000000',
      directionalIntensity: 0,
      directionalColor: '#000000',
      directionalPosition: [0, 0, 0],
    });
    for (const value of [...sun.toArray(), ...shade.toArray()]) expect(Number.isFinite(value)).toBe(true);
  });
});

describe('paintDabs', () => {
  const data = paintDabs(128);

  it('est déterministe et de moyenne neutre : de loin, les bords ne bougent pas', () => {
    expect(paintDabs(128)).toEqual(data);
    for (const layer of [0, 1]) {
      const values = data.filter((_, i) => i % 2 === layer);
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
      expect(Math.abs(mean / 255 - 0.5)).toBeLessThan(0.06);
    }
  });
});

describe('injectPaint', () => {
  const compile = (material: THREE.Material) => {
    const shader = { uniforms: {}, fragmentShader: THREE.ShaderLib.standard.fragmentShader };
    injectPaint(shader, material);
    return shader;
  };

  it('laisse le shader réaliste intact, y compris après un aller-retour', () => {
    const material = new THREE.MeshStandardMaterial();
    const defines = { ...material.defines };
    setPainted(material, true);
    setPainted(material, false);
    expect(material.defines).toEqual(defines);
    expect(compile(material).fragmentShader).toBe(THREE.ShaderLib.standard.fragmentShader);
  });

  it('trouve encore ses points d’accroche dans les shaders de three', () => {
    const material = new THREE.MeshStandardMaterial();
    setPainted(material, true);
    const { fragmentShader, uniforms } = compile(material);
    expect(fragmentShader).toContain('vDirectionalShadowCoord[ i ] + vcShadowShift');
    expect(fragmentShader).toContain('uPaintSun * mix(');
    expect(fragmentShader).toContain('vcDab = vec4(');
    expect(uniforms).toMatchObject(paintUniforms);
  });
});
