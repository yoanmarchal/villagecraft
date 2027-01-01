/**
 * Mur avec fenêtre / porte / meurtrière — ex-WallWithWindowCell.
 *
 * Le cadre de fenêtre "creusé" n'utilise plus de CSG runtime : c'est une
 * extrusion de shape percée d'un trou (frameWithHoleGeo), visuellement
 * équivalente et bien moins coûteuse.
 */

import { FACE_ROTATION_Y, getFaceCorners, type CellFace } from '../../utils/cellUtils';
import { varyColorBrightness, shades } from '../../colorPalettes';
import { boxesGeo, boxGeo, frameWithHoleGeo, roundedBoxGeo, torusArcGeo, type BoxSpec } from '../geometry/primitives';
import { OPENING_SIZES, WALL_T, type OpeningKind, type OpeningSpec } from '../geometry/shells';
import { ashlarStoneGeo, STONE_EDGE } from '../geometry/stones';
import { asDetail, asInterior, mul, part, xform, type DoorHinge, type MaterialSpec, type Part } from '../parts';
import { shellParts } from './shellParts';
import { quoinHoles } from './decorations';
import { openingKindsOf } from './openings';
import { masonryFacesOf, masonryParts, type MasonryHole } from './masonryParts';
import type { CellContext } from './context';
import { DOOR_FRAME_W, DOOR_PANEL_T, doorHingeSide, doorSteps, openingScale, REVEAL_Z, type DoorStep } from './doors';
import { faceFramePoint } from './stairPlan';

/** Chêne des portes, et fer forgé de leurs ferrures. */
const DOOR_WOOD_COLOR = '#6b4a2f';
const DOOR_PLANKS = 5;
const IRON_COLOR = '#2a2a2e';
const IRON_MATERIAL = { metalness: 0.6, roughness: 0.5 };
const WOOD_MATERIAL = { roughness: 1 };
/** Fenêtres : largeur du cadre des vantaux (~4 cm) et des petits-bois (~2,5 cm). */
const SASH_W = 0.013;
const GLAZING_BAR = 0.0075;

/** Pierre de taille d'une fenêtre, en repère de face : largeur (× échelle de l'ouverture), hauteurs, saillie. */
interface DressedStone {
  width: number;
  y0: number;
  y1: number;
  proud: number;
}
const SILL: DressedStone = { width: 0.6, y0: -0.284, y1: -0.25, proud: 0.05 };
const LINTEL: DressedStone = { width: 0.6, y0: 0.25, y1: 0.322, proud: 0.03 };
/** Encastrement des pierres de taille dans le mur. */
const DRESSED_EMBED = 0.02;

/**
 * Volet ouvert, rabattu contre le mur (repère de face) : il tient entre le
 * cadre et le bord de la case, d'où sa largeur (volet plié en deux), et passe
 * devant les chaînages d'angle (saillie 0,034).
 */
const SHUTTER = { width: 0.162, height: 0.45, near: 0.305, z: 0.543, planks: 3 };
function shutterWoodwork(): Part['geo'] {
  const { width, height, planks } = SHUTTER;
  const plankW = width / planks;
  return boxesGeo([
    ...Array.from({ length: planks }, (_, i): BoxSpec => [
      (i - (planks - 1) / 2) * plankW,
      0,
      0.006,
      plankW - 0.004,
      height - 0.004,
      // Planches d'épaisseurs un peu inégales : le jour les distingue.
      0.007 + (i % 2) * 0.002,
    ]),
    ...[-0.3, 0.3].map((dy): BoxSpec => [0, dy * height, 0.013, width - 0.01, 0.028, 0.008]),
  ]);
}
/** Au-delà de ce rayon, le mur s'arrondit derrière le volet : pas de volets. */
const SHUTTER_MAX_RADIUS = 0.12;

/** Dalle d'une marche de perron (~7 cm), et son débord sur le massif. */
const STEP_SLAB = 0.02;
const STEP_NOSING = 0.007;

/** Pierre à arête arrondie, étirée aux cotes `size` ; sa face avant regarde +z de `matrix`. */
function stonePart(size: [number, number, number], color: string, mat: MaterialSpec, matrix: Part['matrix']): Part {
  return {
    ...part(ashlarStoneGeo(ALL_EDGES, ...size), color, mat, mul(matrix, xform([0, 0, 0], [0, 0, 0], size))),
    rigidNormals: true,
  };
}
const ALL_EDGES = STONE_EDGE.left | STONE_EDGE.right | STONE_EDGE.top | STONE_EDGE.bottom;

/** Rideaux : lin, garance, pastel, vert, ocre. */
const CURTAINS = ['#cfc5b0', '#6f514b', '#6d7073', '#717363', '#a58a5a'];
const CLOTH_MATERIAL = { roughness: 1 };

/** Opacité des vitres : assez faible pour voir l'intérieur depuis la rue, de jour comme de nuit. */
export const WINDOW_GLASS_OPACITY = 0.3;

export function wallWindowCellParts(ctx: CellContext): Part[] {
  const { cell, radii, settings } = ctx;
  const { windowStoneRoughness, shutterColor } = settings;

  const baseColor = settings.wallBaseColor;
  // Détail des façades : matériau du parement, pour rejoindre son groupe (sinon un mesh de plus par chunk).
  const detailMaterial: MaterialSpec = { roughness: windowStoneRoughness };
  // Verre clair, à peine teinté : l'intérieur (et demain son mobilier) doit
  // se voir depuis la rue. Le soir, la lumière vient de la pièce elle-même
  // (growMaterial.ts) ; la vitre n'ajoute qu'un voile chaud.
  const windowGlassColor = '#c4dbe6';
  const { windowFrameColor } = shades(baseColor, { windowFrameColor: -0.15 });
  const doorFrameColor = windowFrameColor; // même teinte que le cadre de fenêtre
  // Menuiseries en chêne sombre : petits-bois des fenêtres et vantaux des portes.
  const separatorColor = '#4a3626';
  // Teinte du vantail propre à chaque maison (hash des coordonnées, jamais Math.random).
  const doorWood = varyColorBrightness(DOOR_WOOD_COLOR, (((cell.x * 7 + cell.z * 13) % 5) - 2) * 0.03);

  // Radius moyen du bloc, réutilisé par tous les éléments
  const avgRadius = (radii.backLeft + radii.backRight + radii.frontLeft + radii.frontRight) / 4;
  const windowRadius = Math.min(0.025, avgRadius * 0.9);
  const glassRadius = Math.min(0.02, avgRadius * 0.8);

  // ── Ouverture de chaque face exposée : porte, meurtrière ou fenêtre ──────
  // (le mur d'une cheminée, `ctx.fireplaceFace`, reste plein). Rétrécie
  // entre les coins arrondis (openingScale, doors.ts).
  const openings: OpeningSpec[] = [...openingKindsOf(ctx, ctx.fireplaceFace)].map(([face, kind]) => ({
    face,
    kind,
    scale: openingScale(radii, face, kind),
  }));

  // Coque creuse percée de ses ouvertures : fenêtres, porte et meurtrières
  // traversent réellement le mur ; vitres et vantaux se logent dans l'épaisseur.
  const parts: Part[] = shellParts(ctx, baseColor, openings);
  /** Profondeur (z local de face) du milieu de l'épaisseur du mur. */
  const revealZ = REVEAL_Z;

  // ── Parement de pierre ─────────────────────────────────────────────────
  // De vraies pierres en saillie (masonryParts.ts), découpées au ras des
  // cadres : fenêtre, porte et son seuil, meurtrière.
  const openingHoles = (kind: OpeningKind, scale: number): MasonryHole[] => {
    // Appui et linteau ont la largeur du cadre : une seule découpe (trois ralentissaient le clic).
    if (kind === 'window') return [{ t0: -0.3 * scale, t1: 0.3 * scale, y0: SILL.y0, y1: LINTEL.y1 }];
    if (kind === 'slit') return [{ t0: -0.07 * scale, t1: 0.07 * scale, y0: -0.2, y1: 0.2 }];
    const door = OPENING_SIZES.door;
    return [
      { t0: (-DOOR_FRAME_W / 2) * scale, t1: (DOOR_FRAME_W / 2) * scale, y0: -0.5, y1: door.y + (door.h + 0.08) / 2 },
      { t0: (-DOOR_FRAME_W / 2 - 0.01) * scale, t1: (DOOR_FRAME_W / 2 + 0.01) * scale, y0: -0.5, y1: -0.47 },
    ];
  };
  parts.push(
    ...masonryParts(
      ctx,
      masonryFacesOf(ctx.lookup, cell).map((face) => {
        const opening = openings.find((o) => o.face === face);
        // Taillé aussi autour des chaînages d'angle (decorations.ts).
        return {
          face,
          holes: [...(opening ? openingHoles(opening.kind, opening.scale) : []), ...quoinHoles(ctx, face)],
        };
      }),
      baseColor,
      windowStoneRoughness,
    ),
  );

  // ── Rideaux ────────────────────────────────────────────────────────────
  // Côté pièce, tirés de part et d'autre de la fenêtre, sous une tringle :
  // le premier pli mord de 4 cm sur le jour (sans lui, le mur les cache
  // entièrement depuis la rue), le reste de la baie reste dégagé. Deux plis
  // par pan ; une teinte par maison. Éclairés par la pièce (`room`).
  const curtainColor = CURTAINS[Math.abs(cell.x * 3 + cell.z * 5 + cell.y) % CURTAINS.length];
  const curtainParts = (faceRot: ReturnType<typeof xform>, scale: number): Part[] => {
    const win = OPENING_SIZES.window;
    const edge = (win.w * scale) / 2;
    const z = 0.5 - WALL_T - 0.008;
    const dropH = win.h + 0.05;
    const dropY = win.y + 0.015;
    const out: Part[] = [
      part(
        boxGeo(edge * 2 + 0.12, 0.01, 0.01),
        IRON_COLOR,
        IRON_MATERIAL,
        mul(faceRot, xform([0, win.y + win.h / 2 + 0.035, z])),
      ),
    ];
    for (const side of [-1, 1]) {
      out.push(
        part(
          boxGeo(0.045, dropH, 0.01),
          curtainColor,
          CLOTH_MATERIAL,
          mul(faceRot, xform([side * (edge - 0.018), dropY, z])),
        ),
        part(
          boxGeo(0.04, dropH, 0.006),
          varyColorBrightness(curtainColor, -0.12),
          CLOTH_MATERIAL,
          mul(faceRot, xform([side * (edge + 0.024), dropY, z + 0.002])),
        ),
      );
    }
    return asInterior('room', out);
  };

  // ── Fenêtre ────────────────────────────────────────────────────────────
  const hasShutters = (face: CellFace) => Math.max(...getFaceCorners(face, radii, 'numeric')) <= SHUTTER_MAX_RADIUS;

  const shutterParts = (faceRot: ReturnType<typeof xform>, scale: number, color: string): Part[] => {
    const { width, height, near, z } = SHUTTER;
    return [-1, 1].flatMap((side) => {
      const center = side * (near * scale + width / 2);
      // Une matrice par part : la fusion les place dans le monde en les modifiant.
      const place = () => mul(faceRot, xform([center, 0, z]));
      return [
        // Fond : il se voit dans les joints, et seul de loin.
        part(boxGeo(width, height, 0.01), varyColorBrightness(color, -0.08), WOOD_MATERIAL, place()),
        // Planches et leurs deux barres.
        ...asDetail([part(shutterWoodwork(), color, detailMaterial, place())]),
      ];
    });
  };

  const windowParts = (face: CellFace, scale: number): Part[] => {
    const faceRot = xform([0, 0, 0], [0, FACE_ROTATION_Y[face], 0]);
    const win = OPENING_SIZES.window;
    const halfW = (win.w * scale) / 2;
    const dressed = ({ width, y0, y1, proud }: DressedStone, color: string) =>
      stonePart(
        [width * scale, y1 - y0, proud + DRESSED_EMBED],
        color,
        detailMaterial,
        mul(faceRot, xform([0, (y0 + y1) / 2, 0.5 + (proud - DRESSED_EMBED) / 2])),
      );
    return [
      ...(ctx.hollow ? curtainParts(faceRot, scale) : []),
      // Cadre percé sur la face extérieure, son jour aligné sur l'ouverture de la coque
      part(
        frameWithHoleGeo(0.6 * scale, 0.5, windowRadius, 0.54 * scale, 0.44, glassRadius, 0.02),
        windowFrameColor,
        { roughness: 0.85 },
        mul(faceRot, xform([0, 0, 0.5])),
      ),
      // Vitre transparente, en retrait dans l'épaisseur du mur (tableau visible) ; le cadre des vantaux cache ses bords
      part(
        boxGeo(0.54 * scale, 0.44, 0.02),
        windowGlassColor,
        { roughness: 0.1, metalness: 0, transparent: true, opacity: WINDOW_GLASS_OPACITY, glow: true },
        mul(faceRot, xform([0, 0, revealZ])),
      ),
      // Montant central : la rencontre des deux vantaux.
      part(boxGeo(0.026, win.h, 0.024), separatorColor, WOOD_MATERIAL, mul(faceRot, xform([0, 0, revealZ + 0.016]))),
      ...asDetail([
        // Cadre des vantaux contre le tableau, et petits-bois : deux carreaux de large et trois de haut par vantail.
        part(
          boxesGeo(
            [-1, 1].flatMap((side): BoxSpec[] => [
              [side * (halfW - SASH_W / 2), 0, 0, SASH_W, win.h, 0.019],
              [0, side * (win.h / 2 - SASH_W / 2), 0, win.w * scale, SASH_W, 0.018],
              [(side * halfW) / 2, 0, 0, GLAZING_BAR, win.h, 0.012],
              [0, (side * win.h) / 6, 0, win.w * scale, GLAZING_BAR, 0.011],
            ]),
          ),
          separatorColor,
          detailMaterial,
          mul(faceRot, xform([0, 0, revealZ + 0.015])),
        ),
        // Appui débordant et linteau d'une seule pierre.
        dressed(SILL, windowFrameColor),
        dressed(LINTEL, varyColorBrightness(baseColor, -0.08)),
      ]),
      ...(shutterColor && hasShutters(face) ? shutterParts(faceRot, scale, shutterColor) : []),
    ];
  };

  // ── Marche du perron ───────────────────────────────────────────────────
  // Deux dalles au nez arrondi et légèrement débordant sur un massif
  // maçonné ; le dessus reste exactement celui de `doorSteps` (collisions).
  const doorStepParts = (faceRot: ReturnType<typeof xform>, step: DoorStep, k: number): Part[] => {
    const { top, height, near, run, width } = step;
    const seed = k * 3 + cell.x * 5 + cell.z * 7;
    const tone = (i: number, base: number) => varyColorBrightness(baseColor, base + ((seed + i * 5) % 4) * 0.03);
    const parts: Part[] = [
      // Massif : fond de mortier, seul visible de loin.
      part(
        boxGeo(width, +(height - 0.004).toFixed(3), run),
        varyColorBrightness(baseColor, -0.22),
        { roughness: 0.94 },
        mul(faceRot, xform([0, top - 0.004 - height / 2, near + run / 2])),
      ),
    ];
    const stones: Part[] = [];
    // Dalles, joint décalé d'une marche à l'autre ; face avant du bloc tournée vers le haut.
    const outer = width + 2 * STEP_NOSING;
    const joint = outer * (k % 2 ? 0.42 : 0.6);
    for (const [i, x0, x1] of [
      [0, 0, joint],
      [1, joint, outer],
    ]) {
      stones.push(
        stonePart(
          [x1 - x0 - 0.003, run + STEP_NOSING, STEP_SLAB],
          tone(i, -0.14),
          detailMaterial,
          mul(
            faceRot,
            xform([(x0 + x1 - outer) / 2, top - STEP_SLAB / 2, near + (run + STEP_NOSING) / 2], [-Math.PI / 2, 0, 0]),
          ),
        ),
      );
    }
    // Pierres du massif sous les dalles : devant, puis sur les deux côtés jusqu'au sol.
    const courses = Math.max(1, Math.round((height - STEP_SLAB) / 0.075));
    const courseH = (height - STEP_SLAB) / courses;
    for (let row = 0; row < courses; row += 1) {
      const y = top - STEP_SLAB - (row + 0.5) * courseH;
      const cut = width * ((row + k) % 2 ? 0.36 : 0.62);
      for (const [i, x0, x1] of [
        [2, 0, cut],
        [3, cut, width],
      ]) {
        stones.push(
          stonePart(
            [x1 - x0 - 0.003, courseH - 0.003, 0.012],
            tone(i + row, -0.2),
            detailMaterial,
            mul(faceRot, xform([(x0 + x1 - width) / 2, y, near + run])),
          ),
        );
      }
      for (const side of [-1, 1]) {
        stones.push(
          stonePart(
            [run - 0.003, courseH - 0.003, 0.012],
            tone(row + side + 6, -0.2),
            detailMaterial,
            mul(faceRot, xform([(side * width) / 2, y, near + run / 2], [0, (side * Math.PI) / 2, 0])),
          ),
        );
      }
    }
    return [...parts, ...asDetail(stones)];
  };

  // ── Porte ──────────────────────────────────────────────────────────────
  // Le vantail et ses ferrures sont des pièces mobiles (`door`) : rendus à
  // part, la page les ouvre quand le promeneur approche (doors.ts). Le côté
  // des gonds (`hinge`, −1 / +1 en latéral) les retourne en miroir.
  const doorParts = (face: CellFace, scale: number): Part[] => {
    const rotation = FACE_ROTATION_Y[face];
    const doorFrameRadius = Math.min(0.015, avgRadius * 0.8);
    const doorPanelRadius = Math.min(0.012, avgRadius * 0.7);
    const thresholdRadius = Math.min(0.01, avgRadius * 0.6);
    const faceRot = xform([0, 0, 0], [0, rotation, 0]);
    const door = OPENING_SIZES.door;
    const panelZ = revealZ;
    const hinge = doorHingeSide(ctx, face, scale);
    const [hx, hz] = faceFramePoint(face, (hinge * door.w * scale) / 2, panelZ - DOOR_PANEL_T / 2);
    const [cx, cz] = faceFramePoint(face, 0, panelZ);
    const swing: DoorHinge = { hinge: [hx, 0, hz], center: [cx, door.y, cz], sign: hinge === -1 ? 1 : -1 };
    const moving: Part[] = [
      // Vantail logé dans l'épaisseur du mur : un fond sombre (il se voit dans
      // les joints) et des planches verticales, de teintes légèrement inégales.
      part(
        boxGeo(door.w * scale, door.h, DOOR_PANEL_T),
        varyColorBrightness(doorWood, -0.12),
        { roughness: 0.9 },
        mul(faceRot, xform([0, door.y, panelZ])),
      ),
      ...Array.from({ length: DOOR_PLANKS }, (_, i) => {
        const plankW = (door.w * scale) / DOOR_PLANKS;
        return part(
          boxGeo(plankW - 0.008, door.h - 0.01, 0.014),
          varyColorBrightness(doorWood, ((i * 3 + cell.x + cell.z) % 3) * 0.035 - 0.035),
          { roughness: 0.9 },
          mul(faceRot, xform([(i - (DOOR_PLANKS - 1) / 2) * plankW, door.y, panelZ + 0.02])),
        );
      }),
      // Pentures en fer forgé, côté gonds, et anneau de tirage de l'autre.
      ...[-0.31 * door.h, 0.31 * door.h].map((dy) =>
        part(
          boxGeo(door.w * scale * 0.78, 0.032, 0.008),
          IRON_COLOR,
          IRON_MATERIAL,
          mul(faceRot, xform([hinge * door.w * scale * 0.09, door.y + dy, panelZ + 0.03])),
        ),
      ),
      part(
        torusArcGeo(0.022, 0.005, 5, 10, Math.PI * 2),
        IRON_COLOR,
        IRON_MATERIAL,
        mul(faceRot, xform([-hinge * door.w * 0.325 * scale, door.y - 0.03, panelZ + 0.034])),
      ),
    ];
    for (const p of moving) p.door = swing;
    return [
      // Chambranle percé : entoure l'ouverture sans la boucher
      part(
        frameWithHoleGeo(
          DOOR_FRAME_W * scale,
          door.h + 0.08,
          doorFrameRadius,
          door.w * scale,
          door.h,
          doorPanelRadius,
          0.03,
        ),
        doorFrameColor,
        { roughness: 0.88 },
        mul(faceRot, xform([0, door.y, 0.502])),
      ),
      ...moving,
      part(
        roundedBoxGeo((DOOR_FRAME_W + 0.02) * scale, 0.04, 0.03, thresholdRadius, 4),
        varyColorBrightness(baseColor, -0.18),
        { roughness: 0.94 },
        mul(faceRot, xform([0, -0.49, 0.501])),
      ),
      // Perron : marches de pierre jusqu'au terrain, s'il est plus bas que le seuil.
      ...doorSteps(ctx, face, scale).flatMap((step, k) => doorStepParts(faceRot, step, k)),
    ];
  };

  // ── Meurtrière (tours) ─────────────────────────────────────────────────
  const arrowSlitParts = (rotation: number, scale: number): Part[] => {
    const arrowSlitRadius = Math.min(0.02, avgRadius * 0.9);
    const arrowSlitInnerRadius = Math.min(0.015, avgRadius * 0.7);
    const faceRot = xform([0, 0, 0], [0, rotation, 0]);
    const slit = OPENING_SIZES.slit;
    return [
      // Encadrement percé de la fente
      part(
        frameWithHoleGeo(0.14 * scale, 0.4, arrowSlitRadius, slit.w * scale, slit.h, arrowSlitInnerRadius, 0.02),
        '#3a2a1a',
        { roughness: 0.95 },
        mul(faceRot, xform([0, 0, 0.505])),
      ),
      // Fond lumineux au revers du mur : la fente traverse toute l'épaisseur
      part(
        roundedBoxGeo(slit.w * scale, slit.h, 0.02, arrowSlitInnerRadius, 4),
        '#0a0a0a',
        { roughness: 0.98, glow: true },
        mul(faceRot, xform([0, 0, 0.5 - WALL_T + 0.012])),
      ),
    ];
  };

  // ── Rendu par face exposée ─────────────────────────────────────────────
  for (const { face, kind, scale } of openings) {
    const rot = FACE_ROTATION_Y[face];
    if (kind === 'door') parts.push(...doorParts(face, scale));
    else if (kind === 'slit') parts.push(...arrowSlitParts(rot, scale));
    else parts.push(...windowParts(face, scale));
  }

  return parts;
}
