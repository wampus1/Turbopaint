// Text layout: styled stretches (runs), wrapping that measures them, justified lines, letter case, and the
// curves a warped text is set along. Shared by the renderer, the text editor and the properties panel.
import type { TextItem, TextRun } from './model';
import { fontCss } from './model';

export type Seg = { s: number; e: number; r: TextRun | null };
const STYLE_KEYS = ['w', 'i', 'u', 'x', 'c', 'z', 'f', 'v'] as const;

/** The text as shown: letter case applied character by character (so positions still line up with the runs). */
export function shownText(it: TextItem): string {
  const t = it.text, k = it.tcase;
  if (!k) return t;
  let out = '', start = true;
  for (const ch of t) {
    let c = ch;
    if (k === 'upper' || (k === 'title' && start)) c = ch.toUpperCase();
    else if (k === 'lower' || k === 'title') c = ch.toLowerCase();
    if (c.length !== ch.length) c = ch; // (ß → SS would shift every run after it)
    out += c;
    start = /[\s\-–—/(“"']/.test(ch);
  }
  return out;
}
/** [s, e) cut where the styling changes. */
export function segments(it: TextItem, s: number, e: number): Seg[] {
  const out: Seg[] = [];
  let p = s;
  for (const r of it.runs || []) {
    if (r.e <= p || r.s >= e) continue;
    if (r.s > p) out.push({ s: p, e: r.s, r: null });
    const a = Math.max(p, r.s), b = Math.min(e, r.e);
    out.push({ s: a, e: b, r });
    p = b;
  }
  if (p < e) out.push({ s: p, e, r: null });
  return out;
}
/** The size of a stretch (superscript and subscript are smaller). */
export const segSize = (it: TextItem, r: TextRun | null) => (r?.z ?? it.size) * (r?.v ? 0.68 : 1);
/** Canvas font string for a stretch. */
export function segFont(it: TextItem, r: TextRun | null): string {
  return `${(r?.i ?? it.italic) ? 'italic ' : ''}${r?.w ?? it.weight} ${segSize(it, r)}px ${fontCss(r?.f ?? it.font)}`;
}

let ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null = null;
function mctx() {
  if (!ctx) {
    const c: any = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : typeof document !== 'undefined' ? document.createElement('canvas') : null;
    ctx = c ? c.getContext('2d') : null;
  }
  return ctx;
}
/** Width of characters [s, e) of the shown text, with their styles and the letter spacing. */
export function measure(it: TextItem, text: string, s: number, e: number): number {
  const c = mctx(); if (!c) return (e - s) * it.size * 0.55;
  let w = 0;
  for (const g of segments(it, s, e)) { c.font = segFont(it, g.r); w += c.measureText(text.slice(g.s, g.e)).width; }
  return w + (it.ls || 0) * (e - s);
}

export interface Line { s: number; e: number; /** the last line of its paragraph (not stretched when justified) */ last: boolean }
const cache = new Map<string, Line[]>();
/** The lines (character ranges of the shown text): paragraphs split at newlines, wrapped to the box width if any. */
export function layoutLines(it: TextItem): Line[] {
  const text = shownText(it);
  const key = [it.font, it.size, it.weight, it.italic ? 1 : 0, it.ls, it.bw || 0, text, JSON.stringify(it.runs || '')].join('|');
  const hit = cache.get(key); if (hit) return hit;
  const out: Line[] = [];
  let p0 = 0;
  for (const para of text.split('\n')) {
    const P = p0; p0 += para.length + 1;
    if (!it.bw || it.bw <= 0) { out.push({ s: P, e: P + para.length, last: true }); continue; }
    // words with the spaces after them, by position
    const toks: { s: number; e: number; sp: boolean }[] = [];
    const re = /\s+|\S+/g; let m: RegExpExecArray | null;
    while ((m = re.exec(para))) toks.push({ s: P + m.index, e: P + m.index + m[0].length, sp: /^\s/.test(m[0]) });
    let ls = P, le = P; // current line [ls, le) with trailing spaces excluded from le
    let lend = P;      // end including trailing spaces
    const push = (last: boolean) => { out.push({ s: ls, e: le, last }); };
    for (const tk of toks) {
      if (tk.sp) { lend = tk.e; continue; }
      if (le === ls || measure(it, text, ls, tk.e) <= it.bw) {
        // a single word wider than the box is broken into pieces that fit
        if (le === ls && measure(it, text, tk.s, tk.e) > it.bw) {
          let a = tk.s;
          for (let k = tk.s + 1; k <= tk.e; k++) if (measure(it, text, a, k) > it.bw && k - 1 > a) { ls = a; le = k - 1; push(false); a = k - 1; }
          ls = a; le = tk.e; lend = tk.e; continue;
        }
        le = tk.e; lend = tk.e;
      } else { push(false); ls = tk.s; le = tk.e; lend = tk.e; }
    }
    void lend;
    push(true);
  }
  if (cache.size > 500) cache.clear();
  cache.set(key, out);
  return out;
}

/** Tidy runs: inside the text, no empty or style-less ones, neighbours with the same style joined. */
export function normRuns(runs: TextRun[] | undefined, len: number): TextRun[] | undefined {
  if (!runs?.length) return undefined;
  const out: TextRun[] = [];
  for (const r0 of [...runs].sort((a, b) => a.s - b.s)) {
    const r = { ...r0, s: Math.max(0, r0.s), e: Math.min(len, r0.e) };
    for (const k of STYLE_KEYS) if (r[k] === undefined || r[k] === null) delete r[k];
    if (r.e <= r.s || !STYLE_KEYS.some(k => r[k] !== undefined)) continue;
    const prev = out[out.length - 1];
    if (prev && prev.e >= r.s && sameStyle(prev, r)) { prev.e = Math.max(prev.e, r.e); continue; }
    if (prev && prev.e > r.s) r.s = prev.e;
    if (r.e > r.s) out.push(r);
  }
  return out.length ? out : undefined;
}
const sameStyle = (a: TextRun, b: TextRun) => STYLE_KEYS.every(k => a[k] === b[k]);
/** The text replaced, runs kept on the characters that stayed (the changed middle takes the style before it). */
export function retext(it: TextItem, next: string) {
  const prev = it.text;
  if (prev === next) return;
  it.text = next;
  if (!it.runs?.length) return;
  let a = 0; while (a < prev.length && a < next.length && prev[a] === next[a]) a++;
  let b = 0; while (b < prev.length - a && b < next.length - a && prev[prev.length - 1 - b] === next[next.length - 1 - b]) b++;
  const oldEnd = prev.length - b, d = next.length - prev.length;
  it.runs = normRuns(it.runs.map(r => {
    const mapPos = (p: number, isEnd: boolean) => p <= a ? p : p >= oldEnd ? p + d : isEnd ? a + Math.max(0, next.length - b - a) : a;
    return { ...r, s: mapPos(r.s, false), e: mapPos(r.e, true) };
  }), next.length);
}
/** Applies a style to [s, e) (undefined values clear that style there). */
export function styleRange(it: TextItem, s: number, e: number, st: Partial<TextRun>) {
  if (e <= s) return;
  const out: TextRun[] = [];
  for (const r of it.runs || []) {
    if (r.e <= s || r.s >= e) { out.push(r); continue; }
    if (r.s < s) out.push({ ...r, e: s });
    if (r.e > e) out.push({ ...r, s: e });
  }
  for (const g of segments(it, s, e)) {
    const r: TextRun = { ...(g.r || {}), s: g.s, e: g.e } as TextRun;
    for (const [k, v] of Object.entries(st)) (r as any)[k] = v;
    out.push(r);
  }
  it.runs = normRuns(out, it.text.length);
}

/** The curve a warped text is set along, in the text's own coordinates, for text this wide. */
export function warpPath(it: TextItem, width: number): string | null {
  const w = it.warp; if (!w || !w.bend) return null;
  const base = it.size * 0.85, b = Math.max(-100, Math.min(100, w.bend)) / 100;
  // the text's middle stays where it is: under its anchor for centred text, at half its width otherwise
  const cx = it.align === 'middle' ? 0 : it.align === 'end' ? -width / 2 : width / 2;
  const F = (v: number) => +v.toFixed(2);
  if (w.k === 'wave') {
    const A = b * it.size * 0.7, lam = width / 1.25, x0 = cx - width * 0.65, x1 = cx + width * 0.65, n = 64;
    let d = '';
    for (let k = 0; k <= n; k++) { const x = x0 + (x1 - x0) * k / n; d += (k ? 'L' : 'M') + F(x) + ' ' + F(base - A * Math.sin((2 * Math.PI * (x - cx)) / lam)); }
    return d;
  }
  if (w.k === 'circle') {
    // around a circle: the bend sets how much of it the text covers (100: all the way round)
    const R = width / (2 * Math.PI * Math.max(0.25, Math.abs(b))), cy = b > 0 ? base + R : base - R;
    // starts opposite the text's middle so the middle lands on top (bottom for negative bends)
    if (b > 0) return `M${F(cx)} ${F(cy + R)}A${F(R)} ${F(R)} 0 1 1 ${F(cx)} ${F(cy - R)}A${F(R)} ${F(R)} 0 1 1 ${F(cx)} ${F(cy + R)}`;
    return `M${F(cx)} ${F(cy - R)}A${F(R)} ${F(R)} 0 1 0 ${F(cx)} ${F(cy + R)}A${F(R)} ${F(R)} 0 1 0 ${F(cx)} ${F(cy - R)}`;
  }
  // arc: a rainbow (positive) or a smile (negative), up to a half circle; a bit longer than the text
  const th = Math.abs(b) * Math.PI, R = width / th, L = th * 1.15;
  if (b > 0) {
    const cy = base + R, a0 = -Math.PI / 2 - L / 2, a1 = -Math.PI / 2 + L / 2;
    return `M${F(cx + R * Math.cos(a0))} ${F(cy + R * Math.sin(a0))}A${F(R)} ${F(R)} 0 ${L > Math.PI ? 1 : 0} 1 ${F(cx + R * Math.cos(a1))} ${F(cy + R * Math.sin(a1))}`;
  }
  const cy = base - R, a0 = Math.PI / 2 + L / 2, a1 = Math.PI / 2 - L / 2;
  return `M${F(cx + R * Math.cos(a0))} ${F(cy + R * Math.sin(a0))}A${F(R)} ${F(R)} 0 ${L > Math.PI ? 1 : 0} 0 ${F(cx + R * Math.cos(a1))} ${F(cy + R * Math.sin(a1))}`;
}
