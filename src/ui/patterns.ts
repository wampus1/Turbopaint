import { h, segmented, select } from './dom';
import { modal } from './dialogs';
import { store } from '../store';
import { CustomPattern, uid } from '../model';
import { customTileSvg, svgUrl, newEffect, syncPatterns } from '../effects';
import { pageToSVG } from '../render';
import { toast } from '../ops';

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
  return { vb: [0, 0, W, W], body: `<path d="${d}" fill="#000" shape-rendering="${shape === 'square' ? 'crispEdges' : 'auto'}"/>` };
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
  modal(existing ? 'Edit Pattern' : 'New Pattern', body, [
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
