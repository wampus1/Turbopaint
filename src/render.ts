import { Doc, Item, Layer, Page, Paint, fontCss, Effect, PatternPaint, CustomPattern } from './model';
import { itemSub, matStr, subToD, isIdentity, subBounds } from './geom';
import { buildFilter, syncPatterns, customPatterns, builtinBody } from './effects';
import { widthOutlineD } from './width';
import { parseColor } from './color';

export interface RenderOpts { exportMode?: boolean; outline?: boolean; only?: Set<string> | null; hidden?: Set<string>; noSync?: boolean }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

class Ctx {
  defs: string[] = [];
  constructor(public doc: Doc, public o: RenderOpts) { if (!o.noSync) syncDocPatterns(doc); }
  paint(p: Paint, id: string): { v: string; op?: number } {
    if (p.t === 'none') return { v: 'none' };
    if (p.t === 'solid') { const c = parseColor(p.c); return { v: `rgb(${c.r | 0},${c.g | 0},${c.b | 0})`, op: c.a }; }
    if (p.t === 'pattern') return { v: `url(#${this.patternDef(p, id)})`, op: p.o ?? 1 };
    const stops = [...p.stops].sort((a, b) => a.o - b.o).map(s => {
      const c = parseColor(s.c);
      return `<stop offset="${s.o}" stop-color="rgb(${c.r | 0},${c.g | 0},${c.b | 0})" stop-opacity="${c.a.toFixed(3)}"/>`;
    }).join('');
    if (p.t === 'linear') this.defs.push(`<linearGradient id="${id}" x1="${p.x1}" y1="${p.y1}" x2="${p.x2}" y2="${p.y2}">${stops}</linearGradient>`);
    else this.defs.push(`<radialGradient id="${id}" cx="${p.x1}" cy="${p.y1}" r="${Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 0.5}" fx="${p.x1}" fy="${p.y1}">${stops}</radialGradient>`);
    return { v: `url(#${id})` };
  }
  private symDone = new Set<string>();
  static symStack = new Set<string>();
  /** Renders a symbol page once into <defs>; returns false for a symbol that would contain itself. */
  symbolDef(pg: Page): boolean {
    if (this.symDone.has(pg.id)) return true;
    if (Ctx.symStack.has(pg.id)) return false;
    Ctx.symStack.add(pg.id);
    try {
      const inner = new Ctx(this.doc, { ...this.o, noSync: true, only: null, hidden: undefined });
      const body = inner.page(pg);
      this.defs.push(...inner.defs, `<g id="sym-${pg.id}">${body}</g>`);
      this.symDone.add(pg.id);
    } finally { Ctx.symStack.delete(pg.id); }
    return true;
  }
  patternDef(p: PatternPaint, id: string): string {
    const r = resolveTile(p.id, p.w);
    const s = Math.max(0.5, p.s), sh = s * (r.vb[3] / (r.vb[2] || 1));
    const c = parseColor(p.c || '#000000ff');
    const tr = `translate(${+p.x.toFixed(3)} ${+p.y.toFixed(3)})${p.a ? ` rotate(${+p.a.toFixed(3)})` : ''}`;
    this.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" width="${s}" height="${sh}" patternTransform="${tr}"><svg width="${s}" height="${sh}" viewBox="${r.vb.join(' ')}" preserveAspectRatio="none" overflow="hidden" color="rgba(${c.r | 0},${c.g | 0},${c.b | 0},${c.a.toFixed(3)})">${r.body}</svg></pattern>`);
    return id;
  }
  common(it: { id: string; opacity: number; blend: string; fx: Effect[]; visible: boolean }, extra = ''): string {
    let a = '';
    if (this.o.outline) return a;
    if (it.opacity < 1) a += ` opacity="${it.opacity}"`;
    if (it.blend && it.blend !== 'normal') a += ` style="mix-blend-mode:${it.blend}${extra}"`;
    else if (extra) a += ` style="${extra.slice(1)}"`;
    const f = it.fx.length ? buildFilter('fx-' + it.id, it.fx, it.fx.some(e => e.on && e.type === 'pattern') ? localOrigin(it as any) : undefined, fxBox(it as any)) : '';
    if (f) { this.defs.push(f); a += ` filter="url(#fx-${it.id})"`; }
    return a;
  }
  strokeAttrs(it: { stroke: Paint; sw: number; id: string }, extra?: { cap?: string; join?: string; dash?: number[] }) {
    if (this.o.outline) return ` fill="none" stroke="var(--outline-view, #888)" stroke-width="1" vector-effect="non-scaling-stroke"`;
    const s = this.paint(it.stroke, 'gs-' + it.id);
    if (s.v === 'none' || !it.sw) return ' stroke="none"';
    let a = ` stroke="${s.v}" stroke-width="${it.sw}"`;
    if (s.op !== undefined && s.op < 1) a += ` stroke-opacity="${s.op.toFixed(3)}"`;
    if (extra) {
      if (extra.cap) a += ` stroke-linecap="${extra.cap}"`;
      if (extra.join) a += ` stroke-linejoin="${extra.join}"`;
      if (extra.dash && extra.dash.length) a += ` stroke-dasharray="${extra.dash.join(' ')}"`;
    }
    return a;
  }
  fillAttrs(it: { fill: Paint; id: string }) {
    if (this.o.outline) return '';
    const f = this.paint(it.fill, 'gf-' + it.id);
    let a = ` fill="${f.v}"`;
    if (f.op !== undefined && f.op < 1) a += ` fill-opacity="${f.op.toFixed(3)}"`;
    return a;
  }
  item(it: Item): string {
    if (!it.visible || this.o.hidden?.has(it.id)) return '';
    const tr = isIdentity(it.m) ? '' : ` transform="${matStr(it.m)}"`;
    const idA = ` id="el-${it.id}" data-id="${it.id}"`;
    switch (it.type) {
      case 'path': {
        const d = subToD(itemSub(it));
        if (it.wp?.length && it.stroke.t !== 'none' && it.sw > 0 && !this.o.outline) {
          // variable-width stroke: draw the stroke as a filled outline
          const sp = this.paint(it.stroke, 'gs-' + it.id);
          const od = widthOutlineD(itemSub(it), it.sw, it.wp, it.cap);
          const fillEl = it.fill.t !== 'none' ? `<path d="${d}"${this.fillAttrs(it)}${it.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}/>` : '';
          return `<g${idA}${tr}${this.common(it)}>${fillEl}<path d="${od}" fill="${sp.v}" fill-rule="evenodd"${sp.op !== undefined && sp.op < 1 ? ` fill-opacity="${sp.op.toFixed(3)}"` : ''}/></g>`;
        }
        return `<path${idA}${tr} d="${d}"${this.fillAttrs(it)}${it.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}${this.strokeAttrs(it, it)}${this.common(it)}/>`;
      }
      case 'text': {
        const lines = it.text.split('\n');
        const anchor = it.align === 'start' ? '' : ` text-anchor="${it.align}"`;
        const tsp = lines.map((l, i) => `<tspan x="0" dy="${i === 0 ? it.size * 0.85 : it.size * it.lh}">${esc(l) || ' '}</tspan>`).join('');
        const ff = esc(fontCss(it.font));
        return `<text${idA}${tr} xml:space="preserve" font-family="${ff}" font-size="${it.size}" font-weight="${it.weight}"${it.italic ? ' font-style="italic"' : ''}${it.ls ? ` letter-spacing="${it.ls}"` : ''}${anchor}${this.fillAttrs(it)}${this.strokeAttrs(it, { join: 'round' })} paint-order="stroke"${this.common(it)}>${tsp}</text>`;
      }
      case 'image': {
        const pix = it.pixelated ? ';image-rendering:pixelated' : '';
        if (this.o.outline) return `<rect${idA}${tr} width="${it.w}" height="${it.h}" fill="none" stroke="#888" vector-effect="non-scaling-stroke"/>`;
        if (this.o.exportMode) return `<image${idA}${tr} width="${it.w}" height="${it.h}" preserveAspectRatio="none" href="${this.doc.assets[it.asset] || ''}"${this.common(it, pix)}/>`;
        return `<use${idA}${tr} href="#asset-${it.asset}" width="${it.w}" height="${it.h}"${this.common(it, pix)}/>`;
      }
      case 'group':
        return `<g${idA}${tr}${this.common(it)}>${this.list(it.children)}</g>`;
      case 'symbol': {
        const pg = this.doc.pages.find(p => p.id === it.page);
        if (!pg || !this.symbolDef(pg)) return this.o.outline ? '' : `<rect${idA}${tr} width="40" height="40" fill="none" stroke="#ff4c4c" stroke-dasharray="4 3"/>`;
        return `<use${idA}${tr} href="#sym-${pg.id}"${this.common(it)}/>`;
      }
    }
  }
  /** Renders a list, wrapping runs of clip=true items in an alpha mask of the base below. */
  list(items: { id: string; clip?: boolean; visible: boolean }[], render: (x: any) => string = x => this.item(x)): string {
    return this.blocks(items, render).join('');
  }
  /** Like list(), but keeps each top-level object (or clipped run) as its own string so the canvas can patch only what changed. */
  blocks(items: { id: string; clip?: boolean; visible: boolean }[], render: (x: any) => string = x => this.item(x)): string[] {
    const blocks: string[] = [];
    let base: { id: string; visible: boolean } | null = null, run = '';
    const flush = () => {
      if (!run) return;
      if (base && !this.o.outline) {
        const mid = 'mk-' + base.id;
        this.defs.push(`<mask id="${mid}" maskUnits="userSpaceOnUse" x="-100000" y="-100000" width="200000" height="200000" style="mask-type:alpha" mask-type="alpha">${this.maskShape(base as any)}</mask>`);
        blocks.push(`<g mask="url(#${mid})" data-clipgroup="1">${run}</g>` + this.strokeOverlay(base as any));
      } else blocks.push(run);
      run = '';
    };
    for (const it of items) {
      if (it.clip && base) { run += render(it); continue; }
      flush();
      const s = render(it);
      if (s) blocks.push(s);
      base = s ? it : null;
    }
    flush();
    return blocks;
  }
  /** Geometry-only (white, no effects/opacity) copy of a clip base, used as its alpha mask. */
  maskShape(it: any): string {
    if (!it) return '';
    if (it.items) return `<use href="#el-${it.id}"/>`; // a layer
    const tr = isIdentity(it.m) ? '' : ` transform="${matStr(it.m)}"`;
    switch (it.type as Item['type']) {
      case 'path': {
        const hasFill = it.fill.t !== 'none';
        const st = it.stroke.t !== 'none' && it.sw > 0 ? ` stroke="#fff" stroke-width="${it.sw}" stroke-linejoin="${it.join}" stroke-linecap="${it.cap}"` : '';
        return `<path${tr} d="${subToD(itemSub(it))}" fill="${hasFill ? '#fff' : 'none'}"${it.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}${hasFill ? '' : st}/>`;
      }
      case 'group': return it.visible ? `<g${tr}>${it.children.filter((c: Item) => c.visible && !c.clip).map((c: Item) => this.maskShape(c)).join('')}</g>` : '';
      case 'image': return this.o.exportMode ? `<image${tr} width="${it.w}" height="${it.h}" preserveAspectRatio="none" href="${this.doc.assets[it.asset] || ''}"/>` : `<use${tr} href="#asset-${it.asset}" width="${it.w}" height="${it.h}"/>`;
      default: return `<use href="#el-${it.id}"/>`;
    }
  }
  /** Re-draws a clip base's outline above its clipped shading so shading never covers the line art. */
  strokeOverlay(it: Item): string {
    if (this.o.outline || !it || (it.type !== 'path' && it.type !== 'text') || it.stroke.t === 'none' || !it.sw) return '';
    const tr = isIdentity(it.m) ? '' : ` transform="${matStr(it.m)}"`;
    const op = it.opacity < 1 ? ` opacity="${it.opacity}"` : '';
    if (it.type === 'path' && it.wp?.length) { const sp = this.paint(it.stroke, 'gso-' + it.id); return `<path data-overlay-of="${it.id}"${tr} d="${widthOutlineD(itemSub(it), it.sw, it.wp, it.cap)}" fill="${sp.v}" fill-rule="evenodd"${op} pointer-events="none"/>`; }
    if (it.type === 'path') return `<path data-overlay-of="${it.id}"${tr} d="${subToD(itemSub(it))}" fill="none"${this.strokeAttrs({ ...it, id: it.id + 'o' }, it)}${op} pointer-events="none"/>`;
    return '';
  }
  layer(l: Layer): string {
    if (!l.visible || this.o.hidden?.has(l.id)) return '';
    return `<g id="el-${l.id}" data-layer="${l.id}"${this.common({ ...l, visible: true })}>${this.list(l.items)}</g>`;
  }
  page(p: Page): string {
    return this.list(p.layers, l => this.layer(l));
  }
  /** The page as patchable blocks: plain layers also expose their own object blocks. */
  pageBlocks(p: Page): RBlock[] {
    const inner = new Map<string, { open: string; kids: string[] }>();
    const strs = this.blocks(p.layers, (l: Layer) => {
      if (!l.visible || this.o.hidden?.has(l.id)) return '';
      const open = `<g id="el-${l.id}" data-layer="${l.id}"${this.common({ ...l, visible: true })}>`;
      const kids = this.blocks(l.items);
      const str = open + kids.join('') + '</g>';
      inner.set(str, { open, kids });
      return str;
    });
    return strs.map(s => ({ s, ...(inner.get(s) || {}) }));
  }
}
export interface RBlock { s: string; open?: string; kids?: string[] }
/** Page content split into blocks, plus each <defs> entry separately (for incremental canvas updates). */
export function renderPageBlocks(doc: Doc, page: Page, o: RenderOpts = {}): { defs: string[]; blocks: RBlock[] } {
  const c = new Ctx(doc, o);
  const blocks = c.pageBlocks(page);
  return { defs: c.defs, blocks };
}

/** Local bounds (with outline) of a path, for sizing its effect region; null for other object types. */
function fxBox(it: Item): { x: number; y: number; w: number; h: number } | null {
  if (it.type !== 'path') return null;
  const b = subBounds(itemSub(it)); if (!b) return null;
  const wmax = it.wp?.length ? Math.max(1, ...it.wp.map(p => p.w)) : 1;
  const s = it.stroke.t !== 'none' ? it.sw * wmax * (it.join === 'miter' ? 2 : 0.75) : 0;
  return { x: b.x - s, y: b.y - s, w: b.w + 2 * s, h: b.h + 2 * s };
}
/** Top-left of an item's own geometry (local space), used to anchor tiled textures. */
function localOrigin(it: Item): { x: number; y: number } {
  if (it.type === 'path') { const b = subBounds(itemSub(it)); return b ? { x: b.x, y: b.y } : { x: 0, y: 0 }; }
  if (it.type === 'group') {
    let x = Infinity, y = Infinity;
    for (const c of it.children) { const o = localOrigin(c); const q = { x: c.m[0] * o.x + c.m[2] * o.y + c.m[4], y: c.m[1] * o.x + c.m[3] * o.y + c.m[5] }; x = Math.min(x, q.x); y = Math.min(y, q.y); }
    return isFinite(x) ? { x, y } : { x: 0, y: 0 };
  }
  if (it.type === 'text') return { x: 0, y: 0 };
  return { x: 0, y: 0 };
}
export function renderPage(doc: Doc, page: Page, o: RenderOpts = {}): { defs: string; body: string } {
  const c = new Ctx(doc, o);
  const body = o.only ? c.list(collectOnly(page, o.only)) : c.page(page);
  return { defs: c.defs.join(''), body };
}
export function renderItems(doc: Doc, items: Item[], o: RenderOpts = {}) {
  const c = new Ctx(doc, o);
  const body = c.list(items);
  return { defs: c.defs.join(''), body };
}
function collectOnly(page: Page, ids: Set<string>): Item[] {
  const out: Item[] = [];
  const visit = (items: Item[]) => items.forEach(it => { if (ids.has(it.id)) out.push(it); else if (it.type === 'group') visit(it.children); });
  page.layers.forEach(l => l.visible && visit(l.items));
  return out;
}

/** A complete standalone SVG document string. */
export function pageToSVG(doc: Doc, page: Page, opts: { bg?: boolean; only?: Set<string> | null; box?: { x: number; y: number; w: number; h: number } } = {}): string {
  const { defs, body } = renderPage(doc, page, { exportMode: true, only: opts.only });
  // embed uploaded fonts used on this page so exports render them
  const used = new Set<string>();
  const visitT = (items: Item[]) => items.forEach(i => { if (i.type === 'text') used.add(i.font); else if (i.type === 'group') visitT(i.children); });
  page.layers.forEach(l => visitT(l.items));
  const faces = (doc.fonts || []).filter(f => used.has(f.name)).map(f => `@font-face{font-family:"${f.name.replace(/"/g, '')}";src:url(${doc.assets[f.asset]});}`).join('');
  const b = opts.box || { x: 0, y: 0, w: page.w, h: page.h };
  const bg = opts.bg !== false && page.bg ? `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${page.bg}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="${b.w}" height="${b.h}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}"><defs>${faces ? `<style>${faces}</style>` : ''}${defs}</defs>${bg}${body}</svg>`;
}


// ---------- pattern tiles ----------
/** Tile markup for a pattern id (built-in name or "custom:<id>"). */
export function resolveTile(id: string, weight = 0.3): { vb: [number, number, number, number]; body: string; colored: boolean } {
  if (id.startsWith('custom:')) {
    const p = customPatterns.get(id.slice(7));
    if (p && p.body) return { vb: p.vb, body: p.colored ? p.body : p.body.replace(/fill="#000"/g, 'fill="currentColor"'), colored: p.colored };
    return { vb: [0, 0, 16, 16], body: builtinBody('dots', 16, 0.3), colored: false };
  }
  return { vb: [0, 0, 16, 16], body: builtinBody(id, 16, weight), colored: false };
}
const pageTileCache = new Map<string, { key: string; vb: [number, number, number, number]; body: string }>();
/** Renders a page as a seamless tile: art that crosses an edge wraps to the opposite side. */
export function pageTile(doc: Doc, page: Page): { vb: [number, number, number, number]; body: string } {
  const repeat = page.pattern?.repeat || 'grid';
  const key = JSON.stringify(page.layers) + `|${page.w}x${page.h}|${page.bg}|${repeat}|${Object.keys(doc.assets).length}`;
  const hit = pageTileCache.get(page.id);
  if (hit && hit.key === key) return hit;
  const { defs, body } = renderPage(doc, page, { exportMode: true, noSync: true });
  const pre = 'T' + page.id.replace(/\W/g, '') + '_';
  const fix = (m: string) => m.replace(/ id="/g, ` id="${pre}`).replace(/url\(#/g, `url(#${pre}`).replace(/href="#/g, `href="#${pre}`);
  const w = page.w, h = page.h;
  const bg = page.bg ? `<rect width="${w}" height="${h}" fill="${page.bg}"/>` : '';
  let wrap = '';
  for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) wrap += `<use href="#${pre}t" x="${dx}" y="${dy}"/>`;
  let out = `<defs>${fix(defs)}<g id="${pre}t">${fix(body)}</g><clipPath id="${pre}c"><rect width="${w}" height="${h}"/></clipPath><g id="${pre}w" clip-path="url(#${pre}c)">${bg}${wrap}</g></defs>`;
  let vb: [number, number, number, number] = [0, 0, w, h];
  const put = (x: number, y: number) => `<use href="#${pre}w" x="${x}" y="${y}"/>`;
  if (repeat === 'grid') out += put(0, 0);
  else {
    vb = [0, 0, w * 2, h * 2];
    out += repeat === 'brick'
      ? put(0, 0) + put(w, 0) + put(-w / 2, h) + put(w / 2, h) + put(w * 1.5, h)
      : put(0, 0) + put(0, h) + put(w, -h / 2) + put(w, h / 2) + put(w, h * 1.5);
  }
  const r = { key, vb, body: out };
  pageTileCache.set(page.id, r);
  return r;
}
/** Resolves every custom pattern for this render, drawing page-linked ones from their page. */
export function syncDocPatterns(doc: Doc) {
  const list = doc.patterns || [];
  syncPatterns(list);
  for (const p of list) {
    if (!p.page) continue;
    const page = doc.pages.find(pg => pg.id === p.page);
    if (!page) continue;
    const t = pageTile(doc, page);
    const resolved: CustomPattern = { ...p, name: page.name, vb: t.vb, body: t.body, colored: true };
    customPatterns.set(p.id, resolved);
  }
}
