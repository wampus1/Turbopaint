import { registerTool, PEvt, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { hitTest, lastPointer, requestOverlay, zoomAt, zoomToRect, isSpaceDown } from '../canvas';
import { label, fmt, sp, setCursor, rectScreen, backToSelect, angleStep, addSymmetryCopies } from './helpers';
import { blendShapes, blendPreview, basePaintColor, clipBaseId, svgToCanvas, toast } from '../ops';
import { pageToSVG } from '../render';
import { fillLineArt, perspectiveSnap } from './detail';
import { shapesOnPlane, pageToPlane, onPlane } from '../perspective';
import { Pt, P, snapAngle, ptsBounds, inv, ap, mul } from '../geom';
import { newPath, PathItem, ShapeMeta, PNode, SubPath, NONE, Paint, solid, Item, uid } from '../model';
import { snapPoint, guidesSvg, clearGuides } from '../snap';
import { toPaper, fromPaper, paper, itemSub, subToD } from '../geom';
import { normHex, toHex, parseColor, mix as mixHex } from '../color';

const container = () => store.scopeContainer();
function parentInv() { return store.scope ? inv(store.worldMatrix(store.scope)) : null; }
function place(it: PathItem) {
  const pi = parentInv();
  if (pi) it.m = mul(pi, it.m);
  container().push(it);
}

// ---------- rectangle / ellipse / polygon / star ----------
function shapeTool(id: 'rect' | 'ellipse' | 'polygon' | 'star', lbl: string, key: string, icon: string): Tool {
  let start: Pt | null = null, cur: Pt | null = null, alt = false, shift = false, flat = false;
  /** The shape as dragged; with a perspective grid shown it is drawn on the grid's plane (Ctrl: flat). */
  const build = (): PathItem | null => {
    const pl = !flat && start && cur ? shapesOnPlane() : null;
    const a = pl && pageToPlane(pl, start!), b = pl && pageToPlane(pl, cur!);
    if (!pl || !a || !b) return buildFlat();
    const s0 = start, c0 = cur;
    start = a; cur = b;
    const it = buildFlat();
    start = s0; cur = c0;
    if (it && !onPlane(it, pl)) return null;
    return it;
  };
  const buildFlat = (): PathItem | null => {
    if (!start || !cur) return null;
    let x0 = start.x, y0 = start.y, x1 = cur.x, y1 = cur.y;
    let w = x1 - x0, h = y1 - y0;
    if (shift) { const m = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * m; h = Math.sign(h || 1) * m; }
    if (alt) { x0 = start.x - w; y0 = start.y - h; w *= 2; h *= 2; }
    const x = Math.min(x0, x0 + w), y = Math.min(y0, y0 + h);
    w = Math.abs(w); h = Math.abs(h);
    if (w < 0.5 && h < 0.5) return null;
    let shape: ShapeMeta, m: [number, number, number, number, number, number];
    const o = store.opts;
    if (id === 'rect') { const r = Math.min(o.rectRadius, w / 2, h / 2); shape = { k: 'rect', w, h, r: [r, r, r, r] }; m = [1, 0, 0, 1, x, y]; }
    else if (id === 'ellipse') { shape = { k: 'ellipse', w, h }; m = [1, 0, 0, 1, x, y]; }
    else if (id === 'polygon' && o.polyKind && o.polyKind !== 'polygon') {
      // more live shapes in the Polygon tool (no extra toolbox buttons): arrow, speech bubble, heart
      const k = o.polyKind;
      shape = k === 'arrow' ? { k, w, h, sh: 0.45, hl: 0.4 } : k === 'bubble' ? { k, w, h, tx: 0.2 } : { k: 'heart', w, h };
      m = [1, 0, 0, 1, x, y];
    } else {
      const r = Math.min(w, h) / 2 || 1;
      shape = id === 'polygon' ? { k: 'polygon', r, n: o.polySides, cr: 0 } : { k: 'star', r, ir: r * o.starInner, n: o.starPoints, cr: 0 };
      // non-uniform drag stretches the radial shape
      m = [w / 2 / r, 0, 0, h / 2 / r, x + w / 2, y + h / 2];
    }
    const kindName = id === 'polygon' && o.polyKind && o.polyKind !== 'polygon' ? ({ arrow: 'Arrow', bubble: 'Speech bubble', heart: 'Heart' } as Record<string, string>)[o.polyKind] : lbl;
    const it = newPath([], store.defaultFill(), store.defaultStroke(), store.strokeWidth, kindName || lbl);
    it.shape = shape; it.m = m; it.join = 'round';
    if (store.fill.t === 'none' && store.strokeWidth === 0) it.stroke = solid('#000000ff');
    return it;
  };
  const t: Tool = {
    id, label: lbl, key, icon, cursor: 'crosshair',
    hint: (id === 'polygon' ? 'Drag to draw · ↑/↓ while drawing: more/fewer sides · Shift: equal sides · Alt: from centre · Ctrl: no snapping'
      : id === 'star' ? 'Drag to draw · ↑/↓ while drawing: more/fewer points · ←/→: thinner/fatter star · Shift: equal sides · Alt: from centre'
      : id === 'rect' ? 'Drag to draw · ↑/↓ while drawing: rounder/sharper corners · Shift: square · Alt: from centre · Select a rectangle to drag its corner-radius dots'
      : 'Drag to draw · Shift: circle · Alt: from centre · Ctrl: disable snapping') + ' · Hold Space while dragging to move it',
    keydown(e) {
      // adjust the shape while it is being drawn, like Illustrator's arrow keys
      if (!start || !e.key.startsWith('Arrow')) return false;
      const o = store.opts, up = e.key === 'ArrowUp', down = e.key === 'ArrowDown', side = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
      if (id === 'polygon' && (up || down)) o.polySides = Math.max(3, Math.min(64, o.polySides + (up ? 1 : -1)));
      else if (id === 'star' && (up || down)) o.starPoints = Math.max(3, Math.min(64, o.starPoints + (up ? 1 : -1)));
      else if (id === 'star' && side) o.starInner = Math.max(0.05, Math.min(0.95, +(o.starInner + side * 0.05).toFixed(2)));
      else if (id === 'rect' && (up || down)) o.rectRadius = Math.max(0, o.rectRadius + (up ? 2 : -2));
      else return false;
      store.savePrefs(); store.emit('opts'); requestOverlay();
      return true;
    },
    down(e) { start = snapPoint(e, [], e.ctrl); cur = start; alt = e.alt; shift = e.shift; flat = e.ctrl; },
    cancel() { start = cur = null; clearGuides(); },
    move(e) {
      const nc = snapPoint(e, [], e.ctrl);
      // hold Space while dragging to move the shape instead of resizing it
      if (isSpaceDown() && start && cur) start = { x: start.x + nc.x - cur.x, y: start.y + nc.y - cur.y };
      cur = nc; alt = e.alt; shift = e.shift; flat = e.ctrl;
    },
    up() {
      // a click (or a twitch) makes nothing, at any zoom
      const tiny = !start || !cur || Math.hypot(cur.x - start.x, cur.y - start.y) * store.view.zoom < 3;
      const it = tiny ? null : build(); start = cur = null; clearGuides();
      if (!it) return;
      // radial shapes keep live params only when drawn uniformly
      if (it.shape && (it.shape.k === 'polygon' || it.shape.k === 'star') && Math.abs(it.m[0] - it.m[3]) < 1e-6) { const s = it.m[0]; it.shape.r *= s; if (it.shape.k === 'star') it.shape.ir *= s; it.m = [1, 0, 0, 1, it.m[4], it.m[5]]; }
      place(it);
      const f = store.find(it.id); if (f) addSymmetryCopies(it, f.parent);
      store.selection = [it.id];
      store.commit('Draw ' + lbl.toLowerCase());
      store.emit('selection');
    },
    overlay() {
      let s = guidesSvg();
      const it = build();
      if (it && start && cur) {
        const sub = itemSub(it);
        const W = it.m;
        const d = sub.map(sb => {
          const pts = sb.pts.map(p => { const q = sp(ap(W, p.x, p.y)); return q; });
          return sb.pts.map((p, i) => {
            const q = pts[i];
            if (i === 0) return `M${q.x} ${q.y}`;
            const a = sb.pts[i - 1];
            const c1 = sp(ap(W, a.x + a.ox, a.y + a.oy)), c2 = sp(ap(W, p.x + p.ix, p.y + p.iy));
            return `C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${q.x} ${q.y}`;
          }).join('') + (() => { const a = sb.pts[sb.pts.length - 1], b = sb.pts[0]; const c1 = sp(ap(W, a.x + a.ox, a.y + a.oy)), c2 = sp(ap(W, b.x + b.ix, b.y + b.iy)), q = pts[0]; return `C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${q.x} ${q.y}Z`; })();
        }).join('');
        s += `<path d="${d}" class="ov-preview"/>`;
        const b = ptsBounds([start, cur]);
        const sc = sp({ x: cur.x, y: cur.y });
        const o = store.opts;
        const extra = id === 'polygon' ? ` · ${o.polySides} sides` : id === 'star' ? ` · ${o.starPoints} points` : id === 'rect' && o.rectRadius ? ` · r ${o.rectRadius}` : '';
        s += label(sc.x, sc.y + 16, `${fmt(Math.abs(b.w) * (alt ? 2 : 1))} × ${fmt(Math.abs(b.h) * (alt ? 2 : 1))}${extra}`);
      }
      return s;
    },
  };
  return t;
}
registerTool(shapeTool('rect', 'Rectangle', 'r', I.rect));
registerTool(shapeTool('ellipse', 'Ellipse', 'o', I.ellipse));
registerTool(shapeTool('polygon', 'Polygon', 'y', I.polygon));
registerTool(shapeTool('star', 'Star', 'shift+y', I.star));

// ---------- line ----------
let lStart: Pt | null = null, lCur: Pt | null = null, lOrigin: Pt | null = null;
let lConnA: { id: string; x: number; y: number } | null = null, lConnB: { id: string; x: number; y: number } | null = null;
/** An arrowhead at `tip`: open (two strokes), triangle (filled), dot or bar. */
export function arrowHead(tip: Pt, from: Pt, size: number, style = 'open'): SubPath {
  const a = Math.atan2(tip.y - from.y, tip.x - from.x), sp1 = 0.5;
  if (style === 'dot') {
    const r = size * 0.35, K = 0.5523 * r;
    return { closed: true, pts: [P(tip.x + r, tip.y, 0, -K, 0, K, 'sym'), P(tip.x, tip.y + r, K, 0, -K, 0, 'sym'), P(tip.x - r, tip.y, 0, K, 0, -K, 'sym'), P(tip.x, tip.y - r, -K, 0, K, 0, 'sym')] };
  }
  if (style === 'bar') { const nx = -Math.sin(a) * size * 0.45, ny = Math.cos(a) * size * 0.45; return { closed: false, pts: [P(tip.x - nx, tip.y - ny), P(tip.x + nx, tip.y + ny)] }; }
  const pts = [P(tip.x - Math.cos(a - sp1) * size, tip.y - Math.sin(a - sp1) * size), P(tip.x, tip.y), P(tip.x - Math.cos(a + sp1) * size, tip.y - Math.sin(a + sp1) * size)];
  return { closed: style === 'triangle', pts };
}
/** Arrowhead size for an outline width (Line mode bar: Size multiplies it). */
const headSize = (sw: number) => (sw * 3 + 6) * ((store.opts as any).arrowSize ?? 1);
/** Rebuilds a line's arrowheads from its main stroke (after a connector end moved). */
export function rebuildHeads(it: PathItem) {
  const h = it.heads; const main = it.sub[0]; if (!h || !main || main.pts.length < 2) return;
  const a = main.pts[0], b = main.pts[main.pts.length - 1];
  it.sub = [main];
  if (h.end) it.sub.push(arrowHead(b, main.pts[main.pts.length - 2], h.size, h.style));
  if (h.start) it.sub.push(arrowHead(a, main.pts[1], h.size, h.style));
}
// ---------- connectors: line ends attached to shapes follow them ----------
/** The shape under a point that a line end can attach to (not the line being drawn, not other lines). */
function attachTarget(e: Pt & { sx: number; sy: number }): { id: string; x: number; y: number } | null {
  // off unless asked for (mode bar: "Attach to shapes"): a line drawn over a drawing shouldn't get tied to it
  if (!(store.opts as any).lineAttach) return null;
  const id = hitTest(e.sx, e.sy, { deep: true }); const it = id ? store.get(id) : null;
  if (!it || it.locked || (it.type === 'path' && (it.conn || itemSub(it).every(sb => !sb.closed)))) return null;
  const l = ap(inv(store.worldMatrix(it.id)), e.x, e.y);
  return { id: it.id, x: l.x, y: l.y };
}
store.commitHooks.push(() => {
  // connectors whose shapes moved, turned or changed size: their ends go back onto the shapes
  for (const { item } of store.allItemsFlat()) {
    if (item.type !== 'path' || !item.conn) continue;
    const it = item as PathItem, main = it.sub[0]; if (!main || main.pts.length < 2 || it.shape) continue;
    const Wi = inv(store.worldMatrix(it.id));
    let moved = false;
    const W = store.worldMatrix(it.id);
    for (const end of ['a', 'b'] as const) {
      const c = it.conn![end] as { id: string; x: number; y: number; wx?: number; wy?: number } | undefined; if (!c) continue;
      const tgt = store.get(c.id); if (!tgt) { delete it.conn![end]; continue; }
      const w = ap(store.worldMatrix(c.id), c.x, c.y), l = ap(Wi, w.x, w.y);
      const n = end === 'a' ? main.pts[0] : main.pts[main.pts.length - 1];
      const e = ap(W, n.x, n.y), tol = 0.01;
      const shapeMoved = c.wx === undefined || Math.abs(w.x - c.wx) > tol || Math.abs(w.y - c.wy!) > tol;
      const endAway = Math.abs(e.x - w.x) > tol || Math.abs(e.y - w.y) > tol;
      if (shapeMoved && endAway) { n.x = l.x; n.y = l.y; moved = true; } // the shape moved: the end follows it
      else if (endAway) { delete it.conn![end]; continue; } // the line itself was moved or reshaped: it lets go
      c.wx = +w.x.toFixed(4); c.wy = +w.y.toFixed(4);
    }
    if (!it.conn!.a && !it.conn!.b) delete it.conn;
    if (moved) rebuildHeads(it);
  }
});
// Lines snap onto the ends of open paths: starting at an end extends that path, ending on an end joins
// the two into one object (or closes it), and every joint is an ordinary point for the Reshape tool.
interface EndRef { id: string; s: number; end: 'start' | 'end'; p: Pt }
let lAttach: EndRef | null = null, lJoin: EndRef | null = null, lHoverEnd: EndRef | null = null;
function openEnds(): EndRef[] {
  const out: EndRef[] = [];
  for (const it of container()) {
    if (it.type !== 'path' || !it.visible || it.locked || it.clip || it.arrows || it.stroke.t === 'none') continue;
    const W = store.worldMatrix(it.id);
    itemSub(it).forEach((sub, s) => {
      if (sub.closed || sub.pts.length < 2) return;
      const a = sub.pts[0], z = sub.pts[sub.pts.length - 1];
      out.push({ id: it.id, s, end: 'start', p: ap(W, a.x, a.y) }, { id: it.id, s, end: 'end', p: ap(W, z.x, z.y) });
    });
  }
  return out;
}
function nearEnd(e: Pt, skip?: EndRef | null): EndRef | null {
  if (!store.opts.lineConnect) return null;
  const r = 10 / store.view.zoom;
  let best: EndRef | null = null, bd = r;
  for (const en of openEnds()) {
    if (skip && en.id === skip.id && en.s === skip.s && en.end === skip.end) continue;
    const d = Math.hypot(en.p.x - e.x, en.p.y - e.y);
    if (d < bd) { bd = d; best = en; }
  }
  return best;
}
const reversePts = (pts: PNode[]) => [...pts].reverse().map(q => ({ ...q, ix: q.ox, iy: q.oy, ox: q.ix, oy: q.iy }));
function editablePath(id: string): PathItem | null {
  const it = store.get(id) as PathItem | null; if (!it || it.type !== 'path') return null;
  if (it.shape) { it.sub = itemSub(it); delete it.shape; }
  return it;
}
/** Extends path `at` with a straight segment to `to`, joining onto `join` when given. */
function connectLine(at: EndRef, to: Pt, join: EndRef | null) {
  const it = editablePath(at.id); if (!it) return null;
  const Wi = inv(store.worldMatrix(it.id));
  const sub = it.sub[at.s];
  const local = (p: Pt) => ap(Wi, p.x, p.y);
  if (join && join.id === at.id && join.s === at.s) { sub.closed = true; return it; }
  if (join) {
    const other = editablePath(join.id); if (!other) return it;
    const toLocal = mul(Wi, store.worldMatrix(other.id));
    const osub = other.sub[join.s];
    const opts = osub.pts.map(q => { const pp = ap(toLocal, q.x, q.y); const hi = { x: toLocal[0] * q.ix + toLocal[2] * q.iy, y: toLocal[1] * q.ix + toLocal[3] * q.iy }; const ho = { x: toLocal[0] * q.ox + toLocal[2] * q.oy, y: toLocal[1] * q.ox + toLocal[3] * q.oy }; return { ...q, x: pp.x, y: pp.y, ix: hi.x, iy: hi.y, ox: ho.x, oy: ho.y }; });
    if (at.end === 'end') sub.pts.push(...(join.end === 'start' ? opts : reversePts(opts)));
    else sub.pts.unshift(...(join.end === 'end' ? opts : reversePts(opts)));
    other.sub.splice(join.s, 1);
    if (other !== it && !other.sub.length) store.remove(other.id);
    else if (other === it && join.s < at.s) { /* indices shifted, nothing else refers to them */ }
    return it;
  }
  const q = local(to);
  const node = P(q.x, q.y, 0, 0, 0, 0, 'corner');
  if (at.end === 'end') sub.pts.push(node); else sub.pts.unshift(node);
  return it;
}
registerTool({
  id: 'line', label: 'Line', key: 'l', icon: I.line, cursor: 'crosshair',
  hint: 'Drag to draw a line · Start or end on the end of another line to connect them into one object · Start or end on a shape to attach it (it follows the shape) · Shift snaps the angle · Alt draws from the centre · Hold Space while dragging to move it · Arrowheads in the mode bar',
  down(e) {
    lAttach = store.opts.lineArrowEnd || store.opts.lineArrowStart ? null : nearEnd(e);
    lStart = lAttach ? lAttach.p : snapPoint(e, [], e.ctrl); lCur = lStart; lJoin = null;
    lOrigin = lStart; lConnA = lAttach ? null : attachTarget(e); lConnB = null;
  },
  move(e) {
    // hold Space while dragging to move the whole line
    if (isSpaceDown() && lOrigin && lCur && !lAttach) { const dx = e.x - lCur.x, dy = e.y - lCur.y; lOrigin = { x: lOrigin.x + dx, y: lOrigin.y + dy }; lStart = lOrigin; lCur = { x: e.x, y: e.y }; lConnA = null; return; }
    lJoin = store.opts.lineArrowEnd || store.opts.lineArrowStart ? null : nearEnd(e, lAttach);
    lCur = lJoin ? lJoin.p : e.shift && lStart ? snapAngle(lStart, e, angleStep()) : lStart && !e.ctrl ? perspectiveSnap(lStart, snapPoint(e, [], e.ctrl)) : snapPoint(e, [], e.ctrl);
    // Alt: the press point is the line's middle
    if (lOrigin && !lAttach) lStart = e.alt && lCur ? { x: 2 * lOrigin.x - lCur.x, y: 2 * lOrigin.y - lCur.y } : lOrigin;
    lConnB = lJoin || e.alt ? null : attachTarget(e);
    if (e.alt) lConnA = null;
  },
  hover(e) { const h = nearEnd(e); if (JSON.stringify(h) !== JSON.stringify(lHoverEnd)) { lHoverEnd = h; requestOverlay(); } },
  cancel() { lStart = lCur = lOrigin = null; lAttach = lJoin = null; lConnA = lConnB = null; clearGuides(); },
  up() {
    if (!lStart || !lCur || Math.hypot(lCur.x - lStart.x, lCur.y - lStart.y) * store.view.zoom < 3) { lStart = lCur = null; lAttach = lJoin = null; return; }
    // starting on empty space but ending on an end: extend that path backwards instead
    let at = lAttach, join = lJoin, to = lCur;
    if (!at && join) { at = join; join = null; to = lStart; }
    if (at) {
      const it = connectLine(at, to, join);
      lStart = lCur = null; lAttach = lJoin = null; clearGuides();
      if (it) { store.selection = [it.id]; store.commit(join ? 'Join lines' : 'Extend line'); store.emit('selection'); }
      return;
    }
    const sw = store.strokeWidth || 4;
    const sub: SubPath[] = [{ closed: false, pts: [P(lStart.x, lStart.y), P(lCur.x, lCur.y)] }];
    const arrows = store.opts.lineArrowEnd || store.opts.lineArrowStart;
    const style = (store.opts as any).arrowStyle || 'open', hs = headSize(sw);
    if (store.opts.lineArrowEnd) sub.push(arrowHead(lCur, lStart, hs, style));
    if (store.opts.lineArrowStart) sub.push(arrowHead(lStart, lCur, hs, style));
    const stroke: Paint = store.stroke.t === 'none' ? (store.fill.t === 'none' ? solid('#000000ff') : JSON.parse(JSON.stringify(store.fill))) : store.defaultStroke();
    const ink = stroke.t === 'none' ? solid('#000000ff') : stroke;
    // filled heads: the whole line gets the outline colour as its fill (a two-point line has no area to fill)
    const it = newPath(sub, arrows && (style === 'triangle' || style === 'dot') ? JSON.parse(JSON.stringify(ink)) : NONE, ink, sw, 'Line');
    if (arrows) { it.arrows = true; it.heads = { start: !!store.opts.lineArrowStart, end: !!store.opts.lineArrowEnd, style, size: hs }; }
    applyDash(it, store.opts.lineDash);
    const pi = parentInv(); if (pi) it.sub = it.sub.map(s => ({ ...s, pts: s.pts.map(p => { const q = ap(pi, p.x, p.y); return { ...p, x: q.x, y: q.y }; }) }));
    // ends that start or finish on a shape stay attached to it
    if (lConnA || lConnB) it.conn = { ...(lConnA ? { a: lConnA } : {}), ...(lConnB ? { b: lConnB } : {}) };
    lConnA = lConnB = null; lOrigin = null;
    container().push(it);
    addSymmetryCopies(it, container());
    lStart = lCur = null; clearGuides();
    store.selection = [it.id];
    store.commit('Draw line'); store.emit('selection');
  },
  overlay() {
    let s = guidesSvg();
    const ring = (en: EndRef | null, cls: string) => { if (!en) return ''; const q = sp(en.p); return `<circle cx="${q.x}" cy="${q.y}" r="7" class="ov-end ${cls}"/>`; };
    if (lStart && lCur) {
      const a = sp(lStart), b = sp(lCur);
      s += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="ov-preview" style="stroke-width:${Math.max(1, (store.strokeWidth || 4) * store.view.zoom)}"/>`;
      s += ring(lAttach, 'from') + ring(lJoin, 'to');
      // attaching to shapes: a small square where each attached end will hold on
      for (const c of [lConnA && lStart, lConnB && lCur]) if (c) { const q = sp(c); s += `<rect x="${q.x - 4}" y="${q.y - 4}" width="8" height="8" class="ov-end to"/>`; }
      const deg = Math.round((Math.atan2(-(lCur.y - lStart.y), lCur.x - lStart.x) * 180) / Math.PI);
      s += label(b.x, b.y + 16, lJoin ? (lAttach && lJoin.id === lAttach.id && lJoin.s === lAttach.s ? 'close shape' : 'join') : `${fmt(Math.hypot(lCur.x - lStart.x, lCur.y - lStart.y))} px · ${deg}°`);
    } else s += ring(lHoverEnd, 'from');
    return s;
  },
  deactivate() { lHoverEnd = null; },
});

/** Dashed or dotted outlines from the Line / Pen mode bar (dots are round caps on tiny dashes). */
export function applyDash(it: PathItem, kind: string | undefined) {
  const w = it.sw || 2;
  if (kind === 'dash') { it.dash = [w * 3, w * 2]; }
  else if (kind === 'dot') { it.dash = [0.01, w * 2]; it.cap = 'round'; }
}
// ---------- pen ----------
let penPath: { pts: PNode[]; id: string | null; s?: number } | null = null;
/** Curve mode: smooth handles worked out from the neighbouring points (a curve through the clicks). */
function autoSmooth(pts: PNode[], closed: boolean) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const p = pts[i]; if (p.k !== 'auto') continue;
    const a = pts[i - 1] || (closed ? pts[n - 1] : null), b = pts[i + 1] || (closed ? pts[0] : null);
    if (!a || !b) { p.ix = p.iy = p.ox = p.oy = 0; continue; }
    const tx = (b.x - a.x) / 6, ty = (b.y - a.y) / 6;
    p.ix = -tx; p.iy = -ty; p.ox = tx; p.oy = ty;
  }
}
/** An open line end near the pointer (the Pen continues it). */
function openEndAt(e: PEvt): { id: string; s: number; first: boolean } | null {
  for (const it of [...container()].reverse()) {
    if (it.type !== 'path' || !it.visible || it.locked || it.shape) continue;
    const W = store.worldMatrix(it.id);
    for (let s = 0; s < it.sub.length; s++) {
      const sb = it.sub[s]; if (sb.closed || sb.pts.length < 2) continue;
      for (const first of [false, true]) {
        const n = first ? sb.pts[0] : sb.pts[sb.pts.length - 1];
        const q = sp(ap(W, n.x, n.y));
        if (Math.hypot(q.x - e.sx, q.y - e.sy) < 8) return { id: it.id, s, first };
      }
    }
  }
  return null;
}
let penDrag: { idx: number; start: Pt; alt: boolean; last?: Pt } | null = null;
let penHover: PEvt | null = null;
let penPath0: { id: string | null; s?: number } | null = null;
function penFinish(close: boolean) {
  if (!penPath) return;
  const pts = penPath.pts;
  if (store.opts.penCurve) autoSmooth(pts, close);
  penPath0 = { id: penPath.id, s: penPath.s };
  penPath = null; penDrag = null;
  if (pts.length < 2) { store.live(); return; }
  for (const p of pts) if (p.k === 'auto') p.k = 'smooth';
  // continuing an existing line: its points are replaced by the longer path (in its own coordinates)
  const cont0 = penPath0;
  penPath0 = null;
  if (cont0 && cont0.id) {
    const f = store.find(cont0.id);
    if (f && f.item.type === 'path') {
      const it = f.item as PathItem;
      const Wi = inv(store.worldMatrix(it.id));
      it.sub[cont0.s ?? 0] = { closed: close, pts: pts.map(p => { const q = ap(Wi, p.x, p.y); const hi = { x: Wi[0] * p.ix + Wi[2] * p.iy, y: Wi[1] * p.ix + Wi[3] * p.iy }, ho = { x: Wi[0] * p.ox + Wi[2] * p.oy, y: Wi[1] * p.ox + Wi[3] * p.oy }; return { ...p, x: q.x, y: q.y, ix: hi.x, iy: hi.y, ox: ho.x, oy: ho.y }; }) };
      if (close && it.fill.t === 'none') it.fill = store.defaultFill();
      store.selection = [it.id];
      store.commit('Continue path'); store.emit('selection');
      return;
    }
  }
  const it = newPath([{ closed: close, pts }], close ? store.defaultFill() : NONE, store.defaultStroke(), store.strokeWidth || 2, 'Path');
  if (!close) applyDash(it, store.opts.lineDash);
  if (it.stroke.t === 'none' && !close) { it.stroke = solid('#000000ff'); it.sw = 2; }
  const pi = parentInv();
  if (pi) it.sub = it.sub.map(s => ({ ...s, pts: s.pts.map(p => { const q = ap(pi, p.x, p.y); const hi = { x: pi[0] * p.ix + pi[2] * p.iy, y: pi[1] * p.ix + pi[3] * p.iy }, ho = { x: pi[0] * p.ox + pi[2] * p.oy, y: pi[1] * p.ox + pi[3] * p.oy }; return { ...p, x: q.x, y: q.y, ix: hi.x, iy: hi.y, ox: ho.x, oy: ho.y }; }) }));
  container().push(it);
  addSymmetryCopies(it, container());
  store.selection = [it.id];
  store.commit('Pen path'); store.emit('selection');
}
registerTool({
  id: 'pen', label: 'Pen', key: 'p', icon: I.pen, cursor: 'crosshair',
  // mid-path, a held press is placing a point (and you may pause before dragging its handle): no wheel then
  holdOk() { return !penPath; },
  hint: 'Click for corners, drag for curves (Curve mode: clicks make a smooth curve) · Hold Space while dragging to move the point · Backspace or Ctrl+Z removes the last point · Start on the end of an open line to continue it · Click the first point to close · Enter/Esc finishes · Alt+drag breaks the handle · Shift snaps to 45°',
  down(e) {
    let p: Pt = snapPoint(e, [], e.ctrl);
    if (!penPath) {
      // starting on the end of an open line continues it
      const end = openEndAt(e);
      if (end) {
        const it = store.get(end.id) as PathItem, W = store.worldMatrix(it.id);
        let wp = it.sub[end.s].pts.map(n => { const q = ap(W, n.x, n.y); return { ...n, x: q.x, y: q.y, ix: W[0] * n.ix + W[2] * n.iy, iy: W[1] * n.ix + W[3] * n.iy, ox: W[0] * n.ox + W[2] * n.oy, oy: W[1] * n.ox + W[3] * n.oy }; });
        if (end.first) wp = wp.reverse().map(n => ({ ...n, ix: n.ox, iy: n.oy, ox: n.ix, oy: n.iy }));
        penPath = { pts: wp, id: end.id, s: end.s };
        penDrag = null;
        return;
      }
      penPath = { pts: [], id: null };
    }
    const pts = penPath.pts;
    if (pts.length && e.shift) p = snapAngle(pts[pts.length - 1], p, Math.PI / 4);
    if (pts.length > 1) {
      const f = sp(pts[0]);
      if (Math.hypot(f.x - e.sx, f.y - e.sy) < 8) { penDrag = { idx: 0, start: pts[0], alt: e.alt }; closing = true; return; }
    }
    pts.push(P(p.x, p.y, 0, 0, 0, 0, store.opts.penCurve ? 'auto' : 'corner'));
    if (store.opts.penCurve) autoSmooth(pts, false);
    penDrag = { idx: pts.length - 1, start: p, alt: e.alt };
  },
  move(e) {
    if (!penPath || !penDrag) return;
    const n = penPath.pts[penDrag.idx];
    // holding Space while dragging moves the point itself (as in Illustrator), the handle keeps its shape
    if (isSpaceDown()) {
      const lp = penDrag.last || e; const mx = e.x - lp.x, my = e.y - lp.y;
      n.x += mx; n.y += my; penDrag.start = { x: penDrag.start.x + mx, y: penDrag.start.y + my }; penDrag.last = { x: e.x, y: e.y };
      if (store.opts.penCurve) autoSmooth(penPath.pts, false);
      return;
    }
    penDrag.last = { x: e.x, y: e.y };
    const dx = e.x - penDrag.start.x, dy = e.y - penDrag.start.y;
    if (Math.hypot(dx, dy) * store.view.zoom < 2) return;
    n.ox = dx; n.oy = dy;
    if (!e.alt) { n.ix = -dx; n.iy = -dy; n.k = 'sym'; }
    else n.k = 'corner';
    if (closing) { n.ix = -dx; n.iy = -dy; if (!e.alt) { n.ox = dx; n.oy = dy; } else { n.ox = n.ox; } }
  },
  up() {
    penDrag = null;
    if (closing) { closing = false; penFinish(true); }
  },
  hover(e) { penHover = e; requestOverlay(); },
  keydown(e) {
    if (!penPath) return false;
    if (e.key === 'Enter' || e.key === 'Escape') { penFinish(false); return true; }
    // Ctrl+Z while placing points takes back the last point (the path isn't in the history until it's finished)
    if (e.key === 'Backspace' || e.key === 'Delete' || (e.ctrl && !e.shift && e.key.toLowerCase() === 'z')) { penPath.pts.pop(); if (!penPath.pts.length) penPath = null; requestOverlay(); return true; }
    return false;
  },
  deactivate() { penFinish(false); },
  overlay() {
    let s = guidesSvg();
    if (!penPath || !penPath.pts.length) return s;
    const pts = penPath.pts;
    let d = '';
    pts.forEach((p, i) => {
      const q = sp(p);
      if (i === 0) d += `M${q.x} ${q.y}`;
      else { const a = pts[i - 1]; const c1 = sp({ x: a.x + a.ox, y: a.y + a.oy }), c2 = sp({ x: p.x + p.ix, y: p.y + p.iy }); d += `C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${q.x} ${q.y}`; }
    });
    s += `<path d="${d}" class="ov-preview"/>`;
    if (penHover && !penDrag && store.opts.penCurve) {
      // Curve mode: how the curve will run through the next click (the last two segments as they'd become)
      const tmp = pts.map(q => ({ ...q })); tmp.push(P(penHover.x, penHover.y, 0, 0, 0, 0, 'auto')); autoSmooth(tmp, false);
      let rd = '';
      for (let i = Math.max(1, tmp.length - 2); i < tmp.length; i++) { const a = tmp[i - 1], b = tmp[i]; const q0 = sp(a), c1 = sp({ x: a.x + a.ox, y: a.y + a.oy }), c2 = sp({ x: b.x + b.ix, y: b.y + b.iy }), q1 = sp(b); rd += `M${q0.x} ${q0.y}C${c1.x} ${c1.y} ${c2.x} ${c2.y} ${q1.x} ${q1.y}`; }
      s += `<path d="${rd}" class="ov-rubber"/>`;
    } else if (penHover && !penDrag) {
      const a = pts[pts.length - 1]; const q = sp(a), h = sp(penHover), c1 = sp({ x: a.x + a.ox, y: a.y + a.oy });
      s += `<path d="M${q.x} ${q.y}C${c1.x} ${c1.y} ${h.x} ${h.y} ${h.x} ${h.y}" class="ov-rubber"/>`;
    }
    pts.forEach((p, i) => {
      const q = sp(p);
      if (i === pts.length - 1 && (p.ox || p.oy)) {
        const a = sp({ x: p.x + p.ix, y: p.y + p.iy }), b = sp({ x: p.x + p.ox, y: p.y + p.oy });
        s += `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="ov-hline"/><circle cx="${a.x}" cy="${a.y}" r="3.5" class="ov-hdot"/><circle cx="${b.x}" cy="${b.y}" r="3.5" class="ov-hdot"/>`;
      }
      s += `<rect x="${q.x - 4}" y="${q.y - 4}" width="8" height="8" class="ov-node${i === 0 ? ' first' : ''}"/>`;
    });
    // over the first point: a click here closes the shape
    if (penHover && !penDrag && pts.length > 1) { const f = sp(pts[0]); if (Math.hypot(f.x - penHover.sx, f.y - penHover.sy) < 8) s += `<circle cx="${f.x}" cy="${f.y}" r="8" class="ov-end to"/>` + label(f.x, f.y + 20, 'close shape'); }
    return s;
  },
});
let closing = false;

// ---------- fill ----------
let fillHover: string | null = null, fillOnStroke = false;
let fillWhich: 'fill' | 'stroke' = 'fill';
/**
 * What the Fill tool would paint at a point: shading / pattern layers resolve to the object they sit on,
 * clicking inside an unfilled closed outline still finds it, and a click that only touches an outline targets the outline.
 */
function fillTarget(e: PEvt): { id: string; onStroke: boolean } | null {
  const P = new paper.Point(e.x, e.y);
  const geomOf = (it: PathItem) => toPaper(itemSub(it), store.worldMatrix(it.id), it.rule);
  let id = hitTest(e.sx, e.sy, { deep: true });
  if (id) {
    const base = clipBaseId(id);
    if (base && base !== id) id = base;
    const it = store.get(id)!;
    if (it.type === 'path' && it.stroke.t !== 'none' && it.sw > 0) {
      const closed = itemSub(it).some(s => s.closed) || it.fill.t !== 'none';
      const inside = closed && geomOf(it).contains(P);
      return { id, onStroke: !inside };
    }
    return { id, onStroke: false };
  }
  // an unfilled closed shape doesn't catch clicks in its middle, so test its geometry
  const visit = (items: Item[]): string | null => {
    for (let i = items.length - 1; i >= 0; i--) {
      const it = items[i];
      if (!it.visible || it.locked || it.clip) continue;
      if (it.type === 'group') { const r = visit(it.children); if (r) return r; continue; }
      if (it.type === 'path' && it.fill.t === 'none' && itemSub(it).some(s => s.closed) && geomOf(it).contains(P)) return it.id;
    }
    return null;
  };
  const found = visit(container());
  return found ? { id: found, onStroke: false } : null;
}
function applyPaint(it: Item, which: 'fill' | 'stroke', p: Paint) {
  if (it.type === 'group') { it.children.forEach(c => applyPaint(c, which, p)); return; }
  if (it.type === 'image' || it.type === 'symbol') return;
  if (which === 'stroke' && !it.sw) it.sw = store.strokeWidth || 2;
  (it as PathItem)[which] = JSON.parse(JSON.stringify(p));
}
/** Builds the enclosed region under a point from all overlapping closed shapes. */
function regionAt(pt: Pt): paper.PathItem | null {
  const ppt = new paper.Point(pt.x, pt.y);
  let region: paper.PathItem | null = null;
  const all = container().filter(i => i.type === 'path' && i.visible) as PathItem[];
  const geoms = all.map(it => toPaper(itemSub(it), store.worldMatrix(it.id), it.rule));
  for (const g of geoms) {
    if (!(g as any).closed && !(g instanceof paper.CompoundPath)) continue;
    if (g.contains(ppt)) region = region ? region.intersect(g) : g;
  }
  if (!region) return null;
  for (const g of geoms) if (!g.contains(ppt) && g.bounds.intersects(region.bounds)) region = region.subtract(g);
  return region;
}
/*
 * Hover preview (as in Scratch): the shape under the pointer shows the new colour before you click. The
 * object is changed only for display (store.live), and put back before anything is recorded.
 */
let fillPrev: { id: string; obj: Item; orig: string } | null = null;
function restoreFillPreview() {
  const fp = fillPrev; if (!fp) return;
  fillPrev = null;
  const f = store.find(fp.id);
  // (an undo or another change may have replaced the object meanwhile: then there's nothing to put back)
  if (f && f.item === fp.obj) { f.parent[f.index] = JSON.parse(fp.orig); store.live([fp.id]); }
}
function showFillPreview(id: string | null, which: 'fill' | 'stroke') {
  if (fillPrev && fillPrev.id === id) return;
  restoreFillPreview();
  if (!id) return;
  const it = store.get(id); if (!it || it.locked) return;
  const p = which === 'stroke' ? (store.stroke.t === 'none' ? store.fill : store.stroke) : store.fill;
  fillPrev = { id, obj: it, orig: JSON.stringify(it) };
  applyPaint(it, which, p);
  store.live([id]);
}
registerTool({
  id: 'fill', label: 'Fill', key: 'f', icon: I.fill, cursor: 'crosshair',
  activate() { store.beforeCommit = restoreFillPreview; },
  deactivate() { restoreFillPreview(); if (store.beforeCommit === restoreFillPreview) store.beforeCommit = null; fillHover = null; },
  leave() { restoreFillPreview(); fillHover = null; },
  hint: 'Click a shape to fill it · Shift+click sets the outline · Ctrl+click recolours every shape of that colour · Gradients start where you click · Alt+click fills the enclosed region formed by overlapping shapes as a new shape',
  down(e) {
    // the hovered shape is shown in its preview colour on a layer the pointer passes through: remember it
    const hovered = fillHover ? { id: fillHover, onStroke: fillOnStroke } : null;
    restoreFillPreview(); fillHover = null;
    const paintP = store.fill;
    if (e.alt || store.opts.fillRegion) {
      const g = regionAt(e);
      if (!g) return;
      const pi = parentInv(); if (pi) g.transform(new paper.Matrix(pi));
      const it = newPath(fromPaper(g), JSON.parse(JSON.stringify(paintP)), NONE, 0, 'Region');
      container().push(it);
      store.commit('Fill region');
      return;
    }
    // between lines (line art), fill the enclosed area as a new shape under the lines
    const hitObj = hitTest(e.sx, e.sy, { deep: true }) || hovered?.id;
    if (!hitObj && fillLineArt(e)) return;
    const t = fillTarget(e) || (hovered && store.get(hovered.id) ? hovered : null);
    if (!t) {
      if (e.x >= 0 && e.y >= 0 && e.x <= store.page.w && e.y <= store.page.h && e.ctrl) { store.page.bg = paintP.t === 'solid' ? paintP.c : null; store.commit('Background'); return; }
      backToSelect();
      return;
    }
    const it = store.get(t.id)!;
    const which = e.shift || store.opts.fillMode === 'stroke' || t.onStroke ? 'stroke' : 'fill';
    let paint: Paint = which === 'stroke' ? (store.stroke.t === 'none' ? paintP : store.stroke) : paintP;
    // Ctrl+click: every shape with the same colour as this one gets the new colour (recolouring a costume)
    const old = (it as PathItem)[which] as Paint | undefined;
    if (e.ctrl && old && old.t === 'solid') {
      const key = normHex(old.c); let n = 0;
      for (const { item } of store.allItemsFlat()) {
        if (item.type !== 'path' || item.locked) continue;
        const cur = (item as PathItem)[which]; if (cur.t === 'solid' && normHex(cur.c) === key) { applyPaint(item, which, paint); n++; }
      }
      store.commit(which === 'fill' ? 'Fill same colour' : 'Outline same colour');
      toast(`Recoloured ${n} shape${n === 1 ? '' : 's'}`);
      return;
    }
    // a gradient starts where you click (radial: centred there) and runs across the shape
    if ((paint.t === 'linear' || paint.t === 'radial') && it.type === 'path') {
      const u = toUnit(it.id, e);
      if (u.x >= 0 && u.x <= 1 && u.y >= 0 && u.y <= 1) {
        const g = JSON.parse(JSON.stringify(paint));
        if (paint.t === 'radial') { const r = Math.hypot(g.x2 - g.x1, g.y2 - g.y1) || 0.5; g.x1 = u.x; g.y1 = u.y; g.x2 = u.x + r; g.y2 = u.y; }
        else if (Math.hypot(u.x - 0.5, u.y - 0.5) > 0.08) { g.x1 = u.x; g.y1 = u.y; g.x2 = 1 - u.x; g.y2 = 1 - u.y; }
        paint = g;
      }
    }
    applyPaint(it, which, paint);
    store.commit(which === 'fill' ? 'Fill' : 'Outline colour');
  },
  hover(e) {
    const t = e.alt || store.opts.fillRegion ? null : fillTarget(e);
    const id = t?.id || null;
    const which = e.shift || store.opts.fillMode === 'stroke' || t?.onStroke ? 'stroke' : 'fill';
    if (id !== fillHover || !!t?.onStroke !== fillOnStroke || (fillPrev && which !== fillWhich)) {
      fillHover = id; fillOnStroke = !!t?.onStroke;
      if (fillPrev && which !== fillWhich) restoreFillPreview();
      fillWhich = which;
      showFillPreview(id, which);
      requestOverlay();
    }
  },
  overlay() {
    if (!fillHover || !lastPointer) return '';
    return label(lastPointer.sx, lastPointer.sy + 20, fillWhich === 'stroke' ? 'Outline' : 'Fill');
  },
});

// ---------- gradient ----------
let gDrag: { id: string; start: Pt; cur: Pt; which: 'new' | 'p1' | 'p2' | 'stop'; stop?: number } | null = null;
let gStop = -1; // the selected colour stop (Delete removes it)
/** Colour of a gradient at offset t (for new stops). */
function gradColorAt(stops: { o: number; c: string }[], t: number): string {
  const st = [...stops].sort((a, b) => a.o - b.o);
  if (t <= st[0].o) return st[0].c;
  for (let i = 0; i < st.length - 1; i++) if (t <= st[i + 1].o) { const k = (t - st[i].o) / ((st[i + 1].o - st[i].o) || 1); return mixHex(st[i].c, st[i + 1].c, k); }
  return st[st.length - 1].c;
}
function localBoxWorld(id: string) {
  const lb = store.localBox(id); if (!lb) return null;
  return { lb, W: store.worldMatrix(id) };
}
function toUnit(id: string, p: Pt) {
  const o = localBoxWorld(id); if (!o) return { x: 0, y: 0 };
  const l = ap(inv(o.W), p.x, p.y);
  return { x: (l.x - o.lb.x) / (o.lb.w || 1), y: (l.y - o.lb.y) / (o.lb.h || 1) };
}
function fromUnit(id: string, u: Pt) {
  const o = localBoxWorld(id); if (!o) return { x: 0, y: 0 };
  return ap(o.W, o.lb.x + u.x * o.lb.w, o.lb.y + u.y * o.lb.h);
}
/**
 * One gradient across several selected shapes: each gets its own (bounding-box) gradient, worked out so its
 * colour bands line up exactly with the one dragged across the page, so they read as one continuous gradient.
 */
function spreadGradient(type: 'linear' | 'radial', stops: { o: number; c: string }[], a: Pt, b: Pt, ids: string[]) {
  for (const id of ids) {
    const it = store.get(id); if (!it || (it.type !== 'path' && it.type !== 'text')) continue;
    const o = localBoxWorld(id); if (!o || !o.lb.w || !o.lb.h) continue;
    const Wi = inv(o.W), la = ap(Wi, a.x, a.y), lbp = ap(Wi, b.x, b.y);
    const u1 = { x: (la.x - o.lb.x) / o.lb.w, y: (la.y - o.lb.y) / o.lb.h };
    const vx = lbp.x - la.x, vy = lbp.y - la.y, v2 = vx * vx + vy * vy || 1;
    let u2: Pt;
    if (type === 'linear') {
      // bands perpendicular to the drag on the page: in the box's unit square that's the direction Aᵀv/|v|²
      const gx = (o.lb.w * vx) / v2, gy = (o.lb.h * vy) / v2, g2 = gx * gx + gy * gy || 1;
      u2 = { x: u1.x + gx / g2, y: u1.y + gy / g2 };
    } else u2 = { x: u1.x + Math.sqrt(v2) / o.lb.w, y: u1.y };
    (it as PathItem).fill = { t: type, stops: JSON.parse(JSON.stringify(stops)), x1: u1.x, y1: u1.y, x2: u2.x, y2: u2.y };
  }
}
function gradTarget(): PathItem | null { const s = store.selected()[0]; return s && (s.type === 'path' || s.type === 'text') ? s as PathItem : null; }
registerTool({
  id: 'gradient', label: 'Gradient', key: 'g', icon: I.gradient, cursor: 'crosshair',
  hint: 'Drag across a shape to set the direction (with several shapes selected, one gradient runs across them all) · Drag the end dots to adjust · Click the line to add a colour stop, drag stops to move them · Alt+click or Delete removes a stop · Double-click a stop to give it the Fill colour · Shift snaps the angle · Alt: radial',
  down(e) {
    const t = gradTarget();
    if (t && (t.fill.t === 'linear' || t.fill.t === 'radial')) {
      const f = t.fill;
      const p1 = sp(fromUnit(t.id, { x: f.x1, y: f.y1 })), p2 = sp(fromUnit(t.id, { x: f.x2, y: f.y2 }));
      // colour stops along the line: drag to move, Alt+click to remove
      const at = (o: number) => ({ x: p1.x + (p2.x - p1.x) * o, y: p1.y + (p2.y - p1.y) * o });
      const si = f.stops.findIndex(st => st.o > 0.02 && st.o < 0.98 && Math.hypot(at(st.o).x - e.sx, at(st.o).y - e.sy) < 6);
      if (si >= 0) {
        gStop = si;
        if (e.alt && f.stops.length > 2) { f.stops.splice(si, 1); gStop = -1; store.commit('Remove gradient stop'); return; }
        gDrag = { id: t.id, start: e, cur: e, which: 'stop', stop: si }; return;
      }
      if (Math.hypot(p1.x - e.sx, p1.y - e.sy) < 8) { gStop = f.stops.reduce((bi, st, i, a) => (st.o < a[bi].o ? i : bi), 0); gDrag = { id: t.id, start: e, cur: e, which: 'p1' }; return; }
      if (Math.hypot(p2.x - e.sx, p2.y - e.sy) < 8) { gStop = f.stops.reduce((bi, st, i, a) => (st.o > a[bi].o ? i : bi), 0); gDrag = { id: t.id, start: e, cur: e, which: 'p2' }; return; }
      // click on the line: add a stop there (in the colour the gradient already has at that point)
      const L2 = (p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2;
      if (L2 > 1) {
        const o = Math.max(0, Math.min(1, ((e.sx - p1.x) * (p2.x - p1.x) + (e.sy - p1.y) * (p2.y - p1.y)) / L2));
        const q = at(o);
        if (Math.hypot(q.x - e.sx, q.y - e.sy) < 5 && o > 0.02 && o < 0.98) {
          f.stops.push({ o, c: gradColorAt(f.stops, o) });
          gStop = f.stops.length - 1;
          gDrag = { id: t.id, start: e, cur: e, which: 'stop', stop: gStop };
          store.live([t.id]);
          return;
        }
      }
    }
    const hit = hitTest(e.sx, e.sy, { deep: true });
    if (!hit && store.prefs.returnToSelect) { store.deselect(); backToSelect(); return; }
    const id = hit || t?.id || null;
    if (!id) return;
    const it = store.get(id); if (!it || it.type === 'group' || it.type === 'image') return;
    if (!store.selection.includes(id)) store.select([id]);
    gDrag = { id, start: e, cur: e, which: 'new' };
  },
  move(e) {
    if (!gDrag) return;
    if (gDrag.which === 'stop') {
      const it = store.get(gDrag.id) as PathItem; const f = it.fill;
      if (f.t !== 'linear' && f.t !== 'radial') return;
      const p1 = sp(fromUnit(it.id, { x: f.x1, y: f.y1 })), p2 = sp(fromUnit(it.id, { x: f.x2, y: f.y2 }));
      const L2 = (p2.x - p1.x) ** 2 + (p2.y - p1.y) ** 2 || 1;
      f.stops[gDrag.stop!].o = Math.max(0, Math.min(1, ((e.sx - p1.x) * (p2.x - p1.x) + (e.sy - p1.y) * (p2.y - p1.y)) / L2));
      store.live([it.id]); return;
    }
    gDrag.cur = e.shift ? snapAngle(gDrag.which === 'p2' || gDrag.which === 'new' ? (gDrag.which === 'new' ? gDrag.start : fromUnit(gDrag.id, { x: (store.get(gDrag.id) as any).fill.x1, y: (store.get(gDrag.id) as any).fill.y1 })) : e, e, angleStep()) : e;
    const it = store.get(gDrag.id) as PathItem;
    const u = toUnit(gDrag.id, gDrag.cur);
    if (gDrag.which === 'new') {
      const s = toUnit(gDrag.id, gDrag.start);
      const base = it.fill;
      const stops = base.t === 'linear' || base.t === 'radial' ? base.stops
        : [{ o: 0, c: normHex(base.t === 'solid' ? base.c : '#000000ff') }, { o: 1, c: (() => { const c = parseColor(base.t === 'solid' ? base.c : '#000000ff'); return toHex({ ...c, a: 0 }); })() }];
      const type = e.alt ? 'radial' : store.opts.gradientType;
      it.fill = { t: type, stops, x1: s.x, y1: s.y, x2: u.x, y2: u.y };
      // several shapes selected: the gradient runs across all of them
      const others = store.selection.filter(x => x !== it.id);
      if (others.length) { spreadGradient(type, stops, gDrag.start, gDrag.cur, store.selection); store.live(store.selection); return; }
    } else if (it.fill.t === 'linear' || it.fill.t === 'radial') {
      if (gDrag.which === 'p1') { it.fill.x1 = u.x; it.fill.y1 = u.y; } else { it.fill.x2 = u.x; it.fill.y2 = u.y; }
    }
    store.live([it.id]);
  },
  cancel() { gDrag = null; },
  up() { if (gDrag) { const w = gDrag.which; gDrag = null; store.commit(w === 'stop' ? 'Gradient stop' : 'Gradient'); store.emit('selection'); } },
  dblclick(e) {
    // double-click a stop (or an end) to give it the current Fill colour
    const t = gradTarget(); if (!t || (t.fill.t !== 'linear' && t.fill.t !== 'radial') || gStop < 0 || !t.fill.stops[gStop]) return;
    const c = store.fill.t === 'solid' ? store.fill.c : null; if (!c) return;
    void e; t.fill.stops[gStop].c = c; store.commit('Stop colour');
  },
  keydown(e) {
    const t = gradTarget();
    if ((e.key === 'Delete' || e.key === 'Backspace') && t && (t.fill.t === 'linear' || t.fill.t === 'radial') && gStop >= 0 && t.fill.stops.length > 2) {
      t.fill.stops.splice(gStop, 1); gStop = -1; store.commit('Remove gradient stop'); return true;
    }
    return false;
  },
  overlay() {
    const t = gradTarget(); if (!t || (t.fill.t !== 'linear' && t.fill.t !== 'radial')) return '';
    const f = t.fill;
    const a = sp(fromUnit(t.id, { x: f.x1, y: f.y1 })), b = sp(fromUnit(t.id, { x: f.x2, y: f.y2 }));
    let s = `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="ov-gline"/>`;
    f.stops.forEach((st, i) => { const x = a.x + (b.x - a.x) * st.o, y = a.y + (b.y - a.y) * st.o; s += `<circle cx="${x}" cy="${y}" r="${i === gStop ? 6.5 : 5}" class="ov-gstop${i === gStop ? ' sel' : ''}" style="fill:${st.c.slice(0, 7)}"/>`; });
    s += `<circle cx="${a.x}" cy="${a.y}" r="7" class="ov-gend"/><circle cx="${b.x}" cy="${b.y}" r="7" class="ov-gend"/>`;
    return s;
  },
});

// ---------- eyedropper ----------
export let eyedropperCallback: ((c: string, e: PEvt) => void) | null = null;
export function pickColorOnce(cb: (c: string) => void) {
  const prev = store.tool;
  eyedropperCallback = c => { cb(c); eyedropperCallback = null; store.setTool(prev); };
  store.setTool('eyedropper');
}
/**
 * The colour actually shown at a point (effects, overlays, gradients, patterns, opacity and blending all
 * included), sampled from a full-quality render of a few pixels around it. null where nothing is drawn.
 */
export async function sampleVisible(pt: Pt): Promise<string | null> {
  const z = store.view.zoom, n = 9, r = n / 2 / z;
  const box = { x: pt.x - r, y: pt.y - r, w: 2 * r, h: 2 * r };
  const svg = pageToSVG(store.doc, store.page, { bg: true, box, outScale: z });
  const c = await svgToCanvas(svg, n, n, null);
  // the mode bar's sample size: one pixel, or the average of a 3×3 / 5×5 / 9×9 patch (for textured art)
  const k = Math.max(1, Math.min(n, (store.opts as any).eyedropArea || 1)), o = Math.floor((n - k) / 2);
  const d = c.getContext('2d')!.getImageData(o, o, k, k).data;
  let sr = 0, sg = 0, sb = 0, sa = 0;
  for (let i = 0; i < d.length; i += 4) { const w = d[i + 3]; sr += d[i] * w; sg += d[i + 1] * w; sb += d[i + 2] * w; sa += w; }
  if (sa === 0) return null;
  // canvas pixels are premultiplied-free RGBA here; keep the alpha (e.g. a 50% shape over a transparent page)
  return toHex({ r: sr / sa, g: sg / sa, b: sb / sa, a: sa / (k * k) / 255 });
}
/*
 * Hover preview: once the pointer rests for a moment, the colour under it is sampled and shown in a swatch by the
 * cursor (top half: what you'd pick, bottom half: the current Fill), so you can aim before clicking.
 */
let eyeHover: { col: string | null; x: number; y: number } | null = null, eyeTimer = 0, eyeBusy = false;
function eyeSample(e: PEvt) {
  clearTimeout(eyeTimer);
  eyeTimer = window.setTimeout(async () => {
    if (eyeBusy || store.tool !== 'eyedropper' || !lastPointer) return;
    const p = { x: lastPointer.x, y: lastPointer.y };
    let col: string | null = null;
    if (store.opts.eyedropVisible !== false && !lastPointer.shift) { eyeBusy = true; try { col = await sampleVisible(p); } finally { eyeBusy = false; } }
    else {
      const id = hitTest(lastPointer.sx, lastPointer.sy, { deep: true, includeLocked: true }); const it = id ? store.get(id) : null;
      const pt = it && (it.type === 'path' || it.type === 'text') ? (lastPointer.shift ? it.stroke : it.fill) : null;
      col = pt && pt.t !== 'none' ? basePaintColor(pt) : null;
    }
    eyeHover = { col, x: p.x, y: p.y }; requestOverlay();
  }, 110);
  void e;
}
registerTool({
  id: 'eyedropper', label: 'Eyedropper', key: 'i', icon: I.eyedropper, cursor: 'crosshair',
  hover(e) { if (eyeHover && Math.hypot(eyeHover.x - e.x, eyeHover.y - e.y) * store.view.zoom > 2) { eyeHover = null; requestOverlay(); } eyeSample(e); },
  leave() { clearTimeout(eyeTimer); eyeHover = null; },
  deactivate() { clearTimeout(eyeTimer); eyeHover = null; },
  overlay() {
    if (!eyeHover || !lastPointer) return '';
    const x = lastPointer.sx + 18, y = lastPointer.sy - 34, cur = store.fill.t === 'solid' ? store.fill.c : store.fill.t === 'none' ? null : basePaintColor(store.fill);
    const half = (c: string | null, top: boolean) => `<path d="M${x} ${y + 14}${top ? `a14 14 0 0 1 28 0` : `a14 14 0 0 0 28 0`}Z" style="fill:${c ? c.slice(0, 7) : 'none'};fill-opacity:${c ? Math.max(0.15, parseInt(c.slice(7, 9) || 'ff', 16) / 255) : 0}"/>`;
    return `<g style="pointer-events:none">${half(eyeHover.col, true)}${half(cur, false)}<circle cx="${x + 14}" cy="${y + 14}" r="14" style="fill:none;stroke:#fff;stroke-width:2"/><circle cx="${x + 14}" cy="${y + 14}" r="15.5" style="fill:none;stroke:#0006;stroke-width:1"/></g>`
      + label(x + 14, y + 40, eyeHover.col ? eyeHover.col.slice(0, 7).toUpperCase() : 'nothing here');
  },
  hint: 'Click to pick the colour you see (effects included; switch to the object\'s own paint in the mode bar) · Shift+click picks its outline · Alt+click applies to the selection · Ctrl+click copies its whole look (fill, outline, effects, opacity, blend) onto the selection',
  down(e) {
    const id = hitTest(e.sx, e.sy, { deep: true, includeLocked: true });
    let c: string | null = null;
    if (id) {
      const it = store.get(id)!;
      // Ctrl+click: copy the whole appearance (fill, outline, width, effects, opacity, blend) onto the selection
      if (e.ctrl && !eyedropperCallback && (it.type === 'path' || it.type === 'text')) {
        const targets = store.selected().filter(t => t.id !== it.id);
        const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
        if (targets.length) {
          const apply = (t: Item) => {
            if (t.type === 'group') { t.children.forEach(apply); return; }
            if (t.type !== 'path' && t.type !== 'text') return;
            t.fill = clone(it.fill); t.stroke = clone(it.stroke); t.sw = it.sw;
            if (t.type === 'path' && it.type === 'path') { t.cap = it.cap; t.join = it.join; t.dash = [...(it.dash || [])]; if (it.wp) t.wp = clone(it.wp); else delete t.wp; }
            t.opacity = it.opacity; t.blend = it.blend;
            t.fx = it.fx.map(f => ({ ...clone(f), id: uid('fx') }));
          };
          targets.forEach(apply);
          store.commit('Copy appearance');
        } else {
          store.fill = clone(it.fill); store.stroke = clone(it.stroke); store.strokeWidth = it.sw; store.emit('paint');
          (window as any).tpToast?.('Picked fill, outline and width. Select objects first to copy effects too');
        }
        return;
      }
      if (!e.shift && store.opts.eyedropVisible !== false) {
        // pick exactly what you see (effects and all)
        void sampleVisible({ x: e.x, y: e.y }).then(vis => {
          const col = vis || (it.type === 'path' || it.type === 'text' ? (it.fill.t === 'none' ? null : basePaintColor(it.fill)) : null);
          if (!col) return;
          store.pushRecent(normHex(col));
          if (eyedropperCallback) { eyedropperCallback(col, e); return; }
          if (e.alt) { store.selected().forEach(t => applyPaint(t, 'fill', solid(col))); store.commit('Apply colour'); return; }
          store.fill = solid(col); store.emit('paint'); store.emit('opts');
        });
        return;
      }
      if (it.type === 'path' || it.type === 'text') {
        const p = e.shift ? it.stroke : it.fill;
        c = p.t === 'none' ? null : basePaintColor(p);
        if (!eyedropperCallback && !e.alt) {
          if (e.shift) { store.stroke = JSON.parse(JSON.stringify(it.stroke)); store.strokeWidth = it.sw; }
          else store.fill = JSON.parse(JSON.stringify(it.fill));
          store.emit('paint');
          return;
        }
      }
    } else if (!eyedropperCallback && backToSelect()) return;
    else if (store.page.bg) c = store.page.bg;
    if (!c) return;
    if (eyedropperCallback) { eyedropperCallback(c, e); return; }
    if (e.alt) { store.selected().forEach(it => applyPaint(it, e.shift ? 'stroke' : 'fill', solid(c!))); store.commit('Apply colour'); }
  },
});

// ---------- hand / zoom ----------
registerTool({ id: 'hand', label: 'Hand', key: 'h', icon: I.hand, cursor: 'grab', hint: 'Drag to pan · Hold Space with any tool to pan' });
let zDrag: { start: Pt; cur: Pt } | null = null;
registerTool({
  id: 'zoom', label: 'Zoom', key: 'z', icon: I.zoom, cursor: 'zoom-in',
  hint: 'Click to zoom in · Alt+click zooms out · Drag a box to zoom to it',
  down(e) { zDrag = { start: e, cur: e }; },
  cancel() { zDrag = null; },
  move(e) { if (zDrag) zDrag.cur = e; },
  up(e) {
    if (!zDrag) return;
    const r = ptsBounds([zDrag.start, zDrag.cur]); zDrag = null;
    if (r.w * store.view.zoom > 6 && r.h * store.view.zoom > 6) zoomToRect(r, 10);
    else zoomAt(e.alt ? 0.5 : 2, e.sx, e.sy);
  },
  hover(e) { setCursor(this as any, e.alt ? 'zoom-out' : 'zoom-in'); },
  overlay() {
    if (!zDrag) return '';
    const r = rectScreen(ptsBounds([zDrag.start, zDrag.cur]));
    return `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" class="ov-marquee"/>`;
  },
});
void lastPointer; void label;

// ---------- blend ----------
let blendFirst: string | null = null;
let blendHover: string | null = null;
let blendPrev: { key: string; d: string } | null = null;
/** Clicking shading/pattern layers picks the shape they belong to. */
function blendPick(sx: number, sy: number): string | null {
  const id = hitTest(sx, sy); if (!id) return null;
  const base = clipBaseId(id) || id;
  const it = store.get(base);
  return it && it.type === 'path' ? base : null;
}
registerTool({
  id: 'blend', label: 'Blend', key: 'w', icon: I.blend, cursor: 'crosshair',
  hint: 'Click a shape (or start with one selected), then hover another to preview the morph and click it to blend · Esc starts over · With two shapes selected, Ctrl+Alt+B blends them · Change the steps later in Properties',
  // a shape already selected counts as the first click
  activate() { const s = store.selectedPaths(); blendFirst = s.length === 1 ? s[0].id : null; blendHover = null; },
  keydown(e) { if (e.key === 'Escape' && blendFirst) { blendFirst = null; blendHover = null; requestOverlay(); return true; } return false; },
  hover(e) {
    const id = blendPick(e.sx, e.sy);
    const h = id && blendFirst && id !== blendFirst ? id : null;
    setCursor(this as any, id ? 'pointer' : 'crosshair');
    if (h !== blendHover) { blendHover = h; requestOverlay(); }
  },
  down(e) {
    const id = blendPick(e.sx, e.sy);
    if (!id) { blendFirst = null; blendHover = null; if (!backToSelect()) store.deselect(); requestOverlay(); return; }
    if (!blendFirst || blendFirst === id || !store.get(blendFirst)) { blendFirst = id; store.select([id]); requestOverlay(); return; }
    const made = blendShapes(store.opts.blendSteps, [blendFirst, id]);
    blendFirst = null; blendHover = null;
    if (made?.length) store.select(made);
  },
  overlay() {
    if (!blendFirst) return '';
    const b = store.bounds(blendFirst); if (!b) return '';
    const r = rectScreen(b);
    let s = `<rect x="${r.x - 3}" y="${r.y - 3}" width="${r.w + 6}" height="${r.h + 6}" class="ov-scope"/>`;
    if (blendHover) {
      const key = blendFirst + '|' + blendHover + '|' + store.opts.blendSteps + '|' + store.historyLabels.undo.length;
      if (blendPrev?.key !== key) {
        const steps = blendPreview(blendFirst, blendHover, store.opts.blendSteps);
        blendPrev = { key, d: steps.map(sub => subToD(sub)).join(' ') };
      }
      const v = store.view;
      s += `<path d="${blendPrev.d}" transform="translate(${v.x} ${v.y}) scale(${v.zoom})" class="ov-path" vector-effect="non-scaling-stroke"/>`;
    } else s += label(r.x + r.w / 2, r.y + r.h + 8, 'now click the second shape');
    return s;
  },
});
