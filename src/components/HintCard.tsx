import { useUiStore } from '../store/uiStore';
import { isTouchOnly } from '../utils/device';
import { CloseIcon } from './icons';

const MOUSE_HINTS: Array<[string, string]> = [
  ['Click', 'build a block'],
  ['Right click', 'demolish the top block'],
  ['B / D', 'build / demolish tool'],
  ['R / L', 'raise / lower the ground (right click: the opposite)'],
  ['Narrow lane', 'an arch spans it between tall houses'],
  ['Drag · scroll', 'orbit · zoom'],
  ['F', 'walk through the village (first person)'],
  ['Tab, then arrows', 'choose a cell; Enter builds, Delete demolishes'],
  ['Ctrl+Z / Ctrl+Y', 'undo / redo'],
  ['Ctrl+O', 'advanced settings'],
];

const TOUCH_HINTS: Array<[string, string]> = [
  ['Tap', 'use the selected tool: build, demolish…'],
  ['Raise · Lower', 'shape the ground'],
  ['Drag', 'orbit the camera'],
  ['Pinch', 'zoom'],
  ['Walk', 'visit the village on foot'],
];

/** Aide des contrôles au premier lancement ; rouvrable via le bouton "?" de la barre d'outils. */
export function HintCard() {
  const visible = useUiStore((state) => state.hintVisible && state.viewMode === 'orbit');
  if (!visible) return null;

  const dismiss = () => useUiStore.getState().setHintVisible(false);

  return (
    <aside className="hint-card" aria-label="Controls">
      <header className="hint-card__header">
        <h2 className="hint-card__title">VillageCraft</h2>
        <button type="button" className="icon-button" aria-label="Close help" title="Close" onClick={dismiss}>
          <CloseIcon />
        </button>
      </header>
      <p className="hint-card__intro">Place blocks — walls, windows, roofs, arches and towers shape themselves.</p>
      <dl className="hint-card__list">
        {(isTouchOnly() ? TOUCH_HINTS : MOUSE_HINTS).map(([keys, action]) => (
          <div key={keys} className="hint-card__row">
            <dt>{keys}</dt>
            <dd>{action}</dd>
          </div>
        ))}
      </dl>
      <button type="button" className="hint-card__cta" onClick={dismiss}>
        Got it
      </button>
    </aside>
  );
}
