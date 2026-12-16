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

export type ModType = 'offset' | 'round' | 'roughen' | 'zigzag' | 'pucker' | 'twist' | 'mirror' | 'radial' | 'body' | 'ridge' | 'cloud';
export interface Modifier { id: string; type: ModType; on: boolean; p: Record<string, number | string> }
interface ModParam { key: string; label: string; kind: 'range' | 'select' | 'profile'; min?: number; max?: number; step?: number; options?: string[] }
export interface ModDef { type: ModType; label: string; defaults: Record<string, number | string>; params: ModParam[] }
const Rg = (key: string, label: string, min: number, max: number, step = 1): ModParam => ({ key, label, kind: 'range', min, max, step });
const Sel = (key: string, label: string, options: string[]): ModParam => ({ key, label, kind: 'select', options });

export const MODIFIERS: ModDef[] = [
  { type: 'offset', label: 'Grow / Shrink', defaults: { d: 6, join: 'round' }, params: [Rg('d', 'Amount', -100, 100, 0.5), Sel('join', 'Corners', ['round', 'miter', 'bevel'])] },
  { type: 'round', label: 'Round Corners', defaults: { r: 12 }, params: [Rg('r', 'Radius', 0, 200, 0.5)] },
  { type: 'roughen', label: 'Roughen', defaults: { size: 4, detail: 12, seed: 1, smooth: 'smooth', scales: 1 }, params: [Rg('size', 'Size', 0, 60, 0.25), Rg('detail', 'Detail (per 100 px)', 1, 80), Rg('scales', 'Scales (big bumps + small)', 1, 5), Rg('seed', 'Seed', 1, 100), Sel('smooth', 'Points', ['smooth', 'corner'])] },
  { type: 'zigzag', label: 'Zig-Zag / Wave', defaults: { size: 5, ridges: 10, smooth: 'corner' }, params: [Rg('size', 'Size', 0, 60, 0.25), Rg('ridges', 'Ridges (per 100 px)', 1, 60, 0.5), Sel('smooth', 'Points', ['corner', 'smooth'])] },
  { type: 'pucker', label: 'Pucker & Bloat', defaults: { amount: 30 }, params: [Rg('amount', 'Amount (− pucker, + bloat)', -100, 100)] },
  { type: 'twist', label: 'Twist', defaults: { angle: 45 }, params: [Rg('angle', 'Angle', -720, 720)] },
  { type: 'mirror', label: 'Mirror', defaults: { axis: 'left ↔ right' }, params: [Sel('axis', 'Axis', ['left ↔ right', 'top ↕ bottom', 'both'])] },
  { type: 'radial', label: 'Radial Copies', defaults: { count: 6 }, params: [Rg('count', 'Copies', 2, 48)] },
  { type: 'body', label: 'Spine Body (tapered limb, tail, horn…)', defaults: { width: 40, prof: '0:0.35,0.35:1,1:0.04', ends: 'round', blend: 0 },
    params: [Rg('width', 'Width', 1, 600, 0.5), { key: 'prof', label: 'Width along the spine', kind: 'profile' }, Sel('ends', 'Ends', ['round', 'pointed', 'flat']), Rg('blend', 'Blend where parts meet', 0, 120, 0.5)] },
  { type: 'ridge', label: 'Ridge (mountains, skyline)', defaults: { peaks: 4, height: 70, rough: 0.42, detail: 5, sharp: 0.75, seed: 3 }, params: [Rg('peaks', 'Peaks', 1, 30), Rg('height', 'Height %', 5, 100), Rg('rough', 'Roughness', 0, 1, 0.01), Rg('detail', 'Detail', 1, 8), Rg('sharp', 'Sharp peaks', 0, 1, 0.01), Rg('seed', 'Seed', 1, 100)] },
  { type: 'cloud', label: 'Cloud (billows)', defaults: { size: 30, vary: 0.5, lobes: 0.5, puff: 0.6, seed: 2 }, params: [Rg('size', 'Billow size', 3, 300, 0.5), Rg('vary', 'Vary sizes', 0, 1, 0.01), Rg('lobes', 'Big lobes', 0, 1, 0.01), Rg('puff', 'Puffiness', 0.1, 1.2, 0.01), Rg('seed', 'Seed', 1, 100)] },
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
        const sc = m.type === 'roughen' ? Math.max(1, Math.min(5, Math.round(num(p.scales) || 1))) : 1;
        // several scales: bumps 2, 4, 8… times wider and taller under the fine ones (smooth noise along the edge)
        const big = sc > 1 ? octaveNoise(pts.length, sc, num(p.seed) || 1, s.closed) : null;
        const moved = pts.map((q, k) => { const d = m.type === 'zigzag' ? (k % 2 ? size : -size) : (rand() * 2 - 1) * size + (big ? big[k] * size : 0); return { x: q.x + q.nx * d, y: q.y + q.ny * d }; });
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
    case 'body': return bodyOf(sub, p);
    case 'ridge': return ridgeOf(sub, p);
    case 'cloud': return cloudOf(sub, p);
  }
  return sub;
}
/** Smooth 1-D noise over n samples: octaves 2…k (each twice as wide and tall as the one before), roughly −1..1 × (k−1). */
function octaveNoise(n: number, k: number, seed: number, closed: boolean): number[] {
  const out = new Array(n).fill(0);
  for (let o = 1; o < k; o++) {
    // closed outlines: a whole number of bumps around, so the noise meets itself where the outline starts
    const r = rng(seed * 31 + o * 7), amp = (Math.pow(2, o) * 1.2) / Math.pow(2, k - 1);
    const cells = Math.max(2, Math.round(n / Math.pow(2, o + 1))), period = n / cells;
    const lat = Array.from({ length: cells + 1 }, () => r() * 2 - 1);
    if (closed) lat[cells] = lat[0];
    for (let i = 0; i < n; i++) { const u = i / period, a = Math.min(cells - 1, Math.floor(u)), f = u - a, e = f * f * (3 - 2 * f); out[i] += amp * (lat[a] + (lat[a + 1] - lat[a]) * e); }
  }
  return out;
}
/** "t:w,t:w" width profile of a spine body (t 0..1 along the spine, w × the width). */
/** One point of a width profile: position along the spine (0-1), width (× the body width), and how the width
 *  changes on the way to the next point: s smooth (default), l straight, r round (bulging out), h hollow (curving in). */
export interface ProfPt { t: number; w: number; e?: string }
export function parseProfile(s: string): ProfPt[] {
  const pts = s.split(',').map(q => q.split(':')).filter(q => (q.length === 2 || q.length === 3) && isFinite(+q[0]) && isFinite(+q[1]) && q[0] !== '' && q[1] !== '')
    .map(q => { const o: ProfPt = { t: Math.max(0, Math.min(1, +q[0])), w: Math.max(0, +q[1]) }; if (q[2] && /^[lrh]$/.test(q[2])) o.e = q[2]; return o; });
  return pts.length ? pts.sort((a, b) => a.t - b.t) : [{ t: 0, w: 1 }, { t: 1, w: 1 }];
}
export const profileStr = (pts: ProfPt[]) => [...pts].sort((a, b) => a.t - b.t).map(q => `${+q.t.toFixed(3)}:${+q.w.toFixed(3)}${q.e && q.e !== 's' ? ':' + q.e : ''}`).join(',');
/** Width (× the body width) at t, eased between profile points by each point's curve type. */
export function profileAt(pts: ProfPt[], t: number): number {
  if (t <= pts[0].t) return pts[0].w;
  const last = pts[pts.length - 1]; if (t >= last.t) return last.w;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1]; if (t > b.t) continue;
    const k = (t - a.t) / (b.t - a.t || 1), up = b.w >= a.w;
    const out = Math.sin((k * Math.PI) / 2), inn = 1 - Math.cos((k * Math.PI) / 2);
    const e = a.e === 'l' ? k : a.e === 'r' ? (up ? out : inn) : a.e === 'h' ? (up ? inn : out) : k * k * (3 - 2 * k);
    return a.w + (b.w - a.w) * e;
  }
  return 1;
}
/**
 * Spine body: each open sub-path is a centreline drawn as a filled body whose width follows the profile; all of
 * them are merged into one outline (so a neck drawn into a body joins it cleanly). Closed sub-paths stay as they are.
 */
/** Per-centreline settings of a body (branches can be thinner, or shaped differently, than the trunk). */
export interface BodyPart {
  w?: number; prof?: string; prof2?: string; ends?: string;
  /** how much this part rounds into the parts it meets (px); unset = the body's own Blend; 0 keeps it crisp */
  blend?: number;
  /** its own colour, fading in from the start of its centreline (where it joins) over `fade` of its length */
  color?: string; mix?: number; fade?: number;
  /** a soft fold where it emerges from the parts drawn before it (0-1: strength) */
  fold?: number;
}
export function bodyParts(p: Record<string, number | string>): BodyPart[] { try { const v = JSON.parse(String(p.subs || '[]')); return Array.isArray(v) ? v : []; } catch { return []; } }
/** The settings of the k-th centreline (open sub-path) of a body. */
export function bodyPart(p: Record<string, number | string>, k: number) {
  const o = bodyParts(p)[k] || {};
  const prof = o.prof ?? String(p.prof || '');
  // the right side follows its own profile when one is set (asymmetric shapes: a skull with a jaw, a blade)
  const prof2 = o.prof !== undefined ? (o.prof2 ?? '') : (o.prof2 ?? String(p.prof2 || ''));
  const bl = o.blend !== undefined && o.blend !== null && (o.blend as unknown) !== '' ? num(o.blend) : num(p.blend);
  return { w: Math.max(0.5, o.w ?? num(p.width)), prof: parseProfile(prof), prof2: prof2 ? parseProfile(prof2) : null, ends: o.ends || String(p.ends || 'round'), blend: Math.max(0, bl) };
}
/**
 * Both sides of one centreline: points along the left (+normal) and right (−normal) edges.
 * A wide body on a tight curve would fold over on the inside of the bend (the offset edge loops back on itself) and
 * leave gaps on the outside (the offset points spread apart). So the outside of every bend gets a round corner
 * swept around the spine, and the loops the inside folds into are cut away, which gives a clean outline at any
 * width. Only nearby folds (within a few widths along the spine) are cut, so a coiled tail crossing itself stays.
 */
function bodySides(path: paper.Path, w: number, prof: { t: number; w: number }[], prof2: { t: number; w: number }[] | null) {
  const L = path.length, N = Math.max(12, Math.min(320, Math.round(L / 3)));
  const C: paper.Point[] = [], Nm: paper.Point[] = [], S: number[] = [], HL: number[] = [], HR: number[] = [];
  for (let i = 0; i <= N; i++) {
    const o = (L * i) / N, pt = path.getPointAt(o), nm = path.getNormalAt(o); if (!pt || !nm) continue;
    C.push(pt); Nm.push(nm); S.push(o); HL.push((w * profileAt(prof, i / N)) / 2); HR.push((w * profileAt(prof2 || prof, i / N)) / 2);
  }
  const maxHw = Math.max(1, ...HL, ...HR), win = 3 * maxHw + 4;
  const side = (sign: 1 | -1, H: number[]) => {
    const raw: { p: paper.Point; s: number; n: paper.Point }[] = [];
    for (let i = 0; i < C.length; i++) {
      // a round corner on the outside of a sharp bend (where the edge points spread apart; never on the inside,
      // where it would cut teeth into the body)
      if (i > 0 && H[i] > 0.5 && C[i - 1].add(Nm[i - 1].multiply(H[i - 1] * sign)).getDistance(C[i].add(Nm[i].multiply(H[i] * sign))) > C[i - 1].getDistance(C[i]) + Math.abs(H[i] - H[i - 1]) + 0.5) {
        const a0 = Nm[i - 1], a1 = Nm[i], ang = Math.atan2(a0.x * a1.y - a0.y * a1.x, a0.x * a1.x + a0.y * a1.y);
        const k = Math.min(24, Math.floor(Math.abs(ang) / 0.12));
        for (let q = 1; q < k; q++) {
          const f = q / k, th = ang * f, cs = Math.cos(th), sn = Math.sin(th);
          const nx = a0.x * cs - a0.y * sn, ny = a0.x * sn + a0.y * cs, r = H[i - 1] + (H[i] - H[i - 1]) * f;
          raw.push({ p: new paper.Point(C[i].x + nx * r * sign, C[i].y + ny * r * sign), s: S[i], n: new paper.Point(nx, ny) });
        }
      }
      raw.push({ p: C[i].add(Nm[i].multiply(H[i] * sign)), s: S[i], n: Nm[i] });
    }
    // an edge point that moves backwards along the spine is inside a fold (the bend is tighter than the body is
    // wide there): leave it out, so the edge runs straight across the fold
    const fwd: typeof raw = raw.length ? [raw[0]] : [];
    for (let q = 1; q < raw.length; q++) {
      const b = raw[q], a = fwd[fwd.length - 1], tg = b.n;
      // the spine's direction there: its normal turned back a quarter
      const prog = (b.p.x - a.p.x) * -tg.y + (b.p.y - a.p.y) * tg.x;
      if (prog < -1e-6 && q < raw.length - 1) continue;
      fwd.push(b);
    }
    // cut out the loops where the edge folds back over itself; forwards and backwards (a fold can start right at
    // an end), repeated until nothing is left to cut (folds inside folds)
    let pts: { p: paper.Point; s: number }[] = fwd;
    for (let pass = 0; pass < 6; pass++) {
      const before = pts.length;
      const fwd = unloop(pts, win, 1); const back = unloop(fwd.slice().reverse(), win, -1).reverse();
      pts = back;
      if (pts.length === before && fwd.length === before) break;
    }
    return pts.map(q => q.p);
  };
  return { left: side(1, HL), right: side(-1, HR) };
}
/** One pass of fold removal along an edge (`dir`: which way its arc lengths run). */
function unloop(raw: { p: paper.Point; s: number }[], win: number, dir: 1 | -1) {
  const out: { p: paper.Point; s: number }[] = raw.length ? [raw[0]] : [];
  for (let i = 1; i < raw.length; i++) {
    const b = raw[i], a = out[out.length - 1];
    let cutJ = -1, X: paper.Point | null = null;
    for (let j = out.length - 3; j >= 0; j--) {
      if ((b.s - out[j + 1].s) * dir > win) break;
      const x = segX(a.p, b.p, out[j].p, out[j + 1].p);
      if (x) { cutJ = j; X = x; }
    }
    if (cutJ >= 0 && X) { out.length = cutJ + 1; out.push({ p: X, s: out[cutJ].s }); }
    if (b.p.getDistance(out[out.length - 1].p) > 1e-6) out.push(b);
  }
  return out;
}
/** Where segments ab and cd cross (strictly inside both), or null. */
function segX(a: paper.Point, b: paper.Point, c: paper.Point, d: paper.Point): paper.Point | null {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y, den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-12) return null;
  const qx = c.x - a.x, qy = c.y - a.y, t = (qx * sy - qy * sx) / den, u = (qx * ry - qy * rx) / den;
  if (t <= 1e-9 || t >= 1 - 1e-9 || u <= 1e-9 || u >= 1 - 1e-9) return null;
  return new paper.Point(a.x + rx * t, a.y + ry * t);
}
/**
 * One edge of a body (in the path's own coordinates): the left (+1) or right (−1) side of its k-th centreline,
 * at `frac` of the half-width (1 = on the edge). Used to stand copies (spikes, scales) on a body's real edge.
 */
export function bodyEdge(sub: SubPath[], p: Record<string, number | string>, side: 1 | -1, k = 0, frac = 1): { x: number; y: number }[] {
  const open = sub.filter(s => !s.closed && s.pts.length > 1); const s = open[k]; if (!s) return [];
  const path = toPaper([s]) as paper.Path; if (!path.length) return [];
  const bp = bodyPart(p, k);
  const { left, right } = bodySides(path, bp.w * frac, bp.prof, bp.prof2);
  return (side > 0 ? left : right).map(q => ({ x: q.x, y: q.y }));
}
/** The filled outline of one centreline of a body (capped, self-overlaps cleaned up). */
function partRing(s: SubPath, bp: ReturnType<typeof bodyPart>): { ring: paper.PathItem; path: paper.Path } | null {
  const path = toPaper([s]) as paper.Path, L = path.length; if (!L) return null;
  const ends = bp.ends;
  const { left, right } = bodySides(path, bp.w, bp.prof, bp.prof2);
  if (left.length < 2) return null;
  const ring = [...left];
  const cap = (a: paper.Point, b: paper.Point, dir: paper.Point) => {
    const c = a.add(b).divide(2), r = a.getDistance(b) / 2; if (r < 0.05 || ends === 'flat') return;
    const u = a.subtract(c), o = dir.normalize(ends === 'pointed' ? r * 2.2 : r);
    if (ends === 'pointed') { ring.push(c.add(o)); return; }
    for (let q = 1; q < 8; q++) { const th = (Math.PI * q) / 8; ring.push(c.add(u.multiply(Math.cos(th))).add(o.multiply(Math.sin(th)))); }
  };
  cap(left[left.length - 1], right[right.length - 1], path.getTangentAt(L) || new paper.Point(1, 0));
  ring.push(...[...right].reverse());
  cap(right[0], left[0], (path.getTangentAt(0) || new paper.Point(1, 0)).multiply(-1));
  const pp = new paper.Path({ segments: ring, closed: true, insert: false } as any);
  pp.simplify(0.08);
  // a body that crosses itself (a coiled tail) is cleaned up by uniting it with itself
  return { ring: pp.unite(pp) as paper.PathItem, path };
}
const offsetBy = (a: paper.PathItem, d: number) => PaperOffset.offset(a as any, d, { join: 'round', insert: false } as any) as any as paper.PathItem;
function bodyOf(sub: SubPath[], p: Record<string, number | string>): SubPath[] {
  const keep: SubPath[] = [];
  const rings: { ring: paper.PathItem; r: number; w: number }[] = [];
  let k = -1;
  for (const s of sub) {
    if (s.closed || s.pts.length < 2) { keep.push(s); continue; }
    k++;
    const bp = bodyPart(p, k), pr = partRing(s, bp); if (!pr) continue;
    rings.push({ ring: pr.ring, r: bp.blend, w: bp.w });
  }
  if (!rings.length) return keep.length ? keep : sub;
  let acc = rings[0].ring;
  for (let i = 1; i < rings.length; i++) acc = acc.unite(rings[i].ring);
  // blend: where two parts meet, the inside corners are filled with a smooth curve. It is worked out only around
  // each join (grow, then shrink back, inside a small patch over the place they overlap) and only ever added to
  // the plain outline, so a thin point elsewhere - a claw, a horn, a pointed tail - can never be rounded off or
  // broken. Two parts meet with the smaller of their blends (0 keeps a part crisp), never more than its width allows.
  for (let a = 0; a < rings.length; a++) for (let b = a + 1; b < rings.length; b++) {
    const A = rings[a], B = rings[b];
    const r = Math.min(A.r, B.r, 0.6 * Math.min(A.w, B.w)); if (r <= 0.2) continue;
    if (!A.ring.bounds.expand(2 * r).intersects(B.ring.bounds)) continue;
    try {
      const meet = A.ring.intersect(B.ring); if (!meet || Math.abs((meet as any).area) < 0.5) continue;
      const patch = offsetBy(meet, 2.2 * r), inner = offsetBy(meet, 1.6 * r);
      const local = A.ring.unite(B.ring).intersect(patch);
      const back = offsetBy(offsetBy(local, r), -Math.max(0.1, r - 0.2));
      const fill = back.intersect(inner);
      if (fill && Math.abs((fill as any).area) > 0.5) acc = acc.unite(fill);
    } catch { /* this join stays plain */ }
  }
  return [...fromPaper(acc), ...keep];
}
/** Per-part colour washes and folds of a body (drawn over its fill by the renderer). Cached. */
export interface BodyExtra { tints: { sub: SubPath[]; color: string; mix: number; x0: number; y0: number; x1: number; y1: number }[]; folds: { sub: SubPath[]; strength: number; blur: number; light?: boolean }[] }
const extraCache = new Map<string, BodyExtra | null>();
export function bodyExtras(sub: SubPath[], p: Record<string, number | string>): BodyExtra | null {
  const parts = bodyParts(p);
  if (!parts.some(o => o && (o.color || (o.fold || 0) > 0))) return null;
  const key = subJSONKey(sub) + '|' + JSON.stringify(p);
  if (extraCache.has(key)) return extraCache.get(key)!;
  const out: BodyExtra = { tints: [], folds: [] };
  const open = sub.filter(s => !s.closed && s.pts.length > 1);
  const rings: (paper.PathItem | null)[] = [], paths: (paper.Path | null)[] = [];
  open.forEach((s, k) => { const pr = partRing(s, bodyPart(p, k)); rings.push(pr ? pr.ring : null); paths.push(pr ? pr.path : null); });
  open.forEach((_, k) => {
    const o = parts[k] || {}, ring = rings[k], path = paths[k]; if (!ring || !path) return;
    const L = path.length, bp = bodyPart(p, k);
    if (o.color) {
      const a = path.getPointAt(0), b = path.getPointAt(Math.max(0.01, Math.min(1, o.fade ?? 0.25)) * L);
      if (a && b) out.tints.push({ sub: fromPaper(ring), color: o.color, mix: Math.max(0, Math.min(1, o.mix ?? 1)), x0: a.x, y0: a.y, x1: b.x, y1: b.y });
    }
    const f = Math.max(0, Math.min(1, o.fold || 0));
    if (f > 0 && k > 0) {
      // the part's two edges, where they run inside the parts drawn before it: a crease from where it comes out,
      // reaching in a little way and tapering off, laid just over the edge onto the parent
      const behind = rings.slice(0, k).filter(Boolean) as paper.PathItem[];
      const inside = (q: paper.Point) => behind.some(r => r.contains(q));
      const reach = bp.w * 0.9, lw = Math.max(1.5, bp.w * 0.12);
      const N = Math.max(16, Math.min(240, Math.round(L / 2)));
      for (const side of [1, -1]) {
        const pts: paper.Point[] = [], lit: paper.Point[] = [], ins: boolean[] = [];
        for (let i = 0; i <= N; i++) {
          const off = (L * i) / N, pt = path.getPointAt(off), nm = path.getNormalAt(off); if (!pt || !nm) continue;
          const hw = (bp.w * profileAt(side > 0 ? bp.prof : bp.prof2 || bp.prof, i / N)) / 2;
          const q = pt.add(nm.multiply(side * (hw + lw * 0.35))); pts.push(q); ins.push(inside(q));
          lit.push(pt.add(nm.multiply(side * Math.max(0, hw - lw * 0.75))));
        }
        // a dark crease just over the edge (the part's shadow on what it comes out of) and a pale rim just inside
        // it (the part's edge turning away), tapering off from where the part emerges
        const strip = (run: paper.Point[], width: number, light: boolean) => {
          if (run.length < 3) return;
          const cp = new paper.Path({ segments: run, insert: false } as any); cp.smooth();
          const sides = bodySides(cp, width, [{ t: 0, w: 1 }, { t: 0.3, w: 0.85 }, { t: 1, w: 0 }], null);
          const poly = new paper.Path({ segments: [...sides.left, ...sides.right.reverse()], closed: true, insert: false } as any);
          out.folds.push({ sub: fromPaper(poly), strength: f, blur: Math.max(0.6, width * (light ? 0.35 : 0.45)), light });
        };
        const runFrom = (i0: number, step: number) => {
          const run: paper.Point[] = [], lrun: paper.Point[] = []; let d = 0;
          for (let i = i0; i >= 0 && i < pts.length && ins[i]; i += step) { if (run.length) d += run[run.length - 1].getDistance(pts[i]); if (d > reach) break; run.push(pts[i]); lrun.push(lit[i]); }
          // the pale rim runs on along the part's own edge outside too, a little way
          for (let i = i0 - step, dd = 0; i >= 0 && i < pts.length && !ins[i] && dd < reach * 0.6; i -= step) { dd += lit[i].getDistance(lit[i + step]); lrun.unshift(lit[i]); }
          strip(run, lw, false); strip(lrun, lw * 0.7, true);
        };
        for (let i = 0; i < pts.length; i++) {
          if (!ins[i]) continue;
          if (i > 0 && !ins[i - 1]) runFrom(i, 1);
          if (i < pts.length - 1 && !ins[i + 1]) runFrom(i, -1);
        }
      }
    }
  });
  if (extraCache.size > 200) extraCache.clear();
  const res = out.tints.length || out.folds.length ? out : null;
  extraCache.set(key, res);
  return res;
}
/** Ridge: the shape below a fractal skyline across its box (big peaks with smaller crags on them). */
function ridgeOf(sub: SubPath[], p: Record<string, number | string>): SubPath[] {
  const b = bbox(sub); if (b.w < 1 || b.h < 1) return sub;
  const peaks = Math.max(1, num(p.peaks)), rough = Math.max(0, Math.min(1, num(p.rough))), oct = Math.max(1, Math.min(8, Math.round(num(p.detail) || 1))), sharp = Math.max(0, Math.min(1, num(p.sharp)));
  const H = (b.h * Math.max(5, Math.min(100, num(p.height)))) / 100, seed = num(p.seed) || 1;
  const N = Math.max(24, Math.min(900, Math.round(peaks * 6 * Math.pow(2, oct - 1))));
  const lat: number[][] = [];
  for (let o = 0; o < oct; o++) { const r = rng(seed * 101 + o * 13), cells = Math.ceil(peaks * Math.pow(2, o)) + 2; lat.push(Array.from({ length: cells + 1 }, () => r())); }
  const noise = (u: number) => {
    let v = 0, amp = 1, tot = 0;
    for (let o = 0; o < oct; o++) {
      const f = u * peaks * Math.pow(2, o), a = Math.floor(f), t = f - a, e = t * t * (3 - 2 * t), L = lat[o];
      let n = L[a] + (L[a + 1] - L[a]) * e; // 0..1
      n = (1 - sharp) * n + sharp * (1 - Math.abs(n * 2 - 1)); // ridged: creases become peaks
      v += n * amp; tot += amp; amp *= rough * 0.9 + 0.05;
    }
    return v / tot;
  };
  const top: paper.Point[] = [];
  let lo = Infinity, hi = -Infinity; const vals: number[] = [];
  for (let i = 0; i <= N; i++) { const v = noise(i / N); vals.push(v); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  for (let i = 0; i <= N; i++) { const k = (vals[i] - lo) / (hi - lo || 1); top.push(new paper.Point(b.x + (b.w * i) / N, b.y + (1 - k) * H)); }
  const poly = new paper.Path({ segments: [new paper.Point(b.x - 1, b.y + b.h + 1), new paper.Point(b.x - 1, top[0].y), ...top, new paper.Point(b.x + b.w + 1, top[top.length - 1].y), new paper.Point(b.x + b.w + 1, b.y + b.h + 1)], closed: true, insert: false } as any);
  const closed = sub.filter(s => s.closed && s.pts.length > 2); if (!closed.length) return sub;
  return fromPaper(toPaper(closed).intersect(poly));
}
/** Cloud: the outline as a run of round billows of varied size, riding on bigger lobes. */
function cloudOf(sub: SubPath[], p: Record<string, number | string>): SubPath[] {
  const size = Math.max(3, num(p.size)), vary = Math.max(0, Math.min(1, num(p.vary))), lobes = Math.max(0, Math.min(1, num(p.lobes))), puff = Math.max(0.1, num(p.puff));
  const out: SubPath[] = [];
  sub.forEach((s, si) => {
    if (!s.closed || s.pts.length < 2) { out.push(s); return; }
    const path = toPaper([s]) as paper.Path, L = path.length; if (!L) { out.push(s); return; }
    const r = rng((num(p.seed) || 1) * 977 + si), outward = path.clockwise ? 1 : -1;
    // big lobes: the edge pushed out and in smoothly before the billows go on it
    const NL = Math.max(3, Math.round(L / (size * 4))), lob = Array.from({ length: NL + 1 }, () => r() * 2 - 1); lob[NL] = lob[0];
    const lobeAt = (o: number) => { const u = (o / L) * NL, a = Math.floor(u) % NL, f = u - Math.floor(u), e = f * f * (3 - 2 * f); return lob[a] + (lob[a + 1] - lob[a]) * e; };
    const at = (o: number) => { const q = path.getPointAt(o)!, nm = path.getNormalAt(o)!, d = lobeAt(o) * lobes * size * 1.2 * outward; return { x: q.x + nm.x * d, y: q.y + nm.y * d }; };
    const marks: number[] = [];
    for (let o = 0; o < L - size * 0.4;) { marks.push(o); o += size * (1 + (r() * 2 - 1) * vary * 0.8); }
    if (marks.length < 3) { out.push(s); return; }
    const pts = marks.map(at), n = pts.length, nodes: PNode[] = [];
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % n], dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      // a billow from a to b: both handles lean outward (normal of the chord on the outside)
      const nx = (dy / len) * outward, ny = (-dx / len) * outward, h = len * puff * (0.85 + r() * 0.3);
      const q = P(a.x, a.y); q.k = 'corner';
      q.ox = dx * 0.1 + nx * h; q.oy = dy * 0.1 + ny * h;
      nodes.push(q);
      const next = i + 1 < n ? i + 1 : 0;
      (nodes as any)[`_in${next}`] = { ix: -dx * 0.1 + nx * h, iy: -dy * 0.1 + ny * h };
    }
    for (let i = 0; i < n; i++) { const v = (nodes as any)[`_in${i}`]; if (v) { nodes[i].ix = v.ix; nodes[i].iy = v.iy; } }
    out.push({ closed: true, pts: nodes.map(q => ({ x: q.x, y: q.y, ix: q.ix, iy: q.iy, ox: q.ox, oy: q.oy, k: q.k })) });
  });
  return out;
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
