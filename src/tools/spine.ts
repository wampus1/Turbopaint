// Spine tool: draw a centreline and get a filled, tapered body around it (limbs, necks, tails, horns, tentacles,
// branches). The body is a live Spine Body modifier on the line, so the curve stays editable with Reshape, Puppet
// warp or Smooth, and its width profile has handles on the canvas. A spine started on another body of the same
// colour joins that body (the outlines merge into one shape).
import { registerTool, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { requestOverlay, lastPointer, overlayExtras, preDown, stageLocal } from '../canvas';
import { sp } from './helpers';
import { paper, fromPaper, toPaper, itemSub, inv, simplifyTo, ap } from '../geom';
import type { Mat, Paint } from '../model';
import { PathItem, newPath, NONE } from '../model';
import { newModifier, parseProfile, profileStr, profileAt, drawSub, bodyParts } from '../modifiers';
import { basePaintColor } from '../ops';

export const SPINE_PROFILES: Record<string, string> = {
  Limb: '0:0.8,0.15:1,0.55:0.7,1:0.55',
  Tail: '0:1,0.3:0.85,1:0.03',
  Horn: '0:1,0.6:0.45,1:0.02',
  Neck: '0:1,0.5:0.7,1:0.85',
  Tentacle: '0:1,0.5:0.55,1:0.04',
  Even: '0:1,1:1',
  Bulge: '0:0.35,0.45:1,1:0.35',
};
const opt = () => store.opts as any;
const width = () => +opt().spineWidth || 40;
const profile = () => SPINE_PROFILES[opt().spineProfile] || SPINE_PROFILES.Tail;
const bodyMod = (it: PathItem) => (it.mods || []).find(m => m.type === 'body' && m.on) as { p: Record<string, number | string> } | undefined;

let pts: [number, number][] = [], drawing = false;
function fillPaint(): Paint {
  const f = store.fill.t !== 'none' ? store.fill : store.stroke.t !== 'none' ? store.stroke : { t: 'solid', c: '#8a5a3cff' } as Paint;
  return JSON.parse(JSON.stringify(f));
}
/** A body object (same colour) under a page point, to join a new spine onto. */
function bodyAt(x: number, y: number, fill: Paint): PathItem | null {
  const list = store.scopeContainer();
  for (let i = list.length - 1; i >= 0; i--) {
    const it = list[i];
    if (it.type !== 'path' || !it.visible || it.locked || !bodyMod(it)) continue;
    if (basePaintColor(it.fill) !== basePaintColor(fill)) continue;
    const W = store.worldMatrix(it.id), g = toPaper(drawSub(it), W, it.rule);
    if (g.contains(new paper.Point(x, y))) return it;
  }
  return null;
}
registerTool({
  id: 'spine', label: 'Spine Body', key: 'shift+b', icon: I.spine, cursor: 'crosshair',
  hint: 'Draw a centreline: it becomes a tapered body (limb, neck, tail, horn…) · Start on another body of the same colour to join it · Drag the width handles to shape it · Uses the Fill colour',
  down(e) { drawing = true; pts = [[e.x, e.y]]; },
  move(e) { if (!drawing) return; const l = pts[pts.length - 1]; if (Math.hypot(e.x - l[0], e.y - l[1]) * store.view.zoom > 2) pts.push([e.x, e.y]); requestOverlay(); },
  up() {
    drawing = false;
    if (pts.length < 2) { pts = []; return; }
    const path = new paper.Path({ segments: pts, insert: false } as any);
    if (path.length * store.view.zoom < 6) { pts = []; return; }
    simplifyTo(path, (1.2 + 4 * (opt().spineSmooth ?? 0.5)) / store.view.zoom);
    const fill = fillPaint();
    const join = bodyAt(pts[0][0], pts[0][1], fill);
    pts = [];
    if (join) {
      // the new spine becomes another centreline of that body (the modifier merges the outlines)
      path.transform(new paper.Matrix(inv(store.worldMatrix(join.id))));
      const before = itemSub(join), k = before.filter(q => !q.closed && q.pts.length > 1).length, m = bodyMod(join)!;
      join.sub = [...before, ...fromPaper(path)]; delete join.shape;
      // a branch keeps the tool's own width and shape (a thin horn on a thick head)
      const parts = bodyParts(m.p); while (parts.length < k) parts.push({});
      parts[k] = { w: width(), prof: profile(), ends: opt().spineEnds || 'round' };
      m.p.subs = JSON.stringify(parts);
      store.select([join.id]); store.commit('Spine branch'); return;
    }
    const P = store.scope ? store.worldMatrix(store.scope) : [1, 0, 0, 1, 0, 0] as Mat;
    path.transform(new paper.Matrix(inv(P)));
    const it = newPath(fromPaper(path), fill, store.stroke.t !== 'none' && opt().spineOutline ? JSON.parse(JSON.stringify(store.stroke)) : NONE, opt().spineOutline ? Math.max(0.5, +store.opts.pencilWidth || 2) : 0, 'Spine body');
    const m = newModifier('body'); m.p = { ...m.p, width: width(), prof: profile(), ends: opt().spineEnds || 'round' };
    it.mods = [m];
    store.scopeContainer().push(it);
    store.select([it.id]);
    store.commit('Spine body');
  },
  overlay() {
    if (!drawing || pts.length < 2) return '';
    // preview: the centreline and an approximate outline at the start / end widths
    const path = new paper.Path({ segments: pts, insert: false } as any), L = path.length, prof = parseProfile(profile());
    let left = '', right = '';
    const N = Math.min(80, Math.max(4, Math.round(L / 4)));
    for (let i = 0; i <= N; i++) {
      const o = (L * i) / N, q = path.getPointAt(o), n = path.getNormalAt(o); if (!q || !n) continue;
      const hw = (width() * profileAt(prof, i / N)) / 2, a = sp({ x: q.x + n.x * hw, y: q.y + n.y * hw }), b = sp({ x: q.x - n.x * hw, y: q.y - n.y * hw });
      left += `${left ? 'L' : 'M'}${a.x.toFixed(1)} ${a.y.toFixed(1)}`; right = `L${b.x.toFixed(1)} ${b.y.toFixed(1)}` + right;
    }
    return `<path d="${left}${right}Z" class="ov-stroke" style="fill:${basePaintColor(fillPaint()).slice(0, 7)};opacity:.6"/>`
      + `<path d="M${pts.map(q => { const p = sp({ x: q[0], y: q[1] }); return `${p.x.toFixed(1)} ${p.y.toFixed(1)}`; }).join('L')}" fill="none" stroke="#fff" stroke-width="1" stroke-dasharray="3 3"/>`;
  },
  cancel() { drawing = false; pts = []; },
} as Tool);
void lastPointer;

// ---------- width handles of a selected spine body ----------
// Every centreline (trunk and branches) has diamond handles at its profile points; a body whose sides are shaped
// separately has handles on both sides. Dragging a branch's handle gives that branch its own profile.
interface WH { it: PathItem; k: number; side: 1 | -1; i: number; x: number; y: number; t: number }
const handlesOn = () => store.selection.length === 1 && (store.tool === 'select' || store.tool === 'direct' || store.tool === 'spine');
function spines(it: PathItem) { return itemSub(it).filter(q => !q.closed && q.pts.length > 1).map(q => toPaper([q]) as paper.Path); }
type BP = { p: Record<string, number | string> };
/** A centreline's profile string for one side ('' = the right side follows the left). */
function profOf(m: BP, k: number, side: 1 | -1): string {
  const o = bodyParts(m.p)[k];
  if (o && o.prof !== undefined) return side > 0 ? o.prof : o.prof2 || '';
  return side > 0 ? String(m.p.prof || '') : String(m.p.prof2 || '');
}
function widthOf(m: BP, k: number) { const o = bodyParts(m.p)[k]; return o && o.w !== undefined ? o.w : +m.p.width || 1; }
function setProf(m: BP, k: number, side: 1 | -1, v: string) {
  const parts = bodyParts(m.p), o = parts[k];
  if (k === 0 && !(o && o.prof !== undefined)) { if (side > 0) m.p.prof = v; else m.p.prof2 = v; return; }
  while (parts.length <= k) parts.push({});
  const q = parts[k];
  if (q.prof === undefined) { q.prof = String(m.p.prof || ''); if (m.p.prof2) q.prof2 = String(m.p.prof2); }
  if (side > 0) q.prof = v; else q.prof2 = v;
  m.p.subs = JSON.stringify(parts);
}
function widthHandles(): WH[] {
  if (!handlesOn()) return [];
  const f = store.find(store.selection[0]); if (!f || f.item.type !== 'path') return [];
  const it = f.item, m = bodyMod(it); if (!m) return [];
  const W = store.worldMatrix(it.id), out: WH[] = [];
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
let wdrag: WH | null = null;
export function mountSpineHandles() {
  overlayExtras.push(() => {
    const hs = widthHandles(); if (!hs.length) return '';
    let s = '';
    const f = store.find(store.selection[0])!, it = f.item as PathItem, ps = spines(it), W = store.worldMatrix(it.id);
    for (const h of hs) {
      const path = ps[h.k], c = path.getPointAt(h.t * path.length)!, cw = sp(ap(W, c.x, c.y)), p = sp(h);
      const on = wdrag && wdrag.i === h.i && wdrag.k === h.k && wdrag.side === h.side;
      s += `<line x1="${cw.x}" y1="${cw.y}" x2="${p.x}" y2="${p.y}" class="ov-light-aim"/><rect x="${p.x - 4.5}" y="${p.y - 4.5}" width="9" height="9" rx="2" transform="rotate(45 ${p.x} ${p.y})" class="ov-light-dot${on ? ' drag' : ''}${h.side < 0 ? ' side2' : ''}"/>`;
    }
    return s;
  });
  preDown.push(e => {
    const hs = widthHandles(); if (!hs.length) return false;
    const it = hs[0].it, m = bodyMod(it)!, W = store.worldMatrix(it.id), Wi = inv(W), ps = spines(it);
    let best: WH | null = null, bd = 10;
    for (const h of hs) { const p = sp(h); const d = Math.hypot(p.x - e.sx, p.y - e.sy); if (d < bd) { bd = d; best = h; } }
    if (best && e.alt) { // Alt+click a handle: remove that width point
      const prof = parseProfile(profOf(m, best.k, best.side));
      if (prof.length > 2) { prof.splice(best.i, 1); setProf(m, best.k, best.side, profileStr(prof)); store.commit('Remove width point'); requestOverlay(); }
      return true;
    }
    if (!best) {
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
    wdrag = best;
    const { k, side, i: idx } = best, path = ps[k];
    const prof = parseProfile(profOf(m, k, side)), ends = idx === 0 || idx === prof.length - 1, w = widthOf(m, k);
    const mv = (ev: PointerEvent) => {
      const wp = store.screenToWorld(stageLocal(ev.clientX, ev.clientY)), l = ap(Wi, wp.x, wp.y);
      const loc = path.getNearestLocation(new paper.Point(l.x, l.y)); if (!loc) return;
      const q = prof[idx];
      // the first and last points stay at the ends; others slide along the spine (not past their neighbours)
      if (!ends) q.t = Math.max(prof[idx - 1].t + 0.01, Math.min(prof[idx + 1].t - 0.01, loc.offset / path.length));
      const c = path.getPointAt(q.t * path.length)!;
      q.w = Math.max(0, (2 * Math.hypot(l.x - c.x, l.y - c.y)) / (w || 1));
      setProf(m, k, side, profileStr(prof));
      store.live([it.id]); requestOverlay();
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); wdrag = null; store.commit('Body width'); store.emit('selection'); requestOverlay(); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    return true;
  });
}
