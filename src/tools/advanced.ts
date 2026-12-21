// Width tool and Shape Builder (inspired by Illustrator / Affinity / Linearity Curve).
import { registerTool, PEvt, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { requestOverlay, lastPointer } from '../canvas';
import { sp, setCursor, label, fmt } from './helpers';
import { paper, toPaper, fromPaper, itemSub, inv, Pt, ap } from '../geom';
import { PathItem, Item, newPath, IDENTITY, Mat, cloneItem } from '../model';
import { widthAt } from '../width';
import { toast, clipRun, fuseGeoms, mergedStyle } from '../ops';

const toScreenD = (g: paper.PathItem) => {
  const c = g.clone({ insert: false } as any) as paper.PathItem;
  const v = store.view;
  c.transform(new paper.Matrix(v.zoom, 0, 0, v.zoom, v.x, v.y));
  return c.pathData;
};
function worldGeom(it: PathItem): paper.PathItem { return toPaper(itemSub(it), store.worldMatrix(it.id), it.rule); }
function setFromWorld(it: PathItem, g: paper.PathItem) {
  const c = g.clone({ insert: false } as any) as paper.PathItem;
  c.transform(new paper.Matrix(inv(store.parentMatrix(it.id)) as any));
  it.sub = fromPaper(c); delete it.shape; it.m = [...IDENTITY] as Mat;
}

// ======================= Width tool =======================
interface WHit { id: string; s: number; t: number; p: Pt; n: Pt; k: number }
let wHover: WHit | null = null;
let wDrag: { hit: WHit; idx: number; side?: 'l' | 'r' } | null = null;
function strokedPaths(): PathItem[] {
  const out: PathItem[] = [];
  const visit = (items: Item[]) => items.forEach(i => { if (!i.visible || i.locked) return; if (i.type === 'group') visit(i.children); else if (i.type === 'path' && i.stroke.t !== 'none' && i.sw > 0) out.push(i); });
  visit(store.scopeContainer());
  return out;
}
function widthHit(e: PEvt): WHit | null {
  let best: WHit | null = null, bd = Infinity;
  for (const it of strokedPaths()) {
    const W = store.worldMatrix(it.id), k = Math.sqrt(Math.abs(W[0] * W[3] - W[1] * W[2])) || 1;
    itemSub(it).forEach((sub, s) => {
      if (sub.pts.length < 2) return;
      const g = toPaper([sub], W) as paper.Path;
      const loc = g.getNearestLocation(new paper.Point(e.x, e.y)); if (!loc) return;
      const d = loc.point.getDistance(new paper.Point(e.x, e.y));
      const wmax = (it.sw * k * Math.max(1, ...(it.wp || []).map(q => q.w))) / 2;
      if (d < Math.max(wmax, 0) + 8 / store.view.zoom && d < bd) {
        const n = g.getNormalAt(loc.offset) || new paper.Point(0, 1);
        bd = d; best = { id: it.id, s, t: loc.offset / (g.length || 1), p: { x: loc.point.x, y: loc.point.y }, n: { x: n.x, y: n.y }, k };
      }
    });
  }
  return best;
}
registerTool({
  id: 'width', label: 'Width', key: 'shift+w', icon: I.widthTool, cursor: 'crosshair',
  hint: 'Drag across an outlined path to make it thicker or thinner at that spot · Shift+drag changes only that side · Alt+click a width point to remove it, double-click to reset it · Presets are under Appearance → Width profile',
  hover(e) { const h = widthHit(e); if (JSON.stringify(h) !== JSON.stringify(wHover)) { wHover = h; requestOverlay(); } },
  down(e) {
    const hit = widthHit(e); if (!hit) return;
    const it = store.get(hit.id) as PathItem;
    if (!it.wp || !it.wp.length) it.wp = [{ t: 0, w: 1 }, { t: 1, w: 1 }];
    let idx = it.wp.findIndex(q => Math.abs(q.t - hit.t) < 0.035);
    if (e.alt) { if (idx >= 0) { it.wp.splice(idx, 1); if (it.wp.length < 1) delete it.wp; store.commit('Remove width point'); } return; }
    if (idx < 0) { it.wp.push({ t: hit.t, w: widthAt(it.wp, hit.t) }); it.wp.sort((a, b) => a.t - b.t); idx = it.wp.findIndex(q => q.t === hit.t); }
    // Shift: only the side you grabbed changes (the stroke grows on one side)
    const side = e.shift ? ((e.x - hit.p.x) * hit.n.x + (e.y - hit.p.y) * hit.n.y >= 0 ? 'l' : 'r') : undefined;
    wDrag = { hit, idx, side };
  },
  move(e) {
    if (!wDrag) return;
    const it = store.get(wDrag.hit.id) as PathItem; if (!it?.wp) return;
    const { p, k } = wDrag.hit;
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    const v = Math.max(0, Math.min(20, (2 * d) / (it.sw * k))), q = it.wp[wDrag.idx];
    if (wDrag.side) { const o = wDrag.side === 'l' ? 'r' : 'l'; if (q[o] === undefined) q[o] = q.w; q[wDrag.side] = v; q.w = Math.max(q.l ?? q.w, q.r ?? q.w); }
    else { q.w = v; delete q.l; delete q.r; }
    store.live([it.id]);
  },
  up() { if (wDrag) { wDrag = null; store.commit('Width'); } },
  overlay() {
    const h = wDrag?.hit || wHover; if (!h) return '';
    const it = store.get(h.id) as PathItem | null; if (!it) return '';
    const W = store.worldMatrix(it.id);
    let s = '';
    const g = toPaper([itemSub(it)[h.s]], W) as paper.Path;
    s += `<path d="${toScreenD(g)}" class="ov-path"/>`;
    (it.wp || []).forEach(q => {
      const pt = g.getPointAt(q.t * g.length); if (!pt) return;
      const c = sp(pt); s += `<rect x="${c.x - 4}" y="${c.y - 4}" width="8" height="8" transform="rotate(45 ${c.x} ${c.y})" class="ov-node sel"/>`;
    });
    const sided = (it.wp || []).some(q => q.l !== undefined || q.r !== undefined);
    const wl = (it.sw * h.k * widthAt(it.wp || [], h.t, sided ? 'l' : undefined)) / 2, wr = sided ? (it.sw * h.k * widthAt(it.wp || [], h.t, 'r')) / 2 : wl;
    const a = sp({ x: h.p.x + h.n.x * wl, y: h.p.y + h.n.y * wl }), b = sp({ x: h.p.x - h.n.x * wr, y: h.p.y - h.n.y * wr });
    s += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="ov-hline"/><circle cx="${a.x}" cy="${a.y}" r="4" class="ov-hdot"/><circle cx="${b.x}" cy="${b.y}" r="4" class="ov-hdot"/>`;
    if (wDrag) s += label(sp(h.p).x, sp(h.p).y + 14, `${fmt(it.sw * widthAt(it.wp || [], h.t))} px`);
    return s;
  },
  deactivate() { wHover = null; wDrag = null; },
  cancel() { wDrag = null; },
  // double-click a width point: back to the path's normal width there
  dblclick(e) {
    const hit = widthHit(e); if (!hit) return;
    const it = store.get(hit.id) as PathItem; if (!it?.wp) return;
    const q = it.wp.find(v => Math.abs(v.t - hit.t) < 0.035); if (!q) return;
    q.w = 1; delete q.l; delete q.r;
    if (it.wp.every(v => v.w === 1 && v.l === undefined && v.r === undefined)) delete it.wp;
    store.commit('Reset width');
  },
});

// ======================= Shape Builder =======================
let sbGeoms: { it: PathItem; g: paper.PathItem }[] = [];
let sbKey = '';
let sbRegions: paper.PathItem[] = [];
let sbStart: Pt | null = null;
let sbHover: paper.PathItem | null = null;
let sbAlt = false;
/** Shapes the builder works on: the selection, or (with nothing selected) every closed shape in view scope. */
function sbShapes() {
  let sel = store.selectedPaths().filter(p => !p.clip && !p.locked && p.visible);
  if (sel.length < 2) sel = store.scopeContainer().filter(i => i.type === 'path' && !i.clip && !i.locked && i.visible && itemSub(i as PathItem).some(sb => sb.closed)) as PathItem[];
  const key = sel.map(p => p.id).join() + '|' + store.historyLabels.undo.length + '|' + store.historyLabels.redo.length;
  if (key !== sbKey) { sbKey = key; sbGeoms = sel.map(it => ({ it, g: worldGeom(it) })); }
  return sbGeoms;
}
/** The smallest region formed by the overlapping selected shapes at a point. */
function regionAt(pt: Pt): paper.PathItem | null {
  const P = new paper.Point(pt.x, pt.y);
  const gs = sbShapes();
  const inside = gs.filter(s => s.g.contains(P));
  if (!inside.length) return null;
  let r: paper.PathItem = inside[0].g;
  for (const s of inside.slice(1)) r = r.intersect(s.g);
  for (const s of gs) if (!inside.includes(s) && s.g.bounds.intersects(r.bounds)) r = r.subtract(s.g);
  return Math.abs((r as any).area || 0) > 0.5 ? r : null;
}
let sbPreview: paper.PathItem | null = null;
const containsAny = (list: paper.PathItem[], pt: Pt) => list.some(g => g.contains(new paper.Point(pt.x, pt.y)));
registerTool({
  id: 'shapeBuilder', label: 'Shape Builder', key: 'shift+m', icon: I.shapeBuilder, cursor: 'crosshair',
  hint: 'Drag across the highlighted regions of overlapping shapes to merge them (Paint mode: they take the Fill colour) · Alt+drag erases regions · Click one region to split it out · Works on the selection, or on every shape if fewer than two are selected',
  activate() { sbKey = ''; },
  hover(e) { sbAlt = e.alt; const r = regionAt(e); sbHover = r; setCursor(this as any, r ? (e.alt ? 'not-allowed' : 'cell') : 'crosshair'); requestOverlay(); },
  down(e) {
    sbAlt = e.alt; sbStart = { x: e.x, y: e.y };
    const r = regionAt(e); sbRegions = r ? [r] : [];
  },
  move(e) {
    if (!sbStart) return;
    sbAlt = e.alt || sbAlt;
    if (containsAny(sbRegions, e)) return;
    const r = regionAt(e); if (r) { sbRegions.push(r); sbPreview = null; if (!sbAlt) try { sbPreview = fuseGeoms(sbRegions); } catch { /* no preview */ } }
  },
  up() {
    const start = sbStart; sbStart = null; sbPreview = null;
    if (!start || !sbRegions.length) { sbRegions = []; return; }
    // touching / nearly touching regions fuse into one shape with one continuous outline
    const merged = sbAlt ? sbRegions.slice(1).reduce((m, r) => m.unite(r), sbRegions[0]) : fuseGeoms(sbRegions);
    sbRegions = [];
    const all = sbShapes();
    const gs = all.filter(s => s.g.bounds.intersects(merged.bounds) && Math.abs((s.g.intersect(merged) as any).area || 0) > 0.5);
    if (!gs.length) return;
    // clicking a lone shape that overlaps nothing would just rebuild it: ignore
    if (!sbAlt && gs.length === 1 && Math.abs(Math.abs((gs[0].g as any).area) - Math.abs((merged as any).area)) < 1) return;
    // style (fill, outline, effects, blend…) comes from the topmost shape under the starting point
    const P = new paper.Point(start.x, start.y);
    const styleSrc = [...gs].reverse().find(s => s.g.contains(P))?.it || gs[gs.length - 1].it;
    // shapes swallowed completely hand their shading over to the merged shape
    const rests = new Map(gs.map(s => [s, s.g.subtract(merged)] as const));
    const consumed = gs.filter(s => Math.abs((rests.get(s) as any).area || 0) < 0.5);
    const srcRun: Item[] = [];
    for (const s of new Set([gs.find(g => g.it === styleSrc)!, ...consumed])) {
      const f = store.find(s.it.id); if (!f) continue;
      srcRun.push(...clipRun(f.parent, f.index).map(r => cloneItem(r)));
    }
    const top = gs.map(s => store.find(s.it.id)!).filter(Boolean).sort((a, b) => b.index - a.index)[0];
    const parent = top.parent, topItem = top.item, topP = store.parentMatrix(topItem.id);
    let built: PathItem | null = null;
    if (!sbAlt) {
      // the merged shape keeps the look of the shape you started on, plus the outline and effects of the others
      built = mergedStyle(gs.map(s => s.it), styleSrc);
      built.name = 'Built shape'; built.rule = 'nonzero';
      // Paint mode: the region takes the current Fill colour (as in Illustrator's live paint)
      if ((store.opts as any).sbPaint) built.fill = JSON.parse(JSON.stringify(store.fill));
      const c = merged.clone({ insert: false } as any) as paper.PathItem;
      c.transform(new paper.Matrix(inv(topP) as any));
      built.sub = fromPaper(c); built.m = [...IDENTITY] as Mat;
      // place it above the top shape (and its shading layers)
      const ti = parent.indexOf(topItem);
      parent.splice(ti + 1 + clipRun(parent, ti).length, 0, built, ...srcRun);
    }
    for (const s of gs) {
      const rest = rests.get(s)!;
      if (Math.abs((rest as any).area || 0) < 0.5) {
        const f = store.find(s.it.id); if (!f) continue;
        f.parent.splice(f.index, 1 + clipRun(f.parent, f.index).length); // remove with its shading
      } else setFromWorld(s.it, rest);
    }
    store.selection = built ? [built.id] : store.selection.filter(id => store.get(id));
    sbKey = '';
    store.commit(sbAlt ? 'Shape builder: delete' : 'Shape builder: merge');
    store.emit('selection');
  },
  overlay() {
    let s = '';
    for (const g of sbGeoms) s += `<path d="${toScreenD(g.g)}" class="ov-sb-outline"/>`;
    if (sbRegions.length) s += sbRegions.map(r => `<path d="${toScreenD(r)}" class="ov-sb${sbAlt ? ' del' : ''}"/>`).join('');
    // the merged result's outline while dragging (and the Fill colour in Paint mode)
    if (sbRegions.length > 1 && sbPreview && !sbAlt) s += `<path d="${toScreenD(sbPreview)}" class="ov-path" style="stroke-width:2${(store.opts as any).sbPaint && store.fill.t === 'solid' ? `;fill:${store.fill.c};fill-opacity:.5` : ''}"/>`;
    else if (!sbRegions.length && sbHover && (store.opts as any).sbPaint && !sbAlt && store.fill.t === 'solid') s += `<path d="${toScreenD(sbHover)}" style="fill:${store.fill.c};fill-opacity:.5;pointer-events:none"/>`;
    else if (sbHover) s += `<path d="${toScreenD(sbHover)}" class="ov-sb hover${sbAlt ? ' del' : ''}"/>`;
    void lastPointer; void ap;
    return s;
  },
  deactivate() { sbHover = null; sbRegions = []; sbPreview = null; },
  cancel() { sbStart = null; sbRegions = []; sbPreview = null; requestOverlay(); },
});
