/**
 * Perspective drawing aids: a small pinhole-camera model built from the page's vanishing points, so the app can
 * draw a true perspective grid (floor or walls), make strokes follow the perspective (like Procreate's Drawing
 * Assist or Clip Studio's perspective ruler snap) and draw shapes straight onto a plane (like Illustrator's
 * perspective grid).
 *
 * The model, in page units: the eye sits in front of the centre of vision `c` (on the horizon) at distance `d`.
 * A point (X, Y, Z) in eye space appears at c + d·(X/Z, Y/Z). Each vanishing point is where one of the world's
 * axes appears; two (or three) axes at right angles fix `c` and `d`:
 *  - 1 point: the point is `c`; the other axes run across and up the page; d follows the page size
 *    (a viewing distance about the size of the picture keeps the cone of vision near 60°, with little distortion).
 *  - 2 points: the eye sees both at 90°, so d² = |c−V1|·|c−V2| with `c` the foot of the page centre on the horizon.
 *  - 3 points: `c` is the orthocentre of the triangle and d² = −(V1−c)·(V2−c) (only an acute triangle is a real view).
 */
import { store } from './store';
import { Pt } from './geom';
import type { PathItem, SubPath, PNode } from './model';
import { itemSub, transformSub } from './geom';

type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const scl = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export type PerspGrid = 'off' | 'floor' | 'left' | 'right';
export const VP_COLS = ['#ff4c4c', '#4c97ff', '#40bf4a'];

export interface Cam {
  c: Pt; d: number;
  /** horizontal world axes (A1 toward the left-hand point, A2 toward the right-hand one) and "down" */
  A1: V3; A2: V3; N: V3;
  /** which vanishing point each axis runs to (-1: none, it stays parallel on the page) */
  vp1: number; vp2: number; vpN: number;
  /** the horizon: a point on it and its direction; `down` points from it toward the ground */
  h0: Pt; hd: Pt; down: Pt;
  kind: 1 | 2 | 3;
}

const persp = () => store.page.persp;

let camKey = '', camVal: Cam | null = null;
/** The current camera (cached until the points or page change). */
export function camera(): Cam | null {
  const p = persp(), pg = store.page;
  if (!p || !p.vps.length) return null;
  const key = `${pg.id}|${pg.w}|${pg.h}|${p.vps.map(v => v.x + ',' + v.y).join(';')}`;
  if (key === camKey) return camVal;
  camKey = key; camVal = buildCam(p.vps, pg.w, pg.h);
  return camVal;
}

function buildCam(v: Pt[], w: number, h: number): Cam | null {
  const W = Math.max(w, h);
  if (v.length === 1) {
    const c = v[0];
    return { c, d: W, A1: [1, 0, 0], A2: [0, 0, 1], N: [0, 1, 0], vp1: -1, vp2: 0, vpN: -1, h0: c, hd: { x: 1, y: 0 }, down: { x: 0, y: 1 }, kind: 1 };
  }
  // the two horizon points, left one first
  let i1 = 0, i2 = 1;
  if (v[1].x < v[0].x) { i1 = 1; i2 = 0; }
  const L = v[i1], R = v[i2];
  const hx = R.x - L.x, hy = R.y - L.y, hl = Math.hypot(hx, hy);
  if (hl < 1e-6) return null;
  const hd = { x: hx / hl, y: hy / hl };
  let down = { x: -hd.y, y: hd.x }; if (down.y < 0) down = { x: -down.x, y: -down.y };
  let c: Pt | null = null, kind: 2 | 3 = 2;
  if (v.length >= 3) {
    // orthocentre of the triangle (where the three altitudes meet)
    const T = v[2];
    const o = orthocentre(L, R, T);
    if (o) {
      const d2 = -((L.x - o.x) * (R.x - o.x) + (L.y - o.y) * (R.y - o.y));
      if (d2 > 1) { c = o; kind = 3; }
    }
  }
  if (!c) {
    // centre of vision: the foot of the page centre on the horizon, kept well inside the two points
    const t = Math.max(0.15, Math.min(0.85, ((w / 2 - L.x) * hd.x + (h / 2 - L.y) * hd.y) / hl));
    c = { x: L.x + hx * t, y: L.y + hy * t };
  }
  const d2 = -((L.x - c.x) * (R.x - c.x) + (L.y - c.y) * (R.y - c.y));
  if (!(d2 > 1)) return null;
  const d = Math.sqrt(d2);
  const A1 = norm([L.x - c.x, L.y - c.y, d]), A2 = norm([R.x - c.x, R.y - c.y, d]);
  let N: V3;
  if (kind === 3) N = norm([v[2].x - c.x, v[2].y - c.y, d]);
  else N = norm(cross(A2, A1));
  // "down" is the side of the horizon away from the sky
  const probe = N[0] * down.x + N[1] * down.y;
  if (probe < 0) N = scl(N, -1);
  // horizon line in 3-point: it still runs through the two horizontal points
  return { c, d, A1, A2, N, vp1: i1, vp2: i2, vpN: kind === 3 ? 2 : -1, h0: L, hd, down, kind };
}

function orthocentre(a: Pt, b: Pt, c: Pt): Pt | null {
  // altitude from a: (P - a)·(c - b) = 0 ; from b: (P - b)·(c - a) = 0
  const a1 = c.x - b.x, b1 = c.y - b.y, c1 = a1 * a.x + b1 * a.y;
  const a2 = c.x - a.x, b2 = c.y - a.y, c2 = a2 * b.x + b2 * b.y;
  const det = a1 * b2 - a2 * b1;
  if (Math.abs(det) < 1e-9) return null;
  return { x: (c1 * b2 - c2 * b1) / det, y: (a1 * c2 - a2 * c1) / det };
}

export const project = (cam: Cam, P: V3): Pt => ({ x: cam.c.x + (cam.d * P[0]) / P[2], y: cam.c.y + (cam.d * P[1]) / P[2] });
const ray = (cam: Cam, s: Pt): V3 => [s.x - cam.c.x, s.y - cam.c.y, cam.d];

// ---------- the grid plane ----------
export interface Plane { O: V3; U: V3; V: V3; g: number; gs: number; cam: Cam; origin: Pt }

/** Where the grid starts (page units): the user's, or low in the middle of the page. Kept below the horizon. */
function originPt(cam: Cam): Pt {
  const p = persp()!, pg = store.page;
  let o = p.origin || { x: pg.w / 2, y: pg.h * 0.92 };
  const r = ray(cam, o);
  if (dot(r, cam.N) <= 1e-3 * cam.d) {
    // above the horizon: drop it below
    const t = (o.x - cam.h0.x) * cam.hd.x + (o.y - cam.h0.y) * cam.hd.y;
    const base = { x: cam.h0.x + cam.hd.x * t, y: cam.h0.y + cam.hd.y * t };
    const k = Math.max(pg.h * 0.25, 40);
    o = { x: base.x + cam.down.x * k, y: base.y + cam.down.y * k };
  }
  return o;
}

/** The plane the grid (and shapes) lie on; null when there is no usable camera or no grid. */
export function plane(which: PerspGrid = persp()?.grid || 'off'): Plane | null {
  const p = persp(); if (!p || which === 'off') return null;
  const cam = camera(); if (!cam) return null;
  const origin = originPt(cam);
  const r = ray(cam, origin), den = dot(r, cam.N);
  if (den <= 1e-9) return null;
  const O = scl(r, 1 / den); // the ground sits one unit below the eye
  const gs = Math.max(4, p.gs || 40);
  const g = (gs * O[2]) / cam.d; // one grid step, in eye units, looks about gs page units long at the origin
  let U: V3, V: V3;
  if (which === 'floor') { U = cam.A1; V = cam.A2; }
  else if (which === 'left') { U = cam.A1; V = cam.N; }
  else { U = cam.A2; V = cam.N; }
  // orient the axes like the page: u to the right, v downward
  const dir = (A: V3) => { const a = project(cam, O), b = project(cam, add(O, scl(A, g * 0.01))); return { x: b.x - a.x, y: b.y - a.y }; };
  const du = dir(U); if (du.x < 0 || (Math.abs(du.x) < 1e-9 && du.y < 0)) U = scl(U, -1);
  // for the floor, v runs toward the viewer (down the page); for walls, downward
  if (dir(V).y < 0) V = scl(V, -1);
  return { O, U, V, g, gs, cam, origin };
}

/**
 * The plane `which` standing where page point `at` touches the floor: a wall is put up along the floor line
 * through that point (instead of through the grid origin), so an object becomes a wall where it is drawn.
 */
export function planeAt(which: PerspGrid, at: Pt): Plane | null {
  const base = plane(which); if (!base) return null;
  if (which === 'floor') return base;
  const floor = plane('floor'); if (!floor) return base;
  const r = ray(base.cam, at), den = dot(r, base.cam.N);
  if (den <= 1e-9) return base; // above the horizon: no floor under it
  const O = scl(r, dot(floor.O, base.cam.N) / den);
  const g = (base.gs * O[2]) / base.cam.d;
  // u runs to the right on the page from here (re-checked at this spot: at the grid origin a side wall can face
  // straight on, which left the direction to chance)
  let U = base.U;
  const a = project(base.cam, O), b = project(base.cam, add(O, scl(U, g * 0.01)));
  if (b.x - a.x < 0) U = scl(U, -1);
  return { ...base, O, U, g, origin: at };
}
/** Plane coordinates (about one page unit each near the grid origin) → page point. */
export function planeToPage(pl: Plane, u: number, v: number): Pt | null {
  const k = pl.g / pl.gs;
  const P = add(pl.O, add(scl(pl.U, u * k), scl(pl.V, v * k)));
  if (P[2] <= pl.O[2] * 0.02) return null;
  return project(pl.cam, P);
}
/** Page point → plane coordinates, or null if the point is past the plane's horizon. */
export function pageToPlane(pl: Plane, s: Pt): Pt | null {
  const r = ray(pl.cam, s), M = cross(pl.U, pl.V);
  const den = dot(r, M); if (Math.abs(den) < 1e-12) return null;
  const t = dot(pl.O, M) / den;
  if (!(t > 0) || !isFinite(t)) return null;
  const P = scl(r, t);
  if (P[2] <= pl.O[2] * 0.02) return null;
  const k = pl.gs / pl.g, D = sub3(P, pl.O);
  return { x: dot(D, pl.U) * k, y: dot(D, pl.V) * k };
}

/** Whether shapes go onto the grid plane (guides shown, a grid plane chosen, the option on). */
export function shapesOnPlane(): Plane | null {
  const p = persp(); if (!p || !p.on || !store.opts.perspShapes) return null;
  return plane();
}

/** Splits curved segments (a projective map bends them) and maps every point and handle. */
export function mapSub(sub: SubPath[], f: (x: number, y: number) => Pt | null): SubPath[] | null {
  type N = { x: number; y: number; ix: number; iy: number; ox: number; oy: number; k?: any };
  const out: SubPath[] = [];
  for (const s of sub) {
    const n = s.pts.length; if (!n) continue;
    const nodes: N[] = s.pts.map(p => ({ x: p.x, y: p.y, ix: p.x + p.ix, iy: p.y + p.iy, ox: p.x + p.ox, oy: p.y + p.oy, k: (p as any).k }));
    const res: N[] = [{ ...nodes[0] }];
    const segs = s.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = nodes[i], b = nodes[(i + 1) % n], closing = s.closed && i === n - 1;
      const curved = a.ox !== a.x || a.oy !== a.y || b.ix !== b.x || b.iy !== b.y;
      if (!curved) { if (!closing) res.push({ ...b }); continue; }
      // cut the curve into 4 (de Casteljau) so the mapped handles stay close to the true bent curve
      let P0: Pt = { x: a.x, y: a.y }, P1: Pt = { x: a.ox, y: a.oy }, P2: Pt = { x: b.ix, y: b.iy };
      const P3: Pt = { x: b.x, y: b.y }, K = 4;
      for (let k = 0; k < K - 1; k++) {
        const t = 1 / (K - k);
        const l = (p: Pt, q: Pt) => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
        const a1 = l(P0, P1), b1 = l(P1, P2), c1 = l(P2, P3), a2 = l(a1, b1), b2 = l(b1, c1), m = l(a2, b2);
        const last = res[res.length - 1]; last.ox = a1.x; last.oy = a1.y;
        res.push({ x: m.x, y: m.y, ix: a2.x, iy: a2.y, ox: m.x, oy: m.y });
        P0 = m; P1 = b2; P2 = c1;
      }
      const last = res[res.length - 1]; last.ox = P1.x; last.oy = P1.y;
      if (closing) { res[0].ix = P2.x; res[0].iy = P2.y; }
      else res.push({ ...b, ix: P2.x, iy: P2.y });
    }
    const mapped: PNode[] = [];
    for (const q of res) {
      const c = f(q.x, q.y), i = f(q.ix, q.iy), o = f(q.ox, q.oy);
      if (!c || !i || !o) return null;
      const node: any = { x: c.x, y: c.y, ix: i.x - c.x, iy: i.y - c.y, ox: o.x - c.x, oy: o.y - c.y };
      if (q.k !== undefined) node.k = q.k;
      mapped.push(node);
    }
    out.push({ closed: s.closed, pts: mapped });
  }
  return out;
}

/** Turns a shape built in plane coordinates into the same shape lying on the plane (page coordinates). */
export function onPlane(it: PathItem, pl: Plane): boolean {
  const s = mapSub(transformSub(itemSub(it), it.m), (x, y) => planeToPage(pl, x, y));
  if (!s) return false;
  it.sub = s; delete it.shape; it.m = [1, 0, 0, 1, 0, 0];
  return true;
}

// ---------- directions for snapping ----------
/** Directions a straight edge through `a` can take: toward each point, plus the page axes that stay parallel. */
export function edgeDirs(a: Pt): number[] {
  const p = persp(); if (!p || !p.vps.length) return [];
  const cam = camera();
  const dirs: number[] = [];
  for (const v of p.vps) if (Math.hypot(v.x - a.x, v.y - a.y) > 1e-6) dirs.push(Math.atan2(v.y - a.y, v.x - a.x));
  // 1 point: across and upright lines stay parallel to the page; 2 points: upright lines do;
  // 3 points: upright lines run to the third point (already a ray above)
  if (!cam || cam.kind === 1) dirs.push(0, Math.PI / 2);
  else if (cam.kind === 2) dirs.push(Math.atan2(cam.down.y, cam.down.x));
  return dirs;
}
/** The direction closest to the angle `ang` (either way along it), within `tol` radians. */
export function nearestDir(a: Pt, ang: number, tol: number): number | null {
  let best: number | null = null, bd = tol;
  for (const d of edgeDirs(a)) for (const dd of [d, d + Math.PI]) {
    const diff = Math.abs(((ang - dd + Math.PI * 3) % (Math.PI * 2)) - Math.PI);
    if (diff < bd) { bd = diff; best = dd; }
  }
  return best;
}
/** Whether freehand strokes follow the perspective (guides shown and the option on). */
export function assistOn(): boolean { const p = persp(); return !!(p && p.on && p.vps.length && store.opts.perspAssist); }

// ---------- stroke assist (freehand lines follow the perspective) ----------
let aStart: Pt | null = null, aDir: number | null = null, aFree = false;
/** Starts a freehand stroke at `p` (pass free = true to leave it alone, e.g. while Ctrl is held). */
export function assistStart(p: Pt, free = false) { aStart = { ...p }; aDir = null; aFree = free; }
export function assistEnd() { aStart = null; aDir = null; }
/**
 * Locks a freehand stroke to the perspective direction it sets off in (once it has moved a few pixels) and keeps
 * every later point on that line. Returns null while the direction is still being decided.
 */
export function assistPoint(q: Pt): Pt | null {
  if (!aStart || aFree || !assistOn()) return q;
  if (aDir === null) {
    const dpx = Math.hypot(q.x - aStart.x, q.y - aStart.y) * store.view.zoom;
    if (dpx < 10) return null;
    aDir = nearestDir(aStart, Math.atan2(q.y - aStart.y, q.x - aStart.x), Math.PI);
    if (aDir === null) { aFree = true; return q; }
  }
  const cx = Math.cos(aDir), cy = Math.sin(aDir);
  const t = (q.x - aStart.x) * cx + (q.y - aStart.y) * cy;
  return { x: aStart.x + cx * t, y: aStart.y + cy * t };
}
/** The locked direction's guide line while a stroke is assisted (screen SVG), for the overlay. */
export function assistOverlay(sp: (p: Pt) => Pt): string {
  if (!aStart || aDir === null || aFree) return '';
  const a = sp(aStart), L = 4000, cx = Math.cos(aDir), cy = Math.sin(aDir);
  const b = sp({ x: aStart.x + cx, y: aStart.y + cy });
  const dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
  return `<line x1="${a.x - (dx / l) * L}" y1="${a.y - (dy / l) * L}" x2="${a.x + (dx / l) * L}" y2="${a.y + (dy / l) * L}" stroke="#ffbf00" stroke-opacity=".7" stroke-dasharray="4 4" fill="none"/>`;
}

// ---------- presets ----------
/** Sets up a 1-, 2- or 3-point view for the page: points on an eye level a little above the middle. */
export function presetPoints(n: 1 | 2 | 3): Pt[] {
  const { w, h } = store.page;
  if (n === 1) return [{ x: w / 2, y: h * 0.45 }];
  if (n === 2) return [{ x: -w * 0.25, y: h * 0.4 }, { x: w * 1.25, y: h * 0.4 }];
  // looking down on the scene: the verticals meet far below the page
  return [{ x: -w * 0.25, y: h * 0.22 }, { x: w * 1.25, y: h * 0.22 }, { x: w / 2, y: h * 2.4 }];
}

// ---------- drawing the grid ----------
/** Grid lines of the chosen plane, as screen SVG, clipped to the page. */
export function gridSvg(sp: (p: Pt) => Pt, which: PerspGrid): string {
  const pl = plane(which); if (!pl) return '';
  const { cam, O, g } = pl;
  // a finite stretch of grid (from just in front of the viewer to some way back) so it doesn't pile up into a
  // solid band at the horizon; the two lines through the origin still run on to their vanishing points
  // (it stops where a grid step would look smaller than about 10 screen pixels)
  const zmin = O[2] * 0.05, zmax = O[2] * Math.max(2, Math.min(10, (pl.gs * store.view.zoom) / 10));
  const vpOf = (A: V3) => (Math.abs(A[2]) > 1e-9 ? project(cam, A) : null);
  const colOf = (A: V3) => {
    const same = (B: V3) => Math.abs(Math.abs(dot(A, B)) - 1) < 1e-6;
    const i = same(cam.A1) ? cam.vp1 : same(cam.A2) ? cam.vp2 : same(cam.N) ? cam.vpN : -1;
    return i >= 0 ? VP_COLS[i] : '#c09040';
  };
  let s = '';
  const f1 = (q: Pt) => `${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
  const family = (A: V3, B: V3) => {
    // lines along A, one every grid step along B
    let d = '';
    for (let k = -150; k <= 150; k++) {
      const base = add(O, scl(B, k * g));
      let t0: number, t1: number;
      if (Math.abs(A[2]) < 1e-9) {
        if (base[2] < zmin || base[2] > zmax) continue;
        t0 = -400 * g; t1 = 400 * g;
      } else {
        t0 = (zmin - base[2]) / A[2]; t1 = (zmax - base[2]) / A[2];
      }
      d += `M${f1(sp(project(cam, add(base, scl(A, t0)))))}L${f1(sp(project(cam, add(base, scl(A, t1)))))}`;
    }
    if (d) s += `<path d="${d}" stroke="${colOf(A)}" stroke-opacity=".38" stroke-width="1" fill="none"/>`;
  };
  family(pl.U, pl.V);
  family(pl.V, pl.U);
  // the two lines through the origin, a little stronger
  const axis = (A: V3) => {
    const vp = vpOf(A);
    const a = Math.abs(A[2]) < 1e-9 ? project(cam, add(O, scl(A, -400 * g))) : project(cam, add(O, scl(A, (zmin - O[2]) / A[2])));
    const b = vp || project(cam, add(O, scl(A, 400 * g)));
    const p = sp(a), q = sp(b);
    return `<line x1="${p.x}" y1="${p.y}" x2="${q.x}" y2="${q.y}" stroke="${colOf(A)}" stroke-opacity=".75" stroke-width="1.2"/>`;
  };
  s += axis(pl.U) + axis(pl.V);
  const pg = store.page;
  const c = [sp({ x: 0, y: 0 }), sp({ x: pg.w, y: 0 }), sp({ x: pg.w, y: pg.h }), sp({ x: 0, y: pg.h })];
  const id = 'pgclip' + (++clipN % 1000);
  return `<clipPath id="${id}"><path d="M${c.map(q => `${q.x} ${q.y}`).join('L')}Z"/></clipPath><g clip-path="url(#${id})">${s}</g>`;
}
let clipN = 0;

/** The screen position of the grid origin handle (page units), if there is a grid. */
export function gridOrigin(): Pt | null { const pl = plane(); return pl ? pl.origin : null; }
