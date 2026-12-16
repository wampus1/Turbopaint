// Radial quick menus ("marking menus"): hold the left button still on the canvas for the current tool's modes and
// settings, press the right button for project-wide ones. Flick towards a slice and let go to pick it, or let
// go in the middle to keep the wheel open and click a slice. Esc, a click outside or the middle closes it.
import { store } from '../store';
import { run, commands } from '../commands';
import { tools, toolOrder } from '../tools/tool';
import { I } from './icons';
import { requestOverlay, setViewRotation, viewRotation, preDown } from '../canvas';
import type { PEvt } from '../tools/tool';
import { sampleVisible } from '../tools/shapes';
import { normHex } from '../color';
import { toast } from '../ops';

export interface WheelItem {
  /** stable id (saved in custom wheel layouts) */
  id?: string;
  label: string | (() => string);
  icon?: string;
  /** shown as switched on (a toggle) */
  on?: () => boolean;
  run: () => void;
  /** stays open after use (steppers like bigger / smaller) */
  keep?: boolean;
  /** greyed out and not pickable */
  off?: () => boolean;
}

const R0 = 38; // inner radius (px); the outer radius grows with the number of slices
let R = 124;
let el: HTMLDivElement | null = null;
let state: { items: WheelItem[]; cx: number; cy: number; hover: number; sticky: boolean; button: number; moved: boolean; title: string; at: number } | null = null;
/** Released sooner than this after opening (and not moved): a click, so the wheel stays open to click in. */
const CLICK_MS = 300;

export const wheelOpen = () => !!el;

function labelOf(it: WheelItem) { return typeof it.label === 'function' ? it.label() : it.label; }
/** Slice index under a screen point, or -1 in the middle / far outside. */
function sliceAt(x: number, y: number): number {
  if (!state) return -1;
  const dx = x - state.cx, dy = y - state.cy, d = Math.hypot(dx, dy);
  if (d < R0 || d > R * 1.9) return -1;
  const n = state.items.length, step = (Math.PI * 2) / n;
  // slice 0 is centred straight up, then clockwise
  let a = Math.atan2(dy, dx) + Math.PI / 2 + step / 2;
  a = ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const i = Math.floor(a / step) % n;
  return state.items[i].off?.() ? -1 : i;
}
/**
 * Draws the wheel; once it's up, only the slices' states are updated (rebuilding it restarted its pop-in
 * animation, so the wheel flashed every time the pointer crossed into another slice).
 */
function draw() {
  if (!el || !state) return;
  const sl = el.querySelectorAll<SVGPathElement>('.wsl'), lb = el.querySelectorAll<HTMLElement>('.wlab');
  if (sl.length !== state.items.length || lb.length !== state.items.length) {
    el.innerHTML = wheelMarkup(state.items, state.hover, state.title, R, state.cx, state.cy);
    return;
  }
  state.items.forEach((it, i) => {
    const hot = i === state!.hover, on = !!it.on?.(), dis = !!it.off?.();
    for (const e of [sl[i], lb[i]]) { e.classList.toggle('hot', hot); e.classList.toggle('on', on); e.classList.toggle('dis', dis); }
    const t = lb[i].lastElementChild, txt = labelOf(it); // labels can change (a toggle that stays open)
    if (t && t.textContent !== txt) t.textContent = txt;
  });
}
/** The wheel's markup (also used for the preview in the wheel settings). */
export function wheelMarkup(items: WheelItem[], hover: number, title: string, R: number, cx: number, cy: number, still = false): string {
  const n = items.length, step = (Math.PI * 2) / n;
  const P = (a: number, r: number) => `${(R + Math.cos(a) * r).toFixed(1)} ${(R + Math.sin(a) * r).toFixed(1)}`;
  let svg = `<svg width="${R * 2}" height="${R * 2}" viewBox="0 0 ${R * 2} ${R * 2}">`;
  items.forEach((it, i) => {
    const a0 = -Math.PI / 2 - step / 2 + i * step + 0.012, a1 = a0 + step - 0.024, big = step > Math.PI ? 1 : 0;
    const d = `M${P(a0, R0 + 3)}L${P(a0, R - 2)}A${R - 2} ${R - 2} 0 ${big} 1 ${P(a1, R - 2)}L${P(a1, R0 + 3)}A${R0 + 3} ${R0 + 3} 0 ${big} 0 ${P(a0, R0 + 3)}Z`;
    svg += `<path d="${d}" class="wsl${i === hover ? ' hot' : ''}${it.on?.() ? ' on' : ''}${it.off?.() ? ' dis' : ''}"/>`;
  });
  svg += `<circle cx="${R}" cy="${R}" r="${R0}" class="wmid"/></svg>`;
  const labels = items.map((it, i) => {
    const a = -Math.PI / 2 + i * step, r = (R + R0) / 2 + 6;
    const x = R + Math.cos(a) * r, y = R + Math.sin(a) * r;
    // as wide as the slice allows at that radius (labels never run into the next slice)
    const w = Math.max(50, Math.min(84, step * r - 8));
    return `<div class="wlab${i === hover ? ' hot' : ''}${it.on?.() ? ' on' : ''}${it.off?.() ? ' dis' : ''}" style="left:${x}px;top:${y}px;width:${w.toFixed(0)}px">${it.icon ? `<span class="wic">${it.icon}</span>` : ''}<span>${esc(labelOf(it))}</span></div>`;
  }).join('');
  return `<div class="wheel${still ? ' still' : ''}" style="left:${cx - R}px;top:${cy - R}px;width:${R * 2}px;height:${R * 2}px">${svg}${labels}<div class="wtitle" style="left:${R}px;top:${R}px">${esc(title)}</div></div>`;
}
export const wheelRadius = (n: number) => (n > 10 ? 158 : n > 8 ? 142 : 124);
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' } as any)[c]);

function pick(i: number) {
  if (!state) return;
  const it = state.items[i]; if (!it || it.off?.()) return;
  const keep = it.keep;
  if (!keep) close();
  try { it.run(); } catch (err) { console.error(err); }
  store.emit('opts'); requestOverlay();
  if (keep && state) { state.sticky = true; draw(); }
}
export function closeWheel() { close(); }
function close() {
  if (!el) return;
  el.remove(); el = null; state = null;
  window.removeEventListener('pointermove', onMove, true);
  window.removeEventListener('pointerup', onUp, true);
  window.removeEventListener('mouseup', onUp, true);
  window.removeEventListener('keyup', onKeyUp, true);
  window.removeEventListener('pointerdown', onDown, true);
  window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('wheel', onWheel, true);
}
function onMove(e: PointerEvent) {
  lastXY = { x: e.clientX, y: e.clientY };
  if (!state) return;
  if (Math.hypot(e.clientX - state.cx, e.clientY - state.cy) > R0) state.moved = true;
  const h = sliceAt(e.clientX, e.clientY);
  if (h !== state.hover) { state.hover = h; draw(); }
}
/** The button that opened the wheel was let go. */
function release(x: number, y: number) {
  if (!state || state.sticky) return;
  // a flick or a hold: let go over a slice picks it
  const h = sliceAt(x, y);
  if (h >= 0 && state.moved) { pick(h); return; }
  // a quick click keeps the wheel open, to click a slice; held and let go in the middle closes it
  // (the left-button wheel opens by holding still, so letting go soon after it appears counts as the click)
  if (performance.now() - state.at < (state.button === 0 ? 700 : CLICK_MS) && !state.moved) { state.sticky = true; draw(); }
  else close();
}
function onUp(e: PointerEvent | MouseEvent) {
  // (pointerup, and mouseup too: the side buttons don't always send a pointerup)
  if (!state || state.sticky || e.button !== state.button) return;
  e.stopPropagation(); e.preventDefault();
  release(e.clientX, e.clientY);
}
/** Mouse drivers that send the side buttons as Browser Back / Forward keys. */
export const SIDE_KEYS: Record<string, number> = { BrowserBack: 3, BrowserForward: 4 };
let lastXY = { x: 0, y: 0 };
function onKeyUp(e: KeyboardEvent) {
  if (!state || SIDE_KEYS[e.key] !== state.button) return;
  e.preventDefault(); e.stopPropagation();
  release(lastXY.x, lastXY.y);
}
function onDown(e: PointerEvent) {
  if (!state || !state.sticky) return;
  e.stopPropagation(); e.preventDefault();
  const h = sliceAt(e.clientX, e.clientY);
  if (h >= 0) pick(h); else close();
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); return; }
  // a side button sent as a key: held keys repeat, which must not reopen the wheel
  if (state && SIDE_KEYS[e.key]) {
    e.stopPropagation(); e.preventDefault();
    if (!e.repeat && state.sticky) close(); // pressed again while open: close it
  }
}
function onWheel() { close(); }

/** Opens a wheel centred on a screen point (kept on screen). */
export function openWheel(x: number, y: number, items: WheelItem[], title: string, button: number) {
  // the same button asking again while its wheel has just opened (repeated events from some mice and
  // drivers): keep the wheel that's open, instead of closing and reopening it (a flicker)
  if (state && el && state.button === button && !state.sticky) return;
  close();
  if (!items.length) return;
  R = wheelRadius(items.length);
  const m = R + 8;
  const cx = Math.max(m, Math.min(window.innerWidth - m, x)), cy = Math.max(m, Math.min(window.innerHeight - m, y));
  el = document.createElement('div');
  el.className = 'wheel-layer';
  el.addEventListener('contextmenu', e => e.preventDefault());
  document.body.appendChild(el);
  state = { items: items.slice(0, 12), cx, cy, hover: -1, sticky: false, button, moved: Math.hypot(x - cx, y - cy) > R0, title, at: performance.now() };
  lastXY = { x, y };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
  window.addEventListener('mouseup', onUp, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('pointerdown', onDown, true);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('wheel', onWheel, true);
  draw();
}

// ---------------------------------------------------------------------------------------------------------
// What the wheels hold
// ---------------------------------------------------------------------------------------------------------
const o = () => store.opts as any;
const save = () => { store.savePrefs(); store.emit('opts'); };
const flip = (k: string, label: string, icon?: string): WheelItem => ({ id: 'opt:' + k, label, icon, on: () => !!o()[k], run: () => { o()[k] = !o()[k]; save(); } });
/** A setting that steps through a list of values (the label shows the current one). */
const cycle = (k: string, vals: [any, string][], prefix = ''): WheelItem => ({
  id: 'cycle:' + k,
  label: () => prefix + (vals.find(v => v[0] === o()[k])?.[1] ?? (o()[k] === undefined ? vals[0][1] : String(o()[k]))),
  run: () => { const i = vals.findIndex(v => v[0] === o()[k]); o()[k] = vals[(i + 1) % vals.length][0]; save(); toast((prefix || '') + vals[(i + 1) % vals.length][1]); },
});
const step = (k: string, d: number, min: number, max: number, label: string, icon?: string): WheelItem => ({
  id: `step:${k}:${d > 0 ? 'up' : 'down'}`, label, icon, keep: true, run: () => { o()[k] = Math.max(min, Math.min(max, +(((o()[k] ?? 0) + d).toFixed(2)))); save(); },
});
const cmd = (id: string, label: string, icon?: string, keep = false): WheelItem => ({ id: 'cmd:' + id, label, icon, run: () => run(id), keep });
const symm: WheelItem = cycle('symmetry', [['off', 'No symmetry'], ['x', 'Mirror ↔'], ['y', 'Mirror ↕'], ['xy', 'Quad'], ['radial', 'Radial']]);
const hasSel = () => store.selection.length > 0;

/*
 * Layout: slices go clockwise from the top. Every tool's wheel keeps the same directions for the things you
 * reach for most, so a flick becomes muscle memory: right = bigger, left = smaller, down = pick a colour (or the
 * main back/forth action), up = the tool's main mode. The diagonals hold the next most used settings.
 * 8 slices: 0 up, 1 up-right, 2 right, 3 down-right, 4 down, 5 down-left, 6 left, 7 up-left.
 */
const W8 = (n: WheelItem, ne: WheelItem, e: WheelItem, se: WheelItem, s: WheelItem, sw: WheelItem, w: WheelItem, nw: WheelItem) => [n, ne, e, se, s, sw, w, nw];
const W4 = (n: WheelItem, e: WheelItem, s: WheelItem, w: WheelItem) => [n, e, s, w];

/** One click on the canvas picks the colour you see there (fill, or outline for line tools). */
const pickColour = (which: 'fill' | 'stroke' = 'fill'): WheelItem => ({
  id: 'pick:' + which, label: which === 'fill' ? 'Pick colour' : 'Pick outline colour', icon: I.eyedropper,
  run: () => {
    toast('Click anywhere to pick a colour');
    const h = (e: PEvt) => {
      const i = preDown.indexOf(h); if (i >= 0) preDown.splice(i, 1);
      void sampleVisible(e).then(c => {
        if (!c) return;
        const p = { t: 'solid' as const, c: normHex(c) };
        if (which === 'stroke') { store.stroke = p; if (!store.strokeWidth) store.strokeWidth = 2; } else store.fill = p;
        store.pushRecent(p.c); store.emit('paint');
      });
      return true;
    };
    preDown.push(h);
  },
});
/** The colour used before the current one (from the recent colours), for flipping between two. */
const lastColour = (which: 'fill' | 'stroke' = 'fill'): WheelItem => ({
  id: 'last:' + which, label: 'Last colour', off: () => store.recentColors.length < 2,
  run: () => { const cur = normHex(((which === 'fill' ? store.fill : store.stroke) as any).c || ''); const c = store.recentColors.find(x => x !== cur); if (!c) return; const p = { t: 'solid' as const, c }; if (which === 'fill') store.fill = p; else store.stroke = p; store.pushRecent(c); store.emit('paint'); },
});
const swapColours: WheelItem = { id: 'swap', label: 'Swap fill ↔ outline', icon: I.swap, run: () => run('color.swap') };
/** Switch tools from the wheel, remembering where you came from (for "Back to …"). */
let prevTool = 'brush';
const toTool = (id: string, label = tools[id]?.label || id): WheelItem => ({ id: 'tool:' + id, label, icon: tools[id]?.icon, run: () => { prevTool = store.tool; store.setTool(id); } });
const backTool = (): WheelItem => ({ id: 'back', label: `Back to ${tools[prevTool]?.label || 'Brush'}`, icon: tools[prevTool]?.icon, run: () => { const t = prevTool; prevTool = store.tool; store.setTool(t); } });
/** Outline width steppers (line, pen, shapes). */
const width = (d: number, label: string): WheelItem => ({ id: `width:${d > 0 ? 'up' : 'down'}`, label, keep: true, run: () => { store.strokeWidth = Math.max(0, Math.min(200, +(store.strokeWidth + d).toFixed(2))); store.emit('paint'); toast(`Outline ${store.strokeWidth} px`); } });
/** Scratch's filled / outlined shape modes: no fill and an outline, or the fill back. */
let keptFill: any = null;
const filledToggle: WheelItem = {
  id: 'filled', label: () => (store.fill.t === 'none' ? 'Outlined' : 'Filled'), on: () => store.fill.t !== 'none',
  run: () => {
    if (store.fill.t !== 'none') { keptFill = store.fill; store.fill = { t: 'none' }; if (store.stroke.t === 'none') store.stroke = { t: 'solid', c: '#000000ff' }; if (!store.strokeWidth) store.strokeWidth = 4; }
    else store.fill = keptFill || { t: 'solid', c: '#9966ffff' };
    store.emit('paint');
  },
};
/** The four shape tools on the four directions; the current one shows as on (Polygon cycles its kinds). */
const shapeTool = (id: 'rect' | 'ellipse' | 'polygon' | 'star'): WheelItem => ({
  id: 'shape:' + id, label: () => (id === 'polygon' && store.tool === 'polygon' && o().polyKind && o().polyKind !== 'polygon' ? ({ arrow: 'Arrow', bubble: 'Speech bubble', heart: 'Heart' } as any)[o().polyKind] : tools[id]?.label || id),
  icon: tools[id]?.icon, on: () => store.tool === id,
  run: () => {
    if (id === 'polygon' && store.tool === 'polygon') { const k = ['polygon', 'arrow', 'bubble', 'heart'], i = k.indexOf(o().polyKind || 'polygon'); o().polyKind = k[(i + 1) % k.length]; save(); return; }
    store.setTool(id);
  },
});
const selText = () => store.selected().filter(i => i.type === 'text') as any[];
const smoothing = (k: string): WheelItem => cycle(k, [[0.2, 'Low'], [0.5, 'Medium'], [0.8, 'High']], 'Smoothing: ');
const none: WheelItem = { id: 'empty', label: '', off: () => true, run: () => {} };

function toolItems(t: string): WheelItem[] {
  switch (t) {
    case 'brush': return W8(flip('brushMerge', 'Merge shapes'), smoothing('brushSmoothing'), step('brushSize', 2, 0.25, 500, 'Bigger'), flip('brushInside', 'Draw inside'),
      pickColour(), toTool('eraser', 'Eraser'), step('brushSize', -2, 0.25, 500, 'Smaller'), flip('brushPressure', 'Pressure', I.pressure));
    case 'pencil': return W8(smoothing('pencilSmoothing'), flip('pencilFill', 'Fill closed'), step('pencilWidth', 0.5, 0.25, 200, 'Thicker'), symm,
      pickColour('stroke'), toTool('eraser', 'Eraser'), step('pencilWidth', -0.5, 0.25, 200, 'Thinner'), flip('brushPressure', 'Pressure', I.pressure));
    case 'eraser': return W8(cycle('eraserWhat', [['all', 'Erase everything'], ['lines', 'Lines only'], ['fills', 'Fills only']]), cycle('eraserMode', [['shapes', 'Active layer'], ['all', 'All layers']]), step('eraserSize', 2, 1, 500, 'Bigger'), symm,
      backTool(), toTool('knife', 'Knife'), step('eraserSize', -2, 1, 500, 'Smaller'), { ...cmd('edit.deselect', 'Erase everywhere'), off: () => !hasSel() });
    case 'select': return W8(cmd('edit.paste', 'Paste', I.paste), { ...cmd('obj.front', 'To front', I.front), off: () => !hasSel() }, { ...cmd('obj.flipH', 'Flip ↔', I.flipH), off: () => !hasSel() }, { ...cmd('obj.back', 'To back', I.back), off: () => !hasSel() },
      { ...cmd('edit.delete', 'Delete', I.trash), off: () => !hasSel() },
      { label: () => (store.selection.length === 1 && store.selected()[0].type === 'group' ? 'Ungroup' : 'Group'), icon: I.group, off: () => !hasSel(), run: () => run(store.selection.length === 1 && store.selected()[0].type === 'group' ? 'obj.ungroup' : 'obj.group') },
      cmd('edit.selectAll', 'Select all'), { ...cmd('edit.duplicate', 'Duplicate', I.duplicate), off: () => !hasSel() });
    case 'direct': return W8(cmd('path.smoothPts', 'Smooth points'), cmd('path.joinEnds', 'Join ends'), { label: 'Delete points', icon: I.trash, run: () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' })) }, cmd('path.close', 'Close / open'),
      cmd('path.corner', 'Corner points'), flip('lassoSelect', 'Lasso', I.lasso), { label: 'All points', run: () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', ctrlKey: true })) }, cmd('path.splitAt', 'Split at point'));
    case 'fill': return W8(cycle('fillMode', [['fill', 'Fill'], ['stroke', 'Outline']]), swapColours, cycle('fillGap', [[0, 'none'], [3, '3 px'], [6, '6 px'], [10, '10 px'], [16, '16 px']], 'Gaps: '), toTool('gradient', 'Gradient'),
      pickColour(), lastColour(), flip('fillRegion', 'Overlap regions'), { label: 'Fill background', run: () => { store.page.bg = store.fill.t === 'solid' ? store.fill.c : null; store.commit('Background'); } });
    case 'text': {
      const setSel = (f: (t: any) => void, label: string) => { selText().forEach(f); store.commit(label); };
      return W8({ label: 'Bold', on: () => selText().some(t => t.weight >= 700), off: () => !selText().length, run: () => { const b = !selText().some(t => t.weight >= 700); setSel(t => (t.weight = b ? 700 : 400), 'Bold'); } },
        { label: () => 'Align: ' + ({ start: 'left', middle: 'centre', end: 'right' } as any)[selText()[0]?.align || 'start'], off: () => !selText().length, run: () => { const n = ({ start: 'middle', middle: 'end', end: 'start' } as any)[selText()[0]?.align || 'start']; setSel(t => (t.align = n), 'Text align'); } },
        { label: 'Bigger', keep: true, run: () => { o().textSize = Math.min(800, o().textSize + 4); selText().forEach(t => (t.size = Math.min(800, t.size + 4))); if (selText().length) store.commit('Font size'); save(); } },
        { ...cmd('text.title', 'Title style'), off: () => !selText().length },
        pickColour(),
        { ...cmd('text.toShapes', 'To shapes'), off: () => !selText().length },
        { label: 'Smaller', keep: true, run: () => { o().textSize = Math.max(4, o().textSize - 4); selText().forEach(t => (t.size = Math.max(4, t.size - 4))); if (selText().length) store.commit('Font size'); save(); } },
        { label: 'Italic', on: () => selText().some(t => t.italic), off: () => !selText().length, run: () => { const v = !selText().some(t => t.italic); setSel(t => (t.italic = v), 'Italic'); } });
    }
    case 'line': return W8(flip('lineArrowEnd', 'Arrow end'), cycle('arrowStyle', [['open', 'Open head'], ['triangle', 'Triangle head'], ['dot', 'Dot head'], ['bar', 'Bar head']]), width(1, 'Thicker'), cycle('lineDash', [['solid', 'Solid'], ['dash', 'Dashed'], ['dot', 'Dotted']]),
      pickColour('stroke'), flip('lineAttach', 'Attach'), width(-1, 'Thinner'), flip('lineArrowStart', 'Arrow start'));
    case 'pen': return W8(cycle('penCurve', [[false, 'Corners'], [true, 'Curve']]), cycle('lineDash', [['solid', 'Solid'], ['dash', 'Dashed'], ['dot', 'Dotted']]), width(1, 'Thicker'), filledToggle,
      pickColour('stroke'), symm, width(-1, 'Thinner'), toTool('direct', 'Reshape'));
    case 'rect': case 'ellipse': case 'polygon': case 'star': {
      // the four shapes on the four directions; the diagonals adjust the current one
      const more = t === 'rect' ? step('rectRadius', 4, 0, 1000, 'Rounder') : t === 'polygon' ? step('polySides', 1, 3, 64, 'More sides') : t === 'star' ? step('starPoints', 1, 3, 64, 'More points') : width(1, 'Thicker outline');
      const less = t === 'rect' ? step('rectRadius', -4, 0, 1000, 'Sharper') : t === 'polygon' ? step('polySides', -1, 3, 64, 'Fewer sides') : t === 'star' ? step('starPoints', -1, 3, 64, 'Fewer points') : width(-1, 'Thinner outline');
      return W8(shapeTool('rect'), more, shapeTool('ellipse'), filledToggle, shapeTool('polygon'), pickColour(), shapeTool('star'), less);
    }
    case 'eyedropper': return W4(cycle('eyedropVisible', [[true, 'What you see'], [false, 'Object paint']]), cycle('eyedropArea', [[1, '1 px'], [3, '3×3 average'], [5, '5×5 average'], [9, '9×9 average']]),
      'EyeDropper' in window ? { label: 'From screen', icon: I.eyedropper, run: async () => { try { const r = await new (window as any).EyeDropper().open(); const c = normHex(r.sRGBHex); store.fill = { t: 'solid', c }; store.pushRecent(c); store.emit('paint'); } catch { /* cancelled */ } } } : lastColour(),
      backTool());
    case 'shade': return W8(cycle('shadeMode', [['shadow', 'Shadow'], ['light', 'Light'], ['auto', 'Auto']]), step('shadeAmount', 0.05, 0.05, 1, 'Stronger'), step('shadeSize', 3, 1, 500, 'Bigger'), flip('shadeAcross', 'Across shapes'),
      cycle('shadeStyle', [['solid', 'Solid'], ['hatch', 'Hatched'], ['crosshatch', 'Cross-hatched'], ['dots', 'Dots'], ['stipple', 'Stipple']]), flip('shadeUnified', 'Unified tone'), step('shadeSize', -3, 1, 500, 'Smaller'), step('shadeAmount', -0.05, 0.05, 1, 'Softer'));
    case 'spray': return W8(flip('sprayClip', 'Inside shape'), step('sprayDensity', 2, 1, 60, 'Denser'), step('spraySize', 4, 2, 500, 'Bigger'), flip('sprayShade', 'Shade tone'),
      pickColour(), step('sprayDensity', -2, 1, 60, 'Sparser'), step('spraySize', -4, 2, 500, 'Smaller'), step('sprayDot', 0.5, 0.3, 40, 'Bigger dots'));
    case 'lassoFill': return W4(cycle('lassoStraight', [[false, 'Freehand'], [true, 'Straight']]), flip('lassoClip', 'Shade inside shapes'), pickColour(), lastColour());
    case 'colorSpot': return W4(cycle('spotBlend', [['normal', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['soft-light', 'Soft light']]), step('spotSoft', 0.1, 0.1, 1.5, 'Softer'), pickColour(), step('spotSoft', -0.1, 0.1, 1.5, 'Harder'));
    case 'patternBrush': return W4(flip('patFollow', 'Follow stroke'), step('brushSize', 2, 0.25, 500, 'Bigger'), flip('shadeAcross', 'Across shapes'), step('brushSize', -2, 0.25, 500, 'Smaller'));
    case 'gradient': {
      const gsel = () => store.selected().filter(i => (i.type === 'path' || i.type === 'text') && ((i as any).fill.t === 'linear' || (i as any).fill.t === 'radial')) as any[];
      return W4(cycle('gradientType', [['linear', 'Linear'], ['radial', 'Radial']]),
        { label: 'Reverse', off: () => !gsel().length, run: () => { gsel().forEach(i => { i.fill.stops = i.fill.stops.map((s: any) => ({ ...s, o: 1 - s.o })); }); store.commit('Reverse gradient'); } },
        pickColour(),
        { label: 'Solid again', off: () => !gsel().length, run: () => { gsel().forEach(i => { const st = [...i.fill.stops].sort((a: any, b: any) => a.o - b.o)[0]; i.fill = { t: 'solid', c: st.c }; }); store.commit('Remove gradient'); } });
    }
    case 'blend': return W4(none, step('blendSteps', 1, 1, 100, 'More steps'), none, step('blendSteps', -1, 1, 100, 'Fewer steps'));
    case 'smooth': return W8(cycle('smoothMode', [['smooth', 'Smooth'], ['simplify', 'Simplify']]), step('smoothStrength', 0.1, 0.05, 1, 'Stronger'), step('smoothSize', 4, 4, 400, 'Bigger'), none,
      flip('smoothKeepCorners', 'Keep corners'), none, step('smoothSize', -4, 4, 400, 'Smaller'), step('smoothStrength', -0.1, 0.05, 1, 'Gentler'));
    case 'knife': return W4(cycle('knifeGap', [[0, 'No gap'], [2, 'Gap 2 px'], [6, 'Gap 6 px'], [12, 'Gap 12 px']]), toTool('shapeBuilder', 'Shape Builder'), backTool(), toTool('eraser', 'Eraser'));
    case 'shapeBuilder': return W4(cycle('sbPaint', [[false, 'Merge'], [true, 'Paint']]), toTool('knife', 'Knife'), pickColour(), backTool());
    case 'perspective': return W4({ label: 'Show guides', on: () => !!store.page.persp?.on, run: () => { const p = store.page.persp; if (p) { p.on = !p.on; store.commit('Perspective guides'); } } }, flip('perspSnap', 'Snap lines'), { ...cmd('obj.perspPlane', 'Selection onto plane'), off: () => !hasSel() }, flip('perspAssist', 'Assist strokes'));
    case 'stamp': return W4({ label: 'No variation', run: () => { o().stampSize = 0; o().stampAngle = 0; o().stampHue = 0; save(); } }, step('stampAngle', 15, 0, 180, 'Vary angle more'), step('stampHue', 15, 0, 180, 'Vary colour more'), step('stampSize', 0.1, 0, 0.9, 'Vary size more'));
    case 'zoom': case 'hand': return W4(cmd('view.fit', 'Fit', I.zoomReset), cmd('view.zoomIn', 'Zoom in', I.zoomIn, true), cmd('view.actual', '100%'), cmd('view.zoomOut', 'Zoom out', I.zoomOut, true));
  }
  return [];
}
/** Tools on the wheel when the current tool has no settings of its own. */
const quickTools = (): WheelItem[] => (['select', 'direct', 'brush', 'eraser', 'fill', 'text', 'line', 'rect'] as const).map(id => toTool(id));

/** A tool's built-in wheel; items without their own id get a stable one from their place. */
function toolDefaults(t: string): WheelItem[] {
  const items = toolItems(t);
  const list = items.length ? items : quickTools();
  return list.map((it, i) => (it.id ? it : { ...it, id: `${t}:${i}` }));
}
let classicMenuCb: ((x: number, y: number) => void) | null = null;
let projectAt = { x: 0, y: 0 };
/**
 * The project wheel's built-in layout. The cardinal directions hold what you do all the time in a
 * Scratch-style costume editor: undo (up), next / previous costume (right / left), the full menu (down).
 */
function projectDefaults(): WheelItem[] {
  const P = store.prefs;
  const turned = () => !!(viewRotation().deg || viewRotation().flip);
  const costumes = () => store.doc.pages.length;
  return [
    { ...cmd('edit.undo', 'Undo', I.undo, true), off: () => !store.historyLabels.undo.length },                       // up
    { ...cmd('edit.redo', 'Redo', I.redo, true), off: () => !store.historyLabels.redo.length },
    { id: 'project:fit', label: () => (turned() ? 'Straighten view' : hasSel() ? 'Zoom to selection' : 'Fit view'), icon: I.zoomReset, run: () => { if (turned()) setViewRotation(0, false); run(hasSel() && !turned() ? 'view.selection' : 'view.fit'); } },
    { ...cmd('page.next', 'Next costume', I.chevronRight, true), off: () => store.pageIdx >= costumes() - 1 },          // right
    cmd('page.duplicate', 'Duplicate costume', I.duplicate),
    { id: 'project:onion', label: 'Onion skin', icon: I.onion, on: () => P.onion, run: () => run('anim.onion') },
    { id: 'project:menu', label: 'Menu…', icon: I.more, run: () => classicMenuCb?.(projectAt.x, projectAt.y) },        // down
    cmd('file.export', 'Export…', I.download),
    { ...cmd('anim.play', 'Play costumes', I.play), off: () => costumes() < 2 },
    { ...cmd('page.prev', 'Previous costume', '<svg class="ic" viewBox="0 0 20 20"><path d="M12.5 4.5 7 10l5.5 5.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>', true), off: () => store.pageIdx <= 0 }, // left
    { id: 'project:grid', label: 'Grid', icon: I.grid, on: () => P.showGrid, run: () => run('view.grid') },
    { id: 'project:snap', label: 'Snapping', icon: I.magnet, on: () => P.snapObjects, run: () => run('view.snapObj') },
  ];
}
/** Items any wheel can hold besides its own: colours, tools and every command. */
function genericItems(): WheelItem[] {
  const list: WheelItem[] = [pickColour('fill'), pickColour('stroke'), lastColour('fill'), swapColours, filledToggle, width(1, 'Thicker outline'), width(-1, 'Thinner outline'), symm, backTool(),
    shapeTool('rect'), shapeTool('ellipse'), shapeTool('polygon'), shapeTool('star')];
  for (const id of toolOrder) list.push(toTool(id));
  for (const c of commands) list.push(cmd(c.id, c.label));
  list.push(none);
  return list;
}
/** Everything the given wheel can hold, by id (its built-in items first). */
export function wheelCatalog(key: string): Map<string, WheelItem> {
  const m = new Map<string, WheelItem>();
  for (const it of key === 'project' ? projectDefaults() : toolDefaults(key)) m.set(it.id!, it);
  if (key === 'project') for (const it of toolDefaults('select')) if (it.id!.startsWith('cmd:')) m.set(it.id!, it);
  for (const it of genericItems()) if (!m.has(it.id!)) m.set(it.id!, it);
  return m;
}
export const defaultWheel = (key: string) => (key === 'project' ? projectDefaults() : toolDefaults(key));
/** A wheel as the user set it up (Preferences → Quick wheels), else its built-in layout. */
export function wheelItems(key: string): WheelItem[] {
  const saved = (store.prefs as any).wheels?.[key] as string[] | undefined;
  if (!saved || !saved.length) return defaultWheel(key);
  const cat = wheelCatalog(key);
  return saved.map(id => cat.get(id) || none);
}

/** The current tool's wheel (left button held still). */
export function openToolWheel(x: number, y: number, button = 0) {
  const t = store.tool;
  openWheel(x, y, wheelItems(t), tools[t]?.label || 'Tools', button);
}
/** The project wheel (right button). "Menu…" opens the full right-click menu. */
export function openProjectWheel(x: number, y: number, classicMenu: (x: number, y: number) => void, button = 2) {
  classicMenuCb = classicMenu; projectAt = { x, y };
  openWheel(x, y, wheelItems('project'), store.selection.length ? `${store.selection.length} selected` : 'Project', button);
}
