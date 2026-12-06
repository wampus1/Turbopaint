// File → Print setup… and Add playmat zones…: real-world sizes, bleed, safe area, corner radius, DPI.
import { store } from '../store';
import { h, numInput, segmented, checkbox, select } from './dom';
import { modal } from './dialogs';
import { PrintSpec } from '../model';
import { PRINT_PRESETS, UNIT_IN, trimBox, applyPrintSetup, addPlaymatZones, ZoneOpts } from '../print';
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

let lastZones: ZoneOpts = { layout: 'commander', side: 'right', style: 'both', color: '#ffffffcc', labels: true, font: 'Sans Serif' };
export function zonesDialog() {
  const o = { ...lastZones };
  const p = store.page;
  const body = h('div', null,
    p.print ? '' : h('p', { class: 'para dim' }, 'Tip: set the page up first with File → Print setup → Playmat so the zones come out at real card size. Without it they are sized as if the page were 24 inches wide.'),
    row('Layout', select(o.layout, [{ v: 'standard', l: 'Library, graveyard, exile' }, { v: 'commander', l: 'Commander (adds command zone)' }, { v: 'full', l: 'Full (adds tokens & lands)' }], v => (o.layout = v))),
    row('Side', segmented(o.side, [{ v: 'right', l: 'Right-handed' }, { v: 'left', l: 'Left-handed' }], v => (o.side = v))),
    row('Style', segmented(o.style, [{ v: 'outline', l: 'Outline' }, { v: 'glass', l: 'Tinted' }, { v: 'both', l: 'Both' }], v => (o.style = v))),
    row('Colour', segmented(o.color, [{ v: '#ffffffcc', l: 'White' }, { v: '#000000aa', l: 'Black' }, { v: '#ffd76acc', l: 'Gold' }], v => (o.color = v))),
    row('Labels', checkbox(o.labels, 'Name each zone', v => (o.labels = v))),
    h('p', { class: 'para dim' }, 'The zones go on their own layer at the top, so you can restyle them (effects, opacity, blend mode), hide them, or move them as a group.'));
  modal('Add playmat zones', body, [{ label: 'Cancel' }, { label: 'Add', primary: true, run: () => {
    lastZones = o;
    const L = addPlaymatZones(p, o);
    store.activeLayer = L.id;
    store.commit('Add playmat zones');
    toast('Added a Zones layer');
  } }]);
}
