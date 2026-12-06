// Light & atmosphere presets: ready-made stacks of light / colour / atmosphere effects. On a selection they are
// added to its effects; with nothing selected they become a new adjustment layer that grades everything below.
import { store } from './store';
import { Effect, EffectType, newLayer } from './model';
import { newEffect } from './effects';

type Step = [EffectType, Record<string, number | string>];
export const LIGHT_PRESETS: { id: string; name: string; steps: Step[] }[] = [
  { id: 'golden', name: 'Golden hour', steps: [
    ['colorGrade', { shadows: '#3b2a5a', highlights: '#ffbf6e', balance: 0.1, strength: 0.55 }],
    ['light', { type: 'point', x: 85, y: 10, height: 50, color: '#ffc890', strength: 0.75, ambient: 0.55, shadow: '#7a6a9a', glow: 0.18, reach: 150 }],
    ['bloom', { threshold: 0.7, radius: 12, strength: 0.6, wide: 0.6 }],
    ['vignette', { size: 55, soft: 65, color: '#2a1408', strength: 0.5 }]] },
  { id: 'moonlit', name: 'Moonlit night', steps: [
    ['colorGrade', { shadows: '#07122a', highlights: '#9cc2ff', balance: -0.2, strength: 0.75, mode: 'colour' }],
    ['light', { type: 'point', x: 70, y: 5, height: 60, color: '#b8d0ff', strength: 0.85, ambient: 0.35, shadow: '#3a4a80', glow: 0.3, reach: 160 }],
    ['glowOrb', { x: 70, y: 8, size: 2.2, core: 0.9, haze: 0.5, color: '#cfe0ff', intensity: 0.8 }],
    ['particles', { kind: 'stars', count: 70, size: 1.2, vary: 0.7, from: 'top', glow: 1.2, depth: 0, color: '#e6efff', opacity: 0.9 }],
    ['vignette', { size: 45, soft: 70, color: '#000814', strength: 0.75 }]] },
  { id: 'misty', name: 'Misty morning', steps: [
    ['fog', { density: 0.75, clouds: 0.6, size: 400, from: 'bottom', fade: 70, wisps: 0.3, color: '#eef2f5', mode: 'whole area' }],
    ['colorGrade', { shadows: '#4a5a6e', highlights: '#fff3df', balance: 0.3, strength: 0.4 }],
    ['lightRays', { style: 'natural', x: 80, y: -10, angle: 125, spread: 60, count: 12, length: 140, soft: 10, color: '#fff6e0', opacity: 0.35 }],
    ['bloom', { threshold: 0.75, radius: 14, strength: 0.4, wide: 0.6 }]] },
  { id: 'underwater', name: 'Underwater', steps: [
    ['colorGrade', { shadows: '#02273a', highlights: '#7fe6d6', balance: -0.1, strength: 0.8, mode: 'colour' }],
    ['lightSpots', { pattern: 'caustics', size: 150, coverage: 0.35, soft: 1.5, color: '#d8fff6', strength: 0.18, mode: 'inside' }],
    ['lightRays', { style: 'natural', x: 45, y: -10, angle: 95, spread: 50, count: 16, length: 120, soft: 8, color: '#c8fff4', opacity: 0.4 }],
    ['particles', { kind: 'bokeh', count: 40, size: 2.5, vary: 0.8, from: 'bottom', glow: 0.3, depth: 0.8, color: '#dffcff', opacity: 0.6 }],
    ['fog', { density: 0.5, clouds: 0, from: 'bottom', fade: 80, color: '#0b4a5a', mode: 'whole area' }]] },
  { id: 'torch', name: 'Torchlight', steps: [
    ['light', { type: 'point', x: 30, y: 45, height: 25, color: '#ffb060', strength: 1.4, ambient: 0.18, shadow: '#3a2a5a', glow: 0.7, reach: 70 }],
    ['glowOrb', { x: 30, y: 45, size: 1.4, core: 0.8, haze: 0.4, color: '#ffa850', intensity: 0.9 }],
    ['particles', { kind: 'embers', count: 60, size: 1.6, vary: 0.6, from: 'centre', glow: 1.5, color: '#ffa040', opacity: 0.9 }],
    ['colorGrade', { shadows: '#1a0c20', highlights: '#ffc47a', balance: 0, strength: 0.4 }],
    ['vignette', { size: 35, soft: 70, color: '#000000', strength: 0.8 }]] },
  { id: 'magic', name: 'Magic glow', steps: [
    ['colorGrade', { shadows: '#1c0f3a', highlights: '#7ff0ff', balance: 0, strength: 0.5 }],
    ['bloom', { threshold: 0.55, radius: 18, strength: 1.1 }],
    ['particles', { kind: 'fireflies', count: 90, size: 1.4, vary: 0.6, from: 'everywhere', glow: 1.6, color: '#c79bff', opacity: 0.9 }],
    ['lensFlare', { x: 65, y: 30, size: 8, ghosts: 5, streaks: 4, halo: 0.4, rainbow: 0.8, color: '#d9b8ff', intensity: 0.6 }]] },
  { id: 'snow', name: 'Snowfall', steps: [
    ['colorGrade', { shadows: '#2b3a55', highlights: '#f4f8ff', balance: 0.2, strength: 0.45 }],
    ['particles', { kind: 'snow', count: 320, size: 2, vary: 0.8, from: 'everywhere', glow: 0.3, depth: 0.8, color: '#ffffff', opacity: 0.9 }],
    ['fog', { density: 0.45, clouds: 0.3, size: 500, from: 'bottom', fade: 60, color: '#e8eef8', mode: 'whole area' }]] },
  { id: 'sunbeams', name: 'Dusty sunbeams', steps: [
    ['lightRays', { style: 'natural', x: 15, y: -10, angle: 60, spread: 45, count: 18, length: 160, width: 1.4, soft: 8, color: '#fff0c8', opacity: 0.5 }],
    ['particles', { kind: 'dust', count: 220, size: 1.2, vary: 0.8, from: 'everywhere', glow: 0.6, color: '#fff2d0', opacity: 0.7 }],
    ['colorGrade', { shadows: '#3a2a1a', highlights: '#ffe0a8', balance: 0.2, strength: 0.4 }],
    ['bloom', { threshold: 0.7, radius: 12, strength: 0.5, wide: 0.5 }]] },
  { id: 'storm', name: 'Stormy', steps: [
    ['colorGrade', { shadows: '#10161e', highlights: '#a9b8c4', balance: -0.3, strength: 0.7, mode: 'colour' }],
    ['adjust', { hue: 0, sat: 0.7, bright: 0.85, contrast: 1.25 }],
    ['fog', { density: 0.55, clouds: 1, size: 260, from: 'top', fade: 55, wisps: 0.6, color: '#3a4552', mode: 'whole area' }],
    ['vignette', { size: 50, soft: 60, color: '#000000', strength: 0.6 }]] },
  { id: 'godrays', name: 'God rays', steps: [
    ['colorGrade', { shadows: '#2a2340', highlights: '#ffd9a0', balance: 0.1, strength: 0.4 }],
    ['glowOrb', { x: 60, y: 12, size: 3, core: 0.7, haze: 0.5, color: '#fff0c8', intensity: 0.8 }],
    ['lightShafts', { x: 60, y: 12, threshold: 0.62, reach: 18, length: 92, color: '#fff0d0', intensity: 0.75, soft: 3 }],
    ['bloom', { threshold: 0.75, radius: 10, strength: 0.5, wide: 0.6 }]] },
  { id: 'candle', name: 'Candlelight', steps: [
    ['light', { type: 'point', x: 50, y: 55, height: 15, color: '#ffb35c', strength: 1.5, ambient: 0.12, shadow: '#2a1a40', glow: 0.9, reach: 60 }],
    ['glowOrb', { x: 50, y: 55, size: 1, core: 0.9, haze: 0.5, color: '#ffb35c', intensity: 1 }],
    ['vignette', { size: 30, soft: 75, color: '#05020a', strength: 0.85 }]] },
];
export function presetEffects(id: string): Effect[] {
  const pr = LIGHT_PRESETS.find(x => x.id === id); if (!pr) return [];
  return pr.steps.map(([t, p]) => { const e = newEffect(t); Object.assign(e.p, p); return e; });
}
/** Adds a preset to the selection's effects, or (nothing selected) as a new adjustment layer at the top. */
export function applyLightPreset(id: string) {
  const pr = LIGHT_PRESETS.find(x => x.id === id); if (!pr) return;
  const sel = store.selected();
  if (sel.length) { sel.forEach(i => i.fx.push(...presetEffects(id))); store.commit(pr.name); store.emit('selection'); return; }
  const l = newLayer(pr.name);
  l.adjust = true; l.fx = presetEffects(id);
  store.page.layers.push(l);
  store.activeLayer = l.id; store.scope = null;
  store.commit(pr.name);
  store.emit('layer');
}
