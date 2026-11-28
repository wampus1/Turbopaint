// Tools that are reached from the menus rather than the toolbox: rotation centre, measure, puppet warp, stamp.
import { registerTool, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { requestOverlay, lastPointer } from '../canvas';
import { sp, label, fmt, angleStep } from './helpers';
import { Pt, inv, transformSub, itemSub, translate } from '../geom';
import { Item, PathItem, SubPath, Mat, cloneItem } from '../model';
import { applyTransform, toast } from '../ops';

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
let ms: { a: Pt; b: Pt } | null = null, measuring = false;
function measureEnd(a: Pt, e: Pt & { shift: boolean }): Pt {
  if (!e.shift) return { x: e.x, y: e.y };
  const st = angleStep(), ang = Math.round(Math.atan2(e.y - a.y, e.x - a.x) / st) * st, d = Math.hypot(e.x - a.x, e.y - a.y);
  return { x: a.x + Math.cos(ang) * d, y: a.y + Math.sin(ang) * d };
}
registerTool({
  id: 'measure', label: 'Measure', key: '', icon: I.ruler, cursor: 'crosshair',
  hint: 'Drag to measure distance and angle · Shift snaps the angle · Esc: done',
  down(e) { ms = { a: { x: e.x, y: e.y }, b: { x: e.x, y: e.y } }; measuring = true; },
  move(e) { if (ms && measuring) { ms.b = measureEnd(ms.a, e); requestOverlay(); } },
  up() { measuring = false; requestOverlay(); },
  keydown(e) { if (e.key === 'Escape') { ms = null; toSelect(); return true; } return false; },
  deactivate() { ms = null; },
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
let pDrag = -1, pMoved = false;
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
  const disp = (x: number, y: number): Pt => {
    // inverse-distance weighting: every pin pulls the points around it; still pins hold their area in place
    let wx = 0, wy = 0, ws = 0;
    for (const p of pins) {
      const d2 = (x - p.o.x) ** 2 + (y - p.o.y) ** 2;
      if (d2 < 1e-9) return { x: p.c.x - p.o.x, y: p.c.y - p.o.y };
      const w = 1 / (d2 * d2 ** 0.5); // ~ 1 / d³: local influence
      wx += w * (p.c.x - p.o.x); wy += w * (p.c.y - p.o.y); ws += w;
    }
    return ws ? { x: wx / ws, y: wy / ws } : { x: 0, y: 0 };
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
  activate() { puppetBegin(); if (!pItems.length) toast('Select a shape first, then use Puppet warp'); },
  deactivate() { pins = []; pItems = []; },
  down(e) {
    if (!pItems.length) { puppetBegin(); if (!pItems.length) return; }
    pDrag = pins.findIndex(p => near(p.c, e));
    if (pDrag < 0) {
      // a new pin rests on the current (warped) shape: re-base the warp so far, then add it
      for (const e2 of pItems) { const it = store.get(e2.id) as PathItem | null; if (it) e2.sub = transformSub(itemSub(it), store.worldMatrix(it.id)); }
      for (const p of pins) p.o = { ...p.c };
      pins.push({ o: { x: e.x, y: e.y }, c: { x: e.x, y: e.y } });
      requestOverlay(); return;
    }
    pMoved = false;
  },
  move(e) {
    if (pDrag < 0) return;
    pins[pDrag].c = { x: e.x, y: e.y }; pMoved = true;
    puppetApply(); requestOverlay();
  },
  up() { if (pDrag >= 0 && pMoved) store.commit('Puppet warp'); pDrag = -1; },
  dblclick(e) { const i = pins.findIndex(p => near(p.c, e)); if (i >= 0) { pins.splice(i, 1); requestOverlay(); } },
  keydown(e) { if (e.key === 'Escape' || e.key === 'Enter') { toSelect(); return true; } return false; },
  overlay() {
    return pins.map((p, i) => { const q = sp(p.c); return `<circle cx="${q.x}" cy="${q.y}" r="6" class="ov-handle" style="${i === pDrag ? 'fill:var(--accent)' : ''}"/><circle cx="${q.x}" cy="${q.y}" r="2" class="ov-segdot"/>`; }).join('');
  },
} as Tool);

// ======================= Stamp (place copies of the selection) =======================
let stampSrc: Item[] = [];
let stampB: { x: number; y: number; w: number; h: number } | null = null;
let stampLast: Pt | null = null, stampIds: string[] = [];
function stampAt(p: Pt) {
  if (!stampB) return;
  const cont = store.scopeContainer();
  const dx = p.x - (stampB.x + stampB.w / 2), dy = p.y - (stampB.y + stampB.h / 2);
  for (const s of stampSrc) { const c = cloneItem(s); applyTransform(c, translate(dx, dy), false); cont.push(c); stampIds.push(c.id); }
  stampLast = { ...p };
  store.live(stampIds);
}
registerTool({
  id: 'stamp', label: 'Stamp', key: '', icon: I.duplicate, cursor: 'crosshair',
  hint: 'Click to stamp a copy of the selection · Drag to stamp a trail of copies · Esc: done',
  activate() {
    stampSrc = store.selected().map(i => JSON.parse(JSON.stringify(i)));
    stampB = store.selectionBounds();
    if (!stampSrc.length || !stampB) toast('Select something first, then use Stamp');
  },
  deactivate() { stampSrc = []; stampB = null; },
  down(e) { stampIds = []; stampAt(e); },
  move(e) {
    if (!stampLast || !stampB) return;
    const gap = Math.max(4, Math.max(stampB.w, stampB.h) * 0.9);
    let d = Math.hypot(e.x - stampLast.x, e.y - stampLast.y);
    while (d >= gap) { const t = gap / d; stampAt({ x: stampLast.x + (e.x - stampLast.x) * t, y: stampLast.y + (e.y - stampLast.y) * t }); d -= gap; }
  },
  up() { if (stampIds.length) { store.selection = []; store.commit('Stamp'); } stampLast = null; stampIds = []; },
  hover() { requestOverlay(); },
  keydown(e) { if (e.key === 'Escape') { toSelect(); return true; } return false; },
  overlay() {
    if (!stampB || !lastPointer) return '';
    const z = store.view.zoom, w = stampB.w * z, h = stampB.h * z;
    return `<rect x="${lastPointer.sx - w / 2}" y="${lastPointer.sy - h / 2}" width="${w}" height="${h}" class="ov-marquee"/>`;
  },
} as Tool);
