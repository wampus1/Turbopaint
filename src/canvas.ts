import { store } from './store';
import { renderPageBlocks, renderContextKey, RBlock, setDataEpoch, warmPage, forgetRenderKey as epochForget, assetSymbol } from './render';
setDataEpoch(() => store.dataEpoch);
store.forgetRender = it => { epochForget(it); };
import { withClipRuns, clipBaseId } from './ops';
import { splitForDrag, Split } from './split';
import { whenIdle, settleAfter, cancelSettle } from './idle';
import { perfOn, noteRepaint, noteAction, setStageSize, noteBackgroundWork } from './perfmodel';
import { initReveal, planReveal, revealAll, hiddenBoundsIn, revealId, panStarting, panEnded, measure as unitBox, measurable } from './reveal';
import { initTiles, tilesParkedHere, tilesParkedDirty, tilesAppend, tilesPaintOver, tilesOverlay, tilesActive, tilesWanted, enterTiles, exitTiles, tilesDirty, update as tilesUpdate, tilesBackdrop, tilesPageChanged, tilesAfterPageSwitch, previewDecimateFor } from './tiles';
import { nearestAt } from './hit';
import { patchBlocks, Slot } from './patch';
import { tools, PEvt } from './tools/tool';
import { Pt, clamp, inv } from './geom';
import { Item } from './model';

export const stage = document.createElement('div');
/*
 * The canvas's position on screen. Pointer handling asks for it several times per event, and each read after
 * a DOM change forces a layout, so while a pointer/wheel event is being handled it's measured once and reused
 * (see pinStageRect); everywhere else it's measured fresh, so it can never be stale.
 */
let pinnedRect: DOMRect | null = null;
const realRect = () => pinnedRect ?? stage.getBoundingClientRect();
/*
 * View rotation / flip (a view setting only: the drawing and exports are untouched). The canvas's contents sit in
 * an inner box that the GPU rotates as one picture, so rendering, tiles and culling work exactly as before. While
 * rotated, that box is a square as large as the canvas's diagonal (it covers the canvas at any angle), and the
 * "stage" the rest of the code sees is that square, unrotated.
 */
let vrot = 0, vflip = false, rotOn = false;
const rotD = (r: DOMRect) => Math.ceil(Math.hypot(r.width, r.height));
export function stageRect(): DOMRect {
  const r = realRect(); if (!rotOn) return r;
  const D = rotD(r); return new DOMRect(r.left + (r.width - D) / 2, r.top + (r.height - D) / 2, D, D);
}
/** A screen (client) point in the canvas's own unrotated coordinates. */
export function stageLocal(cx: number, cy: number): { x: number; y: number } {
  const r = realRect(); if (!rotOn) return { x: cx - r.left, y: cy - r.top };
  const D = rotD(r), dx = cx - r.left - r.width / 2, dy = cy - r.top - r.height / 2;
  const c = Math.cos(vrot), sn = Math.sin(vrot);
  let x = dx * c + dy * sn; const y = -dx * sn + dy * c;
  if (vflip) x = -x;
  return { x: x + D / 2, y: y + D / 2 };
}
/** A screen-space movement in the canvas's own coordinates. */
export function stageVec(dx: number, dy: number) {
  if (!rotOn) return { x: dx, y: dy };
  const c = Math.cos(vrot), sn = Math.sin(vrot);
  let x = dx * c + dy * sn; const y = -dx * sn + dy * c; if (vflip) x = -x;
  return { x, y };
}
/** The canvas's own coordinates back to a screen (client) point. */
function stageClient(sx: number, sy: number) {
  const r = realRect(); if (!rotOn) return { x: r.left + sx, y: r.top + sy };
  const D = rotD(r); let x = sx - D / 2; const y = sy - D / 2; if (vflip) x = -x;
  const c = Math.cos(vrot), sn = Math.sin(vrot);
  return { x: r.left + r.width / 2 + x * c - y * sn, y: r.top + r.height / 2 + x * sn + y * c };
}
export const viewRotation = () => ({ deg: (vrot * 180) / Math.PI, flip: vflip });
/** Sets the view rotation (degrees) and/or mirror, turning about the middle of the canvas. */
export function setViewRotation(deg: number, flip = vflip) {
  deg = ((deg % 360) + 540) % 360 - 180;
  const want = Math.abs(deg) > 1e-6 || flip;
  if (want !== rotOn) {
    // the stage the code sees changes size: keep the same part of the drawing in the middle
    const r = realRect(), D = rotD(r), ox = (D - r.width) / 2, oy = (D - r.height) / 2;
    rotOn = want;
    const v = store.view; v.x += want ? ox : -ox; v.y += want ? oy : -oy;
    stage.classList.toggle('view-rotated', want);
    placeInner(); sizeArt();
  }
  vrot = (deg * Math.PI) / 180; vflip = flip;
  placeInner(); requestOverlay();
  store.emit('viewRot' as any);
}
function placeInner() {
  if (!rotOn) { inner.style.cssText = ''; return; }
  const r = realRect(), D = rotD(r);
  Object.assign(inner.style, { position: 'absolute', left: (r.width - D) / 2 + 'px', top: (r.height - D) / 2 + 'px', width: D + 'px', height: D + 'px', transformOrigin: '50% 50%', transform: `rotate(${vrot}rad)${vflip ? ' scaleX(-1)' : ''}` });
}
/** Runs an event handler with the canvas position measured once for all of it. */
function pinStageRect<E>(fn: (e: E) => void): (e: E) => void {
  return e => { const outer = pinnedRect; pinnedRect = stage.getBoundingClientRect(); try { fn(e); } finally { pinnedRect = outer; } };
}
const inner = document.createElement('div');
inner.className = 'stage-inner';
stage.className = 'stage';
stage.innerHTML = `
<svg class="assets-svg" width="0" height="0" aria-hidden="true"><defs id="asset-defs"></defs></svg>
<div class="art-stack" id="art-stack">
<div class="page-shadow" id="page-shadow"></div>
<svg class="art" id="art">
  <defs>
    <pattern id="checker" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#fff"/><rect width="8" height="8" fill="#e6e6e6"/><rect x="8" y="8" width="8" height="8" fill="#e6e6e6"/></pattern>
  </defs>
  <defs>
    <filter id="onion-prev" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 0.3  0 0 0 0 0.3  0 0 0 1 0"/></filter>
    <filter id="onion-next" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0.2  0 0 0 0 0.75  0 0 0 0 0.4  0 0 0 1 0"/></filter>
  </defs>
  <defs id="art-defs"></defs>
  <g id="viewport" class="vp">
    <rect id="artboard-shadow" fill="none"/>
    <rect id="artboard-bg"/>
    <g id="onion" pointer-events="none"></g>
    <g id="tile-ghosts" pointer-events="none" opacity="0.5"></g>
  </g>
</svg>
<svg class="art art-top" id="art-top">
  <g class="vp">
    <path id="outside-dim" fill-rule="evenodd" pointer-events="none"/>
    <g id="grid" pointer-events="none"></g>
    <rect id="artboard-border" fill="none" pointer-events="none" vector-effect="non-scaling-stroke"/>
  </g>
</svg>
</div>
<svg class="overlay" id="overlay"></svg>
<div class="text-editor" id="text-editor" contenteditable="true" spellcheck="true" role="textbox" aria-multiline="true"></div>`;
while (stage.firstChild) inner.appendChild(stage.firstChild);
stage.appendChild(inner);

const $ = <T extends Element>(sel: string) => stage.querySelector(sel) as T;
const art = $<SVGSVGElement>('#art');
const artStack = $<HTMLDivElement>('#art-stack');
const artTop = $<SVGSVGElement>('#art-top');
/** Holds the progressive tiles (tiles.ts): above the live layers, below the guides and overlay. */
const tileRoot = document.createElement('div');
tileRoot.className = 'tile-root'; tileRoot.dataset.ownTransform = '1';
artTop.parentElement!.insertBefore(tileRoot, artTop);
const artDefs = $<SVGDefsElement>('#art-defs');
const assetDefs = $<SVGDefsElement>('#asset-defs');
const overlay = $<SVGSVGElement>('#overlay');
export const textEditor = $<HTMLDivElement>('#text-editor');

let hidden: Set<string> | undefined;
/** Temporarily hide items from the canvas render (e.g. while editing text). */
export function setHidden(ids: string[] | null) { hidden = ids ? new Set(ids) : undefined; renderDoc(); }

let defSlots: Slot[] = [];
let lastFrame = '', lastOnion = '', lastGhosts = '', lastGrid = '';

/*
 * Chunked layers. The drawing is split into a stack of SVG "chunks", each holding a contiguous run of
 * objects in paint order and each its own GPU layer. An edit only repaints the chunk it touches, and the
 * interactive split (split.ts) only has to divide that one chunk. Chunk membership is kept stable between
 * renders (objects stay in the chunk they were in), so edits never reshuffle the page; chunks that grow
 * too big are split in two.
 * The split never changes the look: layers with group effects (opacity, filters, blend, masks, or that
 * other layers clip to) stay whole, and everything up to the last object with a blend mode stays in the
 * first chunk, so blending sees the same backdrop.
 */
export interface Chunk { id: string; svg: SVGSVGElement; g: SVGGElement; slots: Slot[]; box?: { x: number; y: number; w: number; h: number }; lay?: { L: number; T: number; R: number; B: number; vx: number; vy: number; z: number } }
interface Unit { key: string; open?: string; layer?: string; html: string; whole?: RBlock; attach: boolean; blend: boolean }
let chunks: Chunk[] = [];
let lastUnits: Unit[] = [];
let verifyRR = 0;
let chunkOf = new Map<string, string>();
let chunkSeq = 0;
const CHUNK_MAX = 220;
const NS = 'http://www.w3.org/2000/svg';
const UNIT_RE = /^<[a-z]+ (?:id="el-([^"]+)"|mask="url\(#mk-([^)]+)\)"|data-overlay-of="([^"]+)")/;
/** True if an element is part of the drawing (inside one of the chunks). */
export const inDrawing = (el: Element) => !!el.closest('.chunk-content');
function newChunk(before: Element): Chunk {
  const svg = document.createElementNS(NS, 'svg') as SVGSVGElement;
  svg.setAttribute('class', 'art chunk');
  const vp = document.createElementNS(NS, 'g'); vp.setAttribute('class', 'vp');
  vp.setAttribute('transform', (art.querySelector('.vp') as Element).getAttribute('transform') || '');
  const g = document.createElementNS(NS, 'g') as SVGGElement; g.setAttribute('class', 'chunk-content');
  vp.appendChild(g); svg.appendChild(vp);
  artStack.insertBefore(svg, before);
  return { id: 'c' + ++chunkSeq, svg, g, slots: [] };
}
const plainOpen = (open: string) => !/ (filter|mask|opacity)=| style="[^"]*mix-blend-mode/.test(open);
const firstTag = (s: string) => s.slice(0, s.indexOf('>') + 1);
function toUnits(blocks: RBlock[]): Unit[] {
  const out: Unit[] = [];
  blocks.forEach((b, i) => {
    const next = blocks[i + 1];
    const isClipBase = !!next && !next.kids && next.s.startsWith('<g mask=');
    if (b.kids && b.open && plainOpen(b.open) && !isClipBase) {
      const layer = /data-layer="([^"]+)"/.exec(b.open)![1];
      b.kids.forEach((k, j) => {
        const m = UNIT_RE.exec(k);
        out.push({ key: m ? (m[1] || 'm:' + m[2] || 'o:' + m[3]) : layer + '#' + j, open: b.open, layer, html: k, attach: !!m && !m[1], blend: /mix-blend-mode/.test(firstTag(k)) });
      });
    } else {
      const layer = b.open ? /data-layer="([^"]+)"/.exec(b.open)?.[1] : undefined;
      out.push({ key: layer ? 'L:' + layer : 'S' + i, html: '', whole: b, attach: !b.kids && i > 0, blend: !!b.open && /mix-blend-mode/.test(b.open) });
    }
  });
  return out;
}
/** Decides which chunk each unit goes in (stable), creating/splitting/removing chunks as needed. */
function assignChunks(units: Unit[]): Unit[][] {
  if (!chunks.length) chunks.push(newChunk(tileRoot));
  const single = !!store.page.pattern; // tile ghosts show the first chunk only
  let lastBlend = -1; units.forEach((u, i) => { if (u.blend) lastBlend = i; });
  const idx = new Map(chunks.map((c, i) => [c.id, i]));
  const res: number[] = [];
  let cur = 0;
  units.forEach((u, i) => {
    if (single || i <= lastBlend) { res.push(0); return; }
    if (u.attach && i > 0) { res.push(res[i - 1]); return; }
    const c = chunkOf.get(u.key); const ci = c !== undefined ? idx.get(c) ?? -1 : -1;
    if (ci > cur) cur = ci;
    res.push(cur);
  });
  // split chunks that grew too big (never inside the forced first run or between an object and its shading)
  for (let guard = 0; guard < 64; guard++) {
    const counts = chunks.map(() => 0); res.forEach(c => counts[c]++);
    const big = counts.findIndex((n, ci) => n > CHUNK_MAX && !(ci === 0 && (single || lastBlend >= 0 && counts[0] - 1 <= lastBlend + CHUNK_MAX)));
    if (big < 0) break;
    const first = res.indexOf(big), last = res.lastIndexOf(big);
    let cut = Math.max(first + Math.floor((last - first + 1) / 2), lastBlend + 1);
    while (cut <= last && units[cut].attach) cut++;
    if (cut > last || cut <= first) break;
    const nc = newChunk(chunks[big + 1]?.svg || tileRoot);
    chunks.splice(big + 1, 0, nc);
    for (let i = 0; i < res.length; i++) { if (res[i] > big) res[i]++; else if (res[i] === big && i >= cut) res[i] = big + 1; }
  }
  // drop empty chunks (always keep one)
  const used = new Set(res);
  if (used.size < chunks.length) {
    const keep = chunks.map((_, i) => used.has(i) || (i === 0 && !used.size));
    const remap = new Map<number, number>(); let n = 0;
    chunks.forEach((c, i) => { if (keep[i]) remap.set(i, n++); else c.svg.remove(); });
    chunks = chunks.filter((_, i) => keep[i]);
    for (let i = 0; i < res.length; i++) res[i] = remap.get(res[i])!;
  }
  chunkOf = new Map(units.map((u, i) => [u.key, chunks[res[i]].id]));
  // the first chunk's content is what pattern tile ghosts reference
  chunks.forEach((c, i) => { if (i === 0) c.g.setAttribute('id', 'content'); else c.g.removeAttribute('id'); });
  const per: Unit[][] = chunks.map(() => []);
  units.forEach((u, i) => per[res[i]].push(u));
  return per;
}
function patchChunks(units: Unit[]) {
  const per = assignChunks(units);
  const seen = new Set<string>();
  chunks.forEach((c, i) => {
    const before = c.slots;
    c.slots = patchBlocks(c.g, c.slots, chunkBlocks(per[i], seen));
    if (c.slots !== before || !c.box) layoutChunk(c, 'edit');
  });
  lastUnits = units;
}
/*
 * Each chunk's layer only covers the area its objects occupy (plus room for shadows and glows), not the
 * whole stage: less to composite while zooming and less GPU memory. It is re-fitted when the view is
 * committed, or when edits make its objects reach outside it.
 */
/**
 * `edit`: the chunk's objects changed (refit only if they reach outside the layer).
 * `view`: the view was committed. A pan at the same zoom just moves a layer that still covers the screen
 * (nothing is repainted); otherwise it's laid out again, with some slack around the stack so the next
 * pans can reuse it. Returns true if the layer's contents get repainted.
 */
function layoutChunk(c: Chunk, mode: 'edit' | 'view'): boolean {
  const v = committed || store.view;
  const pad = 90 * (store.doc.res || 1);
  if (mode === 'edit' || !c.box) {
    let b: { x: number; y: number; width: number; height: number };
    measurable(c.g); // (a chunk hidden under the tiles isn't rendered: shown just to measure)
    try { b = c.g.getBBox(); } catch { b = { x: 0, y: 0, width: 0, height: 0 }; }
    // objects not drawn yet (progressive drawing) still need room in the layer
    const hb = hiddenBoundsIn(c.g);
    if (hb) { const x = Math.min(b.x, hb.x), y = Math.min(b.y, hb.y); b = { x, y, width: Math.max(b.x + b.width, hb.x + hb.w) - x, height: Math.max(b.y + b.height, hb.y + hb.h) - y }; }
    const want = { x: b.x - pad, y: b.y - pad, w: b.width + 2 * pad, h: b.height + 2 * pad };
    const box = c.box;
    // keep the current layer if it still contains everything (and isn't far too big): no re-raster needed
    if (mode === 'edit' && box && c.lay && want.x >= box.x && want.y >= box.y && want.x + want.w <= box.x + box.w && want.y + want.h <= box.y + box.h && box.w * box.h < want.w * want.h * 4 + 1e6) return false;
    const grow = mode === 'edit' ? pad : 0; // leave some slack so small edits don't resize it again
    c.box = { x: want.x - grow, y: want.y - grow, w: want.w + 2 * grow, h: want.h + 2 * grow };
    if (mode === 'edit') c.lay = undefined;
  }
  const W = artStack.clientWidth, H = artStack.clientHeight;
  // what must be covered: the stack (stage + pan margin), or just the stage while zooming (tight)
  const lo = tight ? { x: mx, y: my } : { x: 0, y: 0 }, hi = tight ? { x: W - mx, y: H - my } : { x: W, y: H };
  const CL = mx + v.x + v.zoom * c.box.x, CT = my + v.y + v.zoom * c.box.y;
  const CR = CL + v.zoom * c.box.w, CB = CT + v.zoom * c.box.h;
  const NL = Math.max(lo.x, CL), NT = Math.max(lo.y, CT), NR = Math.min(hi.x, CR), NB = Math.min(hi.y, CB);
  const ly = c.lay;
  if (mode === 'view' && ly && ly.z === v.zoom) {
    const dpr = window.devicePixelRatio || 1;
    const sx = v.x - ly.vx, sy = v.y - ly.vy;
    const L = ly.L + sx, T = ly.T + sy, R = ly.R + sx, B = ly.B + sy;
    const whole = Math.abs(sx * dpr - Math.round(sx * dpr)) < 1e-3 && Math.abs(sy * dpr - Math.round(sy * dpr)) < 1e-3;
    if (whole && (NR <= NL || NB <= NT || (L <= NL + 0.01 && T <= NT + 0.01 && R >= NR - 0.01 && B >= NB - 0.01))) {
      // same picture, new place: the layer moves, its contents (and their raster) stay as they are
      Object.assign(c.svg.style, { left: L + 'px', top: T + 'px', transformOrigin: `${mx - L}px ${my - T}px` });
      c.lay = { L, T, R, B, vx: v.x, vy: v.y, z: v.zoom };
      return false;
    }
  }
  // a layer that holds all of the chunk's content (when that's a sensible size) never needs laying out
  // again for a pan: the browser only draws the tiles that come into view. Bigger content is clipped to
  // the stack with half a stack of slack each side, so a few pans can still reuse it
  const whole = !tight && CR - CL <= W * 3 && CB - CT <= H * 3;
  const slack = tight ? 0 : Math.round(Math.min(W, H) * 0.25);
  let L = whole ? Math.floor(CL) : Math.max(lo.x - slack, Math.floor(CL)), T = whole ? Math.floor(CT) : Math.max(lo.y - slack, Math.floor(CT));
  let R = whole ? Math.ceil(CR) : Math.min(hi.x + slack, Math.ceil(CR)), B = whole ? Math.ceil(CB) : Math.min(hi.y + slack, Math.ceil(CB));
  if (R <= L || B <= T) { L = 0; T = 0; R = 1; B = 1; }
  Object.assign(c.svg.style, { left: L + 'px', top: T + 'px', width: R - L + 'px', height: B - T + 'px', transformOrigin: `${mx - L}px ${my - T}px` });
  (c.svg.firstChild as Element).setAttribute('transform', `translate(${v.x + mx - L} ${v.y + my - T}) scale(${v.zoom})`);
  c.lay = { L, T, R, B, vx: v.x, vy: v.y, z: v.zoom };
  return true;
}
/** Nothing but the isolated objects changed since the last render (same objects, same order, same markup). */
function sameStructure(units: Unit[], prev: Unit[], ids: string[]): boolean {
  if (units.length !== prev.length) return false;
  const want = new Set(ids); ids.forEach(id => { want.add('m:' + (clipBaseId(id) || id)); want.add('o:' + id); });
  for (let i = 0; i < units.length; i++) {
    const a = units[i], b = prev[i];
    if (a.key !== b.key || a.open !== b.open) return false;
    if (!want.has(a.key) && (a.whole ? a.whole.s !== b.whole?.s : a.html !== b.html)) return false;
  }
  return true;
}
/** An object to re-check: itself, the groups holding it, and everything inside it (a recoloured group changes its children). */
function addCheck(check: Set<string>, id: string) {
  check.add(id);
  const f = store.find(id); if (!f) return;
  f.path.forEach(g => check.add(g.id));
  const walk = (it: Item) => { check.add(it.id); if (it.type === 'group') it.children.forEach(walk); };
  walk(f.item);
}
/*
 * Unhinted live updates (a tool changed "something"): check the selection, its shading and groups every
 * frame, plus a rotating slice of everything else, instead of re-checking every object each frame.
 * New or removed objects always show up immediately (the structure is compared in full), and a full check
 * runs as soon as the edit pauses or is committed.
 */
function unhintedCheck(): Set<string> {
  const check = new Set<string>();
  for (const id of withClipRuns(store.selection)) addCheck(check, id);
  const top: string[] = [];
  for (const l of store.page.layers) for (const it of l.items) top.push(it.id);
  const n = Math.min(top.length, 120);
  for (let k = 0; k < n; k++) check.add(top[(verifyRR + k) % top.length]);
  verifyRR = top.length ? (verifyRR + n) % top.length : 0;
  return check;
}
/** A layer group's markup, built only if needed. */
function lazyLayer(open: string, kids: string[]): RBlock { let full: string | null = null; return { open, kids, get s() { return full ??= open + kids.join('') + '</g>'; } }; }
/** The blocks for one chunk: its units grouped back into their layer groups. */
function chunkBlocks(units: Unit[], seenLayers: Set<string>): RBlock[] {
  const out: RBlock[] = [];
  let cur: { open: string; layer: string; kids: string[] } | null = null;
  const flush = () => { if (cur) { out.push(lazyLayer(cur.open, cur.kids)); cur = null; } };
  for (const u of units) {
    if (u.whole) { flush(); out.push(u.whole); continue; }
    if (!cur || cur.layer !== u.layer) {
      flush();
      // a layer spread over several chunks keeps its id only in the first one
      const open = seenLayers.has(u.layer!) ? u.open!.replace(/ id="el-[^"]+"/, '') : u.open!;
      seenLayers.add(u.layer!);
      cur = { open, layer: u.layer!, kids: [] };
    }
    cur.kids.push(u.html);
  }
  flush();
  return out;
}
/** The element drawing a unit (by its key), null if it's gone, undefined if it can't be told. */
function unitEl(key: string): Element | null | undefined {
  if (key.startsWith('S') || key.includes('#')) return undefined;
  if (key.startsWith('L:')) return document.getElementById('el-' + key.slice(2));
  if (key.startsWith('m:')) return artStack.querySelector(`.chunk [mask="url(#mk-${CSS.escape(key.slice(2))})"]`);
  if (key.startsWith('o:')) return artStack.querySelector(`.chunk [data-overlay-of="${CSS.escape(key.slice(2))}"]`);
  return document.getElementById('el-' + key);
}
/*
 * Costumes you haven't opened yet are prepared in idle time: each object's markup is built and cached a
 * slice at a time (never more than the idle time the browser offers), so opening a heavy costume the first
 * time only has to put it on screen. Starts a few seconds after the drawing loads or changes.
 */
let warmJob: { epoch: number; it: Generator<void>; pages: string[] } | null = null;
function warmStep(dl: { timeRemaining(): number }) {
  noteBackgroundWork();
  if (!warmJob || warmJob.epoch !== store.dataEpoch) { warmJob = null; return; }
  while (dl.timeRemaining() > 3) {
    const r = warmJob.it.next();
    if (!r.done) continue;
    const next = warmJob.pages.shift();
    if (!next) { warmJob = null; return; }
    // pages are queued twice: their canvas markup, then the thinned markup their quick first image uses
    const [id, kind] = next.split('|');
    const pg = store.doc.pages.find(p => p.id === id);
    if (pg) warmJob.it = warmPage(store.doc, pg, renderContextKey(store.doc, store.prefs.outlineView), store.prefs.outlineView, kind === 'D' ? previewDecimateFor(pg) : undefined);
  }
  scheduleWarm();
}
function scheduleWarm() {
  const ric = (window as any).requestIdleCallback as ((cb: (d: { timeRemaining(): number }) => void, o?: { timeout: number }) => number) | undefined;
  if (ric) ric(warmStep, { timeout: 4000 });
}
store.on(w => {
  if (w !== 'doc' && w !== 'pages') return;
  whenIdle('warm-pages', () => {
    const others = store.doc.pages.filter(p => p.id !== store.page.id && !p.pattern && !p.brush && !p.symbol && !p.effect).map(p => p.id);
    if (!others.length) return;
    const first = store.doc.pages.find(p => p.id === others[0])!;
    warmJob = { epoch: store.dataEpoch, it: warmPage(store.doc, first, renderContextKey(store.doc, store.prefs.outlineView), store.prefs.outlineView), pages: [others[0] + '|D', ...others.slice(1).flatMap(id => [id, id + '|D'])] };
    scheduleWarm();
  }, 2500);
});
/*
 * Live-edit isolation: while the same objects are edited live (colour picker, Properties sliders, reshaping…),
 * they are mirrored in their own layer (see split.ts) so each frame repaints only them, not everything
 * around them. It ends on the next normal render (commit/undo…), a view change, a click, or after a pause.
 */
let iso: { key: string; split: Split } | null = null;
export function endIsolation() { if (iso) { const s = iso.split; iso = null; s.restore(); } }
function isolate(ids: string[]) {
  if (tilesActive()) return; // tiles show edited objects live on their own
  const key = ids.join();
  if (iso && iso.key === key) { if (!iso.split.refresh()) endIsolation(); }
  else { endIsolation(); const sp = splitForDrag(ids); if (sp) iso = { key, split: sp }; }
  if (iso) whenIdle('iso', endIsolation, 500);
}
export function renderDoc() {
  const p = store.page;
  tilesPageChanged(); // another costume: park this one's tiles
  if (store.liveHint || store.liveUnhinted) noteAction(pressed && !pressed.pan ? 'draw' : 'edit');
  if (!store.liveHint) endIsolation();
  // hinted live update (e.g. recolouring the selection): only those objects, their shading and the groups holding them can have changed
  let check: Set<string> | null = null;
  if (store.liveHint) {
    check = new Set<string>();
    for (const id of withClipRuns(store.liveHint)) addCheck(check, id);
  } else if (store.liveUnhinted) check = unhintedCheck();
  const { defs, blocks } = renderPageBlocks(store.doc, p, { outline: store.prefs.outlineView, hidden, cache: renderContextKey(store.doc, store.prefs.outlineView), check });
  // only the objects (and defs) whose markup changed are re-parsed; everything else keeps its DOM nodes
  defSlots = patchBlocks(artDefs, defSlots, defs);
  clipFilterRegions();
  const units = toUnits(blocks);
  // tiles showing: find what changed, and where (before and after), so only those tiles are redrawn
  let tileDirty: { keys: string[]; old: (ReturnType<typeof unitBox>)[]; unknown: boolean; appended: boolean } | null = null;
  const parkedHere = !tilesActive() && tilesParkedHere();
  if (tilesActive() || parkedHere) {
    const prev = new Map(lastUnits.map(u => [u.key, u]));
    const keys: string[] = [];
    for (const u of units) { const q = prev.get(u.key); if (!q || q.html !== u.html || (u.whole ? u.whole.s !== q.whole?.s : !!q.whole)) keys.push(u.key); prev.delete(u.key); }
    keys.push(...prev.keys());
    let unknown = false;
    // only new objects, added on top of everything: painted straight onto the tiles (see tilesAppend)
    const n = units.length, k = keys.length;
    const appended = !prev.size && k > 0 && k <= n && keys.every((key, i) => key === units[n - k + i].key && !lastUnits.some(u => u.key === key)) && keys.every(key => !key.includes('#') && !key.startsWith('L:') && !key.startsWith('S'));
    const old = appended ? [] : keys.map(k => { const el = unitEl(k); if (el === undefined) unknown = true; return el ? unitBox(el) : null; });
    tileDirty = { keys, old, unknown, appended };
  }
  const hintIds = store.liveHint && store.liveHint.length ? withClipRuns(store.liveHint) : null;
  if (hintIds && iso && iso.key === hintIds.join() && sameStructure(units, lastUnits, hintIds)) {
    // already isolated: redraw just those objects in their own layer; the chunks keep their (hidden)
    // copies untouched until the edit ends, so they need no repaint at all
    const bases = new Set<string>(); hintIds.forEach(id => bases.add(clipBaseId(id) || id));
    const want = new Set(hintIds);
    const parts = units.filter(u => !u.whole && (want.has(u.key) || (u.key.startsWith('m:') && bases.has(u.key.slice(2))) || (u.key.startsWith('o:') && want.has(u.key.slice(2))))).map(u => ({ open: u.open!, html: u.html }));
    if (parts.length) { iso.split.setLive(parts); whenIdle('iso', endIsolation, 500); }
    else { endIsolation(); patchChunks(units); }
  } else {
    patchChunks(units);
    if (hintIds) isolate(hintIds);
  }
  if (parkedHere && tileDirty) {
    // tiles parked during a drag: keep the ones the change doesn't touch
    const td = tileDirty; let unknown = td.unknown;
    const rects = td.old.filter(Boolean) as { x: number; y: number; w: number; h: number }[];
    for (const k of td.keys) { const el = unitEl(k); if (el === undefined) unknown = true; else if (el) { const b = unitBox(el); if (b) rects.push(b); } }
    if (td.keys.length) tilesParkedDirty(rects, unknown);
    tileDirty = null;
  }
  const tp = store.tilePaint;
  let painted = false;
  if (tileDirty && tileDirty.keys.length) {
    const td = tileDirty;
    const newRects = () => td.keys.map(k => { const el = unitEl(k); return el ? unitBox(el) : null; }).filter(Boolean) as { x: number; y: number; w: number; h: number }[];
    const idOf = (k: string) => (k.startsWith('m:') || k.startsWith('o:') ? k.slice(2) : k);
    if (tp) {
      // a change that looks like something painted on top (a brush stroke merged into a shape, see
      // brushes.ts): the merged object changed and the absorbed ones are gone, nothing else
      const ok = new Set<string>(); for (const id of [tp.key, ...(tp.gone || [])]) ok.add(id), ok.add('m:' + id), ok.add('o:' + id);
      if (td.keys.every(k => ok.has(k))) painted = tp.overlay ? tilesOverlay([tp.key], newRects(), tp.items) : tilesPaintOver(tp.items);
    }
    if (!painted && td.appended) {
      // only new objects, on top of everything: plain shapes are painted straight onto the tiles; others
      // (effects, shading, a blend mode) are rendered on their own and drawn over the tiles
      if (td.keys.every(k => !k.includes(':'))) painted = tilesAppend(td.keys);
      if (!painted) {
        const ids = [...new Set(td.keys.map(idOf))];
        const blends = ids.map(id => (store.get(id) as Item | null)?.blend || 'normal');
        const blend = ids.length === 1 ? blends[0] : 'normal';
        if (ids.length === 1 || blends.every(b => b === 'normal')) painted = tilesOverlay(ids, newRects(), [], blend);
      }
    }
  }
  if (tileDirty && tileDirty.keys.length) (window as any).tpLastTileEdit = { painted, tp: !!tp, appended: tileDirty.appended, keys: tileDirty.keys.length };
  if (tileDirty && tileDirty.keys.length && !painted) {
    let unknown = tileDirty.unknown;
    const rects = tileDirty.old.filter(Boolean) as { x: number; y: number; w: number; h: number }[];
    for (const k of tileDirty.keys) { const el = unitEl(k); if (el === undefined) unknown = true; else if (el) { const b = unitBox(el); if (b) rects.push(b); } }
    tilesDirty(rects, unknown);
  }
  if (store.liveUnhinted) whenIdle('verify', () => { if (!isPressed()) store.emit('doc'); }, 300);
  const res = store.doc.res || 1;
  const frame = `${p.w}|${p.h}|${p.bg}|${store.prefs.dimOutside}|${res}`;
  if (frame !== lastFrame) {
    lastFrame = frame;
    // the transparency checkerboard keeps the same look at any project resolution
    const ck = $<SVGPatternElement>('#checker'), c = 16 * res;
    ck.setAttribute('width', String(c)); ck.setAttribute('height', String(c));
    ck.innerHTML = `<rect width="${c}" height="${c}" fill="#fff"/><rect width="${c / 2}" height="${c / 2}" fill="#e6e6e6"/><rect x="${c / 2}" y="${c / 2}" width="${c / 2}" height="${c / 2}" fill="#e6e6e6"/>`;
    placePageShadow();
    const bg = $<SVGRectElement>('#artboard-bg');
    bg.setAttribute('width', String(p.w)); bg.setAttribute('height', String(p.h));
    bg.setAttribute('fill', p.bg || 'url(#checker)');
    const br = $<SVGRectElement>('#artboard-border');
    br.setAttribute('width', String(p.w)); br.setAttribute('height', String(p.h));
    const dim = $<SVGPathElement>('#outside-dim');
    dim.setAttribute('d', store.prefs.dimOutside ? `M-100000 -100000H100000V100000H-100000Z M0 0V${p.h}H${p.w}V0Z` : '');
  }
  const onion = onionProvider ? onionProvider() : '';
  if (onion !== lastOnion) { lastOnion = onion; $<SVGGElement>('#onion').innerHTML = onion; }
  renderGrid();
  renderGhosts();
  requestOverlay();
}
/** On pattern pages, show the neighbouring repeats so seams are visible while drawing. */
function renderGhosts() {
  const g = $<SVGGElement>('#tile-ghosts');
  const p = store.page;
  const key = p.pattern && p.pattern.preview !== false ? `${p.w}|${p.h}|${p.pattern.repeat}|${p.bg}` : '';
  if (key === lastGhosts) return;
  lastGhosts = key;
  if (!key) { g.innerHTML = ''; return; }
  const w = p.w, h = p.h, r = p.pattern!.repeat;
  const offs: [number, number][] = [];
  for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
    let x = i * w, y = j * h;
    if (r === 'brick' && j % 2) x += w / 2;
    if (r === 'halfdrop' && i % 2) y += h / 2;
    if (i === 0 && j === 0) continue;
    offs.push([x, y]);
  }
  const bg = p.bg ? `<rect width="${w}" height="${h}" fill="${p.bg}"/>` : '';
  g.innerHTML = `<defs><clipPath id="ghost-clip"><rect width="${w}" height="${h}"/></clipPath></defs><g id="ghost-tile" clip-path="url(#ghost-clip)">${bg}<use href="#content"/>${
    [[-w, 0], [w, 0], [0, -h], [0, h], [-w, -h], [w, -h], [-w, h], [w, h]].map(([x, y]) => `<use href="#content" x="${x}" y="${y}"/>`).join('')}</g>`
    + offs.map(([x, y]) => `<use href="#ghost-tile" x="${x}" y="${y}"/>`).join('')
    // art that crosses an edge also shows wrapping back in on the opposite side
    + `<g clip-path="url(#ghost-clip)">${[[-w, 0], [w, 0], [0, -h], [0, h], [-w, -h], [w, -h], [-w, h], [w, h]].map(([x, y]) => `<use href="#content" x="${x}" y="${y}"/>`).join('')}</g>`
    + `<rect width="${w}" height="${h}" fill="none" stroke="var(--accent)" stroke-width="1" vector-effect="non-scaling-stroke" stroke-dasharray="4 3"/>`;
}
export function renderAssets() {
  assetDefs.innerHTML = Object.entries(store.doc.assets).filter(([, url]) => url.startsWith("data:image")).map(([id, url]) => assetSymbol(id, url)).join('');
  renderDoc();
}
function renderGrid() {
  const g = $<SVGGElement>('#grid');
  const key = store.prefs.showGrid ? `${store.page.w}|${store.page.h}|${store.prefs.gridSize}` : '';
  if (key === lastGrid) return;
  lastGrid = key;
  if (!store.prefs.showGrid) { g.innerHTML = ''; return; }
  const p = store.page, s = store.prefs.gridSize;
  let d = '';
  for (let x = 0; x <= p.w; x += s) d += `M${x} 0V${p.h}`;
  for (let y = 0; y <= p.h; y += s) d += `M0 ${y}H${p.w}`;
  g.innerHTML = `<path d="${d}" stroke="rgba(0,120,255,0.25)" stroke-width="1" vector-effect="non-scaling-stroke" fill="none"/>`;
}
/*
 * Pan & zoom: the drawing is promoted to its own compositor layer. While the view is changing, only a CSS
 * transform on that layer changes (the GPU moves the already-painted picture, nothing is repainted).
 * Shortly after the gesture ends the real view is committed and the drawing is repainted sharp once.
 * The layer extends past the stage on every side so panning doesn't reveal empty edges.
 */
let committed: { x: number; y: number; zoom: number } | null = null;
let mx = 0, my = 0;
/** Where the drawing's origin sits in the canvas element stack (the view plus the layers' off-screen margin), and that stack. */
export const artOrigin = () => ({ x: store.view.x + mx, y: store.view.y + my, host: artStack, before: artTop });
/** While zooming in unoptimized mode every frame is repainted anyway: layers skip the off-screen margin. */
let tight = false;
/*
 * The page's drop shadow is a plain box-shadow in screen space. It used to be a CSS blur filter on the page
 * rectangle, which re-blurred the whole (zoom-scaled) page on every pan/zoom frame and was the single
 * biggest cost when zoomed in.
 */
const pageShadow = $<HTMLDivElement>('#page-shadow');
/*
 * Effects are only computed where they can be seen. A browser runs an SVG filter over its whole region even
 * when most of it is off screen (zoomed in, that can be many times the screen). Each filter's region is
 * clipped to the visible area, grown by how far its effects reach, so the pixels on screen are exactly the
 * same while the work shrinks to the visible part. Re-clipped whenever the view or the drawing changes;
 * objects being dragged get their full region back for the drag.
 */
const fullRegion = new Set<string>();
const clipSafe = new WeakMap<Element, boolean>();
export function setFullFilterRegions(ids: string[] | null) {
  fullRegion.clear(); (ids || []).forEach(id => fullRegion.add(id));
  clipFilterRegions();
}
export function clipFilterRegions() {
  const v = committed || store.view;
  const st = stageRect();
  // the visible area in page units, with the overscan around the stage
  const ox = tight ? 0 : mx, oy = tight ? 0 : my;
  const vx0 = (-ox - v.x) / v.zoom, vy0 = (-oy - v.y) / v.zoom, vx1 = (st.width + ox - v.x) / v.zoom, vy1 = (st.height + oy - v.y) / v.zoom;
  for (const f of artDefs.querySelectorAll<SVGFilterElement>('filter[data-r]')) {
    // (inner effects read inward: their region needs their reading distance, not just how far they reach)
    const full = f.dataset.r!.split(' ').map(Number), m = Math.max(+f.dataset.m! || 0, +(f.dataset.in || 0) || 0);
    const id = f.id.slice(3); // fx-<id>
    let x = full[0], y = full[1], w = full[2], h = full[3];
    // only filters whose result doesn't depend on the region size (tiled images and "stitched" noise do)
    let safe = clipSafe.get(f);
    if (safe === undefined) { safe = !f.querySelector('feImage, feTile, [stitchTiles="stitch"]'); clipSafe.set(f, safe); }
    if (!fullRegion.has(id) && store.optimizedFilters !== false && safe) {
      const it = store.get(id);
      if (it) {
        // view corners in the object's own coordinates
        const W = store.worldMatrix(id), Wi = inv(W);
        const xs: number[] = [], ys: number[] = [];
        for (const [px, py] of [[vx0, vy0], [vx1, vy0], [vx0, vy1], [vx1, vy1]]) { xs.push(Wi[0] * px + Wi[2] * py + Wi[4]); ys.push(Wi[1] * px + Wi[3] * py + Wi[5]); }
        const lx0 = Math.min(...xs) - m, ly0 = Math.min(...ys) - m, lx1 = Math.max(...xs) + m, ly1 = Math.max(...ys) + m;
        const cx0 = Math.max(x, lx0), cy0 = Math.max(y, ly0), cx1 = Math.min(x + w, lx1), cy1 = Math.min(y + h, ly1);
        if (cx1 > cx0 && cy1 > cy0) {
          // keep the current region while it still covers what's needed (changing it repaints the object):
          // when it must change, clip with half a view of slack so the next few pans don't change it again
          const cur = ['x', 'y', 'width', 'height'].map(a => parseFloat(f.getAttribute(a) || 'NaN'));
          const ex = (lx1 - lx0) * 0.5, ey = (ly1 - ly0) * 0.5;
          const gx0 = Math.max(x, lx0 - ex), gy0 = Math.max(y, ly0 - ey), gx1 = Math.min(x + w, lx1 + ex), gy1 = Math.min(y + h, ly1 + ey);
          const covers = cur.every(isFinite) && cur[0] <= cx0 + 1e-6 && cur[1] <= cy0 + 1e-6 && cur[0] + cur[2] >= cx1 - 1e-6 && cur[1] + cur[3] >= cy1 - 1e-6;
          const tooBig = covers && cur[2] * cur[3] > (gx1 - gx0) * (gy1 - gy0) * 4;
          if (covers && !tooBig && !tight) { x = cur[0]; y = cur[1]; w = cur[2]; h = cur[3]; }
          else if (tight) { x = cx0; y = cy0; w = cx1 - cx0; h = cy1 - cy0; }
          else { x = gx0; y = gy0; w = gx1 - gx0; h = gy1 - gy0; }
        }
        else { w = 0.01; h = 0.01; } // entirely off screen
      }
    }
    const r = (n: number) => String(+n.toFixed(2));
    if (f.getAttribute('x') !== r(x)) f.setAttribute('x', r(x));
    if (f.getAttribute('y') !== r(y)) f.setAttribute('y', r(y));
    if (f.getAttribute('width') !== r(w)) f.setAttribute('width', r(w));
    if (f.getAttribute('height') !== r(h)) f.setAttribute('height', r(h));
  }
}
function placePageShadow() {
  const v = committed || store.view, p = store.page;
  const L = mx + v.x, T = my + v.y;
  Object.assign(pageShadow.style, { left: L + 'px', top: T + 'px', width: p.w * v.zoom + 'px', height: p.h * v.zoom + 'px', transformOrigin: `${mx - L}px ${my - T}px` });
}
const stageSz = () => { const r = stageRect(); return { w: r.width, h: r.height }; };
setStageSize(stageSz);
initReveal(() => chunks.map(c => c.g), stageSz);
initTiles({
  root: tileRoot, stack: artStack, stage, size: stageSz,
  margins: () => ({ mx, my }),
  chunks: () => chunks,
  hidden: () => hidden,
  onExit: () => {
    // the live layers show again: lay them out for this view; costly effects come in over a few frames
    artStack.classList.remove('tiled');
    const rep = new Set<Element>();
    chunks.forEach(c => { c.lay = undefined; if (layoutChunk(c, 'view')) rep.add(c.g); });
    planReveal(rep, true);
  },
  onBackdropEnd: () => { chunks.forEach(c => { c.lay = undefined; layoutChunk(c, 'view'); }); },
});
store.beforeMeasure = id => { revealId(id); const el = document.getElementById('el-' + id); if (el) measurable(el); };
function sizeArt() {
  placeInner();
  const r = stageRect();
  mx = Math.round(r.width * 0.25); my = Math.round(r.height * 0.25);
  Object.assign(artStack.style, { left: -mx + 'px', top: -my + 'px', width: r.width + 2 * mx + 'px', height: r.height + 2 * my + 'px', transformOrigin: `${mx}px ${my}px` });
  artStack.style.setProperty('--org', `${mx}px ${my}px`);
  commitView();
}
/**
 * The pan/zoom preview transform goes on each layer itself (each is a GPU layer), so the browser just
 * re-composites their existing pictures instead of re-rasterising them at a new scale.
 */
function setStackTransform(t: string) {
  for (const el of artStack.children) if (!(el as HTMLElement).dataset.ownTransform) (el as HTMLElement).style.transform = t;
}
/** The real view, applied to every layer of the drawing (base, chunks, split layers, top). */
export function commitView() {
  cancelSettle('view');
  const v = store.view;
  committed = { ...v };
  setStackTransform('');
  const t = `translate(${v.x + mx} ${v.y + my}) scale(${v.zoom})`;
  // full-size layers (base, top, split layers) get the plain view; chunks are fitted to their contents
  artStack.querySelectorAll(':scope > svg:not(.chunk) > .vp').forEach(g => g.setAttribute('transform', t));
  placePageShadow();
  clipFilterRegions();
  if (tilesActive()) {
    // tiles draw the drawing: the live layers are hidden (laid out cheaply) or frozen as the backdrop
    if (!tilesBackdrop()) chunks.forEach(c => layoutChunk(c, 'view'));
    tilesUpdate();
    return;
  }
  const repainted = new Set<Element>();
  chunks.forEach(c => { if (layoutChunk(c, 'view')) repainted.add(c.g); });
  // progressive drawing (when a repaint would be slow) spreads it over frames; else learn from its cost
  const deferred = planReveal(repainted);
  if (repainted.size) noteRepaint(!deferred);
}
function applyView() {
  endIsolation();
  const v = store.view, c = committed;
  if (c) noteAction(Math.abs(v.zoom - c.zoom) > 1e-12 ? 'zoom' : 'pan');
  // heavy drawing: switch to progressive tiles (what's drawn now stays as the backdrop meanwhile)
  if (c && !tilesActive() && tilesWanted()) { endIsolation(); enterTiles(); }
  if (!c) commitView();
  else if (!(store.prefs.perfMode === 'optimized' || tilesActive() || (Math.abs(v.zoom - c.zoom) > 1e-12 && perfOn('zoomPreview')))) {
    // Unoptimized (and Dynamic while repaints are cheap) never shows a scaled or resampled picture. A pan by
    // a whole number of device pixels just moves the already painted layers; zooming repaints.
    if (Math.abs(v.zoom - c.zoom) > 1e-12) {
      tight = true; commitView();
      // when zooming stops, repaint once with the off-screen margin back (needed for smooth panning)
      settleAfter('untight', () => { if (tight) { tight = false; commitView(); } }, 200);
    } else {
      if (tight) { tight = false; commitView(); }
      const dpr = window.devicePixelRatio || 1;
      const dx = Math.round((v.x - c.x) * dpr) / dpr, dy = Math.round((v.y - c.y) * dpr) / dpr;
      v.x = c.x + dx; v.y = c.y + dy; // keep the view on the device-pixel grid of the painted layers
      // heavy drawing: what scrolls into view arrives without its effects until the pan pauses
      panStarting();
      const settle = () => { if (pressed?.pan) { settleAfter('view', settle); return; } commitView(); panEnded(); };
      if (Math.abs(dx) > mx * 0.75 || Math.abs(dy) > my * 0.75) commitView();
      else setStackTransform(dx || dy ? `translate(${dx}px, ${dy}px)` : '');
      settleAfter('view', settle, 250);
    }
  } else {
    if (tight) { tight = false; }
    const k = v.zoom / c.zoom;
    // keep the GPU-scaled picture from getting too blurry or too far off before repainting
    if (k > 4 || k < 0.25) commitView();
    else {
      if (k === 1 && !tilesActive()) panStarting();
      setStackTransform(`translate(${v.x - k * c.x}px, ${v.y - k * c.y}px) scale(${k})`);
      tilesUpdate();
      const settle = () => { if (pressed?.pan) { settleAfter('view', settle); return; } commitView(); panEnded(); };
      settleAfter('view', settle, 160);
    }
  }
  requestOverlay();
}

// ---------- overlay ----------
let overlayQueued = false, lastOverlay = '';
export const overlayExtras: (() => string)[] = [];
export function requestOverlay() {
  if (overlayQueued) return;
  overlayQueued = true;
  requestAnimationFrame(() => {
    overlayQueued = false;
    const t = tools[activeToolId()];
    // replacing the overlay's markup repaints its whole layer: only when something actually changed
    const html = (t?.overlay?.() || '') + overlayExtras.map(f => f()).join('');
    if (html !== lastOverlay) { lastOverlay = html; overlay.innerHTML = html; }
  });
}
export function activeToolId() { return penErasing ? 'eraser' : spaceDown && !textEditing() ? 'hand' : store.tool; }
/** The pen's eraser end is down: it erases whatever tool is chosen. */
let penErasing = false;
const textEditing = () => document.activeElement === textEditor;

// ---------- view helpers ----------
/** Zoom that fits a w×h box in the canvas (with the view turned, the box's turned outline must fit). */
function fitZoom(w: number, h: number, pad: number) {
  const r = realRect(), c = Math.abs(Math.cos(vrot)), sn = Math.abs(Math.sin(vrot));
  return Math.min((r.width - pad * 2) / Math.max(1e-6, w * c + h * sn), (r.height - pad * 2) / Math.max(1e-6, w * sn + h * c));
}
export function fit(pad = 40) {
  const r = stageRect();
  const p = store.page;
  if (!r.width) return;
  const zoom = clamp(fitZoom(p.w, p.h, pad), 0.05, 64);
  store.setView({ zoom, x: (r.width - p.w * zoom) / 2, y: (r.height - p.h * zoom) / 2 });
}
export function zoomAt(factor: number, sx?: number, sy?: number) {
  const r = stageRect();
  sx ??= r.width / 2; sy ??= r.height / 2;
  const v = store.view;
  const nz = clamp(v.zoom * factor, 0.02, 256);
  const k = nz / v.zoom;
  store.setView({ zoom: nz, x: sx - (sx - v.x) * k, y: sy - (sy - v.y) * k });
}
export function zoomTo(z: number) { zoomAt(z / store.view.zoom); }
export function zoomToRect(b: { x: number; y: number; w: number; h: number }, pad = 60) {
  const r = stageRect();
  const zoom = clamp(fitZoom(Math.max(b.w, 1), Math.max(b.h, 1), pad), 0.02, 64);
  store.setView({ zoom, x: r.width / 2 - (b.x + b.w / 2) * zoom, y: r.height / 2 - (b.y + b.h / 2) * zoom });
}

// ---------- hit testing ----------
/** Returns the id of the topmost item at a screen point, resolved to the current scope. */
/** `near`: if nothing is exactly under the point, pick the closest object within a few screen pixels (for selecting). */
(window as any).tpHitTest = (sx: number, sy: number, o?: any) => hitTest(sx, sy, o);
export function hitTest(sx: number, sy: number, opts: { deep?: boolean; includeLocked?: boolean; near?: boolean } = {}): string | null {
  // tiles showing: the live layers are hidden, so pick by geometry (the same shapes the tiles show)
  if (tilesActive()) return nearestAt(store.screenToWorld({ x: sx, y: sy }), opts.near ? (lastPointer?.pointerType === 'mouse' || !lastPointer ? 5 : 10) : 0.75, opts);
  const cp = stageClient(sx, sy);
  const els = document.elementsFromPoint(cp.x, cp.y);
  for (const el of els) {
    if (!inDrawing(el)) continue;
    const idEl = el.closest('[data-id]');
    if (!idEl) continue;
    const id = idEl.getAttribute('data-id')!;
    const resolved = opts.deep ? id : resolveToScope(id);
    if (!resolved) continue;
    const f = store.find(resolved);
    if (!f) continue;
    if (!opts.includeLocked && (f.item.locked || f.layer.locked || isAncestorLocked(f.path))) continue;
    return resolved;
  }
  if (opts.near) return nearestAt(store.screenToWorld({ x: sx, y: sy }), lastPointer?.pointerType === 'mouse' || !lastPointer ? 5 : 10, opts);
  return null;
}
const isAncestorLocked = (path: Item[]) => path.some(g => g.locked);
export function resolveToScope(id: string): string | null {
  const f = store.find(id); if (!f) return null;
  if (store.scope) {
    const idx = f.path.findIndex(g => g.id === store.scope);
    if (idx < 0) return null;
    return idx + 1 < f.path.length ? f.path[idx + 1].id : id;
  }
  return f.path.length ? f.path[0].id : id;
}

// ---------- pointer handling ----------
let spaceDown = false;
export const isSpaceDown = () => spaceDown;
let pressed: { tool: string; pan?: { x: number; y: number; vx: number; vy: number }; rot?: { a0: number; r0: number } } | null = null;
/** Angle of a screen point around the middle of the canvas. */
function angleAround(cx: number, cy: number) { const r = realRect(); return Math.atan2(cy - r.top - r.height / 2, cx - r.left - r.width / 2); }
export let lastPointer: PEvt | null = null;

function mkEvt(e: PointerEvent | MouseEvent): PEvt {
  const { x: sx, y: sy } = stageLocal(e.clientX, e.clientY);
  const w = store.screenToWorld({ x: sx, y: sy });
  const pe = e as PointerEvent;
  let pressure = pe.pressure ?? 0.5;
  if (pe.pointerType !== 'pen') pressure = 0.5;
  // pen tilt: the lean's direction (turned with the view) and amount; tilt-less pens report 0/0
  let tiltDir: number | undefined, tilt: number | undefined;
  if (pe.pointerType === 'pen' && (pe.tiltX || pe.tiltY)) {
    const tx = Math.tan(((pe.tiltX || 0) * Math.PI) / 180), ty = Math.tan(((pe.tiltY || 0) * Math.PI) / 180);
    const v = stageVec(tx, ty);
    tiltDir = Math.atan2(v.y, v.x);
    tilt = Math.min(1, Math.atan(Math.hypot(tx, ty)) / (Math.PI / 2));
  }
  return { x: w.x, y: w.y, sx, sy, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, pressure, button: e.button, pointerType: pe.pointerType || 'mouse', e, tiltDir, tilt };
}
export function cursorUpdate() {
  const t = tools[activeToolId()];
  stage.style.cursor = pressed?.pan ? 'grabbing' : (t?.cursor || 'default');
}

stage.addEventListener('pointerdown', pinStageRect((e: PointerEvent) => {
  endIsolation(); // isolated (mirrored) objects can't be clicked
  if (textEditor.contains(e.target as Node)) return;
  if (textEditing()) { textEditor.blur(); }
  (document.activeElement as HTMLElement | null)?.blur?.();
  stage.setPointerCapture(e.pointerId);
  const ev = mkEvt(e);
  lastPointer = ev;
  if (e.button === 0 && spaceDown && e.shiftKey) {
    // Shift+Space+drag turns the view (snaps to the nearest quarter turn when close)
    pressed = { tool: 'hand', rot: { a0: angleAround(e.clientX, e.clientY), r0: vrot } };
    stage.style.cursor = 'grabbing';
    return;
  }
  if (e.button === 1 || activeToolId() === 'hand' || (e.button === 0 && spaceDown)) {
    pressed = { tool: 'hand', pan: { x: e.clientX, y: e.clientY, vx: store.view.x, vy: store.view.y } };
    cursorUpdate();
    return;
  }
  if (e.button === 3 || e.button === 4) {
    // the side buttons (back / forward): the tool wheel and the project wheel, never a click
    e.preventDefault(); stage.releasePointerCapture?.(e.pointerId);
    const which = (store.prefs as any).sideButtons || 'wheels';
    if (which === 'wheels') {
      if (e.button === 3) wheelHooks.tool?.(e.clientX, e.clientY, 3);
      else wheelHooks.project?.(e.clientX, e.clientY, ev, 4);
    } else if (which === 'undo') { if (e.button === 3) store.undo(); else store.redo(); }
    return;
  }
  if (e.button === 2 && preRight.some(f => f(ev))) { e.preventDefault(); stage.releasePointerCapture?.(e.pointerId); rightClaimedAt = performance.now(); return; }
  if (e.button === 2) {
    // right button: the project wheel (the classic menu is one of its slices); off in Preferences: the menu
    if (store.prefs.radialRight !== false && wheelHooks.project) { e.preventDefault(); stage.releasePointerCapture?.(e.pointerId); wheelHooks.project(e.clientX, e.clientY, ev); }
    return;
  }
  // a pen's eraser end (button 5) erases with any tool, as on paper
  if (e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32))) penErasing = true;
  if (preDown.some(f => f(ev))) { cursorUpdate(); return; }
  pressed = { tool: activeToolId() };
  armHold(ev, e);
  tools[pressed.tool]?.down?.(ev);
  requestOverlay();
}));

// ---------- hold the left button still: the current tool's wheel ----------
/** Set by the UI: open the tool wheel / the project wheel at a screen point. */
export const wheelHooks: { tool?: (x: number, y: number, button?: number) => void; project?: (x: number, y: number, e: PEvt, button?: number) => void } = {};
// the side buttons would otherwise go back / forward (or click) once released
for (const t of ['mouseup', 'auxclick'] as const) window.addEventListener(t, e => { if (e.button === 3 || e.button === 4) e.preventDefault(); });
let hold: { timer: number; x: number; y: number; tool: string; undo: number; pointerId: number } | null = null;
// drawing tools: holding still anywhere opens the wheel; the others only on empty canvas, so pressing on an
// object, pausing and then dragging it still works. Spray builds up while held, so it never opens there.
const HOLD_ANYWHERE = new Set(['brush', 'pencil', 'eraser', 'shade', 'patternBrush', 'smooth', 'knife', 'lassoFill', 'fill', 'eyedropper', 'colorSpot', 'text', 'rect', 'ellipse', 'polygon', 'star', 'line', 'zoom', 'perspective', 'measure', 'stamp']);
function holdAllowed(ev: PEvt, e: PointerEvent): boolean {
  if (store.prefs.radialHold === false || !wheelHooks.tool || e.button !== 0 || ev.shift || ev.alt || ev.ctrl || spaceDown || penErasing) return false;
  const t = activeToolId(), tool = tools[t];
  if (t === 'spray' || t === 'hand' || textEditing()) return false;
  if (tool?.holdOk) return tool.holdOk(ev);
  if (HOLD_ANYWHERE.has(t)) return true;
  // on empty canvas only (and away from the selection's box and handles)
  if (hitTest(ev.sx, ev.sy, { near: true })) return false;
  const b = store.selectionBounds();
  if (b) { const a = store.worldToScreen({ x: b.x, y: b.y }), c = store.worldToScreen({ x: b.x + b.w, y: b.y + b.h }), m = 30; if (ev.sx > Math.min(a.x, c.x) - m && ev.sx < Math.max(a.x, c.x) + m && ev.sy > Math.min(a.y, c.y) - m && ev.sy < Math.max(a.y, c.y) + m) return false; }
  return true;
}
function armHold(ev: PEvt, e: PointerEvent) {
  disarmHold();
  if (!holdAllowed(ev, e)) return;
  const delay = Math.max(200, Math.min(1500, store.prefs.radialDelay || 380));
  hold = { timer: window.setTimeout(fireHold, delay), x: e.clientX, y: e.clientY, tool: store.tool, undo: store.historyLabels.undo.length, pointerId: e.pointerId };
}
/**
 * Esc while the button is still down: whatever the drag was doing is called off (the tool forgets it and any
 * live change is put back). True when there was a drag to cancel.
 */
export function abortPress(): boolean {
  if (!pressed) return false;
  const p = pressed; pressed = null; disarmHold();
  if (!p.pan && !p.rot) { tools[p.tool]?.cancel?.(); store.revert(); }
  cursorUpdate(); requestOverlay();
  return true;
}
function disarmHold() { if (hold) { clearTimeout(hold.timer); hold = null; } }
function fireHold() {
  const h = hold; hold = null; if (!h || !pressed) return;
  // undo whatever the press already did (a fill, a dot of paint, a tool switch), then open the wheel
  const t = tools[pressed.tool];
  pressed = null;
  t?.cancel?.();
  while (store.historyLabels.undo.length > h.undo) store.undo();
  store.revert();
  if (store.tool !== h.tool) store.setTool(h.tool);
  stage.releasePointerCapture?.(h.pointerId);
  cursorUpdate(); requestOverlay();
  wheelHooks.tool!(h.x, h.y);
}
stage.addEventListener('pointermove', pinStageRect((e: PointerEvent) => {
  lastClient = { x: e.clientX, y: e.clientY };
  if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 6) disarmHold();
  const ev = mkEvt(e);
  lastPointer = ev;
  posListeners.forEach(f => f(ev));
  if (pressed?.rot) {
    let d = ((pressed.rot.r0 + angleAround(e.clientX, e.clientY) - pressed.rot.a0) * 180) / Math.PI;
    if (e.ctrlKey) d = Math.round(d / 15) * 15;
    else { const q = Math.round(d / 90) * 90; if (Math.abs(d - q) < 4) d = q; }
    setViewRotation(d);
    return;
  }
  if (pressed?.pan) {
    const dv = stageVec(e.clientX - pressed.pan.x, e.clientY - pressed.pan.y);
    store.setView({ x: pressed.pan.vx + dv.x, y: pressed.pan.vy + dv.y });
    return;
  }
  const t = tools[pressed ? pressed.tool : activeToolId()];
  if (pressed) {
    const evs = (e as any).getCoalescedEvents?.() as PointerEvent[] | undefined;
    if (evs && evs.length > 1 && (pressed.tool === 'brush' || pressed.tool === 'eraser' || pressed.tool === 'shade')) evs.forEach(c => t?.move?.(mkEvt(c)));
    else t?.move?.(ev);
  } else t?.hover?.(ev);
  requestOverlay();
}));
const endPointer = (e: PointerEvent) => {
  disarmHold();
  if (!pressed) return;
  const p = pressed; pressed = null;
  if (p.rot) { const d = Math.round(viewRotation().deg); if (d) (window as any).tpToast?.(`View turned ${d}° · Alt+0 resets`); }
  if (!p.pan && !p.rot) tools[p.tool]?.up?.(mkEvt(e));
  if (penErasing) { penErasing = false; requestOverlay(); }
  cursorUpdate();
  requestOverlay();
};
stage.addEventListener('pointerup', endPointer);
stage.addEventListener('pointercancel', endPointer);
stage.addEventListener('dblclick', e => { tools[activeToolId()]?.dblclick?.(mkEvt(e)); requestOverlay(); });
stage.addEventListener('pointerleave', () => { if (!pressed) { lastPointer = null; tools[activeToolId()]?.leave?.(); requestOverlay(); } });
stage.addEventListener('wheel', e => {
  e.preventDefault();
  const zoomMode = store.prefs.wheel !== 'pan';
  // pixel deltas (trackpads, smooth wheels) are small; line/page deltas get scaled up
  const k = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
  const dx = e.deltaX * k, dy = e.deltaY * k;
  const at = stageLocal(e.clientX, e.clientY);
  const zoom = (d: number, rate: number) => zoomAt(Math.exp(-d * rate), at.x, at.y);
  // panning follows the screen's directions, also with the view turned
  const pan = (px: number, py: number) => { const v = stageVec(px, py); store.setView({ x: store.view.x - v.x, y: store.view.y - v.y }); };
  if (e.ctrlKey || e.metaKey) zoom(dy, e.ctrlKey && !e.metaKey && Math.abs(dy) < 30 ? 0.02 : 0.0025); // pinch / Ctrl+wheel
  else if (e.shiftKey) pan(dy || dx, 0);
  else if (zoomMode && !e.altKey && !spaceDown) {
    if (Math.abs(dx) > Math.abs(dy)) pan(dx, 0); // sideways trackpad swipe still pans
    else zoom(dy, 0.0025);
  } else pan(dx, dy);
}, { passive: false });

export const posListeners: ((e: PEvt) => void)[] = [];
let onionProvider: (() => string) | null = null;
export function setOnionProvider(fn: () => string) { onionProvider = fn; }
/** Handlers that may claim a pointerdown before the active tool (e.g. dragging a guide). */
export const preDown: ((e: PEvt) => boolean)[] = [];
/** Handlers that may claim a right-click before the project wheel / context menu (e.g. a handle's own menu). */
export const preRight: ((e: PEvt) => boolean)[] = [];
let rightClaimedAt = -1e9;
/** True just after a right-click was claimed by a handle (the context menu that follows should not open). */
export const rightClaimed = () => performance.now() - rightClaimedAt < 600;
export const isPressed = () => !!pressed;
let lastClient: { x: number; y: number } | null = null;
/** Where the pointer last was over the canvas, in window coordinates. */
export const lastPointerScreen = () => lastClient;

window.addEventListener('keydown', e => {
  if (e.code === 'Space' && !isTyping(e)) {
    if (!spaceDown) { spaceDown = true; cursorUpdate(); requestOverlay(); }
    e.preventDefault();
  }
});
window.addEventListener('keyup', e => {
  if (e.code === 'Space') { spaceDown = false; cursorUpdate(); requestOverlay(); }
});
// modifier previews (a Shift straight-line hint, an Alt eyedropper cursor) follow the keys without a mouse move
for (const ev of ['keydown', 'keyup'] as const) window.addEventListener(ev, e => {
  if (!lastPointer || pressed || (e.key !== 'Shift' && e.key !== 'Alt' && e.key !== 'Control')) return;
  lastPointer.shift = e.shiftKey; lastPointer.alt = e.altKey; lastPointer.ctrl = e.ctrlKey || e.metaKey;
  requestOverlay();
});
export function isTyping(e: Event) {
  const t = e.target as HTMLElement;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

store.on(w => {
  if (w === 'doc') renderDoc();
  else if (w === 'view') applyView();
  else if (w === 'selection' || w === 'tool') { requestOverlay(); cursorUpdate(); }
  else if (w === 'assets') renderAssets();
  else if (w === 'fit') { fit(); tilesAfterPageSwitch(); }
});
// the window or a panel changed size: the view keeps the same point in the middle (instead of the drawing
// drifting off to one side, or off screen when the window gets much smaller)
let lastStage: { w: number; h: number } | null = null;
new ResizeObserver(() => {
  const r = stage.getBoundingClientRect();
  if (lastStage && r.width > 0 && r.height > 0 && (Math.abs(r.width - lastStage.w) > 0.5 || Math.abs(r.height - lastStage.h) > 0.5))
    store.setView({ x: store.view.x + (r.width - lastStage.w) / 2, y: store.view.y + (r.height - lastStage.h) / 2 });
  if (r.width > 0 && r.height > 0) lastStage = { w: r.width, h: r.height };
  sizeArt(); requestOverlay();
}).observe(stage);

export { art, overlay };
/** Debug/test helper: true when the incrementally patched canvas matches a full re-render. */
(window as any).tpCanvasCheck = () => {
  exitTiles();
  revealAll();
  const { defs, blocks } = renderPageBlocks(store.doc, store.page, { outline: store.prefs.outlineView, hidden });
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  g.innerHTML = blocks.map(b => b.s).join('');
  const d = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  d.innerHTML = defs.join('');
  // compare object by object (layer groups may be spread over several chunks)
  const canon = (roots: Element[]) => {
    const out: string[] = []; let lastLayer = '', pending = '';
    const walk = (el: Element) => {
      for (const c of el.children) {
        const L = c.getAttribute('data-layer');
        if (L) {
          if (L !== lastLayer) { lastLayer = L; pending = 'L:' + [...c.attributes].filter(a => a.name !== 'id').map(a => a.name + '=' + a.value).join(' '); }
          walk(c);
        } else { if (pending) { out.push(pending); pending = ''; } out.push(c.outerHTML); }
      }
    };
    roots.forEach(walk);
    return out.join('\n');
  };
  // effect regions are clipped to the view on screen: compare with their full regions
  const live = artDefs.cloneNode(true) as Element;
  live.querySelectorAll<SVGFilterElement>('filter[data-r]').forEach(f => { const [x, y, w, h] = f.dataset.r!.split(' '); f.setAttribute('x', x); f.setAttribute('y', y); f.setAttribute('width', w); f.setAttribute('height', h); });
  return { body: canon([g]) === canon(chunks.map(c => c.g)), defs: d.innerHTML === live.innerHTML, chunks: chunks.map(c => c.g.childElementCount) };
};
(window as any).tpStageClient = stageClient; (window as any).tpSetViewRot = setViewRotation;
