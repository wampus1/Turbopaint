// Paint (pixels): a raster brush for painterly work that vector strokes can't do well (soft build-up,
// smudging, blending). It paints into a bitmap object, a "paint layer": an ordinary picture that can be moved,
// scaled, masked, given effects and exported with everything else. Strokes go to the selected paint layer, or
// the one under the pointer, or a new page-sized one.
import { registerTool, type PEvt } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { requestOverlay, lastPointer, artOrigin } from '../canvas';
import { sp, label } from './helpers';
import { inv, mul, type Pt } from '../geom';
import { newImage, uid, type ImageItem, type Mat } from '../model';
import { parseColor } from '../color';
import { toast } from '../ops';
import { sampleVisible } from './shapes';

type Mode = 'paint' | 'erase' | 'smudge' | 'blur';
const O = () => store.opts as any;
const size = () => +(O().pxSize ?? 24);
const hard = () => +(O().pxHard ?? 0.4);
const opac = () => +(O().pxOpacity ?? 0.9);
const mode = (): Mode => O().pxMode || 'paint';
/** pixels per document unit for new paint layers (2 = sharp on high-density screens and at 200% zoom) */
const RES = 2;

interface Session {
  it: ImageItem; m: Mat; im: Mat; k: { x: number; y: number }; // world matrix, its inverse, pixels per unit
  base: HTMLCanvasElement; work: HTMLCanvasElement; stroke: HTMLCanvasElement; view: HTMLCanvasElement;
  ready: boolean; queue: [number, number, number][]; last: { x: number; y: number; p: number } | null; carry: number;
  smudge?: HTMLCanvasElement; created: boolean; dirty: boolean;
}
let S: Session | null = null;
const imgCache = new Map<string, HTMLImageElement>();
function loadImg(url: string): HTMLImageElement {
  let im = imgCache.get(url);
  if (!im) { im = new Image(); im.decoding = 'async'; im.src = url; imgCache.set(url, im); if (imgCache.size > 12) imgCache.delete(imgCache.keys().next().value!); }
  return im;
}
const isPaintLayer = (it: any): it is ImageItem => it?.type === 'image' && !!it.paint;

/** Where the stroke goes: the selected picture, else a paint layer under the pointer, else nothing (a new one is made). */
function targetAt(e: PEvt): ImageItem | null {
  // "New layer" in the options bar: this stroke starts a fresh one
  if ((window as any).tpPaintNew) { (window as any).tpPaintNew = false; return null; }
  const sel = store.selected();
  if (sel.length === 1 && sel[0].type === 'image' && !sel[0].locked) return sel[0] as ImageItem;
  const L = store.layer;
  for (let i = L.items.length - 1; i >= 0; i--) {
    const it = L.items[i];
    if (!isPaintLayer(it) || !it.visible || it.locked) continue;
    const q = applyM(inv(store.worldMatrix(it.id)), e);
    if (q.x >= 0 && q.y >= 0 && q.x <= it.w && q.y <= it.h) return it;
  }
  // the topmost paint layer of the active layer catches strokes anywhere on the page
  for (let i = L.items.length - 1; i >= 0; i--) { const it = L.items[i]; if (isPaintLayer(it) && it.visible && !it.locked) return it; }
  return null;
}
const applyM = (m: Mat, p: Pt) => ({ x: m[0] * p.x + m[2] * p.y + m[4], y: m[1] * p.x + m[3] * p.y + m[5] });
const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };

function begin(e: PEvt): Session | null {
  let it = targetAt(e), created = false;
  const pg = store.page;
  if (!it) {
    // a new transparent paint layer covering the page
    const w = Math.min(4096, Math.round(pg.w * RES)), h = Math.min(4096, Math.round(pg.h * RES));
    const aid = uid('A'); store.doc.assets[aid] = canvas(w, h).toDataURL('image/png');
    it = newImage(aid, pg.w, pg.h) as ImageItem; it.name = 'Paint layer'; it.paint = { w, h };
    store.layer.items.push(it); store.assetsChanged(); created = true;
  }
  const url = store.doc.assets[it.asset] || '';
  const img = loadImg(url);
  const pw = it.paint?.w || img.naturalWidth || Math.round(it.w * RES), ph = it.paint?.h || img.naturalHeight || Math.round(it.h * RES);
  const m = store.worldMatrix(it.id);
  const s: Session = {
    it, m, im: inv(m), k: { x: pw / it.w, y: ph / it.h },
    base: canvas(pw, ph), work: canvas(pw, ph), stroke: canvas(pw, ph), view: canvas(pw, ph),
    ready: false, queue: [], last: null, carry: 0, created, dirty: false,
  };
  const v = s.view; v.className = 'paint-live';
  Object.assign(v.style, { position: 'absolute', left: '0', top: '0', transformOrigin: '0 0', pointerEvents: 'none', opacity: String(it.opacity ?? 1), imageRendering: it.pixelated ? 'pixelated' : 'auto' });
  const { host, before } = artOrigin(); host.insertBefore(v, before);
  place(s);
  const start = () => {
    if (s.ready) return;
    if (url && img.naturalWidth) { s.base.getContext('2d')!.drawImage(img, 0, 0, pw, ph); }
    s.work.getContext('2d')!.drawImage(s.base, 0, 0);
    s.ready = true;
    for (const q of s.queue.splice(0)) dabTo(s, q[0], q[1], q[2]);
    compose(s);
  };
  if (!url || img.complete) start(); else img.decode().then(start, start);
  return s;
}
/** Lines the live canvas up with the picture on screen. */
function place(s: Session) {
  const o = artOrigin(), z = store.view.zoom;
  const M = mul([z, 0, 0, z, o.x, o.y] as Mat, mul(s.m, [1 / s.k.x, 0, 0, 1 / s.k.y, 0, 0] as Mat));
  s.view.style.transform = `matrix(${M.join(',')})`;
}

const rgb = () => parseColor(store.fill.t === 'solid' ? store.fill.c : '#000000');
const dabCache = new Map<string, HTMLCanvasElement>();
/** A soft round dab (white, alpha falloff by hardness), cached by size. */
function dabImg(r: number, hd: number): HTMLCanvasElement {
  const R = Math.max(1, Math.round(r)), key = R + ':' + hd.toFixed(2);
  let c = dabCache.get(key);
  if (!c) {
    c = canvas(R * 2 + 2, R * 2 + 2); const g = c.getContext('2d')!;
    const gr = g.createRadialGradient(R + 1, R + 1, 0, R + 1, R + 1, R);
    gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(Math.min(0.98, hd), 'rgba(255,255,255,1)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.fillRect(0, 0, c.width, c.height);
    dabCache.set(key, c); if (dabCache.size > 64) dabCache.delete(dabCache.keys().next().value!);
  }
  return c;
}
/** Paints from the last point to (x, y) (picture pixels), dabs spaced along the way. */
function dabTo(s: Session, x: number, y: number, p: number) {
  const kk = (s.k.x + s.k.y) / 2;
  const r0 = Math.max(0.5, (size() / 2) * kk);
  const md = mode();
  const pen = !!lastPointer && lastPointer.pointerType === 'pen';
  const rad = (q: number) => r0 * (pen ? 0.25 + 0.75 * q : 1);
  const from = s.last || { x, y, p };
  const L = Math.hypot(x - from.x, y - from.y);
  const step = Math.max(0.5, r0 * (md === 'smudge' ? 0.12 : 0.18));
  const ctx = (md === 'smudge' || md === 'blur' ? s.work : s.stroke).getContext('2d')!;
  let t = s.last ? step - s.carry : 0;
  if (!s.last) { stamp(s, ctx, x, y, rad(p), p, md, x, y); }
  let px = from.x, py = from.y;
  while (s.last && t <= L) {
    const u = t / L, qx = from.x + (x - from.x) * u, qy = from.y + (y - from.y) * u, qp = from.p + (p - from.p) * u;
    stamp(s, ctx, qx, qy, rad(qp), qp, md, px, py);
    px = qx; py = qy; t += step;
  }
  s.carry = s.last ? L - (t - step) : 0;
  s.last = { x, y, p };
  s.dirty = true;
}
function stamp(s: Session, ctx: CanvasRenderingContext2D, x: number, y: number, r: number, p: number, md: Mode, px: number, py: number) {
  if (md === 'paint' || md === 'erase') {
    // the stroke builds up in its own layer (each dab's strength by pen pressure), shown at the brush opacity
    const d = dabImg(r, hard());
    ctx.globalAlpha = Math.min(1, 0.35 + 0.65 * p) * (md === 'erase' ? 1 : 0.5);
    ctx.drawImage(d, x - d.width / 2, y - d.height / 2);
    return;
  }
  const R = Math.max(1, Math.round(r)), D = R * 2 + 2;
  if (!s.smudge || s.smudge.width !== D) s.smudge = canvas(D, D);
  const g = s.smudge.getContext('2d')!;
  g.globalCompositeOperation = 'copy'; g.globalAlpha = 1;
  if (md === 'smudge') {
    // carry the paint under the previous dab to this one
    g.drawImage(s.work, px - D / 2, py - D / 2, D, D, 0, 0, D, D);
  } else {
    // blur: a softened copy of what's under the brush
    g.filter = `blur(${Math.max(1, R / 4)}px)`; g.drawImage(s.work, x - D / 2, y - D / 2, D, D, 0, 0, D, D); g.filter = 'none';
  }
  g.globalCompositeOperation = 'destination-in'; g.drawImage(dabImg(R, hard()), 0, 0);
  ctx.globalAlpha = opac() * (0.3 + 0.7 * p) * (md === 'smudge' ? 0.85 : 0.6);
  ctx.drawImage(s.smudge, x - D / 2, y - D / 2);
}
/** The live picture: the original with the stroke so far on top (painted, or cut out when erasing). */
function compose(s: Session) {
  if (!s.ready) return;
  const v = s.view.getContext('2d')!, md = mode();
  v.globalCompositeOperation = 'copy'; v.globalAlpha = 1; v.drawImage(s.work, 0, 0);
  if (md === 'paint' || md === 'erase') {
    if (md === 'paint') {
      // colour the stroke's coverage
      const c = rgb(), sc = s.stroke.getContext('2d')!;
      sc.save(); sc.globalCompositeOperation = 'source-in'; sc.globalAlpha = 1; sc.fillStyle = `rgb(${c.r},${c.g},${c.b})`; sc.fillRect(0, 0, s.stroke.width, s.stroke.height); sc.restore();
      v.globalAlpha = opac() * (c.a ?? 1);
    } else v.globalAlpha = opac();
    v.globalCompositeOperation = md === 'erase' ? 'destination-out' : 'source-over';
    v.drawImage(s.stroke, 0, 0);
  }
  v.globalAlpha = 1; v.globalCompositeOperation = 'source-over';
}
let raf = 0;
const schedule = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; if (S) { compose(S); place(S); } }); };

function toPx(s: Session, e: Pt) { const q = applyM(s.im, e); return { x: q.x * s.k.x, y: q.y * s.k.y }; }
function feed(e: PEvt) {
  if (!S) return;
  const q = toPx(S, e), p = e.pointerType === 'pen' ? Math.max(0.05, e.pressure) : 0.7;
  if (!S.ready) { S.queue.push([q.x, q.y, p]); return; }
  dabTo(S, q.x, q.y, p); schedule();
}
function end(commit: boolean) {
  const s = S; S = null; if (raf) { cancelAnimationFrame(raf); raf = 0; }
  if (!s) return;
  const finish = () => {
    if (commit && s.dirty) {
      compose(s);
      const aid = uid('A');
      store.doc.assets[aid] = s.view.toDataURL('image/png');
      s.it.asset = aid; s.it.paint = { w: s.view.width, h: s.view.height };
      store.assetsChanged();
      store.commit(s.created ? 'New paint layer' : 'Paint');
      store.select([s.it.id]);
    } else if (s.created) store.revert();
    // the picture keeps showing until the document has redrawn with the new pixels
    setTimeout(() => s.view.remove(), 120);
  };
  if (!s.ready) { const t = setInterval(() => { if (s.ready) { clearInterval(t); finish(); } }, 30); setTimeout(() => clearInterval(t), 3000); }
  else finish();
}

registerTool({
  id: 'paint', label: 'Paint (pixels)', key: 'shift+j', icon: I.paintPx,
  hint: 'Paint pixels on a paint layer · soft brush with pen pressure · modes: Paint, Erase, Smudge, Blur · [ and ] size · Alt+click picks a colour · Paints on the selected picture or paint layer, else makes a new one',
  cursor: 'none',
  down(e) {
    // Alt+click picks the colour you see (painters switch colours constantly)
    if (e.alt) { void sampleVisible({ x: e.x, y: e.y }).then(c => { if (c) { store.fill = { t: 'solid', c }; store.pushRecent(c); store.emit('paint'); } }); return; }
    S = begin(e);
    if (S?.created) toast('New paint layer: strokes go here until you select another picture');
    feed(e);
  },
  move(e) { feed(e); requestOverlay(); },
  up() { end(true); },
  cancel() { end(false); },
  hover() { requestOverlay(); },
  leave() { requestOverlay(); },
  keydown(k) {
    if (k.key === '[' || k.key === ']') { O().pxSize = Math.max(1, Math.min(400, size() * (k.key === ']' ? 1.15 : 1 / 1.15))); store.savePrefs(); requestOverlay(); return true; }
    return false;
  },
  overlay() {
    if (!lastPointer) return '';
    const r = (size() / 2) * store.view.zoom, c = sp(lastPointer);
    let s = `<circle cx="${c.x}" cy="${c.y}" r="${Math.max(2, r)}" class="ov-brush"/>`;
    if (hard() < 0.9) s += `<circle cx="${c.x}" cy="${c.y}" r="${Math.max(1, r * Math.max(0.15, hard()))}" class="ov-brush" opacity="0.5"/>`;
    if (mode() !== 'paint' && !S) s += label(c.x + r + 6, c.y - 6, mode()[0].toUpperCase() + mode().slice(1));
    return s;
  },
});
