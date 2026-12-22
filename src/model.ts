// Document model for TurboPaint.
// Everything here is plain JSON so it can be snapshotted for undo and saved to disk.

export type Mat = [number, number, number, number, number, number]; // a b c d e f
export const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

export interface Stop { o: number; c: string }
export type Paint =
  | { t: 'none' }
  | { t: 'solid'; c: string }
  | { t: 'linear'; stops: Stop[]; x1: number; y1: number; x2: number; y2: number; gt?: number[] }
  | { t: 'radial'; stops: Stop[]; x1: number; y1: number; x2: number; y2: number; gt?: number[] }
  | PatternPaint;
/**
 * A repeating pattern used as a fill or outline. `id` is a built-in name (e.g. "dots") or "custom:<patternId>".
 * The tile is `s` units wide, rotated by `a` degrees and offset to (x, y) in the item's own coordinates.
 * `c` colours single-colour patterns; `w` is the line weight of built-ins.
 */
export interface PatternPaint { t: 'pattern'; id: string; s: number; a: number; x: number; y: number; c: string; w: number; o?: number }
export const defaultPatternPaint = (): PatternPaint => ({ t: 'pattern', id: 'dots', s: 16, a: 0, x: 0, y: 0, c: '#2b2d42ff', w: 0.3 });
// Gradient coordinates are in objectBoundingBox units (0..1); with `gt` (a gradient spread across several
// objects) they are 0..1 of a shared box, which `gt` maps into the object's own space. For radial, (x1,y1) is the
// centre and the distance to (x2,y2) is the radius.

export type EffectType =
  | 'blur' | 'dropShadow' | 'innerShadow' | 'outerGlow' | 'innerGlow' | 'bevel'
  | 'outline' | 'noise' | 'adjust' | 'posterize' | 'distort' | 'colorOverlay' | 'longShadow' | 'motionBlur' | 'halftone'
  | 'pattern' | 'texture' | 'edgeWear' | 'stipple'
  | 'pixelate' | 'chroma' | 'gradientMap' | 'invert' | 'threshold' | 'edges' | 'sharpen' | 'gooey' | 'custom'
  | 'light' | 'lightRays' | 'bloom' | 'fog' | 'vignette' | 'rimLight' | 'lightSpots' | 'particles' | 'lensFlare' | 'colorGrade' | 'lightShafts' | 'glowOrb' | 'haze' | 'watercolor';
export interface Effect { id: string; type: EffectType; on: boolean; p: Record<string, number | string> }

export interface PNode {
  x: number; y: number;
  ix: number; iy: number; // incoming handle, relative to the point
  ox: number; oy: number; // outgoing handle, relative to the point
  k?: 'corner' | 'smooth' | 'sym' | 'auto';
}
export interface SubPath { closed: boolean; pts: PNode[] }

export type ShapeMeta =
  | { k: 'rect'; w: number; h: number; r: number[] }
  | { k: 'ellipse'; w: number; h: number; /** a slice: start / end angle in degrees (0 = right, clockwise) */ a0?: number; a1?: number; arc?: 'pie' | 'chord' | 'open' }
  | { k: 'polygon'; r: number; n: number; cr: number }
  | { k: 'star'; r: number; ir: number; n: number; cr: number }
  /** pointing right; sh: shaft thickness (share of the height), hl: head length (share of the width) */
  | { k: 'arrow'; w: number; h: number; sh: number; hl: number }
  /** speech bubble: body is the top part, the tail's tip at tx (share of the width) on the bottom edge */
  | { k: 'bubble'; w: number; h: number; tx: number }
  | { k: 'heart'; w: number; h: number };

export type Blend =
  | 'normal' | 'multiply' | 'screen' | 'overlay' | 'darken' | 'lighten' | 'color-dodge' | 'color-burn'
  | 'hard-light' | 'soft-light' | 'difference' | 'exclusion' | 'hue' | 'saturation' | 'color' | 'luminosity';
export const BLENDS: Blend[] = ['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'color-dodge', 'color-burn',
  'hard-light', 'soft-light', 'difference', 'exclusion', 'hue', 'saturation', 'color', 'luminosity'];

interface BaseItem {
  id: string; name: string;
  visible: boolean; locked: boolean;
  opacity: number; blend: Blend;
  m: Mat;
  fx: Effect[];
  clip?: boolean; // clip to the item directly below (alpha mask)
}
export interface PathItem extends BaseItem {
  type: 'path';
  sub: SubPath[];
  fill: Paint; stroke: Paint; sw: number;
  cap: 'butt' | 'round' | 'square'; join: 'miter' | 'round' | 'bevel';
  dash: number[];
  rule: 'nonzero' | 'evenodd';
  shape?: ShapeMeta;
  /** Variable stroke width: multipliers of `sw` along each sub-path (t = 0..1). */
  wp?: { t: number; w: number; l?: number; r?: number }[];
  /** Has arrowhead sub-paths (so it isn't joined onto by the Line tool). */
  arrows?: boolean;
  /** live shape modifiers (modifiers.ts): drawn on top of the path's own outline */
  mods?: { id: string; type: string; on: boolean; p: Record<string, number | string> }[];
  /** arrowheads drawn on this line (so they can be rebuilt when a connector end moves) */
  heads?: { start: boolean; end: boolean; style: string; size: number };
  /** connector ends: attached to a shape at a point in that shape's own coordinates; they follow it */
  conn?: { a?: { id: string; x: number; y: number; wx?: number; wy?: number }; b?: { id: string; x: number; y: number; wx?: number; wy?: number } };
}
/** A styled stretch of a text (characters s … e-1): what it sets overrides the text's own style there. */
export interface TextRun { s: number; e: number; /** weight */ w?: number; i?: boolean; /** underline */ u?: boolean; /** strikethrough */ x?: boolean; /** colour (#rrggbbaa) */ c?: string; /** size (px) */ z?: number; /** font */ f?: string; /** baseline: superscript / subscript */ v?: 'sup' | 'sub' }
export interface TextItem extends BaseItem {
  type: 'text';
  text: string; font: string; size: number; weight: number; italic: boolean;
  align: 'start' | 'middle' | 'end'; ls: number; lh: number;
  fill: Paint; stroke: Paint; sw: number;
  /** set along this path (its id), starting at this share of its length */ onPath?: string; pathStart?: number; /** text box width: lines wrap to fit (0 / unset: no wrapping) */ bw?: number;
  /** styled stretches (bold words, coloured letters…), sorted, not overlapping */ runs?: TextRun[];
  /** fully justified (box text: every line but a paragraph's last fills the box width) */ justify?: boolean;
  /** shown in capitals / small letters / title case (the text itself is kept as typed) */ tcase?: 'upper' | 'lower' | 'title';
  /** bent along a built-in curve (arc, wave or circle) by bend, −100 … 100 */ warp?: { k: 'arc' | 'wave' | 'circle'; bend: number };
}
export interface ImageItem extends BaseItem { type: 'image'; asset: string; w: number; h: number; pixelated?: boolean; /** a paint layer (Paint tool): its pixel size */ paint?: { w: number; h: number } }
export interface GroupItem extends BaseItem { type: 'group'; children: Item[]; morph?: { a: string; b: string; steps: number; /** -1..1: steps bunch towards the first / second shape */ ease?: number; /** path the steps follow */ spine?: string } }
/** A live instance of a symbol page: shows that page's artwork, so editing the page updates every instance. */
export interface SymbolItem extends BaseItem { type: 'symbol'; page: string }
export type Item = PathItem | TextItem | ImageItem | GroupItem | SymbolItem;

export interface Layer {
  id: string; name: string; visible: boolean; locked: boolean;
  opacity: number; blend: Blend; clip?: boolean; collapsed?: boolean;
  /** an adjustment layer: its effects apply to everything below it (its own objects are drawn on top, unaffected) */ adjust?: boolean;
  /** depth haze 0..1: blends the layer towards the page's haze colour (distance) */ depth?: number;
  fx: Effect[];
  items: Item[];
}
export type PatternRepeat = 'grid' | 'brick' | 'halfdrop';
/** `pattern` marks a page as a pattern tile: the editor shows repeats around it and wraps art across its edges. */
export interface Page { id: string; name: string; w: number; h: number; bg: string | null; layers: Layer[]; /** costume rotation centre (Scratch), page units; the page centre if unset */ rc?: { x: number; y: number }; pattern?: { repeat: PatternRepeat; preview?: boolean }; symbol?: boolean; brush?: boolean; /** an effect costume: a recipe of filter steps (its drawing is the Artwork input), used as a custom effect */ effect?: EffectRecipe; guides?: Guide[]; /** perspective guides: vanishing points in page units */ persp?: { vps: { x: number; y: number }[]; on: boolean; /** perspective grid plane, grid step (page units near its origin) and origin */ grid?: 'off' | 'floor' | 'left' | 'right'; gs?: number; origin?: { x: number; y: number } }; /** print setup: real-world size, bleed and safe area */ print?: PrintSpec; /** light sources linked effects follow (lightsrc.ts) */ lights?: { id: string; name: string; x: number; y: number; color: string }[]; /** the colour layers with depth fade into */ haze?: string }
/**
 * Print setup of a page. The page is the trim size plus `bleed` on every side; `ppi` is page units per
 * unit inch (the working detail), `dpi` the output resolution. bleed / safe / radius are in page units.
 */
export interface PrintSpec { unit: 'in' | 'mm' | 'cm'; ppi: number; dpi: number; bleed: number; safe: number; radius: number }
/** A ruler guide: a vertical line at x (o = 'v') or a horizontal line at y (o = 'h'). */
export interface Guide { o: 'v' | 'h'; v: number }
/** A user-made repeating tile. `body` is SVG markup drawn in the `vb` viewBox. */
export interface CustomPattern {
  id: string; name: string; vb: [number, number, number, number]; body: string; colored: boolean;
  /** When set, the tile is drawn live from this page (costume), so editing the page updates every use. */
  page?: string;
  grid?: { n: number; cells: string; shape: 'square' | 'round'; repeat: 'grid' | 'brick' | 'halfdrop' };
}
export interface Doc { version: 1; name: string; pages: Page[]; assets: Record<string, string>; swatches: string[]; patterns?: CustomPattern[]; fonts?: DocFont[]; /** project resolution relative to the original (1×) size */ res?: number }

let idCounter = 0;
export function uid(prefix = 'n'): string {
  idCounter = (idCounter + 1) % 1e6;
  return prefix + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6) + idCounter.toString(36);
}

export const solid = (c: string): Paint => ({ t: 'solid', c });
export const NONE: Paint = { t: 'none' };

function base(name: string) {
  return { id: uid(), name, visible: true, locked: false, opacity: 1, blend: 'normal' as Blend, m: [...IDENTITY] as Mat, fx: [] as Effect[] };
}
export function newPath(sub: SubPath[], fill: Paint, stroke: Paint, sw: number, name = 'Path'): PathItem {
  return { ...base(name), type: 'path', sub, fill, stroke, sw, cap: 'round', join: 'round', dash: [], rule: 'nonzero' };
}
export function newText(text: string, fill: Paint, size = 32): TextItem {
  return { ...base('Text'), type: 'text', text, font: 'Sans Serif', size, weight: 400, italic: false, align: 'start', ls: 0, lh: 1.2, fill, stroke: NONE, sw: 0 };
}
export function newImage(asset: string, w: number, h: number): ImageItem {
  return { ...base('Image'), type: 'image', asset, w, h };
}
export function newGroup(children: Item[], name = 'Group'): GroupItem {
  return { ...base(name), type: 'group', children };
}
export function newLayer(name: string): Layer {
  return { id: uid('L'), name, visible: true, locked: false, opacity: 1, blend: 'normal', fx: [], items: [] };
}
export function newPage(name: string, w = 480, h = 360): Page {
  return { id: uid('P'), name, w, h, bg: null, layers: [newLayer('Layer 1')] };
}
export const DEFAULT_SWATCHES = [
  '#000000ff', '#575e75ff', '#9a9a9aff', '#ffffffff', '#ff4c4cff', '#ff8c1aff', '#ffbf00ff', '#59c059ff',
  '#0fbd8cff', '#5cb1d6ff', '#4c97ffff', '#9966ffff', '#cf63cfff', '#ff6680ff', '#8a5a3cff', '#2b2d42ff'];
export function newDoc(): Doc {
  return { version: 1, name: 'Untitled', pages: [newPage('costume1')], assets: {}, swatches: [...DEFAULT_SWATCHES] };
}

export const FONTS: { label: string; css: string }[] = [
  { label: 'Sans Serif', css: '"Helvetica Neue", Helvetica, Arial, sans-serif' },
  { label: 'Serif', css: 'Georgia, "Times New Roman", serif' },
  { label: 'Monospace', css: '"Cascadia Code", Consolas, "Courier New", monospace' },
  { label: 'Handwriting', css: '"Segoe Print", "Bradley Hand", "Comic Sans MS", cursive' },
  { label: 'Marker', css: '"Marker Felt", "Permanent Marker", Impact, fantasy' },
  { label: 'Rounded', css: '"Arial Rounded MT Bold", "Nunito", "Varela Round", sans-serif' },
  { label: 'Condensed', css: '"Arial Narrow", "Roboto Condensed", sans-serif-condensed, sans-serif' },
  { label: 'Impact', css: 'Impact, Haettenschweiler, "Arial Black", sans-serif' },
];
/** Fonts the user uploaded (stored in the document as data URLs). */
export interface DocFont { name: string; asset: string }
export const userFonts = new Set<string>();
export const fontCss = (label: string) => userFonts.has(label) ? `"${label.replace(/"/g, '')}", "Helvetica Neue", Arial, sans-serif` : (FONTS.find(f => f.label === label) || FONTS[0]).css;
export const allFonts = () => [...FONTS.map(f => f.label), ...[...userFonts].sort()];

export function walkItems(items: Item[], fn: (it: Item, parent: Item[], idx: number) => void | boolean) {
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    if (fn(it, items, i) === false) return false;
    if (it.type === 'group' && walkItems(it.children, fn) === false) return false;
  }
  return true;
}
export function cloneItem<T extends Item>(it: T, freshIds = true): T {
  const c = JSON.parse(JSON.stringify(it)) as T;
  if (freshIds) walkItems([c], x => { x.id = uid(); x.fx.forEach(f => (f.id = uid('fx'))); });
  return c;
}

/** One step of a custom effect: an operation on one or two inputs ("prev", "shape", "alpha", "art" or a step id). */
export interface FxStep { id: string; op: string; on: boolean; in?: string; in2?: string; p: Record<string, number | string> }
/** A step's setting shown as a control wherever the custom effect is used. */
export interface FxControl { id: string; step: string; key: string; label: string }
export interface EffectRecipe {
  steps: FxStep[];
  controls: FxControl[];
  /** how the costume's drawing (the Artwork input) sits on the object */
  art: 'stretch' | 'tile' | 'centre';
  artScale?: number;
  /** keep the result inside the object's shape */
  clip?: boolean;
  /** what the builder previews the effect on */
  preview?: string;
}
