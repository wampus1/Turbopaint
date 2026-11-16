// Progressive detail. Some repaints are too slow to do in one frame: zooming (everything on screen is drawn
// again at the new scale), or panning a heavy drawing (each strip that scrolls into view is drawn as it
// arrives). Instead of stalling, the expensive part, effects, is drawn afterwards in small pieces:
//   - after a zoom, if redrawing what's on screen would blow the frame budget, the costliest objects are
//     first drawn without their effects, and their effects are added back over the next frames;
//   - while panning a heavy drawing, objects off screen are switched to their plain look, so whatever
//     scrolls into view is cheap to draw; their effects come back once the pan pauses.
// Effects come back nearest the middle of the screen first, in screen-space cells (the browser draws in
// tiles; finishing a whole area at once means each tile is drawn about once), a frame's budget at a time.
// The budget comes from the Dynamic model: small during a gesture, larger when idle, smaller again when
// frames are late. Never used in Unoptimized mode; Dynamic only uses it when a repaint is predicted slow.
import { store } from './store';
import { perfOn, revealBudget, unitCost, currentAction, repaintsStall } from './perfmodel';
import type { Rect } from './geom';

/** Elements currently drawn without their effects. */
const lo = new Set<Element>();
const hadStyle = new WeakMap<Element, boolean>();
/** World-space bounds of each unit element (effects reach included), measured once per element. */
const boxes = new WeakMap<Element, Rect | null>();
let getRoots: () => Element[] = () => [];
let getStage: () => { w: number; h: number } = () => ({ w: 1200, h: 800 });
export function initReveal(roots: () => Element[], stage: typeof getStage) { getRoots = roots; getStage = stage; }

const plainLayer = (el: Element) => el.hasAttribute('data-layer') && !el.hasAttribute('filter') && !el.hasAttribute('mask') && !el.hasAttribute('opacity') && !(el.getAttribute('style') || '').includes('mix-blend');
/** The separately drawable pieces of a chunk: top-level objects (a layer with group effects counts as one). */
function unitsOf(root: Element): Element[] {
  const out: Element[] = [];
  for (const c of root.children) { if (plainLayer(c)) out.push(...c.children); else out.push(c); }
  return out;
}
const filtered = (el: Element) => el.hasAttribute('filter') || !!el.querySelector('[filter]');
function measure(el: Element): Rect | null {
  if (boxes.has(el)) return boxes.get(el)!;
  let r: Rect | null = null;
  try {
    const g = el as SVGGraphicsElement;
    const b = g.getBBox();
    const m = g.transform?.baseVal?.consolidate()?.matrix;
    const pts = [[b.x, b.y], [b.x + b.width, b.y], [b.x, b.y + b.height], [b.x + b.width, b.y + b.height]].map(([x, y]) => m ? [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f] : [x, y]);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const grow = filtered(el) ? 40 : 2;
    if (b.width || b.height) r = { x: Math.min(...xs) - grow, y: Math.min(...ys) - grow, w: Math.max(...xs) - Math.min(...xs) + grow * 2, h: Math.max(...ys) - Math.min(...ys) + grow * 2 };
  } catch { r = null; }
  boxes.set(el, r);
  return r;
}
function itemOf(el: Element) {
  const id = el.id?.startsWith('el-') ? el.id.slice(3) : el.getAttribute('data-overlay-of') || (el.getAttribute('mask') || '').replace(/^url\(#mk-|\)$/g, '');
  return id ? store.get(id) : null;
}
function setLo(el: Element, on: boolean) {
  if (on === lo.has(el)) return;
  // CSS filter:none overrides the filter="url(…)" attribute without touching the markup
  const fs = [el, ...el.querySelectorAll('[filter]')].filter(x => x.hasAttribute('filter')) as SVGElement[];
  for (const f of fs) {
    if (!hadStyle.has(f)) hadStyle.set(f, f.hasAttribute('style'));
    if (on) f.style.filter = 'none';
    else { f.style.removeProperty('filter'); if (!f.getAttribute('style') && !hadStyle.get(f)) f.removeAttribute('style'); }
  }
  if (on) lo.add(el); else lo.delete(el);
}

/** Everything in full detail right now (before tests, drags, reading the DOM…). */
export function revealAll() { if (!lo.size) return; for (const el of [...lo]) setLo(el, false); queue = []; }
export const revealPending = () => lo.size;
/** Shows the object with this id (and whatever unit holds it) in full right away. */
export function revealId(id: string) {
  if (!lo.size) return;
  const el = document.getElementById('el-' + id); if (!el) return;
  for (const u of lo) if (u === el || u.contains(el)) setLo(u, false);
}
/** Kept for the layer sizing hook: plain-look objects keep their geometry, so nothing extra is needed. */
export const hiddenBoundsIn = (_root: Element): Rect | null => null;

const screenRect = (): Rect => { const v = store.view, st = getStage(); return { x: -v.x / v.zoom, y: -v.y / v.zoom, w: st.w / v.zoom, h: st.h / v.zoom }; };
const hits = (a: Rect, b: Rect) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
const devPx = (b: Rect, clip: Rect | null) => {
  const z = store.view.zoom, dpr = window.devicePixelRatio || 1;
  const w = clip ? Math.max(0, Math.min(b.x + b.w, clip.x + clip.w) - Math.max(b.x, clip.x)) : b.w, h = clip ? Math.max(0, Math.min(b.y + b.h, clip.y + clip.h) - Math.max(b.y, clip.y)) : b.h;
  return w * h * z * z * dpr * dpr;
};
/** ms to add an object's effects back (what it costs on top of its plain look). */
function fxCost(el: Element, clip: Rect | null): number {
  const it = itemOf(el), b = boxes.get(el); if (!it || !b) return 0.05;
  const px = devPx(b, clip);
  return Math.max(0.02, unitCost(it, px, true) - unitCost(it, px, false));
}

/*
 * The queue of objects waiting for their effects, grouped into screen cells. Cells on screen come first
 * (nearest the middle first), then the rest.
 */
interface Cell { els: Element[]; d: number; on: boolean }
let queue: Cell[] = [];
let running = false;
/*
 * The model's cost estimates can be off for this machine: the refinement watches its own frames and scales
 * its budget (late frames: do less per frame; smooth frames: a bit more).
 */
let gain = 1, lastStep = 0;
function buildQueue() {
  const scr = screenRect(), cx = scr.x + scr.w / 2, cy = scr.y + scr.h / 2;
  const size = 384 / store.view.zoom; // ≈ a couple of browser tiles
  const cells = new Map<string, Cell>();
  for (const el of [...lo]) {
    if (!el.isConnected) { lo.delete(el); continue; }
    const b = boxes.get(el); if (!b) { setLo(el, false); continue; }
    const mx = b.x + b.w / 2, my = b.y + b.h / 2;
    const gx = Math.floor(mx / size), gy = Math.floor(my / size), k = gx + ',' + gy;
    let c = cells.get(k);
    if (!c) { const ccx = (gx + 0.5) * size, ccy = (gy + 0.5) * size; c = { els: [], d: Math.hypot(ccx - cx, ccy - cy), on: hits({ x: ccx - size / 2, y: ccy - size / 2, w: size, h: size }, scr) }; cells.set(k, c); }
    c.els.push(el);
  }
  queue = [...cells.values()].sort((a, b) => (a.on === b.on ? a.d - b.d : a.on ? -1 : 1));
}
function start() { buildQueue(); if (!running && queue.length) { running = true; requestAnimationFrame(step); } }
function step() {
  if (!queue.length) { running = false; return; }
  // while panning, effects come back only once the pan pauses (drawing them now is what we're avoiding)
  if (panLo && currentAction() === 'pan') { lastStep = 0; requestAnimationFrame(step); return; }
  const now = performance.now();
  if (lastStep && now - lastStep < 500) { const dt = now - lastStep; if (dt > 25) gain = Math.max(0.1, gain * 0.6); else if (dt < 18.5) gain = Math.min(3, gain * 1.08); }
  lastStep = now;
  const scr = screenRect();
  const budget = revealBudget() * gain;
  let spent = 0, n = 0;
  while (queue.length) {
    const c = queue[0];
    const live = c.els.filter(el => lo.has(el) && el.isConnected);
    if (!live.length) { queue.shift(); continue; }
    const costs = live.map(el => fxCost(el, c.on ? scr : null));
    const total = costs.reduce((a, b) => a + b, 0);
    if (n > 0 && spent + total > budget) break;
    if (total > budget * 2 && live.length > 1) {
      // a very heavy cell: part of it now, the rest next frame
      let s = 0, k = 0;
      while (k < live.length && (k === 0 || s + costs[k] <= budget - spent)) { s += costs[k]; setLo(live[k], false); k++; }
      spent += s; n++;
      break;
    }
    queue.shift();
    live.forEach(el => setLo(el, false));
    spent += total; n++;
  }
  if (queue.length) requestAnimationFrame(step); else { running = false; lastStep = 0; }
}

/**
 * After the view was committed. `repainted` are the chunk roots whose layers were laid out again (all of
 * their contents repaint); layers that only moved repaint nothing. Returns true if detail was deferred.
 */
export function planReveal(repainted: Set<Element>): boolean {
  if (!perfOn('progressive')) { panLo = false; revealAll(); return false; }
  // only defer what's on screen once repaints were actually seen to stall (the browser already spreads
  // tile drawing over frames, and drawing effects in a second pass costs more in total)
  if (!repainted.size || !repaintsStall()) { if (lo.size && !panLo) start(); return lo.size > 0; }
  const scr = screenRect();
  const sel = new Set(store.selection);
  const vis: { el: Element; full: number; fx: number }[] = [];
  for (const root of repainted) {
    for (const el of unitsOf(root)) {
      if (!filtered(el)) continue;
      const b = measure(el); if (!b || !hits(b, scr)) continue;
      if (el.id && sel.has(el.id.slice(3))) { setLo(el, false); continue; }
      const it = itemOf(el); if (!it) continue;
      const px = devPx(b, scr);
      const full = unitCost(it, px, true);
      vis.push({ el, full, fx: full - unitCost(it, px, false) });
    }
  }
  // what's on screen gets its full look now if it fits in this frame; otherwise the costliest effects wait
  const budget = Math.max(revealBudget() * 1.5, 6);
  let total = vis.reduce((a, u) => a + (lo.has(u.el) ? u.full - u.fx : u.full), 0);
  vis.sort((a, b) => b.fx - a.fx);
  for (const u of vis) {
    if (total > budget && u.fx > 0.05) { if (!lo.has(u.el)) { setLo(u.el, true); total -= u.fx; } }
    else if (lo.has(u.el) && total + u.fx <= budget) { setLo(u.el, false); total += u.fx; }
  }
  if (lo.size && !panLo) start();
  return lo.size > 0;
}

/*
 * A pan of a heavy drawing is starting: whatever isn't on screen yet switches to its plain look, so the
 * strips that scroll into view are quick to draw. (Objects off screen haven't been drawn by the browser yet,
 * so switching them costs next to nothing.)
 */
let panLo = false;
export function panStarting() {
  if (panLo || !perfOn('progressive')) return;
  panLo = true;
  const scr = screenRect();
  for (const root of getRoots()) for (const el of unitsOf(root)) {
    if (lo.has(el) || !filtered(el)) continue;
    const b = measure(el); if (!b || hits(b, scr)) continue;
    setLo(el, true);
  }
}
/** The pan paused or ended: effects come back (on screen first). */
export function panEnded() { if (!panLo) return; panLo = false; if (lo.size) start(); }

// selecting something shows it in full straight away (handles and bounds need its real look)
store.on(w => { if (w === 'selection' && lo.size) store.selection.forEach(revealId); });
(window as any).tpReveal = () => ({ lo: lo.size, cells: queue.length });
