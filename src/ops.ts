import { store } from './store';
import { Item, PathItem, Mat, IDENTITY, GroupItem, newGroup, cloneItem, newPath, solid, NONE, Paint, newLayer, Layer, uid, newImage } from './model';
import { mul, inv, translate, scaleM, rotateM, decompose, transformSub, itemSub, toPaper, fromPaper, paper, apv, Rect, shapeToSub, subBounds } from './geom';
import { PaperOffset } from 'paperjs-offset';
import { shade, parseColor, normHex } from './color';
import { newEffect } from './effects';
import { pageToSVG } from './render';

// ---------- transforms ----------
/** Applies matrix M (expressed in the item's parent space) to an item, baking it into geometry where possible. */
export function applyTransform(it: Item, M: Mat, scaleStrokes = store.opts.scaleStrokes) {
  const det = Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2]));
  if (it.type === 'path') {
    const full = mul(M, it.m);
    if (scaleStrokes) it.sw *= det;
    if (it.shape) {
      const d = decompose(full);
      const orth = Math.abs(full[0] * full[2] + full[1] * full[3]) < 1e-6 * (d.sx * d.sx + 1);
      const s = it.shape;
      if (orth && (s.k === 'rect' || s.k === 'ellipse')) {
        s.w *= d.sx; s.h *= d.sy;
        const c = Math.cos(d.rot), sn = Math.sin(d.rot);
        it.m = [c, sn, -sn, c, full[4], full[5]];
        return;
      }
      if (orth && Math.abs(d.sx - Math.abs(d.sy)) < 1e-6 && (s.k === 'polygon' || s.k === 'star')) {
        s.r *= d.sx; if (s.k === 'star') s.ir *= d.sx;
        s.cr *= d.sx;
        const c = Math.cos(d.rot), sn = Math.sin(d.rot), fl = d.sy < 0 ? -1 : 1;
        it.m = [c, sn, -sn * fl, c * fl, full[4], full[5]];
        return;
      }
      it.sub = shapeToSub(s); delete it.shape;
    }
    it.sub = transformSub(it.sub, full);
    it.m = [...IDENTITY] as Mat;
    return;
  }
  if (it.type === 'group') {
    const local = mul(mul(inv(it.m), M), it.m);
    it.children.forEach(c => applyTransform(c, local, scaleStrokes));
    return;
  }
  it.m = mul(M, it.m);
}
/** Converts a world-space matrix into the parent space of an item. */
export function worldToParent(id: string, W: Mat): Mat {
  const P = store.parentMatrix(id);
  return mul(mul(inv(P), W), P);
}
export function transformSelection(W: Mat, ids = store.selection) {
  for (const id of ids) { const it = store.get(id); if (it) applyTransform(it, worldToParent(id, W)); }
}
export function moveSelection(dx: number, dy: number, label = 'Move') {
  if (!store.selection.length) return;
  transformSelection(translate(dx, dy));
  store.commit(label);
}
export function flip(axis: 'h' | 'v') {
  const b = store.selectionBounds(); if (!b) return;
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  transformSelection(axis === 'h' ? scaleM(-1, 1, cx, cy) : scaleM(1, -1, cx, cy));
  store.commit(axis === 'h' ? 'Flip horizontal' : 'Flip vertical');
}
export function rotateSelection(deg: number) {
  const b = store.selectionBounds(); if (!b) return;
  transformSelection(rotateM((deg * Math.PI) / 180, b.x + b.w / 2, b.y + b.h / 2));
  store.commit('Rotate');
}

// ---------- arrange ----------
function sameParentGroups(ids: string[]) {
  const m = new Map<Item[], number[]>();
  for (const id of ids) { const f = store.find(id); if (!f) continue; if (!m.has(f.parent)) m.set(f.parent, []); m.get(f.parent)!.push(f.index); }
  return m;
}
export function arrange(dir: 'forward' | 'backward' | 'front' | 'back') {
  if (!store.selection.length) return;
  for (const [parent, idxs] of sameParentGroups(store.selection)) {
    const sel = new Set(idxs.map(i => parent[i]));
    if (dir === 'front' || dir === 'back') {
      const rest = parent.filter(x => !sel.has(x)), moved = parent.filter(x => sel.has(x));
      parent.splice(0, parent.length, ...(dir === 'front' ? [...rest, ...moved] : [...moved, ...rest]));
    } else if (dir === 'forward') {
      for (let i = parent.length - 2; i >= 0; i--) if (sel.has(parent[i]) && !sel.has(parent[i + 1])) [parent[i], parent[i + 1]] = [parent[i + 1], parent[i]];
    } else {
      for (let i = 1; i < parent.length; i++) if (sel.has(parent[i]) && !sel.has(parent[i - 1])) [parent[i], parent[i - 1]] = [parent[i - 1], parent[i]];
    }
  }
  store.commit('Arrange');
}

// ---------- group ----------
function sortedSelection(): { item: Item; parent: Item[]; index: number }[] {
  const fs = store.selection.map(id => store.find(id)).filter(Boolean) as NonNullable<ReturnType<typeof store.find>>[];
  // order by document order
  const order = new Map<Item, number>(); let k = 0;
  const visit = (items: Item[]) => items.forEach(i => { order.set(i, k++); if (i.type === 'group') visit(i.children); });
  store.page.layers.forEach(l => visit(l.items));
  return fs.sort((a, b) => order.get(a.item)! - order.get(b.item)!);
}
export function group() {
  const fs = sortedSelection(); if (fs.length < 1) return;
  const top = fs[fs.length - 1];
  const parent = top.parent;
  const targetM = store.parentMatrix(top.item.id);
  const topIdx = parent.indexOf(top.item);
  const removedBefore = fs.filter(f => f.parent === parent && parent.indexOf(f.item) < topIdx).length;
  const items = fs.map(f => {
    const W = store.parentMatrix(f.item.id);
    store.remove(f.item.id);
    if (f.parent !== parent) applyTransform(f.item, mul(inv(targetM), W), false);
    return f.item;
  });
  const g = newGroup(items);
  parent.splice(Math.max(0, topIdx - removedBefore), 0, g);
  store.selection = [g.id];
  store.commit('Group');
  store.emit('selection');
}
export function ungroup() {
  const out: string[] = [];
  for (const id of store.selection) {
    const f = store.find(id); if (!f || f.item.type !== 'group') { out.push(id); continue; }
    const g = f.item as GroupItem;
    g.children.forEach(c => { applyTransform(c, g.m, false); c.opacity *= g.opacity; if (g.fx.length && !c.fx.length) c.fx = g.fx.map(e => ({ ...e, id: uid('fx'), p: { ...e.p } })); });
    f.parent.splice(f.index, 1, ...g.children);
    out.push(...g.children.map(c => c.id));
    if (store.scope === g.id) store.scope = null;
  }
  store.selection = out;
  store.commit('Ungroup');
  store.emit('selection');
}

// ---------- clipboard ----------
export function copy() { store.clipboard = store.selected().map(i => cloneItem(i, false)); }
export function cut() { copy(); del('Cut'); }
export function paste(inPlace = false) {
  if (!store.clipboard.length) return;
  const items = store.clipboard.map(i => cloneItem(i));
  const container = store.scopeContainer();
  items.forEach(i => { if (!inPlace) applyTransform(i, translate(10, 10), false); container.push(i); });
  store.clipboard = items.map(i => cloneItem(i, false));
  store.selection = items.map(i => i.id);
  store.commit('Paste'); store.emit('selection');
}
export function del(label = 'Delete') {
  if (!store.selection.length) return;
  store.selection.forEach(id => store.remove(id));
  store.selection = [];
  store.commit(label); store.emit('selection');
}
export function duplicate() {
  const fs = sortedSelection(); if (!fs.length) return;
  const M = store.lastDup || translate(12, 12);
  const ids: string[] = [];
  for (const f of fs) {
    const c = cloneItem(f.item);
    applyTransform(c, worldToParent(f.item.id, M), false);
    f.parent.splice(f.parent.indexOf(f.item) + 1, 0, c);
    ids.push(c.id);
  }
  store.selection = ids;
  store.commit('Duplicate'); store.emit('selection');
}
export function selectAll() {
  store.select(store.scopeContainer().filter(i => i.visible && !i.locked).map(i => i.id));
}
export function selectSame(prop: 'fill' | 'stroke') {
  const s = store.selected()[0] as PathItem | undefined; if (!s || !('fill' in s)) return;
  const key = JSON.stringify(s[prop]);
  const ids: string[] = [];
  store.page.layers.forEach(l => l.items.forEach(i => { if ('fill' in i && JSON.stringify((i as PathItem)[prop]) === key) ids.push(i.id); }));
  store.select(ids);
}
export function invertSelection() {
  const sel = new Set(store.selection);
  store.select(store.scopeContainer().filter(i => !sel.has(i.id) && i.visible && !i.locked).map(i => i.id));
}

// ---------- align ----------
export function align(how: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom', toArtboard = false) {
  const ids = store.selection; if (!ids.length) return;
  const ref: Rect = toArtboard || ids.length === 1 ? { x: 0, y: 0, w: store.page.w, h: store.page.h } : store.selectionBounds()!;
  for (const id of ids) {
    const b = store.bounds(id); if (!b) continue;
    let dx = 0, dy = 0;
    if (how === 'left') dx = ref.x - b.x; if (how === 'right') dx = ref.x + ref.w - b.x - b.w; if (how === 'hcenter') dx = ref.x + ref.w / 2 - b.x - b.w / 2;
    if (how === 'top') dy = ref.y - b.y; if (how === 'bottom') dy = ref.y + ref.h - b.y - b.h; if (how === 'vcenter') dy = ref.y + ref.h / 2 - b.y - b.h / 2;
    const it = store.get(id)!; applyTransform(it, worldToParent(id, translate(dx, dy)));
  }
  store.commit('Align');
}
export function distribute(axis: 'h' | 'v', spacing?: number) {
  const ids = store.selection; if (ids.length < 3 && spacing === undefined) return;
  const bs = ids.map(id => ({ id, b: store.bounds(id)! })).filter(x => x.b);
  bs.sort((a, b) => axis === 'h' ? a.b.x - b.b.x : a.b.y - b.b.y);
  const total = bs.reduce((s, x) => s + (axis === 'h' ? x.b.w : x.b.h), 0);
  const first = bs[0].b, last = bs[bs.length - 1].b;
  const span = axis === 'h' ? last.x + last.w - first.x : last.y + last.h - first.y;
  const gap = spacing ?? (span - total) / (bs.length - 1);
  let pos = axis === 'h' ? first.x : first.y;
  for (const x of bs) {
    const cur = axis === 'h' ? x.b.x : x.b.y;
    const d = pos - cur;
    applyTransform(store.get(x.id)!, worldToParent(x.id, axis === 'h' ? translate(d, 0) : translate(0, d)));
    pos += (axis === 'h' ? x.b.w : x.b.h) + gap;
  }
  store.commit('Distribute');
}

// ---------- boolean / path ops ----------
function pathsInParentSpace(items: PathItem[]) { return items.map(it => toPaper(itemSub(it), it.m, it.rule)); }
function selectedPathsOrdered(): { item: PathItem; parent: Item[] }[] {
  return sortedSelection().filter(f => f.item.type === 'path') as any;
}
export function canBoolean() { return selectedPathsOrdered().length >= 2; }
type BoolOp = 'unite' | 'subtract' | 'intersect' | 'exclude' | 'divide';
export function booleanOp(op: BoolOp) {
  const fs = selectedPathsOrdered();
  if (fs.length < 2) { toast('Select two or more shapes'); return; }
  const parent = fs[0].parent;
  // bring everything into the first item's parent space
  const P0 = store.parentMatrix(fs[0].item.id);
  const geoms = fs.map(f => {
    const W = store.parentMatrix(f.item.id);
    const local = mul(inv(P0), mul(W, f.item.m));
    return toPaper(itemSub(f.item), local, f.item.rule);
  });
  const baseIdx = parent.indexOf(fs[0].item);
  let results: { g: paper.PathItem; style: PathItem }[] = [];
  if (op === 'divide') {
    let pieces: { g: paper.PathItem; style: PathItem }[] = [{ g: geoms[0], style: fs[0].item }];
    for (let i = 1; i < geoms.length; i++) {
      const s = geoms[i]; const next: typeof pieces = [];
      let covered: paper.PathItem | null = null;
      for (const p of pieces) {
        next.push({ g: p.g.intersect(s), style: fs[i].item }, { g: p.g.subtract(s), style: p.style });
        covered = covered ? covered.unite(p.g) : p.g;
      }
      next.push({ g: covered ? s.subtract(covered) : s, style: fs[i].item });
      pieces = next;
    }
    // split compound pieces into separate islands
    for (const p of pieces) {
      const subs = fromPaper(p.g); if (!subs.length) continue;
      const area = Math.abs((p.g as any).area || 0); if (area < 0.5) continue;
      results.push(p);
    }
  } else {
    let g = geoms[0];
    if (op === 'subtract') { for (let i = 1; i < geoms.length; i++) g = g.subtract(geoms[i]); }
    else for (let i = 1; i < geoms.length; i++) g = (g as any)[op](geoms[i]);
    results = [{ g, style: op === 'intersect' || op === 'exclude' ? fs[fs.length - 1].item : fs[0].item }];
  }
  fs.forEach(f => store.remove(f.item.id));
  const ids: string[] = [];
  results.forEach((r, i) => {
    const sub = fromPaper(r.g); if (!sub.length) return;
    const st = r.style;
    const it = newPath(sub, clonePaint(st.fill), clonePaint(st.stroke), st.sw, op === 'divide' ? 'Piece' : st.name);
    it.cap = st.cap; it.join = st.join; it.opacity = st.opacity; it.blend = st.blend; it.fx = st.fx.map(e => ({ ...e, id: uid('fx'), p: { ...e.p } }));
    parent.splice(Math.min(baseIdx + i, parent.length), 0, it);
    ids.push(it.id);
  });
  store.selection = ids;
  store.commit({ unite: 'Union', subtract: 'Subtract', intersect: 'Intersect', exclude: 'Exclude', divide: 'Divide' }[op]);
  store.emit('selection');
}
const clonePaint = (p: Paint): Paint => JSON.parse(JSON.stringify(p));

function replacePathGeom(it: PathItem, g: paper.PathItem | null) {
  const sub = fromPaper(g); if (!sub.length) return false;
  it.sub = sub; delete it.shape; it.m = [...IDENTITY] as Mat;
  return true;
}
function eachSelectedPath(label: string, fn: (it: PathItem, g: paper.PathItem) => paper.PathItem | null | void) {
  const ps = store.selectedPaths(); if (!ps.length) { toast('Select a path first'); return; }
  for (const it of ps) {
    const g = toPaper(itemSub(it), it.m, it.rule);
    const r = fn(it, g);
    if (r !== undefined) replacePathGeom(it, r);
  }
  store.commit(label);
}
export const simplify = (tol = 2.5) => eachSelectedPath('Simplify', (_i, g) => { forPaths(g, p => p.simplify(tol)); return g; });
export const smooth = () => eachSelectedPath('Smooth', (_i, g) => { forPaths(g, p => p.smooth({ type: 'continuous' } as any)); return g; });
export const reversePath = () => eachSelectedPath('Reverse path', (_i, g) => { forPaths(g, p => p.reverse()); return g; });
export const flattenCurves = () => eachSelectedPath('Flatten curves', (_i, g) => { forPaths(g, p => p.flatten(1.5)); return g; });
export const toggleClosed = () => eachSelectedPath('Close/open path', (_i, g) => { forPaths(g, p => { p.closed = !p.closed; }); return g; });
export function roughen(size = 4, detail = 10) {
  eachSelectedPath('Roughen', (_i, g) => {
    forPaths(g, p => {
      p.flatten(Math.max(1, 60 / detail));
      p.segments.forEach(s => { s.point = s.point.add(new paper.Point((Math.random() - 0.5) * 2 * size, (Math.random() - 0.5) * 2 * size)); });
      p.smooth({ type: 'catmull-rom' } as any);
    });
    return g;
  });
}
export function wiggle(amp = 6, freq = 12) {
  eachSelectedPath('Zig-zag', (_i, g) => {
    forPaths(g, p => {
      const len = p.length, n = Math.max(4, Math.round(len / freq));
      const pts: paper.Point[] = [];
      for (let k = 0; k < n; k++) {
        const o = (k / n) * len, pt = p.getPointAt(o), nm = p.getNormalAt(o);
        if (pt && nm) pts.push(pt.add(nm.multiply(k % 2 ? amp : -amp)));
      }
      p.removeSegments(); p.addSegments(pts as any);
    });
    return g;
  });
}
function forPaths(g: paper.Item, fn: (p: paper.Path) => void) {
  if (g instanceof paper.Path) fn(g); else g.children?.forEach(c => forPaths(c, fn));
}
export function convertToPath() {
  for (const it of store.selectedPaths()) if (it.shape) { it.sub = transformSub(shapeToSub(it.shape), it.m); delete it.shape; it.m = [...IDENTITY] as Mat; }
  store.commit('Convert to path');
}
export function offsetPath(d: number, join: 'miter' | 'round' | 'bevel' = 'round', keep = true) {
  const ps = store.selectedPaths(); if (!ps.length) { toast('Select a path first'); return; }
  const ids: string[] = [];
  for (const it of ps) {
    const g = toPaper(itemSub(it), it.m, it.rule);
    let r: paper.PathItem;
    try { r = PaperOffset.offset(g as any, d, { join, insert: false } as any) as any; } catch { continue; }
    const target = keep ? cloneItem(it) : it;
    if (!replacePathGeom(target, r)) continue;
    if (keep) { const f = store.find(it.id)!; f.parent.splice(d > 0 ? f.index : f.index + 1, 0, target); target.name = 'Offset'; }
    ids.push(target.id);
  }
  store.selection = ids;
  store.commit('Offset path'); store.emit('selection');
}
export function outlineStroke() {
  const ps = store.selectedPaths().filter(p => p.stroke.t !== 'none' && p.sw > 0);
  if (!ps.length) { toast('Select a path with an outline'); return; }
  const ids: string[] = [];
  for (const it of ps) {
    const g = toPaper(itemSub(it), it.m, it.rule);
    let r: paper.PathItem;
    try { r = PaperOffset.offsetStroke(g as any, it.sw / 2, { cap: it.cap, join: it.join, insert: false } as any) as any; } catch { continue; }
    const f = store.find(it.id)!;
    const outline = newPath(fromPaper(r), clonePaint(it.stroke), NONE, 0, 'Outline');
    outline.opacity = it.opacity;
    if (it.fill.t === 'none') { f.parent.splice(f.index, 1, outline); }
    else { it.stroke = NONE; it.sw = 0; f.parent.splice(f.index + 1, 0, outline); ids.push(it.id); }
    ids.push(outline.id);
  }
  store.selection = ids;
  store.commit('Outline stroke'); store.emit('selection');
}
export function breakApart() {
  const ids: string[] = [];
  for (const it of store.selectedPaths()) {
    const sub = transformSub(itemSub(it), it.m); if (sub.length < 2) { ids.push(it.id); continue; }
    const f = store.find(it.id)!;
    const parts = sub.map((s, i) => { const c = cloneItem(it); c.sub = [s]; delete c.shape; c.m = [...IDENTITY] as Mat; c.name = `${it.name} ${i + 1}`; return c; });
    f.parent.splice(f.index, 1, ...parts);
    ids.push(...parts.map(p => p.id));
  }
  store.selection = ids; store.commit('Break apart'); store.emit('selection');
}
export function makeCompound() {
  const fs = selectedPathsOrdered(); if (fs.length < 2) { toast('Select two or more shapes'); return; }
  const base = fs[0].item;
  const P0 = store.parentMatrix(base.id);
  const sub = fs.flatMap(f => transformSub(itemSub(f.item), mul(inv(P0), store.worldMatrix(f.item.id))));
  fs.slice(1).forEach(f => store.remove(f.item.id));
  base.sub = sub; delete base.shape; base.m = [...IDENTITY] as Mat; base.rule = 'evenodd'; base.name = 'Compound';
  store.selection = [base.id]; store.commit('Make compound path'); store.emit('selection');
}

// ---------- shading ----------
export function basePaintColor(p: Paint): string {
  if (p.t === 'solid') return p.c;
  if (p.t === 'linear' || p.t === 'radial') return p.stops[0]?.c || '#888888ff';
  return '#888888ff';
}
export interface AutoShadeOpts { angle: number; depth: number; amount: number; mode: 'shadow' | 'light' | 'both' | 'rim'; soft: number; blend: string; hueShift: number }
export const autoShadeDefaults: AutoShadeOpts = { angle: 135, depth: 12, amount: 0.4, mode: 'both', soft: 0, blend: 'normal', hueShift: 1 };
/** Generates cel-style shadow / highlight shapes clipped inside each selected shape. */
export function autoShade(o: AutoShadeOpts) {
  const ps = store.selectedPaths().filter(p => p.fill.t !== 'none');
  if (!ps.length) { toast('Select filled shapes to shade'); return; }
  const rad = (o.angle * Math.PI) / 180;
  const L = { x: Math.cos(rad), y: -Math.sin(rad) }; // towards the light (screen y down)
  const made: string[] = [];
  for (const it of ps) {
    const f = store.find(it.id)!;
    const g = toPaper(itemSub(it), it.m, it.rule);
    const baseC = basePaintColor(it.fill);
    const add = (geom: paper.PathItem, color: string, name: string) => {
      const sub = fromPaper(geom); if (!sub.length || Math.abs((geom as any).area || 0) < 1) return;
      const s = newPath(sub, solid(color), NONE, 0, name);
      s.clip = true;
      if (o.soft > 0) s.fx.push({ ...newEffect('blur'), p: { r: o.soft } });
      if (o.blend !== 'normal') s.blend = o.blend as any;
      // insert directly above base (and above existing clipped items)
      let idx = f.parent.indexOf(it) + 1;
      while (idx < f.parent.length && f.parent[idx].clip) idx++;
      f.parent.splice(idx, 0, s);
      made.push(s.id);
    };
    const d = o.depth;
    if (o.mode === 'shadow' || o.mode === 'both') {
      const moved = g.clone({ insert: false } as any) as paper.PathItem; moved.translate(new paper.Point(L.x * d, L.y * d));
      add(g.subtract(moved), shade(baseC, -o.amount, o.hueShift), 'Shadow');
    }
    if (o.mode === 'light' || o.mode === 'both') {
      // a crescent set in from the lit edge reads as a glossy cel highlight
      const inset = Math.max(1.5, d * 0.3);
      let inner: paper.PathItem = g;
      try { const r = PaperOffset.offset(g as any, -inset, { join: 'round', insert: false } as any) as any; if (r && Math.abs(r.area || 0) > 1) inner = r; } catch { /* keep original */ }
      const moved = inner.clone({ insert: false } as any) as paper.PathItem; moved.translate(new paper.Point(-L.x * d * 0.8, -L.y * d * 0.8));
      add(inner.subtract(moved), shade(baseC, o.amount, o.hueShift), 'Highlight');
    }
    if (o.mode === 'rim') {
      const moved = g.clone({ insert: false } as any) as paper.PathItem; moved.translate(new paper.Point(-L.x * Math.max(2, d * 0.25), -L.y * Math.max(2, d * 0.25)));
      add(g.subtract(moved), shade(baseC, Math.min(1, o.amount + 0.4), o.hueShift), 'Rim light');
    }
  }
  store.selection = ps.map(p => p.id);
  store.commit('Auto shade'); store.emit('selection');
  return made;
}
export function gradientShade(angleDeg = 315, amount = 0.4) {
  const items = store.selected().filter(i => 'fill' in i) as PathItem[];
  if (!items.length) { toast('Select shapes first'); return; }
  const a = (angleDeg * Math.PI) / 180, dx = Math.cos(a) * 0.5, dy = -Math.sin(a) * 0.5;
  for (const it of items) {
    const c = basePaintColor(it.fill);
    it.fill = { t: 'linear', x1: 0.5 + dx, y1: 0.5 + dy, x2: 0.5 - dx, y2: 0.5 - dy, stops: [{ o: 0, c: shade(c, amount * 0.8) }, { o: 0.5, c: normHex(c) }, { o: 1, c: shade(c, -amount) }] };
  }
  store.commit('Gradient shade');
}
export function castShadow(angleDeg = 30, length = 0.6, opacity = 0.3, blur = 3) {
  const fs = sortedSelection(); if (!fs.length) { toast('Select something first'); return; }
  const ids: string[] = [];
  for (const f of fs) {
    const b = store.bounds(f.item.id); if (!b) continue;
    const c = cloneItem(f.item);
    c.name = 'Cast shadow';
    recolor(c, '#000000ff');
    c.opacity = opacity; c.clip = false;
    c.fx = blur ? [{ ...newEffect('blur'), p: { r: blur } }] : [];
    const groundY = b.y + b.h;
    const sk = Math.tan((angleDeg * Math.PI) / 180);
    // squash vertically about the ground line then shear
    const W: Mat = [1, 0, -sk * length, length, sk * length * groundY, groundY - length * groundY];
    applyTransform(c, worldToParent(f.item.id, W), false);
    f.parent.splice(f.parent.indexOf(f.item), 0, c);
    ids.push(c.id);
  }
  store.commit('Cast shadow');
}
function recolor(it: Item, c: string) {
  if (it.type === 'group') { it.children.forEach(x => recolor(x, c)); return; }
  if (it.type === 'image') { it.fx = [{ ...newEffect('colorOverlay'), p: { color: c, opacity: 1 } }]; return; }
  if (it.fill.t !== 'none') it.fill = solid(c);
  if (it.stroke.t !== 'none') it.stroke = solid(c);
}
export function recolorSelection(fn: (c: string) => string, label = 'Recolor') {
  const map = (p: Paint): Paint => {
    if (p.t === 'solid') return solid(fn(p.c));
    if (p.t === 'linear' || p.t === 'radial') return { ...p, stops: p.stops.map(s => ({ ...s, c: fn(s.c) })) };
    return p;
  };
  const visit = (it: Item) => { if (it.type === 'group') it.children.forEach(visit); else if (it.type !== 'image') { it.fill = map(it.fill); it.stroke = map(it.stroke); } };
  store.selected().forEach(visit);
  store.commit(label);
}

// ---------- repeat ----------
export interface RepeatOpts { count: number; dx: number; dy: number; rot: number; scale: number; fade: number; pivot: 'self' | 'artboard' }
export function stepRepeat(o: RepeatOpts) {
  const fs = sortedSelection(); if (!fs.length) { toast('Select something first'); return; }
  const b = store.selectionBounds()!;
  const cx = o.pivot === 'artboard' ? store.page.w / 2 : b.x + b.w / 2, cy = o.pivot === 'artboard' ? store.page.h / 2 : b.y + b.h / 2;
  const ids: string[] = [...store.selection];
  for (let k = 1; k <= o.count; k++) {
    let W: Mat = translate(o.dx * k, o.dy * k);
    const s = Math.pow(o.scale / 100, k);
    const sc = (o.pivot === 'artboard') ? [cx, cy] : [cx, cy];
    W = mul(W, mul(rotateM((o.rot * k * Math.PI) / 180, sc[0], sc[1]), scaleM(s, s, sc[0], sc[1])));
    for (const f of fs) {
      const c = cloneItem(f.item);
      applyTransform(c, worldToParent(f.item.id, W), true);
      c.opacity = Math.max(0, f.item.opacity * (1 - (o.fade / 100) * (k / o.count)));
      f.parent.push(c);
      ids.push(c.id);
    }
  }
  store.selection = ids;
  store.commit('Step & repeat'); store.emit('selection');
}

// ---------- layers ----------
export function addLayer() {
  const p = store.page;
  const l = newLayer(`Layer ${p.layers.length + 1}`);
  const idx = p.layers.indexOf(store.layer);
  p.layers.splice(idx + 1, 0, l);
  store.activeLayer = l.id; store.scope = null;
  store.commit('New layer');
}
export function deleteLayer(id = store.layer.id) {
  const p = store.page; if (p.layers.length <= 1) { p.layers[0].items = []; store.commit('Clear layer'); return; }
  const idx = p.layers.findIndex(l => l.id === id); if (idx < 0) return;
  p.layers.splice(idx, 1);
  store.activeLayer = p.layers[Math.max(0, idx - 1)].id;
  store.selection = store.selection.filter(s => store.get(s));
  store.commit('Delete layer'); store.emit('selection');
}
export function duplicateLayer(id = store.layer.id) {
  const p = store.page; const idx = p.layers.findIndex(l => l.id === id); if (idx < 0) return;
  const src = p.layers[idx];
  const l: Layer = { ...JSON.parse(JSON.stringify(src)), id: uid('L'), name: src.name + ' copy' };
  l.items = src.items.map(i => cloneItem(i));
  p.layers.splice(idx + 1, 0, l);
  store.activeLayer = l.id;
  store.commit('Duplicate layer');
}
export function mergeDown(id = store.layer.id) {
  const p = store.page; const idx = p.layers.findIndex(l => l.id === id); if (idx <= 0) { toast('No layer below'); return; }
  const src = p.layers[idx], dst = p.layers[idx - 1];
  if (src.opacity < 1 || src.blend !== 'normal' || src.fx.length) {
    const g = newGroup(src.items, src.name); g.opacity = src.opacity; g.blend = src.blend; g.fx = src.fx; dst.items.push(g);
  } else dst.items.push(...src.items);
  p.layers.splice(idx, 1);
  store.activeLayer = dst.id;
  store.commit('Merge down');
}
export function moveToLayer(layerId: string) {
  const dst = store.findLayer(layerId); if (!dst) return;
  for (const f of sortedSelection()) {
    const W = store.parentMatrix(f.item.id);
    store.remove(f.item.id); applyTransform(f.item, W, false); dst.items.push(f.item);
  }
  store.activeLayer = dst.id; store.scope = null;
  store.commit('Move to layer');
}
/** Combines all selected shapes into a single merged shape (union), keeping the bottom style. */
export const combine = () => booleanOp('unite');

// ---------- clipping ----------
export function toggleClip() {
  const sel = store.selected(); if (!sel.length) return;
  const on = !sel[0].clip;
  sel.forEach(i => (i.clip = on));
  store.commit(on ? 'Clip to below' : 'Release clip');
}
export function makeClipGroup() {
  // topmost selected item becomes the visible mask region for the rest (Illustrator-style)
  const fs = sortedSelection(); if (fs.length < 2) { toast('Select a mask shape on top and the art below'); return; }
  const maskF = fs[fs.length - 1];
  const parent = maskF.parent;
  const items = fs.map(f => { const W = store.parentMatrix(f.item.id); store.remove(f.item.id); applyTransform(f.item, mul(inv(store.parentMatrix(maskF.item.id) || IDENTITY), W), false); return f.item; });
  const mask = items.pop()!;
  items.forEach(i => (i.clip = true));
  const g = newGroup([mask, ...items], 'Clip group');
  parent.push(g);
  store.selection = [g.id]; store.commit('Make clipping group'); store.emit('selection');
}

// ---------- rasterize ----------
export async function rasterizeSelection(scale = 2) {
  const fs = sortedSelection(); if (!fs.length) return;
  const b = store.selectionBounds(); if (!b) return;
  const pad = 40;
  const box = { x: Math.floor(b.x - pad), y: Math.floor(b.y - pad), w: Math.ceil(b.w + pad * 2), h: Math.ceil(b.h + pad * 2) };
  const svg = pageToSVG(store.doc, store.page, { bg: false, only: new Set(store.selection), box });
  const url = await svgToPng(svg, box.w * scale, box.h * scale);
  const aid = uid('A'); store.doc.assets[aid] = url;
  const img = newImage(aid, box.w, box.h); img.m = [1, 0, 0, 1, box.x, box.y]; img.name = 'Bitmap';
  const top = fs[fs.length - 1];
  const P = store.parentMatrix(top.item.id);
  img.m = mul(inv(P), img.m);
  top.parent.splice(top.parent.indexOf(top.item) + 1, 0, img);
  fs.forEach(f => store.remove(f.item.id));
  store.selection = [img.id];
  store.assetsChanged();
  store.commit('Convert to bitmap'); store.emit('selection');
}
export function svgToCanvas(svg: string, w: number, h: number, bg?: string | null): Promise<HTMLCanvasElement> {
  return new Promise((res, rej) => {
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    img.onload = () => {
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
      const ctx = c.getContext('2d')!;
      if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, c.width, c.height); }
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url); res(c);
    };
    img.onerror = e => { URL.revokeObjectURL(url); rej(e); };
    img.src = url;
  });
}
export async function svgToPng(svg: string, w: number, h: number) { return (await svgToCanvas(svg, w, h)).toDataURL('image/png'); }

// ---------- misc ----------
export function selectionWorldBounds(): Rect | null { return store.selectionBounds(); }
export function bakeTransform() {
  store.selected().forEach(it => applyTransform(it, [...IDENTITY] as Mat));
  store.commit('Apply transform');
}
export function setShapeMeta(fn: (it: PathItem) => void, label: string) {
  store.selectedPaths().forEach(fn); store.commit(label);
}
export function pathBoundsLocal(it: PathItem) { return subBounds(itemSub(it)); }
export { apv, parseColor };

let toastFn: (m: string) => void = m => console.log(m);
export function setToast(fn: (m: string) => void) { toastFn = fn; }
export function toast(m: string) { toastFn(m); }
