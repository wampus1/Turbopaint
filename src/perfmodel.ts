// Dynamic performance mode: predicts how long a full repaint of the current page at the current view will
// take, and switches on the optimisations that change what you see (GPU-scaled previews, simplified
// thumbnails, deferred thumbnails) only when they're needed.
//
// The prediction is a cost model of what's visible: each object's on-screen area weighted by how expensive
// its paint is (effects, patterns, masks, outlines), plus a per-object overhead. The model is calibrated
// on the fly against measured repaint times, and measured frame drops during interactions push the
// estimate up (so it reacts even when the model is wrong). Features switch off again with some hysteresis.
import { store } from './store';
import { Item, PathItem, Effect } from './model';
import { itemSub, cachedSubBounds } from './geom';

/** The canvas size (set by the canvas, which caches it: reading it from the DOM can force a layout). */
let stageSize: () => { w: number; h: number } = () => ({ w: 1200, h: 800 });
export function setStageSize(f: () => { w: number; h: number }) { stageSize = f; }
export type PerfFeature = 'zoomPreview' | 'transformPreview' | 'progressive' | 'litePreviews' | 'deferThumbs';
export const PERF_FEATURES: { k: PerfFeature; label: string }[] = [
  { k: 'zoomPreview', label: 'GPU-scaled zoom preview' },
  { k: 'progressive', label: 'Progressive drawing (newly shown areas fill in over a few frames, effects last)' },
  { k: 'transformPreview', label: 'GPU-scaled scale/rotate preview' },
  { k: 'litePreviews', label: 'Simplified thumbnails & navigator' },
  { k: 'deferThumbs', label: 'Thumbnails drawn when idle' },
];

/** Relative paint cost per pixel of each effect (blur-like ≈ several passes, noise is computed per pixel). */
const FX_W: Record<string, number> = {
  dropShadow: 4, innerShadow: 5, outerGlow: 6, innerGlow: 5, bevel: 7, blur: 4, motionBlur: 5, outline: 3,
  longShadow: 9, noise: 9, texture: 10, edgeWear: 9, stipple: 8, distort: 9, pattern: 3,
  posterize: 1.5, colorOverlay: 1, adjust: 1, haze: 1, watercolor: 19,
  light: 8, lightRays: 7, bloom: 10, fog: 9, vignette: 2, rimLight: 5, lightSpots: 8, particles: 6, lensFlare: 5, colorGrade: 1.5, lightShafts: 22, glowOrb: 3,
  pixelate: 3, chroma: 3, gradientMap: 1.5, invert: 1, threshold: 1, edges: 4, sharpen: 3, gooey: 5, custom: 6, halftone: 6,
};
interface Stat { x0: number; y0: number; x1: number; y1: number; w: number; fx: number }
let stats: Stat[] = [];
let dirty = true, statPage = '', lastTotal = 0;
let lastKey = '', lastCost = { area: 0, objs: 0 };

/** ms ≈ scale × (A × weighted visible megapixels + B × weighted visible objects) */
// fitted on measured repaints (1,000 plain objects ≈ 17 ms, 1,000 effect-heavy objects ≈ 370 ms in software
// rendering); real GPUs are faster, which the calibration below learns
const A = 2.5, B = 0.007;
let scale = 1; // learned from measurements
let pressureV = 0, pressureT = 0; // extra ms added after measured frame drops (halves every 3 s)
const decayP = () => { const t = performance.now(); pressureV *= Math.pow(0.5, (t - pressureT) / 3000); pressureT = t; if (pressureV < 0.05) pressureV = 0; return pressureV; };
const BUDGET = 10; // ms we allow a repaint to take before using GPU previews (leaves headroom in a 16.7 ms frame)
const HOLD = 5000; // keep an optimisation on this long after the last time it was needed

export function weightOf(it: Item): { w: number; fx: number } {
  let w = 1, fx = 0;
  const addFx = (list: Effect[]) => list.forEach(e => { if (e.on) { w += FX_W[e.type] ?? 2; fx++; } });
  addFx(it.fx);
  if (it.type === 'path' || it.type === 'text') {
    if (it.stroke.t !== 'none' && it.sw > 0) w += 0.3;
    if (it.fill.t === 'pattern' || it.stroke.t === 'pattern') w += 2.5;
    if (it.fill.t === 'linear' || it.fill.t === 'radial') w += 0.4;
  }
  if (it.type === 'path') { const n = it.sub.reduce((a, s) => a + s.pts.length, 0); w += n / 400; }
  if (it.type === 'image') w += 0.5;
  if (it.clip) w += 0.6; // drawn through a mask
  return { w, fx };
}
/** World bounds of an item (no DOM access), grown a little for effects that paint outside. */
function boundsOf(it: Item, M: number[]): { x0: number; y0: number; x1: number; y1: number } | null {
  const mul = (a: number[], b: number[]) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const W = mul(M, it.m as number[]);
  let b: { x: number; y: number; w: number; h: number } | null = null;
  if (it.type === 'path') {
    // local bounds (cached per point list) with their corners transformed: plenty for a cost estimate
    const lb = cachedSubBounds(itemSub(it as PathItem));
    if (lb) { const cs = [[lb.x, lb.y], [lb.x + lb.w, lb.y], [lb.x, lb.y + lb.h], [lb.x + lb.w, lb.y + lb.h]].map(([x, y]) => [W[0] * x + W[2] * y + W[4], W[1] * x + W[3] * y + W[5]]); const xs = cs.map(c => c[0]), ys = cs.map(c => c[1]); b = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; }
  }
  else if (it.type === 'image') { const pts = [[0, 0], [it.w, 0], [0, it.h], [it.w, it.h]].map(([x, y]) => [W[0] * x + W[2] * y + W[4], W[1] * x + W[3] * y + W[5]]); const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]); b = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }; }
  else if (it.type === 'text') { const s = it.size * Math.max(1, it.text.length) * 0.6; b = { x: W[4], y: W[5], w: s * Math.abs(W[0]), h: it.size * 1.3 * it.text.split('\n').length * Math.abs(W[3]) }; }
  else if (it.type === 'symbol') { b = { x: W[4], y: W[5], w: 100 * Math.abs(W[0]), h: 100 * Math.abs(W[3]) }; }
  if (!b) return null;
  const g = it.fx.length ? 24 : 2;
  return { x0: b.x - g, y0: b.y - g, x1: b.x + b.w + g, y1: b.y + b.h + g };
}
function rebuild() {
  stats = [];
  const visit = (items: Item[], M: number[]) => {
    for (const it of items) {
      if (!it.visible) continue;
      if (it.type === 'group') {
        const gm = it.m as number[];
        const W = [M[0] * gm[0] + M[2] * gm[1], M[1] * gm[0] + M[3] * gm[1], M[0] * gm[2] + M[2] * gm[3], M[1] * gm[2] + M[3] * gm[3], M[0] * gm[4] + M[2] * gm[5] + M[4], M[1] * gm[4] + M[3] * gm[5] + M[5]];
        visit(it.children, W);
        if (it.fx.length) { const wb = weightOf(it); const kids = stats.slice(-it.children.length); if (kids.length) stats.push({ x0: Math.min(...kids.map(k => k.x0)), y0: Math.min(...kids.map(k => k.y0)), x1: Math.max(...kids.map(k => k.x1)), y1: Math.max(...kids.map(k => k.y1)), w: wb.w - 1, fx: wb.fx }); }
        continue;
      }
      const b = boundsOf(it, M); if (!b) continue;
      const { w, fx } = weightOf(it);
      stats.push({ ...b, w, fx });
    }
  };
  for (const l of store.page.layers) if (l.visible) visit(l.items, [1, 0, 0, 1, 0, 0]);
  // a very different drawing (another page, a big paste or delete): what was measured no longer applies
  const total = stats.reduce((t, st) => t + st.w * (1 + st.fx), 0);
  if (statPage !== store.page.id || total > lastTotal * 2 + 20 || total < lastTotal * 0.5 - 20) { astats.clear(); pressureV = 0; }
  lastTotal = total;
  dirty = false; statPage = store.page.id; lastKey = '';
}
store.on(w => { if (w === 'doc' || w === 'pages') dirty = true; });

/** Weighted visible megapixels and objects for a view (and optionally only some objects' area). */
function visibleCost(v = store.view, only?: (s: Stat, i: number) => boolean) {
  if (dirty || statPage !== store.page.id) rebuild();
  const W = (stageSize().w || 1200), H = (stageSize().h || 800), dpr = window.devicePixelRatio || 1;
  let area = 0, objs = 0;
  stats.forEach((s, i) => {
    if (only && !only(s, i)) return;
    const x0 = Math.max(0, s.x0 * v.zoom + v.x), y0 = Math.max(0, s.y0 * v.zoom + v.y);
    const x1 = Math.min(W, s.x1 * v.zoom + v.x), y1 = Math.min(H, s.y1 * v.zoom + v.y);
    if (x1 <= x0 || y1 <= y0) return;
    area += ((x1 - x0) * (y1 - y0) * dpr * dpr / 1e6) * s.w;
    objs += 1 + s.fx * 3;
  });
  return { area, objs };
}
const msFor = (c: { area: number; objs: number }) => scale * (A * c.area + B * c.objs);

/** Predicted time (ms) to repaint everything visible at the current (or given) view. */
export function predictRepaint(v = store.view): number {
  const key = `${v.zoom.toFixed(4)}|${Math.round(v.x)}|${Math.round(v.y)}|${dirty}|${store.page.id}`;
  if (key !== lastKey) { lastCost = visibleCost(v); lastKey = key; }
  return msFor(lastCost) + decayP();
}
let aheadKey = '', aheadMs = 0;
function predictAhead(v: typeof store.view): number {
  const key = `${v.zoom.toFixed(4)}|${Math.round(v.x)}|${Math.round(v.y)}|${dirty}|${store.page.id}`;
  if (key !== aheadKey) { aheadMs = msFor(visibleCost(v)); aheadKey = key; }
  return aheadMs + decayP();
}
/**
 * Estimated time (ms) one effect adds to a full repaint of the visible part of a box (page units) at the current
 * zoom: its per-pixel weight × the pixels it covers, with the same calibration as the repaint prediction. Blurs
 * grow with their radius; Light Shafts are drawn from a cached bitmap in the editor (cheap after the first time).
 */
export function effectCostMs(e: Effect, b: { x: number; y: number; w: number; h: number }, v = store.view): number {
  const W = stageSize().w || 1200, H = stageSize().h || 800, dpr = window.devicePixelRatio || 1;
  const x0 = Math.max(0, b.x * v.zoom + v.x), y0 = Math.max(0, b.y * v.zoom + v.y), x1 = Math.min(W, (b.x + b.w) * v.zoom + v.x), y1 = Math.min(H, (b.y + b.h) * v.zoom + v.y);
  if (x1 <= x0 || y1 <= y0) return 0;
  const mp = ((x1 - x0) * (y1 - y0) * dpr * dpr) / 1e6;
  const r = +(e.p.blur ?? e.p.radius ?? e.p.r ?? e.p.soft ?? 0) || 0;
  const wgt = (FX_W[e.type] ?? 2) * (1 + Math.min(3, (r * v.zoom) / 40));
  return scale * A * mp * wgt;
}
/** Predicted time to repaint only the selected objects (what a scale/rotate preview repaints). */
export function predictSelectionRepaint(): number {
  if (dirty || statPage !== store.page.id) rebuild();
  // selection stats aren't indexed by id: approximate with the objects under the selection's bounds
  const b = store.selectionBounds(); if (!b) return 0;
  const c = visibleCost(store.view, s => s.x1 >= b.x && s.x0 <= b.x + b.w && s.y1 >= b.y && s.y0 <= b.y + b.h && (s.x1 - s.x0) * (s.y1 - s.y0) <= b.w * b.h * 1.05);
  return msFor(c) + decayP() * 0.5;
}

// ---------- learning from what actually happens ----------
/** Called right after a full repaint was triggered: measures how long the frame took and calibrates. */
let pendingMeasure = false;
/*
 * Stalls seen right after a view repaint (the frame that shows the redrawn view). The browser already draws
 * big repaints in tiles over several frames, so deferring detail only pays off once a real stall was seen.
 */
let stallUntil = 0;
export const repaintsStall = () => store.prefs.perfMode !== 'quality' && performance.now() < stallUntil;
export function noteRepaint(calibrate = true) {
  if (store.prefs.perfMode === 'quality' || pendingMeasure) return;
  if (!calibrate) {
    pendingMeasure = true;
    requestAnimationFrame(t1 => requestAnimationFrame(t2 => { pendingMeasure = false; if (t2 - t1 > 30 && t2 - t1 < 2000) stallUntil = performance.now() + 20000; }));
    return;
  }
  if (store.prefs.perfMode !== 'dynamic') return;
  const predicted = msFor(visibleCost());
  pendingMeasure = true;
  // the repaint lands in the next frame: its cost shows up as that frame running past one vsync
  requestAnimationFrame(t1 => requestAnimationFrame(t2 => {
    pendingMeasure = false;
    if (t2 - t1 > 30 && t2 - t1 < 2000) stallUntil = performance.now() + 20000;
    const measured = Math.max(0, t2 - t1 - 16.7);
    if (t2 - t1 > 2000) return;
    if (predicted < 3 && measured < 3) return; // both tiny: nothing to learn
    const ratio = Math.max(0.25, Math.min(4, (measured + 0.5) / (predicted + 0.5)));
    scale = Math.max(0.02, Math.min(20, scale * Math.pow(ratio, 0.35)));
  }));
}
/*
 * The app's own background jobs (thumbnails, autosave, warm-up, pattern bitmaps) run in idle time but can
 * still make the next frame late. Those frames say nothing about how the current action performs, so they're
 * left out (otherwise a thumbnail update could switch on visual shortcuts for panning).
 */
let bgAt = 0;
export function noteBackgroundWork() { bgAt = performance.now(); }
export const backgroundSince = (t: number) => bgAt >= t;
/** Called with measured frame times during interactions: slow frames push the estimate up. */
export function noteFrame(ms: number, a: PerfAction | null) {
  lastDt = ms;
  if (store.prefs.perfMode !== 'dynamic' || ms > 500) return; // a one-off stall isn't a frame rate
  if (a) noteActionFrame(a, ms);
  // only frames slower than the model expects say it's wrong
  const p = decayP();
  // (only view actions say something about view repaints; slow drawing or editing has its own causes)
  if ((a === 'pan' || a === 'zoom' || !a) && ms > 20 && ms - 16.7 > msFor(lastCost) * 1.25) pressureV = Math.min(60, p + (ms - 20) * 0.5);
}

// ---------- what the user is doing, and how it feels ----------
/*
 * Frame times are attributed to the action in progress, so each action is judged on its own: panning can
 * be struggling while drawing is fine. "How it feels" is the frame interval the user actually sees
 * (smoothed) and how often a frame is visibly late (jank).
 */
export type PerfAction = 'pan' | 'zoom' | 'move' | 'transform' | 'draw' | 'edit';
export const ACTION_LABEL: Record<PerfAction, string> = { pan: 'panning', zoom: 'zooming', move: 'moving', transform: 'scaling/rotating', draw: 'drawing', edit: 'editing' };
let action: PerfAction | null = null, actionT = 0;
export function noteAction(a: PerfAction) { action = a; actionT = performance.now(); }
export const currentAction = (): PerfAction | null => (performance.now() - actionT < 350 ? action : null);
interface AStat { ms: number; jank: number; n: number; t: number }
const astats = new Map<PerfAction, AStat>();
function noteActionFrame(a: PerfAction, ms: number) {
  const st = astats.get(a) || { ms: 16.7, jank: 0, n: 0, t: 0 };
  const k = st.n < 10 ? 0.3 : 0.12;
  st.ms = st.ms * (1 - k) + Math.min(ms, 250) * k;
  st.jank = st.jank * 0.94 + (ms > 25 ? 0.06 : 0);
  st.n++; st.t = performance.now();
  astats.set(a, st);
}
/** Is this action visibly struggling (recently, with enough frames seen to judge)? */
function struggling(a: PerfAction): boolean {
  const st = astats.get(a);
  if (!st || st.n < 6 || performance.now() - st.t > 20000) return false;
  return st.ms > 21 || st.jank > 0.18;
}
/** How each action has felt recently (frames per second as seen, share of late frames). */
export function perceived(): { a: PerfAction; fps: number; late: number }[] {
  const now = performance.now();
  return [...astats.entries()].filter(([, s]) => s.n >= 6 && now - s.t < 60000).map(([a, s]) => ({ a, fps: Math.round(1000 / Math.max(s.ms, 16.7)), late: Math.round(s.jank * 100) }));
}
/*
 * How many ms of drawing to allow in one frame for progressive drawing: little while an action is in
 * progress (the gesture comes first), more when idle, and less again if frames are coming in late.
 */
let lastDt = 16.7;
export function revealBudget(): number {
  const a = currentAction();
  let b = a ? 4 : 9;
  if (lastDt > 24) b *= 0.5; else if (lastDt < 18) b *= 1.2;
  return b;
}
/** Predicted ms for drawing one object covering `devicePx` device pixels (full, or without its effects). */
export function unitCost(it: Item, devicePx: number, withFx = true): number {
  const { w, fx } = weightOf(it);
  const ww = withFx ? w : Math.max(1, w - fxWeight(it));
  return scale * (A * (devicePx / 1e6) * ww + B * (1 + (withFx ? fx * 3 : 0)));
}
function fxWeight(it: Item): number { let w = 0; it.fx.forEach(e => { if (e.on) w += FX_W[e.type] ?? 2; }); return w; }

// ---------- decisions ----------
const on = new Set<PerfFeature>();
const lastNeeded = new Map<PerfFeature, number>();
/** Should this visual-affecting optimisation be on right now? */
export function perfOn(f: PerfFeature): boolean {
  const mode = store.prefs.perfMode;
  if (mode === 'optimized') return true;
  if (mode !== 'dynamic') return false;
  // hysteresis: turn on above the budget; off only once it has stayed well below it for HOLD ms
  const decide = (cost: number, budget: number) => {
    const now = performance.now();
    if (cost > budget) { on.add(f); lastNeeded.set(f, now); }
    else if (cost < budget * 0.5 && now - (lastNeeded.get(f) ?? 0) > HOLD) on.delete(f);
    return on.has(f);
  };
  switch (f) {
    case 'zoomPreview': {
      // look one zoom-out step ahead: zooming out shows more of the page, so get ready before it lags
      const v = store.view;
      const cx = (stageSize().w || 1200) / 2, cy = (stageSize().h || 800) / 2, k = 1 / 1.5;
      const ahead = { ...v, zoom: v.zoom * k, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
      return decide(struggling('zoom') ? Infinity : Math.max(predictRepaint(), predictAhead(ahead)), BUDGET);
    }
    case 'transformPreview': return decide(struggling('transform') ? Infinity : predictSelectionRepaint() * 1.3, BUDGET); // a scaled-up selection costs more
    case 'progressive':
      // a repaint of the view (after a pan reaches undrawn area, or a zoom) would be slow: spread it out
      return decide(struggling('pan') || struggling('zoom') ? Infinity : predictRepaint(), BUDGET);
    case 'litePreviews': {
      // a thumbnail repaints the whole page at once: lots of effects make that slow
      if (dirty || statPage !== store.page.id) rebuild();
      const fx = stats.reduce((a, s) => a + s.fx, 0);
      return decide(struggling('draw') || struggling('move') || struggling('edit') ? Infinity : fx * 1.5 + stats.length * 0.05, 30);
    }
    case 'deferThumbs': {
      if (dirty || statPage !== store.page.id) rebuild();
      return decide(struggling('draw') || struggling('edit') ? Infinity : stats.length + stats.reduce((a, s) => a + s.fx, 0) * 4, 300);
    }
  }
}
/** Which optimisations Dynamic mode currently has switched on (for the status bar). */
export function activePerf(): PerfFeature[] { return PERF_FEATURES.map(x => x.k).filter(k => perfOn(k)); }
export const perfDebug = () => ({ actions: perceived(), action: currentAction(), scale, pressure: decayP(), predict: predictRepaint(), selection: predictSelectionRepaint(), on: activePerf(), cost: visibleCost() });
(window as any).tpPerf = perfDebug;
(window as any).tpPerfStall = () => { stallUntil = performance.now() + 20000; };
(window as any).tpPerfFrame = noteFrame;
