// Bitmap cache for Light Shafts on layers. Shafts are a zoom blur: every pixel reads far across the page, so
// the browser, which draws the canvas in raster tiles, recomputes the whole effect once per tile (seconds on a
// big page). On the canvas, the light of each shaft effect is drawn once into a bitmap and used as an image;
// when what's under it changes, the old bitmap stays up while a new one is made in the background.
// Exports always compute the effect exactly.
import { store } from './store';
import { noteBackgroundWork } from './perfmodel';

type Box = { x: number; y: number; w: number; h: number };
export interface Baked { url: string; box: Box }
const cache = new Map<string, { key: string; b: Baked }>();
const jobs = new Map<string, { key: string; svg: string; w: number; h: number; box: Box }>();
const timers = new Map<string, number>();
const running = new Set<string>();

function hash(s: string) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822507); }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + s.length.toString(36);
}
/** The bitmap for this shaft effect (`id`) drawn from `svg`; a stale one (or null) while the right one is made. */
export function bakedLight(id: string, svg: string, w: number, h: number, box: Box): Baked | null {
  const key = hash(svg), c = cache.get(id);
  if (c && c.key === key) return c.b;
  const j = jobs.get(id);
  if (!j || j.key !== key) {
    jobs.set(id, { key, svg, w, h, box });
    clearTimeout(timers.get(id));
    timers.set(id, window.setTimeout(() => run(id), c ? 120 : 0));
  }
  return c ? c.b : null;
}
async function run(id: string) {
  if (running.has(id)) { timers.set(id, window.setTimeout(() => run(id), 60)); return; }
  const j = jobs.get(id); if (!j) return;
  running.add(id); noteBackgroundWork();
  try {
    const img = new Image(), u = URL.createObjectURL(new Blob([j.svg], { type: 'image/svg+xml' }));
    img.src = u;
    try { await img.decode(); } finally { URL.revokeObjectURL(u); }
    const c = document.createElement('canvas'); c.width = j.w; c.height = j.h;
    c.getContext('2d')!.drawImage(img, 0, 0, j.w, j.h);
    const blob: Blob | null = await new Promise(r => c.toBlob(r, 'image/webp', 0.9));
    if (!blob) return;
    const url: string = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result as string); fr.readAsDataURL(blob); });
    if (jobs.get(id) === j) jobs.delete(id);
    cache.set(id, { key: j.key, b: { url, box: j.box } });
    if (cache.size > 24) cache.delete(cache.keys().next().value as string);
    store.refresh();
    store.emit('patternbitmap'); // tiles redraw with it
  } catch { /* stays as it was */ } finally { running.delete(id); }
}
(window as any).tpLightRaster = () => [...cache.entries()].map(([id, c]) => ({ id, kb: Math.round(c.b.url.length / 1024) }));
