import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { ErrorScreen } from './components/ErrorScreen';
import './styles.css';
import { consumeSharedVillageLink } from './store/shareLink';
import { hideAppLoader } from './loader';
import { installVillagecraftApi } from './api/villagecraftApi';
import { prewarmVillageWorker } from './render/villageBuild';

// Une erreur non rattrapée (WebGL indisponible…) laisserait sinon l'écran de chargement en place pour toujours.
window.addEventListener('error', hideAppLoader);
window.addEventListener('unhandledrejection', hideAppLoader);

// Téléchargé et démarré pendant que React monte la scène, pas après.
prewarmVillageWorker();
consumeSharedVillageLink();
// API stable pour les outils externes (serveur MCP, scripts) : voir src/api/villagecraftApi.ts.
installVillagecraftApi();

ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(
  <React.StrictMode>
    <ErrorScreen>
      <App />
    </ErrorScreen>
  </React.StrictMode>,
);
