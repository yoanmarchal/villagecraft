import { Component, type ReactNode } from 'react';
import { hideAppLoader } from '../loader';

const hasWebGL = () => {
  try {
    return document.createElement('canvas').getContext('webgl2') !== null;
  } catch {
    return false;
  }
};

/** Rattrape une erreur de rendu (WebGL indisponible…) : un message plutôt qu'une page vide. */
export class ErrorScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch() {
    hideAppLoader();
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="error-screen" role="alert">
        <h1 className="error-screen__title">VillageCraft can’t be displayed</h1>
        <p>
          {hasWebGL()
            ? 'Something went wrong. Reload the page to try again.'
            : 'Your browser could not start WebGL 2, which draws the village. Turn on hardware acceleration in its settings, or try another browser.'}
        </p>
        <button type="button" className="hint-card__cta" onClick={() => window.location.reload()}>
          Reload
        </button>
      </main>
    );
  }
}
