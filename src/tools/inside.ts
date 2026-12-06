// "Paint inside": strokes clip to the object they start on. The stroke is a separate, editable object placed
// above that object (after any shading already clipped to it) with Clip on, so it shows only inside the object's
// drawn outline (live modifiers included) and moves, recolours or deletes on its own.
import { store } from '../store';
import { hitTest } from '../canvas';
import { mul, inv } from '../geom';
import type { Item, Mat } from '../model';

export interface InsideTarget { id: string }
/** The object a stroke starting at this screen point paints inside (none when Paint inside is off). */
export function insideTargetAt(sx: number, sy: number): InsideTarget | null {
  if (!(store.opts as any).paintInside) return null;
  let id = hitTest(sx, sy, {});
  if (!id) return null;
  let f = store.find(id);
  // painting on shading that's already clipped: paint inside its base
  while (f && f.item.clip && f.index > 0) { f = { ...f, item: f.parent[f.index - 1], index: f.index - 1 }; id = f.item.id; }
  if (!f || f.item.locked || !f.item.visible) return null;
  return { id: f.item.id };
}
/**
 * Puts a new object (made in the current scope's coordinates) inside the target: just above it and the shading
 * already clipped to it, with Clip on. Returns false (nothing done) when the target is gone.
 */
export function placeInside(it: Item, t: InsideTarget | null): boolean {
  if (!t) return false;
  const f = store.find(t.id); if (!f) return false;
  const P = store.scope ? store.worldMatrix(store.scope) : ([1, 0, 0, 1, 0, 0] as Mat);
  it.m = mul(inv(store.parentMatrix(t.id)), mul(P, it.m || [1, 0, 0, 1, 0, 0]));
  it.clip = true;
  let idx = f.index + 1; while (idx < f.parent.length && f.parent[idx].clip) idx++;
  f.parent.splice(idx, 0, it);
  return true;
}
