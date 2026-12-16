// Spine tool: draw a centreline and get a filled, tapered body around it (limbs, necks, tails, horns, tentacles,
// branches). The body is a live Spine Body modifier on the line, so the curve stays editable with Reshape, Puppet
// warp or Smooth, and its width profile has handles on the canvas.
//
// Working off existing bodies: a stroke started on, or just next to, a body of a similar colour joins it. Started
// at the end of one of its centrelines it extends that centreline (the width carries on from where it ended);
// started anywhere else it grows a branch from the nearest point of the nearest centreline (so it always comes out
// of the middle, with no gap), never wider than the body where it starts. The preview while drawing is the exact
// body that will be made.
import { registerTool, Tool, PEvt } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { requestOverlay, lastPointer, overlayExtras, preDown, preRight, stageLocal } from '../canvas';
import { sp } from './helpers';
import { paper, fromPaper, toPaper, itemSub, inv, simplifyTo, ap } from '../geom';
import type { Mat, Paint, SubPath, PNode } from '../model';
import { PathItem, newPath, NONE } from '../model';
import { newModifier, parseProfile, profileStr, profileAt, drawSub, bodyParts, applyMods, ProfPt, BodyPart } from '../modifiers';
import { basePaintColor } from '../ops';
import { parseColor } from '../color';
import { menu, MenuItem } from '../ui/dom';

export const SPINE_PROFILES: Record<string, string> = {
  Limb: '0:0.8,0.15:1,0.55:0.7,1:0.55',
  Tail: '0:1,0.3:0.85,1:0.03',
  Horn: '0:1,0.6:0.45,1:0.02',
  Neck: '0:1,0.5:0.7,1:0.85',
  Tentacle: '0:1,0.5:0.55,1:0.04',
  Even: '0:1,1:1',
  Bulge: '0:0.35,0.45:1,1:0.35',
  Claw: '0:1,0.5:0.62:r,1:0.02',
  Leaf: '0:0.05:r,0.4:1:r,1:0.02',
  Club: '0:0.55,0.7:0.75:r,0.9:1:r,1:0.6',
};
const opt = () => store.opts as any;
const zoom = () => store.view.zoom || 1;
const width = () => +opt().spineWidth || 40;
const profile = () => SPINE_PROFILES[opt().spineProfile] || SPINE_PROFILES.Tail;
const ends = () => opt().spineEnds || 'round';
const joinMode = () => (opt().spineJoin || 'auto') as 'auto' | 'branch' | 'off';
const bodyMod = (it: PathItem) => (it.mods || []).find(m => m.type === 'body' && m.on) as { p: Record<string, number | string> } | undefined;
const scaleOf = (W: Mat) => Math.sqrt(Math.abs(W[0] * W[3] - W[1] * W[2])) || 1;
const pm = (W: Mat) => new paper.Matrix(W as unknown as number[]);
/** Line smoothing: the slider, plus more for wide bodies (a wide body on a wiggly line goes lumpy). */
const smoothTol = () => { const s = opt().spineSmooth ?? 0.5; return (1.2 + 4 * s) / zoom() + width() * 0.035 * s; };

function fillPaint(): Paint {
  const f = store.fill.t !== 'none' ? store.fill : store.stroke.t !== 'none' ? store.stroke : { t: 'solid', c: '#8a5a3cff' } as Paint;
  return JSON.parse(JSON.stringify(f));
}
/** Close enough in colour to be "the same body" (or any colour, with Join any colour on). */
function similar(a: Paint, b: Paint) {
  if (opt().spineJoinAny) return true;
  const ca = parseColor(basePaintColor(a)), cb = parseColor(basePaintColor(b));
  return Math.hypot(ca.r - cb.r, ca.g - cb.g, ca.b - cb.b) < 60;
}

// ---------- the parts of a body ----------
type BP = { p: Record<string, number | string> };
function spines(it: PathItem) { return itemSub(it).filter(q => !q.closed && q.pts.length > 1).map(q => toPaper([q]) as paper.Path); }
/** A centreline's profile string for one side ('' = the right side follows the left). */
function profOf(m: BP, k: number, side: 1 | -1): string {
  const o = bodyParts(m.p)[k];
  if (o && o.prof !== undefined) return side > 0 ? o.prof : o.prof2 || '';
  return side > 0 ? String(m.p.prof || '') : String(m.p.prof2 || '');
}
function widthOf(m: BP, k: number) { const o = bodyParts(m.p)[k]; return o && o.w !== undefined ? o.w : +m.p.width || 1; }
function endsOf(m: BP, k: number) { const o = bodyParts(m.p)[k]; return (o && o.ends) || String(m.p.ends || 'round'); }
/** Edits part k's settings (the trunk's own settings stay on the modifier until it gets an override). */
function editPart(m: BP, k: number, fn: (o: BodyPart, own: boolean) => void) {
  const parts = bodyParts(m.p);
  if (k === 0 && !(parts[0] && parts[0].prof !== undefined)) { const o: BodyPart = { w: +m.p.width, prof: String(m.p.prof || ''), prof2: String(m.p.prof2 || ''), ends: String(m.p.ends || 'round') }; fn(o, false);
    m.p.width = o.w ?? m.p.width; m.p.prof = o.prof || ''; if (o.prof2) m.p.prof2 = o.prof2; else delete m.p.prof2; m.p.ends = o.ends || 'round'; return; }
  while (parts.length <= k) parts.push({});
  const q = parts[k] || {};
  if (q.prof === undefined) { q.prof = String(m.p.prof || ''); if (m.p.prof2) q.prof2 = String(m.p.prof2); }
  fn(q, true);
  if (!q.prof2) delete q.prof2;
  parts[k] = q; m.p.subs = JSON.stringify(parts);
}
function setProf(m: BP, k: number, side: 1 | -1, v: string) { editPart(m, k, o => { if (side > 0) o.prof = v; else o.prof2 = v; }); }
/** A profile run the other way (for a centreline that is reversed). Each point's curve type belongs to the stretch
 *  after it, so it moves to the other end of its stretch. */
function reverseProf(pts: ProfPt[]): ProfPt[] {
  const r = pts.map(q => ({ t: 1 - q.t, w: q.w } as ProfPt)).reverse();
  for (let i = 0; i < pts.length - 1; i++) { const e = pts[i].e; if (e) r[pts.length - 2 - i].e = e; }
  return r;
}
const revNode = (q: PNode): PNode => ({ ...q, ix: q.ox, iy: q.oy, ox: q.ix, oy: q.iy });

// ---------- where a new stroke joins ----------
interface Target { it: PathItem; mode: 'extend' | 'branch'; k: number; atStart: boolean; root: { x: number; y: number }; hw: number; page: { x: number; y: number }; inside: boolean }
function findTarget(x: number, y: number, fill: Paint): Target | null {
  if (joinMode() === 'off') return null;
  const list = store.scopeContainer();
  for (let i = list.length - 1; i >= 0; i--) {
    const it = list[i];
    if (it.type !== 'path' || !it.visible || it.locked) continue;
    const m = bodyMod(it); if (!m || !similar(it.fill, fill)) continue;
    const W = store.worldMatrix(it.id), sc = scaleOf(W), l = ap(inv(W), x, y), lp = new paper.Point(l.x, l.y);
    const out = toPaper(drawSub(it), undefined, it.rule);
    const snap = Math.max(12 / zoom(), width() * 0.2) / sc;
    let d = 0; const inside = out.contains(lp);
    if (!inside) { const np = (out as any).getNearestPoint(lp) as paper.Point | null; d = np ? np.getDistance(lp) : Infinity; }
    if (d > snap) continue;
    const ps = spines(it);
    if (joinMode() === 'auto') {
      // the end of a centreline: carry it on
      let best: { k: number; atStart: boolean; e: paper.Point; hw: number } | null = null, bd = Infinity;
      ps.forEach((path, k) => {
        if (!path.length) return;
        const w = widthOf(m, k);
        for (const atStart of [true, false]) {
          if (atStart && k > 0) continue; // a branch's start is its root, inside the body
          const e = atStart ? path.firstSegment.point : path.lastSegment.point, tt = atStart ? 0 : 1;
          const s2 = profOf(m, k, -1);
          const hw = (w * Math.max(profileAt(parseProfile(profOf(m, k, 1)), tt), s2 ? profileAt(parseProfile(s2), tt) : 0)) / 2;
          const r = Math.max(14 / zoom() / sc, hw * 1.3 + snap * 0.5), dd = e.getDistance(lp);
          if (dd < r && dd < bd) { bd = dd; best = { k, atStart, e, hw }; }
        }
      });
      if (best) { const b = best as { k: number; atStart: boolean; e: paper.Point; hw: number }; return { it, mode: 'extend', k: b.k, atStart: b.atStart, root: { x: b.e.x, y: b.e.y }, hw: b.hw, page: ap(W, b.e.x, b.e.y), inside }; }
    }
    // anywhere else: a branch out of the nearest point of the nearest centreline
    let bk = -1, bl: paper.CurveLocation | null = null, bdist = Infinity;
    ps.forEach((path, k) => { const loc = path.getNearestLocation(lp); if (loc) { const dd = loc.point.getDistance(lp); if (dd < bdist) { bdist = dd; bk = k; bl = loc; } } });
    if (bk < 0 || !bl) continue;
    const loc = bl as paper.CurveLocation, t = loc.offset / (ps[bk].length || 1);
    const hw = (widthOf(m, bk) * profileAt(parseProfile(profOf(m, bk, 1)), t)) / 2;
    return { it, mode: 'branch', k: bk, atStart: false, root: { x: loc.point.x, y: loc.point.y }, hw, page: ap(W, loc.point.x, loc.point.y), inside };
  }
  return null;
}

// ---------- the drawn stroke ----------
let pts: [number, number, number][] = [], drawing = false, target: Target | null = null, hoverT: Target | null = null, usePressure = false;
/** The drawn line, smoothed (page coordinates). */
function drawnPath(): paper.Path | null {
  if (pts.length < 2) return null;
  const path = new paper.Path({ segments: pts.map(q => [q[0], q[1]]), insert: false } as any);
  if (path.length * zoom() < 6) return null;
  simplifyTo(path, smoothTol());
  return path;
}
/** The tool's profile, or (pen pressure on) the pressure along the stroke. */
function strokeProfile(path: paper.Path): ProfPt[] {
  const base = parseProfile(profile());
  if (!usePressure || pts.length < 4) return base;
  const raw = new paper.Path({ segments: pts.map(q => [q[0], q[1]]), insert: false } as any), L = raw.length || 1;
  const P = pts.map(q => q[2]), mx = Math.max(...P);
  if (mx - Math.min(...P) < 0.05) return base;
  const out: ProfPt[] = [];
  for (let i = 0; i <= 10; i++) {
    const loc = raw.getNearestLocation(path.getPointAt((path.length * i) / 10) || raw.firstSegment.point);
    const f = (loc ? loc.offset : 0) / L, j = Math.min(P.length - 1, Math.round(f * (P.length - 1)));
    const avg = (P[Math.max(0, j - 2)] + P[j] + P[Math.min(P.length - 1, j + 2)]) / 3;
    out.push({ t: i / 10, w: Math.max(0.02, avg / mx) });
  }
  return out;
}
interface Plan { it: PathItem | null; sub: SubPath[]; p: Record<string, number | string>; W: Mat; label: string; preview: { sub: SubPath[]; p: Record<string, number | string> } }
/** What the stroke will make: a new body, an extended centreline, or a new branch (nothing is changed yet). */
function plan(): Plan | null {
  const path = drawnPath(); if (!path) return null;
  const prof = strokeProfile(path);
  if (!target) {
    const P = store.scope ? store.worldMatrix(store.scope) : [1, 0, 0, 1, 0, 0] as Mat, sc = scaleOf(P);
    path.transform(pm(inv(P)));
    const sub = fromPaper(path), p = { ...newModifier('body').p, width: width() / sc, prof: profileStr(prof), ends: ends() };
    return { it: null, sub, p, W: P, label: '', preview: { sub, p } };
  }
  const t = target, it = t.it, m = bodyMod(it)!, W = store.worldMatrix(it.id), sc = scaleOf(W);
  path.transform(pm(inv(W)));
  const subs = JSON.parse(JSON.stringify(itemSub(it))) as SubPath[];
  const openIdx = subs.map((q, i) => (!q.closed && q.pts.length > 1 ? i : -1)).filter(i => i >= 0);
  const P = JSON.parse(JSON.stringify(m.p)) as Record<string, number | string>, M = { p: P };
  const drawn = fromPaper(path)[0]; if (!drawn || drawn.pts.length < 2) return null;
  if (t.mode === 'extend') {
    const si = openIdx[t.k]; let s = subs[si];
    let L = parseProfile(profOf(M, t.k, 1)), R = profOf(M, t.k, -1) ? parseProfile(profOf(M, t.k, -1)) : null;
    if (t.atStart) {
      // carry on from the start: run the centreline the other way (its sides swap over)
      s = { closed: false, pts: s.pts.map(revNode).reverse() };
      const nl = reverseProf(R || L), nr = R ? reverseProf(L) : null; L = nl; R = nr;
    }
    const Lold = (toPaper([s]) as paper.Path).length;
    const last = s.pts[s.pts.length - 1], next = drawn.pts[1];
    // the join stays smooth: the old end's outgoing handle follows its incoming one
    const seg = Math.hypot(next.x - last.x, next.y - last.y) / 3, ih = Math.hypot(last.ix, last.iy);
    const j = { ...last, k: 'smooth' } as PNode;
    if (ih > 1e-6) { j.ox = (-last.ix / ih) * seg; j.oy = (-last.iy / ih) * seg; } else { j.ox = (next.x - last.x) / 3; j.oy = (next.y - last.y) / 3; }
    const merged: SubPath = { closed: false, pts: [...s.pts.slice(0, -1), j, ...drawn.pts.slice(1)] };
    subs[si] = merged;
    const Lnew = (toPaper([merged]) as paper.Path).length || 1, a = Math.max(0.01, Math.min(0.99, Lold / Lnew));
    // the old profile squeezed into its old length; the new stretch carries on from the old end's width in the
    // tool's shape
    const p0 = Math.max(0.05, prof[0].w);
    // (an end that tapers to a point keeps its shape over the longer line instead: the point moves to the new end)
    const ext = (old: ProfPt[]) => { const r0 = profileAt(old, 1); if (r0 < 0.5 * Math.max(...old.map(q => q.w))) return old; return [...old.map(q => ({ ...q, t: q.t * a })), ...prof.filter(q => q.t > 0).map(q => ({ ...q, t: a + q.t * (1 - a), w: (r0 * q.w) / p0 }))]; };
    editPart(M, t.k, o => { o.prof = profileStr(ext(L)); o.prof2 = R ? profileStr(ext(R)) : ''; });
    const pv = previewOf(subs, P, openIdx, t.k);
    return { it, sub: subs, p: P, W, label: 'Extend', preview: pv };
  }
  // a branch started next to the body (not on it) starts from the nearest point of the centreline, so it comes
  // out of the body with no gap; one started on the body starts where it was started
  const root: PNode = { x: t.root.x, y: t.root.y, ix: 0, iy: 0, ox: 0, oy: 0 };
  const first = drawn.pts[0], dRoot = t.inside ? 0 : Math.hypot(first.x - root.x, first.y - root.y);
  const line: SubPath = dRoot > 0.5 ? { closed: false, pts: [root, ...drawn.pts] } : drawn;
  if (dRoot > 0.5) { root.ox = (first.x - root.x) / 3; root.oy = (first.y - root.y) / 3; }
  const Lb = (toPaper([line]) as paper.Path).length || 1, r = Math.min(0.6, dRoot / Lb);
  const bprof: ProfPt[] = r > 0.001 ? [{ t: 0, w: prof[0].w }, ...prof.map(q => ({ ...q, t: r + q.t * (1 - r) }))] : prof;
  let w = width() / sc;
  // never wider than the body where it comes out (a branch wider than its trunk makes a lump)
  if (opt().spineFit !== false) w = Math.min(w, (2 * t.hw * 0.95) / Math.max(0.05, Math.max(...prof.slice(0, 2).map(q => q.w))));
  subs.push(line);
  const parts = bodyParts(P); const k = openIdx.length;
  while (parts.length < k) parts.push({});
  parts[k] = { w, prof: profileStr(bprof), ends: ends() };
  P.subs = JSON.stringify(parts);
  return { it, sub: subs, p: P, W, label: 'Branch', preview: previewOf(subs, P, [...openIdx, subs.length - 1], k) };
}
/** The preview of a changed body: all of it when it is small, else only the changed part (fast while drawing). */
function previewOf(subs: SubPath[], P: Record<string, number | string>, openIdx: number[], k: number) {
  if (openIdx.length <= 8) return { sub: subs, p: P };
  const parts = bodyParts(P);
  return { sub: [subs[openIdx[k]]], p: { ...P, subs: JSON.stringify([parts[k] && parts[k].prof !== undefined ? parts[k] : { w: +P.width, prof: String(P.prof || ''), prof2: String(P.prof2 || ''), ends: String(P.ends || 'round') }]) } };
}
let pvKey = '', pvSvg = '';
function previewSvg(): string {
  const key = pts.length + ':' + (pts.length ? pts[pts.length - 1].join(',') : '');
  if (key === pvKey) return pvSvg;
  pvKey = key;
  const pl = plan(); if (!pl) return (pvSvg = '');
  const out = applyMods(pl.preview.sub, [{ id: 'pv', type: 'body', on: true, p: pl.preview.p } as any]);
  const d = screenD(out, pl.W);
  const col = basePaintColor(pl.it ? pl.it.fill : fillPaint()).slice(0, 7);
  pvSvg = `<path d="${d}" fill="${col}" fill-opacity="0.55" fill-rule="nonzero" stroke="var(--sel)" stroke-width="1.2"/>` + (pl.label ? label(sp(pts[pts.length - 1] ? { x: pts[pts.length - 1][0], y: pts[pts.length - 1][1] } : target!.page), pl.label) : '');
  return pvSvg;
}
const label = (at: { x: number; y: number }, text: string) => { const w = text.length * 6.4 + 10; return `<g class="ov-label"><rect x="${at.x + 10}" y="${at.y + 10}" width="${w}" height="16" rx="3"/><text x="${at.x + 10 + w / 2}" y="${at.y + 21.5}">${text}</text></g>`; };
/** Outline path data on the screen, from an object's own coordinates. */
function screenD(sub: SubPath[], W: Mat): string {
  const P = (x: number, y: number) => { const g = sp(ap(W, x, y)); return `${g.x.toFixed(1)} ${g.y.toFixed(1)}`; };
  let d = '';
  for (const s of sub) {
    if (!s.pts.length) continue;
    d += 'M' + P(s.pts[0].x, s.pts[0].y);
    const n = s.pts.length, segs = s.closed ? n : n - 1;
    for (let i = 0; i < segs; i++) { const a = s.pts[i], b = s.pts[(i + 1) % n]; d += `C${P(a.x + a.ox, a.y + a.oy)} ${P(b.x + b.ix, b.y + b.iy)} ${P(b.x, b.y)}`; }
    if (s.closed) d += 'Z';
  }
  return d;
}
/** Where the stroke would join, shown before you press: the body's outline and a marker. */
function joinMarker(t: Target): string {
  const W = store.worldMatrix(t.it.id);
  const a = sp(t.page), r = Math.max(5, t.hw * scaleOf(W) * zoom());
  const lp = lastPointer ? sp(lastPointer) : a;
  const ring = t.mode === 'extend'
    ? `<circle cx="${a.x}" cy="${a.y}" r="${Math.min(r, 40)}" fill="none" stroke="var(--sel)" stroke-width="1.5" stroke-dasharray="4 3"/><circle cx="${a.x}" cy="${a.y}" r="3.5" class="ov-node first"/>`
    : `<line x1="${a.x}" y1="${a.y}" x2="${lp.x}" y2="${lp.y}" stroke="var(--sel)" stroke-width="1" stroke-dasharray="3 3"/><circle cx="${a.x}" cy="${a.y}" r="3.5" class="ov-node first"/>`;
  return `<path d="${screenD(drawSub(t.it), W)}" class="ov-hover"/>` + ring + label(lp, t.mode === 'extend' ? 'Extend' : 'Branch');
}

let hoverAt = 0;
registerTool({
  id: 'spine', label: 'Spine Body', key: 'shift+b', icon: I.spine, cursor: 'crosshair',
  hint: 'Draw a centreline: it becomes a tapered body · Start at the end of a body to carry it on, or on / next to its side to grow a branch · Diamonds: drag for width (Shift: one side, Ctrl: width only), right-click for more · Circles: drag to move the spine, Alt+click to remove',
  hover(e: PEvt) {
    const now = performance.now(); if (now - hoverAt < 30) return; hoverAt = now;
    hoverT = findTarget(e.x, e.y, fillPaint()); requestOverlay();
  },
  down(e: PEvt) {
    drawing = true; pts = [[e.x, e.y, e.pressure || 0.5]]; pvKey = '';
    usePressure = !!opt().spinePressure && e.pointerType === 'pen';
    target = findTarget(e.x, e.y, fillPaint()); hoverT = null;
  },
  move(e: PEvt) {
    if (!drawing) return;
    const l = pts[pts.length - 1];
    if (Math.hypot(e.x - l[0], e.y - l[1]) * zoom() > 2) pts.push([e.x, e.y, e.pressure || 0.5]);
    requestOverlay();
  },
  up() {
    drawing = false;
    const pl = plan(); pts = []; pvKey = '';
    const t = target; target = null;
    if (!pl) return;
    if (pl.it && t) {
      const it = pl.it, m = bodyMod(it)!;
      it.sub = pl.sub; delete it.shape; m.p = pl.p;
      store.select([it.id]); store.commit(pl.label === 'Extend' ? 'Extend spine' : 'Spine branch'); return;
    }
    const it = newPath(pl.sub, fillPaint(), store.stroke.t !== 'none' && opt().spineOutline ? JSON.parse(JSON.stringify(store.stroke)) : NONE, opt().spineOutline ? Math.max(0.5, +store.opts.pencilWidth || 2) : 0, 'Spine body');
    const m = newModifier('body'); m.p = pl.p;
    it.mods = [m];
    store.scopeContainer().push(it);
    store.select([it.id]);
    store.commit('Spine body');
  },
  overlay() {
    if (drawing) return previewSvg();
    return hoverT ? joinMarker(hoverT) : '';
  },
  cancel() { drawing = false; pts = []; target = null; pvKey = ''; requestOverlay(); },
} as Tool);

// ---------- handles on a selected spine body ----------
// Diamonds sit on the edges at every width point of every centreline (both sides when the sides are shaped
// separately): drag to change the width there and slide it along (Shift: this side only, Ctrl: width only),
// Alt+click to remove, right-click for its curve type, exact width, pinching, sides and the part's ends.
// With the Spine tool, circles on the centreline's points move the spine itself (Alt+click removes one).
interface WH { it: PathItem; k: number; side: 1 | -1; i: number; x: number; y: number; t: number }
const handlesOn = () => store.selection.length === 1 && (store.tool === 'select' || store.tool === 'direct' || store.tool === 'spine') && !drawing;
function selBody(): { it: PathItem; m: BP } | null {
  if (!handlesOn()) return null;
  const f = store.find(store.selection[0]); if (!f || f.item.type !== 'path') return null;
  const m = bodyMod(f.item); return m ? { it: f.item, m } : null;
}
function widthHandles(): WH[] {
  const b = selBody(); if (!b) return [];
  const { it, m } = b, W = store.worldMatrix(it.id), out: WH[] = [];
  spines(it).forEach((path, k) => {
    if (!path.length) return;
    const w = widthOf(m, k);
    for (const side of [1, -1] as const) {
      const ps = profOf(m, k, side); if (side < 0 && !ps) continue;
      parseProfile(ps).forEach((q, i) => {
        const o = q.t * path.length, pt = path.getPointAt(o)!, n = path.getNormalAt(o)!, hw = (w * q.w) / 2 * side;
        const g = ap(W, pt.x + n.x * hw, pt.y + n.y * hw);
        out.push({ it, k, side, i, x: g.x, y: g.y, t: q.t });
      });
    }
  });
  return out;
}
interface NH { k: number; si: number; j: number; x: number; y: number }
function nodeHandles(): NH[] {
  // (the ends of a centreline are where a stroke carries it on, so only the points between them get circles)
  if (store.tool !== 'spine') return [];
  const b = selBody(); if (!b) return [];
  const W = store.worldMatrix(b.it.id), out: NH[] = [];
  let k = -1;
  itemSub(b.it).forEach((s, si) => { if (s.closed || s.pts.length < 2) return; k++; s.pts.forEach((q, j) => { if (j === 0 || j === s.pts.length - 1) return; const g = ap(W, q.x, q.y); out.push({ k, si, j, x: g.x, y: g.y }); }); });
  return out;
}
let wdrag: WH | null = null, ndrag: NH | null = null, dragInfo = '';
export function mountSpineHandles() {
  overlayExtras.push(() => {
    const hs = widthHandles(); if (!hs.length) return '';
    let s = '';
    const it = hs[0].it, ps = spines(it), W = store.worldMatrix(it.id);
    for (const n of nodeHandles()) { const p = sp(n), on = ndrag && ndrag.si === n.si && ndrag.j === n.j; s += `<circle cx="${p.x}" cy="${p.y}" r="${on ? 4.5 : 3.6}" class="ov-node${on ? ' sel' : ''}"/>`; }
    for (const h of hs) {
      const path = ps[h.k], c = path.getPointAt(h.t * path.length)!, cw = sp(ap(W, c.x, c.y)), p = sp(h);
      const on = wdrag && wdrag.i === h.i && wdrag.k === h.k && wdrag.side === h.side;
      s += `<line x1="${cw.x}" y1="${cw.y}" x2="${p.x}" y2="${p.y}" class="ov-light-aim"/><rect x="${p.x - 4.5}" y="${p.y - 4.5}" width="9" height="9" rx="2" transform="rotate(45 ${p.x} ${p.y})" class="ov-light-dot${on ? ' drag' : ''}${h.side < 0 ? ' side2' : ''}"/>`;
      if (on && dragInfo) s += label(p, dragInfo);
    }
    return s;
  });
  const pick = (e: PEvt) => { let best: WH | null = null, bd = 10; for (const h of widthHandles()) { const p = sp(h); const d = Math.hypot(p.x - e.sx, p.y - e.sy); if (d < bd) { bd = d; best = h; } } return best as WH | null; };
  const pickNode = (e: PEvt) => { let best: NH | null = null, bd = 8; for (const n of nodeHandles()) { const p = sp(n); const d = Math.hypot(p.x - e.sx, p.y - e.sy); if (d < bd) { bd = d; best = n; } } return best as NH | null; };
  preRight.push(e => { const h = pick(e); if (!h) return false; pointMenu(h, e); return true; });
  preDown.push(e => {
    const hs = widthHandles(); if (!hs.length) return false;
    const it = hs[0].it, m = bodyMod(it)!, W = store.worldMatrix(it.id), Wi = inv(W), ps = spines(it);
    const best = pick(e);
    if (best && e.alt) { // Alt+click a handle: remove that width point
      const prof = parseProfile(profOf(m, best.k, best.side));
      if (prof.length > 2) { prof.splice(best.i, 1); setProf(m, best.k, best.side, profileStr(prof)); store.commit('Remove width point'); requestOverlay(); }
      return true;
    }
    if (!best) {
      const nd = pickNode(e);
      if (nd) {
        const s = itemSub(it)[nd.si];
        if (e.alt) { // Alt+click a spine point: remove it
          if (s.pts.length > 2) { it.sub = itemSub(it).map((q, i) => (i === nd.si ? { ...q, pts: q.pts.filter((_, j) => j !== nd.j) } : q)); delete it.shape; store.commit('Remove spine point'); requestOverlay(); }
          return true;
        }
        // drag a spine point: the body follows
        ndrag = nd; it.sub = JSON.parse(JSON.stringify(itemSub(it))); delete it.shape;
        const start = ap(Wi, e.x, e.y), q0 = { ...it.sub[nd.si].pts[nd.j] };
        const mv = (ev: PointerEvent) => {
          const wp = store.screenToWorld(stageLocal(ev.clientX, ev.clientY)), l = ap(Wi, wp.x, wp.y);
          const q = it.sub[nd.si].pts[nd.j]; q.x = q0.x + l.x - start.x; q.y = q0.y + l.y - start.y;
          store.live([it.id]); requestOverlay();
        };
        const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); ndrag = null; store.commit('Move spine point'); requestOverlay(); };
        window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
        return true;
      }
      // Alt+click on the body adds a width point on the nearest centreline
      if (!e.alt) return false;
      const l = ap(Wi, e.x, e.y); let bk = -1, bl: paper.CurveLocation | null = null, bdist = Infinity;
      ps.forEach((path, k) => { const loc = path.getNearestLocation(new paper.Point(l.x, l.y)); if (loc && loc.point.getDistance(new paper.Point(l.x, l.y)) < bdist) { bdist = loc.point.getDistance(new paper.Point(l.x, l.y)); bk = k; bl = loc; } });
      if (bk < 0 || !bl) return false;
      const t = (bl as paper.CurveLocation).offset / ps[bk].length;
      for (const side of [1, -1] as const) {
        const str = profOf(m, bk, side); if (side < 0 && !str) continue;
        const prof = parseProfile(str); prof.push({ t, w: profileAt(prof, t) }); setProf(m, bk, side, profileStr(prof));
      }
      store.commit('Add width point'); requestOverlay();
      return true;
    }
    // Shift: this side only (the sides get their own profiles if they didn't have them yet)
    const side = best.side;
    if (e.shift && !profOf(m, best.k, -1)) setProf(m, best.k, -1, profOf(m, best.k, 1));
    wdrag = { ...best };
    const { k, i: idx } = wdrag, path = ps[k], widthOnly = e.ctrl;
    const prof = parseProfile(profOf(m, k, side)), isEnd = idx === 0 || idx === prof.length - 1, w = widthOf(m, k), sc = scaleOf(W);
    const mv = (ev: PointerEvent) => {
      const wp = store.screenToWorld(stageLocal(ev.clientX, ev.clientY)), l = ap(Wi, wp.x, wp.y);
      const loc = path.getNearestLocation(new paper.Point(l.x, l.y)); if (!loc) return;
      const q = prof[idx];
      // the first and last points stay at the ends; others slide along the spine (not past their neighbours)
      if (!isEnd && !widthOnly) q.t = Math.max(prof[idx - 1].t + 0.01, Math.min(prof[idx + 1].t - 0.01, loc.offset / path.length));
      const c = path.getPointAt(q.t * path.length)!, nm = path.getNormalAt(q.t * path.length)!;
      // width from the distance across the spine (on this handle's side; the far side means zero)
      const across = ((l.x - c.x) * nm.x + (l.y - c.y) * nm.y) * side;
      q.w = Math.max(0, (2 * Math.max(0, across)) / (w || 1));
      setProf(m, k, side, profileStr(prof));
      dragInfo = profOf(m, k, -1) ? `${Math.round((q.w * w * sc) / 2)} px from the spine · ${Math.round(q.t * 100)}%` : `${Math.round(q.w * w * sc)} px wide · ${Math.round(q.t * 100)}%`;
      store.live([it.id]); requestOverlay();
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); wdrag = null; dragInfo = ''; store.commit('Body width'); store.emit('selection'); requestOverlay(); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    return true;
  });
}

/** Right-click on a width point: its curve, exact width, pinching, evening out, sides, and the part's ends. */
function pointMenu(h: WH, e: PEvt) {
  const it = h.it, m = bodyMod(it)!, k = h.k, side = h.side;
  const prof = parseProfile(profOf(m, k, side)), q = prof[h.i], last = h.i === prof.length - 1, sc = scaleOf(store.worldMatrix(it.id));
  const twoSides = !!profOf(m, k, -1);
  const save = (label: string) => { setProf(m, k, side, profileStr(prof)); store.commit(label); requestOverlay(); };
  const curve = (v: string, l: string): MenuItem => ({ label: l, checked: (q.e || 's') === v, disabled: last, run: () => { if (v === 's') delete q.e; else q.e = v; save('Width curve'); } });
  const endItem = (v: string, l: string): MenuItem => ({ label: l, checked: endsOf(m, k) === v, run: () => { editPart(m, k, o => (o.ends = v)); store.commit('Body ends'); } });
  const items: MenuItem[] = [
    { label: 'Curve to the next point', sub: [curve('s', 'Smooth'), curve('l', 'Straight'), curve('r', 'Round (bulging out)'), curve('h', 'Hollow (curving in)')] },
    { label: 'Set width…', run: () => { void import('../ui/dialogs').then(d => d.promptDialog('Width here (px)', String(Math.round(q.w * widthOf(m, k) * sc * (twoSides ? 0.5 : 1))), v => { const n = parseFloat(v); if (!isFinite(n)) return; q.w = Math.max(0, n / (widthOf(m, k) * sc * (twoSides ? 0.5 : 1))); save('Body width'); })); } },
    { label: 'Pinch to a point', run: () => { q.w = 0; save('Pinch'); } },
    { label: 'Even out with its neighbours', disabled: h.i === 0 || last, run: () => { q.w = (prof[h.i - 1].w + prof[h.i + 1].w) / 2; save('Even out width'); } },
    { label: 'Add a point before', disabled: h.i === 0, run: () => { const t = (prof[h.i - 1].t + q.t) / 2; prof.push({ t, w: profileAt(prof, t) }); save('Add width point'); } },
    { label: 'Add a point after', disabled: last, run: () => { const t = (prof[h.i + 1].t + q.t) / 2; prof.push({ t, w: profileAt(prof, t) }); save('Add width point'); } },
    { label: 'Remove point', disabled: prof.length <= 2, run: () => { prof.splice(h.i, 1); save('Remove width point'); } },
    { sep: true },
    twoSides
      ? { label: 'Copy this side to the other', run: () => { setProf(m, k, side > 0 ? -1 : 1, profOf(m, k, side)); store.commit('Copy side'); requestOverlay(); } }
      : { label: 'Shape each side separately', run: () => { setProf(m, k, -1, profOf(m, k, 1)); store.commit('Separate sides'); requestOverlay(); } },
    ...(twoSides ? [{ label: 'Make both sides the same', run: () => { if (side < 0) setProf(m, k, 1, profOf(m, k, -1)); setProf(m, k, -1, ''); store.commit('Same sides'); requestOverlay(); } }] : []),
    { label: 'Flip the width profile end to end', run: () => { const L = parseProfile(profOf(m, k, 1)), R = twoSides ? parseProfile(profOf(m, k, -1)) : null; setProf(m, k, 1, profileStr(reverseProf(R || L))); if (R) setProf(m, k, -1, profileStr(reverseProf(L))); store.commit('Flip profile'); requestOverlay(); } },
    { label: 'Ends of this part', sub: [endItem('round', 'Round'), endItem('pointed', 'Pointed'), endItem('flat', 'Flat')] },
    { label: 'Width of this part…', run: () => { void import('../ui/dialogs').then(d => d.promptDialog('Part width (px, at its widest)', String(Math.round(widthOf(m, k) * sc)), v => { const n = parseFloat(v); if (!isFinite(n) || n <= 0) return; editPart(m, k, o => (o.w = n / sc)); store.commit('Part width'); requestOverlay(); })); } },
  ];
  const r = (e.e as MouseEvent);
  menu({ x: r.clientX, y: r.clientY }, items);
}
void lastPointer;
