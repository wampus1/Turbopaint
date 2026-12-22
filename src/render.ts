import { Doc, Item, Layer, Page, Paint, fontCss, Effect, PatternPaint, CustomPattern, PathItem, SubPath, Mat, TextItem } from './model';
import { itemSig } from './fastjson';
import { itemSub, matStr, subToD as subToDRaw, isIdentity, subBounds, cachedSubBounds, decimateSub, clipSubToRect, mul, inv, transformSub } from './geom';
import { subJSONKey } from './fastjson';
import { drawSub, bodyExtras } from './modifiers';
import { docSyncHooks, buildFilter, syncPatterns, customPatterns, builtinBody, bakeCtx } from './effects';
import { bakedLight, Baked } from './lightraster';
import { widthOutlineD } from './width';
import { parseColor } from './color';
import { HEAVY, patternBitmap } from './patternraster';
import { resolveLinks, pageLights, lightsSig, treeLinked } from './lightsrc';

/**
 * Editor view checks (never in exports or thumbnails): 'sil' draws every object flat dark (silhouette view);
 * `solo` shows only one effect (all others are off everywhere) so its result can be judged on its own.
 */
export const viewState = { sil: false, solo: '' };
const viewSig = () => (viewState.sil ? 'S' : '') + (viewState.solo ? 'X' + viewState.solo : '');

export interface RenderOpts { /** ids that may have changed in a hinted live update; other cached objects are reused without checking */ check?: Set<string> | null; /** canvas only: reuse each object's markup while its data and this context key are unchanged */ cache?: string; /** previews (thumbnails, navigator): skip filter effects, which are invisible at that size and costly */ lite?: boolean; exportMode?: boolean; outline?: boolean; only?: Set<string> | null; hidden?: Set<string>; noSync?: boolean; /** thumbnails: drop path points closer than this (world units) */ decimate?: number; /** tiles: the rectangle (in an item's own coordinates) its geometry can be clipped to, or null */ clipTo?: (it: Item) => { x: number; y: number; w: number; h: number; tol?: number } | null; /** tiles: draw only the objects (with their shading runs) this returns true for */ cull?: (it: Item) => boolean; /** thumbnails/navigator: draw heavy patterns from their bitmaps even in export markup */ preview?: boolean; /** tiles: markup to draw instead of an object (a ready bitmap of a costly effect), or null to draw it */ substitute?: (it: Item) => string | null; /** tiles: objects drawn without their effects for now (their bitmap is being made) */ noFx?: Set<string> }

import { shownText, layoutLines, segments, segSize, measure, warpPath, type Line } from './textlayout';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

interface CacheEntry { key: string; ctx: string; s: string; defs: string[] }
/**
 * Each object's markup, kept for a few render styles at once (the canvas, thumbnails/navigator, exports),
 * so drawing a thumbnail doesn't throw away the canvas's cached markup and vice versa.
 */
/*
 * Path data of each point list, reused while its points are unchanged: moving, recolouring or adding effects
 * to a long brush stroke doesn't change its points, and rebuilding the path text was most of the cost.
 */
const dCache = new WeakMap<object, { k: string; d: string }>();
function subToD(sub: SubPath[]): string {
  const k = subJSONKey(sub);
  const e = dCache.get(sub);
  if (e && e.k === k) return e.d;
  const d = subToDRaw(sub);
  dCache.set(sub, { k, d });
  return d;
}
/** Object JSON (cache keys) remembered across renders while the drawing hasn't changed at all. */
const epochKeys = new WeakMap<object, { epoch: number; k: string }>();
let dataEpoch: () => number = () => -1;
export function setDataEpoch(f: () => number) { dataEpoch = f; }
/** Forget an object's memoised render key (it changed in place without a new drawing version). */
export function forgetRenderKey(it: Item) { epochKeys.delete(it); }
class StyleCache {
  private m = new WeakMap<object, CacheEntry[]>();
  get(o: object, ctx: string): CacheEntry | undefined { return this.m.get(o)?.find(e => e.ctx === ctx); }
  set(o: object, e: CacheEntry) {
    const list = (this.m.get(o) || []).filter(x => x.ctx !== e.ctx);
    // canvas, thumbnails, exports and a few zoom-dependent tile variants: room for all of them, so the tiles'
    // variants never push the canvas's own entry out
    list.unshift(e); if (list.length > 7) list.length = 7;
    this.m.set(o, list);
  }
}
const itemCache = new StyleCache();
const maskCache = new StyleCache();
const overCache = new StyleCache();
const mdefCache = new StyleCache();
/** Everything outside an object that can change how it renders (pattern tiles, symbols, brushes, fonts, assets). */
const ctxMemo = new Map<string, { epoch: number; doc: Doc; k: string }>();
export function renderContextKey(doc: Doc, outline: boolean): string {
  // the same until the drawing changes (it stringifies the whole pattern/symbol/brush library)
  const m = ctxMemo.get(outline ? 'o' : 'n');
  if (m && m.doc === doc && m.epoch === dataEpoch() && dataEpoch() >= 0) return m.k + viewSig();
  const k = renderContextKey0(doc, outline);
  ctxMemo.set(outline ? 'o' : 'n', { epoch: dataEpoch(), doc, k });
  return k + viewSig();
}
function renderContextKey0(doc: Doc, outline: boolean): string {
  const lib = doc.pages.filter(p => p.pattern || p.symbol || p.brush || p.effect); // (effect costumes: editing one updates every object using it)
  // the library pages by signature (their point lists by checksum, computed once per drawing version), not
  // their full JSON: this runs after every edit
  const libSig = lib.map(p => { const { layers, ...head } = p; return JSON.stringify(head) + layers.map(l => { const { items, ...lh } = l; return JSON.stringify(lh) + items.map(itemSig).join(','); }).join(';'); }).join('|');
  const k = `${outline ? 1 : 0}|${JSON.stringify(doc.patterns || [])}|${libSig}|${JSON.stringify(doc.fonts || [])}|${Object.keys(doc.assets).length}`;
  // short hash so per-object checks compare a few characters, not the whole library
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < k.length; i++) { const c = k.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = Math.imul(h2 ^ c, 2246822507); }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + k.length.toString(36);
}
/** An item anywhere in the drawing, with its page-space placement. */
function findWorld(doc: Doc, id: string): { it: Item; W: Mat } | null {
  const visit = (items: Item[], M: Mat): { it: Item; W: Mat } | null => {
    for (const it of items) {
      const W = mul(M, it.m);
      if (it.id === id) return { it, W };
      if (it.type === 'group') { const r = visit(it.children, W); if (r) return r; }
    }
    return null;
  };
  for (const pg of doc.pages) for (const l of pg.layers) { const r = visit(l.items, [1, 0, 0, 1, 0, 0]); if (r) return r; }
  return null;
}
/** Path data of `pathId`'s outline in the coordinates of text `textId` (for textPath), or null. */
function pathFor(doc: Doc, textId: string, pathId: string): string | null {
  const t = findWorld(doc, textId), p = findWorld(doc, pathId);
  if (!t || !p || p.it.type !== 'path') return null;
  const M = mul(inv(t.W), p.W);
  const sub = itemSub(p.it as PathItem);
  return subToD(transformSub(sub.slice(0, 1), M));
}
/** A short content hash (for ids and keys; samples long strings). */
function shortHash(str: string): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  const step = str.length > 4000 ? Math.floor(str.length / 4000) : 1;
  for (let i = 0; i < str.length; i += step) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 16777619); h2 = Math.imul(h2 ^ ch, 2246822507); }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36) + str.length.toString(36);
}
/** Heavy pattern contents by placeholder id (see patternDef). */
const PH = '\u0002PTB:';
const heavyDefs = new Map<string, { pid: string; key: string; vb: number[]; body: string; src: string; worldW: number }>();
/** Each shared definition once (heavy pattern content is pushed by every object that uses it), with heavy pattern placeholders filled in. */
function uniq(defs: string[], exportMode = false): string[] {
  const u = defs.length < 2 ? defs : [...new Set(defs)];
  if (!u.some(d => d.startsWith(PH))) return u;
  return u.map(d => {
    if (!d.startsWith(PH)) return d;
    const sid = d.slice(PH.length), h = heavyDefs.get(sid); if (!h) return '';
    const bm = exportMode ? null : patternBitmap(h.pid, h.key, h.vb, h.src, h.worldW);
    return bm ? `<image id="${sid}" href="${bm.url}" x="${h.vb[0]}" y="${h.vb[1]}" width="${h.vb[2]}" height="${h.vb[3]}" preserveAspectRatio="none"/>` : `<g id="${sid}">${h.body}</g>`;
  });
}
/**
 * A gradient outline on a perfectly straight horizontal or vertical line: its box has no height (or width), and SVG
 * draws nothing for a gradient sized to such a box. It gets a box as thick as the outline instead.
 */
function flatSafe(it: { stroke: Paint; sw: number }): Paint {
  const p = it.stroke;
  if ((p.t !== 'linear' && p.t !== 'radial') || p.gt) return p;
  const sub = (it as any).sub as SubPath[] | undefined; if (!sub?.length) return p;
  const b = cachedSubBounds(sub); if (!b || (b.w > 0.01 && b.h > 0.01)) return p;
  const t = Math.max(it.sw, 0.5), w = Math.max(b.w, t), h = Math.max(b.h, t);
  return { ...p, gt: [w, 0, 0, h, b.x + b.w / 2 - w / 2, b.y + b.h / 2 - h / 2] };
}
class Ctx {
  defs: string[] = [];
  constructor(public doc: Doc, public o: RenderOpts) { if (!o.noSync) syncDocPatterns(doc); }
  /** Per-part colour washes (fading in from where each part joins) and soft folds of a Spine Body. */
  private bodyOver(it: PathItem, d: string): string {
    const mods = (it.mods || []).filter(m => m.on); const bm = mods[mods.length - 1];
    if (!bm || bm.type !== 'body') return '';
    let base = itemSub(it);
    if (mods.length > 1) base = drawSub({ ...it, mods: mods.slice(0, -1) } as PathItem);
    const ex = bodyExtras(base, bm.p); if (!ex) return '';
    let s = '';
    ex.tints.forEach((t, i) => {
      const c = parseColor(t.color), gid = `bt-${it.id}-${i}`, rgb = `rgb(${c.r | 0},${c.g | 0},${c.b | 0})`;
      this.defs.push(`<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${t.x0.toFixed(2)}" y1="${t.y0.toFixed(2)}" x2="${t.x1.toFixed(2)}" y2="${t.y1.toFixed(2)}"><stop offset="0" stop-color="${rgb}" stop-opacity="0"/><stop offset="1" stop-color="${rgb}" stop-opacity="${(c.a * t.mix).toFixed(3)}"/></linearGradient>`);
      s += `<path d="${subToD(t.sub)}" fill="url(#${gid})"/>`;
    });
    if (ex.folds.length) {
      const cid = `bc-${it.id}`; this.defs.push(`<clipPath id="${cid}"><path d="${d}"${it.rule === 'evenodd' ? ' clip-rule="evenodd"' : ''}/></clipPath>`);
      let fs = '';
      const f = it.fill, mid = f.t === 'solid' ? f.c : f.t === 'linear' || f.t === 'radial' ? [...f.stops].sort((a, b) => a.o - b.o)[Math.floor(f.stops.length / 2)].c : '#3a3040ff';
      const c = parseColor(mid), dk = `rgb(${(c.r * 0.45) | 0},${(c.g * 0.42) | 0},${(c.b * 0.48) | 0})`;
      const lt = `rgb(${(c.r + (255 - c.r) * 0.45) | 0},${(c.g + (255 - c.g) * 0.42) | 0},${(c.b + (255 - c.b) * 0.48) | 0})`;
      ex.folds.forEach((fo, i) => {
        const fid = `bf-${it.id}-${i}`;
        this.defs.push(`<filter id="${fid}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${fo.blur.toFixed(2)}"/></filter>`);
        fs += fo.light ? `<path d="${subToD(fo.sub)}" fill="${lt}" fill-opacity="${(0.55 * fo.strength).toFixed(3)}" filter="url(#${fid})"/>`
          : `<path d="${subToD(fo.sub)}" fill="${dk}" fill-opacity="${(0.9 * fo.strength).toFixed(3)}" filter="url(#${fid})"/>`;
      });
      s += `<g clip-path="url(#${cid})">${fs}</g>`;
    }
    return s;
  }
  paint(p: Paint, id: string): { v: string; op?: number } {
    if (p.t === 'none') return { v: 'none' };
    if (this.sil) return { v: '#15161c' };
    if (p.t === 'solid') { const c = parseColor(p.c); return { v: `rgb(${c.r | 0},${c.g | 0},${c.b | 0})`, op: c.a }; }
    if (p.t === 'pattern') return { v: `url(#${this.patternDef(p, id)})`, op: p.o ?? 1 };
    const stops = [...p.stops].sort((a, b) => a.o - b.o).map(s => {
      const c = parseColor(s.c);
      return `<stop offset="${s.o}" stop-color="rgb(${c.r | 0},${c.g | 0},${c.b | 0})" stop-opacity="${c.a.toFixed(3)}"/>`;
    }).join('');
    // gt: one gradient spread across several objects (its 0..1 box mapped into this object's space)
    const sp = p.gt ? ` gradientUnits="userSpaceOnUse" gradientTransform="matrix(${p.gt.map(v => +v.toFixed(5)).join(' ')})"` : '';
    if (p.t === 'linear') this.defs.push(`<linearGradient id="${id}"${sp} x1="${p.x1}" y1="${p.y1}" x2="${p.x2}" y2="${p.y2}">${stops}</linearGradient>`);
    else this.defs.push(`<radialGradient id="${id}"${sp} cx="${p.x1}" cy="${p.y1}" r="${Math.hypot(p.x2 - p.x1, p.y2 - p.y1) || 0.5}" fx="${p.x1}" fy="${p.y1}">${stops}</radialGradient>`);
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
    const color = `rgba(${c.r | 0},${c.g | 0},${c.b | 0},${c.a.toFixed(3)})`;
    let inner = r.body;
    if (r.body.length >= HEAVY) {
      // heavy pattern (a page made into a pattern, effects inside): its content is defined once and shared by
      // every object using it, and drawn from a bitmap as soon as one is ready (see patternraster.ts)
      const key = (r.colored ? '' : color) + '|' + shortHash(r.body);
      const sid = 'ptb' + shortHash(p.id + key);
      // a placeholder, filled in when the defs are put together (bitmap or vectors): a new bitmap then
      // changes only this one definition, not the cached markup of every object that uses the pattern
      heavyDefs.set(sid, { pid: p.id + (r.colored ? '' : color), key, vb: r.vb, body: r.body, src: r.colored ? r.body : `<g color="${color}">${r.body}</g>`, worldW: s });
      this.defs.push(PH + sid);
      inner = `<use href="#${sid}"/>`;
    }
    this.defs.push(`<pattern id="${id}" patternUnits="userSpaceOnUse" width="${s}" height="${sh}" patternTransform="${tr}"><svg width="${s}" height="${sh}" viewBox="${r.vb.join(' ')}" preserveAspectRatio="none" overflow="hidden" color="${color}">${inner}</svg></pattern>`);
    return id;
  }
  /*
   * Tiles, zoomed in: a <pattern> is drawn by first rendering a whole pattern cell, at its on-screen size,
   * however little of it shows (zoomed far in, one cell can be tens of thousands of pixels across). When only
   * a few cells touch the tile, they're drawn directly instead, clipped to the shape, as vectors (sharp, and the
   * cost follows what's visible). Returns null when the pattern is better drawn the normal way.
   */
  private patternCells(it: PathItem, d: string, cr: { x: number; y: number; w: number; h: number }): string | null {
    const p = it.fill as PatternPaint;
    const r = resolveTile(p.id, p.w);
    const sw = Math.max(0.5, p.s), sh = sw * (r.vb[3] / (r.vb[2] || 1));
    // the tile's area in pattern space (patternTransform is translate then rotate)
    const a = -(p.a || 0) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
    const q = [[cr.x, cr.y], [cr.x + cr.w, cr.y], [cr.x, cr.y + cr.h], [cr.x + cr.w, cr.y + cr.h]].map(([x, y]) => { const dx = x - p.x, dy = y - p.y; return [dx * ca - dy * sa, dx * sa + dy * ca]; });
    const i0 = Math.floor(Math.min(...q.map(v => v[0])) / sw), i1 = Math.floor(Math.max(...q.map(v => v[0])) / sw);
    const j0 = Math.floor(Math.min(...q.map(v => v[1])) / sh), j1 = Math.floor(Math.max(...q.map(v => v[1])) / sh);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > 4) return null;
    const c = parseColor(p.c || '#000000ff');
    const color = `rgba(${c.r | 0},${c.g | 0},${c.b | 0},${c.a.toFixed(3)})`;
    let inner = r.body;
    if (r.body.length >= HEAVY) {
      // heavy content (possibly with its own effects, whose regions can't be clipped through the pattern's own
      // transforms): drawn from its bitmap, one image per cell, clipped (no huge intermediate)
      const key = (r.colored ? '' : color) + '|' + shortHash(r.body);
      const bm = patternBitmap(p.id + (r.colored ? '' : color), key, r.vb, r.colored ? r.body : `<g color="${color}">${r.body}</g>`, sw);
      if (!bm) return null;
      const sid = 'ptc' + shortHash(p.id + key) + bm.px;
      this.defs.push(`<image id="${sid}" href="${bm.url}" x="${r.vb[0]}" y="${r.vb[1]}" width="${r.vb[2]}" height="${r.vb[3]}" preserveAspectRatio="none"/>`);
      inner = `<use href="#${sid}"/>`;
    }
    let cells = '';
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) cells += `<svg x="${i * sw}" y="${j * sh}" width="${sw}" height="${sh}" viewBox="${r.vb.join(' ')}" preserveAspectRatio="none" overflow="hidden" color="${color}">${inner}</svg>`;
    const cid = 'pcl-' + it.id;
    this.defs.push(`<clipPath id="${cid}"><path d="${d}"${it.rule === 'evenodd' ? ' clip-rule="evenodd"' : ''}/></clipPath>`);
    const op = p.o ?? 1;
    const tr = `translate(${+p.x.toFixed(3)} ${+p.y.toFixed(3)})${p.a ? ` rotate(${+p.a.toFixed(3)})` : ''}`;
    return `<g clip-path="url(#${cid})"${op < 1 ? ` opacity="${op}"` : ''}><g transform="${tr}">${cells}</g></g><path d="${d}" fill="none"${this.strokeAttrs(it, it)}/>`;
  }
  common(it: { id: string; opacity: number; blend: string; fx: Effect[]; visible: boolean }, extra = '', place?: { x: number; y: number; w: number; h: number } | null): string {
    let a = '';
    if (this.o.outline) return a;
    if (this.sil) return (it as any).type === 'image' ? ' style="filter:brightness(0)"' : '';
    if (it.opacity < 1) a += ` opacity="${it.opacity}"`;
    if (it.blend && it.blend !== 'normal') a += ` style="mix-blend-mode:${it.blend}${extra}"`;
    else if (extra) a += ` style="${extra.slice(1)}"`;
    if (it.fx.length && this.o.noFx?.has(it.id)) it = { ...it, fx: [] };
    if (it.fx.length && !this.o.lite) it = { ...it, fx: this.liveFx(it.fx, it as any, place) };
    const f = it.fx.length && !this.o.lite ? buildFilter('fx-' + it.id, it.fx, it.fx.some(e => e.on && (e.type === 'pattern' || e.type === 'pixelate' || e.type === 'halftone' || e.type === 'custom')) ? localOrigin(it as any) : undefined, fxBox(it as any), place ?? (it.fx.some(e => e.on && PLACED.has(e.type)) ? placeBox(it as Item) : null)) : '';
    if (f) { this.defs.push(f); a += ` filter="url(#fx-${it.id})"`; }
    return a;
  }
  /** silhouette view: everything flat dark, no effects */
  get sil() { return viewState.sil && !this.o.exportMode && !this.o.lite && !this.o.preview && !this.o.outline; }
  /** Page and page matrix of every object (built once per render, only when linked effects need it). */
  private placed: Map<string, { page: Page; W: Mat }> | null = null;
  where(id: string): { page: Page; W: Mat } | null {
    if (!this.placed) {
      const map = new Map<string, { page: Page; W: Mat }>();
      const walk = (page: Page, items: Item[], M: Mat) => { for (const it of items) { const W = mul(M, it.m); map.set(it.id, { page, W }); if (it.type === 'group') walk(page, it.children, W); } };
      for (const pg of this.doc.pages) for (const l of pg.layers) walk(pg, l.items, [1, 0, 0, 1, 0, 0]);
      this.placed = map;
    }
    return this.placed.get(id) || null;
  }
  /** the page being drawn (its light sources drive linked effects) */
  pageObj: Page | null = null;
  /**
   * The effects as drawn: linked ones follow their light source; with an effect soloed (editor only), every
   * other effect is off.
   */
  liveFx(fx: Effect[], it: { id: string; items?: unknown }, place?: { x: number; y: number; w: number; h: number } | null): Effect[] {
    if (viewState.solo && !this.o.exportMode && !this.o.preview) fx = fx.map(e => (e.on && e.id !== viewState.solo ? { ...e, on: false } : e));
    if (!fx.some(e => e.on && e.p.link)) return fx;
    if (it.items) { // a layer: placed on the page
      const pg = this.pageObj || this.doc.pages.find(p => p.layers.some(l => l.id === it.id));
      return resolveLinks(fx, pageLights(pg), [1, 0, 0, 1, 0, 0], place || this.pageBox || (pg ? { x: 0, y: 0, w: pg.w, h: pg.h } : null));
    }
    const w = this.where(it.id); if (!w) return fx;
    const item = it as unknown as Item;
    const box = place || (item.type === 'path' ? fxBox(item) : null) || placeBox(item) || itemBox(item);
    // W maps the object's own space (inside its transform) to the page
    return resolveLinks(fx, pageLights(w.page), w.W, box);
  }
  strokeAttrs(it: { stroke: Paint; sw: number; id: string }, extra?: { cap?: string; join?: string; dash?: number[] }) {
    if (this.o.outline) return ` fill="none" stroke="var(--outline-view, #888)" stroke-width="1" vector-effect="non-scaling-stroke"`;
    const s = this.paint(flatSafe(it), 'gs-' + it.id);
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
  /** Characters [s, e) of a text, each styled stretch in its own tspan. */
  runMarkup(it: TextItem, text: string, s: number, e: number): string {
    if (!it.runs?.length) return esc(text.slice(s, e));
    return segments(it, s, e).map(g => {
      const t = esc(text.slice(g.s, g.e)), r = g.r; if (!r) return t;
      let a = '';
      if (r.w !== undefined) a += ` font-weight="${r.w}"`;
      if (r.i !== undefined) a += ` font-style="${r.i ? 'italic' : 'normal'}"`;
      if (r.f) a += ` font-family="${esc(fontCss(r.f))}"`;
      if (r.z !== undefined || r.v) a += ` font-size="${+segSize(it, r).toFixed(3)}"`;
      if (r.v) a += ` baseline-shift="${r.v === 'sup' ? 'super' : 'sub'}"`;
      const dec = [r.u && 'underline', r.x && 'line-through'].filter(Boolean).join(' ');
      if (dec) a += ` text-decoration="${dec}"`;
      if (r.c && !this.o.outline) { a += ` fill="${r.c.slice(0, 7)}"`; const al = parseInt(r.c.slice(7, 9) || 'ff', 16) / 255; if (al < 1) a += ` fill-opacity="${al.toFixed(3)}"`; }
      return `<tspan${a}>${t}</tspan>`;
    }).join('');
  }
  fillAttrs(it: { fill: Paint; id: string }) {
    if (this.o.outline) return '';
    const f = this.paint(it.fill, 'gf-' + it.id);
    let a = ` fill="${f.v}"`;
    if (f.op !== undefined && f.op < 1) a += ` fill-opacity="${f.op.toFixed(3)}"`;
    return a;
  }
  /** Per-render memo of each object's JSON (its cache key). */
  private keys = new Map<object, string>();
  private keyOf(it: object) {
    let k = this.keys.get(it);
    if (k === undefined) {
      // computed since the last change to the drawing? then it's still right (e.g. switching costumes)
      const e = epochKeys.get(it);
      if (e && e.epoch === dataEpoch()) k = e.k;
      // (its JSON with point lists replaced by their checksums: changes whenever anything in it does)
      else {
        k = itemSig(it);
        // text on a path depends on the path's shape too
        const tp = (it as any).onPath as string | undefined;
        if (tp) { const f = findWorld(this.doc, tp); if (f) k += '|' + itemSig(f.it) + f.W.join(','); }
        // effects linked to a light source depend on the light and on where the object is on the page
        if ((it as Item).fx && treeLinked(it as Item)) { const w = this.where((it as Item).id); if (w) k += '|L' + lightsSig(w.page) + w.W.join(','); }
        epochKeys.set(it, { epoch: dataEpoch(), k });
      }
      this.keys.set(it, k);
    }
    return k;
  }
  /** Set while rendering something that must not be cached (symbols put shared defs in <defs>). */
  private noCache = false;
  item(it: Item): string {
    if (this.o.clipTo && (it.type === 'path' || it.type === 'group')) return this.itemRaw(it); // clipped per tile: not cacheable
    if (!this.o.cache || this.o.hidden?.size || it.type === 'symbol') { if (it.type === 'symbol') this.noCache = true; return this.itemRaw(it); }
    const e = itemCache.get(it, this.o.cache);
    if (e && e.ctx === this.o.cache && this.o.check && !this.o.check.has(it.id)) { for (const d of e.defs) this.defs.push(d); return e.s; }
    const key = this.keyOf(it);
    if (e && e.key === key && e.ctx === this.o.cache) { for (const d of e.defs) this.defs.push(d); return e.s; }
    const d0 = this.defs.length, outer = this.noCache;
    this.noCache = false;
    const s = this.itemRaw(it);
    if (!this.noCache) itemCache.set(it, { key, ctx: this.o.cache, s, defs: this.defs.slice(d0) });
    this.noCache = this.noCache || outer;
    return s;
  }
  private memo(kind: 'mask' | 'over' | 'mdef', it: any, fn: () => string): string {
    if (!this.o.cache || this.o.hidden?.size || it.items || it.type === 'symbol' || it.type === 'group') return fn();
    const map = kind === 'mask' ? maskCache : kind === 'mdef' ? mdefCache : overCache;
    const e = map.get(it, this.o.cache);
    if (e && e.ctx === this.o.cache && this.o.check && !this.o.check.has(it.id)) return e.s;
    const key = this.keyOf(it);
    if (e && e.key === key && e.ctx === this.o.cache) return e.s;
    const s = fn();
    map.set(it, { key, ctx: this.o.cache, s, defs: [] });
    return s;
  }
  private itemRaw(it: Item): string {
    if (!it.visible || this.o.hidden?.has(it.id)) return '';
    if (this.o.substitute) { const r = this.o.substitute(it); if (r !== null) return r; }
    const tr = isIdentity(it.m) ? '' : ` transform="${matStr(it.m)}"`;
    const idA = ` id="el-${it.id}" data-id="${it.id}"`;
    switch (it.type) {
      case 'path': {
        let sub = drawSub(it);
        // tiles: only the part of a long path that can show in this tile (gradients and width profiles
        // depend on the whole shape, so those stay whole)
        const cr = this.o.clipTo && !it.wp?.length && it.fill.t !== 'linear' && it.fill.t !== 'radial' && it.stroke.t !== 'linear' && it.stroke.t !== 'radial' ? this.o.clipTo(it) : null;
        if (cr) sub = clipSubToRect(sub, cr, cr.tol || 0);
        if (this.o.decimate) sub = decimateSub(sub, this.o.decimate);
        const d = subToD(sub);
        if (it.wp?.length && it.stroke.t !== 'none' && it.sw > 0 && !this.o.outline) {
          // variable-width stroke: draw the stroke as a filled outline
          const sp = this.paint(it.stroke, 'gs-' + it.id);
          const od = widthOutlineD(drawSub(it), it.sw, it.wp, it.cap);
          const fillEl = it.fill.t !== 'none' ? `<path d="${d}"${this.fillAttrs(it)}${it.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}/>` : '';
          return `<g${idA}${tr}${this.common(it)}>${fillEl}<path d="${od}" fill="${sp.v}" fill-rule="evenodd"${sp.op !== undefined && sp.op < 1 ? ` fill-opacity="${sp.op.toFixed(3)}"` : ''}/></g>`;
        }
        if (cr && it.fill.t === 'pattern' && !this.o.outline) { const cells = this.patternCells(it as PathItem, d, cr); if (cells) return `<g${idA}${tr}${this.common(it)}>${cells}</g>`; }
        // a Spine Body's per-part colours and folds, drawn over its fill (inside its effects)
        const ex = !this.o.outline && !this.sil && it.fill.t !== 'none' ? this.bodyOver(it as PathItem, d) : '';
        if (ex) return `<g${idA}${tr}${this.common(it)}><path d="${d}"${this.fillAttrs(it)}${it.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}${this.strokeAttrs(it, it)}/>${ex}</g>`;
        return `<path${idA}${tr} d="${d}"${this.fillAttrs(it)}${it.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}${this.strokeAttrs(it, it)}${this.common(it)}/>`;
      }
      case 'text': {
        const text = shownText(it), ff = esc(fontCss(it.font));
        const head = (anchor: string) => `<text${idA}${tr} xml:space="preserve" font-family="${ff}" font-size="${it.size}" font-weight="${it.weight}"${it.italic ? ' font-style="italic"' : ''}${it.ls ? ` letter-spacing="${it.ls}"` : ''}${anchor}${this.fillAttrs(it)}${this.strokeAttrs(it, { join: 'round' })} paint-order="stroke"${this.common(it)}>`;
        // text along a path: the path's outline (in the text's own coordinates) carries one line of text;
        // a warped text (arc, wave, circle) is set the same way along a curve of its own
        const along = it.onPath ? pathFor(this.doc, it.id, it.onPath) : null;
        const flat = text.replace(/\n/g, ' ');
        const warped = !along && it.warp?.bend ? warpPath(it, measure(it, flat, 0, flat.length)) : null;
        if (along || warped) {
          const pid = (along ? 'tpp-' : 'tpw-') + it.id;
          this.defs.push(`<path id="${pid}" d="${along || warped}"/>`);
          const off = warped || it.align === 'middle' ? 50 : it.align === 'end' ? 100 : (it.pathStart || 0) * 100;
          const anchor = warped ? ' text-anchor="middle"' : it.align === 'start' ? '' : ` text-anchor="${it.align}"`;
          return head(anchor) + `<textPath href="#${pid}" startOffset="${off}%">${this.runMarkup(it, flat, 0, flat.length)}</textPath></text>`;
        }
        const lines = layoutLines(it);
        const just = !!(it.justify && it.bw && it.bw > 0);
        const anchor = just || it.align === 'start' ? '' : ` text-anchor="${it.align}"`;
        // each line moves down by its own largest letters
        const big = (l: Line) => { let m = 0; for (const g of segments(it, l.s, Math.max(l.e, l.s + 1))) m = Math.max(m, g.r?.v ? 0 : (g.r?.z ?? it.size)); return m || it.size; };
        let tsp = '';
        lines.forEach((l, i) => {
          const dy = i === 0 ? big(l) * 0.85 : Math.max(big(l), big(lines[i - 1]) * 0.5) * it.lh;
          let ws = '';
          if (just && !l.last) {
            const gaps = (text.slice(l.s, l.e).match(/ /g) || []).length;
            if (gaps) ws = ` word-spacing="${((it.bw! - measure(it, text, l.s, l.e)) / gaps).toFixed(2)}"`;
          }
          tsp += `<tspan x="0" dy="${+dy.toFixed(3)}"${ws}>${l.e > l.s ? this.runMarkup(it, text, l.s, l.e) : ' '}</tspan>`;
        });
        return head(anchor) + tsp + '</text>';
      }
      case 'image': {
        const pix = it.pixelated ? ';image-rendering:pixelated' : '';
        if (this.o.outline) return `<rect${idA}${tr} width="${it.w}" height="${it.h}" fill="none" stroke="#888" vector-effect="non-scaling-stroke"/>`;
        if (this.o.exportMode) return `<image${idA}${tr} width="${it.w}" height="${it.h}" preserveAspectRatio="none" href="${this.doc.assets[it.asset] || ''}"${this.common(it, pix)}/>`;
        return `<use${idA}${tr} href="#asset-${it.asset}" width="${it.w}" height="${it.h}"${this.common(it, pix)}/>`;
      }
      case 'group': {
        // effects scoped to some of the group's parts ("Only on…") are drawn on just those parts, placed on the
        // group's box so textures and lights run on continuously across them
        const scoped = !this.o.lite && !this.o.outline && !this.sil ? it.fx.filter(e => e.on && e.p.only) : [];
        if (!scoped.length) return `<g${idA}${tr}${this.common(it)}>${this.list(it.children)}</g>`;
        const box = placeBox(it), org = localOrigin(it);
        const wraps = new Map<string, string[]>();
        for (const e of scoped) {
          const fid = `fxs-${it.id}-${e.id}`;
          const fl = this.liveFx([{ ...e, p: { ...e.p, only: '' } }], it, null);
          const f = buildFilter(fid, fl, org, box, box);
          if (!f) continue;
          this.defs.push(f);
          // "all except": the listed parts are the ones left out
          const listed = String(e.p.only).split(',');
          const ids = e.p.onlyNot ? it.children.map((c: Item) => c.id).filter((id: string) => !listed.includes(id)) : listed;
          for (const cid of ids) { const l = wraps.get(cid) || []; l.push(fid); wraps.set(cid, l); }
        }
        const kids = this.list(it.children, (c: Item) => { const s = this.item(c), w = wraps.get(c.id); return s && w ? w.reduce((acc, fid) => `<g filter="url(#${fid})">${acc}</g>`, s) : s; });
        return `<g${idA}${tr}${this.common({ ...it, fx: it.fx.filter(e => !e.p.only) })}>${kids}</g>`;
      }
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
        // the mask region hugs the base shape: a huge region would make every edit repaint the whole canvas
        this.defs.push(this.memo('mdef', base, () => {
          const mb = maskBox(base as any);
          const reg = mb ? `x="${mb.x}" y="${mb.y}" width="${mb.w}" height="${mb.h}"` : `x="-100000" y="-100000" width="200000" height="200000"`;
          return `<mask id="${mid}" maskUnits="userSpaceOnUse" ${reg} style="mask-type:alpha" mask-type="alpha">${this.maskShape(base as any)}</mask>`;
        }));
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
  maskShape(it: any): string { return it ? this.memo('mask', it, () => this.maskShapeRaw(it)) : ''; }
  private maskShapeRaw(it: any): string {
    if (!it) return '';
    if (it.items) return `<use href="#el-${it.id}"/>`; // a layer
    const tr = isIdentity(it.m) ? '' : ` transform="${matStr(it.m)}"`;
    switch (it.type as Item['type']) {
      case 'path': {
        const hasFill = it.fill.t !== 'none';
        const st = it.stroke.t !== 'none' && it.sw > 0 ? ` stroke="#fff" stroke-width="${it.sw}" stroke-linejoin="${it.join}" stroke-linecap="${it.cap}"` : '';
        return `<path${tr} d="${subToD(drawSub(it))}" fill="${hasFill ? '#fff' : 'none'}"${it.rule === 'evenodd' ? ' fill-rule="evenodd"' : ''}${hasFill ? '' : st}/>`;
      }
      case 'group': return it.visible ? `<g${tr}>${it.children.filter((c: Item) => c.visible && !c.clip).map((c: Item) => this.maskShape(c)).join('')}</g>` : '';
      case 'image': return this.o.exportMode ? `<image${tr} width="${it.w}" height="${it.h}" preserveAspectRatio="none" href="${this.doc.assets[it.asset] || ''}"/>` : `<use${tr} href="#asset-${it.asset}" width="${it.w}" height="${it.h}"/>`;
      default: return `<use href="#el-${it.id}"/>`;
    }
  }
  /** Re-draws a clip base's outline above its clipped shading so shading never covers the line art. */
  strokeOverlay(it: Item): string { return it ? this.memo('over', it, () => this.strokeOverlayRaw(it)) : ''; }
  private strokeOverlayRaw(it: Item): string {
    if (this.o.outline || !it || (it.type !== 'path' && it.type !== 'text') || it.stroke.t === 'none' || !it.sw) return '';
    const tr = isIdentity(it.m) ? '' : ` transform="${matStr(it.m)}"`;
    const op = it.opacity < 1 ? ` opacity="${it.opacity}"` : '';
    if (it.type === 'path' && it.wp?.length) { const sp = this.paint(it.stroke, 'gso-' + it.id); return `<path data-overlay-of="${it.id}"${tr} d="${widthOutlineD(drawSub(it), it.sw, it.wp, it.cap)}" fill="${sp.v}" fill-rule="evenodd"${op} pointer-events="none"/>`; }
    if (it.type === 'path') return `<path data-overlay-of="${it.id}"${tr} d="${subToD(itemSub(it))}" fill="none"${this.strokeAttrs({ ...it, id: it.id + 'o' }, it)}${op} pointer-events="none"/>`;
    return '';
  }
  layer(l: Layer): string {
    if (!l.visible || this.o.hidden?.has(l.id)) return '';
    const kids = this.list(this.o.cull ? cullRuns(l.items, this.o.cull) : l.items);
    return `<g id="el-${l.id}" data-layer="${l.id}"${this.withBake(this.bakeShafts(l, kids), () => this.common({ ...l, fx: this.layerFx(l), visible: true }, '', this.pageBox))}>${kids}</g>`;
  }
  /**
   * Canvas: a layer's Light Shafts read across the whole page, which the browser would recompute for every
   * raster tile. Their light is drawn once into a bitmap instead (lightraster.ts); exports compute it exactly.
   */
  bakeShafts(L: Layer, content: string): Map<string, Baked | null> | null {
    if (this.o.lite || this.o.exportMode || this.o.preview || this.o.outline || this.sil || !this.pageBox) return null;
    const act = this.liveFx(L.fx, L, this.pageBox).filter(e => e.on);
    if (!act.some(e => e.type === 'lightShafts')) return null;
    const P = this.pageBox, m = 0.1 * Math.max(P.w, P.h), B = { x: P.x - m, y: P.y - m, w: P.w + 2 * m, h: P.h + 2 * m };
    const k = Math.min(2, 1400 / Math.max(B.w, B.h)), W = Math.max(1, Math.round(B.w * k)), H = Math.max(1, Math.round(B.h * k));
    const defs = this.defs.join(''), map = new Map<string, Baked | null>();
    act.forEach((e, i) => {
      if (e.type !== 'lightShafts') return;
      const only: Effect = { ...e, p: { ...e.p, __only: 1, intensity: 1, mode: 'over', mix: 1, blendMode: 'normal' } };
      const bf = buildFilter('tpbake', [...act.slice(0, i), only], undefined, null, P);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W}" height="${H}" viewBox="${B.x} ${B.y} ${B.w} ${B.h}" preserveAspectRatio="none"><defs>${defs}${bf}</defs><g filter="url(#tpbake)">${content}</g></svg>`;
      map.set(e.id, bakedLight(L.id + ':' + e.id, svg, W, H, B));
    });
    return map;
  }
  withBake<T>(map: Map<string, Baked | null> | null, fn: () => T): T {
    if (!map) return fn();
    bakeCtx.map = map;
    try { return fn(); } finally { bakeCtx.map = null; }
  }
  /** A layer's effects, with its depth haze last (fading it towards the page's haze colour). */
  layerFx(l: Layer): Effect[] {
    if (!l.depth || l.depth <= 0) return l.fx;
    return [...l.fx, { id: 'hz-' + l.id, type: 'haze', on: true, p: { amount: Math.min(1, l.depth), color: this.pageObj?.haze || '#c9d6e6' } }];
  }
  /** the page being drawn: layer effects are placed on it */
  pageBox: { x: number; y: number; w: number; h: number } | null = null;
  page(p: Page): string {
    this.pageBox = { x: 0, y: 0, w: p.w, h: p.h }; this.pageObj = p;
    return this.layersUpTo(p.layers);
  }
  /**
   * Layers in order; an adjustment layer wraps everything drawn so far in its effects (so they apply to all the
   * layers below it), then draws its own objects on top.
   */
  layersUpTo(layers: Layer[]): string {
    let k = -1;
    for (let i = layers.length - 1; i >= 0; i--) if (isAdjust(layers[i], this.o.hidden)) { k = i; break; }
    if (k < 0 || this.o.outline) return this.list(layers, l => this.layer(l));
    const L = layers[k];
    const below = this.layersUpTo(layers.slice(0, k));
    const f = this.o.lite || this.sil ? '' : this.withBake(this.bakeShafts(L, below), () => buildFilter('fx-' + L.id, this.liveFx(L.fx, L, this.pageBox), undefined, null, this.pageBox));
    if (f) this.defs.push(f);
    const own = L.items.length ? `<g id="el-${L.id}" data-layer="${L.id}"${this.common({ ...L, fx: [], visible: true })}>${this.list(L.items)}</g>` : '';
    return `<g data-adjust="${L.id}"${f ? ` filter="url(#fx-${L.id})"` : ''}>${below}</g>${own}` + this.list(layers.slice(k + 1), l => this.layer(l));
  }
  /** The page as patchable blocks: plain layers also expose their own object blocks. */
  pageBlocks(p: Page): RBlock[] {
    const inner = new Map<string, { open: string; kids: string[] }>();
    this.pageBox = { x: 0, y: 0, w: p.w, h: p.h }; this.pageObj = p;
    // everything up to the last adjustment layer is one block (its effects cover all of it)
    let k = -1;
    for (let i = p.layers.length - 1; i >= 0; i--) if (isAdjust(p.layers[i], this.o.hidden)) { k = i; break; }
    const pre = k >= 0 && !this.o.outline ? [{ s: this.layersUpTo(p.layers.slice(0, k + 1)) }] : [];
    const strs = this.blocks(pre.length ? p.layers.slice(k + 1) : p.layers, (l: Layer) => {
      if (!l.visible || this.o.hidden?.has(l.id)) return '';
      const kids = this.blocks(l.items);
      const bake = l.fx.some(e => e.on && e.type === 'lightShafts') ? this.bakeShafts(l, kids.join('')) : null;
      const open = `<g id="el-${l.id}" data-layer="${l.id}"${this.withBake(bake, () => this.common({ ...l, fx: this.layerFx(l), visible: true }, '', this.pageBox))}>`;
      // clipped layers end up inside a mask group, so they need their real markup
      if (l.clip) return open + kids.join('') + '</g>';
      // otherwise a short stand-in: the canvas compares/patches the layer's objects one by one
      const str = '\u0001L' + l.id + '\u0001' + inner.size;
      inner.set(str, { open, kids });
      return str;
    });
    return [...pre, ...strs.map(s => { const k = inner.get(s); return k ? layerBlock(k.open, k.kids) : { s }; })];
  }
}
export interface RBlock { s: string; open?: string; kids?: string[] }
/** A layer block whose full markup is only built if it is actually needed (it can be very large). */
function layerBlock(open: string, kids: string[]): RBlock {
  let full: string | null = null;
  return { open, kids, get s() { return full ??= open + kids.join('') + '</g>'; } };
}
/** Page content split into blocks, plus each <defs> entry separately (for incremental canvas updates). */
/** Builds (and caches) each object's canvas markup for a page, one object per step (for idle-time warm-up). */
export function* warmPage(doc: Doc, page: Page, cacheKey: string, outline: boolean, decimate?: number): Generator<void> {
  const c = new Ctx(doc, decimate ? { cache: cacheKey + '|D' + decimate, outline, noSync: true, decimate } : { cache: cacheKey, outline, noSync: true });
  // shapes inside groups first, one per step (a whole group of brush strokes is too much for one idle slice);
  // the group itself is then put together from their cached markup
  function* each(it: Item): Generator<void> { if (it.type === 'group') for (const ch of it.children) yield* each(ch); c.item(it); yield; }
  for (const l of page.layers) for (const it of l.items) yield* each(it);
}
export function renderPageBlocks(doc: Doc, page: Page, o: RenderOpts = {}): { defs: string[]; blocks: RBlock[] } {
  const c = new Ctx(doc, o);
  const blocks = c.pageBlocks(page);
  return { defs: uniq(c.defs, !!o.exportMode), blocks };
}

/** Bounds of an item in its parent's space (with outline), or null when unknown (text, layers…). */
function itemBox(it: any): { x: number; y: number; w: number; h: number } | null {
  if (!it || it.items) return null;
  let b: { x: number; y: number; w: number; h: number } | null = null;
  if (it.type === 'path') b = fxBox(it);
  else if (it.type === 'image') b = { x: 0, y: 0, w: it.w, h: it.h };
  else if (it.type === 'group') {
    for (const c of it.children as Item[]) {
      if (!c.visible || c.clip) continue;
      const cb = itemBox(c); if (!cb) return null;
      b = b ? { x: Math.min(b.x, cb.x), y: Math.min(b.y, cb.y), w: Math.max(b.x + b.w, cb.x + cb.w) - Math.min(b.x, cb.x), h: Math.max(b.y + b.h, cb.y + cb.h) - Math.min(b.y, cb.y) } : cb;
    }
  } else return null;
  if (!b) return null;
  const m = it.m as number[];
  const xs: number[] = [], ys: number[] = [];
  for (const [x, y] of [[b.x, b.y], [b.x + b.w, b.y], [b.x, b.y + b.h], [b.x + b.w, b.y + b.h]]) { xs.push(m[0] * x + m[2] * y + m[4]); ys.push(m[1] * x + m[3] * y + m[5]); }
  const x0 = Math.min(...xs), y0 = Math.min(...ys);
  return { x: x0, y: y0, w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
}
/** Region for a clip base's mask (a little padding so antialiased edges aren't cut). */
function maskBox(base: any) {
  const b = itemBox(base); if (!b || !isFinite(b.x) || !isFinite(b.w)) return null;
  const r = (v: number) => +v.toFixed(2);
  return { x: r(b.x - 2), y: r(b.y - 2), w: r(b.w + 4), h: r(b.h + 4) };
}
/** Local bounds (with outline) of a path, for sizing its effect region; null for other object types. */
function fxBox(it: Item): { x: number; y: number; w: number; h: number } | null {
  if (it.type !== 'path') return null;
  const b = subBounds(drawSub(it)); if (!b) return null;
  const wmax = it.wp?.length ? Math.max(1, ...it.wp.map(p => p.w)) : 1;
  const s = it.stroke.t !== 'none' ? it.sw * wmax * (it.join === 'miter' ? 2 : 0.75) : 0;
  return { x: b.x - s, y: b.y - s, w: b.w + 2 * s, h: b.h + 2 * s };
}
/** A visible adjustment layer with at least one active effect. */
export const isAdjust = (l: Layer, hidden?: Set<string> | null) => !!l.adjust && l.visible && !hidden?.has(l.id) && l.fx.some(e => e.on);
/** Effects placed relative to the object's box (they need one even on groups and images). */
const PLACED = new Set(['light', 'lightRays', 'fog', 'vignette', 'particles', 'lensFlare', 'lightShafts', 'glowOrb', 'custom']);
/** An item's own-space bounds for placing box-relative effects (paths have their box already). */
function placeBox(it: Item): { x: number; y: number; w: number; h: number } | null {
  if (it.type === 'image') return { x: 0, y: 0, w: it.w, h: it.h };
  if (it.type === 'group') {
    let b: { x: number; y: number; w: number; h: number } | null = null;
    for (const c of it.children) {
      if (!c.visible || c.clip) continue;
      const cb = itemBox(c); if (!cb) continue;
      b = b ? { x: Math.min(b.x, cb.x), y: Math.min(b.y, cb.y), w: Math.max(b.x + b.w, cb.x + cb.w) - Math.min(b.x, cb.x), h: Math.max(b.y + b.h, cb.y + cb.h) - Math.min(b.y, cb.y) } : cb;
    }
    return b;
  }
  return null;
}
/** The box (own space) that box-relative effects on this item are placed in: what the renderer uses. */
export function effectPlaceBox(it: Item) { return (it.type === 'path' ? fxBox(it) : null) || placeBox(it); }
/** Top-left of an item's own geometry (local space), used to anchor tiled textures. */
function localOrigin(it: Item): { x: number; y: number } {
  if (it.type === 'path') { const b = subBounds(drawSub(it)); return b ? { x: b.x, y: b.y } : { x: 0, y: 0 }; }
  if (it.type === 'group') {
    let x = Infinity, y = Infinity;
    for (const c of it.children) { const o = localOrigin(c); const q = { x: c.m[0] * o.x + c.m[2] * o.y + c.m[4], y: c.m[1] * o.x + c.m[3] * o.y + c.m[5] }; x = Math.min(x, q.x); y = Math.min(y, q.y); }
    return isFinite(x) ? { x, y } : { x: 0, y: 0 };
  }
  if (it.type === 'text') return { x: 0, y: 0 };
  return { x: 0, y: 0 };
}
/** Thumbnails, the navigator and exports reuse each object's markup too (under their own style key). */
const styled = (doc: Doc, o: RenderOpts): RenderOpts => (o.cache ? o : { ...o, cache: `${o.lite ? 'L' : 'F'}${o.exportMode ? 'E' : ''}${o.outline ? 'O' : ''}${o.decimate ? 'D' + o.decimate.toPrecision(2) : ''}|` + renderContextKey(doc, !!o.outline) });
export function renderPage(doc: Doc, page: Page, o: RenderOpts = {}): { defs: string; body: string } {
  o = styled(doc, o);
  const c = new Ctx(doc, o);
  const body = o.only ? c.list(collectOnly(page, o.only)) : c.page(page);
  // thumbnails and the navigator (lite) can use pattern bitmaps; real exports keep vectors
  return { defs: uniq(c.defs, !!o.exportMode && !o.lite && !o.preview).join(''), body };
}
export function renderItems(doc: Doc, items: Item[], o: RenderOpts = {}) {
  o = styled(doc, o);
  const c = new Ctx(doc, o);
  const body = c.list(items);
  return { defs: uniq(c.defs, !!o.exportMode).join(''), body };
}
/** Keeps the objects `keep` accepts, with the clipped shading that belongs to them (kept or dropped as one run). */
function cullRuns(items: Item[], keep: (it: Item) => boolean): Item[] {
  const out: Item[] = [];
  let run: Item[] = [], hit = false;
  const flush = () => { if (hit) out.push(...run); run = []; hit = false; };
  for (const it of items) {
    if (!it.clip) flush();
    run.push(it);
    if (!hit && keep(it)) hit = true;
  }
  flush();
  return out;
}
/**
 * One tile of the canvas as a standalone SVG: the objects that touch `box` (world units), drawn with the
 * canvas's own cached markup, `px` device pixels square. `lite` leaves out effects (a quick first pass).
 */
export function tileSVG(doc: Doc, page: Page, box: { x: number; y: number; w: number; h: number }, pxW: number, pxH: number, o: { lite: boolean; cull: (it: Item) => boolean; cacheKey: string; outline: boolean; hidden?: Set<string>; decimate?: number; clipTo?: RenderOpts['clipTo']; substitute?: RenderOpts['substitute']; noFx?: Set<string> }): string {
  // zoomed out, long paths are thinned to well under a device pixel (looks the same, much less to parse
  // and draw); that markup has its own cache entries, checked against each object's data
  const c = o.decimate
    ? new Ctx(doc, { cache: o.cacheKey + '|D' + o.decimate, outline: o.outline, hidden: o.hidden, noSync: true, cull: o.cull, decimate: o.decimate, clipTo: o.clipTo, substitute: o.substitute, noFx: o.noFx })
    : new Ctx(doc, { cache: o.cacheKey, check: new Set(), outline: o.outline, hidden: o.hidden, noSync: true, cull: o.cull, clipTo: o.clipTo, substitute: o.substitute, noFx: o.noFx });
  let body = c.page(page);
  let defs = uniq(c.defs).join('');
  if (o.lite) {
    body = body.replace(/ filter="url\(#[^)]*\)"/g, '');
    defs = defs.replace(/<filter\b[\s\S]*?<\/filter>/g, '');
  }
  const used = new Set<string>();
  const visitT = (items: Item[]) => items.forEach(i => { if (i.type === 'text') used.add(i.font); else if (i.type === 'group') visitT(i.children); });
  page.layers.forEach(l => visitT(l.items));
  const faces = (doc.fonts || []).filter(f => used.has(f.name)).map(f => `@font-face{font-family:"${f.name.replace(/"/g, '')}";src:url(${doc.assets[f.asset]});}`).join('');
  // uploaded images are referenced from the canvas's shared asset defs: inline the ones this tile uses
  let assets = '';
  for (const m of (body + defs).matchAll(/href="#asset-([^"]+)"/g)) { const url = doc.assets[m[1]]; if (url && !assets.includes(`id="asset-${m[1]}"`)) assets += assetSymbol(m[1], url); }
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${pxW}" height="${pxH}" viewBox="${box.x} ${box.y} ${box.w} ${box.h}" overflow="hidden"><defs>${faces ? `<style>${faces}</style>` : ''}${assets}${defs}</defs>${body}</svg>`;
}
function collectOnly(page: Page, ids: Set<string>): Item[] {
  const out: Item[] = [];
  const visit = (items: Item[]) => items.forEach(it => { if (ids.has(it.id)) out.push(it); else if (it.type === 'group') visit(it.children); });
  page.layers.forEach(l => l.visible && visit(l.items));
  return out;
}

/** A complete standalone SVG document string. */
export function pageToSVG(doc: Doc, page: Page, opts: { bg?: boolean; only?: Set<string> | null; box?: { x: number; y: number; w: number; h: number }; lite?: boolean; decimate?: number; /** a small preview: heavy patterns come from their bitmaps */ preview?: boolean; /** output size multiplier for width/height (viewBox unchanged) */ outScale?: number } = {}): string {
  const { defs, body } = renderPage(doc, page, { exportMode: true, only: opts.only, lite: opts.lite, decimate: opts.decimate, preview: opts.preview });
  // embed uploaded fonts used on this page so exports render them
  const used = new Set<string>();
  const visitT = (items: Item[]) => items.forEach(i => { if (i.type === 'text') used.add(i.font); else if (i.type === 'group') visitT(i.children); });
  page.layers.forEach(l => visitT(l.items));
  const faces = (doc.fonts || []).filter(f => used.has(f.name)).map(f => `@font-face{font-family:"${f.name.replace(/"/g, '')}";src:url(${doc.assets[f.asset]});}`).join('');
  const b = opts.box || { x: 0, y: 0, w: page.w, h: page.h };
  const bg = opts.bg !== false && page.bg ? `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" fill="${page.bg}"/>` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" version="1.1" width="${+(b.w * (opts.outScale ?? 1)).toFixed(3)}" height="${+(b.h * (opts.outScale ?? 1)).toFixed(3)}" viewBox="${b.x} ${b.y} ${b.w} ${b.h}"><defs>${faces ? `<style>${faces}</style>` : ''}${defs}</defs>${bg}${body}</svg>`;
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
  const key = page.layers.map(l => JSON.stringify({ ...l, items: 0 }) + l.items.map(itemSig).join(',')).join(';') + `|${page.w}x${page.h}|${page.bg}|${repeat}|${Object.keys(doc.assets).length}`;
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
  for (const f of docSyncHooks) f(doc);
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

// ---------- wrapping text boxes ----------
/** The text's lines (as shown: letter case applied), wrapped to its box width when it has one. */
export function wrapText(it: TextItem): string[] {
  const t = shownText(it);
  return layoutLines(it).map(l => t.slice(l.s, l.e));
}

(window as any).tpPageToSVG = () => { const st = (window as any).tpStore; return pageToSVG(st.doc, st.page, { bg: true }).length; };
(window as any).tpPageSVG = (o: any) => { const st = (window as any).tpStore; return pageToSVG(st.doc, st.page, o); };

/**
 * An image asset for `<use href="#asset-…" width height>`: a 1×1 symbol stretched to the use's box. (An <image>
 * sized 100% took its size from whatever SVG viewport it ended up in, so pictures grew and shrank with the zoom
 * and the tiles and stopped matching their own selection box.)
 */
export function assetSymbol(id: string, url: string): string {
  return `<symbol id="asset-${id}" viewBox="0 0 1 1" preserveAspectRatio="none" overflow="visible"><image href="${url}" width="1" height="1" preserveAspectRatio="none"/></symbol>`;
}
