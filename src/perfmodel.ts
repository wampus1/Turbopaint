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
import { itemSub, subBounds, transformSub } from './geom';

export type PerfFeature = 'zoomPreview' | 'transformPreview' | 'litePreviews' | 'deferThumbs';
export const PERF_FEATURES: { k: PerfFeature; label: string }[] = [
  { k: 'zoomPreview', label: 'GPU-scaled zoom preview' },
  { k: 'transformPreview', label: 'GPU-scaled scale/rotate preview' },
  { k: 'litePreviews', label: 'Simplified thumbnails & navigator' },
  { k: 'deferThumbs', label: 'Thumbnails drawn when idle' },
];

/** Relative paint cost per pixel of each effect (blur-like ≈ several passes, noise is computed per pixel). */
const FX_W: Record<string, number> = {
  dropShadow: 4, innerShadow: 5, outerGlow: 6, innerGlow: 5, bevel: 7, blur: 4, motionBlur: 5, outline: 3,
  longShadow: 9, noise: 9, texture: 10, edgeWear: 9, stipple: 8, distort: 9, pattern: 3,
  posterize: 1.5, colorOverlay: 1, adjust: 1,
};
interface Stat { x0: number; y0: number; x1: number; y1: number; w: number; fx: number }
let stats: Stat[] = [];
let dirty = true, statPage = '';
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

function weightOf(it: Item): { w: number; fx: number } {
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
  if (it.type === 'path') b = subBounds(transformSub(itemSub(it as PathItem), W as any));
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
  dirty = false; statPage = store.page.id; lastKey = '';
}
store.on(w => { if (w === 'doc' || w === 'pages') dirty = true; });

/** Weighted visible megapixels and objects for a view (and optionally only some objects' area). */
function visibleCost(v = store.view, only?: (s: Stat, i: number) => boolean) {
  if (dirty || statPage !== store.page.id) rebuild();
  const stage = document.querySelector('.stage') as HTMLElement | null;
  const W = stage?.clientWidth || 1200, H = stage?.clientHeight || 800, dpr = window.devicePixelRatio || 1;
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
export function noteRepaint() {
  if (store.prefs.perfMode !== 'dynamic' || pendingMeasure) return;
  const predicted = msFor(visibleCost());
  pendingMeasure = true;
  // the repaint lands in the next frame: its cost shows up as that frame running past one vsync
  requestAnimationFrame(t1 => requestAnimationFrame(t2 => {
    pendingMeasure = false;
    const measured = Math.max(0, t2 - t1 - 16.7);
    if (t2 - t1 > 2000) return;
    if (predicted < 3 && measured < 3) return; // both tiny: nothing to learn
    const ratio = Math.max(0.25, Math.min(4, (measured + 0.5) / (predicted + 0.5)));
    scale = Math.max(0.02, Math.min(20, scale * Math.pow(ratio, 0.35)));
  }));
}
/** Called with measured frame times during interactions: slow frames push the estimate up. */
export function noteFrame(ms: number) {
  if (store.prefs.perfMode !== 'dynamic' || ms > 500) return; // a one-off stall isn't a frame rate
  // only frames slower than the model expects say it's wrong
  const p = decayP();
  if (ms > 20 && ms - 16.7 > msFor(lastCost) * 1.25) pressureV = Math.min(60, p + (ms - 20) * 0.5);
}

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
      const v = store.view, st = document.querySelector('.stage') as HTMLElement | null;
      const cx = (st?.clientWidth || 1200) / 2, cy = (st?.clientHeight || 800) / 2, k = 1 / 1.5;
      const ahead = { ...v, zoom: v.zoom * k, x: cx - (cx - v.x) * k, y: cy - (cy - v.y) * k };
      return decide(Math.max(predictRepaint(), predictAhead(ahead)), BUDGET);
    }
    case 'transformPreview': return decide(predictSelectionRepaint() * 1.3, BUDGET); // a scaled-up selection costs more
    case 'litePreviews': {
      // a thumbnail repaints the whole page at once: lots of effects make that slow
      if (dirty || statPage !== store.page.id) rebuild();
      const fx = stats.reduce((a, s) => a + s.fx, 0);
      return decide(fx * 1.5 + stats.length * 0.05, 30);
    }
    case 'deferThumbs': {
      if (dirty || statPage !== store.page.id) rebuild();
      return decide(stats.length + stats.reduce((a, s) => a + s.fx, 0) * 4, 300);
    }
  }
}
/** Which optimisations Dynamic mode currently has switched on (for the status bar). */
export function activePerf(): PerfFeature[] { return PERF_FEATURES.map(x => x.k).filter(k => perfOn(k)); }
export const perfDebug = () => ({ scale, pressure: decayP(), predict: predictRepaint(), selection: predictSelectionRepaint(), on: [...on], cost: visibleCost() });
(window as any).tpPerf = perfDebug;
