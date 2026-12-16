// Costly effects, zoomed far in. An effect works out every pixel of its region at the screen's resolution, and
// some reach far around each pixel (a watercolour's blooms, a wide glow or blur): zoomed in, every tile of the
// canvas then computes thousands of pixels around itself, seconds per tile, and the drawing seems to vanish
// while it catches up. Such an object is drawn once, with its effects, into a bitmap of a bounded size; tiles
// zoomed in past that bitmap's own resolution show the right part of it instead of computing the effect again.
// The effects are soft by nature, so the bitmap scaled up looks the same; everything else stays sharp vector.
import { store } from './store';
import { tileSVG } from './render';
import { svgURL } from './svgurl';
import { fxMargin, fxReadReach } from './effects';
import { itemSig } from './fastjson';
import type { Item } from './model';
import type { Rect } from './geom';

/** At most this many pixels in a bitmap (it is drawn once, on the main thread). */
const MAX_PX = 2.4e6, MAX_SIDE = 2400;
/** An effect whose reach on screen is past this many device pixels is costly enough to use a bitmap. */
const REACH_PX = 160;

interface Entry { key: string; box: Rect; s: number; canvas: HTMLCanvasElement | null; failed?: boolean }
const cache = new Map<string, Entry>();
let onReady: () => void = () => {};
export function onFxBitmap(f: () => void) { onReady = f; }

const scaleOf = (m: number[]) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
/** Objects whose effects can be swapped for a bitmap: nothing around them (a group's effects, opacity or blend,
 *  shading clipped to them) depends on them being drawn live. */
function eligible(it: Item): boolean {
  if (it.clip || (it.type !== 'path' && it.type !== 'group')) return false;
  const f = store.find(it.id); if (!f) return false;
  if (f.parent[f.index + 1]?.clip) return false;
  for (const g of f.path) if (g.fx.some(e => e.on) || g.opacity < 1 || (g.blend && g.blend !== 'normal')) return false;
  // nor its layer's effects (they apply to the layer as a whole)
  const top = f.path.length ? f.path[0] : it;
  const L = store.page.layers.find(l => l.items.includes(top));
  return !!L && !(L as any).adjust && !((L as any).fx || []).some((e: { on: boolean }) => e.on) && !((L as any).depth > 0);
}
/** How far (world units) an object's effects reach and read, and the world box they cover. */
function reachOf(it: Item): { r: number; box: Rect } | null {
  const act = it.fx.filter(e => e.on); if (!act.length) return null;
  const b = store.bounds(it.id); if (!b) return null;
  const k = scaleOf(store.worldMatrix(it.id));
  const m = fxMargin(act) * k, r = Math.max(fxReadReach(act), fxMargin(act)) * k;
  return { r, box: { x: b.x - m, y: b.y - m, w: b.w + 2 * m, h: b.h + 2 * m } };
}

/**
 * For a tile at `zpx` device pixels per world unit: the objects to draw from their bitmaps (ready ones get
 * markup in `sub`), and the ones whose bitmap is still being made (drawn without effects for now).
 */
export function fxPlan(items: Item[], zpx: number, tile: Rect): { sub: Map<string, Entry>; noFx: Set<string> } | null {
  let sub: Map<string, Entry> | null = null, noFx: Set<string> | null = null;
  for (const it of items) {
    const rr = reachOf(it); if (!rr || rr.r * zpx < REACH_PX) continue;
    const bx = rr.box; if (bx.x > tile.x + tile.w || bx.y > tile.y + tile.h || bx.x + bx.w < tile.x || bx.y + bx.h < tile.y) continue;
    const s = Math.min(Math.sqrt(MAX_PX / Math.max(1, rr.box.w * rr.box.h)), MAX_SIDE / Math.max(rr.box.w, rr.box.h));
    if (s >= zpx * 0.9 || !eligible(it)) continue; // drawing it live is no costlier than its bitmap
    const key = itemSig(it) + '|' + store.worldMatrix(it.id).map(v => v.toFixed(4)).join(',');
    let e = cache.get(it.id);
    if (!e || e.key !== key) { e = { key, box: rr.box, s, canvas: null }; cache.set(it.id, e); make(it, e); }
    if (e.failed) continue;
    if (e.canvas) (sub ||= new Map()).set(it.id, e);
    else (noFx ||= new Set()).add(it.id);
  }
  return sub || noFx ? { sub: sub || new Map(), noFx: noFx || new Set() } : null;
}

/** Draws the object alone (its groups' placement, nothing else) with its effects into a bitmap. */
function make(it: Item, e: Entry) {
  const W = Math.max(1, Math.round(e.box.w * e.s)), H = Math.max(1, Math.round(e.box.h * e.s));
  const f = store.find(it.id); if (!f) { e.failed = true; return; }
  const keep = new Set<string>([it.id, ...f.path.map(g => g.id)]);
  const top = f.path.length ? f.path[0].id : it.id;
  const hidden = new Set<string>();
  const hideOthers = (list: Item[]) => { for (const x of list) { if (!keep.has(x.id)) hidden.add(x.id); else if (x.type === 'group') hideOthers(x.children); } };
  store.page.layers.forEach(l => hideOthers(l.items));
  let svg: string;
  try { svg = tileSVG(store.doc, store.page, e.box, W, H, { lite: false, cull: x => x.id === top, cacheKey: 'fxbmp', outline: false, hidden }); }
  catch { e.failed = true; return; }
  const key = e.key;
  // made after the current frame, so the tile that asked for it shows first
  setTimeout(() => {
    svgURL(svg).then(url => {
      const img = new Image(); img.src = url;
      return img.decode().then(() => {
        URL.revokeObjectURL(url);
        if (cache.get(it.id) !== e || e.key !== key) return;
        const c = document.createElement('canvas'); c.width = W; c.height = H;
        c.getContext('2d')!.drawImage(img, 0, 0, W, H);
        e.canvas = c;
        onReady();
      });
    }).catch(() => { e.failed = true; onReady(); });
  }, 30);
}

/** Markup for the part of an object's bitmap that a tile shows, placed in the object's parent space. */
export function fxSubstitute(it: Item, e: Entry, box: Rect, zpx: number): string {
  const c = e.canvas!; const s = e.s;
  // the tile (a little more) in bitmap pixels
  const pad = 2 / s;
  const x0 = Math.max(e.box.x, box.x - pad), y0 = Math.max(e.box.y, box.y - pad), x1 = Math.min(e.box.x + e.box.w, box.x + box.w + pad), y1 = Math.min(e.box.y + e.box.h, box.y + box.h + pad);
  if (x1 <= x0 || y1 <= y0) return '';
  const sx = Math.floor((x0 - e.box.x) * s), sy = Math.floor((y0 - e.box.y) * s), sw = Math.min(c.width - sx, Math.ceil((x1 - e.box.x) * s) - sx), sh = Math.min(c.height - sy, Math.ceil((y1 - e.box.y) * s) - sy);
  if (sw <= 0 || sh <= 0) return '';
  const cc = document.createElement('canvas'); cc.width = sw; cc.height = sh;
  cc.getContext('2d')!.drawImage(c, sx, sy, sw, sh, 0, 0, sw, sh);
  const url = cc.toDataURL('image/png');
  const wx = e.box.x + sx / s, wy = e.box.y + sy / s;
  // world → the object's parent space
  const P = store.parentMatrix(it.id), d = P[0] * P[3] - P[1] * P[2];
  const I = [P[3] / d, -P[1] / d, -P[2] / d, P[0] / d, (P[2] * P[5] - P[3] * P[4]) / d, (P[1] * P[4] - P[0] * P[5]) / d];
  const tr = I.every((v, i) => Math.abs(v - [1, 0, 0, 1, 0, 0][i]) < 1e-9) ? '' : ` transform="matrix(${I.map(v => +v.toFixed(6)).join(' ')})"`;
  const blend = it.blend && it.blend !== 'normal' ? ` style="mix-blend-mode:${it.blend}"` : '';
  void zpx;
  return `<image${tr}${blend} x="${+wx.toFixed(4)}" y="${+wy.toFixed(4)}" width="${+(sw / s).toFixed(4)}" height="${+(sh / s).toFixed(4)}" preserveAspectRatio="none" href="${url}"/>`;
}
export function fxBitmapsClear() { cache.clear(); }
