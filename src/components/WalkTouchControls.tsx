/**
 * Promenade au doigt (écrans sans souris, où le pointer lock n'existe pas) :
 * un voile transparent sur la vue. Le pouce posé à gauche fait naître un
 * joystick sous lui, tout autre doigt tourne le regard ; un bouton saute, un
 * autre ramène à l'orbite. Les gestes passent par walkTouch, pas par React.
 */

import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { invalidate } from '@react-three/fiber';
import { useUiStore } from '../store/uiStore';
import { isRunning, resetWalkTouch, walkTouch } from '../walk/walkTouch';
import { CloseIcon, JumpIcon } from './icons';

/** Rayon du joystick (pixels CSS), le même que `.walk-stick` dans styles.css. */
const STICK_RADIUS = 52;
/** Part de la largeur, à gauche, où un doigt prend le joystick. */
const STICK_SIDE = 0.45;

export function WalkTouchControls() {
  const stickRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  /** Doigt du joystick et centre de celui-ci ; doigt du regard et sa dernière position. */
  const stick = useRef<{ id: number; x: number; y: number } | null>(null);
  const look = useRef<{ id: number; x: number; y: number } | null>(null);
  const [hinted, setHinted] = useState(true);

  useEffect(() => {
    resetWalkTouch();
    return resetWalkTouch;
  }, []);

  const moveKnob = (x: number, y: number) => {
    walkTouch.stick = { x, y };
    const reach = Math.max(1, Math.hypot(x, y));
    const shift = STICK_RADIUS / reach;
    if (knobRef.current) knobRef.current.style.transform = `translate(${x * shift}px, ${y * shift}px)`;
    stickRef.current?.classList.toggle('walk-stick--run', isRunning(walkTouch.stick));
    invalidate();
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    const { pointerId: id, clientX: x, clientY: y } = event;
    const base = stickRef.current;
    if (!stick.current && base && x < event.currentTarget.clientWidth * STICK_SIDE) {
      stick.current = { id, x, y };
      base.style.left = `${x}px`;
      base.style.top = `${y}px`;
      base.classList.add('walk-stick--held');
      moveKnob(0, 0);
    } else if (!look.current) {
      look.current = { id, x, y };
    } else return;
    event.currentTarget.setPointerCapture(id);
  };

  const onPointerMove = ({ pointerId, clientX: x, clientY: y }: PointerEvent) => {
    if (pointerId === stick.current?.id) {
      moveKnob((x - stick.current.x) / STICK_RADIUS, (y - stick.current.y) / STICK_RADIUS);
      if (hinted) setHinted(false);
    } else if (pointerId === look.current?.id) {
      walkTouch.turn.x += x - look.current.x;
      walkTouch.turn.y += y - look.current.y;
      look.current = { id: pointerId, x, y };
      invalidate();
    }
  };

  // Aussi appelé quand le système reprend le doigt (appel, geste du navigateur) : on s'arrête.
  const onPointerEnd = ({ pointerId }: PointerEvent) => {
    if (pointerId === look.current?.id) look.current = null;
    if (pointerId !== stick.current?.id) return;
    stick.current = null;
    const base = stickRef.current;
    base?.classList.remove('walk-stick--held');
    base?.style.removeProperty('left');
    base?.style.removeProperty('top');
    moveKnob(0, 0);
  };

  return (
    <section className="walk-touch" aria-label="Walk mode">
      <div
        className="walk-touch__pad"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerEnd}
        onPointerCancel={onPointerEnd}
        onLostPointerCapture={onPointerEnd}
        onContextMenu={(event) => event.preventDefault()}
      />
      <div ref={stickRef} className="walk-stick" aria-hidden="true">
        <div ref={knobRef} className="walk-stick__knob" />
      </div>
      <div className="walk-crosshair" aria-hidden="true" />
      {hinted && <p className="walk-touch__hint">Left thumb: walk, push further to run. Right thumb: look around.</p>}
      <button
        type="button"
        className="walk-touch__button walk-touch__button--exit"
        aria-label="Back to the orbit view"
        onClick={() => useUiStore.getState().setViewMode('orbit')}
      >
        <CloseIcon />
      </button>
      <button
        type="button"
        className="walk-touch__button walk-touch__button--jump"
        aria-label="Jump"
        // Au contact, pas au relâcher : un saut en retard se sent. `click` sans pointeur : lecteurs d'écran.
        onPointerDown={() => {
          walkTouch.jump = true;
          invalidate();
        }}
        onClick={(event) => {
          if (event.detail !== 0) return;
          walkTouch.jump = true;
          invalidate();
        }}
        onContextMenu={(event) => event.preventDefault()}
      >
        <JumpIcon />
      </button>
    </section>
  );
}
