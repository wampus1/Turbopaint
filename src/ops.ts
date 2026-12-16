import { store } from './store';
import { plane as perspPlane, planeAt, pageToPlane, planeToPage, mapSub } from './perspective';
import { patternOntoPlane } from './persppattern';
import { Item, PathItem, Mat, Effect, IDENTITY, SubPath, GroupItem, newGroup, cloneItem, newPath, solid, NONE, Paint, newLayer, Layer, uid, newImage, TextItem, newPage, EffectType } from './model';
import { mul, inv, translate, scaleM, rotateM, decompose, transformSub, itemSub, toPaper, fromPaper, paper, apv, Rect, shapeToSub, subBounds, simplifyTo } from './geom';
import { PaperOffset } from 'paperjs-offset';
import { uniteInWorkers, inWorker, toGeo, fromGeo, workersAvailable } from './boolpool';
import { busy } from './busy';
import { traceAlpha } from './trace';
import { shade, parseColor, normHex, mix } from './color';
import { newEffect } from './effects';
import { newModifier, profileStr, bodyParts, bodyPart as bodyPartOf, bodyEdge, drawSub, profileAt, BodyPart } from './modifiers';
import { pageToSVG } from './render';

// ---------- transforms ----------
/** Applies matrix M (expressed in the item's parent space) to an item, baking it into geometry where possible. */
/** Moves a pattern paint along with geometry that is being re-expressed by matrix M. */
export function transformPaint(p: Paint, M: Mat) {
  if (p.t !== 'pattern') return;
  const q = { x: M[0] * p.x + M[2] * p.y + M[4], y: M[1] * p.x + M[3] * p.y + M[5] };
  p.x = q.x; p.y = q.y;
  p.a = (((p.a + (Math.atan2(M[1], M[0]) * 180) / Math.PI) % 360) + 360) % 360;
  p.s *= Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2])) || 1;
}
export function applyTransform(it: Item, M: Mat, scaleStrokes = store.opts.scaleStrokes) {
  const det = Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2]));
  if (it.type === 'path') {
    // a plain move only changes where the path sits: keep its points (and everything cached on them: path
    // data, JSON, bounds), so moving a long brush stroke, or a whole drawing, costs next to nothing
    if (M[0] === 1 && M[1] === 0 && M[2] === 0 && M[3] === 1 && !it.shape) { it.m = mul(M, it.m); return; }
    const full = mul(M, it.m);
    const movePaints = (T: Mat) => { transformPaint(it.fill, T); transformPaint(it.stroke, T); };
    if (scaleStrokes) it.sw *= det;
    if (it.shape) {
      const d = decompose(full);
      const orth = Math.abs(full[0] * full[2] + full[1] * full[3]) < 1e-6 * (d.sx * d.sx + 1);
      const s = it.shape;
      if (orth && (s.k === 'rect' || s.k === 'ellipse' || s.k === 'arrow' || s.k === 'heart' || s.k === 'bubble')) {
        // a mirror stays a mirror (a flip in the placement, like polygons), not a half turn with a negative size:
        // what's drawn inside (gradients, effects such as a drop shadow's direction) stays the right way round
        s.w *= Math.abs(d.sx); s.h *= Math.abs(d.sy);
        movePaints([Math.abs(d.sx), 0, 0, Math.abs(d.sy), 0, 0]);
        const c = Math.cos(d.rot), sn = Math.sin(d.rot), fl = d.sx * d.sy < 0 ? -1 : 1;
        it.m = [c, sn, -sn * fl, c * fl, full[4], full[5]];
        return;
      }
      if (orth && Math.abs(d.sx - Math.abs(d.sy)) < 1e-6 && (s.k === 'polygon' || s.k === 'star')) {
        s.r *= d.sx; if (s.k === 'star') s.ir *= d.sx;
        s.cr *= d.sx;
        movePaints([d.sx, 0, 0, Math.abs(d.sy), 0, 0]);
        const c = Math.cos(d.rot), sn = Math.sin(d.rot), fl = d.sy < 0 ? -1 : 1;
        it.m = [c, sn, -sn * fl, c * fl, full[4], full[5]];
        return;
      }
      it.sub = shapeToSub(s); delete it.shape;
    }
    it.sub = transformSub(it.sub, full);
    movePaints(full);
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
  for (const id of withClipRuns(ids)) { const it = store.get(id); if (it) applyTransform(it, worldToParent(id, W)); }
}

// ---------- clip runs (shading attached to a base shape) ----------
/** The run of clip=true items directly above parent[idx]; these are masked by it. */
export function clipRun(parent: Item[], idx: number): Item[] {
  const out: Item[] = [];
  if (!parent[idx] || parent[idx].clip) return out;
  for (let i = idx + 1; i < parent.length && parent[i].clip; i++) out.push(parent[i]);
  return out;
}
/** The base shape a clipped item is attached to (or the item itself). */
export function clipBaseId(id: string): string | null {
  const f = store.find(id); if (!f) return null;
  if (!f.item.clip) return id;
  for (let i = f.index - 1; i >= 0; i--) if (!f.parent[i].clip) return f.parent[i].id;
  return id;
}
/** Expands ids so every clip base brings its clipped shading along (document order, no duplicates). */
export function withClipRuns(ids: string[]): string[] {
  const set = new Set(ids);
  for (const id of ids) { const f = store.find(id); if (f) clipRun(f.parent, f.index).forEach(c => set.add(c.id)); }
  return set.size === ids.length ? ids : sortedItems([...set]).map(f => f.item.id);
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
/** Splits a list into blocks of [base, ...its clipped items]. */
function blocks(parent: Item[]): Item[][] {
  const out: Item[][] = [];
  for (const it of parent) { if (it.clip && out.length) out[out.length - 1].push(it); else out.push([it]); }
  return out;
}
export function arrange(dir: 'forward' | 'backward' | 'front' | 'back') {
  if (!store.selection.length) return;
  for (const [parent, idxs] of sameParentGroups(store.selection)) {
    const selItems = new Set(idxs.map(i => parent[i]));
    // bases move together with their shading
    const bl = blocks(parent);
    const selB = new Set(bl.filter(b => selItems.has(b[0])));
    if (selB.size) {
      let order = bl;
      if (dir === 'front' || dir === 'back') {
        const rest = bl.filter(b => !selB.has(b)), moved = bl.filter(b => selB.has(b));
        order = dir === 'front' ? [...rest, ...moved] : [...moved, ...rest];
      } else if (dir === 'forward') {
        for (let i = order.length - 2; i >= 0; i--) if (selB.has(order[i]) && !selB.has(order[i + 1])) [order[i], order[i + 1]] = [order[i + 1], order[i]];
      } else {
        for (let i = 1; i < order.length; i++) if (selB.has(order[i]) && !selB.has(order[i - 1])) [order[i], order[i - 1]] = [order[i - 1], order[i]];
      }
      parent.splice(0, parent.length, ...order.flat());
    }
    // selected shading pieces reorder within their own clip run
    const sel = new Set([...selItems].filter(i => i.clip));
    if (!sel.size) continue;
    for (const b of blocks(parent)) {
      const run = b.slice(1); if (!run.some(x => sel.has(x))) continue;
      let next = run;
      if (dir === 'front' || dir === 'back') {
        const rest = run.filter(x => !sel.has(x)), moved = run.filter(x => sel.has(x));
        next = dir === 'front' ? [...rest, ...moved] : [...moved, ...rest];
      } else if (dir === 'forward') {
        for (let i = next.length - 2; i >= 0; i--) if (sel.has(next[i]) && !sel.has(next[i + 1])) [next[i], next[i + 1]] = [next[i + 1], next[i]];
      } else {
        for (let i = 1; i < next.length; i++) if (sel.has(next[i]) && !sel.has(next[i - 1])) [next[i], next[i - 1]] = [next[i - 1], next[i]];
      }
      parent.splice(parent.indexOf(b[0]) + 1, run.length, ...next);
    }
  }
  store.commit('Arrange');
}

// ---------- group ----------
function sortedSelection(): { item: Item; parent: Item[]; index: number }[] { return sortedItems(store.selection); }
export function sortedItems(ids: string[]): { item: Item; parent: Item[]; index: number }[] {
  const fs = ids.map(id => store.find(id)).filter(Boolean) as NonNullable<ReturnType<typeof store.find>>[];
  // order by document order
  const order = new Map<Item, number>(); let k = 0;
  const visit = (items: Item[]) => items.forEach(i => { order.set(i, k++); if (i.type === 'group') visit(i.children); });
  store.page.layers.forEach(l => visit(l.items));
  return fs.sort((a, b) => order.get(a.item)! - order.get(b.item)!);
}
export function group() {
  const fs = sortedItems(withClipRuns(store.selection)); if (fs.length < 1) return;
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
export function copy() { store.clipboard = sortedItems(withClipRuns(store.selection)).map(f => cloneItem(f.item, false)); }
export function cut() { copy(); del('Cut'); }
export function paste(inPlace = false) {
  if (!store.clipboard.length) return;
  const items = store.clipboard.map(i => cloneItem(i));
  const container = store.scopeContainer();
  items.forEach(i => { if (!inPlace) applyTransform(i, translate(10, 10), false); container.push(i); });
  store.clipboard = items.map(i => cloneItem(i, false));
  store.selection = items.filter(i => !i.clip).map(i => i.id);
  if (!store.selection.length) store.selection = items.map(i => i.id);
  store.commit('Paste'); store.emit('selection');
}
export function del(label = 'Delete') {
  if (!store.selection.length) return;
  withClipRuns(store.selection).forEach(id => store.remove(id));
  store.selection = [];
  store.commit(label); store.emit('selection');
}
export function duplicate() {
  const fs = sortedSelection(); if (!fs.length) return;
  const M = store.lastDup || translate(12, 12);
  const ids: string[] = [];
  for (const f of fs) {
    const run = clipRun(f.parent, f.parent.indexOf(f.item));
    const copies = [f.item, ...run].map(x => { const c = cloneItem(x); applyTransform(c, worldToParent(x.id, M), false); return c; });
    const last = run.length ? run[run.length - 1] : f.item;
    f.parent.splice(f.parent.indexOf(last) + 1, 0, ...copies);
    ids.push(copies[0].id);
  }
  store.selection = ids;
  store.commit('Duplicate'); store.emit('selection');
}
export function selectAll() {
  store.select(store.scopeContainer().filter(i => i.visible && !i.locked).map(i => i.id));
}
/** What "Select same" compares: an object's value for that property (null: it doesn't have one). */
const SAME: Record<string, (i: Item) => string | null> = {
  fill: i => ('fill' in i ? JSON.stringify((i as PathItem).fill) : null),
  stroke: i => ('stroke' in i ? JSON.stringify((i as PathItem).stroke) + '|' + (i as PathItem).sw : null),
  colour: i => ('fill' in i ? JSON.stringify((i as PathItem).fill) : null), // either fill or outline (see below)
  kind: i => i.type === 'path' ? 'path:' + ((i as PathItem).shape?.k || 'free') : i.type,
  effects: i => i.fx.length ? i.fx.filter(f => f.on).map(f => f.type + (f.type === 'custom' ? ':' + f.p.ref : '')).sort().join(',') : null,
  look: i => JSON.stringify([(i as any).fill, (i as any).stroke, (i as any).sw, i.opacity, i.blend, i.fx.map(f => [f.type, f.p])]),
  opacity: i => i.opacity.toFixed(2) + '|' + (i.blend || 'normal'),
  name: i => i.name.replace(/\s*\d+$/, ''),
  size: i => { const b = store.bounds(i.id); return b ? Math.round(b.w) + 'x' + Math.round(b.h) : null; },
};
/** Selects everything (in scope, on every layer) that matches the selected object in one property. */
export function selectSame(prop: keyof typeof SAME | 'fill' | 'stroke') {
  const s = store.selected()[0]; if (!s) return;
  const f = SAME[prop]; const key = f(s); if (key === null) return;
  const anyColour = prop === 'colour' ? new Set([JSON.stringify((s as any).fill), JSON.stringify((s as any).stroke)].filter(x => x && x !== '{"t":"none"}')) : null;
  const ids: string[] = [];
  const visit = (list: Item[]) => list.forEach(i => {
    if (!i.visible || i.locked) return;
    const hit = anyColour ? anyColour.has(JSON.stringify((i as any).fill)) || anyColour.has(JSON.stringify((i as any).stroke)) : f(i) === key;
    if (hit) ids.push(i.id);
  });
  if (store.scope) visit(store.scopeContainer()); else store.page.layers.forEach(l => { if (l.visible !== false && !l.locked) visit(l.items); });
  store.select(ids);
  toast(`${ids.length} selected`);
}
export function invertSelection() {
  const sel = new Set(store.selection);
  store.select(store.scopeContainer().filter(i => !sel.has(i.id) && i.visible && !i.locked).map(i => i.id));
}

// ---------- align ----------
export function align(how: 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom', toArtboard = false) {
  const ids = store.selection; if (!ids.length) return;
  // Align to (Object → Align): the selection's box, the page, or the key object (the first one selected, which stays put)
  const to = (store.opts as any).alignTo || 'selection';
  const key = to === 'key' && ids.length > 1 ? ids[0] : null;
  const ref: Rect = toArtboard || ids.length === 1 || to === 'page' ? { x: 0, y: 0, w: store.page.w, h: store.page.h } : key ? store.bounds(key)! : store.selectionBounds()!;
  for (const id of ids) {
    if (id === key) continue;
    const b = store.bounds(id); if (!b) continue;
    let dx = 0, dy = 0;
    if (how === 'left') dx = ref.x - b.x; if (how === 'right') dx = ref.x + ref.w - b.x - b.w; if (how === 'hcenter') dx = ref.x + ref.w / 2 - b.x - b.w / 2;
    if (how === 'top') dy = ref.y - b.y; if (how === 'bottom') dy = ref.y + ref.h - b.y - b.h; if (how === 'vcenter') dy = ref.y + ref.h / 2 - b.y - b.h / 2;
    transformSelection(translate(dx, dy), [id]);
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
    transformSelection(axis === 'h' ? translate(d, 0) : translate(0, d), [x.id]);
    pos += (axis === 'h' ? x.b.w : x.b.h) + gap;
  }
  store.commit('Distribute');
}

// ---------- boolean / path ops ----------
function pathsInParentSpace(items: PathItem[]) { return items.map(it => toPaper(itemSub(it), it.m, it.rule)); }
function selectedPathsOrdered(): { item: PathItem; parent: Item[] }[] {
  const all = sortedSelection().filter(f => f.item.type === 'path') as any[];
  // shading pieces ride along with their base; don't treat them as operands
  const bases = all.filter(f => !f.item.clip);
  return bases.length >= 2 ? bases : all;
}
type BoolOp = 'unite' | 'subtract' | 'intersect' | 'exclude' | 'divide';
/**
 * `united`: the union of the operands, already computed (in the background workers): the operation is then
 * finished right away. Big unions start that background work and return; the result is applied when it's in.
 */
export function booleanOp(op: BoolOp, united?: { g: paper.PathItem; pieces: Map<Item, paper.PathItem | null> }, onAsync?: (p: Promise<boolean>) => void) {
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
  // shapes lying wholly inside another (eyes, markings, details inside a body) add nothing to a union: leave
  // them out of the geometry (they're still merged away like the rest)
  const unionGeoms = op === 'unite' && !united ? withoutContained(geoms) : geoms;
  if (op === 'unite' && !united && workersAvailable()) {
    // a big union (many detailed shapes) is computed by background workers, several at once, while the
    // app stays responsive; nothing is changed until it's done
    let segs = 0; for (const f of fs) for (const s of itemSub(f.item)) segs += s.pts.length;
    if (segs > 3000) {
      const sel = store.selection.slice(), ep = store.dataEpoch;
      const ui = busy(`Merging ${fs.length} shapes…`);
      const job = (async () => {
        try {
          const u = await uniteInWorkers(unionGeoms.map(toGeo), f => ui.set(f * 0.85));
          const g = fuseGeoms(unionGeoms, undefined, fromGeo(u));
          // each shading piece clipped to the merged shape, in parallel too
          const pieces = new Map<Item, paper.PathItem | null>();
          await Promise.all(shadingOf(fs, P0).map(async sh => {
            if (!sh.g) return;
            const near = nearPart(g, sh.g);
            pieces.set(sh.item, near ? fromGeo(await inWorker('intersect', toGeo(sh.g), toGeo(near))) : null);
          }));
          ui.done();
          if (store.dataEpoch !== ep || store.selection.join() !== sel.join()) return false;
          booleanOp('unite', { g, pieces });
          return true;
        } catch {
          ui.done();
          if (store.dataEpoch !== ep || store.selection.join() !== sel.join()) return false;
          booleanOp('unite', { g: uniteAll(geoms), pieces: new Map() });
          return true;
        }
      })();
      onAsync?.(job);
      return;
    }
  }
  // gather the clipped shading of every operand so it survives the operation
  const shading = shadingOf(fs, P0);
  shading.forEach(sh => store.remove(sh.item.id));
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
    else if (op === 'unite') g = united ? united.g : fuseGeoms(unionGeoms);
    else for (let i = 1; i < geoms.length; i++) g = (g as any)[op](geoms[i]);
    results = [{ g, style: op === 'unite' ? mergedStyle(fs.map(f => f.item), fs[0].item) : op === 'intersect' || op === 'exclude' ? fs[fs.length - 1].item : fs[0].item }];
  }
  const baseAt = parent.indexOf(fs[0].item);
  fs.forEach(f => store.remove(f.item.id));
  const ids: string[] = [];
  let at = Math.max(0, Math.min(baseAt >= 0 ? baseAt : baseIdx, parent.length));
  results.forEach((r, ri) => {
    const sub = fromPaper(r.g); if (!sub.length) return;
    const st = r.style;
    const it = newPath(sub, clonePaint(st.fill), clonePaint(st.stroke), st.sw, op === 'divide' ? 'Piece' : st.name);
    it.cap = st.cap; it.join = st.join; it.opacity = st.opacity; it.blend = st.blend; it.fx = st.fx.map(e => ({ ...e, id: uid('fx'), p: { ...e.p } }));
    parent.splice(at++, 0, it);
    ids.push(it.id);
    // re-attach shading: clip each piece to this result and merge pieces that share a look
    const merged = new Map<string, PathItem>();
    for (const sh of shading) {
      if (!sh.g) { if (ri === 0) { const c = cloneItem(sh.item); c.clip = true; parent.splice(at++, 0, c); } continue; }
      let piece: paper.PathItem;
      if (united && united.pieces.has(sh.item)) { const pc = united.pieces.get(sh.item); if (!pc) continue; piece = pc; }
      else { const near = nearPart(r.g, sh.g); if (!near) continue; piece = sh.g.intersect(near); }
      if (Math.abs((piece as any).area || 0) < 0.5) continue;
      const src = sh.item as PathItem;
      const key = JSON.stringify([src.fill, src.stroke, src.sw, src.blend, src.opacity, src.fx.map(e => [e.type, e.on, e.p])]);
      const prev = merged.get(key);
      if (prev) { prev.sub = fromPaper(toPaper(prev.sub, undefined, prev.rule).unite(piece)); continue; }
      const c = cloneItem(src); c.sub = fromPaper(piece); delete c.shape; c.m = [...IDENTITY] as Mat; c.clip = true;
      merged.set(key, c);
      parent.splice(at++, 0, c);
    }
  });
  store.selection = ids;
  store.commit({ unite: 'Union', subtract: 'Subtract', intersect: 'Intersect', exclude: 'Exclude', divide: 'Divide' }[op]);
  store.emit('selection');
}
/** The clipped shading of the operands, in the first operand's parent space. */
function shadingOf(fs: { item: Item; parent: Item[] }[], P0: Mat): { item: Item; g: paper.PathItem | null }[] {
  const out: { item: Item; g: paper.PathItem | null }[] = [];
  for (const f of fs) {
    for (const c of clipRun(f.parent, f.parent.indexOf(f.item))) {
      const local = mul(inv(P0), store.worldMatrix(c.id));
      out.push({ item: c, g: c.type === 'path' ? toPaper(itemSub(c), local, c.rule) : null });
    }
  }
  return out;
}
/** The pieces of shape `g` near `of` (a merged costume can have hundreds of curves), or null if none. */
function nearPart(g: paper.PathItem, of: paper.PathItem): paper.PathItem | null {
  if (!of.bounds.intersects(g.bounds)) return null;
  if (!(g instanceof paper.CompoundPath) || g.children.length <= 4) return g;
  const sb = of.bounds, kids = (g.children as paper.Path[]).filter(c => c.bounds.intersects(sb));
  if (!kids.length) return null;
  if (kids.length === g.children.length) return g;
  const c = new paper.CompoundPath({ children: kids.map(k => k.clone({ insert: false })), insert: false } as any) as paper.PathItem;
  c.fillRule = g.fillRule;
  return c;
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
  if (p.t === 'pattern') return p.c || '#888888ff';
  return '#888888ff';
}
export type ShadeStyle = 'solid' | 'soft' | 'hatch' | 'crosshatch' | 'dots' | 'stipple';
export interface AutoShadeOpts {
  angle: number; depth: number; amount: number; mode: 'shadow' | 'light' | 'both' | 'rim'; soft: number; blend: string; hueShift: number;
  together: boolean; cast: boolean; unified: boolean; style: ShadeStyle;
}
export const autoShadeDefaults: AutoShadeOpts = { angle: 135, depth: 12, amount: 0.4, mode: 'both', soft: 0, blend: 'normal', hueShift: 1, together: true, cast: true, unified: false, style: 'solid' };
/** Neutral tones used when shading should read the same across differently coloured shapes. */
export const unifiedShadow = (amount: number) => mix('#ffffffff', '#3b2d6bff', Math.min(1, amount * 1.4));
export const unifiedLight = (amount: number) => mix('#000000ff', '#fff2c8ff', Math.min(1, amount * 1.6));
export function styleEffects(style: ShadeStyle, soft: number): Effect[] {
  const fx: Effect[] = [];
  if (soft > 0) fx.push({ ...newEffect('blur'), p: { r: soft } });
  const pat = (pattern: string, size: number, thickness: number) => { const e = newEffect('pattern'); e.p = { ...e.p, pattern, mode: 'cut out', size, thickness }; return e; };
  if (style === 'hatch') fx.push(pat('diagonal', 9, 0.3));
  if (style === 'crosshatch') fx.push(pat('crosshatch', 11, 0.24));
  if (style === 'dots') fx.push(pat('dots', 9, 0.45));
  if (style === 'stipple') { const e = newEffect('stipple'); e.p = { ...e.p, density: 0.5, scale: 1.2 }; fx.push(e); }
  return fx;
}
/** Inserts a shading piece (given in page space) into the clip run above `base`, merging with a matching piece. */
export function addShadePiece(base: Item, gWorld: paper.PathItem, color: string | Paint, o: { blend: string; fx: Effect[]; name: string }): string | null {
  if (Math.abs((gWorld as any).area || 0) < 0.5) return null;
  const f = store.find(base.id); if (!f) return null;
  const g = gWorld.clone({ insert: false } as any) as paper.PathItem;
  g.transform(new paper.Matrix(inv(store.parentMatrix(base.id)) as any));
  const fxKey = JSON.stringify(o.fx.map(e => [e.type, e.p]));
  const paint: Paint = typeof color === 'string' ? solid(color) : JSON.parse(JSON.stringify(color));
  const same = (p: Paint) => p.t === 'solid' && paint.t === 'solid' ? normHex(p.c) === normHex(paint.c) : JSON.stringify(p) === JSON.stringify(paint);
  let idx = f.index + 1;
  for (; idx < f.parent.length && f.parent[idx].clip; idx++) {
    const c = f.parent[idx];
    if (c.type === 'path' && c.name === o.name && same(c.fill) && c.blend === o.blend && JSON.stringify(c.fx.map(e => [e.type, e.p])) === fxKey) {
      c.sub = fromPaper(toPaper(itemSub(c), c.m, c.rule).unite(g)); delete c.shape; c.m = [...IDENTITY] as Mat;
      return c.id;
    }
  }
  const s = newPath(fromPaper(g), paint, NONE, 0, o.name);
  s.clip = true; s.blend = o.blend as any; s.fx = o.fx.map(e => ({ ...e, id: uid('fx'), p: { ...e.p } }));
  f.parent.splice(idx, 0, s);
  return s.id;
}
/** Generates cel-style shadow / highlight shapes clipped inside each selected shape. */
export function autoShade(o: AutoShadeOpts) {
  const ps = sortedItems(store.selection).map(f => f.item).filter(i => i.type === 'path' && i.fill.t !== 'none' && !i.clip) as PathItem[];
  if (!ps.length) { toast('Select filled shapes to shade'); return; }
  const rad = (o.angle * Math.PI) / 180;
  const L = { x: Math.cos(rad), y: -Math.sin(rad) }; // towards the light (screen y down)
  // soft: painterly volume: wider pieces blurred into smooth gradients (the blur stays inside each shape)
  const soft = o.style === 'soft';
  const d = soft ? o.depth * 1.8 : o.depth;
  const blurR = soft ? Math.max(o.soft, o.depth * 0.75) : 0;
  const geoms = ps.map(it => toPaper(itemSub(it), store.worldMatrix(it.id), it.rule));
  const together = o.together && ps.length > 1;
  const U = together ? geoms.reduce((a, b) => a.unite(b)) : null;
  const shift = (g: paper.PathItem, k: number) => { const c = g.clone({ insert: false } as any) as paper.PathItem; c.translate(new paper.Point(L.x * d * k, L.y * d * k)); return c; };
  const inset = (g: paper.PathItem, by: number) => {
    try { const r = PaperOffset.offset(g as any, -by, { join: 'round', insert: false } as any) as any; if (r && Math.abs(r.area || 0) > 1) return r as paper.PathItem; } catch { /* keep */ }
    return g;
  };
  const fx = soft ? [{ ...newEffect('blur'), p: { r: +blurR.toFixed(1) } }] : styleEffects(o.style, o.soft);
  const grow = (g: paper.PathItem, by: number) => { try { const r = PaperOffset.offset(g as any, by, { join: 'round', insert: false } as any) as any; if (r && Math.abs(r.area || 0) > 1) return r as paper.PathItem; } catch { /* keep */ } return g; };
  const made: string[] = [];
  const push = (id: string | null) => { if (id) made.push(id); };
  ps.forEach((it, i) => {
    const G = geoms[i], form = U || G;
    const baseC = basePaintColor(it.fill);
    const sc = o.unified ? unifiedShadow(o.amount) : shade(baseC, -o.amount, o.hueShift);
    const lc = o.unified ? unifiedLight(o.amount) : shade(baseC, o.amount, o.hueShift);
    const sBlend = o.unified ? 'multiply' : o.blend, lBlend = o.unified ? 'screen' : o.blend;
    if (o.mode === 'shadow' || o.mode === 'both') {
      // soft: the shadow piece runs past the outline (it is clipped by the shape), so the blur keeps full
      // strength at the edge instead of fading out there
      let sh = soft ? grow(G, blurR * 2).intersect(grow(form, blurR * 2).subtract(shift(form, 1))) : G.intersect(form.subtract(shift(form, 1)));
      // shapes in front cast a shadow onto this one
      if (together && o.cast) for (let j = i + 1; j < ps.length; j++) {
        const T = geoms[j];
        if (!T.bounds.intersects(G.bounds.expand(d * 2))) continue;
        sh = sh.unite(G.intersect(shift(T, -0.7)).subtract(T));
      }
      push(addShadePiece(it, sh, sc, { blend: sBlend, fx, name: 'Shadow' }));
    }
    if (o.mode === 'light' || o.mode === 'both') {
      const inner = inset(form, Math.max(1.5, d * 0.3));
      push(addShadePiece(it, G.intersect(inner.subtract(shift(inner, -0.8))), lc, { blend: lBlend, fx, name: 'Highlight' }));
    }
    if (o.mode === 'rim') {
      const k = Math.max(2, d * 0.25) / d;
      push(addShadePiece(it, G.intersect(form.subtract(shift(form, -k))), o.unified ? unifiedLight(Math.min(1, o.amount + 0.3)) : shade(baseC, Math.min(1, o.amount + 0.4), o.hueShift), { blend: lBlend, fx, name: 'Rim light' }));
    }
  });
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
  if (it.type === 'symbol') return;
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
  const visit = (it: Item) => { if (it.type === 'group') it.children.forEach(visit); else if (it.type !== 'image' && it.type !== 'symbol') { it.fill = map(it.fill); it.stroke = map(it.stroke); } };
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
/** A new adjustment layer at the top: its effects (here a colour adjustment to start from) apply to everything below. */
export function addAdjustmentLayer(type: EffectType = 'adjust') {
  const p = store.page;
  const l = newLayer('Adjustments');
  l.adjust = true; l.fx.push(newEffect(type));
  p.layers.push(l);
  store.activeLayer = l.id; store.scope = null; store.select([]);
  store.commit('New adjustment layer');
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
  for (const f of sortedItems(withClipRuns(store.selection))) {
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
export function bakeTransform() {
  store.selected().forEach(it => applyTransform(it, [...IDENTITY] as Mat));
  store.commit('Apply transform');
}
export { apv, parseColor };

let toastFn: (m: string) => void = m => console.log(m);
export function setToast(fn: (m: string) => void) { toastFn = fn; }
export function toast(m: string) { toastFn(m); }

// ---------- blend (morph between two shapes) ----------
const lerpC = (a: string, b: string, t: number) => mix(a, b, t);
const clearOf = (c: string) => normHex(c).slice(0, 7) + '00';
function lerpPaint(a: Paint, b: Paint, t: number): Paint {
  if (a.t === 'solid' && b.t === 'solid') return solid(lerpC(a.c, b.c, t));
  if (a.t === 'none' && b.t === 'none') return NONE;
  // fading in/out of "no paint" goes through transparency instead of jumping to a solid colour
  if (a.t === 'none') { const cb = basePaintColor(b); return solid(lerpC(clearOf(cb), cb, t)); }
  if (b.t === 'none') { const ca = basePaintColor(a); return solid(lerpC(ca, clearOf(ca), t)); }
  return solid(lerpC(basePaintColor(a), basePaintColor(b), t));
}
const lerpN = (a: number, b: number, t: number) => a + (b - a) * t;
const signedArea = (pts: { x: number; y: number }[]) => { let s = 0; for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; s += p.x * q.y - q.x * p.y; } return s / 2; };
function reverseSub(sb: SubPath): SubPath { return { closed: sb.closed, pts: sb.pts.slice().reverse().map(n => ({ ...n, ix: n.ox, iy: n.oy, ox: n.ix, oy: n.iy })) }; }
/** Rotates a closed sub-path's start node so it lines up best with `ref` (relative to their centres). */
function alignStart(sb: SubPath, ref: SubPath): SubPath {
  if (!sb.closed) {
    const d0 = Math.hypot(sb.pts[0].x - ref.pts[0].x, sb.pts[0].y - ref.pts[0].y), d1 = Math.hypot(sb.pts[sb.pts.length - 1].x - ref.pts[0].x, sb.pts[sb.pts.length - 1].y - ref.pts[0].y);
    return d1 < d0 ? reverseSub(sb) : sb;
  }
  if (Math.sign(signedArea(sb.pts)) !== Math.sign(signedArea(ref.pts))) sb = reverseSub(sb);
  const c = (x: SubPath) => { const b = subBounds([x]) || { x: 0, y: 0, w: 0, h: 0 }; return { x: b.x + b.w / 2, y: b.y + b.h / 2 }; };
  const ca = c(ref), cb = c(sb), n = sb.pts.length;
  let best = 0, bestD = Infinity;
  for (let r = 0; r < n; r++) {
    let d = 0;
    for (let i = 0; i < ref.pts.length; i++) { const q = sb.pts[(Math.round(i * n / ref.pts.length) + r) % n]; d += Math.hypot(ref.pts[i].x - ca.x - (q.x - cb.x), ref.pts[i].y - ca.y - (q.y - cb.y)); }
    if (d < bestD) { bestD = d; best = r; }
  }
  return { closed: true, pts: sb.pts.map((_, i) => sb.pts[(i + best) % n]) };
}
/** Evenly spaced points along a sub-path (corner nodes are always included so sharp shapes stay sharp). */
function resample(sb: SubPath, n: number): { x: number; y: number }[] {
  const p = toPaper([sb]) as paper.Path;
  const len = p.length || 1, out: { x: number; y: number }[] = [];
  const cnt = sb.closed ? n : n - 1;
  for (let i = 0; i <= cnt - (sb.closed ? 1 : 0); i++) { const q = p.getPointAt(Math.min(len, (i / cnt) * len)) || p.firstSegment.point; out.push({ x: q.x, y: q.y }); }
  return out;
}
function morphSub(a: SubPath, b: SubPath, t: number, N: number): SubPath {
  if (a.pts.length === b.pts.length && a.closed === b.closed) {
    // same structure: interpolate points and handles directly (keeps corners and curves exact)
    return { closed: a.closed, pts: a.pts.map((p, i) => { const q = b.pts[i]; return { x: lerpN(p.x, q.x, t), y: lerpN(p.y, q.y, t), ix: lerpN(p.ix, q.ix, t), iy: lerpN(p.iy, q.iy, t), ox: lerpN(p.ox, q.ox, t), oy: lerpN(p.oy, q.oy, t), k: p.k === q.k ? p.k : 'corner' }; }) };
  }
  const pa = resample(a, N), pb = resample(b, N);
  const closed = a.closed && b.closed;
  const pts = pa.map((p, i) => ({ x: lerpN(p.x, pb[i].x, t), y: lerpN(p.y, pb[i].y, t), ix: 0, iy: 0, ox: 0, oy: 0, k: 'corner' as const }));
  const path = toPaper([{ closed, pts }]) as paper.Path;
  simplifyTo(path, 0.15);
  return fromPaper(path)[0] || { closed, pts };
}
function lerpEffects(a: Effect[], b: Effect[], t: number): Effect[] {
  return a.map((f, i) => {
    const g = b[i];
    const out: Effect = { ...f, id: uid('fx'), p: { ...f.p } };
    if (g && g.type === f.type) for (const k of Object.keys(f.p)) {
      const u = f.p[k], v = g.p[k];
      if (typeof u === 'number' && typeof v === 'number') out.p[k] = lerpN(u, v, t);
      else if (typeof u === 'string' && typeof v === 'string' && /^#[0-9a-f]{3,8}$/i.test(u) && /^#[0-9a-f]{3,8}$/i.test(v)) out.p[k] = mix(u, v, t);
    }
    return out;
  });
}
/** Matches up the sub-paths of two shapes (in the space given by `Pi`) for morphing. */
function morphPairs(A: PathItem, B: PathItem, Pi: Mat): { pairs: [SubPath, SubPath][]; N: number } | null {
  const sa = transformSub(itemSub(A), mul(Pi, store.worldMatrix(A.id))).filter(x => x.pts.length > 1);
  let sbs = transformSub(itemSub(B), mul(Pi, store.worldMatrix(B.id))).filter(x => x.pts.length > 1);
  if (!sa.length || !sbs.length) return null;
  // pair sub-paths by size (biggest first); extra ones morph toward the other shape's last match
  const big = (l: SubPath[]) => l.map(x => ({ x, a: Math.abs(signedArea(x.pts)) + ((b => b ? b.w * b.h * 0.001 : 0)(subBounds([x]))) })).sort((p, q) => q.a - p.a).map(o => o.x);
  const la = big(sa); sbs = big(sbs);
  const n = Math.max(la.length, sbs.length);
  const pairs: [SubPath, SubPath][] = [];
  for (let i = 0; i < n; i++) { const a = la[Math.min(i, la.length - 1)], b = sbs[Math.min(i, sbs.length - 1)]; pairs.push([a, alignStart(b, a)]); }
  const N = Math.min(160, Math.max(48, ...pairs.map(([a, b]) => Math.max(a.pts.length, b.pts.length) * 8)));
  return { pairs, N };
}
/** World-space outlines of the in-between steps, for previewing a blend before it is made. */
export function blendPreview(aId: string, bId: string, steps: number): SubPath[][] {
  const A = store.get(aId), B = store.get(bId);
  if (!A || !B || A.type !== 'path' || B.type !== 'path') return [];
  const mp = morphPairs(A, B, [...IDENTITY] as Mat); if (!mp) return [];
  const out: SubPath[][] = [];
  for (let s = 1; s <= steps; s++) out.push(mp.pairs.map(([a, b]) => morphSub(a, b, s / (steps + 1), Math.min(mp.N, 64))));
  return out;
}
/** Creates `steps` intermediate shapes morphing from the lower selected shape to the upper one. */
export function blendShapes(steps = 6, ids = store.selection, opt: { ease?: number; spine?: string } = {}) {
  const ease = opt.ease || 0;
  // easing bunches the steps towards one end (positive: towards the second shape)
  const warpT = (t: number) => (ease > 0 ? Math.pow(t, 1 + ease * 2) : ease < 0 ? 1 - Math.pow(1 - t, 1 - ease * 2) : t);
  // along a path: each step's middle goes onto the path (the spine), at its share of the way
  const spineIt = opt.spine ? store.get(opt.spine) as PathItem | null : null;
  const spinePath = spineIt && spineIt.type === 'path' ? (() => { const g = toPaper(itemSub(spineIt), store.worldMatrix(spineIt.id)) as any; return (g.children ? g.children[0] : g) as paper.Path; })() : null;
  const fs = sortedItems(ids).filter(f => f.item.type === 'path' && !f.item.clip) as { item: PathItem; parent: Item[]; index: number }[];
  if (fs.length < 2) { toast('Select two shapes to blend'); return; }
  const made: string[] = [];
  for (let k = 0; k < fs.length - 1; k++) {
    const A = fs[k], B = fs[k + 1];
    const Pi = inv(store.parentMatrix(A.item.id));
    const mp = morphPairs(A.item, B.item, Pi); if (!mp) continue;
    const { pairs, N } = mp;
    const g = newGroup([], 'Blend');
    const ca = subBounds(itemSub(A.item), store.worldMatrix(A.item.id)), cb = subBounds(itemSub(B.item), store.worldMatrix(B.item.id));
    for (let s = 1; s <= steps; s++) {
      const t = warpT(s / (steps + 1));
      const it = cloneItem(A.item);
      delete it.shape; delete it.wp; it.m = [...IDENTITY] as Mat; it.clip = false; it.name = `Step ${s}`;
      it.sub = pairs.map(([a, b]) => morphSub(a, b, t, N));
      if (spinePath && spinePath.length && ca && cb) {
        const at = spinePath.getPointAt(spinePath.length * t);
        if (at) {
          const mx = ca.x + ca.w / 2 + (cb.x + cb.w / 2 - ca.x - ca.w / 2) * t, my = ca.y + ca.h / 2 + (cb.y + cb.h / 2 - ca.y - ca.h / 2) * t;
          const d = apv(Pi, at.x - mx, at.y - my);
          it.sub = transformSub(it.sub, translate(d.x, d.y));
        }
      }
      it.fill = lerpPaint(A.item.fill, B.item.fill, t);
      it.stroke = lerpPaint(A.item.stroke, B.item.stroke, t);
      it.sw = lerpN(A.item.stroke.t === 'none' ? B.item.sw : A.item.sw, B.item.stroke.t === 'none' ? A.item.sw : B.item.sw, t);
      it.opacity = lerpN(A.item.opacity, B.item.opacity, t);
      it.fx = lerpEffects(A.item.fx.length >= B.item.fx.length ? A.item.fx : B.item.fx, A.item.fx.length >= B.item.fx.length ? B.item.fx : A.item.fx, A.item.fx.length >= B.item.fx.length ? t : 1 - t);
      g.children.push(it);
    }
    g.morph = { a: A.item.id, b: B.item.id, steps, ...(ease ? { ease } : {}), ...(spinePath ? { spine: opt.spine } : {}) };
    // place the blend between the two shapes (after A's shading)
    const ai = A.parent.indexOf(A.item);
    A.parent.splice(ai + 1 + clipRun(A.parent, ai).length, 0, g);
    made.push(g.id);
  }
  store.commit('Blend shapes');
  return made;
}

// ---------- round corners on any path ----------
/** Rounds every sharp corner point of the selected paths (live shapes just get their radius set). */
export function roundCorners(radius: number) {
  const ps = store.selectedPaths(); if (!ps.length) { toast('Select a path first'); return; }
  for (const it of ps) {
    if (it.shape && it.shape.k === 'rect') { it.shape.r = [radius, radius, radius, radius]; continue; }
    if (it.shape && (it.shape.k === 'polygon' || it.shape.k === 'star')) { it.shape.cr = radius; continue; }
    if (it.shape) { it.sub = shapeToSub(it.shape); delete it.shape; }
    it.sub = it.sub.map(sub => {
      const n = sub.pts.length; if (n < 3) return sub;
      const out: typeof sub.pts = [];
      sub.pts.forEach((p, i) => {
        const sharp = !p.ix && !p.iy && !p.ox && !p.oy;
        const end = !sub.closed && (i === 0 || i === n - 1);
        if (!sharp || end) { out.push(p); return; }
        const a = sub.pts[(i - 1 + n) % n], b = sub.pts[(i + 1) % n];
        // aim along the incoming / outgoing direction (respecting neighbouring handles)
        const da = { x: a.x + a.ox - p.x, y: a.y + a.oy - p.y }, db = { x: b.x + b.ix - p.x, y: b.y + b.iy - p.y };
        const la = Math.hypot(da.x, da.y) || 1, lb = Math.hypot(db.x, db.y) || 1;
        const r = Math.min(radius, Math.hypot(a.x - p.x, a.y - p.y) / 2, Math.hypot(b.x - p.x, b.y - p.y) / 2);
        if (r <= 0.01) { out.push(p); return; }
        const ua = { x: da.x / la, y: da.y / la }, ub = { x: db.x / lb, y: db.y / lb };
        const K = 0.5523;
        out.push({ x: p.x + ua.x * r, y: p.y + ua.y * r, ix: 0, iy: 0, ox: -ua.x * r * K, oy: -ua.y * r * K, k: 'corner' });
        out.push({ x: p.x + ub.x * r, y: p.y + ub.y * r, ix: -ub.x * r * K, iy: -ub.y * r * K, ox: 0, oy: 0, k: 'corner' });
      });
      return { closed: sub.closed, pts: out };
    });
  }
  store.commit('Round corners');
}

/** Blend along path: the selected blend's steps follow the selected path (select both). */
export function blendAlongPath() {
  const g = store.selected().find(i => i.type === 'group' && i.morph);
  const p = store.selected().find(i => i.type === 'path');
  if (!g || !p || g.type !== 'group' || !g.morph) { toast('Select a blend and the path it should follow'); return; }
  reblend(g.id, g.morph.steps, { spine: p.id });
}
/** Rebuilds a blend group with a new step count (when both source shapes still exist). */
export function reblend(groupId: string, steps: number, change: { ease?: number; spine?: string | null } = {}): string | null {
  const f = store.find(groupId); const g = f?.item;
  if (!f || !g || g.type !== 'group' || !g.morph) return null;
  const { a, b } = g.morph;
  if (!store.get(a) || !store.get(b)) { toast('The original shapes of this blend are gone'); return null; }
  const ease = change.ease ?? g.morph.ease ?? 0;
  const spine = change.spine === null ? undefined : change.spine ?? g.morph.spine;
  f.parent.splice(f.index, 1);
  const made = blendShapes(Math.max(1, Math.round(steps)), [a, b], { ease, spine: spine && store.get(spine) ? spine : undefined });
  const id = made?.[0] || null;
  if (id) { store.selection = [id]; store.emit('selection'); }
  return id;
}

// ---------- merging connected objects ----------
const absArea = (g: paper.PathItem | null) => Math.abs((g as any)?.area || 0);
const childCount = (g: paper.PathItem) => (g instanceof paper.CompoundPath ? g.children.length : 1);
/**
 * Union of many shapes, pairwise like a tournament (each union only meets shapes of similar size, instead
 * of every shape being merged into one ever-growing outline). Shapes that don't overlap anything are just
 * collected as extra pieces.
 */
/**
 * The shapes without those lying wholly inside another one (no crossing outlines and a point inside it):
 * those change nothing in a union. Bounds are checked first, so only nested candidates are tested.
 */
export function withoutContained(gs: paper.PathItem[]): paper.PathItem[] {
  if (gs.length < 3) return gs;
  const area = (g: paper.PathItem) => g.bounds.width * g.bounds.height;
  const order = gs.map((g, i) => ({ g, i, a: area(g) })).sort((x, y) => y.a - x.a);
  const drop = new Set<number>();
  for (let k = order.length - 1; k > 0; k--) {
    const A = order[k];
    let tests = 0;
    for (let j = 0; j < k && tests < 6; j++) {
      const B = order[j];
      if (drop.has(B.i) || !B.g.bounds.contains(A.g.bounds)) continue;
      tests++;
      try {
        if (!A.g.intersects(B.g) && B.g.contains(A.g.interiorPoint)) { drop.add(A.i); break; }
      } catch { /* keep it */ }
    }
  }
  return drop.size ? gs.filter((_, i) => !drop.has(i)) : gs;
}
export function uniteAll(gs: paper.PathItem[]): paper.PathItem {
  let list = gs.filter(Boolean);
  if (list.length <= 1) return list[0];
  while (list.length > 1) {
    const next: paper.PathItem[] = [];
    for (let i = 0; i < list.length; i += 2) next.push(i + 1 < list.length ? list[i].unite(list[i + 1]) : list[i]);
    list = next;
  }
  return list[0];
}
/**
 * Groups of a shape's pieces (outlines and holes) that come within 2·tol of each other, each with the pieces
 * lying inside them (their holes): only these can change when gaps up to tol are closed.
 */
function nearClusters(g: paper.PathItem, tol: number): paper.Path[][] {
  const kids = (g instanceof paper.CompoundPath ? g.children : []) as paper.Path[];
  if (kids.length < 2) return [];
  const reach = tol * 2, cell = reach;
  const bounds = kids.map(k => k.bounds);
  // candidate pairs by expanded bounds first (cheap)
  const near = (i: number, j: number) => bounds[i].expand(reach).intersects(bounds[j]);
  let any = false;
  for (let i = 0; i < kids.length && !any; i++) for (let j = i + 1; j < kids.length; j++) if (near(i, j)) { any = true; break; }
  if (!any) return [];
  // points along every piece, about tol apart, in a grid
  let total = 0; for (const k of kids) total += k.length;
  const step = Math.max(tol, total / 300000);
  const grid = new Map<string, { k: number; x: number; y: number }[]>();
  const pts: { k: number; x: number; y: number }[] = [];
  kids.forEach((k, ki) => {
    const fl = k.clone({ insert: false }) as paper.Path; fl.flatten(Math.max(tol / 2, step / 4));
    const sg = fl.segments, n = sg.length;
    for (let i = 0; i < n; i++) {
      const a = sg[i].point, b = sg[(i + 1) % n].point;
      const d = Math.hypot(b.x - a.x, b.y - a.y), m = Math.max(1, Math.ceil(d / step));
      for (let t = 0; t < m; t++) { const p = { k: ki, x: a.x + (b.x - a.x) * t / m, y: a.y + (b.y - a.y) * t / m }; pts.push(p); const key = Math.floor(p.x / cell) + ',' + Math.floor(p.y / cell); (grid.get(key) || grid.set(key, []).get(key)!).push(p); }
    }
  });
  const par = kids.map((_, i) => i);
  const find = (i: number): number => (par[i] === i ? i : (par[i] = find(par[i])));
  const r2 = reach * reach;
  for (const p of pts) {
    const cx = Math.floor(p.x / cell), cy = Math.floor(p.y / cell);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const c = grid.get((cx + dx) + ',' + (cy + dy)); if (!c) continue;
      for (const q of c) if (q.k !== p.k && find(q.k) !== find(p.k) && (q.x - p.x) ** 2 + (q.y - p.y) ** 2 <= r2) par[find(q.k)] = find(p.k);
    }
  }
  const groups = new Map<number, number[]>();
  kids.forEach((_, i) => { const r = find(i); (groups.get(r) || groups.set(r, []).get(r)!).push(i); });
  const out: paper.Path[][] = [];
  for (const idx of groups.values()) {
    if (idx.length < 2) continue;
    // with the pieces inside them (holes, islands in holes), so closing doesn't fill those in
    const inSet = new Set(idx);
    for (let j = 0; j < kids.length; j++) if (!inSet.has(j) && idx.some(i => bounds[i].contains(bounds[j]))) inSet.add(j);
    out.push([...inSet].sort((x, y) => x - y).map(i => kids[i]));
  }
  return out;
}
/**
 * Unites shapes into one, fusing pieces that touch or nearly touch (gaps up to `tol`) and removing hairline
 * slivers along shared edges, so the result has one continuous outline instead of seams.
 * Geometry is only reshaped where that actually fuses something.
 */
export function fuseGeoms(gs: paper.PathItem[], tol = Math.max(0.02, 0.6 / store.view.zoom), united?: paper.PathItem): paper.PathItem {
  const u0 = united ?? uniteAll(gs);
  let u = u0;
  // morphological closing (grow by tol, shrink back), only on the pieces that come within reach of each
  // other: offsetting a big detailed outline is by far the slowest step, and far apart pieces can't fuse
  for (const cl of nearClusters(u0, tol)) {
    try {
      const part = new paper.CompoundPath({ children: cl.map(c => c.clone({ insert: false })), insert: false } as any) as paper.PathItem;
      part.fillRule = u0.fillRule;
      const a0 = absArea(part), n0 = cl.length;
      if (!(a0 > 0)) continue;
      const grown = PaperOffset.offset(part as any, tol, { join: 'round', insert: false } as any) as any as paper.PathItem;
      const back = PaperOffset.offset(grown as any, -tol, { join: 'round', insert: false } as any) as any as paper.PathItem;
      const a1 = absArea(back);
      // accept only if it fused pieces or closed slivers, and only added the thin bits in between
      if (back && childCount(back) < n0 && a1 >= a0 * 0.995 && a1 <= a0 * 1.08 + tol * tol * 50) {
        u = back.unite(u); // keep the exact original edges everywhere they weren't changed
      }
    } catch { /* keep the plain union */ }
  }
  // drop leftover specks and pinholes
  if (u instanceof paper.CompoundPath) {
    const min = tol * tol * 6;
    (u.children.slice() as paper.Path[]).forEach(c => { if (Math.abs(c.area) < min) c.remove(); });
  }
  return u;
}
/**
 * Style for an object made by merging several: the preferred (or largest) one's look, plus an outline
 * and any effects the others had, so the merged object reads as one.
 */
export function mergedStyle(items: PathItem[], prefer?: PathItem): PathItem {
  const area = (it: PathItem) => absArea(toPaper(itemSub(it), store.worldMatrix(it.id), it.rule));
  const byArea = items.map(it => ({ it, a: area(it) })).sort((x, y) => y.a - x.a).map(x => x.it);
  const base = cloneItem(prefer || byArea[0]);
  if (base.stroke.t === 'none' || !base.sw) {
    const st = byArea.find(i => i.stroke.t !== 'none' && i.sw > 0);
    if (st) { base.stroke = JSON.parse(JSON.stringify(st.stroke)); base.sw = st.sw; base.join = st.join; base.cap = st.cap; base.dash = [...(st.dash || [])]; }
  }
  const types = new Set(base.fx.map(e => e.type));
  for (const it of byArea) for (const e of it.fx) if (!types.has(e.type)) { types.add(e.type); base.fx.push({ ...e, id: uid('fx'), p: { ...e.p } }); }
  delete base.shape; delete base.wp; base.clip = false; base.m = [...IDENTITY] as Mat;
  return base;
}

// ---------- merge whole groups ----------
/** Selected groups are dissolved (keeping how their contents look) so all their shapes can be combined. */
function flattenSelectedGroups(): boolean {
  let changed = false;
  for (let guard = 0; guard < 32; guard++) {
    let again = false; const out: string[] = [];
    for (const id of store.selection) {
      const f = store.find(id); if (!f) continue;
      if (f.item.type !== 'group') { out.push(id); continue; }
      const g = f.item as GroupItem;
      g.children.forEach(c => { applyTransform(c, g.m, false); c.opacity *= g.opacity; if (g.fx.length && !c.fx.length) c.fx = g.fx.map(e => ({ ...e, id: uid('fx'), p: { ...e.p } })); });
      f.parent.splice(f.index, 1, ...g.children);
      out.push(...g.children.filter(c => !c.clip).map(c => c.id));
      if (store.scope === g.id) store.scope = null;
      again = changed = true;
    }
    store.selection = out;
    if (!again) break;
  }
  return changed;
}
/**
 * Union, also for groups: selecting a group (or several, or groups plus shapes) merges every shape inside
 * into one, with one continuous outline and the combined effects and shading.
 */
export function mergeShapes() {
  const hasGroup = store.selected().some(i => i.type === 'group');
  if (hasGroup) {
    const snapshotSel = store.selection.slice();
    flattenSelectedGroups();
    if (selectedPathsOrdered().length < 2) { store.revert(); store.selection = snapshotSel; store.emit('selection'); toast('Nothing to merge: the group needs at least two shapes'); return; }
    // merged in the background: if the drawing changed meanwhile, put the groups back
    booleanOp('unite', undefined, job => job.then(ok => { if (!ok) { store.revert(); store.selection = snapshotSel; store.emit('selection'); toast('Merge cancelled'); } }));
    return;
  }
  booleanOp('unite');
}
export const canMerge = () => store.selection.length > 1 || store.selected().some(i => i.type === 'group');

// ---------- text ----------
/** Text along a path: one text and one path selected; the text follows the path's outline. */
export function textOnPath() {
  const sel = store.selected();
  const t = sel.find(i => i.type === 'text') as TextItem | undefined, p = sel.find(i => i.type === 'path') as PathItem | undefined;
  if (!t || !p) { toast('Select one text and one path'); return; }
  t.onPath = p.id; t.pathStart = t.pathStart || 0;
  store.selection = [t.id];
  store.commit('Text on path'); store.emit('selection');
}
export function releaseTextPath() {
  const ts = store.selected().filter(i => i.type === 'text' && (i as TextItem).onPath) as TextItem[];
  if (!ts.length) { toast('Select text that follows a path'); return; }
  ts.forEach(t => { delete t.onPath; delete t.pathStart; });
  store.commit('Release text from path');
}
/** A game-title look for the selected text: a thick dark outline drawn behind the letters and a drop shadow. */
export function titleStyle() {
  const ts = store.selected().filter(i => i.type === 'text') as TextItem[];
  if (!ts.length) { toast('Select text first'); return; }
  for (const t of ts) {
    t.stroke = solid('#1a1038ff'); t.sw = Math.max(2, t.size * 0.14);
    if (!t.fx.some(e => e.type === 'dropShadow')) t.fx.push({ ...newEffect('dropShadow'), p: { x: 0, y: t.size * 0.08, blur: t.size * 0.04, color: '#000000', opacity: 0.5 } });
  }
  store.commit('Title style');
}
/**
 * Text into editable shapes. Browsers don't hand out a font's letter outlines, so the text is drawn large
 * (fill only, no effects) and its outline traced back into curves; the shapes keep the text's look.
 */
export async function textToShapes() {
  const ts = store.selected().filter(i => i.type === 'text') as TextItem[];
  if (!ts.length) { toast('Select text first'); return; }
  const out: string[] = [];
  for (const t of ts) {
    const b = store.bounds(t.id); if (!b) continue;
    const pad = t.size * 0.3 + t.sw;
    const box = { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 };
    // about 160 px per letter height, within a sane canvas size
    const k = Math.min(160 / Math.max(1, t.size * Math.sqrt(Math.abs(store.worldMatrix(t.id)[0] * store.worldMatrix(t.id)[3]))), 4096 / Math.max(box.w, box.h));
    const W = Math.max(2, Math.round(box.w * k)), H = Math.max(2, Math.round(box.h * k));
    const clone = cloneItem(t) as TextItem;
    clone.m = store.worldMatrix(t.id); clone.fx = []; clone.stroke = NONE; clone.sw = 0; clone.fill = solid('#000000ff'); clone.opacity = 1; clone.visible = true;
    const page = { ...store.page, layers: [{ ...store.page.layers[0], items: [clone], visible: true, opacity: 1, blend: 'normal' as const, fx: [], clip: false }] };
    const svg = pageToSVG(store.doc, page as any, { bg: false, box, outScale: k });
    const img = new Image();
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    try {
      img.src = url; await img.decode();
      const c = document.createElement('canvas'); c.width = W; c.height = H;
      const ctx = c.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0, W, H);
      const g = traceAlpha(ctx.getImageData(0, 0, W, H).data, W, H, 0.7);
      if (!g) continue;
      // pixels back to page units, then into the text's parent's coordinates
      g.transform(new paper.Matrix(1 / k, 0, 0, 1 / k, box.x, box.y));
      const f = store.find(t.id); if (!f) continue;
      const P = store.parentMatrix(t.id);
      g.transform(new paper.Matrix(inv(P) as any));
      const it = newPath(fromPaper(g), JSON.parse(JSON.stringify(t.fill)), JSON.parse(JSON.stringify(t.stroke)), t.sw, 'Text shapes');
      it.rule = 'evenodd'; it.join = 'round';
      it.fx = t.fx.map(e => ({ ...e, id: uid('fx'), p: { ...e.p } })); it.opacity = t.opacity; it.blend = t.blend;
      f.parent.splice(f.index, 1, it);
      out.push(it.id);
    } finally { URL.revokeObjectURL(url); }
  }
  if (!out.length) return;
  store.selection = out;
  store.commit('Text to shapes'); store.emit('selection');
}

// ---------- costume tweening ----------
const lerpM = (a: Mat, b: Mat, t: number): Mat => a.map((v, i) => lerpN(v, b[i], t)) as Mat;
/** One in-between of two objects at t (0..1): shapes morph, colours/effects/placement blend, groups pair children. */
function tweenItem(a: Item, b: Item, t: number): Item {
  if (a.type === 'path' && b.type === 'path') {
    const sa = transformSub(itemSub(a), a.m).filter(x => x.pts.length > 1), sb = transformSub(itemSub(b), b.m).filter(x => x.pts.length > 1);
    const c = cloneItem(a) as PathItem; delete c.shape; c.m = [...IDENTITY] as Mat;
    if (sa.length && sb.length) {
      const n = Math.max(sa.length, sb.length), subs: SubPath[] = [];
      for (let i = 0; i < n; i++) {
        const x = sa[Math.min(i, sa.length - 1)], y = alignStart(sb[Math.min(i, sb.length - 1)], x);
        subs.push(morphSub(x, y, t, Math.min(160, Math.max(48, Math.max(x.pts.length, y.pts.length) * 4))));
      }
      c.sub = subs;
    }
    c.fill = lerpPaint(a.fill, b.fill, t); c.stroke = lerpPaint(a.stroke, b.stroke, t);
    c.sw = lerpN(a.sw, b.sw, t); c.opacity = lerpN(a.opacity, b.opacity, t); c.fx = lerpEffects(a.fx, b.fx, t);
    return c;
  }
  if (a.type === 'group' && b.type === 'group') {
    const g = cloneItem(a) as GroupItem;
    g.m = lerpM(a.m, b.m, t); g.opacity = lerpN(a.opacity, b.opacity, t);
    g.children = a.children.map((ch, i) => (b.children[i] ? tweenItem(ch, b.children[i], t) : cloneItem(ch)));
    return g;
  }
  if (a.type === b.type) { const c = cloneItem(a); c.m = lerpM(a.m, b.m, t); c.opacity = lerpN(a.opacity, b.opacity, t); return c; }
  return cloneItem(t < 0.5 ? a : b);
}
/**
 * In-between costumes from the current costume to the next one: objects are paired by their order (layer by
 * layer), shapes morph, and placement, colours and effects blend. Works best when the next costume is a
 * duplicate of this one that was then changed.
 */
export function tweenToNextCostume(steps: number) {
  const pages = store.doc.pages, i0 = store.pageIdx;
  const isCostume = (p: typeof pages[number]) => !p.pattern && !p.symbol && !p.brush && !p.effect;
  const j = pages.findIndex((p, k) => k > i0 && isCostume(p));
  if (j < 0) { toast('Add the costume to tween to after this one'); return; }
  const A = pages[i0], B = pages[j];
  const made = [];
  for (let s = 1; s <= steps; s++) {
    const t = s / (steps + 1);
    const pg = newPage(`${A.name} ${s}`, A.w, A.h);
    pg.bg = A.bg;
    pg.layers = A.layers.map((la, li) => { const lb = B.layers[li]; const l = { ...JSON.parse(JSON.stringify({ ...la, items: [] })), id: uid('L') }; l.items = la.items.map((it, k) => (lb && lb.items[k] ? tweenItem(it, lb.items[k], t) : cloneItem(it))); return l; });
    made.push(pg);
  }
  pages.splice(i0 + 1, 0, ...made);
  store.commit('Tween costumes');
  store.emit('pages');
  toast(`Added ${steps} in-between costume${steps > 1 ? 's' : ''}`);
}

// ---------- sprite sheets ----------
/** Cuts an image into a grid of costumes (one image each), skipping empty cells. */
export async function importSpriteSheet(file: File, cols: number, rows: number) {
  const url: string = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result as string); fr.readAsDataURL(file); });
  const img = new Image(); img.src = url; await img.decode();
  const cw = Math.floor(img.naturalWidth / cols), ch = Math.floor(img.naturalHeight / rows);
  if (cw < 1 || ch < 1) { toast('The grid is finer than the image'); return; }
  const c = document.createElement('canvas'); c.width = cw; c.height = ch;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const base = file.name.replace(/\.[^.]+$/, '');
  const made = [];
  let n = 0;
  for (let r = 0; r < rows; r++) for (let q = 0; q < cols; q++) {
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(img, q * cw, r * ch, cw, ch, 0, 0, cw, ch);
    const px = ctx.getImageData(0, 0, cw, ch).data;
    let any = false; for (let i = 3; i < px.length; i += 4) if (px[i] > 8) { any = true; break; }
    if (!any) continue;
    const aid = uid('A'); store.doc.assets[aid] = c.toDataURL('image/png');
    const pg = newPage(`${base} ${++n}`, cw, ch);
    const im = newImage(aid, cw, ch); im.pixelated = cw <= 128 && ch <= 128;
    pg.layers[0].items.push(im);
    made.push(pg);
  }
  if (!made.length) { toast('No costumes found in that image'); return; }
  store.doc.pages.splice(store.pageIdx + 1, 0, ...made);
  store.commit('Import sprite sheet');
  store.emit('pages');
  toast(`Added ${made.length} costumes`);
}

/** Settings of Repeat along path (sizes and offsets in px / fractions). */
export interface AlongOpts {
  count: number; spacing: number;
  /** size of the first / last copy (1 = as is) and an extra swell in the middle (0.5 = 50 % bigger) */
  startScale: number; endScale: number; swell: number;
  endOpacity: number;
  /** 'none' | 'follow' (turn with the path) | 'out' (stand on the edge, pointing away from it, like spikes) */
  turn: 'none' | 'follow' | 'out';
  /** distance from the edge (+ outside / to the left of an open path) */
  offset: number; flip: boolean;
  /** random size (fraction) and angle (degrees) */
  jitterSize: number; jitterAngle: number; seed: number;
  /** leave the two ends of an open path free */
  skipEnds: boolean;
  /**
   * What the copies run along: the guide line itself, the left or right edge of a Spine Body (or the left/right
   * side of a plain line), or the guide's whole drawn outline. On an edge or outline "out" is always away from it.
   */
  along: 'line' | 'left' | 'right' | 'outline';
  /** which centreline of a body (0: the first; branches after) */
  part: number;
  /** only part of the way along (0..1) */
  from: number; to: number;
  /** the copies go under the guide object (spikes behind a body) */
  behind: boolean;
}
export const alongDefaults: AlongOpts = { count: 8, spacing: 0, startScale: 1, endScale: 1, swell: 0, endOpacity: 1, turn: 'follow', offset: 0, flip: false, jitterSize: 0, jitterAngle: 0, seed: 1, skipEnds: false, along: 'line', part: 0, from: 0, to: 1, behind: false };
/**
 * Repeat along a path: copies of the selected objects spaced along the selected guide path (the topmost selected
 * path). They can turn with it or stand on it pointing outward (spikes, teeth, claws, frills), grow or shrink
 * along it, sit off the edge and vary a little. The guide stays as it was.
 */
export function repeatAlongPath(count: number | Partial<AlongOpts>, rotate = true, spacing = 0, endScale = 1, endOpacity = 1) {
  const o: AlongOpts = typeof count === 'number' ? { ...alongDefaults, count, turn: rotate ? 'follow' : 'none', spacing, endScale, endOpacity } : { ...alongDefaults, ...count };
  const sel = store.selected();
  const guide = [...sel].reverse().find(i => i.type === 'path') as PathItem | undefined;
  const objs = sel.filter(i => i !== guide);
  if (!guide || !objs.length) { toast('Select the object(s) to repeat and a path to repeat them along'); return; }
  const GW = store.worldMatrix(guide.id);
  let path: paper.Path;
  let edgeSide = 0; // a body edge: which way is away from the body (+1 / −1 along the edge's normal)
  if (o.along === 'left' || o.along === 'right') {
    const sd = o.along === 'left' ? 1 : -1, bm = bodyModOf(guide);
    let pts: { x: number; y: number }[];
    if (bm) pts = bodyEdge(itemSub(guide), bm.p, sd as 1 | -1, Math.max(0, Math.round(o.part || 0)));
    else { const ln = (toPaper(itemSub(guide).filter(q => !q.closed).slice(0, 1)) as paper.Path); pts = ln && ln.length ? Array.from({ length: 121 }, (_, i) => { const q = ln.getPointAt((ln.length * i) / 120)!; return { x: q.x, y: q.y }; }) : []; }
    if (pts.length < 2) { toast('That edge could not be found'); return; }
    path = new paper.Path({ segments: pts.map(q => new paper.Point(q.x, q.y)), insert: false } as any);
    path.simplify(0.6);
    path.transform(new paper.Matrix(GW));
    // a mirrored guide flips which side its normals point to
    edgeSide = sd * (GW[0] * GW[3] - GW[1] * GW[2] < 0 ? -1 : 1);
  } else {
    const src = o.along === 'outline' && guide.type === 'path' ? drawSub(guide) : itemSub(guide);
    const g = toPaper(src, GW, guide.rule) as any;
    const kids: paper.Path[] = g.children ? g.children : [g];
    path = o.along === 'outline' ? kids.reduce((a, b) => (Math.abs(b.area) > Math.abs(a.area) ? b : a)) : kids[0];
  }
  if (!path || !path.length) return;
  const b0 = store.selectionBounds(objs.map(q => q.id)); if (!b0) return;
  // standing on the edge: the copies' bottom middle sits on the path
  const c0 = o.turn === 'out' ? { x: b0.x + b0.w / 2, y: b0.y + b0.h } : { x: b0.x + b0.w / 2, y: b0.y + b0.h / 2 };
  const Lfull = path.length, f0 = Math.max(0, Math.min(1, o.from ?? 0)), f1 = Math.max(f0, Math.min(1, o.to ?? 1));
  const partial = f1 - f0 < 0.9999, closed = path.closed && !partial, L = Lfull * (f1 - f0), L0 = Lfull * f0;
  if (L <= 0) return;
  let n = o.spacing > 0 ? Math.max(1, Math.floor(L / o.spacing) + (closed ? 0 : 1)) : Math.max(1, Math.round(o.count));
  const t0 = path.getTangentAt(0); const a0 = Math.atan2(t0.y, t0.x);
  // which way is "out": the outside of a closed path; the left of an open one (Other side flips it)
  let side = 1;
  if (edgeSide) side = edgeSide;
  else if (path.closed) { const q = path.getPointAt(Lfull * 0.37), nm = path.getNormalAt(Lfull * 0.37); if (q && nm && path.contains(q.add(nm.multiply(0.5)))) side = -1; }
  if (o.flip) side = -side;
  let seed = (o.seed * 2654435761) >>> 0;
  const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const made: string[] = [];
  for (let k = 0; k < n; k++) {
    let off: number;
    if (o.spacing > 0) off = k * o.spacing + (closed ? 0 : (L - (n - 1) * o.spacing) / 2);
    else if (closed) off = (L * k) / n;
    else if (o.skipEnds) off = (L * (k + 1)) / (n + 1);
    else off = n === 1 ? L / 2 : (L * k) / (n - 1);
    off = L0 + Math.max(0, Math.min(L, off));
    const u = n > 1 ? k / (n - 1) : 0;
    let sc = o.startScale + (o.endScale - o.startScale) * u;
    sc *= 1 + o.swell * Math.sin(Math.PI * u);
    if (o.jitterSize) sc *= 1 + (rnd() * 2 - 1) * o.jitterSize;
    sc = Math.max(0.01, sc);
    const op = 1 + (o.endOpacity - 1) * u;
    const p = path.getPointAt(off); if (!p) continue;
    const t = path.getTangentAt(off), nm = path.getNormalAt(off);
    let a = 0;
    if (o.turn === 'follow' && t) a = Math.atan2(t.y, t.x) - a0;
    if (o.turn === 'out' && nm) a = Math.atan2(nm.y * side, nm.x * side) + Math.PI / 2;
    if (o.jitterAngle) a += ((rnd() * 2 - 1) * o.jitterAngle * Math.PI) / 180;
    const px = p.x + (nm ? nm.x * side * o.offset : 0), py = p.y + (nm ? nm.y * side * o.offset : 0);
    const M = mul(translate(px, py), mul(rotateM(a, 0, 0), mul(scaleM(sc, sc, 0, 0), translate(-c0.x, -c0.y))));
    for (const ob of objs) {
      const f = store.find(ob.id); if (!f) continue;
      const c = cloneItem(ob); applyTransform(c, M, false); c.opacity = ob.opacity * op;
      // behind: under the guide object, when they share a parent (keeping the copies' order)
      const gf = o.behind ? store.find(guide.id) : null;
      if (gf && gf.parent === f.parent) f.parent.splice(gf.index, 0, c); else f.parent.push(c);
      made.push(c.id);
    }
  }
  store.selection = made;
  store.commit('Repeat along path');
}

/** One gradient spread across all the selected shapes (as if they were one shape): no seams where they meet. */
export function spanGradient() {
  const items = store.selected().filter(i => i.type === 'path' || i.type === 'text') as (PathItem | TextItem)[];
  if (items.length < 2) { toast('Select two or more shapes to spread one gradient across'); return; }
  const U = store.selectionBounds(items.map(i => i.id)); if (!U || U.w <= 0 || U.h <= 0) return;
  const src = items.find(i => i.fill.t === 'linear' || i.fill.t === 'radial')?.fill as Extract<Paint, { t: 'linear' | 'radial' }> | undefined;
  const base = basePaintColor(items[0].fill);
  const grad = src ? { ...JSON.parse(JSON.stringify(src)) } : { t: 'linear', x1: 0.5, y1: 0, x2: 0.5, y2: 1, stops: [{ o: 0, c: shade(base, 0.35) }, { o: 1, c: shade(base, -0.35) }] };
  delete grad.gt;
  const B = [U.w, 0, 0, U.h, U.x, U.y] as Mat;
  for (const it of items) it.fill = { ...JSON.parse(JSON.stringify(grad)), gt: mul(inv(store.worldMatrix(it.id)), B).map(v => +v.toFixed(6)) };
  store.commit('Spread gradient');
}

/** Turns the selected open paths into Spine Bodies (the line becomes the centre of a filled, tapered body). */
const bodyModOf = (it: Item) => (it.type === 'path' ? ((it as PathItem).mods || []).find(m => m.type === 'body' && m.on) : undefined);
/**
 * Merge bodies: the selected Spine Bodies become one body (the first one keeps its colour and effects), each
 * centreline keeping its own width and shape, and the creases where they meet blended smoothly.
 */
export function mergeBodies() {
  const sel = store.selected().filter(i => bodyModOf(i)) as PathItem[];
  if (sel.length < 2) { toast('Select two or more Spine Bodies to merge'); return; }
  const first = sel[0], fm = bodyModOf(first)!;
  const Wi = inv(store.worldMatrix(first.id));
  const open: SubPath[] = [], closed: SubPath[] = [], parts: BodyPart[] = [];
  for (const it of sel) {
    const m = bodyModOf(it)!, T = mul(Wi, store.worldMatrix(it.id)), k = Math.sqrt(Math.abs(T[0] * T[3] - T[1] * T[2])) || 1;
    const own = bodyParts(m.p);
    let j = 0;
    for (const sb of transformSub(itemSub(it), T)) {
      if (sb.closed || sb.pts.length < 2) { closed.push(sb); continue; }
      const o = own[j++] || {};
      const prof = o.prof ?? String(m.p.prof || ''), prof2 = o.prof !== undefined ? o.prof2 : (o.prof2 ?? (m.p.prof2 ? String(m.p.prof2) : undefined));
      parts.push({ w: +(((o.w ?? +m.p.width) || 1) * k).toFixed(3), prof, ...(prof2 ? { prof2 } : {}), ends: o.ends || String(m.p.ends || 'round') });
      open.push(sb);
    }
  }
  first.sub = [...open, ...closed]; delete first.shape;
  // parts shaped like the body's own settings follow them (so the body's profile editor still shapes them)
  const same = (q: BodyPart) => q.w === +fm.p.width && q.prof === String(fm.p.prof || '') && (q.prof2 || '') === String(fm.p.prof2 || '') && q.ends === String(fm.p.ends || 'round');
  fm.p.subs = JSON.stringify(parts.map(q => (same(q) ? {} : q)));
  if (!(+fm.p.blend > 0)) fm.p.blend = Math.max(4, Math.round((+fm.p.width || 20) * 0.15));
  for (const it of sel.slice(1)) { const f = store.find(it.id); if (f) f.parent.splice(f.index, 1 + clipRun(f.parent, f.index).length); }
  store.select([first.id]);
  store.commit('Merge bodies');
}
export interface ScaleOpts {
  kind: 'scales' | 'plates' | 'dots'; rows: number; size: number; darkness: number; opacity: number; from: number; to: number; seed: number;
  /** 1: scales shrink with the body's width (same rows everywhere); 0: one size all along (rows thin out where it narrows) */
  follow?: number;
  /** never smaller than this (px): a thin tail gets fewer, bigger scales instead of rings of tiny ones */
  minSize?: number;
  /** 0-1: scattered placement and sizes instead of a perfect grid */
  jitter?: number;
  /** 0-1: scales shrink and thin out towards the body's edges */
  edgeFade?: number;
  /** which parts (1 = first centreline), e.g. "1,2,4"; empty = all */
  parts?: string;
  /** the listed parts are the ones left out */
  partsNot?: boolean;
}
/**
 * Scales along a body: scales, belly plates or spots laid out along each centreline of the selected Spine Bodies
 * (or along a selected line), following its curve and shrinking with its width, clipped to the body. Running it
 * again replaces the scales made before.
 */
export function bodyScales(op: Partial<ScaleOpts> = {}) {
  const o: ScaleOpts = { kind: 'scales', rows: 5, size: 1, darkness: 0.35, opacity: 0.55, from: 0, to: 1, seed: 1, follow: 1, minSize: 0, jitter: 0, edgeFade: 0, parts: '', partsNot: false, ...op };
  const listed = String(o.parts || '').split(/[ ,;]+/).map(v => parseInt(v, 10) - 1).filter(v => v >= 0);
  const usePart = (k: number) => !listed.length || (o.partsNot ? !listed.includes(k) : listed.includes(k));
  const follow = Math.max(0, Math.min(1, o.follow ?? 1)), jit = Math.max(0, Math.min(1, o.jitter || 0)), ef = Math.max(0, Math.min(1, o.edgeFade || 0));
  // a selected set of scales stands for its body (so running it again re-does them)
  const picked = [...new Set(store.selection.map(id => (store.get(id) as any)?.scalesOf || id))].map(id => store.get(id)).filter(Boolean) as Item[];
  const targets = picked.filter(i => i.type === 'path' && itemSub(i as PathItem).some(q => !q.closed && q.pts.length > 1)) as PathItem[];
  if (!targets.length) { toast('Select a Spine Body (or a line) to lay scales along'); return; }
  let seed = (o.seed * 2654435761) >>> 0;
  const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const made: string[] = [];
  for (const it of targets) {
    const bm = bodyModOf(it), out: SubPath[] = [];
    const lines = itemSub(it).filter(q => !q.closed && q.pts.length > 1);
    lines.forEach((ln, k) => {
      if (!usePart(k)) return;
      const path = toPaper([ln]) as paper.Path, L = path.length; if (!L) return;
      const part = bm ? bodyPartOf(bm.p, k) : { w: Math.max(6, (it.sw || 4) * 3), prof: [{ t: 0, w: 1 }, { t: 1, w: 1 }], prof2: null as { t: number; w: number }[] | null };
      const hwAt = (t: number, side: number) => (part.w * profileAt(side > 0 ? part.prof : part.prof2 || part.prof, t)) / 2;
      const R = Math.max(1, Math.round(o.rows));
      let maxW = 0; for (let i = 0; i <= 40; i++) { const t = o.from + ((o.to - o.from) * i) / 40; maxW = Math.max(maxW, hwAt(t, 1) + hwAt(t, -1)); }
      let off = L * o.from, col = 0;
      while (off <= L * o.to) {
        const t = off / L, pt = path.getPointAt(off), tg = path.getTangentAt(off), nm = path.getNormalAt(off);
        if (!pt || !tg || !nm) break;
        const hwl = hwAt(t, 1), hwr = hwAt(t, -1), wl = hwl + hwr;
        // spacing across: the body's width shared by the rows, or (follow 0) the widest part's, kept all along
        const sp = Math.max(0.8, (follow * wl + (1 - follow) * maxW) / R, (o.minSize || 0) / Math.max(0.05, o.size));
        const cell = Math.max(0.8, sp * o.size), Rl = Math.max(1, Math.round(wl / sp));
        const step = o.kind === 'plates' ? cell * 0.9 : cell * 0.78;
        const P = (u: number, v: number) => pt.add(tg.multiply(u)).add(nm.multiply(v)); // u along, v across (+ = left)
        if (o.kind === 'plates') {
          // a band across the body, bowed towards the tail
          const th = step * 0.2, segs = 10, top: paper.Point[] = [], bot: paper.Point[] = [];
          for (let q = 0; q <= segs; q++) { const v = -hwr + (wl * q) / segs, bow = step * 0.35 * (1 - Math.pow((2 * q) / segs - 1, 2)); top.push(P(bow, v)); bot.push(P(bow + th, v)); }
          out.push(...fromPaper(new paper.Path({ segments: [...top, ...bot.reverse()], closed: true, insert: false } as any)));
        } else {
          for (let j = 0; j < Rl + 1; j++) {
            let across = -hwr + ((j + (col % 2 ? 0 : 0.5)) / Rl) * wl; if (across > hwl + cell * 0.3 || across < -hwr - cell * 0.3) continue;
            across += (rnd() - 0.5) * sp * 0.6 * jit;
            // towards the edges: smaller, and fewer of them
            const e = Math.min(1, Math.abs(across - (hwl - hwr) / 2) / Math.max(0.5, wl / 2)), fe = ef * e * e * (3 - 2 * e);
            if (fe > 0 && rnd() < fe * 0.75) continue;
            const r = (cell / 2) * (0.92 + rnd() * 0.16) * (1 + (rnd() - 0.5) * 0.6 * jit) * (1 - 0.55 * fe);
            const du = (rnd() - 0.5) * step * 0.5 * jit;
            if (o.kind === 'dots') {
              if (rnd() < 0.35) continue;
              const rr = r * (0.3 + rnd() * 0.45), cx = (rnd() - 0.5) * step + du, seg: paper.Point[] = [];
              for (let q = 0; q < 10; q++) { const a = (q / 10) * Math.PI * 2; seg.push(P(cx + Math.cos(a) * rr, across + Math.sin(a) * rr * (0.7 + rnd() * 0.3))); }
              const dp = new paper.Path({ segments: seg, closed: true, insert: false } as any); dp.smooth();
              out.push(...fromPaper(dp));
            } else {
              // a scale's rim: a crescent bulging towards the tail, thickest at its tip
              const seg: paper.Point[] = [];
              for (let q = 0; q <= 12; q++) { const a = -Math.PI / 2 + (Math.PI * q) / 12; seg.push(P(du + Math.cos(a) * r, across + Math.sin(a) * r)); }
              for (let q = 12; q >= 0; q--) { const a = -Math.PI / 2 + (Math.PI * q) / 12; seg.push(P(du - r * 0.22 + Math.cos(a) * r * 0.86, across + Math.sin(a) * r * 0.9)); }
              const cp = new paper.Path({ segments: seg, closed: true, insert: false } as any); cp.simplify(0.05);
              out.push(...fromPaper(cp));
            }
          }
        }
        off += step; col++;
      }
    });
    if (!out.length) continue;
    const f = store.find(it.id); if (!f) continue;
    // replace scales made before for this body
    for (let i = f.index + 1; i < f.parent.length && f.parent[i].clip;) { if ((f.parent[i] as any).scalesOf === it.id) f.parent.splice(i, 1); else i++; }
    const base = basePaintColor(it.fill.t !== 'none' ? it.fill : it.stroke);
    const sc = newPath(out, solid(shade(base, -o.darkness)), NONE, 0, o.kind === 'plates' ? 'Belly plates' : o.kind === 'dots' ? 'Spots' : 'Scales');
    sc.m = [...it.m] as Mat; sc.clip = true; sc.opacity = o.opacity; sc.blend = 'multiply'; (sc as any).scalesOf = it.id;
    let idx = f.index + 1; while (idx < f.parent.length && f.parent[idx].clip) idx++;
    f.parent.splice(idx, 0, sc); made.push(sc.id);
  }
  if (!made.length) return;
  store.select(made);
  store.commit('Scales along body');
}
export function makeSpineBody() {
  const ps = store.selected().filter(i => i.type === 'path') as PathItem[];
  const open = ps.filter(p => p.sub.some(s => !s.closed));
  if (!open.length) { toast('Select lines (open paths) to turn into bodies'); return; }
  for (const it of open) {
    if ((it.mods || []).some(m => m.type === 'body')) continue;
    const m = newModifier('body');
    m.p.width = Math.max(4, Math.round((it.sw || 4) * (it.wp?.length ? Math.max(...it.wp.map(q => q.w)) : 1) * 4));
    if (it.wp?.length) m.p.prof = profileStr(it.wp.map(q => ({ t: q.t, w: q.w })));
    if (it.fill.t === 'none') it.fill = it.stroke.t !== 'none' ? JSON.parse(JSON.stringify(it.stroke)) : solid('#8a5a3cff');
    it.stroke = NONE; it.sw = 0; delete it.wp;
    it.mods = [...(it.mods || []), m];
  }
  store.commit('Spine body');
}

/** New generated shape (Ridge / Cloud) across the visible part of the page. */
export function generateShape(kind: 'ridge' | 'cloud') {
  const P = store.page, cont = store.scopeContainer();
  const w = kind === 'ridge' ? P.w : P.w * 0.5, hgt = kind === 'ridge' ? P.h * 0.45 : P.h * 0.22;
  const x = kind === 'ridge' ? 0 : P.w * 0.25, y = kind === 'ridge' ? P.h - hgt : P.h * 0.15;
  const pts = [{ x, y }, { x: x + w, y }, { x: x + w, y: y + hgt }, { x, y: y + hgt }].map(q => ({ x: q.x, y: q.y, ix: 0, iy: 0, ox: 0, oy: 0 }));
  if (kind === 'cloud') { // a rounded blob, so the billows follow a soft outline
    const cx = x + w / 2, cy = y + hgt / 2, k = 0.5523;
    pts.splice(0, 4, { x: cx, y, ix: -w / 2 * k, iy: 0, ox: w / 2 * k, oy: 0 }, { x: x + w, y: cy, ix: 0, iy: -hgt / 2 * k, ox: 0, oy: hgt / 2 * k }, { x: cx, y: y + hgt, ix: w / 2 * k, iy: 0, ox: -w / 2 * k, oy: 0 }, { x, y: cy, ix: 0, iy: hgt / 2 * k, ox: 0, oy: -hgt / 2 * k });
  }
  const it = newPath([{ closed: true, pts }], solid(kind === 'ridge' ? '#5d6f96ff' : '#f4f6fbff'), NONE, 0, kind === 'ridge' ? 'Ridge' : 'Cloud');
  it.mods = [newModifier(kind)];
  cont.push(it);
  store.select([it.id]);
  store.commit(kind === 'ridge' ? 'New ridge' : 'New cloud');
}

/**
 * Membrane: fills between the selected bone lines (wings, fins, capes, umbrellas, sails). The bones' shared end
 * is the joint; the membrane runs out along the first bone, sags between the tips and comes back along the last.
 */
export interface MembraneOpts { /** small scallops along each edge between two tips */ scallops: number; /** ragged, torn edge (0..1) */ tear: number; /** sag of the last edge (the first uses `sag`; the ones between change evenly) */ sagEnd?: number; seed: number }
export function membrane(sag = 0.35, scallop = 1, mo: Partial<MembraneOpts> = {}) {
  const scN = Math.max(1, Math.round(mo.scallops ?? 1)), tear = Math.max(0, mo.tear ?? 0);
  let seed = ((mo.seed ?? 1) * 2654435761) >>> 0;
  const rnd = () => { seed = (seed + 0x6d2b79f5) >>> 0; let t = seed; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const bones = store.selected().filter(i => i.type === 'path') as PathItem[];
  if (bones.length < 2) { toast('Select two or more bone lines that meet at a joint'); return; }
  const lines = bones.map(b => { const g = toPaper(itemSub(b).slice(0, 1), store.worldMatrix(b.id)) as paper.Path; return g; }).filter(g => g && g.length);
  if (lines.length < 2) return;
  const ends = lines.map(l => [l.firstSegment.point, l.lastSegment.point]);
  // each bone runs from its root (the end that meets another bone) to its tip
  const near = (q: paper.Point, i: number) => Math.min(...ends.flatMap((e, j) => (j === i ? [] : e.map(r => r.getDistance(q)))));
  const bonesOut = lines.map((l, i) => { const [a, b] = ends[i]; const flip = near(a, i) > near(b, i); const c = l.clone({ insert: false } as any) as paper.Path; if (flip) c.reverse(); return c; });
  const joint = bonesOut.reduce((a, l) => a.add(l.firstSegment.point), new paper.Point(0, 0)).divide(bonesOut.length);
  // order by angle around the joint; the widest gap is the open side
  const ang = (l: paper.Path) => Math.atan2(l.lastSegment.point.y - joint.y, l.lastSegment.point.x - joint.x);
  bonesOut.sort((a, b) => ang(a) - ang(b));
  let gap = -1, gi = 0;
  for (let i = 0; i < bonesOut.length; i++) { const a = ang(bonesOut[i]), b = ang(bonesOut[(i + 1) % bonesOut.length]) + (i + 1 === bonesOut.length ? Math.PI * 2 : 0); if (b - a > gap) { gap = b - a; gi = i; } }
  const order = bonesOut.slice(gi + 1).concat(bonesOut.slice(0, gi + 1));
  const out = new paper.Path({ insert: false } as any);
  out.add(joint);
  out.join(order[0].clone({ insert: false } as any) as paper.Path);
  const nE = order.length - 1;
  for (let i = 0; i < nE; i++) {
    const a = order[i].lastSegment.point, b = order[i + 1].lastSegment.point, d = a.getDistance(b);
    const sg = mo.sagEnd === undefined || nE < 2 ? sag : sag + ((mo.sagEnd - sag) * i) / (nE - 1);
    const mid = a.add(b).divide(2), toJ = joint.subtract(mid).normalize(d * sg);
    // the edge between two tips: a curve sagging towards the joint (scalloped)
    const h = d * 0.33 * scallop;
    const dir = b.subtract(a).normalize(h);
    let e = new paper.Path({ segments: [new paper.Segment(a, null as any, dir.add(toJ.multiply(0.9))), new paper.Segment(b, dir.multiply(-1).add(toJ.multiply(0.9)), null as any)], insert: false } as any);
    if (scN > 1) {
      // smaller scallops along it: each stretch between two points sags a little towards the joint too
      const L = e.length, q = Array.from({ length: scN + 1 }, (_, k) => (k === scN ? e.lastSegment.point : e.getPointAt((L * k) / scN)!));
      const s2 = new paper.Path({ insert: false } as any); s2.add(q[0]);
      for (let k = 0; k < scN; k++) {
        const p0 = q[k], p1 = q[k + 1], dd = p0.getDistance(p1), m2 = p0.add(p1).divide(2), dj = joint.subtract(m2).normalize(dd * 0.28 * scallop), hh = p1.subtract(p0).normalize(dd * 0.3);
        s2.lastSegment.handleOut = hh.add(dj); s2.add(new paper.Segment(p1, hh.multiply(-1).add(dj), null as any));
      }
      e = s2;
    }
    if (tear > 0) {
      // a torn edge: many small, uneven bites (smooth noise plus a few deeper notches)
      const L = e.length, n = Math.max(8, Math.round(L / 5)), amp = Math.min(30, L * 0.035) * tear;
      const lat = Array.from({ length: Math.ceil(n / 6) + 2 }, () => rnd()), notch = Array.from({ length: n + 1 }, () => (rnd() < 0.06 * tear ? 1 + rnd() * 1.5 : 0));
      const pts: paper.Point[] = [];
      for (let k = 0; k <= n; k++) {
        const o = Math.min(L - 1e-4, (L * k) / n), p = k === n ? e.lastSegment.point : e.getPointAt(o)!, nm = e.getNormalAt(o)!, f = k / 6, j = Math.floor(f), t = f - j;
        const v = lat[j] + (lat[j + 1] - lat[j]) * t * t * (3 - 2 * t) + (rnd() - 0.5) * 0.5;
        const end = Math.min(k, n - k) / 3; // the tips stay where the bones end
        const toward = nm.dot(joint.subtract(p)) > 0 ? nm : nm.multiply(-1);
        pts.push(p.add(toward.multiply(Math.min(1, end) * amp * (v + notch[k]))));
      }
      e = new paper.Path({ segments: pts, insert: false } as any);
    }
    out.lastSegment.handleOut = e.firstSegment.handleOut;
    for (let k = 1; k < e.segments.length; k++) { const sgm = e.segments[k]; out.add(new paper.Segment(sgm.point, sgm.handleIn, sgm.handleOut)); }
  }
  // (the bones in between lie inside the membrane; the outline comes back along the last one)
  const last = order[order.length - 1].clone({ insert: false } as any) as paper.Path; last.reverse();
  out.join(last);
  out.closed = true;
  const f = store.find(bones[0].id)!;
  const lowest = Math.min(...bones.map(b => { const q = store.find(b.id); return q && q.parent === f.parent ? q.index : Infinity; }));
  out.transform(new paper.Matrix(inv(store.parentMatrix(bones[0].id))));
  const base = bones[0].stroke.t !== 'none' ? basePaintColor(bones[0].stroke) : basePaintColor(bones[0].fill);
  const it = newPath(fromPaper(out), store.fill.t !== 'none' ? JSON.parse(JSON.stringify(store.fill)) : solid(shade(base, 0.25)), NONE, 0, 'Membrane');
  f.parent.splice(isFinite(lowest) ? lowest : f.index, 0, it);
  store.select([it.id]);
  store.commit('Membrane');
}

/** Moves the selection onto a new costume right after this one, at the same place. */
export function selectionToCostume() {
  const ids = store.selection.slice(); if (!ids.length) return;
  const p = newPage(store.page.name + ' part', store.page.w, store.page.h);
  const moved: Item[] = [];
  for (const id of ids) {
    const f = store.find(id); if (!f) continue;
    const W = store.worldMatrix(id), it = f.parent[f.index];
    f.parent.splice(f.index, 1);
    it.m = W; moved.push(it);
  }
  p.layers[0].items.push(...moved);
  store.doc.pages.splice(store.pageIdx + 1, 0, p);
  store.selection = [];
  store.commit('Selection to new costume');
  store.setPage(store.pageIdx + 1);
  store.select(moved.map(i => i.id));
  store.emit('pages');
}

/**
 * Bends the selected shapes so their box `b0` becomes the four-sided shape `q` (TL, TR, BR, BL), points and
 * handles alike (text and images are left as they are).
 */
export function quadDistort(ids: string[], b0: Rect, q: { x: number; y: number }[]): number {
  const [A, B, C, D] = q;
  const map = (x: number, y: number) => {
    const u = (x - b0.x) / (b0.w || 1), v = (y - b0.y) / (b0.h || 1);
    const tx = A.x + (B.x - A.x) * u, ty = A.y + (B.y - A.y) * u, bx = D.x + (C.x - D.x) * u, by = D.y + (C.y - D.y) * u;
    return { x: tx + (bx - tx) * v, y: ty + (by - ty) * v };
  };
  let n = 0;
  const visit = (it: Item) => {
    if (it.locked) return;
    if (it.type === 'group') { it.children.forEach(visit); return; }
    if (it.type !== 'path') return;
    const W = store.worldMatrix(it.id), Pi = inv(store.parentMatrix(it.id));
    const loc = (x: number, y: number) => { const w = map(x, y); return { x: Pi[0] * w.x + Pi[2] * w.y + Pi[4], y: Pi[1] * w.x + Pi[3] * w.y + Pi[5] }; };
    it.sub = transformSub(itemSub(it), W).map(sb => ({ closed: sb.closed, pts: sb.pts.map(p => {
      const c = loc(p.x, p.y), i = loc(p.x + p.ix, p.y + p.iy), o = loc(p.x + p.ox, p.y + p.oy);
      return { ...p, x: c.x, y: c.y, ix: i.x - c.x, iy: i.y - c.y, ox: o.x - c.x, oy: o.y - c.y };
    }) }));
    delete it.shape; it.m = [...IDENTITY] as Mat; n++;
  };
  ids.forEach(id => { const it = store.get(id); if (it) visit(it); });
  return n;
}
/**
 * Lays the selection onto the perspective grid's plane (floor or wall), its bottom-left corner staying where it
 * is (or at the grid origin when that corner is past the horizon). Without a grid: onto the plane of the first
 * vanishing point, the side facing it receding.
 */
export function onPerspectivePlane() {
  const vps = store.page.persp?.vps || [];
  const b = store.selectionBounds();
  if (!vps.length) { toast('Add a vanishing point with the Perspective Guides tool first'); return; }
  if (!b) return;
  const grid = store.page.persp?.grid || 'off';
  const corner = { x: b.x, y: b.y + b.h };
  // a wall stands on the floor line under the selection's bottom-left corner (not through the grid origin)
  const pl = grid === 'off' ? null : (planeAt(grid, corner) || perspPlane());
  if (pl) {
    const a = pageToPlane(pl, corner) || { x: 0, y: 0 };
    // keep the corner's edges their size on the page: plane units measured right at the corner
    const p0 = planeToPage(pl, a.x, a.y), pu = planeToPage(pl, a.x + 1, a.y), pv = planeToPage(pl, a.x, a.y - 1);
    const ku = p0 && pu ? 1 / (Math.hypot(pu.x - p0.x, pu.y - p0.y) || 1) : 1, kv = p0 && pv ? 1 / (Math.hypot(pv.x - p0.x, pv.y - p0.y) || 1) : 1;
    const f = (x: number, y: number) => planeToPage(pl, a.x + (x - b.x) * ku, a.y + (y - b.y - b.h) * kv);
    let n = 0, failed = false;
    const visit = (it: Item) => {
      if (it.locked) return;
      if (it.type === 'group') { it.children.forEach(visit); return; }
      if (it.type !== 'path') return;
      const W = store.worldMatrix(it.id), Pi = inv(store.parentMatrix(it.id));
      const s2 = mapSub(transformSub(itemSub(it), W), f);
      if (!s2) { failed = true; return; }
      it.sub = transformSub(s2, Pi); delete it.shape; it.m = [...IDENTITY] as Mat; n++;
    };
    store.selection.forEach(id => { const it = store.get(id); if (it) visit(it); });
    if (!n) { toast(failed ? 'That part of the plane is past the horizon: move the grid origin (◆) or the selection' : 'Perspective bends shapes: convert text to shapes first'); return; }
    // patterns on the shapes follow them onto the plane (as tiles in perspective)
    patternOntoPlane(store.selection, true, pl);
    store.commit('Onto perspective plane');
    return;
  }
  const v = vps[0], cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  const TL = { x: b.x, y: b.y }, TR = { x: b.x + b.w, y: b.y }, BR = { x: b.x + b.w, y: b.y + b.h }, BL = { x: b.x, y: b.y + b.h };
  const toward = (P: { x: number; y: number }, t: number) => ({ x: P.x + (v.x - P.x) * t, y: P.y + (v.y - P.y) * t });
  let q: { x: number; y: number }[];
  // the side nearest the vanishing point is the far side: it shrinks towards it, the opposite side stays
  if (Math.abs(v.y - cy) / (b.h || 1) >= Math.abs(v.x - cx) / (b.w || 1)) {
    if (v.y < cy) { const t = Math.min(0.95, b.h / Math.max(1e-6, BL.y - v.y)); q = [toward(BL, t), toward(BR, t), BR, BL]; }
    else { const t = Math.min(0.95, b.h / Math.max(1e-6, v.y - TL.y)); q = [TL, TR, toward(TR, t), toward(TL, t)]; }
  } else if (v.x > cx) { const t = Math.min(0.95, b.w / Math.max(1e-6, v.x - TL.x)); q = [TL, toward(TL, t), toward(BL, t), BL]; }
  else { const t = Math.min(0.95, b.w / Math.max(1e-6, TR.x - v.x)); q = [toward(TR, t), TR, BR, toward(BR, t)]; }
  if (!quadDistort(store.selection, b, q)) { toast('Perspective bends shapes: convert text to shapes first'); return; }
  store.commit('Onto perspective plane');
}

/**
 * Transform each: every selected object is scaled, turned and moved around its own centre (Illustrator's
 * Transform Each), with optional random variation per object (the same each time for the same settings).
 */
export function transformEach(o: { sx: number; sy: number; rot: number; dx: number; dy: number; rs: number; rr: number; rm: number; seed: number }) {
  const ids = store.selection.slice(); if (!ids.length) return;
  let a = (o.seed * 2654435761) >>> 0;
  const rnd = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1; };
  for (const id of ids) {
    const it = store.get(id); if (!it) continue;
    // (from the geometry when the object isn't drawn yet: big drawings appear progressively)
    const b = store.bounds(id) || (it.type === 'path' ? subBounds(itemSub(it), store.worldMatrix(id)) : null); if (!b) continue;
    const k = 1 + rnd() * o.rs, kx = (o.sx / 100) * k, ky = (o.sy / 100) * k;
    const r = ((o.rot + rnd() * o.rr) * Math.PI) / 180;
    const mx = o.dx + rnd() * o.rm, my = o.dy + rnd() * o.rm;
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    // page-space transform around the object's centre, then into its parent's space
    const W = mul(translate(cx + mx, cy + my), mul(rotateM(r, 0, 0), mul(scaleM(kx, ky, 0, 0), translate(-cx, -cy))));
    const P = store.parentMatrix(id);
    applyTransform(it, mul(inv(P), mul(W, P)));
  }
  store.commit('Transform each');
}

// ---------- palettes ----------
/** Reads a palette file: GIMP .gpl, a list of hex codes (.hex / .txt), or Paint.NET style AARRGGBB lines. */
export function parsePalette(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') && !/^#[0-9a-f]{3,8}\b/i.test(line) || /^(GIMP|Name:|Columns:|;)/i.test(line)) continue;
    const gpl = line.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})/);
    if (gpl) { out.push(normHex(`rgb(${gpl[1]},${gpl[2]},${gpl[3]})`)); continue; }
    const hex = line.match(/#?([0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3})\b/i);
    if (hex) { let h = hex[1]; if (h.length === 8 && /^ff/i.test(h) && !line.startsWith('#')) h = h.slice(2); out.push(normHex('#' + h)); }
  }
  return [...new Set(out)];
}
/** A palette as a GIMP .gpl file (also opens in Krita, Inkscape, Aseprite…). */
export function paletteGpl(name: string, colours: string[]): string {
  return `GIMP Palette\nName: ${name}\nColumns: 8\n#\n` + colours.map(c => { const q = parseColor(c); return `${String(q.r | 0).padStart(3)} ${String(q.g | 0).padStart(3)} ${String(q.b | 0).padStart(3)}\t${normHex(c).slice(0, 7)}`; }).join('\n') + '\n';
}
/** Every solid colour used by the selection (or the whole costume), most used first. */
export function coloursInUse(): string[] {
  const n = new Map<string, number>();
  const add = (p: Paint | undefined) => { if (!p) return; if (p.t === 'solid') n.set(normHex(p.c), (n.get(normHex(p.c)) || 0) + 1); else if (p.t === 'linear' || p.t === 'radial') p.stops.forEach(s => n.set(normHex(s.c), (n.get(normHex(s.c)) || 0) + 1)); };
  const visit = (list: Item[]) => list.forEach(i => { if (i.type === 'group') visit(i.children); else { add((i as any).fill); add((i as any).stroke); } });
  if (store.selection.length) visit(store.selected()); else store.page.layers.forEach(l => visit(l.items));
  return [...n.entries()].sort((a, b) => b[1] - a[1]).map(e => e[0]);
}
(window as any).tpParsePalette = parsePalette;
(window as any).tpAlong = repeatAlongPath;
(window as any).tpAutoShade = autoShade;
(window as any).tpMembrane = membrane; (window as any).tpBodyScales = bodyScales; (window as any).tpMergeBodies = mergeBodies; (window as any).tpSpanGradient = spanGradient;
