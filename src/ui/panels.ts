import { retext } from '../textlayout';
import { h, numInput, select, slider, checkbox, iconBtn, popover, menu, segmented, closePopover, inlineRename } from './dom';
import { itemSig } from '../fastjson';
import { store } from '../store';
import { I } from './icons';
import { Item, PathItem, TextItem, ImageItem, BLENDS, FONTS, Paint, Layer, Effect, NONE, PatternPaint, Page } from '../model';
import { paintPicker, paintCss } from './colorpicker';
import { EFFECTS, effectDef, newEffect, PATTERNS, patternTile, customFx, fxDef, patternThumb } from '../effects';
import * as ops from '../ops';
import { whenIdle, cancelIdle } from '../idle';
import { perfOn, effectCostMs } from '../perfmodel';
import { LINKABLE, drivenKeys, hasLightColor, pageLights, newLight, resolveLinks } from '../lightsrc';
import { viewState } from '../render';
import { decompose, translate, scaleM, rotateM, mul, itemSub } from '../geom';
import { renderItems, effectPlaceBox } from '../render';
import { run, shortcutFor } from '../commands';
import { promptDialog } from './dialogs';
import { fontSelect } from './fonts';
import { patternEditor, addPatternLayer, patternLayersOf, currentPattern } from './patterns';
import { swapSymbol, editSymbol } from './symbols';
import { isPressed } from '../canvas';
import { WIDTH_PROFILES } from '../width';
import { MODIFIERS, modDef, newModifier, Modifier, parseProfile, profileStr, profileAt, bodyParts, BodyPart } from '../modifiers';
import { SPINE_PROFILES } from '../tools/spine';
import { trimBox, fmtUnit } from '../print';
import { LIGHT_PRESETS, presetEffects } from '../lightpresets';
import { builderSection } from './fxbuilder';
const profileName = (wp?: { t: number; w: number }[]) => { if (!wp || !wp.length) return 'Uniform'; const j = JSON.stringify(wp); return Object.keys(WIDTH_PROFILES).find(k => JSON.stringify(WIDTH_PROFILES[k]) === j) || 'Custom'; };
import { selectedPoint, setSelectedPoint, setNodeType } from '../tools/direct';

let suppress = 0;
/** Run a panel-originated live update without rebuilding the panel underneath the user. */
export function quiet(fn: () => void) { suppress++; try { fn(); } finally { suppress--; } }
const live = () => quiet(() => store.liveSel());
const commit = (label: string) => quiet(() => store.commit(label));

const section = (title: string, body: (HTMLElement | null | false)[], extra?: HTMLElement, open = true) => {
  const sec = h('section', { class: 'psec' + (open ? '' : ' closed') },
    h('div', { class: 'psec-head', onclick: (e: MouseEvent) => { if ((e.target as HTMLElement).closest('.psec-extra')) return; sec.classList.toggle('closed'); collapsed[title] = sec.classList.contains('closed'); } },
      h('span', { class: 'psec-caret', html: I.chevronDown }), h('span', { class: 'psec-title' }, title), extra ? h('span', { class: 'psec-extra' }, extra) : null),
    h('div', { class: 'psec-body' }, ...body.filter(Boolean) as HTMLElement[]));
  if (collapsed[title]) sec.classList.add('closed');
  return sec;
};
const collapsed: Record<string, boolean> = {};

export function paintButton(get: () => Paint, set: (p: Paint, final: boolean) => void, label: string, o: { allowNone?: boolean } = {}) {
  const sw = h('span', { class: 'paint-sw' });
  const b = h('button', { class: 'paint-btn', 'data-tip': label }, sw, h('span', { class: 'paint-caret', html: I.chevronDown }));
  const paint = () => (sw.style.background = paintCss(get()));
  paint();
  b.addEventListener('click', () => {
    popover(b, paintPicker(get(), (p, final) => { set(p, final); paint(); }, { title: label, ...o }), { cls: 'picker-pop' });
  });
  (b as any).refresh = paint;
  return b;
}

// ======================= Properties =======================
export const propsEl = h('div', { class: 'props' });
let queued = false;
export function renderProps() {
  if (queued) return; queued = true;
  requestAnimationFrame(() => { queued = false; buildProps(); });
}
function buildProps() {
  const sel = store.selected();
  const scroll = propsEl.scrollTop;
  propsEl.innerHTML = '';
  // on an effect costume, its builder comes first (whatever is selected: you draw its artwork here too)
  if (store.page.effect) propsEl.append(builderSection(commit, live, () => renderProps()));
  if (!sel.length) { propsEl.append(...pageProps()); propsEl.scrollTop = scroll; return; }
  const first = sel[0];
  const head = h('div', { class: 'props-head' },
    h('span', { class: 'props-kind' }, sel.length > 1 ? `${sel.length} objects` : kindLabel(first)),
    sel.length === 1 ? h('input', { class: 'props-name', value: first.name, onkeydown: (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }, onchange: (e: Event) => { first.name = (e.target as HTMLInputElement).value; commit('Rename'); renderLayers(); } }) : null);
  propsEl.append(head);
  if (store.tool === 'direct') { const ps = pointSection(); if (ps) propsEl.append(ps); }
  propsEl.append(transformSection());
  const shapeSec = shapeSection(sel); if (shapeSec) propsEl.append(shapeSec);
  if (sel.some(i => i.type === 'path' || i.type === 'text')) propsEl.append(appearanceSection(sel));
  else propsEl.append(layerLikeSection(sel));
  if (first.type === 'text' && sel.length === 1) propsEl.append(textSection(first));
  if (first.type === 'image' && sel.length === 1) propsEl.append(imageSection(first));
  if (first.type === 'symbol' && sel.length === 1) propsEl.append(section('Symbol', [
    h('div', { class: 'row' }, h('span', { class: 'field-label' }, 'Symbol'), select(first.page, store.doc.pages.filter(p => p.symbol).map(p => ({ v: p.id, l: p.name })), v => swapSymbol(v))),
    h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => editSymbol(first.id) }, 'Edit symbol'), h('button', { class: 'btn small', onclick: () => run('symbol.detach') }, 'Detach')),
    h('div', { class: 'hint' }, 'Editing the symbol updates every instance. Detach turns this one into an editable group.')]));
  if (sel.length === 1 && !first.clip) propsEl.append(patternLayersSection(first));
  if (sel.every(i => i.type === 'path')) propsEl.append(modifiersSection(sel as PathItem[]));
  propsEl.append(effectsSection(sel));
  propsEl.append(actionsSection(sel));
  propsEl.scrollTop = scroll;
}
const kindLabel = (i: Item) => i.type === 'path' ? (i.shape ? { rect: 'Rectangle', ellipse: 'Ellipse', polygon: 'Polygon', star: 'Star', arrow: 'Arrow', bubble: 'Speech bubble', heart: 'Heart' }[i.shape.k] : 'Path') : i.type === 'text' ? 'Text' : i.type === 'image' ? 'Bitmap' : i.type === 'symbol' ? 'Symbol' : 'Group';

function pointSection() {
  const p = selectedPoint(); if (!p) return null;
  return section('Point', [
    h('div', { class: 'grid2' },
      numInput(p.x, (v, f) => quiet(() => setSelectedPoint(v, selectedPoint()!.y, f)), { label: 'X', step: 0.1, precision: 2 }),
      numInput(p.y, (v, f) => quiet(() => setSelectedPoint(selectedPoint()!.x, v, f)), { label: 'Y', step: 0.1, precision: 2 })),
    h('div', { class: 'row' }, segmented(p.smooth ? 'smooth' : 'corner', [{ v: 'corner', l: 'Corner' }, { v: 'smooth', l: 'Smooth' }], v => setNodeType(v)),
      h('span', { class: 'hint' }, 'Arrows nudge about 1 screen px · Ctrl+arrows: finer · Shift: ×10')),
  ]);
}
function transformSection() {
  const b = store.selectionBounds() || { x: 0, y: 0, w: 0, h: 0 };
  const single = store.selection.length === 1 ? store.selected()[0] : null;
  const rot = single ? Math.round((decompose(store.worldMatrix(single.id)).rot * 180) / Math.PI * 10) / 10 : 0;
  let ratio = keepRatio;
  const apply = (W: number[], final: boolean, label: string) => {
    if (!final) { if (!liveT) liveT = new Map(ops.withClipRuns(store.selection).map(id => [id, JSON.stringify(store.get(id))])); else restoreLive(); }
    else if (liveT) restoreLive();
    ops.transformSelection(W as any);
    if (final) { liveT = null; commit(label); renderProps(); } else live();
  };
  const cur = () => store.selectionBounds() || b;
  const xIn = numInput(b.x, (v, f) => { const c = liveT ? b : cur(); apply(translate(v - c.x, 0), f, 'Move'); }, { label: 'X', width: '100%' });
  const yIn = numInput(b.y, (v, f) => { const c = liveT ? b : cur(); apply(translate(0, v - c.y), f, 'Move'); }, { label: 'Y', width: '100%' });
  const wIn = numInput(b.w, (v, f) => { const c = liveT ? b : cur(); const s = v / (c.w || 1); apply(scaleM(s, ratio ? s : 1, c.x, c.y), f, 'Resize'); }, { label: 'W', min: 0.1, width: '100%' });
  const hIn = numInput(b.h, (v, f) => { const c = liveT ? b : cur(); const s = v / (c.h || 1); apply(scaleM(ratio ? s : 1, s, c.x, c.y), f, 'Resize'); }, { label: 'H', min: 0.1, width: '100%' });
  const rIn = numInput(rot, (v, f) => { const c = liveT ? b : cur(); apply(rotateM(((v - rot) * Math.PI) / 180, c.x + c.w / 2, c.y + c.h / 2), f, 'Rotate'); }, { label: '∠', unit: '°', width: '100%' });
  const lockBtn = h('button', { class: 'mini-btn ratio' + (ratio ? ' on' : ''), 'data-tip': 'Keep proportions', html: ratio ? I.lock : I.unlock, onclick: () => { ratio = keepRatio = !keepRatio; lockBtn.classList.toggle('on', ratio); lockBtn.innerHTML = ratio ? I.lock : I.unlock; } });
  return section('Transform', [
    h('div', { class: 'grid-xy' }, xIn, yIn, wIn, hIn, rIn, h('div', { class: 'tr-btns' }, lockBtn,
      iconBtn(I.flipH, 'Flip horizontal', () => ops.flip('h'), { key: shortcutFor('obj.flipH'), cls: 'mini' }),
      iconBtn(I.flipV, 'Flip vertical', () => ops.flip('v'), { key: shortcutFor('obj.flipV'), cls: 'mini' }),
      iconBtn(I.rotate, 'Rotate 90°', () => ops.rotateSelection(90), { key: shortcutFor('obj.rotCW'), cls: 'mini' }))),
    h('div', { class: 'align-row' },
      ...(['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'] as const).map(k => iconBtn((I.align as any)[k], ({ left: 'Align left', hcenter: 'Align centre', right: 'Align right', top: 'Align top', vcenter: 'Align middle', bottom: 'Align bottom' })[k], () => ops.align(k), { key: shortcutFor('align.' + k), cls: 'mini' })),
      iconBtn(I.align.distH, 'Distribute horizontally', () => ops.distribute('h'), { cls: 'mini', disabled: store.selection.length < 3 }),
      iconBtn(I.align.distV, 'Distribute vertically', () => ops.distribute('v'), { cls: 'mini', disabled: store.selection.length < 3 })),
    store.selection.length === 1 ? h('div', { class: 'hint' }, 'A single object aligns to the page.') : null,
  ]);
}
let keepRatio = false;
let liveT: Map<string, string> | null = null;
function restoreLive() { if (!liveT) return; for (const [id, j] of liveT) { const f = store.find(id); if (f) f.parent[f.index] = JSON.parse(j); } }

function shapeSection(sel: Item[]) {
  const shapes = sel.filter(i => i.type === 'path' && i.shape) as PathItem[];
  if (!shapes.length || shapes.length !== sel.length) return null;
  const s = shapes[0].shape!;
  const set = (fn: (p: PathItem) => void, final: boolean, label: string) => { shapes.forEach(p => { if (p.shape && p.shape.k === s.k) fn(p); }); final ? commit(label) : live(); };
  const kids: HTMLElement[] = [];
  if (s.k === 'rect') {
    const maxR = Math.min(Math.abs(s.w), Math.abs(s.h)) / 2;
    let indiv = !s.r.every(v => v === s.r[0]);
    const all = numInput(s.r[0], (v, f) => set(p => { if (p.shape?.k === 'rect') p.shape.r = [v, v, v, v]; }, f, 'Corner radius'), { label: 'Radius', min: 0, max: maxR, unit: 'px' });
    const four = h('div', { class: 'grid4' }, ...[0, 1, 2, 3].map(i => numInput(s.r[i], (v, f) => set(p => { if (p.shape?.k === 'rect') p.shape.r[i] = v; }, f, 'Corner radius'), { min: 0, max: maxR, width: '100%' })));
    four.style.display = indiv ? '' : 'none';
    kids.push(h('div', { class: 'row' }, all, h('button', { class: 'mini-btn', 'data-tip': 'Individual corners', onclick: () => { indiv = !indiv; four.style.display = indiv ? '' : 'none'; } }, '⌗')), four);
    kids.push(slider(s.r[0], 0, Math.max(1, maxR), 0.5, (v, f) => set(p => { if (p.shape?.k === 'rect') p.shape.r = [v, v, v, v]; }, f, 'Corner radius')));
  }
  if (s.k === 'polygon' || s.k === 'star') {
    kids.push(numInput(s.n, (v, f) => set(p => { if (p.shape && (p.shape.k === 'polygon' || p.shape.k === 'star')) p.shape.n = Math.max(3, Math.round(v)); }, f, s.k === 'star' ? 'Star points' : 'Sides'), { label: s.k === 'star' ? 'Points' : 'Sides', min: 3, max: 100, precision: 0 }));
    kids.push(slider(s.n, 3, 24, 1, (v, f) => set(p => { if (p.shape && (p.shape.k === 'polygon' || p.shape.k === 'star')) p.shape.n = v; }, f, 'Sides')));
    if (s.k === 'star') kids.push(numInput((s.ir / s.r) * 100, (v, f) => set(p => { if (p.shape?.k === 'star') p.shape.ir = (p.shape.r * v) / 100; }, f, 'Inner radius'), { label: 'Inner', min: 1, max: 100, unit: '%' }),
      slider((s.ir / s.r) * 100, 1, 100, 1, (v, f) => set(p => { if (p.shape?.k === 'star') p.shape.ir = (p.shape.r * v) / 100; }, f, 'Inner radius')));
    kids.push(numInput(s.cr, (v, f) => set(p => { if (p.shape && (p.shape.k === 'polygon' || p.shape.k === 'star')) p.shape.cr = v; }, f, 'Round corners'), { label: 'Rounding', min: 0, max: 500, unit: 'px' }));
  }
  if (s.k === 'ellipse') {
    // pie / arc: start and end angles (0..360 = whole ellipse)
    const ang = (k: 'a0' | 'a1', v: number) => (p: PathItem) => { if (p.shape?.k !== 'ellipse') return; p.shape.a0 ??= 0; p.shape.a1 ??= 360; p.shape[k] = v; if (Math.abs((p.shape.a1 ?? 360) - (p.shape.a0 ?? 0)) >= 360) { delete p.shape.a0; delete p.shape.a1; } };
    kids.push(h('div', { class: 'grid2' },
      numInput(s.a0 ?? 0, (v, f) => set(ang('a0', v), f, 'Arc start'), { label: 'Start', min: -360, max: 360, unit: '°' }),
      numInput(s.a1 ?? 360, (v, f) => set(ang('a1', v), f, 'Arc end'), { label: 'End', min: -360, max: 720, unit: '°' })));
    if (s.a0 !== undefined) kids.push(segmented(s.arc || 'pie', [{ v: 'pie', l: 'Pie' }, { v: 'chord', l: 'Chord' }, { v: 'open', l: 'Arc' }], v => set(p => { if (p.shape?.k === 'ellipse') p.shape.arc = v as any; }, true, 'Arc type')));
  }
  if (s.k === 'arrow') {
    kids.push(numInput(s.sh * 100, (v, f) => set(p => { if (p.shape?.k === 'arrow') p.shape.sh = v / 100; }, f, 'Arrow shaft'), { label: 'Shaft', min: 5, max: 100, unit: '%' }));
    kids.push(numInput(s.hl * 100, (v, f) => set(p => { if (p.shape?.k === 'arrow') p.shape.hl = v / 100; }, f, 'Arrow head'), { label: 'Head', min: 5, max: 95, unit: '%' }));
  }
  if (s.k === 'bubble') kids.push(numInput(s.tx * 100, (v, f) => set(p => { if (p.shape?.k === 'bubble') p.shape.tx = v / 100; }, f, 'Bubble tail'), { label: 'Tail', min: 0, max: 100, unit: '%' }),
    slider(s.tx * 100, 0, 100, 1, (v, f) => set(p => { if (p.shape?.k === 'bubble') p.shape.tx = v / 100; }, f, 'Bubble tail')));
  kids.push(h('button', { class: 'btn small', onclick: () => ops.convertToPath() }, 'Convert to editable path'));
  return section('Shape', kids);
}

function appearanceSection(sel: Item[]) {
  const st = sel.filter(i => i.type === 'path' || i.type === 'text') as (PathItem | TextItem)[];
  const f = st[0];
  const setAll = (fn: (i: PathItem | TextItem) => void, final: boolean, label: string) => { st.forEach(fn); final ? commit(label) : live(); };
  const fillBtn = paintButton(() => f.fill, (p, fin) => { setAll(i => (i.fill = JSON.parse(JSON.stringify(p))), fin, 'Fill'); if (fin) { store.fill = p; store.emit('paint'); } }, 'Fill');
  const strokeBtn = paintButton(() => f.stroke, (p, fin) => { setAll(i => { i.stroke = JSON.parse(JSON.stringify(p)); if (p.t !== 'none' && !i.sw) i.sw = 2; }, fin, 'Outline'); if (fin) { store.stroke = p; store.emit('paint'); } }, 'Outline');
  const sw = numInput(f.sw, (v, fin) => setAll(i => (i.sw = v), fin, 'Outline width'), { min: 0, max: 400, step: 0.5, label: 'Width', unit: 'px' });
  const path = f.type === 'path' ? f : null;
  const strokeOpts = path ? h('div', { class: 'stroke-opts' },
    segmented(path.cap, [{ v: 'butt', l: 'Butt', tip: 'Flat cap' }, { v: 'round', l: 'Round', tip: 'Round cap' }, { v: 'square', l: 'Square', tip: 'Square cap' }], v => setAll(i => { if (i.type === 'path') i.cap = v; }, true, 'Line cap')),
    segmented(path.join, [{ v: 'miter', l: 'Miter' }, { v: 'round', l: 'Round' }, { v: 'bevel', l: 'Bevel' }], v => setAll(i => { if (i.type === 'path') i.join = v; }, true, 'Line join')),
    h('div', { class: 'row' }, h('span', { class: 'field-label' }, 'Width profile'),
      select(profileName(path.wp), [...Object.keys(WIDTH_PROFILES), ...(profileName(path.wp) === 'Custom' ? ['Custom'] : [])].map(k => ({ v: k, l: k })), v => setAll(i => { if (i.type === 'path') { const wp = WIDTH_PROFILES[v]; if (wp && wp.length) i.wp = JSON.parse(JSON.stringify(wp)); else if (v === 'Uniform') delete i.wp; } }, true, 'Width profile')),
      h('button', { class: 'mini-btn', 'data-tip': 'Flip profile direction', onclick: () => setAll(i => { if (i.type === 'path' && i.wp) i.wp = i.wp.map(q => ({ t: 1 - q.t, w: q.w })).sort((a, b) => a.t - b.t); }, true, 'Flip width profile') }, '⇄')),
    h('div', { class: 'row' }, h('span', { class: 'field-label' }, 'Dash'),
      select(path.dash.length ? path.dash.join(' ') : '', [{ v: '', l: 'Solid' }, { v: '4 4', l: '— — —' }, { v: '1 6', l: '· · · ·' }, { v: '12 6', l: '—— ——' }, { v: '12 4 2 4', l: '—·—·' }, { v: '0.1 8', l: 'Dots (round cap)' }], v => setAll(i => { if (i.type === 'path') { i.dash = v ? v.split(' ').map(Number) : []; if (v === '0.1 8') i.cap = 'round'; } }, true, 'Dash')))) : null;
  const op = Math.round(f.opacity * 100);
  // the rarely changed outline/fill details fold away (their header says what's set that isn't the default)
  const details = path ? (() => {
    const notes: string[] = [];
    if (path.dash.length) notes.push('Dashed');
    if (path.wp && profileName(path.wp) !== 'Uniform') notes.push(profileName(path.wp));
    if (path.cap !== 'round') notes.push(path.cap === 'butt' ? 'Flat ends' : 'Square ends');
    if (path.join !== 'round') notes.push(path.join === 'miter' ? 'Sharp corners' : 'Bevelled');
    if (path.rule === 'evenodd') notes.push('Even-odd');
    const box = h('div', { class: 'more-box' + (collapsed['outlineMore'] === false ? '' : ' closed') },
      h('button', { class: 'more-head', onclick: () => { box.classList.toggle('closed'); collapsed['outlineMore'] = box.classList.contains('closed'); } },
        h('span', { class: 'psec-caret', html: I.chevronDown }), h('span', null, 'Outline & fill details'), h('span', { class: 'more-note' }, notes.join(' · '))),
      h('div', { class: 'more-body' }, strokeOpts,
        h('div', { class: 'row' }, h('span', { class: 'field-label' }, 'Fill rule'), segmented(path.rule, [{ v: 'nonzero', l: 'Non-zero' }, { v: 'evenodd', l: 'Even-odd' }], v => setAll(i => { if (i.type === 'path') i.rule = v; }, true, 'Fill rule')))));
    return box;
  })() : null;
  return section('Appearance', [
    h('div', { class: 'paint-row' }, h('div', { class: 'paint-col' }, h('span', { class: 'field-label' }, 'Fill'), fillBtn), h('div', { class: 'paint-col' }, h('span', { class: 'field-label' }, 'Outline'), strokeBtn), sw),
    h('div', { class: 'row' }, numInput(op, (v, fin) => setAll(i => (i.opacity = v / 100), fin, 'Opacity'), { label: 'Opacity', min: 0, max: 100, unit: '%' }),
      slider(op, 0, 100, 1, (v, fin) => setAll(i => (i.opacity = v / 100), fin, 'Opacity'))),
    blendRow(sel),
    details,
  ]);
}
function blendRow(sel: Item[]) {
  return h('div', { class: 'row' },
    h('span', { class: 'field-label' }, 'Blend'),
    select(sel[0].blend, BLENDS.map(b => ({ v: b, l: b.replace('-', ' ').replace(/^\w/, c => c.toUpperCase()) })), v => { sel.forEach(i => (i.blend = v)); commit('Blend mode'); }),
    checkbox(!!sel[0].clip, 'Clip to below', v => { sel.forEach(i => (i.clip = v)); commit(v ? 'Clip to below' : 'Release clip'); renderLayers(); }));
}
function layerLikeSection(sel: Item[]) {
  const op = Math.round(sel[0].opacity * 100);
  return section('Appearance', [
    h('div', { class: 'row' }, numInput(op, (v, fin) => { sel.forEach(i => (i.opacity = v / 100)); fin ? commit('Opacity') : live(); }, { label: 'Opacity', min: 0, max: 100, unit: '%' }),
      slider(op, 0, 100, 1, (v, fin) => { sel.forEach(i => (i.opacity = v / 100)); fin ? commit('Opacity') : live(); })),
    blendRow(sel),
    sel[0].type === 'group' ? h('div', { class: 'row' },
      paintButton(() => ({ t: 'solid', c: '#9966ffff' }), (p, fin) => { if (fin) { const visit = (i: Item) => { if (i.type === 'group') i.children.forEach(visit); else if (i.type !== 'image' && i.type !== 'symbol') { if (i.fill.t !== 'none') i.fill = p; } }; sel.forEach(visit); commit('Recolor group'); } }, 'Recolour all fills'),
      h('span', { class: 'hint' }, 'Recolour every fill in the group')) : null,
    sel[0].type === 'group' ? h('div', { class: 'row' },
      h('button', { class: 'mini-btn', 'data-tip': 'Union every shape in the group into one shape (Ctrl+Alt+U)', onclick: () => ops.mergeShapes() }, 'Merge into one shape'),
      h('span', { class: 'hint' }, 'One outline, combined effects')) : null,
    sel.length === 1 && sel[0].type === 'group' && sel[0].morph ? h('div', { class: 'row' },
      numInput(sel[0].morph.steps, (v, fin) => { if (fin) ops.reblend(sel[0].id, v); }, { label: 'Blend steps', min: 1, max: 100 }),
      numInput(Math.round((sel[0].morph.ease || 0) * 100), (v, fin) => { if (fin && sel[0].type === 'group' && sel[0].morph) ops.reblend(sel[0].id, sel[0].morph.steps, { ease: Math.max(-100, Math.min(100, v)) / 100 }); }, { label: 'Ease', min: -100, max: 100, unit: '%', precision: 0 }),
      sel[0].morph.spine ? h('button', { class: 'btn small', 'data-tip': 'Back to a straight blend', onclick: () => { if (sel[0].type === 'group' && sel[0].morph) ops.reblend(sel[0].id, sel[0].morph.steps, { spine: null }); } }, 'Release path') : null) : null,
  ]);
}
function textSection(t: TextItem) {
  const set = (fn: (t: TextItem) => void, final: boolean, label: string) => { fn(t); final ? commit(label) : live(); };
  // text styles: a text's look saved under a name (kept in the drawing), applied to any selected text
  const doc = store.doc as any; doc.textStyles ??= [];
  const styles = doc.textStyles as { id: string; name: string; s: Record<string, unknown> }[];
  const KEYS = ['font', 'size', 'weight', 'italic', 'ls', 'lh', 'align', 'fill', 'stroke', 'sw', 'fx', 'opacity', 'blend'] as const;
  const texts = () => store.selected().filter(i => i.type === 'text') as TextItem[];
  const styleRow = h('div', { class: 'row' },
    select('', [{ v: '', l: styles.length ? 'Apply a text style…' : 'No text styles yet' }, ...styles.map(st => ({ v: st.id, l: st.name }))], v => {
      const st = styles.find(x => x.id === v); if (!st) return;
      texts().forEach(x => { for (const k of KEYS) if (st.s[k] !== undefined) (x as any)[k] = JSON.parse(JSON.stringify(st.s[k])); });
      commit('Text style'); renderProps();
    }),
    h('button', { class: 'mini-btn', 'data-tip': 'Save this text\'s look (font, size, colours, outline, effects…) as a style', onclick: () => promptDialog('Text style name', `Style ${styles.length + 1}`, name => { const st: Record<string, unknown> = {}; for (const k of KEYS) st[k] = JSON.parse(JSON.stringify((t as any)[k] ?? null)); styles.push({ id: 'ts' + Date.now().toString(36), name: name || 'Style', s: st }); commit('Save text style'); renderProps(); }) }, '+ Style'),
    styles.length ? h('button', { class: 'mini-btn', 'data-tip': 'Delete a text style', html: I.trash, onclick: (e: MouseEvent) => menu(e.currentTarget as HTMLElement, styles.map(st => ({ label: st.name, run: () => { doc.textStyles = styles.filter(x => x !== st); commit('Delete text style'); renderProps(); } }))) }) : null);
  return section('Text', [
    styleRow,
    h('textarea', { class: 'text-area', rows: 2, onkeydown: (e: KeyboardEvent) => e.stopPropagation(), oninput: (e: Event) => set(x => retext(x, (e.target as HTMLTextAreaElement).value), false, 'Text'), onchange: () => commit('Edit text') }, t.text),
    h('div', { class: 'row' }, fontSelect(t.font, v => { set(x => (x.font = v), true, 'Font'); store.opts.textFont = v; }),
      numInput(t.size, (v, f) => set(x => (x.size = v), f, 'Font size'), { min: 1, max: 1000, unit: 'px', width: '3.5rem' })),
    h('div', { class: 'row' },
      select(String(t.weight), [300, 400, 500, 600, 700, 800, 900].map(w => ({ v: String(w), l: ({ 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semibold', 700: 'Bold', 800: 'Extra bold', 900: 'Black' } as any)[w] })), v => set(x => (x.weight = +v), true, 'Font weight')),
      h('button', { class: 'mini-btn' + (t.italic ? ' on' : ''), style: { fontStyle: 'italic' }, onclick: () => set(x => (x.italic = !x.italic), true, 'Italic') }, 'I'),
      segmented(t.justify ? 'justify' : t.align, [{ v: 'start', l: '⯇', tip: 'Align left' }, { v: 'middle', l: '≡', tip: 'Centre' }, { v: 'end', l: '⯈', tip: 'Align right' }, { v: 'justify', l: '☰', tip: 'Justify (text boxes: lines fill the box width)' }],
        v => { set(x => { if (v === 'justify') { x.justify = true; x.align = 'start'; if (!x.bw) ops.toast('Justify works on text boxes: give it a Box width (or drag with the Text tool)'); } else { delete x.justify; x.align = v as TextItem['align']; } }, true, 'Text align'); renderProps(); })),
    h('div', { class: 'row' },
      select(t.tcase || '', [{ v: '', l: 'Case as typed' }, { v: 'upper', l: 'UPPERCASE' }, { v: 'lower', l: 'lowercase' }, { v: 'title', l: 'Title Case' }], v => set(x => { if (v) x.tcase = v as TextItem['tcase']; else delete x.tcase; }, true, 'Letter case')),
      select(t.warp?.k || '', [{ v: '', l: 'No warp' }, { v: 'arc', l: 'Arc' }, { v: 'wave', l: 'Wave' }, { v: 'circle', l: 'Circle' }], v => { set(x => { if (v) x.warp = { k: v as 'arc', bend: x.warp?.bend || 50 }; else delete x.warp; }, true, 'Warp text'); renderProps(); })),
    t.warp ? h('div', { class: 'row', 'data-tip': 'How far the text bends (negative: the other way)' }, h('span', { class: 'mlabel' }, 'Bend'),
      slider(t.warp.bend, -100, 100, 1, (v, f) => set(x => { if (x.warp) x.warp.bend = v; }, !!f, 'Warp bend'))) : null,
    h('div', { class: 'grid2' },
      numInput(t.ls, (v, f) => set(x => (x.ls = v), f, 'Letter spacing'), { label: 'Spacing', step: 0.5, unit: 'px' }),
      numInput(t.lh, (v, f) => set(x => (x.lh = v), f, 'Line height'), { label: 'Line', step: 0.05, min: 0.5, max: 4, precision: 2 })),
    h('div', { class: 'row', 'data-tip': 'Lines wrap to fit this width (0: no wrapping). Drag with the Text tool to make a text box' },
      numInput(t.bw || 0, (v, f) => set(x => { if (v > 0) x.bw = v; else delete x.bw; }, f, 'Text box width'), { label: 'Box width', min: 0, max: 10000, unit: 'px' })),
  ]);
}
function imageSection(im: ImageItem) {
  return section('Bitmap', [
    checkbox(!!im.pixelated, 'Pixel art (no smoothing)', v => { im.pixelated = v; commit('Pixelated'); }),
    h('div', { class: 'hint' }, 'Bitmaps support opacity, blend modes, clipping and all effects.'),
  ]);
}

// ---------- pattern layers ----------
function patternLayersSection(base: Item) {
  const layers = patternLayersOf(base.id) as PathItem[];
  // + opens a chooser: your own patterns first (with the costume each is drawn on), then the built-in ones
  const add = h('button', { class: 'mini-btn add', 'data-tip': 'Add a pattern layer', html: I.plus, onclick: (e: MouseEvent) => {
    e.stopPropagation();
    const cur = currentPattern(), col = (cur.c || '#000000').slice(0, 7);
    const pick = (id: string) => {
      closePopover();
      const cp = id.startsWith('custom:') ? (store.doc.patterns || []).find(x => x.id === id.slice(7)) : null;
      const page = cp?.page ? store.doc.pages.find(pg => pg.id === cp.page) : null;
      addPatternLayer({ ...cur, id, ...(cp ? { s: Math.max(32, Math.min(page?.w || 64, 128)) } : {}) });
      store.select([base.id]);
    };
    const tile = (id: string, label: string) => {
      const b = h('button', { class: 'pat-tile', 'data-tip': label, onclick: () => pick(id) });
      b.style.backgroundImage = `url("${patternThumb(id, col)}")`;
      return b;
    };
    const mine = store.doc.patterns || [];
    const nameOf = (cp: { name: string; page?: string }) => (cp.page && store.doc.pages.find(pg => pg.id === cp.page)?.name) || cp.name;
    const box = h('div', { class: 'pat-chooser' },
      h('div', { class: 'pc-head' }, 'Your patterns'),
      mine.length ? h('div', { class: 'pat-lib' }, ...mine.map(cp => tile('custom:' + cp.id, nameOf(cp))))
        : h('div', { class: 'hint' }, 'None yet. Draw one with the button below, then pick it here.'),
      h('div', { class: 'pc-head' }, 'Built in'),
      h('div', { class: 'pat-lib' }, ...PATTERNS.map(k => tile(k, k[0].toUpperCase() + k.slice(1)))),
      h('div', { class: 'row' },
        h('button', { class: 'mini-btn', onclick: () => { closePopover(); run('pattern.newPage'); } }, 'Draw a new pattern'),
        store.selection.length ? h('button', { class: 'mini-btn', onclick: () => { closePopover(); run('pattern.fromSelection'); } }, 'From selection') : null));
    popover(add, box, { cls: 'picker-pop' });
  } });
  const list = h('div', { class: 'pl-list' });
  if (!layers.length) list.append(h('div', { class: 'fx-empty' }, 'Stack patterns on this object. Each layer is clipped to it and can be moved, rotated, erased or painted with the Pattern Brush.'));
  [...layers].reverse().forEach(l => {
    const pp = l.fill as PatternPaint;
    const chip = h('button', { class: 'paint-btn pl-chip', 'data-tip': 'Change pattern, scale, angle, colour' }, h('span', { class: 'paint-sw' }));
    (chip.firstChild as HTMLElement).style.background = paintCss(pp);
    chip.addEventListener('click', () => popover(chip, paintPicker(l.fill, (np, fin) => { l.fill = np; (chip.firstChild as HTMLElement).style.background = paintCss(np); fin ? commit('Pattern layer') : live(); }, { title: 'Pattern layer', allowGradient: true }), { cls: 'picker-pop' }));
    const f = store.find(l.id)!;
    const move = (d: number) => { const i = f.parent.indexOf(l), j = i + d; if (j <= f.parent.indexOf(base) || j >= f.parent.length || !f.parent[j].clip) return; [f.parent[i], f.parent[j]] = [f.parent[j], f.parent[i]]; commit('Reorder pattern layers'); renderProps(); };
    const op = slider(Math.round(l.opacity * 100), 0, 100, 1, (v, fin) => { l.opacity = v / 100; fin ? commit('Pattern layer opacity') : live(); }, 'pl-op');
    list.append(h('div', { class: 'pl-row' + (l.visible ? '' : ' off') },
      chip,
      h('div', { class: 'pl-mid' },
        h('span', { class: 'pl-name', ondblclick: () => promptDialog('Rename', l.name, v => { l.name = v || l.name; commit('Rename'); renderProps(); renderLayers(); }) }, l.name),
        h('div', { class: 'row' }, op, select(l.blend, BLENDS.map(b => ({ v: b, l: b.replace('-', ' ').replace(/^\w/, c => c.toUpperCase()) })), v => { l.blend = v; commit('Pattern layer blend'); }))),
      h('div', { class: 'pl-btns' },
        h('button', { class: 'mini-btn', 'data-tip': 'Move up', onclick: () => move(1) }, '↑'),
        h('button', { class: 'mini-btn', 'data-tip': 'Move down', onclick: () => move(-1) }, '↓'),
        h('button', { class: 'mini-btn', 'data-tip': 'Select it (move, rotate, erase parts)', onclick: () => store.select([l.id]) }, '◎'),
        h('button', { class: 'mini-btn', 'data-tip': l.visible ? 'Hide' : 'Show', html: l.visible ? I.eye : I.eyeOff, onclick: () => { l.visible = !l.visible; commit('Pattern layer visibility'); renderProps(); } }),
        h('button', { class: 'mini-btn', 'data-tip': 'Remove', html: I.close, onclick: () => { store.remove(l.id); commit('Remove pattern layer'); renderProps(); } }))));
  });
  return section(`Pattern layers${layers.length ? ` (${layers.length})` : ''}`, [list], add);
}

// ---------- effects ----------
const fxOpen = new Set<string>();
/** Live shape modifiers (modifiers.ts): non-destructive outline changes, applied in order. */
const modOpen = new Set<string>();
/**
 * Width-profile editor for a Spine Body: the body's outline drawn flat (start on the left, end on the right).
 * Drag the points; double-click to add one, Alt+click to remove. With "Shape each side separately" the lower
 * half is its own profile (asymmetric shapes: a head with a jaw, a curved blade).
 */
function profileEditor(m: Modifier, each: (fn: (x: Modifier) => void) => void) {
  const W = 232, H = 92, mid = H / 2, pad = 8;
  let L = parseProfile(String(m.p.prof || '')), R = m.p.prof2 ? parseProfile(String(m.p.prof2)) : null;
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('class', 'prof-svg');
  const scale = () => Math.max(1, ...L.map(q => q.w), ...(R || []).map(q => q.w)) * 1.08;
  const X = (t: number) => pad + t * (W - 2 * pad), Y = (w: number, side: number) => mid - side * (w / scale()) * (mid - 6);
  const draw = () => {
    const curve = (pf: { t: number; w: number }[], side: number) => { let d = ''; for (let i = 0; i <= 60; i++) { const t = i / 60; d += `${i ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(profileAt(pf, t), side).toFixed(1)}`; } return d; };
    const top = curve(L, 1), bot = curve(R || L, -1);
    const fillD = top + bot.replace(/^M/, 'L').split('L').filter(Boolean).reverse().map(q => 'L' + q).join('') + 'Z';
    const dots = (pf: { t: number; w: number }[], side: number) => pf.map((q, i) => `<circle data-s="${side}" data-i="${i}" cx="${X(q.t)}" cy="${Y(q.w, side)}" r="4.2" class="prof-pt"/>`).join('');
    svg.innerHTML = `<line x1="${pad}" y1="${mid}" x2="${W - pad}" y2="${mid}" class="prof-axis"/><path d="${fillD}" class="prof-fill"/>` + dots(L, 1) + (R ? dots(R, -1) : '');
  };
  const save = (fin: boolean) => { each(x => { x.p.prof = profileStr(L); if (R) x.p.prof2 = profileStr(R); else delete x.p.prof2; }); fin ? commit('Body shape') : live(); };
  const local = (e: PointerEvent) => { const r = svg.getBoundingClientRect(); return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H }; };
  const toTW = (q: { x: number; y: number }, side: number) => ({ t: Math.max(0, Math.min(1, (q.x - pad) / (W - 2 * pad))), w: Math.max(0, ((mid - q.y) * side / (mid - 6)) * scale()) });
  svg.addEventListener('pointerdown', e => {
    const tg = e.target as Element, q = local(e);
    if (tg.classList.contains('prof-pt')) {
      const side = +tg.getAttribute('data-s')!, i = +tg.getAttribute('data-i')!, pf = side > 0 ? L : R!;
      if (e.altKey) { if (pf.length > 2) { pf.splice(i, 1); draw(); save(true); } return; }
      e.preventDefault(); svg.setPointerCapture(e.pointerId);
      const sc = scale(), endPt = i === 0 || i === pf.length - 1;
      const mv = (ev: PointerEvent) => { const p = toTW(local(ev), side); const pt = pf[i]; pt.w = Math.max(0, ((mid - local(ev).y) * side / (mid - 6)) * sc);
        if (!endPt) pt.t = Math.max(pf[i - 1].t + 0.01, Math.min(pf[i + 1].t - 0.01, p.t)); draw(); save(false); };
      const up = () => { svg.removeEventListener('pointermove', mv); svg.removeEventListener('pointerup', up); save(true); };
      svg.addEventListener('pointermove', mv); svg.addEventListener('pointerup', up);
      return;
    }
    void q;
  });
  // right-click a point: how the width curves from it to the next one
  svg.addEventListener('contextmenu', e => {
    const tg = e.target as Element; if (!tg.classList.contains('prof-pt')) return;
    e.preventDefault(); e.stopPropagation();
    const side = +tg.getAttribute('data-s')!, i = +tg.getAttribute('data-i')!, pf = side > 0 ? L : R!, q = pf[i] as { t: number; w: number; e?: string }, last = i === pf.length - 1;
    const c = (v: string, l: string) => ({ label: l, checked: (q.e || 's') === v, disabled: last, run: () => { if (v === 's') delete q.e; else q.e = v; draw(); save(true); } });
    menu({ x: e.clientX, y: e.clientY }, [{ label: 'Curve to the next point', disabled: true }, c('s', 'Smooth'), c('l', 'Straight'), c('r', 'Round (bulging out)'), c('h', 'Hollow (curving in)'), { sep: true },
      { label: 'Pinch to a point', run: () => { q.w = 0; draw(); save(true); } }, { label: 'Remove point', disabled: pf.length <= 2, run: () => { pf.splice(i, 1); draw(); save(true); } }]);
  });
  svg.addEventListener('dblclick', e => {
    const q = local(e as unknown as PointerEvent), side = q.y <= mid || !R ? 1 : -1, pf = side > 0 ? L : R!, p = toTW(q, side);
    pf.push({ t: p.t, w: profileAt(pf, p.t) }); pf.sort((a, b) => a.t - b.t); draw(); save(true);
  });
  draw();
  const presets = select('', [{ v: '', l: 'Preset…' }, ...Object.keys(SPINE_PROFILES).map(k => ({ v: k, l: k }))], v => { if (!v) return; L = parseProfile(SPINE_PROFILES[v]); if (R) R = parseProfile(SPINE_PROFILES[v]); draw(); save(true); });
  const sides = checkbox(!!R, 'Shape each side separately', v => { R = v ? L.map(q => ({ ...q })) : null; draw(); save(true); });
  const nb = bodyParts(m.p).filter(o => o && o.prof !== undefined).length;
  const kids: HTMLElement[] = [h('div', { class: 'field-label' }, 'Width along the spine (double-click: add point · Alt+click: remove · right-click: curve type)'), svg as unknown as HTMLElement, h('div', { class: 'row' }, presets, sides)];
  if (nb) kids.push(h('div', { class: 'row' }, h('span', { class: 'fx-empty' }, `${nb} branch${nb > 1 ? 'es have' : ' has'} its own shape`), h('button', { class: 'mini-btn', onclick: () => { each(x => { const parts = bodyParts(x.p).map(o => { const { prof, prof2, ...rest } = o || {}; void prof; void prof2; return rest; }); x.p.subs = JSON.stringify(parts); }); commit('Branches follow the trunk'); renderProps(); } }, 'Use trunk shape')));
  return h('div', { class: 'prof-ed' }, ...kids);
}
const partSel = new Map<string, number>();
/**
 * Settings of one part (centreline) of a Spine Body: how much it rounds into the parts it meets, its own colour
 * fading in from where it joins, and a soft fold where it comes out of the parts drawn before it.
 */
function partEditor(m: Modifier, each: (fn: (x: Modifier) => void) => void, count: number) {
  if (count < 2) return null;
  const k = Math.min(count - 1, partSel.get(m.id) ?? 1);
  const get = () => (bodyParts(m.p)[k] || {}) as BodyPart;
  const set = (fn: (o: BodyPart) => void, fin: boolean, label = 'Body part') => {
    each(x => { const parts = bodyParts(x.p); while (parts.length <= k) parts.push({}); const o = { ...(parts[k] || {}) }; fn(o); parts[k] = o; x.p.subs = JSON.stringify(parts); });
    fin ? commit(label) : live();
  };
  const o = get();
  const pick = select(String(k), Array.from({ length: count }, (_, i) => ({ v: String(i), l: i === 0 ? 'Part 1 (trunk)' : `Part ${i + 1}` })), v => { partSel.set(m.id, +v); renderProps(); });
  const inherits = o.blend === undefined;
  const bl = numInput(inherits ? +m.p.blend || 0 : +o.blend!, (nv, fin) => set(q => (q.blend = Math.max(0, nv)), fin, 'Part blend'), { label: 'Blend where it meets', min: 0, max: 120, step: 0.5, unit: 'px' });
  const blReset = h('button', { class: 'mini-btn', 'data-tip': "Use the body's Blend", disabled: inherits ? true : undefined, onclick: () => { set(q => { delete q.blend; }, true, 'Part blend'); renderProps(); } }, inherits ? "body's" : 'reset');
  const crisp = h('button', { class: 'mini-btn', 'data-tip': 'Keep this part crisp: thin points (claws, horns) never round off', onclick: () => { set(q => (q.blend = 0), true, 'Part blend'); renderProps(); } }, 'Crisp');
  const own = checkbox(!!o.color, 'Own colour', v => { set(q => { if (v) { q.color = q.color || '#2a2134ff'; q.mix ??= 1; q.fade ??= 0.25; } else delete q.color; }, true, 'Part colour'); renderProps(); });
  const kids: (HTMLElement | null)[] = [h('div', { class: 'row fx-sel' }, h('span', { class: 'field-label' }, 'Part'), pick), h('div', { class: 'row' }, bl, blReset, crisp), h('div', { class: 'row' }, own)];
  if (o.color) {
    kids.push(h('div', { class: 'row' }, h('span', { class: 'field-label' }, 'Colour'), paintButton(() => ({ t: 'solid', c: String(get().color || '#2a2134ff') }), (pp, fin) => { if (pp.t === 'solid') set(q => (q.color = pp.c), fin, 'Part colour'); }, 'Part colour', { allowNone: false })));
    kids.push(numInput(Math.round((o.fade ?? 0.25) * 100), (nv, fin) => set(q => (q.fade = Math.max(1, Math.min(100, nv)) / 100), fin, 'Part colour'), { label: 'Fades in from the join over', min: 1, max: 100, unit: '%', precision: 0 }));
    kids.push(numInput(Math.round((o.mix ?? 1) * 100), (nv, fin) => set(q => (q.mix = Math.max(0, Math.min(100, nv)) / 100), fin, 'Part colour'), { label: 'Strength', min: 0, max: 100, unit: '%', precision: 0 }));
  }
  if (k > 0) kids.push(numInput(Math.round((o.fold || 0) * 100), (nv, fin) => set(q => { const f = Math.max(0, Math.min(100, nv)) / 100; if (f) q.fold = f; else delete q.fold; }, fin, 'Part fold'), { label: 'Fold where it comes out', min: 0, max: 100, unit: '%', precision: 0 }));
  return h('div', { class: 'prof-ed part-ed' }, h('div', { class: 'field-label' }, 'Each part'), ...kids.filter(Boolean) as HTMLElement[]);
}
function modifiersSection(sel: PathItem[]) {
  const it = sel[0];
  const mods = (it.mods || []) as Modifier[];
  const addBtn = h('button', { class: 'mini-btn add', 'data-tip': 'Add a shape modifier', html: I.plus });
  addBtn.addEventListener('click', e => {
    e.stopPropagation();
    menu(addBtn, MODIFIERS.map(d => ({ label: d.label, run: () => { const nm = newModifier(d.type); modOpen.add(nm.id); sel.forEach(i => { i.mods = [...(i.mods || []), { ...nm, p: { ...nm.p } }]; }); commit('Add ' + d.label); renderProps(); } })));
  });
  const list = h('div', { class: 'fx-list' });
  mods.forEach((m, idx) => {
    const def = modDef(m.type);
    const each = (fn: (x: Modifier) => void) => sel.forEach(i => { const x = (i.mods || [])[idx] as Modifier | undefined; if (x && x.type === m.type) fn(x); });
    const body = h('div', { class: 'fx-body' });
    def.params.forEach(pd => {
      if (pd.kind === 'profile') { body.append(profileEditor(m, each)); return; }
      if (pd.kind === 'select') body.append(h('div', { class: 'row fx-sel' }, h('span', { class: 'field-label' }, pd.label), select(String(m.p[pd.key]), (pd.options || []).map(o => ({ v: o, l: o[0].toUpperCase() + o.slice(1) })), v => { each(x => (x.p[pd.key] = v)); commit(def.label); })));
      else {
        const v = +m.p[pd.key];
        const n = numInput(v, (nv, fin) => { each(x => (x.p[pd.key] = nv)); sl.value = String(nv); fin ? commit(def.label) : live(); }, { label: pd.label, min: pd.min, max: pd.max, step: pd.step });
        const sl = slider(v, pd.min!, pd.max!, pd.step || 1, (nv, fin) => { each(x => (x.p[pd.key] = nv)); (n as any).set(nv); fin ? commit(def.label) : live(); });
        body.append(h('div', { class: 'fx-param' }, n, sl));
      }
    });
    if (m.type === 'body') { const pe = partEditor(m, each, itemSub(it).filter(q => !q.closed && q.pts.length > 1).length); if (pe) body.append(pe); }
    body.style.display = modOpen.has(m.id) ? '' : 'none';
    list.append(h('div', { class: 'fx-item' + (m.on ? '' : ' off') },
      h('div', { class: 'fx-head' },
        h('button', { class: 'fx-caret' + (modOpen.has(m.id) ? ' open' : ''), html: I.chevronRight, onclick: (e: MouseEvent) => { if (modOpen.has(m.id)) modOpen.delete(m.id); else modOpen.add(m.id); body.style.display = modOpen.has(m.id) ? '' : 'none'; (e.currentTarget as HTMLElement).classList.toggle('open'); } }),
        h('input', { type: 'checkbox', checked: m.on, onchange: (e: Event) => { each(x => (x.on = (e.target as HTMLInputElement).checked)); commit('Toggle modifier'); renderProps(); } }),
        h('span', { class: 'fx-name' }, def.label),
        h('button', { class: 'mini-btn', 'data-tip': 'Move up', disabled: idx === 0 ? true : undefined, onclick: () => { sel.forEach(i => { const l = i.mods || []; if (idx > 0) [l[idx - 1], l[idx]] = [l[idx], l[idx - 1]]; }); commit('Reorder modifiers'); renderProps(); } }, '↑'),
        h('button', { class: 'mini-btn', 'data-tip': 'Move down', onclick: () => { sel.forEach(i => { const l = i.mods || []; if (idx < l.length - 1) [l[idx + 1], l[idx]] = [l[idx], l[idx + 1]]; }); commit('Reorder modifiers'); renderProps(); } }, '↓'),
        h('button', { class: 'mini-btn', 'data-tip': 'Remove', html: I.close, onclick: () => { sel.forEach(i => { i.mods = (i.mods || []).filter((_, j) => j !== idx); if (!i.mods.length) delete i.mods; }); commit('Remove modifier'); renderProps(); } })),
      body));
  });
  if (mods.length) list.append(h('div', { class: 'row' }, h('button', { class: 'btn small', 'data-tip': 'Make the modified outline the path\'s own points (the modifiers are removed)', onclick: () => run('path.applyMods') }, 'Apply to points')));
  return section(`Shape modifiers${mods.length ? ` (${mods.length})` : ''}`, [list], addBtn, mods.length > 0);
}
function effectsSection(sel: Item[]) {
  const it = sel[0];
  const addBtn = h('button', { class: 'mini-btn add', 'data-tip': 'Add effect', html: I.plus });
  addBtn.addEventListener('click', e => {
    e.stopPropagation();
    const groups = [...new Set(EFFECTS.map(x => x.group))];
    const add = (ne: Effect, label: string) => { fxOpen.add(ne.id); sel.forEach(i => i.fx.push({ ...ne, p: { ...ne.p }, id: i === it ? ne.id : ne.id + i.id.slice(-3) })); commit('Add ' + label); renderProps(); };
    const custom = customFx.list();
    menu(addBtn, [...groups.map(g => ({ label: g, sub: EFFECTS.filter(x => x.group === g).map(x => ({ label: x.label, run: () => add(newEffect(x.type), x.label) })) })),
      { label: 'Light presets', sub: LIGHT_PRESETS.map(pr => ({ label: pr.name, run: () => { presetEffects(pr.id).forEach(ne => sel.forEach(i => i.fx.push({ ...ne, p: { ...ne.p }, id: i === it ? ne.id : ne.id + i.id.slice(-3) }))); commit(pr.name); renderProps(); } })) },
      { label: 'Custom (effect costumes)', sub: [...custom.map(c => ({ label: c.name, run: () => add(customFx.make(c.id), c.name) })), ...(custom.length ? [{ label: '', sep: true } as any] : []), { label: 'New effect costume…', run: () => run('fx.newCostume') }] }]);
  });
  // saved effect styles: the whole stack under a name, for reuse on other objects (kept in the drawing)
  const stylesBtn = h('button', { class: 'mini-btn', 'data-tip': 'Effect styles: save this stack, or apply a saved one', html: I.fx });
  stylesBtn.addEventListener('click', e => {
    e.stopPropagation();
    const doc = store.doc as any; doc.fxStyles ??= [];
    const styles = doc.fxStyles as { id: string; name: string; fx: Effect[] }[];
    menu(stylesBtn, [
      { label: 'Save these effects as a style…', disabled: !it.fx.length, run: () => promptDialog('Style name', `Style ${styles.length + 1}`, name => { styles.push({ id: 'st' + Date.now().toString(36), name: name || 'Style', fx: JSON.parse(JSON.stringify(it.fx)) }); commit('Save effect style'); }) },
      ...(styles.length ? [{ label: '', sep: true } as any] : []),
      ...styles.map(st => ({ label: 'Apply “' + st.name + '”', run: () => { sel.forEach(i => { i.fx = st.fx.map(f => ({ ...JSON.parse(JSON.stringify(f)), id: 'fx' + Math.random().toString(36).slice(2, 9) })); }); commit('Apply effect style'); renderProps(); } })),
      ...(styles.length ? [{ label: 'Delete a style', sub: styles.map(st => ({ label: st.name, run: () => { doc.fxStyles = styles.filter(x => x !== st); commit('Delete effect style'); } })) }] : []),
      { label: '', sep: true } as any,
      { label: 'Turn this stack into an effect costume', disabled: !it.fx.length, run: () => run('fx.stackToCostume') },
    ]);
  });
  const list = h('div', { class: 'fx-list' });
  it.fx.forEach((fx, idx) => list.append(effectRow(sel, fx, idx)));
  return section(`Effects${it.fx.length ? ` (${it.fx.length})` : ''}`, [list], h('span', { class: 'sec-btns' }, stylesBtn, addBtn));
}
function effectRow(sel: Item[], fx: Effect, idx: number) {
  const def = fxDef(fx);
  const eachFx = (fn: (e: Effect) => void) => sel.forEach(i => { const e = i.fx[idx]; if (e && e.type === fx.type) fn(e); });
  const open = fxOpen.has(fx.id);
  const body = h('div', { class: 'fx-body' });
  const conditional = def.params.some(q => q.show);
  // follow a light source: the light sets the position / direction (lightsrc.ts)
  if (LINKABLE[fx.type]) {
    const lights = pageLights(store.page);
    const cur = String(fx.p.link || '');
    body.append(h('div', { class: 'row fx-sel', 'data-tip': 'Follow a light source on the page: moving the light updates this effect (and every other effect following it)' }, h('span', { class: 'field-label' }, 'Follow light'),
      select(lights.some(l => l.id === cur) ? cur : '', [{ v: '', l: 'None (own settings)' }, ...lights.map(l => ({ v: l.id, l: l.name })), { v: '+', l: '+ New light source' }], v => {
        if (v === '+') { const l = newLight(store.page); v = l.id; store.emit('pages'); }
        eachFx(e => { if (v) e.p.link = v; else delete e.p.link; }); commit('Follow light'); renderProps();
      })));
    if (cur && hasLightColor(fx)) body.append(checkbox(!!fx.p.linkColor, 'Use the light\'s colour', v => { eachFx(e => { if (v) e.p.linkColor = 1; else delete e.p.linkColor; }); commit('Light colour'); renderProps(); }));
  }
  const driven = new Set(drivenKeys(fx));
  if (fx.p.link && fx.p.linkColor && hasLightColor(fx)) driven.add('color');
  // a group's effect can apply to some of its parts only
  const grp = sel.length === 1 && sel[0].type === 'group' ? sel[0] : null;
  if (grp) {
    const only = new Set(String(fx.p.only || '').split(',').filter(Boolean));
    const not = !!fx.p.onlyNot;
    const btn = h('button', { class: 'mini-btn opt-btn', 'data-tip': 'Apply this effect to only some parts of the group, or to all but some (placed across the whole group, so textures and light run on across the parts)' }, only.size ? `${not ? 'All except' : 'Only on'} ${only.size} part${only.size > 1 ? 's' : ''}` : 'On the whole group', h('span', { class: 'paint-caret', html: I.chevronDown }));
    btn.addEventListener('click', () => {
      const set = (ids: Set<string>) => { eachFx(e => { if (ids.size) e.p.only = [...ids].join(','); else { delete e.p.only; delete e.p.onlyNot; } }); commit('Effect parts'); };
      const list = h('div', { class: 'opt-pop' },
        h('button', { class: 'mini-btn', onclick: () => { only.clear(); set(only); closePopover(); renderProps(); } }, 'Whole group'),
        checkbox(not, 'All except the ticked parts', v => { eachFx(e => { if (v) e.p.onlyNot = 1; else delete e.p.onlyNot; }); commit('Effect parts'); }),
        ...[...grp.children].reverse().filter(c => !c.clip).map(c => checkbox(only.has(c.id), c.name, v => { if (v) only.add(c.id); else only.delete(c.id); set(only); })));
      popover(btn, list, { cls: 'menu-pop', onClose: () => renderProps() });
    });
    body.append(h('div', { class: 'row fx-sel' }, h('span', { class: 'field-label' }, 'Parts'), btn));
  }
  def.params.forEach(p => {
    if (p.show && !p.show(fx.p)) return; // only the controls that matter for the current settings
    if (driven.has(p.key)) return; // set by the light source it follows
    if (p.kind === 'select' && fx.type === 'pattern' && p.key === 'pattern') {
      const cur = String(fx.p.pattern);
      const custom = (store.doc.patterns || []).map(cp => ({ v: 'custom:' + cp.id, l: '★ ' + cp.name }));
      const chip = h('span', { class: 'pat-chip' });
      chip.style.backgroundImage = `url("${patternTile(cur, 24, +fx.p.thickness || 0.25)}")`;
      const editBtn = cur.startsWith('custom:') && store.doc.patterns?.find(cp => cp.id === cur.slice(7))?.grid
        ? h('button', { class: 'mini-btn', 'data-tip': 'Edit this pattern', onclick: () => patternEditor(store.doc.patterns!.find(cp => cp.id === cur.slice(7)), () => renderProps()) }, 'Edit') : null;
      body.append(h('div', { class: 'row fx-sel' }, h('span', { class: 'field-label' }, p.label), chip,
        select(cur, [...PATTERNS.map(o => ({ v: o, l: o[0].toUpperCase() + o.slice(1) })), ...custom], v => { eachFx(e => { e.p.pattern = v; const cp = v.startsWith('custom:') && store.doc.patterns?.find(x => x.id === v.slice(7)); if (cp && cp.colored) { e.p.mode = 'tile colours'; e.p.opacity = 1; } }); commit('Pattern'); renderProps(); })),
        h('div', { class: 'row pat-actions' },
          h('button', { class: 'mini-btn', 'data-tip': 'Paint your own repeating tile', onclick: () => patternEditor(undefined, cp => { eachFx(e => (e.p.pattern = 'custom:' + cp.id)); commit('Pattern'); renderProps(); }) }, '+ New pattern'),
          editBtn));
    } else if (p.kind === 'select') {
      body.append(h('div', { class: 'row fx-sel' }, h('span', { class: 'field-label' }, p.label), select(String(fx.p[p.key]), (p.options || []).map(o => ({ v: o, l: o[0].toUpperCase() + o.slice(1) })), v => { eachFx(e => (e.p[p.key] = v)); commit(def.label); if (conditional) renderProps(); })));
    } else if (p.kind === 'color') {
      body.append(h('div', { class: 'row' }, h('span', { class: 'field-label' }, p.label), paintButton(() => ({ t: 'solid', c: String(fx.p[p.key]) }), (pp, fin) => { if (pp.t === 'solid') { eachFx(e => (e.p[p.key] = pp.c)); fin ? commit('Effect colour') : live(); } }, p.label, { allowNone: false })));
    } else {
      const v = +fx.p[p.key];
      const n = numInput(v, (nv, fin) => { eachFx(e => (e.p[p.key] = nv)); s.value = String(nv); fin ? commit(def.label) : live(); }, { label: p.label, min: p.min, max: p.max, step: p.step, precision: (p.step || 1) < 0.1 ? 2 : 1 });
      const s = slider(v, p.min!, p.max!, p.step || 1, (nv, fin) => { eachFx(e => (e.p[p.key] = nv)); (n as any).set(nv); fin ? commit(def.label) : live(); });
      body.append(h('div', { class: 'fx-param' }, n, s));
    }
  });
  // every effect: Mix (how strongly it applies) and Blend (how it combines with what's below it in the stack)
  const mixV = fx.p.mix === undefined ? 100 : Math.round(+fx.p.mix * 100);
  body.append(h('div', { class: 'fx-param fx-mix' },
    numInput(mixV, (nv, fin) => { eachFx(e => { if (nv >= 100) delete e.p.mix; else e.p.mix = Math.max(0, nv) / 100; }); fin ? commit('Effect mix') : live(); }, { label: 'Mix', min: 0, max: 100, unit: '%', precision: 0 }),
    select(String(fx.p.blendMode || 'normal'), ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'].map(v => ({ v, l: v === 'normal' ? 'Blend: normal' : v })), v => { eachFx(e => { if (v === 'normal') delete e.p.blendMode; else e.p.blendMode = v; }); commit('Effect blend'); })));
  if (fx.type === 'custom') body.append(h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => customFx.edit(String(fx.p.ref)) }, 'Edit effect costume')));
  body.style.display = open ? '' : 'none';
  const row = h('div', { class: 'fx-item' + (fx.on ? '' : ' off') },
    h('div', { class: 'fx-head' },
      h('button', { class: 'fx-caret' + (open ? ' open' : ''), html: I.chevronRight, onclick: (e: MouseEvent) => { if (fxOpen.has(fx.id)) fxOpen.delete(fx.id); else fxOpen.add(fx.id); body.style.display = fxOpen.has(fx.id) ? '' : 'none'; (e.currentTarget as HTMLElement).classList.toggle('open'); } }),
      h('input', { type: 'checkbox', checked: fx.on, 'data-tip': 'Enable', onchange: (e: Event) => { eachFx(x => (x.on = (e.target as HTMLInputElement).checked)); commit('Toggle effect'); renderProps(); } }),
      h('span', { class: 'fx-name', ondblclick: () => body.style.display = body.style.display ? '' : 'none' }, def.label, fx.p.link ? h('span', { class: 'ltag', 'data-tip': 'Follows a light source', html: I.sunLight }) : null),
      costBadge(sel[0], fx),
      h('button', { class: 'mini-btn fx-solo' + (viewState.solo === fx.id ? ' on' : ''), 'data-tip': 'Solo: show only this effect (every other effect in the drawing is hidden) to judge it on its own', onclick: () => { viewState.solo = viewState.solo === fx.id ? '' : fx.id; store.live(); renderProps(); store.emit('prefs'); } }, 'S'),
      h('button', { class: 'mini-btn', 'data-tip': 'Move up', disabled: idx === 0 ? true : undefined, onclick: () => { sel.forEach(i => { if (idx > 0) [i.fx[idx - 1], i.fx[idx]] = [i.fx[idx], i.fx[idx - 1]]; }); commit('Reorder effects'); renderProps(); } }, '↑'),
      h('button', { class: 'mini-btn', 'data-tip': 'Move down', onclick: () => { sel.forEach(i => { if (idx < i.fx.length - 1) [i.fx[idx + 1], i.fx[idx]] = [i.fx[idx], i.fx[idx + 1]]; }); commit('Reorder effects'); renderProps(); } }, '↓'),
      h('button', { class: 'mini-btn', 'data-tip': 'Remove', html: I.close, onclick: () => { sel.forEach(i => i.fx.splice(idx, 1)); commit('Remove effect'); renderProps(); } })),
    body);
  return row;
}

/** The effect's estimated repaint time at the current zoom (a hint of what makes a big drawing slow). */
function costBadge(it: Item, fx: Effect) {
  if (!fx.on) return null;
  const b = (it as any).items ? { x: 0, y: 0, w: store.page.w, h: store.page.h } : store.selectionBounds([it.id]);
  if (!b) return null;
  const ms = effectCostMs(fx, b);
  if (ms < 0.5) return null;
  const lvl = ms < 4 ? 'low' : ms < 16 ? 'mid' : 'high';
  return h('span', { class: 'fx-cost ' + lvl, 'data-tip': `About ${ms < 10 ? ms.toFixed(1) : Math.round(ms)} ms per full redraw at this zoom (an estimate from this computer's measured speed). Slow effects: lower their size or Mix, or put them on a layer.` }, ms < 10 ? ms.toFixed(1) : String(Math.round(ms)));
}
function actionsSection(sel: Item[]) {
  const paths = sel.filter(i => i.type === 'path').length;
  const b = (icon: string, tipText: string, cmd: string, dis = false) => iconBtn(icon, tipText, () => run(cmd), { key: shortcutFor(cmd), cls: 'mini', disabled: dis });
  // the rest of the shape commands, one click on + away (they used to fill the panel as a block of buttons)
  const more = [['Auto shade…', 'shade.auto'], ['Gradient shade', 'shade.gradient'], ['Cast shadow…', 'shade.cast'], ['Offset…', 'path.offset'], ['Outline stroke', 'path.outline'], ['Simplify…', 'path.simplify'], ['Smooth', 'path.smooth'], ['Roughen…', 'path.roughen'], ['Step & repeat…', 'obj.repeat'], ['Radial repeat…', 'obj.radial'], ['Clip group', 'obj.clipGroup'], ['To bitmap', 'obj.rasterize']] as [string, string][];
  const addBtn = h('button', { class: 'mini-btn add', 'data-tip': 'More shape tools', html: I.plus });
  addBtn.addEventListener('click', e => { e.stopPropagation(); menu(addBtn, more.map(([l, c]) => ({ label: l, key: shortcutFor(c), run: () => run(c), cmd: c }))); });
  return section('Shape tools', [
    // the combine buttons need two shapes: with fewer they'd only be a row of greyed-out icons
    paths < 2 ? null : h('div', { class: 'action-grid' },
      b(I.unite, 'Union', 'path.unite', paths < 2), b(I.subtract, 'Subtract front', 'path.subtract', paths < 2), b(I.intersect, 'Intersect', 'path.intersect', paths < 2),
      b(I.exclude, 'Exclude', 'path.exclude', paths < 2), b(I.divide, 'Divide', 'path.divide', paths < 2)),
  ], addBtn, true);
}

function pageProps(): HTMLElement[] {
  const p = store.page;
  const bgBtn = paintButton(() => (p.bg ? { t: 'solid', c: p.bg } : NONE), (pp, fin) => { p.bg = pp.t === 'solid' ? pp.c : null; fin ? commit('Background') : live(); }, 'Background', { allowNone: true });
  return [
    h('div', { class: 'props-head' }, h('span', { class: 'props-kind' }, 'Page'), h('input', { class: 'props-name', value: p.name, onkeydown: (e: KeyboardEvent) => e.stopPropagation(), onchange: (e: Event) => { p.name = (e.target as HTMLInputElement).value; commit('Rename page'); store.emit('pages'); } })),
    section('Page', [
      h('div', { class: 'grid2' },
        numInput(p.w, v => { p.w = v; commit('Page size'); }, { label: 'W', min: 1, max: 20000, unit: 'px' }),
        numInput(p.h, v => { p.h = v; commit('Page size'); }, { label: 'H', min: 1, max: 20000, unit: 'px' })),
      h('div', { class: 'row' }, h('span', { class: 'field-label' }, 'Background'), bgBtn, h('button', { class: 'btn small', onclick: () => run('page.size') }, 'Presets…')),
      p.print ? h('div', { class: 'row' }, h('span', { class: 'hint grow' }, printSummary(p)), h('button', { class: 'btn small', onclick: () => run('page.print') }, 'Print setup…'))
        : h('div', { class: 'row' }, h('button', { class: 'btn small', 'data-tip': 'Size the page in inches or mm, with bleed, safe area, rounded corners and a print DPI (cards, posters, mats, banners)', onclick: () => run('page.print') }, 'Print setup…')),
    ]),
    layerFxSection(),
    lightSourcesSection(p),
    section('Snapping & guides', [
      checkbox(store.prefs.snapObjects, 'Smart guides', v => { store.prefs.snapObjects = v; store.savePrefs(); store.emit('prefs'); }),
      checkbox(store.prefs.snapGrid, 'Snap to grid', v => { store.prefs.snapGrid = v; store.savePrefs(); store.emit('prefs'); }),
      checkbox(store.prefs.showGrid, 'Show grid', v => { store.prefs.showGrid = v; store.savePrefs(); store.live(); store.emit('prefs'); }),
      checkbox(store.prefs.snapPixel, 'Snap to whole pixels', v => { store.prefs.snapPixel = v; store.savePrefs(); store.emit('prefs'); }),
      numInput(store.prefs.gridSize, v => { store.prefs.gridSize = Math.max(2, v); store.savePrefs(); store.live(); }, { label: 'Grid', min: 2, max: 500, unit: 'px' }),
    ]),
  ];
}

/** The page's light sources (effects set to follow one move with it) and the haze colour layers fade into. */
function lightSourcesSection(p: Page) {
  const lights = pageLights(p);
  const list = h('div', { class: 'fx-list' });
  if (!lights.length) list.append(h('div', { class: 'fx-empty' }, 'A light source is a sun or lamp on the page. Set light effects (Lighting, Rim Light, Light Rays, Shafts, Glow Orb, Flare, Bevel, shadows…) to follow it, then drag the sun: every one of them updates, and Rim Light, Bevel and shadows turn per object.'));
  lights.forEach(l => {
    const users = countFollowers(l.id);
    list.append(h('div', { class: 'pl-row' },
      paintButton(() => ({ t: 'solid', c: l.color }), (pp, fin) => { if (pp.t === 'solid') { l.color = pp.c; fin ? commit('Light colour') : live(); } }, 'Light colour', { allowNone: false }),
      h('div', { class: 'pl-mid' },
        h('span', { class: 'pl-name', 'data-tip': 'Double-click to rename', ondblclick: () => promptDialog('Rename light', l.name, v => { l.name = v || l.name; commit('Rename light'); renderProps(); }) }, l.name),
        h('div', { class: 'grid2' },
          numInput(l.x, v => { l.x = v; commit('Move light source'); }, { label: 'X', unit: 'px' }),
          numInput(l.y, v => { l.y = v; commit('Move light source'); }, { label: 'Y', unit: 'px' })),
        h('span', { class: 'hint' }, users ? `${users} effect${users > 1 ? 's' : ''} follow it` : 'No effects follow it yet')),
      h('div', { class: 'pl-btns' },
        h('button', { class: 'mini-btn', 'data-tip': 'Remove (effects that follow it keep its last position)', html: I.close, onclick: () => { bakeFollowers(l.id); (p as any).lights = lights.filter(x => x !== l); commit('Remove light source'); renderProps(); } }))));
  });
  const add = h('button', { class: 'mini-btn add', 'data-tip': 'Add a light source', html: I.plus, onclick: (e: MouseEvent) => { e.stopPropagation(); run('light.add'); renderProps(); } });
  const haze = h('div', { class: 'row', 'data-tip': 'The colour layers fade into with their Depth (Layers panel → layer settings): usually the sky near the horizon' }, h('span', { class: 'field-label' }, 'Haze colour'),
    paintButton(() => ({ t: 'solid', c: p.haze || '#c9d6e6ff' }), (pp, fin) => { if (pp.t === 'solid') { p.haze = pp.c; fin ? commit('Haze colour') : live(); } }, 'Haze colour', { allowNone: false }));
  return section(`Light sources${lights.length ? ` (${lights.length})` : ''}`, [list, haze], add, lights.length > 0);
}
const followersOf = (id: string, fn: (e: Effect, owner: Item | Layer) => void) => {
  for (const pg of store.doc.pages) for (const L of pg.layers) {
    L.fx.forEach(e => { if (e.p.link === id) fn(e, L); });
    const visit = (items: Item[]) => items.forEach(it => { it.fx.forEach(e => { if (e.p.link === id) fn(e, it); }); if (it.type === 'group') visit(it.children); });
    visit(L.items);
  }
};
const countFollowers = (id: string) => { let n = 0; followersOf(id, () => n++); return n; };
/** Before a light is removed: its followers keep the position it gave them. */
function bakeFollowers(id: string) {
  const pg = store.page, ls = pageLights(pg);
  followersOf(id, (e, owner) => {
    const isLayer = !!(owner as Layer).items;
    const box = isLayer ? { x: 0, y: 0, w: pg.w, h: pg.h } : effectPlaceBox(owner as Item);
    const W = isLayer ? [1, 0, 0, 1, 0, 0] : store.worldMatrix(owner.id);
    const r = resolveLinks([e], ls, W, box)[0];
    Object.assign(e.p, r.p); delete e.p.link; delete e.p.linkColor;
  });
}
/** "24 × 14 in · 0.25 in bleed · 300 DPI" */
function printSummary(p: Page) {
  const sp = p.print!, t = trimBox(p);
  return `${fmtUnit(t.w, sp).split(' ')[0]} × ${fmtUnit(t.h, sp)} · ${fmtUnit(sp.bleed, sp)} bleed · ${sp.dpi} DPI`;
}
/** The active layer's effects; as an adjustment layer they apply to every layer below it. */
function layerFxSection() {
  const L = store.layer;
  const head = section(`Layer “${L.name}”`, [
    checkbox(!!L.adjust, 'Adjust all layers below', v => { L.adjust = v || undefined; commit(v ? 'Make adjustment layer' : 'Normal layer'); renderProps(); renderLayers(); }),
    h('div', { class: 'hint' }, L.adjust
      ? 'Grade the whole painting here (Adjust Color, Gradient Map, Lighting, Fog, Vignette, Bloom…). Objects on this layer are drawn on top, unaffected. Use each effect\'s Mix to soften it.'
      : 'Effects here apply to this layer\'s objects together. Turn on Adjustment layer to apply them to everything below instead.'),
  ]);
  // depth haze: the layer fades towards the page's haze colour (atmospheric distance)
  const dv = Math.round((L.depth || 0) * 100);
  const dn = numInput(dv, (v, fin) => { L.depth = v > 0 ? Math.min(100, v) / 100 : undefined; ds.value = String(v); fin ? commit('Layer depth') : live(); }, { label: 'Depth haze', min: 0, max: 100, unit: '%', precision: 0 });
  const ds = slider(dv, 0, 100, 1, (v, fin) => { L.depth = v > 0 ? v / 100 : undefined; (dn as any).set(v); fin ? commit('Layer depth') : live(); });
  head.append(h('div', { class: 'fx-param', 'data-tip': 'Fades this layer towards the page\'s haze colour (Light sources section), like distance in a landscape. Change the haze colour once and every layer follows.' }, dn, ds));
  const fx = effectsSection([L as unknown as Item]);
  return h('div', null, head, fx);
}

// ======================= Layers =======================
export const layersEl = h('div', { class: 'layers' });
let lQueued = false;
export function renderLayers() { if (lQueued) return; lQueued = true; requestAnimationFrame(() => { lQueued = false; buildLayers(); }); }
const expanded = new Set<string>();
let lastScrollSel = '';
let dragSrc: { kind: 'item' | 'layer'; id: string } | null = null;

/** Thumbnail markup cached per object, keyed by its content, so the layer list doesn't re-render every icon on each change. */
const thumbCache = new Map<string, { key: string; html: string }>();
function thumb(it: Item): HTMLElement {
  const box = h('span', { class: 'lthumb', 'data-th': it.id });
  const key = itemSig(it);
  const hit = thumbCache.get(it.id);
  if (hit && hit.key === key) { box.innerHTML = hit.html; return box; }
  // not cached: drawn in idle time so building the list (selecting, scrolling) stays instant
  if (!perfOn('deferThumbs')) { box.innerHTML = makeThumb(it); return box; } // drawn right away unless deferring helps
  thumbQueue.push({ it, box });
  if (!thumbRunning) { thumbRunning = true; idleThumbs(); }
  return box;
}
const thumbQueue: { it: Item; box: HTMLElement }[] = [];
let thumbRunning = false;
function idleThumbs() {
  const ric = (window as any).requestIdleCallback as ((cb: (d: { timeRemaining(): number }) => void, o?: { timeout: number }) => number) | undefined;
  const step = (d?: { timeRemaining(): number }) => {
    const until = performance.now() + 8;
    while (thumbQueue.length && (d ? d.timeRemaining() > 2 : performance.now() < until)) {
      const { it, box } = thumbQueue.shift()!;
      if (!box.isConnected || !store.get(it.id)) continue;
      const fresh = makeThumb(it);
      box.innerHTML = fresh;
    }
    if (thumbQueue.length) { if (ric) ric(step, { timeout: 500 }); else setTimeout(() => step(), 16); }
    else thumbRunning = false;
  };
  if (ric) ric(step, { timeout: 500 }); else setTimeout(() => step(), 16);
}
/*
 * Layer thumbnails start as inline SVG, then become a small bitmap: an inline SVG is drawn again whenever its
 * row repaints (hovering, selecting), which for a group of long brush strokes is a lot of work each time.
 */
const thumbUrls = new Map<string, string>();
function toBitmapThumb(id: string, key: string, svgHtml: string) {
  const run = async () => {
    try {
      const svg = svgHtml.replace('<svg ', '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" ');
      const img = new Image(); const u = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })); img.src = u;
      await img.decode(); URL.revokeObjectURL(u);
      const e = thumbCache.get(id); if (!e || e.key !== key) return;
      const c = document.createElement('canvas'); c.width = c.height = 64;
      c.getContext('2d')!.drawImage(img, 0, 0, 64, 64);
      const blob: Blob | null = await new Promise(res => c.toBlob(res, 'image/png'));
      const e2 = thumbCache.get(id); if (!blob || !e2 || e2.key !== key) return;
      const old = thumbUrls.get(id); if (old) URL.revokeObjectURL(old);
      const url = URL.createObjectURL(blob); thumbUrls.set(id, url);
      e2.html = `<img src="${url}" alt="" style="width:100%;height:100%;object-fit:contain;display:block">`;
      document.querySelectorAll<HTMLElement>(`.lthumb[data-th="${CSS.escape(id)}"]`).forEach(b => { b.innerHTML = e2.html; });
    } catch { /* stays inline SVG */ }
  };
  const ric = (window as any).requestIdleCallback; if (ric) ric(run, { timeout: 3000 }); else setTimeout(run, 50);
}
function makeThumb(it: Item): string {
  const key = itemSig(it);
  const box = document.createElement('span');
  const b = store.localBox(it.id);
  if (!b || (!b.w && !b.h)) return '';
  const { defs, body } = renderItems(store.doc, [{ ...it, m: [1, 0, 0, 1, 0, 0], fx: [], opacity: 1, clip: false, visible: true } as Item], { noSync: true, lite: true, decimate: Math.max(b.w, b.h) / 48 });
  const pad = Math.max(b.w, b.h) * 0.08 + 1;
  box.innerHTML = `<svg viewBox="${b.x - pad} ${b.y - pad} ${b.w + pad * 2} ${b.h + pad * 2}" preserveAspectRatio="xMidYMid meet"><defs>${defs.replace(/id="/g, 'id="t' + it.id).replace(/url\(#/g, 'url(#t' + it.id)}</defs>${body.replace(/ id="el-[^"]+"/g, '').replace(/url\(#/g, 'url(#t' + it.id)}</svg>`;
  if (thumbCache.size > 4000) thumbCache.clear();
  thumbCache.set(it.id, { key, html: box.innerHTML });
  toBitmapThumb(it.id, key, box.innerHTML);
  return box.innerHTML;
}
function buildLayers() {
  layersStale = false;
  const p = store.page;
  layersEl.innerHTML = '';
  const list = h('div', { class: 'layer-list' });
  const rows: RowDesc[] = [];
  [...p.layers].reverse().forEach(l => {
    const active = l.id === store.layer.id;
    const open = !l.collapsed;
    const lrow = h('div', { class: 'lrow layer' + (active ? ' active' : '') + (l.visible ? '' : ' hidden-row'), draggable: 'true', 'data-layer': l.id },
      h('button', { class: 'lcaret' + (open ? ' open' : ''), html: I.chevronRight, onclick: (e: MouseEvent) => { e.stopPropagation(); l.collapsed = !l.collapsed; buildLayers(); } }),
      h('span', { class: 'lname', 'data-tip': 'Double-click to rename', ondblclick: (e: MouseEvent) => { e.stopPropagation(); inlineRename(e.currentTarget as HTMLElement, l.name, v => { l.name = v; commit('Rename layer'); buildLayers(); }); } }, l.name, l.clip ? h('span', { class: 'ltag' }, 'clip') : null, l.adjust ? h('span', { class: 'ltag', 'data-tip': 'Adjustment layer: its effects apply to all layers below' }, 'adjust') : l.fx.length ? h('span', { class: 'ltag fx', html: I.fx }) : null, l.opacity < 1 ? h('span', { class: 'ltag' }, Math.round(l.opacity * 100) + '%') : null),
      h('span', { class: 'lcount' }, String(l.items.length)),
      toggleBtn(l.locked ? I.lock : I.unlock, 'Lock layer', l.locked, () => { l.locked = !l.locked; commit('Lock layer'); }),
      toggleBtn(l.visible ? I.eye : I.eyeOff, 'Show/hide layer', !l.visible, () => { l.visible = !l.visible; commit('Layer visibility'); }));
    lrow.addEventListener('click', () => { store.activeLayer = l.id; store.scope = null; buildLayers(); store.emit('layer'); });
    lrow.addEventListener('contextmenu', e => { e.preventDefault(); store.activeLayer = l.id; layerMenu(e, l); });
    dnd(lrow, { kind: 'layer', id: l.id });
    rows.push({ id: 'layer:' + l.id, make: () => lrow });
    if (open) itemRows(l.items, 1, rows, l);
  });
  layerRows = rows; layerList = list;
  const al = store.layer;
  const footer = h('div', { class: 'layer-foot' },
    h('div', { class: 'row' },
      numInput(Math.round(al.opacity * 100), (v, f) => { al.opacity = v / 100; f ? commit('Layer opacity') : live(); }, { label: 'Opacity', min: 0, max: 100, unit: '%' }),
      select(al.blend, BLENDS.map(b => ({ v: b, l: b.replace('-', ' ').replace(/^\w/, c => c.toUpperCase()) })), v => { al.blend = v; commit('Layer blend'); })),
    h('div', { class: 'layer-btns' },
      iconBtn(I.plus, 'New layer', () => run('layer.new'), { key: shortcutFor('layer.new'), cls: 'mini' }),
      iconBtn(I.duplicate, 'Duplicate layer', () => run('layer.duplicate'), { cls: 'mini' }),
      iconBtn(I.merge, 'Merge down', () => run('layer.mergeDown'), { key: shortcutFor('layer.mergeDown'), cls: 'mini' }),
      iconBtn(I.clip, 'Clip layer to layer below', () => { al.clip = !al.clip; commit('Clip layer'); buildLayers(); }, { cls: 'mini', active: !!al.clip }),
      h('span', { class: 'grow' }),
      iconBtn(I.trash, 'Delete layer', () => run('layer.delete'), { cls: 'mini' })));
  const keepTop = prevScroll;
  layersEl.append(list, footer);
  list.scrollTop = keepTop;
  list.addEventListener('scroll', () => { prevScroll = list.scrollTop; if (!winQueued) { winQueued = true; requestAnimationFrame(() => { winQueued = false; renderWindow(); }); } });
  renderWindow(true);
  const sk = store.selection.join();
  if (sk !== lastScrollSel) { lastScrollSel = sk; scrollToSelected(); }
}
/*
 * The layer list is virtualised: only the rows in (or near) view exist as DOM, so documents with
 * thousands of objects rebuild it in a fraction of the time. Short lists are rendered in full.
 */
let layerRows: RowDesc[] = [];
let layerList: HTMLElement | null = null;
let prevScroll = 0, winQueued = false, rowH = 0, winFrom = -1, winTo = -1;
const VIRTUAL_MIN = 150;
function renderWindow(force = false) {
  const list = layerList; if (!list) return;
  const rows = layerRows;
  if (rows.length < VIRTUAL_MIN) {
    if (force) { list.textContent = ''; rows.forEach(r => list.append(r.make())); }
    return;
  }
  if (!rowH) { const probe = rows[0].make(); list.append(probe); rowH = probe.getBoundingClientRect().height || 30; probe.remove(); }
  const view = list.clientHeight || 400, top = list.scrollTop;
  const from = Math.max(0, Math.floor(top / rowH) - 15), to = Math.min(rows.length, Math.ceil((top + view) / rowH) + 15);
  if (!force && from === winFrom && to === winTo) return;
  winFrom = from; winTo = to;
  list.textContent = '';
  list.append(h('div', { class: 'lspacer', style: { height: from * rowH + 'px' } }));
  for (let i = from; i < to; i++) list.append(rows[i].make());
  list.append(h('div', { class: 'lspacer', style: { height: (rows.length - to) * rowH + 'px' } }));
}
function scrollToSelected() {
  const list = layerList; if (!list || !store.selection.length) return;
  const i = layerRows.findIndex(r => r.id === store.selection[0]); if (i < 0) return;
  if (layerRows.length < VIRTUAL_MIN) { (list.querySelector('.lrow.sel') as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }); return; }
  const y = i * (rowH || 30), view = list.clientHeight || 400;
  if (y < list.scrollTop || y + (rowH || 30) > list.scrollTop + view) { list.scrollTop = Math.max(0, y - view / 2); prevScroll = list.scrollTop; renderWindow(true); }
}
function toggleBtn(icon: string, tipText: string, on: boolean, fn: () => void) {
  return h('button', { class: 'ltoggle' + (on ? ' on' : ''), 'data-tip': tipText, html: icon, onclick: (e: MouseEvent) => { e.stopPropagation(); fn(); buildLayers(); } });
}
interface RowDesc { id: string; make: () => HTMLElement }
function itemRows(items: Item[], depth: number, out: RowDesc[], layer: Layer) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i];
    const isGroup = it.type === 'group';
    const open = expanded.has(it.id);
    out.push({ id: it.id, make: () => itemRow(it, depth, layer, isGroup, open) });
    if (isGroup && open) itemRows(it.children, depth + 1, out, layer);
  }
}
function itemRow(it: Item, depth: number, layer: Layer, isGroup: boolean, open: boolean): HTMLElement {
  {
    const row = h('div', { class: 'lrow item' + (store.selection.includes(it.id) ? ' sel' : '') + (it.visible ? '' : ' hidden-row') + (it.clip ? ' clipped' : ''), draggable: 'true', 'data-lid': it.id, style: { paddingLeft: depth * 14 + 'px' } },
      isGroup ? h('button', { class: 'lcaret' + (open ? ' open' : ''), html: I.chevronRight, onclick: (e: MouseEvent) => { e.stopPropagation(); open ? expanded.delete(it.id) : expanded.add(it.id); buildLayers(); } }) : h('span', { class: 'lcaret-sp' }),
      it.clip ? h('span', { class: 'lclip', 'data-tip': 'Clipped to the item below' }, '↳') : null,
      thumb(it),
      h('span', { class: 'lname', ondblclick: (e: MouseEvent) => { e.stopPropagation(); inlineRename(e.currentTarget as HTMLElement, it.name, v => { it.name = v; commit('Rename'); buildLayers(); renderProps(); }); } }, it.name, it.fx.length ? h('span', { class: 'ltag fx', html: I.fx }) : null),
      toggleBtn(it.locked ? I.lock : I.unlock, 'Lock', it.locked, () => { it.locked = !it.locked; if (it.locked) store.selection = store.selection.filter(x => x !== it.id); commit('Lock'); store.emit('selection'); }),
      toggleBtn(it.visible ? I.eye : I.eyeOff, 'Show/hide', !it.visible, () => { it.visible = !it.visible; commit('Visibility'); }));
    row.addEventListener('click', e => {
      store.scope = null;
      const f = store.find(it.id);
      if (f && f.path.length) store.scope = f.path[f.path.length - 1].id;
      if (e.shiftKey || e.ctrlKey || e.metaKey) store.toggle(it.id); else store.select([it.id]);
      store.activeLayer = layer.id;
    });
    row.addEventListener('contextmenu', e => { e.preventDefault(); if (!store.selection.includes(it.id)) store.select([it.id]); (window as any).tpContext?.(e); });
    dnd(row, { kind: 'item', id: it.id });
    return row;
  }
}
function dnd(row: HTMLElement, src: { kind: 'item' | 'layer'; id: string }) {
  row.addEventListener('dragstart', e => { dragSrc = src; e.dataTransfer!.effectAllowed = 'move'; row.classList.add('dragging'); });
  row.addEventListener('dragend', () => { dragSrc = null; row.classList.remove('dragging'); });
  row.addEventListener('dragover', e => {
    if (!dragSrc || dragSrc.id === src.id) return;
    e.preventDefault();
    const r = row.getBoundingClientRect();
    const pos = e.clientY < r.top + r.height / 3 ? 'above' : e.clientY > r.bottom - r.height / 3 ? 'below' : 'into';
    row.dataset.drop = pos;
  });
  row.addEventListener('dragleave', () => delete row.dataset.drop);
  row.addEventListener('drop', e => {
    e.preventDefault();
    const pos = row.dataset.drop; delete row.dataset.drop;
    if (!dragSrc) return;
    const p = store.page;
    if (dragSrc.kind === 'layer') {
      if (src.kind !== 'layer') return;
      const from = p.layers.findIndex(l => l.id === dragSrc!.id); const [l] = p.layers.splice(from, 1);
      let to = p.layers.findIndex(x => x.id === src.id);
      // list is displayed top-first, so "above" means higher index
      if (pos !== 'below') to += 1;
      p.layers.splice(to, 0, l);
      commit('Reorder layers'); buildLayers(); return;
    }
    const f = store.find(dragSrc.id); if (!f) return;
    const W = store.parentMatrix(dragSrc.id);
    if (src.kind === 'layer') {
      const dst = store.findLayer(src.id)!;
      f.parent.splice(f.index, 1); ops.applyTransform(f.item, W, false); dst.items.push(f.item);
    } else {
      if (src.id === dragSrc.id) return;
      const t = store.find(src.id); if (!t) return;
      if (t.path.some(g => g.id === dragSrc!.id)) return; // cannot drop into own child
      f.parent.splice(f.index, 1);
      ops.applyTransform(f.item, W, false);
      if (pos === 'into' && t.item.type === 'group') {
        ops.applyTransform(f.item, mul(invM(store.worldMatrix(t.item.id)), [1, 0, 0, 1, 0, 0]), false);
        t.item.children.push(f.item); expanded.add(t.item.id);
      } else {
        const t2 = store.find(src.id)!;
        ops.applyTransform(f.item, invM(store.parentMatrix(src.id)), false);
        t2.parent.splice(pos === 'above' ? t2.index + 1 : t2.index, 0, f.item);
      }
    }
    commit('Reorder'); buildLayers();
  });
}
import { inv as invM } from '../geom';
function layerMenu(e: MouseEvent, l: Layer) {
  menu({ x: e.clientX, y: e.clientY }, [
    { label: 'Rename…', run: () => promptDialog('Rename layer', l.name, v => { l.name = v || l.name; commit('Rename layer'); buildLayers(); }) },
    { label: 'Duplicate', run: () => ops.duplicateLayer(l.id) },
    { label: 'Merge down', run: () => ops.mergeDown(l.id) },
    { label: 'Select all on layer', run: () => store.select(l.items.filter(i => !i.locked && i.visible).map(i => i.id)) },
    { label: 'Move selection here', run: () => ops.moveToLayer(l.id), disabled: !store.selection.length },
    { sep: true },
    { label: 'Clip to layer below', checked: !!l.clip, run: () => { l.clip = !l.clip; commit('Clip layer'); buildLayers(); } },
    { label: 'Delete', run: () => ops.deleteLayer(l.id) },
  ]);
}

// ======================= History =======================
export const historyEl = h('div', { class: 'history' });
export function renderHistory() {
  const { undo, redo } = store.historyLabels;
  historyEl.innerHTML = '';
  const add = (label: string, cls: string, fn?: () => void) => historyEl.append(h('div', { class: 'hrow ' + cls, onclick: fn }, label));
  add('Open', undo.length ? '' : 'cur', undo.length ? () => store.jumpHistory(undo.length) : undefined);
  undo.forEach((l, i) => add(l, i === undo.length - 1 ? 'cur' : '', () => store.jumpHistory(undo.length - 1 - i)));
  [...redo].reverse().forEach((l, i) => add(l, 'redo', () => store.jumpRedo(i + 1)));
  historyEl.scrollTop = historyEl.scrollHeight;
}

/** Selection changes only restyle the existing rows (rebuilding a long layer list is slow). */
let layersStale = true;
function syncLayerSelection(): boolean {
  if (layersStale) return false;
  const list = layersEl.querySelector('.layer-list'); if (!list) return false;
  const sel = new Set(store.selection);
  // a selected object hidden inside a collapsed group/layer needs the full rebuild (which opens it)
  const known = new Set(layerRows.map(r => r.id));
  for (const id of sel) if (!known.has(id)) return false;
  list.querySelectorAll<HTMLElement>('.lrow.item').forEach(r => r.classList.toggle('sel', sel.has(r.dataset.lid!)));
  list.querySelectorAll<HTMLElement>('.lrow.layer').forEach(r => r.classList.toggle('active', r.dataset.layer === store.layer.id));
  const sk = store.selection.join();
  if (sk !== lastScrollSel) { lastScrollSel = sk; scrollToSelected(); }
  return true;
}
store.on(w => { if (w === 'doc' || w === 'history' || w === 'layer' || w === 'pages') layersStale = true; });
store.on(w => {
  if (w === 'selection') { renderProps(); if (!syncLayerSelection()) renderLayers(); }
  else if (w === 'layer') { if (!store.selection.length) renderProps(); }
  else if (w === 'doc') {
    // live updates (dragging a slider, colour picker…) arrive every frame: refresh the panels once things settle
    if (isPressed()) return;
    soonProps = soonProps || !suppress;
    whenIdle('panels', () => { if (soonProps) renderProps(); soonProps = false; renderLayers(); }, 250);
  }
  else if (w === 'history') {
    // a committed change: refresh right away
    cancelIdle('panels');
    if (!suppress && soonProps) renderProps();
    soonProps = false;
    renderLayers(); renderHistory();
  }
  else if (w === 'layer' || w === 'pages') { renderLayers(); renderProps(); }
  else if (w === 'nodes' || w === 'tool') renderProps();
});
let soonProps = false;
void closePopover;
