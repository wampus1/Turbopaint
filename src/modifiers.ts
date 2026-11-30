// Live shape modifiers: non-destructive changes to a path's outline (like Illustrator's Effect menu or Blender's
// modifier stack). The path keeps its own points; what is drawn, hit and tiled is the modified outline. Editing
// the path (Reshape, booleans, the eraser…) changes the base shape and the modifiers apply again on top.
//
// Cost: each modified outline is cached by (base outline, modifier settings), so moving, rotating or restyling a
// modified shape never recomputes it; only editing its points or settings does.
import type { PathItem, SubPath, PNode } from './model';
import { paper, toPaper, fromPaper, itemSub, P } from './geom';
import { subJSONKey } from './fastjson';
import { PaperOffset } from 'paperjs-offset';

export type ModType = 'offset' | 'round' | 'roughen' | 'zigzag' | 'pucker' | 'twist' | 'mirror' | 'radial';
export interface Modifier { id: string; type: ModType; on: boolean; p: Record<string, number | string> }
interface ModParam { key: string; label: string; kind: 'range' | 'select'; min?: number; max?: number; step?: number; options?: string[] }
export interface ModDef { type: ModType; label: string; defaults: Record<string, number | string>; params: ModParam[] }
const Rg = (key: string, label: string, min: number, max: number, step = 1): ModParam => ({ key, label, kind: 'range', min, max, step });
const Sel = (key: string, label: string, options: string[]): ModParam => ({ key, label, kind: 'select', options });

export const MODIFIERS: ModDef[] = [
  { type: 'offset', label: 'Grow / Shrink', defaults: { d: 6, join: 'round' }, params: [Rg('d', 'Amount', -100, 100, 0.5), Sel('join', 'Corners', ['round', 'miter', 'bevel'])] },
  { type: 'round', label: 'Round Corners', defaults: { r: 12 }, params: [Rg('r', 'Radius', 0, 200, 0.5)] },
  { type: 'roughen', label: 'Roughen', defaults: { size: 4, detail: 12, seed: 1, smooth: 'smooth' }, params: [Rg('size', 'Size', 0, 60, 0.25), Rg('detail', 'Detail (per 100 px)', 1, 80), Rg('seed', 'Seed', 1, 100), Sel('smooth', 'Points', ['smooth', 'corner'])] },
  { type: 'zigzag', label: 'Zig-Zag / Wave', defaults: { size: 5, ridges: 10, smooth: 'corner' }, params: [Rg('size', 'Size', 0, 60, 0.25), Rg('ridges', 'Ridges (per 100 px)', 1, 60, 0.5), Sel('smooth', 'Points', ['corner', 'smooth'])] },
  { type: 'pucker', label: 'Pucker & Bloat', defaults: { amount: 30 }, params: [Rg('amount', 'Amount (− pucker, + bloat)', -100, 100)] },
  { type: 'twist', label: 'Twist', defaults: { angle: 45 }, params: [Rg('angle', 'Angle', -720, 720)] },
  { type: 'mirror', label: 'Mirror', defaults: { axis: 'left ↔ right' }, params: [Sel('axis', 'Axis', ['left ↔ right', 'top ↕ bottom', 'both'])] },
  { type: 'radial', label: 'Radial Copies', defaults: { count: 6 }, params: [Rg('count', 'Copies', 2, 48)] },
];
export const modDef = (t: ModType) => MODIFIERS.find(m => m.type === t)!;
export function newModifier(t: ModType): Modifier { return { id: 'md' + Math.random().toString(36).slice(2, 9), type: t, on: true, p: { ...modDef(t).defaults } }; }

/** The outline that's drawn: the path's own, with its modifiers applied (cached). */
export function drawSub(it: PathItem): SubPath[] {
  const base = itemSub(it);
  const mods = (it as any).mods as Modifier[] | undefined;
  if (!mods || !mods.length || !mods.some(m => m.on)) return base;
  return applyMods(base, mods);
}
const cache = new Map<string, SubPath[]>();
export function applyMods(base: SubPath[], mods: Modifier[]): SubPath[] {
  const key = subJSONKey(base) + '|' + JSON.stringify(mods.filter(m => m.on).map(m => [m.type, m.p]));
  const hit = cache.get(key); if (hit) return hit;
  let sub = base;
  for (const m of mods) {
    if (!m.on) continue;
    try { sub = applyOne(sub, m); } catch { /* a modifier that can't apply leaves the outline as it was */ }
    if (!sub.length) break;
  }
  if (cache.size > 400) cache.clear();
  cache.set(key, sub);
  return sub;
}

const num = (v: unknown) => +(v as number) || 0;
function bbox(sub: SubPath[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of sub) for (const p of s.pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0, cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 } : { x: 0, y: 0, w: 0, h: 0, cx: 0, cy: 0 };
}
/** Applies f to every anchor and control point (absolute positions). */
function mapPts(sub: SubPath[], f: (x: number, y: number) => { x: number; y: number }): SubPath[] {
  return sub.map(s => ({ closed: s.closed, pts: s.pts.map(p => {
    const c = f(p.x, p.y), i = f(p.x + p.ix, p.y + p.iy), o = f(p.x + p.ox, p.y + p.oy);
    return { ...p, x: c.x, y: c.y, ix: i.x - c.x, iy: i.y - c.y, ox: o.x - c.x, oy: o.y - c.y };
  }) }));
}
const reverse = (s: SubPath): SubPath => ({ closed: s.closed, pts: [...s.pts].reverse().map(p => ({ ...p, ix: p.ox, iy: p.oy, ox: p.ix, oy: p.iy })) });
function rng(seed: number) { let a = (seed * 2654435761) >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
/** Points along each sub-path, every `step` units, with the outline's normal there. */
function samples(s: SubPath, step: number) {
  const path = toPaper([s]) as paper.Path;
  const L = path.length; if (!L) return null;
  const n = Math.max(s.closed ? 3 : 2, Math.round(L / Math.max(0.5, step)));
  const out: { x: number; y: number; nx: number; ny: number }[] = [];
  const last = s.closed ? n - 1 : n;
  for (let k = 0; k <= last; k++) {
    const o = Math.min(L, (L * k) / n), pt = path.getPointAt(o), nm = path.getNormalAt(o);
    if (pt && nm) out.push({ x: pt.x, y: pt.y, nx: nm.x, ny: nm.y });
  }
  return out;
}
/** Rebuilds a sub-path through points, as corners or as a smooth curve. */
function through(pts: { x: number; y: number }[], closed: boolean, smooth: boolean): SubPath {
  const n = pts.length;
  const nodes: PNode[] = pts.map(q => P(q.x, q.y));
  if (smooth && n > 2) nodes.forEach((q, i) => {
    if (!closed && (i === 0 || i === n - 1)) return;
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const tx = (b.x - a.x) / 6, ty = (b.y - a.y) / 6;
    q.ix = -tx; q.iy = -ty; q.ox = tx; q.oy = ty; q.k = 'smooth';
  });
  return { closed, pts: nodes };
}

function applyOne(sub: SubPath[], m: Modifier): SubPath[] {
  const p = m.p;
  switch (m.type) {
    case 'offset': {
      const d = num(p.d); if (Math.abs(d) < 0.01) return sub;
      const closed = sub.filter(s => s.closed && s.pts.length > 2), open = sub.filter(s => !s.closed);
      if (!closed.length) return sub;
      const g = toPaper(closed);
      const r = PaperOffset.offset(g as any, d, { join: String(p.join || 'round') as any, insert: false } as any) as any as paper.PathItem;
      return [...fromPaper(r), ...open];
    }
    case 'round': {
      const r0 = num(p.r); if (r0 <= 0) return sub;
      const K = 0.5523;
      return sub.map(s => {
        const n = s.pts.length; if (n < 3) return s;
        const out: PNode[] = [];
        s.pts.forEach((q, i) => {
          const sharp = !q.ix && !q.iy && !q.ox && !q.oy && (s.closed || (i > 0 && i < n - 1));
          if (!sharp) { out.push(q); return; }
          const a = s.pts[(i - 1 + n) % n], b = s.pts[(i + 1) % n];
          const la = Math.hypot(a.x - q.x, a.y - q.y), lb = Math.hypot(b.x - q.x, b.y - q.y);
          const r = Math.min(r0, la / 2, lb / 2); if (r < 0.01) { out.push(q); return; }
          const ua = { x: (a.x - q.x) / la, y: (a.y - q.y) / la }, ub = { x: (b.x - q.x) / lb, y: (b.y - q.y) / lb };
          const p1 = { x: q.x + ua.x * r, y: q.y + ua.y * r }, p2 = { x: q.x + ub.x * r, y: q.y + ub.y * r };
          out.push(P(p1.x, p1.y, 0, 0, (q.x - p1.x) * K, (q.y - p1.y) * K), P(p2.x, p2.y, (q.x - p2.x) * K, (q.y - p2.y) * K, 0, 0));
        });
        return { closed: s.closed, pts: out };
      });
    }
    case 'roughen': case 'zigzag': {
      const size = num(p.size); if (size <= 0) return sub;
      const per = Math.max(0.5, num(m.type === 'roughen' ? p.detail : p.ridges));
      const rand = rng(num(p.seed) || 1), smooth = String(p.smooth) === 'smooth';
      return sub.map(s => {
        const pts = samples(s, 100 / per / (m.type === 'zigzag' ? 2 : 1)); if (!pts) return s;
        // zig-zag: alternate sides; roughen: random amounts
        const moved = pts.map((q, k) => { const d = m.type === 'zigzag' ? (k % 2 ? size : -size) : (rand() * 2 - 1) * size; return { x: q.x + q.nx * d, y: q.y + q.ny * d }; });
        return through(moved, s.closed, smooth);
      });
    }
    case 'pucker': {
      // bloat (+): anchors pulled in, curves pushed out (puffy); pucker (−): anchors out, curves in (spiky)
      const a = num(p.amount) / 100, b = bbox(sub), k = a * 0.6;
      return sub.map(s => bendStraight(s, b.cx, b.cy)).map(s => ({ closed: s.closed, pts: s.pts.map(q => {
        const x = b.cx + (q.x - b.cx) * (1 - k), y = b.cy + (q.y - b.cy) * (1 - k);
        const hi = { x: b.cx + (q.x + q.ix - b.cx) * (1 + k) - x, y: b.cy + (q.y + q.iy - b.cy) * (1 + k) - y };
        const ho = { x: b.cx + (q.x + q.ox - b.cx) * (1 + k) - x, y: b.cy + (q.y + q.oy - b.cy) * (1 + k) - y };
        return { ...q, x, y, ix: hi.x, iy: hi.y, ox: ho.x, oy: ho.y };
      }) }));
    }
    case 'twist': {
      // points turn around the centre by more the further out they are
      const b = bbox(sub), R = Math.max(1e-6, Math.hypot(b.w, b.h) / 2), A = (num(p.angle) * Math.PI) / 180;
      const dense = sub.map(s => subdivide(s, 4));
      return mapPts(dense, (x, y) => { const dx = x - b.cx, dy = y - b.cy, t = (A * Math.hypot(dx, dy)) / R, c = Math.cos(t), sn = Math.sin(t); return { x: b.cx + dx * c - dy * sn, y: b.cy + dx * sn + dy * c }; });
    }
    case 'mirror': {
      const b = bbox(sub), ax = String(p.axis);
      // mirrored copies are reversed so they wind the same way (overlaps stay filled)
      const fx = (s: SubPath[]) => mapPts(s, (x, y) => ({ x: 2 * b.cx - x, y })).map(reverse);
      const fy = (s: SubPath[]) => mapPts(s, (x, y) => ({ x, y: 2 * b.cy - y })).map(reverse);
      if (ax === 'top ↕ bottom') return [...sub, ...fy(sub)];
      if (ax === 'both') { const h2 = [...sub, ...fx(sub)]; return [...h2, ...fy(h2)]; }
      return [...sub, ...fx(sub)];
    }
    case 'radial': {
      const n = Math.max(2, Math.min(48, Math.round(num(p.count)))), b = bbox(sub);
      // around the middle of the shape's box, shifted down so copies fan out from below it (like petals)
      const cx = b.cx, cy = b.y + b.h + Math.max(b.w, b.h) * 0.15;
      const out: SubPath[] = [...sub];
      for (let k = 1; k < n; k++) { const t = (k * 2 * Math.PI) / n, c = Math.cos(t), sn = Math.sin(t); out.push(...mapPts(sub, (x, y) => ({ x: cx + (x - cx) * c - (y - cy) * sn, y: cy + (x - cx) * sn + (y - cy) * c }))); }
      return out;
    }
  }
  return sub;
}
/** Splits each segment into k pieces (so bending modifiers have points to move). */
function subdivide(s: SubPath, k: number): SubPath {
  if (s.pts.length < 2) return s;
  const path = toPaper([s]) as paper.Path;
  const L = path.length; if (!L) return s;
  const n = Math.max(s.pts.length * k, 8);
  const pts: { x: number; y: number }[] = [];
  for (let i = 0; i < (s.closed ? n : n + 1); i++) { const q = path.getPointAt(Math.min(L, (L * i) / n)); if (q) pts.push({ x: q.x, y: q.y }); }
  return through(pts, s.closed, true);
}
/** Pucker/bloat: straight sides first get handles a third of the way along, so they can bend. */
function bendStraight(s: SubPath, _cx: number, _cy: number): SubPath {
  const n = s.pts.length; if (n < 2) return s;
  const pts = s.pts.map(q => ({ ...q }));
  for (let i = 0; i < n; i++) {
    if (!s.closed && i === n - 1) break;
    const q = pts[i], b = pts[(i + 1) % n];
    if (Math.abs(q.ox) + Math.abs(q.oy) < 1e-6 && Math.abs(b.ix) + Math.abs(b.iy) < 1e-6) {
      const mx = (b.x - q.x) / 3, my = (b.y - q.y) / 3;
      q.ox = mx; q.oy = my; b.ix = -mx; b.iy = -my;
    }
  }
  return { closed: s.closed, pts };
}
(window as any).tpNewModifier = newModifier;
