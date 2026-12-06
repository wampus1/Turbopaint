// Print production: real-world page sizes (inches / mm at a chosen detail level), bleed / trim / safe-area
// guides with rounded corners, print-resolution export (rendered in tiles, with DPI written into the file)
// and a playmat zones template.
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
  { group: 'Playmats', l: 'Playmat 24 × 14 in', unit: 'in', w: 24, h: 14, bleed: 0.25, safe: 0.5, radius: 0.25, ppi: 100 },
  { group: 'Playmats', l: 'Playmat, square corners', unit: 'in', w: 24, h: 14, bleed: 0.25, safe: 0.5, radius: 0, ppi: 100 },
  { group: 'Playmats', l: 'Two-player mat 24 × 28 in', unit: 'in', w: 24, h: 28, bleed: 0.25, safe: 0.5, radius: 0.25, ppi: 100 },
  { group: 'Playmats', l: 'Desk mat 36 × 14 in', unit: 'in', w: 36, h: 14, bleed: 0.25, safe: 0.5, radius: 0.25, ppi: 100 },
  { group: 'Cards', l: 'Poker-size card 2.5 × 3.5 in', unit: 'in', w: 2.5, h: 3.5, bleed: 0.125, safe: 0.125, radius: 0.125, ppi: 300 },
  { group: 'Cards', l: 'Tarot card 2.75 × 4.75 in', unit: 'in', w: 2.75, h: 4.75, bleed: 0.125, safe: 0.125, radius: 0.125, ppi: 300 },
  { group: 'Cards', l: 'Token / sleeve art 63 × 88 mm', unit: 'mm', w: 63, h: 88, bleed: 3, safe: 3, radius: 3, ppi: 300 },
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

// ---------- playmat zones ----------
export interface ZoneOpts { layout: 'standard' | 'commander' | 'full'; side: 'right' | 'left'; style: 'outline' | 'glass' | 'both'; color: string; labels: boolean; font: string }
/** Adds a "Zones" layer of card-sized slots (2.5 × 3.5 in cards, with room around them) inside the safe area. */
export function addPlaymatZones(p: Page, o: ZoneOpts) {
  const sp = p.print || { ppi: Math.max(p.w / 24, 1), bleed: 0, safe: 0 } as PrintSpec;
  const I = sp.ppi, t = trimBox(p), m = sp.safe || 0.5 * I;
  const cw = 2.5 * I + 0.3 * I, ch = 3.5 * I + 0.3 * I, gap = 0.3 * I, rad = 0.18 * I;
  const names: string[][] = o.layout === 'standard' ? [['Library', 'Graveyard'], ['', 'Exile']]
    : o.layout === 'commander' ? [['Library', 'Graveyard'], ['Command', 'Exile']]
    : [['Library', 'Graveyard', 'Exile'], ['Command', 'Tokens', 'Lands']];
  const layer = newLayer('Zones');
  const col = o.color, lineW = Math.max(1, 0.03 * I);
  // vertically centred stack in each column, columns from the chosen edge inwards
  names.forEach((colNames, ci) => {
    const n = colNames.length, totalH = n * ch + (n - 1) * gap;
    const y0 = t.y + Math.max(m, (t.h - totalH) / 2);
    const x = o.side === 'right' ? t.x + t.w - m - cw - ci * (cw + gap) : t.x + m + ci * (cw + gap);
    colNames.forEach((name, ri) => {
      if (!name) return;
      const y = y0 + ri * (ch + gap);
      const box = newPath([], o.style === 'outline' ? NONE : solid(col.slice(0, 7) + '33'), o.style === 'glass' ? NONE : solid(col), lineW, name + ' zone');
      box.shape = { k: 'rect', w: cw, h: ch, r: [rad, rad, rad, rad] }; box.m = [1, 0, 0, 1, x, y];
      layer.items.push(box);
      if (o.labels) {
        const tx = newText(name.toUpperCase(), solid(col), 0.26 * I);
        tx.font = o.font; tx.weight = 700; tx.align = 'middle'; tx.ls = 0.12 * 0.26 * I; tx.name = name + ' label';
        tx.m = [1, 0, 0, 1, x + cw / 2, y + ch / 2 + 0.09 * I];
        layer.items.push(tx);
      }
    });
  });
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
