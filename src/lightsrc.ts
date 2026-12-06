// Light sources: a sun or lamp placed on the page that light effects can link to (instead of each effect keeping
// its own position). Moving the light moves every linked effect: Lighting, Light Rays, Lens Flare, Light Shafts
// and Glow Orb take their position from it; Rim Light, Bevel and a sun Lighting aim at it from each object;
// Drop / Inner / Long Shadow fall away from it.
//
// Effects keep their own settings; linking only overrides the driven ones while drawing (resolveLinks), so an
// unlinked effect is exactly as it was.
import type { Doc, Effect, Mat, Page, Item } from './model';

export interface LightSource { id: string; name: string; x: number; y: number; color: string }

/** Effects that can follow a light source, and what the light drives on them. */
export const LINKABLE: Record<string, 'pos' | 'aim' | 'away' | 'offset'> = {
  light: 'pos', lightRays: 'pos', lensFlare: 'pos', lightShafts: 'pos', glowOrb: 'pos',
  rimLight: 'aim', bevel: 'aim', longShadow: 'away', dropShadow: 'offset', innerShadow: 'offset',
};
/** Settings the light drives (hidden in the panel while linked). */
export function drivenKeys(e: Effect): string[] {
  const k = LINKABLE[e.type];
  if (!k || !e.p.link) return [];
  if (e.type === 'light') return e.p.type === 'sun' ? ['angle'] : ['x', 'y'];
  if (e.type === 'lightRays') return ['x', 'y', 'angle'];
  if (k === 'pos') return ['x', 'y'];
  if (k === 'aim' || k === 'away') return ['angle'];
  return [];
}
const COLOR_KEY: Record<string, string> = { light: 'color', lightRays: 'color', lensFlare: 'color', lightShafts: 'color', glowOrb: 'color', rimLight: 'color' };
export const hasLightColor = (e: Effect) => !!COLOR_KEY[e.type];

export const pageLights = (p: Page | null | undefined): LightSource[] => (p as any)?.lights || [];
export function newLight(p: Page, x = p.w * 0.7, y = p.h * 0.2): LightSource {
  const list: LightSource[] = ((p as any).lights ??= []);
  const l = { id: 'LS' + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 5), name: 'Light ' + (list.length + 1), x: +x.toFixed(1), y: +y.toFixed(1), color: '#fff1d0' };
  list.push(l);
  return l;
}
/** A short signature of a page's lights (part of the render cache key of objects with linked effects). */
export const lightsSig = (p: Page | null | undefined) => pageLights(p).map(l => `${l.id}:${l.x},${l.y},${l.color}`).join(';');
export const fxLinked = (fx: Effect[]) => fx.some(e => e.on && e.p.link);
/** True when the item or anything inside it has a linked effect. */
export function treeLinked(it: Item): boolean {
  if (fxLinked(it.fx)) return true;
  return it.type === 'group' && it.children.some(treeLinked);
}

const ap = (M: number[], x: number, y: number) => ({ x: M[0] * x + M[2] * y + M[4], y: M[1] * x + M[3] * y + M[5] });
function inv(m: number[]): number[] {
  const d = m[0] * m[3] - m[1] * m[2] || 1e-12;
  return [m[3] / d, -m[1] / d, -m[2] / d, m[0] / d, (m[2] * m[5] - m[3] * m[4]) / d, (m[1] * m[4] - m[0] * m[5]) / d];
}
const deg = (r: number) => +(((r * 180) / Math.PI + 360) % 360).toFixed(2);

/**
 * The effects as drawn: linked ones get their driven settings from the light. `W` maps the effect's own space
 * (where `box` is) to the page; `box` is the box effects are placed in. Returns the same array when nothing is linked.
 */
export function resolveLinks(fx: Effect[], lights: LightSource[], W: Mat | number[], box: { x: number; y: number; w: number; h: number } | null): Effect[] {
  if (!lights.length || !fxLinked(fx)) return fx;
  const Wi = inv(W as number[]);
  return fx.map(e => {
    if (!e.on || !e.p.link) return e;
    const L = lights.find(l => l.id === e.p.link); if (!L) return e;
    const kind = LINKABLE[e.type]; if (!kind) return e;
    const q = ap(Wi, L.x, L.y);
    const p: Record<string, number | string> = { ...e.p };
    const b = box || { x: 0, y: 0, w: 1, h: 1 };
    const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
    const toLight = Math.atan2(q.y - cy, q.x - cx);
    const px = +(((q.x - b.x) / (b.w || 1)) * 100).toFixed(2), py = +(((q.y - b.y) / (b.h || 1)) * 100).toFixed(2);
    if (kind === 'pos') {
      if (e.type === 'light' && p.type === 'sun') p.angle = deg(toLight);
      else { p.x = px; p.y = py; }
      if (e.type === 'lightRays') p.angle = deg(toLight + Math.PI);
    } else if (kind === 'aim') p.angle = deg(toLight);
    else if (kind === 'away') p.angle = deg(toLight + Math.PI);
    else if (kind === 'offset') {
      const d = Math.hypot(+p.x || 0, +p.y || 0), a = toLight + (e.type === 'innerShadow' ? 0 : Math.PI);
      p.x = +(Math.cos(a) * d).toFixed(2); p.y = +(Math.sin(a) * d).toFixed(2);
    }
    if (p.linkColor && COLOR_KEY[e.type]) p[COLOR_KEY[e.type]] = L.color.slice(0, 7);
    return { ...e, p };
  });
}

/** The page an item is on and the matrix from its own space to the page (null when not found). */
export function locate(doc: Doc, id: string): { page: Page; W: Mat } | null {
  const mul = (a: number[], b: number[]): Mat => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
  const walk = (items: Item[], M: number[]): Mat | null => {
    for (const it of items) {
      const W = mul(M, it.m);
      if (it.id === id) return W;
      if (it.type === 'group') { const r = walk(it.children, W); if (r) return r; }
    }
    return null;
  };
  for (const page of doc.pages) for (const l of page.layers) { const W = walk(l.items, [1, 0, 0, 1, 0, 0]); if (W) return { page, W }; }
  return null;
}
