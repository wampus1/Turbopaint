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
  textEditor.style.width = '10px'; textEditor.style.height = '10px';
  const minH = parseFloat(textEditor.style.fontSize || '16') * (parseFloat(textEditor.style.lineHeight || '1.2') || 1.2);
  textEditor.style.width = Math.max(40, textEditor.scrollWidth + 8) + 'px';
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
  hint: 'Click to add text · Click existing text to edit it · Ctrl+Enter or Esc to finish',
  down(e) {
    // the canvas finishes an active edit on pointerdown, just before this runs
    const wasEditing = !!editing || Date.now() - lastFinish < 400;
    if (editing) finishText();
    const id = hitTest(e.sx, e.sy, { deep: true, near: true });
    const hit = id ? store.get(id) : null;
    if (hit && hit.type === 'text') { editText(hit.id); return; }
    if (wasEditing) { if (store.prefs.returnToSelect) { store.deselect(); backToSelect(); } return; }
    const fill = store.fill.t === 'none' ? solid('#000000ff') : JSON.parse(JSON.stringify(store.fill));
    const it = newText('', fill, store.opts.textSize);
    it.font = store.opts.textFont;
    let m = [1, 0, 0, 1, e.x, e.y - it.size * 0.6] as TextItem['m'];
    if (store.scope) { const pi = inv(store.worldMatrix(store.scope)); const q = ap(pi, m[4], m[5]); m = [1, 0, 0, 1, q.x, q.y]; }
    it.m = m;
    store.scopeContainer().push(it);
    store.live();
    editText(it.id, true);
  },
  deactivate() { finishText(); },
});
