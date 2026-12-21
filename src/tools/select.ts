import { outlinesOf, touching } from '../hit';
import { registerTool, PEvt, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { hitTest, requestOverlay, lastPointer } from '../canvas';
import { TransformPreview, rectScreen, setCursor, label, fmt, duplicateInPlace, sp, traditional, angleStep } from './helpers';
import { Rect, Pt, translate, scaleM, rotateM, ptsBounds, rectsIntersect, rectCorners, mul, inv, inPoly, lassoD, paper, toPaper, itemSub, transformSub, ap } from '../geom';
import { clipBaseId, clipRun } from '../ops';
import type { Mat, PathItem, SubPath, Item, TextItem } from '../model';
import { snapRect, snapPoint, guidesSvg, clearGuides } from '../snap';
import { editText } from './text';
import { editSymbol } from '../ui/symbols';

type Mode =
  | { k: 'move'; start: Pt; live: TransformPreview; b0: Rect; dup: boolean; orig: string[]; go: boolean }
  | { k: 'scale'; h: string; start: Pt; live: TransformPreview; b0: Rect }
  | { k: 'rotate'; start: Pt; live: TransformPreview; b0: Rect; c: Pt; ang: number; base: number; angles: number[] }
  | { k: 'marquee'; start: Pt; cur: Pt; add: boolean; lasso?: Pt[] }
  | { k: 'radius'; id: string; corner: number; all: boolean }
  | { k: 'skew'; h: string; start: Pt; live: TransformPreview; b0: Rect }
  | { k: 'pivot' }
  | { k: 'starIn'; id: string }
  | { k: 'textPath'; id: string }
  | { k: 'distort'; h: string; b0: Rect; q: Pt[]; items: { id: string; orig: string; sub: SubPath[]; P: Mat; sw: number }[]; moved: boolean }
  | null;

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
function handlePos(b: Rect, h: string): Pt {
  const x = h.includes('w') ? b.x : h.includes('e') ? b.x + b.w : b.x + b.w / 2;
  const y = h.includes('n') ? b.y : h.includes('s') ? b.y + b.h : b.y + b.h / 2;
  return { x, y };
}
const opposite = (h: string) => h.replace(/[nsew]/g, c => ({ n: 's', s: 'n', e: 'w', w: 'e' }[c]!));
const cursorFor = (h: string) => ({ n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize', nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize' }[h] || 'default');

let mode: Mode = null;
let hover: string | null = null;
const scopeIds = () => new Set(store.scopeContainer().filter(i => i.visible && !i.locked).map(i => i.id));
/** Screen-space SVG path of an object's outline (capped so huge drawings stay cheap to highlight). */
function outlineD(id: string): string {
  const polys = outlinesOf(id);
  let n = 0, d = '';
  for (const o of polys) {
    if (n > 6000) return '';
    const q = o.pts; if (!q.length) continue; n += q.length;
    d += 'M' + q.map(p => { const v = sp(p); return `${v.x.toFixed(1)} ${v.y.toFixed(1)}`; }).join('L') + (o.closed ? 'Z' : '');
  }
  return d;
}
let info = '';

function hitHandle(e: PEvt): { k: 'scale'; h: string } | { k: 'rotate' } | null {
  if (!store.selection.length) return null;
  const b = store.selectionBounds(); if (!b) return null;
  const r = rectScreen(b);
  const top = { x: r.x + r.w / 2, y: r.y - 24 };
  if (Math.hypot(e.sx - top.x, e.sy - top.y) < 9) return { k: 'rotate' };
  // on a small selection the handles would cover the whole object: there, a press inside the box moves it
  const small = r.w < 28 || r.h < 28;
  const inside = e.sx > r.x + 1 && e.sx < r.x + r.w - 1 && e.sy > r.y + 1 && e.sy < r.y + r.h - 1;
  for (const h of HANDLES) {
    const p = sp(handlePos(b, h));
    if (small && inside && hitTest(e.sx, e.sy, { near: true })) break;
    if (Math.abs(e.sx - p.x) < 7 && Math.abs(e.sy - p.y) < 7) {
      if ((h === 'n' || h === 's') && r.w < 22) continue;
      if ((h === 'e' || h === 'w') && r.h < 22) continue;
      return { k: 'scale', h };
    }
  }
  // rotation zones just outside the corners
  for (const h of ['nw', 'ne', 'se', 'sw']) {
    const p = sp(handlePos(b, h));
    const d = Math.hypot(e.sx - p.x, e.sy - p.y);
    const outside = e.sx < r.x || e.sx > r.x + r.w || e.sy < r.y || e.sy > r.y + r.h;
    if (d < 22 && d > 7 && outside) return { k: 'rotate' };
  }
  return null;
}

/**
 * Clipped items (shading, pattern layers) sit on top of their shape. A first click selects the shape itself;
 * clicking again on the already-selected shape drills into the clipped item under the cursor.
 */
function pickTarget(id: string | null, deep = false): string | null {
  if (!id) return id;
  const base = clipBaseId(id);
  if (!base || base === id) return id;
  // a plain click always picks the shape; Ctrl+click reaches its pattern layer / shading
  return deep || store.selection.includes(id) ? id : base;
}
/** Ctrl+click: the topmost pattern layer / shading piece of this shape under the pointer (by geometry). */
function clipLayerAt(id: string, e: PEvt): string | null {
  const base = clipBaseId(id) || id;
  const f = store.find(base); if (!f) return null;
  const run = clipRun(f.parent, f.index);
  const pt = new paper.Point(e.x, e.y);
  for (let i = run.length - 1; i >= 0; i--) {
    const c = run[i];
    if (c.type !== 'path' || !c.visible || c.locked) continue;
    if (toPaper(itemSub(c), store.worldMatrix(c.id), c.rule).contains(pt)) return c.id;
  }
  return null;
}

// ---------- rotation pivot (drag the small crosshair; resets when the selection changes) ----------
let pivot: Pt | null = null, pivotKey = '';
function currentPivot(b: Rect): Pt {
  if (pivot && pivotKey === store.selection.join()) return pivot;
  return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
}
function hitPivot(e: PEvt): boolean {
  if (!store.selection.length || !e.ctrl) return false; // Ctrl+drag: plain drags near the centre still move the object
  const b = store.selectionBounds(); if (!b || Math.min(b.w, b.h) * store.view.zoom < 30) return false;
  const p = sp(currentPivot(b));
  return Math.hypot(p.x - e.sx, p.y - e.sy) < 6;
}

// ---------- live corner radius for rectangles (drag the dots inside the corners) ----------
function radiusTarget(): PathItem | null {
  if (store.selection.length !== 1) return null;
  const it = store.get(store.selection[0]);
  return it && it.type === 'path' && it.shape?.k === 'rect' && !it.locked ? it : null;
}
/** Screen positions of the four corner-radius dots of a rectangle. */
function radiusDots(it: PathItem): Pt[] {
  const sh = it.shape as Extract<NonNullable<PathItem['shape']>, { k: 'rect' }>;
  const W = store.worldMatrix(it.id), z = store.view.zoom;
  const sx = Math.hypot(W[0], W[1]) * z || 1, sy = Math.hypot(W[2], W[3]) * z || 1;
  const corners: [number, number, number, number][] = [[0, 0, 1, 1], [sh.w, 0, -1, 1], [sh.w, sh.h, -1, -1], [0, sh.h, 1, -1]];
  return corners.map(([x, y, dx, dy], i) => {
    const r = sh.r[i] || 0;
    // the dot sits on the corner's diagonal, at the radius (or a little inside when square)
    const ox = Math.max(r, 14 / sx), oy = Math.max(r, 14 / sy);
    const lx = Math.min(sh.w / 2, ox), ly = Math.min(sh.h / 2, oy);
    return sp({ x: W[0] * (x + dx * lx) + W[2] * (y + dy * ly) + W[4], y: W[1] * (x + dx * lx) + W[3] * (y + dy * ly) + W[5] });
  });
}
function hitRadius(e: PEvt): number {
  const it = radiusTarget(); if (!it) return -1;
  const b = store.bounds(it.id); if (!b || Math.min(b.w, b.h) * store.view.zoom < 40) return -1;
  return radiusDots(it).findIndex(p => Math.hypot(p.x - e.sx, p.y - e.sy) < 6);
}
// ---------- star inner radius (drag the diamond on the first inner corner) ----------
function starTarget(): PathItem | null {
  if (store.selection.length !== 1) return null;
  const it = store.get(store.selection[0]);
  return it && it.type === 'path' && it.shape?.k === 'star' && !it.locked ? it : null;
}
/** Screen position of a star's inner-radius handle (the first inner corner). */
function starDot(it: PathItem): Pt {
  const sh = it.shape as Extract<NonNullable<PathItem['shape']>, { k: 'star' }>;
  const a = -Math.PI / 2 + Math.PI / Math.max(3, Math.round(sh.n)), W = store.worldMatrix(it.id);
  const x = sh.ir * Math.cos(a), y = sh.ir * Math.sin(a);
  return sp({ x: W[0] * x + W[2] * y + W[4], y: W[1] * x + W[3] * y + W[5] });
}
// ---------- text on a path: drag the start marker along the path ----------
function textPathTarget(): { t: TextItem; path: paper.Path } | null {
  if (store.selection.length !== 1) return null;
  const t = store.get(store.selection[0]) as TextItem | null;
  if (!t || t.type !== 'text' || !t.onPath || t.align !== 'start' || t.locked) return null;
  const p = store.get(t.onPath) as PathItem | null; if (!p || p.type !== 'path') return null;
  const g = toPaper(itemSub(p), store.worldMatrix(p.id)) as any;
  const path = (g.children ? g.children[0] : g) as paper.Path;
  return path && path.length ? { t, path } : null;
}
function textPathDot(tp: { t: TextItem; path: paper.Path }): Pt | null {
  const q = tp.path.getPointAt(Math.min(tp.path.length, (tp.t.pathStart || 0) * tp.path.length));
  return q ? sp({ x: q.x, y: q.y }) : null;
}
function hitTextPath(e: PEvt): boolean {
  const tp = textPathTarget(); if (!tp) return false;
  const q = textPathDot(tp); return !!q && Math.hypot(q.x - e.sx, q.y - e.sy) < 7;
}
function hitStar(e: PEvt): boolean {
  const it = starTarget(); if (!it) return false;
  const q = starDot(it); return Math.hypot(q.x - e.sx, q.y - e.sy) < 6;
}
export const selectTool: Tool = {
  id: 'select', label: 'Select', key: 'v', icon: I.select,
  get hint() { return 'Click to select · Shift adds · Alt+drag duplicates · ' + (traditional() ? 'Corners keep proportions (Shift: free, Alt: from center)' : 'Drag corners to scale (Shift: keep ratio, Alt: from center)') + ' · Ctrl+drag a side handle to skew, a corner to distort · Ctrl+drag the centre crosshair to move the rotation pivot · Double-click to enter groups'; },
  cursor: 'default',
  down(e) {
    const rc = hitRadius(e);
    if (rc >= 0) { mode = { k: 'radius', id: store.selection[0], corner: rc, all: !e.alt }; return; }
    if (hitStar(e)) { mode = { k: 'starIn', id: store.selection[0] }; return; }
    if (hitTextPath(e)) { mode = { k: 'textPath', id: store.selection[0] }; return; }
    if (hitPivot(e)) { mode = { k: 'pivot' }; return; }
    const hh = hitHandle(e);
    const b0 = store.selectionBounds();
    if (hh && b0) {
      const live = new TransformPreview(store.selection);
      // Ctrl+drag a side handle skews; Ctrl+drag a corner distorts freely (the box becomes any four-sided shape)
      if (hh.k === 'scale' && e.ctrl && hh.h.length === 1) mode = { k: 'skew', h: hh.h, start: e, live, b0 };
      else if (hh.k === 'scale' && e.ctrl && hh.h.length === 2) { live.reset(); mode = startDistort(hh.h, b0); }
      else if (hh.k === 'scale') mode = { k: 'scale', h: hh.h, start: e, live, b0 };
      else { const c = currentPivot(b0); mode = { k: 'rotate', start: e, live, b0, c, ang: 0, ...rotateSnaps() }; }
      return;
    }
    let id = pickTarget(hitTest(e.sx, e.sy, { near: true }), e.ctrl);
    if (e.ctrl && id) id = clipLayerAt(id, e) || id;
    if (id) {
      if (e.shift) { store.toggle(id); if (!store.selection.includes(id)) { mode = null; return; } }
      else if (!store.selection.includes(id)) store.select([id]);
      let ids = store.selection;
      const orig = ids.slice();
      const dup = e.alt;
      const b = store.selectionBounds()!;
      if (dup) { ids = duplicateInPlace(ids); store.selection = ids; store.live(); }
      mode = { k: 'move', start: e, live: new TransformPreview(ids), b0: b, dup, orig, go: false };
      return;
    }
    if (!e.shift) store.deselect();
    mode = { k: 'marquee', start: e, cur: e, add: e.shift, lasso: e.alt || store.opts.lassoSelect ? [{ x: e.x, y: e.y }] : undefined };
  },
  move(e) {
    if (!mode) return;
    if (mode.k === 'marquee') { mode.cur = e; mode.lasso?.push({ x: e.x, y: e.y }); return; }
    if (mode.k === 'pivot') {
      const p = e.ctrl ? { x: e.x, y: e.y } : snapPoint(e, [], false);
      // snaps to the box's corners, edges and centre
      const b = store.selectionBounds();
      let q: Pt = p;
      if (b && !e.ctrl) { const cands = HANDLES.map(h => handlePos(b, h)).concat([{ x: b.x + b.w / 2, y: b.y + b.h / 2 }]); const near = cands.find(c => Math.hypot(c.x - p.x, c.y - p.y) * store.view.zoom < 8); if (near) q = near; }
      pivot = q; pivotKey = store.selection.join(); info = 'Rotation pivot';
      requestOverlay(); return;
    }
    if (mode.k === 'distort') { moveDistort(mode, e.shift ? snapPoint(e, [], false) : { x: e.x, y: e.y }); info = 'Free distort'; requestOverlay(); return; }
    if (mode.k === 'skew') {
      const b = mode.b0, h = mode.h;
      const anchor = handlePos(b, opposite(h)), hp = handlePos(b, h);
      let W: Mat;
      if (h === 'n' || h === 's') { const kx = (e.x - mode.start.x) / ((hp.y - anchor.y) || 1); W = [1, 0, kx, 1, -kx * anchor.y, 0]; info = `Skew ${fmt(Math.atan(kx) * 180 / Math.PI)}°`; }
      else { const ky = (e.y - mode.start.y) / ((hp.x - anchor.x) || 1); W = [1, ky, 0, 1, 0, -ky * anchor.x]; info = `Skew ${fmt(Math.atan(ky) * 180 / Math.PI)}°`; }
      mode.live.apply(W); requestOverlay(); return;
    }
    if (mode.k === 'textPath') {
      const tp = textPathTarget(); if (!tp) return;
      const loc = tp.path.getNearestLocation(new paper.Point(e.x, e.y));
      if (loc) { tp.t.pathStart = Math.max(0, Math.min(0.999, loc.offset / tp.path.length)); info = `${Math.round(tp.t.pathStart * 100)}% along`; store.live([tp.t.id]); requestOverlay(); }
      return;
    }
    if (mode.k === 'starIn') {
      const it = store.get(mode.id) as PathItem | null; if (!it || it.shape?.k !== 'star') return;
      const l = ap(inv(store.worldMatrix(it.id)), e.x, e.y);
      it.shape.ir = Math.max(0.5, Math.min(it.shape.r * 1.5, Math.hypot(l.x, l.y)));
      info = `Inner ${Math.round((it.shape.ir / it.shape.r) * 100)}%`;
      store.live([it.id]); requestOverlay(); return;
    }
    if (mode.k === 'radius') {
      const it = store.get(mode.id) as PathItem | null; if (!it || it.shape?.k !== 'rect') return;
      const sh = it.shape, W = store.worldMatrix(it.id), Wi = inv(W);
      const l = { x: Wi[0] * e.x + Wi[2] * e.y + Wi[4], y: Wi[1] * e.x + Wi[3] * e.y + Wi[5] };
      const cx = mode.corner === 1 || mode.corner === 2 ? sh.w : 0, cy = mode.corner >= 2 ? sh.h : 0;
      let r = (Math.abs(l.x - cx) + Math.abs(l.y - cy)) / 2;
      r = Math.max(0, Math.min(Math.min(sh.w, sh.h) / 2, r));
      if (e.shift) r = Math.round(r);
      if (mode.all) sh.r = [r, r, r, r]; else sh.r[mode.corner] = r;
      info = `Radius ${fmt(r)}`;
      store.live([it.id]);
      return;
    }
    if (mode.k === 'move') {
      // a few pixels of jitter while clicking doesn't move anything
      if (!mode.go) { const s0 = sp(mode.start); if (Math.hypot(e.sx - s0.x, e.sy - s0.y) < 3) return; mode.go = true; }
      let dx = e.x - mode.start.x, dy = e.y - mode.start.y;
      if (e.shift) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      const b = mode.b0;
      const sn = snapRect({ x: b.x + dx, y: b.y + dy, w: b.w, h: b.h }, store.selection, e.ctrl);
      dx += sn.dx; dy += sn.dy;
      mode.live.apply(translate(dx, dy));
      info = `Δ ${fmt(dx)}, ${fmt(dy)}`;
    } else if (mode.k === 'scale') {
      const b = mode.b0, h = mode.h;
      const anchor = e.alt ? { x: b.x + b.w / 2, y: b.y + b.h / 2 } : handlePos(b, opposite(h));
      const hp = handlePos(b, h);
      const p = snapPoint(e, store.selection, e.ctrl);
      let sx = h.includes('e') || h.includes('w') ? (p.x - anchor.x) / ((hp.x - anchor.x) || 1) : 1;
      let sy = h.includes('n') || h.includes('s') ? (p.y - anchor.y) / ((hp.y - anchor.y) || 1) : 1;
      const corner = h.length === 2;
      // corners keep proportions with traditional controls (Shift frees them), the other way round otherwise
      const uniform = corner && traditional() ? !e.shift : e.shift;
      if (uniform) {
        const m = corner ? (Math.abs(sx) > Math.abs(sy) ? sx : sy) : (h === 'n' || h === 's' ? sy : sx);
        sx = Math.sign(sx || 1) * Math.abs(m); sy = Math.sign(sy || 1) * Math.abs(m);
        if (!corner) { if (h === 'n' || h === 's') sx = Math.abs(m); else sy = Math.abs(m); }
      }
      if (Math.abs(sx) < 1e-3) sx = 1e-3; if (Math.abs(sy) < 1e-3) sy = 1e-3;
      mode.live.apply(scaleM(sx, sy, anchor.x, anchor.y));
      info = `${fmt(Math.abs(b.w * sx))} × ${fmt(Math.abs(b.h * sy))}`;
    } else if (mode.k === 'rotate') {
      const c = mode.c;
      let a = Math.atan2(e.y - c.y, e.x - c.x) - Math.atan2(mode.start.y - c.y, mode.start.x - c.x);
      if (e.shift) { const st = angleStep(); a = Math.round(a / st) * st; }
      else if (!e.ctrl) {
        // the object's final angle snaps to square, and to the angle of any other object (within 2°)
        const fin = mode.base + a, thr = (2 * Math.PI) / 180;
        for (const t of mode.angles) { let d = t - fin; d = Math.atan2(Math.sin(d), Math.cos(d)); if (Math.abs(d) < thr) { a += d; break; } }
      }
      mode.ang = a;
      mode.live.apply(rotateM(a, c.x, c.y));
      let deg = Math.round((a * 180) / Math.PI); if (deg > 180) deg -= 360; if (deg < -180) deg += 360;
      info = `${deg}°`;
    }
    requestOverlay();
  },
  up(e) {
    if (!mode) return;
    const m = mode; mode = null; info = '';
    clearGuides();
    if (m.k === 'radius') { store.commit('Corner radius'); return; }
    if (m.k === 'starIn') { store.commit('Star inner radius'); return; }
    if (m.k === 'textPath') { store.commit('Move text along path'); return; }
    if (m.k === 'pivot') { requestOverlay(); return; }
    if (m.k === 'distort') { if (m.moved) store.commit('Free distort'); else restoreDistort(m); store.emit('selection'); return; }
    if (m.k === 'skew') { if (m.live.moved()) m.live.commit('Skew'); else m.live.reset(); store.emit('selection'); return; }
    if (m.k === 'marquee') {
      const r = ptsBounds(m.lasso && m.lasso.length > 2 ? m.lasso : [m.start, m.cur]);
      if (r.w * store.view.zoom < 3 && r.h * store.view.zoom < 3) { if (!m.add && store.scope) { store.scope = null; store.emit('selection'); } return; }
      if (m.lasso && m.lasso.length > 2) {
        // lasso: pick objects whose centre (or any corner) falls inside the drawn loop
        // lasso: objects whose drawn shape the loop touches
        store.select(touching(m.lasso, scopeIds()), m.add);
        return;
      }
      // marquee: objects whose drawn shape the rectangle touches (not just their bounding boxes)
      store.select(touching(rectCorners(r), scopeIds()), m.add);
      return;
    }
    if (m.k === 'move') {
      if (!m.go && m.dup) { m.live.reset(); undoDup(m); return; } // Alt+click without a drag: no hidden copy
      if (!m.go) {
        m.live.reset();
        // plain click on an already-selected item inside a multi selection selects just it
        const id = hitTest(e.sx, e.sy, { near: true });
        if (id && !e.shift && store.selection.length > 1) store.select([id]);
        return;
      }
      if (m.dup) store.lastDup = m.live.W;
      m.live.commit(m.dup ? 'Duplicate' : 'Move');
    } else if (m.k === 'scale' || m.k === 'rotate') { if (m.live.moved()) m.live.commit(m.k === 'scale' ? 'Scale' : 'Rotate'); else m.live.reset(); }
    store.emit('selection');
  },
  hover(e) {
    if (hitRadius(e) >= 0 || hitStar(e) || hitTextPath(e)) { setCursor(selectTool, 'pointer'); return; }
    if (hitPivot(e)) { setCursor(selectTool, 'move'); return; }
    const hh = hitHandle(e);
    if (hh) { setCursor(selectTool, hh.k === 'rotate' ? 'grab' : cursorFor(hh.h)); hover = null; return; }
    const id = hitTest(e.sx, e.sy, { near: true });
    setCursor(selectTool, id ? 'move' : 'default');
    if (id !== hover) { hover = id; requestOverlay(); }
  },
  dblclick(e) {
    const id = hitTest(e.sx, e.sy, { near: true });
    if (!id) { if (store.scope) { store.scope = null; store.deselect(); store.emit('selection'); } return; }
    const it = store.get(id)!;
    if (it.type === 'group') {
      store.scope = id;
      const inner = hitTest(e.sx, e.sy, { near: true });
      store.select(inner ? [inner] : []);
    } else if (it.type === 'text') editText(it.id);
    else if (it.type === 'symbol') editSymbol(it.id);
    else if (it.type === 'path') { store.select([id]); store.setTool('direct'); }
  },
  keydown(e) {
    if (e.key === 'Escape' && mode?.k === 'distort') { restoreDistort(mode); mode = null; requestOverlay(); return true; }
    if (e.key === 'Escape' && mode && mode.k !== 'marquee' && mode.k !== 'radius' && mode.k !== 'pivot' && mode.k !== 'distort' && mode.k !== 'starIn' && mode.k !== 'textPath') { mode.live.reset(); const m = mode; mode = null; info = ''; clearGuides(); if (m.k === 'move' && m.dup) undoDup(m); else requestOverlay(); return true; }
    if (e.key === 'Escape' && store.scope) { const g = store.scope; store.scope = null; store.select([g]); return true; }
    return false;
  },
  cancel() { mode = null; },
  overlay() {
    let s = '';
    if (store.scope) {
      const b = store.bounds(store.scope);
      if (b) { const r = rectScreen(b); s += `<rect x="${r.x - 4}" y="${r.y - 4}" width="${r.w + 8}" height="${r.h + 8}" class="ov-scope"/>`; }
    }
    if (hover && !store.selection.includes(hover) && !mode) {
      // the object's real outline (falls back to its box when it has none, e.g. still rendering)
      const d = outlineD(hover);
      if (d) s += `<path d="${d}" class="ov-hover"/>`;
      else { const b = store.bounds(hover); if (b) { const r = rectScreen(b); s += `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" class="ov-hover"/>`; } }
    }
    if (mode?.k === 'distort') { const q = mode.q.map(sp); s += `<polygon points="${q.map(p => `${p.x},${p.y}`).join(' ')}" class="ov-sel"/>` + q.map(p => `<rect x="${p.x - 4.5}" y="${p.y - 4.5}" width="9" height="9" rx="2" class="ov-handle"/>`).join(''); }
    else s += selectionOverlay(mode?.k === 'rotate' ? mode : null, true, mode && 'live' in mode ? mode.live.W : undefined);
    // rotation pivot crosshair
    if (store.selection.length && (!mode || mode.k === 'pivot' || mode.k === 'rotate')) {
      const b = store.selectionBounds();
      if (b && Math.min(b.w, b.h) * store.view.zoom >= 30) { const q = sp(mode?.k === 'rotate' ? mode.c : currentPivot(b)); s += `<g class="ov-pivot"><circle cx="${q.x}" cy="${q.y}" r="4"/><path d="M${q.x - 8} ${q.y}h16M${q.x} ${q.y - 8}v16"/></g>`; }
    }
    const tpt = !mode || mode.k === 'textPath' ? textPathTarget() : null;
    if (tpt) { const q = textPathDot(tpt); if (q) s += `<path d="M${q.x} ${q.y - 9}v18" class="ov-sel" style="stroke-width:2"/><circle cx="${q.x}" cy="${q.y}" r="4.5" class="ov-radius"/>`; }
    const st = !mode || mode.k === 'starIn' ? starTarget() : null;
    if (st) { const b = store.bounds(st.id); if (b && Math.min(b.w, b.h) * store.view.zoom >= 30) { const q = starDot(st); s += `<rect x="${q.x - 4}" y="${q.y - 4}" width="8" height="8" transform="rotate(45 ${q.x} ${q.y})" class="ov-radius"/>`; } }
    const rt = !mode || mode.k === 'radius' ? radiusTarget() : null;
    if (rt) { const b = store.bounds(rt.id); if (b && Math.min(b.w, b.h) * store.view.zoom >= 40) radiusDots(rt).forEach(p => { s += `<circle cx="${p.x}" cy="${p.y}" r="4" class="ov-radius"/>`; }); }
    if (mode?.k === 'marquee' && mode.lasso) s += `<path d="${lassoD(mode.lasso, sp)}" class="ov-marquee"/>`;
    else if (mode?.k === 'marquee') {
      const r = rectScreen(ptsBounds([mode.start, mode.cur]));
      s += `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" class="ov-marquee"/>`;
    }
    s += guidesSvg();
    if (info && lastPointer) s += label(lastPointer.sx, lastPointer.sy + 22, info);
    return s;
  },
};

export function selectionOverlay(rot: { b0: Rect; c: Pt; ang: number } | null = null, handles = true, W?: Mat): string {
  const bnd = (r: Rect | null) => r && W ? ptsBounds(rectCorners(r, W)) : r;
  if (!store.selection.length) return '';
  let s = '';
  if (store.selection.length > 1) for (const id of store.selection) {
    const b = bnd(store.bounds(id)); if (!b) continue;
    const r = rectScreen(b); s += `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" class="ov-sub"/>`;
  }
  if (rot) {
    const pts = rectCorners(rot.b0, rotateM(rot.ang, rot.c.x, rot.c.y)).map(sp);
    s += `<polygon points="${pts.map(p => `${p.x},${p.y}`).join(' ')}" class="ov-sel"/>`;
    return s;
  }
  const b = bnd(store.selectionBounds()); if (!b) return s;
  const r = rectScreen(b);
  s += `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" class="ov-sel"/>`;
  if (!handles) return s;
  const tx = r.x + r.w / 2;
  s += `<line x1="${tx}" y1="${r.y}" x2="${tx}" y2="${r.y - 18}" class="ov-sel"/><circle cx="${tx}" cy="${r.y - 24}" r="6" class="ov-rot"/>`;
  for (const h of HANDLES) {
    if ((h === 'n' || h === 's') && r.w < 22) continue;
    if ((h === 'e' || h === 'w') && r.h < 22) continue;
    const p = sp(handlePos(b, h));
    s += `<rect x="${p.x - 4.5}" y="${p.y - 4.5}" width="9" height="9" rx="2" class="ov-handle"/>`;
  }
  return s;
}
void mul;

/** Takes back the copies an Alt+drag made (cancelled, or a click that never became a drag). */
function undoDup(m: Extract<Mode, { k: 'move' }>) {
  for (const id of store.selection) {
    const f = store.find(id); if (!f) continue;
    f.parent.splice(f.index, 1 + clipRun(f.parent, f.index).length);
  }
  store.selection = m.orig.filter(id => store.get(id));
  store.live(); store.emit('selection'); requestOverlay();
}

/** The selection's current angle, and the angles rotation snaps to (square, and other objects' angles). */
function rotateSnaps(): { base: number; angles: number[] } {
  const first = store.get(store.selection[0]);
  const angOf = (m: Mat) => Math.atan2(m[1], m[0]);
  const base = first ? angOf(store.worldMatrix(first.id)) : 0;
  const angles = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
  const sel = new Set(store.selection);
  for (const it of store.layer.items) {
    if (sel.has(it.id) || !it.visible) continue;
    const a = angOf(it.m); if (Math.abs(a) > 1e-3 && !angles.some(x => Math.abs(x - a) < 1e-3)) angles.push(a);
    if (angles.length > 200) break;
  }
  return { base, angles };
}

// ---------- free distort (Ctrl+drag a corner) ----------
const CORNER_IDX: Record<string, number> = { nw: 0, ne: 1, se: 2, sw: 3 };
function startDistort(h: string, b0: Rect): Mode {
  const items: { id: string; orig: string; sub: SubPath[]; P: Mat; sw: number }[] = [];
  let skipped = 0;
  const visit = (it: Item) => {
    if (it.locked) return;
    if (it.type === 'group') { for (const c of it.children) visit(c); return; }
    if (it.type !== 'path') { skipped++; return; }
    const orig = JSON.stringify({ sub: it.sub, shape: it.shape, m: it.m });
    const W = store.worldMatrix(it.id);
    const P = store.parentMatrix(it.id);
    items.push({ id: it.id, orig, sub: transformSub(itemSub(it), W), P, sw: it.sw });
  };
  for (const id of store.selection) { const it = store.get(id); if (it) visit(it); }
  if (skipped) (window as any).tpToast?.(`Free distort bends shapes only: ${skipped} text / image object${skipped > 1 ? 's' : ''} left as ${skipped > 1 ? 'they are' : 'it is'} (Text → Convert to shapes first)`);
  const q = [{ x: b0.x, y: b0.y }, { x: b0.x + b0.w, y: b0.y }, { x: b0.x + b0.w, y: b0.y + b0.h }, { x: b0.x, y: b0.y + b0.h }];
  return { k: 'distort', h, b0, q, items, moved: false };
}
function moveDistort(m: Extract<Mode, { k: 'distort' }>, p: Pt) {
  m.q[CORNER_IDX[m.h]] = { x: p.x, y: p.y };
  const b = m.b0, [A, B, C, D] = m.q;
  const map = (x: number, y: number): Pt => {
    const u = (x - b.x) / (b.w || 1), v = (y - b.y) / (b.h || 1);
    const tx = A.x + (B.x - A.x) * u, ty = A.y + (B.y - A.y) * u, bx = D.x + (C.x - D.x) * u, by = D.y + (C.y - D.y) * u;
    return { x: tx + (bx - tx) * v, y: ty + (by - ty) * v };
  };
  // outlines grow or shrink with the shape's area
  const area = (P: Pt[]) => Math.abs(P.reduce((s, p, i) => { const q = P[(i + 1) % P.length]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;
  const kw = Math.sqrt(area(m.q) / Math.max(1e-9, b.w * b.h));
  for (const e of m.items) {
    const it = store.get(e.id) as PathItem | null; if (!it) continue;
    if (e.sw > 0 && isFinite(kw) && kw > 0) it.sw = e.sw * kw;
    const Pi = inv(e.P);
    const loc = (w: Pt): Pt => ({ x: Pi[0] * w.x + Pi[2] * w.y + Pi[4], y: Pi[1] * w.x + Pi[3] * w.y + Pi[5] });
    it.sub = e.sub.map(sb => ({ closed: sb.closed, pts: sb.pts.map(q => {
      const c = loc(map(q.x, q.y)), i = loc(map(q.x + q.ix, q.y + q.iy)), o = loc(map(q.x + q.ox, q.y + q.oy));
      return { ...q, x: c.x, y: c.y, ix: i.x - c.x, iy: i.y - c.y, ox: o.x - c.x, oy: o.y - c.y };
    }) }));
    delete it.shape; it.m = [1, 0, 0, 1, 0, 0];
  }
  m.moved = true;
  store.live(m.items.map(e => e.id));
}
function restoreDistort(m: Extract<Mode, { k: 'distort' }>) {
  for (const e of m.items) { const it = store.get(e.id) as PathItem | null; if (!it) continue; const o = JSON.parse(e.orig); it.sub = o.sub; it.m = o.m; it.sw = e.sw; if (o.shape) it.shape = o.shape; else delete it.shape; }
  store.live(m.items.map(e => e.id));
}
registerTool(selectTool);
