// Size and strength of the current tool, from the keyboard:
//  - [ and ] change the size of whatever tool is active (every tool that has one), comma and full stop its strength
//  - hold Q and move the mouse: left / right for size, up / down for strength; let go of Q to keep it.
//    A quick tap of Q instead opens both sliders at the cursor.
import { store } from '../store';
import { isTyping, requestOverlay, lastPointerScreen } from '../canvas';
import { h, popover, slider } from './dom';

interface Dial { k: string; min: number; max: number; label: string; unit?: string; log?: boolean; int?: boolean }
const S = (k: string, max = 500, label = 'Size'): Dial => ({ k, min: 0.25, max, label, unit: 'px', log: true });
/** Each tool's size and strength settings (whichever it has). */
export const TOOL_DIALS: Record<string, { size?: Dial; strength?: Dial }> = {
  brush: { size: S('brushSize'), strength: { k: 'brushSmoothing', min: 0, max: 1, label: 'Smoothing' } },
  pencil: { size: S('pencilWidth', 200, 'Width'), strength: { k: 'pencilSmoothing', min: 0, max: 1, label: 'Smoothing' } },
  patternBrush: { size: S('brushSize') },
  eraser: { size: S('eraserSize') },
  shade: { size: S('shadeSize'), strength: { k: 'shadeAmount', min: 0.02, max: 1, label: 'Strength' } },
  spray: { size: S('spraySize'), strength: { k: 'sprayDensity', min: 1, max: 60, label: 'Density', int: true } },
  smooth: { size: S('smoothSize'), strength: { k: 'smoothStrength', min: 0.05, max: 1, label: 'Strength' } },
  blot: { size: S('blotSize', 400), strength: { k: 'blotOpacity', min: 0.03, max: 1, label: 'Strength' } },
  spine: { size: S('spineWidth', 800, 'Width'), strength: { k: 'spineSmooth', min: 0, max: 1, label: 'Smoothing' } },
  colorSpot: { strength: { k: 'spotSoft', min: 0.1, max: 1.5, label: 'Softness' } },
  knife: {}, rect: { size: { k: 'rectRadius', min: 0, max: 200, label: 'Corner radius', unit: 'px' } },
};
const o = () => store.opts as any;
const fallback: Record<string, number> = { blotSize: 40, blotOpacity: 0.45, spineWidth: 40, spineSmooth: 0.5 };
const get = (d: Dial) => { const v = +o()[d.k]; return isFinite(v) ? v : (fallback[d.k] ?? d.min); };
function put(d: Dial, v: number) {
  v = Math.max(d.min, Math.min(d.max, v));
  v = d.int ? Math.round(v) : d.max <= 2 ? Math.round(v * 100) / 100 : Math.round(v * 4) / 4;
  o()[d.k] = v;
}
const show = (d: Dial, v = get(d)) => d.max <= 2 && !d.unit ? Math.round(v * 100) + '%' : (Math.round(v * 100) / 100) + (d.unit ? ' ' + d.unit : '');
const done = () => { store.savePrefs(); store.emit('opts'); requestOverlay(); };

/** One step of the size (or strength) of the current tool. Returns false when the tool has none. */
export function dialStep(which: 'size' | 'strength', dir: number): boolean {
  const d = TOOL_DIALS[store.tool]?.[which]; if (!d) return false;
  const v = get(d);
  if (d.log) { const step = v < 2 ? 0.25 : v < 10 ? 1 : v < 40 ? 2 : v < 100 ? 5 : 10; put(d, v + dir * step); }
  else put(d, v + dir * (d.int ? 1 : (d.max - d.min) / 20));
  done(); toast(d);
  return true;
}
let toastEl: HTMLElement | null = null, toastT = 0;
function toast(d: Dial) {
  if (!toastEl) { toastEl = h('div', { class: 'dial-toast' }); document.body.append(toastEl); }
  toastEl.textContent = `${d.label}: ${show(d)}`;
  toastEl.style.opacity = '1';
  clearTimeout(toastT); toastT = window.setTimeout(() => { if (toastEl) toastEl.style.opacity = '0'; }, 900);
}

// ---------- hold Q and move ----------
let scrub: { x: number; y: number; at: number; size?: Dial; str?: Dial; s0: number; t0: number; moved: boolean; el: HTMLElement } | null = null;
function scrubDraw() {
  if (!scrub) return;
  const { size, str, el } = scrub;
  const r = size && size.unit === 'px' && size.log ? Math.max(2, Math.min(260, get(size) / 2 * (store.opts.sizeOnScreen ? 1 : store.view.zoom))) : 18;
  el.style.left = scrub.x + 'px'; el.style.top = scrub.y + 'px';
  el.innerHTML = `<div class="dial-ring" style="width:${r * 2}px;height:${r * 2}px;opacity:${str ? 0.25 + 0.75 * (get(str) - str.min) / (str.max - str.min) : 1}"></div>`
    + `<div class="dial-read">${size ? `<b>${size.label}</b> ${show(size)} <i>↔</i>` : ''}${size && str ? '<br>' : ''}${str ? `<b>${str.label}</b> ${show(str)} <i>↕</i>` : ''}</div>`;
}
function onMove(e: PointerEvent) {
  if (!scrub) return;
  const dx = e.clientX - scrub.x, dy = e.clientY - scrub.y;
  if (Math.hypot(dx, dy) > 4) scrub.moved = true;
  if (scrub.size) put(scrub.size, scrub.size.log ? scrub.s0 * Math.exp(dx / 140) : scrub.s0 + (dx / 300) * (scrub.size.max - scrub.size.min));
  if (scrub.str) put(scrub.str, scrub.t0 - (dy / 250) * (scrub.str.max - scrub.str.min));
  scrubDraw(); requestOverlay();
}
function endScrub(keep: boolean) {
  const s = scrub; if (!s) return; scrub = null;
  window.removeEventListener('pointermove', onMove, true);
  s.el.remove();
  if (!keep) { if (s.size) o()[s.size.k] = s.s0; if (s.str) o()[s.str.k] = s.t0; }
  done();
  // a quick tap without moving: both sliders at the cursor, to click and type into
  if (keep && !s.moved && performance.now() - s.at < 350) panel(s.x, s.y);
}
function panel(x: number, y: number) {
  const ds = TOOL_DIALS[store.tool]; if (!ds) return;
  const rows = (['size', 'strength'] as const).map(w => ds[w]).filter(Boolean).map(d => h('div', { class: 'row' }, h('span', { class: 'field-label' }, d!.label),
    slider(get(d!), d!.min, d!.max, d!.int ? 1 : d!.max <= 2 ? 0.01 : 0.25, v => { put(d!, v); done(); })));
  if (rows.length) popover({ x, y }, h('div', { class: 'grid1 dial-panel' }, ...rows));
}
window.addEventListener('keydown', e => {
  if (e.code !== 'KeyQ' || e.ctrlKey || e.metaKey || e.altKey || isTyping(e)) return;
  e.preventDefault(); e.stopPropagation();
  if (e.repeat || scrub) return;
  const ds = TOOL_DIALS[store.tool];
  if (!ds || (!ds.size && !ds.strength)) { (window as any).tpToast?.('This tool has no size or strength to change'); return; }
  const p = lastPointerScreen() || { x: innerWidth / 2, y: innerHeight / 2 };
  const el = h('div', { class: 'dial-hud' }); document.body.append(el);
  scrub = { x: p.x, y: p.y, at: performance.now(), size: ds.size, str: ds.strength, s0: ds.size ? get(ds.size) : 0, t0: ds.strength ? get(ds.strength) : 0, moved: false, el };
  window.addEventListener('pointermove', onMove, true);
  scrubDraw();
}, true);
window.addEventListener('keyup', e => { if (e.code === 'KeyQ' && scrub) { e.preventDefault(); endScrub(true); } }, true);
window.addEventListener('keydown', e => { if (e.key === 'Escape' && scrub) { e.preventDefault(); e.stopPropagation(); endScrub(false); } }, true);
window.addEventListener('blur', () => endScrub(true));
