// Project resolution: the whole project (every page and everything on it) can be scaled by a ratio.
// Higher resolution = more room for fine detail; Scratch export keeps the original stage size.
import { store } from './store';
import { Item, Effect, Mat } from './model';
import { applyTransform } from './ops';

/** Effect parameters that are distances (scale with the art) or frequencies (scale inversely). */
const DIST: Record<string, string[]> = {
  dropShadow: ['x', 'y', 'blur'], innerShadow: ['x', 'y', 'blur'], bevel: ['depth', 'blur'], longShadow: ['length'],
  outerGlow: ['blur', 'spread'], innerGlow: ['blur'], outline: ['width'], pattern: ['size'], texture: ['scale'],
  edgeWear: ['edge'], stipple: ['scale'], blur: ['r'], motionBlur: ['amount'], distort: ['scale'],
  bloom: ['radius'], lightRays: ['soft'], fog: ['size'], light: ['depth'], rimLight: ['width', 'soft'], lightSpots: ['size', 'soft'], particles: ['size'], lightShafts: ['soft'],
};
const FREQ: Record<string, string[]> = { noise: ['scale'], edgeWear: ['scale'], distort: ['freq'] };

function scaleFx(fx: Effect[], k: number) {
  for (const e of fx) {
    for (const p of DIST[e.type] || []) if (typeof e.p[p] === 'number') e.p[p] = +((e.p[p] as number) * k).toFixed(4);
    for (const p of FREQ[e.type] || []) if (typeof e.p[p] === 'number') e.p[p] = +((e.p[p] as number) / k).toFixed(6);
  }
}
/** Scales an object by k about the origin of its parent space, keeping every effect looking the same. */
function scaleItem(it: Item, k: number) {
  scaleFx(it.fx, k);
  const S: Mat = [k, 0, 0, k, 0, 0];
  const moveOnly = (m: Mat): Mat => [m[0], m[1], m[2], m[3], m[4] * k, m[5] * k];
  switch (it.type) {
    case 'path':
      applyTransform(it, S, true);
      if (it.dash?.length) it.dash = it.dash.map(d => d * k);
      break;
    case 'group':
      // children scale in the group's own space; the group itself only moves
      it.m = moveOnly(it.m);
      it.children.forEach(c => scaleItem(c, k));
      break;
    case 'symbol':
      // the symbol page is scaled too, so the instance only moves
      it.m = moveOnly(it.m);
      break;
    default: {
      const m = it.m;
      it.m = [m[0] * k, m[1] * k, m[2] * k, m[3] * k, m[4] * k, m[5] * k];
    }
  }
}
/** Scales one page and everything on it by k. */
export function scalePage(pg: import('./model').Page, k: number) {
  pg.w = Math.max(1, Math.round(pg.w * k)); pg.h = Math.max(1, Math.round(pg.h * k));
  pg.layers.forEach(l => l.items.forEach(it => scaleItem(it, k)));
  pg.guides?.forEach(g => { g.v *= k; });
}
export const projectRes = () => store.doc.res || 1;
/** Changes the project resolution to `res` (relative to the original 1× size), scaling every page. */
export function setProjectResolution(res: number) {
  const old = projectRes();
  if (!(res > 0) || Math.abs(res - old) < 1e-9) return;
  const k = res / old;
  for (const pg of store.doc.pages) scalePage(pg, k);
  store.doc.res = res;
  store.commit(`Resolution ${res}×`);
  store.emit('pages'); store.emit('fit');
}
