export interface RGBA { r: number; g: number; b: number; a: number }
export interface HSV { h: number; s: number; v: number } // h 0..360, s,v 0..1

const parsed = new Map<string, RGBA>();
let probe: CanvasRenderingContext2D | null = null;
/** Parses a CSS colour. Results are cached (the same few colours are parsed over and over while rendering). */
export function parseColor(c: string): RGBA {
  if (!c) return { r: 0, g: 0, b: 0, a: 1 };
  const hit = parsed.get(c);
  if (hit) return { ...hit };
  const r = parseUncached(c);
  if (parsed.size > 4000) parsed.clear();
  parsed.set(c, r);
  return { ...r };
}
function parseUncached(c: string): RGBA {
  c = c.trim();
  if (c[0] === '#') {
    let h = c.slice(1);
    if (h.length === 3 || h.length === 4) h = h.split('').map(x => x + x).join('');
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { r: n(0), g: n(2), b: n(4), a: h.length >= 8 ? n(6) / 255 : 1 };
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const p = m[1].split(/[ ,/]+/).filter(Boolean).map(parseFloat);
    return { r: p[0], g: p[1], b: p[2], a: p[3] ?? 1 };
  }
  // fall back on the browser (one shared canvas)
  const ctx = probe || (probe = document.createElement('canvas').getContext('2d')!);
  ctx.fillStyle = '#000'; ctx.fillStyle = c;
  return parseUncached(ctx.fillStyle as string);
}
const hx = (n: number) => Math.round(Math.max(0, Math.min(255, n))).toString(16).padStart(2, '0');
export const toHex = (c: RGBA, alpha = true) => '#' + hx(c.r) + hx(c.g) + hx(c.b) + (alpha ? hx(c.a * 255) : '');
const hexes = new Map<string, string>();
export const normHex = (c: string) => { let h = hexes.get(c); if (h === undefined) { if (hexes.size > 4000) hexes.clear(); h = toHex(parseColor(c)); hexes.set(c, h); } return h; };

export function rgbToHsv({ r, g, b }: RGBA): HSV {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6; else if (max === g) h = (b - r) / d + 2; else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}
export function hsvToRgb({ h, s, v }: HSV, a = 1): RGBA {
  h = ((h % 360) + 360) % 360;
  const c = v * s, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = v - c;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return { r: (r + m) * 255, g: (g + m) * 255, b: (b + m) * 255, a };
}
export const hsvHex = (h: HSV, a = 1) => toHex(hsvToRgb(h, a));

export function mix(a: string, b: string, t: number): string {
  const p = parseColor(a), q = parseColor(b);
  return toHex({ r: p.r + (q.r - p.r) * t, g: p.g + (q.g - p.g) * t, b: p.b + (q.b - p.b) * t, a: p.a + (q.a - p.a) * t });
}

/**
 * Artist-style shading: shadows shift hue toward blue/purple and gain saturation,
 * highlights shift toward yellow and lose saturation. amount in -1..1 (negative = shadow).
 */
export function shade(c: string, amount: number, hueShift = 1): string {
  const rgba = parseColor(c);
  const hsv = rgbToHsv(rgba);
  const target = amount < 0 ? 245 : 55; // cool shadows, warm highlights
  let dh = ((target - hsv.h + 540) % 360) - 180;
  const t = Math.abs(amount);
  const h = hsv.s < 0.05 ? hsv.h : hsv.h + dh * Math.min(1, t * 0.35 * hueShift);
  let s = hsv.s, v = hsv.v;
  if (amount < 0) { v = v * (1 - t * 0.6); s = Math.min(1, s + (1 - s) * t * 0.25); }
  else { v = v + (1 - v) * t * 0.8; s = s * (1 - t * 0.55); }
  return hsvHex({ h, s: hsv.s < 0.05 ? hsv.s : s, v }, rgba.a);
}
export function ramp(c: string, steps = 7): string[] {
  const half = Math.floor(steps / 2), out: string[] = [];
  for (let i = -half; i <= half; i++) out.push(i === 0 ? normHex(c) : shade(c, i / (half + 0.5)));
  return out;
}
export function harmonies(c: string): { name: string; colors: string[] }[] {
  const rgba = parseColor(c), h = rgbToHsv(rgba);
  const rot = (d: number) => hsvHex({ ...h, h: h.h + d });
  return [
    { name: 'Complement', colors: [normHex(c), rot(180)] },
    { name: 'Analogous', colors: [rot(-30), normHex(c), rot(30)] },
    { name: 'Triad', colors: [normHex(c), rot(120), rot(240)] },
    { name: 'Split', colors: [normHex(c), rot(150), rot(210)] },
  ];
}
