/**
 * Toit — ex-RoofCell, porté en builder de parts.
 * Cas 1 : tour isolée → toiture en ardoise à coyau épousant le contour du mur
 *         (ou, pour ~1 tour sur 3, couronnement crénelé sans toit).
 * Cas 1 bis : courtine entre deux tours → parapet crénelé + chemin de ronde.
 * Cas 2 : toit pentu à deux pans, faîtage selon le bâtiment (getRidgeAxis) ;
 *         demi-toit d'aile où une aile perpendiculaire arrive (jonction).
 */

import {
  getCell,
  getRidgeAxis,
  getRoofConfig,
  isGableRoofCell,
  getRoundedRectContourPoints,
  hasOccupiedCell,
  sampleContourPerimeter,
  scaleCornerRadii,
} from '../../utils/cellUtils';
import type { GridCell } from '../../types';
import { mixColors, shades, varyColorBrightness } from '../../colorPalettes';
import * as THREE from 'three';
import { boxGeo, cylinderGeo, sphereGeo } from '../geometry/primitives';
import { shapedBoxGeo } from '../geometry/prisms';
import { gableGeo, spireBandGeo, towerSoffitGeo } from '../geometry/roofs';
import { STONE_EDGE, stoneBlockGeo } from '../geometry/stones';
import { mul, part, xform, type Part } from '../parts';
import type { RenderSettings } from '../renderSettings';
import type { CellContext } from './context';
import { crenellatedWalkwayParts, MERLON_DEPTH, MERLON_WIDTH_FACTOR, PARAPET_H, stoneColors } from './walkwayParts';
import { masonryParts, stoneCourseParts } from './masonryParts';

// ── Constantes géométriques (espace local cellule : Y=0 centre, ±0.5 bords) ──
const RUN = 0.5; // course horizontale = demi-cellule
const PANEL_LEN = 1.08; // longueur de pan le long du faîtage
const PANEL_T = 0.055; // épaisseur de pan
const GABLE_Z = 0.466;
/** Bardage des pignons : chêne grisé, et le fond sombre visible dans ses joints. */
const GABLE_WOOD = '#7b5a3c';
const GABLE_BACKING = '#3a2a1c';
/** Rives et bandeaux d'égout : chêne vieilli, pas la couleur des tuiles. */
const EDGE_WOOD = '#5a4433';
/** Tuiles moussues ou noircies : teintes multipliées, plus fréquentes vers l'égout (l'eau y stagne). */
const TILE_MOSS = '#6f6a45';
const TILE_SOOT = -0.3;
const FLUE_W = 0.14; // section de la souche de cheminée                                // plan médian du remplissage de pignon

// Décalages Z des liteaux (4 rangées de tuiles le long du faîtage)
/** Tuiles : rangs par unité de hauteur, largeur visée, épaisseur, relevé du bas, recouvrement, jour entre deux tuiles. */
const TILE_ROWS = 10;
const TILE_W = 0.14;
const TILE_T = 0.02;
const TILE_LIFT = 0.016;
const TILE_LAP = 0.03;
const TILE_GAP = 0.006;

/**
 * Bout d'un pan le long du faîtage. Deux pans qui se suivent ne doivent jamais
 * occuper la même bande : leurs tuiles, dans le même plan, s'emmêlaient.
 * - `free` : pignon ou mur plus haut — le pan déborde ;
 * - `run` : le toit continue dans la case voisine — bord à bord, et les tuiles
 *   du quinconce enjambent le raccord (posées par la case côté −axe) ;
 * - `cut` : raccord avec une demi-aile — bord à bord, tuiles coupées ;
 * - `inset` : toit d'arche contre un pignon — il s'arrête au débord de celui-ci.
 */
export type RoofEnd = 'free' | 'run' | 'cut' | 'inset';

/** Hash stable d'une tuile (jamais Math.random : même toit d'une construction à l'autre). */
function tileHash(seed: number, row: number, i: number, side: number): number {
  let h = Math.imul(seed + 11, 374761393) ^ Math.imul(row + 3, 668265263) ^ Math.imul(i * 2 + side + 7, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export function roofCellParts(ctx: CellContext): Part[] {
  const { cell, lookup, isIsolated, settings } = ctx;

  // CAS 1 — Tour isolée : toiture en ardoise (voir towerRoofParts).
  if (isIsolated) {
    return isCrenellatedTower(cell) ? crenellatedTowerParts(ctx) : towerRoofParts(ctx);
  }

  // CAS 1 bis — Courtine entre deux tours : parapet crénelé et chemin de ronde.
  if (ctx.isRampart) {
    return rampartParts(ctx);
  }

  // CAS 2 — Toit pentu à deux pans. Faîtage selon le bâtiment (getRidgeAxis) :
  // parallèles dans un bloc, le long d'une aile.
  const { hasLeft, hasRight, hasFront, hasBack } = getRoofConfig(lookup, cell);
  const axis = getRidgeAxis(lookup, cell);
  const across = axis === 'x' ? 'z' : 'x';
  // Demi-ailes : voisins perpendiculaires dont le faîtage pointe vers la case.
  const stubSides = ([1, -1] as const).filter((side) => {
    const [nx, nz] = across === 'x' ? [cell.x + side, cell.z] : [cell.x, cell.z + side];
    const neighbour = getCell(lookup, nx, cell.y, nz);
    return isGableRoofCell(lookup, neighbour) && getRidgeAxis(lookup, neighbour!) === across;
  });
  const endOf = (side: 1 | -1): RoofEnd => {
    const [nx, nz] = axis === 'x' ? [cell.x + side, cell.z] : [cell.x, cell.z + side];
    const neighbour = getCell(lookup, nx, cell.y, nz);
    if (!isGableRoofCell(lookup, neighbour)) return 'free';
    return getRidgeAxis(lookup, neighbour!) === axis ? 'run' : 'cut';
  };
  const gablePos = axis === 'z' ? !hasFront : !hasRight;
  const gableNeg = axis === 'z' ? !hasBack : !hasLeft;
  const seed = cell.x * 31 + cell.z * 17;
  const parts = gableRoofParts(settings, {
    axis,
    seed,
    gablePos,
    gableNeg,
    endPos: endOf(1),
    endNeg: endOf(-1),
    // Pans selon ±X local : monde ±X si faîtage selon Z ; si faîtage selon X
    // (rotation de 90°), +X local = −Z monde (back), −X local = +Z (front).
    eavePos: axis === 'z' ? !hasRight : !hasBack,
    eaveNeg: axis === 'z' ? !hasLeft : !hasFront,
    // Conduits des cheminées de la colonne (buildVillage), à l'aplomb des hottes.
    flues: ctx.flues,
  });

  // CAS 2 bis — Jonction : une aile perpendiculaire arrive sur un pan de la
  // case (le faîtage du voisin pointe vers elle). Elle butait, bout ouvert à
  // pleine hauteur, contre ce pan descendant : un trou. On prolonge l'aile
  // jusqu'au faîtage de la case (demi-toit) ; leurs pans se coupent en noues.
  // Rien de tel entre deux toits parallèles d'un même bloc.
  // Pans de la demi-aile (±X local de son groupe) tournés vers un pignon du
  // toit principal : faîtage d'aile selon Z → ±X local = ±X monde ; selon X
  // (groupe tourné de 90°) → +X local = −Z monde.
  const towardGablePos = across === 'z' ? gablePos : gableNeg;
  const towardGableNeg = across === 'z' ? gableNeg : gablePos;
  for (const side of stubSides) {
    parts.push(
      ...gableRoofParts(settings, {
        axis: across,
        seed: seed + 5,
        extent: side > 0 ? 'pos' : 'neg',
        gablePos: false,
        gableNeg: false,
        endPos: 'cut',
        endNeg: 'cut',
        // Coin en L : côté pignon, le pan s'arrête dans l'épaisseur du pignon
        // (sinon il passait devant son pied, liteaux et bandeau compris).
        panRunPos: towardGablePos ? GABLE_Z - 0.03 : RUN,
        panRunNeg: towardGableNeg ? GABLE_Z - 0.03 : RUN,
        eavePos: !towardGablePos && (across === 'z' ? !hasRight : !hasBack),
        eaveNeg: !towardGableNeg && (across === 'z' ? !hasLeft : !hasFront),
      }),
    );
  }

  return parts;
}

/** Hauteur de la souche au-dessus du faîtage, puis bouche du conduit (d'où part la fumée). */
const FLUE_RISE = 0.17;
export const FLUE_MOUTH = FLUE_RISE + 0.12;

/**
 * Toit pentu à deux pans sur une cellule, faîtage selon `axis` (monde),
 * pignons aux extrémités ±axe demandées (`gablePos` = côté +axe). `baseY`
 * décale le toit verticalement (0 : égout au plancher de la cellule).
 * Partagé par les toits de maison et le dessus des arches.
 */
export function gableRoofParts(
  settings: RenderSettings,
  {
    axis,
    gablePos,
    gableNeg,
    eavePos = true,
    eaveNeg = true,
    flues = [],
    seed = 0,
    baseY = 0,
    extent = 'full',
    endPos = 'free',
    endNeg = 'free',
    panRunPos = RUN,
    panRunNeg = RUN,
  }: {
    axis: 'x' | 'z';
    /**
     * Portion de la cellule couverte le long du faîtage : toute la case, ou
     * seulement la demi-case côté +axe / −axe — l'aile d'une jonction en T,
     * qui s'arrête au faîtage du toit principal (voir roofCellParts).
     */
    extent?: 'full' | 'pos' | 'neg';
    /** Ce qui suit le pan à chaque bout (voir `RoofEnd`) ; sans effet au milieu de la case. */
    endPos?: RoofEnd;
    endNeg?: RoofEnd;
    gablePos: boolean;
    gableNeg: boolean;
    /**
     * Bandeau d'égout côté +X / −X local. À omettre quand le pan bute contre
     * un voisin (mur qui continue plus haut) : le bandeau pend 5 cm sous la
     * base du toit et déborde dans la cellule voisine — invisible dans un
     * bloc plein, mais il pendait dans les pièces des blocs creux.
     */
    eavePos?: boolean;
    eaveNeg?: boolean;
    /**
     * Portée horizontale du pan +X / −X local, depuis le faîtage (RUN = jusqu'à
     * l'égout). Raccourcie, le pan s'arrête avant : la demi-aile d'un coin en
     * L s'arrête dans l'épaisseur du pignon du toit principal, au lieu de
     * passer devant son pied jusqu'à la façade.
     */
    panRunPos?: number;
    panRunNeg?: number;
    /** Conduits de cheminée, en coordonnées de cellule (non tournées). */
    flues?: Array<{ x: number; z: number }>;
    /** Décale le semis des tuiles vieillies d'une case à l'autre. */
    seed?: number;
    baseY?: number;
  },
): Part[] {
  const { ridgeY: RIDGE_Y } = settings;
  // Toujours collé au plancher de la cellule de toit (= haut du bloc du
  // dessous), pas réglable : un toit ne doit jamais flotter au-dessus de son
  // mur ni s'enfoncer dedans. Seule sa taille (RIDGE_Y) reste modifiable.
  const EAVE_Y = -0.5;
  const RISE = RIDGE_Y - EAVE_Y;
  const SLOPE_LEN = Math.sqrt(RISE * RISE + RUN * RUN);
  const SLOPE_ANG = Math.atan2(RISE, RUN);
  const CENTER_Y = (EAVE_Y + RIDGE_Y) / 2;

  const roofColor = settings.roofBaseColor;
  const { colorDark } = shades(roofColor, { colorDark: -0.18 });

  // Faîtage le long du Z local ; rotation 90° si axe X.
  const G = xform([0, baseY, 0], [0, axis === 'x' ? Math.PI / 2 : 0, 0]); // groupe racine
  const needGablePos = gablePos;
  const needGableNeg = gableNeg;

  // Étendue le long du faîtage (Z local) : débord de (PANEL_LEN − 1) / 2 aux
  // bouts libres, aucun au milieu (une demi-aile s'arrête au faîtage) ni là où
  // le toit continue.
  const OVERHANG = (PANEL_LEN - 1) / 2;
  const z0 = extent === 'pos' ? 0 : -0.5;
  const z1 = extent === 'neg' ? 0 : 0.5;
  const overhangAt = (end: RoofEnd) => (end === 'free' ? OVERHANG : end === 'inset' ? -OVERHANG : 0);
  const zA = z0 - (z0 === -0.5 ? overhangAt(endNeg) : 0);
  const zB = z1 + (z1 === 0.5 ? overhangAt(endPos) : 0);
  const panelLen = +(zB - zA).toFixed(4);
  const zMid = (zA + zB) / 2;

  const parts: Part[] = [];
  const panelGeo = boxGeo(SLOPE_LEN, PANEL_T, panelLen);

  // ── Pans droit (+X) et gauche (−X), couverts de vraies tuiles ──
  // Chaque tuile est un bloc aux arêtes arrondies (stoneBlockGeo, 12 sommets),
  // relevé vers l'égout par-dessus le rang du dessous : des rangs en relief,
  // avec leurs ombres, là où un motif dessiné par le shader crénelait.
  const tileCount = Math.round(1 / TILE_W);
  const tileW = 1 / tileCount;
  const tileGeo = stoneBlockGeo(STONE_EDGE.left | STONE_EDGE.right | STONE_EDGE.bottom);
  const tileTones = [-0.1, -0.05, 0, 0.04, 0.08].map((tone) => varyColorBrightness(roofColor, tone));
  const agedTones = [mixColors(roofColor, TILE_MOSS, 0.55), varyColorBrightness(roofColor, TILE_SOOT)];
  const tileBasis = new THREE.Matrix4();
  const tileX = new THREE.Vector3();
  const tileY = new THREE.Vector3();
  const tileZ = new THREE.Vector3();

  for (const side of [1, -1] as const) {
    const run = side === 1 ? panRunPos : panRunNeg;
    const full = run >= RUN;
    const slopeLen = full ? SLOPE_LEN : +((SLOPE_LEN * run) / RUN).toFixed(4);
    // Centre du pan : à mi-portée, depuis le faîtage.
    const centreY = RIDGE_Y - (RISE * run) / RUN / 2;
    const panelM = mul(G, xform([(side * run) / 2, centreY, zMid], [0, 0, -side * SLOPE_ANG]));
    // Volige sombre : elle ne se voit qu'entre les tuiles et en rive. Détail fin
    // avec elles ; au loin, une volige à la couleur des tuiles, juste dessous
    // (un peu plus petite : de près, la sombre la cache entièrement), en tient lieu.
    parts.push({
      ...part(full ? panelGeo : boxGeo(slopeLen, PANEL_T, panelLen), colorDark, { roughness: 0.9 }, panelM),
      lod: 'detail',
    });
    parts.push(
      part(
        boxGeo(+(slopeLen - 0.006).toFixed(4), PANEL_T, +(panelLen - 0.006).toFixed(4)),
        roofColor,
        { roughness: 0.9 },
        mul(panelM, xform([0, -0.002, 0])),
      ),
    );

    // Rangs à hauteur constante (TILE_ROWS par unité, depuis l'égout) : ils
    // se suivent d'un pan, d'une cellule et d'une demi-aile à l'autre.
    const lowY = RIDGE_Y - (RISE * run) / RUN;
    const sin = Math.sin(SLOPE_ANG);
    for (let row = Math.floor((lowY - EAVE_Y) * TILE_ROWS); EAVE_Y + row / TILE_ROWS < RIDGE_Y - 0.01; row += 1) {
      const y0 = Math.max(lowY, EAVE_Y + row / TILE_ROWS);
      const y1 = Math.min(RIDGE_Y, EAVE_Y + (row + 1) / TILE_ROWS);
      // Longueur vue (pureau) + recouvrement sous le rang du dessus.
      const length = (y1 - y0) / sin + TILE_LAP;
      if (length < 0.03) continue;
      // Position le long de la pente, depuis le centre du pan, vers le faîtage.
      const along = ((y0 + y1) / 2 - centreY) / sin + TILE_LAP / 2;
      const tilt = Math.asin(Math.min(0.9, TILE_LIFT / length));
      // Repère de la tuile dans celui du pan (x : pente, descendant vers
      // l'égout du côté `side` ; y : normale) — y tuile vers le faîtage, bas relevé.
      tileY.set(-side * Math.cos(tilt), -Math.sin(tilt), 0);
      tileZ.set(-side * Math.sin(tilt), Math.cos(tilt), 0);
      tileX.crossVectors(tileY, tileZ);
      tileBasis.makeBasis(tileX, tileY, tileZ);
      const lift = PANEL_T / 2 + TILE_T / 2 + TILE_LIFT / 2;

      // Quinconce : un rang sur deux commence par une demi-tuile.
      const offset = row % 2 === 0 ? 0 : tileW / 2;
      for (let i = offset === 0 ? 0 : -1; i < tileCount; i += 1) {
        // Trame calée sur la case : elle se suit d'une case à l'autre. Les
        // tuiles de bout s'élargissent jusqu'à la rive.
        let za = -0.5 + i * tileW + offset;
        let zb = za + tileW;
        if (za < -0.5 - 1e-6 && endNeg === 'run') continue; // posée par la case voisine
        if (za < z0 + 1e-6) za = zA;
        if (zb > z1 - 1e-6 && !(zb > 0.5 + 1e-6 && endPos === 'run')) zb = zB;
        if (zb - za < 0.02) continue;
        const pick = tileHash(seed, row, i, side);
        // Vieillie : ~1 tuile sur 5 à l'égout, presque aucune au faîtage.
        const aged = pick % 100 < 20 * (1 - row / (RISE * TILE_ROWS)) + 2;
        const tone = aged ? agedTones[(pick >>> 8) % 2] : tileTones[(pick >>> 8) % tileTones.length];
        parts.push({
          ...part(
            tileGeo,
            tone,
            { roughness: 0.86 },
            mul(
              panelM,
              xform([-side * along, lift, (za + zb) / 2 - zMid]),
              tileBasis,
              xform([0, 0, 0], [0, 0, 0], [zb - za - TILE_GAP, length, TILE_T]),
            ),
          ),
          rigidNormals: true,
          lod: 'detail',
        });
      }
    }
  }

  // ── Faîtage + embouts ──
  parts.push(
    part(
      boxGeo(0.14, 0.056, +(panelLen + 0.02).toFixed(4)),
      colorDark,
      { roughness: 0.89 },
      mul(G, xform([0, RIDGE_Y + 0.028, zMid])),
    ),
  );
  if (needGablePos) {
    parts.push(
      part(
        boxGeo(0.14, 0.056, 0.06),
        colorDark,
        { roughness: 0.89 },
        mul(G, xform([0, RIDGE_Y + 0.028, PANEL_LEN / 2 + 0.01])),
      ),
    );
  }
  if (needGableNeg) {
    parts.push(
      part(
        boxGeo(0.14, 0.056, 0.06),
        colorDark,
        { roughness: 0.89 },
        mul(G, xform([0, RIDGE_Y + 0.028, -(PANEL_LEN / 2 + 0.01)])),
      ),
    );
  }

  // ── Bandeaux d'égout (fascias) ──
  // Même longueur que les pans : il arrive au nu du bandeau bas de pignon
  // (0.54). Plus long de 6 cm, il dépassait de 3 cm à chaque angle de pignon.
  const eaveGeo = boxGeo(0.044, 0.064, panelLen);
  if (eavePos) parts.push(part(eaveGeo, EDGE_WOOD, { roughness: 0.89 }, mul(G, xform([0.518, EAVE_Y - 0.02, zMid]))));
  if (eaveNeg) parts.push(part(eaveGeo, EDGE_WOOD, { roughness: 0.89 }, mul(G, xform([-0.518, EAVE_Y - 0.02, zMid]))));

  // ── Pignons ──
  const bargeGeo = boxGeo(SLOPE_LEN, 0.04, 0.05);
  // Bandeau bas de pignon : à la profondeur des bandeaux d'égout, 4 mm en
  // avant (nu à 0.544). Pile au nu des pans et des bandeaux latéraux (0.54),
  // leurs faces se confondaient et le coin du pan, taillé en biais, perçait
  // le bandeau en pointe à chaque angle de pignon.
  const BAND_Z = 0.522;
  // Côté libre (bandeau d'égout présent) : il déborde comme lui ; côté voisin :
  // il s'arrête au bord de la case, sans chevaucher le bandeau d'à côté.
  const bandX0 = eaveNeg ? -0.53 : -0.5;
  const bandX1 = eavePos ? 0.53 : 0.5;
  const gableBottomGeo = boxGeo(+(bandX1 - bandX0).toFixed(4), 0.064, 0.044);
  const addGable = (sign: 1 | -1) => {
    const zEnd = sign * 0.502;
    parts.push(
      // Fond du pignon, sombre : il ne se voit qu'entre les planches du bardage.
      part(
        gableGeo(EAVE_Y, RIDGE_Y),
        GABLE_BACKING,
        { roughness: 0.95 },
        mul(G, xform([0, 0, sign * GABLE_Z], [0, sign === 1 ? 0 : Math.PI, 0])),
      ),
      // Rives (barge boards) le long des pentes
      part(bargeGeo, EDGE_WOOD, { roughness: 0.91 }, mul(G, xform([RUN / 2, CENTER_Y, zEnd], [0, 0, -SLOPE_ANG]))),
      part(bargeGeo, EDGE_WOOD, { roughness: 0.91 }, mul(G, xform([-RUN / 2, CENTER_Y, zEnd], [0, 0, SLOPE_ANG]))),
    );
    // Bardage : planches de bois verticales, de teintes inégales, du bandeau
    // bas jusqu'aux rives. Chaque planche monte jusqu'à la pente en son milieu ;
    // son coin haut dépasse à peine, sous la rive qui le recouvre — d'où une
    // largeur bornée par la pente (un toit raide veut des planches étroites).
    const plankCount = Math.ceil(1 / Math.min(0.07, (0.068 * RUN) / RISE));
    const plankW = 1 / plankCount;
    for (let i = 0; i < plankCount; i += 1) {
      const px = -0.5 + plankW * (i + 0.5);
      const height = RISE * (1 - Math.abs(px) / RUN);
      if (height < 0.03) continue;
      const tone = (((i * 7 + 3) % 5) - 2) * 0.045;
      parts.push(
        part(
          boxGeo(+(plankW - 0.006).toFixed(4), +height.toFixed(3), 0.008),
          varyColorBrightness(GABLE_WOOD, tone),
          { roughness: 0.9 },
          mul(G, xform([sign * px, EAVE_Y + height / 2, sign * 0.5005])),
        ),
      );
    }
    // Bandeau bas de pignon
    parts.push(
      part(
        gableBottomGeo,
        EDGE_WOOD,
        { roughness: 0.89 },
        mul(G, xform([(bandX0 + bandX1) / 2, EAVE_Y - 0.02, sign * BAND_Z])),
      ),
    );
  };
  if (needGablePos && z1 === 0.5) addGable(1);
  if (needGableNeg && z0 === -0.5) addGable(-1);

  // ── Conduits de cheminée ──
  // Souche à l'aplomb de la hotte : elle part sous le pan (au point le plus
  // bas qu'elle traverse, côté égout) et dépasse le faîtage, comme une vraie
  // souche. Jamais sous le plancher du toit (la pièce du dessous).
  for (const { x, z } of flues) {
    const acrossRidge = Math.min(Math.abs(axis === 'z' ? x : z) + FLUE_W / 2, RUN);
    const bottom = Math.max(EAVE_Y + 0.01, RIDGE_Y - (RISE * acrossRidge) / RUN - 0.04);
    const top = RIDGE_Y + FLUE_RISE;
    const height = +(top - bottom).toFixed(3);
    const C = xform([x, baseY + top - height / 2, z]);
    parts.push(
      // Noyau (mortier) monté en assises de vraies pierres.
      part(boxGeo(FLUE_W, height, FLUE_W), '#a09080', { roughness: 0.93, masonry: true }, C.clone()),
      ...stoneCourseParts(C, FLUE_W, height, FLUE_W, '#b3a391', 0.9, Math.round((x + z) * 1000)),
      part(boxGeo(0.19, 0.04, 0.19), '#7a6a5a', { roughness: 0.91 }, mul(C, xform([0, height / 2 + 0.02, 0]))),
      part(
        cylinderGeo(0.034, 0.042, 0.09, 8),
        '#a05a42',
        { roughness: 0.82 },
        mul(C, xform([0, height / 2 + 0.08, 0])),
      ),
    );
  }

  return parts;
}

// ── Toiture de tour ──────────────────────────────────────────────────────────

/** Débord de l'égout au-delà du mur (échelle du contour). */
const EAVE_OVERHANG = 1.2;
/** Hauteur du coyau (partie évasée, moins pentue) au-dessus de l'égout. */
const FLARE_RISE = 0.08;
/** Nombre de bandes du cône (support des ardoises). */
const SLATE_COURSES = 5;
/** Ardoises : longueur visée d'un rang le long de la pente, largeur visée, épaisseur, relevé du bas, recouvrement, jour. */
const SLATE_ROW = 0.105;
const SLATE_W = 0.105;
const SLATE_T = 0.014;
const SLATE_LIFT = 0.011;
const SLATE_LAP = 0.03;
const SLATE_GAP = 0.005;
/** En deçà de cette échelle du contour, la pointe reste nue (couverte par l'épi) : les ardoises s'y chevaucheraient. */
const SLATE_MIN_SCALE = 0.1;

/**
 * Toiture de tour "en poivrière" façon Carcassonne : corniche de pierre,
 * égout débordant et évasé (coyau), cône d'ardoise raide qui suit le contour
 * de la tour (carré aux coins arrondis → pyramide aux arêtes arrondies,
 * rond → cône), épi métallique au sommet.
 */
function towerRoofParts({ radii, settings }: CellContext): Part[] {
  const { towerR, spireH, spireColor, wallBaseColor } = settings;
  const BASE_Y = -0.5; // pied de la toiture = haut du mur du dessous
  // Les radii sont calculés pour une cellule de demi-côté 0.5.
  const towerRadii = scaleCornerRadii(radii, towerR / 0.5);

  const { slateLight, slateUnder } = shades(spireColor, { slateLight: 0.08, slateUnder: -0.35 });
  const corniceColor = varyColorBrightness(wallBaseColor, -0.14);
  const slate = { roughness: 0.8 };

  const parts: Part[] = [];

  // Corniche de pierre qui reçoit l'égout.
  const corniceScale = 1.06;
  parts.push(
    part(
      shapedBoxGeo(
        towerR * 2 * corniceScale,
        0.05,
        towerR * 2 * corniceScale,
        scaleCornerRadii(towerRadii, corniceScale),
      ),
      corniceColor,
      { roughness: 0.9 },
      xform([0, BASE_Y + 0.025, 0]),
    ),
  );

  // Profil de la toiture : anneaux (hauteur, échelle du contour) du bas vers la pointe.
  const eaveY = BASE_Y + 0.05;
  const flareTopY = eaveY + FLARE_RISE;
  const apexY = BASE_Y + spireH;
  const rings: Array<[number, number]> = [
    [eaveY, EAVE_OVERHANG],
    [flareTopY, 1],
  ];
  for (let i = 1; i <= SLATE_COURSES; i += 1) {
    const t = i / SLATE_COURSES;
    rings.push([flareTopY + (apexY - flareTopY) * t, 1 - t]);
  }

  for (let i = 0; i < rings.length - 1; i += 1) {
    const [y0, s0] = rings[i];
    const [y1, s1] = rings[i + 1];
    // Voligeage sombre : il ne se voit qu'entre les ardoises, et à la pointe.
    // Détail fin avec elles ; au loin, une bande à la couleur des ardoises,
    // juste à l'intérieur, en tient lieu.
    const band = spireBandGeo(towerR, towerRadii, y0, s0, y1, s1);
    parts.push({ ...part(band, slateUnder, { roughness: 0.9 }), lod: 'detail' });
    parts.push(part(band, spireColor, { roughness: 0.9 }, xform([0, 0, 0], [0, 0, 0], [0.996, 1, 0.996])));
  }

  // ── Ardoises ──
  // De vraies ardoises (blocs aux arêtes arrondies, 12 sommets), en rangs
  // qui font le tour du contour de la tour, chacune relevée vers le bas
  // par-dessus le rang du dessous, en quinconce d'un rang à l'autre.
  const contour = getRoundedRectContourPoints(towerR, towerR, towerRadii);
  const perimeter = contour.reduce((sum, [x0, z0], i) => {
    const [x1, z1] = contour[(i + 1) % contour.length];
    return sum + Math.hypot(x1 - x0, z1 - z0);
  }, 0);
  const slateGeo = stoneBlockGeo(STONE_EDGE.left | STONE_EDGE.right | STONE_EDGE.bottom);
  const slateTones = [
    spireColor,
    slateLight,
    varyColorBrightness(spireColor, -0.08),
    varyColorBrightness(spireColor, 0.04),
  ];
  const bottom = new THREE.Vector3();
  const top = new THREE.Vector3();
  const axisX = new THREE.Vector3();
  const axisY = new THREE.Vector3();
  const axisZ = new THREE.Vector3();
  const tilted = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  let rowIndex = 0;
  for (let i = 0; i < rings.length - 1; i += 1) {
    const [bandY0, bandS0] = rings[i];
    const [bandY1, bandS1] = rings[i + 1];
    const slope = Math.hypot(bandY1 - bandY0, (bandS0 - bandS1) * towerR);
    const rows = Math.max(1, Math.round(slope / SLATE_ROW));
    for (let r = 0; r < rows; r += 1, rowIndex += 1) {
      const y0 = bandY0 + ((bandY1 - bandY0) * r) / rows;
      const y1 = bandY0 + ((bandY1 - bandY0) * (r + 1)) / rows;
      const s0 = bandS0 + ((bandS1 - bandS0) * r) / rows;
      const s1 = bandS0 + ((bandS1 - bandS0) * (r + 1)) / rows;
      const mid = (s0 + s1) / 2;
      if (mid < SLATE_MIN_SCALE) continue;
      const count = Math.max(6, Math.round((perimeter * mid) / SLATE_W));
      const width = (perimeter * mid) / count - SLATE_GAP;
      for (let j = 0; j < count; j += 1) {
        const t = (j + (rowIndex % 2 === 0 ? 0 : 0.5)) / count;
        const at = sampleContourPerimeter(contour, t);
        const ahead = sampleContourPerimeter(contour, t + 0.002);
        const behind = sampleContourPerimeter(contour, t - 0.002);
        // Contour dans le plan de la shape (z = −y de la scène, comme shapedBoxGeo).
        bottom.set(at.x * s0, y0, -at.z * s0);
        top.set(at.x * s1, y1, -at.z * s1);
        axisY.subVectors(top, bottom);
        const length = axisY.length() + SLATE_LAP;
        axisY.normalize();
        axisX.set(ahead.x - behind.x, 0, -(ahead.z - behind.z)).normalize();
        axisZ.crossVectors(axisX, axisY).normalize();
        // Normale vers l'extérieur de la tour.
        if (axisZ.x * at.x - axisZ.z * at.z < 0) axisZ.negate();
        // Bas de l'ardoise relevé : rotation autour de son axe x.
        const tilt = Math.asin(Math.min(0.9, SLATE_LIFT / length));
        tilted.copy(axisY).multiplyScalar(Math.cos(tilt)).addScaledVector(axisZ, -Math.sin(tilt));
        axisZ.multiplyScalar(Math.cos(tilt)).addScaledVector(axisY, Math.sin(tilt));
        axisY.copy(tilted);
        axisX.crossVectors(axisY, axisZ);
        basis.makeBasis(axisX, axisY, axisZ);
        const out = SLATE_T / 2 + SLATE_LIFT / 2 + 0.002;
        const centre = bottom.addScaledVector(tilted, length / 2).addScaledVector(axisZ, out);
        parts.push({
          ...part(
            slateGeo,
            slateTones[(rowIndex * 5 + j * 3) % slateTones.length],
            slate,
            mul(xform([centre.x, centre.y, centre.z]), basis, xform([0, 0, 0], [0, 0, 0], [width, length, SLATE_T])),
          ),
          rigidNormals: true,
          lod: 'detail',
        });
      }
    }
  }

  // Dessous de l'avant-toit, pour qu'il ne soit pas creux vu d'en bas.
  parts.push(part(towerSoffitGeo(towerR, towerRadii, eaveY, EAVE_OVERHANG), slateUnder, { roughness: 0.9 }));

  // Épi : tige métallique fine et petite boule.
  const metal = { roughness: 0.4, metalness: 0.6 };
  parts.push(
    part(cylinderGeo(0.012, 0.016, 0.3, 8), '#3b3f45', metal, xform([0, apexY + 0.12, 0])),
    part(sphereGeo(0.03, 10, 8), '#3b3f45', metal, xform([0, apexY + 0.07, 0])),
  );

  return parts;
}

// ── Créneaux (tours crénelées, courtines) ────────────────────────────────────

/** ~1 tour sur 3, choisie de façon déterministe par sa colonne (stable d'un rendu à l'autre). */
function isCrenellatedTower(cell: GridCell): boolean {
  const hash = Math.imul(cell.x, 73856093) ^ Math.imul(cell.z, 19349663);
  return (hash >>> 0) % 3 === 0;
}

/**
 * Tour crénelée sans toit : plate-forme débordante (corniche), parapet
 * continu, puis merlons rectangulaires répartis sur le contour réel de la
 * tour et orientés selon sa tangente.
 */
function crenellatedTowerParts({ cell, lookup, radii, settings }: CellContext): Part[] {
  const { towerR, merlonCount, merlonR, merlonH, wallBaseColor } = settings;
  const { stone, cornice } = stoneColors(wallBaseColor);
  const BASE_Y = -0.5;
  const towerRadii = scaleCornerRadii(radii, towerR / 0.5);
  const rimScale = 1.05;

  const parts: Part[] = [
    // Corniche débordante + parapet plein (le dessus forme la plate-forme).
    part(
      shapedBoxGeo(towerR * 2 * rimScale, 0.06, towerR * 2 * rimScale, scaleCornerRadii(towerRadii, rimScale)),
      cornice,
      { roughness: 0.9 },
      xform([0, BASE_Y + 0.03, 0]),
    ),
    part(
      shapedBoxGeo(towerR * 2, PARAPET_H, towerR * 2, towerRadii),
      stone,
      { roughness: 0.92, masonry: true },
      xform([0, BASE_Y + 0.06 + PARAPET_H / 2, 0]),
    ),
    // Parement du parapet : le même appareil que le mur de la tour, sur son contour.
    ...masonryParts(
      { cell, lookup, radii: towerRadii },
      (['front', 'back', 'left', 'right'] as const).map((face) => ({
        face,
        extent: towerR,
        yRange: [BASE_Y + 0.06, BASE_Y + 0.06 + PARAPET_H] as [number, number],
      })),
      stone,
      settings.windowStoneRoughness,
    ),
  ];

  // Merlons sur le contour, en retrait de leur demi-profondeur. Le contour
  // est échantillonné dans le plan de la shape (z = −y, comme shapedBoxGeo).
  const inset = towerR - MERLON_DEPTH / 2;
  const contour = getRoundedRectContourPoints(inset, inset, scaleCornerRadii(towerRadii, inset / towerR));
  const merlonGeo = boxGeo(merlonR * MERLON_WIDTH_FACTOR, merlonH, MERLON_DEPTH);
  const merlonY = BASE_Y + 0.06 + PARAPET_H + merlonH / 2;

  // Répartition symétrique : autant de merlons par côté, centrés sur le
  // milieu des côtés. Répartis depuis un point quelconque du contour, ils
  // tombaient sur les coins arrondis, tournés à 45° (effet de chevrons), et
  // inégalement d'un côté à l'autre. `merlonCount` est arrondi au multiple de 4.
  const perSide = Math.max(1, Math.round(merlonCount / 4));
  const total = perSide * 4;
  // Le contour commence juste après le milieu du côté gauche (-X) et s'y
  // referme par son dernier segment, rectiligne : ce milieu sert d'origine.
  const perimeter = contour.reduce((sum, [x0, y0], i) => {
    const [x1, y1] = contour[(i + 1) % contour.length];
    return sum + Math.hypot(x1 - x0, y1 - y0);
  }, 0);
  const [lastX, lastY] = contour[contour.length - 1];
  const [firstX, firstY] = contour[0];
  const sideMidpoint = 1 - Math.hypot(firstX - lastX, firstY - lastY) / 2 / perimeter;

  for (let i = 0; i < total; i += 1) {
    const t = sideMidpoint + (i + 0.5) / total;
    const { x, z } = sampleContourPerimeter(contour, t);
    const ahead = sampleContourPerimeter(contour, t + 0.002);
    const behind = sampleContourPerimeter(contour, t - 0.002);
    // Tangente en coordonnées scène (z = −y de la shape).
    const tx = ahead.x - behind.x;
    const tz = -(ahead.z - behind.z);
    const merlonMatrix = xform([x, merlonY, -z], [0, Math.atan2(-tz, tx), 0]);
    parts.push(
      part(merlonGeo, stone, { roughness: 0.92, masonry: true }, merlonMatrix),
      ...stoneCourseParts(merlonMatrix, merlonR * MERLON_WIDTH_FACTOR, merlonH, MERLON_DEPTH, stone, 0.9, i * 7 + 3),
    );
  }

  return parts;
}

/**
 * Sommet de courtine : dalle du chemin de ronde (débordant en corniche des
 * deux côtés), parapets continus sur les deux faces, et deux merlons par
 * case, percés d'une archère. Le rythme (merlons à ±0.25) se raccorde d'une
 * case à l'autre. Conçu le long de X, tourné de 90° si le mur court selon Z.
 */
function rampartParts({ cell, lookup, settings }: CellContext): Part[] {
  const alongX =
    hasOccupiedCell(lookup, cell.x - 1, cell.y, cell.z) || hasOccupiedCell(lookup, cell.x + 1, cell.y, cell.z);
  const G = xform([0, 0, 0], [0, alongX ? 0 : Math.PI / 2, 0]);

  return crenellatedWalkwayParts(G, -0.5, settings);
}
