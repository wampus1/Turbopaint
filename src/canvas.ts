import { store } from './store';
import { renderPageBlocks, renderContextKey, RBlock } from './render';
import { withClipRuns, clipBaseId } from './ops';
import { splitForDrag, Split } from './split';
import { whenIdle, settleAfter, cancelSettle } from './idle';
import { patchBlocks, Slot } from './patch';
import { tools, PEvt } from './tools/tool';
import { Pt, clamp } from './geom';
import { Item } from './model';

export const stage = document.createElement('div');
stage.className = 'stage';
stage.innerHTML = `
<svg class="assets-svg" width="0" height="0" aria-hidden="true"><defs id="asset-defs"></defs></svg>
<svg class="art" id="art">
  <defs>
    <pattern id="checker" width="16" height="16" patternUnits="userSpaceOnUse"><rect width="16" height="16" fill="#fff"/><rect width="8" height="8" fill="#e6e6e6"/><rect x="8" y="8" width="8" height="8" fill="#e6e6e6"/></pattern>
  </defs>
  <defs>
    <filter id="onion-prev" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 1  0 0 0 0 0.3  0 0 0 0 0.3  0 0 0 1 0"/></filter>
    <filter id="onion-next" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="0 0 0 0 0.2  0 0 0 0 0.75  0 0 0 0 0.4  0 0 0 1 0"/></filter>
  </defs>
  <defs id="art-defs"></defs>
  <g id="viewport">
    <rect id="artboard-shadow" fill="none"/>
    <rect id="artboard-bg"/>
    <g id="onion" pointer-events="none"></g>
    <g id="content"></g>
    <path id="outside-dim" fill-rule="evenodd" pointer-events="none"/>
    <g id="tile-ghosts" pointer-events="none" opacity="0.55"></g>
    <g id="grid" pointer-events="none"></g>
    <rect id="artboard-border" fill="none" pointer-events="none" vector-effect="non-scaling-stroke"/>
  </g>
</svg>
<svg class="overlay" id="overlay"></svg>
<textarea class="text-editor" id="text-editor" spellcheck="false"></textarea>`;

const $ = <T extends Element>(sel: string) => stage.querySelector(sel) as T;
const art = $<SVGSVGElement>('#art');
const content = $<SVGGElement>('#content');
const artDefs = $<SVGDefsElement>('#art-defs');
const assetDefs = $<SVGDefsElement>('#asset-defs');
const viewport = $<SVGGElement>('#viewport');
const overlay = $<SVGSVGElement>('#overlay');
export const textEditor = $<HTMLTextAreaElement>('#text-editor');

let hidden: Set<string> | undefined;
/** Temporarily hide items from the canvas render (e.g. while editing text). */
export function setHidden(ids: string[] | null) { hidden = ids ? new Set(ids) : undefined; renderDoc(); }

let defSlots: Slot[] = [], bodySlots: Slot[] = [];
let lastFrame = '', lastOnion = '', lastGhosts = '', lastGrid = '';
/** Forces the next render to rebuild the canvas from scratch. */
export function resetCanvasCache() { defSlots = []; bodySlots = []; artDefs.textContent = ''; content.textContent = ''; lastOnion = lastGhosts = lastGrid = lastFrame = ''; }
/*
 * Live-edit isolation: while the same objects are edited live (colour picker, Properties sliders, reshaping…),
 * they are mirrored in their own layer (see split.ts) so each frame repaints only them, not everything
 * around them. It ends on the next normal render (commit/undo…), a view change, a click, or after a pause.
 */
let iso: { key: string; split: Split } | null = null;
export function endIsolation() { if (iso) { const s = iso.split; iso = null; s.restore(); } }
function isolate(ids: string[]) {
  const key = ids.join();
  if (iso && iso.key === key) { if (!iso.split.refresh()) endIsolation(); }
  else { endIsolation(); const sp = splitForDrag(ids); if (sp) iso = { key, split: sp }; }
  if (iso) whenIdle('iso', endIsolation, 500);
}
/** The markup of the isolated objects' blocks, grouped by layer (null if they can't be found). */
function isoParts(blocks: RBlock[], ids: Set<string>, bases: Set<string>): { open: string; html: string }[] | null {
  const out: { open: string; html: string }[] = [];
  // the identifying attribute is always the first one, so this never scans long path data
  const re = /^<[a-z]+ (?:id="el-([^"]+)"|mask="url\(#mk-([^)]+)\)"|data-overlay-of="([^"]+)")/;
  for (const b of blocks) {
    if (!b.kids || !b.open) continue;
    for (const k of b.kids) {
      const m = re.exec(k); if (!m) continue;
      // an object's own block, or the shading group / outline overlay of its shape
      if ((m[1] && ids.has(m[1])) || (m[2] && bases.has(m[2])) || (m[3] && ids.has(m[3]))) out.push({ open: b.open, html: k });
    }
  }
  return out.length ? out : null;
}
export function renderDoc() {
  const p = store.page;
  if (!store.liveHint) endIsolation();
  // hinted live update (e.g. recolouring the selection): only those objects, their shading and the groups holding them can have changed
  let check: Set<string> | null = null;
  if (store.liveHint) {
    check = new Set<string>();
    for (const id of withClipRuns(store.liveHint)) { check.add(id); const f = store.find(id); f?.path.forEach(g => check!.add(g.id)); }
  }
  const { defs, blocks } = renderPageBlocks(store.doc, p, { outline: store.prefs.outlineView, hidden, cache: renderContextKey(store.doc, store.prefs.outlineView), check });
  // only the objects (and defs) whose markup changed are re-parsed; everything else keeps its DOM nodes
  defSlots = patchBlocks(artDefs, defSlots, defs);
  const hintIds = store.liveHint && store.liveHint.length ? withClipRuns(store.liveHint) : null;
  if (hintIds && iso && iso.key === hintIds.join()) {
    // already isolated: redraw just those objects in their own layer; the main layer keeps its (hidden)
    // copies untouched until the edit ends, so it needs no repaint at all
    const bases = new Set<string>(); hintIds.forEach(id => bases.add(clipBaseId(id) || id));
    const parts = isoParts(blocks, new Set(hintIds), bases);
    // only valid if nothing else changed (e.g. a layer's opacity): otherwise patch the page normally
    const sameFrame = blocks.length === bodySlots.length && blocks.every((b, i) => b.kids ? b.open === bodySlots[i].open && b.kids.length === bodySlots[i].kids?.length : b.s === bodySlots[i].s);
    if (parts && sameFrame) { iso.split.setLive(parts); whenIdle('iso', endIsolation, 500); }
    else { endIsolation(); bodySlots = patchBlocks(content, bodySlots, blocks); }
  } else {
    bodySlots = patchBlocks(content, bodySlots, blocks);
    if (hintIds) isolate(hintIds);
  }
  const res = store.doc.res || 1;
  const frame = `${p.w}|${p.h}|${p.bg}|${store.prefs.dimOutside}|${res}`;
  if (frame !== lastFrame) {
    lastFrame = frame;
    // the transparency checkerboard keeps the same look at any project resolution
    const ck = $<SVGPatternElement>('#checker'), c = 16 * res;
    ck.setAttribute('width', String(c)); ck.setAttribute('height', String(c));
    ck.innerHTML = `<rect width="${c}" height="${c}" fill="#fff"/><rect width="${c / 2}" height="${c / 2}" fill="#e6e6e6"/><rect x="${c / 2}" y="${c / 2}" width="${c / 2}" height="${c / 2}" fill="#e6e6e6"/>`;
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
  assetDefs.innerHTML = Object.entries(store.doc.assets).filter(([, url]) => url.startsWith("data:image")).map(([id, url]) => `<image id="asset-${id}" href="${url}" width="100%" height="100%" preserveAspectRatio="none"/>`).join('');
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
function sizeArt() {
  const r = stage.getBoundingClientRect();
  mx = Math.round(r.width * 0.5); my = Math.round(r.height * 0.5);
  Object.assign(art.style, { left: -mx + 'px', top: -my + 'px', width: r.width + 2 * mx + 'px', height: r.height + 2 * my + 'px', transformOrigin: `${mx}px ${my}px` });
  commitView();
}
export function commitView() {
  cancelSettle('view');
  const v = store.view;
  committed = { ...v };
  art.style.transform = '';
  viewport.setAttribute('transform', `translate(${v.x + mx} ${v.y + my}) scale(${v.zoom})`);
}
function applyView() {
  endIsolation();
  const v = store.view, c = committed;
  if (!c) commitView();
  else {
    const k = v.zoom / c.zoom;
    // keep the GPU-scaled picture from getting too blurry or too far off before repainting
    if (k > 4 || k < 0.25) commitView();
    else {
      art.style.transform = `translate(${v.x - k * c.x}px, ${v.y - k * c.y}px) scale(${k})`;
      const settle = () => { if (pressed?.pan) { settleAfter('view', settle); return; } commitView(); };
      settleAfter('view', settle, 160);
    }
  }
  requestOverlay();
}

// ---------- overlay ----------
let overlayQueued = false;
export const overlayExtras: (() => string)[] = [];
export function requestOverlay() {
  if (overlayQueued) return;
  overlayQueued = true;
  requestAnimationFrame(() => {
    overlayQueued = false;
    const t = tools[activeToolId()];
    overlay.innerHTML = (t?.overlay?.() || '') + overlayExtras.map(f => f()).join('');
  });
}
export function activeToolId() { return spaceDown && !textEditing() ? 'hand' : store.tool; }
const textEditing = () => document.activeElement === textEditor;

// ---------- view helpers ----------
export function fit(pad = 40) {
  const r = stage.getBoundingClientRect();
  const p = store.page;
  if (!r.width) return;
  const z = Math.min((r.width - pad * 2) / p.w, (r.height - pad * 2) / p.h);
  const zoom = clamp(z, 0.05, 64);
  store.setView({ zoom, x: (r.width - p.w * zoom) / 2, y: (r.height - p.h * zoom) / 2 });
}
export function zoomAt(factor: number, sx?: number, sy?: number) {
  const r = stage.getBoundingClientRect();
  sx ??= r.width / 2; sy ??= r.height / 2;
  const v = store.view;
  const nz = clamp(v.zoom * factor, 0.02, 256);
  const k = nz / v.zoom;
  store.setView({ zoom: nz, x: sx - (sx - v.x) * k, y: sy - (sy - v.y) * k });
}
export function zoomTo(z: number) { zoomAt(z / store.view.zoom); }
export function zoomToRect(b: { x: number; y: number; w: number; h: number }, pad = 60) {
  const r = stage.getBoundingClientRect();
  const zoom = clamp(Math.min((r.width - pad * 2) / Math.max(b.w, 1), (r.height - pad * 2) / Math.max(b.h, 1)), 0.02, 64);
  store.setView({ zoom, x: r.width / 2 - (b.x + b.w / 2) * zoom, y: r.height / 2 - (b.y + b.h / 2) * zoom });
}

// ---------- hit testing ----------
/** Returns the id of the topmost item at a screen point, resolved to the current scope. */
export function hitTest(sx: number, sy: number, opts: { deep?: boolean; includeLocked?: boolean } = {}): string | null {
  const r = stage.getBoundingClientRect();
  const els = document.elementsFromPoint(r.left + sx, r.top + sy);
  for (const el of els) {
    if (!content.contains(el)) continue;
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
let pressed: { tool: string; pan?: { x: number; y: number; vx: number; vy: number } } | null = null;
export let lastPointer: PEvt | null = null;

function mkEvt(e: PointerEvent | MouseEvent): PEvt {
  const r = stage.getBoundingClientRect();
  const sx = e.clientX - r.left, sy = e.clientY - r.top;
  const w = store.screenToWorld({ x: sx, y: sy });
  const pe = e as PointerEvent;
  let pressure = pe.pressure ?? 0.5;
  if (pe.pointerType !== 'pen') pressure = 0.5;
  return { x: w.x, y: w.y, sx, sy, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, pressure, button: e.button, pointerType: pe.pointerType || 'mouse', e };
}
export function cursorUpdate() {
  const t = tools[activeToolId()];
  stage.style.cursor = pressed?.pan ? 'grabbing' : (t?.cursor || 'default');
}

stage.addEventListener('pointerdown', e => {
  endIsolation(); // isolated (mirrored) objects can't be clicked
  if (e.target === textEditor) return;
  if (textEditing()) { textEditor.blur(); }
  (document.activeElement as HTMLElement | null)?.blur?.();
  stage.setPointerCapture(e.pointerId);
  const ev = mkEvt(e);
  lastPointer = ev;
  if (e.button === 1 || activeToolId() === 'hand' || (e.button === 0 && spaceDown)) {
    pressed = { tool: 'hand', pan: { x: e.clientX, y: e.clientY, vx: store.view.x, vy: store.view.y } };
    cursorUpdate();
    return;
  }
  if (e.button === 2) return; // context menu handled separately
  if (preDown.some(f => f(ev))) { cursorUpdate(); return; }
  pressed = { tool: activeToolId() };
  tools[pressed.tool]?.down?.(ev);
  requestOverlay();
});
stage.addEventListener('pointermove', e => {
  const ev = mkEvt(e);
  lastPointer = ev;
  posListeners.forEach(f => f(ev));
  if (pressed?.pan) {
    store.setView({ x: pressed.pan.vx + e.clientX - pressed.pan.x, y: pressed.pan.vy + e.clientY - pressed.pan.y });
    return;
  }
  const t = tools[pressed ? pressed.tool : activeToolId()];
  if (pressed) {
    const evs = (e as any).getCoalescedEvents?.() as PointerEvent[] | undefined;
    if (evs && evs.length > 1 && (pressed.tool === 'brush' || pressed.tool === 'eraser' || pressed.tool === 'shade')) evs.forEach(c => t?.move?.(mkEvt(c)));
    else t?.move?.(ev);
  } else t?.hover?.(ev);
  requestOverlay();
});
const endPointer = (e: PointerEvent) => {
  if (!pressed) return;
  const p = pressed; pressed = null;
  if (!p.pan) tools[p.tool]?.up?.(mkEvt(e));
  cursorUpdate();
  requestOverlay();
};
stage.addEventListener('pointerup', endPointer);
stage.addEventListener('pointercancel', endPointer);
stage.addEventListener('dblclick', e => { tools[activeToolId()]?.dblclick?.(mkEvt(e)); requestOverlay(); });
stage.addEventListener('pointerleave', () => { if (!pressed) { lastPointer = null; requestOverlay(); } });
stage.addEventListener('wheel', e => {
  e.preventDefault();
  const r = stage.getBoundingClientRect();
  const zoomMode = store.prefs.wheel !== 'pan';
  // pixel deltas (trackpads, smooth wheels) are small; line/page deltas get scaled up
  const k = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1;
  const dx = e.deltaX * k, dy = e.deltaY * k;
  const zoom = (d: number, rate: number) => zoomAt(Math.exp(-d * rate), e.clientX - r.left, e.clientY - r.top);
  if (e.ctrlKey || e.metaKey) zoom(dy, e.ctrlKey && !e.metaKey && Math.abs(dy) < 30 ? 0.02 : 0.0025); // pinch / Ctrl+wheel
  else if (e.shiftKey) store.setView({ x: store.view.x - (dy || dx) });
  else if (zoomMode && !e.altKey && !spaceDown) {
    if (Math.abs(dx) > Math.abs(dy)) store.setView({ x: store.view.x - dx }); // sideways trackpad swipe still pans
    else zoom(dy, 0.0025);
  } else store.setView({ x: store.view.x - dx, y: store.view.y - dy });
}, { passive: false });

export const posListeners: ((e: PEvt) => void)[] = [];
let onionProvider: (() => string) | null = null;
export function setOnionProvider(fn: () => string) { onionProvider = fn; }
/** Handlers that may claim a pointerdown before the active tool (e.g. dragging a guide). */
export const preDown: ((e: PEvt) => boolean)[] = [];
export const isPressed = () => !!pressed;

window.addEventListener('keydown', e => {
  if (e.code === 'Space' && !isTyping(e)) {
    if (!spaceDown) { spaceDown = true; cursorUpdate(); requestOverlay(); }
    e.preventDefault();
  }
});
window.addEventListener('keyup', e => {
  if (e.code === 'Space') { spaceDown = false; cursorUpdate(); requestOverlay(); }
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
  else if (w === 'fit') fit();
});
new ResizeObserver(() => { sizeArt(); requestOverlay(); }).observe(stage);

export function screenPt(p: Pt) { return store.worldToScreen(p); }
export { art, content, overlay };
/** Debug/test helper: true when the incrementally patched canvas matches a full re-render. */
(window as any).tpCanvasCheck = () => {
  const { defs, blocks } = renderPageBlocks(store.doc, store.page, { outline: store.prefs.outlineView, hidden });
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  g.innerHTML = blocks.map(b => b.s).join('');
  const d = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  d.innerHTML = defs.join('');
  return { body: g.innerHTML === content.innerHTML, defs: d.innerHTML === artDefs.innerHTML };
};
