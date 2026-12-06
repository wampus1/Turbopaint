import { Effect, EffectType, uid, CustomPattern } from './model';
import { parseColor } from './color';

export interface ParamDef { key: string; label: string; kind: 'range' | 'color' | 'select' | 'check'; min?: number; max?: number; step?: number; options?: string[]; /** shown only when this holds (e.g. spot-light settings for spot lights) */ show?: (p: Record<string, number | string>) => boolean }
export interface EffectDef { type: EffectType; label: string; group: 'Shading' | 'Light' | 'Texture' | 'Stylize' | 'Color' | 'Blur & Distort'; defaults: Record<string, number | string>; params: ParamDef[] }

const R = (key: string, label: string, min: number, max: number, step = 1): ParamDef => ({ key, label, kind: 'range', min, max, step });
const C = (key: string, label: string): ParamDef => ({ key, label, kind: 'color' });
const SEL = (key: string, label: string, options: string[]): ParamDef => ({ key, label, kind: 'select', options });
const when = (d: ParamDef, show: (p: Record<string, number | string>) => boolean): ParamDef => ({ ...d, show });
const lt = (p: Record<string, number | string>) => String(p.type || 'point');
export const PATTERNS = ['dots', 'lines', 'diagonal', 'crosshatch', 'grid', 'checker', 'waves', 'scales', 'bricks', 'triangles'];
export const SURFACES = ['paper', 'canvas', 'wood', 'marble', 'stone', 'brushed metal', 'clouds', 'leather', 'sand'];

export const EFFECTS: EffectDef[] = [
  { type: 'dropShadow', label: 'Drop Shadow', group: 'Shading', defaults: { x: 4, y: 6, blur: 4, color: '#000000', opacity: 0.45 },
    params: [R('x', 'Offset X', -100, 100), R('y', 'Offset Y', -100, 100), R('blur', 'Blur', 0, 60, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'innerShadow', label: 'Inner Shadow', group: 'Shading', defaults: { x: -4, y: -6, blur: 6, color: '#1a1038', opacity: 0.55 },
    params: [R('x', 'Offset X', -100, 100), R('y', 'Offset Y', -100, 100), R('blur', 'Blur', 0, 60, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'bevel', label: 'Bevel & Emboss', group: 'Shading', defaults: { depth: 6, blur: 4, angle: 225, elevation: 40, shadow: 0.7, highlight: 0.7 },
    params: [R('depth', 'Depth', 0, 30, 0.5), R('blur', 'Softness', 0.5, 30, 0.5), R('angle', 'Light angle', 0, 360), R('elevation', 'Altitude', 5, 85), R('shadow', 'Shadow', 0, 1, 0.01), R('highlight', 'Highlight', 0, 1.5, 0.01)] },
  { type: 'longShadow', label: 'Long Shadow', group: 'Shading', defaults: { angle: 45, length: 40, color: '#000000', opacity: 0.3 },
    params: [R('angle', 'Angle', 0, 360), R('length', 'Length', 2, 300), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'outerGlow', label: 'Outer Glow', group: 'Light', defaults: { blur: 8, spread: 1, color: '#ffe066', opacity: 0.8 },
    params: [R('blur', 'Size', 0, 80, 0.5), R('spread', 'Spread', 0, 30, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'innerGlow', label: 'Inner Glow', group: 'Light', defaults: { blur: 8, color: '#ffffff', opacity: 0.7 },
    params: [R('blur', 'Size', 0, 80, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'light', label: 'Lighting', group: 'Light', defaults: { type: 'point', x: 25, y: 15, height: 45, tx: 50, ty: 80, cone: 30, focus: 8, angle: 225, elevation: 35, reach: 0, color: '#fff0d0', strength: 1.25, ambient: 0.3, mode: 'light & shade', relief: 'flat', depth: 3, shine: 0 },
    params: [SEL('type', 'Light', ['point', 'spot', 'sun']),
      when(R('x', 'Light X %', -50, 150), p => lt(p) !== 'sun'), when(R('y', 'Light Y %', -50, 150), p => lt(p) !== 'sun'), when(R('height', 'Light height', 2, 200), p => lt(p) !== 'sun'),
      when(R('tx', 'Aim X %', -50, 150), p => lt(p) === 'spot'), when(R('ty', 'Aim Y %', -50, 150), p => lt(p) === 'spot'), when(R('cone', 'Cone angle', 2, 90), p => lt(p) === 'spot'), when(R('focus', 'Focus', 1, 60), p => lt(p) === 'spot'),
      when(R('angle', 'Sun direction', 0, 360), p => lt(p) === 'sun'), when(R('elevation', 'Sun height', 1, 89), p => lt(p) === 'sun'),
      when(R('reach', 'Reach % (0: no falloff)', 0, 250), p => lt(p) !== 'sun'),
      C('color', 'Light colour'), R('strength', 'Brightness', 0, 3, 0.05),
      SEL('mode', 'Mode', ['light & shade', 'add light', 'coloured glow']), when(R('ambient', 'Shadow level', 0, 1, 0.01), p => !p.mode || p.mode === 'light & shade'),
      SEL('relief', 'Surface', ['flat', 'shape', 'painted']), when(R('depth', 'Relief depth', 0, 30, 0.5), p => p.relief !== 'flat'), R('shine', 'Shine', 0, 2, 0.05)] },
  { type: 'rimLight', label: 'Rim Light', group: 'Light', defaults: { angle: 225, width: 4, soft: 2, color: '#ffe9b8', strength: 1 },
    params: [R('angle', 'Light from', 0, 360), R('width', 'Width', 0.5, 60, 0.5), R('soft', 'Softness', 0, 30, 0.5), C('color', 'Colour'), R('strength', 'Strength', 0, 3, 0.05)] },
  { type: 'lightRays', label: 'Light Rays', group: 'Light', defaults: { x: 50, y: -5, angle: 90, spread: 70, count: 14, length: 110, width: 1, soft: 6, color: '#fff2c4', opacity: 0.5, seed: 3, mode: 'over' },
    params: [R('x', 'Source X %', -50, 150), R('y', 'Source Y %', -50, 150), R('angle', 'Direction', 0, 360), R('spread', 'Spread', 2, 360), R('count', 'Rays', 1, 60), R('length', 'Length %', 10, 250),
      R('width', 'Ray width', 0.1, 4, 0.05), R('soft', 'Softness', 0, 60, 0.5), C('color', 'Colour'), R('opacity', 'Opacity', 0, 1, 0.01), R('seed', 'Seed', 1, 100), SEL('mode', 'Mode', ['over', 'inside', 'screen inside'])] },
  { type: 'bloom', label: 'Bloom (glow of brights)', group: 'Light', defaults: { threshold: 0.65, radius: 10, strength: 0.8 },
    params: [R('threshold', 'Threshold', 0, 0.98, 0.01), R('radius', 'Size', 0.5, 80, 0.5), R('strength', 'Strength', 0, 3, 0.05)] },
  { type: 'fog', label: 'Fog / Mist / Haze', group: 'Light', defaults: { density: 0.6, size: 300, clouds: 1, from: 'bottom', fade: 60, wisps: 0.4, color: '#dfe8f0', seed: 5, mode: 'inside' },
    params: [R('density', 'Density', 0, 1, 0.01), R('clouds', 'Clouds (0: smooth haze)', 0, 1, 0.01), when(R('size', 'Cloud size', 10, 2000, 5), p => p.clouds === undefined || +p.clouds > 0), SEL('from', 'Rises from', ['bottom', 'top', 'left', 'right', 'even']), R('fade', 'Fade %', 5, 100),
      when(R('wisps', 'Wispiness', 0, 1, 0.01), p => p.clouds === undefined || +p.clouds > 0), C('color', 'Colour'), when(R('seed', 'Seed', 1, 100), p => p.clouds === undefined || +p.clouds > 0), SEL('mode', 'Mode', ['inside', 'whole area'])] },
  { type: 'vignette', label: 'Vignette', group: 'Light', defaults: { size: 60, soft: 55, color: '#000000', strength: 0.6, shape: 'oval' },
    params: [R('size', 'Clear centre %', 0, 100), R('soft', 'Softness %', 1, 100), C('color', 'Colour'), R('strength', 'Strength', 0, 1, 0.01), SEL('shape', 'Shape', ['oval', 'round'])] },
  { type: 'lightSpots', label: 'Light Spots (dapples, caustics)', group: 'Light', defaults: { pattern: 'dappled', size: 80, coverage: 0.45, soft: 6, color: '#fff3c8', strength: 0.5, seed: 4, mode: 'inside' },
    params: [SEL('pattern', 'Pattern', ['dappled', 'caustics', 'sparkles']), R('size', 'Size', 2, 800, 1), R('coverage', 'Coverage', 0, 1, 0.01), R('soft', 'Softness', 0, 30, 0.5),
      C('color', 'Colour'), R('strength', 'Strength', 0, 3, 0.05), R('seed', 'Seed', 1, 100), SEL('mode', 'Mode', ['inside', 'whole area'])] },
  { type: 'particles', label: 'Particles (dust, embers, snow…)', group: 'Light', defaults: { kind: 'dust', count: 120, size: 3, vary: 0.6, from: 'everywhere', glow: 1, color: '#fff4d6', opacity: 0.8, seed: 9, mode: 'over' },
    params: [SEL('kind', 'Kind', ['dust', 'embers', 'snow', 'fireflies', 'bokeh', 'stars']), R('count', 'Count', 1, 800), R('size', 'Size', 0.2, 80, 0.1), R('vary', 'Size variety', 0, 1, 0.01),
      SEL('from', 'Gather', ['everywhere', 'bottom', 'top', 'left', 'right', 'centre']), R('glow', 'Glow', 0, 4, 0.05), C('color', 'Colour'), R('opacity', 'Opacity', 0, 1, 0.01), R('seed', 'Seed', 1, 100), SEL('mode', 'Mode', ['over', 'inside'])] },
  { type: 'lensFlare', label: 'Lens Flare', group: 'Light', defaults: { x: 75, y: 20, size: 12, ghosts: 6, streaks: 6, halo: 0.5, rainbow: 0.5, color: '#ffe2a8', intensity: 0.8, seed: 2 },
    params: [R('x', 'Source X %', -50, 150), R('y', 'Source Y %', -50, 150), R('size', 'Size %', 1, 60, 0.5), R('ghosts', 'Ghosts', 0, 16), R('streaks', 'Streaks', 0, 24), R('halo', 'Halo', 0, 1, 0.01),
      R('rainbow', 'Ghost colours', 0, 1, 0.01), C('color', 'Colour'), R('intensity', 'Intensity', 0, 2, 0.05), R('seed', 'Seed', 1, 100)] },
  { type: 'colorGrade', label: 'Colour Grade (split tone)', group: 'Light', defaults: { shadows: '#24325a', highlights: '#ffd39a', balance: 0, strength: 0.5, mode: 'soft light' },
    params: [C('shadows', 'Shadows'), C('highlights', 'Highlights'), R('balance', 'Balance', -1, 1, 0.01), R('strength', 'Strength', 0, 1, 0.01), SEL('mode', 'Mode', ['soft light', 'overlay', 'colour', 'multiply & screen'])] },
  { type: 'outline', label: 'Outline', group: 'Stylize', defaults: { width: 3, color: '#000000', opacity: 1 },
    params: [R('width', 'Width', 0.5, 40, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'pattern', label: 'Pattern / Hatching', group: 'Texture', defaults: { pattern: 'diagonal', mode: 'multiply', size: 16, thickness: 0.22, color: '#2b2d42', opacity: 0.45 },
    params: [SEL('pattern', 'Pattern', PATTERNS), SEL('mode', 'Mode', ['overlay', 'multiply', 'screen', 'cut out', 'knock out', 'tile colours']), R('size', 'Size', 4, 200, 0.5), R('thickness', 'Weight', 0.05, 0.95, 0.01), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'texture', label: 'Surface Texture', group: 'Texture', defaults: { surface: 'paper', blend: 'overlay', scale: 2, strength: 0.4, contrast: 1.2, detail: 2, seed: 2 },
    params: [SEL('surface', 'Surface', SURFACES), SEL('blend', 'Blend', ['overlay', 'multiply', 'soft-light', 'screen', 'luminosity']), R('scale', 'Scale', 0.1, 8, 0.05), R('strength', 'Strength', 0, 1, 0.01), R('contrast', 'Contrast', 0.2, 4, 0.05), R('detail', 'Detail', 1, 6, 1), R('seed', 'Seed', 1, 100)] },
  { type: 'edgeWear', label: 'Edge Wear / Chalk', group: 'Texture', defaults: { amount: 0.5, edge: 4, scale: 0.05, seed: 4 },
    params: [R('amount', 'Amount', 0, 1, 0.01), R('edge', 'Edge depth', 0.5, 40, 0.5), R('scale', 'Grain', 0.005, 0.6, 0.005), R('seed', 'Seed', 1, 100)] },
  { type: 'stipple', label: 'Stipple / Dissolve', group: 'Texture', defaults: { density: 0.5, scale: 1.4, seed: 7 },
    params: [R('density', 'Density', 0, 1, 0.01), R('scale', 'Dot size', 0.05, 2, 0.01), R('seed', 'Seed', 1, 100)] },
  { type: 'noise', label: 'Grain / Noise', group: 'Texture', defaults: { amount: 0.18, scale: 0.55, seed: 1 },
    params: [R('amount', 'Amount', 0, 1, 0.01), R('scale', 'Fineness', 0.05, 3, 0.01), R('seed', 'Seed', 1, 100)] },
  { type: 'posterize', label: 'Posterize', group: 'Stylize', defaults: { levels: 4 }, params: [R('levels', 'Levels', 2, 16)] },
  { type: 'colorOverlay', label: 'Color Overlay', group: 'Color', defaults: { color: '#ff4c4c', opacity: 0.5 },
    params: [C('color', 'Color'), R('opacity', 'Strength', 0, 1, 0.01)] },
  { type: 'adjust', label: 'Adjust Color', group: 'Color', defaults: { hue: 0, sat: 1, bright: 1, contrast: 1 },
    params: [R('hue', 'Hue', -180, 180), R('sat', 'Saturation', 0, 3, 0.01), R('bright', 'Brightness', 0, 3, 0.01), R('contrast', 'Contrast', 0, 3, 0.01)] },
  { type: 'blur', label: 'Gaussian Blur', group: 'Blur & Distort', defaults: { r: 3 }, params: [R('r', 'Radius', 0, 60, 0.25)] },
  { type: 'motionBlur', label: 'Motion Blur', group: 'Blur & Distort', defaults: { angle: 0, amount: 8 }, params: [R('angle', 'Angle', 0, 180), R('amount', 'Amount', 0, 80, 0.5)] },
  { type: 'pixelate', label: 'Pixelate', group: 'Stylize', defaults: { size: 8 }, params: [R('size', 'Block size', 2, 80, 1)] },
  { type: 'halftone', label: 'Halftone', group: 'Stylize', defaults: { size: 8, angle: '45°', color: '#1a1038', mode: 'dots only' },
    params: [R('size', 'Dot spacing', 3, 60, 0.5), SEL('angle', 'Screen', ['0°', '45°']), C('color', 'Ink'), SEL('mode', 'Mode', ['dots only', 'over colour'])] },
  { type: 'chroma', label: 'Chromatic Aberration', group: 'Stylize', defaults: { amount: 3, angle: 0 }, params: [R('amount', 'Split', 0, 40, 0.25), R('angle', 'Angle', 0, 360)] },
  { type: 'edges', label: 'Line Art (edges)', group: 'Stylize', defaults: { strength: 1, mode: 'line art', color: '#1a1038' },
    params: [R('strength', 'Strength', 0.2, 6, 0.05), SEL('mode', 'Mode', ['line art', 'glowing edges']), C('color', 'Line colour')] },
  { type: 'gooey', label: 'Gooey Merge', group: 'Stylize', defaults: { blur: 6, hard: 18 }, params: [R('blur', 'Melt', 0.5, 40, 0.5), R('hard', 'Edge hardness', 4, 60, 1)] },
  { type: 'gradientMap', label: 'Gradient Map', group: 'Color', defaults: { dark: '#1a1038', mid: '#c2185b', light: '#ffe066' },
    params: [C('dark', 'Shadows'), C('mid', 'Midtones'), C('light', 'Highlights')] },
  { type: 'threshold', label: 'Threshold (ink)', group: 'Color', defaults: { level: 0.5, dark: '#000000', light: '#ffffff' },
    params: [R('level', 'Level', 0.02, 0.98, 0.01), C('dark', 'Dark'), C('light', 'Light')] },
  { type: 'invert', label: 'Invert', group: 'Color', defaults: {}, params: [] },
  { type: 'sharpen', label: 'Sharpen', group: 'Blur & Distort', defaults: { amount: 0.6 }, params: [R('amount', 'Amount', 0, 3, 0.05)] },
  { type: 'distort', label: 'Roughen / Wave', group: 'Blur & Distort', defaults: { scale: 8, freq: 0.03, octaves: 2, seed: 3 },
    params: [R('scale', 'Strength', 0, 80, 0.5), R('freq', 'Frequency', 0.002, 0.3, 0.001), R('octaves', 'Detail', 1, 6), R('seed', 'Seed', 1, 100)] },
];
export const effectDef = (t: EffectType) => EFFECTS.find(e => e.type === t)!;
/** An effect's definition (custom effects get theirs from their effect costume: its exposed controls). */
export const fxDef = (e: Effect): EffectDef => (e.type === 'custom' ? customFx.def(e) : effectDef(e.type)) || { type: e.type, label: 'Unknown effect', group: 'Stylize', defaults: {}, params: [] };
export function newEffect(t: EffectType): Effect { return { id: uid('fx'), type: t, on: true, p: { ...effectDef(t).defaults } }; }

const n = (v: unknown) => +(v as number) || 0;
function flood(color: string, opacity: number, result: string) {
  const c = parseColor(color);
  return `<feFlood flood-color="rgb(${c.r|0},${c.g|0},${c.b|0})" flood-opacity="${(opacity * c.a).toFixed(3)}" result="${result}"/>`;
}

/** Returns filter primitive markup for a chain of effects, or '' when nothing is active. */
/** How far (in the object's own units) an effect chain can paint outside the object. */
export function fxMargin(act: Effect[]): number {
  let m = 0;
  for (const e of act) {
    const p = e.p;
    switch (e.type) {
      case 'blur': m += 3.5 * n(p.r); break;
      case 'motionBlur': m += 3.5 * n(p.amount); break;
      case 'dropShadow': m += 3.5 * n(p.blur) + Math.max(Math.abs(n(p.x)), Math.abs(n(p.y))); break;
      case 'longShadow': m += n(p.length); break;
      case 'outerGlow': m += n(p.spread) + 3.5 * n(p.blur); break;
      case 'outline': m += n(p.width); break;
      case 'distort': m += n(p.scale); break;
      case 'bevel': m += 3.5 * n(p.blur); break;
      case 'chroma': m += n(p.amount); break;
      case 'gooey': m += 3.5 * n(p.blur); break;
      case 'pixelate': m += n(p.size); break;
      case 'bloom': m += 3.5 * n(p.radius); break;
      case 'lightRays': m += 3 * n(p.soft); break;
      case 'custom': m += customFx.reach(e); break;
      default: break; // inner effects, colour changes and textures stay inside the shape
    }
  }
  return m + 2;
}
/**
 * How far an effect chain READS around each pixel: inner effects stay inside the shape (no margin above),
 * but an inner shadow or bevel blurs the shape, so a pixel's result depends on everything within that blur
 * (and offset). Clipping the effect's region any tighter than this changes the result near the clip edge
 * (e.g. an inner shadow appearing along tile borders).
 */
export function fxReadReach(act: Effect[]): number {
  let m = 0;
  for (const e of act) {
    const p = e.p;
    switch (e.type) {
      case 'innerShadow': m += 3.5 * n(p.blur) + Math.max(Math.abs(n(p.x)), Math.abs(n(p.y))); break;
      case 'innerGlow': m += 3.5 * n(p.blur); break;
      case 'bevel': m += 3.5 * n(p.blur) + n(p.depth); break;
      case 'edgeWear': m += n(p.edge) * 2; break;
      case 'edges': case 'sharpen': m += 2; break;
      case 'pixelate': m += n(p.size); break;
      case 'light': if (p.relief !== 'flat') m += n(p.depth) + 8; break;
      case 'rimLight': m += n(p.width) + 3.5 * n(p.soft); break;
      case 'bloom': m += 3.5 * n(p.radius); break;
      case 'custom': m += customFx.readReach(e); break;
      default: break;
    }
  }
  return Math.max(m + 2, fxMargin(act));
}
/** Filter primitives for one effect: reads `cur`, writes its result to `r` (null: unknown effect). */
export function effectBody(e: Effect, cur: string, r: string, origin = { x: 0, y: 0 }, box?: { x: number; y: number; w: number; h: number } | null): string | null {
  const p = e.p, t = (k: string) => `${r}${k}`;
  let s = '';
    switch (e.type) {
    case 'blur': s += `<feGaussianBlur in="${cur}" stdDeviation="${n(p.r)}" result="${r}"/>`; break;
    case 'light': case 'lightRays': case 'fog': case 'vignette': case 'bloom': case 'rimLight': case 'lightSpots': case 'particles': case 'lensFlare': case 'colorGrade': s += lightBody(e, cur, r, box); break;
    case 'motionBlur': {
      const a = (n(p.angle) * Math.PI) / 180, am = n(p.amount);
      s += `<feGaussianBlur in="${cur}" stdDeviation="${(Math.abs(Math.cos(a)) * am).toFixed(2)} ${(Math.abs(Math.sin(a)) * am).toFixed(2)}" result="${r}"/>`; break;
    }
    case 'dropShadow':
      // the browser's native drop shadow: by definition the same as flood → composite → blur → offset → merge,
      // but done in one optimised step
      { const c = parseColor(p.color as string);
        s += `<feDropShadow in="${cur}" dx="${n(p.x)}" dy="${n(p.y)}" stdDeviation="${n(p.blur)}" flood-color="rgb(${c.r | 0},${c.g | 0},${c.b | 0})" flood-opacity="${(n(p.opacity) * c.a).toFixed(3)}" result="${r}"/>`; }
      break;
    case 'longShadow': {
      const a = (n(p.angle) * Math.PI) / 180, L = n(p.length), steps = Math.min(48, Math.max(4, Math.round(L / 2)));
      s += flood(p.color as string, 1, t('f')) + `<feComposite in="${t('f')}" in2="${cur}" operator="in" result="${t('c')}"/>`;
      let nodes = '';
      for (let k = 1; k <= steps; k++) {
        const d = (L * k) / steps;
        s += `<feOffset in="${t('c')}" dx="${(Math.cos(a) * d).toFixed(2)}" dy="${(Math.sin(a) * d).toFixed(2)}" result="${t('o' + k)}"/>`;
        nodes += `<feMergeNode in="${t('o' + k)}"/>`;
      }
      s += `<feMerge result="${t('m')}">${nodes}</feMerge><feComponentTransfer in="${t('m')}" result="${t('a')}"><feFuncA type="linear" slope="${n(p.opacity)}"/></feComponentTransfer>`
        + `<feMerge result="${r}"><feMergeNode in="${t('a')}"/><feMergeNode in="${cur}"/></feMerge>`; break;
    }
    case 'innerShadow':
    case 'innerGlow': {
      const dx = e.type === 'innerShadow' ? n(p.x) : 0, dy = e.type === 'innerShadow' ? n(p.y) : 0;
      const blur = e.type === 'innerShadow' ? n(p.blur) : n(p.blur);
      s += flood(p.color as string, n(p.opacity), t('f')) + `<feComposite in="${t('f')}" in2="${cur}" operator="out" result="${t('inv')}"/>`
        + `<feOffset in="${t('inv')}" dx="${dx}" dy="${dy}" result="${t('o')}"/><feGaussianBlur in="${t('o')}" stdDeviation="${blur}" result="${t('b')}"/>`
        + `<feComposite in="${t('b')}" in2="${cur}" operator="in" result="${t('c')}"/>`
        + `<feMerge result="${r}"><feMergeNode in="${cur}"/><feMergeNode in="${t('c')}"/></feMerge>`; break;
    }
    case 'outerGlow':
      s += `<feMorphology in="${cur}" operator="dilate" radius="${n(p.spread)}" result="${t('d')}"/>` + flood(p.color as string, n(p.opacity), t('f'))
        + `<feComposite in="${t('f')}" in2="${t('d')}" operator="in" result="${t('c')}"/><feGaussianBlur in="${t('c')}" stdDeviation="${n(p.blur)}" result="${t('b')}"/>`
        + `<feMerge result="${r}"><feMergeNode in="${t('b')}"/><feMergeNode in="${cur}"/></feMerge>`; break;
    case 'outline':
      s += `<feMorphology in="${cur}" operator="dilate" radius="${n(p.width)}" result="${t('d')}"/>` + flood(p.color as string, n(p.opacity), t('f'))
        + `<feComposite in="${t('f')}" in2="${t('d')}" operator="in" result="${t('c')}"/>`
        + `<feMerge result="${r}"><feMergeNode in="${t('c')}"/><feMergeNode in="${cur}"/></feMerge>`; break;
    case 'bevel': {
      const el = n(p.elevation), k = 1 / Math.max(0.05, Math.sin((el * Math.PI) / 180));
      const sh = n(p.shadow);
      s += `<feColorMatrix in="${cur}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="${t('al')}"/>`
        + `<feGaussianBlur in="${t('al')}" stdDeviation="${n(p.blur)}" result="${t('bl')}"/>`
        + `<feDiffuseLighting in="${t('bl')}" surfaceScale="${n(p.depth)}" diffuseConstant="1" lighting-color="#fff" result="${t('dl')}"><feDistantLight azimuth="${n(p.angle)}" elevation="${el}"/></feDiffuseLighting>`
        + `<feComponentTransfer in="${t('dl')}" result="${t('dn')}"><feFuncR type="linear" slope="${(k * sh).toFixed(3)}" intercept="${(1 - sh).toFixed(3)}"/><feFuncG type="linear" slope="${(k * sh).toFixed(3)}" intercept="${(1 - sh).toFixed(3)}"/><feFuncB type="linear" slope="${(k * sh).toFixed(3)}" intercept="${(1 - sh).toFixed(3)}"/></feComponentTransfer>`
        + `<feBlend in="${cur}" in2="${t('dn')}" mode="multiply" result="${t('mu')}"/>`
        + `<feSpecularLighting in="${t('bl')}" surfaceScale="${n(p.depth)}" specularConstant="${n(p.highlight)}" specularExponent="18" lighting-color="#fff" result="${t('sp')}"><feDistantLight azimuth="${n(p.angle)}" elevation="${el}"/></feSpecularLighting>`
        + `<feComposite in="${t('mu')}" in2="${t('sp')}" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="${t('ad')}"/>`
        + `<feComposite in="${t('ad')}" in2="${cur}" operator="in" result="${r}"/>`; break;
    }
    case 'noise': {
      const a = n(p.amount);
      s += `<feTurbulence type="fractalNoise" baseFrequency="${n(p.scale)}" numOctaves="2" seed="${n(p.seed)}" stitchTiles="stitch" result="${t('t')}"/>`
        + `<feColorMatrix in="${t('t')}" type="matrix" values="0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0 0 0 0 1" result="${t('g')}"/>`
        + `<feComposite in="${t('g')}" in2="${cur}" operator="in" result="${t('gi')}"/>`
        + `<feComposite in="${cur}" in2="${t('gi')}" operator="arithmetic" k1="0" k2="1" k3="${a}" k4="${(-a / 2).toFixed(3)}" result="${t('ar')}"/>`
        + `<feComposite in="${t('ar')}" in2="${cur}" operator="in" result="${r}"/>`; break;
    }
    case 'posterize': {
      const L = Math.max(2, Math.round(n(p.levels)));
      const tv = Array.from({ length: L }, (_, k) => (k / (L - 1)).toFixed(3)).join(' ');
      s += `<feComponentTransfer in="${cur}" result="${r}"><feFuncR type="discrete" tableValues="${tv}"/><feFuncG type="discrete" tableValues="${tv}"/><feFuncB type="discrete" tableValues="${tv}"/></feComponentTransfer>`; break;
    }
    case 'adjust': {
      const c = n(p.contrast), b = n(p.bright);
      const sl = (c * b).toFixed(3), ic = (0.5 - 0.5 * c).toFixed(3);
      s += `<feColorMatrix in="${cur}" type="hueRotate" values="${n(p.hue)}" result="${t('h')}"/><feColorMatrix in="${t('h')}" type="saturate" values="${n(p.sat)}" result="${t('s')}"/>`
        + `<feComponentTransfer in="${t('s')}" result="${r}"><feFuncR type="linear" slope="${sl}" intercept="${ic}"/><feFuncG type="linear" slope="${sl}" intercept="${ic}"/><feFuncB type="linear" slope="${sl}" intercept="${ic}"/></feComponentTransfer>`; break;
    }
    case 'colorOverlay': {
      const o = n(p.opacity);
      s += flood(p.color as string, 1, t('f')) + `<feComposite in="${t('f')}" in2="${cur}" operator="in" result="${t('c')}"/>`
        + `<feComposite in="${t('c')}" in2="${cur}" operator="arithmetic" k1="0" k2="${o}" k3="${1 - o}" k4="0" result="${r}"/>`; break;
    }
    case 'pattern': {
      const size = Math.max(1, n(p.size)), url = patternTile(String(p.pattern), size, n(p.thickness));
      const sh = size * patternAspect(String(p.pattern));
      // the tile must sit inside the filter region, so anchor it to the element's own bounds
      const tx = Math.floor(origin.x / size) * size, ty = Math.floor(origin.y / sh) * sh;
      s += `<feImage href="${url}" x="${tx}" y="${ty}" width="${size}" height="${sh}" preserveAspectRatio="none" result="${t('i')}"/><feTile in="${t('i')}" result="${t('t')}"/>`;
      const mode = String(p.mode);
      if (mode === 'tile colours') {
        s += `<feComponentTransfer in="${t('t')}" result="${t('o')}"><feFuncA type="linear" slope="${n(p.opacity)}"/></feComponentTransfer>`
          + `<feComposite in="${t('o')}" in2="${cur}" operator="in" result="${t('pc')}"/><feMerge result="${r}"><feMergeNode in="${cur}"/><feMergeNode in="${t('pc')}"/></feMerge>`;
        break;
      }
      if (mode === 'cut out') { s += `<feComposite in="${cur}" in2="${t('t')}" operator="in" result="${r}"/>`; break; }
      if (mode === 'knock out') { s += `<feComposite in="${cur}" in2="${t('t')}" operator="out" result="${r}"/>`; break; }
      s += flood(p.color as string, n(p.opacity), t('f')) + `<feComposite in="${t('f')}" in2="${t('t')}" operator="in" result="${t('p')}"/><feComposite in="${t('p')}" in2="${cur}" operator="in" result="${t('pc')}"/>`;
      if (mode === 'overlay') s += `<feMerge result="${r}"><feMergeNode in="${cur}"/><feMergeNode in="${t('pc')}"/></feMerge>`;
      else s += `<feBlend in="${t('pc')}" in2="${cur}" mode="${mode}" result="${t('b')}"/><feComposite in="${t('b')}" in2="${cur}" operator="in" result="${r}"/>`;
      break;
    }
    case 'texture': {
      const sf = SURFACE[String(p.surface)] || SURFACE.paper, sc = Math.max(0.05, n(p.scale));
      const freq = sf.f.map(v => (v / sc).toFixed(5)).join(' ');
      const c = n(p.contrast), st = n(p.strength);
      s += `<feTurbulence type="${sf.t}" baseFrequency="${freq}" numOctaves="${Math.max(1, Math.min(sf.o, Math.round(n(p.detail) || sf.o)))}" seed="${n(p.seed)}" result="${t('n')}"/>`
        + `<feColorMatrix in="${t('n')}" type="matrix" values="1 0 0 0 0  1 0 0 0 0  1 0 0 0 0  0 0 0 0 1" result="${t('g')}"/>`;
      let g = t('g');
      if (sf.table) { s += `<feComponentTransfer in="${g}" result="${t('bd')}"><feFuncR type="table" tableValues="${sf.table}"/><feFuncG type="table" tableValues="${sf.table}"/><feFuncB type="table" tableValues="${sf.table}"/></feComponentTransfer>`; g = t('bd'); }
      s += `<feComponentTransfer in="${g}" result="${t('c')}"><feFuncR type="linear" slope="${c}" intercept="${(0.5 - 0.5 * c).toFixed(3)}"/><feFuncG type="linear" slope="${c}" intercept="${(0.5 - 0.5 * c).toFixed(3)}"/><feFuncB type="linear" slope="${c}" intercept="${(0.5 - 0.5 * c).toFixed(3)}"/></feComponentTransfer>`
        + `<feComposite in="${t('c')}" in2="${cur}" operator="in" result="${t('gi')}"/>`
        + `<feBlend in="${t('gi')}" in2="${cur}" mode="${String(p.blend)}" result="${t('bl')}"/>`
        + `<feComposite in="${t('bl')}" in2="${cur}" operator="arithmetic" k1="0" k2="${st}" k3="${(1 - st).toFixed(3)}" k4="0" result="${t('mx')}"/>`
        + `<feComposite in="${t('mx')}" in2="${cur}" operator="in" result="${r}"/>`;
      break;
    }
    case 'edgeWear': {
      const a = n(p.amount);
      s += `<feColorMatrix in="${cur}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="${t('a')}"/>`
        + `<feGaussianBlur in="${t('a')}" stdDeviation="${n(p.edge)}" result="${t('ab')}"/>`
        + `<feTurbulence type="fractalNoise" baseFrequency="${n(p.scale)}" numOctaves="3" seed="${n(p.seed)}" result="${t('n')}"/>`
        + `<feColorMatrix in="${t('n')}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 0 0 0 0" result="${t('na')}"/>`
        + `<feComposite in="${t('ab')}" in2="${t('na')}" operator="arithmetic" k1="0" k2="1" k3="${(a * 1.4).toFixed(3)}" k4="${(-a * 0.7).toFixed(3)}" result="${t('s')}"/>`
        + `<feComponentTransfer in="${t('s')}" result="${t('m')}"><feFuncA type="linear" slope="14" intercept="-6.6"/></feComponentTransfer>`
        + `<feComposite in="${cur}" in2="${t('m')}" operator="in" result="${r}"/>`;
      break;
    }
    case 'stipple': {
      const d = n(p.density);
      s += `<feTurbulence type="fractalNoise" baseFrequency="${(1 / Math.max(0.02, n(p.scale))).toFixed(3)}" numOctaves="1" seed="${n(p.seed)}" result="${t('n')}"/>`
        + `<feColorMatrix in="${t('n')}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  1 0 0 0 0" result="${t('na')}"/>`
        + `<feComponentTransfer in="${t('na')}" result="${t('m')}"><feFuncA type="linear" slope="24" intercept="${(-24 * (1 - d) + 12 - 12).toFixed(2)}"/></feComponentTransfer>`
        + `<feComposite in="${cur}" in2="${t('m')}" operator="in" result="${r}"/>`;
      break;
    }
    case 'pixelate': {
      // a 1-pixel sample in the middle of every block, tiled, then grown to fill the block (blocks line up
      // with the object, so every tile of a big drawing agrees)
      const sz = Math.max(2, n(p.size)), hz = sz / 2;
      const ox = Math.floor(origin.x / sz) * sz, oy = Math.floor(origin.y / sz) * sz;
      s += `<feFlood x="${ox + hz}" y="${oy + hz}" width="1" height="1" flood-color="#000" result="${t('f')}"/>`
        + `<feComposite in="${t('f')}" in2="${t('f')}" x="${ox}" y="${oy}" width="${sz}" height="${sz}" operator="over" result="${t('c')}"/>`
        + `<feTile in="${t('c')}" result="${t('t')}"/><feComposite in="${cur}" in2="${t('t')}" operator="in" result="${t('s')}"/>`
        + `<feMorphology in="${t('s')}" operator="dilate" radius="${hz.toFixed(2)}" result="${t('d')}"/>`
        + `<feComposite in="${t('d')}" in2="${cur}" operator="in" result="${r}"/>`; break;
    }
    case 'halftone': {
      // a dot screen: ink where the dot's falloff is brighter than the picture; the 45° screen is a
      // diamond-arranged tile
      // 45°: a tile twice the spacing wide with two dots, both wholly inside it (dots cut by the tile's edge
      // leave seams); 0°: one centred dot. Dots never overlap (overlapping falloffs would draw rings).
      const sz = Math.max(3, n(p.size)), diag = String(p.angle) === '45°', T = diag ? sz * Math.SQRT2 : sz;
      const dot = (cx: number, cy: number, rr: number) => `<circle cx="${cx}" cy="${cy}" r="${rr}" fill="url(#g)"/>`;
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(T * 4)}" height="${Math.round(T * 4)}" viewBox="0 0 ${T} ${T}"><defs><radialGradient id="g"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient></defs><rect width="${T}" height="${T}"/>${diag ? dot(T / 4, T / 4, T / 4) + dot((3 * T) / 4, (3 * T) / 4, T / 4) : dot(T / 2, T / 2, T / 2)}</svg>`;
      const ox = Math.floor(origin.x / T) * T, oy = Math.floor(origin.y / T) * T;
      const ink = parseColor(String(p.color));
      s += `<feImage href="${svgUrl(svg)}" x="${ox}" y="${oy}" width="${T}" height="${T}" preserveAspectRatio="none" result="${t('i')}"/><feTile in="${t('i')}" result="${t('d')}"/>`
        // everything stays opaque (black under the dots, the picture's darkness as 1 − brightness), so the
        // arithmetic below never meets partly transparent pixels at tile seams
        + `<feFlood flood-color="#000" result="${t('bk')}"/><feMerge result="${t('do')}"><feMergeNode in="${t('bk')}"/><feMergeNode in="${t('d')}"/></feMerge>`
        + `<feColorMatrix in="${cur}" type="matrix" values="-0.3 -0.59 -0.11 0 1  -0.3 -0.59 -0.11 0 1  -0.3 -0.59 -0.11 0 1  0 0 0 0 1" result="${t('l')}"/>`
        + `<feComposite in="${t('do')}" in2="${t('l')}" operator="arithmetic" k1="0" k2="1" k3="1" k4="-0.45" result="${t('x')}"/>`
        + `<feColorMatrix in="${t('x')}" type="matrix" values="0 0 0 0 ${(ink.r / 255).toFixed(3)}  0 0 0 0 ${(ink.g / 255).toFixed(3)}  0 0 0 0 ${(ink.b / 255).toFixed(3)}  14 0 0 0 -7" result="${t('k')}"/>`
        + `<feComposite in="${t('k')}" in2="${cur}" operator="in" result="${t('kc')}"/>`;
      s += String(p.mode) === 'over colour' ? `<feMerge result="${r}"><feMergeNode in="${cur}"/><feMergeNode in="${t('kc')}"/></feMerge>` : `<feMerge result="${r}"><feMergeNode in="${t('kc')}"/></feMerge>`;
      break;
    }
    case 'chroma': {
      const a = (n(p.angle) * Math.PI) / 180, am = n(p.amount), dx = Math.cos(a) * am, dy = Math.sin(a) * am;
      // red one way, blue the other, green stays: screened back together
      s += `<feColorMatrix in="${cur}" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="${t('r')}"/><feOffset in="${t('r')}" dx="${dx.toFixed(2)}" dy="${dy.toFixed(2)}" result="${t('ro')}"/>`
        + `<feColorMatrix in="${cur}" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0" result="${t('g')}"/>`
        + `<feColorMatrix in="${cur}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0" result="${t('b')}"/><feOffset in="${t('b')}" dx="${(-dx).toFixed(2)}" dy="${(-dy).toFixed(2)}" result="${t('bo')}"/>`
        + `<feBlend in="${t('ro')}" in2="${t('g')}" mode="screen" result="${t('rg')}"/><feBlend in="${t('bo')}" in2="${t('rg')}" mode="screen" result="${r}"/>`; break;
    }
    case 'edges': {
      const k = Math.max(0.2, n(p.strength)), lc = parseColor(String(p.color));
      s += `<feConvolveMatrix in="${cur}" order="3" kernelMatrix="-1 -1 -1 -1 8 -1 -1 -1 -1" divisor="${(1 / k).toFixed(3)}" preserveAlpha="true" result="${t('e')}"/>`
        + `<feColorMatrix in="${t('e')}" type="matrix" values="0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0.33 0.33 0.33 0 0  0 0 0 1 0" result="${t('g')}"/>`;
      if (String(p.mode) === 'glowing edges') s += `<feComposite in="${t('g')}" in2="${cur}" operator="in" result="${r}"/>`;
      else s += `<feColorMatrix in="${t('g')}" type="matrix" values="0 0 0 0 ${(lc.r / 255).toFixed(3)}  0 0 0 0 ${(lc.g / 255).toFixed(3)}  0 0 0 0 ${(lc.b / 255).toFixed(3)}  3 0 0 0 0" result="${t('l')}"/>`
        + `<feFlood flood-color="#fff" result="${t('w')}"/><feComposite in="${t('w')}" in2="${cur}" operator="in" result="${t('p')}"/>`
        + `<feMerge result="${t('m')}"><feMergeNode in="${t('p')}"/><feMergeNode in="${t('l')}"/></feMerge><feComposite in="${t('m')}" in2="${cur}" operator="in" result="${r}"/>`;
      break;
    }
    case 'sharpen': {
      const a = n(p.amount);
      s += `<feConvolveMatrix in="${cur}" order="3" kernelMatrix="0 ${-a} 0 ${-a} ${1 + 4 * a} ${-a} 0 ${-a} 0" preserveAlpha="true" result="${r}"/>`; break;
    }
    case 'gooey':
      s += `<feGaussianBlur in="${cur}" stdDeviation="${n(p.blur)}" result="${t('b')}"/>`
        + `<feColorMatrix in="${t('b')}" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 ${n(p.hard)} ${(-n(p.hard) * 0.45).toFixed(2)}" result="${r}"/>`; break;
    case 'gradientMap': {
      const a = parseColor(String(p.dark)), m2 = parseColor(String(p.mid)), b = parseColor(String(p.light));
      const tv = (k: 'r' | 'g' | 'b') => `${(a[k] / 255).toFixed(3)} ${(m2[k] / 255).toFixed(3)} ${(b[k] / 255).toFixed(3)}`;
      s += `<feColorMatrix in="${cur}" type="saturate" values="0" result="${t('g')}"/>`
        + `<feComponentTransfer in="${t('g')}" result="${r}"><feFuncR type="table" tableValues="${tv('r')}"/><feFuncG type="table" tableValues="${tv('g')}"/><feFuncB type="table" tableValues="${tv('b')}"/></feComponentTransfer>`; break;
    }
    case 'invert':
      s += `<feComponentTransfer in="${cur}" result="${r}"><feFuncR type="table" tableValues="1 0"/><feFuncG type="table" tableValues="1 0"/><feFuncB type="table" tableValues="1 0"/></feComponentTransfer>`; break;
    case 'threshold': {
      const L = n(p.level), dk = parseColor(String(p.dark)), lt = parseColor(String(p.light));
      const ch = (k: 'r' | 'g' | 'b') => `type="discrete" tableValues="${(dk[k] / 255).toFixed(3)} ${(lt[k] / 255).toFixed(3)}"`;
      // shift the grey so the chosen level lands on the step between the two table entries
      const sh = (0.5 - L).toFixed(3);
      s += `<feColorMatrix in="${cur}" type="matrix" values="0.3 0.59 0.11 0 ${sh}  0.3 0.59 0.11 0 ${sh}  0.3 0.59 0.11 0 ${sh}  0 0 0 1 0" result="${t('g')}"/>`
        + `<feComponentTransfer in="${t('g')}" result="${r}"><feFuncR ${ch('r')}/><feFuncG ${ch('g')}/><feFuncB ${ch('b')}/></feComponentTransfer>`; break;
    }
    case 'custom': s += customFx.prims(e, cur, r, origin, box) || `<feMerge result="${r}"><feMergeNode in="${cur}"/></feMerge>`; break;
    case 'distort':
      s += `<feTurbulence type="turbulence" baseFrequency="${n(p.freq)}" numOctaves="${n(p.octaves)}" seed="${n(p.seed)}" result="${t('t')}"/>`
        + `<feDisplacementMap in="${cur}" in2="${t('t')}" scale="${n(p.scale)}" xChannelSelector="R" yChannelSelector="G" result="${r}"/>`; break;
    default: return null;
  }
  return s;
}
/**
 * Returns filter markup for a chain of effects, or '' when nothing is active. With the object's local
 * bounds, the filter region is sized to what the effects can actually reach instead of a fixed 3× box,
 * so the browser rasterises far fewer pixels.
 */
/**
 * `box`: the object's bounds (also sets the filter region); `place`: where box-relative effects (lighting,
 * rays, fog, vignette, custom effects) sit when there is no `box` — a group's or image's bounds, a layer's page.
 */
export function buildFilter(id: string, fx: Effect[], origin = { x: 0, y: 0 }, box?: { x: number; y: number; w: number; h: number } | null, place?: { x: number; y: number; w: number; h: number } | null): string {
  const act = fx.filter(e => e.on);
  if (!act.length) return '';
  let cur = 'SourceGraphic';
  let s = '';
  act.forEach((e, i) => {
    const p = e.p, r = `r${i}`;
    const b = effectBody(e, cur, r, origin, box || place);
    if (b === null) return;
    s += b;
    // every effect: how strongly (Mix) and how (Blend) its result goes over what came before it
    const mix = p.mix === undefined ? 1 : n(p.mix), bm = (p.blendMode as string) || 'normal';
    if (bm !== 'normal' || mix < 0.999) {
      let top = r;
      if (bm !== 'normal') { s += `<feBlend in="${r}" in2="${cur}" mode="${bm}" result="${r}b"/>`; top = r + 'b'; }
      s += `<feComposite in="${top}" in2="${cur}" operator="arithmetic" k1="0" k2="${mix}" k3="${(1 - mix).toFixed(3)}" k4="0" result="${r}m"/>`;
      cur = r + 'm';
      return;
    }
    cur = r;
  });
  if (box && isFinite(box.x) && isFinite(box.w)) {
    const m = fxMargin(act);
    const r = (v: number) => +v.toFixed(2);
    // data-r: the full region, data-m: how far the effects reach (the canvas clips the region to the view)
    const R = [r(box.x - m), r(box.y - m), r(box.w + 2 * m), r(box.h + 2 * m)];
    // data-in: how far the effects read around a pixel (clipping the region needs at least this much)
    return `<filter id="${id}" filterUnits="userSpaceOnUse" x="${R[0]}" y="${R[1]}" width="${R[2]}" height="${R[3]}" data-r="${R.join(' ')}" data-m="${r(m)}" data-in="${r(fxReadReach(act))}" color-interpolation-filters="sRGB">${s}</filter>`;
  }
  return `<filter id="${id}" x="-100%" y="-100%" width="300%" height="300%" color-interpolation-filters="sRGB">${s}</filter>`;
}

// ---------- texture helpers ----------
const SURFACE: Record<string, { t: 'turbulence' | 'fractalNoise'; f: number[]; o: number; table?: string }> = {
  paper: { t: 'fractalNoise', f: [0.9, 0.9], o: 3 },
  canvas: { t: 'fractalNoise', f: [0.9, 0.08], o: 2 },
  wood: { t: 'turbulence', f: [0.006, 0.12], o: 4, table: '0.2 0.9 0.4 1 0.3 0.85 0.25 0.95' },
  marble: { t: 'turbulence', f: [0.012, 0.012], o: 5, table: '1 0.55 1 0.75 1 0.4 1' },
  stone: { t: 'fractalNoise', f: [0.05, 0.05], o: 6 },
  'brushed metal': { t: 'fractalNoise', f: [0.002, 0.9], o: 2 },
  clouds: { t: 'fractalNoise', f: [0.012, 0.012], o: 5 },
  leather: { t: 'turbulence', f: [0.09, 0.09], o: 2, table: '1 0.2 1 0.6 1' },
  sand: { t: 'fractalNoise', f: [1.6, 1.6], o: 1 },
};
const tileCache = new Map<string, string>();
/** Markup for a built-in tile drawn in a 0..s box, painted in currentColor. */
export function builtinBody(kind: string, s: number, t: number): string {
  const w = Math.max(0.2, s * t), h = s / 2, C = 'currentColor';
  let b = '';
  switch (kind) {
    case 'dots': b = `<circle cx="${h}" cy="${h}" r="${(s * t) / 1.6}"/>`; break;
    case 'lines': b = `<rect width="${s}" height="${w}"/>`; break;
    case 'diagonal': b = `<path d="M${-h} ${h}L${h} ${-h}M0 ${s}L${s} 0M${h} ${s + h}L${s + h} ${h}" stroke="${C}" stroke-width="${w * 0.75}"/>`; break;
    case 'crosshatch': b = `<path d="M${-h} ${h}L${h} ${-h}M0 ${s}L${s} 0M${h} ${s + h}L${s + h} ${h}M${-h} ${h}L${h} ${s + h}M0 0L${s} ${s}M${h} ${-h}L${s + h} ${h}" stroke="${C}" stroke-width="${w * 0.6}"/>`; break;
    case 'grid': b = `<rect width="${s}" height="${w / 2}"/><rect width="${w / 2}" height="${s}"/>`; break;
    case 'checker': b = `<rect width="${h}" height="${h}"/><rect x="${h}" y="${h}" width="${h}" height="${h}"/>`; break;
    case 'waves': b = `<path d="M0 ${h}C${s / 4} ${h - s / 4} ${s / 4} ${h - s / 4} ${h} ${h}S${(s * 3) / 4} ${h + s / 4} ${s} ${h}" fill="none" stroke="${C}" stroke-width="${w * 0.6}"/>`; break;
    case 'scales': b = `<path d="M0 ${s}A${h} ${h} 0 0 1 ${s} ${s}M${-h} ${h}A${h} ${h} 0 0 1 ${h} ${h}A${h} ${h} 0 0 1 ${s + h} ${h}" fill="none" stroke="${C}" stroke-width="${w * 0.5}"/>`; break;
    case 'bricks': b = `<rect width="${s}" height="${w / 3}"/><rect y="${h}" width="${s}" height="${w / 3}"/><rect width="${w / 3}" height="${h}"/><rect x="${h}" y="${h}" width="${w / 3}" height="${h}"/>`; break;
    case 'triangles': b = `<path d="M0 ${s}L${h} ${s - s * t}L${s} ${s}Z"/>`; break;
    default: b = `<circle cx="${h}" cy="${h}" r="${w / 2}"/>`;
  }
  return `<g fill="${C}">${b}</g>`;
}
/** Seamless pattern tile as a data URL (used by the Pattern effect; only its alpha matters unless "tile colours"). */
export function patternTile(kind: string, s: number, t: number): string {
  if (kind.startsWith('custom:')) return customTile(kind.slice(7), s);
  const key = `${kind}|${s}|${t}`;
  const hit = tileCache.get(key); if (hit) return hit;
  const px = s * tileRes(s);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${s} ${s}" overflow="hidden" color="#000">${builtinBody(kind, s, t)}</svg>`;
  const url = svgUrl(svg);
  tileCache.set(key, url);
  return url;
}

// ---------- custom patterns ----------
/** Patterns resolved for this render (page-linked ones already have their body filled in by the renderer). */
export const customPatterns = new Map<string, CustomPattern>();
export function syncPatterns(list: CustomPattern[] | undefined) {
  customPatterns.clear();
  (list || []).forEach(p => customPatterns.set(p.id, p));
}
export function customTileSvg(p: CustomPattern, w: number, h = w * (p.vb[3] / (p.vb[2] || 1)), color = '#000') {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${w}" height="${h}" viewBox="${p.vb.join(' ')}" preserveAspectRatio="none" overflow="hidden" color="${color}">${p.body}</svg>`;
}
export const svgUrl = (svg: string) => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
function customTile(id: string, s: number): string {
  const p = customPatterns.get(id);
  if (!p || !p.body) return patternTile('dots', s, 0.3);
  return svgUrl(customTileSvg(p, s * tileRes(s)));
}
/** Height/width ratio of a pattern tile. */
export function patternAspect(kind: string) {
  if (!kind.startsWith('custom:')) return 1;
  const p = customPatterns.get(kind.slice(7));
  return p ? p.vb[3] / (p.vb[2] || 1) : 1;
}
/** Tiles are rasterised at their intrinsic size, so make them larger than drawn to stay sharp when zoomed in. */
function tileRes(s: number) { return Math.max(1, Math.min(12, Math.floor(768 / Math.max(1, s)))); }
export function patternLabel(v: string) {
  if (v.startsWith('custom:')) return customPatterns.get(v.slice(7))?.name || 'Missing pattern';
  return v[0].toUpperCase() + v.slice(1);
}
/** Small preview image for pattern pickers. */
export function patternThumb(v: string, color = '#000') {
  if (v.startsWith('custom:')) {
    const p = customPatterns.get(v.slice(7));
    if (!p || !p.body) return patternTile('dots', 16, 0.3);
    return svgUrl(customTileSvg(p, 48, undefined, color));
  }
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 16 16" color="${color}">${builtinBody(v, 16, 0.25)}</svg>`);
}
(window as any).tpEffectDefaults = (t: EffectType) => ({ ...effectDef(t).defaults });

// ---------- custom effects (effect costumes) ----------
type FxBox = { x: number; y: number; w: number; h: number };
/** Custom effects come from effect costumes: compiled into filter primitives by effectpages.ts (set up there). */
export const customFx: {
  prims: (e: Effect, cur: string, r: string, origin: { x: number; y: number }, box?: FxBox | null) => string;
  reach: (e: Effect) => number;
  readReach: (e: Effect) => number;
  def: (e: Effect) => EffectDef | null;
  list: () => { id: string; name: string }[];
  make: (id: string) => Effect;
  edit: (id: string) => void;
} = { prims: () => '', reach: () => 0, readReach: () => 0, def: () => null, list: () => [], make: (id: string) => ({ id: uid('fx'), type: 'custom', on: true, p: { ref: id } }), edit: () => {} };

/** Called whenever the renderer picks up a drawing (custom effects read their effect costumes from it). */
export const docSyncHooks: ((doc: any) => void)[] = [];

// ---------- light & atmosphere ----------
/** Where a light / atmosphere effect is placed: the object's box (layers: the page). */
const placeOf = (box?: { x: number; y: number; w: number; h: number } | null) => box && isFinite(box.x) && box.w > 0 && box.h > 0 ? box : { x: 0, y: 0, w: 100, h: 100 };
const rgb = (c: string) => { const k = parseColor(c); return `rgb(${k.r | 0},${k.g | 0},${k.b | 0})`; };
/** A seeded random sequence (the same rays every redraw). */
function rng(seed: number) { let s = (Math.floor(seed) * 2654435761) >>> 0 || 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }
/** An SVG drawn over the effect's box as a filter input. */
const boxImage = (b: { x: number; y: number; w: number; h: number }, inner: string, res: string) => {
  const f = (v: number) => +v.toFixed(2);
  return `<feImage href="${svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${f(b.w)}" height="${f(b.h)}" viewBox="${f(b.x)} ${f(b.y)} ${f(b.w)} ${f(b.h)}" preserveAspectRatio="none">${inner}</svg>`)}" x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" preserveAspectRatio="none" result="${res}"/>`;
};
function lightBody(e: Effect, cur: string, r: string, box?: { x: number; y: number; w: number; h: number } | null): string {
  const p = e.p, t = (k: string) => `${r}${k}`, b = placeOf(box), f = (v: number) => +v.toFixed(2);
  const diag = Math.hypot(b.w, b.h);
  switch (e.type) {
    case 'light': {
      // point / spot / sun light over the art. A flat surface gives a soft pool of light; "shape" bulges each
      // shape; "painted" uses the art's own brightness as relief, so brush strokes catch the light.
      const kind = String(p.type || 'point');
      const lx = b.x + (n(p.x) / 100) * b.w, ly = b.y + (n(p.y) / 100) * b.h, lz = (n(p.height) / 100) * diag;
      const light = kind === 'sun' ? `<feDistantLight azimuth="${f(n(p.angle))}" elevation="${f(Math.max(1, n(p.elevation)))}"/>`
        : kind === 'spot' ? `<feSpotLight x="${f(lx)}" y="${f(ly)}" z="${f(lz)}" pointsAtX="${f(b.x + (n(p.tx) / 100) * b.w)}" pointsAtY="${f(b.y + (n(p.ty) / 100) * b.h)}" pointsAtZ="0" specularExponent="${f(Math.max(1, n(p.focus)))}" limitingConeAngle="${f(Math.max(1, n(p.cone)))}"/>`
        : `<fePointLight x="${f(lx)}" y="${f(ly)}" z="${f(lz)}"/>`;
      let s = '', surf = cur, depth = 0;
      if (p.relief === 'shape') { s += `<feGaussianBlur in="${cur}" stdDeviation="${f(Math.max(0.5, n(p.depth)))}" result="${t('sb')}"/>`; surf = t('sb'); depth = n(p.depth); }
      else if (p.relief === 'painted') { s += `<feColorMatrix in="${cur}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0.2126 0.7152 0.0722 0 0" result="${t('lu')}"/><feGaussianBlur in="${t('lu')}" stdDeviation="0.7" result="${t('sb')}"/>`; surf = t('sb'); depth = n(p.depth); }
      const st = n(p.strength), am = n(p.ambient), col = rgb(p.color as string);
      s += `<feDiffuseLighting in="${surf}" surfaceScale="${depth}" diffuseConstant="1" lighting-color="${col}" result="${t('d')}">${light}</feDiffuseLighting>`;
      let L = t('d');
      // Reach: the light fades out with distance (a radial falloff around the light)
      if (kind !== 'sun' && n(p.reach) > 0) {
        const R = (n(p.reach) / 100) * diag;
        s += boxImage(b, `<defs><radialGradient id="g" gradientUnits="userSpaceOnUse" cx="${f(lx)}" cy="${f(ly)}" r="${f(Math.max(1, R))}"><stop offset="0" stop-color="#fff"/><stop offset="0.35" stop-color="#bbb"/><stop offset="1" stop-color="#000"/></radialGradient></defs><rect x="${f(b.x - b.w)}" y="${f(b.y - b.h)}" width="${f(b.w * 3)}" height="${f(b.h * 3)}" fill="url(#g)"/>`, t('fo'))
          + `<feComposite in="${L}" in2="${t('fo')}" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" result="${t('df')}"/>`
          + `<feComponentTransfer in="${t('df')}" result="${t('dfa')}"><feFuncA type="linear" slope="0" intercept="1"/></feComponentTransfer>`;
        L = t('dfa');
      }
      const mode = String(p.mode || 'light & shade');
      if (mode === 'add light') {
        // brightens what is lit, in proportion to its own colour (never darkens)
        s += `<feComposite in="${cur}" in2="${L}" operator="arithmetic" k1="${st}" k2="1" k3="0" k4="0" result="${t('m')}"/>`;
      } else if (mode === 'coloured glow') {
        // the light's colour is added on top (lights up even black)
        s += `<feComposite in="${L}" in2="${cur}" operator="in" result="${t('li')}"/><feComposite in="${cur}" in2="${t('li')}" operator="arithmetic" k1="0" k2="1" k3="${st}" k4="0" result="${t('m')}"/>`;
      } else {
        s += `<feComponentTransfer in="${L}" result="${t('L')}"><feFuncR type="linear" slope="${st}" intercept="${am}"/><feFuncG type="linear" slope="${st}" intercept="${am}"/><feFuncB type="linear" slope="${st}" intercept="${am}"/><feFuncA type="linear" slope="0" intercept="1"/></feComponentTransfer>`
          // art × light: alpha stays the art's own (arithmetic k1 multiplies premultiplied colour by the opaque light)
          + `<feComposite in="${cur}" in2="${t('L')}" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" result="${t('m')}"/>`;
      }
      if (n(p.shine) > 0) {
        s += `<feSpecularLighting in="${surf}" surfaceScale="${Math.max(depth, 1)}" specularConstant="${n(p.shine)}" specularExponent="22" lighting-color="${col}" result="${t('sp')}">${light}</feSpecularLighting>`
          + `<feComposite in="${t('sp')}" in2="${cur}" operator="in" result="${t('spi')}"/>`
          + `<feComposite in="${t('m')}" in2="${t('spi')}" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="${t('ms')}"/>`
          + `<feComposite in="${t('ms')}" in2="${cur}" operator="in" result="${r}"/>`;
      } else s += `<feComposite in="${t('m')}" in2="${cur}" operator="in" result="${r}"/>`;
      return s;
    }
    case 'rimLight': {
      // a lit band along the edges that face the light: inside the shape, but not inside it once shifted toward the light
      const a = (n(p.angle) * Math.PI) / 180, w = n(p.width);
      return `<feColorMatrix in="${cur}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="${t('a')}"/>`
        + `<feOffset in="${t('a')}" dx="${f(-Math.cos(a) * w)}" dy="${f(-Math.sin(a) * w)}" result="${t('o')}"/>`
        + `<feComposite in="${t('a')}" in2="${t('o')}" operator="out" result="${t('e')}"/>`
        + (n(p.soft) > 0 ? `<feGaussianBlur in="${t('e')}" stdDeviation="${n(p.soft)}" result="${t('eb')}"/>` : `<feOffset in="${t('e')}" result="${t('eb')}"/>`)
        + `<feComposite in="${t('eb')}" in2="${t('a')}" operator="in" result="${t('ei')}"/>`
        + `<feFlood flood-color="${rgb(p.color as string)}" result="${t('c')}"/><feComposite in="${t('c')}" in2="${t('ei')}" operator="in" result="${t('rc')}"/>`
        + `<feComposite in="${cur}" in2="${t('rc')}" operator="arithmetic" k1="0" k2="1" k3="${n(p.strength)}" k4="0" result="${t('ad')}"/>`
        + `<feComposite in="${t('ad')}" in2="${cur}" operator="in" result="${r}"/>`;
    }
    case 'lightRays': {
      // a fan of beams from the source, fading along their length, softened with a blur
      const sx = b.x + (n(p.x) / 100) * b.w, sy = b.y + (n(p.y) / 100) * b.h, L = (n(p.length) / 100) * diag;
      const cnt = Math.max(1, Math.round(n(p.count))), spread = (n(p.spread) * Math.PI) / 180, dir = (n(p.angle) * Math.PI) / 180;
      const R = rng(n(p.seed)), wid = n(p.width);
      let rays = '';
      for (let i = 0; i < cnt; i++) {
        const a = dir + (cnt === 1 ? 0 : (i / (cnt - 1) - 0.5) * spread) + (R() - 0.5) * (spread / cnt) * 0.8;
        const hw = (spread / cnt) * 0.22 * wid * (0.4 + R() * 1.2), len = L * (0.6 + R() * 0.4), op = 0.35 + R() * 0.65;
        rays += `<path d="M${f(sx)},${f(sy)}L${f(sx + Math.cos(a - hw) * len)},${f(sy + Math.sin(a - hw) * len)}L${f(sx + Math.cos(a + hw) * len)},${f(sy + Math.sin(a + hw) * len)}Z" fill-opacity="${op.toFixed(2)}"/>`;
      }
      const inner = `<defs><radialGradient id="g" gradientUnits="userSpaceOnUse" cx="${f(sx)}" cy="${f(sy)}" r="${f(Math.max(1, L))}"><stop offset="0" stop-color="${rgb(p.color as string)}"/><stop offset="1" stop-color="${rgb(p.color as string)}" stop-opacity="0"/></radialGradient></defs><g fill="url(#g)">${rays}</g>`;
      let s = boxImage(b, inner, t('i'));
      s += n(p.soft) > 0 ? `<feGaussianBlur in="${t('i')}" stdDeviation="${n(p.soft)}" result="${t('b')}"/>` : `<feOffset in="${t('i')}" result="${t('b')}"/>`;
      s += `<feComponentTransfer in="${t('b')}" result="${t('o')}"><feFuncA type="linear" slope="${n(p.opacity)}"/></feComponentTransfer>`;
      const mode = String(p.mode);
      if (mode === 'inside') s += `<feComposite in="${t('o')}" in2="${cur}" operator="atop" result="${r}"/>`;
      else if (mode === 'screen inside') s += `<feBlend in="${t('o')}" in2="${cur}" mode="screen" result="${t('s')}"/><feComposite in="${t('s')}" in2="${cur}" operator="in" result="${r}"/>`;
      else s += `<feMerge result="${r}"><feMergeNode in="${cur}"/><feMergeNode in="${t('o')}"/></feMerge>`;
      return s;
    }
    case 'bloom': {
      // the bright parts (above the threshold) blurred and added back as light
      const th = n(p.threshold), k = 1 / Math.max(0.02, 1 - th);
      return `<feColorMatrix in="${cur}" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  ${f(0.2126 * k)} ${f(0.7152 * k)} ${f(0.0722 * k)} 0 ${f(-th * k)}" result="${t('k')}"/>`
        + `<feComposite in="${t('k')}" in2="${cur}" operator="in" result="${t('ki')}"/>`
        + `<feGaussianBlur in="${t('ki')}" stdDeviation="${n(p.radius)}" result="${t('b')}"/>`
        + `<feComposite in="${cur}" in2="${t('b')}" operator="arithmetic" k1="0" k2="1" k3="${n(p.strength)}" k4="0" result="${r}"/>`;
    }
    case 'fog': {
      // drifting fractal cloud (or a smooth haze with Clouds at 0), thickest at the chosen edge, fading over Fade %
      const size = Math.max(1, n(p.size)), w = n(p.wisps), d = n(p.density), cl = p.clouds === undefined ? 1 : n(p.clouds);
      let s = '';
      if (cl > 0) {
        const g = 1 + 2.5 * w;
        s += `<feTurbulence type="fractalNoise" baseFrequency="${(1 / size).toFixed(5)} ${(1 / (size * (1 - 0.6 * w))).toFixed(5)}" numOctaves="4" seed="${n(p.seed)}" result="${t('n')}"/>`
          + `<feColorMatrix in="${t('n')}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${f(cl * g)} 0 0 0 ${f(cl * (-0.5 * g + 0.5) + (1 - cl) * 0.6)}" result="${t('na')}"/>`;
      } else s += `<feFlood flood-color="#000" flood-opacity="0.6" result="${t('na')}"/>`;
      const from = String(p.from), fade = Math.max(0.05, n(p.fade) / 100);
      let mask = '';
      if (from !== 'even') {
        const [x1, y1, x2, y2] = from === 'top' ? [0, 0, 0, fade] : from === 'left' ? [0, 0, fade, 0] : from === 'right' ? [1, 0, 1 - fade, 0] : [0, 1, 0, 1 - fade];
        s += boxImage(b, `<defs><linearGradient id="g" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient></defs><rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" fill="url(#g)"/>`, t('g'));
        s += `<feComposite in="${t('na')}" in2="${t('g')}" operator="arithmetic" k1="${f(1.6 * d)}" k2="0" k3="${f(0.35 * d)}" k4="0" result="${t('m')}"/>`;
        mask = t('m');
      } else { s += `<feComponentTransfer in="${t('na')}" result="${t('m')}"><feFuncA type="linear" slope="${f(d)}"/></feComponentTransfer>`; mask = t('m'); }
      s += `<feFlood flood-color="${rgb(p.color as string)}" result="${t('c')}"/><feComposite in="${t('c')}" in2="${mask}" operator="in" result="${t('fc')}"/>`;
      if (p.mode === 'whole area') s += `<feMerge result="${r}"><feMergeNode in="${cur}"/><feMergeNode in="${t('fc')}"/></feMerge>`;
      else s += `<feComposite in="${t('fc')}" in2="${cur}" operator="atop" result="${r}"/>`;
      return s;
    }
    case 'vignette': {
      const inner = Math.min(0.99, n(p.size) / 100), soft = Math.max(0.01, n(p.soft) / 100), o1 = Math.min(1, inner + soft * (1 - inner) + 0.001);
      const round = p.shape === 'round', cx = b.x + b.w / 2, cy = b.y + b.h / 2, rr = (round ? Math.max(b.w, b.h) : diag) / 2;
      const grad = round
        ? `<radialGradient id="g" gradientUnits="userSpaceOnUse" cx="${f(cx)}" cy="${f(cy)}" r="${f(rr)}">`
        : `<radialGradient id="g" cx="0.5" cy="0.5" r="0.7071">`;
      let s = boxImage(b, `<defs>${grad}<stop offset="${inner.toFixed(3)}" stop-color="${rgb(p.color as string)}" stop-opacity="0"/><stop offset="${o1.toFixed(3)}" stop-color="${rgb(p.color as string)}" stop-opacity="1"/></radialGradient></defs><rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" fill="url(#g)"/>`, t('i'));
      s += `<feComponentTransfer in="${t('i')}" result="${t('o')}"><feFuncA type="linear" slope="${n(p.strength)}"/></feComponentTransfer><feComposite in="${t('o')}" in2="${cur}" operator="atop" result="${r}"/>`;
      return s;
    }
    case 'lightSpots': {
      // light broken up by leaves (dappled), rippling water (caustics) or glints (sparkles)
      const size = Math.max(1, n(p.size)), cov = n(p.coverage), pat = String(p.pattern);
      let s: string;
      if (pat === 'caustics') {
        const th = 0.03 + 0.09 * cov, k = 1.5 / th; // turbulence is near 0 only along thin veins: those become the bright lines
        s = `<feTurbulence type="turbulence" baseFrequency="${(1 / size).toFixed(5)}" numOctaves="1" seed="${n(p.seed)}" result="${t('n')}"/>`
          + `<feColorMatrix in="${t('n')}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${f(-k)} 0 0 0 ${f(k * th)}" result="${t('a')}"/>`;
      } else if (pat === 'sparkles') {
        const th = 0.82 - 0.14 * cov;
        s = `<feTurbulence type="fractalNoise" baseFrequency="${(1 / (size * 0.15)).toFixed(5)}" numOctaves="1" seed="${n(p.seed)}" result="${t('n')}"/>`
          + `<feColorMatrix in="${t('n')}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  14 0 0 0 ${f(-14 * th)}" result="${t('a')}"/>`;
      } else {
        const th = 0.72 - 0.4 * cov;
        s = `<feTurbulence type="fractalNoise" baseFrequency="${(1 / size).toFixed(5)}" numOctaves="3" seed="${n(p.seed)}" result="${t('n')}"/>`
          + `<feColorMatrix in="${t('n')}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  4 0 0 0 ${f(-4 * th)}" result="${t('a')}"/>`;
      }
      if (n(p.soft) > 0) { s += `<feGaussianBlur in="${t('a')}" stdDeviation="${n(p.soft)}" result="${t('ab')}"/>`; } else s += `<feOffset in="${t('a')}" result="${t('ab')}"/>`;
      s += `<feFlood flood-color="${rgb(p.color as string)}" result="${t('c')}"/><feComposite in="${t('c')}" in2="${t('ab')}" operator="in" result="${t('sc')}"/>`;
      if (p.mode === 'whole area') s += `<feComposite in="${cur}" in2="${t('sc')}" operator="arithmetic" k1="0" k2="1" k3="${n(p.strength)}" k4="0" result="${r}"/>`;
      else s += `<feComposite in="${t('sc')}" in2="${cur}" operator="in" result="${t('si')}"/><feComposite in="${cur}" in2="${t('si')}" operator="arithmetic" k1="0" k2="1" k3="${n(p.strength)}" k4="0" result="${t('ad')}"/><feComposite in="${t('ad')}" in2="${cur}" operator="in" result="${r}"/>`;
      return s;
    }
    case 'particles': {
      // seeded specks drawn over the box: dust, embers, snow, fireflies, bokeh or star glints, with a glow
      const R = rng(n(p.seed)), cnt = Math.max(1, Math.min(800, Math.round(n(p.count)))), sz = Math.max(0.2, n(p.size)), vary = n(p.vary);
      const kind = String(p.kind), from = String(p.from), col = rgb(p.color as string);
      const pos = () => {
        let u = R(), v = R();
        const bias = (q: number) => Math.pow(q, 2.2); // most particles near the chosen edge
        if (from === 'bottom') v = 1 - bias(v); else if (from === 'top') v = bias(v); else if (from === 'left') u = bias(u); else if (from === 'right') u = 1 - bias(u);
        else if (from === 'centre') { const a = R() * Math.PI * 2, d = bias(R()) * 0.5; u = 0.5 + Math.cos(a) * d; v = 0.5 + Math.sin(a) * d; }
        return [b.x + u * b.w, b.y + v * b.h];
      };
      let dots = '';
      for (let i = 0; i < cnt; i++) {
        const [x, y] = pos(), rr = sz * (1 - vary + vary * 2 * R()) * (kind === 'bokeh' ? 4 : 1), op = kind === 'bokeh' ? 0.12 + R() * 0.25 : kind === 'dust' ? 0.2 + R() * 0.8 : 0.55 + R() * 0.45;
        if (kind === 'stars') {
          const l = rr * 3, wd = rr * 0.35;
          dots += `<path d="M${f(x - l)},${f(y)}L${f(x - wd)},${f(y - wd)}L${f(x)},${f(y - l)}L${f(x + wd)},${f(y - wd)}L${f(x + l)},${f(y)}L${f(x + wd)},${f(y + wd)}L${f(x)},${f(y + l)}L${f(x - wd)},${f(y + wd)}Z" fill-opacity="${op.toFixed(2)}"/>`;
        } else if (kind === 'bokeh') dots += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(rr)}" fill-opacity="${op.toFixed(2)}" stroke="${col}" stroke-opacity="${(op * 1.6).toFixed(2)}" stroke-width="${f(rr * 0.08)}"/>`;
        else if (kind === 'embers') { const a = R() * Math.PI; dots += `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(rr * 1.8)}" ry="${f(rr * 0.7)}" transform="rotate(${f((a * 180) / Math.PI)} ${f(x)} ${f(y)})" fill-opacity="${op.toFixed(2)}"/>`; }
        else dots += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(rr)}" fill-opacity="${op.toFixed(2)}"/>`;
      }
      const soft = kind === 'snow' || kind === 'dust' ? sz * 0.25 : kind === 'bokeh' ? sz * 0.6 : 0;
      let s = boxImage(b, `<g fill="${col}"${soft ? ` filter="url(#s)"` : ''}>${dots}</g>${soft ? `<filter id="s" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${f(soft)}"/></filter>` : ''}`, t('i'));
      s += `<feComponentTransfer in="${t('i')}" result="${t('o')}"><feFuncA type="linear" slope="${n(p.opacity)}"/></feComponentTransfer>`;
      let top = t('o');
      const gl = n(p.glow) * (kind === 'fireflies' ? 2.5 : kind === 'embers' ? 1.5 : 1);
      if (gl > 0) { s += `<feGaussianBlur in="${t('o')}" stdDeviation="${f(sz * gl * 1.5)}" result="${t('g')}"/><feComposite in="${t('o')}" in2="${t('g')}" operator="arithmetic" k1="0" k2="1" k3="${f(Math.min(3, gl))}" k4="0" result="${t('og')}"/>`; top = t('og'); }
      if (p.mode === 'inside') s += `<feComposite in="${top}" in2="${cur}" operator="atop" result="${r}"/>`;
      else s += `<feMerge result="${r}"><feMergeNode in="${cur}"/><feMergeNode in="${top}"/></feMerge>`;
      return s;
    }
    case 'lensFlare': {
      // a bright core with streaks and a halo at the source, and "ghosts" reflected through the centre
      const sx = b.x + (n(p.x) / 100) * b.w, sy = b.y + (n(p.y) / 100) * b.h, S = Math.max(1, (n(p.size) / 100) * diag);
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2, R = rng(n(p.seed)), col = rgb(p.color as string), rb = n(p.rainbow);
      const tints = ['rgb(255,150,90)', 'rgb(120,210,255)', 'rgb(180,120,255)', 'rgb(120,255,160)', 'rgb(255,230,120)'];
      let g = `<defs><radialGradient id="c"><stop offset="0" stop-color="#fff"/><stop offset="0.25" stop-color="${col}"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></radialGradient>`
        + `<radialGradient id="h"><stop offset="0.82" stop-color="${col}" stop-opacity="0"/><stop offset="0.92" stop-color="${col}" stop-opacity="0.35"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></radialGradient>`
        + `<linearGradient id="k"><stop offset="0" stop-color="${col}" stop-opacity="0"/><stop offset="0.5" stop-color="#fff"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></linearGradient></defs>`;
      g += `<circle cx="${f(sx)}" cy="${f(sy)}" r="${f(S)}" fill="url(#c)"/>`;
      if (n(p.halo) > 0) g += `<circle cx="${f(sx)}" cy="${f(sy)}" r="${f(S * 2.6)}" fill="url(#h)" opacity="${n(p.halo)}"/>`;
      const st = Math.round(n(p.streaks));
      for (let i = 0; i < st; i++) {
        const a = (i / st) * 180 + R() * 8, len = S * (2.5 + R() * 2.5), w = S * (0.03 + R() * 0.03);
        g += `<rect x="${f(sx - len)}" y="${f(sy - w / 2)}" width="${f(len * 2)}" height="${f(w)}" fill="url(#k)" opacity="${(0.5 + R() * 0.5).toFixed(2)}" transform="rotate(${f(a)} ${f(sx)} ${f(sy)})"/>`;
      }
      const gh = Math.round(n(p.ghosts));
      for (let i = 0; i < gh; i++) {
        const k = -0.4 + R() * 1.9, x = cx + (cx - sx) * k, y = cy + (cy - sy) * k, rr = S * (0.08 + R() * 0.45);
        const c = R() < rb ? tints[Math.floor(R() * tints.length)] : col, op = 0.08 + R() * 0.18;
        if (R() < 0.4) { // hexagonal aperture ghost
          let d = ''; for (let j = 0; j < 6; j++) { const aa = (j / 6) * Math.PI * 2 + 0.3; d += (j ? 'L' : 'M') + f(x + Math.cos(aa) * rr) + ',' + f(y + Math.sin(aa) * rr); }
          g += `<path d="${d}Z" fill="${c}" fill-opacity="${op.toFixed(2)}"/>`;
        } else g += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(rr)}" fill="${c}" fill-opacity="${op.toFixed(2)}"/>`;
      }
      return boxImage(b, g, t('i'))
        + `<feComposite in="${cur}" in2="${t('i')}" operator="arithmetic" k1="0" k2="1" k3="${n(p.intensity)}" k4="0" result="${r}"/>`;
    }
    case 'colorGrade': {
      // split toning: shadows lean to one colour, highlights to another, blended into the art
      const sh = parseColor(p.shadows as string), hi = parseColor(p.highlights as string), bal = Math.max(-1, Math.min(1, n(p.balance)));
      const mid = (a: number, c: number) => a + (c - a) * (0.5 - bal * 0.4);
      const tv = (k: 'r' | 'g' | 'b') => [sh[k] / 255, mid(sh[k], hi[k]) / 255, hi[k] / 255].map(v => v.toFixed(3)).join(' ');
      const mode = String(p.mode), bm = mode === 'overlay' ? 'overlay' : mode === 'colour' ? 'color' : mode === 'multiply & screen' ? 'hard-light' : 'soft-light';
      const st = n(p.strength);
      return `<feColorMatrix in="${cur}" type="matrix" values="0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0.2126 0.7152 0.0722 0 0  0 0 0 0 1" result="${t('l')}"/>`
        + `<feComponentTransfer in="${t('l')}" result="${t('m')}"><feFuncR type="table" tableValues="${tv('r')}"/><feFuncG type="table" tableValues="${tv('g')}"/><feFuncB type="table" tableValues="${tv('b')}"/></feComponentTransfer>`
        + `<feBlend in="${t('m')}" in2="${cur}" mode="${bm}" result="${t('b')}"/>`
        + `<feComposite in="${t('b')}" in2="${cur}" operator="in" result="${t('bi')}"/>`
        + `<feComposite in="${t('bi')}" in2="${cur}" operator="arithmetic" k1="0" k2="${st}" k3="${f(1 - st)}" k4="0" result="${r}"/>`;
    }
  }
  return '';
}
