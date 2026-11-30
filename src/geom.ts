import { drawSub } from './modifiers';
import paper from 'paper';
import { subJSONKey } from './fastjson';
import { Mat, IDENTITY, PNode, SubPath, ShapeMeta, Item, PathItem } from './model';

export interface Pt { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }

paper.setup(new paper.Size(1, 1));
// paper.js is only used for geometry here: its view would otherwise handle every mouse move on the page
// (measuring the document each time, a forced layout per move)
paper.view.remove();
(paper as any).View._focused = null;
(paper.settings as any).insertItems = false;
export { paper };

// ---------- matrices ----------
export function mul(a: Mat, b: Mat): Mat {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}
export function inv(m: Mat): Mat {
  const det = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det,
    (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det];
}
export const ap = (m: Mat, x: number, y: number): Pt => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
export const apv = (m: Mat, x: number, y: number): Pt => ({ x: m[0] * x + m[2] * y, y: m[1] * x + m[3] * y });
export const translate = (x: number, y: number): Mat => [1, 0, 0, 1, x, y];
export const scaleM = (sx: number, sy: number, cx = 0, cy = 0): Mat => [sx, 0, 0, sy, cx - sx * cx, cy - sy * cy];
export function rotateM(a: number, cx = 0, cy = 0): Mat {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
}
export const isIdentity = (m: Mat) => m.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-9);
export function decompose(m: Mat) {
  const [a, b, c, d, e, f] = m;
  const sx = Math.hypot(a, b);
  const rot = Math.atan2(b, a);
  const det = a * d - b * c;
  const sy = det / (sx || 1e-12);
  const skew = Math.atan2(a * c + b * d, sx * sx) ; // tan(skew)*... approx
  return { tx: e, ty: f, sx, sy, rot, skew: Math.abs(a * c + b * d) / (sx * Math.abs(sy) || 1) };
}
export const matStr = (m: Mat) => `matrix(${m.map(v => +v.toFixed(5)).join(' ')})`;

// ---------- paths ----------
export const P = (x: number, y: number, ix = 0, iy = 0, ox = 0, oy = 0, k?: PNode['k']): PNode => ({ x, y, ix, iy, ox, oy, k });
// 3 decimals (rounding by multiplication: same digits as toFixed for drawing purposes, several times faster)
const f = (n: number) => Math.round(n * 1000) / 1000;

export function subToD(sub: SubPath[]): string {
  let d = '';
  for (const s of sub) {
    const p = s.pts; if (!p.length) continue;
    d += `M${f(p[0].x)} ${f(p[0].y)}`;
    const n = s.closed ? p.length : p.length - 1;
    for (let i = 0; i < n; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      if (!a.ox && !a.oy && !b.ix && !b.iy) d += `L${f(b.x)} ${f(b.y)}`;
      else d += `C${f(a.x + a.ox)} ${f(a.y + a.oy)} ${f(b.x + b.ix)} ${f(b.y + b.iy)} ${f(b.x)} ${f(b.y)}`;
    }
    if (s.closed) d += 'Z';
  }
  return d;
}

export function transformSub(sub: SubPath[], m: Mat): SubPath[] {
  return sub.map(s => ({
    closed: s.closed, pts: s.pts.map(p => {
      const q = ap(m, p.x, p.y), hi = apv(m, p.ix, p.iy), ho = apv(m, p.ox, p.oy);
      return { x: q.x, y: q.y, ix: hi.x, iy: hi.y, ox: ho.x, oy: ho.y, k: p.k };
    }),
  }));
}

function cubicExtrema(p0: number, p1: number, p2: number, p3: number, out: number[]) {
  const a = -p0 + 3 * p1 - 3 * p2 + p3, b = 2 * (p0 - 2 * p1 + p2), c = p1 - p0;
  const roots: number[] = [];
  if (Math.abs(a) < 1e-12) { if (Math.abs(b) > 1e-12) roots.push(-c / b); }
  else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) { const s = Math.sqrt(disc); roots.push((-b + s) / (2 * a), (-b - s) / (2 * a)); }
  }
  for (const t of roots) if (t > 0 && t < 1) {
    const mt = 1 - t;
    out.push(mt * mt * mt * p0 + 3 * mt * mt * t * p1 + 3 * mt * t * t * p2 + t * t * t * p3);
  }
}
export function subBounds(sub: SubPath[], m?: Mat): Rect | null {
  const s2 = m ? transformSub(sub, m) : sub;
  const xs: number[] = [], ys: number[] = [];
  for (const s of s2) {
    const p = s.pts; const n = s.closed ? p.length : p.length - 1;
    p.forEach(q => { xs.push(q.x); ys.push(q.y); });
    for (let i = 0; i < n; i++) {
      const a = p[i], b = p[(i + 1) % p.length];
      cubicExtrema(a.x, a.x + a.ox, b.x + b.ix, b.x, xs);
      cubicExtrema(a.y, a.y + a.oy, b.y + b.iy, b.y, ys);
    }
  }
  if (!xs.length) return null;
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
/** Bounds of a point list, cached per list while its points are unchanged (long brush strokes are costly to measure). */
const boundsCache = new WeakMap<object, { k: string; r: Rect | null }>();
export function cachedSubBounds(sub: SubPath[]): Rect | null {
  // (the points' checksum is computed once per drawing version, shared with undo, render keys and thumbnails)
  const k = subJSONKey(sub);
  const e = boundsCache.get(sub);
  if (e && e.k === k) return e.r;
  const r = subBounds(sub);
  boundsCache.set(sub, { k, r });
  return r;
}
/**
 * The same shape with points closer than `tol` to the last kept one dropped (for thumbnails, where a long brush
 * stroke's hundreds of points are far below a pixel apart).
 */
export function decimateSub(sub: SubPath[], tol: number): SubPath[] {
  const t2 = tol * tol;
  return sub.map(s => {
    const pts = s.pts; if (pts.length < 8) return s;
    const out = [pts[0]];
    for (let i = 1; i < pts.length - 1; i++) { const q = out[out.length - 1], p = pts[i]; const dx = p.x - q.x, dy = p.y - q.y; if (dx * dx + dy * dy >= t2) out.push(p); }
    out.push(pts[pts.length - 1]);
    return { closed: s.closed, pts: out };
  });
}
/**
 * The part of a shape that can affect a rectangle (for tiles): polygon contours are clipped to it (keeps the
 * fill inside it exactly, for both fill rules), polylines keep only the stretches that cross it, curved
 * contours are kept whole, and contours entirely outside are dropped. The rectangle should include room for
 * outlines and effects; the new edges along it then lie outside what the tile shows.
 */
/** Each sub-path's point bounds (and whether it has curves), reused while the points are unchanged. */
const subBoxCache = new WeakMap<object, { k: string; b: { x0: number; y0: number; x1: number; y1: number; curved: boolean }[] }>();
function subBoxes(sub: SubPath[]) {
  const k = subJSONKey(sub);
  const c = subBoxCache.get(sub);
  if (c && c.k === k && c.b.length === sub.length) return c.b;
  const b = sub.map(s => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, curved = false;
    for (const p of s.pts) { if (p.x < x0) x0 = p.x; if (p.y < y0) y0 = p.y; if (p.x > x1) x1 = p.x; if (p.y > y1) y1 = p.y; if (p.ix || p.iy || p.ox || p.oy) curved = true; }
    return { x0, y0, x1, y1, curved };
  });
  subBoxCache.set(sub, { k, b });
  return b;
}
export function clipSubToRect(sub: SubPath[], r: Rect, tol = 0): SubPath[] {
  const x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  const out: SubPath[] = [];
  const node = (x: number, y: number): PNode => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0 });
  // (every tile asks this of every long path: the bounds come from a cache, not a pass over all points)
  const boxes = sub.length > 1 || (sub[0] && sub[0].pts.length > 32) ? subBoxes(sub) : null;
  for (let si = 0; si < sub.length; si++) {
    const s = sub[si];
    const pts = s.pts; if (!pts.length) continue;
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity, curved = false;
    if (boxes) { const q = boxes[si]; bx0 = q.x0; by0 = q.y0; bx1 = q.x1; by1 = q.y1; curved = q.curved; }
    else for (const p of pts) { if (p.x < bx0) bx0 = p.x; if (p.y < by0) by0 = p.y; if (p.x > bx1) bx1 = p.x; if (p.y > by1) by1 = p.y; if (p.ix || p.iy || p.ox || p.oy) curved = true; }
    if (curved) {
      // handles can bulge past the points a little: compare with some room
      const m = Math.max(bx1 - bx0, by1 - by0) * 0.3;
      if (bx1 + m < x0 || bx0 - m > x1 || by1 + m < y0 || by0 - m > y1) continue;
      if (!tol || (bx0 - m >= x0 && bx1 + m <= x1 && by0 - m >= y0 && by1 + m <= y1)) { out.push(s); continue; }
      // crosses the edge: as a polyline fine enough not to show (a fraction of a device pixel), then clipped
      out.push(...clipSubToRect([flattenContour(s, tol)], r));
      continue;
    }
    if (bx1 < x0 || bx0 > x1 || by1 < y0 || by0 > y1) continue;
    if (bx0 >= x0 && bx1 <= x1 && by0 >= y0 && by1 <= y1) { out.push(s); continue; }
    if (s.closed) {
      // Sutherland–Hodgman against the four edges
      let poly = pts.map(p => [p.x, p.y]);
      const clipEdge = (inside: (q: number[]) => boolean, cut: (a: number[], b: number[]) => number[]) => {
        const res: number[][] = [];
        for (let i = 0; i < poly.length; i++) {
          const a = poly[i], b = poly[(i + 1) % poly.length];
          const ia = inside(a), ib = inside(b);
          if (ia) res.push(a);
          if (ia !== ib) res.push(cut(a, b));
        }
        poly = res;
      };
      const atX = (x: number) => (a: number[], b: number[]) => [x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])];
      const atY = (y: number) => (a: number[], b: number[]) => [a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]), y];
      clipEdge(q => q[0] >= x0, atX(x0)); if (poly.length) clipEdge(q => q[0] <= x1, atX(x1));
      if (poly.length) clipEdge(q => q[1] >= y0, atY(y0)); if (poly.length) clipEdge(q => q[1] <= y1, atY(y1));
      if (poly.length >= 3) out.push({ closed: true, pts: poly.map(q => node(q[0], q[1])) });
    } else {
      // keep runs of segments that touch the rectangle
      const segHits = (a: PNode, b: PNode) => !(Math.max(a.x, b.x) < x0 || Math.min(a.x, b.x) > x1 || Math.max(a.y, b.y) < y0 || Math.min(a.y, b.y) > y1);
      let run: PNode[] = [];
      for (let i = 0; i < pts.length - 1; i++) {
        if (segHits(pts[i], pts[i + 1])) { if (!run.length) run.push(pts[i]); run.push(pts[i + 1]); }
        else if (run.length) { out.push({ closed: false, pts: run }); run = []; }
      }
      if (run.length) out.push({ closed: false, pts: run });
    }
  }
  return out;
}
/** A curved contour as straight segments, each within `tol` of the curve. */
export function flattenContour(s: SubPath, tol: number): SubPath {
  const p = s.pts, out: PNode[] = [];
  const node = (x: number, y: number): PNode => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0 });
  out.push(node(p[0].x, p[0].y));
  const n = s.closed ? p.length : p.length - 1;
  for (let i = 0; i < n; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    if (!a.ox && !a.oy && !b.ix && !b.iy) { out.push(node(b.x, b.y)); continue; }
    const c1x = a.x + a.ox, c1y = a.y + a.oy, c2x = b.x + b.ix, c2y = b.y + b.iy;
    // segments needed for this flatness (standard bound from the control polygon's second differences)
    const dd = Math.max(Math.hypot(a.x - 2 * c1x + c2x, a.y - 2 * c1y + c2y), Math.hypot(c1x - 2 * c2x + b.x, c1y - 2 * c2y + b.y));
    const steps = Math.max(1, Math.min(200, Math.ceil(Math.sqrt((3 * dd) / (4 * tol)))));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps, u = 1 - t;
      out.push(node(u * u * u * a.x + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * b.x, u * u * u * a.y + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * b.y));
    }
  }
  if (s.closed && out.length > 1) { const f = out[0], l = out[out.length - 1]; if (Math.abs(f.x - l.x) < 1e-9 && Math.abs(f.y - l.y) < 1e-9) out.pop(); }
  return { closed: s.closed, pts: out };
}
export function unionRect(a: Rect | null, b: Rect | null): Rect | null {
  if (!a) return b; if (!b) return a;
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}
export function rectCorners(r: Rect, m?: Mat): Pt[] {
  const c = [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h }];
  return m ? c.map(p => ap(m, p.x, p.y)) : c;
}
export function ptsBounds(pts: Pt[]): Rect {
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
export const rectsIntersect = (a: Rect, b: Rect) => a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
export const rectContains = (a: Rect, b: Rect) => b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;

// ---------- shapes ----------
const K = 0.5522847498;
export function shapeToSub(s: ShapeMeta): SubPath[] {
  if (s.k === 'rect') {
    const { w, h } = s; const lim = Math.min(Math.abs(w), Math.abs(h)) / 2;
    const r = s.r.map(v => Math.max(0, Math.min(v, lim)));
    if (r.every(v => v === 0)) return [{ closed: true, pts: [P(0, 0), P(w, 0), P(w, h), P(0, h)] }];
    const sx = Math.sign(w) || 1, sy = Math.sign(h) || 1;
    const pts: PNode[] = [];
    const corner = (cx: number, cy: number, rr: number, ax: number, ay: number, bx: number, by: number) => {
      // corner at (cx,cy); a = direction to previous edge, b = direction to next edge
      if (rr <= 0) { pts.push(P(cx, cy)); return; }
      pts.push(P(cx + ax * rr, cy + ay * rr, 0, 0, -ax * rr * K, -ay * rr * K));
      pts.push(P(cx + bx * rr, cy + by * rr, -bx * rr * K, -by * rr * K, 0, 0));
    };
    corner(0, 0, r[0], 0, sy, sx, 0);
    corner(w, 0, r[1], -sx, 0, 0, sy);
    corner(w, h, r[2], 0, -sy, -sx, 0);
    corner(0, h, r[3], sx, 0, 0, -sy);
    return [{ closed: true, pts }];
  }
  if (s.k === 'arrow') {
    const { w, h } = s, sh = h * Math.max(0.05, Math.min(1, s.sh)), hl = w * Math.max(0.05, Math.min(0.95, s.hl));
    const y0 = (h - sh) / 2, y1 = (h + sh) / 2, x = w - hl;
    return [{ closed: true, pts: [P(0, y0), P(x, y0), P(x, 0), P(w, h / 2), P(x, h), P(x, y1), P(0, y1)] }];
  }
  if (s.k === 'heart') {
    const { w, h } = s, q = (x: number, y: number, ix: number, iy: number, ox: number, oy: number) => P(x * w, y * h, ix * w, iy * h, ox * w, oy * h);
    return [{ closed: true, pts: [
      q(0.5, 0.25, 0, -0.15, 0, -0.15), q(0.25, 0, 0.1, 0, -0.15, 0), q(0, 0.3, 0, -0.18, 0, 0.25),
      q(0.5, 1, -0.2, -0.25, 0.2, -0.25), q(1, 0.3, 0, 0.25, 0, -0.18), q(0.75, 0, 0.15, 0, -0.1, 0)] }];
  }
  if (s.k === 'bubble') {
    // a rounded box with a tail from its bottom edge (the tail's foot stays on the edge wherever its tip goes)
    const { w, h } = s, bh = h * 0.78, r = Math.min(w, bh) * 0.22;
    const tip = Math.max(0, Math.min(1, s.tx)) * w;
    const foot = Math.max(r + w * 0.08, Math.min(w - r - w * 0.08, tip * 0.6 + w * 0.2)), half = w * 0.07;
    const pts: PNode[] = [];
    const corner = (cx: number, cy: number, ax: number, ay: number, bx: number, by: number) => {
      pts.push(P(cx + ax * r, cy + ay * r, 0, 0, -ax * r * K, -ay * r * K));
      pts.push(P(cx + bx * r, cy + by * r, -bx * r * K, -by * r * K, 0, 0));
    };
    corner(0, 0, 0, 1, 1, 0); corner(w, 0, -1, 0, 0, 1); corner(w, bh, 0, -1, -1, 0);
    pts.push(P(foot + half, bh), P(tip, h), P(foot - half, bh));
    corner(0, bh, 1, 0, 0, -1);
    return [{ closed: true, pts }];
  }
  if (s.k === 'ellipse' && s.a0 !== undefined && s.a1 !== undefined && Math.abs(s.a1 - s.a0) < 359.99) {
    // a slice of the ellipse: pie (wedge to the centre), chord (closed straight across) or an open arc
    const rx = s.w / 2, ry = s.h / 2, cx = rx, cy = ry;
    let t0 = (s.a0 * Math.PI) / 180, t1 = (s.a1 * Math.PI) / 180; while (t1 <= t0) t1 += 2 * Math.PI;
    const segs = Math.max(1, Math.ceil((t1 - t0) / (Math.PI / 2))), st = (t1 - t0) / segs, k = (4 / 3) * Math.tan(st / 4);
    const pts: PNode[] = [];
    for (let i = 0; i <= segs; i++) {
      const t = t0 + i * st, x = cx + rx * Math.cos(t), y = cy + ry * Math.sin(t), dx = -rx * Math.sin(t) * k, dy = ry * Math.cos(t) * k;
      pts.push(P(x, y, i ? -dx : 0, i ? -dy : 0, i < segs ? dx : 0, i < segs ? dy : 0, 'smooth'));
    }
    const mode = s.arc || 'pie';
    if (mode === 'pie') pts.push(P(cx, cy));
    return [{ closed: mode !== 'open', pts }];
  }
  if (s.k === 'ellipse') {
    const rx = s.w / 2, ry = s.h / 2, cx = rx, cy = ry;
    return [{ closed: true, pts: [
      P(cx, cy - ry, -rx * K, 0, rx * K, 0, 'sym'), P(cx + rx, cy, 0, -ry * K, 0, ry * K, 'sym'),
      P(cx, cy + ry, rx * K, 0, -rx * K, 0, 'sym'), P(cx - rx, cy, 0, ry * K, 0, -ry * K, 'sym')] }];
  }
  const n = Math.max(3, Math.round(s.n));
  const raw: Pt[] = [];
  if (s.k === 'polygon') for (let i = 0; i < n; i++) { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; raw.push({ x: s.r * Math.cos(a), y: s.r * Math.sin(a) }); }
  else for (let i = 0; i < n * 2; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / n; const rr = i % 2 ? s.ir : s.r;
    raw.push({ x: rr * Math.cos(a), y: rr * Math.sin(a) });
  }
  return [{ closed: true, pts: roundCorners(raw, s.cr) }];
}
export function roundCorners(raw: Pt[], cr: number): PNode[] {
  if (!cr) return raw.map(p => P(p.x, p.y));
  const out: PNode[] = [];
  const n = raw.length;
  for (let i = 0; i < n; i++) {
    const p = raw[i], a = raw[(i - 1 + n) % n], b = raw[(i + 1) % n];
    const la = Math.hypot(a.x - p.x, a.y - p.y), lb = Math.hypot(b.x - p.x, b.y - p.y);
    const r = Math.min(cr, la / 2, lb / 2);
    const ua = { x: (a.x - p.x) / la, y: (a.y - p.y) / la }, ub = { x: (b.x - p.x) / lb, y: (b.y - p.y) / lb };
    out.push(P(p.x + ua.x * r, p.y + ua.y * r, 0, 0, -ua.x * r * K, -ua.y * r * K));
    out.push(P(p.x + ub.x * r, p.y + ub.y * r, -ub.x * r * K, -ub.y * r * K, 0, 0));
  }
  return out;
}

// ---------- paper.js conversion ----------
export function toPaper(sub: SubPath[], m?: Mat, rule: 'nonzero' | 'evenodd' = 'nonzero'): paper.PathItem {
  const s2 = m ? transformSub(sub, m) : sub;
  const paths = s2.filter(s => s.pts.length).map(s => {
    const p = new paper.Path({ insert: false } as any);
    p.addSegments(s.pts.map(q => new paper.Segment(new paper.Point(q.x, q.y), new paper.Point(q.ix, q.iy), new paper.Point(q.ox, q.oy))));
    p.closed = s.closed;
    return p;
  });
  if (paths.length === 1) { (paths[0] as any).fillRule = rule; return paths[0]; }
  const c = new paper.CompoundPath({ children: paths, insert: false } as any);
  c.fillRule = rule;
  return c;
}
export function fromPaper(item: paper.Item | null): SubPath[] {
  if (!item) return [];
  const out: SubPath[] = [];
  const visit = (it: paper.Item) => {
    if (it instanceof paper.Path) {
      if (!it.segments.length) return;
      out.push({ closed: it.closed, pts: it.segments.map(s => ({
        x: s.point.x, y: s.point.y, ix: s.handleIn.x, iy: s.handleIn.y, ox: s.handleOut.x, oy: s.handleOut.y,
        k: s.handleIn.isZero() && s.handleOut.isZero() ? 'corner' : (s.handleIn.isCollinear(s.handleOut) ? 'smooth' : 'corner'),
      } as PNode)) });
    } else if (it.children) it.children.forEach(visit);
  };
  visit(item);
  return out;
}
export function itemSub(it: PathItem): SubPath[] {
  return it.shape ? shapeToSub(it.shape) : it.sub;
}
export function pathArea(sub: SubPath[]): number {
  if (!sub.length) return 0;
  return Math.abs((toPaper(sub) as any).area || 0);
}

// ---------- misc ----------
/** Even-odd point-in-polygon test. */
export function inPoly(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y || 1e-9) + a.x) inside = !inside;
  }
  return inside;
}
export const lassoD = (pts: Pt[], toScreen: (p: Pt) => Pt) => pts.length ? 'M' + pts.map(p => { const s = toScreen(p); return `${s.x.toFixed(1)} ${s.y.toFixed(1)}`; }).join('L') + 'Z' : '';
export const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function snapAngle(from: Pt, to: Pt, step = Math.PI / 12): Pt {
  const a = Math.atan2(to.y - from.y, to.x - from.x), d = dist(from, to);
  const s = Math.round(a / step) * step;
  return { x: from.x + Math.cos(s) * d, y: from.y + Math.sin(s) * d };
}
export function itemLocalBoundsNoDom(it: Item): Rect | null {
  if (it.type === 'path') return subBounds(drawSub(it)); // what's drawn: live modifiers included
  if (it.type === 'image') return { x: 0, y: 0, w: it.w, h: it.h };
  return null;
}

/**
 * Simplifies a path so it stays within `dist` (in its own units) of the original. paper.js compares its
 * tolerance against the *squared* distance, so the value has to be squared first.
 */
export function simplifyTo(p: paper.Path, dist: number) { p.simplify(dist * dist); }
