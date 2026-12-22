import { drawSub } from './modifiers';
// Tiled progressive rendering. In heavy conditions the canvas stops asking the browser to draw the whole
// drawing at once (which stalls frames) and draws it itself, in small square tiles, a few per frame:
//   1. the page background appears in every tile that has nothing to show yet, straight away;
//   2. each tile is drawn plainly first (no effects), nearest the middle of the screen first;
//   3. then each tile gets its full detail (effects), again nearest the middle first;
//   4. then a ring of tiles around the screen is prepared, so short pans find them ready.
// The work per frame is steered by measured frame times to stay at 45–60 fps, so on a heavy drawing you
// see the picture fill in square by square, then sharpen square by square, instead of the app freezing.
//
// While tiles are showing, the live SVG layers are hidden (the browser doesn't draw them at all). Editing
// keeps working: objects you change are shown live, the tiles under them are hidden, and those tiles are
// redrawn once the edit pauses. Dragging objects switches back to the live layers.
import { store } from './store';
import { tileSVG, renderContextKey, isAdjust } from './render';
import { svgURL } from './svgurl';
import { perfOn, currentAction } from './perfmodel';
import { fastJSON } from './fastjson';
import { unitsOf, measure, revealAll } from './reveal';
import type { Item, PathItem, Layer } from './model';
import { subToD, subBounds, itemSub } from './geom';
import { fxReadReach } from './effects';
import { fxPlan, fxSubstitute, onFxBitmap } from './fxbitmap';
import type { Rect } from './geom';

/*
 * Smoothness comes first: a frame that misses its vsync (over ~19 ms on a 60 Hz screen) is felt as a stutter
 * even if the average frame rate is high, so the controller aims for no missed frames at all and backs off
 * hard as soon as one happens. Drawing then takes longer, but the screen stays smooth.
 */
const TARGET = 19, SMOOTH = 17.6;
/*
 * Tiles are drawn into canvases the browser rasterises on its own raster threads (in the GPU process when
 * there is a GPU), the same way it draws the live layers, instead of on the main thread. Measured on the
 * reported drawing at 25600% on a machine without a GPU: full detail in 16 s instead of 37 s, worst frame
 * 133 ms instead of 950 ms; with a GPU, effects rasterise many times faster still. Set to true to draw on the
 * main thread instead (exactly measured and paced, but much slower).
 */
const CPU_RASTER = false;
/*
 * Stutter is only felt while something moves: while you're interacting (pointer moving, wheel, keys, a
 * gesture) the drawing is strict (a few ms per frame, backs off on any missed frame); once you've been idle
 * for a moment nothing on screen is moving, so it fills in much faster, and drops back to strict the moment
 * you touch anything.
 */
const IDLE_TARGET = 45;
let lastInput = 0;
for (const ev of ['pointermove', 'pointerdown', 'wheel', 'keydown']) window.addEventListener(ev, () => { lastInput = performance.now(); }, { capture: true, passive: true });
const interacting = () => performance.now() - lastInput < 250 || currentAction() !== null;
/*
 * Tiles are regions of a few bigger canvases ("blocks", about 512 css px square): each canvas is a layer the
 * browser has to update and composite every frame, so hundreds of small canvases would cost more than they
 * save. A tile with nothing to show yet is left transparent, so whatever is under it shows through (the
 * previous zoom level, objects being edited, or the page background).
 */
interface Block { cv: HTMLCanvasElement; ctx: CanvasRenderingContext2D; n: number }
interface Tile {
  i: number; j: number; blk: Block; ox: number; oy: number; px: number;
  stage: 0 | 1 | 2; // 0: background only, 1: plain, 2: full detail
  loading: 0 | 1 | 2; img: HTMLImageElement | null; imgStage: 1 | 2; ver: number; loadAt?: number;
  shown: boolean; dirty: boolean; live: Set<Element>; d: number; vis: boolean; covered: boolean;
  /** in or next to the view (the rest are kept as a cache for panning back) */ near: boolean; seen: number;
}
interface Level { z: number; vx: number; vy: number; dx: number; dy: number; T: number; B: number; el: HTMLDivElement; tiles: Map<string, Tile>; blocks: Map<string, Block>; seen: number;
  /** the quick whole-view image under the tiles while they come in (and the world area it covers) */ preview?: HTMLCanvasElement; previewRect?: Rect }
export interface ChunkRef { svg: SVGSVGElement; g: SVGGElement; lay?: { L: number; T: number; R: number; B: number; vx: number; vy: number; z: number } }
interface Host {
  root: HTMLDivElement; stack: HTMLElement; stage: HTMLElement; size: () => { w: number; h: number };
  margins: () => { mx: number; my: number };
  chunks: () => ChunkRef[];
  hidden: () => Set<string> | undefined;
  /** the live layers become the drawing again (re-laid out for the current view) */
  onExit: () => void;
  /** the chunks stopped being the backdrop: lay them out (hidden) for the current view */
  onBackdropEnd: () => void;
}
let host: Host | null = null;
let active = false;
let backdrop = false; // the live chunks still show (frozen) under the first tiles
let backdropRect: Rect | null = null; // world area the frozen chunks really cover
let backdropZ = 1; // the zoom they were drawn at (sharp only near that zoom)
let levels: Level[] = []; // [..., previous, current]
/*
 * Drawn tiles are kept as still images after they leave the view, and earlier zoom levels are kept (hidden)
 * when you zoom elsewhere: panning back, or zooming back to a zoom you were at, shows them instantly. A
 * memory budget throws out the longest-unseen tiles first (hidden zoom levels before the current one).
 */
let cached: Level[] = [];
/*
 * Each costume keeps its finished tiles (all zoom levels) when you switch to another one, hidden, together with
 * a signature of its content: switching back shows it instantly if nothing changed. A few costumes are kept.
 */
const parked = new Map<string, { levels: Level[]; sig: string; ctx: string; /** data version its tiles are known to match (kept up to date through edits while parked) */ epoch: number }>();
// how much finished drawing is kept for coming back to: more on machines with more memory
const MEM = Math.max(1, Math.min(16, ((navigator as any).deviceMemory as number) || 4));
const MAX_PARKED = MEM >= 8 ? 6 : MEM >= 4 ? 3 : 2;
function pageSig(pg: { layers: unknown; w: number; h: number; bg?: string | null } | undefined): string {
  if (!pg) return '';
  const s = fastJSON(pg.layers);
  let h1 = 0x811c9dc5, h2 = 7;
  const step = s.length > 200000 ? Math.floor(s.length / 200000) : 1;
  for (let i = 0; i < s.length; i += step) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 16777619); h2 = (h2 * 31 + c) | 0; }
  return `${s.length}:${h1 >>> 0}:${h2}:${pg.w}x${pg.h}:${pg.bg || ''}`;
}
/** Are this costume's tiles parked (e.g. during a drag, which works on the live layers)? */
export function tilesParkedHere(): boolean { return !active && parked.has(store.page.id); }
/**
 * The drawing changed while its tiles were parked (the edit a drag ends with): the tiles over the change are
 * dropped and the rest kept, so tiles come back without redrawing everything. `unknown`: forget them all.
 */
export function tilesParkedDirty(rects: Rect[], unknown: boolean) {
  const pk = parked.get(store.page.id); if (!pk) return;
  if (unknown) { pk.levels.forEach(L => L.el.remove()); parked.delete(store.page.id); return; }
  for (const L of pk.levels) for (const [k, t] of [...L.tiles]) if (rects.some(r => hits(tileBox(L, t.i, t.j), r))) dropTile(L, k, t);
  pk.levels = pk.levels.filter(L => { if (L.tiles.size) return true; L.el.remove(); return false; });
  if (!pk.levels.length) { parked.delete(store.page.id); return; }
  pk.epoch = store.dataEpoch;
}
/** The costume changed while tiles were showing: its tiles are parked (see above) and tiles go off. */
let seenPage = '';
export function tilesPageChanged(): boolean {
  const changed = store.page.id !== seenPage;
  if (changed && seenPage) freshPage = true;
  seenPage = store.page.id;
  if (!active || store.page.id === pageId) return false;
  exitTiles(true);
  return true;
}
/*
 * Just switched costume: if the new one is heavy enough for tiles, tiles take over straight away and the
 * live layers are never shown (painting them once, effects and all, is the slow part of opening a costume).
 */
let freshPage = false;
export function tilesAfterPageSwitch() {
  if (!freshPage) return;
  if (!active && tilesWanted()) enterTiles();
  freshPage = false;
}
const MAX_PX = MEM >= 8 ? 64e6 : MEM >= 4 ? 32e6 : 16e6; // device pixels kept, all levels together (32e6 is about 128 MB)
const MAX_CACHED_LEVELS = MEM >= 8 ? 6 : 4;
let tileT = 128; // css px per tile side (adapts to measured cost)
let ver = 0; // content version: bumps on any change of what tiles show
let ctxKey = '';
const live = new Map<Element, number>(); // units shown live while tiles over them are redrawn
let lastDirty = 0;
let pageId = '';
/** a full-detail tile has been drawn (and measured) on this page since tiles came on */
let fullDetailSeen = false;
let ewma = { 1: 2, 2: 6 } as Record<1 | 2, number>; // measured ms to draw a tile of each stage (per 128² css px)

export function initTiles(h: Host) { host = h; }
// every object (at any depth) with effects, per drawing version
let fxList: Item[] = [], fxVer = -1;
function fxItems(): Item[] {
  if (fxVer === ver) return fxList;
  fxVer = ver; fxList = [];
  const visit = (list: Item[]) => { for (const it of list) { if (!it.visible) continue; if (it.fx.some(e => e.on)) fxList.push(it); if (it.type === 'group') visit(it.children); } };
  store.page.layers.forEach(l => l.visible && visit(l.items));
  return fxList;
}
// a costly effect's bitmap is ready: tiles keep showing what they have and are redrawn with it
onFxBitmap(() => {
  if (!active) return;
  ver++;
  for (const L of levels) for (const t of L.tiles.values()) if (t.stage === 2) t.stage = 1;
  kick();
});
// a sharper pattern bitmap arrived: tiles keep showing what they have and are redrawn with it
store.on(w => {
  if (w !== 'patternbitmap' || !active) return;
  ver++;
  for (const L of cached) L.el.remove();
  cached = [];
  for (const L of levels) for (const t of L.tiles.values()) if (t.stage === 2) t.stage = 1;
  kick();
});
export const tilesActive = () => active;
export const tilesBackdrop = () => active && backdrop;
/** Should tiles be used now? (heavy conditions in Dynamic, always in Optimized, never in Unoptimized) */
export function tilesWanted(): boolean {
  if (store.prefs.perfMode === 'quality') return false;
  if (store.page.pattern || store.prefs.onion) return false; // tile ghosts / onion skin reference the live layers
  return store.prefs.perfMode === 'optimized' || perfOn('progressive');
}

// ---------- geometry ----------
const dpr = () => window.devicePixelRatio || 1;
const cur = () => levels[levels.length - 1] || null;
/** World box of tile (i, j) of a level. */
const tileBox = (L: Level, i: number, j: number): Rect => ({ x: (L.dx + i * L.T) / L.z, y: (L.dy + j * L.T) / L.z, w: L.T / L.z, h: L.T / L.z });
const hits = (a: Rect, b: Rect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
function screenWorld(): Rect {
  const v = store.view, st = host!.size();
  return { x: -v.x / v.zoom, y: -v.y / v.zoom, w: st.w / v.zoom, h: st.h / v.zoom };
}
/** Positions a level for the current view: it was drawn for its own view, the GPU maps it to this one. */
function placeLevel(L: Level) {
  const v = store.view, { mx, my } = host!.margins();
  const k = v.zoom / L.z;
  const left = parseFloat(L.el.style.left), top = parseFloat(L.el.style.top);
  const a = mx + v.x + k * L.dx - left, b = my + v.y + k * L.dy - top;
  L.el.style.transform = Math.abs(k - 1) < 1e-9 ? (a || b ? `translate(${a}px, ${b}px)` : '') : `translate(${a}px, ${b}px) scale(${k})`;
}
function placeBackdrop() {
  if (!backdrop) return;
  const v = store.view;
  for (const c of host!.chunks()) {
    const ly = c.lay; if (!ly) continue;
    const k = v.zoom / ly.z;
    c.svg.style.transform = `translate(${v.x - k * ly.vx}px, ${v.y - k * ly.vy}px) scale(${k})`;
  }
}

// ---------- entering / leaving ----------
/** Switches to tiles: the live layers (as currently drawn) stay as a backdrop until tiles cover them. */
export function enterTiles() {
  if (active || !host) return;
  active = true;
  fullDetailSeen = false;
  revealAll();
  const v = store.view, { mx, my } = host.margins(), st = host.size();
  backdrop = true; backdropRect = null;
  if (freshPage) {
    // a costume that was never drawn: nothing to keep as a backdrop, keep its live layers hidden from the start
    backdrop = false;
    host.root.parentElement!.classList.add('tiled');
  }
  for (const c of backdrop ? host.chunks() : []) {
    const ly = c.lay; if (!ly) continue;
    c.svg.dataset.ownTransform = '1';
    // only what was on screen is drawn: don't let the browser draw more of the frozen layers
    const sx0 = mx, sy0 = my, sx1 = mx + st.w, sy1 = my + st.h;
    c.svg.style.clipPath = `inset(${Math.max(0, sy0 - ly.T)}px ${Math.max(0, ly.R - sx1)}px ${Math.max(0, ly.B - sy1)}px ${Math.max(0, sx0 - ly.L)}px)`;
    const r: Rect = { x: -ly.vx / ly.z, y: -ly.vy / ly.z, w: st.w / ly.z, h: st.h / ly.z };
    backdropRect = r; backdropZ = ly.z;
  }
  void v;
  ctxKey = renderContextKey(store.doc, store.prefs.outlineView);
  pageId = store.page.id;
  ver++;
  // been on this costume before (and it hasn't changed)? its tiles come back
  const pk = parked.get(pageId);
  if (pk) {
    parked.delete(pageId);
    if (pk.ctx === ctxKey && (pk.epoch === store.dataEpoch || pk.sig === pageSig(store.page))) {
      for (const L of pk.levels) for (const t of L.tiles.values()) { t.ver = ver; t.near = false; t.vis = false; }
      cached = pk.levels;
    } else pk.levels.forEach(L => L.el.remove());
  }
  newLevel();
  update();
}
/** Back to the live layers (before drags, page changes, or when tiles are no longer needed). */
export function exitTiles(park = false) {
  if (!active || !host) return;
  dropPrefetch();
  active = false;
  if (park && pageId) {
    const lv = [...levels, ...cached];
    levels = []; cached = [];
    const keep: Level[] = [];
    for (const L of lv) {
      for (const [k, t] of L.tiles) if (t.stage < 2 || t.dirty || t.ver !== ver) dropTile(L, k, t);
      L.preview?.remove(); L.preview = undefined; L.previewRect = undefined;
      L.el.style.display = 'none';
      if (L.tiles.size) keep.push(L); else L.el.remove();
    }
    if (keep.length) {
      const pg = store.doc.pages.find(p => p.id === pageId);
      parked.set(pageId, { levels: keep, sig: pageSig(pg), ctx: ctxKey, epoch: store.dataEpoch });
      while (parked.size > MAX_PARKED) { const [k, v] = parked.entries().next().value!; v.levels.forEach(L => L.el.remove()); parked.delete(k); }
    }
  }
  for (const [el] of live) unLive(el);
  live.clear();
  for (const c of liveIn.keys()) c.classList.remove('has-live');
  liveIn.clear(); chunkOfLive.clear();
  const wasBackdrop = backdrop;
  backdrop = false;
  for (const c of host.chunks()) { delete c.svg.dataset.ownTransform; c.svg.style.clipPath = ''; c.svg.style.transform = ''; }
  void wasBackdrop;
  host.onExit();
  const old = [...levels, ...cached]; levels = []; cached = [];
  // the tiles stay on top for one more frame while the live layers are drawn again
  requestAnimationFrame(() => old.forEach(L => L.el.remove()));
}
function endBackdrop() {
  if (!backdrop || !host) return;
  backdrop = false; backdropRect = null;
  host.root.parentElement!.classList.add('tiled');
  for (const c of host.chunks()) { delete c.svg.dataset.ownTransform; c.svg.style.clipPath = ''; c.svg.style.transform = ''; }
  host.onBackdropEnd();
  levels.forEach(L => L.tiles.forEach(t => { if (t.covered) { t.covered = false; } }));
}

// ---------- levels and tiles ----------
function newLevel() {
  // smaller tiles when full-detail tiles are slow (each piece stays well inside a frame), bigger when cheap
  const per = (T: number) => ewma[2] * (T * T) / (128 * 128);
  // Only once full-detail tiles have actually been measured: the starting guess used to shrink every page's
  // tiles to 64 px, and each tile has a fixed cost (its own SVG, plus the effect margins it computes around
  // itself), so small tiles took twice as long to fill the screen with no smoother frames.
  if (fullDetailSeen && per(tileT) > 8 && tileT > 64) tileT /= 2;
  else if ((!fullDetailSeen || per(tileT * 2) < 3) && tileT < 256) tileT *= 2;
  const v = store.view, { mx, my } = host!.margins(), d = dpr();
  // been at this zoom before? its tiles are still there
  const ci = cached.findIndex(c => Math.abs(c.z / v.zoom - 1) < 1e-6);
  if (ci >= 0) {
    const L = cached.splice(ci, 1)[0];
    // nudge the view (by under half a device pixel) so the cached tiles land on whole pixels
    v.x = L.vx + Math.round((v.x - L.vx) * d) / d; v.y = L.vy + Math.round((v.y - L.vy) * d) / d;
    L.el.style.display = ''; L.seen = performance.now();
    host!.root.appendChild(L.el); // on top
    levels.push(L);
    while (levels.length > 2) cacheLevel(levels.shift()!);
    // part of the view not cached (e.g. it was left before it finished): the quick image covers it meanwhile
    requestAnimationFrame(() => { if (active && levels.includes(L) && !L.preview && [...L.tiles.values()].filter(t => t.vis).some(t => t.stage < 2) || (active && levels.includes(L) && !L.preview && ![...L.tiles.values()].some(t => t.vis))) makePreview(L); });
    return;
  }
  const el = document.createElement('div');
  el.className = 'tile-level';
  // whole device pixels, so tiles are as sharp as the live layers
  const left = Math.round((mx + v.x) * d) / d, top = Math.round((my + v.y) * d) / d;
  Object.assign(el.style, { left: left + 'px', top: top + 'px' });
  const L: Level = { z: v.zoom, vx: v.x, vy: v.y, dx: left - mx - v.x, dy: top - my - v.y, T: tileT, B: Math.max(1, Math.round(512 / tileT)), el, tiles: new Map(), blocks: new Map(), seen: performance.now() };
  host!.root.appendChild(el);
  levels.push(L);
  // keep at most one older level as the backdrop
  while (levels.length > 2) cacheLevel(levels.shift()!);
  // a finished level at a higher zoom that covers the view (prepared while idle, see prefetch) is a sharp
  // backdrop: shown scaled down until the new tiles are in, instead of the old level blown up
  const scr = screenWorld();
  const ci2 = cached.findIndex(c => c.z >= v.zoom * 0.999 && c.z <= v.zoom * 3 && covers(c, scr));
  if (ci2 >= 0) {
    const C = cached.splice(ci2, 1)[0];
    levels.slice(0, -1).forEach(cacheLevel);
    C.el.style.display = ''; C.seen = performance.now();
    host!.root.insertBefore(C.el, el);
    levels = [C, L];
    placeLevel(C);
    sharpUnder = L;
    return;
  }
  // after the frame that shows the switch/zoom (building it can take a moment on heavy drawings)
  requestAnimationFrame(() => { if (active && levels.includes(L) && !L.preview) makePreview(L); });
}
/** The level whose backdrop is a sharper (prefetched) level: its tiles skip the quick pass. */
let sharpUnder: Level | null = null;
/** Does this level have finished tiles over all of this world area? */
function covers(C: Level, r: Rect): boolean {
  const i0 = Math.floor((r.x * C.z - C.dx) / C.T), i1 = Math.floor(((r.x + r.w) * C.z - C.dx) / C.T);
  const j0 = Math.floor((r.y * C.z - C.dy) / C.T), j1 = Math.floor(((r.y + r.h) * C.z - C.dy) / C.T);
  if ((i1 - i0 + 1) * (j1 - j0 + 1) > 2000) return false;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const t = C.tiles.get(i + ',' + j); if (!t || !t.shown || t.stage !== 2 || t.ver !== ver) return false; }
  return true;
}

// ---------- prefetch ----------
/*
 * Idle, with everything on screen finished: the view at twice the zoom is prepared in the background, tile by
 * tile, so zooming in shows a sharp picture straight away (scaled down) while the new zoom's tiles come in,
 * instead of the current one blown up. Any edit, view change or other work stops it.
 */
let pre: { L: Level; queue: Tile[]; ver: number; view: string } | null = null;
const MAX_PREFETCH_PX = 12e6; // device pixels prepared ahead at most (the whole view at 2.5× is often less)
const viewKey = () => { const v = store.view; return v.zoom + ',' + v.x + ',' + v.y + ',' + store.page.id; };
function dropPrefetch() { if (!pre) return; pre.L.el.remove(); pre = null; }
let preWhy = '';
(window as any).tpPrefetch = () => ({ why: preWhy, running: !!pre, left: pre?.queue.length });
function maybePrefetch(L: Level) {
  preWhy = 'state';
  if (pre || !active || backdrop || levels.length > 1 || !host) return;
  preWhy = 'busy';
  if (performance.now() - lastDirty < 2000 || interacting() || inflight > 0) { setTimeout(() => { const C = cur(); if (C && !running) maybePrefetch(C); }, 1500); return; }
  preWhy = 'unfinished';
  for (const t of L.tiles.values()) if (t.near && (t.stage < 2 || t.ver !== ver || t.dirty || t.loading)) return;
  preWhy = 'limits';
  // 2.5×: a few steps of the wheel (a 2× level wouldn't cover three steps)
  const z2 = L.z * 2.5;
  if (z2 * dpr() > 48) return;
  const scr = screenWorld();
  if (cached.some(c => c.z >= L.z * 1.5 && c.z <= L.z * 3 && covers(c, scr))) return;
  const i0 = Math.floor((scr.x * z2 - L.dx) / L.T), i1 = Math.floor(((scr.x + scr.w) * z2 - L.dx) / L.T);
  const j0 = Math.floor((scr.y * z2 - L.dy) / L.T), j1 = Math.floor(((scr.y + scr.h) * z2 - L.dy) / L.T);
  if ((i1 - i0 + 1) * (j1 - j0 + 1) * (L.T * dpr()) ** 2 > MAX_PREFETCH_PX) return;
  const el = document.createElement('div');
  el.className = 'tile-level'; el.style.display = 'none';
  el.style.left = L.el.style.left; el.style.top = L.el.style.top;
  const P: Level = { z: z2, vx: L.vx, vy: L.vy, dx: L.dx, dy: L.dy, T: L.T, B: L.B, el, tiles: new Map(), blocks: new Map(), seen: performance.now() };
  host.root.insertBefore(el, host.root.firstChild);
  const queue: Tile[] = [];
  const cx = scr.x + scr.w / 2, cy = scr.y + scr.h / 2;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const t = makeTile(P, i, j); t.near = false; P.tiles.set(i + ',' + j, t); const b = tileBox(P, i, j); t.d = Math.hypot(b.x + b.w / 2 - cx, b.y + b.h / 2 - cy); queue.push(t); }
  queue.sort((a, b) => a.d - b.d);
  pre = { L: P, queue, ver, view: viewKey() };
  preWhy = 'started';
  pumpPrefetch();
}
function pumpPrefetch() {
  const S = pre; if (!S) return;
  const go = () => {
    if (pre !== S) return;
    if (!active || S.ver !== ver || cur() === null) { dropPrefetch(); return; }
    // the view moved: what was being prepared may not be what's wanted any more
    if (viewKey() !== S.view) { dropPrefetch(); return; }
    // busy (a gesture, the current view's own tiles): wait
    if (interacting() || inflight > 0 || running) { setTimeout(go, 300); return; }
    const t = S.queue.shift();
    if (!t) {
      // done: kept with the other cached levels, for when you zoom in
      pre = null;
      S.L.el.style.display = 'none';
      cached = cached.filter(c => Math.abs(c.z / S.L.z - 1) >= 1e-6);
      cached.push(S.L);
      while (cached.length > MAX_CACHED_LEVELS) cached.shift()!.el.remove();
      enforceBudget();
      return;
    }
    const P = S.L, box = tileBox(P, t.i, t.j);
    itemBoxes();
    const svg = clipFilters(tileSVG(store.doc, store.page, box, t.px, t.px, { lite: false, cull: (it: Item) => { const b = ibox.get(it.id); return !b || hits(b, box); }, cacheKey: ctxKey, outline: store.prefs.outlineView, hidden: host!.hidden(), decimate: decimateFor(P.z), clipTo: (it: Item) => clipRectFor(it, box) }), box);
    const img = new Image();
    let url = '';
    svgURL(svg).then(u => { url = u; img.src = u; return img.decode(); }).then(() => {
      URL.revokeObjectURL(url);
      if (pre !== S || S.ver !== ver) { if (pre === S) dropPrefetch(); return; }
      drawBackground(P, t);
      t.blk.ctx.drawImage(img, t.ox, t.oy, t.px, t.px);
      t.stage = 2; t.ver = ver; t.shown = true;
      setTimeout(go, 16);
    }, () => { URL.revokeObjectURL(url); if (pre === S) dropPrefetch(); });
  };
  setTimeout(go, 50);
}
/*
 * The first pass: one low-resolution image of the whole view (no effects), drawn in one go as soon as the
 * level exists. Sharper than the previous zoom scaled up, and far cheaper than a quick pass per tile. Full
 * detail tiles then replace it square by square; it's removed once they cover the view.
 */
/** The point thinning the quick image of a page uses when the page is opened (fitted to the view). */
export function previewDecimateFor(pg: { w: number; h: number }): number | undefined {
  const st = host?.size(); if (!st) return undefined;
  const z = Math.min((st.w - 80) / pg.w, (st.h - 80) / pg.h), k = z * dpr() > 6 ? 4 : 3;
  return decimateFor(z / k);
}
function makePreview(L: Level) {
  const scr = screenWorld(), st = host!.size(), d = dpr();
  const k = L.z * d > 6 ? 4 : 3; // resolution divisor
  const w = Math.max(16, Math.round(st.w * d / k)), h = Math.max(16, Math.round(st.h * d / k));
  itemBoxes();
  const box = scr;
  // clipping each object to the view only pays off zoomed in; with the whole page in view there's nothing to cut
  const p0 = store.page, wholePage = box.x <= 0 && box.y <= 0 && box.x + box.w >= p0.w && box.y + box.h >= p0.h;
  const svg = clipFilters(tileSVG(store.doc, store.page, box, w, h, { lite: true, cull: (it: Item) => { const b = ibox.get(it.id); return !b || hits(b, box); }, cacheKey: ctxKey, outline: store.prefs.outlineView, hidden: host!.hidden(), decimate: decimateFor(L.z / k), clipTo: wholePage ? undefined : (it: Item) => clipRectFor(it, box) }), box);
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
  img.src = url;
  inflight++;
  img.decode().then(() => {
    inflight--; URL.revokeObjectURL(url);
    if (!active || !levels.includes(L)) return;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d')!;
    // page background under it, like the tiles
    const s = L.z * d / k, p = store.page;
    const x0 = (0 - box.x) * s, y0 = (0 - box.y) * s;
    ctx.fillStyle = p.bg || '#ffffff'; ctx.fillRect(Math.max(0, x0), Math.max(0, y0), Math.min(w, x0 + p.w * s) - Math.max(0, x0), Math.min(h, y0 + p.h * s) - Math.max(0, y0));
    ctx.drawImage(img, 0, 0, w, h);
    // in the level's own pixels
    const left = box.x * L.z - L.dx, top = box.y * L.z - L.dy;
    Object.assign(cv.style, { left: left + 'px', top: top + 'px', width: box.w * L.z + 'px', height: box.h * L.z + 'px' });
    L.el.insertBefore(cv, L.el.firstChild);
    L.preview = cv; L.previewRect = box;
    // tiles it covers don't need their own quick pass
    for (const t of L.tiles.values()) if (t.stage < 1 && !t.shown) t.covered = true;
    decodedSince++;
    kick();
  }, () => { inflight--; URL.revokeObjectURL(url); });
}
/** A level leaves the screen: kept hidden for coming back to this zoom. */
function cacheLevel(L: Level) {
  L.el.style.display = 'none';
  L.tiles.forEach(t => { t.vis = false; t.near = false; t.covered = false; });
  // only finished tiles are worth keeping
  for (const [k, t] of L.tiles) if (t.stage < 2 || t.dirty || t.ver !== ver) dropTile(L, k, t);
  if (!L.tiles.size) { L.el.remove(); return; }
  cached = cached.filter(c => c !== L && Math.abs(c.z / L.z - 1) >= 1e-6);
  cached.push(L);
  while (cached.length > MAX_CACHED_LEVELS) cached.shift()!.el.remove();
  enforceBudget();
}
/** Keeps the cached tiles within the memory budget, longest-unseen first (hidden levels before the current one). */
function enforceBudget() {
  let total = 0;
  const all: { L: Level; k: string; t: Tile; rank: number }[] = [];
  const C = cur();
  for (const L of [...cached, ...levels]) for (const [k, t] of L.tiles) {
    total += t.px * t.px;
    if (L === C && (t.near || t.dirty)) continue; // what's on screen (and next to it) stays
    if (levels.includes(L) && L !== C) continue; // the backdrop stays while it's needed
    all.push({ L, k, t, rank: (cached.includes(L) ? 0 : 1e12) + t.seen });
  }
  if (total <= MAX_PX) return;
  all.sort((a, b) => a.rank - b.rank);
  for (const x of all) {
    if (total <= MAX_PX * 0.85) break;
    total -= x.t.px * x.t.px;
    dropTile(x.L, x.k, x.t);
  }
  cached = cached.filter(L => { if (L.tiles.size) return true; L.el.remove(); return false; });
}
function makeTile(L: Level, i: number, j: number): Tile {
  const d = dpr(), px = Math.round(L.T * d);
  const bi = Math.floor(i / L.B), bj = Math.floor(j / L.B), bk = bi + ',' + bj;
  let blk = L.blocks.get(bk);
  if (!blk) {
    const cv = document.createElement('canvas');
    cv.width = px * L.B; cv.height = px * L.B;
    Object.assign(cv.style, { left: bi * L.B * L.T + 'px', top: bj * L.B * L.T + 'px', width: L.B * L.T + 'px', height: L.B * L.T + 'px' });
    // with a GPU, tiles are drawn straight into GPU canvases (a CPU canvas would be re-uploaded whole, several
    // MB, every time a tile in it changes); without one, CPU canvases are what the browser composites anyway
    const ctx = cv.getContext('2d', CPU_RASTER ? { willReadFrequently: true } : { alpha: true })!;
    blk = { cv, ctx, n: 0 };
    L.blocks.set(bk, blk);
    L.el.appendChild(cv);
  }
  blk.n++;
  return { i, j, blk, ox: (i - bi * L.B) * px, oy: (j - bj * L.B) * px, px, stage: 0, loading: 0, img: null, imgStage: 1, ver: -1, shown: false, dirty: false, live: new Set(), d: 0, vis: false, covered: false, near: true, seen: performance.now() };
}
function dropTile(L: Level, key: string, t: Tile) {
  clearRegion(t);
  L.tiles.delete(key);
  if (--t.blk.n <= 0) { t.blk.cv.remove(); for (const [k, b] of L.blocks) if (b === t.blk) L.blocks.delete(k); }
}
function clearRegion(t: Tile) { const c = t.blk.ctx; c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(t.ox, t.oy, t.px, t.px); t.shown = false; }
/** The page background (colour or transparency checkerboard) under a tile's content. */
function drawBackground(L: Level, t: Tile) {
  const p = store.page, d = dpr(), box = tileBox(L, t.i, t.j), s = L.z * d;
  const ctx = t.blk.ctx, W = t.px;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(t.ox, t.oy, W, W);
  ctx.save();
  ctx.beginPath(); ctx.rect(t.ox, t.oy, W, W); ctx.clip();
  ctx.translate(t.ox, t.oy);
  const x0 = (0 - box.x) * s, y0 = (0 - box.y) * s, w = p.w * s, h = p.h * s;
  if (!(x0 > W || y0 > W || x0 + w < 0 || y0 + h < 0)) {
    ctx.beginPath(); ctx.rect(x0, y0, w, h); ctx.clip();
    if (p.bg) { ctx.fillStyle = p.bg; ctx.fillRect(0, 0, W, W); }
    else {
      const c = 16 * (store.doc.res || 1) * s / 2; // checker square in device px
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, W);
      if (c >= 1.5) {
        ctx.fillStyle = '#e6e6e6';
        // squares on the page's own grid: (x0, y0) is the page corner
        const kx0 = Math.floor((0 - x0) / c), ky0 = Math.floor((0 - y0) / c);
        for (let ky = ky0; y0 + ky * c < W; ky++) for (let kx = kx0; x0 + kx * c < W; kx++) if (((kx + ky) & 1) === 0) ctx.fillRect(x0 + kx * c, y0 + ky * c, c, c);
      } else { ctx.fillStyle = '#f3f3f3'; ctx.fillRect(0, 0, W, W); }
    }
  }
  ctx.restore();
  t.shown = true;
}
/** Shows the background straight away, or leaves the tile see-through until it has content. */
function show(t: Tile, on: boolean) { if (!on && t.shown) clearRegion(t); }

/*
 * Draws a tile image on the CPU into a scratch canvas and makes the browser finish it right here: canvases
 * otherwise put drawing off until the frame is painted, which hides the real cost from the frame budget
 * (and lands it all in one frame later). Only this tile-sized bitmap then goes to the display canvas.
 */
let scratch: HTMLCanvasElement | null = null, sctx: CanvasRenderingContext2D | null = null;
/** Resolution of the quick pass: half, or a quarter zoomed far in (where everything is big and soft anyway). */
function quickPx(px: number, z: number): number { return Math.max(16, Math.round(px / (z * dpr() > 6 ? 4 : 2))); }
function rasterize(img: HTMLImageElement, px: number): HTMLCanvasElement {
  if (!scratch || scratch.width !== px) {
    scratch = document.createElement('canvas'); scratch.width = scratch.height = px;
    sctx = scratch.getContext('2d', { willReadFrequently: true })!;
  }
  sctx!.clearRect(0, 0, px, px);
  sctx!.drawImage(img, 0, 0, px, px);
  sctx!.getImageData(0, 0, 1, 1); // forces the drawing to happen now
  return scratch;
}

// ---------- item bounds (to send each tile only what touches it) ----------
let boundsVer = -1;
const ibox = new Map<string, Rect>();
function itemBoxes() {
  if (boundsVer === ver) return;
  boundsVer = ver; ibox.clear();
  for (const l of store.page.layers) for (const it of l.items) {
    const b = store.bounds(it.id); if (!b) continue;
    // outlines and effects reach outside the geometry
    const sw = 'sw' in it ? (it as any).sw || 0 : 0;
    const fx = it.fx.some(e => e.on) ? Math.max(40, Math.max(b.w, b.h) * 0.6) : 0;
    const g = sw + fx + 2;
    ibox.set(it.id, { x: b.x - g, y: b.y - g, w: b.w + 2 * g, h: b.h + 2 * g });
  }
}

// ---------- scheduling ----------
let running = false, lastStep = 0, gain = 1, credit = 0, cool = 0;
let inflight = 0, smoothRun = 0, startedThisFrame = 0, lastWork = 0, decodedSince = 0;
/*
 * Long frames anywhere (the browser reports them) also count: decoding a tile image happens outside our
 * per-frame accounting, and this catches it.
 */
try {
  new PerformanceObserver(list => {
    for (const e of list.getEntries()) if (running && e.duration > 30 && (inflight > 0 || lastWork > 0.5)) { gain = Math.max(0.05, gain * 0.5); cool = Math.max(cool, 3); credit = 0; smoothRun = 0; }
  }).observe({ type: 'long-animation-frame', buffered: false } as any);
} catch { /* not supported: frame intervals alone steer the drawing */ }
/** Re-evaluates which tiles the view needs and starts the drawing loop. */
export function update() {
  if (!active || !host) return;
  if (store.page.id !== pageId) { exitTiles(true); return; }
  if (!tilesWanted()) { exitTiles(); return; }
  levels.forEach(placeLevel);
  placeBackdrop();
  if (live.size) clipLive();
  const L = cur(); if (!L) return;
  // a zoom that has settled gets its own level (the old one stays as a scaled backdrop meanwhile)
  if (Math.abs(store.view.zoom - L.z) > 1e-9 && currentAction() !== 'zoom') { newLevel(); update(); return; }
  if (Math.abs(store.view.zoom - L.z) > 1e-9) { kick(); return; }
  const scr = screenWorld();
  const cx = scr.x + scr.w / 2, cy = scr.y + scr.h / 2;
  const tw = L.T / L.z;
  const i0 = Math.floor((scr.x * L.z - L.dx) / L.T) - 1, i1 = Math.floor(((scr.x + scr.w) * L.z - L.dx) / L.T) + 1;
  const j0 = Math.floor((scr.y * L.z - L.dy) / L.T) - 1, j1 = Math.floor(((scr.y + scr.h) * L.z - L.dy) / L.T) + 1;
  const now = performance.now();
  L.seen = now;
  for (const t of L.tiles.values()) { t.near = false; t.vis = false; }
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const key = i + ',' + j;
    let t = L.tiles.get(key);
    const box = tileBox(L, i, j);
    if (!t) {
      t = makeTile(L, i, j);
      L.tiles.set(key, t);
      t.covered = !!(backdrop && backdropRect && hits(box, backdropRect)) || levels.length > 1 || !!(L.previewRect && hits(box, L.previewRect));
      // nothing else shows here yet: show the background right away (covered tiles stay see-through)
      if (!t.covered) drawBackground(L, t);
    }
    t.vis = hits(box, scr);
    t.near = true; t.seen = now;
    t.d = Math.hypot(box.x + tw / 2 - cx, box.y + tw / 2 - cy);
  }
  // tiles further away stay as still images (cache) until the memory budget needs the room
  enforceBudget();
  kick();
}
function kick() { if (!running) { running = true; lastStep = 0; requestAnimationFrame(step); } }
/** What to do next: the most important tile not yet at its target detail. */
function nextTasks(L: Level): Tile[] {
  const arr = [...L.tiles.values()].filter(t => t.near && (t.stage < 2 || t.ver !== ver || t.loading === 2)); // (a decoded image waiting is drawn even if the tile looks done)
  const pri = (t: Tile) => {
    const needPlain = t.stage < 1 || t.ver !== ver;
    if (t.vis && t.dirty) return 0;
    if (t.vis && needPlain && !t.covered) return 1;
    if (t.vis && needPlain) return 2;
    if (t.vis) return 3;
    return needPlain ? 4 : 5;
  };
  return arr.sort((a, b) => pri(a) - pri(b) || a.d - b.d);
}
function step() {
  if (!active || !host) { running = false; return; }
  const L = cur(); if (!L) { running = false; return; }
  const now = performance.now();
  const dt = lastStep ? now - lastStep : 16.7;
  lastStep = now;
  if (dt < 500) {
    // a late frame only counts against us if we did something that could have caused it (drew tiles, or an
    // image finished decoding); otherwise it's the rest of the app or the machine, and backing off won't help
    const ours = lastWork > 0.5 || decodedSince > 0;
    if (dt > (interacting() ? TARGET : IDLE_TARGET) && ours) { gain = Math.max(0.05, gain * 0.5); cool = dt > 40 ? 3 : 2; credit = 0; smoothRun = 0; }
    else if (dt < SMOOTH) { smoothRun++; if (smoothRun > 4) gain = Math.min(3, gain * 1.08 + 0.01); }
  }
  if (cool > 0) { cool--; requestAnimationFrame(step); return; }
  startedThisFrame = 0;
  decodedSince = 0;
  // a tile image that never finished decoding (it happens) mustn't keep the loop, and an inflight slot, forever
  for (const t of L.tiles.values()) if (t.loading === 1 && t.loadAt && now - t.loadAt > 5000) { t.loading = 0; t.loadAt = undefined; inflight = Math.max(0, inflight - 1); }
  const zooming = Math.abs(store.view.zoom - L.z) > 1e-9;
  if (zooming && currentAction() !== 'zoom') { update(); requestAnimationFrame(step); return; }
  // a gesture in progress gets a smaller share of the frame, but tiles keep filling in
  // never more than part of a frame, however well things are going (the app needs the rest)
  const busy = interacting();
  const budget = busy ? Math.min(4, Math.max(1.5, 3 * gain)) : Math.min(24, Math.max(6, 12 * gain));
  // credit builds up over frames, so one costly tile waits a few frames and is then drawn alone
  credit = Math.min(credit + budget, Math.max(budget * 2.5, ewma[2] * (L.T * L.T) / (128 * 128) * 1.05));
  const editing = now - lastDirty < 150;
  const tasks = zooming ? [] : nextTasks(L);
  let spent = 0, gpuDrawn = 0;
  const scale = (L.T * L.T) / (128 * 128);
  for (const t of tasks) {
    if (editing && t.dirty) continue; // redraw edited areas once the edit pauses
    // a decoded image waiting: draw it if this frame can afford it
    if (t.img && t.loading === 2) {
      const est = ewma[t.imgStage] * scale;
      if (CPU_RASTER ? spent + est > credit : gpuDrawn >= (busy ? 1 : Math.max(2, Math.round(8 * gain)))) break;
      if (t.dirty && t.imgStage < 2) { t.img = null; t.loading = 0; continue; }
      const t0 = performance.now();
      const size = t.imgStage === 1 ? quickPx(t.px, L.z) : t.px;
      drawBackground(L, t);
      if (CPU_RASTER) {
        // drawn on the CPU right here, so its real cost is measured and paced
        const bmp = rasterize(t.img, size);
        t.blk.ctx.imageSmoothingQuality = 'medium';
        t.blk.ctx.drawImage(bmp, 0, 0, size, size, t.ox, t.oy, t.px, t.px);
      } else {
        // GPU: the tile is drawn straight into a GPU canvas. The browser rasterises it in the GPU process, off the
        // main thread and with the GPU's (much faster) effects, the way it draws the live layers. Pacing then
        // comes from frame times and a cap on tiles per frame.
        t.blk.ctx.imageSmoothingQuality = 'medium';
        t.blk.ctx.drawImage(t.img, t.ox, t.oy, t.px, t.px);
        gpuDrawn++;
      }
      const ms = performance.now() - t0;
      ewma[t.imgStage] = ewma[t.imgStage] * 0.8 + (ms / scale) * 0.2;
      if (t.imgStage === 2) fullDetailSeen = true;
      spent += ms;
      t.stage = t.imgStage; t.loading = 0; t.img = null;
      if (t.dirty && t.stage === 2) finishDirty(t);
      continue;
    }
    if (t.loading) continue;
    // decoding happens between frames: more of them in flight while frames stay smooth, one when they don't
    // idle (nothing on screen is moving, so nothing can stutter): many decodes at once, they run off the main thread
    const maxInflight = !busy ? 10 : gain >= 1 ? Math.min(6, 1 + Math.floor(smoothRun / 6)) : 1;
    if (inflight >= maxInflight || startedThisFrame >= (!busy ? 6 : maxInflight > 2 ? 2 : 1)) continue;
    startedThisFrame++;
    // start building the next image for this tile: plain first, unless full detail fits right away
    const fullFits = ewma[2] * scale <= Math.max(credit - spent, budget) * 0.8;
    // every tile on screen gets its quick pass before any gets full detail (so the whole view is readable
    // fast); when drawing on the main thread, a tile whose full detail is cheap enough skips straight to it
    // a sharp backdrop (the live drawing at about this zoom) isn't replaced by a rougher quick pass
    const crisp = backdrop && Math.abs(Math.log(L.z / backdropZ)) < Math.log(1.5);
    const underPreview = !!(L.preview && L.previewRect && hits(tileBox(L, t.i, t.j), L.previewRect));
    // idle, with full detail measured cheap: no quick pass first (it would be replaced a moment later anyway)
    const idleFull = !busy && fullDetailSeen && ewma[2] * scale < 8;
    const want: 1 | 2 = idleFull || t.dirty || (t.covered && crisp) || (t.covered && sharpUnder === L && levels.length > 1) || underPreview || (t.stage >= 1 && t.ver === ver) || (CPU_RASTER && fullFits) ? 2 : 1;
    const t0 = performance.now();
    load(L, t, want);
    spent += performance.now() - t0;
    if (spent > credit) break;
  }
  credit = Math.max(0, credit - spent);
  lastWork = CPU_RASTER ? spent : gpuDrawn ? 1 : 0;
  // the backdrop and older levels go once the screen is covered by current tiles
  const visT = [...L.tiles.values()].filter(t => t.vis);
  if (!zooming && levels.length > 1 && L.preview) { levels.slice(0, -1).forEach(cacheLevel); levels = [L]; }
  if (!zooming && visT.length && visT.every(t => t.shown && t.stage >= 1)) {
    if (levels.length > 1) { levels.slice(0, -1).forEach(cacheLevel); levels = [L]; L.tiles.forEach(t => { t.covered = false; }); }
    if (backdrop && visT.every(t => t.stage === 2)) endBackdrop();
    if (L.preview && visT.every(t => t.stage === 2)) { L.preview.remove(); L.preview = undefined; L.previewRect = undefined; }
  }
  progressChanged();
  const pending = [...L.tiles.values()].some(t => t.near && (t.stage < 2 || t.ver !== ver || t.loading));
  if (pending || zooming || backdrop || levels.length > 1) requestAnimationFrame(step);
  else { running = false; if (sharpUnder === L) sharpUnder = null; setTimeout(() => { const C = cur(); if (C && !running) maybePrefetch(C); }, 2200); }
}
/** Point thinning for tiles at this zoom: a third of a device pixel, in steps (each step has its own markup cache). */
function decimateFor(z: number): number | undefined {
  const tol = 0.33 / (z * dpr());
  if (tol < 0.25) return undefined; // zoomed in: points are already further apart than that
  return 2 ** Math.floor(Math.log2(tol));
}
/**
 * The tile's area in an object's own coordinates, grown by room for its outline and effects (and those of the
 * groups holding it), so clipping its geometry to it can't change anything the tile shows.
 */
function clipRectFor(it: Item, box: Rect): (Rect & { tol: number }) | null {
  const f = store.find(it.id); if (!f) return null;
  // geometry is cut a bit beyond everything its effects read (a blur must still see the real shape just past
  // the tile's edge)
  const fxReach = (x: Item) => { const act = x.fx.filter(e => e.on); return act.length ? Math.max(8, fxReadReach(act) * 1.25) : 0; };
  let m = 4 + ('sw' in it ? ((it as any).sw || 0) * 2 : 0) + fxReach(it);
  for (const g of f.path) m += fxReach(g);
  const W = store.worldMatrix(it.id);
  const det = W[0] * W[3] - W[1] * W[2]; if (Math.abs(det) < 1e-12) return null;
  const I = [W[3] / det, -W[1] / det, -W[2] / det, W[0] / det, (W[2] * W[5] - W[3] * W[4]) / det, (W[1] * W[4] - W[0] * W[5]) / det];
  const xs: number[] = [], ys: number[] = [];
  for (const [x, y] of [[box.x - m, box.y - m], [box.x + box.w + m, box.y - m], [box.x - m, box.y + box.h + m], [box.x + box.w + m, box.y + box.h + m]]) { xs.push(I[0] * x + I[2] * y + I[4]); ys.push(I[1] * x + I[3] * y + I[5]); }
  // curves crossing the tile edge become segments within a quarter device pixel (in the object's own units)
  const tol = 0.25 / (store.view.zoom * dpr()) / Math.sqrt(Math.abs(det));
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), tol };
}
/*
 * Effects are computed over their whole region by default. Zoomed in, an object's region can be thousands of
 * pixels across, and every tile would compute all of it (a Distort's noise over 30,000 px, for a 64 px tile).
 * Like the live canvas does for the view, each effect's region is clipped to the tile plus the effect's
 * reach, so the pixels in the tile are the same and the work shrinks to the tile. Effects whose result depends
 * on the region's size (tiled images, stitched noise) keep their full region.
 */
function clipFilters(svg: string, box: Rect): string {
  return svg.replace(/<filter id="fx-([^"]+)" filterUnits="userSpaceOnUse" x="([^"]*)" y="([^"]*)" width="([^"]*)" height="([^"]*)"([^>]*)>([\s\S]*?)<\/filter>/g, (m, id, fx, fy, fw, fh, rest, body) => {
    if (/<feImage|<feTile|stitchTiles="stitch"/.test(body)) return m;
    // how far the effects read around a pixel (inner shadows and bevels blur inward), else how far they reach
    const mi = /data-in="([^"]*)"/.exec(rest), mm = /data-m="([^"]*)"/.exec(rest);
    const reach = Math.max(mi ? +mi[1] || 0 : 0, mm ? +mm[1] || 0 : 0);
    const W = store.get(id) ? store.worldMatrix(id) : [1, 0, 0, 1, 0, 0];
    const det = W[0] * W[3] - W[1] * W[2]; if (Math.abs(det) < 1e-12) return m;
    const I = [W[3] / det, -W[1] / det, -W[2] / det, W[0] / det, (W[2] * W[5] - W[3] * W[4]) / det, (W[1] * W[4] - W[0] * W[5]) / det];
    const xs: number[] = [], ys: number[] = [];
    for (const [x, y] of [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]]) { xs.push(I[0] * x + I[2] * y + I[4]); ys.push(I[1] * x + I[3] * y + I[5]); }
    const lx0 = Math.min(...xs) - reach, ly0 = Math.min(...ys) - reach, lx1 = Math.max(...xs) + reach, ly1 = Math.max(...ys) + reach;
    const x0 = Math.max(+fx, lx0), y0 = Math.max(+fy, ly0), x1 = Math.min(+fx + +fw, lx1), y1 = Math.min(+fy + +fh, ly1);
    const r = (n: number) => String(+n.toFixed(4));
    const [nx, ny, nw, nh] = x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : [x0, y0, 0.0001, 0.0001];
    // a last no-op step whose output is only the tile: the filter engine then works backwards and computes every
    // step only where it can reach the tile (zoomed in, the reach alone can be thousands of pixels)
    const tx0 = Math.min(...xs), ty0 = Math.min(...ys), tx1 = Math.max(...xs), ty1 = Math.max(...ys), pad = (tx1 - tx0) * 0.02;
    const crop = `<feOffset dx="0" dy="0" x="${r(tx0 - pad)}" y="${r(ty0 - pad)}" width="${r(tx1 - tx0 + 2 * pad)}" height="${r(ty1 - ty0 + 2 * pad)}"/>`;
    return `<filter id="fx-${id}" filterUnits="userSpaceOnUse" x="${r(nx)}" y="${r(ny)}" width="${r(nw)}" height="${r(nh)}"${rest}>${body}${crop}</filter>`;
  });
}
function load(L: Level, t: Tile, stage: 1 | 2) {
  t.loading = 1; t.imgStage = stage; inflight++; t.loadAt = performance.now();
  itemBoxes();
  const box = tileBox(L, t.i, t.j);
  // the quick pass is drawn at a fraction of the resolution (much cheaper) and scaled up; full detail replaces it
  const px = stage === 1 ? quickPx(t.px, L.z) : t.px;
  // far zoomed in, objects with costly far-reaching effects are drawn from a bitmap of them (see fxbitmap.ts)
  const plan = stage === 2 ? fxPlan(fxItems(), px / box.w, box) : null;
  const svg = clipFilters(tileSVG(store.doc, store.page, box, px, px, { lite: stage === 1, cull: (it: Item) => { const b = ibox.get(it.id); return !b || hits(b, box); }, cacheKey: ctxKey, outline: store.prefs.outlineView, hidden: host!.hidden(), decimate: decimateFor(L.z), clipTo: (it: Item) => clipRectFor(it, box),
    substitute: plan?.sub.size ? (it: Item) => { const e = plan.sub.get(it.id); return e ? fxSubstitute(it, e, box, px / box.w) : null; } : undefined, noFx: plan?.noFx.size ? plan.noFx : undefined }), box);
  const v0 = ver;
  const img = new Image();
  const myLoad = t.loadAt;
  let url = '';
  svgURL(svg).then(u => { url = u; img.src = u; return img.decode(); }).then(() => {
    URL.revokeObjectURL(url);
    if (t.loadAt !== myLoad) return; // given up on (and retried) by the watchdog meanwhile
    inflight--; t.loadAt = undefined;
    if (!active || cur() !== L || !L.tiles.has(t.i + ',' + t.j)) return;
    if (v0 !== ver && !t.dirty) { t.loading = 0; kick(); return; } // content changed meanwhile: start again
    t.img = img; t.loading = 2; t.ver = v0; decodedSince++;
    kick();
  }, () => { URL.revokeObjectURL(url); if (t.loadAt !== myLoad) return; inflight--; t.loadAt = undefined; t.loading = 0; t.stage = 2; t.ver = ver; if (!t.shown) drawBackground(L, t); });
}

// ---------- edits while tiles are showing ----------
// Hidden chunks are taken out of rendering altogether (display: none) while tiled: visibility: hidden still
// runs their filters (noise is drawn whatever the source is), over regions that grow with the zoom. A chunk
// holding objects shown live is rendered (hidden apart from those objects) until they're done.
const liveIn = new Map<Element, number>(), chunkOfLive = new Map<Element, Element>();
function chunkLive(el: Element, d: number) {
  // (by the time it's done, the element may have been replaced and taken out of its chunk)
  const c = d > 0 ? el.closest('svg.chunk') : chunkOfLive.get(el);
  if (d > 0 && c) chunkOfLive.set(el, c); else chunkOfLive.delete(el);
  if (!c) return;
  const n = (liveIn.get(c) || 0) + d;
  if (n > 0) { liveIn.set(c, n); c.classList.add('has-live'); } else { liveIn.delete(c); c.classList.remove('has-live'); }
}
function setLive(el: Element) { const n = live.get(el) || 0; live.set(el, n + 1); if (!n) { (el as SVGElement).style.visibility = 'visible'; chunkLive(el, 1); } }
function unLive(el: Element) {
  const n = (live.get(el) || 0) - 1;
  if (n > 0) { live.set(el, n); return; }
  live.delete(el);
  chunkLive(el, -1);
  const e = el as SVGElement; e.style.removeProperty('visibility');
  if (!e.getAttribute('style')) e.removeAttribute('style');
}
function finishDirty(t: Tile) { t.dirty = false; for (const el of t.live) unLive(el); t.live.clear(); clipLive(); }
/** Clips the live layers to the tiles being redrawn (in each layer's own pixels). */
function clipLive() {
  if (!host) return;
  const L = cur();
  const dirty = L ? [...L.tiles.values()].filter(t => t.dirty) : [];
  const v = store.view, { mx, my } = host.margins();
  for (const c of host.chunks()) {
    const ly = c.lay;
    if (!dirty.length || !ly || backdrop) { if (!backdrop) c.svg.style.clipPath = ''; continue; }
    // world → this layer's pixels, for the view it was laid out for
    const sx = (x: number) => mx + ly.vx + ly.z * x - ly.L, sy = (y: number) => my + ly.vy + ly.z * y - ly.T;
    let d = '';
    for (const t of dirty) { const b = tileBox(L!, t.i, t.j); d += `M${sx(b.x).toFixed(1)} ${sy(b.y).toFixed(1)}H${sx(b.x + b.w).toFixed(1)}V${sy(b.y + b.h).toFixed(1)}H${sx(b.x).toFixed(1)}Z`; }
    c.svg.style.clipPath = `path(nonzero, '${d}')`;
    void v;
  }
}
/**
 * Something changed in these world areas. The tiles there are hidden and the objects touching them are
 * drawn live meanwhile; the tiles are redrawn once the edit pauses. `all` = everything changed.
 */
export function tilesDirty(rects: Rect[], all = false) {
  if (!active || !host) return;
  ver++;
  lastDirty = performance.now();
  const key = renderContextKey(store.doc, store.prefs.outlineView);
  if (key !== ctxKey) { ctxKey = key; all = true; }
  if (backdrop) { exitTiles(); return; } // edits while the first tiles are still coming: just go live
  if (all) { exitTiles(); return; }
  const L = cur(); if (!L) return;
  if (levels.length > 1) { levels.slice(0, -1).forEach(o => o.el.remove()); levels = [L]; }
  // cached tiles (other zoom levels, and away from the view) that the change touches are dropped (redrawn if
  // you come back); the rest stay valid, so panning or zooming back after an edit doesn't redraw everything
  cached = cached.filter(C => {
    for (const [k, t] of [...C.tiles]) { if (rects.some(r => hits(tileBox(C, t.i, t.j), r))) dropTile(C, k, t); else if (t.ver === ver - 1) t.ver = ver; }
    if (!C.tiles.size) { C.el.remove(); return false; }
    return true;
  });
  for (const [k, t] of [...L.tiles]) if (!t.near && rects.some(r => hits(tileBox(L, t.i, t.j), r))) dropTile(L, k, t);
  const units: { el: Element; b: Rect }[] = [];
  for (const c of host.chunks()) for (const el of unitsOf(c.g)) { const b = measure(el); if (b) units.push({ el, b }); }
  // the tiles over the change are hidden; the objects touching them are drawn live, clipped to exactly those
  // tiles (so nothing is drawn twice where they reach into tiles that keep their pixels)
  const dirty = new Set<Tile>([...L.tiles.values()].filter(t => rects.some(r => hits(tileBox(L, t.i, t.j), r))));
  for (const t of dirty) {
    const box = tileBox(L, t.i, t.j);
    for (const u of units) if (hits(u.b, box) && !t.live.has(u.el)) { t.live.add(u.el); setLive(u.el); }
  }
  for (const t of dirty) { t.dirty = true; t.stage = 0; show(t, false); }
  clipLive();
  // the rest keep their pixels (still right), but their content version moves on
  for (const t of L.tiles.values()) if (!dirty.has(t) && t.ver === ver - 1) t.ver = ver;
  boundsVer = -1;
  kick();
}

/**
 * New objects added on top of everything (a brush stroke, a shape just drawn): instead of redrawing every
 * tile they cover from scratch (the whole drawing underneath, effects and all, which took seconds for a big
 * stroke over a detailed costume), they're painted straight onto the tiles' existing pixels. Only plain
 * filled/outlined paths qualify (what the canvas can paint exactly); returns false otherwise.
 */
export function tilesAppend(ids: string[]): boolean {
  if (!active || !host || backdrop || !ids.length) return false;
  const L = cur(); if (!L) return false;
  if (renderContextKey(store.doc, store.prefs.outlineView) !== ctxKey || store.prefs.outlineView) return false;
  const hidden = host.hidden();
  const items: { it: PathItem; M: number[] }[] = [];
  for (const id of ids) {
    const f = store.find(id); if (!f) return false;
    const it = f.item as PathItem;
    if (it.type !== 'path' || it.clip || it.fx.length || (it.blend && it.blend !== 'normal') || !it.visible || hidden?.has(id) || it.wp?.length) return false;
    if (it.fill.t !== 'solid' && it.fill.t !== 'none') return false;
    if (it.stroke.t !== 'none' && (it.stroke.t !== 'solid' || (it.dash && it.dash.length))) return false;
    const layer = store.page.layers.find(l => l.items === f.parent); // directly in a layer (not inside a group)
    if (!layer || !layer.visible || layer.opacity !== 1 || (layer.blend && layer.blend !== 'normal') || layer.fx.length || layer.clip) return false;
    if (adjustAbove(layer)) return false;
    items.push({ it, M: store.worldMatrix(id) });
  }
  return paintItems(L, items);
}
/**
 * Paints these shapes over the tiles (a brush stroke that merged into a shape below everything it touches:
 * the merged shape looks like the old one with the stroke painted on). The caller checks they're plain.
 */
/** An adjustment layer above this one (its effects cover the layer, so nothing can be painted straight onto tiles). */
const adjustAbove = (layer: Layer) => store.page.layers.slice(store.page.layers.indexOf(layer) + 1).some(l => isAdjust(l));
export function tilesPaintOver(items: { it: PathItem; M: number[] }[]): boolean {
  if (!active || !host || backdrop || !items.length) return false;
  const L = cur(); if (!L) return false;
  if (renderContextKey(store.doc, store.prefs.outlineView) !== ctxKey || store.prefs.outlineView) return false;
  if (store.page.layers.some(l => isAdjust(l))) return false;
  return paintItems(L, items);
}
/**
 * Objects now on top of everything that aren't plain shapes (effects, shading, blend modes): each affected tile
 * gets just these objects rendered (transparent around them) and drawn over its existing pixels, instead of
 * the whole drawing underneath being redrawn. `quick` shapes are painted at once meanwhile (so a new stroke
 * never blinks out while its full look is prepared). `blend`: the objects' own blend mode, applied when
 * they're drawn onto the tile (their markup is then rendered without it). Cached levels just lose the tiles
 * the change touches.
 */
export function tilesOverlay(ids: string[], rects: Rect[], quick: { it: PathItem; M: number[] }[] = [], blend = 'normal'): boolean {
  if (!active || !host || backdrop || !ids.length || !rects.length) return false;
  const L = cur(); if (!L) return false;
  if (renderContextKey(store.doc, store.prefs.outlineView) !== ctxKey || store.prefs.outlineView) return false;
  for (const id of ids) {
    const f = store.find(id); if (!f) return false;
    const layer = store.page.layers.find(l => l.items === f.parent);
    if (!layer || !layer.visible || layer.opacity !== 1 || (layer.blend && layer.blend !== 'normal') || layer.fx.length || layer.clip) return false;
    // everything after these objects in their layer must be part of the overlay, and no visible layer above
    // may have content (they're on top of everything)
    const li = store.page.layers.indexOf(layer);
    if (store.page.layers.slice(li + 1).some(l => (l.visible && l.items.length) || isAdjust(l))) return false;
  }
  const want = new Set(ids);
  const top = store.page.layers.filter(l => l.visible && l.items.length).pop();
  if (!top) return false;
  // the objects (with their shading runs) must be the last things drawn
  let k = top.items.length - 1;
  while (k >= 0 && (top.items[k].clip || want.has(top.items[k].id))) { if (!top.items[k].clip) want.delete(top.items[k].id); k--; }
  if (want.size) return false;
  if (quick.length) paintItems(L, quick); else { ver++; lastDirty = performance.now(); if (levels.length > 1) { levels.slice(0, -1).forEach(o => o.el.remove()); levels = [L]; } }
  const target = ver;
  const idSet = new Set(ids);
  for (const C of cached) for (const [key, t] of [...C.tiles]) if (rects.some(r => hits(tileBox(C, t.i, t.j), r))) dropTile(C, key, t);
  cached = cached.filter(C => { if (C.tiles.size) return true; C.el.remove(); return false; });
  itemBoxes();
  const todo: Tile[] = [];
  for (const t of L.tiles.values()) {
    const box = tileBox(L, t.i, t.j);
    if (!rects.some(r => hits(r, box))) { if (t.ver === target - 1) t.ver = target; continue; }
    if (!t.shown || t.dirty || t.stage === 0 || (t.ver !== target && t.ver !== target - 1)) continue;
    t.ver = target; todo.push(t);
  }
  if (todo.length) {
    // one picture of just these objects over all the affected tiles (one render, one decode), cut up into the
    // tiles a few per frame
    const s = L.z * dpr();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const t of todo) { const b = tileBox(L, t.i, t.j); x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y); x1 = Math.max(x1, b.x + b.w); y1 = Math.max(y1, b.y + b.h); }
    const R = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
    const pw = Math.round(R.w * s), ph = Math.round(R.h * s);
    if (pw > 4096 || ph > 4096) { for (const t of todo) t.ver = -1; kick(); return true; } // too big at once: redraw normally
    let svg = tileSVG(store.doc, store.page, R, pw, ph, { lite: false, cull: (it: Item) => idSet.has(it.id), cacheKey: ctxKey, outline: false, hidden: host.hidden(), decimate: decimateFor(L.z), clipTo: (it: Item) => clipRectFor(it, R) });
    if (blend !== 'normal') svg = svg.replace(/mix-blend-mode:\s*[a-z-]+;?/g, '');
    svg = clipFilters(svg, R);
    const img = new Image(), url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    img.src = url;
    const redo = (t: Tile) => { t.ver = -1; kick(); };
    img.decode().then(() => {
      URL.revokeObjectURL(url);
      const pic = flatten(img, pw, ph);
      const queue = todo.slice();
      const drain = () => {
        const t0 = performance.now();
        while (queue.length && performance.now() - t0 < 6) {
          const t = queue.shift()!;
          if (!active || cur() !== L || !L.tiles.has(t.i + ',' + t.j) || !t.shown) continue;
          // something else changed the tile meanwhile: redraw it properly instead
          if (t.ver !== target || t.loading) { redo(t); continue; }
          const b = tileBox(L, t.i, t.j), ctx = t.blk.ctx;
          ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.beginPath(); ctx.rect(t.ox, t.oy, t.px, t.px); ctx.clip();
          ctx.globalCompositeOperation = (blend === 'normal' ? 'source-over' : blend) as GlobalCompositeOperation;
          ctx.drawImage(pic, (b.x - R.x) * s, (b.y - R.y) * s, b.w * s, b.h * s, t.ox, t.oy, t.px, t.px);
          ctx.restore();
        }
        if (queue.length) requestAnimationFrame(drain);
      };
      drain();
    }, () => { URL.revokeObjectURL(url); todo.forEach(redo); });
  }
  boundsVer = -1;
  kick();
  return true;
}
/**
 * An SVG picture drawn once into a canvas: drawing parts of an SVG image straight onto several tiles makes the
 * browser render the whole picture again for every part.
 */
function flatten(img: HTMLImageElement, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  c.getContext('2d')!.drawImage(img, 0, 0, w, h);
  return c;
}
function paintItems(L: Level, items: { it: PathItem; M: number[] }[]): boolean {
  ver++;
  lastDirty = performance.now();
  if (levels.length > 1) { levels.slice(0, -1).forEach(o => o.el.remove()); levels = [L]; }
  const d = dpr();
  const boxes = items.map(({ it, M }) => { const b = subBounds(drawSub(it), M as any); const pad = (it.stroke.t !== 'none' ? it.sw * Math.hypot(M[0], M[1]) : 0) + 2 / (L.z * d); return b ? { x: b.x - pad, y: b.y - pad, w: b.w + pad * 2, h: b.h + pad * 2 } : null; });
  const paths = items.map(({ it }) => new Path2D(subToD(drawSub(it))));
  // painted into the tiles on screen and the cached ones (other zoom levels, away from the view) alike
  for (const Lv of [L, ...cached]) {
    const s = Lv.z * d;
    for (const t of Lv.tiles.values()) {
      const box = tileBox(Lv, t.i, t.j);
      const touched = boxes.some(b => b && hits(b, box));
      if (!touched) { if (t.ver === ver - 1) t.ver = ver; continue; }
      // not drawn yet (or still loading an older version): it will be drawn from the drawing as it is now
      if (!t.shown || t.dirty || t.stage === 0 || t.ver !== ver - 1) continue;
      const ctx = t.blk.ctx;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.beginPath(); ctx.rect(t.ox, t.oy, t.px, t.px); ctx.clip();
      items.forEach(({ it, M }, n) => {
        const b = boxes[n]; if (!b || !hits(b, box)) return;
        ctx.setTransform(s, 0, 0, s, t.ox - box.x * s, t.oy - box.y * s);
        ctx.transform(M[0], M[1], M[2], M[3], M[4], M[5]);
        ctx.globalAlpha = it.opacity ?? 1;
        if (it.fill.t === 'solid') { ctx.fillStyle = it.fill.c; ctx.fill(paths[n], it.rule || 'nonzero'); }
        if (it.stroke.t === 'solid' && it.sw > 0) { ctx.strokeStyle = it.stroke.c; ctx.lineWidth = it.sw; ctx.lineCap = it.cap; ctx.lineJoin = it.join; ctx.stroke(paths[n]); }
      });
      ctx.restore();
      t.ver = ver;
    }
  }
  boundsVer = -1;
  kick();
  return true;
}

/**
 * The page as the tiles currently show it, scaled to w×h (for its thumbnail), or null when the tiles don't
 * cover the whole page at full detail and up to date. Only for pages with a background colour (the tiles have
 * the transparency checkerboard baked in, thumbnails show transparency as it is).
 */
export function tilesSnapshot(pageId: string, w: number, h: number): HTMLCanvasElement | null {
  const L = cur();
  if (!active || backdrop || !L || pageId !== pageId_() || !store.page.bg) return null;
  const pg = store.page, R = { x: 0, y: 0, w: pg.w, h: pg.h };
  const need: Tile[] = [];
  const i0 = Math.floor((R.x * L.z - L.dx) / L.T), i1 = Math.floor(((R.x + R.w) * L.z - L.dx - 1e-6) / L.T);
  const j0 = Math.floor((R.y * L.z - L.dy) / L.T), j1 = Math.floor(((R.y + R.h) * L.z - L.dy - 1e-6) / L.T);
  if ((i1 - i0 + 1) * (j1 - j0 + 1) > 400) return null;
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    const t = L.tiles.get(i + ',' + j);
    if (!t || !t.shown || t.stage !== 2 || t.dirty || t.ver !== ver || t.loading) return null;
    need.push(t);
  }
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d')!; ctx.imageSmoothingQuality = 'high';
  const kx = w / R.w, ky = h / R.h;
  for (const t of need) { const b = tileBox(L, t.i, t.j); ctx.drawImage(t.blk.cv, t.ox, t.oy, t.px, t.px, (b.x - R.x) * kx, (b.y - R.y) * ky, b.w * kx, b.h * ky); }
  return c;
}
const pageId_ = () => pageId;
(window as any).tpSnapWhy = () => { const L = cur(); if (!L) return 'no level'; const pg = store.page; const i0 = Math.floor((0 - L.dx) / L.T), i1 = Math.floor((pg.w * L.z - L.dx - 1e-6) / L.T), j0 = Math.floor((0 - L.dy) / L.T), j1 = Math.floor((pg.h * L.z - L.dy - 1e-6) / L.T); const bad: string[] = []; for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const t = L.tiles.get(i + ',' + j); if (!t) bad.push(i + ',' + j + ':none'); else if (!t.shown || t.stage !== 2 || t.dirty || t.ver !== ver || t.loading) bad.push(i + ',' + j + `:s${t.stage} v${t.ver}/${ver} sh${t.shown} d${t.dirty} l${t.loading}`); } return { active, backdrop, same: pageId === pg.id, bg: pg.bg, n: (i1 - i0 + 1) * (j1 - j0 + 1), bad: bad.slice(0, 6), nbad: bad.length }; };
// ---------- progress (shown in the status bar) ----------
let lastProgress = 0;
export function tileProgress(): { done: number; total: number; quick?: number } | null {
  const L = cur(); if (!active || !L) return null;
  const vis = [...L.tiles.values()].filter(t => t.vis);
  return { done: vis.filter(t => t.stage === 2 && t.shown).length, total: vis.length, quick: vis.filter(t => (t.stage >= 1 && t.shown) || (L.previewRect && hits(tileBox(L, t.i, t.j), L.previewRect))).length } as { done: number; total: number; quick?: number };
}
let lastProgressKey = '';
function progressChanged() {
  // only when the numbers actually change (every listener, like the status bar, does work on each one)
  const now = performance.now(); if (now - lastProgress < 250) return;
  const pr = tileProgress(); const k = pr ? `${pr.done}/${pr.total}/${pr.quick}` : '';
  if (k === lastProgressKey) return;
  lastProgress = now; lastProgressKey = k; store.emit('tiles');
}
(window as any).tpTiles = () => { const L = cur(); return { levelZ: levels.map(l => +l.z.toFixed(3)), cachedZ: cached.map(c => +c.z.toFixed(3) + ':' + c.tiles.size), sharpUnder: !!sharpUnder, active, backdrop, levels: levels.length, cachedLevels: cached.length, cachedTiles: cached.reduce((a, c) => a + c.tiles.size, 0), T: tileT, tiles: L ? L.tiles.size : 0, blocks: L ? L.blocks.size : 0, progress: tileProgress(), ewma, gain: +gain.toFixed(2), live: live.size }; };
(window as any).tpTileSVG = (lite: boolean, k = 0, px = 64) => { const L = cur(); if (!L) return ''; itemBoxes(); const t = [...L.tiles.values()].sort((a, b) => a.d - b.d)[k]; const box = tileBox(L, t.i, t.j); const pxr = px * (t.px / px); const plan = lite ? null : fxPlan(fxItems(), pxr / box.w, box); return clipFilters(tileSVG(store.doc, store.page, box, px, px, { lite, cull: (it: Item) => { const b = ibox.get(it.id); return !b || hits(b, box); }, cacheKey: ctxKey, outline: store.prefs.outlineView, hidden: host!.hidden(), clipTo: (it: Item) => clipRectFor(it, box), substitute: plan?.sub.size ? (it: Item) => { const e = plan.sub.get(it.id); return e ? fxSubstitute(it, e, box, pxr / box.w) : null; } : undefined, noFx: plan?.noFx.size ? plan.noFx : undefined }), box); };
(window as any).tpTilesStuck = () => { const L = cur(); if (!L) return null; const v = [...L.tiles.values()].filter(t => t.vis && !(t.stage === 2 && t.shown)); return { n: v.length, running, inflight, gain, cool, credit, ver, sample: v.slice(0, 6).map(t => ({ i: t.i, j: t.j, stage: t.stage, loading: t.loading, ver: t.ver, shown: t.shown, dirty: t.dirty, covered: t.covered, near: t.near, img: !!t.img })) }; };
(window as any).tpTilesPending = () => { const L = cur(); if (!L) return null; const pend = [...L.tiles.values()].filter(t => t.near && (t.stage < 2 || t.ver !== ver || t.loading)); return { running, ver, n: pend.length, levels: levels.length, backdrop, sample: pend.slice(0, 5).map(t => ({ i: t.i, j: t.j, stage: t.stage, ver: t.ver, loading: t.loading, vis: t.vis, dirty: t.dirty, covered: t.covered, shown: t.shown })) }; };
