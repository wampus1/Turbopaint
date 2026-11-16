import { store } from './store';
import { Pt, Rect } from './geom';

export interface Guide { x1: number; y1: number; x2: number; y2: number }
interface Cands { xs: number[]; ys: number[] }
let cache: { key: string; c: Cands } | null = null;

function candidates(exclude: Set<string>): Cands {
  const key = store.page.id + '|' + [...exclude].join() + '|' + store.view.zoom;
  if (cache && cache.key === key) return cache.c;
  const p = store.page;
  const xs = [0, p.w / 2, p.w], ys = [0, p.h / 2, p.h];
  (p.guides || []).forEach(g => (g.o === 'v' ? xs : ys).push(g.v));
  if (store.prefs.snapObjects) {
    for (const { item } of store.allItemsFlat()) {
      if (exclude.has(item.id) || !item.visible) continue;
      const b = store.bounds(item.id); if (!b) continue;
      xs.push(b.x, b.x + b.w / 2, b.x + b.w); ys.push(b.y, b.y + b.h / 2, b.y + b.h);
    }
  }
  const c = { xs, ys };
  cache = { key, c };
  return c;
}
export function invalidateSnap() { cache = null; }
store.on(w => { if (w === 'doc') cache = null; });

export let guides: Guide[] = [];
export function clearGuides() { guides = []; }

const thr = () => 6 / store.view.zoom;
function nearest(v: number, list: number[]): number | null {
  let best: number | null = null, bd = thr();
  for (const c of list) { const d = Math.abs(c - v); if (d < bd) { bd = d; best = c; } }
  return best;
}

/** Snap a single point. */
export function snapPoint(p: Pt, exclude: string[] = [], disable = false): Pt {
  guides = [];
  if (disable) return p;
  let { x, y } = p;
  if (store.prefs.snapGrid) {
    const g = store.prefs.gridSize;
    x = Math.round(x / g) * g; y = Math.round(y / g) * g;
    return { x, y };
  }
  const c = candidates(new Set(exclude));
  const sx = nearest(x, c.xs), sy = nearest(y, c.ys);
  const pg = store.page;
  if (sx !== null) { x = sx; guides.push({ x1: sx, y1: -1e4, x2: sx, y2: 1e4 }); }
  if (sy !== null) { y = sy; guides.push({ x1: -1e4, y1: sy, x2: 1e4, y2: sy }); }
  if (store.prefs.snapPixel) { x = Math.round(x); y = Math.round(y); }
  void pg;
  return { x, y };
}

/** Snap a moving rectangle; returns the correction to apply. */
export function snapRect(r: Rect, exclude: string[], disable = false): { dx: number; dy: number } {
  guides = [];
  if (disable) return { dx: 0, dy: 0 };
  if (store.prefs.snapGrid) {
    const g = store.prefs.gridSize;
    return { dx: Math.round(r.x / g) * g - r.x, dy: Math.round(r.y / g) * g - r.y };
  }
  const c = candidates(new Set(exclude));
  const t = thr();
  let bx: { d: number; v: number; at: number } | null = null, by: { d: number; v: number; at: number } | null = null;
  for (const at of [r.x, r.x + r.w / 2, r.x + r.w]) for (const v of c.xs) {
    const d = Math.abs(v - at); if (d < t && (!bx || d < bx.d)) bx = { d, v, at };
  }
  for (const at of [r.y, r.y + r.h / 2, r.y + r.h]) for (const v of c.ys) {
    const d = Math.abs(v - at); if (d < t && (!by || d < by.d)) by = { d, v, at };
  }
  let dx = bx ? bx.v - bx.at : 0, dy = by ? by.v - by.at : 0;
  if (store.prefs.snapPixel) { dx = Math.round(r.x + dx) - r.x; dy = Math.round(r.y + dy) - r.y; }
  if (bx) guides.push({ x1: bx.v, y1: -1e4, x2: bx.v, y2: 1e4 });
  if (by) guides.push({ x1: -1e4, y1: by.v, x2: 1e4, y2: by.v });
  return { dx, dy };
}

export function guidesSvg(): string {
  return guides.map(g => {
    const a = store.worldToScreen({ x: g.x1, y: g.y1 }), b = store.worldToScreen({ x: g.x2, y: g.y2 });
    return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="ov-guide"/>`;
  }).join('');
}
