import { registerTool, PEvt, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { hitTest, requestOverlay } from '../canvas';
import { scaleM, rotateM } from '../geom';
import { LiveEdit, TransformPreview, sp, setCursor, label, fmt, backToSelect, traditional, angleStep, nudgeStep } from './helpers';
import { Pt, ptsBounds, ap, inv, apv, toPaper, transformSub, shapeToSub, dist, snapAngle, paper, inPoly, lassoD, translate, mul, itemSub } from '../geom';
import { PathItem, PNode, IDENTITY, Mat, SubPath, cloneItem } from '../model';
import type { Rect } from '../geom';
import { snapRect, guidesSvg, clearGuides } from '../snap';

interface NodeRef { id: string; s: number; i: number }
type Drag =
  | { k: 'nodes'; start: Pt; live: LiveEdit; moved: boolean; added?: boolean; primary?: NodeRef; snaps?: Pt[]; origin?: Pt }
  | { k: 'round'; ref: NodeRef; start: Pt; live: LiveEdit; c: Pt; u1: Pt; u2: Pt; max: number; bis: Pt }
  | { k: 'handle'; ref: NodeRef; which: 'in' | 'out'; live: LiveEdit; start: Pt }
  | { k: 'segment'; id: string; s: number; i: number; t: number; start: Pt; live: LiveEdit }
  | { k: 'marquee'; start: Pt; cur: Pt; add: boolean; lasso?: Pt[] }
  | { k: 'object'; start: Pt; prev: TransformPreview; b0: Rect | null; moved: boolean }
  | { k: 'box'; mode: 'scale' | 'rotate'; h: string; b0: Rect; start: Pt; live: LiveEdit; moved: boolean }
  | null;

let sel: NodeRef[] = [];
let lastInsert = 0;
let drag: Drag = null;
let hoverSeg: { id: string; s: number; i: number; t: number; p: Pt } | null = null;
const key = (r: NodeRef) => `${r.id}:${r.s}:${r.i}`;
const isSel = (r: NodeRef) => sel.some(x => key(x) === key(r));

function editable(): PathItem[] { return store.selectedPaths().filter(p => !p.locked); }
/**
 * Make sure the path's geometry is plain nodes with no shape meta and an identity matrix. Only done when a
 * point is actually edited (hovering or selecting must not turn a live rectangle into a plain path). A scale
 * baked into the points no longer scales the outline, so its width is scaled to match.
 */
function normalize(it: PathItem) {
  if (it.shape) { it.sub = shapeToSub(it.shape); delete it.shape; }
  if (it.m.some((v, i) => v !== IDENTITY[i])) {
    const m = it.m, s = Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
    it.sub = transformSub(it.sub, it.m); it.m = [...IDENTITY] as Mat;
    if (it.sw > 0 && isFinite(s) && Math.abs(s - 1) > 1e-6) it.sw *= s;
  }
}
/** The points as drawn (shapes included), without changing anything. */
const geomOf = (it: PathItem) => itemSub(it);
function world(it: PathItem): Mat { return store.worldMatrix(it.id); }
function nodeWorld(it: PathItem, s: number, i: number) { const n = it.sub[s].pts[i]; return ap(world(it), n.x, n.y); }

function hitNode(e: PEvt): NodeRef | null {
  for (const it of editable()) {
    const W = world(it), sub = geomOf(it);
    for (let s = 0; s < sub.length; s++) for (let i = 0; i < sub[s].pts.length; i++) {
      const n = sub[s].pts[i]; const p = sp(ap(W, n.x, n.y));
      if (Math.hypot(p.x - e.sx, p.y - e.sy) < 7) return { id: it.id, s, i };
    }
  }
  return null;
}
function hitHandle(e: PEvt): { ref: NodeRef; which: 'in' | 'out' } | null {
  for (const r of sel) {
    const it = store.get(r.id) as PathItem | null; if (!it || it.type !== 'path') continue;
    const n = it.sub[r.s]?.pts[r.i]; if (!n) continue;
    const W = world(it);
    for (const which of ['in', 'out'] as const) {
      const hx = which === 'in' ? n.ix : n.ox, hy = which === 'in' ? n.iy : n.oy;
      if (!hx && !hy) continue;
      const p = sp(ap(W, n.x + hx, n.y + hy));
      if (Math.hypot(p.x - e.sx, p.y - e.sy) < 7) return { ref: r, which };
    }
  }
  return null;
}
function hitSegment(e: PEvt) {
  for (const it of editable()) {
    const W = world(it), sub = geomOf(it);
    for (let s = 0; s < sub.length; s++) {
      const g = toPaper([sub[s]], W) as paper.Path;
      const loc = g.getNearestLocation(new paper.Point(e.x, e.y));
      if (!loc) continue;
      const pt = loc.point;
      const d = Math.hypot(pt.x - e.x, pt.y - e.y) * store.view.zoom;
      if (d < 6) return { id: it.id, s, i: loc.index, t: loc.time, p: { x: pt.x, y: pt.y } };
    }
  }
  return null;
}

function moveSelected(dx: number, dy: number) {
  for (const r of sel) {
    const it = store.get(r.id) as PathItem; if (!it) continue;
    const d = apv(inv(world(it)), dx, dy);
    const n = it.sub[r.s].pts[r.i]; n.x += d.x; n.y += d.y;
  }
}
function insertNode(id: string, s: number, i: number, t: number, corner = false): NodeRef | null {
  const it = store.get(id) as PathItem; if (!it) return null;
  const sp_ = it.sub[s]; const a = sp_.pts[i], b = sp_.pts[(i + 1) % sp_.pts.length];
  // de Casteljau split
  const p0 = { x: a.x, y: a.y }, p1 = { x: a.x + a.ox, y: a.y + a.oy }, p2 = { x: b.x + b.ix, y: b.y + b.iy }, p3 = { x: b.x, y: b.y };
  const L = (u: Pt, v: Pt) => ({ x: u.x + (v.x - u.x) * t, y: u.y + (v.y - u.y) * t });
  const q0 = L(p0, p1), q1 = L(p1, p2), q2 = L(p2, p3), r0 = L(q0, q1), r1 = L(q1, q2), m = L(r0, r1);
  const straight = !a.ox && !a.oy && !b.ix && !b.iy;
  a.ox = straight ? 0 : q0.x - a.x; a.oy = straight ? 0 : q0.y - a.y;
  b.ix = straight ? 0 : q2.x - b.x; b.iy = straight ? 0 : q2.y - b.y;
  // the new point is smooth (as in Scratch): on a straight side its handles lie along the side (a third of
  // the way to each neighbour), so the side stays straight until the point is dragged, then bends smoothly
  let nn: PNode;
  if (straight) {
    const dx = p3.x - p0.x, dy = p3.y - p0.y, l = Math.hypot(dx, dy) || 1, ux = dx / l, uy = dy / l;
    const li = Math.hypot(m.x - p0.x, m.y - p0.y) / 3, lo = Math.hypot(p3.x - m.x, p3.y - m.y) / 3;
    nn = { x: m.x, y: m.y, ix: -ux * li, iy: -uy * li, ox: ux * lo, oy: uy * lo, k: 'smooth' };
  } else nn = { x: m.x, y: m.y, ix: r0.x - m.x, iy: r0.y - m.y, ox: r1.x - m.x, oy: r1.y - m.y, k: 'smooth' };
  // a corner instead (Alt): no handles on a straight side; on a curve the handles are kept but move independently
  if (corner) { if (straight) { nn.ix = nn.iy = nn.ox = nn.oy = 0; } nn.k = 'corner'; }
  sp_.pts.splice(i + 1, 0, nn);
  return { id, s, i: i + 1 };
}
export function deleteSelectedNodes(): boolean {
  if (!sel.length) return false;
  const byPath = new Map<string, NodeRef[]>();
  sel.forEach(r => { if (!byPath.has(r.id)) byPath.set(r.id, []); byPath.get(r.id)!.push(r); });
  for (const [id, refs] of byPath) {
    const it = store.get(id) as PathItem; if (!it) continue;
    refs.sort((a, b) => b.s - a.s || b.i - a.i).forEach(r => it.sub[r.s].pts.splice(r.i, 1));
    it.sub = it.sub.filter(s => s.pts.length > 1);
    if (!it.sub.length) { store.remove(id); store.selection = store.selection.filter(x => x !== id); }
  }
  sel = [];
  store.commit('Delete points');
  store.emit('selection');
  return true;
}
function toggleSmooth(r: NodeRef) {
  const it = store.get(r.id) as PathItem; const sub = it.sub[r.s]; const n = sub.pts[r.i];
  if (n.ix || n.iy || n.ox || n.oy) { n.ix = n.iy = n.ox = n.oy = 0; n.k = 'corner'; }
  else {
    const N = sub.pts.length;
    const prev = sub.pts[(r.i - 1 + N) % N], next = sub.pts[(r.i + 1) % N];
    const tx = next.x - prev.x, ty = next.y - prev.y, l = Math.hypot(tx, ty) || 1;
    const k = (Math.min(dist(n, prev), dist(n, next)) / 3);
    n.ix = (-tx / l) * k; n.iy = (-ty / l) * k; n.ox = (tx / l) * k; n.oy = (ty / l) * k; n.k = 'smooth';
  }
}
export function setNodeType(k: 'corner' | 'smooth' | 'sym') {
  sel.forEach(r => {
    const it = store.get(r.id) as PathItem; const n = it?.sub[r.s]?.pts[r.i]; if (!n) return;
    const has = n.ix || n.iy || n.ox || n.oy;
    if ((k === 'corner') === !!has) toggleSmooth(r);
    if (k === 'sym') {
      // mirrored handles: same length, opposite directions (the average of the two)
      const l = (Math.hypot(n.ix, n.iy) + Math.hypot(n.ox, n.oy)) / 2, dx = n.ox - n.ix, dy = n.oy - n.iy, dl = Math.hypot(dx, dy) || 1;
      n.ox = (dx / dl) * l; n.oy = (dy / dl) * l; n.ix = -n.ox; n.iy = -n.oy; n.k = 'sym';
    } else if (k === 'smooth' && n.k === 'sym') n.k = 'smooth';
  });
  store.commit('Point type');
}
export const directSelectionCount = () => sel.length;
/** The single selected point in page coordinates (for the Properties panel). */
export function selectedPoint(): { x: number; y: number; smooth: boolean } | null {
  if (sel.length !== 1) return null;
  const it = store.get(sel[0].id) as PathItem | null; const n = it?.sub[sel[0].s]?.pts[sel[0].i];
  if (!it || !n) return null;
  const w = ap(world(it), n.x, n.y);
  return { x: w.x, y: w.y, smooth: !!(n.ix || n.iy || n.ox || n.oy) };
}
export function setSelectedPoint(x: number, y: number, final: boolean) {
  if (sel.length !== 1) return;
  const it = store.get(sel[0].id) as PathItem | null; const n = it?.sub[sel[0].s]?.pts[sel[0].i];
  if (!it || !n) return;
  const l = ap(inv(world(it)), x, y); n.x = l.x; n.y = l.y;
  final ? store.commit('Move point') : store.liveSel();
}

let snapMark: Pt | null = null;
/** Shift-drag alignment: the dragged point and the points of the same object it lines up with (for guides). */
let alignMarks: { at: Pt; to: Pt[] } | null = null;
/** The other points of the dragged point's object (page space), plus where it started: Shift lines up with these. */
function alignTargets(primary: NodeRef, origin: Pt): Pt[] {
  const it = store.get(primary.id) as PathItem; if (!it) return [origin];
  const selKeys = new Set(sel.map(key)), W = world(it), out: Pt[] = [origin];
  it.sub.forEach((sb, si) => sb.pts.forEach((n, i) => { if (!selKeys.has(key({ id: it.id, s: si, i }))) out.push(ap(W, n.x, n.y)); }));
  return out;
}
/**
 * Lines the point at `t` up with the given points: its x and its y each snap separately to the nearest matching
 * x / y within a few screen pixels (like smart guides, but for the points of one shape).
 */
function alignTo(t: Pt, pts: Pt[]): { p: Pt; to: Pt[] } {
  const thr = 8 / store.view.zoom;
  let bx: number | null = null, by: number | null = null, dx = thr, dy = thr;
  for (const q of pts) {
    const ex = Math.abs(q.x - t.x), ey = Math.abs(q.y - t.y);
    if (ex < dx) { dx = ex; bx = q.x; }
    if (ey < dy) { dy = ey; by = q.y; }
  }
  const p = { x: bx ?? t.x, y: by ?? t.y }, e = 1e-6;
  const to = pts.filter(q => (bx !== null && Math.abs(q.x - p.x) < e) || (by !== null && Math.abs(q.y - p.y) < e));
  return { p, to };
}
let boxInfo = '';
let lastPointerPos: { sx: number; sy: number } | null = null;
/** A point's position on the page. */
function nodePos(r: NodeRef): Pt { const it = store.get(r.id) as PathItem; const n = it.sub[r.s].pts[r.i]; return ap(world(it), n.x, n.y); }
/** Points a dragged point can snap to: every point of other visible paths, and the unselected points of these. */
function snapTargets(): Pt[] {
  const out: Pt[] = [];
  const selKeys = new Set(sel.map(key));
  for (const { item } of store.allItemsFlat()) {
    if (item.type !== 'path' || !item.visible) continue;
    const W = world(item as PathItem), sub = geomOf(item as PathItem);
    sub.forEach((s, si) => s.pts.forEach((n, i) => { if (!selKeys.has(`${item.id}:${si}:${i}`)) out.push(ap(W, n.x, n.y)); }));
    if (out.length > 30000) break;
  }
  return out;
}
/** The corner-rounding dot of a single selected sharp corner (inside the corner, along its bisector). */
function roundDot(): { ref: NodeRef; dot: Pt; c: Pt; u1: Pt; u2: Pt; max: number; bis: Pt } | null {
  if (sel.length !== 1) return null;
  const r = sel[0], it = store.get(r.id) as PathItem | null; const sb = it?.sub?.[r.s]; if (!it || !sb) return null;
  const N = sb.pts.length, n = sb.pts[r.i];
  if (!n || n.ix || n.iy || n.ox || n.oy || N < 3 || (!sb.closed && (r.i === 0 || r.i === N - 1))) return null;
  const W = world(it), c = ap(W, n.x, n.y);
  const a = sb.pts[(r.i - 1 + N) % N], b = sb.pts[(r.i + 1) % N];
  const pa = ap(W, a.x, a.y), pb = ap(W, b.x, b.y);
  const la = Math.hypot(pa.x - c.x, pa.y - c.y), lb = Math.hypot(pb.x - c.x, pb.y - c.y); if (la < 1e-6 || lb < 1e-6) return null;
  const u1 = { x: (pa.x - c.x) / la, y: (pa.y - c.y) / la }, u2 = { x: (pb.x - c.x) / lb, y: (pb.y - c.y) / lb };
  const bx = u1.x + u2.x, by = u1.y + u2.y, bl = Math.hypot(bx, by); if (bl < 1e-3) return null; // a straight-through point
  const bis = { x: bx / bl, y: by / bl }, off = 14 / store.view.zoom;
  return { ref: r, dot: { x: c.x + bis.x * off, y: c.y + bis.y * off }, c, u1, u2, max: Math.min(la, lb) * 0.5, bis };
}
/** Replaces a sharp corner with a round one: two points `d` along each side, with handles towards the corner. */
function roundCorner(r: NodeRef, d: number, c: Pt, u1: Pt, u2: Pt) {
  const it = store.get(r.id) as PathItem; const sb = it.sub[r.s];
  const Wi = inv(world(it));
  const k = 0.5523;
  const p1 = { x: c.x + u1.x * d, y: c.y + u1.y * d }, p2 = { x: c.x + u2.x * d, y: c.y + u2.y * d };
  const l1 = ap(Wi, p1.x, p1.y), l2 = ap(Wi, p2.x, p2.y), lc = ap(Wi, c.x, c.y);
  const n1: PNode = { x: l1.x, y: l1.y, ix: 0, iy: 0, ox: (lc.x - l1.x) * k, oy: (lc.y - l1.y) * k, k: 'corner' };
  const n2: PNode = { x: l2.x, y: l2.y, ix: (lc.x - l2.x) * k, iy: (lc.y - l2.y) * k, ox: 0, oy: 0, k: 'corner' };
  sb.pts.splice(r.i, 1, n1, n2);
}
/** Splits paths at the selected points: a closed outline opens there; an open line becomes two objects. */
export function splitAtSelectedPoints(): boolean {
  if (!sel.length) return false;
  const refs = [...sel].sort((a, b) => b.s - a.s || b.i - a.i);
  for (const r of refs) {
    const f = store.find(r.id); if (!f) continue;
    const it = f.item as PathItem; normalize(it);
    const sb = it.sub[r.s]; if (!sb) continue;
    const pts = sb.pts, i = r.i;
    if (sb.closed) {
      // start (and end) the outline at this point
      const rot = [...pts.slice(i), ...pts.slice(0, i)];
      const first = rot[0];
      it.sub[r.s] = { closed: false, pts: [{ ...first, ix: 0, iy: 0 }, ...rot.slice(1), { ...first, ox: 0, oy: 0 }] };
    } else {
      if (i === 0 || i === pts.length - 1) continue;
      const a = [...pts.slice(0, i), { ...pts[i], ox: 0, oy: 0 }], b = [{ ...pts[i], ix: 0, iy: 0 }, ...pts.slice(i + 1)];
      it.sub[r.s] = { closed: false, pts: a };
      const c = cloneItem(it) as PathItem;
      c.sub = [{ closed: false, pts: b }];
      f.parent.splice(f.index + 1, 0, c);
    }
  }
  sel = [];
  store.commit('Split path');
  return true;
}
/** Joins two selected end points: the same line closes, two lines (even in different objects) become one. */
export function joinSelectedEnds(): boolean {
  if (sel.length !== 2) return false;
  const [A, B] = sel;
  const ia = store.get(A.id) as PathItem, ib = store.get(B.id) as PathItem;
  if (!ia || !ib) return false;
  normalize(ia); normalize(ib);
  const sa = ia.sub[A.s], sb = ib.sub[B.s];
  const endOf = (s: SubPath, i: number) => !s.closed && (i === 0 || i === s.pts.length - 1);
  if (!endOf(sa, A.i) || !endOf(sb, B.i)) return false;
  if (ia === ib && A.s === B.s) { sa.closed = true; sel = []; store.commit('Join'); return true; }
  // a's end meets b's start
  const ap_ = A.i === 0 ? [...sa.pts].reverse().map(revNode) : sa.pts;
  const bp = B.i === 0 ? sb.pts : [...sb.pts].reverse().map(revNode);
  const joined: SubPath = { closed: false, pts: [...ap_, ...bp] };
  // (b's points into a's coordinates)
  if (ia !== ib) { const M = mul(inv(world(ia)), world(ib)); joined.pts = [...ap_, ...transformSub([{ closed: false, pts: bp }], M)[0].pts]; }
  ia.sub[A.s] = joined;
  if (ia === ib) ia.sub.splice(B.s, 1);
  else { ib.sub.splice(B.s, 1); if (!ib.sub.length) store.remove(ib.id); }
  sel = [];
  store.commit('Join');
  return true;
}
const revNode = (n: PNode): PNode => ({ ...n, ix: n.ox, iy: n.oy, ox: n.ix, oy: n.iy });

// ---------- transform box for several selected points ----------
const BOX_PAD = 9; // screen px between the points and the box, so its handles never sit on a point
/** The box around the selected points (page units), when there are at least two and they're spread out. */
function pointBox(): Rect | null {
  if (sel.length < 2) return null;
  const b = ptsBounds(sel.map(r => { try { return nodePos(r); } catch { return { x: NaN, y: NaN }; } }).filter(p => isFinite(p.x)));
  const z = store.view.zoom;
  return b.w * z < 6 && b.h * z < 6 ? null : b;
}
function boxHandles(b: Rect) {
  const a = sp({ x: b.x, y: b.y }), c = sp({ x: b.x + b.w, y: b.y + b.h });
  const x0 = Math.min(a.x, c.x) - BOX_PAD, y0 = Math.min(a.y, c.y) - BOX_PAD, x1 = Math.max(a.x, c.x) + BOX_PAD, y1 = Math.max(a.y, c.y) + BOX_PAD;
  return { x0, y0, x1, y1, corners: { nw: { x: x0, y: y0 }, ne: { x: x1, y: y0 }, se: { x: x1, y: y1 }, sw: { x: x0, y: y1 } } as Record<string, Pt>, knob: { x: (x0 + x1) / 2, y: y0 - 20 } };
}
function hitBox(e: PEvt): { mode: 'scale' | 'rotate'; h: string } | null {
  const b = pointBox(); if (!b) return null;
  const hb = boxHandles(b);
  if (Math.hypot(hb.knob.x - e.sx, hb.knob.y - e.sy) < 8) return { mode: 'rotate', h: '' };
  for (const [h, q] of Object.entries(hb.corners)) if (Math.hypot(q.x - e.sx, q.y - e.sy) < 7) return { mode: 'scale', h };
  return null;
}
/** Applies a page-space transform to the selected points and their handles. */
function transformSelected(M: Mat) {
  for (const r of sel) {
    const it = store.get(r.id) as PathItem | null; const n = it?.sub[r.s]?.pts[r.i]; if (!it || !n) continue;
    const W = world(it), Wi = inv(W);
    const c = ap(W, n.x, n.y), hi = apv(W, n.ix, n.iy), ho = apv(W, n.ox, n.oy);
    const mc = ap(M, c.x, c.y), nc = ap(Wi, mc.x, mc.y);
    const ni = apv(M, hi.x, hi.y), no = apv(M, ho.x, ho.y);
    const li = apv(Wi, ni.x, ni.y), lo = apv(Wi, no.x, no.y);
    n.x = nc.x; n.y = nc.y; n.ix = li.x; n.iy = li.y; n.ox = lo.x; n.oy = lo.y;
  }
}

// ---------- point actions (mode bar "Points" menu) ----------
/** Every pair of selected neighbouring points: their segment. */
function selectedSegments(): { it: PathItem; s: number; a: number; b: number }[] {
  const out: { it: PathItem; s: number; a: number; b: number }[] = [];
  const keys = new Set(sel.map(key));
  for (const r of sel) {
    const it = store.get(r.id) as PathItem | null; const sb = it?.sub[r.s]; if (!it || !sb) continue;
    const N = sb.pts.length, j = r.i + 1 < N ? r.i + 1 : sb.closed ? 0 : -1;
    if (j >= 0 && keys.has(`${r.id}:${r.s}:${j}`)) out.push({ it, s: r.s, a: r.i, b: j });
  }
  return out;
}
/** Straight: the segments between selected points lose their curve. Curve: they bend smoothly. */
export function setSegments(kind: 'straight' | 'curve') {
  const segs = selectedSegments();
  if (!segs.length) { (window as any).tpToast?.('Select two neighbouring points (or more) first'); return; }
  for (const { it, s, a, b } of segs) {
    const sb = it.sub[s], A = sb.pts[a], B = sb.pts[b];
    if (kind === 'straight') { A.ox = A.oy = 0; B.ix = B.iy = 0; if (!A.ix && !A.iy) A.k = 'corner'; if (!B.ox && !B.oy) B.k = 'corner'; }
    else {
      // handles a third of the way along, turned a little so the segment bows outwards from the shape
      const dx = B.x - A.x, dy = B.y - A.y, k = 1 / 3, bend = 0.25;
      A.ox = dx * k - dy * bend; A.oy = dy * k + dx * bend; B.ix = -dx * k - dy * bend; B.iy = -dy * k + dx * bend;
    }
  }
  store.commit(kind === 'straight' ? 'Straighten segments' : 'Curve segments');
}
/** Lines the selected points up horizontally or vertically (on their average). */
export function alignPoints(axis: 'h' | 'v') {
  if (sel.length < 2) return;
  const P = sel.map(nodePos), avg = P.reduce((a, p) => a + (axis === 'h' ? p.y : p.x), 0) / P.length;
  sel.forEach((r, k) => {
    const it = store.get(r.id) as PathItem; const n = it.sub[r.s].pts[r.i];
    const tgt = axis === 'h' ? { x: P[k].x, y: avg } : { x: avg, y: P[k].y };
    const l = ap(inv(world(it)), tgt.x, tgt.y); n.x = l.x; n.y = l.y;
  });
  store.commit('Align points');
}
/** Spreads the selected points evenly between the two outermost ones. */
export function distributePoints() {
  if (sel.length < 3) return;
  const P = sel.map((r, k) => ({ r, p: nodePos(r), k }));
  const b = ptsBounds(P.map(q => q.p)), horiz = b.w >= b.h;
  P.sort((u, v) => (horiz ? u.p.x - v.p.x : u.p.y - v.p.y));
  const a = P[0].p, z = P[P.length - 1].p;
  P.forEach((q, k) => {
    const t = k / (P.length - 1), tgt = { x: a.x + (z.x - a.x) * t, y: a.y + (z.y - a.y) * t };
    const it = store.get(q.r.id) as PathItem; const n = it.sub[q.r.s].pts[q.r.i];
    const l = ap(inv(world(it)), tgt.x, tgt.y); n.x = l.x; n.y = l.y;
  });
  store.commit('Distribute points');
}

// ---------- snapping to outlines and guides ----------
/** The nearest spot on another path's outline (or a guide), within a few screen pixels. */
function edgeSnap(p: Pt): Pt | null {
  const thr = 6 / store.view.zoom;
  let best: Pt | null = null, bd = thr;
  for (const g of store.page.guides || []) {
    const d = g.o === 'v' ? Math.abs(p.x - g.v) : Math.abs(p.y - g.v);
    if (d < bd) { bd = d; best = g.o === 'v' ? { x: g.v, y: p.y } : { x: p.x, y: g.v }; }
  }
  const selIds = new Set(sel.map(r => r.id));
  let tested = 0;
  for (const { item } of store.allItemsFlat()) {
    if (item.type !== 'path' || !item.visible || selIds.has(item.id)) continue;
    const bx = store.bounds(item.id);
    if (!bx || p.x < bx.x - thr || p.x > bx.x + bx.w + thr || p.y < bx.y - thr || p.y > bx.y + bx.h + thr) continue;
    if (++tested > 60) break; // only what's right under the pointer; never a scan of the whole drawing
    const g = toPaper(geomOf(item as PathItem), world(item as PathItem));
    const loc = g.getNearestPoint(new paper.Point(p.x, p.y));
    if (!loc) continue;
    const d = Math.hypot(loc.x - p.x, loc.y - p.y);
    if (d < bd) { bd = d; best = { x: loc.x, y: loc.y }; }
  }
  return best;
}
export const directTool: Tool = {
  id: 'direct', label: 'Reshape', key: 'a', icon: I.direct,
  get hint() { return 'Drag points/handles (they snap to other points; Ctrl: no snap) · Press on a side to add a point and drag it (Alt: a corner) · Ctrl+drag a side to bend it · Drag the dot inside a selected corner to round it · Alt+X splits at points, Ctrl+J joins two ends · ' + (traditional() ? 'Double-click a point to delete it · Alt+click toggles smooth/corner' : 'Double-click a point to toggle smooth · Del removes points') + ' · Alt+drag a handle breaks it'; },
  cursor: 'default',
  activate() { sel = []; },
  cancel() { drag = null; snapMark = null; alignMarks = null; },
  deactivate() { sel = []; },
  down(e) {
    const bh = hitBox(e);
    if (bh) {
      const b0 = pointBox()!;
      drag = { k: 'box', mode: bh.mode, h: bh.h, b0, start: e, live: new LiveEdit([...new Set(sel.map(r => r.id))]), moved: false };
      return;
    }
    const rd = roundDot();
    if (rd && Math.hypot(sp(rd.dot).x - e.sx, sp(rd.dot).y - e.sy) < 7) {
      drag = { k: 'round', ref: rd.ref, start: e, live: new LiveEdit([rd.ref.id]), c: rd.c, u1: rd.u1, u2: rd.u2, max: rd.max, bis: rd.bis };
      return;
    }
    const h = hitHandle(e);
    if (h) { drag = { k: 'handle', ref: h.ref, which: h.which, live: new LiveEdit([h.ref.id]), start: e }; return; }
    const n = hitNode(e);
    if (n) {
      const nit = store.get(n.id) as PathItem; normalize(nit);
      if (e.alt) { toggleSmooth(n); store.commit('Point type'); return; }
      if (e.shift) { sel = isSel(n) ? sel.filter(x => key(x) !== key(n)) : [...sel, n]; }
      else if (!isSel(n)) sel = [n];
      drag = { k: 'nodes', start: e, live: new LiveEdit([...new Set(sel.map(r => r.id))]), moved: false, primary: n, snaps: snapTargets(), origin: nodePos(n) };
      return;
    }
    const seg = hitSegment(e);
    if (seg) {
      normalize(store.get(seg.id) as PathItem);
      // Ctrl+drag bends the side without adding a point
      if (e.ctrl) { drag = { k: 'segment', id: seg.id, s: seg.s, i: seg.i, t: seg.t, start: e, live: new LiveEdit([seg.id]) }; return; }
      // as in Scratch: a smooth point is added where you press, and that point is what you drag
      // (Alt: a sharp corner instead of a smooth point)
      const r = insertNode(seg.id, seg.s, seg.i, seg.t, e.alt);
      if (!r) return;
      sel = [r]; lastInsert = Date.now();
      drag = { k: 'nodes', start: e, live: new LiveEdit([seg.id]), moved: false, added: true, primary: r, snaps: snapTargets(), origin: nodePos(r) };
      store.liveSel();
      return;
    }
    const id = hitTest(e.sx, e.sy, { deep: true, near: true });
    const it = id ? store.get(id) : null;
    if (it && it.type === 'path') {
      if (e.shift) { store.select([id!], true); return; }
      if (!store.selection.includes(id!)) { store.select([id!]); sel = []; }
      // dragging the body of a shape (not an edge or point) moves the whole object
      const ids = store.selection.slice();
      drag = { k: 'object', start: e, prev: new TransformPreview(ids), b0: store.selectionBounds(ids), moved: false };
      return;
    }
    if (!e.shift) sel = [];
    drag = { k: 'marquee', start: e, cur: e, add: e.shift, lasso: e.alt || store.opts.lassoSelect ? [{ x: e.x, y: e.y }] : undefined };
  },
  move(e) {
    lastPointerPos = e;
    if (!drag) return;
    if (drag.k === 'marquee') { drag.cur = e; drag.lasso?.push({ x: e.x, y: e.y }); return; }
    if (drag.k === 'object') {
      let dx = e.x - drag.start.x, dy = e.y - drag.start.y;
      if (!drag.moved && Math.hypot(dx, dy) * store.view.zoom < 2) return;
      drag.moved = true;
      if (e.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      if (drag.b0) { const b = drag.b0; const sn = snapRect({ x: b.x + dx, y: b.y + dy, w: b.w, h: b.h }, store.selection, e.ctrl); dx += sn.dx; dy += sn.dy; }
      drag.prev.apply(translate(dx, dy));
      requestOverlay();
      return;
    }
    // clicking a point to select it never nudges or snaps it: the drag starts after a few pixels
    if (drag.k === 'nodes' && !drag.moved && Math.hypot(e.sx - sp(drag.start).x, e.sy - sp(drag.start).y) < 3) return;
    drag.live.reset();
    if (drag.k === 'nodes') {
      // points follow the pointer exactly: no grid / object snapping while reshaping
      let dx = e.x - drag.start.x, dy = e.y - drag.start.y;
      // Shift: 45° directions with traditional controls, horizontal/vertical otherwise
      // Shift: the point lines up (horizontally and/or vertically) with the other points of its shape, or with
      // where it started; away from those, 45° directions (traditional controls) or horizontal/vertical
      snapMark = null; alignMarks = null;
      if (e.shift) {
        // first choice: line up with the shape's other points; away from them, the usual direction lock
        const a = drag.origin && drag.primary ? alignTo({ x: drag.origin.x + dx, y: drag.origin.y + dy }, alignTargets(drag.primary, drag.origin)) : null;
        if (a && a.to.length) { dx = a.p.x - drag.origin!.x; dy = a.p.y - drag.origin!.y; alignMarks = { at: a.p, to: a.to }; }
        else if (traditional()) { const q = snapAngle({ x: 0, y: 0 }, { x: dx, y: dy }, Math.PI / 4); dx = q.x; dy = q.y; }
        else if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0;
      }
      // the point being dragged snaps onto other points nearby (Ctrl: no snapping)
      if (!e.ctrl && !e.shift && drag.origin && drag.snaps?.length) {
        const tx = drag.origin.x + dx, ty = drag.origin.y + dy, thr = 7 / store.view.zoom;
        let best: Pt | null = null, bd = thr;
        for (const q of drag.snaps) { const d = Math.hypot(q.x - tx, q.y - ty); if (d < bd) { bd = d; best = q; } }
        if (best) { dx = best.x - drag.origin.x; dy = best.y - drag.origin.y; snapMark = best; }
        else { const eg = edgeSnap({ x: tx, y: ty }); if (eg) { dx = eg.x - drag.origin.x; dy = eg.y - drag.origin.y; snapMark = eg; } }
      }
      moveSelected(dx, dy);
      drag.moved = true;
    } else if (drag.k === 'handle') {
      const { ref, which } = drag;
      const it = store.get(ref.id) as PathItem; const n = it.sub[ref.s].pts[ref.i];
      const W = world(it);
      const nw = ap(W, n.x, n.y);
      let tgt: Pt = e;
      if (e.shift) tgt = snapAngle(nw, e, angleStep());
      const local = ap(inv(W), tgt.x, tgt.y);
      const hx = local.x - n.x, hy = local.y - n.y;
      if (which === 'in') { n.ix = hx; n.iy = hy; } else { n.ox = hx; n.oy = hy; }
      if (e.alt) n.k = 'corner';
      else if (n.k === 'smooth' || n.k === 'sym') {
        const ox = which === 'in' ? n.ox : n.ix, oy = which === 'in' ? n.oy : n.iy;
        const l = n.k === 'sym' ? Math.hypot(hx, hy) : Math.hypot(ox, oy);
        const hl = Math.hypot(hx, hy) || 1;
        const mx = (-hx / hl) * l, my = (-hy / hl) * l;
        if (which === 'in') { n.ox = mx; n.oy = my; } else { n.ix = mx; n.iy = my; }
      }
    } else if (drag.k === 'box') {
      const b = drag.b0;
      drag.moved = true;
      if (drag.mode === 'rotate') {
        const c = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
        let a = Math.atan2(e.y - c.y, e.x - c.x) - Math.atan2(drag.start.y - c.y, drag.start.x - c.x);
        if (e.shift) { const st = angleStep(); a = Math.round(a / st) * st; }
        transformSelected(rotateM(a, c.x, c.y));
        boxInfo = `${Math.round(a * 180 / Math.PI)}°`;
      } else {
        const h = drag.h;
        const hp = { x: h.includes('e') ? b.x + b.w : b.x, y: h.includes('s') ? b.y + b.h : b.y };
        const anchor = e.alt ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : { x: h.includes('e') ? b.x : b.x + b.w, y: h.includes('s') ? b.y : b.y + b.h };
        let sx = b.w > 1e-6 ? (e.x - anchor.x) / (hp.x - anchor.x) : 1, sy = b.h > 1e-6 ? (e.y - anchor.y) / (hp.y - anchor.y) : 1;
        // as in Select: proportional with traditional controls (Shift: free), the other way round otherwise
        if (traditional() ? !e.shift : e.shift) { const m = Math.abs(sx) > Math.abs(sy) ? sx : sy; if (b.w > 1e-6) sx = Math.sign(sx || 1) * Math.abs(m); if (b.h > 1e-6) sy = Math.sign(sy || 1) * Math.abs(m); }
        transformSelected(scaleM(sx, sy, anchor.x, anchor.y));
        boxInfo = `${fmt(Math.abs(b.w * sx))} × ${fmt(Math.abs(b.h * sy))}`;
      }
    } else if (drag.k === 'round') {
      // rounding a corner: the corner is replaced by an arc whose size follows the dot along the bisector
      const along = (e.x - drag.c.x) * drag.bis.x + (e.y - drag.c.y) * drag.bis.y;
      const d = Math.max(0, Math.min(drag.max, along * 1.6));
      if (d > 0.01) roundCorner(drag.ref, d, drag.c, drag.u1, drag.u2);
    } else if (drag.k === 'segment') {
      const it = store.get(drag.id) as PathItem; const sub = it.sub[drag.s];
      const a = sub.pts[drag.i], b = sub.pts[(drag.i + 1) % sub.pts.length];
      const t = Math.min(0.95, Math.max(0.05, drag.t));
      const d = apv(inv(world(it)), e.x - drag.start.x, e.y - drag.start.y);
      const k = 1 / (3 * t * (1 - t) * ((1 - t) * (1 - t) + t * t));
      a.ox += d.x * k * (1 - t); a.oy += d.y * k * (1 - t);
      b.ix += d.x * k * t; b.iy += d.y * k * t;
      if (a.k === 'corner' || !a.k) a.k = 'corner';
    }
    store.liveSel();
  },
  up(e) {
    if (!drag) return;
    const d = drag; drag = null; clearGuides();
    queueMicrotask(() => store.emit('nodes'));
    if (d.k === 'marquee') {
      const r = ptsBounds([d.start, d.cur]);
      const found: NodeRef[] = [];
      for (const it of editable()) {
        const W = world(it);
        const lasso = d.lasso && d.lasso.length > 2 ? d.lasso : null;
        const before = found.length;
        geomOf(it).forEach((s, si) => s.pts.forEach((n, i) => { const p = ap(W, n.x, n.y); if (lasso ? inPoly(p, lasso) : p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) found.push({ id: it.id, s: si, i }); }));
        if (found.length > before) normalize(it); // its points are about to be edited (same order as drawn)
      }
      if (!found.length && r.w * store.view.zoom < 3 && r.h * store.view.zoom < 3 && !d.add) {
        if (!hitTest(e.sx, e.sy, { deep: true, near: true })) { store.deselect(); sel = []; backToSelect(); return; }
      }
      sel = d.add ? [...sel, ...found.filter(f => !isSel(f))] : found;
      return;
    }
    if (d.k === 'object') {
      if (!d.moved) { d.prev.reset(); sel = []; requestOverlay(); return; }
      d.prev.commit('Move'); store.emit('selection'); return;
    }
    snapMark = null; alignMarks = null;
    if (d.k === 'box') { boxInfo = ''; if (d.moved) store.commit(d.mode === 'rotate' ? 'Rotate points' : 'Scale points'); return; }
    if (d.k === 'round') { sel = []; store.commit('Round corner'); return; }
    if (d.k === 'nodes' && !d.moved) { if (d.added) store.commit('Add point'); return; }
    if (d.k === 'segment' && dist(d.start, e) * store.view.zoom < 2) {
      // a plain click on a segment adds a point there
      d.live.reset();
      const r = insertNode(d.id, d.s, d.i, d.t);
      if (r) { sel = [r]; lastInsert = Date.now(); store.commit('Add point'); }
      return;
    }
    store.commit(d.k === 'handle' ? 'Edit handle' : d.k === 'segment' ? 'Bend segment' : d.added ? 'Add point' : 'Move points');
  },
  hover(e) {
    const prev = hoverSeg;
    hoverSeg = null;
    const bh = hitBox(e);
    if (bh) setCursor(directTool, bh.mode === 'rotate' ? 'grab' : bh.h === 'nw' || bh.h === 'se' ? 'nwse-resize' : 'nesw-resize');
    else if (hitHandle(e) || hitNode(e)) { setCursor(directTool, 'pointer'); }
    else {
      hoverSeg = hitSegment(e);
      const body = !hoverSeg && hitTest(e.sx, e.sy, { deep: true, near: true });
      setCursor(directTool, hoverSeg ? 'copy' : body && store.selection.includes(body) ? 'move' : 'default');
    }
    if (prev !== hoverSeg) requestOverlay();
  },
  dblclick(e) {
    if (Date.now() - lastInsert < 500) return; // the first click of this double-click already added a point
    const n = hitNode(e);
    if (n) {
      normalize(store.get(n.id) as PathItem);
      // traditional controls: double-click deletes the point (Alt+click toggles smooth/corner)
      if (traditional()) { sel = [n]; deleteSelectedNodes(); return; }
      toggleSmooth(n); store.commit('Point type'); return;
    }
    const seg = hitSegment(e);
    if (seg) { normalize(store.get(seg.id) as PathItem); const r = insertNode(seg.id, seg.s, seg.i, seg.t); if (r) sel = [r]; store.commit('Add point'); return; }
    if (!hitTest(e.sx, e.sy, { deep: true, near: true })) store.setTool('select');
  },
  keydown(e) {
    if ((e.key === 'Delete' || e.key === 'Backspace') && sel.length) return deleteSelectedNodes();
    if (e.key === 'Escape') { if (drag && drag.k === 'object') { drag.prev.reset(); drag = null; requestOverlay(); return true; } if (drag && drag.k !== 'marquee') { drag.live.reset(); drag = null; store.live(); return true; } if (sel.length) { sel = []; requestOverlay(); return true; } }
    if (sel.length && e.key.startsWith('Arrow')) {
      const s = nudgeStep(e);
      moveSelected(e.key === 'ArrowLeft' ? -s : e.key === 'ArrowRight' ? s : 0, e.key === 'ArrowUp' ? -s : e.key === 'ArrowDown' ? s : 0);
      store.commit('Nudge points'); return true;
    }
    if ((e.ctrl) && e.key.toLowerCase() === 'a' && editable().length) {
      sel = []; editable().forEach(it => { normalize(it); it.sub.forEach((s, si) => s.pts.forEach((_, i) => sel.push({ id: it.id, s: si, i }))); });
      requestOverlay(); return true;
    }
    return false;
  },
  overlay() {
    let s = '';
    for (const it of editable()) {
      const W = drag?.k === 'object' ? mul(drag.prev.W, world(it)) : world(it);
      const d = it.sub.map(sb => sb.pts.length ? '' : '').join('');
      void d;
      const g = transformSub(it.shape ? shapeToSub(it.shape) : it.sub, W).map(sb => ({ ...sb, pts: sb.pts.map(p => { const q = sp(p); const hi = { x: p.ix * store.view.zoom, y: p.iy * store.view.zoom }; const ho = { x: p.ox * store.view.zoom, y: p.oy * store.view.zoom }; return { ...p, x: q.x, y: q.y, ix: hi.x, iy: hi.y, ox: ho.x, oy: ho.y }; }) }));
      s += `<path d="${subD(g)}" class="ov-path"/>`;
      g.forEach((sb, si) => sb.pts.forEach((p, i) => {
        const selected = isSel({ id: it.id, s: si, i });
        if (selected) {
          if (p.ix || p.iy) s += `<line x1="${p.x}" y1="${p.y}" x2="${p.x + p.ix}" y2="${p.y + p.iy}" class="ov-hline"/><circle cx="${p.x + p.ix}" cy="${p.y + p.iy}" r="4" class="ov-hdot"/>`;
          if (p.ox || p.oy) s += `<line x1="${p.x}" y1="${p.y}" x2="${p.x + p.ox}" y2="${p.y + p.oy}" class="ov-hline"/><circle cx="${p.x + p.ox}" cy="${p.y + p.oy}" r="4" class="ov-hdot"/>`;
        }
        const smooth = p.ix || p.iy || p.ox || p.oy;
        s += smooth ? `<circle cx="${p.x}" cy="${p.y}" r="${selected ? 5.5 : 4.5}" class="ov-node${selected ? ' sel' : ''}"/>`
          : `<rect x="${p.x - (selected ? 5 : 4)}" y="${p.y - (selected ? 5 : 4)}" width="${selected ? 10 : 8}" height="${selected ? 10 : 8}" class="ov-node${selected ? ' sel' : ''}"/>`;
      }));
    }
    if (hoverSeg && !drag) { const p = sp(hoverSeg.p); s += `<circle cx="${p.x}" cy="${p.y}" r="3.5" class="ov-segdot"/>`; }
    // the selected points' transform box (dashed, so it reads as different from an object's box)
    const pb = drag && drag.k !== 'box' ? null : pointBox();
    if (pb) {
      const hb = boxHandles(drag?.k === 'box' ? drag.b0 : pb);
      if (drag?.k !== 'box') {
        s += `<rect x="${hb.x0}" y="${hb.y0}" width="${hb.x1 - hb.x0}" height="${hb.y1 - hb.y0}" class="ov-sel" style="stroke-dasharray:4 3"/>`;
        s += `<line x1="${hb.knob.x}" y1="${hb.y0}" x2="${hb.knob.x}" y2="${hb.knob.y + 6}" class="ov-sel"/><circle cx="${hb.knob.x}" cy="${hb.knob.y}" r="5" class="ov-rot"/>`;
        for (const q of Object.values(hb.corners)) s += `<rect x="${q.x - 4}" y="${q.y - 4}" width="8" height="8" rx="2" class="ov-handle"/>`;
      }
    }
    if (boxInfo && lastPointerPos) s += label(lastPointerPos.sx, lastPointerPos.sy + 22, boxInfo);
    const rd = drag ? null : roundDot();
    if (rd) { const q = sp(rd.dot); s += `<circle cx="${q.x}" cy="${q.y}" r="4" class="ov-radius"/>`; }
    if (snapMark) { const q = sp(snapMark); s += `<circle cx="${q.x}" cy="${q.y}" r="7" class="ov-snap"/>`; }
    if (alignMarks && drag?.k === 'nodes') {
      const a = sp(alignMarks.at);
      for (const t of alignMarks.to) { const b = sp(t); s += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="ov-guide" stroke-dasharray="4 3"/><circle cx="${b.x}" cy="${b.y}" r="3" class="ov-snap"/>`; }
    }
    if (drag?.k === 'marquee' && drag.lasso) s += `<path d="${lassoD(drag.lasso, sp)}" class="ov-marquee"/>`;
    else if (drag?.k === 'marquee') {
      const a = sp(drag.start), b = sp(drag.cur);
      s += `<rect x="${Math.min(a.x, b.x)}" y="${Math.min(a.y, b.y)}" width="${Math.abs(b.x - a.x)}" height="${Math.abs(b.y - a.y)}" class="ov-marquee"/>`;
    }
    if (sel.length === 1) {
      const it = store.get(sel[0].id) as PathItem | null;
      const n = it?.sub[sel[0].s]?.pts[sel[0].i];
      if (it && n && drag?.k === 'nodes') { const w = ap(world(it), n.x, n.y); const q = sp(w); s += label(q.x, q.y + 14, `${fmt(w.x)}, ${fmt(w.y)}`); }
    }
    return s + guidesSvg();
  },
};
function subD(sub: { closed: boolean; pts: PNode[] }[]) {
  let d = '';
  for (const s of sub) {
    const p = s.pts; if (!p.length) continue;
    d += `M${p[0].x} ${p[0].y}`;
    const n = s.closed ? p.length : p.length - 1;
    for (let i = 0; i < n; i++) { const a = p[i], b = p[(i + 1) % p.length]; d += `C${a.x + a.ox} ${a.y + a.oy} ${b.x + b.ix} ${b.y + b.iy} ${b.x} ${b.y}`; }
    if (s.closed) d += 'Z';
  }
  return d;
}
registerTool(directTool);
