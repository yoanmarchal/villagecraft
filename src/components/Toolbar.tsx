/**
 * Barre d'outils principale (bas de l'écran) : outil actif, historique,
 * génération, ambiance, partage et capture. Les réglages fins restent dans
 * le panneau Tweakpane (Ctrl+O).
 */

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { AMBIENCE_PRESETS, matchAmbience, type AmbienceSettings } from '../config/ambiencePresets';
import { GRID_SIZE_MAX, GRID_SIZE_MIN } from '../config/gridConfig';
import { useControlStore, type ControlState } from '../store/controlStore';
import { useGridControllerStore } from '../store/gridControllerStore';
import { copyShareLink } from '../store/shareLink';
import { villageOf } from '../store/villageStorage';
import { TOWN_RINGS_MAX } from '../town';
import { useUiStore } from '../store/uiStore';
import {
  BuildIcon,
  CameraIcon,
  ClearIcon,
  DemolishIcon,
  GenerateIcon,
  GridSizeIcon,
  HelpIcon,
  LowerIcon,
  MotionIcon,
  PaintIcon,
  RaiseIcon,
  RedoIcon,
  RiverIcon,
  RoundTownIcon,
  ShareIcon,
  UndoIcon,
  WalkIcon,
} from './icons';
import { isTouchOnly } from '../utils/device';

const selectAmbience = (state: ControlState): AmbienceSettings => ({
  ambientIntensity: state.ambientIntensity,
  ambientColor: state.ambientColor,
  directionalIntensity: state.directionalIntensity,
  directionalColor: state.directionalColor,
  directionalPosition: state.directionalPosition,
  windowGlow: state.windowGlow,
  skyTopColor: state.skyTopColor,
  skyHorizonColor: state.skyHorizonColor,
  fogColor: state.fogColor,
  fogNear: state.fogNear,
  fogFar: state.fogFar,
});

/** La pastille reprend le dégradé du ciel de l'ambiance. */
const swatchStyle = ({ skyTopColor, skyHorizonColor }: AmbienceSettings) => ({
  background: `linear-gradient(${skyTopColor}, ${skyHorizonColor})`,
});

interface ToolButtonProps {
  /** Nom court, affiché sous l'icône. */
  text: string;
  /** Nom complet (infobulle, lecteurs d'écran) : contient `text`. */
  label: string;
  onClick: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}

function ToolButton({ text, label, onClick, disabled, pressed, children }: ToolButtonProps) {
  return (
    <button
      type="button"
      className="tool-button"
      title={label}
      aria-label={label}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
      <span className="tool-button__text">{text}</span>
    </button>
  );
}

/** Menu ou réglage ouvert par un bouton de la barre : fermé au clic extérieur et par Échap (le focus revient au bouton). */
function usePopover() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return { open, setOpen, rootRef, buttonRef };
}

/** Forme de la ville (carrée ou ronde), et sa taille. */
function TownPicker() {
  const { open, setOpen, rootRef, buttonRef } = usePopover();
  const gridSize = useControlStore((state) => state.gridSize);
  const townRings = useControlStore((state) => state.townRings);
  const round = useControlStore((state) => state.townShape === 'round');
  const size = round ? `${townRings} ring${townRings > 1 ? 's' : ''}` : `${gridSize} × ${gridSize}`;
  const name = `Town: ${round ? 'round' : 'square'}, ${size}`;

  return (
    <div className="popover-anchor" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="tool-button"
        title={name}
        aria-label={name}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {round ? <RoundTownIcon /> : <GridSizeIcon />}
        <span className="tool-button__text">{size}</span>
      </button>
      {open && (
        <div className="popover grid-size">
          <fieldset className="town-shape">
            <legend className="visually-hidden">Town shape</legend>
            {(['square', 'round'] as const).map((shape) => (
              <label key={shape}>
                <input
                  type="radio"
                  name="town-shape"
                  checked={round === (shape === 'round')}
                  onChange={() => useControlStore.setState({ townShape: shape })}
                />
                {shape === 'round' ? 'Round' : 'Square'}
              </label>
            ))}
          </fieldset>
          <label htmlFor="grid-size">Size: {size}</label>
          <input
            id="grid-size"
            type="range"
            min={round ? 1 : GRID_SIZE_MIN}
            max={round ? TOWN_RINGS_MAX : GRID_SIZE_MAX}
            value={round ? townRings : gridSize}
            onChange={({ target }) =>
              useControlStore.setState(round ? { townRings: target.valueAsNumber } : { gridSize: target.valueAsNumber })
            }
          />
        </div>
      )}
    </div>
  );
}

function AmbiencePicker() {
  const { open, setOpen, rootRef, buttonRef } = usePopover();
  const menuRef = useRef<HTMLDivElement>(null);
  const current = matchAmbience(useControlStore(useShallow(selectAmbience)));
  const name = current?.label ?? 'Custom';

  // À l'ouverture, le focus va à l'ambiance courante (la première à défaut).
  useEffect(() => {
    if (!open) return;
    const menu = menuRef.current;
    (menu?.querySelector<HTMLElement>('[aria-checked="true"]') ?? menu?.querySelector('button'))?.focus();
  }, [open]);

  const onMenuKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    const options = [...(menuRef.current?.querySelectorAll('button') ?? [])];
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    const targets: Partial<Record<string, number>> = {
      ArrowDown: (index + 1) % options.length,
      ArrowUp: (index - 1 + options.length) % options.length,
      Home: 0,
      End: options.length - 1,
    };
    const next = targets[event.key];
    if (next === undefined) return;
    event.preventDefault();
    options[next].focus();
  };

  return (
    <div className="popover-anchor" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="tool-button"
        title={`Ambience: ${name}`}
        aria-label={`Ambience: ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span
          className={`swatch${current ? '' : ' swatch--custom'}`}
          style={current ? swatchStyle(current.settings) : undefined}
        />
        <span className="tool-button__text">{name}</span>
      </button>
      {open && (
        <div
          ref={menuRef}
          className="popover ambience-menu"
          role="menu"
          tabIndex={-1}
          aria-label="Ambience"
          onKeyDown={onMenuKeyDown}
        >
          {AMBIENCE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              role="menuitemradio"
              aria-checked={preset.id === current?.id}
              tabIndex={-1}
              className="ambience-option"
              onClick={() => {
                useControlStore.setState(preset.settings);
                setOpen(false);
                buttonRef.current?.focus();
              }}
            >
              <span className="swatch" style={swatchStyle(preset.settings)} />
              {preset.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Toolbar() {
  const painted = useControlStore((state) => state.renderStyle === 'painted');
  const animated = useControlStore((state) => state.animated);
  const toolMode = useUiStore((state) => state.toolMode);
  const walking = useUiStore((state) => state.viewMode === 'walk');
  const toast = useUiStore((state) => state.toast);
  const { canUndo, canRedo, isGenerating, river } = useGridControllerStore(
    useShallow((state) => ({
      canUndo: state.canUndo,
      canRedo: state.canRedo,
      isGenerating: state.isGenerating,
      // La grille mute sur place ; chaque mutation validée (`commit`, annuler) notifie le store.
      river: state.grid?.terrain.river === true,
    })),
  );
  const { setToolMode, setHintVisible, showToast, setViewMode } = useUiStore.getState();
  const controller = useGridControllerStore.getState;

  const share = async () => {
    const { grid } = controller();
    if (!grid) return;
    const result = await copyShareLink(villageOf(grid));
    if (result === 'copied') showToast('Share link copied');
  };

  const screenshot = () => {
    const capture = useUiStore.getState().captureScreenshot;
    if (!capture) return;
    const link = document.createElement('a');
    link.href = capture();
    link.download = `villagecraft-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    link.click();
    showToast('Screenshot saved');
  };

  return (
    <div className="toolbar-dock">
      <div className="toast" role="status" aria-live="polite">
        {toast && <span className="toast-message">{toast}</span>}
      </div>
      <div className="toolbar" role="toolbar" aria-label="Village tools">
        <div className="tool-group tool-group--segmented">
          <ToolButton
            text="Build"
            label="Build (B)"
            pressed={toolMode === 'build'}
            onClick={() => setToolMode('build')}
          >
            <BuildIcon />
          </ToolButton>
          <ToolButton
            text="Demolish"
            label="Demolish (D, or right click)"
            pressed={toolMode === 'demolish'}
            onClick={() => setToolMode('demolish')}
          >
            <DemolishIcon />
          </ToolButton>
          <ToolButton
            text="Raise"
            label="Raise the ground (R; right click lowers)"
            pressed={toolMode === 'raise'}
            onClick={() => setToolMode('raise')}
          >
            <RaiseIcon />
          </ToolButton>
          <ToolButton
            text="Lower"
            label="Lower the ground (L; right click raises)"
            pressed={toolMode === 'lower'}
            onClick={() => setToolMode('lower')}
          >
            <LowerIcon />
          </ToolButton>
        </div>

        <div className="tool-group">
          <ToolButton text="Undo" label="Undo (Ctrl+Z)" disabled={!canUndo} onClick={() => controller().undo()}>
            <UndoIcon />
          </ToolButton>
          <ToolButton text="Redo" label="Redo (Ctrl+Y)" disabled={!canRedo} onClick={() => controller().redo()}>
            <RedoIcon />
          </ToolButton>
        </div>

        <div className="tool-group">
          <ToolButton
            text="Generate"
            label={isGenerating ? 'Generating…' : 'Generate a random village'}
            disabled={isGenerating}
            onClick={() => void controller().generateTerrain()}
          >
            <GenerateIcon />
          </ToolButton>
          <ToolButton
            text="River"
            label={river ? 'River: remove it' : 'River through the village (clears its bed; undoable)'}
            pressed={river}
            disabled={isGenerating}
            onClick={() => controller().setRiver(!river)}
          >
            <RiverIcon />
          </ToolButton>
          <ToolButton text="Clear" label="Clear (undoable)" onClick={() => controller().clear()}>
            <ClearIcon />
          </ToolButton>
        </div>

        <div className="tool-group">
          <TownPicker />
          <AmbiencePicker />
          <ToolButton
            text="Painted"
            label={painted ? 'Painted style: back to the realistic one' : 'Painted style'}
            pressed={painted}
            onClick={() => useControlStore.setState({ renderStyle: painted ? 'realistic' : 'painted' })}
          >
            <PaintIcon />
          </ToolButton>
          <ToolButton
            text="Motion"
            label={
              animated
                ? 'Motion: stop water, smoke, leaves and laundry'
                : 'Motion: water, smoke, leaves and laundry move (uses more battery)'
            }
            pressed={animated}
            onClick={() => useControlStore.setState({ animated: !animated })}
          >
            <MotionIcon />
          </ToolButton>
          {/* Promenade : souris + clavier (pointer lock), pas encore de commandes tactiles. */}
          {!isTouchOnly() && (
            <ToolButton
              text="Walk"
              label={walking ? 'Walk mode: back to the orbit view (F)' : 'Walk through the village (F)'}
              pressed={walking}
              onClick={() => setViewMode(walking ? 'orbit' : 'walk')}
            >
              <WalkIcon />
            </ToolButton>
          )}
        </div>

        <div className="tool-group">
          <ToolButton text="Share" label="Share: copy the link" onClick={() => void share()}>
            <ShareIcon />
          </ToolButton>
          <ToolButton text="Photo" label="Photo: save a screenshot" onClick={screenshot}>
            <CameraIcon />
          </ToolButton>
          <ToolButton text="Help" label="Help" onClick={() => setHintVisible(true)}>
            <HelpIcon />
          </ToolButton>
        </div>
      </div>
    </div>
  );
}
