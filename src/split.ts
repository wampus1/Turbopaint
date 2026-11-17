// Interactive layer split (like Excalidraw's static / interactive canvases): while objects are dragged,
// they move into their own layer and everything stacked above them into another, so the rest of the
// drawing stays painted as-is. Moving then costs only compositing; scaling/rotating only repaints the
// dragged objects. Everything is put back exactly as it was when the drag ends.
import { store } from './store';
import { commitView } from './canvas';
import { revealAll } from './reveal';
import { exitTiles } from './tiles';

const NS = 'http://www.w3.org/2000/svg';
export interface Split { live: SVGSVGElement; /** every layer of dragged objects (more than one when they come from different places in the stack) */ lives: SVGSVGElement[]; above: SVGSVGElement; clones: Map<string, Element[]>; restore: () => void; /** re-mirror the isolated objects after they were re-rendered (false = can't, tear down) */ refresh: () => boolean; /** replace the isolated objects' drawing with this markup (grouped by layer opening tag) */ setLive: (parts: { open: string; html: string }[]) => void; }

/** Top-level block (child of a layer group) containing an element. */
function blockOf(el: Element): Element | null {
  let e: Element | null = el;
  while (e && e.parentElement && !e.parentElement.hasAttribute('data-layer')) e = e.parentElement;
  return e && e.parentElement ? e : null;
}
const blends = (el: Element) => /mix-blend-mode/.test(el.getAttribute('style') || '');
/** A layer group can be split only if it has no group-level effect (filter/mask/opacity/blend). */
const plainLayer = (g: Element) => !g.getAttribute('filter') && !g.getAttribute('mask') && !g.getAttribute('opacity') && !blends(g);

/** Why the last split was skipped (for diagnostics). */
export let splitSkipReason = '';
const fail = (r: string): null => { splitSkipReason = r; return null; };
(window as any).tpSplitReason = () => splitSkipReason;
/** The top-level blocks (object + its shading group + outline overlay) for these objects, or why not. */
function collectBlocks(ids: string[], content: Element | null): Set<Element> | string {
  const idSet = new Set(ids);
  const blocks = new Set<Element>();
  for (const id of ids) {
    const el = document.getElementById('el-' + id); if (!el) return 'r2';
    const ch = el.closest('.chunk-content'); if (!ch) return 'r2';
    void content;
    const b = blockOf(el); if (!b) return 'r3';
    if (b !== el) {
      // clipped shading lives inside its shape's clip group (which travels with the shape)
      if (b.hasAttribute('data-clipgroup') && el.parentElement === b) {
        blocks.add(b);
        // the shape's outline is redrawn on top of its shading: it belongs with the group
        for (let n = b.nextElementSibling; n && n.hasAttribute('data-overlay-of'); n = n.nextElementSibling) blocks.add(n);
        continue;
      }
      return 'r4'; // inside a group: the group would move as a whole
    }
    blocks.add(b);
    // its shading group and outline overlay follow it directly
    let n = b.nextElementSibling;
    while (n && (n.hasAttribute('data-clipgroup') || n.hasAttribute('data-overlay-of'))) {
      if (n.hasAttribute('data-clipgroup') && ![...n.querySelectorAll('[data-id]')].every(c => c.parentElement !== n || idSet.has(c.getAttribute('data-id')!))) return 'r5';
      blocks.add(n); n = n.nextElementSibling;
    }
  }
  return blocks;
}
export function splitForDrag(ids: string[], opts: { multi?: boolean } = {}): Split | null {
  if (store.prefs.onion) return fail('r1');
  exitTiles(true); // drags work on the live layers (the tiles are parked meanwhile and come back after)
  revealAll(); // the split copies what's drawn: draw everything still pending first
  const blocks = collectBlocks(ids, null);
  if (typeof blocks === 'string') return fail(blocks);
  // the drawing is split into chunks (each its own layer, stacked in paint order); the dragged objects can
  // span several of them as long as they're contiguous in paint order
  const stackOf = [...blocks][0].closest('.chunk-content')!.closest('svg')!.parentElement!;
  const contents = [...stackOf.querySelectorAll('.chunk-content')] as Element[];
  const order: { el: Element; layer: Element; chunk: SVGSVGElement }[] = [];
  for (const content of contents) {
    const chunk = content.closest('svg') as SVGSVGElement;
    for (const l of content.children) for (const c of l.children) order.push({ el: c, layer: l, chunk });
  }
  const first = order.findIndex(o => blocks.has(o.el)); if (first < 0) return fail('r7');
  const lastDragged = order.map(o => blocks.has(o.el)).lastIndexOf(true);
  const firstChunk = order[first].chunk, lastChunk = order[lastDragged].chunk;
  const ci = (ch: SVGSVGElement) => contents.findIndex(c => c.closest('svg') === ch);
  const span = contents.slice(ci(firstChunk), ci(lastChunk) + 1);
  if (span.some(c => [...c.children].some(l => !l.hasAttribute('data-layer')))) return fail('r6'); // layer clipping in use
  const draggedLayers = new Set(order.filter(o => blocks.has(o.el)).map(o => o.layer));
  for (const l of draggedLayers) if (!plainLayer(l)) return fail('r8');
  const aboveEls = order.slice(first + 1).filter(o => !blocks.has(o.el));
  void aboveEls;
  for (const b of blocks) if (blends(b)) return fail('r10');

  // dragged blocks must be contiguous in paint order (else the split couldn't keep the stacking)
  const gaps = order.slice(first, lastDragged + 1).some(o => !blocks.has(o.el));
  if (gaps && !opts.multi) return fail('r11');
  if (gaps && order.slice(first, lastDragged + 1).some(o => !blocks.has(o.el) && (blends(o.el) || !plainLayer(o.layer)))) return fail('r14');

  const aboveList0 = () => order.slice(lastDragged + 1).filter(o => o.chunk === lastChunk);
  if (aboveList0().some(o => blends(o.el) || !plainLayer(o.layer)) && gaps) return fail('r9');
  commitView();
  const mk = (cls: string) => {
    const s = document.createElementNS(NS, 'svg') as SVGSVGElement;
    s.setAttribute('class', 'art ' + cls);
    s.style.pointerEvents = 'none';
    const vp = document.createElementNS(NS, 'g'); vp.setAttribute('class', 'vp');
    // split layers are full size, like the page's base layer (dragged objects can go anywhere)
    vp.setAttribute('transform', (document.querySelector('#art > .vp') as Element).getAttribute('transform') || '');
    s.appendChild(vp);
    return s;
  };
  const live = mk('art-live'), above = mk('art-above');
  live.dataset.ownTransform = '1'; // drags set its transform; view previews leave it alone
  const clones = new Map<string, Element[]>();
  const hidden: Element[] = [];
  /** Shallow copy of a layer group (keeps its attributes, drops ids). */
  const shell = (layer: Element) => { const g = layer.cloneNode(false) as Element; g.removeAttribute('id'); return g; };
  const cloneOf = (el: Element) => {
    const c = el.cloneNode(true) as Element;
    // clones lose their ids (the hidden originals keep them for lookups); remember which clone is which
    const fix = (e: Element) => { const id = e.getAttribute('id'); if (id?.startsWith('el-')) { const k = id.slice(3); (clones.get(k) || clones.set(k, []).get(k)!).push(e); } e.removeAttribute('id'); e.removeAttribute('data-id'); const ov = e.getAttribute('data-overlay-of'); if (ov) (clones.get('ov:' + ov) || clones.set('ov:' + ov, []).get('ov:' + ov)!).push(e); };
    fix(c); c.querySelectorAll('*').forEach(fix);
    (el as HTMLElement).style.visibility = 'hidden'; hidden.push(el);
    return c;
  };
  if (gaps) {
    /*
     * Loose objects picked from different places in the stack: every run of dragged objects gets its own
     * layer and so does every run of objects between them, stacked in paint order, so the drag stays exact.
     * Only the dragged layers are promoted for the GPU; the in-between ones are plain (they share whatever
     * layer the browser gives them). Past a few dozen runs it isn't worth it (the drag then repaints instead).
     */
    const segs: { drag: boolean; list: typeof order }[] = [];
    for (const o of order.slice(first, lastDragged + 1)) {
      const d = blocks.has(o.el);
      if (!segs.length || segs[segs.length - 1].drag !== d) segs.push({ drag: d, list: [] });
      segs[segs.length - 1].list.push(o);
    }
    // many runs (every other object picked, say): a run of other objects that doesn't touch the dragged run
    // just below it can go underneath that run, letting it merge with the next one. The order is exact when
    // the drag starts; once they're moved over each other, the dragged ones show on top until release.
    const nDrag = () => segs.filter(x => x.drag).length;
    if (nDrag() > 16) {
      type R = { l: number; t: number; r: number; b: number } | null;
      const rectOf = (list: typeof order): R => { let u: R = null; for (const o of list) { const q = o.el.getBoundingClientRect(); if (!q.width && !q.height) continue; u = u ? { l: Math.min(u.l, q.left), t: Math.min(u.t, q.top), r: Math.max(u.r, q.right), b: Math.max(u.b, q.bottom) } : { l: q.left, t: q.top, r: q.right, b: q.bottom }; } return u; };
      const meet = (a: R, b: R) => !!a && !!b && a.l < b.r && b.l < a.r && a.t < b.b && b.t < a.b;
      const rects = new Map<object, R>();
      const R_ = (sg: { list: typeof order }) => { if (!rects.has(sg)) rects.set(sg, rectOf(sg.list)); return rects.get(sg)!; };
      for (let i = 1; i + 1 < segs.length && nDrag() > 16;) {
        const D1 = segs[i - 1], S = segs[i], D2 = segs[i + 1];
        if (D1.drag && !S.drag && D2.drag && !meet(R_(S), R_(D1))) {
          const merged = { drag: true, list: [...D1.list, ...D2.list] };
          const r1 = R_(D1), r2 = R_(D2);
          rects.set(merged, r1 && r2 ? { l: Math.min(r1.l, r2.l), t: Math.min(r1.t, r2.t), r: Math.max(r1.r, r2.r), b: Math.max(r1.b, r2.b) } : r1 || r2);
          const prev = segs[i - 2];
          if (prev && !prev.drag) { prev.list.push(...S.list); rects.delete(prev); segs.splice(i - 1, 3, merged); i = Math.max(1, i - 1); }
          else { segs.splice(i - 1, 3, S, merged); }
        } else i++;
      }
    }
    if (nDrag() > 48) return fail('r15');
    const made: SVGSVGElement[] = [], lives: SVGSVGElement[] = [];
    const fill = (svg: SVGSVGElement, list: typeof order) => {
      let pl: Element | null = null, w: Element | null = null;
      for (const o of list) { if (o.layer !== pl) { w = shell(o.layer); svg.firstChild!.appendChild(w); pl = o.layer; } w!.appendChild(cloneOf(o.el)); }
    };
    for (const sg of segs) {
      const svg = mk(sg.drag ? 'art-live' : 'art-mid');
      if (sg.drag) { svg.dataset.ownTransform = '1'; lives.push(svg); }
      fill(svg, sg.list); made.push(svg);
    }
    const aboveL = mk('art-above'); fill(aboveL, aboveList0()); made.push(aboveL);
    lastChunk.after(...made);
    const restoreAll = () => { made.forEach(m => m.remove()); hidden.forEach(e => { (e as HTMLElement).style.visibility = ''; if (!e.getAttribute('style')) e.removeAttribute('style'); }); };
    return { live: lives[0], lives, above: aboveL, clones, setLive() { /* isolation never uses this layout */ }, refresh: () => false, restore: restoreAll };
  }
  // the dragged objects, keeping their layer groups
  let wrap: Element | null = null;
  const buildLive = (list: { el: Element; layer: Element }[]) => {
    let prev: Element | null = null;
    for (const o of list) {
      if (o.layer !== prev) { wrap = shell(o.layer); live.firstChild!.appendChild(wrap); prev = o.layer; }
      wrap!.appendChild(cloneOf(o.el));
    }
  };
  buildLive(order.slice(first, lastDragged + 1));
  // Split off whichever side is smaller: the objects above the dragged ones (into a layer on top), or the
  // objects below them (into a layer underneath, with the page background). The rest stays in the main layer.
  // (only the chunks the dragged objects are in: chunks wholly below or above stay where they are)
  const belowList = order.slice(0, first).filter(o => o.chunk === firstChunk), aboveList = order.slice(lastDragged + 1).filter(o => o.chunk === lastChunk);
  const nAbove = aboveList.length, nBelow = belowList.length;
  const belowMode = nBelow < nAbove;
  const side = above; // used as the "below" layer in below mode
  const undo = () => { hidden.forEach(e => { (e as HTMLElement).style.visibility = ''; if (!e.getAttribute('style')) e.removeAttribute('style'); }); };
  let pl: Element | null = null; wrap = null;
  const moveSide = (list: typeof order) => {
    for (const o of list) {
      if (blends(o.el) || !plainLayer(o.layer)) return false;
      if (o.layer !== pl) { wrap = shell(o.layer); side.firstChild!.appendChild(wrap); pl = o.layer; }
      wrap!.appendChild(cloneOf(o.el));
    }
    return true;
  };
  // the page background sits in the base layer below every chunk and the page decorations in a layer
  // above them all, so only this chunk's objects need splitting
  if (belowMode) {
    if (!moveSide(belowList)) { undo(); return fail('r12'); }
    firstChunk.before(side, live); // below part, then the dragged objects, then the rest of the chunk on top
  } else {
    if (!moveSide(aboveList)) { undo(); return fail('r9'); }
    lastChunk.after(live, side);
  }
  return {
    live, lives: [live], above, clones,
    setLive(parts) {
      // draw fresh markup for the isolated objects straight into their layer (the main layer isn't touched)
      clones.clear();
      const vp = live.firstChild as Element;
      vp.textContent = '';
      let cur: Element | null = null, curOpen = '';
      for (const p of parts) {
        if (!cur || p.open !== curOpen) {
          const tmp = document.createElementNS(NS, 'g'); tmp.innerHTML = p.open + '</g>';
          cur = tmp.firstElementChild!; cur.removeAttribute('id'); curOpen = p.open; vp.appendChild(cur);
        }
        const tmp = document.createElementNS(NS, 'g'); tmp.innerHTML = p.html;
        tmp.querySelectorAll('[id]').forEach(e => { if (e.id.startsWith('el-')) e.removeAttribute('id'); });
        tmp.querySelectorAll('[data-id]').forEach(e => e.removeAttribute('data-id'));
        while (tmp.firstChild) cur.appendChild(tmp.firstChild);
      }
    },
    refresh() {
      // the isolated objects were re-rendered in the main layer: hide the new nodes and mirror them here
      const now = collectBlocks(ids, null);
      if (typeof now === 'string') return false;
      const list: { el: Element; layer: Element }[] = [];
      for (const cc of stackOf.querySelectorAll('.chunk-content')) for (const l of cc.children) for (const c of l.children) if (now.has(c)) list.push({ el: c, layer: l });
      if (!list.length) return false;
      for (const k of [...clones.keys()]) if (ids.includes(k) || ids.includes(k.replace(/^ov:/, ''))) clones.delete(k);
      (live.firstChild as Element).textContent = '';
      buildLive(list);
      return true;
    },
    restore() { live.remove(); above.remove(); hidden.forEach(e => { (e as HTMLElement).style.visibility = ''; if (!e.getAttribute('style')) e.removeAttribute('style'); }); },
  };
}
