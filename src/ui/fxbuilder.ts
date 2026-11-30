// The effect costume builder: shown at the top of Properties on an effect costume. Steps on the left of each card
// read their inputs (the object, its silhouette, the costume's drawing, or any earlier step); the ★ beside a
// setting shows it as a control on every object that uses the effect.
import { store } from '../store';
import { h, numInput, select, slider, checkbox, segmented, menu } from './dom';
import { modal, promptDialog } from './dialogs';
import { I } from './icons';
import { newPage, Effect, FxStep, Page, EffectType, Item } from '../model';
import { buildFilter, customFx, EFFECTS, effectDef, ParamDef } from '../effects';
import { OPS, opDef, newStep, stepParams, template, TEMPLATES, recipeFromStack, setDocSource } from '../effectpages';
import { goToPage, patternReturnPage } from './patterns';
import { toast } from '../ops';

setDocSource(() => store.doc);
customFx.edit = (id: string) => goToPage(id);

// ---------- creating effect costumes ----------
/** Objects to put the new effect on once it's made (the selection when "New effect costume" was chosen). */
let targetIds: string[] = [];
function sampleArt(page: Page, kind: 'splats' | 'strokes') {
  // a starting drawing for templates that read the artwork (replace it with your own)
  const M = (window as any).tpModel;
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < (kind === 'splats' ? 28 : 40); i++) {
    const x = rnd() * page.w, y = rnd() * page.h;
    if (kind === 'splats') { const r = 2 + rnd() * 9, K = 0.5523 * r; page.layers[0].items.push(M.newPath([{ closed: true, pts: [{ x: x + r, y, ix: 0, iy: -K, ox: 0, oy: K, k: 'sym' }, { x, y: y + r, ix: K, iy: 0, ox: -K, oy: 0, k: 'sym' }, { x: x - r, y, ix: 0, iy: K, ox: 0, oy: -K, k: 'sym' }, { x, y: y - r, ix: -K, iy: 0, ox: K, oy: 0, k: 'sym' }] }], { t: 'solid', c: '#000000ff' }, { t: 'none' }, 0, 'Splat')); }
    else { const a = rnd() * Math.PI, l = 10 + rnd() * 30; page.layers[0].items.push(M.newPath([{ closed: false, pts: [{ x, y, ix: 0, iy: 0, ox: 0, oy: 0 }, { x: x + Math.cos(a) * l, y: y + Math.sin(a) * l, ix: 0, iy: 0, ox: 0, oy: 0 }] }], { t: 'none' }, { t: 'solid', c: rnd() > 0.5 ? '#ffffffff' : '#000000ff' }, 1 + rnd() * 2, 'Stroke')); }
  }
}
export function newEffectCostume(tpl = 'Neon glow', recipe = template(tpl), name = tpl.replace(/ \(.*\)$/, '')) {
  targetIds = store.selection.slice();
  const page = newPage(name, 200, 200);
  page.effect = recipe;
  if (tpl.startsWith('Grunge')) sampleArt(page, 'splats');
  if (tpl.startsWith('Texture')) sampleArt(page, 'strokes');
  store.doc.pages.splice(store.pageIdx + 1, 0, page);
  store.commit('New effect costume');
  store.emit('pages');
  goToPage(page.id);
  toast('Effect costume: build it in Properties. Its drawing is the Artwork input');
  return page;
}
/** A dialog to start a new effect costume from a template. */
export function newEffectDialog() {
  let name = '';
  const body = h('div', { class: 'grid1' },
    h('p', { class: 'para' }, 'An effect costume is a custom effect you build from steps. Use it on any object like a built-in effect; edit the costume and every object using it updates. What you draw on the costume is its Artwork input (a texture, a mask, a light or displacement map).'),
    h('input', { class: 'text-in', placeholder: 'Name (optional)', oninput: (e: Event) => { name = (e.target as HTMLInputElement).value; }, onkeydown: (e: KeyboardEvent) => e.stopPropagation() }),
    h('div', { class: 'tpl-grid' }, ...TEMPLATES.map(t => h('button', { class: 'btn', onclick: () => { ([...document.querySelectorAll('.modal-wrap .modal-x')].pop() as HTMLElement | undefined)?.click(); newEffectCostume(t, template(t), name || t.replace(/ \(.*\)$/, '')); } }, t))));
  modal('New effect costume', body, [{ label: 'Cancel' }]);
}
/** Turns the selected object's effect stack into an effect costume, and uses it in place of the stack. */
export function stackToCostume() {
  const it = store.selected()[0]; if (!it || !it.fx.length) { toast('Select an object with effects'); return; }
  const recipe = recipeFromStack(it.fx);
  const ids = store.selection.slice();
  const page = newEffectCostume('Blank', recipe, `${it.name} effects`);
  for (const id of ids) { const x = findAnywhere(id); if (x) x.fx = [customFx.make(page.id)]; }
  store.commit('Effects to effect costume');
}
/** Puts this effect costume's effect on the objects that were selected when it was made. */
/** An object anywhere in the drawing (the targets live on another costume). */
function findAnywhere(id: string): Item | null {
  const walk = (list: Item[]): Item | null => { for (const it of list) { if (it.id === id) return it; if (it.type === 'group') { const f = walk(it.children); if (f) return f; } } return null; };
  for (const pg of store.doc.pages) for (const l of pg.layers) { const f = walk(l.items); if (f) return f; }
  return null;
}
function applyToTargets(page: Page) {
  const ids = targetIds.filter(id => findAnywhere(id));
  if (!ids.length) { toast('Select objects on a costume, then choose this effect in their Effects (+ → Custom)'); return; }
  for (const id of ids) findAnywhere(id)!.fx.push(customFx.make(page.id));
  store.commit('Use custom effect');
  toast(`Added to ${ids.length} object${ids.length > 1 ? 's' : ''}`);
}

// ---------- the builder ----------
const SAMPLES: Record<string, string> = {
  Star: '<path d="M120 18l24 52 57 6-42 39 12 56-51-29-51 29 12-56-42-39 57-6z"/>',
  Circle: '<circle cx="120" cy="88" r="62"/>',
  Blob: '<path d="M70 60c20-40 90-44 110-8s24 70-8 92-92 18-110-12-12-52 8-72z"/>',
  Text: '<text x="120" y="118" text-anchor="middle" font-family="Arial Black, Arial, sans-serif" font-weight="900" font-size="92">Aa</text>',
  Square: '<rect x="62" y="30" width="116" height="116" rx="10"/>',
};
const BGS: Record<string, string> = { checker: 'url(#pvck)', light: '#f4f4f6', dark: '#1d1d24' };
let pvBg = 'checker';
/** The preview: a sample shape with this costume's effect (exactly as it renders on objects). */
function previewSvg(page: Page): string {
  const rec = page.effect!;
  const sample = SAMPLES[rec.preview || 'Star'] || SAMPLES.Star;
  const e: Effect = customFx.make(page.id);
  const filter = buildFilter('pvfx', [e], { x: 40, y: 18 }, { x: 40, y: 18, w: 160, h: 140 });
  return `<svg class="fxb-pv" viewBox="0 0 240 176" width="240" height="176"><defs><pattern id="pvck" width="12" height="12" patternUnits="userSpaceOnUse"><rect width="12" height="12" fill="#fff"/><rect width="6" height="6" fill="#e2e2e6"/><rect x="6" y="6" width="6" height="6" fill="#e2e2e6"/></pattern>${filter}</defs><rect width="240" height="176" fill="${BGS[pvBg]}"/><g filter="url(#pvfx)" fill="#ff4c4c">${sample}</g></svg>`;
}
const INPUT_LABEL: Record<string, string> = { prev: 'Previous step', shape: 'The object', alpha: 'Object silhouette', art: 'Artwork' };

/** The builder section (Properties, on an effect costume). */
export function builderSection(commit: (label: string) => void, live: () => void, rerender: () => void): HTMLElement {
  const page = store.page, rec = page.effect!;
  const pv = h('div', { class: 'fxb-pvwrap' });
  const refresh = () => { pv.innerHTML = previewSvg(page); };
  const change = (label: string, fin = true) => { if (fin) { commit(label); refresh(); } else { live(); refresh(); } };
  refresh();

  const inputSel = (st: FxStep, idx: number, which: 'in' | 'in2') => {
    const opts = [{ v: 'prev', l: INPUT_LABEL.prev }, { v: 'shape', l: INPUT_LABEL.shape }, { v: 'alpha', l: INPUT_LABEL.alpha }, { v: 'art', l: INPUT_LABEL.art },
      ...rec.steps.slice(0, idx).map((s2, k) => ({ v: s2.id, l: `${k + 1}. ${opDef(s2.op)?.label || s2.op}${s2.op === 'fx' ? ': ' + (effectDef(String(s2.p.type) as EffectType)?.label || '') : ''}` }))];
    const cur = st[which] || (which === 'in2' ? 'shape' : 'prev');
    return h('label', { class: 'fxb-in' }, h('span', null, which === 'in' ? (opDef(st.op)!.inputs === 2 ? 'Top' : 'Input') : 'Bottom'), select(cur, opts, v => { st[which] = v; change('Step input'); rerender(); }));
  };
  const paramRow = (st: FxStep, pd: ParamDef) => {
    const ctl = rec.controls.find(c => c.step === st.id && c.key === pd.key);
    const star = h('button', { class: 'mini-btn fxb-star' + (ctl ? ' on' : ''), 'data-tip': ctl ? 'Shown as a control on objects using this effect (click to hide)' : 'Show this setting as a control on every object using the effect', onclick: () => {
      if (ctl) rec.controls = rec.controls.filter(c => c !== ctl);
      else rec.controls.push({ id: 'c' + Math.random().toString(36).slice(2, 6), step: st.id, key: pd.key, label: pd.label });
      change(ctl ? 'Hide control' : 'Show as control'); rerender();
    } }, '★');
    let w: HTMLElement;
    if (st.op === 'matrix' && pd.key === 'values') w = h('input', { class: 'text-in', value: String(st.p.values), onkeydown: (e: KeyboardEvent) => e.stopPropagation(), onchange: (e: Event) => { st.p.values = (e.target as HTMLInputElement).value; change('Colour matrix'); } });
    else if (pd.kind === 'select') w = h('div', { class: 'row fx-sel' }, h('span', { class: 'field-label' }, pd.label), select(String(st.p[pd.key]), (pd.options || []).map(o => ({ v: o, l: o })), v => { st.p[pd.key] = v; change(pd.label); }));
    else if (pd.kind === 'color') w = h('div', { class: 'row' }, h('span', { class: 'field-label' }, pd.label), h('input', { type: 'color', value: String(st.p[pd.key]).slice(0, 7), oninput: (e: Event) => { st.p[pd.key] = (e.target as HTMLInputElement).value; change(pd.label, false); }, onchange: () => change(pd.label) }));
    else if (pd.kind === 'check') w = checkbox(!!st.p[pd.key], pd.label, v => { st.p[pd.key] = v ? 1 : 0; change(pd.label); });
    else {
      const v = +st.p[pd.key];
      const nI = numInput(v, (nv, fin) => { st.p[pd.key] = nv; sl.value = String(nv); change(pd.label, fin); }, { label: pd.label, min: pd.min, max: pd.max, step: pd.step, precision: (pd.step || 1) < 0.1 ? 2 : 1 });
      const sl = slider(v, pd.min!, pd.max!, pd.step || 1, (nv, fin) => { st.p[pd.key] = nv; (nI as any).set(nv); change(pd.label, fin); });
      w = h('div', { class: 'fx-param' }, nI, sl);
    }
    return h('div', { class: 'fxb-param' }, w, star);
  };
  const stepCard = (st: FxStep, idx: number) => {
    const d = opDef(st.op); if (!d) return h('div');
    const body = h('div', { class: 'fx-body' });
    if (d.inputs >= 1 && st.op !== 'artwork') body.append(h('div', { class: 'fxb-ins' }, inputSel(st, idx, 'in'), d.inputs === 2 ? inputSel(st, idx, 'in2') : null));
    if (st.op === 'fx') body.append(h('div', { class: 'row fx-sel' }, h('span', { class: 'field-label' }, 'Effect'), select(String(st.p.type), EFFECTS.map(x => ({ v: x.type, l: x.label })), v => { const keep = { type: v }; st.p = { ...effectDef(v as EffectType).defaults, ...keep }; rec.controls = rec.controls.filter(c => c.step !== st.id); change('Step effect'); rerender(); })));
    stepParams(st).forEach(pd => body.append(paramRow(st, pd)));
    body.append(h('div', { class: 'hint' }, d.hint));
    return h('div', { class: 'fx-item fxb-step' + (st.on ? '' : ' off') },
      h('div', { class: 'fx-head' },
        h('input', { type: 'checkbox', checked: st.on, 'data-tip': 'Use this step', onchange: (e: Event) => { st.on = (e.target as HTMLInputElement).checked; change('Toggle step'); rerender(); } }),
        h('span', { class: 'fx-name' }, `${idx + 1}. ${d.label}${st.op === 'fx' ? ': ' + (effectDef(String(st.p.type) as EffectType)?.label || '') : ''}`),
        h('button', { class: 'mini-btn', 'data-tip': 'Move up', disabled: idx === 0 ? true : undefined, onclick: () => { [rec.steps[idx - 1], rec.steps[idx]] = [rec.steps[idx], rec.steps[idx - 1]]; change('Reorder steps'); rerender(); } }, '↑'),
        h('button', { class: 'mini-btn', 'data-tip': 'Move down', disabled: idx === rec.steps.length - 1 ? true : undefined, onclick: () => { [rec.steps[idx + 1], rec.steps[idx]] = [rec.steps[idx], rec.steps[idx + 1]]; change('Reorder steps'); rerender(); } }, '↓'),
        h('button', { class: 'mini-btn', 'data-tip': 'Duplicate step', html: I.duplicate, onclick: () => { const c = JSON.parse(JSON.stringify(st)); c.id = 's' + Math.random().toString(36).slice(2, 7); rec.steps.splice(idx + 1, 0, c); change('Duplicate step'); rerender(); } }),
        h('button', { class: 'mini-btn', 'data-tip': 'Remove step', html: I.close, onclick: () => { rec.steps.splice(idx, 1); rec.controls = rec.controls.filter(c => c.step !== st.id); rec.steps.forEach(s2 => { if (s2.in === st.id) s2.in = 'prev'; if (s2.in2 === st.id) s2.in2 = 'shape'; }); change('Remove step'); rerender(); } })),
      body);
  };

  const addBtn = h('button', { class: 'btn small', html: I.plus + ' Add step' });
  addBtn.addEventListener('click', e => {
    e.stopPropagation();
    const groups = [...new Set(OPS.map(o => o.group))];
    menu(addBtn, groups.map(g => g === 'Effects'
      ? { label: 'Built-in effects', sub: [...new Set(EFFECTS.map(x => x.group))].map(gg => ({ label: gg, sub: EFFECTS.filter(x => x.group === gg).map(x => ({ label: x.label, run: () => { rec.steps.push(newStep('fx', { type: x.type })); change('Add step'); rerender(); } })) })) }
      : { label: g, sub: OPS.filter(o => o.group === g).map(o => ({ label: o.label, run: () => { rec.steps.push(newStep(o.op)); change('Add step'); rerender(); } })) }));
  });
  const tplBtn = h('button', { class: 'btn small' }, 'Templates ▾');
  tplBtn.addEventListener('click', e => { e.stopPropagation(); menu(tplBtn, TEMPLATES.map(t => ({ label: t, run: () => { page.effect = { ...template(t), preview: rec.preview }; commit('Effect template'); rerender(); } }))); });

  const back = patternReturnPage();
  const steps = h('div', { class: 'fx-list' }, ...rec.steps.map(stepCard));
  if (!rec.steps.length) steps.append(h('div', { class: 'fx-empty' }, 'No steps yet: the effect passes the object through unchanged. Add a step, or start from a template.'));
  const controls = h('div', { class: 'fxb-ctls' }, ...rec.controls.map(c => h('div', { class: 'row' },
    h('input', { class: 'text-in', value: c.label, 'data-tip': 'The control\'s name on objects', onkeydown: (e: KeyboardEvent) => e.stopPropagation(), onchange: (e: Event) => { c.label = (e.target as HTMLInputElement).value; commit('Rename control'); } }),
    h('button', { class: 'mini-btn', html: I.close, 'data-tip': 'Stop showing this control', onclick: () => { rec.controls = rec.controls.filter(x => x !== c); commit('Hide control'); rerender(); } }))));
  if (!rec.controls.length) controls.append(h('div', { class: 'hint' }, 'Click ★ beside a step\'s setting to give every object using this effect its own slider for it.'));

  return h('section', { class: 'psec fxb' },
    h('div', { class: 'psec-head' }, h('span', { class: 'psec-title' }, '★ Effect costume')),
    h('div', { class: 'psec-body' },
      h('div', { class: 'row' }, h('input', { class: 'text-in', value: page.name, 'data-tip': 'The effect\'s name (in Effects → + → Custom)', onkeydown: (e: KeyboardEvent) => e.stopPropagation(), onchange: (e: Event) => { page.name = (e.target as HTMLInputElement).value || page.name; commit('Rename effect'); store.emit('pages'); } })),
      pv,
      h('div', { class: 'row' }, select(rec.preview || 'Star', Object.keys(SAMPLES).map(k => ({ v: k, l: 'Preview: ' + k })), v => { rec.preview = v; refresh(); }), segmented(pvBg, [{ v: 'checker', l: '▦' }, { v: 'light', l: '☀' }, { v: 'dark', l: '☾' }], v => { pvBg = v; refresh(); })),
      h('div', { class: 'row' }, tplBtn,
        h('button', { class: 'btn small', 'data-tip': back ? `Add this effect to what was selected on ${back.name}` : 'Add this effect to objects', onclick: () => applyToTargets(page) }, 'Use on selection'),
        back ? h('button', { class: 'btn small', onclick: () => goToPage(back.id) }, `← ${back.name}`) : null),
      h('div', { class: 'pref-sec' }, 'Artwork'),
      h('div', { class: 'row' }, select(rec.art, [{ v: 'stretch', l: 'Stretched over the object' }, { v: 'tile', l: 'Tiled' }, { v: 'centre', l: 'Centred, actual size' }], v => { rec.art = v as any; change('Artwork fit'); }),
        rec.art !== 'stretch' ? numInput(Math.round((rec.artScale ?? 1) * 100), (v, fin) => { rec.artScale = Math.max(5, v) / 100; change('Artwork scale', fin); }, { min: 5, max: 1000, unit: '%', width: '4rem', precision: 0 }) : null),
      h('div', { class: 'hint' }, 'Draw on this costume with any tool: the drawing is the “Artwork” input (textures, masks, light or displacement maps).'),
      h('div', { class: 'pref-sec' }, 'Steps'), steps, h('div', { class: 'row' }, addBtn),
      checkbox(!!rec.clip, 'Keep the result inside the object\'s shape', v => { rec.clip = v; change('Clip effect'); }),
      h('div', { class: 'pref-sec' }, 'Controls on objects'), controls));
}

export { promptDialog };
