import { Doc, Item, Layer, Page, Paint, newDoc, solid, NONE, GroupItem, Mat, IDENTITY, PathItem } from './model';
import { fastJSON, setJsonEpoch , itemJSON , forgetItemSums, forgetSig } from './fastjson';
import { Rect, mul, unionRect, rectCorners, ptsBounds, Pt } from './geom';

type Listener = (what: string) => void;

export interface ToolOpts {
  /** Line / Pen dashes */ lineDash?: 'solid' | 'dash' | 'dot'; /** Pen: clicks make a smooth curve */ penCurve?: boolean; /** Polygon tool's shape: polygon, arrow, speech bubble or heart */ polyKind?: 'polygon' | 'arrow' | 'bubble' | 'heart'; brushSize: number; brushSmoothing: number; brushTaper: number; brushPressure: boolean; brushMerge: boolean;
  brushInside: boolean; symmetry: 'off' | 'x' | 'y' | 'xy' | 'radial'; symmetryN: number;
  eraserSize: number; eraserMode: 'shapes' | 'all';
  shadeSize: number; shadeAmount: number; shadeMode: 'shadow' | 'light' | 'auto'; shadeBlend: 'normal' | 'multiply' | 'screen' | 'overlay' | 'soft-light'; shadeSoft: number;
  shadeAcross: boolean; shadeUnified: boolean; shadeStyle: 'solid' | 'hatch' | 'crosshatch' | 'dots' | 'stipple';
  blendSteps: number;
  smoothSize: number; smoothStrength: number; lassoSelect: boolean; brushNib: 'round' | 'flat'; nibAngle: number; nibThin: number;
  brushTip: string; tipSpacing: number; tipFollow: boolean; tipScatter: number; tipSizeJitter: number; tipAngleJitter: number; tipTint: boolean;
  sizeOnScreen: boolean; stabilizer: number; brushSimulate: boolean; pencilWidth: number; pencilSmoothing: number;
  spraySize: number; sprayDensity: number; sprayDot: number; sprayVar: number; sprayClip: boolean; sprayShade: boolean;
  rectRadius: number; polySides: number; starPoints: number; starInner: number;
  lineArrowEnd: boolean; lineArrowStart: boolean; lineConnect: boolean;
  fillMode: 'fill' | 'stroke'; fillRegion: boolean;
  /** line-art fill: close gaps up to this many screen pixels */ fillGap: number;
  lassoClip: boolean; spotSoft: number; spotBlend: string; perspSnap: boolean; perspShapes: boolean; perspAssist: boolean;
  /** eyedropper picks the rendered colour (effects included) instead of the object's paint */ eyedropVisible: boolean;
  gradientType: 'linear' | 'radial';
  textSize: number; textFont: string;
  penSmooth: boolean;
  scaleStrokes: boolean;
}

export interface Prefs {
  snapGrid: boolean; snapObjects: boolean; snapPixel: boolean; gridSize: number; showGrid: boolean;
  outlineView: boolean; dimOutside: boolean; theme: 'dark' | 'light'; accent: 'red' | 'purple' | 'blue' | 'green';
  keys: Record<string, string[]>;
  pagesCollapsed: boolean; dockCollapsed: boolean;
  returnToSelect: boolean; /** Scratch/TurboWarp-style controls (proportional corner scaling, 45° Shift snapping, double-click deletes points) */ traditional: boolean; navigator: boolean; pixelGrid: boolean; springTools: boolean; /** hold the left button still for the tool wheel */ radialHold: boolean; /** the right button opens the project wheel (else the classic menu) */ radialRight: boolean; radialDelay: number; keymap: string; tilePreview: boolean; dockWidth: number; pagesWidth: number; uiScale: number; rulers: boolean; /** bleed / trim / safe lines on print-set-up pages */ printGuides: boolean; guidesLocked: boolean; onion: boolean; onionNext: boolean;
  /** What the plain scroll wheel does on the canvas (default: zoom). */
  wheel?: 'zoom' | 'pan';
  /** 'quality' (default, unoptimized) or 'optimized': quality turns off optimisations that change what you see (GPU-scaled previews, simplified thumbnails). */
  perfMode?: 'dynamic' | 'optimized' | 'quality';
  /** the user picked a performance mode themselves (otherwise the default, Dynamic, applies) */
  perfModeChosen?: boolean;
  /** the one-time "turn on optimized mode?" offer has been shown */
  perfPrompted?: boolean;
}

const LS_PREFS = 'turbopaint.prefs.v1';
const LS_OPTS = 'turbopaint.toolopts.v1';
const loadJSON = <T>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? { ...d, ...JSON.parse(v) } : d; } catch { return d; } };

export const DEFAULT_OPTS: ToolOpts = {
  brushSize: 10, brushSmoothing: 0.5, brushTaper: 0, brushPressure: true, brushMerge: true, brushInside: false,
  symmetry: 'off', symmetryN: 6,
  eraserSize: 20, eraserMode: 'shapes',
  shadeSize: 28, shadeAmount: 0.35, shadeMode: 'shadow', shadeBlend: 'normal', shadeSoft: 0,
  shadeAcross: false, shadeUnified: false, shadeStyle: 'solid',
  blendSteps: 6,
  smoothSize: 30, smoothStrength: 0.5, lassoSelect: false, brushNib: 'round', nibAngle: 40, nibThin: 0.15,
  brushTip: 'round', tipSpacing: 0.25, tipFollow: true, tipScatter: 0, tipSizeJitter: 0, tipAngleJitter: 0, tipTint: false,
  sizeOnScreen: false, stabilizer: 0, brushSimulate: true, pencilWidth: 2, pencilSmoothing: 0.35,
  spraySize: 40, sprayDensity: 6, sprayDot: 3, sprayVar: 0.6, sprayClip: true, sprayShade: true,
  rectRadius: 0, polySides: 6, starPoints: 5, starInner: 0.5,
  lineArrowEnd: false, lineArrowStart: false, lineConnect: true,
  fillMode: 'fill', fillRegion: false, fillGap: 3, lassoClip: true, spotSoft: 0.6, spotBlend: 'normal', perspSnap: true, perspShapes: true, perspAssist: false, eyedropVisible: true, gradientType: 'linear',
  textSize: 36, textFont: 'Sans Serif', penSmooth: true, scaleStrokes: false,
};

class Store {
  doc: Doc = newDoc();
  pageIdx = 0;
  activeLayer = '';
  selection: string[] = [];
  scope: string | null = null; // id of the group being edited in isolation
  tool = 'select';
  prevTool = '';
  view = { zoom: 1, x: 0, y: 0 };
  fill: Paint = solid('#9966ffff');
  stroke: Paint = solid('#000000ff');
  strokeWidth = 4;
  // fill mode always starts on Fill so a forgotten 'Outline' setting can't make the tool seem broken
  opts: ToolOpts = { ...loadJSON(LS_OPTS, DEFAULT_OPTS), fillMode: 'fill' };
  prefs: Prefs = loadJSON(LS_PREFS, {
    snapGrid: false, snapObjects: true, snapPixel: false, gridSize: 20, showGrid: false,
    outlineView: false, dimOutside: true, theme: 'dark', accent: 'red', keys: {}, pagesCollapsed: false, dockCollapsed: false, returnToSelect: true, traditional: true, navigator: true, pixelGrid: true, springTools: true, radialHold: true, radialRight: true, radialDelay: 380, keymap: 'default', tilePreview: true, dockWidth: 0, pagesWidth: 0, uiScale: 1, rulers: true, printGuides: true, guidesLocked: false, onion: false, onionNext: true, wheel: 'zoom', perfMode: 'dynamic',
  } as Prefs);
  recentColors: string[] = [];
  clipboard: Item[] = [];
  lastDup: Mat | null = null;
  dirty = false;
  private ls = new Set<Listener>();

  on(fn: Listener) { this.ls.add(fn); return () => this.ls.delete(fn); }
  /**
   * Bumped whenever the drawing's data may have changed (any 'doc' event, except switching costume, which
   * changes nothing). Caches keyed on objects can trust what they computed while it stays the same.
   */
  dataEpoch = 0;
  /** Set around a commit: this object's change looks like these shapes painted over it (see tilesPaintOver). */
  tilePaint: { key: string; gone?: string[]; /** render the object over the tiles (items: painted at once meanwhile) */ overlay?: boolean; items: { it: import('./model').PathItem; M: number[] }[] } | null = null;
  private quietSwitch = false;
  emit(what: string) {
    if (what === 'doc' && !this.quietSwitch) {
      // a hinted live update (a slider, the colour picker, a nudge…) changed only those objects: forget what was
      // memoised about them instead of starting a new drawing version (which makes everything be checksummed,
      // keyed and measured again, the whole costume, on every frame of the edit)
      // (a commit's snapshot has just started a new version, and nothing can have changed since: keep it, so
      // everything worked out for the snapshot is reused by the renderer)
      if (this.commitEmit && this.snapEpoch === this.dataEpoch) { /* keep the snapshot's version */ }
      else if (!(this.liveHint && this.liveHint.length && this.forgetObjects(this.liveHint))) this.dataEpoch++;
    }
    this.ls.forEach(f => f(what));
  }
  /** Hooks for the render cache (set by the canvas), so this module needn't import it. */
  forgetRender: (it: Item) => void = () => {};
  private forgetObjects(ids: string[]): boolean {
    const pg = this.page;
    if (pg.pattern || pg.symbol || pg.brush) return false; // library pages feed everything that uses them
    const done = new Set<Item>();
    const forget = (it: Item) => { if (done.has(it)) return; done.add(it); forgetItemSums(it as any); this.forgetRender(it); this.boundsMemo.delete(it.id); if (it.type === 'group') it.children.forEach(forget); };
    for (const id of ids) {
      const f = this.find(id); if (!f) return false;
      if (!pg.layers.includes(f.layer)) return false;
      forget(f.item);
      // groups holding it changed too (their keys include it, their bounds may move)
      for (const g of f.path) { this.forgetRender(g); forgetSig(g); this.boundsMemo.delete(g.id); }
    }
    return true;
  }
  /** Redraws without anything in the drawing having changed (e.g. a cached bitmap got sharper): caches stay valid. */
  refresh() { this.quietSwitch = true; try { this.emit('doc'); } finally { this.quietSwitch = false; } }
  savePrefs() { try { localStorage.setItem(LS_PREFS, JSON.stringify(this.prefs)); localStorage.setItem(LS_OPTS, JSON.stringify(this.opts)); } catch { /* ignore */ } }

  get page(): Page { return this.doc.pages[this.pageIdx] || this.doc.pages[0]; }
  get layer(): Layer {
    const p = this.page;
    return p.layers.find(l => l.id === this.activeLayer) || p.layers[p.layers.length - 1];
  }

  // ---------- lookup ----------
  find(id: string): { item: Item; parent: Item[]; index: number; layer: Layer; path: GroupItem[] } | null {
    // fast path: an index of where every item was last seen, re-checked level by level before use
    const e = this.idx.get(id);
    if (e && this.valid(e, id)) return { item: e.parent[e.index], parent: e.parent, index: e.index, layer: e.layer, path: e.path };
    this.reindex();
    const f = this.idx.get(id);
    return f ? { item: f.parent[f.index], parent: f.parent, index: f.index, layer: f.layer, path: f.path } : null;
  }
  private idx = new Map<string, IdxEntry>();
  private idxPage: Page | null = null;
  private valid(e: IdxEntry, id: string): boolean {
    if (this.idxPage !== this.page || e.parent[e.index]?.id !== id) return false;
    const li = this.page.layers.indexOf(e.layer); if (li < 0) return false;
    let items: Item[] = e.layer.items;
    for (let k = 0; k < e.path.length; k++) { if (items[e.pathIdx[k]] !== e.path[k]) return false; items = e.path[k].children; }
    return items === e.parent;
  }
  private reindex() {
    this.idx.clear(); this.idxPage = this.page;
    const walk = (layer: Layer, items: Item[], path: GroupItem[], pathIdx: number[]) => items.forEach((it, i) => {
      this.idx.set(it.id, { parent: items, index: i, layer, path, pathIdx });
      if (it.type === 'group') walk(layer, it.children, [...path, it], [...pathIdx, i]);
    });
    for (const layer of this.page.layers) walk(layer, layer.items, [], []);
  }
  get(id: string): Item | null { return this.find(id)?.item || null; }
  findLayer(id: string) { return this.page.layers.find(l => l.id === id) || null; }
  /** Matrix from an item's parent coordinate space to the page. */
  parentMatrix(id: string): Mat {
    const f = this.find(id); if (!f) return [...IDENTITY] as Mat;
    return f.path.reduce<Mat>((m, g) => mul(m, g.m), [...IDENTITY] as Mat);
  }
  worldMatrix(id: string): Mat { const it = this.get(id); return it ? mul(this.parentMatrix(id), it.m) : [...IDENTITY] as Mat; }
  selected(): Item[] { return this.selection.map(id => this.get(id)).filter(Boolean) as Item[]; }
  selectedPaths(): PathItem[] { return this.selected().filter(i => i.type === 'path') as PathItem[]; }
  /** Container items currently in scope (top-level layer items or an isolated group). */
  scopeContainer(): Item[] {
    if (this.scope) { const g = this.get(this.scope); if (g && g.type === 'group') return g.children; this.scope = null; }
    return this.layer.items;
  }

  /** World bounds of an item, measured from the rendered DOM. */
  /** Set by the canvas: makes sure an object is drawn before its DOM bounds are read. */
  beforeMeasure?: (id: string) => void;
  /*
   * Measured bounds, reused while the drawing (data version) and the measured element are unchanged.
   * getBBox forces style and layout and walks the whole subtree; the selection overlay asks for every
   * selected object's bounds on every frame of a drag (hundreds of calls with many loose objects selected).
   */
  private boundsMemo = new Map<string, { ep: number; el: Element; r: Rect | null }>();
  bounds(id: string): Rect | null {
    const el = document.getElementById('el-' + id) as unknown as SVGGraphicsElement | null;
    const hit = this.boundsMemo.get(id);
    if (hit && el && hit.el === el && hit.ep === this.dataEpoch) return hit.r && { ...hit.r };
    this.beforeMeasure?.(id);
    if (!el || !el.getBBox) return null;
    let b: DOMRect;
    try { b = el.getBBox(); } catch { return null; }
    let r: Rect | null = null;
    if (b.width || b.height || el.tagName !== 'g') r = ptsBounds(rectCorners({ x: b.x, y: b.y, w: b.width, h: b.height }, this.worldMatrix(id)));
    if (this.boundsMemo.size > 20000) this.boundsMemo.clear();
    this.boundsMemo.set(id, { ep: this.dataEpoch, el, r });
    return r && { ...r };
  }
  localBox(id: string): Rect | null {
    const el = document.getElementById('el-' + id) as unknown as SVGGraphicsElement | null;
    if (!el || !el.getBBox) return null;
    this.beforeMeasure?.(id);
    try { const b = el.getBBox(); return { x: b.x, y: b.y, w: b.width, h: b.height }; } catch { return null; }
  }
  selectionBounds(ids = this.selection): Rect | null {
    let r: Rect | null = null;
    for (const id of ids) r = unionRect(r, this.bounds(id));
    return r;
  }
  allItemsFlat(): { item: Item; layer: Layer }[] {
    const out: { item: Item; layer: Layer }[] = [];
    for (const layer of this.page.layers) layer.items.forEach(item => out.push({ item, layer }));
    return out;
  }

  // ---------- selection ----------
  select(ids: string[], add = false) {
    const s = add ? [...new Set([...this.selection, ...ids])] : ids;
    this.selection = s;
    const first = s[0] && this.find(s[0]);
    if (first) this.activeLayer = first.layer.id;
    this.emit('selection');
  }
  toggle(id: string) {
    this.selection = this.selection.includes(id) ? this.selection.filter(x => x !== id) : [...this.selection, id];
    this.emit('selection');
  }
  deselect() { if (this.selection.length) { this.selection = []; this.emit('selection'); } }

  setTool(t: string) {
    if (t === this.tool) return;
    this.prevTool = this.tool;
    this.tool = t;
    this.emit('tool');
  }
  setView(v: Partial<Store['view']>) { Object.assign(this.view, v); this.emit('view'); }
  screenToWorld(p: Pt): Pt { return { x: (p.x - this.view.x) / this.view.zoom, y: (p.y - this.view.y) / this.view.zoom }; }
  worldToScreen(p: Pt): Pt { return { x: p.x * this.view.zoom + this.view.x, y: p.y * this.view.zoom + this.view.y }; }

  // ---------- history ----------
  private undoStack: { label: string; snap: Snap; sel: string[]; page: number }[] = [];
  private redoStack: { label: string; snap: Snap; sel: string[]; page: number }[] = [];
  private current: Snap = EMPTY_SNAP;
  private assetsKey = '';
  get historyLabels() { return { undo: this.undoStack.map(h => h.label), redo: this.redoStack.map(h => h.label) }; }

  /**
   * History snapshots are split per object. Pieces equal to the previous snapshot reuse the very same
   * string, so each undo step only costs memory for what changed (instead of a full copy of the document).
   */
  /** The version a commit's snapshot started (its change event then needn't start another). */
  private snapEpoch = -1;
  /** Set while a commit fires its own change event (right after its snapshot). */
  private commitEmit = false;
  private snap(): Snap {
    // a snapshot must see in-place edits made since the last change event: start a new data version first
    this.dataEpoch++;
    this.snapEpoch = this.dataEpoch;
    const prev = this.current;
    const pool = new Map<string, string>();
    for (const pg of prev.pages) for (const l of pg.layers) for (const it of l.items) pool.set(it, it);
    const share = (x: string) => pool.get(x) ?? x;
    const { assets, pages, ...rest } = this.doc;
    void assets;
    const head = JSON.stringify(rest);
    return {
      head: head === prev.head ? prev.head : head,
      pages: pages.map((pg, pi) => {
        const { layers, ...ph } = pg;
        const phs = JSON.stringify(ph), pp = prev.pages[pi];
        return {
          head: pp && pp.head === phs ? pp.head : phs,
          layers: layers.map((l, li) => {
            const { items, ...lh } = l;
            const lhs = JSON.stringify(lh), pl = pp?.layers[li];
            return { head: pl && pl.head === lhs ? pl.head : lhs, items: items.map(it => share(itemJSON(it))) };
          }),
        };
      }),
    };
  }
  resetHistory() { this.undoStack = []; this.redoStack = []; this.current = EMPTY_SNAP; this.current = this.snap(); this.emit('history'); }
  /** Call after mutating the document to record an undo step. */
  /** Called before anything is recorded (a tool's temporary preview puts the drawing back first). */
  beforeCommit: (() => void) | null = null;
  /** Run on every commit before it's recorded (e.g. connector lines following the shapes they're attached to). */
  commitHooks: (() => void)[] = [];
  commit(label: string) {
    this.beforeCommit?.();
    for (const f of this.commitHooks) f();
    const s = this.snap();
    const emitDoc = () => { this.commitEmit = true; try { this.emit('doc'); } finally { this.commitEmit = false; } };
    if (snapEq(s, this.current)) { emitDoc(); return; }
    this.undoStack.push({ label, snap: this.current, sel: [...this.selection], page: this.pageIdx });
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.current = s;
    this.dirty = true;
    emitDoc();
    this.emit('history');
  }
  /** Emits a re-render without recording history (used while dragging). */
  /** Run on every live update; may return more ids that changed with it (e.g. linked mirrored twins). */
  liveHooks: ((changed: string[] | null) => string[] | void)[] = [];
  live(changed?: string[]) {
    for (const f of this.liveHooks) { const x = f(changed || null); if (x && x.length && changed) changed = [...changed, ...x]; }
    this.liveHint = changed || null; this.liveUnhinted = !changed; try { this.emit('doc'); } finally { this.liveHint = null; this.liveUnhinted = false; } }
  /** During a live update with no hint (the canvas checks the selection plus a rotating slice of the rest). */
  liveUnhinted = false;
  /** Optimizations that change what you see (GPU-scaled previews, simplified/deferred previews) are on. */
  get optimized() { return this.prefs.perfMode === 'optimized'; }
  /** Dynamic mode is the default unless a mode was chosen explicitly. */
  fixPerfMode() { if (!this.prefs.perfModeChosen) this.prefs.perfMode = 'dynamic'; }
  /** effect regions clipped to the view (identical pixels; can be turned off for debugging) */
  optimizedFilters = true;
  /** During a live update: the only objects that changed (lets the canvas skip checking the rest), or null = anything. */
  liveHint: string[] | null = null;
  /** Live update where only the selected objects changed. */
  liveSel() { this.live(this.selection.slice()); }
  private restore(snap: Snap) {
    const assets = this.doc.assets;
    // objects that are identical in both states are kept as-is (so the canvas can reuse their rendering)
    const live = new Map<string, Item>();
    for (const pg of this.doc.pages) for (const l of pg.layers) for (const it of l.items) live.set(itemJSON(it), it);
    const used = new Set<Item>();
    const item = (str: string): Item => { const o = live.get(str); if (o && !used.has(o)) { used.add(o); return o; } return JSON.parse(str); };
    this.doc = {
      ...JSON.parse(snap.head), assets,
      pages: snap.pages.map(pg => ({ ...JSON.parse(pg.head), layers: pg.layers.map(l => ({ ...JSON.parse(l.head), items: l.items.map(item) })) })),
    };
    this.current = snap;
    this.pageIdx = Math.min(this.pageIdx, this.doc.pages.length - 1);
    this.selection = this.selection.filter(id => this.get(id));
    if (this.scope && !this.get(this.scope)) this.scope = null;
  }
  undo() {
    const h = this.undoStack.pop(); if (!h) return;
    this.redoStack.push({ label: h.label, snap: this.current, sel: [...this.selection], page: this.pageIdx });
    this.pageIdx = h.page; this.restore(h.snap); this.selection = h.sel.filter(id => this.get(id));
    this.emit('doc'); this.emit('history'); this.emit('selection');
  }
  redo() {
    const h = this.redoStack.pop(); if (!h) return;
    this.undoStack.push({ label: h.label, snap: this.current, sel: [...this.selection], page: this.pageIdx });
    this.pageIdx = h.page; this.restore(h.snap); this.selection = h.sel.filter(id => this.get(id));
    this.emit('doc'); this.emit('history'); this.emit('selection');
  }
  /** Undo steps recorded since `fromLen` become one (an action run is undone in one go). */
  collapseHistory(fromLen: number, label: string) {
    if (this.undoStack.length <= fromLen) return;
    const first = this.undoStack[fromLen];
    this.undoStack.splice(fromLen);
    this.undoStack.push({ ...first, label });
    this.emit('history');
  }
  get undoCount() { return this.undoStack.length; }
  jumpHistory(undoCount: number) { for (let i = 0; i < undoCount; i++) this.undo(); }
  jumpRedo(n: number) { for (let i = 0; i < n; i++) this.redo(); }
  /** Discards uncommitted live edits (e.g. on Escape mid-drag). */
  revert() { this.restore(this.current); this.emit('doc'); this.emit('selection'); }

  loadDoc(d: Doc) {
    this.doc = d; this.pageIdx = 0; this.selection = []; this.scope = null;
    this.activeLayer = this.page.layers[this.page.layers.length - 1]?.id || '';
    this.resetHistory(); this.dirty = false;
    this.emit('doc'); this.emit('selection'); this.emit('pages'); this.emit('assets');
  }
  setPage(i: number) {
    this.pageIdx = Math.max(0, Math.min(i, this.doc.pages.length - 1));
    this.selection = []; this.scope = null;
    this.activeLayer = this.page.layers[this.page.layers.length - 1]?.id || '';
    this.quietSwitch = true;
    try { this.emit('doc'); } finally { this.quietSwitch = false; }
    this.emit('selection'); this.emit('pages'); this.emit('fit');
  }
  assetsChanged() { const k = Object.keys(this.doc.assets).join(); if (k !== this.assetsKey) { this.assetsKey = k; this.emit('assets'); } }

  /** Insert an item into the active container, above the topmost selected item when possible. */
  insert(it: Item, container = this.scopeContainer()) {
    container.push(it);
    return it;
  }
  remove(id: string) {
    const f = this.find(id); if (!f) return;
    f.parent.splice(f.index, 1);
  }
  defaultFill(): Paint { return JSON.parse(JSON.stringify(this.fill)); }
  defaultStroke(): Paint { return this.strokeWidth > 0 ? JSON.parse(JSON.stringify(this.stroke)) : NONE; }
  pushRecent(c: string) {
    this.recentColors = [c, ...this.recentColors.filter(x => x !== c)].slice(0, 12);
  }
}

interface Snap { head: string; pages: { head: string; layers: { head: string; items: string[] }[] }[] }
const EMPTY_SNAP: Snap = { head: '', pages: [] };
function snapEq(a: Snap, b: Snap): boolean {
  if (a.head !== b.head || a.pages.length !== b.pages.length) return false;
  for (let i = 0; i < a.pages.length; i++) {
    const p = a.pages[i], q = b.pages[i];
    if (p.head !== q.head || p.layers.length !== q.layers.length) return false;
    for (let j = 0; j < p.layers.length; j++) {
      const l = p.layers[j], m = q.layers[j];
      if (l.head !== m.head || l.items.length !== m.items.length) return false;
      for (let k = 0; k < l.items.length; k++) if (l.items[k] !== m.items[k]) return false;
    }
  }
  return true;
}
interface IdxEntry { parent: Item[]; index: number; layer: Layer; path: GroupItem[]; pathIdx: number[] }
export function findIn(items: Item[], id: string, path: GroupItem[]): { item: Item; parent: Item[]; index: number; path: GroupItem[] } | null {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (it.id === id) return { item: it, parent: items, index: i, path };
    if (it.type === 'group') { const r = findIn(it.children, id, [...path, it]); if (r) return r; }
  }
  return null;
}

export const store = new Store();
setJsonEpoch(() => store.dataEpoch);
store.fixPerfMode();
(window as any).tpStore = store;
