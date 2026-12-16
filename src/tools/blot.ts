// Wet brush (watercolour blots): dragging stamps soft, cloud-edged blots of pigment that vary in size, shade and
// shape. Each stroke is one group of blots (enter it to move, recolour or delete single blots). With Paint inside
// on, the group is clipped to the object the stroke starts on, so the blots stay inside it.
import { registerTool, Tool } from './tool';
import { store } from '../store';
import { I } from '../ui/icons';
import { requestOverlay, lastPointer } from '../canvas';
import { brushCursor } from './helpers';
import { inv, ap } from '../geom';
import type { Mat, PNode, Blend } from '../model';
import { PathItem, newPath, newGroup, solid, NONE, GroupItem } from '../model';
import { newModifier } from '../modifiers';
import { newEffect } from '../effects';
import { shade } from '../color';
import { basePaintColor } from '../ops';
import { insideTargetAt, placeInside, InsideTarget } from './inside';

const o = () => store.opts as any;
let seed = 1;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

/** A rotated ellipse as four smooth points. */
function ellipse(cx: number, cy: number, rx: number, ry: number, rot: number): PNode[] {
  const k = 0.5523, c = Math.cos(rot), s = Math.sin(rot);
  const R = (x: number, y: number) => ({ x: x * c - y * s, y: x * s + y * c });
  const node = (px: number, py: number, hx: number, hy: number): PNode => { const p = R(px, py), h = R(hx, hy); return { x: cx + p.x, y: cy + p.y, ix: -h.x, iy: -h.y, ox: h.x, oy: h.y, k: 'smooth' } as PNode; };
  return [node(rx, 0, 0, ry * k), node(0, ry, -rx * k, 0), node(-rx, 0, 0, -ry * k), node(0, -ry, rx * k, 0)];
}
export interface BlotOpts { size: number; vary: number; shadeVary: number; opacity: number; soft: number; edge: 'cloud' | 'round'; blend: Blend }
export const blotDefaults: BlotOpts = { size: 40, vary: 0.5, shadeVary: 0.25, opacity: 0.45, soft: 0.15, edge: 'cloud', blend: 'multiply' };
export function blotOpts(): BlotOpts {
  const q = o();
  return { size: +q.blotSize || blotDefaults.size, vary: q.blotVary ?? blotDefaults.vary, shadeVary: q.blotShade ?? blotDefaults.shadeVary, opacity: q.blotOpacity ?? blotDefaults.opacity, soft: q.blotSoft ?? blotDefaults.soft, edge: q.blotEdge || blotDefaults.edge, blend: q.blotBlend || blotDefaults.blend };
}
/** One blot (a path in the given coordinates) of a base colour. */
export function makeBlot(x: number, y: number, base: string, b: BlotOpts, rand: () => number = rnd, along?: { a: number; len: number; fade?: number }): PathItem {
  const r = (b.size / 2) * (1 - b.vary * 0.6 + rand() * b.vary * 1.2);
  let rx = r * (0.85 + rand() * 0.3), ry = r * (0.55 + rand() * 0.4), rot = rand() * Math.PI;
  // in a stroke: stretched along the way the brush moves, wide enough across to overlap its neighbours
  if (along) { rot = along.a + (rand() - 0.5) * 0.5; ry = Math.max(ry, r * 0.75); rx = Math.max(rx, along.len * 0.5 + ry * 0.6); }
  const col = b.shadeVary > 0 ? shade(base, (rand() * 2 - 1) * b.shadeVary) : base;
  const it = newPath([{ closed: true, pts: ellipse(x, y, rx, ry, rot) }], solid(col), NONE, 0, 'Blot');
  if (b.edge === 'cloud') {
    const c = newModifier('cloud'); Object.assign(c.p, { size: Math.max(2, Math.min(rx, ry) * 0.35), puff: 0.35, vary: 0.6, seed: 1 + Math.floor(rand() * 99) });
    const g = newModifier('roughen'); Object.assign(g.p, { size: Math.max(0.3, Math.min(rx, ry) * 0.09), detail: 6, scales: 3, seed: 1 + Math.floor(rand() * 99) });
    it.mods = [c, g];
  }
  it.opacity = Math.max(0.02, Math.min(1, b.opacity * (0.75 + rand() * 0.5) * (along?.fade ?? 1)));
  if (b.blend !== 'normal') it.blend = b.blend;
  if (b.soft > 0) { const f = newEffect('blur'); f.p.r = +(r * b.soft * 0.5).toFixed(2); it.fx = [f]; }
  return it;
}

let group: GroupItem | null = null, last: { x: number; y: number } | null = null, target: InsideTarget | null = null, P: Mat = [1, 0, 0, 1, 0, 0], base = '#5a4578ff';
function stamp(x: number, y: number, dir?: { x: number; y: number }) {
  if (!group) return;
  const b = blotOpts();
  const l = ap(inv(P), x, y);
  if (!dir) { const j = b.size * 0.25; group.children.push(makeBlot(l.x + (rnd() * 2 - 1) * j, l.y + (rnd() * 2 - 1) * j, base, b)); return; }
  // along a stroke: the blot points the way the brush moves and wanders only a little sideways, so the
  // blots overlap into one wet stroke however fast the brush goes
  const l2 = ap(inv(P), x + dir.x, y + dir.y), dx = l2.x - l.x, dy = l2.y - l.y, len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len, j = (rnd() * 2 - 1) * b.size * 0.1, s = (rnd() - 0.5) * len * 0.3;
  group.children.push(makeBlot(l.x - dx / 2 + nx * j + dx / len * s, l.y - dy / 2 + ny * j + dy / len * s, base, b, rnd, { a: Math.atan2(dy, dx), len, fade: 0.8 }));
}
registerTool({
  id: 'blot', label: 'Wet Brush (watercolour blots)', key: 'shift+o', icon: I.blot, cursor: 'crosshair',
  hint: 'Drag to lay soft, cloud-edged blots of pigment (each stroke is one group of blots) · Turn on Paint inside to keep them inside the object you start on · Uses the Fill colour',
  down(e) {
    seed = (Date.now() % 100000) + 7;
    base = store.fill.t !== 'none' ? basePaintColor(store.fill) : '#5a4578ff';
    target = insideTargetAt(e.sx, e.sy);
    P = store.scope ? store.worldMatrix(store.scope) : [1, 0, 0, 1, 0, 0];
    group = newGroup([], 'Blots');
    if (!target || !placeInside(group, target)) { group.m = [1, 0, 0, 1, 0, 0]; store.scopeContainer().push(group); }
    // blots are made in the group's own coordinates
    P = store.worldMatrix(group.id);
    last = { x: e.x, y: e.y };
    stamp(e.x, e.y);
    store.live();
  },
  move(e) {
    if (!group || !last) return;
    const b = blotOpts(), step = Math.max(1, b.size * 0.4);
    let d = Math.hypot(e.x - last.x, e.y - last.y), added = false;
    while (d >= step) {
      const k = step / d, px = last.x, py = last.y; last = { x: last.x + (e.x - last.x) * k, y: last.y + (e.y - last.y) * k };
      stamp(last.x, last.y, { x: last.x - px, y: last.y - py }); added = true; d -= step;
    }
    if (added) store.live();
    requestOverlay();
  },
  up() {
    if (!group) return;
    const g = group; group = null; last = null; target = null;
    if (!g.children.length) { const f = store.find(g.id); if (f) f.parent.splice(f.index, 1); store.live(); return; }
    store.selection = [];
    store.commit('Wet brush');
  },
  hover() { requestOverlay(); },
  overlay() { return brushCursor(blotOpts().size, lastPointer); },
  cancel() { if (group) { const f = store.find(group.id); if (f) f.parent.splice(f.index, 1); group = null; store.live(); } },
} as Tool);
(window as any).tpBlot = { makeBlot, blotDefaults };
