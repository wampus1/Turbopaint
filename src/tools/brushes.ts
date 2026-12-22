import { getStroke } from 'perfect-freehand';
import { assistStart, assistPoint, assistOverlay } from '../perspective';
import { registerTool, PEvt, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { hitTest, requestOverlay, lastPointer } from '../canvas';
import { brushCursor, sp, traditional, label } from './helpers';
import { paper, fromPaper, toPaper, itemSub, mul, inv, Pt, subBounds, rectsIntersect, transformSub, subToD, simplifyTo, translate as translateM, rotateM, scaleM } from '../geom';
import type { Mat, PNode, Effect } from '../model';
import { PathItem, Item, GroupItem, newPath, solid, NONE, uid, newGroup, SubPath, cloneItem } from '../model';
import { shade, normHex } from '../color';
import { autoShadeDefaults, basePaintColor, addShadePiece, styleEffects, unifiedLight, unifiedShadow, ShadeStyle, clipRun, fuseGeoms, mergedStyle, applyTransform, uniteAll } from '../ops';
import { newEffect } from '../effects';
import { currentPattern } from '../ui/patterns';
import { PaperOffset } from 'paperjs-offset';
import { insideTargetAt, placeInside, InsideTarget } from './inside';

/** A stroke point: x, y, pressure, and (from a tilting pen) the direction it leans. */
type SP = [number, number, number] | [number, number, number, number];
/** Pen tilt on: the nib and shaped tips turn with the pen, and leaning the pen over widens round strokes. */
const tiltOn = () => (store.opts as any).penTilt !== false;
/** A brush point from a pointer event (pressure through the response curve, tilt when the pen reports it). */
function bpt(x: number, y: number, e: PEvt): SP {
  let p = pr(e.pressure);
  if (e.tilt === undefined || !tiltOn()) return [x, y, p];
  // a pen laid over draws with its side: up to ~80% of the way to full width
  if (store.opts.brushNib !== 'flat' && store.opts.brushTip !== 'calligraphy') p = p + (1 - p) * Math.max(0, e.tilt - 0.25) * 1.1;
  return [x, y, Math.min(1, p), e.tiltDir!];
}
/** Paint inside: the object the current stroke started on (its strokes clip to it). */
let insideT: InsideTarget | null = null;
let pts: SP[] = [];
let drawing = false;

/** Effective size in document units: optionally constant on screen, so zooming in gives finer strokes. */
export const sz = (v: number) => (store.opts.sizeOnScreen ? v / store.view.zoom : v);
// ---- stabilizer ("lazy brush"): the stroke trails the cursor on a string, which removes hand jitter ----
let lazy: Pt | null = null;
let penInput = false;
function stabStart(e: PEvt) { lazy = { x: e.x, y: e.y }; penInput = e.pointerType === 'pen'; assistStart(e, e.ctrl); }
/** The stabilizer is set per tool (a steady pencil for line art, a loose brush for colouring). */
export function stabOf(tool = store.tool): number { const m = (store.opts as any).stabilizers as Record<string, number> | undefined; return m && m[tool] !== undefined ? m[tool] : store.opts.stabilizer; }
/** Pen pressure through the chosen response (soft: light touches count more; firm: you need to press harder). */
export function pr(p: number): number {
  const o = store.opts as any, c = o.pressureCurve as string | undefined;
  if (c === 'custom') {
    // custom: full size from "Full size at", the curve's bend from Response, never thinner than "Lightest touch"
    const t = Math.min(1, p / Math.max(0.05, o.pressureMax ?? 1)), v = Math.pow(t, o.pressureGamma ?? 1), m = o.pressureMin ?? 0;
    return m + (1 - m) * v;
  }
  return c === 'soft' ? Math.pow(p, 0.55) : c === 'firm' ? Math.pow(p, 1.8) : p;
}
/** Alt+click with a drawing tool picks the colour under the pointer (fill for brushes, outline for the pencil). */
function pickColorAt(e: PEvt, which: 'fill' | 'stroke'): boolean {
  const id = hitTest(e.sx, e.sy, { deep: true });
  const it = id ? store.get(id) : null;
  if (!it || it.type !== 'path') return false;
  const src = (it.fill.t !== 'none' ? it.fill : it.stroke);
  if (src.t === 'none') return false;
  if (which === 'fill') store.fill = JSON.parse(JSON.stringify(src)); else store.stroke = JSON.parse(JSON.stringify(src));
  store.emit('paint');
  return true;
}
/** "Behind": a new stroke goes under the shapes it overlaps (colouring under line art). */
function placeBehind(cont: Item[], it: Item) {
  const b = subBounds(itemSub(it as PathItem), it.m);
  let at = cont.length;
  if (b) for (let i = 0; i < cont.length; i++) { const ob = store.bounds(cont[i].id); if (ob && rectsIntersect(ob, b) && !cont[i].clip) { at = i; break; } }
  cont.splice(at, 0, it);
}
/** The next stroke point: steadied by the stabilizer, then kept on a perspective line when Perspective assist is on. */
function stab(e: PEvt): Pt | null { const q = stabRaw(e); return q ? assistPoint(q) : null; }
function stabRaw(e: PEvt): Pt | null {
  const r = stabOf() / store.view.zoom;
  if (!lazy || r <= 0) return { x: e.x, y: e.y };
  const dx = e.x - lazy.x, dy = e.y - lazy.y, d = Math.hypot(dx, dy);
  if (d <= r) return null;
  const k = (d - r) / d;
  lazy = { x: lazy.x + dx * k, y: lazy.y + dy * k };
  return { ...lazy };
}
export function stabOverlay(): string {
  return (drawing ? assistOverlay(sp) : '') + stabOverlayRaw();
}
function stabOverlayRaw(): string {
  if (!drawing || !lazy || !lastPointer || stabOf() <= 0) return '';
  const a = sp(lazy), b = sp(lastPointer);
  return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="ov-lazy"/><circle cx="${b.x}" cy="${b.y}" r="${stabOf()}" class="ov-lazy-r"/>`;
}
function outline(points: SP[], size: number, o: { taper?: number; pressure?: boolean; smoothing?: number; thin?: number } = {}): Pt[] {
  const sim = !!o.pressure && store.opts.brushSimulate && !penInput && store.opts.brushNib !== 'flat';
  const out = getStroke(points, {
    size, thinning: o.pressure ? (o.thin ?? 0.6) : 0, smoothing: o.smoothing ?? 0.5, streamline: o.smoothing ?? 0.5,
    simulatePressure: sim, last: true,
    start: { taper: o.taper ? o.taper * size * 4 : 0, cap: true }, end: { taper: o.taper ? o.taper * size * 4 : 0, cap: true },
  });
  return out.map(([x, y]) => ({ x, y }));
}
/**
 * Smooth, compact path from a freehand outline polygon. The simplification tolerance follows the zoom and
 * the brush size (a fixed tolerance used to wreck small or zoomed-in strokes).
 */
function polyToPaper(poly: Pt[], size: number): paper.Path | null {
  if (poly.length < 3) return null;
  // the preview is a polygon, so the stroke stays one: points are thinned (Ramer–Douglas–Peucker) to within
  // a fraction of a screen pixel, which keeps it identical to what you saw (curve fitting drifted visibly)
  const tol = Math.min(0.15 / store.view.zoom, size * 0.02);
  const pts = rdp(poly, tol);
  return new paper.Path({ segments: pts.map(q => [q.x, q.y]), closed: true, insert: false } as any);
}
/** Ramer–Douglas–Peucker polyline simplification (closed polygon), iterative. */
function rdp(pts: Pt[], eps: number): Pt[] {
  const n = pts.length; if (n < 4 || eps <= 0) return pts;
  const keep = new Uint8Array(n); keep[0] = keep[n - 1] = 1;
  // split the closed loop at the point farthest from the first so both halves are open polylines
  let far = 0, fd = -1; for (let i = 1; i < n; i++) { const d = (pts[i].x - pts[0].x) ** 2 + (pts[i].y - pts[0].y) ** 2; if (d > fd) { fd = d; far = i; } }
  keep[far] = 1;
  const stack: [number, number][] = [[0, far], [far, n - 1]];
  const e2 = eps * eps;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const ax = pts[a].x, ay = pts[a].y, dx = pts[b].x - ax, dy = pts[b].y - ay, L2 = dx * dx + dy * dy || 1e-12;
    let mi = -1, md = e2;
    for (let i = a + 1; i < b; i++) {
      const t = Math.max(0, Math.min(1, ((pts[i].x - ax) * dx + (pts[i].y - ay) * dy) / L2));
      const ex = ax + t * dx - pts[i].x, ey = ay + t * dy - pts[i].y, d = ex * ex + ey * ey;
      if (d > md) { md = d; mi = i; }
    }
    if (mi >= 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  const out: Pt[] = []; for (let i = 0; i < n; i++) if (keep[i]) out.push(pts[i]);
  return out;
}
/** The stroke exactly as previewed (may cross itself; it is drawn with the nonzero rule, like the preview). */
function strokePath(points: SP[], size: number, o: Parameters<typeof outline>[2]): paper.Path | null {
  return polyToPaper(outline(points, size, o), size);
}
/** Do two shapes cover the same area? (sampled; nonzero rule) */
function sameCoverage(a: paper.PathItem, b: paper.PathItem, n = 220): boolean {
  const bb = a.bounds; if (!bb.width || !bb.height) return false;
  if (!b.bounds.expand(Math.max(bb.width, bb.height) * 0.02 + 0.5).contains(bb)) return false;
  let bad = 0, inside = 0;
  for (let i = 0; i < n; i++) {
    // low-discrepancy sample grid over the bounds
    const u = ((i * 0.618034) % 1), v = ((i * 0.7548777) % 1);
    const pt = new paper.Point(bb.x + u * bb.width, bb.y + v * bb.height);
    const ia = a.contains(pt), ib = b.contains(pt);
    if (ia) inside++;
    if (ia !== ib) bad++;
  }
  return inside === 0 ? bad === 0 : bad / Math.max(inside, 8) < 0.06;
}
/**
 * Clean geometry for booleans (merge, erase, clip): self-crossings resolved. Paper's resolver occasionally
 * produces garbage on scribbles, so the result is checked against the original and the original is kept
 * if they disagree (booleans still accept it).
 */
function resolveStroke(g: paper.Path): paper.PathItem {
  let r: paper.PathItem | null = null;
  // resolving the crossings directly (what a boolean does internally) is ~10x faster than uniting the stroke
  // with a copy of itself, where every curve overlaps another
  try { r = ((g.clone({ insert: false } as any) as any).resolveCrossings() as any).reorient(true, true) as paper.PathItem; } catch { r = null; }
  if (!r) { try { r = g.unite(g.clone({ insert: false } as any) as paper.PathItem); } catch { r = null; } }
  return r && sameCoverage(g, r) ? r : g;
}
function strokeGeom(points: SP[], size: number, o: Parameters<typeof outline>[2]): paper.PathItem | null {
  const g = strokePath(points, size, o);
  return g ? resolveStroke(g) : null;
}
function polyD(poly: Pt[]) {
  if (!poly.length) return '';
  return 'M' + poly.map(p => { const s = sp(p); return `${s.x.toFixed(1)} ${s.y.toFixed(1)}`; }).join('L') + 'Z';
}

// ---------- calligraphy nib ----------
/** With a flat nib, stroke width follows the drawing direction relative to the nib angle. */
function nibPts(points: SP[]): SP[] {
  const o = store.opts;
  if ((o.brushNib !== 'flat' && o.brushTip !== 'calligraphy') || points.length < 2) return points;
  const a0 = (o.nibAngle * Math.PI) / 180, tilted = tiltOn();
  const out: SP[] = [];
  let prev = 0.5;
  for (let i = 0; i < points.length; i++) {
    const p = points[Math.max(0, i - 1)], q = points[Math.min(points.length - 1, i + 1)];
    const dir = Math.atan2(q[1] - p[1], q[0] - p[0]);
    // a tilting pen holds the nib's edge across the way it leans
    const pt = points[i] as number[], a = tilted && pt[3] !== undefined ? pt[3] + Math.PI / 2 : a0;
    const w = o.nibThin + (1 - o.nibThin) * Math.abs(Math.sin(dir - a));
    prev = prev + (w - prev) * 0.5; // smooth abrupt changes
    out.push([points[i][0], points[i][1], prev]);
  }
  return out;
}
/** Soft-edge brush: a feather (blur) scaled to the brush size, marked so soft strokes merge only with their own kind. */
function softFx(): Effect[] {
  const k = +((store.opts as any).brushSoft || 0);
  return k > 0 ? [{ id: uid('fx'), type: 'blur', on: true, p: { r: +(k * sz(store.opts.brushSize) * 0.3).toFixed(2), brushSoft: 1 } }] : [];
}
/** The preview's feather, in screen pixels. */
const softCss = () => { const k = +((store.opts as any).brushSoft || 0); return k > 0 ? `;filter:blur(${(k * sz(store.opts.brushSize) * 0.3 * store.view.zoom).toFixed(1)}px)` : ''; };
/** The feather radius of a soft brush stroke (0: a hard-edged shape). */
const softOf = (it: Item) => { const e = it.fx.find(f => f.type === 'blur' && f.p.brushSoft); return e ? +e.p.r : 0; };
function brushOpts() {
  const o = store.opts;
  if (o.brushNib === 'flat' || o.brushTip === 'calligraphy') return { taper: o.brushTaper, pressure: true, thin: 0.95, smoothing: o.brushSmoothing };
  return { taper: o.brushTaper, pressure: o.brushPressure, smoothing: o.brushSmoothing };
}

// ---------- shaped tips (stamped along the stroke) ----------
const K = 0.5523;
const N = (x: number, y: number, ix = 0, iy = 0, ox = 0, oy = 0) => ({ x, y, ix, iy, ox, oy });
/** Unit-sized tip outlines (about -0.5..0.5), all wound clockwise so overlapping stamps fill solidly. */
export const TIP_SHAPES: Record<string, () => SubPath[]> = {
  square: () => [{ closed: true, pts: [N(-0.5, -0.5), N(0.5, -0.5), N(0.5, 0.5), N(-0.5, 0.5)] }],
  chisel: () => [{ closed: true, pts: [N(-0.5, -0.11), N(0.5, -0.11), N(0.5, 0.11), N(-0.5, 0.11)] }],
  triangle: () => [{ closed: true, pts: [N(0, -0.55), N(0.5, 0.4), N(-0.5, 0.4)] }],
  star: () => [{ closed: true, pts: Array.from({ length: 10 }, (_, i) => { const a = -Math.PI / 2 + (i * Math.PI) / 5, r = i % 2 ? 0.22 : 0.52; return N(Math.cos(a) * r, Math.sin(a) * r); }) }],
  leaf: () => [{ closed: true, pts: [N(0, -0.5, -0.42, 0.35, 0.42, 0.35), N(0, 0.5, 0.42, -0.35, -0.42, -0.35)] }],
  dot: () => [{ closed: true, pts: [N(0, -0.5, -0.5 * K, 0, 0.5 * K, 0), N(0.5, 0, 0, -0.5 * K, 0, 0.5 * K), N(0, 0.5, 0.5 * K, 0, -0.5 * K, 0), N(-0.5, 0, 0, 0.5 * K, 0, -0.5 * K)] }],
  splatter: () => Array.from({ length: 5 }, () => { const a = Math.random() * 6.28, d = Math.random() * 0.4, r = 0.06 + Math.random() * 0.14, cx = Math.cos(a) * d, cy = Math.sin(a) * d;
    return { closed: true, pts: [N(cx, cy - r, -r * K, 0, r * K, 0), N(cx + r, cy, 0, -r * K, 0, r * K), N(cx, cy + r, r * K, 0, -r * K, 0), N(cx - r, cy, 0, r * K, 0, -r * K)] }; }),
};
export const BUILTIN_TIPS = ['round', 'calligraphy', 'square', 'chisel', 'triangle', 'star', 'leaf', 'dot', 'splatter'];
const isStampTip = () => { const t = store.opts.brushTip; return t !== 'round' && t !== 'calligraphy' && !!t; };
interface Stamp { x: number; y: number; s: number; a: number }
/** Places stamps along the stroke at the chosen spacing, with pressure, direction and jitter. */
function placeStamps(points: SP[]): Stamp[] {
  const o = store.opts, size = sz(o.brushSize);
  const step = Math.max(0.3, size * o.tipSpacing);
  const out: Stamp[] = [];
  const rnd = (k: number) => (Math.random() * 2 - 1) * k;
  const add = (x: number, y: number, p: number, dir: number, lean?: number) => {
    const pf = o.brushPressure && (penInput || o.brushSimulate) ? 0.35 + p * 1.3 : 1;
    const s = size * pf * (1 - Math.random() * o.tipSizeJitter);
    const a = (o.tipFollow ? dir : lean !== undefined && tiltOn() ? lean : 0) + (rnd(o.tipAngleJitter) * Math.PI) / 180;
    const sc = rnd(o.tipScatter) * size;
    out.push({ x: x - Math.sin(dir) * sc, y: y + Math.cos(dir) * sc, s, a });
  };
  if (points.length === 1) { add(points[0][0], points[0][1], points[0][2], 0, points[0][3]); return out; }
  let carry = 0;
  add(points[0][0], points[0][1], points[0][2], Math.atan2(points[1][1] - points[0][1], points[1][0] - points[0][0]), points[0][3]);
  for (let i = 1; i < points.length; i++) {
    const [x0, y0, p0] = points[i - 1], [x1, y1, p1] = points[i];
    const L = Math.hypot(x1 - x0, y1 - y0); if (!L) continue;
    const dir = Math.atan2(y1 - y0, x1 - x0);
    let t = step - carry;
    const lean = points[i][3];
    while (t <= L) { const k = t / L; add(x0 + (x1 - x0) * k, y0 + (y1 - y0) * k, p0 + (p1 - p0) * k, dir, lean); t += step; }
    carry = L - (t - step);
    if (out.length > 2000) break;
  }
  return out;
}
function stampSubs(st: Stamp, tip: string): SubPath[] {
  const c = Math.cos(st.a) * st.s, sn = Math.sin(st.a) * st.s;
  const tf = (x: number, y: number) => ({ x: st.x + x * c - y * sn, y: st.y + x * sn + y * c });
  const tv = (x: number, y: number) => ({ x: x * c - y * sn, y: x * sn + y * c });
  return (TIP_SHAPES[tip] || TIP_SHAPES.dot)().map(sb => ({ closed: true, pts: sb.pts.map(q => { const p = tf(q.x, q.y), hi = tv(q.ix, q.iy), ho = tv(q.ox, q.oy); return { x: p.x, y: p.y, ix: hi.x, iy: hi.y, ox: ho.x, oy: ho.y }; }) }));
}
function commitStamps(strokes: SP[][]) {
  const o = store.opts, tip = o.brushTip;
  const stamps = strokes.flatMap(m => placeStamps(m));
  if (!stamps.length) return;
  const cont = container();
  const P = store.scope ? store.worldMatrix(store.scope) : [1, 0, 0, 1, 0, 0] as Mat;
  const Pi = inv(P);
  if (tip.startsWith('brush:')) {
    const page = store.doc.pages.find(p => p.id === tip.slice(6)); if (!page) return;
    const k = 1 / Math.max(page.w, page.h);
    const g = newGroup(stamps.map(st => {
      const c = Math.cos(st.a) * st.s * k, sn = Math.sin(st.a) * st.s * k;
      const local: Mat = [c, sn, -sn, c, st.x - (c * page.w / 2 - sn * page.h / 2), st.y - (sn * page.w / 2 + c * page.h / 2)];
      return { id: uid(), name: page.name, type: 'symbol', page: page.id, visible: true, locked: false, opacity: 1, blend: 'normal', m: mul(Pi, local), fx: [] } as Item;
    }), 'Brush stroke · ' + page.name);
    if (o.tipTint && store.fill.t === 'solid') g.fx.push({ ...newEffect('colorOverlay'), p: { color: store.fill.c.slice(0, 7), opacity: 1 } });
    g.fx.push(...softFx());
    cont.push(g);
    store.commit('Costume brush');
    return;
  }
  const fillPaint = store.fill.t === 'none' ? solid('#000000ff') : JSON.parse(JSON.stringify(store.fill));
  let sub = stamps.flatMap(st => stampSubs(st, tip));
  if (o.brushInside) {
    const target = store.selectedPaths()[0];
    if (target) { const g = toPaper(sub).intersect(worldGeom(target)); if (area(g) < 0.5) return; sub = fromPaper(g); }
  }
  const it = newPath(sub, fillPaint, NONE, 0, 'Brush stroke');
  it.fx = softFx();
  it.sub = it.sub.map(sb => ({ ...sb, pts: sb.pts.map(q => { const a = { x: Pi[0] * q.x + Pi[2] * q.y + Pi[4], y: Pi[1] * q.x + Pi[3] * q.y + Pi[5] }; return { ...q, x: a.x, y: a.y, ix: Pi[0] * q.ix + Pi[2] * q.iy, iy: Pi[1] * q.ix + Pi[3] * q.iy, ox: Pi[0] * q.ox + Pi[2] * q.oy, oy: Pi[1] * q.ox + Pi[3] * q.oy }; }) }));
  cont.push(it);
  store.selection = [];
  store.commit('Brush');
}
function stampPreview(strokes: SP[][]): string {
  const tip = store.opts.brushTip, z = store.view.zoom, v = store.view;
  const stamps = strokes.flatMap(m => placeStamps(m)).slice(0, 600);
  if (tip.startsWith('brush:')) return stamps.map(st => { const q = sp(st); const r = (st.s * z) / 2; return `<rect x="${q.x - r}" y="${q.y - r}" width="${2 * r}" height="${2 * r}" transform="rotate(${(st.a * 180) / Math.PI} ${q.x} ${q.y})" class="ov-stamp"/>`; }).join('');
  const sub = stamps.flatMap(st => stampSubs(st, tip === 'splatter' ? 'dot' : tip));
  return `<path d="${subToD(transformSub(sub, [z, 0, 0, z, v.x, v.y]))}" class="ov-stroke" style="fill:${previewColor()}${softCss()}"/>`;
}
/** Small preview of a tip for pickers. */
export function tipPreviewSvg(tip: string): string {
  if (tip === 'round') return '<svg viewBox="0 0 40 20"><path d="M3 14C10 3 18 3 22 10s10 7 15-4" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>';
  if (tip === 'calligraphy') return '<svg viewBox="0 0 40 20"><path d="M3 15 C10 2 18 2 22 10 S32 17 37 4 L35 3 C30 14 24 12 20 8 S8 1 1 13Z" fill="currentColor"/></svg>';
  const pts: SP[] = Array.from({ length: 30 }, (_, i) => [3 + i * 1.2, 10 + Math.sin(i / 4.5) * 5, 0.5]);
  const step = 5, stamps: Stamp[] = [];
  for (let x = 4; x <= 36; x += step) stamps.push({ x, y: 10 + Math.sin((x - 3) / 5.4) * 5, s: 7, a: 0 });
  void pts;
  const sub = stamps.flatMap(st => stampSubs(st, tip));
  return `<svg viewBox="0 0 40 20"><path d="${subToD(sub)}" fill="currentColor"/></svg>`;
}

// ---------- symmetry ----------
function mirrored(points: SP[]): SP[][] {
  const mode = store.opts.symmetry; if (mode === 'off') return [points];
  const cx = store.page.w / 2, cy = store.page.h / 2;
  const out: SP[][] = [points];
  if (mode === 'x' || mode === 'xy') out.push(points.map(([x, y, p]) => [2 * cx - x, y, p]));
  if (mode === 'y' || mode === 'xy') out.push(points.map(([x, y, p]) => [x, 2 * cy - y, p]));
  if (mode === 'xy') out.push(points.map(([x, y, p]) => [2 * cx - x, 2 * cy - y, p]));
  if (mode === 'radial') {
    const n = Math.max(2, store.opts.symmetryN);
    for (let k = 1; k < n; k++) {
      const a = (k * 2 * Math.PI) / n, c = Math.cos(a), s = Math.sin(a);
      out.push(points.map(([x, y, p]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c, p]));
    }
  }
  return out;
}
export function symmetryOverlay(): string {
  const mode = store.opts.symmetry; if (mode === 'off') return '';
  const p = store.page, c = sp({ x: p.w / 2, y: p.h / 2 });
  let s = '';
  const line = (a: Pt, b: Pt) => { const A = sp(a), B = sp(b); s += `<line x1="${A.x}" y1="${A.y}" x2="${B.x}" y2="${B.y}" class="ov-sym"/>`; };
  if (mode === 'x' || mode === 'xy') line({ x: p.w / 2, y: 0 }, { x: p.w / 2, y: p.h });
  if (mode === 'y' || mode === 'xy') line({ x: 0, y: p.h / 2 }, { x: p.w, y: p.h / 2 });
  if (mode === 'radial') { const n = store.opts.symmetryN, r = Math.max(p.w, p.h); for (let k = 0; k < n; k++) { const a = (k * 2 * Math.PI) / n - Math.PI / 2; line({ x: p.w / 2, y: p.h / 2 }, { x: p.w / 2 + Math.cos(a) * r, y: p.h / 2 + Math.sin(a) * r }); } }
  return s + `<circle cx="${c.x}" cy="${c.y}" r="3" class="ov-symc"/>`;
}

// ---------- helpers ----------
/** Geometry of an item in page space. */
function worldGeom(it: PathItem): paper.PathItem { return toPaper(itemSub(it), store.worldMatrix(it.id), it.rule); }
function setFromWorld(it: PathItem, g: paper.PathItem) {
  const P = store.parentMatrix(it.id);
  g.transform(new paper.Matrix(inv(P)));
  it.sub = fromPaper(g); delete it.shape; it.m = [1, 0, 0, 1, 0, 0];
}
function intoParent(g: paper.PathItem, P: Mat) { g.transform(new paper.Matrix(inv(P))); return g; }
const area = (g: paper.PathItem | null) => (g ? Math.abs((g as any).area || 0) : 0);
function container() { return store.scopeContainer(); }

// ---------- brush ----------
export const brushTool: Tool = {
  id: 'brush', label: 'Brush', key: 'b', icon: I.brush, cursor: 'crosshair',
  hint: 'Draw filled strokes · Pen pressure supported · [ and ] change size · Shift+click draws a straight line from the last point · Alt+click picks a colour',
  down(e) {
    if (e.alt && pickColorAt(e, 'fill')) { drawing = false; pts = []; return; }
    drawing = true;
    insideT = insideTargetAt(e.sx, e.sy);
    stabStart(e);
    if (e.shift && lastEnd) pts = [[lastEnd.x, lastEnd.y, 0.5], bpt(e.x, e.y, e)];
    else pts = [bpt(e.x, e.y, e)];
  },
  move(e) { if (!drawing) return; const q = stab(e); if (q) pts.push(bpt(q.x, q.y, e)); },
  up() {
    drawing = false;
    const o = store.opts;
    if (!pts.length) return;
    if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1] + 0.1, pts[0][2]]);
    lastEnd = { x: pts[pts.length - 1][0], y: pts[pts.length - 1][1] };
    if (isStampTip()) { commitStamps(mirrored(pts)); pts = []; return; }
    if ((o as any).brushEditable && o.brushNib !== 'flat') { commitEditableStroke(mirrored(pts)); pts = []; return; }
    let g: paper.PathItem | null = null;
    const raw: paper.Path[] = [];
    for (const m of mirrored(pts)) {
      const sp_ = strokePath(nibPts(m), sz(o.brushSize), brushOpts());
      // same winding for every stroke, so overlapping mirrored strokes add up instead of cancelling out
      if (sp_) { if (sp_.area < 0) sp_.reverse(); raw.push(sp_); }
    }
    pts = [];
    if (!raw.length) return;
    // geometry that has to go through booleans is cleaned (and checked); a plain stroke is kept exactly
    const clean = () => raw.map(resolveStroke).reduce<paper.PathItem | null>((acc, x) => (acc ? acc.unite(x) : x), null)!;
    const exact = (): paper.PathItem => raw.length === 1 ? raw[0] : new paper.CompoundPath({ children: raw.map(r => r.clone({ insert: false } as any)), insert: false } as any);
    g = exact();
    const fillPaint = store.fill.t === 'none' ? solid('#000000ff') : JSON.parse(JSON.stringify(store.fill));
    // "draw inside": clip the stroke to the selected shape
    if (o.brushInside) {
      const target = store.selectedPaths()[0];
      if (target) { g = clean().intersect(worldGeom(target)); if (area(g) < 0.5) return; }
    }
    const cont = container();
    const P = store.scope ? store.worldMatrix(store.scope) : [1, 0, 0, 1, 0, 0] as Mat;
    // paint inside: a separate stroke clipped to the object it started on (no merging)
    if (insideT) {
      const it = newPath(fromPaper(intoParent(g, P)), fillPaint, NONE, 0, 'Brush stroke');
      it.fx = softFx(); it.rule = 'nonzero';
      if (placeInside(it, insideT)) { insideT = null; store.selection = []; store.commit('Brush (inside)'); return; }
    }
    // "add to selected shape": the stroke joins the selected shape whatever its colour (it keeps its own look)
    if ((o as any).brushIntoSel && !o.brushInside) {
      const target = store.selectedPaths().find(t => !t.locked && t.visible && !t.clip);
      if (target) {
        const tg = worldGeom(target), cg = clean();
        if (tg.intersects(cg) || tg.contains(cg.interiorPoint) || cg.contains(tg.interiorPoint)) {
          setFromWorld(target, fuseGeoms([tg, cg]));
          store.select([target.id]);
          store.commit('Brush');
          return;
        }
      }
    }
    // merge with touching shapes of the same solid colour (blob brush)
    if (o.brushMerge && fillPaint.t === 'solid') {
      const gb = g.bounds;
      const gr = { x: gb.x, y: gb.y, w: gb.width, h: gb.height };
      const key = normHex(fillPaint.c);
      const sfx = softFx(), soft = sfx.length ? +sfx[0].p.r : 0;
      // every touching shape of the same colour joins the stroke (outlined and effect shapes too)
      const hits: { it: PathItem; wg: paper.PathItem }[] = [];
      for (let i = cont.length - 1; i >= 0; i--) {
        const it = cont[i];
        if (it.type !== 'path' || it.locked || !it.visible || it.fill.t !== 'solid' || normHex(it.fill.c) !== key || it.clip) continue;
        if (Math.abs(softOf(it) - soft) > 0.01 * Math.max(1, soft)) continue; // soft strokes blend only with equally soft ones
        const b = subBounds(itemSub(it), store.worldMatrix(it.id)); if (!b || !rectsIntersect(b, gr)) continue;
        const wg = worldGeom(it);
        if (!wg.intersects(g) && !wg.contains(g.interiorPoint) && !g.contains(wg.interiorPoint)) continue;
        // plain shapes merge seamlessly; shapes with an outline or effects only when the stroke starts on them
        // (a soft stroke is just a feathered plain shape: soft strokes join freely, like plain ones)
        const plainSoft = soft > 0 && it.fx.length === 1 && it.stroke.t === 'none';
        if (((it.stroke.t !== 'none' && it.sw > 0) || it.fx.length) && !plainSoft) { const s0 = raw[0].firstSegment.point; if (!wg.contains(s0)) continue; }
        hits.push({ it, wg });
      }
      if (hits.length) {
        const stroked = g; // the stroke as drawn (page space), for painting it straight onto the tiles
        const keep = hits[0].it; // the topmost one carries the result
        // Can the merged shape stay where it is? Yes when nothing above it touches the stroke, and nothing was
        // drawn over the absorbed shapes up to it: then it looks exactly like the old picture with the stroke
        // painted on, so the tiles only need the stroke painted (no redraw of everything underneath).
        const pf = store.find(keep.id)!;
        const isPlain = (it: PathItem) => it.fill.t === 'solid' && it.stroke.t === 'none' && !it.fx.length && (!it.blend || it.blend === 'normal') && (it.opacity ?? 1) === 1;
        const clearOf = (list: Item[], r: { x: number; y: number; w: number; h: number }) => list.every(o => !o.visible || hits.some(x => x.it === o) || (() => { const ob = store.bounds(o.id); return !ob || !rectsIntersect(ob, r); })());
        const absorbedOk = (h: PathItem) => { const i = pf.parent.indexOf(h); const b = store.bounds(h.id); return i >= 0 && i < pf.index && !!b && clearOf(pf.parent.slice(i + 1, pf.index), b); };
        const allPlain = !store.scope && hits.every(h => isPlain(h.it) && !clipRun(pf.parent, pf.parent.indexOf(h.it)).length);
        const inPlace = allPlain && hits.slice(1).every(h => absorbedOk(h.it)) && clearOf(pf.parent.slice(pf.index + 1), gr);
        if (!o.brushInside) g = clean();
        const style = mergedStyle(hits.map(h => h.it), keep);
        setFromWorld(keep, fuseGeoms([...hits.map(h => h.wg), g]));
        keep.stroke = style.stroke; keep.sw = style.sw; keep.join = style.join; keep.cap = style.cap; keep.fx = style.fx;
        // shading of the shapes that were absorbed moves onto the merged shape
        const moved: Item[] = [];
        for (const h of hits.slice(1)) {
          const f = store.find(h.it.id); if (!f) continue;
          const run = f.parent.splice(f.index, 1 + clipRun(f.parent, f.index).length).slice(1);
          moved.push(...run);
        }
        if (inPlace && isPlain(keep)) {
          store.tilePaint = { key: keep.id, gone: hits.slice(1).map(h => h.it.id), items: [{ it: { ...keep, sub: fromPaper(stroked), m: [1, 0, 0, 1, 0, 0], rule: 'nonzero' } as PathItem, M: [1, 0, 0, 1, 0, 0] }] };
        } else if (traditional()) {
          // as in Scratch, the merged shape keeps its place in the stacking order (shading of absorbed shapes
          // follows it)
          const f = store.find(keep.id)!;
          f.parent.splice(f.index + 1 + clipRun(f.parent, f.index).length, 0, ...moved);
        } else {
          // bring the merged shape and its shading to the top so the new stroke stays visible
          const f = store.find(keep.id)!;
          const block = f.parent.splice(f.index, 1 + clipRun(f.parent, f.index).length);
          cont.push(...block, ...moved);
          // plain shapes, no shading: on top, the merged shape covers everything it absorbed, so the new
          // picture is the old one with the merged shape painted over it
          if (allPlain && isPlain(keep)) store.tilePaint = { key: keep.id, gone: hits.slice(1).map(h => h.it.id), items: [{ it: keep, M: store.worldMatrix(keep.id) }] };
          // with shading or effects: the merged object is rendered on its own over the tiles, the stroke painted
          // in its colour meanwhile
          else if (!store.scope) store.tilePaint = { key: keep.id, gone: hits.slice(1).map(h => h.it.id), overlay: true, items: keep.fill.t === 'solid' ? [{ it: { ...keep, sub: fromPaper(stroked), m: [1, 0, 0, 1, 0, 0], rule: 'nonzero', stroke: NONE, fx: [], blend: 'normal', opacity: 1 } as PathItem, M: [1, 0, 0, 1, 0, 0] }] : [] };
        }
        store.select([keep.id]);
        store.commit('Brush');
        store.tilePaint = null;
        return;
      }
    }
    const it = newPath(fromPaper(intoParent(g, P)), fillPaint, NONE, 0, 'Brush stroke');
    it.fx = softFx();
    it.rule = 'nonzero'; // overlapping parts of the stroke stay filled, exactly like the preview
    if ((o as any).brushBehind) placeBehind(cont, it); else cont.push(it);
    store.selection = [];
    store.commit('Brush');
  },
  overlay() {
    let s = symmetryOverlay();
    if (drawing && pts.length) {
      const o = store.opts;
      if (isStampTip()) s += stampPreview(mirrored(pts));
      else for (const m of mirrored(pts)) s += `<path d="${polyD(outline(nibPts(m), sz(o.brushSize), brushOpts()))}" class="ov-stroke" style="fill:${previewColor()}${softCss()}"/>`;
    }
    return s + straightHint(lastEnd) + stabOverlay() + brushCursor(sz(store.opts.brushSize), lastPointer);
  },
};
let lastEnd: Pt | null = null;
/** Holding Shift before clicking: where the straight line from the last stroke's end would go. */
function straightHint(from: Pt | null): string {
  if (drawing || !from || !lastPointer?.shift) return '';
  const a = sp(from);
  return `<line x1="${a.x}" y1="${a.y}" x2="${lastPointer.sx}" y2="${lastPointer.sy}" class="ov-guide" stroke-dasharray="5 4"/><circle cx="${a.x}" cy="${a.y}" r="3" class="ov-snap"/>`;
}
/**
 * Editable stroke: the brush leaves an outlined centre line with a width profile (from pen pressure / mouse
 * speed and the taper) instead of a filled shape, so it can be reshaped, re-thickened (Width tool) and
 * recoloured like any line afterwards.
 */
function commitEditableStroke(strokes: SP[][]) {
  const o = store.opts;
  const P = store.scope ? store.worldMatrix(store.scope) : [1, 0, 0, 1, 0, 0] as Mat;
  const paint = store.fill.t === 'none' ? solid('#000000ff') : JSON.parse(JSON.stringify(store.fill));
  const size = sz(o.brushSize);
  const usePressure = o.brushPressure && (penInput || o.brushSimulate);
  const made: string[] = [];
  for (const m of strokes) {
    if (m.length < 2) continue;
    const path = new paper.Path({ segments: m.map(q => [q[0], q[1]]), insert: false } as any);
    const L = path.length;
    if (m.length > 2) simplifyTo(path, (0.4 + o.brushSmoothing * 4) / store.view.zoom);
    // pressure along the stroke (by distance), mouse speed standing in for it without a pen
    const acc: { d: number; p: number }[] = []; let d = 0;
    for (let i = 0; i < m.length; i++) {
      if (i) d += Math.hypot(m[i][0] - m[i - 1][0], m[i][1] - m[i - 1][1]);
      let p = m[i][2] ?? 0.5;
      if (!penInput && i) { const step = Math.hypot(m[i][0] - m[i - 1][0], m[i][1] - m[i - 1][1]) * store.view.zoom; p = Math.max(0.2, Math.min(0.9, 0.85 - step / 60)); }
      acc.push({ d, p });
    }
    if (!penInput && acc.length > 1) acc[0].p = acc[1].p; // the first point has no speed of its own
    const pAt = (u: number) => { const t = u * (d || 1); let k = 0; while (k < acc.length - 1 && acc[k + 1].d < t) k++; return acc[k].p; };
    const taper = o.brushTaper, N = 8;
    const wp: { t: number; w: number }[] = [];
    for (let k = 0; k <= N; k++) {
      const u = k / N;
      let w = usePressure ? 0.4 + pAt(u) * 1.2 : 1;
      if (taper > 0) { const span = Math.min(0.45, taper * 0.6); w *= Math.max(0.08, Math.min(1, u / span, (1 - u) / span)); }
      wp.push({ t: u, w: +w.toFixed(3) });
    }
    void L;
    const it = newPath(fromPaper(intoParent(path, P)), NONE, paint, size, 'Brush line');
    it.fx = softFx();
    it.cap = 'round'; it.join = 'round';
    if (wp.some(q => Math.abs(q.w - 1) > 0.03)) it.wp = wp;
    if (!placeInside(it, insideT)) { if ((o as any).brushBehind) placeBehind(container(), it); else container().push(it); }
    made.push(it.id);
  }
  if (!made.length) return;
  store.selection = [];
  store.commit('Brush');
}
function previewColor(stroke = false) {
  const f = stroke && store.stroke.t !== 'none' ? store.stroke : store.fill;
  if (f.t === 'solid') return f.c.slice(0, 7);
  if (f.t === 'none') return '#000';
  return basePaintColor(f).slice(0, 7);
}

// ---------- pencil (thin stroked lines for line art & fine detail) ----------
let pencilEnd: Pt | null = null;
export const pencilTool: Tool = {
  id: 'pencil', label: 'Pencil', key: 'n', icon: I.pencil, cursor: 'crosshair',
  hint: 'Draw editable outlined lines for line art and details · Shift+click continues straight from the last point · Ends close the path when they meet · Alt+click picks a colour',
  down(e) {
    if (e.alt && pickColorAt(e, 'stroke')) { drawing = false; pts = []; return; }
    drawing = true; stabStart(e); insideT = insideTargetAt(e.sx, e.sy);
    pts = e.shift && pencilEnd ? [[pencilEnd.x, pencilEnd.y, 0.5], [e.x, e.y, pr(e.pressure)]] : [[e.x, e.y, pr(e.pressure)]];
  },
  move(e) { if (!drawing) return; const q = stab(e); if (q) pts.push(bpt(q.x, q.y, e)); },
  up() {
    drawing = false;
    const o = store.opts;
    if (pts.length < 2) { pts = []; return; }
    pencilEnd = { x: pts[pts.length - 1][0], y: pts[pts.length - 1][1] };
    const tol = (0.4 + o.pencilSmoothing * 6) / store.view.zoom;
    const subs = mirrored(pts).map(m => {
      const path = new paper.Path({ segments: m.map(q => [q[0], q[1]]), insert: false } as any);
      const a = path.firstSegment.point, b = path.lastSegment.point;
      const close = m.length > 6 && a.getDistance(b) * store.view.zoom < 8;
      if (close) { path.removeSegment(path.segments.length - 1); path.closed = true; }
      if (m.length > 2) simplifyTo(path, tol);
      return path;
    });
    // pen pressure becomes the line's width profile (light touches thinner), as with an ink pen
    let wp: { t: number; w: number }[] | undefined;
    if (penInput && o.brushPressure && subs.length === 1) {
      const m = pts, D: number[] = [0];
      for (let i = 1; i < m.length; i++) D.push(D[i - 1] + Math.hypot(m[i][0] - m[i - 1][0], m[i][1] - m[i - 1][1]));
      const tot = D[D.length - 1] || 1, N = Math.min(10, Math.max(2, Math.round(m.length / 6)));
      wp = [];
      for (let k = 0; k <= N; k++) { const t = (k / N) * tot; let i = 0; while (i < m.length - 1 && D[i + 1] < t) i++; wp.push({ t: k / N, w: +(0.3 + m[i][2] * 1.4).toFixed(3) }); }
      if (!wp.some(q => Math.abs(q.w - 1) > 0.05)) wp = undefined;
    }
    pts = [];
    const compound = subs.length === 1 ? subs[0] : new paper.CompoundPath({ children: subs, insert: false } as any);
    const closedShape = subs.every(sb => sb.closed);
    const strokePaint = store.stroke.t !== 'none' ? JSON.parse(JSON.stringify(store.stroke)) : store.fill.t !== 'none' ? JSON.parse(JSON.stringify(store.fill)) : solid('#000000ff');
    const P = store.scope ? store.worldMatrix(store.scope) : [1, 0, 0, 1, 0, 0] as Mat;
    const it = newPath(fromPaper(intoParent(compound, P)), NONE, strokePaint, sz(o.pencilWidth), 'Pencil line');
    it.cap = 'round'; it.join = 'round';
    if (wp) it.wp = wp;
    // "fill closed shapes": a line whose ends meet is filled with the Fill colour
    if ((o as any).pencilFill && closedShape && store.fill.t !== 'none') it.fill = JSON.parse(JSON.stringify(store.fill));
    if (!placeInside(it, insideT)) { if ((o as any).brushBehind) placeBehind(container(), it); else container().push(it); }
    insideT = null;
    store.selection = [];
    store.commit('Pencil');
  },
  overlay() {
    let s = symmetryOverlay();
    if (drawing && pts.length > 1) {
      const w = Math.max(1, sz(store.opts.pencilWidth) * store.view.zoom);
      for (const m of mirrored(pts)) s += `<path d="M${m.map(q => { const p = sp({ x: q[0], y: q[1] }); return `${p.x.toFixed(1)} ${p.y.toFixed(1)}`; }).join('L')}" fill="none" stroke="${previewColor(true)}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" opacity="0.8"/>`;
    }
    return s + straightHint(pencilEnd) + stabOverlay() + brushCursor(sz(store.opts.pencilWidth), lastPointer);
  },
};

// ---------- smooth brush (relax jagged points on existing paths) ----------
let smoothTargets: string[] = [], smoothPick = false;
let smoothMoved = false;
let smoothLast: Pt | null = null;
/** The smooth brush is always sized on screen, so it behaves the same on tiny and huge shapes. */
const smoothRadius = () => Math.max(2, store.opts.smoothSize / 2) / store.view.zoom;
/** A point where the outline turns sharply (more than ~35°), kept by "Keep corners". */
function sharpAt(pts: PNode[], i: number, closed: boolean): boolean {
  const n = pts.length; if (!closed && (i === 0 || i === n - 1)) return true;
  const q = pts[i], a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
  // directions in and out, using the handles where there are some
  const ix = q.ix || q.iy ? -q.ix : q.x - a.x, iy = q.ix || q.iy ? -q.iy : q.y - a.y;
  const ox = q.ox || q.oy ? q.ox : b.x - q.x, oy = q.ox || q.oy ? q.oy : b.y - q.y;
  const l1 = Math.hypot(ix, iy), l2 = Math.hypot(ox, oy); if (l1 < 1e-9 || l2 < 1e-9) return false;
  return (ix * ox + iy * oy) / (l1 * l2) < Math.cos((35 * Math.PI) / 180);
}
/** Simplify mode: removes the point under the brush that bends the path least, then re-fits its neighbours' handles. */
function simplifyStep(c: Pt) {
  const r = smoothRadius();
  for (const id of smoothTargets) {
    const it = store.get(id) as PathItem | null; if (!it) continue;
    const Pi = inv(store.worldMatrix(id));
    const cl = { x: Pi[0] * c.x + Pi[2] * c.y + Pi[4], y: Pi[1] * c.x + Pi[3] * c.y + Pi[5] };
    const sc = Math.sqrt(Math.abs(Pi[0] * Pi[3] - Pi[1] * Pi[2])), rr = r * sc;
    const tol = rr * (0.08 + 0.5 * store.opts.smoothStrength);
    for (const sub of it.sub) {
      const n = sub.pts.length; if (n < (sub.closed ? 4 : 3)) continue;
      let best = -1, bd = Infinity;
      const keep = (store.opts as any).smoothKeepCorners;
      for (let i = 0; i < n; i++) {
        if (!sub.closed && (i === 0 || i === n - 1)) continue;
        if (keep && sharpAt(sub.pts, i, sub.closed)) continue;
        const q = sub.pts[i]; if (Math.hypot(q.x - cl.x, q.y - cl.y) > rr) continue;
        const a = sub.pts[(i - 1 + n) % n], b = sub.pts[(i + 1) % n];
        const L = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const dev = Math.abs((b.x - a.x) * (a.y - q.y) - (a.x - q.x) * (b.y - a.y)) / L;
        if (dev < bd) { bd = dev; best = i; }
      }
      if (best < 0 || bd > tol) continue;
      sub.pts.splice(best, 1);
      const m = sub.pts.length;
      for (const j of [(best - 1 + m) % m, best % m]) {
        if (!sub.closed && (j === 0 || j === m - 1)) continue;
        const q = sub.pts[j], a = sub.pts[(j - 1 + m) % m], b = sub.pts[(j + 1) % m];
        const tx = b.x - a.x, ty = b.y - a.y, tl = Math.hypot(tx, ty) || 1;
        const da = Math.hypot(q.x - a.x, q.y - a.y) / 3, db = Math.hypot(b.x - q.x, b.y - q.y) / 3;
        q.ix = (-tx / tl) * da; q.iy = (-ty / tl) * da; q.ox = (tx / tl) * db; q.oy = (ty / tl) * db; q.k = 'smooth';
      }
      smoothMoved = true;
    }
  }
}
/** Splits the segments near a point (de Casteljau halves) until they are shorter than about half the radius. */
function refineNear(sub: { closed: boolean; pts: PNode[] }, c: Pt, rr: number) {
  const maxLen = Math.max(rr * 0.45, 0.5);
  let guard = 400;
  for (let i = 0; i < sub.pts.length && guard > 0; i++) {
    const n = sub.pts.length; if (!sub.closed && i === n - 1) break;
    const a = sub.pts[i], b = sub.pts[(i + 1) % n];
    const p1 = { x: a.x + a.ox, y: a.y + a.oy }, p2 = { x: b.x + b.ix, y: b.y + b.iy };
    const len = Math.hypot(p1.x - a.x, p1.y - a.y) + Math.hypot(p2.x - p1.x, p2.y - p1.y) + Math.hypot(b.x - p2.x, b.y - p2.y);
    if (len <= maxLen) continue;
    // only where the segment comes within the brush (its control polygon bounds it)
    const minX = Math.min(a.x, p1.x, p2.x, b.x), maxX = Math.max(a.x, p1.x, p2.x, b.x), minY = Math.min(a.y, p1.y, p2.y, b.y), maxY = Math.max(a.y, p1.y, p2.y, b.y);
    if (c.x < minX - rr || c.x > maxX + rr || c.y < minY - rr || c.y > maxY + rr) continue;
    const m = (u: Pt, v: Pt) => ({ x: (u.x + v.x) / 2, y: (u.y + v.y) / 2 });
    const q0 = m(a, p1), q1 = m(p1, p2), q2 = m(p2, b), r0 = m(q0, q1), r1 = m(q1, q2), mid = m(r0, r1);
    a.ox = q0.x - a.x; a.oy = q0.y - a.y; b.ix = q2.x - b.x; b.iy = q2.y - b.y;
    sub.pts.splice(i + 1, 0, { x: mid.x, y: mid.y, ix: r0.x - mid.x, iy: r0.y - mid.y, ox: r1.x - mid.x, oy: r1.y - mid.y, k: 'smooth' } as PNode);
    i--; guard--; // look at the first half again
  }
}
function smoothStep(c: Pt, amount: number) {
  if ((store.opts as any).smoothMode === 'simplify') return simplifyStep(c);
  const r = smoothRadius();
  for (const id of smoothTargets) {
    const it = store.get(id) as PathItem | null; if (!it) continue;
    const Pi = inv(store.worldMatrix(id)); // the path's own points (it may carry its own placement)
    const cl = { x: Pi[0] * c.x + Pi[2] * c.y + Pi[4], y: Pi[1] * c.x + Pi[3] * c.y + Pi[5] };
    const rr = r * Math.sqrt(Math.abs(Pi[0] * Pi[3] - Pi[1] * Pi[2]));
    for (const sub of it.sub) {
      // long curves under the brush get extra points first (exact splits, the shape doesn't change), so a corner
      // between two long edges is rounded off where the brush is instead of the edges bowing out
      refineNear(sub, cl, rr);
      const n = sub.pts.length; if (n < 3) continue;
      const keep = (store.opts as any).smoothKeepCorners;
      const w = sub.pts.map((q, i) => {
        if (!sub.closed && (i === 0 || i === n - 1)) return 0;
        if (keep && sharpAt(sub.pts, i, sub.closed)) return 0;
        const d = Math.hypot(q.x - cl.x, q.y - cl.y); if (d > rr) return 0;
        const u = 1 - d / rr; return amount * u * u * (3 - 2 * u); // smoothstep falloff
      });
      if (!w.some(v => v > 0)) continue;
      // Each point under the brush moves toward the average of the outline a little way either side of it
      // (half the brush radius along the path). On a straight edge that average is the point itself, so flat
      // parts stay put and the shape never swells; a corner, bump or jag is cut in, at the brush's own scale
      // (not the spacing of the points, which after refining is tiny)
      const P = sub.pts.map(q => ({ x: q.x, y: q.y }));
      const cum = [0];
      for (let i = 1; i < n; i++) cum.push(cum[i - 1] + Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y));
      const total = sub.closed ? cum[n - 1] + Math.hypot(P[0].x - P[n - 1].x, P[0].y - P[n - 1].y) : cum[n - 1];
      const at = (d: number): Pt => {
        if (sub.closed) d = ((d % total) + total) % total; else d = Math.max(0, Math.min(total, d));
        let lo = 0, hi = n - 1; // last point with cum <= d
        while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (cum[mid] <= d) lo = mid; else hi = mid - 1; }
        const a = P[lo], b = P[(lo + 1) % n], segEnd = lo + 1 < n ? cum[lo + 1] : total;
        const t = segEnd > cum[lo] ? (d - cum[lo]) / (segEnd - cum[lo]) : 0;
        return lo + 1 >= n && !sub.closed ? a : { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      };
      const h = rr * 0.5;
      for (let i = 0; i < n; i++) {
        if (!w[i]) continue;
        const a = at(cum[i] - h), b = at(cum[i] + h), f = Math.min(0.9, w[i] * 0.8);
        sub.pts[i].x += ((a.x + b.x) / 2 - P[i].x) * f; sub.pts[i].y += ((a.y + b.y) / 2 - P[i].y) * f;
      }
      // ease the handles toward smooth tangents (Catmull-Rom style, sized to the neighbouring segments)
      for (let i = 0; i < n; i++) {
        if (!w[i]) continue;
        const q = sub.pts[i], a = sub.pts[(i - 1 + n) % n], b = sub.pts[(i + 1) % n];
        const tx = b.x - a.x, ty = b.y - a.y, tl = Math.hypot(tx, ty) || 1;
        const da = Math.hypot(q.x - a.x, q.y - a.y) / 3, db = Math.hypot(b.x - q.x, b.y - q.y) / 3;
        const f = Math.min(1, w[i] * 1.5);
        q.ix += ((-tx / tl) * da - q.ix) * f; q.iy += ((-ty / tl) * da - q.iy) * f;
        q.ox += ((tx / tl) * db - q.ox) * f; q.oy += ((ty / tl) * db - q.oy) * f;
        q.k = 'smooth';
      }
      smoothMoved = true;
    }
  }
}
export const smoothTool: Tool = {
  id: 'smooth', label: 'Smooth', key: 'shift+n', icon: I.smoothTool, cursor: 'crosshair',
  hint: 'Drag over a path to smooth out jagged points in that spot (Simplify mode removes extra points instead) · The brush keeps its on-screen size, so zoom in for small details',
  down(e) {
    smoothTargets = store.selectedPaths().filter(p => !p.locked).map(p => p.id);
    const hit = hitTest(e.sx, e.sy, { deep: true }); const hi = hit ? store.get(hit) : null;
    if (hi && hi.type === 'path' && !hi.locked && !smoothTargets.includes(hi.id)) { store.select([hi.id]); smoothTargets = [hi.id]; }
    for (const id of smoothTargets) {
      const it = store.get(id) as PathItem;
      it.sub = transformSub(itemSub(it), it.m);
      delete it.shape; it.m = [1, 0, 0, 1, 0, 0];
    }
    // nothing selected or under the press: every path the brush passes over gets smoothed
    smoothPick = smoothTargets.length === 0;
    drawing = smoothPick || smoothTargets.length > 0; smoothMoved = false; smoothLast = { x: e.x, y: e.y };
    if (drawing) { smoothStep(e, store.opts.smoothStrength * 0.45); store.live(smoothTargets); }
  },
  move(e) {
    if (!drawing || !smoothLast) { requestOverlay(); return; }
    // apply in even steps along the stroke (every ~3 screen pixels), independent of mouse event rate
    const step = 3 / store.view.zoom;
    let d = Math.hypot(e.x - smoothLast.x, e.y - smoothLast.y);
    if (d < step) { requestOverlay(); return; }
    const k = store.opts.smoothStrength * 0.45;
    if (smoothPick) {
      const hit = hitTest(e.sx, e.sy, { deep: true }); const hi = hit ? store.get(hit) : null;
      if (hi && hi.type === 'path' && !hi.locked && !smoothTargets.includes(hi.id)) {
        hi.sub = transformSub(itemSub(hi), hi.m); delete hi.shape; hi.m = [1, 0, 0, 1, 0, 0];
        smoothTargets.push(hi.id);
      }
    }
    while (d >= step) {
      const t = step / d;
      smoothLast = { x: smoothLast.x + (e.x - smoothLast.x) * t, y: smoothLast.y + (e.y - smoothLast.y) * t };
      smoothStep(smoothLast, k);
      d -= step;
    }
    store.live(smoothTargets);
  },
  up() { drawing = false; smoothLast = null; smoothPick = false; if (smoothMoved) store.commit('Smooth'); },
  hover() { requestOverlay(); },
  overlay() {
    let s = '';
    const r = smoothRadius();
    const ids = drawing ? smoothTargets : store.selectedPaths().map(p => p.id);
    for (const id of ids) {
      const it = store.get(id) as PathItem | null; if (!it || it.type !== 'path') continue;
      const W = store.worldMatrix(id);
      const g = transformSub(itemSub(it), W);
      s += `<path d="${g.map(sb => sb.pts.length ? 'M' + sb.pts.map((p, i) => { const q = sp(p); if (!i) return `${q.x} ${q.y}`; const a = sb.pts[i - 1]; const c1 = sp({ x: a.x + a.ox, y: a.y + a.oy }), c2 = sp({ x: p.x + p.ix, y: p.y + p.iy }); return `C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${q.x} ${q.y}`; }).join('') + (sb.closed && sb.pts.length > 1 ? (() => { const a = sb.pts[sb.pts.length - 1], b = sb.pts[0]; const c1 = sp({ x: a.x + a.ox, y: a.y + a.oy }), c2 = sp({ x: b.x + b.ix, y: b.y + b.iy }), q = sp(b); return `C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${q.x} ${q.y}Z`; })() : '') : '').join('')}" class="ov-path"/>`;
      if (lastPointer) for (const sb of g) for (const p of sb.pts) {
        if (Math.hypot(p.x - lastPointer.x, p.y - lastPointer.y) > r) continue;
        const q = sp(p); s += `<circle cx="${q.x}" cy="${q.y}" r="2.5" class="ov-segdot"/>`;
      }
    }
    if (lastPointer) { const q = sp(lastPointer); s += `<circle cx="${q.x}" cy="${q.y}" r="${r * store.view.zoom}" class="ov-brush shade"/>`; }
    return s;
  },
};

// ---------- eraser ----------
export const eraserTool: Tool = {
  id: 'eraser', label: 'Eraser', key: 'e', icon: I.eraser, cursor: 'crosshair',
  hint: 'Erase parts of shapes and lines · Shift: erase in a straight line · [ and ] change size · A pen\'s eraser end erases with any tool',
  down(e) { drawing = true; stabStart(e); pts = [[e.x, e.y, 0.5]]; },
  move(e) {
    if (!drawing) return;
    // Shift: a straight line from where the stroke started (sampled, so the cut follows it evenly)
    if (e.shift) { const a = pts[0], n = Math.max(2, Math.ceil(Math.hypot(e.x - a[0], e.y - a[1]) * store.view.zoom / 4)); pts = Array.from({ length: n + 1 }, (_, k) => [a[0] + (e.x - a[0]) * k / n, a[1] + (e.y - a[1]) * k / n, 0.5] as SP); return; }
    const q = stab(e); if (q) pts.push([q.x, q.y, 0.5]);
  },
  up() {
    drawing = false;
    if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1], 0.5]);
    let g: paper.PathItem | null = null;
    for (const m of mirrored(pts)) { const sg = strokeGeom(m, sz(store.opts.eraserSize), { smoothing: 0.3 }); if (sg) g = g ? g.unite(sg) : sg; }
    // its centreline tells the sides apart when it cuts a group in two (one stroke, no symmetry copies)
    const eraseLine = mirrored(pts).length === 1 && pts.length > 1 ? new paper.Path({ segments: pts.map(q => [q[0], q[1]]), insert: false } as any) : undefined;
    if (eraseLine && pts.length > 3) eraseLine.simplify(1);
    pts = [];
    if (!g) return;
    const gb = g.bounds, gr = { x: gb.x, y: gb.y, w: gb.width, h: gb.height };
    let changed = false;
    const touches = (it: PathItem, wg: paper.PathItem) => { try { return wg.intersects(g!) || wg.contains(g!.interiorPoint) || g!.contains(wg.interiorPoint); } catch { return true; } };
    // as in Scratch: when the stroke touches something selected, only the selection is erased (handy in a busy
    // drawing); otherwise everything it touches
    let only: Set<string> | null = null;
    if (store.selection.length) {
      const ids = new Set<string>();
      const add = (it: Item) => { if (it.type === 'group') it.children.forEach(add); else if (it.type === 'path') ids.add(it.id); };
      store.selected().forEach(add);
      const hit = [...ids].some(id => { const it = store.get(id) as PathItem | null; if (!it || it.locked || !it.visible) return false; const b = store.bounds(id); return !!b && rectsIntersect(b, gr) && touches(it, worldGeom(it)); });
      if (hit) only = ids;
    }
    const visit = (items: Item[], locked: boolean) => {
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (!it.visible || it.locked || locked) continue;
        if (it.type === 'group') { visit(it.children, false); if (!it.children.length) { items.splice(i, 1); changed = true; } continue; }
        if (it.type !== 'path') continue;
        if (only && !only.has(it.id)) continue;
        // "Lines only" leaves filled shapes alone (clean up line art over colour), "Fills only" the reverse
        const what = (store.opts as any).eraserWhat as string | undefined;
        const isLine = it.fill.t === 'none';
        if ((what === 'lines' && !isLine) || (what === 'fills' && isLine)) continue;
        const b = store.bounds(it.id); if (!b || !rectsIntersect(b, gr)) continue;
        const wg = worldGeom(it);
        const open = it.sub.some(s => !s.closed) && !it.shape;
        let r: paper.PathItem;
        try { r = (wg as any).subtract(g, { trace: !open }); } catch { continue; }
        const subs = fromPaper(r);
        if (!subs.length || (!open && area(r) < 0.5)) { items.splice(i, 1); changed = true; continue; }
        // pieces cut apart become separate objects (each with a copy of the shading clipped to it); gradients stay
        // where they were and a tapered line keeps its share of the taper
        const parts = islands(r, open);
        const snap = snapOf(it), wp0 = open && it.wp?.length ? it.wp : undefined;
        const finish = (c: PathItem, part: paper.PathItem) => {
          if (wp0) { const w = cutWidthProfile(wp0, wg, part); if (w) c.wp = w; else delete c.wp; }
          setFromWorld(c, part); keepGradients(snap, c);
        };
        const pieces: PathItem[] = [it];
        if (parts.length > 1) {
          const run = clipRun(items, i);
          let at = i + 1 + run.length;
          for (const _part of parts.slice(1)) {
            const c = cloneItem(it) as PathItem;
            items.splice(at++, 0, c); pieces.push(c);
            for (const sh of run) items.splice(at++, 0, cloneItem(sh));
          }
        }
        pieces.forEach((c, k) => finish(c, parts[k]));
        changed = true;
      }
    };
    const lists = store.opts.eraserMode === 'all' ? store.page.layers.filter(l => !l.locked).map(l => l.items) : store.layer.locked ? [] : [container()];
    const groupsBefore = snapGroups(lists, gr);
    if (store.opts.eraserMode === 'all') store.page.layers.forEach(l => visit(l.items, l.locked));
    else visit(container(), store.layer.locked);
    if (changed) {
      // a group the eraser cut in two becomes two groups
      const groups = splitCutGroups(groupsBefore, g, Math.max(1.5 / store.view.zoom, 0.5), undefined, eraseLine);
      store.selection = store.selection.filter(id => store.get(id));
      if (groups.length && store.selection.some(id => groups.includes(id))) store.selection = [...new Set([...store.selection, ...groups])];
      store.commit('Erase'); store.emit('selection');
    }
  },
  overlay() {
    let s = symmetryOverlay();
    if (drawing && pts.length) for (const m of mirrored(pts)) s += `<path d="${polyD(outline(m, sz(store.opts.eraserSize), { smoothing: 0.3 }))}" class="ov-erase"/>`;
    return s + stabOverlay() + brushCursor(sz(store.opts.eraserSize), lastPointer, 'ov-brush erase');
  },
};

/**
 * The separate pieces of a shape: each outline with the holes inside it (filled shapes), or each open line.
 * One piece comes back as the shape itself.
 */
function islands(r: paper.PathItem, open: boolean): paper.PathItem[] {
  if (!(r instanceof paper.CompoundPath) || r.children.length < 2) return [r];
  const kids = r.children.slice() as paper.Path[];
  if (open) return kids.map(k => { const c = k.clone({ insert: false } as any) as paper.Path; return c; });
  // a child is a hole when an odd number of the other children contain it
  const depth = kids.map((k, i) => { const p = k.interiorPoint; let n = 0; kids.forEach((o, j) => { if (j !== i && o.bounds.contains(k.bounds) && o.contains(p)) n++; }); return n; });
  const outers = kids.map((k, i) => ({ k, i })).filter(x => depth[x.i] % 2 === 0);
  if (outers.length < 2) return [r];
  const groups = new Map<number, paper.Path[]>(outers.map(o => [o.i, [o.k]]));
  kids.forEach((k, i) => {
    if (depth[i] % 2 === 0) return;
    // the smallest outline holding this hole
    let best = -1, ba = Infinity;
    for (const o of outers) { const a = o.k.bounds.width * o.k.bounds.height; if (o.k.bounds.contains(k.bounds) && o.k.contains(k.interiorPoint) && a < ba) { best = o.i; ba = a; } }
    (groups.get(best) || groups.get(outers[0].i)!).push(k);
  });
  return [...groups.values()].map(list => {
    const c = new paper.CompoundPath({ children: list.map(x => x.clone({ insert: false } as any)), insert: false } as any) as paper.PathItem;
    c.fillRule = r.fillRule;
    return c;
  });
}

// ---------- shade brush ----------
let shadeTarget: { id: string | null; light: boolean; color: string } | null = null;
/** The clip base an item belongs to (itself, or the shape a shading piece is clipped to). */
function baseOf(it: Item): PathItem | null {
  if (!it.clip) return it.type === 'path' && it.fill.t !== 'none' ? it : null;
  const f = store.find(it.id)!;
  for (let i = f.index - 1; i >= 0; i--) { const c = f.parent[i]; if (!c.clip) return c.type === 'path' && c.fill.t !== 'none' ? c : null; }
  return null;
}
function shadeColor(base: PathItem, light: boolean) {
  const o = store.opts;
  if (o.shadeUnified) return light ? unifiedLight(o.shadeAmount) : unifiedShadow(o.shadeAmount);
  return shade(basePaintColor(base.fill), (light ? 1 : -1) * o.shadeAmount);
}
export const shadeTool: Tool = {
  id: 'shade', label: 'Shade Brush', key: 's', icon: I.shade, cursor: 'crosshair',
  hint: 'Paint shadows/highlights that stay inside shapes · Colour comes from each shape · Alt swaps shadow/light · Auto: the side facing the light (Auto Shade\'s direction) gets light · Pen pressure sets the strength · "Across shapes" shades every shape the stroke touches',
  down(e) {
    const id = hitTest(e.sx, e.sy, { deep: true });
    const it = id ? store.get(id) : null;
    const base = it ? baseOf(it) : null;
    let light = (store.opts.shadeMode === 'light') !== e.alt;
    // Auto: the side of the shape facing the light (the Auto Shade dial's direction) gets light, the rest shadow
    if ((store.opts.shadeMode as string) === 'auto' && base) {
      const b = store.bounds(base.id);
      if (b) { const a = (autoShadeDefaults.angle * Math.PI) / 180; light = ((e.x - b.x - b.w / 2) * Math.cos(a) - (e.y - b.y - b.h / 2) * Math.sin(a) > 0) !== e.alt; }
    }
    shadeTarget = null;
    if (!base && !store.opts.shadeAcross) return;
    shadeTarget = { id: base?.id || null, light, color: base ? shadeColor(base, light) : (light ? '#fff2c8' : '#3b2d6b') };
    drawing = true; stabStart(e); pts = [[e.x, e.y, pr(e.pressure)]];
  },
  move(e) { if (!drawing) return; const q = stab(e); if (q) pts.push(bpt(q.x, q.y, e)); },
  up() {
    drawing = false;
    const t = shadeTarget; shadeTarget = null;
    if (!t || pts.length < 1) { pts = []; return; }
    const o = store.opts;
    if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1], pts[0][2]]);
    const g = strokeGeom(pts, sz(o.shadeSize), { pressure: true, smoothing: 0.6, taper: 0.15 });
    // with a pen, pressing harder shades more strongly
    const strength = penInput ? Math.max(0.25, Math.min(1, (pts.reduce((a, q) => a + q[2], 0) / pts.length) * 1.6)) : 1;
    pts = [];
    if (!g) return;
    const targets: PathItem[] = [];
    if (o.shadeAcross) {
      const gb = g.bounds, gr = { x: gb.x, y: gb.y, w: gb.width, h: gb.height };
      for (const it of container()) {
        if (it.type !== 'path' || it.clip || it.locked || !it.visible || it.fill.t === 'none') continue;
        const b = store.bounds(it.id); if (b && rectsIntersect(b, gr)) targets.push(it);
      }
    } else if (t.id) { const b = store.get(t.id); if (b && b.type === 'path') targets.push(b); }
    const unified = o.shadeUnified;
    const blend = unified ? (t.light ? 'screen' : 'multiply') : o.shadeBlend;
    const fx = styleEffects(o.shadeStyle as ShadeStyle, o.shadeSoft);
    let any = false;
    for (const base of targets) {
      const piece = g.intersect(worldGeom(base));
      if (area(piece) < 0.5) continue;
      const pid = addShadePiece(base, piece, shadeColor(base, t.light), { blend, fx, name: 'Shade' });
      if (pid) { any = true; if (strength < 1) { const pi = store.get(pid); if (pi) pi.opacity = (pi.opacity ?? 1) * strength; } }
    }
    if (any) store.commit('Shade');
  },
  overlay() {
    let s = '';
    if (drawing && pts.length && shadeTarget) s += `<path d="${polyD(outline(pts, sz(store.opts.shadeSize), { pressure: true, smoothing: 0.6, taper: 0.15 }))}" class="ov-stroke" style="fill:${shadeTarget.color.slice(0, 7)}"/>`;
    return s + stabOverlay() + brushCursor(sz(store.opts.shadeSize), lastPointer, 'ov-brush shade');
  },
};

// ---------- pattern brush ----------
let patTarget: { id: string | null } | null = null;
export const patternBrushTool: Tool = {
  id: 'patternBrush', label: 'Pattern Brush', key: '', icon: I.patternBrush, cursor: 'crosshair',
  hint: 'Paint the current pattern onto shapes. It stays inside the shape you start on (or every shape with "Across shapes"). Off any shape it paints a free pattern stroke',
  down(e) {
    const id = hitTest(e.sx, e.sy, { deep: true });
    const it = id ? store.get(id) : null;
    const base = it ? (it.clip ? baseOf(it) : it.type === 'path' && it.fill.t !== 'none' ? it : null) : null;
    patTarget = { id: base?.id || null };
    drawing = true; stabStart(e); pts = [[e.x, e.y, pr(e.pressure)]];
  },
  move(e) { if (!drawing) return; const q = stab(e); if (q) pts.push(bpt(q.x, q.y, e)); },
  up() {
    drawing = false;
    const t = patTarget; patTarget = null;
    if (!t || !pts.length) { pts = []; return; }
    const o = store.opts;
    if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1], pts[0][2]]);
    const g = strokeGeom(pts, sz(o.brushSize), { pressure: o.brushPressure, smoothing: o.brushSmoothing, taper: o.brushTaper });
    const p0 = pts[0], pn = pts[pts.length - 1];
    pts = [];
    if (!g) return;
    let paint = currentPattern();
    // "Follow stroke": the pattern turns with the stroke's direction and starts where it starts
    if ((o as any).patFollow && Math.hypot(pn[0] - p0[0], pn[1] - p0[1]) > 1) {
      const deg = (Math.atan2(pn[1] - p0[1], pn[0] - p0[0]) * 180) / Math.PI;
      paint = { ...paint, a: (paint.a || 0) + deg, x: p0[0], y: p0[1] };
    }
    const targets: PathItem[] = [];
    if (o.shadeAcross) {
      const gb = g.bounds, gr = { x: gb.x, y: gb.y, w: gb.width, h: gb.height };
      for (const it of container()) if (it.type === 'path' && !it.clip && !it.locked && it.visible && it.fill.t !== 'none') { const b = store.bounds(it.id); if (b && rectsIntersect(b, gr)) targets.push(it); }
    } else if (t.id) { const b = store.get(t.id); if (b && b.type === 'path') targets.push(b); }
    if (!targets.length) {
      const P = store.scope ? store.worldMatrix(store.scope) : [1, 0, 0, 1, 0, 0] as Mat;
      const it = newPath(fromPaper(intoParent(g, P)), paint, NONE, 0, 'Pattern stroke');
      container().push(it);
      store.commit('Pattern brush');
      return;
    }
    let any = false;
    for (const base of targets) {
      const piece = g.intersect(worldGeom(base));
      if (area(piece) < 0.5) continue;
      if (addShadePiece(base, piece, paint, { blend: 'normal', fx: [], name: 'Pattern paint' })) any = true;
    }
    if (any) store.commit('Pattern brush');
  },
  overlay() {
    let s = '';
    if (drawing && pts.length) s += `<path d="${polyD(outline(pts, sz(store.opts.brushSize), { pressure: store.opts.brushPressure, smoothing: store.opts.brushSmoothing, taper: store.opts.brushTaper }))}" class="ov-stroke" style="fill:${currentPattern().c.slice(0, 7)};opacity:.5"/>`;
    return s + stabOverlay() + brushCursor(sz(store.opts.brushSize), lastPointer, 'ov-brush shade');
  },
};

// ---------- spray / stipple ----------
let dots: [number, number, number][] = [];
let sprayTarget: PathItem | null = null;
let sprayLight = false;
let sprayTimer = 0;
function sprayAt(x: number, y: number, pressure: number) {
  const o = store.opts;
  const r = sz(o.spraySize) / 2;
  const n = Math.max(1, Math.round(o.sprayDensity * (0.5 + pressure)));
  for (let k = 0; k < n; k++) {
    // denser toward the centre, like an airbrush
    const a = Math.random() * Math.PI * 2, d = r * Math.pow(Math.random(), 0.75);
    const size = o.sprayDot * (1 - o.sprayVar * Math.random()) / 2;
    dots.push([x + Math.cos(a) * d, y + Math.sin(a) * d, Math.max(0.15, size)]);
  }
}
let sprayPos: PEvt | null = null;
function circleSub(x: number, y: number, r: number) {
  const k = 0.5523 * r;
  return { closed: true, pts: [
    { x, y: y - r, ix: -k, iy: 0, ox: k, oy: 0 }, { x: x + r, y, ix: 0, iy: -k, ox: 0, oy: k },
    { x, y: y + r, ix: k, iy: 0, ox: -k, oy: 0 }, { x: x - r, y, ix: 0, iy: k, ox: 0, oy: -k }] };
}
// Spray copies: the dots are replaced by copies of a chosen object, sized by each dot and turned at random.
let sprayParticle: { items: Item[]; c: Pt; r: number } | null = null;
/** Takes the selection as the spray particle (mode bar: "Copies of selection"). */
export function setSprayParticle(): boolean {
  const b = store.selectionBounds(); const items = store.selected();
  if (!b || !items.length) return false;
  sprayParticle = { items: items.map(i => JSON.parse(JSON.stringify(i))), c: { x: b.x + b.w / 2, y: b.y + b.h / 2 }, r: Math.max(b.w, b.h) / 2 || 1 };
  return true;
}
export const hasSprayParticle = () => !!sprayParticle;
function sprayCopies() {
  const src = sprayParticle!, rot = ((store.opts as any).sprayRotate ?? 180) * Math.PI / 180;
  const list = dots.slice(0, 400); dots = []; // a few hundred copies at most per spray
  const kids: Item[] = [];
  for (const [x, y, r] of list) {
    const k = (r * 2.2) / src.r, a = (Math.random() * 2 - 1) * rot;
    const M = mul(translateM(x, y), mul(rotateM(a, 0, 0), mul(scaleM(k, k, 0, 0), translateM(-src.c.x, -src.c.y))));
    for (const s0 of src.items) { const c = cloneItem(s0); applyTransform(c, M, false); kids.push(c); }
  }
  if (!kids.length) return;
  const g = newGroup(kids, 'Spray');
  if (store.scope) g.m = inv(store.worldMatrix(store.scope));
  container().push(g);
  store.commit('Spray');
}
export const sprayTool: Tool = {
  id: 'spray', label: 'Spray / Stipple', key: 'j', icon: I.spray, cursor: 'crosshair',
  hint: 'Spray clusters of vector dots · Hold still to build up · "Inside shape" clips to the shape you start on · "Shade tone" tints from that shape · Alt: highlight tone',
  down(e) {
    const o = store.opts;
    dots = []; sprayTarget = null; sprayLight = e.alt;
    if (o.sprayClip) { const id = hitTest(e.sx, e.sy, { deep: true }); const it = id ? store.get(id) : null; sprayTarget = it ? baseOf(it) : null; } // off any shape it sprays freely
    drawing = true; sprayPos = e; sprayAt(e.x, e.y, e.pressure);
    clearInterval(sprayTimer);
    sprayTimer = window.setInterval(() => { if (drawing && sprayPos) { sprayAt(sprayPos.x, sprayPos.y, sprayPos.pressure); requestOverlay(); } }, 45);
  },
  move(e) { if (drawing) { sprayPos = e; sprayAt(e.x, e.y, e.pressure); } },
  up() {
    clearInterval(sprayTimer);
    if (!drawing) return;
    drawing = false;
    const o = store.opts;
    if (!dots.length) return;
    if (sprayParticle && (o as any).sprayCopies) { sprayCopies(); return; }
    let color = store.fill.t === 'solid' ? store.fill.c : '#000000ff';
    if (sprayTarget && o.sprayShade) color = shade(basePaintColor(sprayTarget.fill), (sprayLight ? 1 : -1) * Math.max(0.25, o.shadeAmount));
    const it = newPath(dots.map(([x, y, r]) => circleSub(x, y, r)), solid(color), NONE, 0, 'Spray');
    dots = [];
    if (sprayTarget) {
      const f = store.find(sprayTarget.id); if (!f) return;
      const pi = inv(store.parentMatrix(sprayTarget.id));
      it.m = pi;
      it.clip = true;
      let idx = f.index + 1; while (idx < f.parent.length && f.parent[idx].clip) idx++;
      f.parent.splice(idx, 0, it);
    } else {
      if (store.scope) it.m = inv(store.worldMatrix(store.scope));
      container().push(it);
    }
    store.commit('Spray');
  },
  overlay() {
    let s = '';
    if (drawing && dots.length) {
      const z = store.view.zoom;
      const col = sprayTarget && store.opts.sprayShade ? shade(basePaintColor(sprayTarget.fill), (sprayLight ? 1 : -1) * Math.max(0.25, store.opts.shadeAmount)) : (store.fill.t === 'solid' ? store.fill.c : '#000000');
      s += `<g style="fill:${col.slice(0, 7)}">` + dots.map(([x, y, r]) => { const p = sp({ x, y }); return `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${Math.max(0.5, r * z).toFixed(2)}"/>`; }).join('') + '</g>';
    }
    return s + brushCursor(sz(store.opts.spraySize), lastPointer, 'ov-brush shade');
  },
};

// ---------- knife ----------
export const knifeTool: Tool = {
  id: 'knife', label: 'Knife', key: 'k', icon: I.knife, cursor: 'crosshair',
  hint: 'Drag across shapes to slice them into separate pieces · Draw a closed loop to cut out the area inside it · Shift for a straight cut · Set a gap in the mode bar to leave space between the pieces',
  down(e) { drawing = true; pts = [[e.x, e.y, 0.5]]; knifeShift = e.shift; },
  move(e) { if (!drawing) return; if (knifeShift || e.shift) pts = [pts[0], [e.x, e.y, 0.5]]; else pts.push([e.x, e.y, 0.5]); },
  up() {
    drawing = false;
    if (pts.length < 2) { pts = []; return; }
    // a loop that ends where it started cuts out the enclosed area as its own piece (cookie cutter)
    const p0 = pts[0], pn = pts[pts.length - 1];
    if (pts.length > 8 && Math.hypot(pn[0] - p0[0], pn[1] - p0[1]) * store.view.zoom < 14) {
      const loop = new paper.Path({ segments: pts.map(p => [p[0], p[1]]), closed: true, insert: false } as any);
      simplifyTo(loop, 0.5 / store.view.zoom);
      pts = [];
      cookieCut(loop);
      return;
    }
    const line = new paper.Path({ segments: pts.map(p => [p[0], p[1]]), insert: false } as any);
    if (pts.length > 2) line.simplify(1);
    pts = [];
    let blade: paper.PathItem;
    try { blade = PaperOffset.offsetStroke(line as any, 0.3 / Math.max(0.5, store.view.zoom), { cap: 'butt', insert: false } as any) as any; } catch { return; }
    const lb = line.bounds; const lr = { x: lb.x, y: lb.y, w: lb.width, h: lb.height };
    let changed = false; const newIds: string[] = [];
    const groupsBefore = snapGroups([container()], lr);
    // shapes inside groups are cut too (and then each side of the cut becomes its own group)
    const cutIn = (cont: Item[]) => {
    for (let i = cont.length - 1; i >= 0; i--) {
      const it = cont[i];
      if (it.type === 'group' && it.visible && !it.locked) { cutIn(it.children); continue; }
      if (it.type !== 'path' || it.locked || !it.visible || it.clip) continue;
      const b = store.bounds(it.id); if (!b || !rectsIntersect(b, lr)) continue;
      const wg = worldGeom(it);
      if (!wg.intersects(line)) continue;
      const P = store.parentMatrix(it.id);
      const open = itemSub(it).every(sb => !sb.closed);
      let geoms: paper.PathItem[] = [];
      if (open) geoms = splitOpenAt(wg, line);
      else {
        // the thin blade tells which regions the cut separates; each piece then gets the blade strip
        // back so neighbouring pieces meet exactly at the cut line with no visible gap
        const gap = (store.opts as any).knifeGap || 0;
        if (gap > 0) {
          // a gap: the pieces are cut apart by a strip as wide as the gap
          let wide: paper.PathItem;
          try { wide = PaperOffset.offsetStroke(line as any, gap / 2, { cap: 'butt', insert: false } as any) as any; } catch { continue; }
          geoms = splitIslands(wg.subtract(wide));
          if (geoms.length < 2) continue;
        } else {
        const islands = splitIslands(wg.subtract(blade));
        if (islands.length < 2) continue;
        geoms = islands.map(isl => {
          const grown = wg.intersect(isl.unite(blade));
          const parts = splitIslands(grown);
          return parts.length > 1 ? parts.sort((x, y) => area(y) - area(x))[0] : grown;
        });
        }
      }
      if (geoms.length < 2) continue;
      const run = clipRun(cont, i);
      const out: Item[] = [];
      const snap = snapOf(it);
      geoms.forEach((g, k) => {
        const c = cloneItem(it) as PathItem; // fresh ids for the piece and its effects
        c.name = `${it.name} ${k + 1}`; c.clip = false;
        // a tapered line keeps its share of the taper; on a filled shape the profile no longer fits
        if (open && it.wp?.length) { const w = cutWidthProfile(it.wp, wg, g); if (w) c.wp = w; else delete c.wp; } else delete c.wp;
        c.sub = fromPaper(intoParent(g, P)); delete c.shape; c.m = [1, 0, 0, 1, 0, 0];
        keepGradients(snap, c);
        out.push(c, ...run.map(r => cloneItem(r))); // shading / pattern layers stay clipped to every piece
        newIds.push(c.id);
      });
      cont.splice(i, 1 + run.length, ...out);
      changed = true;
    }
    };
    cutIn(container());
    if (changed) {
      const near = Math.max(2 / store.view.zoom, ((store.opts as any).knifeGap || 0) / 2 + 1 / store.view.zoom);
      const groups = splitCutGroups(groupsBefore, blade, near, undefined, line);
      store.selection = groups.length ? [...groups, ...newIds.filter(id => container().some(x => x.id === id))] : newIds;
      store.commit('Knife'); store.emit('selection');
    }
  },
  overlay() {
    if (!drawing || pts.length < 1) return '';
    let s = `<path d="M${pts.map(p => { const s = sp({ x: p[0], y: p[1] }); return `${s.x} ${s.y}`; }).join('L')}" class="ov-knife"/>`;
    // back at the start: letting go here cuts the loop out as its own piece
    const p0 = pts[0], pn = pts[pts.length - 1];
    if (pts.length > 8 && Math.hypot(pn[0] - p0[0], pn[1] - p0[1]) * store.view.zoom < 14) { const q = sp({ x: p0[0], y: p0[1] }); s += `<circle cx="${q.x}" cy="${q.y}" r="8" class="ov-end to"/>` + label(q.x, q.y + 20, 'cut out'); }
    return s;
  },
};
let knifeShift = false;
/** Splits every shape under a closed loop into the part inside it and the part outside it. */
function cookieCut(loop: paper.Path) {
  const lb = loop.bounds; const lr = { x: lb.x, y: lb.y, w: lb.width, h: lb.height };
  const newIds: string[] = [];
  const cutIn = (cont: Item[]) => {
  for (let i = cont.length - 1; i >= 0; i--) {
    const it = cont[i];
    if (it.type === 'group' && it.visible && !it.locked) { cutIn(it.children); continue; }
    if (it.type !== 'path' || it.locked || !it.visible || it.clip) continue;
    if (!itemSub(it).some(sb => sb.closed)) continue;
    const b = store.bounds(it.id); if (!b || !rectsIntersect(b, lr)) continue;
    const wg = worldGeom(it);
    const inside = wg.intersect(loop), outside = wg.subtract(loop);
    if (area(inside) < 0.5 || area(outside) < 0.5) continue;
    const P = store.parentMatrix(it.id);
    const run = clipRun(cont, i);
    const snap = snapOf(it);
    const piece = (g: paper.PathItem, name: string) => {
      const c = cloneItem(it) as PathItem; c.name = name; c.clip = false;
      c.sub = fromPaper(intoParent(g, P)); delete c.shape; delete c.wp; c.m = [1, 0, 0, 1, 0, 0];
      keepGradients(snap, c);
      return c;
    };
    const out = piece(outside, it.name), cut = piece(inside, it.name + ' cut-out');
    cont.splice(i, 1 + run.length, out, ...run.map(r => cloneItem(r)), cut, ...run.map(r => cloneItem(r)));
    newIds.push(cut.id);
  }
  };
  const groupsBefore = snapGroups([container()], lr);
  cutIn(container());
  if (newIds.length) {
    const groups = splitCutGroups(groupsBefore, loop, 1, p => (loop.contains(new paper.Point(p.x, p.y)) ? 1 : 0));
    store.selection = groups.length ? groups : newIds; store.commit('Cut out'); store.emit('selection');
  }
}


// ---------- cutting: gradients stay put, groups come apart ----------
interface CutSnap { m: Mat; sub: SubPath[]; fill: PathItem['fill']; stroke: PathItem['stroke']; sw: number }
const snapOf = (it: PathItem): CutSnap => ({ m: it.m, sub: itemSub(it), fill: it.fill, stroke: it.stroke, sw: it.sw });
/**
 * A piece cut from a shape or line keeps its share of the original's gradients: they stay pinned to where they lay
 * across the whole object, instead of each piece stretching the full gradient over itself. (The piece's points are
 * in the original's parent space.)
 */
function keepGradients(o: CutSnap, piece: PathItem) {
  const fix = (p: PathItem['fill'], stroke: boolean): PathItem['fill'] => {
    if (p.t !== 'linear' && p.t !== 'radial') return p;
    let gt = p.gt;
    if (!gt) {
      const b = subBounds(o.sub); if (!b) return p;
      let { x, y, w, h } = b; const t = stroke ? Math.max(o.sw, 0.5) : 0;
      if (w < 0.01 && t) { x -= (t - w) / 2; w = t; }
      if (h < 0.01 && t) { y -= (t - h) / 2; h = t; }
      if (w < 1e-6 || h < 1e-6) return p;
      gt = [w, 0, 0, h, x, y];
    }
    return { ...JSON.parse(JSON.stringify(p)), gt: mul(o.m, gt as Mat).map(v => +v.toFixed(6)) };
  };
  piece.fill = fix(o.fill, false); piece.stroke = fix(o.stroke, true);
}
/** Which part of a line a piece is (0..1 of the original's length), so a tapered line keeps its taper. */
function cutWidthProfile(wp: { t: number; w: number }[], orig: paper.PathItem, piece: paper.PathItem): { t: number; w: number }[] | undefined {
  try {
    const op = (orig instanceof paper.CompoundPath ? orig.children[0] : orig) as paper.Path, pp = (piece instanceof paper.CompoundPath ? piece.children[0] : piece) as paper.Path;
    const L = op.length; if (!(L > 0) || !pp.firstSegment) return undefined;
    let t0 = op.getOffsetOf(op.getNearestPoint(pp.firstSegment.point)) / L, t1 = op.getOffsetOf(op.getNearestPoint(pp.lastSegment.point)) / L;
    if (!isFinite(t0) || !isFinite(t1) || Math.abs(t1 - t0) < 1e-4) return undefined;
    const at = (t: number) => { const q = [...wp].sort((a, b) => a.t - b.t); if (t <= q[0].t) return q[0].w; for (let i = 1; i < q.length; i++) if (t <= q[i].t) { const u = (t - q[i - 1].t) / ((q[i].t - q[i - 1].t) || 1); return q[i - 1].w + (q[i].w - q[i - 1].w) * u; } return q[q.length - 1].w; };
    const out: { t: number; w: number }[] = [];
    for (let k = 0; k <= 8; k++) out.push({ t: k / 8, w: +at(t0 + (t1 - t0) * k / 8).toFixed(3) });
    return out;
  } catch { return undefined; }
}
function leafIds(it: Item, out = new Set<string>()): Set<string> { if (it.type === 'group') it.children.forEach(c => leafIds(c, out)); else out.add(it.id); return out; }
/** The area a part covers (a line: its outline's width). */
function leafArea(it: Item): paper.PathItem | null {
  if (it.type !== 'path' || it.clip || !it.visible) return null;
  try {
    const wg = worldGeom(it);
    if (it.fill.t === 'none' || itemSub(it).every(sb => !sb.closed)) {
      if (it.stroke.t === 'none' || !it.sw) return null;
      return PaperOffset.offsetStroke(wg as any, Math.max(0.5, it.sw / 2), { cap: 'round', join: 'round', insert: false } as any) as any;
    }
    return wg;
  } catch { return null; }
}
interface GroupSnap { id: string; U: paper.PathItem; leaves: Set<string> }
/** Before a cut: the groups it may reach, each with the area its parts cover. */
function snapGroups(lists: Item[][], r: { x: number; y: number; w: number; h: number }): GroupSnap[] {
  const out: GroupSnap[] = [];
  for (const cont of lists) for (const it of cont) {
    if (it.type !== 'group' || it.locked || !it.visible) continue;
    const b = store.bounds(it.id); if (!b || !rectsIntersect(b, r)) continue;
    const leaves = leafIds(it); if (leaves.size > 300) continue;
    const gs: paper.PathItem[] = [];
    for (const id of leaves) { const x = store.get(id); const a = x ? leafArea(x) : null; if (a) gs.push(a); }
    if (!gs.length) continue;
    try { out.push({ id: it.id, U: uniteAll(gs), leaves }); } catch { /* too tangled to tell: leave the group whole */ }
  }
  return out;
}
/** A point on a part (inside a shape, halfway along a line), in page space. */
function leafPoint(it: Item): Pt | null {
  if (it.type === 'path') {
    try {
      const wg = worldGeom(it);
      if (it.fill.t !== 'none' && itemSub(it).some(sb => sb.closed)) { const q = wg.interiorPoint; return { x: q.x, y: q.y }; }
      const p0 = (wg instanceof paper.CompoundPath ? wg.children[0] : wg) as paper.Path; const q = p0.getPointAt(p0.length / 2); if (q) return { x: q.x, y: q.y };
    } catch { /* fall back to its box */ }
  }
  const b = store.bounds(it.id); return b ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : null;
}
/** Does a region's edge run along the cut? (A region away from the cut was already apart from the rest.) */
function alongCut(r: paper.PathItem, cutter: paper.PathItem, near: number): boolean {
  const paths = (r instanceof paper.CompoundPath ? r.children : [r]) as paper.Path[];
  for (const p of paths) {
    const L = p.length; if (!(L > 0)) continue;
    const n = Math.min(160, Math.max(24, Math.ceil(L / near)));
    for (let k = 0; k < n; k++) { const q = p.getPointAt((k / n) * L); if (!q) continue; const c = cutter.getNearestPoint(q); if (c && c.getDistance(q) < near) return true; }
  }
  return false;
}
/**
 * After a cut through a group: each side of the cut becomes its own group (with the group's effects and settings),
 * so the halves can be moved apart. Parts that were already apart from the rest stay with the nearest side.
 * `side` can tell the sides directly (inside / outside a cookie-cutter loop).
 */
/** The sides of a cut line, carried on straight past its ends so it divides the whole box. */
function lineSides(line: paper.Path, box: paper.Rectangle): paper.PathItem[] {
  try {
    const ext = line.clone({ insert: false } as any) as paper.Path, D = box.width + box.height + 10;
    const a = ext.firstSegment.point, b = ext.lastSegment.point;
    const ta = ext.getTangentAt(0), tb = ext.getTangentAt(ext.length);
    if (!ta || !tb) return [];
    ext.insert(0, a.subtract(ta.normalize(D))); ext.add(b.add(tb.normalize(D)));
    const blade = PaperOffset.offsetStroke(ext as any, 0.05, { cap: 'butt', insert: false } as any) as any as paper.PathItem;
    const rect = new paper.Path.Rectangle({ rectangle: box.expand(20), insert: false } as any);
    return splitIslands(rect.subtract(blade));
  } catch { return []; }
}
function splitCutGroups(snaps: GroupSnap[], cutter: paper.PathItem, near: number, side?: (p: Pt) => number, line?: paper.Path): string[] {
  const made: string[] = [];
  for (const sn of snaps) {
    const G = store.get(sn.id) as GroupItem | null; if (!G || G.type !== 'group') continue;
    const now = leafIds(G);
    if (now.size === sn.leaves.size && [...now].every(id => sn.leaves.has(id))) continue; // nothing in it was cut
    let regions: paper.PathItem[] = [], centre: Pt[] = [], touched: boolean[] = [];
    if (!side) {
      try { regions = splitIslands(sn.U.subtract(cutter)); } catch { continue; }
      if (regions.length < 2) continue;
      touched = regions.map(r => alongCut(r, cutter, near));
      centre = regions.map(r => ({ x: r.bounds.center.x, y: r.bounds.center.y }));
    }
    // with a cut line: the pieces on the same side of it go in one group (a cut through two separate parts of the
    // group makes two groups, not four)
    const sides = line && !side ? lineSides(line, sn.U.bounds) : [];
    const sideOf = (r: paper.PathItem) => { try { const q = r.interiorPoint; const k = sides.findIndex(x => x.contains(q)); return k < 0 ? 0 : k; } catch { return 0; } };
    const regionKey = sides.length >= 2 ? regions.map(sideOf) : null;
    const which = (pt: Pt): number => {
      if (side) return side(pt);
      const P = new paper.Point(pt.x, pt.y);
      let k = regions.findIndex(r => r.contains(P));
      if (k < 0) { let bd = Infinity; regions.forEach((r, i) => { const c = r.getNearestPoint(P); const d = c ? c.getDistance(P) : Infinity; if (d < bd) { bd = d; k = i; } }); }
      // a region the cut doesn't run along joins the nearest one it does
      if (k >= 0 && !touched[k]) { let bd = Infinity, best = k; regions.forEach((_, i) => { if (!touched[i]) return; const d = Math.hypot(centre[i].x - centre[k].x, centre[i].y - centre[k].y); if (d < bd) { bd = d; best = i; } }); k = best; }
      return regionKey && k >= 0 ? regionKey[k] : k;
    };
    const assign = new Map<string, number>();
    const walk = (list: Item[]) => {
      let base = -1;
      for (const it of list) {
        if (it.type === 'group') { walk(it.children); continue; }
        if (it.clip && base >= 0) { assign.set(it.id, base); continue; } // shading clipped to a part goes with it
        const pt = leafPoint(it); const k = pt ? which(pt) : 0;
        assign.set(it.id, k); base = k;
      }
    };
    walk(G.children);
    const order: number[] = []; for (const k of assign.values()) if (!order.includes(k)) order.push(k);
    if (order.length < 2) continue;
    // copies first (from the intact group), then the group itself keeps the first side
    const prune = (o: GroupItem, c: GroupItem, keep: (id: string) => boolean) => {
      for (let i = o.children.length - 1; i >= 0; i--) {
        const oc = o.children[i], cc = c.children[i];
        if (oc.type === 'group') { prune(oc, cc as GroupItem, keep); if (!(cc as GroupItem).children.length) c.children.splice(i, 1); }
        else if (!keep(oc.id)) c.children.splice(i, 1);
      }
    };
    const copies = order.slice(1).map((k, n) => { const c = cloneItem(G) as GroupItem; prune(G, c, id => assign.get(id) === k); c.name = `${G.name} ${n + 2}`; return c; });
    prune(G, G, id => assign.get(id) === order[0]);
    const f = store.find(G.id); if (!f) continue;
    f.parent.splice(f.index + 1, 0, ...copies);
    made.push(G.id, ...copies.map(c => c.id));
  }
  return made;
}

/** Splits open (stroke-only) paths wherever the cut line crosses them. */
function splitOpenAt(g: paper.PathItem, line: paper.Path): paper.PathItem[] {
  const paths: paper.Path[] = g instanceof paper.CompoundPath ? (g.children as paper.Path[]).map(c => c.clone({ insert: false } as any)) : [(g as paper.Path).clone({ insert: false } as any)];
  const out: paper.Path[] = [];
  for (let p of paths) {
    const xs = p.getIntersections(line).map(x => x.offset).sort((a, b) => b - a);
    if (!xs.length) { out.push(p); continue; }
    for (const off of xs) { const rest = p.splitAt(off); if (rest && rest.length > 0.01) out.unshift(rest); }
    if (p.length > 0.01) out.unshift(p);
    void (p = p);
  }
  return out.length > paths.length ? out : [];
}

/** Splits a (compound) path into islands, keeping holes attached to the outer shape that contains them. */
export function splitIslands(g: paper.PathItem): paper.PathItem[] {
  const kids: paper.Path[] = g instanceof paper.CompoundPath ? (g.children as paper.Path[]).slice() : [g as paper.Path];
  if (kids.length <= 1) return kids.filter(k => Math.abs(k.area) > 0.3);
  const sorted = kids.map(k => ({ k, a: Math.abs(k.area) })).sort((a, b) => b.a - a.a);
  const outers: { k: paper.Path; holes: paper.Path[] }[] = [];
  for (const { k, a } of sorted) {
    if (a < 0.3) continue;
    const host = outers.find(o => o.k.contains(k.interiorPoint) && !o.holes.some(h => h.contains(k.interiorPoint)));
    if (host && host.k.clockwise !== k.clockwise) host.holes.push(k);
    else outers.push({ k, holes: [] });
  }
  return outers.map(o => o.holes.length ? new paper.CompoundPath({ children: [o.k.clone({ insert: false } as any), ...o.holes.map(h => h.clone({ insert: false } as any))], insert: false } as any) : o.k.clone({ insert: false } as any));
}
void mul;

// a held-still press that turned into the tool wheel: drop the stroke that had begun
for (const t of [brushTool, pencilTool, patternBrushTool, shadeTool, sprayTool, eraserTool, knifeTool, smoothTool]) t.cancel ??= () => { drawing = false; pts = []; dots = []; clearInterval(sprayTimer); shadeTarget = null; patTarget = null; requestOverlay(); };
/**
 * Esc mid-stroke (or the hold-for-wheel gesture): the stroke in progress is dropped. The live preview is all
 * that existed; the canvas reverts any live geometry edits (the Smooth tool's) afterwards.
 */
function cancelStroke() {
  drawing = false; pts = []; dots = []; insideT = null; lazy = null;
  clearInterval(sprayTimer); sprayPos = null;
  smoothTargets = []; smoothPick = false; smoothMoved = false; smoothLast = null;
  shadeTarget = null; patTarget = null;
  requestOverlay();
}
for (const t of [brushTool, pencilTool, patternBrushTool, shadeTool, sprayTool, eraserTool, knifeTool, smoothTool]) if (!t.cancel) t.cancel = cancelStroke;
registerTool(brushTool);
registerTool(pencilTool);
registerTool(patternBrushTool);
registerTool(shadeTool);
registerTool(sprayTool);
registerTool(eraserTool);
registerTool(knifeTool);
registerTool(smoothTool);
(window as any).tpPr = pr;
