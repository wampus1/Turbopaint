import { getStroke } from 'perfect-freehand';
import { registerTool, PEvt, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { hitTest, requestOverlay, lastPointer } from '../canvas';
import { brushCursor, sp } from './helpers';
import { paper, fromPaper, toPaper, itemSub, mul, inv, Pt, subBounds, rectsIntersect, transformSub } from '../geom';
import type { Mat } from '../model';
import { PathItem, Item, newPath, solid, NONE, uid, newGroup } from '../model';
import { shade, normHex } from '../color';
import { basePaintColor, addShadePiece, styleEffects, unifiedLight, unifiedShadow, ShadeStyle } from '../ops';
import { newEffect } from '../effects';
import { currentPattern } from '../ui/patterns';
import { PaperOffset } from 'paperjs-offset';

type SP = [number, number, number];
let pts: SP[] = [];
let drawing = false;

/** Effective size in document units: optionally constant on screen, so zooming in gives finer strokes. */
export const sz = (v: number) => (store.opts.sizeOnScreen ? v / store.view.zoom : v);
// ---- stabilizer ("lazy brush"): the stroke trails the cursor on a string, which removes hand jitter ----
let lazy: Pt | null = null;
let penInput = false;
function stabStart(e: PEvt) { lazy = { x: e.x, y: e.y }; penInput = e.pointerType === 'pen'; }
function stab(e: PEvt): Pt | null {
  const r = store.opts.stabilizer / store.view.zoom;
  if (!lazy || r <= 0) return { x: e.x, y: e.y };
  const dx = e.x - lazy.x, dy = e.y - lazy.y, d = Math.hypot(dx, dy);
  if (d <= r) return null;
  const k = (d - r) / d;
  lazy = { x: lazy.x + dx * k, y: lazy.y + dy * k };
  return { ...lazy };
}
export function stabOverlay(): string {
  if (!drawing || !lazy || !lastPointer || store.opts.stabilizer <= 0) return '';
  const a = sp(lazy), b = sp(lastPointer);
  return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="ov-lazy"/><circle cx="${b.x}" cy="${b.y}" r="${store.opts.stabilizer}" class="ov-lazy-r"/>`;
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
/** Smooth, compact path from a freehand outline polygon. */
function polyToPaper(poly: Pt[]): paper.Path | null {
  if (poly.length < 3) return null;
  const p = new paper.Path({ segments: poly.map(q => [q.x, q.y]), closed: true, insert: false } as any);
  p.simplify(0.35);
  return p;
}
function strokeGeom(points: SP[], size: number, o: Parameters<typeof outline>[2]): paper.PathItem | null {
  const g = polyToPaper(outline(points, size, o));
  if (!g) return null;
  // resolve self-intersections so booleans behave
  return g.unite(g.clone({ insert: false } as any) as paper.PathItem) || g;
}
function polyD(poly: Pt[]) {
  if (!poly.length) return '';
  return 'M' + poly.map(p => { const s = sp(p); return `${s.x.toFixed(1)} ${s.y.toFixed(1)}`; }).join('L') + 'Z';
}

// ---------- calligraphy nib ----------
/** With a flat nib, stroke width follows the drawing direction relative to the nib angle. */
function nibPts(points: SP[]): SP[] {
  const o = store.opts;
  if (o.brushNib !== 'flat' || points.length < 2) return points;
  const a = (o.nibAngle * Math.PI) / 180;
  const out: SP[] = [];
  let prev = 0.5;
  for (let i = 0; i < points.length; i++) {
    const p = points[Math.max(0, i - 1)], q = points[Math.min(points.length - 1, i + 1)];
    const dir = Math.atan2(q[1] - p[1], q[0] - p[0]);
    const w = o.nibThin + (1 - o.nibThin) * Math.abs(Math.sin(dir - a));
    prev = prev + (w - prev) * 0.5; // smooth abrupt changes
    out.push([points[i][0], points[i][1], prev]);
  }
  return out;
}
function brushOpts() {
  const o = store.opts;
  if (o.brushNib === 'flat') return { taper: o.brushTaper, pressure: true, thin: 0.95, smoothing: o.brushSmoothing };
  return { taper: o.brushTaper, pressure: o.brushPressure, smoothing: o.brushSmoothing };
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
  hint: 'Draw filled strokes · Pen pressure supported · [ and ] change size · Shift+click draws a straight line from the last point',
  down(e) {
    drawing = true;
    stabStart(e);
    if (e.shift && lastEnd) pts = [[lastEnd.x, lastEnd.y, 0.5], [e.x, e.y, e.pressure]];
    else pts = [[e.x, e.y, e.pressure]];
  },
  move(e) { if (!drawing) return; const q = stab(e); if (q) pts.push([q.x, q.y, e.pressure]); },
  up() {
    drawing = false;
    const o = store.opts;
    if (!pts.length) return;
    if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1] + 0.1, pts[0][2]]);
    lastEnd = { x: pts[pts.length - 1][0], y: pts[pts.length - 1][1] };
    let g: paper.PathItem | null = null;
    for (const m of mirrored(pts)) {
      const sg = strokeGeom(nibPts(m), sz(o.brushSize), brushOpts());
      if (sg) g = g ? g.unite(sg) : sg;
    }
    pts = [];
    if (!g) return;
    const fillPaint = store.fill.t === 'none' ? solid('#000000ff') : JSON.parse(JSON.stringify(store.fill));
    // "draw inside": clip the stroke to the selected shape
    if (o.brushInside) {
      const target = store.selectedPaths()[0];
      if (target) { g = g.intersect(worldGeom(target)); if (area(g) < 0.5) return; }
    }
    const cont = container();
    const P = store.scope ? store.worldMatrix(store.scope) : [1, 0, 0, 1, 0, 0] as Mat;
    // merge with touching shapes of the same solid colour (blob brush)
    if (o.brushMerge && fillPaint.t === 'solid') {
      const gb = g.bounds;
      const gr = { x: gb.x, y: gb.y, w: gb.width, h: gb.height };
      const key = normHex(fillPaint.c);
      for (let i = cont.length - 1; i >= 0; i--) {
        const it = cont[i];
        if (it.type !== 'path' || it.locked || !it.visible || it.fill.t !== 'solid' || normHex(it.fill.c) !== key || it.stroke.t !== 'none' || it.fx.length || it.opacity < 1 || it.clip) continue;
        const b = subBounds(itemSub(it), store.worldMatrix(it.id)); if (!b || !rectsIntersect(b, gr)) continue;
        const wg = worldGeom(it);
        if (!wg.intersects(g) && !wg.contains(g.interiorPoint) && !g.contains(wg.interiorPoint)) continue;
        const merged = wg.unite(g);
        setFromWorld(it, merged);
        // move merged item to the top so the new stroke stays visible
        cont.splice(i, 1); cont.push(it);
        store.select([it.id]);
        store.commit('Brush');
        return;
      }
    }
    const it = newPath(fromPaper(intoParent(g, P)), fillPaint, NONE, 0, 'Brush stroke');
    cont.push(it);
    store.selection = [];
    store.commit('Brush');
  },
  overlay() {
    let s = symmetryOverlay();
    if (drawing && pts.length) {
      const o = store.opts;
      for (const m of mirrored(pts)) s += `<path d="${polyD(outline(nibPts(m), sz(o.brushSize), brushOpts()))}" class="ov-stroke" style="fill:${previewColor()}"/>`;
    }
    return s + stabOverlay() + brushCursor(sz(store.opts.brushSize), lastPointer);
  },
};
let lastEnd: Pt | null = null;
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
  hint: 'Draw editable outlined lines for line art and details · Shift+click continues straight from the last point · Ends close the path when they meet',
  down(e) {
    drawing = true; stabStart(e);
    pts = e.shift && pencilEnd ? [[pencilEnd.x, pencilEnd.y, 0.5], [e.x, e.y, 0.5]] : [[e.x, e.y, 0.5]];
  },
  move(e) { if (!drawing) return; const q = stab(e); if (q) pts.push([q.x, q.y, 0.5]); },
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
      if (m.length > 2) path.simplify(tol);
      return path;
    });
    pts = [];
    const compound = subs.length === 1 ? subs[0] : new paper.CompoundPath({ children: subs, insert: false } as any);
    const strokePaint = store.stroke.t !== 'none' ? JSON.parse(JSON.stringify(store.stroke)) : store.fill.t !== 'none' ? JSON.parse(JSON.stringify(store.fill)) : solid('#000000ff');
    const P = store.scope ? store.worldMatrix(store.scope) : [1, 0, 0, 1, 0, 0] as Mat;
    const it = newPath(fromPaper(intoParent(compound, P)), NONE, strokePaint, sz(o.pencilWidth), 'Pencil line');
    it.cap = 'round'; it.join = 'round';
    container().push(it);
    store.selection = [];
    store.commit('Pencil');
  },
  overlay() {
    let s = symmetryOverlay();
    if (drawing && pts.length > 1) {
      const w = Math.max(1, sz(store.opts.pencilWidth) * store.view.zoom);
      for (const m of mirrored(pts)) s += `<path d="M${m.map(q => { const p = sp({ x: q[0], y: q[1] }); return `${p.x.toFixed(1)} ${p.y.toFixed(1)}`; }).join('L')}" fill="none" stroke="${previewColor(true)}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round" opacity="0.8"/>`;
    }
    return s + stabOverlay() + brushCursor(sz(store.opts.pencilWidth), lastPointer);
  },
};

// ---------- smooth brush (relax jagged points on existing paths) ----------
let smoothTargets: string[] = [];
let smoothMoved = false;
export const smoothTool: Tool = {
  id: 'smooth', label: 'Smooth', key: 'shift+n', icon: I.smoothTool, cursor: 'crosshair',
  hint: 'Drag over a path to smooth out jagged points in that spot · Works on the selected paths (or the one you start on)',
  down(e) {
    smoothTargets = store.selectedPaths().filter(p => !p.locked).map(p => p.id);
    if (!smoothTargets.length) {
      const id = hitTest(e.sx, e.sy, { deep: true }); const it = id ? store.get(id) : null;
      if (it && it.type === 'path') { store.select([it.id]); smoothTargets = [it.id]; }
    }
    for (const id of smoothTargets) {
      const it = store.get(id) as PathItem;
      it.sub = transformSub(itemSub(it), it.m);
      delete it.shape; it.m = [1, 0, 0, 1, 0, 0];
    }
    drawing = smoothTargets.length > 0; smoothMoved = false;
    if (drawing) this.move!(e);
  },
  move(e) {
    if (!drawing) return;
    const r = sz(store.opts.smoothSize) / 2, k = store.opts.smoothStrength;
    for (const id of smoothTargets) {
      const it = store.get(id) as PathItem | null; if (!it) continue;
      const P = store.parentMatrix(id), Pi = inv(P);
      const c = { x: Pi[0] * e.x + Pi[2] * e.y + Pi[4], y: Pi[1] * e.x + Pi[3] * e.y + Pi[5] };
      const rr = r * Math.sqrt(Math.abs(Pi[0] * Pi[3] - Pi[1] * Pi[2]));
      for (const sub of it.sub) {
        const n = sub.pts.length; if (n < 3) continue;
        const next = sub.pts.map(q => ({ ...q }));
        for (let i = 0; i < n; i++) {
          if (!sub.closed && (i === 0 || i === n - 1)) continue;
          const q = sub.pts[i], d = Math.hypot(q.x - c.x, q.y - c.y); if (d > rr) continue;
          const a = sub.pts[(i - 1 + n) % n], b = sub.pts[(i + 1) % n];
          const f = k * (1 - d / rr);
          const t = next[i];
          t.x += ((a.x + b.x) / 2 - q.x) * f; t.y += ((a.y + b.y) / 2 - q.y) * f;
          const tx = (b.x - a.x) / 6, ty = (b.y - a.y) / 6;
          t.ix = t.ix + (-tx - t.ix) * f; t.iy = t.iy + (-ty - t.iy) * f; t.ox = t.ox + (tx - t.ox) * f; t.oy = t.oy + (ty - t.oy) * f; t.k = 'smooth';
          smoothMoved = true;
        }
        sub.pts = next;
      }
    }
    store.live();
  },
  up() { drawing = false; if (smoothMoved) store.commit('Smooth'); },
  overlay() { return brushCursor(sz(store.opts.smoothSize), lastPointer, 'ov-brush shade'); },
};

// ---------- eraser ----------
export const eraserTool: Tool = {
  id: 'eraser', label: 'Eraser', key: 'e', icon: I.eraser, cursor: 'crosshair',
  hint: 'Erase parts of shapes and lines · [ and ] change size',
  down(e) { drawing = true; stabStart(e); pts = [[e.x, e.y, 0.5]]; },
  move(e) { if (!drawing) return; const q = stab(e); if (q) pts.push([q.x, q.y, 0.5]); },
  up() {
    drawing = false;
    if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1], 0.5]);
    let g: paper.PathItem | null = null;
    for (const m of mirrored(pts)) { const sg = strokeGeom(m, sz(store.opts.eraserSize), { smoothing: 0.3 }); if (sg) g = g ? g.unite(sg) : sg; }
    pts = [];
    if (!g) return;
    const gb = g.bounds, gr = { x: gb.x, y: gb.y, w: gb.width, h: gb.height };
    let changed = false;
    const visit = (items: Item[], locked: boolean) => {
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i];
        if (!it.visible || it.locked || locked) continue;
        if (it.type === 'group') { visit(it.children, false); if (!it.children.length) { items.splice(i, 1); changed = true; } continue; }
        if (it.type !== 'path') continue;
        const b = store.bounds(it.id); if (!b || !rectsIntersect(b, gr)) continue;
        const wg = worldGeom(it);
        const open = it.sub.some(s => !s.closed) && !it.shape;
        let r: paper.PathItem;
        try { r = (wg as any).subtract(g, { trace: !open }); } catch { continue; }
        const subs = fromPaper(r);
        if (!subs.length || (!open && area(r) < 0.5)) { items.splice(i, 1); changed = true; continue; }
        setFromWorld(it, r);
        changed = true;
      }
    };
    if (store.opts.eraserMode === 'all') store.page.layers.forEach(l => visit(l.items, l.locked));
    else visit(container(), store.layer.locked);
    if (changed) { store.selection = store.selection.filter(id => store.get(id)); store.commit('Erase'); store.emit('selection'); }
  },
  overlay() {
    let s = symmetryOverlay();
    if (drawing && pts.length) for (const m of mirrored(pts)) s += `<path d="${polyD(outline(m, sz(store.opts.eraserSize), { smoothing: 0.3 }))}" class="ov-erase"/>`;
    return s + stabOverlay() + brushCursor(sz(store.opts.eraserSize), lastPointer, 'ov-brush erase');
  },
};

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
  hint: 'Paint shadows/highlights that stay inside shapes · Colour comes from each shape · Alt swaps shadow/light · "Across shapes" shades every shape the stroke touches',
  down(e) {
    const id = hitTest(e.sx, e.sy, { deep: true });
    const it = id ? store.get(id) : null;
    const base = it ? baseOf(it) : null;
    const light = (store.opts.shadeMode === 'light') !== e.alt;
    shadeTarget = null;
    if (!base && !store.opts.shadeAcross) return;
    shadeTarget = { id: base?.id || null, light, color: base ? shadeColor(base, light) : (light ? '#fff2c8' : '#3b2d6b') };
    drawing = true; stabStart(e); pts = [[e.x, e.y, e.pressure]];
  },
  move(e) { if (!drawing) return; const q = stab(e); if (q) pts.push([q.x, q.y, e.pressure]); },
  up() {
    drawing = false;
    const t = shadeTarget; shadeTarget = null;
    if (!t || pts.length < 1) { pts = []; return; }
    const o = store.opts;
    if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1], pts[0][2]]);
    const g = strokeGeom(pts, sz(o.shadeSize), { pressure: true, smoothing: 0.6, taper: 0.15 });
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
      if (addShadePiece(base, piece, shadeColor(base, t.light), { blend, fx, name: 'Shade' })) any = true;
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
    drawing = true; stabStart(e); pts = [[e.x, e.y, e.pressure]];
  },
  move(e) { if (!drawing) return; const q = stab(e); if (q) pts.push([q.x, q.y, e.pressure]); },
  up() {
    drawing = false;
    const t = patTarget; patTarget = null;
    if (!t || !pts.length) { pts = []; return; }
    const o = store.opts;
    if (pts.length === 1) pts.push([pts[0][0] + 0.1, pts[0][1], pts[0][2]]);
    const g = strokeGeom(pts, sz(o.brushSize), { pressure: o.brushPressure, smoothing: o.brushSmoothing, taper: o.brushTaper });
    pts = [];
    if (!g) return;
    const paint = currentPattern();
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
export const sprayTool: Tool = {
  id: 'spray', label: 'Spray / Stipple', key: 'j', icon: I.spray, cursor: 'crosshair',
  hint: 'Spray clusters of vector dots · Hold still to build up · "Inside shape" clips to the shape you start on · "Shade tone" tints from that shape · Alt: highlight tone',
  down(e) {
    const o = store.opts;
    dots = []; sprayTarget = null; sprayLight = e.alt;
    if (o.sprayClip) { const id = hitTest(e.sx, e.sy, { deep: true }); const it = id ? store.get(id) : null; sprayTarget = it ? baseOf(it) : null; if (!sprayTarget) return; }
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
  hint: 'Drag across shapes to slice them into separate pieces · Shift for a straight cut',
  down(e) { drawing = true; pts = [[e.x, e.y, 0.5]]; knifeShift = e.shift; },
  move(e) { if (!drawing) return; if (knifeShift || e.shift) pts = [pts[0], [e.x, e.y, 0.5]]; else pts.push([e.x, e.y, 0.5]); },
  up() {
    drawing = false;
    if (pts.length < 2) { pts = []; return; }
    const line = new paper.Path({ segments: pts.map(p => [p[0], p[1]]), insert: false } as any);
    if (pts.length > 2) line.simplify(1);
    pts = [];
    let blade: paper.PathItem;
    try { blade = PaperOffset.offsetStroke(line as any, 0.3 / Math.max(0.5, store.view.zoom), { cap: 'butt', insert: false } as any) as any; } catch { return; }
    const cont = container();
    const lb = line.bounds; const lr = { x: lb.x, y: lb.y, w: lb.width, h: lb.height };
    let changed = false; const newIds: string[] = [];
    for (let i = cont.length - 1; i >= 0; i--) {
      const it = cont[i];
      if (it.type !== 'path' || it.locked || !it.visible || it.clip) continue;
      const b = store.bounds(it.id); if (!b || !rectsIntersect(b, lr)) continue;
      const wg = worldGeom(it);
      if (!wg.intersects(line)) continue;
      const cut = wg.subtract(blade);
      const islands = splitIslands(cut);
      if (islands.length < 2) continue;
      const P = store.parentMatrix(it.id);
      const pieces = islands.map((g, k) => { const c: PathItem = { ...JSON.parse(JSON.stringify(it)), id: uid(), name: `${it.name} ${k + 1}`, clip: false }; c.sub = fromPaper(intoParent(g, P)); delete c.shape; c.m = [1, 0, 0, 1, 0, 0]; return c; });
      if (it.clip || cont[i + 1]?.clip) {
        // keep clipped shading working: pieces become a group that acts as the clip base
        const grp = newGroup(pieces, it.name); grp.clip = it.clip;
        cont.splice(i, 1, grp);
        newIds.push(grp.id); changed = true; continue;
      }
      cont.splice(i, 1, ...pieces);
      newIds.push(...pieces.map(p => p.id));
      changed = true;
    }
    if (changed) { store.selection = newIds; store.commit('Knife'); store.emit('selection'); }
  },
  overlay() {
    if (!drawing || pts.length < 1) return '';
    return `<path d="M${pts.map(p => { const s = sp({ x: p[0], y: p[1] }); return `${s.x} ${s.y}`; }).join('L')}" class="ov-knife"/>`;
  },
};
let knifeShift = false;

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

registerTool(brushTool);
registerTool(pencilTool);
registerTool(patternBrushTool);
registerTool(shadeTool);
registerTool(sprayTool);
registerTool(eraserTool);
registerTool(knifeTool);
registerTool(smoothTool);
