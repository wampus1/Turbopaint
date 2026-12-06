// JSON of drawing data, fast. Brush strokes carry hundreds of points each, and several parts of the app
// need an item's (or the whole drawing's) JSON after every change: undo history, the render cache, layer
// thumbnails, autosave. Stringifying 200k points takes 100–250 ms each time, so one stroke could freeze the
// app for half a second.
//
// Point lists ("sub") are by far the biggest part, so their JSON is cached per array and reused while a cheap
// numeric checksum of the points is unchanged (the checksum also catches tools that move points in place).
// Everything else is small and stringified normally. The output is exactly JSON.stringify's.
import type { SubPath } from './model';

interface SubEntry { a: number; b: number; n: number; json: string }
const subCache = new WeakMap<object, SubEntry>();

function checksum(sub: SubPath[]): { a: number; b: number; n: number } {
  let a = 0, b = 0, n = 0;
  for (let s = 0; s < sub.length; s++) {
    const pts = sub[s].pts;
    a += sub[s].closed ? 7.77 : 3.33;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i] as any;
      const v = (p.x || 0) * 1.31 + (p.y || 0) * 1.73 + (p.ix || 0) * 2.11 + (p.iy || 0) * 2.39 + (p.ox || 0) * 2.83 + (p.oy || 0) * 3.07 + (p.k ? p.k.length * 0.5 + 0.25 : 0);
      a += v;
      b += v * ((n % 97) + 1) + ((p.x || 0) - (p.y || 0)) * ((n % 13) + 1);
      n++;
    }
  }
  return { a, b, n: n + sub.length * 1e7 };
}
/*
 * Within one version of the drawing (see store.dataEpoch) a point list can't change, so its checksum is
 * computed once per version, not once per consumer (undo snapshot, render key, thumbnails, path data…).
 */
let epochOf: () => number = () => -1;
export function setJsonEpoch(f: () => number) { epochOf = f; }
/** The drawing's current version (−1 when unknown). */
export const jsonEpoch = () => epochOf();
const sumMemo = new WeakMap<object, { epoch: number; a: number; b: number; n: number }>();
function checksumMemo(sub: SubPath[]): { a: number; b: number; n: number } {
  const ep = epochOf();
  const m = sumMemo.get(sub);
  if (m && ep >= 0 && m.epoch === ep) return m;
  const c = checksum(sub);
  if (ep >= 0) sumMemo.set(sub, { epoch: ep, ...c });
  return c;
}
/** A short key that changes whenever the point list's points change. */
export function subJSONKey(sub: SubPath[]): string { const c = checksumMemo(sub); return c.n + ':' + c.a + ':' + c.b; }
/** JSON of a point list, reused while its points are unchanged. */
export function subJSON(sub: SubPath[]): string {
  const c = checksumMemo(sub);
  const e = subCache.get(sub);
  if (e && e.a === c.a && e.b === c.b && e.n === c.n) return e.json;
  const json = JSON.stringify(sub);
  subCache.set(sub, { ...c, json });
  return json;
}
const MARK = '\u0001S';
/** Same result as JSON.stringify(v), with point lists served from the cache. */
export function fastJSON(v: unknown): string {
  const subs: SubPath[][] = [];
  const s = JSON.stringify(v, function (k, val) {
    if (k === 'sub' && Array.isArray(val)) { subs.push(val); return MARK + (subs.length - 1); }
    return val;
  });
  if (!subs.length || s === undefined) return s;
  return s.replace(/"\\u0001S(\d+)"/g, (_m, i) => subJSON(subs[+i]));
}

/*
 * JSON of a whole object (undo snapshots, restore), reused while the object is unchanged. Whether it changed
 * is checked with a cheap signature: the object's JSON with every point list replaced by its checksum key
 * (no point is stringified). The very same string comes back each time, which also makes the snapshot's
 * comparisons and lookups pointer-fast.
 */
const itemCache = new WeakMap<object, { sig: string; json: string }>();
/** A short string that changes whenever the object (points included) changes. */
/*
 * Memoised per drawing version: the undo snapshot and the renderer both need every object's signature after a
 * commit, and within one version it can't change (in-place edits without a new version call forgetItemSums).
 */
const sigMemo = new WeakMap<object, { epoch: number; s: string }>();
export function itemSig(it: object): string {
  const ep = epochOf();
  const m = sigMemo.get(it);
  if (m && ep >= 0 && m.epoch === ep) return m.s;
  const sig = sigOf(it as any);
  if (ep >= 0) sigMemo.set(it, { epoch: ep, s: sig });
  return sig;
}
/*
 * The signature without a JSON.stringify replacer (a replacer callback runs for every key and value and makes
 * stringifying several times slower): a path's points are swapped for their checksum on a shallow copy, a
 * group's children are signed one by one (and memoised the same way).
 */
function sigOf(it: { sub?: SubPath[]; children?: object[] }): string {
  if (Array.isArray(it.children)) { const { children, ...head } = it as any; return JSON.stringify(head) + '[' + (children as object[]).map(c => itemSig(c)).join(',') + ']'; }
  if (Array.isArray(it.sub)) return JSON.stringify({ ...it, sub: subJSONKey(it.sub) });
  return JSON.stringify(it);
}
export function itemJSON(it: object): string {
  const sig = itemSig(it);
  const c = itemCache.get(it);
  if (c && c.sig === sig) return c.json;
  const json = fastJSON(it);
  itemCache.set(it, { sig, json });
  return json;
}

/** Forget an object's memoised checksums (it changed in place without a new drawing version, see store.emit). */
export function forgetItemSums(it: { sub?: unknown; children?: unknown[] }) {
  sigMemo.delete(it);
  if (Array.isArray(it.sub)) sumMemo.delete(it.sub);
  if (Array.isArray(it.children)) for (const c of it.children) forgetItemSums(c as any);
}

/** Forget one object's memoised signature (a group whose child changed in place). */
export function forgetSig(it: object) { sigMemo.delete(it); }
