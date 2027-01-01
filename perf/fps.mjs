/**
 * Images par seconde de l'appli, sur la vraie carte graphique (`npm run perf:fps`).
 *
 * Lance un serveur Vite et un Chrome sans fenêtre (GPU réel, sans vsync ni
 * limite d'images/s), génère des villages de taille fixe (graine fixe) et fait
 * tourner la caméra 6 s autour : une image par rAF, rendu à la demande compris.
 * À comparer avant / après un changement, sur la même machine (git stash) :
 * une baisse est une régression, on ne livre pas (AGENTS.md).
 * `FPS_STYLE=painted` mesure le style peint, `FPS_RIVER=1` un village traversé par une rivière,
 * `FPS_MOTION=1` la scène animée (eau, fumée, feuillage), `FPS_RINGS=2,3` des villes rondes.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROUND = process.env.FPS_RINGS !== undefined;
const SIZES = (process.env.FPS_RINGS ?? process.env.FPS_SIZES ?? '12,20').split(',').map(Number);
const STYLE = process.env.FPS_STYLE ?? 'realistic';
const RIVER = process.env.FPS_RIVER === '1';
const MOTION = process.env.FPS_MOTION === '1';
const PORT = Number(process.env.FPS_PORT ?? 5197);
const CHROMES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const chromePath = CHROMES.find((path) => existsSync(path));
if (!chromePath) throw new Error('Chrome not found: set CHROME_PATH');

const vite = spawn('npx', ['vite', '--port', String(PORT), '--strictPort'], { shell: true, stdio: 'ignore' });
const profile = mkdtempSync(join(tmpdir(), 'villagecraft-fps-'));
let chrome;
try {
  const url = `http://localhost:${PORT}/villagecraft/`;
  for (let i = 0; i < 120; i += 1) {
    if (
      await fetch(url)
        .then((r) => r.ok)
        .catch(() => false)
    )
      break;
    await sleep(250);
  }
  chrome = spawn(
    chromePath,
    [
      '--headless=new',
      '--enable-gpu',
      '--disable-gpu-vsync',
      '--disable-frame-rate-limit',
      '--window-size=1920,1080',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: 'ignore' },
  );
  let port = 0;
  while (!port) {
    await sleep(100);
    const file = join(profile, 'DevToolsActivePort');
    if (existsSync(file)) port = Number(readFileSync(file, 'utf8').split('\n')[0]);
  }
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener('open', resolve));
  let id = 1;
  const pending = new Map();
  ws.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id) pending.get(message.id)?.(message);
  });
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const i = id++;
      pending.set(i, (message) => resolve(message.result));
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const evaluate = async (expression) =>
    (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result?.value;

  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  while (!(await evaluate('!!window.villagecraft?.screenshot').catch(() => false))) await sleep(250);
  await sleep(2000);
  const renderer = await evaluate(`(() => {
    const gl = document.createElement('canvas').getContext('webgl2');
    const info = gl && gl.getExtension('WEBGL_debug_renderer_info');
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : 'unknown';
  })()`);
  await evaluate(`window.villagecraft.setSettings({ renderStyle: ${JSON.stringify(STYLE)}, animated: ${MOTION} })`);
  const results = [];
  for (const size of SIZES) {
    await evaluate(`window.villagecraft.generate({ seed: 3, ${ROUND ? 'rings' : 'size'}: ${size}, river: ${RIVER} })`);
    await sleep(4000);
    const fps = await evaluate(`(async () => {
      const api = window.villagecraft;
      const radius = ${ROUND ? [9, 15, 23][size - 1] : size} * 1.5;
      let frames = 0;
      const t0 = performance.now();
      await new Promise((done) => {
        const tick = () => {
          const angle = frames * 0.01;
          api.setCamera({ position: [Math.sin(angle) * radius, radius * 0.55, Math.cos(angle) * radius], target: [0, 0, 0] });
          frames += 1;
          if (performance.now() - t0 < 6000) requestAnimationFrame(tick);
          else done();
        };
        requestAnimationFrame(tick);
      });
      return frames / ((performance.now() - t0) / 1000);
    })()`);
    results.push(`${ROUND ? `${size} anneaux` : `${size}×${size}`}: ${Math.round(fps)} images/s`);
  }
  process.stdout.write(`\n${renderer}\n${results.join('\n')}\n\n`);
  ws.close();
} finally {
  chrome?.kill();
  // Sous Windows, `kill` n'arrête que le shell intermédiaire : on arrête tout l'arbre de processus.
  if (process.platform === 'win32') spawn('taskkill', ['/pid', String(vite.pid), '/T', '/F'], { stdio: 'ignore' });
  else vite.kill();
  await sleep(300);
  rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
}
