// Watches the frame rate while you work (in Unoptimized mode) and, the first time it stays under 30 fps,
// offers once to switch on Optimized mode.
import { store } from './store';
import { stage } from './canvas';
import { h } from './ui/dom';
import { modal } from './ui/dialogs';
import { noteFrame, currentAction, backgroundSince } from './perfmodel';

const LOW_FPS = 30;
/** Seconds of busy, slow frames needed before asking (so one hiccup doesn't trigger it). */
const SLOW_SECONDS = 2;

let busyUntil = 0;
const busy = (ms = 400) => { busyUntil = Math.max(busyUntil, performance.now() + ms); };
let pointerDown = false;

let running = false, last = 0, frames = 0, spanStart = 0, slowTime = 0;
const offering = () => store.prefs.perfMode === 'quality' && !store.prefs.perfPrompted;
const watching = () => offering() || store.prefs.perfMode === 'dynamic';

function tick(now: number) {
  if (!watching()) { running = false; return; }
  const active = pointerDown || now < busyUntil;
  if (active && last) {
    const dt = now - last;
    if (!spanStart) spanStart = last;
    frames++;
    // judge in ~0.5 s windows: only time spent actively working counts
    // whatever the pointer is doing on the canvas without a more specific action counts as drawing
    if (!backgroundSince(last)) noteFrame(dt, currentAction() ?? (pointerDown ? 'draw' : null));
    if (now - spanStart >= 500 && !offering()) { frames = 0; spanStart = now; }
    else if (now - spanStart >= 500) {
      const fps = (frames * 1000) / (now - spanStart);
      if (fps < LOW_FPS) slowTime += (now - spanStart) / 1000; else slowTime = Math.max(0, slowTime - 0.5);
      frames = 0; spanStart = now;
      if (slowTime >= SLOW_SECONDS) { ask(Math.round(fps)); running = false; return; }
    }
    // a single huge stall (e.g. a dialog or file load) isn't a frame-rate problem
    if (dt > 1000) { frames = 0; spanStart = 0; }
  } else { frames = 0; spanStart = 0; }
  last = now;
  requestAnimationFrame(tick);
}
function start() { if (!running && watching()) { running = true; last = 0; requestAnimationFrame(tick); } }

function ask(fps: number) {
  store.prefs.perfPrompted = true; store.savePrefs();
  const body = h('div', { class: 'perf-ask' },
    h('p', null, `This drawing is running at about ${fps} frames per second, which can feel sluggish.`),
    h('p', null, 'Optimized mode keeps big drawings smooth. While you pan, zoom, scale or rotate, it shows a quick GPU-scaled picture that is redrawn sharp as soon as you pause, and it simplifies thumbnails and the navigator. Your artwork and exports are never affected.'),
    h('p', { class: 'hint' }, 'You can change this any time in Preferences → Performance. This question is only asked once.'));
  modal('Turn on Optimized mode?', body, [
    { label: 'Keep full quality' },
    { label: 'Turn on Optimized mode', primary: true, run: () => { store.prefs.perfMode = 'optimized'; store.prefs.perfModeChosen = true; store.savePrefs(); store.emit('prefs'); store.emit('doc'); (window as any).tpToast?.('Optimized mode is on'); } },
  ]);
}

export function initPerfWatch() {
  // only frames produced while you're working count (idle time always runs at full speed)
  stage.addEventListener('pointerdown', () => { pointerDown = true; start(); }, true);
  window.addEventListener('pointerup', () => { pointerDown = false; busy(); }, true);
  window.addEventListener('pointercancel', () => { pointerDown = false; }, true);
  stage.addEventListener('wheel', () => { busy(); start(); }, { passive: true, capture: true });
  store.on(w => { if (w === 'doc' || w === 'view') { busy(); start(); } });
  (window as any).tpPerfWatch = { reset: () => { store.prefs.perfPrompted = false; slowTime = 0; start(); }, state: () => ({ slowTime, running, watching: watching() }) };
}
