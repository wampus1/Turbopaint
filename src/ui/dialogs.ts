import { h, numInput, select, checkbox, segmented, slider } from './dom';
import { store } from '../store';
import { doExport, exportBox, exportSize, ExportOpts, ExportFormat, newDocument, renderExport } from '../io';
import { autoShade, autoShadeDefaults, AutoShadeOpts, stepRepeat, RepeatOpts, offsetPath, roughen, wiggle, castShadow, simplify, transformEach, distribute, repeatAlongPath, membrane, bodyScales, tweenToNextCostume, importSpriteSheet } from '../ops';
import { I } from './icons';
import { projectRes, setProjectResolution } from '../resolution';
import { toast } from '../ops';
import type { TextItem, Item } from '../model';
import { retext } from '../textlayout';

export function modal(title: string, body: HTMLElement, buttons: { label: string; primary?: boolean; run?: () => void | boolean | Promise<void | boolean> }[] = [], o: { wide?: boolean; onClose?: () => void } = {}) {
  const close = () => { wrap.remove(); document.removeEventListener('keydown', onKey, true); o.onClose?.(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    if (e.key === 'Enter' && !(e.target as HTMLElement).matches('textarea')) {
      const p = buttons.find(b => b.primary); if (p) { e.preventDefault(); e.stopPropagation(); if ((e.target as HTMLElement).matches('input')) e.target!.dispatchEvent(new Event('change')); run(p); }
    }
  };
  const run = async (b: typeof buttons[number]) => { const r = await b.run?.(); if (r !== false) close(); };
  const wrap = h('div', { class: 'modal-wrap', onpointerdown: (e: PointerEvent) => { if (e.target === wrap) close(); } },
    h('div', { class: 'modal' + (o.wide ? ' wide' : ''), role: 'dialog', 'aria-label': title },
      h('div', { class: 'modal-head' }, h('span', null, title), h('button', { class: 'modal-x', html: I.close, onclick: close, 'aria-label': 'Close' })),
      h('div', { class: 'modal-body' }, body),
      buttons.length ? h('div', { class: 'modal-foot' }, buttons.map(b => h('button', { class: 'btn' + (b.primary ? ' primary' : ''), onclick: () => run(b) }, b.label))) : null));
  document.body.appendChild(wrap);
  document.addEventListener('keydown', onKey, true);
  setTimeout(() => (wrap.querySelector('input, select, button.primary') as HTMLElement | null)?.focus());
  return { close, el: wrap };
}
const row = (label: string, ...kids: (Node | string)[]) => h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, label), h('div', { class: 'form-ctl' }, ...kids));

// ---------- export ----------
let lastExport: ExportOpts = { format: 'png', longEdge: 2048, transparent: true, selectionOnly: false, pages: 'current', quality: 0.92, padding: 0 };
export function printExport() { exportDialog(true); }
export function exportDialog(forPrint = false) {
  const pp = store.page.print;
  const o: ExportOpts = { ...lastExport, selectionOnly: lastExport.selectionOnly && store.selection.length > 0 };
  if (!pp) o.dpi = undefined;
  else if (forPrint) { o.dpi = pp.dpi; o.longEdge = undefined; if (o.format === 'svg' || o.format === 'webp') o.format = 'png'; }
  const info = h('div', { class: 'export-info' });
  const preview = h('div', { class: 'export-preview' });
  let sizeMode: string = o.dpi ? 'print' : o.longEdge ? String(o.longEdge) : 'scale';
  const update = async () => {
    const box = exportBox(store.pageIdx, o.selectionOnly && !o.dpi, o.padding, !!(o.dpi && o.trim));
    printRows.forEach(r => (r.style.display = o.dpi ? '' : 'none'));
    pdfRow.style.display = o.format === 'pdf' ? '' : 'none';
    sizeRows.forEach(r => (r.style.display = o.format === 'pdf' || o.format === 'svg' ? 'none' : ''));
    scaleRow.style.display = o.format !== 'pdf' && o.format !== 'svg' && sizeMode === 'scale' ? '' : 'none';
    if (o.format === 'svg') info.textContent = `Vector SVG · ${Math.round(box.w)} × ${Math.round(box.h)} units`;
    else if (o.format === 'pdf') info.textContent = o.pdfFlat ? `PDF · each page as one ${o.dpi || 300} DPI picture` : `Vector PDF · shapes stay editable · effects, masks and text become ${o.dpi || 300} DPI pictures · one PDF page per costume`;
    else {
      const s = exportSize(box, o);
      const inch = o.dpi ? ` · ${+(s.w / o.dpi).toFixed(2)} × ${+(s.h / o.dpi).toFixed(2)} in at ${o.dpi} DPI${s.w * s.h > 16e6 ? ' · rendered in tiles' : ''}` : '';
      info.textContent = `${s.w} × ${s.h} px · ${o.format.toUpperCase()}${inch}`;
    }
    try {
      const r = await renderExport(store.pageIdx, { ...o, format: 'png', longEdge: 360, scale: undefined, dpi: undefined, trim: !!(o.dpi && o.trim) });
      preview.innerHTML = ''; const img = h('img', { src: URL.createObjectURL(r.blob) }); preview.appendChild(img);
    } catch { preview.textContent = 'Preview unavailable'; }
  };
  let sizeRow!: HTMLElement, areaRow!: HTMLElement, padRow!: HTMLElement, qualRow!: HTMLElement;
  const sizeRows: HTMLElement[] = [];
  const pdfRow = row('PDF', segmented(o.pdfFlat ? 'flat' : 'vec', [{ v: 'vec', l: 'Editable vector', tip: 'Shapes stay vector paths; effects become pictures in place' }, { v: 'flat', l: 'Flatten', tip: 'Each page as one picture: exactly as on screen, but not editable' }], v => { o.pdfFlat = v === 'flat'; update(); }));
  const scaleRow = row('Scale', numInput(o.scale || 1, v => { o.scale = v; update(); }, { min: 0.1, max: 32, step: 0.5, unit: '×', width: '4.5rem' }));
  const printRows = pp ? [
    row('Print DPI', segmented(String(o.dpi || pp.dpi), [{ v: '150', l: '150' }, { v: '300', l: '300' }, { v: '600', l: '600' }], v => { o.dpi = +v; update(); })),
    row('Bleed', segmented(o.trim ? 'trim' : 'bleed', [{ v: 'bleed', l: 'Include bleed (for the printer)' }, { v: 'trim', l: 'Final size only' }], v => { o.trim = v === 'trim'; update(); })),
  ] : [];
  const setSize = (v: string) => {
    sizeMode = v;
    o.dpi = v === 'print' && pp ? (o.dpi || pp.dpi) : undefined;
    if (v === 'print') { o.longEdge = undefined; scaleRow.style.display = 'none'; }
    else if (v === 'scale') { o.longEdge = undefined; o.scale = o.scale || 1; scaleRow.style.display = ''; }
    else { o.longEdge = +v; scaleRow.style.display = 'none'; }
    update();
  };
  const body = h('div', { class: 'export' },
    preview,
    h('div', { class: 'export-form' },
      row('Format', segmented(o.format, [{ v: 'png', l: 'PNG' }, { v: 'jpeg', l: 'JPG' }, { v: 'webp', l: 'WebP' }, { v: 'svg', l: 'SVG' }, { v: 'pdf', l: 'PDF' }], (v: ExportFormat) => { o.format = v; if (v === 'pdf') { o.pages = o.pages; o.selectionOnly = false; } update(); })),
      pdfRow,
      sizeRow = row('Size', segmented(sizeMode, [{ v: '1024', l: '1K' }, { v: '2048', l: '2K' }, { v: '3072', l: '3K' }, { v: '4096', l: '4K' }, { v: 'scale', l: 'Custom' }, ...(pp ? [{ v: 'print', l: 'Print', tip: 'The page\'s print size at its DPI' }] : [])], setSize)),
      scaleRow, ...printRows,
      areaRow = row('Area', segmented(o.selectionOnly ? 'sel' : 'page', [{ v: 'page', l: 'Whole page' }, { v: 'sel', l: 'Selection' }], v => { o.selectionOnly = v === 'sel'; update(); })),
      padRow = row('Padding', numInput(o.padding, v => { o.padding = v; update(); }, { min: 0, max: 500, unit: 'px', width: '4.5rem' })),
      row('Pages', segmented(o.pages, [{ v: 'current', l: 'Current' }, { v: 'all', l: `All (${store.doc.pages.length})` }], v => { o.pages = v; })),
      row('Background', checkbox(o.transparent, 'Transparent', v => { o.transparent = v; update(); })),
      qualRow = row('Quality', slider(o.quality, 0.5, 1, 0.01, v => { o.quality = v; })),
      info));
  sizeRows.push(sizeRow, areaRow, padRow, qualRow);
  setSize(sizeMode);
  if (sizeMode !== 'scale') scaleRow.style.display = 'none';
  modal(forPrint ? 'Export for print' : 'Export', body, [{ label: 'Cancel' }, { label: 'Export', primary: true, run: async () => { if (!o.dpi) o.trim = false; lastExport = { ...o }; await doExport(o); } }], { wide: true });
}
export function quickExport(longEdge = 2048) { doExport({ ...lastExport, format: 'png', longEdge, scale: undefined, pages: 'current', selectionOnly: false }); }

// ---------- new document / page size ----------
const PRESETS: { l: string; w: number; h: number }[] = [
  { l: 'Scratch costume (480×360)', w: 480, h: 360 }, { l: 'Square 1024', w: 1024, h: 1024 }, { l: 'Square 512', w: 512, h: 512 },
  { l: 'HD 1920×1080', w: 1920, h: 1080 }, { l: '4K 3840×2160', w: 3840, h: 2160 }, { l: 'Portrait 1080×1920', w: 1080, h: 1920 },
  { l: 'Icon 256', w: 256, h: 256 }, { l: 'Sprite 128', w: 128, h: 128 }, { l: 'A4 (2480×3508)', w: 2480, h: 3508 }, { l: 'Banner 1500×500', w: 1500, h: 500 },
];
export function sizeDialog(mode: 'new' | 'page') {
  const p = store.page;
  let w = mode === 'page' ? p.w : 480, hh = mode === 'page' ? p.h : 360, bg: string | null = mode === 'page' ? p.bg : null;
  let scaleContent = false;
  let res = mode === 'new' ? 1 : projectRes();
  const wIn = numInput(w, v => (w = v), { min: 1, max: 20000, label: 'W', unit: 'px' });
  const hIn = numInput(hh, v => (hh = v), { min: 1, max: 20000, label: 'H', unit: 'px' });
  const presets = h('div', { class: 'presets' }, PRESETS.map(pr => h('button', { class: 'preset', onclick: () => { w = pr.w; hh = pr.h; (wIn as any).set(w); (hIn as any).set(hh); } },
    h('span', { class: 'preset-box', style: { aspectRatio: `${pr.w}/${pr.h}` } }), h('span', null, pr.l))));
  const body = h('div', null, presets, h('div', { class: 'form-inline' }, wIn, h('button', { class: 'mini-btn', 'data-tip': 'Swap', onclick: () => { [w, hh] = [hh, w]; (wIn as any).set(w); (hIn as any).set(hh); } }, '⇄'), hIn),
    row('Background', segmented(bg ? 'color' : 'none', [{ v: 'none', l: 'Transparent' }, { v: 'color', l: 'White' }], v => { bg = v === 'none' ? null : '#ffffffff'; })),
    mode === 'page' ? row('Content', checkbox(false, 'Scale artwork to fit', v => (scaleContent = v))) : '',
    mode === 'new' ? row('Resolution', resSeg(res, v => (res = v)), h('span', { class: 'hint' }, 'Draws at a multiple of this size for finer detail. Scratch export keeps the size above.'))
      : row('Resolution', h('button', { class: 'mini-btn', onclick: () => resolutionDialog() }, `Project resolution: ${fmtRes(projectRes())}…`)));
  modal(mode === 'new' ? 'New drawing' : 'Page size', body, [{ label: 'Cancel' }, { label: mode === 'new' ? 'Create' : 'Apply', primary: true, run: () => {
    if (mode === 'new') {
      newDocument(Math.round(w * res), Math.round(hh * res)); store.page.bg = bg;
      if (res !== 1) store.doc.res = res;
      store.resetHistory(); store.live(); store.emit('fit');
    }
    else {
      const sx = w / p.w, sy = hh / p.h;
      if (scaleContent) { const s = Math.min(sx, sy); import('../ops').then(m => { p.layers.forEach(l => l.items.forEach(i => m.applyTransform(i, [s, 0, 0, s, (w - p.w * s) / 2, (hh - p.h * s) / 2], true))); p.w = w; p.h = hh; p.bg = bg; store.commit('Page size'); store.emit('fit'); }); return; }
      p.w = w; p.h = hh; p.bg = bg; store.commit('Page size'); store.emit('fit');
    }
  } }], { wide: true });
}

// ---------- project resolution ----------
const RES_STEPS = [0.5, 1, 1.5, 2, 3, 4];
const fmtRes = (r: number) => `${+r.toFixed(3)}×`;
function resSeg(v: number, on: (v: number) => void) {
  const custom = numInput(v, x => on(Math.max(0.1, Math.min(16, x))), { min: 0.1, max: 16, step: 0.25, unit: '×', width: '4.2rem' });
  const seg = segmented(RES_STEPS.includes(v) ? String(v) : '', RES_STEPS.map(r => ({ v: String(r), l: fmtRes(r) })), x => { on(+x); (custom as any).set?.(+x); });
  return h('div', { class: 'res-pick' }, seg, custom);
}
/** Scales the whole project (all pages, objects, effects, patterns, guides) to a new resolution ratio. */
export function resolutionDialog() {
  const cur = projectRes();
  let res = cur;
  const p = store.page;
  const base = { w: p.w / cur, h: p.h / cur };
  const info = h('div', { class: 'res-info' });
  const sync = () => { info.textContent = `${store.page.name}: ${p.w} × ${p.h}  →  ${Math.round(base.w * res)} × ${Math.round(base.h * res)}  (original ${Math.round(base.w)} × ${Math.round(base.h)})`; };
  const body = h('div', null,
    row('Resolution', resSeg(res, v => { res = v; sync(); })), info,
    h('p', { class: 'hint' }, 'Every page and everything on it is scaled, including outlines, effects, patterns and guides. Use a higher resolution for finer detail and sharper exports. Scratch / TurboWarp export keeps the original size, so costumes stay the same size in your project.'));
  sync();
  modal('Project resolution', body, [{ label: 'Cancel' }, { label: 'Apply', primary: true, run: () => setProjectResolution(res) }]);
}

// ---------- auto shade ----------
let shadeOpts: AutoShadeOpts = { ...autoShadeDefaults };
export function autoShadeDialog() {
  if (!store.selectedPaths().length) { (window as any).tpToast?.('Select one or more filled shapes first'); return; }
  const o = { ...shadeOpts };
  const multi = store.selectedPaths().filter(p => !p.clip).length > 1 ? store.selectedPaths().filter(p => !p.clip).length : 0;
  const dial = h('div', { class: 'light-dial' }, h('div', { class: 'light-dot' }));
  const placeDot = () => { const a = (o.angle * Math.PI) / 180; (dial.firstChild as HTMLElement).style.transform = `translate(${Math.cos(a) * 34}px, ${-Math.sin(a) * 34}px)`; };
  let preview: string[] = [];
  const apply = () => {
    if (preview.length) { store.undo(); preview = []; }
    preview = autoShade(o) || [];
  };
  dial.addEventListener('pointerdown', e => {
    dial.setPointerCapture(e.pointerId);
    const set = (ev: PointerEvent) => { const r = dial.getBoundingClientRect(); o.angle = Math.round(((Math.atan2(-(ev.clientY - r.top - r.height / 2), ev.clientX - r.left - r.width / 2) * 180) / Math.PI + 360) % 360); placeDot(); angleIn.set(o.angle); };
    set(e);
    const mv = (ev: PointerEvent) => set(ev);
    const up = () => { dial.removeEventListener('pointermove', mv); dial.removeEventListener('pointerup', up); apply(); };
    dial.addEventListener('pointermove', mv); dial.addEventListener('pointerup', up);
  });
  const angleIn = numInput(o.angle, v => { o.angle = v; placeDot(); apply(); }, { min: 0, max: 360, unit: '°', label: 'Light angle' }) as any;
  const body = h('div', { class: 'shade-dlg' },
    h('div', { class: 'shade-left' }, dial, h('div', { class: 'hint center' }, 'Drag to set the light direction')),
    h('div', { class: 'shade-right' },
      row('Mode', segmented(o.mode, [{ v: 'both', l: 'Shadow + light' }, { v: 'shadow', l: 'Shadow' }, { v: 'light', l: 'Light' }, { v: 'rim', l: 'Rim' }], v => { o.mode = v; apply(); })),
      angleIn,
      numInput(o.depth, v => { o.depth = v; apply(); }, { min: 1, max: 400, label: 'Depth', unit: 'px' }),
      numInput(o.amount * 100, v => { o.amount = v / 100; apply(); }, { min: 0, max: 100, label: 'Strength', unit: '%' }),
      numInput(o.hueShift * 100, v => { o.hueShift = v / 100; apply(); }, { min: 0, max: 300, label: 'Hue shift', unit: '%' }),
      numInput(o.soft, v => { o.soft = v; apply(); }, { min: 0, max: 60, label: 'Softness', unit: 'px', step: 0.5 }),
      row('Blend', select(o.blend as any, [{ v: 'normal', l: 'Normal' }, { v: 'multiply', l: 'Multiply' }, { v: 'screen', l: 'Screen' }, { v: 'overlay', l: 'Overlay' }, { v: 'soft-light', l: 'Soft light' }], v => { o.blend = v; apply(); })),
      row('Style', segmented(o.style, [{ v: 'solid', l: 'Solid' }, { v: 'soft', l: 'Soft' }, { v: 'hatch', l: 'Hatch' }, { v: 'crosshatch', l: 'Cross' }, { v: 'dots', l: 'Dots' }, { v: 'stipple', l: 'Stipple' }], v => { o.style = v; apply(); })),
      multi ? h('div', { class: 'shade-together' },
        h('div', { class: 'form-label' }, `Combined shapes (${multi} selected)`),
        checkbox(o.together, 'Shade them as one form (no shading on inner seams)', v => { o.together = v; apply(); }),
        checkbox(o.cast, 'Front shapes cast shadows on shapes behind', v => { o.cast = v; apply(); }),
        checkbox(o.unified, 'Unified tone: one shadow colour blended across all shapes', v => { o.unified = v; apply(); })) : '',
      h('div', { class: 'hint' }, 'Shading pieces are clipped inside each shape and move with it. Edit them later with the Reshape tool.')));
  placeDot();
  apply();
  modal('Auto Shade', body, [{ label: 'Cancel', run: () => { if (preview.length) store.undo(); } }, { label: 'Apply', primary: true, run: () => { shadeOpts = { ...o }; preview = []; } }], { wide: true, onClose: () => { /* keep */ } });
}

// ---------- step & repeat ----------
let repOpts: RepeatOpts = { count: 5, dx: 20, dy: 0, rot: 0, scale: 100, fade: 0, pivot: 'self' };
export function repeatDialog(radial = false) {
  if (!store.selection.length) { (window as any).tpToast?.('Select something to repeat'); return; }
  const o: RepeatOpts = radial ? { count: 7, dx: 0, dy: 0, rot: 45, scale: 100, fade: 0, pivot: 'self' } : { ...repOpts };
  let previewing = false;
  const apply = () => { if (previewing) store.undo(); stepRepeat(o); previewing = true; };
  if (radial) { const n = 8; o.count = n - 1; o.rot = 360 / n; }
  const body = h('div', { class: 'grid2' },
    numInput(o.count, v => { o.count = Math.round(v); if (radial) o.rot = 360 / (o.count + 1); apply(); }, { min: 1, max: 200, label: 'Copies' }),
    numInput(o.rot, v => { o.rot = v; apply(); }, { min: -360, max: 360, label: 'Rotate', unit: '°' }),
    numInput(o.dx, v => { o.dx = v; apply(); }, { label: 'Offset X', unit: 'px' }),
    numInput(o.dy, v => { o.dy = v; apply(); }, { label: 'Offset Y', unit: 'px' }),
    numInput(o.scale, v => { o.scale = v; apply(); }, { min: 1, max: 400, label: 'Scale', unit: '%' }),
    numInput(o.fade, v => { o.fade = v; apply(); }, { min: 0, max: 100, label: 'Fade', unit: '%' }),
    row('Pivot', segmented(o.pivot, [{ v: 'self', l: 'Selection centre' }, { v: 'artboard', l: 'Page centre' }], v => { o.pivot = v; apply(); })));
  apply();
  modal(radial ? 'Radial Repeat' : 'Step & Repeat', body, [{ label: 'Cancel', run: () => { if (previewing) store.undo(); } }, { label: 'Apply', primary: true, run: () => { if (!radial) repOpts = { ...o }; } }]);
}

// ---------- simple parametric path dialogs ----------
export function paramDialog(title: string, fields: { key: string; label: string; v: number; min?: number; max?: number; step?: number; unit?: string; bool?: boolean; /** a choice: v is the chosen index */ options?: string[]; /** a text field (its value is in texts) */ text?: string; hint?: string }[], run: (vals: Record<string, number>, texts: Record<string, string>) => void, targets?: string[]) {
  const vals: Record<string, number> = {}, texts: Record<string, string> = {}; fields.forEach(f => { vals[f.key] = f.v; if (f.text !== undefined) texts[f.key] = f.text; });
  let previewing = false;
  // the preview is one undo step, put back before the next try; a try that changed nothing recorded no step,
  // so there is nothing to put back (undoing then would undo an unrelated earlier edit)
  // each try runs on the objects selected when the dialog opened (a try may select what it made)
  const apply = () => { if (previewing) store.undo(); if (targets) store.select(targets.filter(id => store.get(id))); const before = store.undoCount; run(vals, texts); previewing = store.undoCount > before; };
  const textIn = (f: { key: string; label: string; hint?: string }) => {
    const i = h('input', { class: 'text-in', value: texts[f.key], placeholder: f.hint || '' }) as HTMLInputElement;
    i.addEventListener('keydown', e => e.stopPropagation());
    i.addEventListener('change', () => { texts[f.key] = i.value; apply(); });
    return h('div', { class: 'row fx-sel' }, h('span', { class: 'field-label' }, f.label), i);
  };
  const body = h('div', { class: 'grid1' }, fields.map(f => f.text !== undefined ? textIn(f) : f.options ? h('div', { class: 'row fx-sel' }, h('span', { class: 'field-label' }, f.label), select(String(f.v), f.options.map((l, i) => ({ v: String(i), l })), v => { vals[f.key] = +v; apply(); }))
    : f.bool ? checkbox(!!f.v, f.label, v => { vals[f.key] = v ? 1 : 0; apply(); }) : numInput(f.v, v => { vals[f.key] = v; apply(); }, { min: f.min, max: f.max, step: f.step, label: f.label, unit: f.unit })));
  apply();
  modal(title, body, [{ label: 'Cancel', run: () => { if (previewing) store.undo(); } }, { label: 'Apply', primary: true }]);
}
let offsetV = 6;
export const offsetDialog = () => paramDialog('Offset Path', [{ key: 'd', label: 'Offset', v: offsetV, min: -200, max: 200, unit: 'px' }], v => { offsetV = v.d; offsetPath(v.d); });
export const roughenDialog = () => paramDialog('Roughen', [{ key: 's', label: 'Size', v: 4, min: 0, max: 100, unit: 'px' }, { key: 'd', label: 'Detail', v: 10, min: 1, max: 60 }], v => roughen(v.s, v.d));
export const zigzagDialog = () => paramDialog('Zig-zag', [{ key: 'a', label: 'Size', v: 5, min: 0, max: 100, unit: 'px' }, { key: 'f', label: 'Spacing', v: 10, min: 2, max: 200, unit: 'px' }], v => wiggle(v.a, v.f));
export const simplifyDialog = () => paramDialog('Simplify', [{ key: 't', label: 'Tolerance', v: 2.5, min: 0.1, max: 50, step: 0.1 }], v => simplify(v.t));
export const castShadowDialog = () => paramDialog('Cast Shadow', [{ key: 'a', label: 'Lean', v: 35, min: -80, max: 80, unit: '°' }, { key: 'l', label: 'Length', v: 50, min: 5, max: 200, unit: '%' }, { key: 'o', label: 'Opacity', v: 30, min: 0, max: 100, unit: '%' }, { key: 'b', label: 'Blur', v: 3, min: 0, max: 40, unit: 'px' }], v => castShadow(v.a, v.l / 100, v.o / 100, v.b));

export const transformEachDialog = () => paramDialog('Transform each', [
  { key: 'sx', label: 'Width', v: 100, min: -1000, max: 1000, unit: '%' }, { key: 'sy', label: 'Height', v: 100, min: -1000, max: 1000, unit: '%' },
  { key: 'rot', label: 'Rotate', v: 0, min: -360, max: 360, unit: '°' }, { key: 'dx', label: 'Move across', v: 0, min: -5000, max: 5000, unit: 'px' }, { key: 'dy', label: 'Move down', v: 0, min: -5000, max: 5000, unit: 'px' },
  { key: 'rs', label: 'Random size ±', v: 0, min: 0, max: 100, unit: '%' }, { key: 'rr', label: 'Random rotation ±', v: 0, min: 0, max: 180, unit: '°' }, { key: 'rm', label: 'Random move ±', v: 0, min: 0, max: 1000, unit: 'px' },
  { key: 'seed', label: 'Random seed', v: 1, min: 1, max: 999 }],
  v => transformEach({ sx: v.sx, sy: v.sy, rot: v.rot, dx: v.dx, dy: v.dy, rs: v.rs / 100, rr: v.rr, rm: v.rm, seed: v.seed }));
export const distributeGapDialog = () => paramDialog('Distribute with spacing', [{ key: 'g', label: 'Gap', v: 10, min: -1000, max: 5000, unit: 'px' }, { key: 'v', label: 'Down instead of across', v: 0, bool: true }], v => { distribute(v.v ? 'v' : 'h', v.g); });
let alongV: Record<string, number> | null = null;
export const alongPathDialog = () => paramDialog('Repeat along path', [
  { key: 'along', label: 'Along', v: alongV?.along ?? 0, options: ['The guide line', 'Left edge of the body (or line)', 'Right edge of the body (or line)', 'The whole outline'] },
  { key: 'part', label: 'Body part (0: first line, 1+: branches)', v: alongV?.part ?? 0, min: 0, max: 50 },
  { key: 'from', label: 'From', v: alongV?.from ?? 0, min: 0, max: 100, unit: '%' }, { key: 'to', label: 'To', v: alongV?.to ?? 100, min: 0, max: 100, unit: '%' },
  { key: 'n', label: 'Copies', v: alongV?.n ?? 8, min: 1, max: 500 }, { key: 'g', label: 'Or spacing (0 = use copies)', v: alongV?.g ?? 0, min: 0, max: 2000, unit: 'px' },
  { key: 'out', label: 'Stand on the edge, pointing out (spikes, teeth, claws)', v: alongV?.out ?? 0, bool: true },
  { key: 'r', label: 'Turn to follow the path', v: alongV?.r ?? 1, bool: true },
  { key: 'flip', label: 'Point inward instead', v: alongV?.flip ?? 0, bool: true },
  { key: 'behind', label: 'Behind the guide object', v: alongV?.behind ?? 0, bool: true },
  { key: 'off', label: 'Distance from the edge', v: alongV?.off ?? 0, min: -2000, max: 2000, unit: 'px' },
  { key: 's0', label: 'First copy size', v: alongV?.s0 ?? 100, min: 1, max: 1000, unit: '%' }, { key: 's', label: 'Last copy size', v: alongV?.s ?? 100, min: 1, max: 1000, unit: '%' },
  { key: 'sw', label: 'Bigger in the middle', v: alongV?.sw ?? 0, min: -90, max: 400, unit: '%' },
  { key: 'o', label: 'Last copy opacity', v: alongV?.o ?? 100, min: 0, max: 100, unit: '%' },
  { key: 'js', label: 'Random size ±', v: alongV?.js ?? 0, min: 0, max: 90, unit: '%' }, { key: 'ja', label: 'Random angle ±', v: alongV?.ja ?? 0, min: 0, max: 180, unit: '°' },
  { key: 'skip', label: 'Leave the ends of an open path free', v: alongV?.skip ?? 0, bool: true }, { key: 'seed', label: 'Random seed', v: alongV?.seed ?? 1, min: 1, max: 999 }],
  v => { alongV = { ...v }; repeatAlongPath({ count: v.n, spacing: v.g, turn: v.out ? 'out' : v.r ? 'follow' : 'none', flip: !!v.flip, offset: v.off, startScale: v.s0 / 100, endScale: v.s / 100, swell: v.sw / 100, endOpacity: v.o / 100, jitterSize: v.js / 100, jitterAngle: v.ja, skipEnds: !!v.skip, seed: v.seed, along: (['line', 'left', 'right', 'outline'] as const)[v.along] || 'line', part: v.part, from: v.from / 100, to: v.to / 100, behind: !!v.behind }); });
export function twinDialog() {
  const v = { axis: 0 };
  const body = h('div', { class: 'grid1' }, h('p', { class: 'para' }, 'A mirrored copy that stays linked: editing either one (points, width, colours, effects, moving it) changes the other to match.'),
    h('div', { class: 'row fx-sel' }, h('span', { class: 'field-label' }, 'Mirror across'), select('0', [{ v: '0', l: 'The page\'s centre (left ↔ right)' }, { v: '1', l: 'The page\'s centre (top ↕ bottom)' }, { v: '2', l: 'Beside the selection (left ↔ right)' }, { v: '3', l: 'Below the selection (top ↕ bottom)' }], x => { v.axis = +x; })));
  modal('Mirrored twin', body, [{ label: 'Cancel' }, { label: 'Make twin', primary: true, run: () => { void import('../twins').then(t => t.makeTwins(v.axis % 2 ? 'y' : 'x', v.axis < 2 ? 'page' : 'edge')); } }]);
}
let scaleV: Record<string, number> = { kind: 0, rows: 5, size: 100, dark: 35, op: 55, from: 0, to: 100, seed: 1, follow: 60, min: 4, jit: 25, edge: 50, not: 0 };
let scaleParts = '';
export const bodyScalesDialog = () => { const ids = store.selection.slice(); return paramDialog('Scales along body', [{ key: 'kind', label: 'Kind', v: scaleV.kind, options: ['Scales', 'Belly plates', 'Spots'] },
  { key: 'rows', label: 'Rows across', v: scaleV.rows, min: 1, max: 24 }, { key: 'size', label: 'Size', v: scaleV.size, min: 30, max: 300, unit: '%' },
  { key: 'dark', label: 'Darker than the body', v: scaleV.dark, min: -80, max: 90, unit: '%' }, { key: 'op', label: 'Opacity', v: scaleV.op, min: 1, max: 100, unit: '%' },
  { key: 'follow', label: 'Shrink with the body\'s width', v: scaleV.follow, min: 0, max: 100, unit: '%' }, { key: 'min', label: 'Smallest scale', v: scaleV.min, min: 0, max: 200, unit: 'px' },
  { key: 'jit', label: 'Scatter', v: scaleV.jit, min: 0, max: 100, unit: '%' }, { key: 'edge', label: 'Fade towards the edges', v: scaleV.edge, min: 0, max: 100, unit: '%' },
  { key: 'parts', label: 'Parts', v: 0, text: scaleParts, hint: 'all, or e.g. 1,2,4' }, { key: 'not', label: 'All except the listed parts', v: scaleV.not, bool: true },
  { key: 'from', label: 'From', v: scaleV.from, min: 0, max: 100, unit: '%' }, { key: 'to', label: 'To', v: scaleV.to, min: 0, max: 100, unit: '%' }, { key: 'seed', label: 'Random seed', v: scaleV.seed, min: 1, max: 999 }],
  (v, t) => { scaleV = { ...v }; scaleParts = t.parts || ''; bodyScales({ kind: (['scales', 'plates', 'dots'] as const)[v.kind] || 'scales', rows: v.rows, size: v.size / 100, darkness: v.dark / 100, opacity: v.op / 100, from: v.from / 100, to: Math.max(v.from, v.to) / 100, seed: v.seed,
    follow: v.follow / 100, minSize: v.min, jitter: v.jit / 100, edgeFade: v.edge / 100, parts: scaleParts, partsNot: !!v.not }); }, ids); };
let memV: Record<string, number> = { sag: 35, sagEnd: 35, sc: 100, n: 1, tear: 0, seed: 1 };
export const membraneDialog = () => paramDialog('Membrane between bones', [{ key: 'sag', label: 'Sag of the first edge', v: memV.sag, min: -60, max: 120, unit: '%' }, { key: 'sagEnd', label: 'Sag of the last edge', v: memV.sagEnd, min: -60, max: 120, unit: '%' },
  { key: 'sc', label: 'Curve', v: memV.sc, min: 0, max: 200, unit: '%' }, { key: 'n', label: 'Scallops on each edge', v: memV.n, min: 1, max: 12 }, { key: 'tear', label: 'Torn edge', v: memV.tear, min: 0, max: 100, unit: '%' }, { key: 'seed', label: 'Random seed', v: memV.seed, min: 1, max: 999 }],
  v => { memV = { ...v }; membrane(v.sag / 100, v.sc / 100, { sagEnd: v.sagEnd / 100, scallops: v.n, tear: v.tear / 100, seed: v.seed }); });
export const tweenDialog = () => paramDialog('Tween to next costume', [{ key: 'n', label: 'In-between costumes', v: 3, min: 1, max: 60 }], v => tweenToNextCostume(Math.round(v.n)));
export function spriteSheetDialog(file: File) {
  const v = { c: 4, r: 1 };
  const body = h('div', { class: 'grid1' }, numInput(v.c, x => { v.c = Math.max(1, Math.round(x)); }, { min: 1, max: 64, label: 'Columns', precision: 0 }), numInput(v.r, x => { v.r = Math.max(1, Math.round(x)); }, { min: 1, max: 64, label: 'Rows', precision: 0 }));
  modal('Import sprite sheet', body, [{ label: 'Cancel' }, { label: 'Import', primary: true, run: () => { void importSpriteSheet(file, v.c, v.r); } }]);
}

export function confirmDialog(title: string, text: string, ok: string, run: () => void) {
  modal(title, h('p', { class: 'para' }, text), [{ label: 'Cancel' }, { label: ok, primary: true, run }]);
}
export function promptDialog(title: string, value: string, run: (v: string) => void) {
  const i = h('input', { class: 'text-in', value }) as HTMLInputElement;
  i.addEventListener('keydown', e => e.stopPropagation());
  modal(title, i, [{ label: 'Cancel' }, { label: 'OK', primary: true, run: () => run(i.value) }]);
  setTimeout(() => i.select(), 10);
}

// ---------- preferences ----------
export function prefsDialog() {
  const p = store.prefs, o = store.opts;
  const save = () => { store.savePrefs(); store.emit('prefs'); store.emit('theme'); store.live(); };
  const body = h('div', { class: 'prefs' },
    h('div', { class: 'pref-sec' }, 'Tools'),
    checkbox(p.traditional !== false, 'Traditional controls (like Scratch / TurboWarp)', v => { p.traditional = v; save(); }),
    h('div', { class: 'hint pref-hint' }, 'On: corner handles keep proportions (Shift resizes freely), Shift snaps angles to 45°, double-clicking a point deletes it (Alt+click toggles smooth/corner). Off: corner handles resize freely (Shift keeps proportions), Shift snaps to 15°, double-click toggles smooth/corner.'),
    checkbox(p.returnToSelect, 'Return to the Select tool after clicking empty canvas', v => { p.returnToSelect = v; save(); }),
    row('Performance', segmented(p.perfMode === 'optimized' ? 'optimized' : p.perfMode === 'quality' ? 'quality' : 'dynamic', [{ v: 'dynamic', l: 'Dynamic' }, { v: 'optimized', l: 'Optimized' }, { v: 'quality', l: 'Unoptimized' }], v => { p.perfMode = v as any; p.perfModeChosen = true; save(); store.emit('doc'); })),
    h('div', { class: 'hint' }, 'Dynamic (default) draws at full quality and only switches on the optimizations that change what you see when it predicts, or measures, that an action would be too slow. It watches each action separately (panning, zooming, moving, scaling and rotating, drawing, editing), picks what helps that action, and switches it off again when it is no longer needed. In a heavy drawing, what scrolls into view while panning first appears without its effects, and the effects fill in once you pause. Unoptimized always draws everything at full quality. Optimized keeps big drawings smooth at all times. While panning, zooming, scaling or rotating, the canvas shows a GPU-scaled picture that is redrawn sharp when you pause, and thumbnails and the navigator are simplified. Optimizations that never change the picture stay on in both modes. If things get slow, TurboPaint offers to switch once.'),
    checkbox(p.wheel !== 'pan', 'Scroll wheel zooms (Alt or Space + scroll pans; Shift + scroll pans sideways)', v => { p.wheel = v ? 'zoom' : 'pan'; save(); }),
    h('div', { class: 'hint pref-hint' }, 'Applies to Reshape, Text (after finishing an edit), Fill, Gradient, Eyedropper and Blend.'),
    checkbox(o.scaleStrokes, 'Scale outline widths when resizing', v => { o.scaleStrokes = v; save(); }),
    checkbox(p.springTools, 'Spring-loaded tools: holding a tool key switches back on release', v => { p.springTools = v; save(); }),
    checkbox(p.radialHold !== false, 'Hold the left button still on the canvas for the tool\'s quick wheel', v => { p.radialHold = v; save(); }),
    checkbox(p.radialRight !== false, 'Right button opens the project quick wheel (its “Menu…” slice has the full right-click menu)', v => { p.radialRight = v; save(); }),
    h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => { void import('./wheelprefs').then(m => m.wheelPrefsDialog()); } }, 'Customize quick wheels…'), h('button', { class: 'btn small', 'data-tip': 'Also: right-click the toolbox', onclick: () => (window as any).tpToolboxDialog?.() }, 'Customize toolbox…')),
    row('Mouse side buttons', select((p as any).sideButtons || 'wheels', [{ v: 'wheels', l: 'Back: tool wheel · Forward: project wheel' }, { v: 'undo', l: 'Back: undo · Forward: redo' }, { v: 'off', l: 'Do nothing' }], v => { (p as any).sideButtons = v; save(); })),
    row('Wheel hold time', numInput(p.radialDelay || 380, v => { p.radialDelay = Math.max(200, Math.min(1500, Math.round(v))); save(); }, { min: 200, max: 1500, unit: 'ms', width: '5rem', precision: 0 })),
    h('div', { class: 'hint pref-hint' }, 'Flick towards a slice and let go to pick it, or let go in the middle and click one. Drawing tools open the wheel wherever you hold still; Select, Reshape, Pen and Gradient only on empty canvas, so pressing on an object and pausing before you drag still works.'),
    h('div', { class: 'pref-sec' }, 'Detail work'),
    checkbox(p.navigator, 'Show the navigator mini-map when zoomed in', v => { p.navigator = v; save(); }),
    checkbox(p.pixelGrid, 'Show a pixel grid at 800% zoom and above', v => { p.pixelGrid = v; save(); }),
    checkbox(o.sizeOnScreen, 'Brush sizes stay constant on screen (zoom in for finer strokes)', v => { o.sizeOnScreen = v; save(); store.emit('opts'); }),
    row('Stabilizer', numInput(o.stabilizer, v => { o.stabilizer = Math.max(0, v); save(); store.emit('opts'); }, { min: 0, max: 60, unit: 'px', width: '5rem' })),
    h('div', { class: 'pref-sec' }, 'Snapping'),
    checkbox(p.snapObjects, 'Smart guides (snap to other objects and the page)', v => { p.snapObjects = v; save(); }),
    checkbox(p.snapGrid, 'Snap to grid', v => { p.snapGrid = v; save(); }),
    checkbox(p.snapPixel, 'Snap to whole pixels', v => { p.snapPixel = v; save(); }),
    row('Grid size', numInput(p.gridSize, v => { p.gridSize = Math.max(2, v); save(); }, { min: 2, max: 500, unit: 'px', width: '5rem' })),
    h('div', { class: 'pref-sec' }, 'Appearance'),
    row('Interface size', segmented(String(p.uiScale || 1), [{ v: '0.85', l: 'Small' }, { v: '1', l: 'Normal' }, { v: '1.15', l: 'Large' }, { v: '1.3', l: 'Extra large' }], v => { p.uiScale = +v; save(); applyUiScale(); })),
    row('Theme', segmented(p.theme, [{ v: 'dark', l: 'Dark' }, { v: 'light', l: 'Light' }], v => { p.theme = v; save(); })),
    row('Accent', segmented(p.accent, [{ v: 'red', l: 'Red' }, { v: 'purple', l: 'Purple' }, { v: 'blue', l: 'Blue' }, { v: 'green', l: 'Green' }], v => { p.accent = v; save(); })),
    checkbox(p.dimOutside, 'Dim everything outside the page', v => { p.dimOutside = v; save(); }),
    checkbox(p.showGrid, 'Show grid', v => { p.showGrid = v; save(); }));
  modal('Preferences', body, [{ label: 'Done', primary: true }]);
}

/** Scales the whole interface (all sizes are in rem). */
export function applyUiScale() {
  document.documentElement.style.fontSize = 16 * (store.prefs.uiScale || 1) + 'px';
  window.dispatchEvent(new Event('resize'));
}

/** A yes/no question that resolves to true when the user confirms. */
export function confirmAsync(title: string, text: string, ok: string): Promise<boolean> {
  return new Promise(res => {
    let answered = false;
    modal(title, h('p', { class: 'para' }, text), [
      { label: 'Cancel', run: () => { answered = true; res(false); } },
      { label: ok, primary: true, run: () => { answered = true; res(true); } }], { onClose: () => { if (!answered) res(false); } });
  });
}

// ---------- find & replace (text on every costume) ----------
export function findReplaceDialog() {
  const texts = () => {
    const out: { it: TextItem; page: number }[] = [];
    const walk = (list: Item[], page: number) => list.forEach(x => { if (x.type === 'text') out.push({ it: x, page }); if (x.type === 'group') walk(x.children, page); });
    store.doc.pages.forEach((pg, i) => pg.layers.forEach(l => walk(l.items, i)));
    return out;
  };
  const find = h('input', { class: 'text-in', placeholder: 'Find' }) as HTMLInputElement;
  const repl = h('input', { class: 'text-in', placeholder: 'Replace with' }) as HTMLInputElement;
  let matchCase = false, whole = false;
  const info = h('div', { class: 'hint' });
  const rx = () => {
    const q = find.value; if (!q) return null;
    const src = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(whole ? `\\b${src}\\b` : src, matchCase ? 'g' : 'gi');
  };
  const count = () => {
    const r = rx(); if (!r) { info.textContent = 'Searches the text of every costume.'; return 0; }
    let n = 0, objs = 0; for (const { it } of texts()) { const m = it.text.match(r)?.length || 0; n += m; if (m) objs++; }
    info.textContent = n ? `${n} match${n === 1 ? '' : 'es'} in ${objs} text${objs === 1 ? '' : 's'}` : 'No matches';
    return n;
  };
  for (const i of [find, repl]) { i.addEventListener('keydown', e => e.stopPropagation()); i.addEventListener('input', count); }
  const next = () => {
    // selects (and goes to) the next text containing a match
    const r = rx(); if (!r) return;
    const all = texts().filter(({ it }) => r.test(it.text) && ((r.lastIndex = 0), true));
    if (!all.length) return;
    const curIdx = all.findIndex(({ it }) => store.selection.includes(it.id));
    const t = all[(curIdx + 1) % all.length];
    if (t.page !== store.pageIdx) store.setPage(t.page);
    store.select([t.it.id]);
  };
  const replaceIn = (it: TextItem, r: RegExp) => { const nt = it.text.replace(r, () => repl.value); if (nt !== it.text) { retext(it, nt); return true; } return false; };
  const body = h('div', { class: 'prefs' },
    row('Find', find), row('Replace', repl),
    h('div', { class: 'row' }, checkbox(false, 'Match case', v => { matchCase = v; count(); }), checkbox(false, 'Whole words', v => { whole = v; count(); })),
    info);
  modal('Find & replace', body, [
    { label: 'Find next', run: () => { next(); return false; } },
    { label: 'Replace in selection', run: () => { const r = rx(); if (!r) return false; let n = 0; store.selected().forEach(x => { if (x.type === 'text' && replaceIn(x, r)) n++; }); if (n) { store.commit('Replace'); toast(`Replaced in ${n} text${n === 1 ? '' : 's'}`); } count(); return false; } },
    { label: 'Replace all', primary: true, run: () => { const r = rx(); if (!r) return false; const n = count(); let k = 0; for (const { it } of texts()) if (replaceIn(it, r)) k++; if (k) { store.commit('Replace all'); store.emit('pages'); } toast(n ? `Replaced ${n} match${n === 1 ? '' : 'es'} in ${k} text${k === 1 ? '' : 's'}` : 'No matches'); count(); return false; } },
  ]);
  const sel = store.selected()[0];
  setTimeout(() => { find.focus(); }, 20);
  void sel; count();
}
