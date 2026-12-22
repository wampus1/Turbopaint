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
  { type: 'innerGlow', label: 'Inner Glow', group: 'Light', defaults: { blur: 8, color: '#ffffff', opacity: 0.7, adapt: 0 },
    params: [R('blur', 'Size', 0, 80, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01), R('adapt', 'Less on light colours', 0, 1, 0.01)] },
  { type: 'light', label: 'Lighting', group: 'Light', defaults: { type: 'point', x: 25, y: 15, height: 45, tx: 50, ty: 80, cone: 30, focus: 8, angle: 225, elevation: 35, reach: 0, color: '#fff0d0', strength: 1.1, ambient: 0.35, shadow: '#6f7fa8', glow: 0.25, mode: 'light & shade', relief: 'flat', depth: 3, shine: 0 },
    params: [SEL('type', 'Light', ['point', 'spot', 'sun']),
      when(R('x', 'Light X %', -50, 150), p => lt(p) !== 'sun'), when(R('y', 'Light Y %', -50, 150), p => lt(p) !== 'sun'), when(R('height', 'Light height', 2, 200), p => lt(p) !== 'sun'),
      when(R('tx', 'Aim X %', -50, 150), p => lt(p) === 'spot'), when(R('ty', 'Aim Y %', -50, 150), p => lt(p) === 'spot'), when(R('cone', 'Cone angle', 2, 90), p => lt(p) === 'spot'), when(R('focus', 'Focus', 1, 60), p => lt(p) === 'spot'),
      when(R('angle', 'Sun direction', 0, 360), p => lt(p) === 'sun'), when(R('elevation', 'Sun height', 1, 89), p => lt(p) === 'sun'),
      when(R('reach', 'Reach % (0: no falloff)', 0, 250), p => lt(p) !== 'sun'),
      C('color', 'Light colour'), R('strength', 'Brightness', 0, 3, 0.05),
      SEL('mode', 'Mode', ['light & shade', 'add light', 'coloured glow']), when(R('ambient', 'Shadow level', 0, 1, 0.01), p => !p.mode || p.mode === 'light & shade'), when(C('shadow', 'Shadow colour'), p => !p.mode || p.mode === 'light & shade'),
      when(R('glow', 'Glow in the air', 0, 2, 0.05), p => lt(p) !== 'sun'),
      SEL('relief', 'Surface', ['flat', 'shape', 'painted']), when(R('depth', 'Relief depth', 0, 30, 0.5), p => p.relief !== 'flat'), R('shine', 'Shine', 0, 2, 0.05)] },
  { type: 'rimLight', label: 'Rim Light', group: 'Light', defaults: { angle: 225, width: 4, soft: 2, color: '#ffe9b8', strength: 1, adapt: 0.6 },
    params: [R('angle', 'Light from', 0, 360), R('width', 'Width', 0.5, 60, 0.5), R('soft', 'Softness', 0, 30, 0.5), C('color', 'Colour'), R('strength', 'Strength', 0, 3, 0.05), R('adapt', 'Less on light colours', 0, 1, 0.01)] },
  { type: 'lightRays', label: 'Light Rays', group: 'Light', defaults: { style: 'natural', x: 50, y: -5, angle: 90, spread: 70, count: 14, length: 110, width: 1, soft: 6, color: '#fff2c4', opacity: 0.5, seed: 3, mode: 'over' },
    params: [SEL('style', 'Style', ['natural', 'beams']), R('x', 'Source X %', -50, 150), R('y', 'Source Y %', -50, 150), R('angle', 'Direction', 0, 360), R('spread', 'Spread', 2, 360), R('count', 'Rays', 1, 60), R('length', 'Length %', 10, 250),
      R('width', 'Ray width', 0.1, 4, 0.05), R('soft', 'Softness', 0, 60, 0.5), C('color', 'Colour'), R('opacity', 'Opacity', 0, 1, 0.01), R('seed', 'Seed', 1, 100), SEL('mode', 'Mode', ['over', 'inside', 'screen inside'])] },
  { type: 'bloom', label: 'Bloom (glow of brights)', group: 'Light', defaults: { threshold: 0.65, radius: 10, strength: 0.8, wide: 0.5 },
    params: [R('threshold', 'Threshold', 0, 0.98, 0.01), R('radius', 'Size', 0.5, 80, 0.5), R('strength', 'Strength', 0, 3, 0.05), R('wide', 'Wide halo', 0, 1, 0.01)] },
  { type: 'fog', label: 'Fog / Mist / Haze', group: 'Light', defaults: { density: 0.6, size: 300, clouds: 1, from: 'bottom', fade: 60, wisps: 0.4, color: '#dfe8f0', seed: 5, mode: 'inside' },
    params: [R('density', 'Density', 0, 1, 0.01), R('clouds', 'Clouds (0: smooth haze)', 0, 1, 0.01), when(R('size', 'Cloud size', 10, 2000, 5), p => p.clouds === undefined || +p.clouds > 0), SEL('from', 'Rises from', ['bottom', 'top', 'left', 'right', 'even']), R('fade', 'Fade %', 5, 100),
      when(R('wisps', 'Wispiness', 0, 1, 0.01), p => p.clouds === undefined || +p.clouds > 0), C('color', 'Colour'), when(R('seed', 'Seed', 1, 100), p => p.clouds === undefined || +p.clouds > 0), SEL('mode', 'Mode', ['inside', 'whole area'])] },
  { type: 'vignette', label: 'Vignette', group: 'Light', defaults: { size: 60, soft: 55, color: '#000000', strength: 0.6, shape: 'oval' },
    params: [R('size', 'Clear centre %', 0, 100), R('soft', 'Softness %', 1, 100), C('color', 'Colour'), R('strength', 'Strength', 0, 1, 0.01), SEL('shape', 'Shape', ['oval', 'round'])] },
  { type: 'lightSpots', label: 'Light Spots (dapples, caustics)', group: 'Light', defaults: { pattern: 'dappled', size: 80, coverage: 0.45, soft: 6, color: '#fff3c8', strength: 0.5, seed: 4, mode: 'inside' },
    params: [SEL('pattern', 'Pattern', ['dappled', 'caustics', 'sparkles']), R('size', 'Size', 2, 800, 1), R('coverage', 'Coverage', 0, 1, 0.01), R('soft', 'Softness', 0, 30, 0.5),
      C('color', 'Colour'), R('strength', 'Strength', 0, 3, 0.05), R('seed', 'Seed', 1, 100), SEL('mode', 'Mode', ['inside', 'whole area'])] },
  { type: 'particles', label: 'Particles (dust, embers, snow…)', group: 'Light', defaults: { kind: 'dust', count: 120, size: 3, vary: 0.6, from: 'everywhere', glow: 1, depth: 0.6, color: '#fff4d6', opacity: 0.8, seed: 9, mode: 'over' },
    params: [SEL('kind', 'Kind', ['dust', 'embers', 'snow', 'fireflies', 'bokeh', 'stars']), R('count', 'Count', 1, 800), R('size', 'Size', 0.2, 80, 0.1), R('vary', 'Size variety', 0, 1, 0.01),
      SEL('from', 'Gather', ['everywhere', 'bottom', 'top', 'left', 'right', 'centre']), R('glow', 'Glow', 0, 4, 0.05), R('depth', 'Depth of field', 0, 1, 0.01), C('color', 'Colour'), R('opacity', 'Opacity', 0, 1, 0.01), R('seed', 'Seed', 1, 100), SEL('mode', 'Mode', ['over', 'inside'])] },
  { type: 'lensFlare', label: 'Lens Flare', group: 'Light', defaults: { x: 75, y: 20, size: 12, ghosts: 6, streaks: 6, halo: 0.5, rainbow: 0.5, anamorphic: 0.25, color: '#ffe2a8', intensity: 0.8, seed: 2 },
    params: [R('x', 'Source X %', -50, 150), R('y', 'Source Y %', -50, 150), R('size', 'Size %', 1, 60, 0.5), R('ghosts', 'Ghosts', 0, 16), R('streaks', 'Streaks', 0, 24), R('halo', 'Halo', 0, 1, 0.01),
      R('rainbow', 'Ghost colours', 0, 1, 0.01), R('anamorphic', 'Wide streak', 0, 1, 0.01), C('color', 'Colour'), R('intensity', 'Intensity', 0, 2, 0.05), R('seed', 'Seed', 1, 100)] },
  { type: 'lightShafts', label: 'Light Shafts (god rays)', group: 'Light', defaults: { x: 50, y: 15, source: 'brights', threshold: 0.55, reach: 30, length: 85, color: '#fff1d0', intensity: 1.5, quality: 6, soft: 2.5, mode: 'over' },
    params: [R('x', 'Source X %', -50, 150), R('y', 'Source Y %', -50, 150), SEL('source', 'Light comes from', ['brights', 'shape']), when(R('threshold', 'Brightness above', 0, 0.98, 0.01), p => p.source !== 'shape'),
      R('reach', 'Source size %', 2, 150), R('length', 'Length %', 5, 98), C('color', 'Colour'), R('intensity', 'Intensity', 0, 5, 0.05), R('quality', 'Smoothness', 3, 7), R('soft', 'Softness', 0, 20, 0.25), SEL('mode', 'Mode', ['over', 'inside'])] },
  { type: 'glowOrb', label: 'Glow Orb (lamp, sun, magic)', group: 'Light', defaults: { x: 50, y: 40, size: 4, core: 0.6, haze: 0.6, color: '#ffc870', intensity: 1, mode: 'over' },
    params: [R('x', 'X %', -50, 150), R('y', 'Y %', -50, 150), R('size', 'Size %', 0.2, 40, 0.1), R('core', 'Hot core', 0, 1, 0.01), R('haze', 'Haze', 0, 2, 0.01), C('color', 'Colour'), R('intensity', 'Intensity', 0, 3, 0.05), SEL('mode', 'Mode', ['over', 'inside'])] },
  { type: 'haze', label: 'Depth Haze (distance)', group: 'Light', defaults: { amount: 0.35, color: '#c9d6e6' },
    params: [R('amount', 'Distance', 0, 1, 0.01), C('color', 'Haze colour')] },
  { type: 'colorGrade', label: 'Colour Grade (split tone)', group: 'Light', defaults: { shadows: '#24325a', highlights: '#ffd39a', balance: 0, strength: 0.5, mode: 'soft light' },
    params: [C('shadows', 'Shadows'), C('highlights', 'Highlights'), R('balance', 'Balance', -1, 1, 0.01), R('strength', 'Strength', 0, 1, 0.01), SEL('mode', 'Mode', ['soft light', 'overlay', 'colour', 'multiply & screen'])] },
  { type: 'outline', label: 'Outline', group: 'Stylize', defaults: { width: 3, color: '#000000', opacity: 1 },
    params: [R('width', 'Width', 0.5, 40, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'pattern', label: 'Pattern / Hatching', group: 'Texture', defaults: { pattern: 'diagonal', mode: 'multiply', size: 16, thickness: 0.22, color: '#2b2d42', opacity: 0.45 },
    params: [SEL('pattern', 'Pattern', PATTERNS), SEL('mode', 'Mode', ['overlay', 'multiply', 'screen', 'cut out', 'knock out', 'tile colours']), R('size', 'Size', 4, 200, 0.5), R('thickness', 'Weight', 0.05, 0.95, 0.01), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'texture', label: 'Surface Texture', group: 'Texture', defaults: { surface: 'paper', blend: 'overlay', scale: 2, strength: 0.4, contrast: 1.2, detail: 2, seed: 2, colorize: 'grey', tint: '#4b3566' },
    params: [SEL('surface', 'Surface', SURFACES), SEL('blend', 'Blend', ['overlay', 'multiply', 'soft-light', 'screen', 'luminosity']), R('scale', 'Scale', 0.1, 8, 0.05), R('strength', 'Strength', 0, 1, 0.01), R('contrast', 'Contrast', 0.2, 4, 0.05), R('detail', 'Detail', 1, 6, 1), R('seed', 'Seed', 1, 100),
      SEL('colorize', 'Colour', ['grey', 'tinted']), when(C('tint', 'Tint (darkest colour)'), p => p.colorize === 'tinted')] },
  { type: 'watercolor', label: 'Watercolour (pooled edges, blooms, grain)', group: 'Texture', defaults: { pool: 0.6, poolWidth: 6, wobble: 3, granulate: 0.12, grain: 1.4, blooms: 0.45, bloomSize: 120, bloomEdge: 0.5, bloomRag: 0.6, bloomFollow: 0.4, seed: 6 },
    params: [R('pool', 'Pooled edges', 0, 1, 0.01), R('poolWidth', 'Edge width', 0.5, 40, 0.5), R('wobble', 'Wobbly edges', 0, 30, 0.5), R('granulate', 'Granulation', 0, 1, 0.01), R('grain', 'Grain size', 0.2, 4, 0.05),
      R('blooms', 'Blooms / back-runs', 0, 1, 0.01), R('bloomSize', 'Bloom size', 10, 800, 1), R('bloomEdge', 'Bloom rims', 0, 1, 0.01), R('bloomRag', 'Ragged bloom edges', 0, 1, 0.01), R('bloomFollow', 'Blooms gather at the edges', 0, 1, 0.01), R('seed', 'Seed', 1, 100)] },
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
/** An alpha mask that is weaker where the colour underneath is light (adaptive lights: no blown-out halos on pale parts). */
function darkMask(cur: string, adapt: number, res: string) {
  const a = Math.max(0, Math.min(1, adapt));
  return `<feColorMatrix in="${cur}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${(-0.3 * a * 1.15).toFixed(3)} ${(-0.59 * a * 1.15).toFixed(3)} ${(-0.11 * a * 1.15).toFixed(3)} 0 1" result="${res}"/>`;
}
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
      case 'watercolor': m += n(p.wobble); break;
      case 'bevel': m += 3.5 * n(p.blur); break;
      case 'chroma': m += n(p.amount); break;
      case 'gooey': m += 3.5 * n(p.blur); break;
      case 'pixelate': m += n(p.size); break;
      case 'bloom': m += 3.5 * n(p.radius) * (n(p.wide) > 0 ? 3.5 : 1); break;
      case 'lightRays': m += 3 * n(p.soft); break;
      case 'lightShafts': m += 3 * n(p.soft); break;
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
      case 'watercolor': m += 3.5 * n(p.poolWidth) + n(p.wobble) + 6; break;
      case 'bevel': m += 3.5 * n(p.blur) + n(p.depth); break;
      case 'edgeWear': m += n(p.edge) * 2; break;
      case 'edges': case 'sharpen': m += 2; break;
      case 'pixelate': m += n(p.size); break;
      case 'light': if (p.relief !== 'flat') m += n(p.depth) + 8; break;
      case 'rimLight': m += n(p.width) + 3.5 * n(p.soft); break;
      case 'bloom': m += 3.5 * n(p.radius) * (n(p.wide) > 0 ? 3.5 : 1); break;
      case 'custom': m += customFx.readReach(e); break;
      default: break;
    }
  }
  return Math.max(m + 2, fxMargin(act));
}
/**
 * The shape grown outward by r (for outlines and glow spread). feMorphology does this with a square brush and
 * costs time in proportion to the radius in screen pixels, so outlines got slower the further you zoomed in
 * (one of the slowest effects at 300%). Instead: a blur, then a steep cut of the alpha just past the edge,
 * done twice at half the distance each (so thin lines grow as much as wide shapes). Blurs cost the same at any
 * radius, so this is about 8x faster zoomed in, and corners come out round, like a sticker outline.
 */
function growAlpha(src: string, r: number, out: string): string {
  if (r <= 0) return `<feOffset in="${src}" result="${out}"/>`;
  // a straight edge blurred by sd has alpha 2.3% (Φ(-2)) at 2·sd outside it: cut there
  const sd = r / 4, cut = 0.0228, slope = 48, ic = (0.5 - slope * cut).toFixed(3);
  return `<feGaussianBlur in="${src}" stdDeviation="${sd}" result="${out}b1"/><feComponentTransfer in="${out}b1" result="${out}g1"><feFuncA type="linear" slope="${slope}" intercept="${ic}"/></feComponentTransfer>`
    + `<feGaussianBlur in="${out}g1" stdDeviation="${sd}" result="${out}b2"/><feComponentTransfer in="${out}b2" result="${out}g2"><feFuncA type="linear" slope="${slope}" intercept="${ic}"/></feComponentTransfer>`
    // the original's own edge stays exactly as it was (no rounding inside the shape)
    + `<feMerge result="${out}"><feMergeNode in="${out}g2"/><feMergeNode in="${src}"/></feMerge>`;
}
/** Filter primitives for one effect: reads `cur`, writes its result to `r` (null: unknown effect). */
export function effectBody(e: Effect, cur: string, r: string, origin = { x: 0, y: 0 }, box?: { x: number; y: number; w: number; h: number } | null): string | null {
  const p = e.p, t = (k: string) => `${r}${k}`;
  let s = '';
    switch (e.type) {
    case 'blur': s += `<feGaussianBlur in="${cur}" stdDeviation="${n(p.r)}" result="${r}"/>`; break;
    case 'light': case 'lightRays': case 'fog': case 'vignette': case 'bloom': case 'rimLight': case 'lightSpots': case 'particles': case 'lensFlare': case 'colorGrade': case 'lightShafts': case 'glowOrb': s += lightBody(e, cur, r, box); break;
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
        + `<feComposite in="${t('b')}" in2="${cur}" operator="in" result="${t('c0')}"/>`
        + (e.type === 'innerGlow' && n(p.adapt) > 0 ? darkMask(cur, n(p.adapt), t('dm')) + `<feComposite in="${t('c0')}" in2="${t('dm')}" operator="in" result="${t('c')}"/>` : `<feOffset in="${t('c0')}" result="${t('c')}"/>`)
        + `<feMerge result="${r}"><feMergeNode in="${cur}"/><feMergeNode in="${t('c')}"/></feMerge>`; break;
    }
    case 'outerGlow':
      s += growAlpha(cur, n(p.spread), t('d')) + flood(p.color as string, n(p.opacity), t('f'))
        + `<feComposite in="${t('f')}" in2="${t('d')}" operator="in" result="${t('c')}"/><feGaussianBlur in="${t('c')}" stdDeviation="${n(p.blur)}" result="${t('b')}"/>`
        + `<feMerge result="${r}"><feMergeNode in="${t('b')}"/><feMergeNode in="${cur}"/></feMerge>`; break;
    case 'outline':
      s += growAlpha(cur, n(p.width), t('d')) + flood(p.color as string, n(p.opacity), t('f'))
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
    case 'watercolor': {
      // watercolour: wobbly edges; pigment pooled along the edges; granulation in the paper grain; blooms
      // (pale back-runs with dark rims where the water pushed the pigment). Every layer is the shape's own colour
      // made denser (multiplied by itself) or paler, so it never greys the colour.
      const seed = n(p.seed) || 1, wob = n(p.wobble), pool = n(p.pool), pw = Math.max(0.5, n(p.poolWidth)), gr = n(p.granulate), bl = n(p.blooms), be = n(p.bloomEdge);
      let w = cur;
      if (wob > 0) { s += `<feTurbulence type="fractalNoise" baseFrequency="${(0.6 / (wob * 6 + 6)).toFixed(4)}" numOctaves="3" seed="${seed}" result="${t('wt')}"/><feDisplacementMap in="${cur}" in2="${t('wt')}" scale="${wob * 2}" xChannelSelector="R" yChannelSelector="G" result="${t('w')}"/>`; w = t('w'); }
      // denser pigment (the colour multiplied by itself) and paler wash (towards the paper)
      s += `<feBlend in="${w}" in2="${w}" mode="multiply" result="${t('dk')}"/>`;
      const aOnly = (src: string, res: string) => `<feColorMatrix in="${src}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="${res}"/>`;
      s += aOnly(w, t('a'));
      const layers: string[] = [w];
      if (bl > 0) {
        const bs = Math.max(10, n(p.bloomSize)), f = (1 / bs).toFixed(5), lift = (0.5 * bl).toFixed(3), rag = n(p.bloomRag), fol = n(p.bloomFollow);
        // the bloom field: low-frequency noise (made opaque so it can be added to), pushed up near the shape's
        // edges where water collects, then frayed by finer noise so the blooms get ragged, cauliflower edges
        s += `<feTurbulence type="fractalNoise" baseFrequency="${f}" numOctaves="4" seed="${seed + 7}" result="${t('bt0')}"/>`
          + `<feColorMatrix in="${t('bt0')}" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="${t('bt')}"/>`;
        let field = t('bt');
        if (fol > 0) {
          // the wide blur reads the plain shape (not the wobbled one): zoomed in, the engine then only works out the
          // wobble and noise near the area being drawn, and the blur itself is cheap on a plain shape
          s += aOnly(cur, t('a0')) + `<feGaussianBlur in="${t('a0')}" stdDeviation="${(bs * 0.18).toFixed(2)}" result="${t('fb')}"/>`
            + `<feComposite in="${t('a')}" in2="${t('fb')}" operator="arithmetic" k1="0" k2="1" k3="-1" k4="0" result="${t('fe0')}"/>`
            + `<feColorMatrix in="${t('fe0')}" type="matrix" values="0 0 0 1 0  0 0 0 0 0  0 0 0 0 0  0 0 0 0 1" result="${t('fe')}"/>`
            + `<feComposite in="${t('bt')}" in2="${t('fe')}" operator="arithmetic" k1="0" k2="1" k3="${(0.35 * fol).toFixed(3)}" k4="${(-0.06 * fol).toFixed(3)}" result="${t('bf')}"/>`;
          field = t('bf');
        }
        if (rag > 0) {
          s += `<feTurbulence type="turbulence" baseFrequency="${(6 / bs).toFixed(5)}" numOctaves="3" seed="${seed + 11}" result="${t('rt')}"/>`
            + `<feDisplacementMap in="${field}" in2="${t('rt')}" scale="${(bs * 0.22 * rag).toFixed(2)}" xChannelSelector="R" yChannelSelector="G" result="${t('rg')}"/>`;
          field = t('rg');
        }
        s += `<feColorMatrix in="${field}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  14 0 0 0 -7.4" result="${t('bm')}"/>`
          + `<feComponentTransfer in="${w}" result="${t('lt')}"><feFuncR type="linear" slope="${(1 - +lift).toFixed(3)}" intercept="${lift}"/><feFuncG type="linear" slope="${(1 - +lift).toFixed(3)}" intercept="${lift}"/><feFuncB type="linear" slope="${(1 - +lift).toFixed(3)}" intercept="${lift}"/></feComponentTransfer>`
          + `<feComposite in="${t('lt')}" in2="${t('bm')}" operator="in" result="${t('bl')}"/>`;
        layers.push(t('bl'));
        if (be > 0) {
          s += `<feGaussianBlur in="${t('bm')}" stdDeviation="3" result="${t('bb')}"/>`
            + `<feComposite in="${t('bb')}" in2="${t('bm')}" operator="arithmetic" k1="0" k2="1" k3="-1" k4="0" result="${t('rd')}"/>`
            + `<feComponentTransfer in="${t('rd')}" result="${t('rm')}"><feFuncA type="linear" slope="${(4 * be).toFixed(3)}"/></feComponentTransfer>`
            + `<feComposite in="${t('dk')}" in2="${t('rm')}" operator="in" result="${t('br')}"/>`;
          layers.push(t('br'));
        }
      }
      if (pool > 0) {
        s += `<feGaussianBlur in="${t('a')}" stdDeviation="${pw}" result="${t('ab')}"/>`
          + `<feComposite in="${t('a')}" in2="${t('ab')}" operator="arithmetic" k1="0" k2="1" k3="-1" k4="0" result="${t('ed')}"/>`
          + `<feComponentTransfer in="${t('ed')}" result="${t('em')}"><feFuncA type="linear" slope="${(3.2 * pool).toFixed(3)}"/></feComponentTransfer>`
          + `<feComposite in="${t('dk')}" in2="${t('em')}" operator="in" result="${t('el')}"/>`;
        layers.push(t('el'));
      }
      if (gr > 0) {
        // pigment settling in the paper's hollows: clumps a few pixels across, not single-pixel noise
        const f = (0.3 / Math.max(0.2, n(p.grain))).toFixed(4);
        s += `<feTurbulence type="fractalNoise" baseFrequency="${f}" numOctaves="3" seed="${seed + 3}" result="${t('gt')}"/>`
          + `<feColorMatrix in="${t('gt')}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${(2.6 * gr).toFixed(3)} 0 0 0 ${(-1.15 * gr).toFixed(3)}" result="${t('gm0')}"/>`
          + `<feGaussianBlur in="${t('gm0')}" stdDeviation="0.8" result="${t('gm')}"/>`
          + `<feComposite in="${t('dk')}" in2="${t('gm')}" operator="in" result="${t('gl')}"/>`;
        layers.push(t('gl'));
      }
      s += `<feMerge result="${t('m')}">${layers.map(l => `<feMergeNode in="${l}"/>`).join('')}</feMerge><feComposite in="${t('m')}" in2="${w}" operator="in" result="${r}"/>`;
      break;
    }
    case 'haze': {
      // atmospheric perspective: colours (not alpha) fade towards the haze colour with distance
      const o = Math.max(0, Math.min(1, n(p.amount)));
      s += flood(p.color as string, 1, t('f')) + `<feComposite in="${t('f')}" in2="${cur}" operator="in" result="${t('c')}"/>`
        + `<feComposite in="${t('c')}" in2="${cur}" operator="arithmetic" k1="0" k2="${o}" k3="${1 - o}" k4="0" result="${r}"/>`; break;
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
      s += `<feComponentTransfer in="${g}" result="${t('c')}"><feFuncR type="linear" slope="${c}" intercept="${(0.5 - 0.5 * c).toFixed(3)}"/><feFuncG type="linear" slope="${c}" intercept="${(0.5 - 0.5 * c).toFixed(3)}"/><feFuncB type="linear" slope="${c}" intercept="${(0.5 - 0.5 * c).toFixed(3)}"/></feComponentTransfer>`;
      let tc = t('c');
      if (p.colorize === 'tinted') {
        // tinted: the texture runs from the tint colour (dark) to white, so multiplying or overlaying it adds pigment, not grey
        const k = parseColor(String(p.tint || '#4b3566'));
        s += `<feComponentTransfer in="${tc}" result="${t('tn')}"><feFuncR type="table" tableValues="${(k.r / 255).toFixed(3)} 1"/><feFuncG type="table" tableValues="${(k.g / 255).toFixed(3)} 1"/><feFuncB type="table" tableValues="${(k.b / 255).toFixed(3)} 1"/></feComponentTransfer>`;
        tc = t('tn');
      }
      s += `<feComposite in="${tc}" in2="${cur}" operator="in" result="${t('gi')}"/>`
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
  // light effects end in fine grain (±1 level): smooth glows and falloffs would otherwise show 8-bit banding
  if (act.some(e => DITHER.has(e.type))) {
    s += `<feTurbulence type="fractalNoise" baseFrequency="0.7" numOctaves="1" seed="7" result="dz"/>`
      + `<feColorMatrix in="dz" type="matrix" values="3 0 0 0 -1  0 3 0 0 -1  0 0 3 0 -1  0 0 0 0 1" result="dzc"/>`
      + `<feComposite in="${cur}" in2="dzc" operator="arithmetic" k1="0" k2="1" k3="0.012" k4="-0.012" result="dith"/>`;
  }
  if (box && isFinite(box.x) && isFinite(box.w)) {
    const m = fxMargin(act);
    const r = (v: number) => +v.toFixed(2);
    // data-r: the full region, data-m: how far the effects reach (the canvas clips the region to the view)
    let x0 = box.x - m, y0 = box.y - m, x1 = box.x + box.w + m, y1 = box.y + box.h + m;
    for (const e of act) { const a = needArea(e, box || place); if (a) { x0 = Math.min(x0, a.x); y0 = Math.min(y0, a.y); x1 = Math.max(x1, a.x + a.w); y1 = Math.max(y1, a.y + a.h); } }
    const R = [r(x0), r(y0), r(x1 - x0), r(y1 - y0)];
    // data-in: how far the effects read around a pixel (clipping the region needs at least this much)
    return `<filter id="${id}" filterUnits="userSpaceOnUse" x="${R[0]}" y="${R[1]}" width="${R[2]}" height="${R[3]}" data-r="${R.join(' ')}" data-m="${r(m)}" data-in="${r(fxReadReach(act))}" color-interpolation-filters="sRGB">${s}</filter>`;
  }
  // zoom-blurred light (shafts, natural rays) costs per pixel of region: keep a layer's region near its page
  if (place && act.some(e => e.type === 'lightShafts')) {
    const m = fxMargin(act) + 0.1 * Math.max(place.w, place.h), r = (v: number) => +v.toFixed(2);
    return `<filter id="${id}" filterUnits="userSpaceOnUse" x="${r(place.x - m)}" y="${r(place.y - m)}" width="${r(place.w + 2 * m)}" height="${r(place.h + 2 * m)}" color-interpolation-filters="sRGB">${s}</filter>`;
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
type Box = { x: number; y: number; w: number; h: number };
/**
 * Canvas only: ready-made bitmaps of Light Shafts' light by effect id (null: not ready yet, draw none). Set by
 * the renderer around building a layer's filter (see lightraster.ts); exports leave it empty and compute.
 */
export const bakeCtx: { map: Map<string, { url: string; box: Box } | null> | null } = { map: null };
/** Effects whose result gets a final fine grain against banding. */
const DITHER = new Set(['light', 'lightRays', 'bloom', 'fog', 'vignette', 'rimLight', 'lightSpots', 'lensFlare', 'lightShafts', 'glowOrb']);
/** Where a light / atmosphere effect is placed: the object's box (layers: the page). */
const placeOf = (box?: Box | null) => box && isFinite(box.x) && box.w > 0 && box.h > 0 ? box : { x: 0, y: 0, w: 100, h: 100 };
const rgb = (c: string) => { const k = parseColor(c); return `rgb(${k.r | 0},${k.g | 0},${k.b | 0})`; };
/** Mixes two colours (k = 0: a, 1: b). */
const mixC = (a: string, b: string, k: number) => { const A = parseColor(a), B = parseColor(b), m = (u: number, v: number) => Math.round(u + (v - u) * k); return `rgb(${m(A.r, B.r)},${m(A.g, B.g)},${m(A.b, B.b)})`; };
/** A seeded random sequence (the same rays every redraw). */
function rng(seed: number) { let s = (Math.floor(seed) * 2654435761) >>> 0 || 1; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }
const f = (v: number) => +v.toFixed(2);
/** Encoded images are reused while their settings stay the same (redraws rebuild the filter markup). */
const urlCache = new Map<string, string>();
function cachedUrl(svg: string) {
  let u = urlCache.get(svg);
  if (u !== undefined) return u;
  u = svgUrl(svg); urlCache.set(svg, u);
  if (urlCache.size > 160) urlCache.delete(urlCache.keys().next().value as string);
  return u;
}
/** An SVG drawn over the effect's box as a filter input. */
const boxImage = (b: Box, inner: string, res: string) =>
  `<feImage href="${cachedUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${f(b.w)}" height="${f(b.h)}" viewBox="${f(b.x)} ${f(b.y)} ${f(b.w)} ${f(b.h)}" preserveAspectRatio="none">${inner}</svg>`)}" x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" preserveAspectRatio="none" result="${res}"/>`;
const rectOf = (b: Box, fill: string) => `<rect x="${f(b.x)}" y="${f(b.y)}" width="${f(b.w)}" height="${f(b.h)}" fill="${fill}"/>`;
/** The box grown to also take in a point (and some room around it). */
const withPoint = (b: Box, x: number, y: number, pad: number): Box => {
  const x0 = Math.min(b.x, x - pad), y0 = Math.min(b.y, y - pad), x1 = Math.max(b.x + b.w, x + pad), y1 = Math.max(b.y + b.h, y + pad);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
};
/**
 * Gradient stops that follow a smooth curve (opacity `op(t)`, colour fixed or `col(t)`): a straight two- or
 * three-stop ramp kinks where the stops meet, and the eye sees those kinks as rings.
 */
function curve(col: string | ((t: number) => string), op: (t: number) => number, n = 12, o0 = 0, o1 = 1) {
  let s = '';
  for (let i = 0; i <= n; i++) {
    const t = i / n, a = Math.max(0, Math.min(1, op(t)));
    s += `<stop offset="${(o0 + (o1 - o0) * t).toFixed(4)}" stop-color="${typeof col === 'string' ? col : col(t)}" stop-opacity="${a.toFixed(4)}"/>`;
  }
  return s;
}
/** Light falloff: a bright centre with a long soft tail that reaches 0 (with no kink) at the edge. */
const fall = (t: number) => (1 - t * t) ** 2 / (1 + 6 * t * t);
const smooth = (t: number) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const radial = (id: string, cx: number, cy: number, r: number, stops: string) => `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${f(cx)}" cy="${f(cy)}" r="${f(Math.max(0.01, r))}">${stops}</radialGradient>`;
const srcOf = (p: Record<string, number | string>, b: Box) => ({ x: b.x + (n(p.x) / 100) * b.w, y: b.y + (n(p.y) / 100) * b.h });
/** Natural rays start from a small glow at the source, which may sit outside the object: the filter region must include it. */
function needArea(e: Effect, box?: Box | null): Box | null {
  void e; void box; return null; // (none at the moment: every placed effect draws within its box)
}

/**
 * Zoom blur toward the point S, the look of light scattered by air. Each pass averages the image with a copy
 * pulled toward S. Pulls compose (by a, then b, is by a + b − ab), so P passes give 2^P evenly spread samples
 * for the cost of P displacements. `len`: how far along the way to S the samples reach (0..1).
 */
function zoomBlur(input: string, S: { x: number; y: number }, b: Box, len: number, passes: number, t: (k: string) => string, out: string) {
  // displacement map: R = .5 + (Sx − x)/K, G = .5 + (Sy − y)/K, so a scale of s·K pulls a pixel s of the way to S
  const m = withPoint({ x: b.x - b.w * 0.1, y: b.y - b.h * 0.1, w: b.w * 1.2, h: b.h * 1.2 }, S.x, S.y, 1);
  const K = 2 * Math.max(Math.abs(S.x - m.x), Math.abs(S.x - m.x - m.w), Math.abs(S.y - m.y), Math.abs(S.y - m.y - m.h)) + 2;
  const ch = (v: number) => Math.round(255 * (0.5 + v / K));
  let s = boxImage(m, `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="${f(m.x)}" y1="0" x2="${f(m.x + m.w)}" y2="0"><stop offset="0" stop-color="rgb(${ch(S.x - m.x)},0,0)"/><stop offset="1" stop-color="rgb(${ch(S.x - m.x - m.w)},0,0)"/></linearGradient></defs>${rectOf(m, 'url(#g)')}`, t('mx'))
    + boxImage(m, `<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="0" y1="${f(m.y)}" x2="0" y2="${f(m.y + m.h)}"><stop offset="0" stop-color="rgb(0,${ch(S.y - m.y)},0)"/><stop offset="1" stop-color="rgb(0,${ch(S.y - m.y - m.h)},0)"/></linearGradient></defs>${rectOf(m, 'url(#g)')}`, t('my'))
    + `<feComposite in="${t('mx')}" in2="${t('my')}" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="${t('map')}"/>`;
  const U = -Math.log(1 - Math.min(0.985, Math.max(0.01, len))), P = Math.max(1, Math.min(8, Math.round(passes))), N = 2 ** P - 1;
  let e = input;
  for (let k = 0; k < P; k++) {
    const sk = 1 - Math.exp((-U * 2 ** k) / N), res = k === P - 1 ? out : t('za' + k);
    s += `<feDisplacementMap in="${e}" in2="${t('map')}" scale="${f(sk * K)}" xChannelSelector="R" yChannelSelector="G" result="${t('zd' + k)}"/>`
      + `<feComposite in="${e}" in2="${t('zd' + k)}" operator="arithmetic" k1="0" k2="0.5" k3="0.5" k4="0" result="${res}"/>`;
    e = res;
  }
  return s;
}
/** Two blurs added (a tight core and a wide halo), the way real glows fall off. */
const glowBlur = (input: string, r1: number, r2: number, w2: number, t: (k: string) => string, out: string) =>
  `<feGaussianBlur in="${input}" stdDeviation="${f(Math.max(0, r1))}" result="${t('gb1')}"/><feGaussianBlur in="${input}" stdDeviation="${f(Math.max(0.1, r2))}" result="${t('gb2')}"/>`
  + `<feComposite in="${t('gb1')}" in2="${t('gb2')}" operator="arithmetic" k1="0" k2="1" k3="${f(w2)}" k4="0" result="${out}"/>`;

function lightBody(e: Effect, cur: string, r: string, box?: Box | null): string {
  const p = e.p, t = (k: string) => `${r}${k}`, b = placeOf(box);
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
      // Reach: the light fades out with distance, smoothly to nothing at the reach
      const reach = kind !== 'sun' && n(p.reach) > 0 ? (n(p.reach) / 100) * diag : 0;
      if (reach) {
        s += boxImage(b, `<defs>${radial('g', lx, ly, reach, curve('#fff', fall, 14))}</defs>${rectOf(b, '#000')}${rectOf(b, 'url(#g)')}`, t('fo'))
          + `<feComposite in="${L}" in2="${t('fo')}" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" result="${t('df')}"/>`
          + `<feComponentTransfer in="${t('df')}" result="${t('dfa')}"><feFuncA type="linear" slope="0" intercept="1"/></feComponentTransfer>`;
        L = t('dfa');
      }
      const mode = String(p.mode || 'light & shade');
      let m = t('m');
      if (mode === 'add light') {
        // brightens what is lit, in proportion to its own colour (never darkens)
        s += `<feComposite in="${cur}" in2="${L}" operator="arithmetic" k1="${st}" k2="1" k3="0" k4="0" result="${m}"/>`;
      } else if (mode === 'coloured glow') {
        // the light's colour is added on top (lights up even black)
        s += `<feComposite in="${L}" in2="${cur}" operator="in" result="${t('li')}"/><feComposite in="${cur}" in2="${t('li')}" operator="arithmetic" k1="0" k2="1" k3="${st}" k4="0" result="${m}"/>`;
      } else {
        // art × (shadow colour × shadow level + light): lit parts can get brighter than the art itself. The light
        // amount is stored scaled down by E (images hold 0..1) and multiplied back up by the composite's k1.
        const tc = p.shadow ? parseColor(p.shadow as string) : { r: 255, g: 255, b: 255 };
        const ac = [tc.r, tc.g, tc.b].map(v => (am * v) / 255), E = Math.max(1, st + Math.max(...ac));
        const fn = (c: string, a: number) => `<feFunc${c} type="linear" slope="${(st / E).toFixed(4)}" intercept="${(a / E).toFixed(4)}"/>`;
        s += `<feComponentTransfer in="${L}" result="${t('L')}">${fn('R', ac[0])}${fn('G', ac[1])}${fn('B', ac[2])}<feFuncA type="linear" slope="0" intercept="1"/></feComponentTransfer>`
          + `<feComposite in="${cur}" in2="${t('L')}" operator="arithmetic" k1="${f(E)}" k2="0" k3="0" k4="0" result="${m}"/>`;
      }
      // glow in the air around the light (a soft halo of its colour)
      if (n(p.glow) > 0 && kind !== 'sun') {
        const gr = reach ? reach * 0.6 : Math.max(lz * 1.2, diag * 0.12);
        s += boxImage(b, `<defs>${radial('g', lx, ly, gr, curve(col, u => 0.6 * fall(u), 14))}</defs>${rectOf(b, 'url(#g)')}`, t('ag'))
          + `<feComposite in="${m}" in2="${t('ag')}" operator="arithmetic" k1="0" k2="1" k3="${f(n(p.glow))}" k4="0" result="${t('mg')}"/>`;
        m = t('mg');
      }
      if (n(p.shine) > 0) {
        s += `<feSpecularLighting in="${surf}" surfaceScale="${Math.max(depth, 1)}" specularConstant="${n(p.shine)}" specularExponent="22" lighting-color="${col}" result="${t('sp')}">${light}</feSpecularLighting>`
          + `<feComposite in="${t('sp')}" in2="${cur}" operator="in" result="${t('spi')}"/>`
          + `<feComposite in="${m}" in2="${t('spi')}" operator="arithmetic" k1="0" k2="1" k3="1" k4="0" result="${t('ms')}"/>`;
        m = t('ms');
      }
      return s + `<feComposite in="${m}" in2="${cur}" operator="in" result="${r}"/>`;
    }
    case 'rimLight': {
      // a lit band along the edges that face the light, bright at the edge and fading smoothly inward: the soft
      // shape minus the soft shape shifted away from the light (edges along the light's direction cancel out)
      const a = (n(p.angle) * Math.PI) / 180, w = Math.max(0.3, n(p.width)), bl = Math.max(0.3, n(p.soft) + w * 0.45);
      return `<feColorMatrix in="${cur}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="${t('a')}"/>`
        + `<feGaussianBlur in="${t('a')}" stdDeviation="${f(bl)}" result="${t('ab')}"/>`
        + `<feOffset in="${t('ab')}" dx="${f(-Math.cos(a) * w)}" dy="${f(-Math.sin(a) * w)}" result="${t('o')}"/>`
        + `<feComposite in="${t('ab')}" in2="${t('o')}" operator="arithmetic" k1="0" k2="2" k3="-2" k4="0" result="${t('e')}"/>`
        + `<feComposite in="${t('e')}" in2="${t('a')}" operator="in" result="${t('ei0')}"/>`
        + (n(p.adapt) > 0 ? darkMask(cur, n(p.adapt), t('dm')) + `<feComposite in="${t('ei0')}" in2="${t('dm')}" operator="in" result="${t('ei')}"/>` : `<feOffset in="${t('ei0')}" result="${t('ei')}"/>`)
        + `<feFlood flood-color="${rgb(p.color as string)}" result="${t('c')}"/><feComposite in="${t('c')}" in2="${t('ei')}" operator="in" result="${t('rc')}"/>`
        + `<feComposite in="${cur}" in2="${t('rc')}" operator="arithmetic" k1="0" k2="1" k3="${n(p.strength)}" k4="0" result="${t('ad')}"/>`
        + `<feComposite in="${t('ad')}" in2="${cur}" operator="in" result="${r}"/>`;
    }
    case 'lightRays': {
      const S = srcOf(p, b), L = (n(p.length) / 100) * diag, col = rgb(p.color as string);
      const cnt = Math.max(1, Math.round(n(p.count))), spread = (n(p.spread) * Math.PI) / 180, dir = (n(p.angle) * Math.PI) / 180;
      let s: string;
      // the fan the rays shine into, with soft sides (none for a full circle)
      const wedge = (bx: Box) => {
        if (spread >= Math.PI * 1.98) return '';
        const half = spread / 2 + 0.08, R = L * 1.6, pt = (a: number) => `${f(S.x + Math.cos(a) * R)},${f(S.y + Math.sin(a) * R)}`;
        return boxImage(bx, `<defs><filter id="w" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${f(Math.max(1, L * 0.05))}"/></filter></defs><path d="M${f(S.x)},${f(S.y)}L${pt(dir - half)}L${pt(dir - half / 2)}L${pt(dir)}L${pt(dir + half / 2)}L${pt(dir + half)}Z" fill="#fff" filter="url(#w)"/>`, t('wg'));
      };
      if (p.style === 'natural') {
        // many thin shafts of uneven width, brightness and length (a few strong, most faint), overlapping and
        // softened: the look of sunlight through cloud or leaves, without hard edges
        const R = rng(n(p.seed)), wid = n(p.width), m = Math.min(240, cnt * 5), full = spread >= Math.PI * 1.98;
        let rays = '';
        for (let i = 0; i < m; i++) {
          const a = dir + (full ? R() * Math.PI * 2 : (R() - 0.5) * spread * (0.6 + 0.4 * R()));
          const hw = (Math.max(spread, 0.2) / cnt) * 0.12 * wid * (0.15 + 1.6 * R() ** 2), len = L * (0.45 + R() * 0.55), op = 0.08 + 0.92 * R() ** 2.5;
          rays += `<path d="M${f(S.x)},${f(S.y)}L${f(S.x + Math.cos(a - hw) * len)},${f(S.y + Math.sin(a - hw) * len)}L${f(S.x + Math.cos(a + hw) * len)},${f(S.y + Math.sin(a + hw) * len)}Z" fill-opacity="${op.toFixed(2)}"/>`;
        }
        const g = radial('g', S.x, S.y, L, curve(col, u => smooth(u / 0.05) * (1 - u) ** 2.2, 16));
        s = boxImage(b, `<defs>${g}</defs><g fill="url(#g)">${rays}</g>`, t('i'));
        const sf = Math.max(0.5, n(p.soft));
        s += glowBlur(t('i'), sf * 0.6, sf * 2.5 + L * 0.008, 0.8, t, t('b'));
        const w = wedge(b);
        let top = t('b');
        if (w) { s += w + `<feComposite in="${top}" in2="${t('wg')}" operator="in" result="${t('bw')}"/>`; top = t('bw'); }
        s += `<feComponentTransfer in="${top}" result="${t('o')}"><feFuncA type="linear" slope="${f(n(p.opacity) * 1.4)}"/></feComponentTransfer>`;
      } else {
        // a fan of beams: each fades in near the source and out along its length (smoothly), softened by a tight
        // and a wide blur, over a faint cone of scattered light
        const R = rng(n(p.seed)), wid = n(p.width);
        let rays = '';
        for (let i = 0; i < cnt; i++) {
          const a = dir + (cnt === 1 ? 0 : (i / (cnt - 1) - 0.5) * spread) + (R() - 0.5) * (spread / cnt) * 0.8;
          const hw = (spread / cnt) * 0.22 * wid * (0.4 + R() * 1.2), len = L * (0.6 + R() * 0.4), op = 0.3 + R() * 0.7;
          rays += `<path d="M${f(S.x)},${f(S.y)}L${f(S.x + Math.cos(a - hw) * len)},${f(S.y + Math.sin(a - hw) * len)}L${f(S.x + Math.cos(a + hw) * len)},${f(S.y + Math.sin(a + hw) * len)}Z" fill-opacity="${op.toFixed(2)}"/>`;
        }
        const half = Math.min(Math.PI, spread / 2 + 0.05);
        const cone = spread < Math.PI * 1.98
          ? `<path d="M${f(S.x)},${f(S.y)}L${f(S.x + Math.cos(dir - half) * L)},${f(S.y + Math.sin(dir - half) * L)}L${f(S.x + Math.cos(dir) * L * 1.05)},${f(S.y + Math.sin(dir) * L * 1.05)}L${f(S.x + Math.cos(dir + half) * L)},${f(S.y + Math.sin(dir + half) * L)}Z" fill-opacity="0.18"/>`
          : `<circle cx="${f(S.x)}" cy="${f(S.y)}" r="${f(L)}" fill-opacity="0.18"/>`;
        const g = radial('g', S.x, S.y, L, curve(col, u => smooth(u / 0.06) * (1 - u) ** 1.6, 14));
        s = boxImage(b, `<defs>${g}</defs><g fill="url(#g)">${cone}${rays}</g>`, t('i'));
        const sf = n(p.soft);
        s += sf > 0 ? glowBlur(t('i'), sf, sf * 3 + L * 0.01, 0.6, t, t('b')) : `<feOffset in="${t('i')}" result="${t('b')}"/>`;
        s += `<feComponentTransfer in="${t('b')}" result="${t('o')}"><feFuncA type="linear" slope="${n(p.opacity)}"/></feComponentTransfer>`;
      }
      const mode = String(p.mode);
      if (mode === 'inside') s += `<feComposite in="${t('o')}" in2="${cur}" operator="atop" result="${r}"/>`;
      else if (mode === 'screen inside') s += `<feBlend in="${t('o')}" in2="${cur}" mode="screen" result="${t('s')}"/><feComposite in="${t('s')}" in2="${cur}" operator="in" result="${r}"/>`;
      else s += `<feBlend in="${t('o')}" in2="${cur}" mode="screen" result="${r}"/>`;
      return s;
    }
    case 'lightShafts': {
      // volumetric light: the bright parts of the art (or the shape) near the source, zoom-blurred away from it.
      // Dark shapes between the source and a pixel block the light, so rays stream past silhouettes.
      const S = srcOf(p, b), reach = Math.max(1, (n(p.reach) / 100) * diag), C = parseColor(p.color as string);
      const bk = bakeCtx.map?.get(e.id);
      if (bk === null) return `<feOffset in="${cur}" result="${r}"/>`;
      const cm = `0 0 0 0 ${(C.r / 255).toFixed(3)}  0 0 0 0 ${(C.g / 255).toFixed(3)}  0 0 0 0 ${(C.b / 255).toFixed(3)}`;
      let s: string;
      if (p.source === 'shape') s = `<feColorMatrix in="${cur}" type="matrix" values="${cm}  0 0 0 1 0" result="${t('k')}"/>`;
      else {
        const th = Math.min(0.98, n(p.threshold)), k = 1.4 / Math.max(0.03, 1 - th);
        s = `<feColorMatrix in="${cur}" type="matrix" values="${cm}  ${f(0.2126 * k)} ${f(0.7152 * k)} ${f(0.0722 * k)} 0 ${f(-th * k)}" result="${t('k0')}"/>`
          + `<feComposite in="${t('k0')}" in2="${cur}" operator="in" result="${t('k')}"/>`;
      }
      const ex = withPoint(b, S.x, S.y, 1);
      if (bk) s = `<feImage href="${bk.url}" x="${f(bk.box.x)}" y="${f(bk.box.y)}" width="${f(bk.box.w)}" height="${f(bk.box.h)}" preserveAspectRatio="none" result="${t('zb')}"/>`;
      else s += boxImage(ex, `<defs>${radial('g', S.x, S.y, reach, curve('#fff', fall, 12))}</defs>${rectOf(ex, 'url(#g)')}`, t('dk'))
        + `<feComposite in="${t('k')}" in2="${t('dk')}" operator="in" result="${t('em')}"/>`
        + zoomBlur(t('em'), S, b, Math.min(0.98, n(p.length) / 100), n(p.quality) || 5, t, t('z'));
      let top = t('z');
      if (bk) top = t('zb');
      else if (n(p.soft) > 0) { s += `<feGaussianBlur in="${top}" stdDeviation="${f(n(p.soft))}" result="${t('zb')}"/>`; top = t('zb'); }
      if (p.__only) return s + `<feOffset in="${top}" result="${r}"/>`; // (the light alone, for the canvas bitmap)
      s += `<feComposite in="${cur}" in2="${top}" operator="arithmetic" k1="0" k2="1" k3="${f(n(p.intensity))}" k4="0" result="${p.mode === 'inside' ? t('ad') : r}"/>`;
      if (p.mode === 'inside') s += `<feComposite in="${t('ad')}" in2="${cur}" operator="in" result="${r}"/>`;
      return s;
    }
    case 'glowOrb': {
      // a light seen directly: a white-hot core, a glow of its colour and a wide faint haze
      const S = srcOf(p, b), R = Math.max(0.3, (n(p.size) / 100) * diag), col = rgb(p.color as string), core = n(p.core), hz = n(p.haze);
      let g = '<defs>';
      g += radial('h', S.x, S.y, R * 6, curve(col, u => 0.3 * hz * fall(u), 14));
      g += radial('g', S.x, S.y, R * 1.8, curve(col, u => fall(u), 14));
      if (core > 0) g += radial('c', S.x, S.y, R * (0.25 + 0.5 * core), curve(u => mixC('#ffffff', col, smooth(u * 1.3)), u => (1 - smooth(u)) * (0.6 + 0.4 * core), 10));
      g += '</defs>';
      if (hz > 0) g += `<circle cx="${f(S.x)}" cy="${f(S.y)}" r="${f(R * 6)}" fill="url(#h)"/>`;
      g += `<circle cx="${f(S.x)}" cy="${f(S.y)}" r="${f(R * 1.8)}" fill="url(#g)"/>`;
      if (core > 0) g += `<circle cx="${f(S.x)}" cy="${f(S.y)}" r="${f(R * (0.25 + 0.5 * core))}" fill="url(#c)"/>`;
      let s = boxImage(b, g, t('i'));
      s += `<feComposite in="${cur}" in2="${t('i')}" operator="arithmetic" k1="0" k2="1" k3="${f(n(p.intensity))}" k4="0" result="${p.mode === 'inside' ? t('ad') : r}"/>`;
      if (p.mode === 'inside') s += `<feComposite in="${t('ad')}" in2="${cur}" operator="in" result="${r}"/>`;
      return s;
    }
    case 'bloom': {
      // the bright parts (above the threshold, with a soft knee) glowing: a tight glow plus a wide halo
      const th = n(p.threshold), k = 1 / Math.max(0.02, 1 - th), rad = n(p.radius), wide = p.wide === undefined ? 0 : n(p.wide);
      let s = `<feColorMatrix in="${cur}" type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  ${f(0.2126 * k)} ${f(0.7152 * k)} ${f(0.0722 * k)} 0 ${f(-th * k)}" result="${t('k')}"/>`
        + `<feComposite in="${t('k')}" in2="${cur}" operator="in" result="${t('ki')}"/>`;
      s += wide > 0 ? glowBlur(t('ki'), rad, rad * 3.5, wide * 0.8, t, t('b')) : `<feGaussianBlur in="${t('ki')}" stdDeviation="${rad}" result="${t('b')}"/>`;
      return s + `<feComposite in="${cur}" in2="${t('b')}" operator="arithmetic" k1="0" k2="1" k3="${n(p.strength)}" k4="0" result="${r}"/>`;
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
        s += boxImage(b, `<defs><linearGradient id="g" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${curve('#000', u => 1 - smooth(u), 10)}</linearGradient></defs>${rectOf(b, 'url(#g)')}`, t('g'));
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
      // eased darkening (a straight ramp shows a ring where it starts)
      let s = boxImage(b, `<defs>${grad}${curve(rgb(p.color as string), u => smooth(u) ** 1.2, 12, inner, o1)}</radialGradient></defs>${rectOf(b, 'url(#g)')}`, t('i'));
      s += `<feComponentTransfer in="${t('i')}" result="${t('o')}"><feFuncA type="linear" slope="${n(p.strength)}"/></feComponentTransfer><feComposite in="${t('o')}" in2="${cur}" operator="atop" result="${r}"/>`;
      return s;
    }
    case 'lightSpots': {
      // light broken up by leaves (dappled), rippling water (caustics) or glints (sparkles)
      const size = Math.max(1, n(p.size)), cov = n(p.coverage), pat = String(p.pattern), seed = n(p.seed), fq = 1 / size;
      let s: string;
      const alpha = (inp: string, k: number, c: number, out: string) => `<feColorMatrix in="${inp}" type="matrix" values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${f(k)} 0 0 0 ${f(c)}" result="${out}"/>`;
      if (pat === 'caustics') {
        // two layers of bright veins (where turbulence is near 0) at different scales, brighter in patches
        const th = 0.035 + 0.08 * cov, k = 1 / th;
        s = `<feTurbulence type="turbulence" baseFrequency="${fq.toFixed(5)}" numOctaves="1" seed="${seed}" result="${t('n')}"/>` + alpha(t('n'), -k, 1, t('a1'))
          + `<feTurbulence type="turbulence" baseFrequency="${(fq * 1.7).toFixed(5)}" numOctaves="1" seed="${seed + 11}" result="${t('n2')}"/>` + alpha(t('n2'), -k * 1.3 * 0.5, 0.5, t('a2'))
          + `<feComposite in="${t('a1')}" in2="${t('a2')}" operator="arithmetic" k1="0" k2="0.9" k3="0.55" k4="0" result="${t('av')}"/>`
          + `<feTurbulence type="fractalNoise" baseFrequency="${(fq * 0.3).toFixed(5)}" numOctaves="2" seed="${seed + 3}" result="${t('pn')}"/>` + alpha(t('pn'), 3.2, -0.95, t('pa'))
          + `<feComposite in="${t('av')}" in2="${t('pa')}" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" result="${t('a')}"/>`;
      } else if (pat === 'sparkles') {
        const th = 0.82 - 0.14 * cov;
        s = `<feTurbulence type="fractalNoise" baseFrequency="${(fq / 0.15).toFixed(5)}" numOctaves="1" seed="${seed}" result="${t('n')}"/>` + alpha(t('n'), 14, -14 * th, t('a'));
      } else {
        // soft round-ish spots of sun, uneven in brightness
        const th = 0.72 - 0.4 * cov;
        s = `<feTurbulence type="fractalNoise" baseFrequency="${fq.toFixed(5)}" numOctaves="3" seed="${seed}" result="${t('n')}"/>` + alpha(t('n'), 5, -5 * th, t('a'));
      }
      const sf = n(p.soft);
      if (pat !== 'sparkles') s += glowBlur(t('a'), sf, sf * 3 + size * 0.04, 0.45, t, t('ab'));
      else s += sf > 0 ? `<feGaussianBlur in="${t('a')}" stdDeviation="${sf}" result="${t('ab')}"/>` : `<feOffset in="${t('a')}" result="${t('ab')}"/>`;
      s += `<feFlood flood-color="${rgb(p.color as string)}" result="${t('c')}"/><feComposite in="${t('c')}" in2="${t('ab')}" operator="in" result="${t('sc')}"/>`;
      if (p.mode === 'whole area') s += `<feComposite in="${cur}" in2="${t('sc')}" operator="arithmetic" k1="0" k2="1" k3="${n(p.strength)}" k4="0" result="${r}"/>`;
      else s += `<feComposite in="${t('sc')}" in2="${cur}" operator="in" result="${t('si')}"/><feComposite in="${cur}" in2="${t('si')}" operator="arithmetic" k1="0" k2="1" k3="${n(p.strength)}" k4="0" result="${t('ad')}"/><feComposite in="${t('ad')}" in2="${cur}" operator="in" result="${r}"/>`;
      return s;
    }
    case 'particles': {
      // seeded specks drawn over the box: dust, embers, snow, fireflies, bokeh or star glints. With depth of
      // field, each speck is near (big, soft, faint), middle or far (small, sharp).
      const R = rng(n(p.seed)), cnt = Math.max(1, Math.min(800, Math.round(n(p.count)))), sz = Math.max(0.2, n(p.size)), vary = n(p.vary);
      const kind = String(p.kind), from = String(p.from), col = rgb(p.color as string), dof = p.depth === undefined ? 0 : n(p.depth);
      const pos = () => {
        let u = R(), v = R();
        const bias = (q: number) => Math.pow(q, 2.2); // most particles near the chosen edge
        if (from === 'bottom') v = 1 - bias(v); else if (from === 'top') v = bias(v); else if (from === 'left') u = bias(u); else if (from === 'right') u = 1 - bias(u);
        else if (from === 'centre') { const a = R() * Math.PI * 2, d = bias(R()) * 0.5; u = 0.5 + Math.cos(a) * d; v = 0.5 + Math.sin(a) * d; }
        return [b.x + u * b.w, b.y + v * b.h];
      };
      const groups = ['', '', ''], ZS = [0.7, 1, 2], ZO = [1, 1, 0.6];
      for (let i = 0; i < cnt; i++) {
        const [x, y] = pos(), z = R(), d = z < 0.55 ? 0 : z < 0.87 ? 1 : 2;
        const zs = 1 + (ZS[d] - 1) * dof;
        const rr = sz * (1 - vary + vary * 2 * R()) * (kind === 'bokeh' ? 4 : 1) * zs;
        const op = (kind === 'bokeh' ? 0.25 + R() * 0.45 : kind === 'dust' ? 0.2 + R() * 0.8 : 0.55 + R() * 0.45) * (1 + (ZO[d] - 1) * dof);
        let el: string;
        if (kind === 'stars') {
          const l = rr * 3, wd = rr * 0.3;
          el = `<path d="M${f(x - l)},${f(y)}L${f(x - wd)},${f(y - wd)}L${f(x)},${f(y - l)}L${f(x + wd)},${f(y - wd)}L${f(x + l)},${f(y)}L${f(x + wd)},${f(y + wd)}L${f(x)},${f(y + l)}L${f(x - wd)},${f(y + wd)}Z" fill-opacity="${op.toFixed(2)}"/><circle cx="${f(x)}" cy="${f(y)}" r="${f(wd * 1.6)}" fill="#fff" fill-opacity="${op.toFixed(2)}"/>`;
        } else if (kind === 'bokeh') el = `<circle cx="${f(x)}" cy="${f(y)}" r="${f(rr)}" fill="url(#bk)" fill-opacity="${op.toFixed(2)}"/>`;
        else if (kind === 'embers') { const a = R() * 180; el = `<ellipse cx="${f(x)}" cy="${f(y)}" rx="${f(rr * 1.8)}" ry="${f(rr * 0.7)}" transform="rotate(${f(a)} ${f(x)} ${f(y)})" fill-opacity="${op.toFixed(2)}"/>`; }
        else el = `<circle cx="${f(x)}" cy="${f(y)}" r="${f(rr)}" fill-opacity="${op.toFixed(2)}"/>`;
        groups[d] += el;
      }
      const base = kind === 'snow' || kind === 'dust' ? 0.25 : kind === 'bokeh' ? 0.25 : 0, BL = [0, 0.3, 1.2];
      let defs = kind === 'bokeh' ? `<radialGradient id="bk"><stop offset="0" stop-color="${col}" stop-opacity="0.45"/><stop offset="0.7" stop-color="${col}" stop-opacity="0.55"/><stop offset="0.9" stop-color="${col}" stop-opacity="1"/><stop offset="1" stop-color="${col}" stop-opacity="0"/></radialGradient>` : '';
      let body = '';
      groups.forEach((g, d) => {
        if (!g) return;
        const bl = sz * (base + dof * BL[d]) * (kind === 'bokeh' ? 2 : 1);
        if (bl > 0.05) defs += `<filter id="s${d}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${f(bl)}"/></filter>`;
        body += `<g${bl > 0.05 ? ` filter="url(#s${d})"` : ''}>${g}</g>`;
      });
      let s = boxImage(b, `<defs>${defs}</defs><g fill="${col}">${body}</g>`, t('i'));
      s += `<feComponentTransfer in="${t('i')}" result="${t('o')}"><feFuncA type="linear" slope="${n(p.opacity)}"/></feComponentTransfer>`;
      let top = t('o');
      const gl = n(p.glow) * (kind === 'fireflies' ? 2.5 : kind === 'embers' ? 1.5 : 1);
      if (gl > 0) { s += glowBlur(t('o'), sz * gl * 1.2, sz * gl * 4, 0.5, t, t('g')) + `<feComposite in="${t('o')}" in2="${t('g')}" operator="arithmetic" k1="0" k2="1" k3="${f(Math.min(3, gl))}" k4="0" result="${t('og')}"/>`; top = t('og'); }
      if (p.mode === 'inside') s += `<feComposite in="${top}" in2="${cur}" operator="atop" result="${r}"/>`;
      else s += `<feMerge result="${r}"><feMergeNode in="${cur}"/><feMergeNode in="${top}"/></feMerge>`;
      return s;
    }
    case 'lensFlare': {
      // a white-hot core and glow at the source, tapered streaks, a soft halo ring, an optional wide streak,
      // and soft-edged "ghosts" (reflections inside the lens) along the line through the centre
      const S = srcOf(p, b), Z = Math.max(1, (n(p.size) / 100) * diag);
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2, R = rng(n(p.seed)), col = rgb(p.color as string), rb = n(p.rainbow), an = n(p.anamorphic);
      const tints = [col, 'rgb(255,150,90)', 'rgb(120,210,255)', 'rgb(180,120,255)', 'rgb(120,255,160)', 'rgb(255,230,120)'];
      const spectral = (u: number) => `hsl(${Math.round(280 - u * 280)},90%,65%)`;
      let defs = radial('c', S.x, S.y, Z, curve(u => mixC('#ffffff', col, smooth(u * 2.5)), u => fall(u), 14))
        + radial('gl', S.x, S.y, Z * 3.5, curve(col, u => 0.35 * fall(u), 12))
        + radial('h', S.x, S.y, Z * 2.8, curve(u => rb > 0 ? mixC(col, spectral((u - 0.78) / 0.16), rb) : col, u => 0.5 * Math.exp(-(((u - 0.86) / 0.05) ** 2)), 24))
        + `<linearGradient id="k">${curve(u => mixC(col, '#ffffff', 1 - Math.abs(2 * u - 1)), u => (1 - Math.abs(2 * u - 1)) ** 2.2, 12)}</linearGradient>`
        + `<linearGradient id="an">${curve(u => mixC(mixC(col, '#8fc0ff', 0.6), '#ffffff', (1 - Math.abs(2 * u - 1)) ** 3), u => (1 - Math.abs(2 * u - 1)) ** 1.6, 14)}</linearGradient>`
        + tints.map((c, i) => `<radialGradient id="g${i}"><stop offset="0" stop-color="${c}" stop-opacity="0.35"/><stop offset="0.65" stop-color="${c}" stop-opacity="0.5"/><stop offset="0.88" stop-color="${c}" stop-opacity="1"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></radialGradient>`).join('')
        + `<filter id="gb" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${f(Z * 0.025)}"/></filter>`
        + `<filter id="sb" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="${f(Z * 0.012)}"/></filter>`;
      let g = `<circle cx="${f(S.x)}" cy="${f(S.y)}" r="${f(Z * 3.5)}" fill="url(#gl)"/>`;
      if (n(p.halo) > 0) g += `<circle cx="${f(S.x)}" cy="${f(S.y)}" r="${f(Z * 2.8)}" fill="url(#h)" opacity="${n(p.halo)}"/>`;
      const diamond = (len: number, w: number, a: number, fill: string, op: number) => `<path d="M${f(S.x - len)},${f(S.y)}L${f(S.x)},${f(S.y - w)}L${f(S.x + len)},${f(S.y)}L${f(S.x)},${f(S.y + w)}Z" fill="${fill}" opacity="${op.toFixed(2)}" transform="rotate(${f(a)} ${f(S.x)} ${f(S.y)})"/>`;
      const st = Math.round(n(p.streaks));
      let sk = '';
      for (let i = 0; i < st; i++) sk += diamond(Z * (1.6 + R() * 2), Z * (0.018 + R() * 0.02), (i / st) * 180 + R() * 8, 'url(#k)', 0.2 + R() * 0.35);
      if (sk) g += `<g filter="url(#sb)">${sk}</g>`;
      if (an > 0) g += diamond(Math.max(b.w, b.h) * 0.6, Z * 0.06, 0, 'url(#an)', an);
      let gh = '';
      const ng = Math.round(n(p.ghosts));
      for (let i = 0; i < ng; i++) {
        const k = -0.4 + R() * 1.9, x = cx + (cx - S.x) * k, y = cy + (cy - S.y) * k, rr = Z * (0.08 + R() * 0.45);
        const ci = R() < rb ? 1 + Math.floor(R() * (tints.length - 1)) : 0, op = 0.1 + R() * 0.2;
        if (R() < 0.4) { // aperture-shaped ghost
          let d = ''; for (let j = 0; j < 6; j++) { const aa = (j / 6) * Math.PI * 2 + 0.3; d += (j ? 'L' : 'M') + f(x + Math.cos(aa) * rr) + ',' + f(y + Math.sin(aa) * rr); }
          gh += `<path d="${d}Z" fill="url(#g${ci})" fill-opacity="${op.toFixed(2)}"/>`;
        } else gh += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(rr)}" fill="url(#g${ci})" fill-opacity="${op.toFixed(2)}"/>`;
      }
      if (gh) g += `<g filter="url(#gb)">${gh}</g>`;
      g += `<circle cx="${f(S.x)}" cy="${f(S.y)}" r="${f(Z)}" fill="url(#c)"/>`;
      return boxImage(b, `<defs>${defs}</defs>${g}`, t('i'))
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
