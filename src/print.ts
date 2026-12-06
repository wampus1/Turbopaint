// Print production: real-world page sizes (inches / mm at a chosen detail level), bleed / trim / safe-area
// guides with rounded corners, print-resolution export (rendered in tiles, with DPI written into the file)
// and slot grids (placeholder boxes laid out on the page).
import { store } from './store';
import { overlayExtras, requestOverlay } from './canvas';
import { Page, PrintSpec, newPath, newText, newLayer, solid, NONE, Item } from './model';

export const UNIT_IN: Record<PrintSpec['unit'], number> = { in: 1, mm: 1 / 25.4, cm: 1 / 2.54 };
/** Converts a length in page units to the page's print unit. */
export const toUnit = (v: number, sp: PrintSpec) => v / sp.ppi / UNIT_IN[sp.unit];
export const fromUnit = (v: number, sp: PrintSpec) => v * UNIT_IN[sp.unit] * sp.ppi;
export const fmtUnit = (v: number, sp: PrintSpec) => `${+toUnit(v, sp).toFixed(sp.unit === 'in' ? 3 : 1)} ${sp.unit}`;

/** The trimmed (final) area of a page: the page minus its bleed. */
export function trimBox(p: Page) {
  const b = p.print?.bleed || 0;
  return { x: b, y: b, w: Math.max(1, p.w - 2 * b), h: Math.max(1, p.h - 2 * b) };
}
/** Output scale that turns page units into pixels at the print DPI. */
export const printScale = (p: Page) => (p.print ? p.print.dpi / p.print.ppi : 1);

// ---------- guides on the canvas ----------
function rr(x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  if (!r) return `M${x},${y}h${w}v${h}h${-w}Z`;
  return `M${x + r},${y}h${w - 2 * r}a${r},${r} 0 0 1 ${r},${r}v${h - 2 * r}a${r},${r} 0 0 1 ${-r},${r}h${-(w - 2 * r)}a${r},${r} 0 0 1 ${-r},${-r}v${-(h - 2 * r)}a${r},${r} 0 0 1 ${r},${-r}Z`;
}
/** Shows the print lines on the canvas (called once at start-up). */
export function mountPrintGuides() {
overlayExtras.push(() => {
  const p = store.page, sp = p.print;
  if (!sp || store.prefs.printGuides === false) return '';
  const z = store.view.zoom, o = store.worldToScreen({ x: 0, y: 0 });
  const S = (v: number) => v * z;
  const t = trimBox(p), sf = sp.safe;
  // shade what gets cut off (bleed + rounded corners), then the trim and safe lines
  const outer = rr(o.x, o.y, S(p.w), S(p.h), 0);
  const trim = rr(o.x + S(t.x), o.y + S(t.y), S(t.w), S(t.h), S(sp.radius));
  const safe = sf > 0 ? rr(o.x + S(t.x + sf), o.y + S(t.y + sf), S(t.w - 2 * sf), S(t.h - 2 * sf), S(Math.max(0, sp.radius - sf))) : '';
  return `<g class="ov-print"><path d="${outer}${trim}" fill-rule="evenodd" class="ov-print-cut"/><path d="${trim}" class="ov-print-trim"/>${safe ? `<path d="${safe}" class="ov-print-safe"/>` : ''}</g>`;
});
store.on(w => { if (w === 'prefs') requestOverlay(); });
}

// ---------- presets ----------
export interface PrintPreset { l: string; unit: PrintSpec['unit']; w: number; h: number; bleed: number; safe: number; radius: number; ppi: number; group: string }
/** Trim sizes; bleed / safe / corner radius in the same unit. */
export const PRINT_PRESETS: PrintPreset[] = [
  { group: 'Large format', l: 'Mat / banner 24 × 14 in', unit: 'in', w: 24, h: 14, bleed: 0.25, safe: 0.5, radius: 0.25, ppi: 100 },
  { group: 'Large format', l: 'Desk mat 36 × 14 in', unit: 'in', w: 36, h: 14, bleed: 0.25, safe: 0.5, radius: 0.25, ppi: 100 },
  { group: 'Large format', l: 'Mouse pad 9 × 7.5 in', unit: 'in', w: 9, h: 7.5, bleed: 0.125, safe: 0.25, radius: 0.25, ppi: 200 },
  { group: 'Large format', l: 'Poster 24 × 36 in', unit: 'in', w: 24, h: 36, bleed: 0.125, safe: 0.5, radius: 0, ppi: 72 },
  { group: 'Cards', l: 'Poker-size card 2.5 × 3.5 in', unit: 'in', w: 2.5, h: 3.5, bleed: 0.125, safe: 0.125, radius: 0.125, ppi: 300 },
  { group: 'Cards', l: 'Tarot card 2.75 × 4.75 in', unit: 'in', w: 2.75, h: 4.75, bleed: 0.125, safe: 0.125, radius: 0.125, ppi: 300 },
  { group: 'Cards', l: 'Business card 3.5 × 2 in', unit: 'in', w: 3.5, h: 2, bleed: 0.125, safe: 0.125, radius: 0, ppi: 300 },
  { group: 'Cards', l: 'Postcard 6 × 4 in', unit: 'in', w: 6, h: 4, bleed: 0.125, safe: 0.25, radius: 0, ppi: 300 },
  { group: 'Paper', l: 'A4 210 × 297 mm', unit: 'mm', w: 210, h: 297, bleed: 3, safe: 5, radius: 0, ppi: 150 },
  { group: 'Paper', l: 'A3 297 × 420 mm', unit: 'mm', w: 297, h: 420, bleed: 3, safe: 5, radius: 0, ppi: 100 },
  { group: 'Paper', l: 'Letter 8.5 × 11 in', unit: 'in', w: 8.5, h: 11, bleed: 0.125, safe: 0.25, radius: 0, ppi: 150 },
  { group: 'Paper', l: 'Poster 18 × 24 in', unit: 'in', w: 18, h: 24, bleed: 0.125, safe: 0.5, radius: 0, ppi: 100 },
];

/**
 * Sizes the page for print: trim size + bleed on every side, in page units at `ppi` units per inch.
 * `scaleArt` keeps the artwork filling the same share of the page.
 */
export function applyPrintSetup(p: Page, sp: PrintSpec, trimW: number, trimH: number, scaleArt: boolean, applyTransform?: (it: Item, m: [number, number, number, number, number, number], deep: boolean) => void) {
  const W = Math.round(trimW + 2 * sp.bleed), H = Math.round(trimH + 2 * sp.bleed);
  if (scaleArt && applyTransform && (p.w !== W || p.h !== H)) {
    const s = Math.min(W / p.w, H / p.h);
    p.layers.forEach(l => l.items.forEach(i => applyTransform(i, [s, 0, 0, s, (W - p.w * s) / 2, (H - p.h * s) / 2], true)));
  }
  p.w = W; p.h = H; p.print = sp;
}

// ---------- slot grid ----------
/**
 * A grid of placeholder boxes: card, photo or panel slots, product spots, comic panels… `w`/`h`/`gap`/`radius`
 * are in page units; the grid sits inside the safe area (or the page), aligned as asked.
 */
export interface SlotOpts { rows: number; cols: number; w: number; h: number; gap: number; radius: number; ax: 'start' | 'middle' | 'end'; ay: 'start' | 'middle' | 'end'; style: 'outline' | 'tint' | 'both'; color: string; labels: string; font: string }
export function addSlotGrid(p: Page, o: SlotOpts) {
  const t = trimBox(p), m = p.print?.safe || 0;
  const area = { x: t.x + m, y: t.y + m, w: Math.max(1, t.w - 2 * m), h: Math.max(1, t.h - 2 * m) };
  const gw = o.cols * o.w + (o.cols - 1) * o.gap, gh = o.rows * o.h + (o.rows - 1) * o.gap;
  const at = (a: SlotOpts['ax'], start: number, space: number, size: number) => a === 'start' ? start : a === 'end' ? start + space - size : start + (space - size) / 2;
  const x0 = at(o.ax, area.x, area.w, gw), y0 = at(o.ay, area.y, area.h, gh);
  const names = o.labels.split(',').map(x => x.trim());
  const layer = newLayer('Slots');
  const col = o.color, lineW = Math.max(0.5, Math.min(o.w, o.h) * 0.012), r = Math.min(o.radius, o.w / 2, o.h / 2);
  let k = 0;
  for (let ry = 0; ry < o.rows; ry++) for (let cx = 0; cx < o.cols; cx++, k++) {
    const x = x0 + cx * (o.w + o.gap), y = y0 + ry * (o.h + o.gap), name = names[k] || '';
    const box = newPath([], o.style === 'outline' ? NONE : solid(col.slice(0, 7) + '33'), o.style === 'tint' ? NONE : solid(col), lineW, name ? name + ' slot' : `Slot ${k + 1}`);
    box.shape = { k: 'rect', w: o.w, h: o.h, r: [r, r, r, r] }; box.m = [1, 0, 0, 1, x, y];
    layer.items.push(box);
    if (name) {
      const fs = Math.min(o.w, o.h) * 0.1;
      const tx = newText(name, solid(col), fs);
      tx.font = o.font; tx.weight = 700; tx.align = 'middle'; tx.name = name + ' label';
      tx.m = [1, 0, 0, 1, x + o.w / 2, y + o.h / 2 + fs * 0.35];
      layer.items.push(tx);
    }
  }
  p.layers.push(layer);
  return layer;
}

// ---------- export helpers ----------
const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Uint8Array) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
/**
 * Writes the print resolution into an encoded image so print shops and layout apps read the right size:
 * a pHYs chunk for PNG, the JFIF density for JPEG. Other formats are returned unchanged.
 */
export async function withDPI(blob: Blob, dpi: number): Promise<Blob> {
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (blob.type === 'image/png' && buf.length > 33 && buf[12] === 0x49 && buf[13] === 0x48) { // IHDR first
    const ppm = Math.round(dpi / 0.0254);
    const chunk = new Uint8Array(21), dv = new DataView(chunk.buffer);
    dv.setUint32(0, 9); chunk.set([0x70, 0x48, 0x59, 0x73], 4); dv.setUint32(8, ppm); dv.setUint32(12, ppm); chunk[16] = 1;
    dv.setUint32(17, crc32(chunk.subarray(4, 17)));
    // drop any existing pHYs, then insert ours after IHDR (8 signature + 25 IHDR bytes)
    const parts: Uint8Array[] = [buf.subarray(0, 33), chunk];
    let i = 33;
    while (i + 8 <= buf.length) {
      const len = new DataView(buf.buffer, buf.byteOffset + i).getUint32(0), type = String.fromCharCode(...buf.subarray(i + 4, i + 8));
      const end = i + 12 + len;
      if (type !== 'pHYs') parts.push(buf.subarray(i, end));
      i = end;
    }
    return new Blob(parts as BlobPart[], { type: 'image/png' });
  }
  if (blob.type === 'image/jpeg' && buf[2] === 0xff && buf[3] === 0xe0 && String.fromCharCode(...buf.subarray(6, 10)) === 'JFIF') {
    const out = buf.slice(), d = Math.min(65535, Math.round(dpi));
    out[13] = 1; out[14] = d >> 8; out[15] = d & 255; out[16] = d >> 8; out[17] = d & 255;
    return new Blob([out], { type: 'image/jpeg' });
  }
  return blob;
}

/** Above this many output pixels an export is drawn in tiles (keeps each rasterisation small and reliable). */
export const tileCfg = { px: 2048, above: 4096 * 4096 };
(window as any).tpTileCfg = tileCfg;
const loadSVG = (svg: string) => new Promise<HTMLImageElement>((res, rej) => {
  const img = new Image(), url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  img.onload = () => { URL.revokeObjectURL(url); res(img); };
  img.onerror = e => { URL.revokeObjectURL(url); rej(e); };
  img.src = url;
});
/**
 * Rasterises page SVG (whose viewBox is `box`) at w × h pixels. Big outputs are drawn tile by tile: each
 * tile re-uses the same markup with a smaller viewBox plus an overlap margin, so effects that reach across
 * a tile edge (blurs, glows) still see their neighbours.
 */
export async function rasterize(svg: string, box: { x: number; y: number; w: number; h: number }, w: number, h: number, bg?: string | null, onProgress?: (f: number) => void): Promise<HTMLCanvasElement> {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
  ctx.imageSmoothingQuality = 'high';
  const head = svg.indexOf('>'), rest = svg.slice(head + 1);
  const root = svg.slice(0, head).replace(/\s(width|height|viewBox)="[^"]*"/g, '');
  if (w * h <= tileCfg.above) { ctx.drawImage(await loadSVG(svg), 0, 0, w, h); return c; }
  const sx = w / box.w, sy = h / box.h, M = 96; // overlap margin in output pixels
  const T = tileCfg.px, nx = Math.ceil(w / T), ny = Math.ceil(h / T);
  let done = 0;
  for (let ty = 0; ty < ny; ty++) for (let tx = 0; tx < nx; tx++) {
    const px0 = tx * T, py0 = ty * T, pw = Math.min(T, w - px0), ph = Math.min(T, h - py0);
    const ex0 = Math.max(0, px0 - M), ey0 = Math.max(0, py0 - M), ex1 = Math.min(w, px0 + pw + M), ey1 = Math.min(h, py0 + ph + M);
    const vb = [box.x + ex0 / sx, box.y + ey0 / sy, (ex1 - ex0) / sx, (ey1 - ey0) / sy];
    const tile = `${root} width="${ex1 - ex0}" height="${ey1 - ey0}" viewBox="${vb.join(' ')}" preserveAspectRatio="none">${rest}`;
    const img = await loadSVG(tile);
    ctx.save(); ctx.beginPath(); ctx.rect(px0, py0, pw, ph); ctx.clip();
    ctx.drawImage(img, ex0, ey0, ex1 - ex0, ey1 - ey0);
    ctx.restore();
    onProgress?.(++done / (nx * ny));
    await new Promise(r => setTimeout(r, 0)); // keep the UI responsive between tiles
  }
  return c;
}
