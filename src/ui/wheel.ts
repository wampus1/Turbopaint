// Radial quick menus ("marking menus"): hold the left button still on the canvas for the current tool's modes and
// settings, press the right button for project-wide ones. Flick towards a slice and let go to pick it, or let
// go in the middle to keep the wheel open and click a slice. Esc, a click outside or the middle closes it.
import { store } from '../store';
import { run } from '../commands';
import { tools } from '../tools/tool';
import { I } from './icons';
import { requestOverlay, setViewRotation, viewRotation } from '../canvas';
import { toast } from '../ops';

export interface WheelItem {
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
let state: { items: WheelItem[]; cx: number; cy: number; hover: number; sticky: boolean; button: number; moved: boolean; title: string } | null = null;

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
function draw() {
  if (!el || !state) return;
  const { items, hover } = state, n = items.length, step = (Math.PI * 2) / n;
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
  el.innerHTML = `<div class="wheel" style="left:${state.cx - R}px;top:${state.cy - R}px;width:${R * 2}px;height:${R * 2}px">${svg}${labels}<div class="wtitle" style="left:${R}px;top:${R}px">${esc(state.title)}</div></div>`;
}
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
  window.removeEventListener('pointerdown', onDown, true);
  window.removeEventListener('keydown', onKey, true);
  window.removeEventListener('wheel', onWheel, true);
}
function onMove(e: PointerEvent) {
  if (!state) return;
  if (Math.hypot(e.clientX - state.cx, e.clientY - state.cy) > R0) state.moved = true;
  const h = sliceAt(e.clientX, e.clientY);
  if (h !== state.hover) { state.hover = h; draw(); }
}
function onUp(e: PointerEvent) {
  if (!state || state.sticky || e.button !== state.button) return;
  e.stopPropagation(); e.preventDefault();
  // a flick: let go over a slice picks it; let go in the middle keeps the wheel open for clicking
  const h = sliceAt(e.clientX, e.clientY);
  if (h >= 0 && state.moved) pick(h);
  else if (state) { state.sticky = true; draw(); }
}
function onDown(e: PointerEvent) {
  if (!state || !state.sticky) return;
  e.stopPropagation(); e.preventDefault();
  const h = sliceAt(e.clientX, e.clientY);
  if (h >= 0) pick(h); else close();
}
function onKey(e: KeyboardEvent) { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); close(); } }
function onWheel() { close(); }

/** Opens a wheel centred on a screen point (kept on screen). */
export function openWheel(x: number, y: number, items: WheelItem[], title: string, button: number) {
  close();
  if (!items.length) return;
  R = items.length > 10 ? 158 : items.length > 8 ? 142 : 124;
  const m = R + 8;
  const cx = Math.max(m, Math.min(window.innerWidth - m, x)), cy = Math.max(m, Math.min(window.innerHeight - m, y));
  el = document.createElement('div');
  el.className = 'wheel-layer';
  el.addEventListener('contextmenu', e => e.preventDefault());
  document.body.appendChild(el);
  state = { items: items.slice(0, 12), cx, cy, hover: -1, sticky: false, button, moved: Math.hypot(x - cx, y - cy) > R0, title };
  window.addEventListener('pointermove', onMove, true);
  window.addEventListener('pointerup', onUp, true);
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
const flip = (k: string, label: string, icon?: string): WheelItem => ({ label, icon, on: () => !!o()[k], run: () => { o()[k] = !o()[k]; save(); } });
/** A setting that steps through a list of values (the label shows the current one). */
const cycle = (k: string, vals: [any, string][], prefix = ''): WheelItem => ({
  label: () => prefix + (vals.find(v => v[0] === o()[k])?.[1] ?? (o()[k] === undefined ? vals[0][1] : String(o()[k]))),
  run: () => { const i = vals.findIndex(v => v[0] === o()[k]); o()[k] = vals[(i + 1) % vals.length][0]; save(); toast((prefix || '') + vals[(i + 1) % vals.length][1]); },
});
const step = (k: string, d: number, min: number, max: number, label: string, icon?: string): WheelItem => ({
  label, icon, keep: true, run: () => { o()[k] = Math.max(min, Math.min(max, +(((o()[k] ?? 0) + d).toFixed(2)))); save(); },
});
const cmd = (id: string, label: string, icon?: string, keep = false): WheelItem => ({ label, icon, run: () => run(id), keep });
const symm: WheelItem = cycle('symmetry', [['off', 'No symmetry'], ['x', 'Mirror ↔'], ['y', 'Mirror ↕'], ['xy', 'Quad'], ['radial', 'Radial']]);
const hasSel = () => store.selection.length > 0;

function toolItems(t: string): WheelItem[] {
  switch (t) {
    case 'select': return [cmd('edit.copy', 'Copy', I.copy), cmd('edit.paste', 'Paste', I.paste), cmd('edit.duplicate', 'Duplicate', I.duplicate), { ...cmd('edit.delete', 'Delete', I.trash), off: () => !hasSel() },
      cmd('obj.flipH', 'Flip ↔', I.flipH), cmd('obj.flipV', 'Flip ↕', I.flipV), { ...cmd('obj.group', 'Group', I.group), off: () => store.selection.length < 2 }, flip('lassoSelect', 'Lasso select', I.lasso)];
    case 'direct': return [cmd('path.corner', 'Corner points'), cmd('path.smoothPts', 'Smooth points'), cmd('path.splitAt', 'Split at point'), cmd('path.joinEnds', 'Join ends'),
      { label: 'Delete point', icon: I.trash, run: () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Delete' })) }, flip('lassoSelect', 'Lasso', I.lasso), cmd('path.simplify', 'Simplify'), cmd('path.close', 'Close / open')];
    case 'brush': return [step('brushSize', -2, 0.25, 500, 'Smaller'), step('brushSize', 2, 0.25, 500, 'Bigger'), flip('brushPressure', 'Pressure', I.pressure), flip('brushMerge', 'Merge'),
      flip('brushInside', 'Draw inside'), flip('brushBehind', 'Draw behind'), flip('brushEditable', 'Editable strokes'), symm];
    case 'pencil': return [step('pencilWidth', -0.5, 0.25, 200, 'Thinner'), step('pencilWidth', 0.5, 0.25, 200, 'Thicker'), flip('pencilFill', 'Fill closed'), flip('brushBehind', 'Draw behind'), flip('brushPressure', 'Pressure', I.pressure), symm];
    case 'eraser': return [step('eraserSize', -2, 1, 500, 'Smaller'), step('eraserSize', 2, 1, 500, 'Bigger'), cycle('eraserWhat', [['all', 'Erase everything'], ['lines', 'Lines only'], ['fills', 'Fills only']]), cycle('eraserMode', [['shapes', 'Active layer'], ['all', 'All layers']]), symm];
    case 'fill': return [cycle('fillMode', [['fill', 'Fill'], ['stroke', 'Outline']]), flip('fillRegion', 'Overlap regions'), cycle('fillGap', [[0, 'none'], [4, '4 px'], [8, '8 px'], [14, '14 px'], [20, '20 px']], 'Gaps: ')];
    case 'text': return [step('textSize', -4, 4, 800, 'Smaller'), step('textSize', 4, 4, 800, 'Bigger'), { ...cmd('text.title', 'Title style'), off: () => !hasSel() }, { ...cmd('text.toShapes', 'To shapes'), off: () => !hasSel() }, { ...cmd('text.onPath', 'Onto path'), off: () => store.selection.length < 2 }];
    case 'line': return [flip('lineArrowStart', 'Arrow start'), flip('lineArrowEnd', 'Arrow end'), cycle('arrowStyle', [['open', 'Open head'], ['triangle', 'Triangle head'], ['dot', 'Dot head'], ['bar', 'Bar head']]), cycle('lineDash', [['solid', 'Solid'], ['dash', 'Dashed'], ['dot', 'Dotted']]), flip('lineConnect', 'Connect'), symm];
    case 'pen': return [cycle('penCurve', [[false, 'Corners'], [true, 'Curve']]), cycle('lineDash', [['solid', 'Solid'], ['dash', 'Dashed'], ['dot', 'Dotted']]), symm];
    case 'eyedropper': return [cycle('eyedropVisible', [[true, 'What you see'], [false, 'Object paint']]), cycle('eyedropArea', [[1, '1 px'], [3, '3×3 average'], [5, '5×5 average'], [9, '9×9 average']]),
      ...('EyeDropper' in window ? [{ label: 'From screen', icon: I.eyedropper, run: async () => { try { const r = await new (window as any).EyeDropper().open(); store.fill = { t: 'solid', c: r.sRGBHex + 'ff' }; store.emit('paint'); } catch { /* cancelled */ } } }] : [])];
    case 'rect': return [step('rectRadius', -4, 0, 1000, 'Sharper'), step('rectRadius', 4, 0, 1000, 'Rounder'), symm];
    case 'ellipse': return [symm, { label: 'Circle: hold Shift', off: () => true, run: () => {} }];
    case 'polygon': return [cycle('polyKind', [['polygon', 'Polygon'], ['arrow', 'Arrow'], ['bubble', 'Speech bubble'], ['heart', 'Heart']]), step('polySides', -1, 3, 64, 'Fewer sides'), step('polySides', 1, 3, 64, 'More sides'), symm];
    case 'star': return [step('starPoints', -1, 3, 64, 'Fewer points'), step('starPoints', 1, 3, 64, 'More points'), step('starInner', -0.05, 0.05, 0.95, 'Spikier'), step('starInner', 0.05, 0.05, 0.95, 'Fatter'), symm];
    case 'shade': return [cycle('shadeMode', [['shadow', 'Shadow'], ['light', 'Light'], ['auto', 'Auto']]), step('shadeSize', -3, 1, 500, 'Smaller'), step('shadeSize', 3, 1, 500, 'Bigger'), step('shadeAmount', 0.05, 0.05, 1, 'Stronger'), step('shadeAmount', -0.05, 0.05, 1, 'Softer'),
      flip('shadeAcross', 'Across shapes'), flip('shadeUnified', 'Unified tone'), cycle('shadeStyle', [['solid', 'Solid'], ['hatch', 'Hatched'], ['crosshatch', 'Cross-hatched'], ['dots', 'Dots'], ['stipple', 'Stipple']])];
    case 'lassoFill': return [cycle('lassoStraight', [[false, 'Freehand'], [true, 'Straight']]), flip('lassoClip', 'Shade inside shapes')];
    case 'colorSpot': return [step('spotSoft', -0.1, 0.1, 1.5, 'Harder'), step('spotSoft', 0.1, 0.1, 1.5, 'Softer'), cycle('spotBlend', [['normal', 'Normal'], ['multiply', 'Multiply'], ['screen', 'Screen'], ['overlay', 'Overlay'], ['soft-light', 'Soft light']])];
    case 'spray': return [step('spraySize', -4, 2, 500, 'Smaller'), step('spraySize', 4, 2, 500, 'Bigger'), step('sprayDensity', 2, 1, 60, 'Denser'), step('sprayDensity', -2, 1, 60, 'Sparser'), flip('sprayClip', 'Inside shape'), flip('sprayShade', 'Shade tone')];
    case 'patternBrush': return [step('brushSize', -2, 0.25, 500, 'Smaller'), step('brushSize', 2, 0.25, 500, 'Bigger'), flip('shadeAcross', 'Across shapes'), flip('patFollow', 'Follow stroke')];
    case 'gradient': return [cycle('gradientType', [['linear', 'Linear'], ['radial', 'Radial']])];
    case 'blend': return [step('blendSteps', -1, 1, 100, 'Fewer steps'), step('blendSteps', 1, 1, 100, 'More steps')];
    case 'smooth': return [cycle('smoothMode', [['smooth', 'Smooth'], ['simplify', 'Simplify']]), flip('smoothKeepCorners', 'Keep corners'), step('smoothStrength', -0.1, 0.05, 1, 'Gentler'), step('smoothStrength', 0.1, 0.05, 1, 'Stronger'), step('smoothSize', -4, 4, 400, 'Smaller'), step('smoothSize', 4, 4, 400, 'Bigger')];
    case 'knife': return [cycle('knifeGap', [[0, 'No gap'], [2, 'Gap 2 px'], [6, 'Gap 6 px'], [12, 'Gap 12 px']])];
    case 'shapeBuilder': return [cycle('sbPaint', [[false, 'Merge'], [true, 'Paint']])];
    case 'perspective': return [{ label: 'Show guides', on: () => !!store.page.persp?.on, run: () => { const p = store.page.persp; if (p) { p.on = !p.on; store.commit('Perspective guides'); } } }, flip('perspSnap', 'Snap lines'), { ...cmd('obj.perspPlane', 'Selection onto plane'), off: () => !hasSel() }];
    case 'stamp': return [step('stampSize', 0.1, 0, 0.9, 'Vary size more'), step('stampAngle', 15, 0, 180, 'Vary angle more'), step('stampHue', 15, 0, 180, 'Vary colour more'), { label: 'No variation', run: () => { o().stampSize = 0; o().stampAngle = 0; o().stampHue = 0; save(); } }];
    case 'zoom': case 'hand': return [cmd('view.zoomIn', 'Zoom in', I.zoomIn, true), cmd('view.zoomOut', 'Zoom out', I.zoomOut, true), cmd('view.fit', 'Fit', I.zoomReset), cmd('view.actual', '100%')];
  }
  return [];
}
/** Tools on the wheel when the current tool has no settings of its own. */
const quickTools = (): WheelItem[] => (['select', 'direct', 'brush', 'eraser', 'fill', 'text', 'line', 'rect'] as const).map(id => ({ label: tools[id]?.label || id, icon: tools[id]?.icon, on: () => store.tool === id, run: () => store.setTool(id) }));

/** The current tool's wheel (left button held still). */
export function openToolWheel(x: number, y: number) {
  const t = store.tool;
  let items = toolItems(t);
  if (!items.length) items = quickTools();
  openWheel(x, y, items, tools[t]?.label || 'Tools', 0);
}

/** The project wheel (right button). "Menu…" opens the full right-click menu. */
export function openProjectWheel(x: number, y: number, classicMenu: (x: number, y: number) => void) {
  const P = store.prefs;
  const items: WheelItem[] = [
    { ...cmd('edit.undo', 'Undo', I.undo, true), off: () => !store.historyLabels.undo.length },
    { ...cmd('edit.redo', 'Redo', I.redo, true), off: () => !store.historyLabels.redo.length },
    cmd('view.fit', 'Fit view', I.zoomReset),
    { label: 'Grid', icon: I.grid, on: () => P.showGrid, run: () => run('view.grid') },
    { label: 'Snapping', icon: I.magnet, on: () => P.snapObjects, run: () => run('view.snapObj') },
    { label: 'Onion skin', icon: I.onion, on: () => P.onion, run: () => run('anim.onion') },
    { label: () => (viewRotation().deg || viewRotation().flip ? 'Straighten view' : 'Turn view 15°'), icon: I.rotate, run: () => { const r = viewRotation(); if (r.deg || r.flip) setViewRotation(0, false); else setViewRotation(15); } },
    { label: 'Outline view', icon: I.outline, on: () => P.outlineView, run: () => run('view.outline') },
    cmd('page.new', 'New costume', I.page),
    cmd('file.export', 'Export…', I.download),
    { label: 'Menu…', icon: I.more, run: () => classicMenu(x, y) },
  ];
  openWheel(x, y, items, store.selection.length ? `${store.selection.length} selected` : 'Project', 2);
}
