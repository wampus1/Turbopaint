// Effect costumes: custom effects built from steps. An effect costume is a page whose recipe is a chain (really a
// small graph: any step can read any earlier one) of filter operations, compiled into SVG filter primitives
// wherever the custom effect is used, so it costs exactly what the same filter written by hand would. The page's
// own drawing is the "Artwork" input: draw a texture, a light map, a splatter mask or a displacement map with
// every tool, and the effect uses it. Chosen settings can be exposed as controls, so each object using the
// effect gets its own sliders (like a built-in effect), while everything else stays live: edit the costume and
// every object using it updates.
import type { Doc, Page, Effect, FxStep, EffectRecipe, EffectType } from './model';
import { uid } from './model';
import { customFx, docSyncHooks, effectBody, effectDef, EFFECTS, fxMargin, fxReadReach, svgUrl, ParamDef, EffectDef } from './effects';
import { parseColor } from './color';
import { itemSig, jsonEpoch as epochOf } from './fastjson';
import { pageToSVG } from './render';

type Box = { x: number; y: number; w: number; h: number };
interface Ctx { a: string; b: string; r: string; t: (k: string) => string; p: Record<string, number | string>; origin: { x: number; y: number }; box?: Box | null }
export interface OpDef {
  op: string; label: string; group: string; inputs: 0 | 1 | 2; hint: string;
  defaults: Record<string, number | string>; params: ParamDef[];
  build: (c: Ctx) => string;
  reach?: (p: Record<string, number | string>) => number;
}
const R = (key: string, label: string, min: number, max: number, step = 1): ParamDef => ({ key, label, kind: 'range', min, max, step });
const C = (key: string, label: string): ParamDef => ({ key, label, kind: 'color' });
const S = (key: string, label: string, options: string[]): ParamDef => ({ key, label, kind: 'select', options });
const n = (v: unknown) => +(v as number) || 0;
const rgb = (c: string) => { const q = parseColor(c); return { s: `rgb(${q.r | 0},${q.g | 0},${q.b | 0})`, a: q.a }; };
const BLEND_MODES = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn', 'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];
const KERNELS: Record<string, string> = {
  sharpen: '0 -1 0 -1 5 -1 0 -1 0', edges: '-1 -1 -1 -1 8 -1 -1 -1 -1', emboss: '-2 -1 0 -1 1 1 0 1 2', soften: '1 2 1 2 4 2 1 2 1', outline: '1 1 1 1 -8 1 1 1 1',
};

/** Everything a step can do (grouped as in the "Add step" menu). */
export const OPS: OpDef[] = [
  // ---- sources: start something new ----
  { op: 'colour', label: 'Colour fill', group: 'Sources', inputs: 0, hint: 'A flat colour everywhere (combine it with the shape to colour it)', defaults: { color: '#ffcc00', opacity: 1 }, params: [C('color', 'Colour'), R('opacity', 'Opacity', 0, 1, 0.01)],
    build: c => { const k = rgb(String(c.p.color)); return `<feFlood flood-color="${k.s}" flood-opacity="${(n(c.p.opacity) * k.a).toFixed(3)}" result="${c.r}"/>`; } },
  { op: 'noise', label: 'Noise', group: 'Sources', inputs: 0, hint: 'Cloudy (smooth) or turbulent (veiny) noise, grey or coloured', defaults: { kind: 'cloudy', size: 30, detail: 3, seed: 1, colour: 'grey' },
    params: [S('kind', 'Kind', ['cloudy', 'turbulent']), R('size', 'Size', 1, 400, 0.5), R('detail', 'Detail', 1, 8), R('seed', 'Seed', 1, 999), S('colour', 'Colour', ['grey', 'colour'])],
    build: c => `<feTurbulence type="${c.p.kind === 'turbulent' ? 'turbulence' : 'fractalNoise'}" baseFrequency="${(1 / Math.max(1, n(c.p.size))).toFixed(5)}" numOctaves="${Math.round(n(c.p.detail))}" seed="${Math.round(n(c.p.seed))}" result="${c.t('n')}"/>`
      + `<feColorMatrix in="${c.t('n')}" type="matrix" values="${c.p.colour === 'colour' ? '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 0 1' : '1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1'}" result="${c.r}"/>` },
  { op: 'gradient', label: 'Gradient across the object', group: 'Sources', inputs: 0, hint: 'A two-colour gradient over the object (a light map, a fade, a sheen)', defaults: { from: '#ffffff', to: '#000000', angle: 90 }, params: [C('from', 'From'), C('to', 'To'), R('angle', 'Angle', 0, 360)],
    build: c => {
      const b = c.box || { x: c.origin.x, y: c.origin.y, w: 100, h: 100 };
      const a = (n(c.p.angle) * Math.PI) / 180, dx = Math.cos(a) / 2, dy = Math.sin(a) / 2;
      const f = rgb(String(c.p.from)), to = rgb(String(c.p.to));
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 1 1" preserveAspectRatio="none"><defs><linearGradient id="g" x1="${0.5 - dx}" y1="${0.5 - dy}" x2="${0.5 + dx}" y2="${0.5 + dy}"><stop offset="0" stop-color="${f.s}" stop-opacity="${f.a}"/><stop offset="1" stop-color="${to.s}" stop-opacity="${to.a}"/></linearGradient></defs><rect width="1" height="1" fill="url(#g)"/></svg>`;
      return `<feImage href="${svgUrl(svg)}" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" preserveAspectRatio="none" result="${c.r}"/>`;
    } },
  { op: 'artwork', label: 'Artwork (this costume\'s drawing)', group: 'Sources', inputs: 0, hint: 'What you draw on this costume, placed on the object (see Artwork above)', defaults: { opacity: 1 }, params: [R('opacity', 'Opacity', 0, 1, 0.01)],
    build: c => `<feComponentTransfer in="${c.a}" result="${c.r}"><feFuncA type="linear" slope="${n(c.p.opacity)}"/></feComponentTransfer>` },
  // ---- shape ----
  { op: 'blur', label: 'Blur', group: 'Shape', inputs: 1, hint: 'Soften (different across and down for a directional blur)', defaults: { size: 4, stretch: 1 }, params: [R('size', 'Size', 0, 80, 0.25), R('stretch', 'Across ÷ down', 0.05, 20, 0.05)],
    build: c => { const sz = n(c.p.size), k = Math.max(0.05, n(c.p.stretch)); return `<feGaussianBlur in="${c.a}" stdDeviation="${(sz * Math.sqrt(k)).toFixed(2)} ${(sz / Math.sqrt(k)).toFixed(2)}" result="${c.r}"/>`; },
    reach: p => 3.5 * n(p.size) * Math.sqrt(Math.max(n(p.stretch), 1 / Math.max(0.05, n(p.stretch)))) },
  { op: 'offset', label: 'Move', group: 'Shape', inputs: 1, hint: 'Shift the image (shadows, extrusions)', defaults: { dx: 4, dy: 4 }, params: [R('dx', 'Across', -200, 200, 0.5), R('dy', 'Down', -200, 200, 0.5)],
    build: c => `<feOffset in="${c.a}" dx="${n(c.p.dx)}" dy="${n(c.p.dy)}" result="${c.r}"/>`, reach: p => Math.max(Math.abs(n(p.dx)), Math.abs(n(p.dy))) },
  { op: 'grow', label: 'Grow / Shrink', group: 'Shape', inputs: 1, hint: 'Thicken (outlines, borders) or thin the image', defaults: { size: 4 }, params: [R('size', 'Amount (− shrinks)', -60, 60, 0.5)],
    build: c => { const v = n(c.p.size); return `<feMorphology in="${c.a}" operator="${v < 0 ? 'erode' : 'dilate'}" radius="${Math.abs(v)}" result="${c.r}"/>`; }, reach: p => Math.max(0, n(p.size)) },
  { op: 'tint', label: 'Recolour', group: 'Shape', inputs: 1, hint: 'One colour wherever the input is (keeps its transparency)', defaults: { color: '#00e5ff', opacity: 1 }, params: [C('color', 'Colour'), R('opacity', 'Opacity', 0, 1, 0.01)],
    build: c => { const k = rgb(String(c.p.color)); return `<feFlood flood-color="${k.s}" flood-opacity="${(n(c.p.opacity) * k.a).toFixed(3)}" result="${c.t('f')}"/><feComposite in="${c.t('f')}" in2="${c.a}" operator="in" result="${c.r}"/>`; } },
  { op: 'opacity', label: 'Opacity', group: 'Shape', inputs: 1, hint: 'Make the input more transparent', defaults: { amount: 0.5 }, params: [R('amount', 'Opacity', 0, 1, 0.01)],
    build: c => `<feComponentTransfer in="${c.a}" result="${c.r}"><feFuncA type="linear" slope="${n(c.p.amount)}"/></feComponentTransfer>` },
  { op: 'edge', label: 'Edge band', group: 'Shape', inputs: 1, hint: 'Just the rim of the input, inside or outside it (for rims and strokes)', defaults: { size: 3, side: 'inside' }, params: [R('size', 'Width', 0.5, 60, 0.5), S('side', 'Side', ['inside', 'outside', 'both'])],
    build: c => {
      const w = n(c.p.size), side = String(c.p.side);
      const inner = `<feMorphology in="${c.a}" operator="erode" radius="${w}" result="${c.t('e')}"/>`, outer = `<feMorphology in="${c.a}" operator="dilate" radius="${w}" result="${c.t('d')}"/>`;
      if (side === 'inside') return inner + `<feComposite in="${c.a}" in2="${c.t('e')}" operator="out" result="${c.r}"/>`;
      if (side === 'outside') return outer + `<feComposite in="${c.t('d')}" in2="${c.a}" operator="out" result="${c.r}"/>`;
      return inner + outer + `<feComposite in="${c.t('d')}" in2="${c.t('e')}" operator="out" result="${c.r}"/>`;
    }, reach: p => n(p.size) },
  // ---- colour ----
  { op: 'levels', label: 'Levels', group: 'Colour', inputs: 1, hint: 'Darken, brighten, raise contrast (black point, white point, midtones)', defaults: { black: 0, white: 1, gamma: 1 }, params: [R('black', 'Black point', 0, 0.95, 0.01), R('white', 'White point', 0.05, 1, 0.01), R('gamma', 'Midtones', 0.1, 4, 0.01)],
    build: c => { const b = n(c.p.black), w = Math.max(b + 0.01, n(c.p.white)), sl = 1 / (w - b), ic = -b * sl; const f = (ch: string) => `<feFunc${ch} type="linear" slope="${sl.toFixed(3)}" intercept="${ic.toFixed(3)}"/>`; const g = (ch: string) => `<feFunc${ch} type="gamma" amplitude="1" exponent="${(1 / Math.max(0.1, n(c.p.gamma))).toFixed(3)}" offset="0"/>`;
      return `<feComponentTransfer in="${c.a}" result="${c.t('l')}">${f('R')}${f('G')}${f('B')}</feComponentTransfer><feComponentTransfer in="${c.t('l')}" result="${c.r}">${g('R')}${g('G')}${g('B')}</feComponentTransfer>`; } },
  { op: 'channel', label: 'Channel to grey', group: 'Colour', inputs: 1, hint: 'Turn one channel (or the brightness) into a grey image (maps for Displace, masks)', defaults: { from: 'brightness' }, params: [S('from', 'From', ['brightness', 'red', 'green', 'blue', 'alpha'])],
    build: c => { const m: Record<string, string> = { brightness: '0.3 0.59 0.11 0', red: '1 0 0 0', green: '0 1 0 0', blue: '0 0 1 0', alpha: '0 0 0 1' }; const r = m[String(c.p.from)] || m.brightness; return `<feColorMatrix in="${c.a}" type="matrix" values="${r} 0  ${r} 0  ${r} 0  0 0 0 0 1" result="${c.r}"/>`; } },
  { op: 'alphaFrom', label: 'Brightness to transparency', group: 'Colour', inputs: 1, hint: 'Bright stays, dark becomes see-through (or the other way): masks from a drawing', defaults: { invert: 'no' }, params: [S('invert', 'Invert', ['no', 'yes'])],
    build: c => `<feColorMatrix in="${c.a}" type="matrix" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  ${c.p.invert === 'yes' ? '-0.3 -0.59 -0.11 0 1' : '0.3 0.59 0.11 0 0'}" result="${c.r}"/>` },
  { op: 'matrix', label: 'Colour matrix (advanced)', group: 'Colour', inputs: 1, hint: '20 numbers: rows R G B A, columns R G B A + offset', defaults: { values: '1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0' }, params: [{ key: 'values', label: 'Values', kind: 'select', options: [] }],
    build: c => `<feColorMatrix in="${c.a}" type="matrix" values="${String(c.p.values).replace(/[^-\d.\s]/g, ' ')}" result="${c.r}"/>` },
  // ---- combine two inputs ----
  { op: 'blend', label: 'Blend', group: 'Combine', inputs: 2, hint: 'Lay the first input over the second with a blend mode', defaults: { mode: 'multiply' }, params: [S('mode', 'Mode', BLEND_MODES)],
    build: c => `<feBlend in="${c.a}" in2="${c.b}" mode="${c.p.mode}" result="${c.r}"/>` },
  { op: 'composite', label: 'Combine / Mask', group: 'Combine', inputs: 2, hint: 'over: stack; in: first only inside second; out: first outside second; atop; xor', defaults: { op: 'in' }, params: [S('op', 'How', ['over', 'in', 'out', 'atop', 'xor'])],
    build: c => `<feComposite in="${c.a}" in2="${c.b}" operator="${c.p.op}" result="${c.r}"/>` },
  { op: 'mix', label: 'Mix', group: 'Combine', inputs: 2, hint: 'Crossfade between the two inputs', defaults: { amount: 0.5 }, params: [R('amount', 'Amount of first', 0, 1, 0.01)],
    build: c => `<feComposite in="${c.a}" in2="${c.b}" operator="arithmetic" k1="0" k2="${n(c.p.amount)}" k3="${(1 - n(c.p.amount)).toFixed(3)}" k4="0" result="${c.r}"/>` },
  { op: 'arith', label: 'Arithmetic (advanced)', group: 'Combine', inputs: 2, hint: 'k1·A·B + k2·A + k3·B + k4', defaults: { k1: 0, k2: 1, k3: 1, k4: 0 }, params: [R('k1', 'k1', -4, 4, 0.01), R('k2', 'k2', -4, 4, 0.01), R('k3', 'k3', -4, 4, 0.01), R('k4', 'k4', -1, 1, 0.01)],
    build: c => `<feComposite in="${c.a}" in2="${c.b}" operator="arithmetic" k1="${n(c.p.k1)}" k2="${n(c.p.k2)}" k3="${n(c.p.k3)}" k4="${n(c.p.k4)}" result="${c.r}"/>` },
  // ---- distort ----
  { op: 'displace', label: 'Displace', group: 'Distort', inputs: 2, hint: 'Push the first input around by the second (a map: noise, or your artwork)', defaults: { scale: 12, xch: 'R', ych: 'G' }, params: [R('scale', 'Strength', -200, 200, 0.5), S('xch', 'Across from', ['R', 'G', 'B', 'A']), S('ych', 'Down from', ['R', 'G', 'B', 'A'])],
    build: c => `<feDisplacementMap in="${c.a}" in2="${c.b}" scale="${n(c.p.scale)}" xChannelSelector="${c.p.xch}" yChannelSelector="${c.p.ych}" result="${c.r}"/>`, reach: p => Math.abs(n(p.scale)) / 2 },
  { op: 'convolve', label: 'Kernel (sharpen, edges, emboss…)', group: 'Distort', inputs: 1, hint: 'A 3×3 kernel over the input', defaults: { kernel: 'sharpen', strength: 1 }, params: [S('kernel', 'Kernel', Object.keys(KERNELS)), R('strength', 'Strength', 0.1, 6, 0.05)],
    build: c => { const k = KERNELS[String(c.p.kernel)] || KERNELS.sharpen; const sum = k.split(' ').reduce((a, v) => a + +v, 0) || 1; return `<feConvolveMatrix in="${c.a}" order="3" kernelMatrix="${k}" divisor="${(sum / Math.max(0.1, n(c.p.strength))).toFixed(3)}" preserveAlpha="true" result="${c.r}"/>`; }, reach: () => 2 },
  // ---- light ----
  { op: 'diffuse', label: 'Light (matte)', group: 'Light', inputs: 1, hint: 'Lights the input as a bumpy surface (its transparency is the height): blend it over the shape', defaults: { height: 4, angle: 225, elevation: 45, color: '#ffffff' }, params: [R('height', 'Bump height', 0, 40, 0.25), R('angle', 'Light from', 0, 360), R('elevation', 'Light height', 1, 90), C('color', 'Light colour')],
    build: c => `<feDiffuseLighting in="${c.a}" surfaceScale="${n(c.p.height)}" diffuseConstant="1" lighting-color="${rgb(String(c.p.color)).s}" result="${c.r}"><feDistantLight azimuth="${n(c.p.angle)}" elevation="${n(c.p.elevation)}"/></feDiffuseLighting>` },
  { op: 'specular', label: 'Light (shiny)', group: 'Light', inputs: 1, hint: 'Glossy highlights on the input as a bumpy surface: add them over the shape', defaults: { height: 4, angle: 225, elevation: 45, shine: 20, strength: 1, color: '#ffffff' }, params: [R('height', 'Bump height', 0, 40, 0.25), R('angle', 'Light from', 0, 360), R('elevation', 'Light height', 1, 90), R('shine', 'Shininess', 1, 128), R('strength', 'Strength', 0, 4, 0.05), C('color', 'Light colour')],
    build: c => `<feSpecularLighting in="${c.a}" surfaceScale="${n(c.p.height)}" specularConstant="${n(c.p.strength)}" specularExponent="${n(c.p.shine)}" lighting-color="${rgb(String(c.p.color)).s}" result="${c.r}"><feDistantLight azimuth="${n(c.p.angle)}" elevation="${n(c.p.elevation)}"/></feSpecularLighting>` },
  // ---- every built-in effect, as one step ----
  { op: 'fx', label: 'Built-in effect', group: 'Effects', inputs: 1, hint: 'Any of the regular effects, as one step', defaults: { type: 'dropShadow' }, params: [],
    build: c => { const type = String(c.p.type) as EffectType; if (!effectDef(type)) return ''; const e: Effect = { id: 'x', type, on: true, p: { ...effectDef(type).defaults, ...c.p } }; return effectBody(e, c.a, c.r, c.origin, c.box) || ''; },
    reach: p => { const type = String(p.type) as EffectType; if (!effectDef(type)) return 0; const e: Effect = { id: 'x', type, on: true, p: { ...effectDef(type).defaults, ...p } }; return Math.max(fxMargin([e]), fxReadReach([e])); } },
];
export const opDef = (op: string) => OPS.find(o => o.op === op);
/** A step's parameters as shown (built-in effect steps show that effect's own). */
export function stepParams(s: FxStep): ParamDef[] {
  if (s.op === 'fx') { const d = effectDef(String(s.p.type) as EffectType); return d ? d.params : []; }
  return opDef(s.op)?.params || [];
}
export function newStep(op: string, extra: Record<string, number | string> = {}): FxStep {
  const d = opDef(op)!;
  const p = { ...d.defaults, ...extra };
  if (op === 'fx') { const t = String(p.type) as EffectType; Object.assign(p, effectDef(t)?.defaults || {}, extra); }
  return { id: 's' + Math.random().toString(36).slice(2, 7), op, on: true, p };
}

// ---------- compiling ----------
let currentDoc: Doc | null = null;
docSyncHooks.push((doc: Doc) => { currentDoc = doc; });
const pageOf = (id: string): Page | undefined => currentDoc?.pages.find(p => p.id === id && p.effect);

/** The costume's drawing as an image (cached until the drawing changes). */
const artCache = new Map<string, { sig: string; url: string; epoch: number }>();
const artBuilding = new Set<string>();
function artUrl(page: Page): string {
  if (!currentDoc || artBuilding.has(page.id)) return '';
  // within one version of the drawing the costume can't have changed: no need to re-check its drawing (this
  // runs for every object using the effect, on every redraw of it)
  const ep = epochOf(), c0 = artCache.get(page.id);
  if (c0 && ep >= 0 && c0.epoch === ep) return c0.url;
  const sig = page.w + 'x' + page.h + '|' + page.layers.map(l => (l.visible === false ? '-' : l.items.map(itemSig).join(','))).join('|');
  const hit = artCache.get(page.id);
  if (hit && hit.sig === sig) { hit.epoch = ep; return hit.url; }
  artBuilding.add(page.id); // an effect costume using its own effect would otherwise draw itself forever
  try {
    const empty = !page.layers.some(l => l.items.length);
    const url = empty ? '' : svgUrl(pageToSVG(currentDoc, page, { bg: false }));
    artCache.set(page.id, { sig, url, epoch: ep });
    return url;
  } finally { artBuilding.delete(page.id); }
}
/** Which inputs a recipe reads (so only those are prepared). */
function uses(steps: FxStep[], what: string) { return steps.some(s => s.on && (s.in === what || s.in2 === what || (what === 'art' && s.op === 'artwork'))); }

/**
 * The filter primitives for a custom effect: reads `cur` (the object, or the effects before this one in its
 * stack), writes `r`. Step results are named after `r`, so several custom effects can share one filter.
 */
const compiled = new Map<string, string>();
export function compile(page: Page, inst: Record<string, number | string>, cur: string, r: string, origin: { x: number; y: number }, box?: Box | null): string {
  // the same recipe, settings and placement compile to the same primitives (moving an object only changes its
  // transform, not its filter's own coordinates)
  const art = page.effect!.steps.some(st => st.on && (st.op === 'artwork' || st.in === 'art' || st.in2 === 'art')) ? artUrl(page) : '';
  const key = JSON.stringify([page.id, page.w, page.h, page.effect, inst, cur, r, origin, box, art.length, art.slice(-64)]);
  const hit = compiled.get(key); if (hit !== undefined) return hit;
  const out = compile0(page, inst, cur, r, origin, box);
  if (compiled.size > 500) compiled.clear();
  compiled.set(key, out);
  return out;
}
function compile0(page: Page, inst: Record<string, number | string>, cur: string, r: string, origin: { x: number; y: number }, box?: Box | null): string {
  const rec = page.effect!; const steps = rec.steps.filter(s => s.on);
  let s = '';
  const names = new Map<string, string>();
  // inputs on demand: the object's silhouette, and the artwork
  if (uses(steps, 'alpha')) s += `<feColorMatrix in="${cur}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="${r}al"/>`;
  let art = '';
  if (uses(steps, 'art')) {
    const url = artUrl(page);
    if (url) {
      const k = Math.max(0.05, rec.artScale ?? 1), w = page.w * k, h = page.h * k;
      if (rec.art === 'tile') s += `<feImage href="${url}" x="${origin.x}" y="${origin.y}" width="${w}" height="${h}" preserveAspectRatio="none" result="${r}ai"/><feTile in="${r}ai" result="${r}ar"/>`;
      else if (rec.art === 'centre' || !box) { const cx = box ? box.x + box.w / 2 : origin.x + w / 2, cy = box ? box.y + box.h / 2 : origin.y + h / 2; s += `<feImage href="${url}" x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" preserveAspectRatio="none" result="${r}ar"/>`; }
      else s += `<feImage href="${url}" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" preserveAspectRatio="none" result="${r}ar"/>`;
    } else s += `<feFlood flood-opacity="0" result="${r}ar"/>`;
    art = `${r}ar`;
  }
  // exposed controls: this object's own values
  const over = new Map<string, Record<string, number | string>>();
  for (const c of rec.controls) if (inst['c_' + c.id] !== undefined) { const o = over.get(c.step) || {}; o[c.key] = inst['c_' + c.id]; over.set(c.step, o); }
  let prev = cur;
  const resolve = (src: string | undefined, fallback: string) => {
    if (!src || src === 'prev') return fallback;
    if (src === 'shape') return cur;
    if (src === 'alpha') return `${r}al`;
    if (src === 'art') return art || fallback;
    return names.get(src) || fallback;
  };
  steps.forEach((st, k) => {
    const d = opDef(st.op); if (!d) return;
    const name = `${r}s${k}`;
    const a = st.op === 'artwork' ? (art || prev) : resolve(st.in, prev);
    const b = resolve(st.in2, cur);
    const p = { ...st.p, ...(over.get(st.id) || {}) };
    const out = d.build({ a, b, r: name, t: x => name + x, p, origin, box });
    if (!out) return;
    s += out; names.set(st.id, name); prev = name;
  });
  // the result (kept inside the shape when the recipe says so)
  if (rec.clip) s += `<feComposite in="${prev}" in2="${cur}" operator="in" result="${r}"/>`;
  else s += `<feMerge result="${r}"><feMergeNode in="${prev}"/></feMerge>`;
  return s;
}
/** How far a recipe can paint outside the object. */
function reach(page: Page): number {
  return page.effect!.steps.filter(s => s.on).reduce((m, s) => m + (opDef(s.op)?.reach?.(s.p) || 0), 0) + 2;
}

// ---------- hooks used by the effect stack (effects.ts) ----------
customFx.prims = (e, cur, r, origin, box) => { const pg = pageOf(String(e.p.ref)); return pg ? compile(pg, e.p, cur, r, origin, box) : ''; };
customFx.reach = e => { const pg = pageOf(String(e.p.ref)); return pg ? reach(pg) : 0; };
customFx.readReach = e => customFx.reach(e);
customFx.def = (e): EffectDef | null => {
  const pg = pageOf(String(e.p.ref)) || storeDoc()?.pages.find(p => p.id === String(e.p.ref) && p.effect);
  if (!pg) return { type: 'custom', label: 'Missing effect costume', group: 'Stylize', defaults: {}, params: [] };
  const params: ParamDef[] = [], defaults: Record<string, number | string> = {};
  for (const c of pg.effect!.controls) {
    const st = pg.effect!.steps.find(s => s.id === c.step); if (!st) continue;
    const pd = stepParams(st).find(x => x.key === c.key); if (!pd) continue;
    params.push({ ...pd, key: 'c_' + c.id, label: c.label || pd.label });
    defaults['c_' + c.id] = st.p[c.key];
  }
  return { type: 'custom', label: '★ ' + pg.name, group: 'Stylize', defaults, params };
};
customFx.list = () => (storeDoc()?.pages || []).filter(p => p.effect).map(p => ({ id: p.id, name: p.name }));
customFx.make = id => { const d = customFx.def({ id: '', type: 'custom', on: true, p: { ref: id } }); return { id: uid('fx'), type: 'custom', on: true, p: { ref: id, ...(d?.defaults || {}) } }; };
let storeDoc: () => Doc | null = () => currentDoc;
/** The UI points this at the open drawing (menus list effect costumes before anything has rendered). */
export function setDocSource(f: () => Doc) { storeDoc = f; }

// ---------- templates ----------
/** Starting points for a new effect costume. Every one is just steps: open them up to see how they work. */
export function template(name: string): EffectRecipe {
  const st = (op: string, p: Record<string, number | string> = {}, inp?: string, in2?: string): FxStep => ({ ...newStep(op, p), ...(inp ? { in: inp } : {}), ...(in2 ? { in2 } : {}) });
  switch (name) {
    case 'Neon glow': {
      const a = st('tint', { color: '#00e5ff' }, 'shape'), b = st('blur', { size: 3 }, a.id), c = st('blur', { size: 12 }, a.id);
      const d = st('composite', { op: 'over' }, b.id, c.id), e = st('composite', { op: 'over' }, 'shape', d.id);
      return { steps: [a, b, c, d, e], controls: [{ id: 'k1', step: a.id, key: 'color', label: 'Glow colour' }, { id: 'k2', step: c.id, key: 'size', label: 'Glow size' }], art: 'stretch' };
    }
    case 'Sticker': {
      const a = st('grow', { size: 6 }, 'shape'), b = st('tint', { color: '#ffffff' }, a.id), c = st('offset', { dx: 2, dy: 4 }, b.id), d = st('tint', { color: '#000000', opacity: 0.35 }, c.id), e = st('blur', { size: 2 }, d.id);
      const f = st('composite', { op: 'over' }, b.id, e.id), g = st('composite', { op: 'over' }, 'shape', f.id);
      return { steps: [a, b, c, d, e, f, g], controls: [{ id: 'k1', step: a.id, key: 'size', label: 'Border' }, { id: 'k2', step: b.id, key: 'color', label: 'Border colour' }], art: 'stretch' };
    }
    case 'Glossy': {
      const a = st('blur', { size: 4 }, 'alpha'), b = st('specular', { height: 5, shine: 24, strength: 0.9 }, a.id), c = st('composite', { op: 'in' }, b.id, 'shape'), d = st('composite', { op: 'over' }, c.id, 'shape');
      return { steps: [a, b, c, d], controls: [{ id: 'k1', step: b.id, key: 'angle', label: 'Light from' }, { id: 'k2', step: b.id, key: 'strength', label: 'Shine' }], art: 'stretch', clip: true };
    }
    case 'Lit emboss': {
      const a = st('blur', { size: 3 }, 'alpha'), b = st('diffuse', { height: 6 }, a.id), c = st('blend', { mode: 'multiply' }, 'shape', b.id), d = st('composite', { op: 'in' }, c.id, 'shape');
      return { steps: [a, b, c, d], controls: [{ id: 'k1', step: b.id, key: 'angle', label: 'Light from' }, { id: 'k2', step: b.id, key: 'height', label: 'Depth' }], art: 'stretch' };
    }
    case 'Grunge (uses artwork)': {
      // erases the object wherever the costume's drawing is: draw scratches and splats on this costume
      const a = st('artwork', {}), b = st('composite', { op: 'out' }, 'shape', a.id);
      return { steps: [a, b], controls: [{ id: 'k1', step: a.id, key: 'opacity', label: 'Wear' }], art: 'tile', artScale: 1 };
    }
    case 'Texture overlay (uses artwork)': {
      const a = st('artwork', { opacity: 0.6 }), b = st('blend', { mode: 'overlay' }, a.id, 'shape'), c = st('composite', { op: 'in' }, b.id, 'shape');
      return { steps: [a, b, c], controls: [{ id: 'k1', step: a.id, key: 'opacity', label: 'Strength' }, { id: 'k2', step: b.id, key: 'mode', label: 'Blend' }], art: 'tile', artScale: 1 };
    }
    case 'Wobble': {
      const a = st('noise', { kind: 'turbulent', size: 40, detail: 2 }), b = st('displace', { scale: 14 }, 'shape', a.id);
      return { steps: [a, b], controls: [{ id: 'k1', step: b.id, key: 'scale', label: 'Wobble' }, { id: 'k2', step: a.id, key: 'size', label: 'Size' }], art: 'stretch' };
    }
  }
  return { steps: [], controls: [], art: 'stretch' };
}
export const TEMPLATES = ['Neon glow', 'Sticker', 'Glossy', 'Lit emboss', 'Wobble', 'Grunge (uses artwork)', 'Texture overlay (uses artwork)', 'Blank'];
/** Steps that reproduce an object's effect stack (to keep building on it as an effect costume). */
export function recipeFromStack(fx: Effect[]): EffectRecipe {
  const steps: FxStep[] = [];
  for (const e of fx) {
    if (!e.on || e.type === 'custom') continue;
    const s = newStep('fx', { type: e.type, ...e.p });
    steps.push(s);
  }
  return { steps, controls: [], art: 'stretch' };
}
export { EFFECTS };
