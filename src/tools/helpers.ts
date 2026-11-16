import { store } from '../store';
import { Item, cloneItem } from '../model';
import { Pt, Rect, mul, inv, matStr, ptsBounds, rectCorners } from '../geom';
import type { Mat } from '../model';
import { cursorUpdate } from '../canvas';
import { clipRun, withClipRuns, transformSelection } from '../ops';

/** Remembers original item states so a drag can be re-applied from scratch every frame. */
export class LiveEdit {
  orig = new Map<string, string>();
  constructor(public ids: string[]) { ids.forEach(id => { const it = store.get(id); if (it) this.orig.set(id, JSON.stringify(it)); }); }
  reset() {
    for (const [id, json] of this.orig) {
      const f = store.find(id); if (!f) continue;
      f.parent[f.index] = JSON.parse(json);
    }
  }
  original(id: string): Item | null { const j = this.orig.get(id); return j ? JSON.parse(j) : null; }
}

export const sp = (p: Pt) => store.worldToScreen(p);
export function rectScreen(r: Rect) {
  const a = sp({ x: r.x, y: r.y }), b = sp({ x: r.x + r.w, y: r.y + r.h });
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}
export function setCursor(t: { cursor?: string }, c: string) { if (t.cursor !== c) { t.cursor = c; cursorUpdate(); } }
export function label(x: number, y: number, text: string) {
  const w = text.length * 6.4 + 12;
  return `<g class="ov-label" transform="translate(${x - w / 2} ${y})"><rect width="${w}" height="18" rx="4"/><text x="${w / 2}" y="12.5">${text}</text></g>`;
}
export const fmt = (n: number) => (Math.round(n * 10) / 10).toString();
export function duplicateInPlace(ids: string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const f = store.find(id); if (!f) continue;
    const run = clipRun(f.parent, f.index);
    const copies = [f.item, ...run].map(x => cloneItem(x));
    f.parent.splice(f.index + 1 + run.length, 0, ...copies);
    out.push(copies[0].id);
  }
  return out;
}
/** With the "return to Select" preference on, switches back to the Select tool. */
export function backToSelect(): boolean {
  if (!store.prefs.returnToSelect || store.tool === 'select') return false;
  store.setTool('select');
  return true;
}
export function brushCursor(size: number, e: Pt | null, cls = 'ov-brush') {
  if (!e) return '';
  const s = sp(e);
  return `<circle cx="${s.x}" cy="${s.y}" r="${Math.max(1, (size / 2) * store.view.zoom)}" class="${cls}"/>`;
}

/**
 * Live drag preview: instead of rebuilding the whole drawing on every mouse move, only the moved
 * elements' transform attributes change. The real geometry update happens once, on release.
 */
const MASK_A = ['x', 'y', 'width', 'height'];
export class TransformPreview {
  W: Mat = [1, 0, 0, 1, 0, 0];
  private parts: { els: Element[]; m: Mat; P: Mat; orig: (string | null)[] }[] = [];
  private masks: { el: Element; orig: string[]; P: Mat }[] = [];
  constructor(public ids: string[]) {
    // masks hug their shapes, so their region travels with the drag (restored on release)
    for (const id of withClipRuns(ids)) {
      const mk = document.getElementById('mk-' + id); if (!mk) continue;
      this.masks.push({ el: mk, orig: MASK_A.map(a => mk.getAttribute(a) || ''), P: store.parentMatrix(id) });
    }
    for (const id of withClipRuns(ids)) {
      const it = store.get(id); if (!it) continue;
      const els = [document.getElementById('el-' + id), ...document.querySelectorAll(`[data-overlay-of="${id}"], #mk-${CSS.escape(id)} > *`)].filter(el => el && !(el.tagName === 'use' && el.getAttribute('href')?.startsWith('#el-'))) as Element[];
      this.parts.push({ els, m: it.m, P: store.parentMatrix(id), orig: els.map(e => e.getAttribute('transform')) });
    }
  }
  apply(W: Mat) {
    this.W = W;
    for (const mk of this.masks) {
      const [x, y, w, h] = mk.orig.map(Number);
      if (!isFinite(x) || w > 100000) continue;
      const local = mul(mul(inv(mk.P), W), mk.P);
      const r = ptsBounds(rectCorners({ x, y, w, h }, local));
      [r.x, r.y, r.w, r.h].forEach((v, i) => mk.el.setAttribute(MASK_A[i], String(+v.toFixed(2))));
    }
    for (const p of this.parts) {
      const local = mul(mul(inv(p.P), W), p.P);
      const t = matStr(mul(local, p.m));
      p.els.forEach(el => el.setAttribute('transform', t));
    }
  }
  /** Bounds of a world rect after the current preview transform. */
  box(r: Rect): Rect { return ptsBounds(rectCorners(r, this.W)); }
  private restoreMasks() { this.masks.forEach(m => MASK_A.forEach((a, i) => m.el.setAttribute(a, m.orig[i]))); }
  reset() { this.restoreMasks(); this.parts.forEach(p => p.els.forEach((el, i) => { const o = p.orig[i]; if (o === null) el.removeAttribute('transform'); else el.setAttribute('transform', o); })); this.W = [1, 0, 0, 1, 0, 0]; }
  moved() { const w = this.W; return Math.abs(w[0] - 1) + Math.abs(w[1]) + Math.abs(w[2]) + Math.abs(w[3] - 1) > 1e-6 || Math.abs(w[4]) + Math.abs(w[5]) > 1e-6; }
  /** Applies the previewed transform to the document. */
  commit(label: string) { const W = this.W; this.restoreMasks(); transformSelection(W, this.ids); store.commit(label); }
}
