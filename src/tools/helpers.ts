import { store } from '../store';
import { fastJSON } from '../fastjson';
import { Item, cloneItem } from '../model';
import { Pt, Rect, mul, inv, matStr, ptsBounds, rectCorners } from '../geom';
import type { Mat } from '../model';
import { cursorUpdate, setFullFilterRegions } from '../canvas';
import { settleAfter, cancelSettle } from '../idle';
import { perfOn, noteAction } from '../perfmodel';
import { clipRun, withClipRuns, transformSelection, applyTransform } from '../ops';
import { splitForDrag, Split } from '../split';

/** Remembers original item states so a drag can be re-applied from scratch every frame. */
export class LiveEdit {
  orig = new Map<string, string>();
  constructor(public ids: string[]) { ids.forEach(id => { const it = store.get(id); if (it) this.orig.set(id, fastJSON(it)); }); }
  reset() {
    for (const [id, json] of this.orig) {
      const f = store.find(id); if (!f) continue;
      f.parent[f.index] = JSON.parse(json);
    }
  }
  original(id: string): Item | null { const j = this.orig.get(id); return j ? JSON.parse(j) : null; }
}

export const sp = (p: Pt) => store.worldToScreen(p);
/** Scratch/TurboWarp-style controls (Preferences → Traditional controls, on by default). */
export const traditional = () => store.prefs.traditional !== false;
/** The angle Shift snaps to: 45° with traditional controls, 15° otherwise. */
export const angleStep = () => (traditional() ? Math.PI / 4 : Math.PI / 12);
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
/**
 * Symmetry (the mode bar's mirror / radial setting) for whole objects: mirrored or rotated copies of a newly
 * drawn shape, line or path, around the page centre. Returns the copies' ids.
 */
export function addSymmetryCopies(it: Item, cont: Item[]): string[] {
  const mode = store.opts.symmetry; if (!mode || mode === 'off') return [];
  const cx = store.page.w / 2, cy = store.page.h / 2;
  const mats: Mat[] = [];
  if (mode === 'x' || mode === 'xy') mats.push([-1, 0, 0, 1, 2 * cx, 0]);
  if (mode === 'y' || mode === 'xy') mats.push([1, 0, 0, -1, 0, 2 * cy]);
  if (mode === 'xy') mats.push([-1, 0, 0, -1, 2 * cx, 2 * cy]);
  if (mode === 'radial') {
    const n = Math.max(2, store.opts.symmetryN);
    for (let k = 1; k < n; k++) { const a = (k * 2 * Math.PI) / n, c = Math.cos(a), s = Math.sin(a); mats.push([c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy]); }
  }
  const ids: string[] = [];
  let at = cont.indexOf(it) + 1;
  for (const M of mats) { const c = cloneItem(it); applyTransform(c, M, false); cont.splice(at++, 0, c); ids.push(c.id); }
  return ids;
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
  private split: Split | null = null;
  private started = false;
  private shown: Mat = [1, 0, 0, 1, 0, 0];
  constructor(public ids: string[]) {}
  /** Prepared on the first move (a plain click never pays for it). */
  private start() {
    this.started = true;
    const all = withClipRuns(this.ids);
    // moving objects can bring effect areas into view that were clipped off: give them their full region
    setFullFilterRegions(all);
    // dragged objects get their own layer: the rest of the drawing isn't repainted during the drag
    this.split = splitForDrag(all, { multi: true });
    for (const id of all) {
      const it = store.get(id); if (!it) continue;
      const own = this.split ? [...(this.split.clones.get(id) || []).slice(0, 1), ...(this.split.clones.get('ov:' + id) || [])]
        : [document.getElementById('el-' + id), ...document.querySelectorAll(`[data-overlay-of="${id}"]`)];
      const els = [...own, ...document.querySelectorAll(`#mk-${CSS.escape(id)} > *`)].filter(el => el && !(el.tagName === 'use' && el.getAttribute('href')?.startsWith('#el-'))) as Element[];
      this.parts.push({ els, m: it.m, P: store.parentMatrix(id), orig: els.map(e => e.getAttribute('transform')) });
      const mk = document.getElementById('mk-' + id);
      if (mk) this.masks.push({ el: mk, orig: MASK_A.map(a => mk.getAttribute(a) || ''), P: store.parentMatrix(id) });
    }
  }
  apply(W: Mat) {
    if (!this.started) this.start();
    this.W = W;
    const pure = Math.abs(W[0] - 1) + Math.abs(W[1]) + Math.abs(W[2]) + Math.abs(W[3] - 1) < 1e-9;
    noteAction(pure ? 'move' : 'transform');
    if (this.split && store.prefs.perfMode !== 'optimized' && pure) {
      // unoptimized: a plain move shifts the dragged layer by whole device pixels (no resampling, no blur);
      // the exact position is drawn on release
      const z = store.view.zoom, dpr = window.devicePixelRatio || 1;
      const tx = Math.round(W[4] * z * dpr) / dpr, ty = Math.round(W[5] * z * dpr) / dpr;
      this.setT(`translate(${tx}px, ${ty}px)`);
      return;
    }
    if (this.split && (store.prefs.perfMode === 'optimized' || (!pure && perfOn('transformPreview')))) {
      // the GPU transforms the dragged layer relative to what it currently shows (nothing is repainted);
      // when scaling/rotating pauses, the objects are redrawn sharp at their real transform
      const D = mul(W, inv(this.shown)), z = store.view.zoom, v = store.view;
      const V: Mat = [z, 0, 0, z, v.x, v.y];
      const S = mul(mul(V, D), inv(V));
      this.setT(`matrix(${S.map(n => +n.toFixed(6)).join(',')})`);
      if (!pure) settleAfter('drag-preview', () => this.settle(), 140); else cancelSettle('drag-preview');
      return;
    }
    this.settle();
  }
  private setT(t: string) { for (const l of this.split!.lives) l.style.transform = t; }
  /** Draws the previewed transform for real (sharp), instead of as a GPU-transformed picture. */
  private settle() {
    const W = this.W;
    if (this.split) { this.setT(''); this.shown = W; }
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
  private unsplit() { this.split?.restore(); this.split = null; if (this.started) setFullFilterRegions(null); }
  reset() { cancelSettle('drag-preview'); this.shown = [1, 0, 0, 1, 0, 0]; this.restoreMasks(); this.parts.forEach(p => p.els.forEach((el, i) => { const o = p.orig[i]; if (o === null) el.removeAttribute('transform'); else el.setAttribute('transform', o); })); this.unsplit(); this.W = [1, 0, 0, 1, 0, 0]; }
  moved() { const w = this.W; return Math.abs(w[0] - 1) + Math.abs(w[1]) + Math.abs(w[2]) + Math.abs(w[3] - 1) > 1e-6 || Math.abs(w[4]) + Math.abs(w[5]) > 1e-6; }
  /** Applies the previewed transform to the document. */
  commit(label: string) { const W = this.W; this.reset(); this.W = W; transformSelection(W, this.ids); store.commit(label); }
}

/** One arrow-key nudge (page units): about one screen pixel at the current zoom, on a tidy step, and never more than 1. */
export function nudgeBase(): number {
  const z = store.view.zoom; if (z <= 1) return 1;
  const raw = 1 / z;
  for (let m = 1; m > 1e-5; m /= 10) for (const k of [1, 0.5, 0.25, 0.2]) if (k * m <= raw + 1e-9) return k * m;
  return 1e-5;
}
/** The nudge for these modifiers: Shift ×10, Ctrl (or Alt) ×0.1. */
export function nudgeStep(m: { shift?: boolean; alt?: boolean; ctrl?: boolean }): number {
  const b = nudgeBase();
  return m.shift ? b * 10 : m.ctrl || m.alt ? b * 0.1 : b;
}
