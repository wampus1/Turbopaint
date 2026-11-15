import { store } from '../store';
import { Item, cloneItem } from '../model';
import { Pt, Rect } from '../geom';
import { cursorUpdate } from '../canvas';
import { clipRun } from '../ops';

/** Remembers original item states so a drag can be re-applied from scratch every frame. */
export class LiveEdit {
  orig = new Map<string, string>();
  constructor(public ids: string[]) { ids.forEach(id => { const it = store.get(id); if (it) this.orig.set(id, JSON.stringify(it)); }); }
  reset() {
    for (const [id, json] of this.orig) {
      const f = store.find(id); if (!f) continue;
      f.parent[f.index] = JSON.parse(json);
    }
  }
  original(id: string): Item | null { const j = this.orig.get(id); return j ? JSON.parse(j) : null; }
}

export const sp = (p: Pt) => store.worldToScreen(p);
export function rectScreen(r: Rect) {
  const a = sp({ x: r.x, y: r.y }), b = sp({ x: r.x + r.w, y: r.y + r.h });
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
}
export function setCursor(t: { cursor?: string }, c: string) { if (t.cursor !== c) { t.cursor = c; cursorUpdate(); } }
export function label(x: number, y: number, text: string) {
  const w = text.length * 6.4 + 12;
  return `<g class="ov-label" transform="translate(${x - w / 2} ${y})"><rect width="${w}" height="18" rx="4"/><text x="${w / 2}" y="12.5">${text}</text></g>`;
}
export const fmt = (n: number) => (Math.round(n * 10) / 10).toString();
export function duplicateInPlace(ids: string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    const f = store.find(id); if (!f) continue;
    const run = clipRun(f.parent, f.index);
    const copies = [f.item, ...run].map(x => cloneItem(x));
    f.parent.splice(f.index + 1 + run.length, 0, ...copies);
    out.push(copies[0].id);
  }
  return out;
}
/** With the "return to Select" preference on, switches back to the Select tool. */
export function backToSelect(): boolean {
  if (!store.prefs.returnToSelect || store.tool === 'select') return false;
  store.setTool('select');
  return true;
}
export function brushCursor(size: number, e: Pt | null, cls = 'ov-brush') {
  if (!e) return '';
  const s = sp(e);
  return `<circle cx="${s.x}" cy="${s.y}" r="${Math.max(1, (size / 2) * store.view.zoom)}" class="${cls}"/>`;
}
