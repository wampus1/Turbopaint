// Bitmap → vector tracing (in the spirit of Illustrator's Image Trace / Inkscape's Trace Bitmap).
import { store } from './store';
import { ImageItem, newGroup, newPath, solid, NONE, PathItem } from './model';
import { paper, fromPaper } from './geom';
import { toHex } from './color';

export interface TraceOpts { mode: 'color' | 'sketch'; colors: number; detail: number; smooth: number; minArea: number; dropBackground: boolean; threshold: number }
export const traceDefaults: TraceOpts = { mode: 'color', colors: 6, detail: 300, smooth: 1.2, minArea: 6, dropBackground: true, threshold: 0.5 };

async function pixels(url: string, maxSide: number) {
  const img = new Image();
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('load')); img.src = url; });
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(2, Math.round(img.naturalWidth * k)), h = Math.max(2, Math.round(img.naturalHeight * k));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  return { w, h, data: ctx.getImageData(0, 0, w, h).data };
}

/** k-means colour quantisation; returns palette and a per-pixel label (-1 = transparent). */
function quantise(data: Uint8ClampedArray, n: number, k: number) {
  const samples: number[][] = [];
  const step = Math.max(1, Math.floor(n / 20000));
  for (let i = 0; i < n; i += step) if (data[i * 4 + 3] > 127) samples.push([data[i * 4], data[i * 4 + 1], data[i * 4 + 2]]);
  if (!samples.length) return { pal: [] as number[][], lab: new Int16Array(n).fill(-1) };
  // k-means++ style seeding: spread initial centres across the colour range
  const pal: number[][] = [samples[Math.floor(samples.length / 2)].slice()];
  while (pal.length < Math.min(k, samples.length)) {
    let best = samples[0], bd = -1;
    for (let i = 0; i < samples.length; i += Math.ceil(samples.length / 2000)) {
      const s = samples[i]; let d = Infinity;
      for (const p of pal) d = Math.min(d, (s[0] - p[0]) ** 2 + (s[1] - p[1]) ** 2 + (s[2] - p[2]) ** 2);
      if (d > bd) { bd = d; best = s; }
    }
    pal.push(best.slice());
  }
  const nearest = (r: number, g: number, b: number) => { let bi = 0, bd = Infinity; pal.forEach((p, i) => { const d = (r - p[0]) ** 2 + (g - p[1]) ** 2 + (b - p[2]) ** 2; if (d < bd) { bd = d; bi = i; } }); return bi; };
  for (let it = 0; it < 8; it++) {
    const sum = pal.map(() => [0, 0, 0, 0]);
    for (const s of samples) { const i = nearest(s[0], s[1], s[2]); sum[i][0] += s[0]; sum[i][1] += s[1]; sum[i][2] += s[2]; sum[i][3]++; }
    sum.forEach((v, i) => { if (v[3]) pal[i] = [v[0] / v[3], v[1] / v[3], v[2] / v[3]]; });
  }
  const lab = new Int16Array(n);
  for (let i = 0; i < n; i++) lab[i] = data[i * 4 + 3] > 127 ? nearest(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]) : -1;
  return { pal, lab };
}

/** Traces the boundary of a binary mask into closed loops (pixel-edge polygons, holes wind the other way). */
function contours(mask: Uint8Array, w: number, h: number): number[][][] {
  const next = new Map<number, number[]>();
  const key = (x: number, y: number) => y * (w + 1) + x;
  const add = (x1: number, y1: number, x2: number, y2: number) => { const k = key(x1, y1); const l = next.get(k); if (l) l.push(key(x2, y2)); else next.set(k, [key(x2, y2)]); };
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x] === 1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!at(x, y)) continue;
    if (!at(x, y - 1)) add(x, y, x + 1, y);
    if (!at(x + 1, y)) add(x + 1, y, x + 1, y + 1);
    if (!at(x, y + 1)) add(x + 1, y + 1, x, y + 1);
    if (!at(x - 1, y)) add(x, y + 1, x, y);
  }
  const loops: number[][][] = [];
  for (const [start] of next) {
    let list = next.get(start);
    while (list && list.length) {
      const loop: number[][] = [];
      let cur = start, guard = 0;
      do {
        const l = next.get(cur); if (!l || !l.length) break;
        const nx = l.pop()!;
        loop.push([cur % (w + 1), Math.floor(cur / (w + 1))]);
        cur = nx;
      } while (cur !== start && ++guard < 1e6);
      if (loop.length > 2) loops.push(loop);
      list = next.get(start);
    }
  }
  return loops;
}
function dropCollinear(loop: number[][]) {
  const out: number[][] = [];
  for (let i = 0; i < loop.length; i++) {
    const a = loop[(i - 1 + loop.length) % loop.length], b = loop[i], c = loop[(i + 1) % loop.length];
    if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) !== 0) out.push(b);
  }
  return out;
}
const loopArea = (l: number[][]) => { let s = 0; for (let i = 0; i < l.length; i++) { const a = l[i], b = l[(i + 1) % l.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s / 2); };

/** Traces an image item and inserts the result as a group above it. Returns the new group id. */
export async function traceImage(img: ImageItem, o: TraceOpts): Promise<string | null> {
  const url = store.doc.assets[img.asset]; if (!url) return null;
  const { w, h, data } = await pixels(url, o.detail);
  const n = w * h;
  let pal: number[][], lab: Int16Array;
  if (o.mode === 'sketch') {
    lab = new Int16Array(n);
    for (let i = 0; i < n; i++) {
      const a = data[i * 4 + 3] / 255, l = (0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]) / 255;
      lab[i] = a > 0.5 && l < o.threshold ? 0 : -1;
    }
    pal = [[24, 24, 32]];
  } else ({ pal, lab } = quantise(data, n, Math.max(2, Math.min(32, o.colors))));
  // the most common colour along the border is treated as background
  let bg = -1;
  if (o.dropBackground && o.mode === 'color') {
    const cnt = new Map<number, number>();
    for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { const l = lab[y * w + x]; cnt.set(l, (cnt.get(l) || 0) + 1); }
    for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { const l = lab[y * w + x]; cnt.set(l, (cnt.get(l) || 0) + 1); }
    bg = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
  }
  const sx = img.w / w, sy = img.h / h;
  const layers: { area: number; item: PathItem }[] = [];
  pal.forEach((c, ci) => {
    if (ci === bg) return;
    const mask = new Uint8Array(n);
    let any = false;
    for (let i = 0; i < n; i++) if (lab[i] === ci) { mask[i] = 1; any = true; }
    if (!any) return;
    const paths: paper.Path[] = [];
    let total = 0;
    for (const loop of contours(mask, w, h)) {
      const a = loopArea(loop); if (a < o.minArea) continue;
      const pts = dropCollinear(loop); if (pts.length < 3) continue;
      const p = new paper.Path({ segments: pts.map(([x, y]) => [x * sx, y * sy]), closed: true, insert: false } as any);
      if (o.smooth > 0) p.simplify(o.smooth * Math.max(sx, sy));
      paths.push(p); total += a;
    }
    if (!paths.length) return;
    const g = paths.length === 1 ? paths[0] : new paper.CompoundPath({ children: paths, insert: false } as any);
    const it = newPath(fromPaper(g), solid(toHex({ r: c[0], g: c[1], b: c[2], a: 1 })), NONE, 0, 'Colour ' + (ci + 1));
    it.rule = 'nonzero';
    layers.push({ area: total, item: it });
  });
  if (!layers.length) return null;
  // big areas first so smaller details sit on top
  layers.sort((a, b) => b.area - a.area);
  const grp = newGroup(layers.map(l => l.item), 'Traced ' + img.name);
  grp.m = [...img.m] as any;
  const f = store.find(img.id); if (!f) return null;
  f.parent.splice(f.index + 1, 0, grp);
  img.visible = false;
  return grp.id;
}

/**
 * Outlines of everything drawn (alpha above half) in an RGBA image, as one shape in the image's pixel units
 * scaled by `k` (e.g. text drawn large, turned into editable shapes). Holes come out as holes.
 */
export function traceAlpha(data: Uint8ClampedArray, w: number, h: number, smooth = 0.6): paper.PathItem | null {
  const n = w * h, mask = new Uint8Array(n);
  let any = false;
  for (let i = 0; i < n; i++) if (data[i * 4 + 3] > 127) { mask[i] = 1; any = true; }
  if (!any) return null;
  const paths: paper.Path[] = [];
  for (const loop of contours(mask, w, h)) {
    if (loopArea(loop) < 4) continue;
    const pts = dropCollinear(loop); if (pts.length < 3) continue;
    const p = new paper.Path({ segments: pts.map(([x, y]) => [x, y]), closed: true, insert: false } as any);
    if (smooth > 0) p.simplify(smooth);
    paths.push(p);
  }
  if (!paths.length) return null;
  const g = new paper.CompoundPath({ children: paths, insert: false } as any);
  g.fillRule = 'evenodd';
  return g;
}
