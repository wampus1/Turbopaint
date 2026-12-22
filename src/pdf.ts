// PDF export. Plain vector art (paths, outlines, gradients, patterns, images) goes into the PDF as real vector
// paths, so it prints sharp at any size and opens in Illustrator / Affinity / Inkscape as editable shapes.
// Anything PDF can't express the way the editor draws it (SVG filter effects, clip-to-below masks, blend
// modes, text in the editor's fonts) is rendered on its own at print resolution and placed as a picture in its
// exact spot in the stacking order, so the page always looks the way it does on screen.
import { store } from './store';
import { pageToSVG, isAdjust } from './render';
import { rasterize } from './print';
import { clipRun } from './ops';
import type { Item, Page } from './model';

export interface PdfOpts {
  pages: 'current' | 'all';
  /** resolution for the parts that have to be pictures */
  dpi: number;
  /** leave out the page background colour */
  transparent: boolean;
  /** draw everything as one picture per page (exact, but not editable) */
  flatten?: boolean;
}
export interface PdfReport { pages: number; vector: number; raster: number }

/** Markup that PDF can't reproduce faithfully: it has to become a picture. */
const NEEDS_RASTER = /filter="url|mask="url|mix-blend-mode|<text[\s>]|<foreignObject|isolation:/;

/** Top-level objects of the visible layers, each with the clipped run that sits on it (they draw as one). */
function units(page: Page): { ids: string[]; layer: string }[] {
  const out: { ids: string[]; layer: string }[] = [];
  for (const l of page.layers) {
    if (!l.visible) continue;
    for (let i = 0; i < l.items.length; i++) {
      const it = l.items[i];
      if (it.clip && out.length && out[out.length - 1].layer === l.id) continue; // drawn with its base
      if (!it.visible) continue;
      out.push({ ids: [it.id, ...clipRun(l.items, i).map((c: Item) => c.id)], layer: l.id });
    }
  }
  return out;
}
/** A layer whose own look (opacity, blend, effects, adjustment) applies over its objects as a whole. */
const fancyLayer = (page: Page) => page.layers.some(l => l.visible && (isAdjust(l) || (l.opacity ?? 1) < 1 || (l.blend && l.blend !== 'normal') || l.fx.some(e => e.on) || l.depth));

export async function exportPDF(o: PdfOpts, onProgress?: (msg: string) => void): Promise<{ blob: Blob; name: string; report: PdfReport }> {
  const [{ jsPDF }, { svg2pdf }] = await Promise.all([import('jspdf'), import('svg2pdf.js')]);
  const idxs = o.pages === 'all' ? store.doc.pages.map((_, i) => i).filter(i => !store.doc.pages[i].effect) : [store.pageIdx];
  const report: PdfReport = { pages: 0, vector: 0, raster: 0 };
  let pdf: InstanceType<typeof jsPDF> | null = null;
  // svg2pdf reads styles from live elements: a hidden host keeps them out of sight
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;left:-99999px;top:0;width:10px;height:10px;overflow:hidden;visibility:hidden';
  document.body.appendChild(host);
  try {
    for (const pi of idxs) {
      const page = store.doc.pages[pi];
      // page size in points: print pages use their real size, others 96 px to the inch
      const ppi = page.print?.ppi || 96, k = 72 / ppi;
      const W = page.w * k, H = page.h * k;
      const orient = W > H ? 'l' : 'p';
      if (!pdf) pdf = new jsPDF({ unit: 'pt', format: [W, H], orientation: orient, compress: true });
      else pdf.addPage([W, H], orient);
      report.pages++;
      onProgress?.(`PDF: ${page.name} (${report.pages}/${idxs.length})`);
      const full = { x: 0, y: 0, w: page.w, h: page.h };
      if (!o.transparent && page.bg) { pdf.setFillColor(page.bg.slice(0, 7)); pdf.rect(0, 0, W, H, 'F'); }
      const scale = o.dpi / ppi;
      /** draws a set of objects (or the whole page) as a picture covering `box` */
      const picture = async (only: Set<string> | null, box: typeof full) => {
        const svg = pageToSVG(store.doc, page, { bg: false, only, box });
        const pw = Math.max(1, Math.round(box.w * scale)), ph = Math.max(1, Math.round(box.h * scale));
        const c = await rasterize(svg, box, pw, ph, null);
        const url = c.toDataURL('image/png');
        c.width = c.height = 0;
        pdf!.addImage(url, 'PNG', box.x * k, box.y * k, box.w * k, box.h * k, undefined, 'FAST');
        report.raster++;
      };
      const vector = async (only: Set<string> | null) => {
        const svg = pageToSVG(store.doc, page, { bg: false, only, box: full });
        const el = new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement as unknown as SVGSVGElement;
        host.appendChild(el);
        try { await svg2pdf(el as any, pdf!, { x: 0, y: 0, width: W, height: H }); }
        finally { el.remove(); }
        report.vector++;
      };
      if (o.flatten || fancyLayer(page)) { await picture(null, full); continue; }
      // consecutive objects PDF can draw go in together; each that can't becomes a picture in its place
      let run: string[] = [];
      const flush = async () => { if (run.length) { await vector(new Set(run)); run = []; } };
      for (const u of units(page)) {
        const only = new Set(u.ids);
        const svg = pageToSVG(store.doc, page, { bg: false, only, box: full });
        if (!NEEDS_RASTER.test(svg)) { run.push(...u.ids); continue; }
        await flush();
        // the picture covers the object plus room for its effects (glows, shadows reach past its outline)
        const b = u.ids.map(id => store.bounds(id)).filter(Boolean).reduce((a, r) => a ? { x: Math.min(a.x, r!.x), y: Math.min(a.y, r!.y), x2: Math.max(a.x2, r!.x + r!.w), y2: Math.max(a.y2, r!.y + r!.h) } : { x: r!.x, y: r!.y, x2: r!.x + r!.w, y2: r!.y + r!.h }, null as null | { x: number; y: number; x2: number; y2: number });
        if (!b) continue;
        const pad = Math.max(24, Math.max(b.x2 - b.x, b.y2 - b.y) * 0.25);
        const x0 = Math.max(0, Math.floor(b.x - pad)), y0 = Math.max(0, Math.floor(b.y - pad));
        const x1 = Math.min(page.w, Math.ceil(b.x2 + pad)), y1 = Math.min(page.h, Math.ceil(b.y2 + pad));
        if (x1 <= x0 || y1 <= y0) continue;
        await picture(only, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      }
      await flush();
    }
  } finally { host.remove(); }
  const blob = pdf!.output('blob');
  const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'drawing';
  const name = safe(store.doc.name) + (idxs.length === 1 && store.doc.pages.length > 1 ? '-' + safe(store.doc.pages[idxs[0]].name) : '') + '.pdf';
  return { blob, name, report };
}
