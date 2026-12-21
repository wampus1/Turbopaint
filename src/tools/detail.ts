// Tools for refined, detailed artwork: Lasso Fill, Color Spot (soft freeform blending),
// perspective guides, and line-art region filling with gap closing (used by the Fill tool).
import { registerTool, Tool } from './tool';
import { camera, gridOrigin, gridSvg, presetPoints, nearestDir, VP_COLS } from '../perspective';
import { store } from '../store';
import { I } from '../ui/icons';
import { hitTest, requestOverlay, lastPointer, overlayExtras } from '../canvas';
import { sp, setCursor, label, backToSelect } from './helpers';
import { paper, toPaper, fromPaper, itemSub, inv, Pt, lassoD, transformSub, subToD, simplifyTo, translate, scaleM, mul } from '../geom';
import { PathItem, Item, newPath, NONE, Paint, Mat, IDENTITY } from '../model';
import { addShadePiece, clipBaseId, clipRun, toast, applyTransform } from '../ops';
import { newEffect } from '../effects';
import { PaperOffset } from 'paperjs-offset';

const clonePaint = (p: Paint): Paint => JSON.parse(JSON.stringify(p));
const worldGeom = (it: PathItem) => toPaper(itemSub(it), store.worldMatrix(it.id), it.rule);
/** The object a stroke starting here belongs to (clipped shading resolves to its shape). */
function baseAt(sx: number, sy: number): Item | null {
  const id = hitTest(sx, sy, { deep: true }); if (!id) return null;
  const b = clipBaseId(id) || id;
  const it = store.get(b);
  return it && !it.locked ? it : null;
}
/** Adds a free-standing shape (world geometry) to the current scope. */
function addFree(g: paper.PathItem, fill: Paint, name: string, fx = [] as ReturnType<typeof newEffect>[]): string {
  const cont = store.scopeContainer();
  const P = store.scope ? store.worldMatrix(store.scope) : ([...IDENTITY] as Mat);
  const c = g.clone({ insert: false } as any) as paper.PathItem;
  c.transform(new paper.Matrix(inv(P) as any));
  const it = newPath(fromPaper(c), fill, NONE, 0, name);
  it.fx = fx;
  cont.push(it);
  return it.id;
}

// ======================= Lasso Fill =======================
let lasso: Pt[] = [];
let lassoBase: Item | null = null;
let lassoAlt = false;
registerTool({
  id: 'lassoFill', label: 'Lasso Fill', key: 'shift+l', icon: I.lassoFill, cursor: 'crosshair',
  hint: 'Draw a loop to fill it with the Fill colour (or gradient) · Straight mode: click corner to corner, click the first point / double-click / Enter to finish · Starting on a shape adds it as clipped shading on that shape · Alt+loop erases shading (or carves the shape)',
  down(e) {
    if ((store.opts as any).lassoStraight) {
      // straight segments: each click is a corner; clicking the first one closes the shape
      if (!poly) { poly = [{ x: e.x, y: e.y }]; lassoAlt = e.alt; lassoBase = store.opts.lassoClip || e.alt ? baseAt(e.sx, e.sy) : null; requestOverlay(); return; }
      const f = sp(poly[0]);
      if (poly.length > 2 && Math.hypot(f.x - e.sx, f.y - e.sy) < 8) { finishPoly(); return; }
      poly.push({ x: e.x, y: e.y }); requestOverlay(); return;
    }
    lasso = [{ x: e.x, y: e.y }];
    lassoAlt = e.alt;
    lassoBase = store.opts.lassoClip || e.alt ? baseAt(e.sx, e.sy) : null;
  },
  move(e) {
    if (!lasso.length) return;
    const l = lasso[lasso.length - 1];
    if (Math.hypot(e.x - l.x, e.y - l.y) * store.view.zoom >= 1.5) lasso.push({ x: e.x, y: e.y });
    lassoAlt = lassoAlt || e.alt;
  },
  up() {
    if (poly) return;
    const pts = lasso; lasso = [];
    lassoFinish(pts);
  },
  hover() { if (poly) requestOverlay(); },
  cancel() { lasso = []; },
  dblclick() { if (poly) { poly.pop(); finishPoly(); } },
  deactivate() { poly = null; },
  keydown(e) {
    if (poly) {
      if (e.key === 'Enter') { finishPoly(); return true; }
      if (e.key === 'Escape') { poly = null; requestOverlay(); return true; }
      if (e.key === 'Backspace') { poly.pop(); if (!poly.length) poly = null; requestOverlay(); return true; }
    }
    if (e.key === 'Escape' && lasso.length) { lasso = []; requestOverlay(); return true; }
    return false;
  },
  overlay() {
    if (poly) {
      const pts = lastPointer ? [...poly, { x: lastPointer.x, y: lastPointer.y }] : poly;
      const col = store.fill.t === 'solid' ? store.fill.c.slice(0, 7) : '#888888';
      const f = sp(poly[0]);
      return `<path d="${lassoD(pts, sp)}Z" class="ov-marquee" style="fill:${lassoAlt ? 'rgba(255,76,76,.18)' : col};fill-opacity:.35"/>` + (poly.length > 2 ? `<circle cx="${f.x}" cy="${f.y}" r="6" class="ov-end to"/>` : '');
    }
    if (!lasso.length) return '';
    const col = store.fill.t === 'solid' ? store.fill.c.slice(0, 7) : '#888888';
    return `<path d="${lassoD(lasso, sp)}Z" class="ov-marquee" style="fill:${lassoAlt ? 'rgba(255,76,76,.18)' : col};fill-opacity:.35"/>`;
  },
} as Tool);
let poly: Pt[] | null = null;
function finishPoly() { const pts = poly || []; poly = null; requestOverlay(); if (pts.length >= 3) lassoFinish(pts, true); }
function lassoFinish(pts: Pt[], straight = false) {
  {
    if (pts.length < 3) { if (!lassoBase) backToSelect(); return; }
    const path = new paper.Path({ segments: pts.map(p => [p.x, p.y]), closed: true, insert: false } as any);
    if (!straight) simplifyTo(path, 0.35 / store.view.zoom);
    let g: paper.PathItem = path;
    // a self-crossing loop still fills everything it encloses
    try { g = path.unite(path.clone({ insert: false } as any) as paper.Path); } catch { /* keep as is */ }
    if (Math.abs((g as any).area || 0) < 0.5 / (store.view.zoom * store.view.zoom)) return;
    const base = lassoBase;
    if (lassoAlt) {
      // erase: carve the loop out of the shading on the shape (or out of the shape itself if it has none)
      if (!base) { toast('Start the loop on a shape to erase from it'); return; }
      const f = store.find(base.id); if (!f) return;
      const run = clipRun(f.parent, f.index).filter(c => c.type === 'path') as PathItem[];
      const targets = run.length ? run : base.type === 'path' ? [base as PathItem] : [];
      for (const t of targets) {
        const r = worldGeom(t).subtract(g);
        const P = store.parentMatrix(t.id);
        r.transform(new paper.Matrix(inv(P) as any));
        t.sub = fromPaper(r); delete t.shape; t.m = [...IDENTITY] as Mat;
        if (!t.sub.length) store.remove(t.id);
      }
      store.commit('Lasso erase');
      return;
    }
    const fill = clonePaint(store.fill.t === 'none' ? { t: 'solid', c: '#000000ff' } : store.fill);
    if (base) {
      const id = addShadePiece(base, g, fill, { blend: 'normal', fx: [], name: 'Lasso fill' });
      if (id) { store.commit('Lasso fill'); return; }
    }
    const id = addFree(g, fill, 'Lasso fill');
    store.select([id]);
    store.commit('Lasso fill');
  }
}

// ======================= Color Spot (soft freeform blending) =======================
let spot: { c: Pt; r: number; base: Item | null } | null = null;
registerTool({
  id: 'colorSpot', label: 'Color Spot', key: 'shift+u', icon: I.colorSpot, cursor: 'crosshair',
  hint: 'Drag inside a shape to drop a soft spot of the Fill colour (size = drag distance) · Drag a spot\'s middle to move it, its ring to resize it · Spots blend smoothly like a freeform gradient and stay clipped to the shape',
  down(e) {
    // an existing spot: its middle moves it, its ring resizes it
    const h = spotAt(e);
    if (h) { spotEdit = { ...h, start: { x: e.x, y: e.y }, orig: JSON.stringify(store.get(h.id)), moved: false }; return; }
    spot = { c: { x: e.x, y: e.y }, r: 0, base: baseAt(e.sx, e.sy) };
  },
  move(e) {
    if (spotEdit) {
      const it = store.get(spotEdit.id); if (!it) return;
      const o = JSON.parse(spotEdit.orig); Object.assign(it, { m: o.m, fx: o.fx, sub: o.sub }); if (o.shape) (it as PathItem).shape = o.shape;
      // page-space moves, in the spot's parent's coordinates
      const P = store.parentMatrix(it.id), inP = (M: Mat) => mul(inv(P), mul(M, P));
      if (spotEdit.mode === 'move') applyTransform(it, inP(translate(e.x - spotEdit.start.x, e.y - spotEdit.start.y)), true);
      else {
        const k = Math.max(0.05, Math.hypot(e.x - spotEdit.c.x, e.y - spotEdit.c.y) / (spotEdit.r || 1));
        applyTransform(it, inP(scaleM(k, k, spotEdit.c.x, spotEdit.c.y)), true);
        // the softness grows with the spot
        const bl = it.fx.find(f => f.type === 'blur'); if (bl) { const ob = o.fx.find((f: any) => f.type === 'blur'); if (ob) bl.p.r = +(ob.p.r * k).toFixed(2); }
      }
      spotEdit.moved = true;
      store.live([it.id]); requestOverlay(); return;
    }
    if (spot) { spot.r = Math.hypot(e.x - spot.c.x, e.y - spot.c.y); requestOverlay(); }
  },
  up() {
    if (spotEdit) { const m = spotEdit; spotEdit = null; if (m.moved) store.commit(m.mode === 'move' ? 'Move spot' : 'Resize spot'); return; }
    const s = spot; spot = null;
    if (!s) return;
    let r = s.r;
    if (r * store.view.zoom < 3) {
      // a click: size the spot from the shape (a third of its smaller side) or a default
      const b = s.base ? store.bounds(s.base.id) : null;
      r = b ? Math.max(2, Math.min(b.w, b.h) / 3) : 24 / store.view.zoom;
    }
    const g = new paper.Path.Circle({ center: [s.c.x, s.c.y], radius: r, insert: false } as any) as paper.PathItem;
    const fx = newEffect('blur'); fx.p.r = +(r * store.opts.spotSoft * 0.6).toFixed(2);
    const fill = clonePaint(store.fill.t === 'none' ? { t: 'solid', c: '#ffffffff' } : store.fill);
    if (s.base) {
      // each spot stays its own object so it can be moved / recoloured later
      const f = store.find(s.base.id); if (!f) return;
      const P = store.parentMatrix(s.base.id);
      g.transform(new paper.Matrix(inv(P) as any));
      const it = newPath(fromPaper(g), fill, NONE, 0, 'Color spot');
      it.clip = true; (it as any).spot = true; it.blend = store.opts.spotBlend as any; it.fx = [fx];
      f.parent.splice(f.index + 1 + clipRun(f.parent, f.index).length, 0, it);
      store.commit('Color spot');
      return;
    }
    const id = addFree(g, fill, 'Color spot', [fx]);
    const it = store.get(id); if (it) { it.blend = store.opts.spotBlend as any; (it as any).spot = true; }
    store.commit('Color spot');
  },
  cancel() { spot = null; spotEdit = null; },
  hover(e) { const h = spotAt(e); setCursor(this as any, h ? (h.mode === 'move' ? 'move' : 'nwse-resize') : 'crosshair'); requestOverlay(); },
  overlay() {
    const z = store.view.zoom;
    // the spots already placed: a faint ring each (drag the middle to move, the ring to resize)
    let rings = '';
    for (const q of spotList()) { const c = sp(q.c); rings += `<circle cx="${c.x}" cy="${c.y}" r="${q.r * z}" class="ov-sub"/><circle cx="${c.x}" cy="${c.y}" r="3" class="ov-segdot"/>`; }
    if (spotEdit) return rings;
    if (spot) {
      const c = sp(spot.c), r = Math.max(3, spot.r * z);
      return `<circle cx="${c.x}" cy="${c.y}" r="${r}" class="ov-brush shade"/><circle cx="${c.x}" cy="${c.y}" r="${r * (1 - store.opts.spotSoft * 0.5)}" class="ov-brush"/>`;
    }
    return rings + (lastPointer ? `<circle cx="${lastPointer.sx}" cy="${lastPointer.sy}" r="3" class="ov-segdot"/>` : '');
  },
} as Tool);
let spotEdit: { id: string; mode: 'move' | 'size'; c: Pt; r: number; start: Pt; orig: string; moved: boolean } | null = null;
/** Spots in the current scope, with their centres and radii on the page (only those near the view). */
function spotList(): { id: string; c: Pt; r: number }[] {
  const out: { id: string; c: Pt; r: number }[] = [];
  for (const { item } of store.allItemsFlat()) {
    if (item.type !== 'path' || !item.visible || item.locked || !((item as any).spot || item.name === 'Color spot')) continue;
    const g = transformSub(itemSub(item as PathItem), store.worldMatrix(item.id));
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const sb of g) for (const q of sb.pts) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
    if (!isFinite(x0)) continue;
    out.push({ id: item.id, c: { x: (x0 + x1) / 2, y: (y0 + y1) / 2 }, r: Math.max(x1 - x0, y1 - y0) / 2 });
    if (out.length > 300) break;
  }
  return out;
}
function spotAt(e: { x: number; y: number }): { id: string; mode: 'move' | 'size'; c: Pt; r: number } | null {
  const z = store.view.zoom;
  for (const q of spotList().reverse()) {
    const d = Math.hypot(e.x - q.c.x, e.y - q.c.y) * z;
    if (d < 8) return { ...q, mode: 'move' };
    if (Math.abs(d - q.r * z) < 6) return { ...q, mode: 'size' };
  }
  return null;
}

// ======================= Perspective guides =======================
const persp = () => store.page.persp;
/** What a drag in the Perspective tool is moving: a vanishing point, the eye level (horizon) or the grid origin. */
let vpDrag: number | null = null, horizonDrag: { from: Pt; vps: Pt[] } | null = null, originDrag = false;
/** The selected vanishing point (highlighted; Delete/Backspace removes it). */
export let vpSel = -1;
function vpAt(sx: number, sy: number): number {
  const p = persp(); if (!p) return -1;
  return p.vps.findIndex(v => { const s = sp(v); return Math.hypot(s.x - sx, s.y - sy) < 13; });
}
/** The horizon (eye level) as a page point and direction: through points 1 and 2, or level through point 1. */
function horizon(): { a: Pt; d: Pt } | null {
  const cam = camera(); if (!cam) return null;
  return { a: cam.h0, d: cam.hd };
}
function nearHorizon(e: { x: number; y: number }): boolean {
  const hz = horizon(); if (!hz) return false;
  const dist = Math.abs((e.x - hz.a.x) * -hz.d.y + (e.y - hz.a.y) * hz.d.x) * store.view.zoom;
  return dist < 6;
}
function nearOrigin(sx: number, sy: number): boolean {
  const p = persp(); if (!p || !p.on) return false;
  const o = gridOrigin(); if (!o) return false;
  const q = sp(o); return Math.hypot(q.x - sx, q.y - sy) < 10;
}
/** Keeps a point on the horizon through the other point(s) (Shift while placing or dragging). */
function onHorizon(e: Pt, skip: number): Pt {
  const p = persp(); if (!p) return e;
  const others = p.vps.filter((_, i) => i !== skip && i < 2);
  if (!others.length) return e;
  if (others.length === 1 || p.vps.length < 2) return { x: e.x, y: others[0].y };
  const [a, b] = others, dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1;
  const t = ((e.x - a.x) * dx + (e.y - a.y) * dy) / l2;
  return { x: a.x + dx * t, y: a.y + dy * t };
}
export function setVpSel(i: number) { vpSel = i; }
/** Removes a vanishing point (and the guides when it was the last one). */
export function removeVanishingPoint(i: number) {
  const pg = store.page; if (!pg.persp || !pg.persp.vps[i]) return;
  pg.persp.vps.splice(i, 1);
  if (!pg.persp.vps.length) delete pg.persp;
  vpSel = -1;
  store.commit('Remove vanishing point'); store.emit('opts'); requestOverlay();
}
/** Replaces the points with a ready-made 1-, 2- or 3-point view (keeps the grid settings). */
export function perspectivePreset(n: 1 | 2 | 3) {
  const pg = store.page;
  const old = pg.persp;
  pg.persp = { vps: presetPoints(n), on: true, grid: old?.grid && old.grid !== 'off' ? old.grid : 'floor', gs: old?.gs };
  vpSel = -1;
  store.commit(`${n}-point perspective`); store.emit('opts'); requestOverlay();
}
registerTool({
  id: 'perspective', label: 'Perspective Guides', key: 'shift+p', icon: I.perspective, cursor: 'crosshair',
  hint: 'Click to add a vanishing point (up to 3; Shift: on the horizon) · Drag a point to move it (Shift: along the horizon) · Drag the horizon to raise or lower the eye level · Drag the ◆ to move the grid · Delete or double-click removes a point',
  activate() { vpSel = -1; },
  down(e) {
    const pg = store.page;
    const i = vpAt(e.sx, e.sy);
    if (i >= 0) {
      if (e.alt) { removeVanishingPoint(i); return; }
      vpSel = i; vpDrag = i; store.emit('opts'); requestOverlay(); return;
    }
    if (nearOrigin(e.sx, e.sy)) { originDrag = true; return; }
    if (nearHorizon(e) && pg.persp) { horizonDrag = { from: { x: e.x, y: e.y }, vps: pg.persp.vps.map(v => ({ ...v })) }; return; }
    if (!pg.persp) pg.persp = { vps: [], on: true };
    if (pg.persp.vps.length >= 3) { toast('Up to 3 vanishing points. Select one and press Delete to remove it'); return; }
    pg.persp.vps.push(e.shift ? onHorizon(e, pg.persp.vps.length) : { x: e.x, y: e.y }); pg.persp.on = true;
    vpDrag = vpSel = pg.persp.vps.length - 1;
    store.live();
  },
  move(e) {
    const p = persp(); if (!p) return;
    if (vpDrag !== null) { p.vps[vpDrag] = e.shift ? onHorizon(e, vpDrag) : { x: e.x, y: e.y }; requestOverlay(); }
    else if (originDrag) { p.origin = { x: e.x, y: e.y }; requestOverlay(); }
    else if (horizonDrag) {
      // the eye level moves square to the horizon; points on it go along, a third (upright) point stays
      const hz = horizon(); if (!hz) return;
      const n = { x: -hz.d.y, y: hz.d.x }, k = (e.x - horizonDrag.from.x) * n.x + (e.y - horizonDrag.from.y) * n.y;
      p.vps = horizonDrag.vps.map((v, i) => (i < 2 ? { x: v.x + n.x * k, y: v.y + n.y * k } : v));
      requestOverlay();
    }
  },
  up() {
    if (vpDrag !== null) { vpDrag = null; store.commit('Vanishing point'); store.emit('opts'); }
    if (originDrag) { originDrag = false; store.commit('Move perspective grid'); }
    if (horizonDrag) { horizonDrag = null; store.commit('Eye level'); }
  },
  dblclick(e) { const i = vpAt(e.sx, e.sy); if (i >= 0) removeVanishingPoint(i); },
  cancel() { vpDrag = null; originDrag = false; horizonDrag = null; queueMicrotask(() => store.emit('opts')); },
  keydown(e) {
    if ((e.key === 'Delete' || e.key === 'Backspace') && vpSel >= 0 && persp()?.vps[vpSel]) { removeVanishingPoint(vpSel); return true; }
    if (e.key === 'Escape' && vpSel >= 0) { vpSel = -1; requestOverlay(); store.emit('opts'); return true; }
    return false;
  },
  hover(e) {
    const c = vpAt(e.sx, e.sy) >= 0 ? (e.alt ? 'not-allowed' : 'move') : nearOrigin(e.sx, e.sy) ? 'move' : nearHorizon(e) ? 'ns-resize' : 'crosshair';
    setCursor(this as any, c);
  },
  overlay() {
    const p = persp(); if (!p) return '';
    let s = '';
    // the grid origin handle (drag to move the grid)
    const o = p.on ? gridOrigin() : null;
    if (o) { const q = sp(o); s += `<path d="M${q.x} ${q.y - 7}L${q.x + 7} ${q.y}L${q.x} ${q.y + 7}L${q.x - 7} ${q.y}Z" fill="#ffbf00" stroke="#fff" stroke-width="1.5"/>`; }
    // selection ring around the chosen point
    if (vpSel >= 0 && p.vps[vpSel]) { const q = sp(p.vps[vpSel]); s += `<circle cx="${q.x}" cy="${q.y}" r="11" class="ov-vpsel"/>`; }
    return s;
  },
} as Tool);
/** Perspective guides drawn over the canvas (for every tool) while they are shown: rays, horizon, grid. */
overlayExtras.push(() => {
  const p = persp(); if (!p || !p.on || !p.vps.length) return '';
  const pg = store.page, z = store.view.zoom;
  const corners = [{ x: 0, y: 0 }, { x: pg.w, y: 0 }, { x: pg.w, y: pg.h }, { x: 0, y: pg.h }];
  const grid = p.grid && p.grid !== 'off';
  let s = '<g class="ov-persp">';
  if (grid) s += gridSvg(sp, p.grid!);
  p.vps.forEach((v, i) => {
    const vs = sp(v);
    if (!grid || store.tool === 'perspective') {
      // with a grid the rays only show while setting up (the grid already shows the directions)
      const far = Math.max(...corners.map(c => Math.hypot(c.x - v.x, c.y - v.y))) * z + 40;
      let d = '';
      for (let k = 0; k < 36; k++) { const a = (k / 36) * Math.PI * 2; d += `M${vs.x} ${vs.y}L${vs.x + Math.cos(a) * far} ${vs.y + Math.sin(a) * far}`; }
      s += `<path d="${d}" stroke="${VP_COLS[i]}" stroke-opacity="${grid ? '.12' : '.22'}" stroke-width="1" fill="none"/>`;
    }
    s += `<circle cx="${vs.x}" cy="${vs.y}" r="6" fill="${VP_COLS[i]}" stroke="#fff" stroke-width="1.5"/>`;
  });
  // the horizon (eye level): through points 1 and 2, or level through a single point
  const hz = horizon();
  if (hz) {
    const a = sp(hz.a), b = sp({ x: hz.a.x + hz.d.x, y: hz.a.y + hz.d.y });
    const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1, ext = 8000;
    s += `<line x1="${a.x - (dx / L) * ext}" y1="${a.y - (dy / L) * ext}" x2="${a.x + (dx / L) * ext}" y2="${a.y + (dy / L) * ext}" stroke="#ffbf00" stroke-opacity=".7" stroke-dasharray="6 4"/>`;
  }
  return s + '</g>';
});
/** Snaps the end of a line from `a` to the nearest perspective direction (toward a point, or upright/level). */
export function perspectiveSnap(a: Pt, b: Pt): Pt {
  const p = persp();
  if (!p || !p.on || !p.vps.length || !store.opts.perspSnap) return b;
  const len = Math.hypot(b.x - a.x, b.y - a.y); if (len < 1e-6) return b;
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const best = nearestDir(a, ang, (8 * Math.PI) / 180);
  if (best === null) return b;
  const proj = len * Math.cos(ang - best);
  return { x: a.x + Math.cos(best) * proj, y: a.y + Math.sin(best) * proj };
}

// ======================= line-art region fill (Fill tool) =======================
/**
 * Finds the area enclosed by line art around a point (lines don't need to be joined: gaps up to `gap`
 * are closed). Returns world geometry that tucks slightly under the surrounding lines, plus the
 * lowest line it touches (the fill goes underneath it), or null if the point isn't enclosed.
 */
export function lineArtRegion(pt: Pt, gapWorld: number): { g: paper.PathItem; below: string } | null {
  const P = new paper.Point(pt.x, pt.y);
  const cont = store.scopeContainer();
  const flat: PathItem[] = [];
  const visit = (items: Item[]) => items.forEach(it => { if (!it.visible) return; if (it.type === 'group') visit(it.children); else if (it.type === 'path' && !it.clip) flat.push(it); });
  visit(cont);
  const pg = store.page;
  // grow the search box until the region is enclosed within it (keeps it fast on busy pages)
  for (let size = Math.max(pg.w, pg.h) / 4; ; size *= 2) {
    const probe = new paper.Rectangle(pt.x - size, pt.y - size, size * 2, size * 2);
    const near = flat.filter(it => { const b = store.bounds(it.id); return b && probe.intersects(new paper.Rectangle(b.x, b.y, b.w, b.h)); });
    let barrier: paper.PathItem | null = null;
    const touching: { id: string; g: paper.PathItem }[] = [];
    for (const it of near) {
      const wg = worldGeom(it);
      let bar: paper.PathItem | null = null;
      if (it.stroke.t !== 'none' && it.sw > 0) {
        try {
          const paths: paper.Path[] = wg instanceof paper.CompoundPath ? (wg.children as paper.Path[]) : [wg as paper.Path];
          for (const pth of paths) {
            const o = PaperOffset.offsetStroke(pth as any, it.sw / 2 + gapWorld, { cap: 'round', join: 'round', insert: false } as any) as any as paper.PathItem;
            bar = bar ? bar.unite(o) : o;
          }
        } catch { /* skip odd geometry */ }
      }
      if (it.fill.t !== 'none' && itemSub(it).some(s => s.closed)) bar = bar ? bar.unite(wg) : wg;
      if (!bar) continue;
      if (bar.contains(P)) return null; // clicked on a line or inside a filled shape: not an empty region
      touching.push({ id: it.id, g: bar });
      barrier = barrier ? barrier.unite(bar) : bar;
    }
    if (!barrier) return null;
    const box = new paper.Path.Rectangle({ rectangle: probe, insert: false } as any);
    const free = box.subtract(barrier);
    const kids: paper.Path[] = free instanceof paper.CompoundPath ? (free.children as paper.Path[]) : [free as paper.Path];
    // the island holding the point (respecting holes)
    let hit: paper.PathItem | null = null;
    const outers = kids.filter(k => k.clockwise === kids.reduce((a, b) => (Math.abs(b.area) > Math.abs(a.area) ? b : a)).clockwise);
    for (const o of outers.sort((a, b) => Math.abs(a.area) - Math.abs(b.area))) {
      if (!o.contains(P)) continue;
      const holes = kids.filter(k => k !== o && k.clockwise !== o.clockwise && o.contains(k.interiorPoint));
      hit = holes.length ? new paper.CompoundPath({ children: [o.clone({ insert: false } as any), ...holes.map(hh => hh.clone({ insert: false } as any))], insert: false } as any) : o;
      break;
    }
    if (!hit) return null;
    const hb = hit.bounds, eps = 1e-3;
    const touchesEdge = hb.left <= probe.left + eps || hb.top <= probe.top + eps || hb.right >= probe.right - eps || hb.bottom >= probe.bottom - eps;
    if (touchesEdge) {
      if (size > Math.max(pg.w, pg.h) * 4) return null; // open area: not enclosed
      continue;
    }
    // tuck the fill under the lines so no gap shows between fill and line art
    let grown: paper.PathItem = hit;
    try { grown = (PaperOffset.offset(hit as any, gapWorld + 0.5, { join: 'round', insert: false } as any) as any) || hit; } catch { /* keep */ }
    const touched = touching.filter(t => t.g.bounds.intersects(grown.bounds) && (t.g.intersects(grown) || grown.contains(t.g.interiorPoint)));
    // place under the lowest touching line
    let below = '', bestIdx = Infinity;
    for (const t of touched) { const f = store.find(t.id); if (!f) continue; const top = f.path.length ? f.path[0] : f.item; const idx = cont.indexOf(top); if (idx >= 0 && idx < bestIdx) { bestIdx = idx; below = top.id; } }
    return { g: grown, below };
  }
}
/** Fills the line-art region at a point with the Fill colour. Returns true if a region was filled. */
export function fillLineArt(pt: Pt): boolean {
  const r = lineArtRegion(pt, store.opts.fillGap / store.view.zoom);
  if (!r) return false;
  const cont = store.scopeContainer();
  const P = store.scope ? store.worldMatrix(store.scope) : ([...IDENTITY] as Mat);
  r.g.transform(new paper.Matrix(inv(P) as any));
  const fill = clonePaint(store.fill.t === 'none' ? { t: 'solid', c: '#ffffffff' } : store.fill);
  const it = newPath(fromPaper(r.g), fill, NONE, 0, 'Fill');
  const at = r.below ? cont.findIndex(i => i.id === r.below) : cont.length;
  cont.splice(at < 0 ? cont.length : at, 0, it);
  store.commit('Fill area');
  return true;
}
void transformSub; void subToD; void label;
