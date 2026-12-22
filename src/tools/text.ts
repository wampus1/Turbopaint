import { registerTool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { hitTest, textEditor, setHidden, requestOverlay } from '../canvas';
import { backToSelect } from './helpers';
import { basePaintColor } from '../ops';
import { newText, TextItem, TextRun, fontCss, solid } from '../model';
import { segments, normRuns } from '../textlayout';
import { h } from '../ui/dom';
import { ap, inv, decompose } from '../geom';
import { parseColor } from '../color';

let editing: { id: string; isNew: boolean; before: string; beforeRuns: string } | null = null;
let lastFinish = 0;
try { document.execCommand('styleWithCSS', false, 'true'); } catch { /* old engines */ }

/** Text scale on screen (zoom × the text's own scale). */
const zk = (it: TextItem) => store.view.zoom * decompose(store.worldMatrix(it.id)).sx;
const hex2 = (n: number) => Math.round(n).toString(16).padStart(2, '0');

/** The editor's content for a text: its styled stretches as spans, shown as they'll look. */
function toEditor(it: TextItem) {
  textEditor.textContent = '';
  const z = zk(it);
  for (const g of segments(it, 0, it.text.length)) {
    const t = document.createTextNode(it.text.slice(g.s, g.e));
    const r = g.r;
    if (!r) { textEditor.append(t); continue; }
    const sp = document.createElement('span');
    if (r.w !== undefined) sp.style.fontWeight = String(r.w);
    if (r.i !== undefined) sp.style.fontStyle = r.i ? 'italic' : 'normal';
    const dec = [r.u && 'underline', r.x && 'line-through'].filter(Boolean).join(' ');
    if (dec) sp.style.textDecorationLine = dec;
    if (r.c) { const c = parseColor(r.c); sp.style.color = `rgba(${c.r},${c.g},${c.b},${c.a})`; }
    if (r.z !== undefined) { sp.dataset.z = String(r.z); sp.style.fontSize = r.z * z + 'px'; }
    if (r.f) { sp.dataset.f = r.f; sp.style.fontFamily = fontCss(r.f); }
    sp.append(t);
    if (r.v) { const v = document.createElement(r.v); v.append(sp); textEditor.append(v); } else textEditor.append(sp);
  }
}
/** Plain text of the editor (line breaks as \n). */
function editorText(): string { return readEditor(null).text; }
/** Text and styled stretches back from the editor, compared against the text's own style. */
function readEditor(it: TextItem | null): { text: string; runs: TextRun[] } {
  let text = '';
  const runs: TextRun[] = [];
  const base = getComputedStyle(textEditor);
  const z = it ? zk(it) : 1;
  const walk = (n: Node) => {
    if (n.nodeType === 3) {
      const s = (n as Text).data; if (!s) return;
      const a = text.length; text += s;
      if (!it) return;
      const el = n.parentElement!;
      const cs = getComputedStyle(el), r: TextRun = { s: a, e: text.length };
      if (cs.fontWeight !== base.fontWeight) r.w = +cs.fontWeight;
      if (cs.fontStyle !== base.fontStyle) r.i = cs.fontStyle === 'italic';
      let dec = '';
      for (let e: HTMLElement | null = el; e && e !== textEditor; e = e.parentElement) {
        dec += ' ' + getComputedStyle(e).textDecorationLine;
        if (e.tagName === 'SUP' || getComputedStyle(e).verticalAlign === 'super') r.v ??= 'sup';
        if (e.tagName === 'SUB' || getComputedStyle(e).verticalAlign === 'sub') r.v ??= 'sub';
        if (e.dataset.z && r.z === undefined) r.z = +e.dataset.z;
        if (e.dataset.f && r.f === undefined) r.f = e.dataset.f;
      }
      if (/underline/.test(dec)) r.u = true;
      if (/line-through/.test(dec)) r.x = true;
      if (cs.color !== base.color) {
        const m = cs.color.match(/[\d.]+/g)!.map(Number);
        r.c = '#' + hex2(m[0]) + hex2(m[1]) + hex2(m[2]) + hex2((m[3] ?? 1) * 255);
      }
      if (r.z !== undefined && Math.abs(r.z - it.size) < 0.01) delete r.z;
      runs.push(r);
      return;
    }
    if (n.nodeName === 'BR') { text += '\n'; return; }
    const block = n !== textEditor && /^(DIV|P)$/.test(n.nodeName);
    if (block && text.length && !text.endsWith('\n')) text += '\n';
    n.childNodes.forEach(walk);
  };
  walk(textEditor);
  void z;
  return { text, runs };
}

export function editText(id: string, isNew = false) {
  const it = store.get(id) as TextItem | null; if (!it || it.type !== 'text') return;
  finishText();
  editing = { id, isNew, before: it.text, beforeRuns: JSON.stringify(it.runs || null) };
  store.select([id]);
  setHidden([id]);
  // show the editor before measuring it, otherwise it measures as 0 px tall
  toEditor(it);
  textEditor.classList.add('on');
  position(it);
  requestAnimationFrame(() => {
    position(it); textEditor.focus();
    const sel = getSelection()!, r = document.createRange(); r.selectNodeContents(textEditor);
    if (isNew) r.collapse(false);
    sel.removeAllRanges(); sel.addRange(r);
    showBar(true);
  });
}
function position(it: TextItem) {
  const W = store.worldMatrix(it.id);
  const d = decompose(W);
  const o = store.worldToScreen(ap(W, 0, 0));
  const z = store.view.zoom * d.sx;
  const fill = it.fill.t === 'none' ? '#000' : basePaintColor(it.fill);
  const c = parseColor(fill);
  Object.assign(textEditor.style, {
    left: o.x + 'px', top: o.y + 'px',
    fontFamily: fontCss(it.font), fontSize: it.size * z + 'px', fontWeight: String(it.weight), fontStyle: it.italic ? 'italic' : 'normal',
    letterSpacing: it.ls * z + 'px', lineHeight: String(it.lh), color: `rgb(${c.r},${c.g},${c.b})`,
    transform: `rotate(${d.rot}rad)`, textAlign: it.justify ? 'justify' : it.align === 'middle' ? 'center' : it.align === 'end' ? 'right' : 'left',
    textTransform: it.tcase === 'upper' ? 'uppercase' : it.tcase === 'lower' ? 'lowercase' : it.tcase === 'title' ? 'capitalize' : 'none',
    transformOrigin: '0 0',
  });
  // sized stretches follow the zoom too
  textEditor.querySelectorAll<HTMLElement>('[data-z]').forEach(e => { e.style.fontSize = +e.dataset.z! * z + 'px'; });
  autosize();
}
function autosize() {
  const ed = editing ? store.get(editing.id) as TextItem | null : null;
  const boxW = ed?.bw ? ed.bw * store.view.zoom * decompose(store.worldMatrix(ed.id)).sx : 0;
  // a text box keeps its width and wraps; free text grows with what's typed
  textEditor.style.whiteSpace = boxW ? 'pre-wrap' : 'pre';
  textEditor.style.width = boxW ? boxW + 'px' : '10px'; textEditor.style.height = '10px';
  const minH = parseFloat(textEditor.style.fontSize || '16') * (parseFloat(textEditor.style.lineHeight || '1.2') || 1.2);
  if (!boxW) textEditor.style.width = Math.max(40, textEditor.scrollWidth + 8) + 'px';
  textEditor.style.height = Math.max(minH + 4, textEditor.scrollHeight) + 'px';
  if (editing) {
    const it = store.get(editing.id) as TextItem | null;
    if (it && it.align !== 'start' && !it.justify) {
      const W = store.worldMatrix(it.id); const o = store.worldToScreen(ap(W, 0, 0));
      const w = parseFloat(textEditor.style.width);
      textEditor.style.left = (o.x - (it.align === 'middle' ? w / 2 : w)) + 'px';
    }
  }
  placeBar();
}
textEditor.addEventListener('input', () => {
  if (!editing) return;
  const it = store.get(editing.id) as TextItem | null; if (!it) return;
  it.text = editorText();
  autosize();
});
// formatting shortcuts, as in any word processor
const FORMAT_KEYS: Record<string, () => void> = {
  b: () => document.execCommand('bold'), i: () => document.execCommand('italic'), u: () => document.execCommand('underline'),
  X: () => document.execCommand('strikeThrough'), '=': () => document.execCommand('subscript'), '+': () => document.execCommand('superscript'),
  '>': () => sizeSel(1.2), '<': () => sizeSel(1 / 1.2), '.': () => sizeSel(1.2), ',': () => sizeSel(1 / 1.2),
};
textEditor.addEventListener('keydown', e => {
  e.stopPropagation();
  if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); textEditor.blur(); return; }
  if (e.key === 'Enter') { e.preventDefault(); document.execCommand('insertLineBreak'); return; }
  if ((e.ctrlKey || e.metaKey) && !e.altKey) {
    const k = e.shiftKey && e.key.length === 1 ? (e.key === 'x' ? 'X' : e.key) : e.key.toLowerCase();
    const f = FORMAT_KEYS[k] || (e.shiftKey ? FORMAT_KEYS[e.key] : undefined);
    if (f) { e.preventDefault(); f(); textEditor.dispatchEvent(new Event('input')); syncBar(); }
  }
});
// pasted text comes in plain (no styles from web pages or other apps)
textEditor.addEventListener('paste', e => {
  e.preventDefault();
  const t = e.clipboardData?.getData('text/plain') || '';
  document.execCommand('insertText', false, t.replace(/\r\n?/g, '\n'));
});
textEditor.addEventListener('blur', () => {
  // focus moving to the formatting bar keeps the edit going
  setTimeout(() => { if (editing && !bar.contains(document.activeElement) && document.activeElement !== textEditor) finishText(); }, 0);
});
document.addEventListener('selectionchange', () => { if (editing) syncBar(); });
(window as any).tpEditText = (id: string) => editText(id);
export function finishText() {
  if (!editing) return;
  const ed = editing; editing = null;
  lastFinish = Date.now();
  const it = store.get(ed.id) as TextItem | null;
  if (it) { const r = readEditor(it); it.text = r.text; it.runs = normRuns(r.runs, r.text.length); if (!it.runs) delete it.runs; }
  textEditor.classList.remove('on');
  showBar(false);
  setHidden(null);
  if (!it) return;
  if (!it.text.trim()) { store.remove(it.id); store.selection = []; store.commit(ed.isNew ? 'Text' : 'Delete text'); store.emit('selection'); return; }
  if (ed.isNew || it.text !== ed.before || JSON.stringify(it.runs || null) !== ed.beforeRuns) store.commit(ed.isNew ? 'Add text' : 'Edit text');
  store.emit('selection');
}
store.on(w => { if (w === 'view' && editing) { const it = store.get(editing.id) as TextItem; if (it) position(it); } });

// ---------- the formatting bar (over the text while editing) ----------
/** Sets the size of the selected letters (× k). */
function sizeSel(k: number) {
  const it = editing ? store.get(editing.id) as TextItem | null : null; if (!it) return;
  const sel = getSelection(); if (!sel || !sel.rangeCount || sel.isCollapsed || !textEditor.contains(sel.anchorNode)) return;
  // the size the selection starts at
  const at = (sel.anchorNode!.nodeType === 3 ? sel.anchorNode!.parentElement : sel.anchorNode as HTMLElement)?.closest<HTMLElement>('[data-z]');
  const cur = at && textEditor.contains(at) ? +at.dataset.z! : it.size;
  const nz = Math.max(1, Math.round(cur * k * 10) / 10);
  const rg = sel.getRangeAt(0), frag = rg.extractContents();
  // sizes inside the selection are replaced by the new one
  frag.querySelectorAll<HTMLElement>('[data-z]').forEach(e => { delete e.dataset.z; e.style.fontSize = ''; });
  const sp = document.createElement('span'); sp.dataset.z = String(nz); sp.style.fontSize = nz * zk(it) + 'px'; sp.append(frag);
  rg.insertNode(sp);
  const r2 = document.createRange(); r2.selectNodeContents(sp); sel.removeAllRanges(); sel.addRange(r2);
  autosize();
}
function colourSel(c: string) {
  const k = parseColor(c);
  document.execCommand('foreColor', false, `rgba(${k.r},${k.g},${k.b},${k.a})`);
  textEditor.dispatchEvent(new Event('input'));
}
const bar = h('div', { class: 'text-bar', role: 'toolbar', 'aria-label': 'Text formatting' });
// presses on the bar mustn't reach the canvas (which ends the edit)
for (const ev of ['pointerdown', 'mousedown', 'dblclick', 'wheel'] as const) bar.addEventListener(ev, e => e.stopPropagation());
const barBtn = (label: string, tip: string, run: () => void, style: Record<string, string> = {}) => {
  const b = h('button', { class: 'tb-btn', 'data-tip': tip, style }, label);
  // mousedown would take the focus (and the selection) away from the text
  b.addEventListener('mousedown', e => e.preventDefault());
  b.addEventListener('click', () => { run(); textEditor.focus(); syncBar(); });
  return b;
};
const bB = barBtn('B', 'Bold  ·  Ctrl+B', () => document.execCommand('bold'), { fontWeight: '800' });
const bI = barBtn('I', 'Italic  ·  Ctrl+I', () => document.execCommand('italic'), { fontStyle: 'italic', fontFamily: 'serif' });
const bU = barBtn('U', 'Underline  ·  Ctrl+U', () => document.execCommand('underline'), { textDecoration: 'underline' });
const bS = barBtn('S', 'Strikethrough  ·  Ctrl+Shift+X', () => document.execCommand('strikeThrough'), { textDecoration: 'line-through' });
const bSup = barBtn('x²', 'Superscript  ·  Ctrl+Shift++', () => document.execCommand('superscript'));
const bSub = barBtn('x₂', 'Subscript  ·  Ctrl+=', () => document.execCommand('subscript'));
const sw = h('div', { class: 'tb-swatches' });
bar.append(bB, bI, bU, bS, bSup, bSub,
  barBtn('A−', 'Smaller  ·  Ctrl+<', () => sizeSel(1 / 1.2)), barBtn('A+', 'Bigger  ·  Ctrl+>', () => sizeSel(1.2)),
  sw, barBtn('⌫', 'Clear formatting of the selection', () => { document.execCommand('removeFormat'); const sel = getSelection(); if (sel?.rangeCount) { const r = sel.getRangeAt(0); const f = r.extractContents(); f.querySelectorAll<HTMLElement>('[data-z],[data-f]').forEach(e => e.replaceWith(...e.childNodes)); r.insertNode(document.createTextNode(f.textContent || '')); } autosize(); }));
function fillSwatches() {
  sw.innerHTML = '';
  // the current Fill first, then recent colours and the drawing's swatches
  const cur = store.fill.t === 'solid' ? store.fill.c : null;
  const list = [...new Set([cur, ...store.recentColors, ...(store.doc.swatches || [])].filter(Boolean).map(c => c!.toLowerCase()))].slice(0, 8);
  for (const c of list) {
    const b = h('button', { class: 'tb-sw', style: { background: c.slice(0, 7) }, 'data-tip': 'Colour the selected letters ' + c.slice(0, 7) });
    b.addEventListener('mousedown', e => e.preventDefault());
    b.addEventListener('click', () => { colourSel(c); textEditor.focus(); });
    sw.append(b);
  }
}
function showBar(on: boolean) {
  if (on) { if (!bar.isConnected) textEditor.parentElement!.append(bar); fillSwatches(); bar.classList.add('on'); placeBar(); syncBar(); }
  else bar.classList.remove('on');
}
function placeBar() {
  if (!bar.classList.contains('on')) return;
  const l = parseFloat(textEditor.style.left) || 0, t = parseFloat(textEditor.style.top) || 0;
  bar.style.left = Math.max(4, l) + 'px';
  bar.style.top = Math.max(4, t - bar.offsetHeight - 8) + 'px';
}
function syncBar() {
  const q = (c: string) => { try { return document.queryCommandState(c); } catch { return false; } };
  bB.classList.toggle('on', q('bold')); bI.classList.toggle('on', q('italic')); bU.classList.toggle('on', q('underline'));
  bS.classList.toggle('on', q('strikeThrough')); bSup.classList.toggle('on', q('superscript')); bSub.classList.toggle('on', q('subscript'));
}

registerTool({
  id: 'text', label: 'Text', key: 't', icon: I.text, cursor: 'text',
  hint: 'Click to add text · Drag to make a text box whose lines wrap · Click existing text to edit it · Ctrl+Enter or Esc to finish',
  down(e) {
    // the canvas finishes an active edit on pointerdown, just before this runs
    const wasEditing = !!editing || Date.now() - lastFinish < 400;
    if (editing) finishText();
    const id = hitTest(e.sx, e.sy, { deep: true, near: true });
    const hit = id ? store.get(id) : null;
    if (hit && hit.type === 'text') { editText(hit.id); return; }
    if (wasEditing) { if (store.prefs.returnToSelect) { store.deselect(); backToSelect(); } return; }
    boxDrag = { a: { x: e.x, y: e.y }, b: { x: e.x, y: e.y } };
  },
  move(e) { if (boxDrag) { boxDrag.b = { x: e.x, y: e.y }; requestOverlay(); } },
  up() {
    const bd = boxDrag; boxDrag = null; if (!bd) return;
    // a drag wider than a few pixels makes a text box of that width (its lines wrap)
    const bw = Math.abs(bd.b.x - bd.a.x) * store.view.zoom > 12 ? Math.abs(bd.b.x - bd.a.x) : 0;
    const e = { x: bw ? Math.min(bd.a.x, bd.b.x) : bd.a.x, y: bw ? Math.min(bd.a.y, bd.b.y) + store.opts.textSize * 0.6 : bd.a.y };
    const fill = store.fill.t === 'none' ? solid('#000000ff') : JSON.parse(JSON.stringify(store.fill));
    const it = newText('', fill, store.opts.textSize);
    it.font = store.opts.textFont;
    if (bw) it.bw = bw;
    let m = [1, 0, 0, 1, e.x, e.y - it.size * 0.6] as TextItem['m'];
    if (store.scope) { const pi = inv(store.worldMatrix(store.scope)); const q = ap(pi, m[4], m[5]); m = [1, 0, 0, 1, q.x, q.y]; }
    it.m = m;
    store.scopeContainer().push(it);
    store.live();
    editText(it.id, true);
  },
  deactivate() { finishText(); boxDrag = null; },
  cancel() { boxDrag = null; },
  // existing text under the pointer is outlined: a click there edits it instead of starting new text
  hover(e) { const id = editing ? null : hitTest(e.sx, e.sy, { deep: true, near: true }); const t = id && store.get(id)?.type === 'text' ? id : null; if (t !== textHover) { textHover = t; requestOverlay(); } },
  leave() { textHover = null; },
  overlay() {
    if (!boxDrag && textHover && !editing) {
      const b = store.bounds(textHover); if (!b) return '';
      const a = store.worldToScreen({ x: b.x, y: b.y }), c = store.worldToScreen({ x: b.x + b.w, y: b.y + b.h });
      return `<rect x="${Math.min(a.x, c.x) - 3}" y="${Math.min(a.y, c.y) - 3}" width="${Math.abs(c.x - a.x) + 6}" height="${Math.abs(c.y - a.y) + 6}" class="ov-hover"/>`;
    }
    if (!boxDrag) return '';
    const a = store.worldToScreen(boxDrag.a), b = store.worldToScreen(boxDrag.b);
    return `<rect x="${Math.min(a.x, b.x)}" y="${Math.min(a.y, b.y)}" width="${Math.abs(b.x - a.x)}" height="${Math.max(Math.abs(b.y - a.y), store.opts.textSize * store.view.zoom)}" class="ov-marquee"/>`;
  },
});
let textHover: string | null = null;
let boxDrag: { a: { x: number; y: number }; b: { x: number; y: number } } | null = null;
