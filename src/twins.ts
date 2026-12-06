// Linked mirrored twins: a mirrored copy that stays linked to its original. Both stay real, separate objects
// (Membrane, gradients, clipping and effects treat them like any other), and an edit to either one - its points,
// modifiers, colours, effects, or moving it - is mirrored onto the other. Groups are linked part by part.
import { store } from './store';
import { mul, inv } from './geom';
import type { Item, Mat } from './model';
import { cloneItem } from './model';
import { clipRun, toast } from './ops';

export interface TwinLink { of: string; dir: 'x' | 'y'; ax: number }
type Tw = Item & { twin?: TwinLink };
const SKIP = new Set(['id', 'name', 'm', 'children', 'twin', 'locked', 'clip', 'scalesOf']);
/** What a twin copies from its partner: everything but identity, position and structure. */
function content(it: Item): Record<string, unknown> { const o: Record<string, unknown> = {}; for (const k of Object.keys(it)) if (!SKIP.has(k)) o[k] = (it as any)[k]; return o; }
const mirrorM = (l: TwinLink): Mat => (l.dir === 'x' ? [-1, 0, 0, 1, 2 * l.ax, 0] : [1, 0, 0, -1, 0, 2 * l.ax]);
const sig = (it: Item) => JSON.stringify(content(it)) + '|' + store.worldMatrix(it.id).map(v => v.toFixed(4)).join(',');
const last = new Map<string, { s: string; t: string }>();
/** Every object on the page, parents before their parts. */
function allItems(): Item[] {
  const out: Item[] = [];
  const walk = (l: Item[]) => { for (const it of l) { out.push(it); if (it.type === 'group') walk(it.children); } };
  for (const layer of store.page.layers) walk(layer.items);
  return out;
}

/** A twin's effects run on their own random seeds (offset from its partner's), so textures, blooms and grain
 *  don't come out as an exact mirror image; shapes (modifier seeds) stay mirrored. */
const TWIN_SEED = 37;
function offsetSeeds(c: Record<string, unknown>, by: number) {
  const fx = c.fx as { p: Record<string, unknown> }[] | undefined;
  if (Array.isArray(fx)) for (const e of fx) if (e && e.p && typeof e.p.seed === 'number') e.p.seed = ((((e.p.seed as number) - 1 + by) % 100) + 100) % 100 + 1; // stays in the 1-100 seed range, and round-trips
}
function copyOnto(from: Item, to: Item, l: TwinLink) {
  const c = JSON.parse(JSON.stringify(content(from)));
  offsetSeeds(c, (to as Tw).twin ? TWIN_SEED : -TWIN_SEED);
  for (const k of Object.keys(content(to))) if (!(k in c) && to.type !== 'group') delete (to as any)[k];
  Object.assign(to, c);
  to.m = mul(inv(store.parentMatrix(to.id)), mul(mirrorM(l), store.worldMatrix(from.id)));
}
/** Brings every linked pair up to date (only pairs touching `changed` when given). Returns the objects it changed. */
export function syncTwins(changed: string[] | null): string[] {
  const touched: string[] = [];
  const hint = changed ? new Set(changed) : null;
  const seen = new Set<string>();
  for (const item of allItems()) {
    const t = item as Tw; if (!t.twin) continue;
    const l = t.twin;
    if (seen.has(l.of)) { delete t.twin; continue; } // a pasted copy of a twin is not linked
    seen.add(l.of);
    if (hint && !hint.has(t.id) && !hint.has(l.of)) continue;
    const s = store.get(l.of); if (!s || s.type !== t.type) { delete t.twin; last.delete(t.id); continue; }
    const sS = sig(s), sT = sig(t), prev = last.get(t.id);
    if (!prev || sS !== prev.s) { copyOnto(s, t, l); touched.push(t.id); }
    else if (sT !== prev.t) { copyOnto(t, s, l); touched.push(s.id); }
    else continue;
    last.set(t.id, { s: sig(s), t: sig(t) });
  }
  return touched;
}
store.commitHooks.push(() => { syncTwins(null); });
store.liveHooks.push(ch => syncTwins(ch));

/**
 * Mirrored twin: a linked, mirrored copy of each selected object, across the page's centre line or beside the
 * selection (its right or bottom edge).
 */
export function makeTwins(dir: 'x' | 'y' = 'x', where: 'page' | 'edge' = 'page') {
  const sel = store.selected(); if (!sel.length) { toast('Select objects to make mirrored twins of'); return; }
  const b = store.selectionBounds(sel.map(i => i.id));
  const ax = where === 'page' ? (dir === 'x' ? store.page.w / 2 : store.page.h / 2) : b ? (dir === 'x' ? b.x + b.w : b.y + b.h) : 0;
  const made: string[] = [];
  for (const src of sel) {
    const f = store.find(src.id); if (!f) continue;
    const c = cloneItem(src);
    const link = (a: Item, z: Item) => {
      (z as Tw).twin = { of: a.id, dir, ax };
      if (a.type === 'group' && z.type === 'group') a.children.forEach((ch, i) => z.children[i] && link(ch, z.children[i]));
    };
    link(src, c);
    c.name = src.name + ' (mirrored)';
    f.parent.splice(f.index + 1 + clipRun(f.parent, f.index).length, 0, c);
    made.push(c.id);
  }
  syncTwins(null);
  store.select(made);
  store.commit('Mirrored twin');
}
/** Unlinks the selected twins (or the twins of the selected originals): both stay, no longer linked. */
export function unlinkTwins() {
  const ids = new Set(store.selection); let n = 0;
  for (const item of allItems()) { const t = item as Tw; if (t.twin && (ids.has(t.id) || ids.has(t.twin.of))) { delete t.twin; last.delete(t.id); n++; } }
  if (!n) { toast('No linked twins selected'); return; }
  store.commit('Unlink twins');
}
export const isTwin = (it: Item) => !!(it as Tw).twin;
(window as any).tpTwins = { makeTwins, unlinkTwins, syncTwins };
