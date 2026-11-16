import { registerTool, PEvt, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { hitTest, requestOverlay, lastPointer } from '../canvas';
import { TransformPreview, rectScreen, setCursor, label, fmt, duplicateInPlace, sp } from './helpers';
import { Rect, Pt, translate, scaleM, rotateM, ptsBounds, rectsIntersect, rectCorners, mul, inPoly, lassoD } from '../geom';
import { clipBaseId } from '../ops';
import type { Mat } from '../model';
import { snapRect, snapPoint, guidesSvg, clearGuides } from '../snap';
import { editText } from './text';
import { editSymbol } from '../ui/symbols';

type Mode =
  | { k: 'move'; start: Pt; live: TransformPreview; b0: Rect; dup: boolean }
  | { k: 'scale'; h: string; start: Pt; live: TransformPreview; b0: Rect }
  | { k: 'rotate'; start: Pt; live: TransformPreview; b0: Rect; c: Pt; ang: number }
  | { k: 'marquee'; start: Pt; cur: Pt; add: boolean; lasso?: Pt[] }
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
let info = '';

function hitHandle(e: PEvt): { k: 'scale'; h: string } | { k: 'rotate' } | null {
  if (!store.selection.length) return null;
  const b = store.selectionBounds(); if (!b) return null;
  const r = rectScreen(b);
  const top = { x: r.x + r.w / 2, y: r.y - 24 };
  if (Math.hypot(e.sx - top.x, e.sy - top.y) < 9) return { k: 'rotate' };
  for (const h of HANDLES) {
    const p = sp(handlePos(b, h));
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
function pickTarget(id: string | null): string | null {
  if (!id) return id;
  const base = clipBaseId(id);
  if (!base || base === id) return id;
  return store.selection.includes(base) || store.selection.includes(id) ? id : base;
}
export const selectTool: Tool = {
  id: 'select', label: 'Select', key: 'v', icon: I.select,
  hint: 'Click to select · Shift adds · Alt+drag duplicates · Drag corners to scale (Shift: keep ratio, Alt: from center) · Double-click to enter groups',
  cursor: 'default',
  down(e) {
    const hh = hitHandle(e);
    const b0 = store.selectionBounds();
    if (hh && b0) {
      const live = new TransformPreview(store.selection);
      if (hh.k === 'scale') mode = { k: 'scale', h: hh.h, start: e, live, b0 };
      else { const c = { x: b0.x + b0.w / 2, y: b0.y + b0.h / 2 }; mode = { k: 'rotate', start: e, live, b0, c, ang: 0 }; }
      return;
    }
    const id = pickTarget(hitTest(e.sx, e.sy));
    if (id) {
      if (e.shift) { store.toggle(id); if (!store.selection.includes(id)) { mode = null; return; } }
      else if (!store.selection.includes(id)) store.select([id]);
      let ids = store.selection;
      const dup = e.alt;
      const b = store.selectionBounds()!;
      if (dup) { ids = duplicateInPlace(ids); store.selection = ids; store.live(); }
      mode = { k: 'move', start: e, live: new TransformPreview(ids), b0: b, dup };
      return;
    }
    if (!e.shift) store.deselect();
    mode = { k: 'marquee', start: e, cur: e, add: e.shift, lasso: e.alt || store.opts.lassoSelect ? [{ x: e.x, y: e.y }] : undefined };
  },
  move(e) {
    if (!mode) return;
    if (mode.k === 'marquee') { mode.cur = e; mode.lasso?.push({ x: e.x, y: e.y }); return; }
    if (mode.k === 'move') {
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
      if ((corner && e.shift) || (!corner && e.shift)) {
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
      if (e.shift) a = Math.round(a / (Math.PI / 12)) * (Math.PI / 12);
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
    if (m.k === 'marquee') {
      const r = ptsBounds(m.lasso && m.lasso.length > 2 ? m.lasso : [m.start, m.cur]);
      if (r.w * store.view.zoom < 3 && r.h * store.view.zoom < 3) { if (!m.add && store.scope) { store.scope = null; store.emit('selection'); } return; }
      if (m.lasso && m.lasso.length > 2) {
        // lasso: pick objects whose centre (or any corner) falls inside the drawn loop
        const poly = m.lasso;
        const hits = store.scopeContainer().filter(i => i.visible && !i.locked).filter(i => { const b = store.bounds(i.id); if (!b) return false; return [{ x: b.x + b.w / 2, y: b.y + b.h / 2 }, ...rectCorners(b)].some(p => inPoly(p, poly)); }).map(i => i.id);
        store.select(hits, m.add);
        return;
      }
      const ids = store.scopeContainer().filter(i => i.visible && !i.locked).filter(i => { const b = store.bounds(i.id); return b && rectsIntersect(b, r); }).map(i => i.id);
      store.select(ids, m.add);
      return;
    }
    const moved = Math.hypot(e.sx - (sp(m.start).x), e.sy - (sp(m.start).y)) > 1;
    if (m.k === 'move') {
      if (!moved && !m.dup) {
        m.live.reset();
        // plain click on an already-selected item inside a multi selection selects just it
        const id = hitTest(e.sx, e.sy);
        if (id && !e.shift && store.selection.length > 1) store.select([id]);
        return;
      }
      const dx = e.x - m.start.x, dy = e.y - m.start.y;
      void dx; void dy;
      if (m.dup) store.lastDup = m.live.W;
      m.live.commit(m.dup ? 'Duplicate' : 'Move');
    } else if (m.k === 'scale') m.live.commit('Scale');
    else if (m.k === 'rotate') m.live.commit('Rotate');
    store.emit('selection');
  },
  hover(e) {
    const hh = hitHandle(e);
    if (hh) { setCursor(selectTool, hh.k === 'rotate' ? 'grab' : cursorFor(hh.h)); hover = null; return; }
    const id = hitTest(e.sx, e.sy);
    setCursor(selectTool, id ? 'move' : 'default');
    if (id !== hover) { hover = id; requestOverlay(); }
  },
  dblclick(e) {
    const id = hitTest(e.sx, e.sy);
    if (!id) { if (store.scope) { store.scope = null; store.deselect(); store.emit('selection'); } return; }
    const it = store.get(id)!;
    if (it.type === 'group') {
      store.scope = id;
      const inner = hitTest(e.sx, e.sy);
      store.select(inner ? [inner] : []);
    } else if (it.type === 'text') editText(it.id);
    else if (it.type === 'symbol') editSymbol(it.id);
    else if (it.type === 'path') { store.select([id]); store.setTool('direct'); }
  },
  keydown(e) {
    if (e.key === 'Escape' && mode && mode.k !== 'marquee') { mode.live.reset(); const d = mode.k === 'move' && mode.dup; mode = null; if (d) store.commit('Duplicate'); else requestOverlay(); return true; }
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
      const b = store.bounds(hover);
      if (b) { const r = rectScreen(b); s += `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" class="ov-hover"/>`; }
    }
    s += selectionOverlay(mode?.k === 'rotate' ? mode : null, true, mode && mode.k !== 'marquee' ? mode.live.W : undefined);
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
registerTool(selectTool);
