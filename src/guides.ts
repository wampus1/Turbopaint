// Rulers along the canvas edges and draggable guides (snap targets).
import { store } from './store';
import { stage, overlayExtras, requestOverlay, preDown, posListeners, stageRect, stageLocal, viewRotation } from './canvas';
import { Guide } from './model';
import { invalidateSnap } from './snap';

const RW = 18;
let top: HTMLCanvasElement, left: HTMLCanvasElement, corner: HTMLElement;
let drag: { g: Guide; isNew: boolean; page: string } | null = null;
let cursorPos: { x: number; y: number } | null = null;

export function mountRulers(wrap: HTMLElement) {
  top = document.createElement('canvas'); top.className = 'ruler ruler-top';
  left = document.createElement('canvas'); left.className = 'ruler ruler-left';
  corner = document.createElement('div'); corner.className = 'ruler-corner'; corner.title = 'Drag from a ruler to add a guide · double-click here to clear guides';
  corner.addEventListener('dblclick', () => { store.page.guides = []; invalidateSnap(); store.commit('Clear guides'); });
  wrap.append(top, left, corner);
  top.addEventListener('pointerdown', e => startNew(e, 'h'));
  left.addEventListener('pointerdown', e => startNew(e, 'v'));
  new ResizeObserver(drawRulers).observe(wrap);
  store.on(w => { if (w === 'view' || (w as string) === 'viewRot' || w === 'prefs' || w === 'theme' || w === 'fit') drawRulers(); if (w === 'doc' || w === 'pages') { invalidateSnap(); requestOverlay(); } });
  posListeners.push(e => { cursorPos = { x: e.x, y: e.y }; drawRulers(); });
  drawRulers();
}
function visible() { const r = viewRotation(); return store.prefs.rulers && !r.deg && !r.flip; } // rulers make no sense on a turned view
export function drawRulers() {
  if (!top) return;
  const on = visible();
  [top, left, corner].forEach(el => (el.style.display = on ? '' : 'none'));
  stage.classList.toggle('with-rulers', on);
  if (!on) return;
  const r = stageRect();
  const dpr = window.devicePixelRatio || 1;
  const cs = getComputedStyle(document.documentElement);
  const bg = cs.getPropertyValue('--ui-secondary').trim() || '#1e1e1e', fg = cs.getPropertyValue('--text-dim').trim() || '#aaa', acc = cs.getPropertyValue('--accent').trim() || '#f44';
  const z = store.view.zoom;
  // pick a tick spacing that keeps labels ~60px apart
  const steps = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 5000];
  const major = steps.find(s => s * z >= 60) || 10000;
  const minor = major / (String(major).startsWith('25') ? 5 : String(major).startsWith('2') ? 4 : 5);
  const paint = (cv: HTMLCanvasElement, horiz: boolean) => {
    const W = horiz ? r.width : RW, H = horiz ? RW : r.height;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); cv.style.width = W + 'px'; cv.style.height = H + 'px';
    const c = cv.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.fillStyle = bg; c.fillRect(0, 0, W, H);
    c.strokeStyle = fg; c.fillStyle = fg; c.lineWidth = 1; c.font = '9px "Helvetica Neue", Arial, sans-serif';
    const off = horiz ? store.view.x : store.view.y, len = horiz ? W : H;
    // page extent highlight
    const p0 = off, p1 = off + (horiz ? store.page.w : store.page.h) * z;
    c.globalAlpha = 0.12; c.fillStyle = acc; horiz ? c.fillRect(p0, 0, p1 - p0, H) : c.fillRect(0, p0, W, p1 - p0); c.globalAlpha = 1; c.fillStyle = fg;
    const start = Math.floor(-off / z / minor) * minor, end = (len - off) / z;
    c.beginPath();
    for (let v = start; v <= end; v += minor) {
      const s = Math.round(v * z + off) + 0.5;
      const isMajor = Math.abs(v / major - Math.round(v / major)) < 1e-6;
      const t = isMajor ? RW * 0.6 : RW * 0.25;
      if (horiz) { c.moveTo(s, RW); c.lineTo(s, RW - t); } else { c.moveTo(RW, s); c.lineTo(RW - t, s); }
      if (isMajor) {
        const lbl = String(Math.round(v));
        if (horiz) c.fillText(lbl, s + 2, 9); else { c.save(); c.translate(9, s + 2); c.rotate(-Math.PI / 2); c.fillText(lbl, -c.measureText(lbl).width - 2, 0); c.restore(); }
      }
    }
    c.stroke();
    if (cursorPos) { c.strokeStyle = acc; c.beginPath(); const s = Math.round((horiz ? cursorPos.x : cursorPos.y) * z + off) + 0.5; if (horiz) { c.moveTo(s, 0); c.lineTo(s, RW); } else { c.moveTo(0, s); c.lineTo(RW, s); } c.stroke(); }
    c.strokeStyle = cs.getPropertyValue('--ui-border').trim() || '#444'; c.beginPath(); if (horiz) { c.moveTo(0, RW - 0.5); c.lineTo(W, RW - 0.5); } else { c.moveTo(RW - 0.5, 0); c.lineTo(RW - 0.5, H); } c.stroke();
  };
  paint(top, true); paint(left, false);
}
function startNew(e: PointerEvent, o: 'v' | 'h') {
  e.preventDefault();
  const g: Guide = { o, v: 0 };
  drag = { g, isNew: true, page: store.page.id };
  follow(e);
}
function worldAt(e: PointerEvent) { return store.screenToWorld(stageLocal(e.clientX, e.clientY)); }
function follow(first: PointerEvent) {
  const mv = (e: PointerEvent) => {
    if (!drag) return;
    const w = worldAt(e);
    let v = drag.g.o === 'v' ? w.x : w.y;
    if (!e.ctrlKey) v = Math.round(v * (store.view.zoom >= 4 ? 4 : 1)) / (store.view.zoom >= 4 ? 4 : 1);
    drag.g.v = v;
    requestOverlay();
  };
  const up = (e: PointerEvent) => {
    window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up);
    if (!drag) return;
    const d = drag; drag = null;
    const r = stageRect();
    const overRuler = d.g.o === 'v' ? e.clientX - r.left < RW : e.clientY - r.top < RW;
    const page = store.doc.pages.find(p => p.id === d.page); if (!page) return;
    page.guides = page.guides || [];
    if (overRuler) { page.guides = page.guides.filter(x => x !== d.g); if (!d.isNew) store.commit('Remove guide'); requestOverlay(); return; }
    if (d.isNew) page.guides.push(d.g);
    invalidateSnap();
    store.commit(d.isNew ? 'Add guide' : 'Move guide');
  };
  window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
  mv(first);
}
/** Grab an existing guide with the Select / Reshape tools. */
preDown.push(e => {
  if (!visible() || !['select', 'direct'].includes(store.tool) || store.prefs.guidesLocked) return false;
  const gs = store.page.guides || [];
  for (const g of gs) {
    const s = store.worldToScreen({ x: g.v, y: g.v });
    if ((g.o === 'v' && Math.abs(e.sx - s.x) < 4) || (g.o === 'h' && Math.abs(e.sy - s.y) < 4)) {
      drag = { g, isNew: false, page: store.page.id };
      follow(e.e as PointerEvent);
      return true;
    }
  }
  return false;
});
overlayExtras.push(() => {
  const gs = [...(store.page.guides || [])];
  if (drag && drag.isNew && drag.page === store.page.id) gs.push(drag.g);
  if (!gs.length || !visible()) return '';
  const r = stageRect();
  return gs.map(g => {
    const s = store.worldToScreen({ x: g.v, y: g.v });
    return g.o === 'v' ? `<line x1="${s.x}" y1="0" x2="${s.x}" y2="${r.height}" class="ov-rguide${drag?.g === g ? ' drag' : ''}"/>` : `<line x1="0" y1="${s.y}" x2="${r.width}" y2="${s.y}" class="ov-rguide${drag?.g === g ? ' drag' : ''}"/>`;
  }).join('');
});
