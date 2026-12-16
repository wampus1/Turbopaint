// Keyed incremental DOM updates for the canvas. Each block is the markup of one top-level object
// (or a clipped run); unchanged blocks keep their existing DOM nodes, so the browser only re-parses,
// re-styles and re-paints what actually changed.
import type { RBlock } from './render';

export interface Slot { s: string; nodes: Node[]; open?: string; kids?: Slot[] }

const NS = 'http://www.w3.org/2000/svg';
const scratch = document.createElementNS(NS, 'g');
function parse(s: string): Node[] {
  if (!s) return [];
  scratch.innerHTML = s;
  const out = Array.from(scratch.childNodes);
  scratch.textContent = '';
  return out;
}
/** Moves nodes into place only if they aren't already there (moving a node forces a full restyle/repaint). */
function place(parent: Element, nodes: Node[], anchor: Node | null) {
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i];
    if (n.parentNode !== parent || n.nextSibling !== anchor) parent.insertBefore(n, anchor);
    anchor = n;
  }
}
const before = (slots: Slot[], i: number, end: Node | null): Node | null => {
  for (let k = i; k < slots.length; k++) if (slots[k].nodes.length) return slots[k].nodes[0];
  return end;
};

/** Patches `parent` (whose children are described by `old`) to match `blocks`. Returns the new slot list. */
/** Same content? Layers compare their opening tag and object list (each object string is shared when unchanged, so this is cheap). */
function same(o: Slot, b: RBlock): boolean {
  if (b.kids) {
    if (!o.kids || o.open !== b.open || o.kids.length !== b.kids.length) return false;
    for (let i = 0; i < b.kids.length; i++) if (o.kids[i].s !== b.kids[i]) return false;
    return true;
  }
  return !o.kids && o.s === b.s;
}
export function patchBlocks(parent: Element, old: Slot[], blocks: (RBlock | string)[], end: Node | null = null): Slot[] {
  const nb: RBlock[] = blocks.map(b => (typeof b === 'string' ? { s: b } : b));
  let a = 0;
  while (a < old.length && a < nb.length && same(old[a], nb[a])) a++;
  let eo = old.length, en = nb.length;
  while (eo > a && en > a && same(old[eo - 1], nb[en - 1])) { eo--; en--; }
  if (a === eo && a === en) return old; // nothing changed
  const head = old.slice(0, a), tail = old.slice(eo);
  const midOld = old.slice(a, eo);
  // unchanged blocks that only moved can be reused as-is
  const pool = new Map<string, Slot[]>();
  for (const sl of midOld) { if (sl.kids) continue; const l = pool.get(sl.s); if (l) l.push(sl); else pool.set(sl.s, [sl]); }
  const used = new Set<Slot>();
  const mid: Slot[] = [];
  const anchor = before(tail, 0, end);
  const fresh: number[] = []; // blocks in `mid` still to be parsed (all at once below)
  for (let k = a; k < en; k++) {
    const b = nb[k];
    const reuse = b.kids ? undefined : pool.get(b.s)?.find(sl => !used.has(sl));
    if (reuse) { used.add(reuse); mid.push(reuse); continue; }
    // the same layer at the same position: patch the objects inside it instead of rebuilding it
    const same = midOld[k - a];
    if (same && !used.has(same) && same.kids && b.kids && same.open === b.open && same.nodes.length === 1) {
      used.add(same);
      const el = same.nodes[0] as Element;
      const kids = patchBlocks(el, same.kids, b.kids);
      mid.push({ s: '', nodes: [el], open: b.open, kids });
      continue;
    }
    fresh.push(mid.length);
    mid.push({ s: b.kids ? '' : b.s, nodes: [], open: b.open, kids: b.kids as unknown as Slot[] | undefined, src: b.s } as Slot);
  }
  // one parse for every new block (setting up the parser once per block was most of an edit's DOM cost)
  if (fresh.length) {
    const all = fresh.length === 1 ? parse((mid[fresh[0]] as any).src) : parse(fresh.map(k => (mid[k] as any).src).join(''));
    let at = 0;
    for (const k of fresh) {
      const sl = mid[k] as Slot & { src?: string }, src = sl.src!;
      const n = fresh.length === 1 ? all.length : countTop(src);
      sl.nodes = all.slice(at, at + n); at += n;
      const kids = sl.kids as unknown as string[] | undefined;
      sl.kids = kids && sl.nodes.length === 1 ? slotsFor(sl.nodes[0] as Element, kids) : undefined;
      delete sl.src;
    }
  }
  for (const sl of midOld) if (!used.has(sl)) sl.nodes.forEach(n => n.parentNode === parent && parent.removeChild(n));
  // put the middle section in order, back to front, touching only nodes that are out of place
  let at: Node | null = anchor;
  for (let k = mid.length - 1; k >= 0; k--) { const ns = mid[k].nodes; if (!ns.length) continue; place(parent, ns, at); at = ns[0]; }
  return [...head, ...mid, ...tail];
}
/** Builds slots for freshly parsed children, matching them up with their block strings. */
function slotsFor(el: Element, kids: string[]): Slot[] {
  const nodes = Array.from(el.childNodes);
  // each block's node count is found by parsing lengths cheaply: count top-level elements per block
  const slots: Slot[] = [];
  let i = 0;
  for (const s of kids) { const n = countTop(s); slots.push({ s, nodes: nodes.slice(i, i + n) }); i += n; }
  return slots;
}
/** Number of top-level elements in a markup string (blocks never contain comments or bare text). */
function countTop(s: string): number {
  let depth = 0, count = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) !== 60) continue; // '<'
    const c = s.charCodeAt(i + 1);
    if (c === 47) { depth--; continue; } // '</'
    if (c === 33 || c === 63) continue; // '<!' / '<?'
    // find the end of this tag, skipping quoted attribute values
    let j = i + 1, q = 0;
    for (; j < s.length; j++) { const ch = s.charCodeAt(j); if (q) { if (ch === q) q = 0; } else if (ch === 34 || ch === 39) q = ch; else if (ch === 62) break; }
    if (depth === 0) count++;
    if (s.charCodeAt(j - 1) !== 47) depth++;
    i = j;
  }
  return count;
}
