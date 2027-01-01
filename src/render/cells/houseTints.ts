/**
 * Teintes propres à chaque bâtiment : une carrière et une tuilerie différentes
 * d'une maison à l'autre, dérivées des couleurs réglées dans le panneau. Un
 * bâtiment entier partage la sienne — une pierre à cheval sur deux cellules
 * est dessinée par moitiés, elle doit avoir la même couleur des deux côtés.
 */

import type { RenderSettings } from '../renderSettings';

type Tint = readonly [r: number, g: number, b: number];

/** Pierre : claire, dorée, grise, rosée, patinée — écartées, pour se distinguer de loin en plein soleil. */
const WALL_TINTS: readonly Tint[] = [
  [1, 1, 1],
  [0.95, 0.89, 0.78],
  [0.84, 0.88, 0.9],
  [0.97, 0.85, 0.8],
  [0.78, 0.79, 0.75],
];
/**
 * Couverture, multipliée à la terre cuite du panneau (rouge dominant : il faut
 * l'abaisser pour quitter l'orangé). Sept teintes, contre cinq de pierre : une
 * même pierre ne porte pas toujours le même toit.
 */
const ROOF_TINTS: readonly Tint[] = [
  [1, 1, 1], // terre cuite
  [0.6, 1.02, 1.45], // ardoise
  [0.72, 0.86, 0.9], // brune
  [1.06, 1.38, 1.3], // paille, délavée
  [0.88, 1.0, 1.02], // vieille terre cuite
  [0.68, 0.96, 1.1], // bardeaux vieillis
  [0.8, 1.14, 1.3], // bois grisé
];
/** Ardoise : bleutée, grise, sombre. */
const SPIRE_TINTS: readonly Tint[] = [
  [1, 1, 1],
  [1.08, 1.03, 0.96],
  [0.82, 0.84, 0.86],
];

/**
 * Volets peints ou de bois grisé ; `null` : maison sans volets. Teintes presque
 * neutres : l'étalonnage tire un brun franc vers le rouge vif.
 */
const SHUTTER_COLORS: ReadonlyArray<string | null> = [
  '#59685a',
  null,
  '#716a5e',
  '#55636f',
  '#685c53',
  null,
  '#7a7263',
];

/** Réglages d'un bâtiment : ceux du panneau, teintés, et la couleur de ses volets. */
export type HouseSettings = RenderSettings & { shutterColor?: string | null };

const districtHash = (x: number, z: number) => {
  let h = Math.imul(x + 1, 374761393) ^ Math.imul(z + 1, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
};

function tinted(color: string, tint: Tint): string {
  const channel = (i: number) => {
    const value = Math.round(parseInt(color.slice(1 + i * 2, 3 + i * 2), 16) * tint[i]);
    return Math.min(255, value).toString(16).padStart(2, '0');
  };
  return `#${channel(0)}${channel(1)}${channel(2)}`;
}

/** Côté d'un quartier (cases, puissance de 2) : le pas des îlots générés, rue comprise. */
const DISTRICT_SHIFT = 2;

/**
 * Réglages d'un bâtiment, couleurs teintées. Le quartier au plus grand hash
 * décide : le résultat ne dépend que de la forme, et agrandir une maison ne la
 * repeint que si elle gagne un quartier — repeindre refusionne tout le
 * bâtiment (jusqu'à +60 ms par clic en 20 × 20 quand chaque case comptait).
 */
export function houseSettings(settings: RenderSettings, columns: Iterable<{ x: number; z: number }>): HouseSettings {
  let best = -1;
  let seed = 0;
  for (const { x, z } of columns) {
    const [dx, dz] = [x >> DISTRICT_SHIFT, z >> DISTRICT_SHIFT];
    const hash = districtHash(dx, dz);
    if (hash <= best) continue;
    best = hash;
    // Deux quartiers voisins n'ont jamais la même teinte ; tirée au hash, elle se répétait trop.
    seed = dx + 2 * dz;
  }
  return {
    ...settings,
    wallBaseColor: tinted(settings.wallBaseColor, WALL_TINTS[seed % WALL_TINTS.length]),
    roofBaseColor: tinted(settings.roofBaseColor, ROOF_TINTS[seed % ROOF_TINTS.length]),
    spireColor: tinted(settings.spireColor, SPIRE_TINTS[seed % SPIRE_TINTS.length]),
    shutterColor: SHUTTER_COLORS[seed % SHUTTER_COLORS.length],
  };
}
