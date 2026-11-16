// Width tool and Shape Builder (inspired by Illustrator / Affinity / Linearity Curve).
import { registerTool, PEvt, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { requestOverlay, lastPointer } from '../canvas';
import { sp, setCursor, label, fmt } from './helpers';
import { paper, toPaper, fromPaper, itemSub, inv, Pt, ap } from '../geom';
import { PathItem, Item, newPath, IDENTITY, Mat } from '../model';
import { widthAt } from '../width';
import { toast } from '../ops';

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
let wDrag: { hit: WHit; idx: number } | null = null;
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
  hint: 'Drag across an outlined path to make it thicker or thinner at that spot · Alt+click a width point to remove it · Presets are under Appearance → Width profile',
  hover(e) { const h = widthHit(e); if (JSON.stringify(h) !== JSON.stringify(wHover)) { wHover = h; requestOverlay(); } },
  down(e) {
    const hit = widthHit(e); if (!hit) return;
    const it = store.get(hit.id) as PathItem;
    if (!it.wp || !it.wp.length) it.wp = [{ t: 0, w: 1 }, { t: 1, w: 1 }];
    let idx = it.wp.findIndex(q => Math.abs(q.t - hit.t) < 0.035);
    if (e.alt) { if (idx >= 0) { it.wp.splice(idx, 1); if (it.wp.length < 1) delete it.wp; store.commit('Remove width point'); } return; }
    if (idx < 0) { it.wp.push({ t: hit.t, w: widthAt(it.wp, hit.t) }); it.wp.sort((a, b) => a.t - b.t); idx = it.wp.findIndex(q => q.t === hit.t); }
    wDrag = { hit, idx };
  },
  move(e) {
    if (!wDrag) return;
    const it = store.get(wDrag.hit.id) as PathItem; if (!it?.wp) return;
    const { p, k } = wDrag.hit;
    const d = Math.hypot(e.x - p.x, e.y - p.y);
    it.wp[wDrag.idx].w = Math.max(0, Math.min(20, (2 * d) / (it.sw * k)));
    store.live();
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
    const w = (it.sw * h.k * widthAt(it.wp || [], h.t)) / 2;
    const a = sp({ x: h.p.x + h.n.x * w, y: h.p.y + h.n.y * w }), b = sp({ x: h.p.x - h.n.x * w, y: h.p.y - h.n.y * w });
    s += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="ov-hline"/><circle cx="${a.x}" cy="${a.y}" r="4" class="ov-hdot"/><circle cx="${b.x}" cy="${b.y}" r="4" class="ov-hdot"/>`;
    if (wDrag) s += label(sp(h.p).x, sp(h.p).y + 14, `${fmt(it.sw * widthAt(it.wp || [], h.t))} px`);
    return s;
  },
  deactivate() { wHover = null; wDrag = null; },
});

// ======================= Shape Builder =======================
let sbGeoms: { it: PathItem; g: paper.PathItem }[] = [];
let sbKey = '';
let sbRegions: paper.PathItem[] = [];
let sbStart: Pt | null = null;
let sbHover: paper.PathItem | null = null;
let sbAlt = false;
function sbShapes() {
  const sel = store.selectedPaths().filter(p => !p.clip && !p.locked);
  const key = sel.map(p => p.id).join() + '|' + store.historyLabels.undo.length;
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
const containsAny = (list: paper.PathItem[], pt: Pt) => list.some(g => g.contains(new paper.Point(pt.x, pt.y)));
registerTool({
  id: 'shapeBuilder', label: 'Shape Builder', key: 'shift+m', icon: I.shapeBuilder, cursor: 'crosshair',
  hint: 'Select overlapping shapes, then drag across regions to merge them into one shape · Alt+drag deletes the regions you cross · Click a single region to split it out',
  activate() { sbKey = ''; if (store.selectedPaths().length < 2) toast('Select two or more overlapping shapes for the Shape Builder'); },
  hover(e) { sbAlt = e.alt; const r = regionAt(e); sbHover = r; setCursor(this as any, r ? (e.alt ? 'not-allowed' : 'cell') : 'crosshair'); requestOverlay(); },
  down(e) {
    sbAlt = e.alt; sbStart = { x: e.x, y: e.y };
    const r = regionAt(e); sbRegions = r ? [r] : [];
  },
  move(e) {
    if (!sbStart) return;
    sbAlt = e.alt || sbAlt;
    if (containsAny(sbRegions, e)) return;
    const r = regionAt(e); if (r) sbRegions.push(r);
  },
  up() {
    const start = sbStart; sbStart = null;
    if (!start || !sbRegions.length) { sbRegions = []; return; }
    let merged = sbRegions[0];
    for (const r of sbRegions.slice(1)) merged = merged.unite(r);
    sbRegions = [];
    const gs = sbShapes();
    // style comes from the topmost shape under the starting point
    const P = new paper.Point(start.x, start.y);
    const styleSrc = [...gs].reverse().find(s => s.g.contains(P))?.it || gs[gs.length - 1].it;
    const top = gs.map(s => store.find(s.it.id)!).filter(Boolean).sort((a, b) => b.index - a.index)[0];
    const topP = store.parentMatrix(top.item.id), topIdx = top.parent.indexOf(top.item);
    for (const s of gs) {
      const rest = s.g.subtract(merged);
      if (Math.abs((rest as any).area || 0) < 0.5) store.remove(s.it.id);
      else setFromWorld(s.it, rest);
    }
    const ids: string[] = [];
    if (!sbAlt) {
      const it = newPath([], JSON.parse(JSON.stringify(styleSrc.fill)), JSON.parse(JSON.stringify(styleSrc.stroke)), styleSrc.sw, 'Built shape');
      it.join = styleSrc.join; it.cap = styleSrc.cap; it.opacity = styleSrc.opacity;
      const parent = top.parent;
      const c = merged.clone({ insert: false } as any) as paper.PathItem;
      c.transform(new paper.Matrix(inv(topP) as any));
      it.sub = fromPaper(c);
      const at = parent.includes(top.item) ? parent.indexOf(top.item) + 1 : Math.min(topIdx, parent.length);
      parent.splice(at, 0, it);
      ids.push(it.id);
    }
    store.selection = [...store.selection.filter(id => store.get(id)), ...ids];
    sbKey = '';
    store.commit(sbAlt ? 'Shape builder: delete' : 'Shape builder: merge');
    store.emit('selection');
  },
  overlay() {
    let s = '';
    for (const g of sbGeoms) s += `<path d="${toScreenD(g.g)}" class="ov-sb-outline"/>`;
    if (sbRegions.length) s += sbRegions.map(r => `<path d="${toScreenD(r)}" class="ov-sb${sbAlt ? ' del' : ''}"/>`).join('');
    else if (sbHover) s += `<path d="${toScreenD(sbHover)}" class="ov-sb hover${sbAlt ? ' del' : ''}"/>`;
    void lastPointer; void ap;
    return s;
  },
  deactivate() { sbHover = null; sbRegions = []; },
});
