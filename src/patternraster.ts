// Bitmap cache for heavy patterns. A pattern made from a page (or with effects inside) can hold thousands of
// points and its own effects, and the browser redraws all of it for every tile of the pattern, in every
// object that uses it, on every repaint. Such patterns are drawn once into a bitmap at a resolution that
// matches how big a pattern tile currently shows on screen, and objects are filled with that image instead
// (the same picture, at a fraction of the cost). When you zoom in far enough that the bitmap would look
// soft, a sharper one is made in the background and swapped in.
import { store } from './store';
import { noteBackgroundWork } from './perfmodel';

/** Patterns whose tile markup is at least this long (characters) are drawn from a bitmap. */
export const HEAVY = 20000;
interface Entry { px: number; url: string; key: string }
/** What's needed to redraw a pattern's bitmap sharper later (when you zoom in). */
const sources = new Map<string, { key: string; vb: number[]; body: string; worldW: number }>();
const cache = new Map<string, Entry[]>(); // pattern id → its bitmaps, by size (a few kept)
const pending = new Set<string>();
let version = 0;
/** Changes whenever a bitmap is added (part of the render cache key, so objects pick it up). */
export const patternRasterVersion = () => version;

/** Bitmap width wanted for a pattern tile shown `worldW` wide (world units): screen size, rounded up to 2^n. */
export function wantedPx(worldW: number): number {
  const z = store.view.zoom * (window.devicePixelRatio || 1);
  const px = Math.max(64, Math.min(2048, worldW * z * 1.25));
  return 2 ** Math.ceil(Math.log2(px));
}
/**
 * The bitmap to use for this pattern, or null (draw it as vectors) while none is ready. Asks for a sharper
 * one in the background when the current one is too small for the zoom.
 */
export function patternBitmap(id: string, key: string, vb: number[], body: string, worldW: number): Entry | null {
  const src = sources.get(id);
  if (!src || src.key !== key || worldW > src.worldW) sources.set(id, { key, vb, body, worldW: src && src.key === key ? Math.max(src.worldW, worldW) : worldW });
  const want = wantedPx(worldW);
  const list = (cache.get(id) || []).filter(e => e.key === key);
  // the smallest bitmap that's sharp enough (a much bigger one is expensive to decode and scale every time it
  // is drawn), else the biggest there is while a sharp enough one is made
  const fit = list.filter(e => e.px >= want).sort((a, b) => a.px - b.px)[0];
  if (!fit) request(id, key, vb, body, want);
  return fit || list.sort((a, b) => b.px - a.px)[0] || null;
}
const stats = { requests: 0, made: 0 };
(window as any).tpPatternStats = () => stats;
function request(id: string, key: string, vb: number[], body: string, px: number) {
  stats.requests++;
  const tag = id + '|' + px + '|' + key.length;
  if (pending.has(tag)) return;
  pending.add(tag);
  const run = async () => {
    noteBackgroundWork();
    try {
      const w = px, h = Math.max(1, Math.round(px * (vb[3] / (vb[2] || 1))));
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="${vb.join(' ')}" preserveAspectRatio="none">${body}</svg>`;
      const img = new Image();
      const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
      img.src = url;
      await img.decode();
      URL.revokeObjectURL(url);
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      c.getContext('2d')!.drawImage(img, 0, 0, w, h);
      // WebP keeps transparency and is far smaller than PNG; it's embedded as text in the drawing's markup
      const blob: Blob | null = await new Promise(r => c.toBlob(r, 'image/webp', 0.92));
      if (!blob) return;
      const data: string = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result as string); fr.readAsDataURL(blob); });
      const list = (cache.get(id) || []).filter(e => e.key === key && e.px !== px);
      list.push({ px, url: data, key }); stats.made++;
      // keep the three sizes used most recently
      while (list.length > 3) list.shift();
      cache.set(id, list);
      version++;
      store.refresh(); // re-render (nothing in the drawing changed): objects using this pattern switch to the bitmap
      store.emit('patternbitmap'); // tiles drawn with a blurrier one are redrawn
    } catch { /* stays vector */ } finally { pending.delete(tag); }
  };
  const ric = (window as any).requestIdleCallback;
  if (ric) ric(run, { timeout: 1500 }); else setTimeout(run, 50);
}
(window as any).tpPatternRaster = () => [...cache.entries()].map(([id, l]) => ({ id, sizes: l.map(e => e.px + 'px/' + Math.round(e.url.length / 1024) + 'KB') }));
const lastPicked = new Map<string, number>();

// zooming in doesn't re-render objects (their markup is cached), so check the bitmaps' sharpness here
let zt = 0;
store.on(w => {
  if (w !== 'view' || !sources.size) return;
  clearTimeout(zt);
  zt = window.setTimeout(() => {
    // a different zoom wants a different size: re-render so the defs pick the right one (made if needed)
    let changed = false;
    for (const [id, src] of sources) { const want = wantedPx(src.worldW); const list = (cache.get(id) || []).filter(e => e.key === src.key); const fit = list.filter(e => e.px >= want).sort((a, b) => a.px - b.px)[0]; if (!fit) request(id, src.key, src.vb, src.body, want); else if (fit.px !== lastPicked.get(id)) { if (lastPicked.has(id)) changed = true; lastPicked.set(id, fit.px); } }
    if (changed) store.refresh();
  }, 300);
});
