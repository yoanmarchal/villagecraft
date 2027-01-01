/**
 * Commandes tactiles de la promenade : un joystick sous un pouce, le regard
 * sous l'autre (WalkTouchControls). Un objet module plutôt qu'un store, comme
 * walkerPresence : écrit à chaque mouvement du doigt, lu à chaque frame par
 * WalkControls, il ne doit déclencher aucun rendu React.
 */

import type { WalkInput } from './walker';

export const walkTouch = {
  /** Écart du pouce au centre du joystick, en rayons du joystick (y vers le bas de l'écran). */
  stick: { x: 0, y: 0 },
  /** Glissement du regard pas encore appliqué (pixels CSS). */
  turn: { x: 0, y: 0 },
  /** Saut demandé, consommé par la frame suivante : un toucher peut être plus court qu'une image. */
  jump: false,
};

export function resetWalkTouch(): void {
  walkTouch.stick = { x: 0, y: 0 };
  walkTouch.turn = { x: 0, y: 0 };
  walkTouch.jump = false;
}

/** En deçà (en rayons), le pouce est posé, il ne pousse pas. */
const DEAD_ZONE = 0.15;
/** Au-delà, hors du cercle, on court. */
export const RUN_REACH = 1.45;

export const isRunning = ({ x, y }: { x: number; y: number }) => Math.hypot(x, y) > RUN_REACH;

/** Entrée du promeneur d'après le joystick : l'allure suit l'écart, jusqu'au pas normal au bord du cercle. */
export function inputFromStick(stick: { x: number; y: number }, yaw: number, jump: boolean): WalkInput {
  const reach = Math.hypot(stick.x, stick.y);
  const pace = Math.min(1, Math.max(0, (reach - DEAD_ZONE) / (1 - DEAD_ZONE)));
  const scale = pace > 0 ? pace / reach : 0;
  return {
    forward: scale ? -stick.y * scale : 0,
    strafe: scale ? stick.x * scale : 0,
    yaw,
    run: isRunning(stick),
    jump,
  };
}
