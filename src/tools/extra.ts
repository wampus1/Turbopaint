// Tools that are reached from the menus rather than the toolbox: rotation centre, measure, puppet warp, stamp.
import { registerTool, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { requestOverlay, lastPointer, hitTest } from '../canvas';
import { sp, label, fmt, angleStep, setCursor } from './helpers';
import { Pt, inv, transformSub, itemSub, translate, mul, rotateM, scaleM } from '../geom';
import { parseColor, rgbToHsv, hsvHex } from '../color';
import { Item, PathItem, SubPath, Mat, Paint, cloneItem } from '../model';
import { applyTransform, toast } from '../ops';
import { outlinesOf } from '../hit';

const near = (a: Pt, b: Pt, px = 8) => Math.hypot(a.x - b.x, a.y - b.y) * store.view.zoom < px;
const toSelect = () => store.setTool('select');

// ======================= Rotation centre (Scratch costume centre) =======================
const rcOf = (): Pt => store.page.rc ? { ...store.page.rc } : { x: store.page.w / 2, y: store.page.h / 2 };
let rcDrag: Pt | null = null;
function rcSnap(p: Pt, free: boolean): Pt {
  if (free) return p;
  const c = { x: store.page.w / 2, y: store.page.h / 2 };
  if (near(p, c)) return c;
  const b = store.selectionBounds();
  if (b) { const sc = { x: b.x + b.w / 2, y: b.y + b.h / 2 }; if (near(p, sc)) return sc; }
  return { x: Math.round(p.x), y: Math.round(p.y) };
}
registerTool({
  id: 'rcenter', label: 'Rotation Centre', key: '', icon: I.rotate, cursor: 'crosshair',
  hint: 'Click or drag to set the costume’s rotation centre (used when exporting to Scratch / TurboWarp) · Snaps to the page and selection centres (Ctrl: free) · Double-click: back to the page centre · Esc: done',
  down(e) { rcDrag = rcSnap(e, e.ctrl); requestOverlay(); },
  move(e) { rcDrag = rcSnap(e, e.ctrl); requestOverlay(); },
  up() { if (!rcDrag) return; store.page.rc = rcDrag; rcDrag = null; store.commit('Set rotation centre'); requestOverlay(); },
  hover() { requestOverlay(); },
  cancel() { rcDrag = null; },
  dblclick() { delete store.page.rc; store.commit('Reset rotation centre'); requestOverlay(); },
  keydown(e) { if (e.key === 'Escape' || e.key === 'Enter') { toSelect(); return true; } return false; },
  overlay() {
    const p = sp(rcDrag || rcOf());
    let s = `<g class="ov-pivot"><circle cx="${p.x}" cy="${p.y}" r="9"/><path d="M${p.x - 16} ${p.y}h32M${p.x} ${p.y - 16}v32"/></g>`;
    const q = rcDrag || rcOf();
    s += label(p.x, p.y + 20, `${fmt(q.x - store.page.w / 2)}, ${fmt(q.y - store.page.h / 2)} from centre`);
    return s;
  },
} as Tool);

// ======================= Measure =======================
let ms: { a: Pt; b: Pt } | null = null, measuring = false, mPts: Pt[] = [];
/** Points the measure ends snap to: every path point, the page corners and centre (collected once per drag). */
function measurePoints(): Pt[] {
  const out: Pt[] = [{ x: 0, y: 0 }, { x: store.page.w, y: 0 }, { x: store.page.w, y: store.page.h }, { x: 0, y: store.page.h }, { x: store.page.w / 2, y: store.page.h / 2 }];
  for (const { item } of store.allItemsFlat()) {
    if (item.type !== 'path' || !item.visible) continue;
    const W = store.worldMatrix(item.id);
    for (const sb of itemSub(item as PathItem)) for (const n of sb.pts) out.push({ x: W[0] * n.x + W[2] * n.y + W[4], y: W[1] * n.x + W[3] * n.y + W[5] });
    if (out.length > 30000) break;
  }
  return out;
}
const snapM = (e: Pt & { ctrl: boolean }): Pt => {
  if (e.ctrl) return { x: e.x, y: e.y };
  let best: Pt | null = null, bd = 8 / store.view.zoom;
  for (const q of mPts) { const d = Math.hypot(q.x - e.x, q.y - e.y); if (d < bd) { bd = d; best = q; } }
  return best ? { ...best } : { x: e.x, y: e.y };
};
function measureEnd(a: Pt, e: Pt & { shift: boolean; ctrl: boolean }): Pt {
  if (!e.shift) return snapM(e);
  const st = angleStep(), ang = Math.round(Math.atan2(e.y - a.y, e.x - a.x) / st) * st, d = Math.hypot(e.x - a.x, e.y - a.y);
  return { x: a.x + Math.cos(ang) * d, y: a.y + Math.sin(ang) * d };
}
registerTool({
  id: 'measure', label: 'Measure', key: '', icon: I.ruler, cursor: 'crosshair',
  hint: 'Drag to measure distance and angle · Drag either end of a measurement to adjust it · The ends snap to points (Ctrl: free) · Shift snaps the angle · Esc: done',
  down(e) {
    mPts = measurePoints();
    // pressing on an end of the last measurement moves that end (the other end stays put)
    if (ms && near(ms.b, e)) { measuring = true; return; }
    if (ms && near(ms.a, e)) { ms = { a: ms.b, b: ms.a }; measuring = true; return; }
    const a = snapM(e); ms = { a, b: { ...a } }; measuring = true;
  },
  hover(e) { setCursor(this as Tool, ms && (near(ms.a, e) || near(ms.b, e)) ? 'move' : 'crosshair'); },
  move(e) { if (ms && measuring) { ms.b = measureEnd(ms.a, e); requestOverlay(); } },
  up() { measuring = false; mPts = []; requestOverlay(); },
  keydown(e) { if (e.key === 'Escape') { ms = null; toSelect(); return true; } return false; },
  deactivate() { ms = null; },
  cancel() { ms = null; measuring = false; },
  overlay() {
    if (!ms) return '';
    const a = sp(ms.a), b = sp(ms.b), dx = ms.b.x - ms.a.x, dy = ms.b.y - ms.a.y;
    let deg = -Math.atan2(dy, dx) * 180 / Math.PI; if (deg < 0) deg += 360;
    return `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" class="ov-guide"/><circle cx="${a.x}" cy="${a.y}" r="3" class="ov-segdot"/><circle cx="${b.x}" cy="${b.y}" r="3" class="ov-segdot"/>`
      + label((a.x + b.x) / 2, (a.y + b.y) / 2 + 10, `${fmt(Math.hypot(dx, dy))} px · ${fmt(deg)}° · Δ ${fmt(dx)}, ${fmt(dy)}`);
  },
} as Tool);

// ======================= Puppet warp =======================
interface PuppetItem { id: string; sub: SubPath[]; P: Mat }
let pins: { o: Pt; c: Pt }[] = [];
let pItems: PuppetItem[] = [];
let pDrag = -1, pMoved = false, pDragFrom: Pt | null = null;
function puppetBegin() {
  pins = []; pItems = []; pDrag = -1;
  const visit = (it: Item) => {
    if (it.locked) return;
    if (it.type === 'group') { it.children.forEach(visit); return; }
    if (it.type !== 'path') return;
    pItems.push({ id: it.id, sub: transformSub(itemSub(it), store.worldMatrix(it.id)), P: store.parentMatrix(it.id) });
  };
  store.selected().forEach(visit);
}
function puppetApply() {
  /*
   * Rigid moving-least-squares (Schaefer et al. 2006): around every point the pins' movement is fitted with a
   * rotation + shift (no stretching or squashing), weighted towards the nearest pins. Parts bend like a limb
   * at a joint instead of stretching like rubber, and it's a few multiplications per point and pin.
   */
  const disp = (x: number, y: number): Pt => {
    let sw = 0, px = 0, py = 0, qx = 0, qy = 0;
    const w: number[] = [];
    for (const p of pins) {
      const d2 = (x - p.o.x) ** 2 + (y - p.o.y) ** 2;
      if (d2 < 1e-9) return { x: p.c.x - p.o.x, y: p.c.y - p.o.y };
      const wi = 1 / d2; w.push(wi); sw += wi;
      px += wi * p.o.x; py += wi * p.o.y; qx += wi * p.c.x; qy += wi * p.c.y;
    }
    if (!sw) return { x: 0, y: 0 };
    px /= sw; py /= sw; qx /= sw; qy /= sw;
    const dx = x - px, dy = y - py;
    let fx = 0, fy = 0;
    pins.forEach((p, i) => {
      const ax = p.o.x - px, ay = p.o.y - py, bx = p.c.x - qx, by = p.c.y - qy;
      // A = w [â; -â⊥][d; -d⊥]ᵀ, f += b̂ A
      const a00 = ax * dx + ay * dy, a01 = ax * dy - ay * dx, a10 = ay * dx - ax * dy, a11 = ay * dy + ax * dx;
      fx += w[i] * (bx * a00 + by * a10); fy += w[i] * (bx * a01 + by * a11);
    });
    const fl = Math.hypot(fx, fy), dl = Math.hypot(dx, dy);
    if (fl < 1e-12) return { x: qx - px, y: qy - py };
    return { x: (dl * fx) / fl + qx - x, y: (dl * fy) / fl + qy - y };
  };
  for (const e of pItems) {
    const it = store.get(e.id) as PathItem | null; if (!it) continue;
    const Pi = inv(e.P);
    const loc = (x: number, y: number): Pt => { const d = disp(x, y); const w = { x: x + d.x, y: y + d.y }; return { x: Pi[0] * w.x + Pi[2] * w.y + Pi[4], y: Pi[1] * w.x + Pi[3] * w.y + Pi[5] }; };
    it.sub = e.sub.map(sb => ({ closed: sb.closed, pts: sb.pts.map(q => {
      const c = loc(q.x, q.y), i = loc(q.x + q.ix, q.y + q.iy), o = loc(q.x + q.ox, q.y + q.oy);
      return { ...q, x: c.x, y: c.y, ix: i.x - c.x, iy: i.y - c.y, ox: o.x - c.x, oy: o.y - c.y };
    }) }));
    delete it.shape; it.m = [1, 0, 0, 1, 0, 0];
  }
  store.live(pItems.map(e => e.id));
}
registerTool({
  id: 'puppet', label: 'Puppet Warp', key: '', icon: I.warp, cursor: 'crosshair',
  hint: 'Click to pin the selection in place (at least two pins), then drag a pin to bend it · Double-click a pin to remove it · Enter / Esc: done',
  activate() { puppetBegin(); if (!pItems.length) toast('Click the shape to warp'); },
  deactivate() { pins = []; pItems = []; },
  down(e) {
    if (!pItems.length) {
      // nothing selected yet: the first click picks the shape to warp
      const id = hitTest(e.sx, e.sy, { near: true }); if (id) store.select([id]);
      puppetBegin(); if (pItems.length) toast('Now click to place pins, then drag one'); return;
    }
    pDrag = pins.findIndex(p => near(p.c, e));
    // every press starts from the shape as it is now (the warp so far, or after an undo): re-base it
    for (const e2 of pItems) { const it = store.get(e2.id) as PathItem | null; if (it) e2.sub = transformSub(itemSub(it), store.worldMatrix(it.id)); }
    for (const p of pins) p.o = { ...p.c };
    if (pDrag < 0) {
      pins.push({ o: { x: e.x, y: e.y }, c: { x: e.x, y: e.y } });
      requestOverlay(); return;
    }
    pMoved = false; pDragFrom = { ...pins[pDrag].c };
  },
  move(e) {
    if (pDrag < 0) return;
    pins[pDrag].c = { x: e.x, y: e.y }; pMoved = true;
    puppetApply(); requestOverlay();
  },
  up() { if (pDrag >= 0 && pMoved) store.commit('Puppet warp'); pDrag = -1; },
  dblclick(e) { const i = pins.findIndex(p => near(p.c, e)); if (i >= 0) { pins.splice(i, 1); requestOverlay(); } },
  cancel() { if (pDrag >= 0 && pDragFrom) pins[pDrag].c = pDragFrom; pDrag = -1; pMoved = false; },
  hover(e) { setCursor(this as Tool, pins.some(p => near(p.c, e)) ? 'move' : 'crosshair'); },
  keydown(e) { if (e.key === 'Escape' || e.key === 'Enter') { toSelect(); return true; } return false; },
  overlay() {
    return pins.map((p, i) => { const q = sp(p.c); return `<circle cx="${q.x}" cy="${q.y}" r="6" class="ov-handle" style="${i === pDrag ? 'fill:var(--accent)' : ''}"/><circle cx="${q.x}" cy="${q.y}" r="2" class="ov-segdot"/>`; }).join('');
  },
} as Tool);

// ======================= Stamp (place copies of the selection) =======================
const hue = (c: string, deg: number) => { const q = parseColor(c), v = rgbToHsv(q); v.h = (((v.h + deg) % 360) + 360) % 360; return hsvHex(v, q.a); };
const vary = (it: Item, deg: number) => {
  const pp = (p: Paint): Paint => (p.t === 'solid' ? { ...p, c: hue(p.c, deg) } : p);
  if ('fill' in it && it.fill) (it as PathItem).fill = pp(it.fill as Paint);
  if ('stroke' in it && it.stroke) (it as PathItem).stroke = pp(it.stroke as Paint);
  if (it.type === 'group') it.children.forEach(c => vary(c, deg));
};
let stampSrc: Item[] = [];
let stampB: { x: number; y: number; w: number; h: number } | null = null;
let stampLast: Pt | null = null, stampIds: string[] = [];
let stampGhost: Pt[][] = []; // the stamp's outline (page space, around its own centre) for the cursor preview
function stampTake() {
  stampSrc = store.selected().map(i => JSON.parse(JSON.stringify(i)));
  stampGhost = [];
  let n = 0;
  for (const id of store.selection) for (const o of outlinesOf(id)) { if ((n += o.pts.length) > 4000) break; stampGhost.push(o.pts.map(q => ({ x: q.x, y: q.y }))); }
  stampB = store.selectionBounds();
  if (!stampB) stampSrc = [];
}
function stampAt(p: Pt) {
  if (!stampB) return;
  const cont = store.scopeContainer();
  const dx = p.x - (stampB.x + stampB.w / 2), dy = p.y - (stampB.y + stampB.h / 2);
  const o = store.opts as any, rnd = () => Math.random() * 2 - 1;
  const k = 1 + rnd() * (o.stampSize ?? 0), a = rnd() * (o.stampAngle ?? 0) * Math.PI / 180, h = rnd() * (o.stampHue ?? 0);
  // turn and scale around the copy's own centre, then move it
  const M = mul(translate(p.x, p.y), mul(rotateM(a, 0, 0), mul(scaleM(k, k, 0, 0), translate(-(stampB.x + stampB.w / 2), -(stampB.y + stampB.h / 2)))));
  void dx; void dy;
  for (const s of stampSrc) { const c = cloneItem(s); applyTransform(c, M, false); if (h) vary(c, h); cont.push(c); stampIds.push(c.id); }
  stampLast = { ...p };
  store.live(stampIds);
}
registerTool({
  id: 'stamp', label: 'Stamp', key: '', icon: I.duplicate, cursor: 'crosshair',
  hint: 'Click to stamp a copy · Drag to stamp a trail · Alt+click picks a new stamp from the canvas · Vary size, angle and colour in the mode bar · Esc: done',
  activate() { stampTake(); if (!stampSrc.length) toast('Alt+click (or just click) something to use as the stamp'); },
  deactivate() { stampSrc = []; stampB = null; },
  cancel() { stampLast = null; stampIds = []; },
  down(e) {
    if (e.alt || !stampSrc.length) {
      const id = hitTest(e.sx, e.sy, { near: true });
      if (id) { store.select([id]); stampTake(); toast('Stamp picked up'); requestOverlay(); }
      return;
    }
    stampIds = []; stampAt(e);
  },
  move(e) {
    if (!stampLast || !stampB) return;
    const gap = Math.max(2, Math.max(stampB.w, stampB.h) * ((store.opts as any).stampGap ?? 0.9));
    let d = Math.hypot(e.x - stampLast.x, e.y - stampLast.y);
    while (d >= gap) { const t = gap / d; stampAt({ x: stampLast.x + (e.x - stampLast.x) * t, y: stampLast.y + (e.y - stampLast.y) * t }); d -= gap; }
  },
  up() { if (stampIds.length) { store.selection = []; store.commit('Stamp'); } stampLast = null; stampIds = []; },
  hover() { requestOverlay(); },
  keydown(e) { if (e.key === 'Escape') { toSelect(); return true; } return false; },
  overlay() {
    if (!stampB || !lastPointer) return '';
    const z = store.view.zoom, w = stampB.w * z, h = stampB.h * z;
    if (stampGhost.length) {
      // the stamp's own outline where it would land
      const cx = stampB.x + stampB.w / 2, cy = stampB.y + stampB.h / 2;
      const d = stampGhost.map(pl => 'M' + pl.map(q => `${(lastPointer!.sx + (q.x - cx) * z).toFixed(1)} ${(lastPointer!.sy + (q.y - cy) * z).toFixed(1)}`).join('L')).join('');
      return `<path d="${d}" class="ov-hover"/>`;
    }
    return `<rect x="${lastPointer.sx - w / 2}" y="${lastPointer.sy - h / 2}" width="${w}" height="${h}" class="ov-marquee"/>`;
  },
} as Tool);
