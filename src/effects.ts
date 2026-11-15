import { Effect, EffectType, uid } from './model';
import { parseColor } from './color';

export interface ParamDef { key: string; label: string; kind: 'range' | 'color' | 'select' | 'check'; min?: number; max?: number; step?: number; options?: string[] }
export interface EffectDef { type: EffectType; label: string; group: 'Shading' | 'Light' | 'Stylize' | 'Color' | 'Blur & Distort'; defaults: Record<string, number | string>; params: ParamDef[] }

const R = (key: string, label: string, min: number, max: number, step = 1): ParamDef => ({ key, label, kind: 'range', min, max, step });
const C = (key: string, label: string): ParamDef => ({ key, label, kind: 'color' });

export const EFFECTS: EffectDef[] = [
  { type: 'dropShadow', label: 'Drop Shadow', group: 'Shading', defaults: { x: 4, y: 6, blur: 4, color: '#000000', opacity: 0.45 },
    params: [R('x', 'Offset X', -100, 100), R('y', 'Offset Y', -100, 100), R('blur', 'Blur', 0, 60, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'innerShadow', label: 'Inner Shadow', group: 'Shading', defaults: { x: -4, y: -6, blur: 6, color: '#1a1038', opacity: 0.55 },
    params: [R('x', 'Offset X', -100, 100), R('y', 'Offset Y', -100, 100), R('blur', 'Blur', 0, 60, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'bevel', label: 'Bevel & Emboss', group: 'Shading', defaults: { depth: 4, blur: 3, angle: 225, elevation: 40, shadow: 0.6, highlight: 0.5 },
    params: [R('depth', 'Depth', 0, 30, 0.5), R('blur', 'Softness', 0.5, 30, 0.5), R('angle', 'Light angle', 0, 360), R('elevation', 'Altitude', 5, 85), R('shadow', 'Shadow', 0, 1, 0.01), R('highlight', 'Highlight', 0, 1.5, 0.01)] },
  { type: 'longShadow', label: 'Long Shadow', group: 'Shading', defaults: { angle: 45, length: 40, color: '#000000', opacity: 0.3 },
    params: [R('angle', 'Angle', 0, 360), R('length', 'Length', 2, 300), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'outerGlow', label: 'Outer Glow', group: 'Light', defaults: { blur: 8, spread: 1, color: '#ffe066', opacity: 0.8 },
    params: [R('blur', 'Size', 0, 80, 0.5), R('spread', 'Spread', 0, 30, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'innerGlow', label: 'Inner Glow', group: 'Light', defaults: { blur: 8, color: '#ffffff', opacity: 0.7 },
    params: [R('blur', 'Size', 0, 80, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'outline', label: 'Outline', group: 'Stylize', defaults: { width: 3, color: '#000000', opacity: 1 },
    params: [R('width', 'Width', 0.5, 40, 0.5), C('color', 'Color'), R('opacity', 'Opacity', 0, 1, 0.01)] },
  { type: 'noise', label: 'Grain / Noise', group: 'Stylize', defaults: { amount: 0.25, scale: 0.9, seed: 1 },
    params: [R('amount', 'Amount', 0, 1, 0.01), R('scale', 'Fineness', 0.05, 3, 0.01), R('seed', 'Seed', 1, 100)] },
  { type: 'posterize', label: 'Posterize', group: 'Stylize', defaults: { levels: 4 }, params: [R('levels', 'Levels', 2, 16)] },
  { type: 'colorOverlay', label: 'Color Overlay', group: 'Color', defaults: { color: '#ff4c4c', opacity: 0.5 },
    params: [C('color', 'Color'), R('opacity', 'Strength', 0, 1, 0.01)] },
  { type: 'adjust', label: 'Adjust Color', group: 'Color', defaults: { hue: 0, sat: 1, bright: 1, contrast: 1 },
    params: [R('hue', 'Hue', -180, 180), R('sat', 'Saturation', 0, 3, 0.01), R('bright', 'Brightness', 0, 3, 0.01), R('contrast', 'Contrast', 0, 3, 0.01)] },
  { type: 'blur', label: 'Gaussian Blur', group: 'Blur & Distort', defaults: { r: 3 }, params: [R('r', 'Radius', 0, 60, 0.25)] },
  { type: 'motionBlur', label: 'Motion Blur', group: 'Blur & Distort', defaults: { angle: 0, amount: 8 }, params: [R('angle', 'Angle', 0, 180), R('amount', 'Amount', 0, 80, 0.5)] },
  { type: 'distort', label: 'Roughen / Wave', group: 'Blur & Distort', defaults: { scale: 8, freq: 0.03, octaves: 2, seed: 3 },
    params: [R('scale', 'Strength', 0, 80, 0.5), R('freq', 'Frequency', 0.002, 0.3, 0.001), R('octaves', 'Detail', 1, 6), R('seed', 'Seed', 1, 100)] },
];
export const effectDef = (t: EffectType) => EFFECTS.find(e => e.type === t)!;
export function newEffect(t: EffectType): Effect { return { id: uid('fx'), type: t, on: true, p: { ...effectDef(t).defaults } }; }

const n = (v: unknown) => +(v as number) || 0;
function flood(color: string, opacity: number, result: string) {
  const c = parseColor(color);
  return `<feFlood flood-color="rgb(${c.r|0},${c.g|0},${c.b|0})" flood-opacity="${(opacity * c.a).toFixed(3)}" result="${result}"/>`;
}

/** Returns filter primitive markup for a chain of effects, or '' when nothing is active. */
export function buildFilter(id: string, fx: Effect[]): string {
  const act = fx.filter(e => e.on);
  if (!act.length) return '';
  let cur = 'SourceGraphic';
  let s = '';
  act.forEach((e, i) => {
    const p = e.p, r = `r${i}`, t = (k: string) => `${r}${k}`;
    switch (e.type) {
      case 'blur': s += `<feGaussianBlur in="${cur}" stdDeviation="${n(p.r)}" result="${r}"/>`; break;
      case 'motionBlur': {
        const a = (n(p.angle) * Math.PI) / 180, am = n(p.amount);
        s += `<feGaussianBlur in="${cur}" stdDeviation="${(Math.abs(Math.cos(a)) * am).toFixed(2)} ${(Math.abs(Math.sin(a)) * am).toFixed(2)}" result="${r}"/>`; break;
      }
      case 'dropShadow':
        s += flood(p.color as string, n(p.opacity), t('f')) + `<feComposite in="${t('f')}" in2="${cur}" operator="in" result="${t('c')}"/>`
          + `<feGaussianBlur in="${t('c')}" stdDeviation="${n(p.blur)}" result="${t('b')}"/><feOffset in="${t('b')}" dx="${n(p.x)}" dy="${n(p.y)}" result="${t('o')}"/>`
          + `<feMerge result="${r}"><feMergeNode in="${t('o')}"/><feMergeNode in="${cur}"/></feMerge>`; break;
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
      case 'distort':
        s += `<feTurbulence type="turbulence" baseFrequency="${n(p.freq)}" numOctaves="${n(p.octaves)}" seed="${n(p.seed)}" result="${t('t')}"/>`
          + `<feDisplacementMap in="${cur}" in2="${t('t')}" scale="${n(p.scale)}" xChannelSelector="R" yChannelSelector="G" result="${r}"/>`; break;
      default: return;
    }
    cur = r;
  });
  return `<filter id="${id}" x="-100%" y="-100%" width="300%" height="300%" color-interpolation-filters="sRGB">${s}</filter>`;
}
