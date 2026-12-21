import { registerTool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { hitTest, textEditor, setHidden, requestOverlay } from '../canvas';
import { backToSelect } from './helpers';
import { basePaintColor } from '../ops';
import { newText, TextItem, fontCss, solid } from '../model';
import { ap, inv, decompose } from '../geom';
import { parseColor } from '../color';

let editing: { id: string; isNew: boolean; before: string } | null = null;
let lastFinish = 0;

export function editText(id: string, isNew = false) {
  const it = store.get(id) as TextItem | null; if (!it || it.type !== 'text') return;
  finishText();
  editing = { id, isNew, before: it.text };
  store.select([id]);
  setHidden([id]);
  // show the editor before measuring it, otherwise it measures as 0 px tall
  textEditor.value = it.text;
  textEditor.classList.add('on');
  position(it);
  requestAnimationFrame(() => { position(it); textEditor.focus(); if (!isNew) textEditor.select(); });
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
    transform: `rotate(${d.rot}rad)`, textAlign: it.align === 'middle' ? 'center' : it.align === 'end' ? 'right' : 'left',
    transformOrigin: '0 0',
  });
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
    if (it && it.align !== 'start') {
      const W = store.worldMatrix(it.id); const o = store.worldToScreen(ap(W, 0, 0));
      const w = parseFloat(textEditor.style.width);
      textEditor.style.left = (o.x - (it.align === 'middle' ? w / 2 : w)) + 'px';
    }
  }
}
textEditor.addEventListener('input', () => {
  if (!editing) return;
  const it = store.get(editing.id) as TextItem | null; if (!it) return;
  it.text = textEditor.value;
  autosize();
});
textEditor.addEventListener('keydown', e => {
  e.stopPropagation();
  if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); textEditor.blur(); }
});
textEditor.addEventListener('blur', () => finishText());
(window as any).tpEditText = (id: string) => editText(id);
export function finishText() {
  if (!editing) return;
  const ed = editing; editing = null;
  lastFinish = Date.now();
  textEditor.classList.remove('on');
  const it = store.get(ed.id) as TextItem | null;
  setHidden(null);
  if (!it) return;
  if (!it.text.trim()) { store.remove(it.id); store.selection = []; store.commit(ed.isNew ? 'Text' : 'Delete text'); store.emit('selection'); return; }
  store.commit(ed.isNew ? 'Add text' : 'Edit text');
  store.emit('selection');
}
store.on(w => { if (w === 'view' && editing) { const it = store.get(editing.id) as TextItem; if (it) position(it); } });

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
