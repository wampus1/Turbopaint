// File → Print setup… (real-world sizes, bleed, safe area, corner radius, DPI) and Add slot grid….
import { store } from '../store';
import { h, numInput, segmented, checkbox, select } from './dom';
import { modal } from './dialogs';
import { PrintSpec } from '../model';
import { PRINT_PRESETS, UNIT_IN, trimBox, applyPrintSetup, addSlotGrid, SlotOpts } from '../print';
import { applyTransform, toast } from '../ops';

const row = (label: string, ...kids: (Node | string)[]) => h('div', { class: 'form-row' }, h('span', { class: 'form-label' }, label), h('div', { class: 'form-ctl' }, ...kids));

export function printDialog() {
  const p = store.page, cur = p.print;
  // the form works in the print unit; page units only at the end
  let unit: PrintSpec['unit'] = cur?.unit || 'in', ppi = cur?.ppi || 100, dpi = cur?.dpi || 300;
  const inU = (v: number) => v / ppi / UNIT_IN[unit];
  const t = trimBox(p);
  let W = cur ? inU(t.w) : 24, H = cur ? inU(t.h) : 14, bleed = cur ? inU(cur.bleed) : 0.25, safe = cur ? inU(cur.safe) : 0.5, radius = cur ? inU(cur.radius) : 0.25;
  let scaleArt = !cur && p.layers.some(l => l.items.length > 0);
  const body = h('div', { class: 'print-dlg' });
  const conv = (v: number, from: PrintSpec['unit'], to: PrintSpec['unit']) => (v * UNIT_IN[from]) / UNIT_IN[to];
  const render = () => {
    const pageW = Math.round((W + 2 * bleed) * UNIT_IN[unit] * ppi), pageH = Math.round((H + 2 * bleed) * UNIT_IN[unit] * ppi);
    const outW = Math.round((W + 2 * bleed) * UNIT_IN[unit] * dpi), outH = Math.round((H + 2 * bleed) * UNIT_IN[unit] * dpi);
    const prec = unit === 'in' ? 3 : 1, step = unit === 'in' ? 0.125 : 1;
    const groups = [...new Set(PRINT_PRESETS.map(x => x.group))];
    body.replaceChildren(
      ...groups.map(g => h('div', { class: 'presets' }, h('span', { class: 'form-label' }, g),
        ...PRINT_PRESETS.filter(x => x.group === g).map(pr => h('button', { class: 'preset', onclick: () => {
          unit = pr.unit; W = pr.w; H = pr.h; bleed = pr.bleed; safe = pr.safe; radius = pr.radius; ppi = pr.ppi; render();
        } }, h('span', { class: 'preset-box', style: { aspectRatio: `${pr.w}/${pr.h}`, borderRadius: pr.radius ? '3px' : '0' } }), h('span', null, pr.l))))),
      row('Units', segmented(unit, [{ v: 'in', l: 'inches' }, { v: 'mm', l: 'mm' }, { v: 'cm', l: 'cm' }], (u: PrintSpec['unit']) => {
        [W, H, bleed, safe, radius] = [W, H, bleed, safe, radius].map(v => +conv(v, unit, u).toFixed(4)); unit = u; render();
      })),
      row('Final size', h('div', { class: 'form-inline' },
        numInput(W, v => { W = Math.max(0.01, v); render(); }, { label: 'W', unit, min: 0.01, step, precision: prec }),
        h('button', { class: 'mini-btn', 'data-tip': 'Swap', onclick: () => { [W, H] = [H, W]; render(); } }, '⇄'),
        numInput(H, v => { H = Math.max(0.01, v); render(); }, { label: 'H', unit, min: 0.01, step, precision: prec }))),
      row('Bleed', numInput(bleed, v => { bleed = Math.max(0, v); render(); }, { unit, min: 0, step, precision: prec }), h('span', { class: 'hint' }, 'extra art past the cut on every side, so no white edges show')),
      row('Safe margin', numInput(safe, v => { safe = Math.max(0, v); render(); }, { unit, min: 0, step, precision: prec }), h('span', { class: 'hint' }, 'keep text and key details inside this line')),
      row('Corner radius', numInput(radius, v => { radius = Math.max(0, v); render(); }, { unit, min: 0, step, precision: prec }), h('span', { class: 'hint' }, 'rounded corners of the cut (most mats are rounded)')),
      row('Working detail', segmented(String(ppi), [{ v: '72', l: '72' }, { v: '100', l: '100' }, { v: '150', l: '150' }, { v: '300', l: '300' }], v => { ppi = +v; render(); }),
        h('span', { class: 'hint' }, 'page units per inch. Vector art stays sharp at any print DPI, so a lower number keeps big pages quick to edit.')),
      row('Print DPI', segmented(String(dpi), [{ v: '150', l: '150' }, { v: '300', l: '300' }, { v: '600', l: '600' }], v => { dpi = +v; render(); }),
        h('span', { class: 'hint' }, '300 is the usual print-shop request; 150 is the common minimum')),
      p.layers.some(l => l.items.length) ? row('Artwork', checkbox(scaleArt, 'Scale existing artwork to fit', v => (scaleArt = v))) : '',
      h('div', { class: 'export-info' }, `Page ${pageW} × ${pageH} units (with bleed) · prints at ${outW} × ${outH} px, ${dpi} DPI${outW * outH > 16e6 ? ' (exported in tiles)' : ''}`));
  };
  render();
  const btns: { label: string; primary?: boolean; run?: () => void }[] = [{ label: 'Cancel' }];
  if (cur) btns.unshift({ label: 'Remove print setup', run: () => { delete p.print; store.commit('Remove print setup'); } });
  btns.push({ label: 'Apply', primary: true, run: () => {
    const k = UNIT_IN[unit] * ppi;
    const sp: PrintSpec = { unit, ppi, dpi, bleed: bleed * k, safe: safe * k, radius: radius * k };
    applyPrintSetup(p, sp, W * k, H * k, scaleArt, applyTransform);
    store.commit('Print setup'); store.emit('fit');
  } });
  modal('Print setup', body, btns, { wide: true });
}

let lastSlots: Omit<SlotOpts, 'w' | 'h' | 'gap' | 'radius'> & { w: number; h: number; gap: number; radius: number; unit?: string } | null = null;
/** Placeholder boxes in rows and columns: card or photo slots, panels, product spots… sized in the page's print unit. */
export function slotsDialog() {
  const p = store.page, sp = p.print;
  const k = sp ? UNIT_IN[sp.unit] * sp.ppi : 1, unit = sp ? sp.unit : 'px';
  const t = trimBox(p);
  const def = sp ? { w: 2.5 / UNIT_IN[sp.unit], h: 3.5 / UNIT_IN[sp.unit], gap: 0.25 / UNIT_IN[sp.unit], radius: 0.125 / UNIT_IN[sp.unit] } : { w: Math.round(t.w / 6), h: Math.round(t.w / 6 * 1.4), gap: Math.round(t.w / 60), radius: Math.round(t.w / 120) };
  const o = lastSlots && lastSlots.unit === unit ? { ...lastSlots } : { rows: 1, cols: 3, ...def, ax: 'middle' as const, ay: 'middle' as const, style: 'both' as const, color: '#ffffffcc', labels: '', font: 'Sans Serif', unit };
  const prec = unit === 'in' ? 3 : 1, step = unit === 'in' ? 0.125 : unit === 'px' ? 1 : 0.5;
  const num = (v: number, set: (v: number) => void, label?: string) => numInput(v, x => set(Math.max(0, x)), { unit, min: 0, step, precision: prec, label });
  const body = h('div', null,
    row('Grid', h('div', { class: 'form-inline' }, numInput(o.rows, v => (o.rows = Math.max(1, Math.round(v))), { label: 'Rows', min: 1, max: 50 }), numInput(o.cols, v => (o.cols = Math.max(1, Math.round(v))), { label: 'Columns', min: 1, max: 50 }))),
    row('Slot size', h('div', { class: 'form-inline' }, num(o.w, v => (o.w = v), 'W'), num(o.h, v => (o.h = v), 'H'))),
    row('Gap', num(o.gap, v => (o.gap = v))),
    row('Corner radius', num(o.radius, v => (o.radius = v))),
    row('Across', segmented(o.ax, [{ v: 'start', l: 'Left' }, { v: 'middle', l: 'Centre' }, { v: 'end', l: 'Right' }], v => (o.ax = v))),
    row('Down', segmented(o.ay, [{ v: 'start', l: 'Top' }, { v: 'middle', l: 'Middle' }, { v: 'end', l: 'Bottom' }], v => (o.ay = v))),
    row('Style', segmented(o.style, [{ v: 'outline', l: 'Outline' }, { v: 'tint', l: 'Tinted' }, { v: 'both', l: 'Both' }], v => (o.style = v))),
    row('Colour', segmented(o.color, [{ v: '#ffffffcc', l: 'White' }, { v: '#000000aa', l: 'Black' }, { v: '#ffd76acc', l: 'Gold' }], v => (o.color = v))),
    row('Labels', h('input', { class: 'text-in', value: o.labels, placeholder: 'optional, comma-separated, in reading order', onkeydown: (e: KeyboardEvent) => e.stopPropagation(), oninput: (e: Event) => (o.labels = (e.target as HTMLInputElement).value) })),
    h('p', { class: 'para dim' }, sp ? 'The grid sits inside the safe area. ' : 'Tip: with File → Print setup the sizes are in real units and the grid stays inside the safe area. ',
      'Slots go on their own layer at the top: restyle them (effects, opacity, blend), move them as a group, or hide them before export.'));
  modal('Add slot grid', body, [{ label: 'Cancel' }, { label: 'Add', primary: true, run: () => {
    lastSlots = { ...o };
    const L = addSlotGrid(p, { ...o, w: o.w * k, h: o.h * k, gap: o.gap * k, radius: o.radius * k });
    store.activeLayer = L.id;
    store.commit('Add slot grid');
    toast('Added a Slots layer');
  } }]);
}
