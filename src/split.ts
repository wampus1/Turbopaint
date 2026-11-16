// Interactive layer split (like Excalidraw's static / interactive canvases): while objects are dragged,
// they move into their own layer and everything stacked above them into another, so the rest of the
// drawing stays painted as-is. Moving then costs only compositing; scaling/rotating only repaints the
// dragged objects. Everything is put back exactly as it was when the drag ends.
import { store } from './store';
import { stage, commitView } from './canvas';

const NS = 'http://www.w3.org/2000/svg';
export interface Split { live: SVGSVGElement; above: SVGSVGElement; clones: Map<string, Element[]>; restore: () => void; /** re-mirror the isolated objects after they were re-rendered (false = can't, tear down) */ refresh: () => boolean; /** replace the isolated objects' drawing with this markup (grouped by layer opening tag) */ setLive: (parts: { open: string; html: string }[]) => void; }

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
function collectBlocks(ids: string[], content: Element): Set<Element> | string {
  const idSet = new Set(ids);
  const blocks = new Set<Element>();
  for (const id of ids) {
    const el = document.getElementById('el-' + id); if (!el || !content.contains(el)) return 'r2';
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
export function splitForDrag(ids: string[]): Split | null {
  const art = stage.querySelector('#art') as SVGSVGElement, content = stage.querySelector('#content')!;
  if (store.page.pattern || store.prefs.onion) return fail('r1'); // tile ghosts / onion skins reference the content
  const blocks = collectBlocks(ids, content);
  if (typeof blocks === 'string') return fail(blocks);
  const layers = [...content.children] as Element[];
  if (layers.some(l => !l.hasAttribute('data-layer'))) return fail('r6'); // layer clipping in use
  // everything after the first dragged block (in paint order) that isn't dragged goes to the "above" layer
  const order: { el: Element; layer: Element }[] = [];
  for (const l of layers) for (const c of l.children) order.push({ el: c, layer: l });
  const first = order.findIndex(o => blocks.has(o.el)); if (first < 0) return fail('r7');
  const draggedLayers = new Set(order.filter(o => blocks.has(o.el)).map(o => o.layer));
  for (const l of draggedLayers) if (!plainLayer(l)) return fail('r8');
  const aboveEls = order.slice(first + 1).filter(o => !blocks.has(o.el));
  void aboveEls;
  for (const b of blocks) if (blends(b)) return fail('r10');

  // dragged blocks must be contiguous in paint order (else the split couldn't keep the stacking)
  const lastDragged = order.map(o => blocks.has(o.el)).lastIndexOf(true);
  if (order.slice(first, lastDragged + 1).some(o => !blocks.has(o.el))) return fail('r11');

  commitView();
  const mk = (cls: string) => {
    const s = document.createElementNS(NS, 'svg') as SVGSVGElement;
    s.setAttribute('class', 'art ' + cls);
    s.style.cssText = art.style.cssText; s.style.transform = ''; s.style.pointerEvents = 'none';
    const vp = document.createElementNS(NS, 'g');
    vp.setAttribute('transform', (art.querySelector('#viewport') as Element).getAttribute('transform') || '');
    s.appendChild(vp);
    return s;
  };
  const live = mk('art-live'), above = mk('art-above');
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
  const nAbove = order.length - lastDragged - 1, nBelow = first;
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
  const decor = (sels: string[]) => sels.forEach(sel => {
    const el = art.querySelector(sel); if (!el) return;
    const c = el.cloneNode(true) as Element; c.removeAttribute('id');
    // decorations are styled by id in CSS: carry their computed look over to the copy
    const cs = getComputedStyle(el);
    for (const k of ['fill', 'stroke', 'opacity', 'stroke-width', 'filter']) (c as HTMLElement).style.setProperty(k, cs.getPropertyValue(k));
    side.firstChild!.appendChild(c);
    (el as HTMLElement).style.visibility = 'hidden'; hidden.push(el);
  });
  if (belowMode) {
    decor(['#artboard-shadow', '#artboard-bg']);
    if (!moveSide(order.slice(0, first))) { undo(); return fail('r12'); }
    art.before(side, live); // below layer, then the dragged objects, then the main layer on top
  } else {
    if (!moveSide(order.slice(lastDragged + 1))) { undo(); return fail('r9'); }
    // page decorations drawn above the art (dim outside the page, grid, border) stay on top
    decor(['#outside-dim', '#tile-ghosts', '#grid', '#artboard-border']);
    art.after(live, side);
  }
  return {
    live, above, clones,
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
      const now = collectBlocks(ids, content);
      if (typeof now === 'string') return false;
      const list: { el: Element; layer: Element }[] = [];
      for (const l of content.children) for (const c of l.children) if (now.has(c)) list.push({ el: c, layer: l });
      for (const k of [...clones.keys()]) if (ids.includes(k) || ids.includes(k.replace(/^ov:/, ''))) clones.delete(k);
      (live.firstChild as Element).textContent = '';
      buildLive(list);
      return true;
    },
    restore() { live.remove(); above.remove(); hidden.forEach(e => { (e as HTMLElement).style.visibility = ''; if (!e.getAttribute('style')) e.removeAttribute('style'); }); },
  };
}
