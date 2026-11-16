// Recolor Artwork, Warp and Image Trace dialogs.
import { h, numInput, segmented, select, checkbox, slider } from './dom';
import { modal } from './dialogs';
import { store } from '../store';
import { Item, Paint, ImageItem, IDENTITY, Mat } from '../model';
import { parseColor, rgbToHsv, hsvHex, normHex } from '../color';
import { paper, toPaper, fromPaper, itemSub, inv, mul, simplifyTo } from '../geom';
import { toast } from '../ops';
import { paintButton } from './panels';
import { traceImage, traceDefaults, TraceOpts } from '../trace';

// ======================= Recolor Artwork =======================
function eachPaint(items: Item[], fn: (get: () => string, set: (c: string) => void) => void) {
  const visitPaint = (p: Paint) => {
    if (p.t === 'solid' || p.t === 'pattern') fn(() => p.c, c => (p.c = c));
    else if (p.t === 'linear' || p.t === 'radial') p.stops.forEach(s => fn(() => s.c, c => (s.c = c)));
  };
  const visit = (it: Item) => {
    if (it.type === 'group') { it.children.forEach(visit); return; }
    if (it.type === 'image' || it.type === 'symbol') return;
    visitPaint(it.fill); visitPaint(it.stroke);
  };
  items.forEach(visit);
}
export function recolorDialog() {
  const scopeItems = () => (store.selection.length ? store.selected() : store.page.layers.flatMap(l => l.items));
  const counts = new Map<string, number>();
  eachPaint(scopeItems(), get => { const k = normHex(get()); counts.set(k, (counts.get(k) || 0) + 1); });
  const colors = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  if (!colors.length) { toast('No colours to recolour'); return; }
  const map = new Map<string, string>();
  let hue = 0, sat = 0, light = 0;
  let previewing = false;
  const adjust = (c: string) => {
    const p = parseColor(c), hsv = rgbToHsv(p);
    return hsvHex({ h: hsv.h + hue, s: Math.max(0, Math.min(1, hsv.s * (1 + sat / 100))), v: Math.max(0, Math.min(1, hsv.v * (1 + light / 100))) }, p.a);
  };
  const target = (c: string) => adjust(map.get(c) || c);
  const apply = () => {
    if (previewing) store.undo();
    eachPaint(scopeItems(), (get, set) => { const k = normHex(get()); set(target(k)); });
    store.commit('Recolor artwork');
    previewing = true;
    rows.forEach(r => r.refresh());
  };
  const rows = colors.map(c => {
    const after = h('span', { class: 'rc-after' });
    const btn = paintButton(() => ({ t: 'solid', c: map.get(c) || c }), (p, fin) => { if (p.t === 'solid' && fin) { map.set(c, p.c); apply(); } }, 'New colour', { allowNone: false });
    const row = h('div', { class: 'rc-row' }, h('span', { class: 'rc-before', style: { background: c.slice(0, 7) } }), h('span', { class: 'rc-arrow' }, '→'), btn, after, h('span', { class: 'rc-hex' }, c.slice(0, 7).toUpperCase()));
    return { el: row, refresh: () => { after.style.background = target(c).slice(0, 7); (btn as any).refresh?.(); } };
  });
  const body = h('div', { class: 'rc' },
    h('div', { class: 'hint' }, store.selection.length ? `${colors.length} colours in the selection` : `${colors.length} colours on this page (nothing selected)`),
    h('div', { class: 'grid2' },
      h('div', null, h('div', { class: 'form-label' }, 'Hue shift'), slider(0, -180, 180, 1, (v, f) => { hue = v; if (f) apply(); })),
      h('div', null, h('div', { class: 'form-label' }, 'Saturation'), slider(0, -100, 100, 1, (v, f) => { sat = v; if (f) apply(); })),
      h('div', null, h('div', { class: 'form-label' }, 'Brightness'), slider(0, -100, 100, 1, (v, f) => { light = v; if (f) apply(); }))),
    h('div', { class: 'rc-list' }, rows.map(r => r.el)));
  rows.forEach(r => r.refresh());
  modal('Recolor Artwork', body, [{ label: 'Cancel', run: () => { if (previewing) store.undo(); } }, { label: 'Apply', primary: true }], { wide: true });
}

// ======================= Warp =======================
export type WarpStyle = 'arc' | 'bulge' | 'flag' | 'wave' | 'fish' | 'rise' | 'squeeze' | 'inflate' | 'twist' | 'perspective';
export const WARP_STYLES: WarpStyle[] = ['arc', 'bulge', 'flag', 'wave', 'fish', 'rise', 'squeeze', 'inflate', 'twist', 'perspective'];
function warpFn(style: WarpStyle, bend: number, b: { x: number; y: number; w: number; h: number }, vertical: boolean) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  return (x: number, y: number): [number, number] => {
    // work in a frame where the warp runs horizontally
    let X = x, Y = y, W = b.w, H = b.h, CX = cx, CY = cy, BX = b.x, BY = b.y;
    if (vertical) { X = y; Y = x; W = b.h; H = b.w; CX = cy; CY = cx; BX = b.y; BY = b.x; }
    const u = (X - BX) / (W || 1), v = (Y - BY) / (H || 1), s = 1 - (2 * u - 1) ** 2;
    let nx = X, ny = Y;
    switch (style) {
      case 'arc': ny = Y - bend * H * 0.5 * s; break;
      case 'bulge': ny = CY + (Y - CY) * (1 + bend * s); break;
      case 'flag': ny = Y + bend * H * 0.25 * Math.sin(2 * Math.PI * u); break;
      case 'wave': ny = Y + bend * H * 0.15 * Math.sin(4 * Math.PI * u); break;
      case 'fish': ny = CY + (Y - CY) * (1 + bend * (0.5 - u) * 1.2); break;
      case 'rise': ny = Y - bend * H * 0.5 * u; break;
      case 'squeeze': nx = CX + (X - CX) * (1 - bend * 0.5 * (1 - (2 * v - 1) ** 2)); break;
      case 'perspective': nx = CX + (X - CX) * (1 - bend * 0.6 * (1 - v)); break;
      case 'inflate': { const r = Math.min(1, Math.hypot((X - CX) / (W / 2 || 1), (Y - CY) / (H / 2 || 1))); const k = 1 + bend * 0.5 * (1 - r * r); nx = CX + (X - CX) * k; ny = CY + (Y - CY) * k; break; }
      case 'twist': { const r = Math.hypot(X - CX, Y - CY) / (Math.max(W, H) / 2 || 1); const a = bend * Math.PI * (1 - Math.min(1, r)); const c = Math.cos(a), sn = Math.sin(a); nx = CX + (X - CX) * c - (Y - CY) * sn; ny = CY + (X - CX) * sn + (Y - CY) * c; break; }
    }
    return vertical ? [ny, nx] : [nx, ny];
  };
}
function warpPaths(style: WarpStyle, bend: number, vertical: boolean) {
  const b = store.selectionBounds(); if (!b) return;
  const f = warpFn(style, bend, b, vertical);
  const visit = (it: Item, parentW: Mat) => {
    if (it.type === 'group') { const W = mul(parentW, it.m); it.children.forEach(c => visit(c, W)); return; }
    if (it.type !== 'path') return;
    const W = mul(parentW, it.m);
    const g = toPaper(itemSub(it), W, it.rule);
    const list: paper.Path[] = g instanceof paper.CompoundPath ? (g.children as paper.Path[]) : [g as paper.Path];
    list.forEach(p => { p.flatten(0.6); p.segments.forEach(sg => { const [x, y] = f(sg.point.x, sg.point.y); sg.point = new paper.Point(x, y); }); simplifyTo(p, 0.25); });
    g.transform(new paper.Matrix(inv(W) as any));
    it.sub = fromPaper(g); delete it.shape;
    // keep the local frame: geometry was mapped back through the inverse of its own world matrix
    void IDENTITY;
  };
  for (const id of store.selection) { const it = store.get(id); if (it) visit(it, store.parentMatrix(id)); }
}
let warpLast: { style: WarpStyle; bend: number; vertical: boolean } = { style: 'arc', bend: 0.4, vertical: false };
export function warpDialog() {
  if (!store.selection.length) { toast('Select shapes to warp'); return; }
  const o = { ...warpLast };
  let previewing = false;
  const apply = () => { if (previewing) store.undo(); warpPaths(o.style, o.bend, o.vertical); store.commit('Warp'); previewing = true; };
  const body = h('div', { class: 'grid1' },
    h('div', { class: 'warp-styles' }, WARP_STYLES.map(s => h('button', { class: 'chip-btn' + (s === o.style ? ' on' : ''), onclick: (e: MouseEvent) => { o.style = s; (e.currentTarget as HTMLElement).parentElement!.querySelectorAll('.chip-btn').forEach(x => x.classList.remove('on')); (e.currentTarget as HTMLElement).classList.add('on'); apply(); } }, s[0].toUpperCase() + s.slice(1)))),
    numInput(o.bend * 100, v => { o.bend = v / 100; apply(); }, { label: 'Bend', min: -100, max: 100, unit: '%' }),
    segmented(o.vertical ? 'v' : 'h', [{ v: 'h', l: 'Horizontal' }, { v: 'v', l: 'Vertical' }], v => { o.vertical = v === 'v'; apply(); }),
    h('div', { class: 'hint' }, 'Shapes are converted to editable paths. Text and bitmaps are left as they are.'));
  apply();
  modal('Warp', body, [{ label: 'Cancel', run: () => { if (previewing) store.undo(); } }, { label: 'Apply', primary: true, run: () => { warpLast = { ...o }; } }]);
}

// ======================= Image Trace =======================
let traceLast: TraceOpts = { ...traceDefaults };
export function traceDialog() {
  const img = store.selected().find(i => i.type === 'image') as ImageItem | undefined;
  if (!img) { toast('Select a bitmap (imported image) to trace'); return; }
  const o: TraceOpts = { ...traceLast };
  let previewing = false, busy = false, queued = false;
  const status = h('div', { class: 'hint' }, '');
  const apply = async () => {
    if (busy) { queued = true; return; }
    busy = true; status.textContent = 'Tracing…';
    if (previewing) store.undo();
    const id = await traceImage(store.get(img.id) as ImageItem, o);
    if (id) { store.selection = [id]; store.commit('Image trace'); previewing = true; status.textContent = 'Done. The original bitmap is hidden, not deleted.'; }
    else { previewing = false; status.textContent = 'Nothing found to trace. Try more colours or a lower threshold.'; }
    busy = false;
    if (queued) { queued = false; apply(); }
  };
  const body = h('div', { class: 'grid1' },
    h('div', { class: 'row' }, h('span', { class: 'form-label' }, 'Mode'), segmented(o.mode, [{ v: 'color', l: 'Colour' }, { v: 'sketch', l: 'Line art / sketch' }], v => { o.mode = v; apply(); })),
    numInput(o.colors, v => { o.colors = Math.round(v); apply(); }, { label: 'Colours', min: 2, max: 32, precision: 0 }),
    numInput(o.threshold * 100, v => { o.threshold = v / 100; apply(); }, { label: 'Ink threshold', min: 5, max: 95, unit: '%' }),
    numInput(o.detail, v => { o.detail = v; apply(); }, { label: 'Detail', min: 60, max: 800, step: 20, unit: 'px' }),
    numInput(o.smooth, v => { o.smooth = v; apply(); }, { label: 'Smoothing', min: 0, max: 6, step: 0.1, precision: 1 }),
    numInput(o.minArea, v => { o.minArea = v; apply(); }, { label: 'Ignore specks', min: 0, max: 500, unit: 'px²' }),
    checkbox(o.dropBackground, 'Drop the background colour', v => { o.dropBackground = v; apply(); }),
    status);
  apply();
  modal('Image Trace', body, [{ label: 'Cancel', run: () => { if (previewing) store.undo(); } }, { label: 'Apply', primary: true, run: () => { traceLast = { ...o }; } }]);
}
void select;
