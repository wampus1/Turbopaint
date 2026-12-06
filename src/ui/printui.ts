// File → Print setup…: real-world sizes, bleed, safe area, corner radius, DPI.
import { store } from '../store';
import { h, numInput, segmented, checkbox } from './dom';
import { modal } from './dialogs';
import { PrintSpec } from '../model';
import { PRINT_PRESETS, UNIT_IN, trimBox, applyPrintSetup } from '../print';
import { applyTransform } from '../ops';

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
