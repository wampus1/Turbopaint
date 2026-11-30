import { h, segmented, select } from './dom';
import { modal } from './dialogs';
import { store } from '../store';
import { CustomPattern, uid, newPage, newPath, solid, NONE, cloneItem, PatternRepeat, defaultPatternPaint, PatternPaint, Item, Page } from '../model';
import { customTileSvg, svgUrl, newEffect, syncPatterns } from '../effects';
import { pageToSVG } from '../render';
import { toast, withClipRuns, sortedItems, applyTransform } from '../ops';
import { importSVG } from '../io';
import { translate, inv as invM } from '../geom';

type Sym = 'none' | 'x' | 'y' | 'xy' | 'rot';
type Repeat = 'grid' | 'brick' | 'halfdrop';

const STARTERS: Record<string, (n: number) => number[]> = {
  'Blank': () => [],
  'Dot': n => { const c = Math.floor(n / 2); return [c * n + c, (c - 1) * n + c, c * n + c - 1, (c - 1) * n + c - 1]; },
  'Diagonal': n => Array.from({ length: n }, (_, i) => i * n + (n - 1 - i)),
  'Cross': n => { const c = Math.floor(n / 2); const out: number[] = []; for (let i = 0; i < n; i++) { out.push(c * n + i, i * n + c); } return out; },
  'Ring': n => { const out: number[] = []; const c = (n - 1) / 2, r = n * 0.32; for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) { const d = Math.hypot(x - c, y - c); if (Math.abs(d - r) < 0.75) out.push(y * n + x); } return out; },
  'Zig-zag': n => { const out: number[] = []; for (let x = 0; x < n; x++) { const y = Math.floor(n / 2) + (x % 4 < 2 ? x % 2 : -(x % 2)) - 1; out.push(y * n + x); } return out; },
};

/** Builds tile SVG markup from a cell grid. */
export function gridBody(n: number, cells: Uint8Array, shape: 'square' | 'round', repeat: Repeat): { vb: [number, number, number, number]; body: string } {
  const big = repeat !== 'grid';
  const W = big ? n * 2 : n;
  let d = '';
  const put = (x: number, y: number) => {
    x = ((x % W) + W) % W; y = ((y % W) + W) % W;
    if (shape === 'round') { const r = 0.48; d += `M${x + 0.5 - r} ${y + 0.5}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`; }
    else d += `M${x} ${y}h1v1h-1Z`;
  };
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!cells[y * n + x]) continue;
    if (!big) { put(x, y); continue; }
    if (repeat === 'brick') { put(x, y); put(x + n, y); put(x + n / 2, y + n); put(x + n + n / 2, y + n); }
    else { put(x, y); put(x, y + n); put(x + n, y + n / 2); put(x + n, y + n + n / 2); }
  }
  return { vb: [0, 0, W, W], body: `<path d="${d}" fill="currentColor" shape-rendering="${shape === 'square' ? 'crispEdges' : 'auto'}"/>` };
}

export function patternEditor(existing?: CustomPattern, onSave?: (p: CustomPattern) => void) {
  let n = existing?.grid?.n || 12;
  let cells: Uint8Array = new Uint8Array(n * n);
  if (existing?.grid) existing.grid.cells.split('').forEach((c, i) => (cells[i] = c === '1' ? 1 : 0));
  else STARTERS['Dot'](n).forEach(i => (cells[i] = 1));
  let shape: 'square' | 'round' = existing?.grid?.shape || 'square';
  let repeat: Repeat = existing?.grid?.repeat || 'grid';
  let sym: Sym = 'none';
  let name = existing?.name || `Pattern ${(store.doc.patterns?.length || 0) + 1}`;

  const grid = h('div', { class: 'pe-grid' });
  const preview = h('div', { class: 'pe-preview' });
  const preview2 = h('div', { class: 'pe-preview small' });
  const mirror = (x: number, y: number): [number, number][] => {
    const out: [number, number][] = [[x, y]];
    const mx = n - 1 - x, my = n - 1 - y;
    if (sym === 'x' || sym === 'xy') out.push([mx, y]);
    if (sym === 'y' || sym === 'xy') out.push([x, my]);
    if (sym === 'xy') out.push([mx, my]);
    if (sym === 'rot') out.push([my, x], [mx, my], [y, mx]);
    return out;
  };
  const build = () => gridBody(n, cells, shape, repeat);
  const refresh = () => {
    grid.style.gridTemplateColumns = `repeat(${n}, 1fr)`;
    grid.classList.toggle('round', shape === 'round');
    [...grid.children].forEach((c, i) => c.classList.toggle('on', !!cells[i]));
    const b = build();
    const url = svgUrl(customTileSvg({ id: '', name, vb: b.vb, body: b.body, colored: false }, 64));
    preview.style.backgroundImage = `url("${url}")`;
    preview.style.backgroundSize = repeat === 'grid' ? '24px 24px' : '48px 48px';
    preview2.style.backgroundImage = `url("${url}")`;
    preview2.style.backgroundSize = repeat === 'grid' ? '10px 10px' : '20px 20px';
  };
  const buildGrid = () => {
    grid.innerHTML = '';
    for (let i = 0; i < n * n; i++) grid.appendChild(h('div', { class: 'pe-cell', 'data-i': i }));
    refresh();
  };
  let paintVal: number | null = null;
  const paintAt = (el: Element | null) => {
    const i = el && (el as HTMLElement).dataset?.i; if (i === undefined || i === null || paintVal === null) return;
    const x = +i % n, y = Math.floor(+i / n);
    mirror(x, y).forEach(([a, b]) => { cells[b * n + a] = paintVal!; });
    refresh();
  };
  grid.addEventListener('pointerdown', e => {
    const t = e.target as HTMLElement; if (!t.dataset.i) return;
    paintVal = cells[+t.dataset.i] ? 0 : 1;
    grid.setPointerCapture(e.pointerId);
    paintAt(t);
  });
  grid.addEventListener('pointermove', e => { if (paintVal !== null) paintAt(document.elementFromPoint(e.clientX, e.clientY)); });
  grid.addEventListener('pointerup', () => (paintVal = null));
  const resize = (m: number) => {
    const next = new Uint8Array(m * m);
    for (let y = 0; y < Math.min(n, m); y++) for (let x = 0; x < Math.min(n, m); x++) next[y * m + x] = cells[y * n + x];
    n = m; cells = next; buildGrid();
  };
  const shift = (dx: number, dy: number) => {
    const next = new Uint8Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) next[((y + dy + n) % n) * n + ((x + dx + n) % n)] = cells[y * n + x];
    cells = next; refresh();
  };
  const nameIn = h('input', { class: 'text-in', value: name, oninput: (e: Event) => (name = (e.target as HTMLInputElement).value), onkeydown: (e: KeyboardEvent) => e.stopPropagation() }) as HTMLInputElement;
  const btn = (l: string, fn: () => void, tip?: string) => h('button', { class: 'mini-btn', 'data-tip': tip, onclick: fn }, l);
  const body = h('div', { class: 'pe' },
    h('div', { class: 'pe-left' }, grid,
      h('div', { class: 'pe-tools' },
        btn('←', () => shift(-1, 0), 'Shift left (wraps around)'), btn('→', () => shift(1, 0), 'Shift right'), btn('↑', () => shift(0, -1), 'Shift up'), btn('↓', () => shift(0, 1), 'Shift down'),
        h('span', { class: 'grow' }),
        btn('Invert', () => { cells = Uint8Array.from(cells, v => (v ? 0 : 1)); refresh(); }),
        btn('Clear', () => { cells = new Uint8Array(n * n); refresh(); }))),
    h('div', { class: 'pe-right' },
      h('div', { class: 'form-label' }, 'Name'), nameIn,
      h('div', { class: 'pe-row' }, h('span', { class: 'form-label' }, 'Grid'), select(String(n), [6, 8, 10, 12, 16, 20, 24, 32].map(v => ({ v: String(v), l: `${v} × ${v}` })), v => resize(+v))),
      h('div', { class: 'pe-row' }, h('span', { class: 'form-label' }, 'Start from'), select('', [{ v: '', l: 'Choose…' }, ...Object.keys(STARTERS).map(k => ({ v: k, l: k }))], v => { if (!v) return; cells = new Uint8Array(n * n); STARTERS[v](n).forEach(i => { if (i >= 0 && i < n * n) cells[i] = 1; }); refresh(); })),
      h('div', { class: 'form-label' }, 'Cells'), segmented(shape, [{ v: 'square', l: 'Square' }, { v: 'round', l: 'Round' }], v => { shape = v; refresh(); }),
      h('div', { class: 'form-label' }, 'Mirror while painting'), segmented(sym, [{ v: 'none', l: 'Off' }, { v: 'x', l: '↔' }, { v: 'y', l: '↕' }, { v: 'xy', l: '4-way' }, { v: 'rot', l: 'Rotate' }], v => { sym = v; }),
      h('div', { class: 'form-label' }, 'Repeat'), segmented(repeat, [{ v: 'grid', l: 'Grid' }, { v: 'brick', l: 'Brick' }, { v: 'halfdrop', l: 'Half-drop' }], v => { repeat = v; refresh(); }),
      h('div', { class: 'form-label' }, 'Preview'), h('div', { class: 'pe-previews' }, preview, preview2)));
  buildGrid();
  const toFull = () => {
    const id = existing?.id || uid('pt');
    gridToPage(id, name.trim() || 'Pattern', n, cells, shape, repeat);
    dlg.close();
  };
  const dlg = modal(existing ? 'Edit Pattern' : 'New Pattern', body, [
    { label: 'Open in full editor', run: () => { toFull(); return false; } },
    { label: 'Cancel' },
    { label: existing ? 'Save' : 'Create', primary: true, run: () => {
      const b = build();
      const pat: CustomPattern = { id: existing?.id || uid('pt'), name: name.trim() || 'Pattern', vb: b.vb, body: b.body, colored: false, grid: { n, cells: Array.from(cells).join(''), shape, repeat } };
      savePattern(pat);
      onSave?.(pat);
    } },
  ], { wide: true });
}

export function savePattern(p: CustomPattern) {
  const list = store.doc.patterns || (store.doc.patterns = []);
  const i = list.findIndex(x => x.id === p.id);
  if (i >= 0) list[i] = p; else list.push(p);
  syncPatterns(list);
  store.commit(i >= 0 ? 'Edit pattern' : 'New pattern');
}
export function deletePattern(id: string) {
  store.doc.patterns = (store.doc.patterns || []).filter(p => p.id !== id);
  syncPatterns(store.doc.patterns);
  store.commit('Delete pattern');
}

/** Turns the selected artwork into a full-colour repeating tile. */
export function patternFromSelection() {
  if (!store.selection.length) { toast('Select the artwork to turn into a pattern'); return; }
  const b = store.selectionBounds(); if (!b) return;
  const side = Math.max(b.w, b.h);
  const box = { x: b.x + b.w / 2 - side / 2, y: b.y + b.h / 2 - side / 2, w: side, h: side };
  const svg = pageToSVG(store.doc, store.page, { bg: false, only: new Set(store.selection), box });
  const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
  const pat: CustomPattern = { id: uid('pt'), name: `Art pattern ${(store.doc.patterns?.length || 0) + 1}`, vb: [box.x, box.y, box.w, box.h], body: inner, colored: true };
  savePattern(pat);
  toast(`Saved “${pat.name}”. Pick it in any Pattern effect`);
  return pat;
}

/** Adds a Pattern effect using the given pattern to the selected objects. */
export function applyPattern(p: CustomPattern) {
  const sel = store.selected(); if (!sel.length) return;
  sel.forEach(i => { const e = newEffect('pattern'); e.p = { ...e.p, pattern: 'custom:' + p.id, mode: p.colored ? 'tile colours' : 'multiply', opacity: p.colored ? 1 : 0.6, size: p.colored ? 48 : 16 }; i.fx.push(e); });
  store.commit('Apply pattern'); store.emit('selection');
}


// ======================= pattern pages (full-editor pattern making) =======================
let returnPage: string | null = null;
/** A costume is an ordinary page (not a pattern tile, brush tip or symbol). */
export const isCostume = (p: Page) => !p.pattern && !p.brush && !p.symbol && !p.effect;
// remember where the user came from, so asset pages can always jump straight back
let curPage = '', prevPage = '', lastCostume = '';
store.on(w => {
  if (w !== 'pages' && w !== 'doc') return;
  const p = store.page; if (!p || p.id === curPage) return;
  prevPage = curPage; curPage = p.id;
  if (isCostume(p)) lastCostume = p.id;
});
const pageById = (id: string) => (id ? store.doc.pages.find(p => p.id === id) || null : null);
/** Where "Back" goes from a pattern/brush/symbol page: the page that opened it, else the last costume. */
export const patternReturnPage = () => {
  if (isCostume(store.page)) return null;
  const r = pageById(returnPage || '') || pageById(lastCostume) || store.doc.pages.find(isCostume) || null;
  return r && r.id !== store.page.id ? r : null;
};
export function backFromPattern() {
  const r = patternReturnPage();
  returnPage = null;
  if (r) store.setPage(store.doc.pages.indexOf(r));
}
/** Jumps between the current page and the one visited before it. */
export function togglePreviousPage() {
  const i = store.doc.pages.findIndex(p => p.id === prevPage);
  if (i < 0 || i === store.pageIdx) { toast('No previous page yet'); return; }
  store.setPage(i);
}
export function goToPage(id: string) {
  const i = store.doc.pages.findIndex(p => p.id === id);
  if (i < 0 || i === store.pageIdx) return;
  returnPage = store.page.id;
  store.setPage(i);
}
/** Makes the given page (costume) a live pattern tile and returns its pattern. */
export function pageToPattern(pageId = store.page.id, quiet = false): CustomPattern | null {
  const page = store.doc.pages.find(p => p.id === pageId); if (!page) return null;
  page.pattern = page.pattern || { repeat: 'grid', preview: false };
  const list = store.doc.patterns || (store.doc.patterns = []);
  let pat = list.find(p => p.page === page.id);
  if (!pat) { pat = { id: uid('pt'), name: page.name, vb: [0, 0, page.w, page.h], body: '', colored: true, page: page.id }; list.push(pat); }
  syncPatterns(list);
  store.commit('Use page as pattern');
  store.emit('pages');
  if (!quiet) toast(`“${page.name}” is now a pattern. Pick it under Fill → Pattern, or add it as a pattern layer`);
  return pat;
}
export function stopPagePattern(pageId = store.page.id) {
  const page = store.doc.pages.find(p => p.id === pageId); if (!page) return;
  delete page.pattern;
  store.commit('Stop using page as pattern'); store.emit('pages');
}
/** Creates an empty pattern page, opens it, and links it as a pattern. */
export function newPatternPage(size = 64, repeat: PatternRepeat = 'grid', items: Item[] = [], open = true): CustomPattern {
  const count = (store.doc.patterns || []).length + 1;
  const page = newPage(`Pattern ${count}`, size, size);
  page.pattern = { repeat, preview: true };
  page.layers[0].items.push(...items);
  store.doc.pages.push(page);
  const pat = pageToPattern(page.id, true)!;
  if (open) { goToPage(page.id); toast('Draw your tile with any tool. Art crossing an edge wraps around'); }
  return pat;
}
/** Opens a pattern for editing: page-linked ones open in the main editor. */
export function editPattern(id: string) {
  const cp = (store.doc.patterns || []).find(p => p.id === id); if (!cp) return;
  if (cp.page) { goToPage(cp.page); return; }
  if (cp.grid) { patternEditor(cp); return; }
  // older art patterns: move their artwork onto a pattern page so it can be edited with every tool
  const page = newPage(cp.name, Math.round(cp.vb[2]) || 64, Math.round(cp.vb[3]) || 64);
  page.pattern = { repeat: 'grid', preview: true };
  store.doc.pages.push(page);
  goToPage(page.id);
  importSVG(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${cp.vb.join(' ')}" width="${cp.vb[2]}" height="${cp.vb[3]}"><g transform="translate(${-cp.vb[0]} ${-cp.vb[1]})">${cp.body}</g></svg>`, cp.name);
  cp.page = page.id; cp.body = ''; delete cp.grid;
  syncPatterns(store.doc.patterns);
  store.commit('Edit pattern');
}
/** Turns a painted cell tile into an editable pattern page. */
function gridToPage(id: string, name: string, n: number, cells: Uint8Array, shape: 'square' | 'round', repeat: PatternRepeat) {
  const k = 8;
  const sub = [] as { closed: boolean; pts: any[] }[];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!cells[y * n + x]) continue;
    const X = x * k, Y = y * k;
    if (shape === 'square') sub.push({ closed: true, pts: [[X, Y], [X + k, Y], [X + k, Y + k], [X, Y + k]].map(([a, b]) => ({ x: a, y: b, ix: 0, iy: 0, ox: 0, oy: 0 })) });
    else { const r = k * 0.48, cx = X + k / 2, cy = Y + k / 2, q = r * 0.5523; sub.push({ closed: true, pts: [
      { x: cx, y: cy - r, ix: -q, iy: 0, ox: q, oy: 0 }, { x: cx + r, y: cy, ix: 0, iy: -q, ox: 0, oy: q },
      { x: cx, y: cy + r, ix: q, iy: 0, ox: -q, oy: 0 }, { x: cx - r, y: cy, ix: 0, iy: q, ox: 0, oy: -q }] }); }
  }
  const art = newPath(sub as any, solid('#2b2d42ff'), NONE, 0, 'Tile art');
  const page = newPage(name, n * k, n * k);
  page.pattern = { repeat, preview: true };
  if (sub.length) page.layers[0].items.push(art);
  store.doc.pages.push(page);
  const list = store.doc.patterns || (store.doc.patterns = []);
  const existing = list.find(p => p.id === id);
  if (existing) { existing.page = page.id; existing.body = ''; existing.colored = true; delete existing.grid; existing.name = name; }
  else list.push({ id, name, vb: [0, 0, n * k, n * k], body: '', colored: true, page: page.id });
  syncPatterns(list);
  store.commit('Pattern to full editor');
  goToPage(page.id);
}
/** Copies the selected artwork onto a new pattern page (editable later with every tool). */
export function patternFromSelectionPage() {
  if (!store.selection.length) { toast('Select the artwork to turn into a pattern'); return; }
  const b = store.selectionBounds(); if (!b) return;
  const side = Math.ceil(Math.max(b.w, b.h) + 8);
  const ox = b.x + b.w / 2 - side / 2, oy = b.y + b.h / 2 - side / 2;
  const items = sortedItems(withClipRuns(store.selection)).map(f => {
    const c = cloneItem(f.item);
    applyTransform(c, store.parentMatrix(f.item.id), false);
    applyTransform(c, translate(-ox, -oy), false);
    return c;
  });
  const pat = newPatternPage(side, 'grid', items, false);
  toast(`Saved pattern “${store.doc.pages.find(p => p.id === pat.page)?.name}”. Pick it under Fill → Pattern or as a pattern layer`);
  return pat;
}

// ======================= pattern layers on objects =======================
/** The pattern paint used by the Pattern Brush and for new pattern layers. */
export function currentPattern(): PatternPaint {
  if (store.fill.t === 'pattern') return JSON.parse(JSON.stringify(store.fill));
  const o = store.opts as any;
  return o.patternPaint ? JSON.parse(JSON.stringify(o.patternPaint)) : defaultPatternPaint();
}
/** Adds a pattern layer (a clipped, pattern-filled object) on top of each selected object. */
export function addPatternLayer(paint: PatternPaint = currentPattern()) {
  const bases = store.selected().filter(i => !i.clip);
  if (!bases.length) { toast('Select an object to put a pattern layer on'); return []; }
  const made: string[] = [];
  for (const base of bases) {
    const f = store.find(base.id); if (!f) continue;
    const b = store.bounds(base.id); if (!b) continue;
    const P = store.parentMatrix(base.id);
    const pad = 4;
    const corners = [[b.x - pad, b.y - pad], [b.x + b.w + pad, b.y - pad], [b.x + b.w + pad, b.y + b.h + pad], [b.x - pad, b.y + b.h + pad]];
    const Pi = invM(P);
    const pts = corners.map(([x, y]) => ({ x: Pi[0] * x + Pi[2] * y + Pi[4], y: Pi[1] * x + Pi[3] * y + Pi[5], ix: 0, iy: 0, ox: 0, oy: 0 }));
    const layer = newPath([{ closed: true, pts }], JSON.parse(JSON.stringify(paint)), NONE, 0, 'Pattern layer');
    layer.clip = true;
    const run = (() => { let i = f.index + 1; while (i < f.parent.length && f.parent[i].clip) i++; return i; })();
    f.parent.splice(run, 0, layer);
    made.push(layer.id);
  }
  store.commit('Add pattern layer');
  store.emit('selection');
  return made;
}
/** Pattern layers stacked on an object (its clipped items that are filled with a pattern). */
export function patternLayersOf(id: string) {
  const f = store.find(id); if (!f || f.item.clip) return [];
  const out = [] as Item[];
  for (let i = f.index + 1; i < f.parent.length && f.parent[i].clip; i++) { const c = f.parent[i]; if (c.type === 'path' && c.fill.t === 'pattern') out.push(c); }
  return out;
}

// ======================= costume brushes =======================
/** Makes a page (costume) usable as a brush tip and selects it. */
export function pageToBrush(pageId = store.page.id, quiet = false) {
  const page = store.doc.pages.find(p => p.id === pageId); if (!page) return;
  page.brush = true;
  store.opts.brushTip = 'brush:' + page.id; store.opts.brushNib = 'round';
  store.savePrefs();
  store.commit('Use page as brush'); store.emit('pages'); store.emit('opts');
  if (!quiet) toast(`“${page.name}” is now a brush tip. Pick the Brush and paint with it`);
}
export function stopPageBrush(pageId = store.page.id) {
  const page = store.doc.pages.find(p => p.id === pageId); if (!page) return;
  delete page.brush;
  if (store.opts.brushTip === 'brush:' + page.id) store.opts.brushTip = 'round';
  store.commit('Stop using page as brush'); store.emit('pages'); store.emit('opts');
}
/** Creates an empty brush page and opens it for drawing the tip. */
export function newBrushPage(size = 64) {
  const page = newPage(`Brush ${store.doc.pages.filter(p => p.brush).length + 1}`, size, size);
  page.brush = true;
  store.doc.pages.push(page);
  store.opts.brushTip = 'brush:' + page.id; store.opts.brushNib = 'round'; store.savePrefs();
  store.commit('New brush page');
  goToPage(page.id);
  toast('Draw your brush tip. Strokes made with it update when you edit this page');
}
export const brushPages = () => store.doc.pages.filter(p => p.brush);

/** Copies the selected artwork onto a new brush page and starts painting with it (you stay on this costume). */
export function brushFromSelection() {
  if (!store.selection.length) { toast('Select the artwork to turn into a brush tip'); return; }
  const b = store.selectionBounds(); if (!b) return;
  const side = Math.ceil(Math.max(b.w, b.h) + 4);
  const ox = b.x + b.w / 2 - side / 2, oy = b.y + b.h / 2 - side / 2;
  const items = sortedItems(withClipRuns(store.selection)).map(f => {
    const c = cloneItem(f.item);
    applyTransform(c, store.parentMatrix(f.item.id), false);
    applyTransform(c, translate(-ox, -oy), false);
    return c;
  });
  const page = newPage(`Brush ${store.doc.pages.filter(p => p.brush).length + 1}`, side, side);
  page.brush = true;
  page.layers[0].items.push(...items);
  store.doc.pages.push(page);
  store.opts.brushTip = 'brush:' + page.id; store.opts.brushNib = 'round'; store.savePrefs();
  store.commit('Brush from selection'); store.emit('pages'); store.emit('opts');
  store.setTool('brush');
  toast(`Saved brush tip “${page.name}”. You're painting with it now`);
}
/** Turns the current page into a plain costume again (stops it being a pattern, brush or symbol). */
export function makeCostume(pageId = store.page.id) {
  const page = store.doc.pages.find(p => p.id === pageId); if (!page) return;
  delete page.pattern; delete page.brush; delete page.symbol; delete page.effect;
  if (store.opts.brushTip === 'brush:' + page.id) store.opts.brushTip = 'round';
  store.commit('Make costume'); store.emit('pages'); store.emit('opts');
}
