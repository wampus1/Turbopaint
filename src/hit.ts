import { drawSub } from './modifiers';
// Shape-accurate picking. The browser's own hit test (elementsFromPoint) is already exact for what's drawn,
// but it gives up on anything thinner than a pixel or two, and boxes were used everywhere else (hover outline,
// marquee, lasso). This module keeps flattened world-space outlines of every visible object so:
//   - hovering/clicking near a thin line, a small object or a shape's edge picks it within a few screen pixels,
//   - the hover highlight follows the object's real outline,
//   - marquee and lasso select only what they actually touch.
import { store } from './store';
import { itemSig } from './fastjson';
import { Item, Mat, PathItem, SubPath } from './model';
import { Pt, Rect, itemSub, mul, rectCorners, inPoly } from './geom';

export interface Outline { closed: boolean; pts: Pt[] }
interface Leaf {
  id: string;
  path: string[]; // ancestor group ids, outermost first
  layerLocked: boolean;
  locked: boolean; // item or an ancestor
  /** flattened outlines: built the first time something looks closer than the box (see polysOf) */
  polys: Outline[] | null;
  make: (() => Outline[]) | null;
  filled: boolean;
  half: number; // half the stroke width, in world units
  box: Rect;
}

const ap = (m: Mat, x: number, y: number): Pt => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
/** Flattens bezier subpaths into world-space polylines (segments subdivided by screen size at build time). */
function flatten(sub: SubPath[], M: Mat, tol: number): Outline[] {
  const out: Outline[] = [];
  for (const s of sub) {
    const p = s.pts; if (!p.length) continue;
    const pts: Pt[] = [ap(M, p[0].x, p[0].y)];
    const n = s.closed ? p.length : p.length - 1;
    for (let i = 0; i < n; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      const B = ap(M, b.x, b.y);
      if (!a.ox && !a.oy && !b.ix && !b.iy) { pts.push(B); continue; }
      const A = ap(M, a.x, a.y), C1 = ap(M, a.x + a.ox, a.y + a.oy), C2 = ap(M, b.x + b.ix, b.y + b.iy);
      const len = Math.hypot(C1.x - A.x, C1.y - A.y) + Math.hypot(C2.x - C1.x, C2.y - C1.y) + Math.hypot(B.x - C2.x, B.y - C2.y);
      const steps = Math.max(2, Math.min(64, Math.ceil(len / tol)));
      for (let k = 1; k <= steps; k++) {
        const t = k / steps, u = 1 - t;
        pts.push({ x: u * u * u * A.x + 3 * u * u * t * C1.x + 3 * u * t * t * C2.x + t * t * t * B.x, y: u * u * u * A.y + 3 * u * u * t * C1.y + 3 * u * t * t * C2.y + t * t * t * B.y });
      }
    }
    out.push({ closed: s.closed, pts });
  }
  return out;
}
/** Flattened outlines, reused per point list while its points, placement and detail are unchanged. */
const flatCache = new WeakMap<object, { k: string; polys: Outline[] }>();
function flattenCached(sub: SubPath[], M: Mat, tol: number): Outline[] {
  let a = 0, n = 0;
  for (const s of sub) for (const p of s.pts) { a += p.x * 1.31 + p.y * 1.73 + (p.ix || 0) * 2.1 + (p.oy || 0) * 0.7; n++; }
  const k = `${n}:${a}:${M.join(',')}:${Math.round(Math.log2(tol) * 2)}`;
  const e = flatCache.get(sub);
  if (e && e.k === k) return e.polys;
  const polys = flatten(sub, M, tol);
  flatCache.set(sub, { k, polys });
  return polys;
}
const boxOf = (polys: Outline[]): Rect => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const o of polys) for (const p of o.pts) { if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};

let leaves: Leaf[] = [];
let dirty = true, builtPage = '', builtZoom = 0;
store.on(w => { if (w === 'doc' || w === 'pages') dirty = true; });

/** Bounds of a path's points and handles in world space (they contain the curve): no flattening needed. */
function ctrlBox(sub: SubPath[], M: Mat): Rect | null {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x: number, y: number) => { const X = M[0] * x + M[2] * y + M[4], Y = M[1] * x + M[3] * y + M[5]; if (X < x0) x0 = X; if (X > x1) x1 = X; if (Y < y0) y0 = Y; if (Y > y1) y1 = Y; };
  for (const s of sub) for (const p of s.pts) { add(p.x, p.y); if (p.ix || p.iy) add(p.x + p.ix, p.y + p.iy); if (p.ox || p.oy) add(p.x + p.ox, p.y + p.oy); }
  return x0 <= x1 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}
function leafGeom(it: Item, W: Mat): { polys: Outline[] | null; make: (() => Outline[]) | null; box: Rect; filled: boolean; half: number } | null {
  const sc = Math.sqrt(Math.abs(W[0] * W[3] - W[1] * W[2])) || 1;
  if (it.type === 'path') {
    const filled = it.fill.t !== 'none';
    const stroked = it.stroke.t !== 'none' && it.sw > 0;
    if (!filled && !stroked) return null;
    const sub = drawSub(it as PathItem), box = ctrlBox(sub, W);
    if (!box) return null;
    // flattened only when needed, finely enough for ~1 screen px accuracy at the zoom it's built for
    const tol = Math.max(0.5 / store.view.zoom, 1e-3);
    return { polys: null, make: () => flattenCached(sub, W, tol), box, filled, half: stroked ? it.sw * sc / 2 : 0 };
  }
  // text, images, symbols: their drawn box (measured from the DOM), transformed
  const el = document.getElementById('el-' + it.id) as unknown as SVGGraphicsElement | null;
  let b: DOMRect | null = null;
  try { b = el?.getBBox?.() ?? null; } catch { b = null; }
  if (!b || (!b.width && !b.height)) return null;
  const polys = [{ closed: true, pts: rectCorners({ x: b.x, y: b.y, w: b.width, h: b.height }, W) }];
  return { polys, make: null, box: boxOf(polys), filled: true, half: 0 };
}
function polysOf(l: Leaf): Outline[] {
  if (!l.polys) { l.polys = l.make ? l.make() : []; l.make = null; }
  return l.polys;
}
/** Each top-level object's leaves, reused while the object (and the detail they were built for) is unchanged. */
const topCache = new WeakMap<object, { key: string; leaves: Leaf[] }>();
function rebuild() {
  leaves = [];
  const zb = Math.round(Math.log2(store.view.zoom) * 2);
  const visit = (items: Item[], M: Mat, path: string[], layerLocked: boolean, locked: boolean) => {
    for (const it of items) {
      if (!it.visible) continue;
      const W = mul(M, it.m);
      if (it.type === 'group') { visit(it.children, W, [...path, it.id], layerLocked, locked || it.locked); continue; }
      if (it.clip) continue; // drawn through its base's mask: picking it means picking the base
      const g = leafGeom(it, W); if (!g || (g.polys && !g.polys.length)) continue;
      const box = g.box;
      leaves.push({ id: it.id, path, layerLocked, locked: locked || it.locked, polys: g.polys, make: g.make, filled: g.filled, half: g.half, box: { x: box.x - g.half, y: box.y - g.half, w: box.w + g.half * 2, h: box.h + g.half * 2 } });
    }
  };
  for (const l of store.page.layers) {
    if (!l.visible) continue;
    for (const it of l.items) {
      // after an edit, only the objects that changed are flattened again
      const key = itemSig(it) + '|' + l.locked + '|' + zb;
      const c = topCache.get(it);
      if (c && c.key === key) { for (const lf of c.leaves) leaves.push(lf); continue; }
      const start = leaves.length;
      visit([it], [1, 0, 0, 1, 0, 0], [], l.locked, false);
      topCache.set(it, { key, leaves: leaves.slice(start) });
    }
  }
  dirty = false; builtPage = store.page.id; builtZoom = store.view.zoom;
}
function ensure() {
  // rebuild after edits, and when zoom changed a lot (curve flattening is tuned to screen size)
  const z = store.view.zoom;
  if (dirty || builtPage !== store.page.id || z > builtZoom * 2.5 || z < builtZoom / 4) rebuild();
}

function segDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  let t = l ? ((p.x - a.x) * dx + (p.y - a.y) * dy) / l : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
/** Distance from a world point to what's drawn of a leaf: 0 inside its fill, else to the stroke/edge. */
function leafDist(l: Leaf, p: Pt): number {
  if (l.filled && insideFill(l, p)) return 0;
  let d = Infinity;
  for (const o of polysOf(l)) {
    const q = o.pts, n = o.closed ? q.length : q.length - 1;
    for (let i = 0; i < n; i++) { const e = segDist(p, q[i], q[(i + 1) % q.length]); if (e < d) d = e; }
    if (q.length === 1) d = Math.min(d, Math.hypot(p.x - q[0].x, p.y - q[0].y));
  }
  return Math.max(0, d - l.half);
}
function insideFill(l: Leaf, p: Pt): boolean {
  // nonzero winding over all subpaths (open subpaths are filled as if closed, like SVG)
  let w = 0;
  for (const o of polysOf(l)) {
    const q = o.pts;
    for (let i = 0, j = q.length - 1; i < q.length; j = i++) {
      const a = q[j], b = q[i];
      if (a.y <= p.y) { if (b.y > p.y && (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y) > 0) w++; }
      else if (b.y <= p.y && (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y) < 0) w--;
    }
  }
  return w !== 0;
}

/** Resolves a leaf to what a click should pick (the scope-level item, or the leaf itself when deep). */
function resolve(l: Leaf, deep: boolean): string | null {
  if (deep) return l.id;
  if (store.scope) { const i = l.path.indexOf(store.scope); if (i < 0) return null; return i + 1 < l.path.length ? l.path[i + 1] : l.id; }
  return l.path.length ? l.path[0] : l.id;
}

/**
 * The object nearest a world point within `tolPx` screen pixels (exact hits are handled by the DOM first).
 * Ties go to the one drawn on top.
 */
export function nearestAt(p: Pt, tolPx: number, opts: { deep?: boolean; includeLocked?: boolean } = {}): string | null {
  ensure();
  const tol = tolPx / store.view.zoom;
  let best: string | null = null, bestD = Infinity;
  for (let i = leaves.length - 1; i >= 0; i--) {
    const l = leaves[i], b = l.box;
    if (p.x < b.x - tol || p.x > b.x + b.w + tol || p.y < b.y - tol || p.y > b.y + b.h + tol) continue;
    if (!opts.includeLocked && (l.locked || l.layerLocked)) continue;
    const d = leafDist(l, p);
    if (d <= tol && d < bestD - 1e-9) { const r = resolve(l, !!opts.deep); if (r && store.find(r)) { best = r; bestD = d; if (d === 0) break; } }
  }
  return best;
}

/** World-space outlines of an item (all of a group's members), for drawing a precise hover highlight. */
export function outlinesOf(id: string): Outline[] {
  ensure();
  const out: Outline[] = [];
  for (const l of leaves) if (l.id === id || l.path.includes(id)) out.push(...polysOf(l));
  return out;
}

const segsCross = (a: Pt, b: Pt, c: Pt, d: Pt) => {
  const o = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
};
/** Does a leaf's drawn shape touch a closed region (given as a polygon)? */
function leafTouches(l: Leaf, region: Pt[], rb: Rect): boolean {
  const b = l.box;
  if (b.x > rb.x + rb.w || b.x + b.w < rb.x || b.y > rb.y + rb.h || b.y + b.h < rb.y) return false;
  for (const o of polysOf(l)) {
    const q = o.pts;
    if (q.some(p => inPoly(p, region))) return true; // a point of the shape inside the region
    const n = o.closed ? q.length : q.length - 1;
    for (let i = 0; i < n; i++) {
      const a = q[i], c = q[(i + 1) % q.length];
      for (let j = 0, k = region.length - 1; j < region.length; k = j++) if (segsCross(a, c, region[k], region[j])) return true;
    }
  }
  // the region lies wholly inside a filled shape
  return l.filled && insideFill(l, region[0]);
}
/** Scope-level items whose drawn shape touches a marquee rectangle or lasso loop. */
export function touching(region: Pt[], scopeIds: Set<string>): string[] {
  ensure();
  const xs = region.map(p => p.x), ys = region.map(p => p.y);
  const rb = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  const hits = new Set<string>();
  for (const l of leaves) {
    if (l.locked || l.layerLocked) continue;
    const r = resolve(l, false);
    if (!r || !scopeIds.has(r) || hits.has(r)) continue;
    if (leafTouches(l, region, rb)) hits.add(r);
  }
  return [...hits];
}
