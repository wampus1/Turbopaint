// On-canvas light handles: drag the light of a Lighting, Light Rays or Lens Flare effect (and a spot light's
// aim) straight on the drawing. Shown for the selected object, or for the active layer when nothing is
// selected (layer effects are placed on the page).
import { store } from '../store';
import { overlayExtras, requestOverlay, preDown, stageLocal } from '../canvas';
import { effectPlaceBox } from '../render';
import { Effect, Mat } from '../model';
import { inv } from '../geom';
import { pageLights, LightSource } from '../lightsrc';

interface Handle { fx: Effect; kx: string; ky: string; box: { x: number; y: number; w: number; h: number }; M: Mat; aim?: boolean; label: string }
const SOURCES: Record<string, string> = { light: 'Light', lightRays: 'Rays', lensFlare: 'Flare', lightShafts: 'Shafts', glowOrb: 'Orb' };
const on = () => (store.prefs as any).lightHandles !== false && (store.tool === 'select' || store.tool === 'direct');
const ap = (M: Mat | number[], x: number, y: number) => ({ x: M[0] * x + M[2] * y + M[4], y: M[1] * x + M[3] * y + M[5] });

function handles(): Handle[] {
  if (!on()) return [];
  let fx: Effect[], box: Handle['box'] | null, M: Mat;
  if (store.selection.length === 1) {
    const f = store.find(store.selection[0]); if (!f) return [];
    fx = f.item.fx; box = effectPlaceBox(f.item); M = store.worldMatrix(f.item.id) as Mat;
  } else if (!store.selection.length) {
    fx = store.layer.fx; box = { x: 0, y: 0, w: store.page.w, h: store.page.h }; M = [1, 0, 0, 1, 0, 0];
  } else return [];
  if (!box || !fx.length) return [];
  const out: Handle[] = [];
  for (const e of fx) {
    if (!e.on || !SOURCES[e.type] || (e.type === 'light' && e.p.type === 'sun') || e.p.link) continue;
    out.push({ fx: e, kx: 'x', ky: 'y', box, M, label: SOURCES[e.type] });
    if (e.type === 'light' && e.p.type === 'spot') out.push({ fx: e, kx: 'tx', ky: 'ty', box, M, aim: true, label: 'Aim' });
  }
  return out;
}
const worldOf = (h: Handle) => ap(h.M, h.box.x + (+h.fx.p[h.kx] / 100) * h.box.w, h.box.y + (+h.fx.p[h.ky] / 100) * h.box.h);

let drag: Handle | null = null;
/** Light sources of the page (shown whenever the light handles are, so they can always be moved). */
const sourcesOn = () => (store.prefs as any).lightHandles !== false && (store.tool === 'select' || store.tool === 'direct');
let sdrag: LightSource | null = null;
function sunGlyph(x: number, y: number, c: string, name: string, active: boolean) {
  let rays = '';
  for (let i = 0; i < 12; i++) { const a = (i * Math.PI) / 6, r0 = i % 2 ? 12 : 11, r1 = i % 2 ? 16 : 19; rays += `M${(x + Math.cos(a) * r0).toFixed(1)},${(y + Math.sin(a) * r0).toFixed(1)}L${(x + Math.cos(a) * r1).toFixed(1)},${(y + Math.sin(a) * r1).toFixed(1)}`; }
  return `<g class="ov-light ov-source${active ? ' drag' : ''}"><circle cx="${x}" cy="${y}" r="9" class="ov-source-ring"/><path d="${rays}" class="ov-light-rays"/><circle cx="${x}" cy="${y}" r="7" style="fill:${c}"/><text x="${x + 22}" y="${y + 4}">${name.replace(/</g, '&lt;')}</text></g>`;
}
export function mountLightHandles() {
  overlayExtras.push(() => {
    if (!sourcesOn()) return '';
    return pageLights(store.page).map(l => { const p = store.worldToScreen(l); return sunGlyph(p.x, p.y, l.color.slice(0, 7), l.name, sdrag === l); }).join('');
  });
  preDown.push(e => {
    if (!sourcesOn()) return false;
    const ls = pageLights(store.page); if (!ls.length) return false;
    let best: LightSource | null = null, bd = 14;
    for (const l of ls) { const p = store.worldToScreen(l); const d = Math.hypot(p.x - e.sx, p.y - e.sy); if (d < bd) { bd = d; best = l; } }
    if (!best) return false;
    sdrag = best;
    const off = { x: best.x - e.x, y: best.y - e.y };
    const mv = (ev: PointerEvent) => {
      if (!sdrag) return;
      const w = store.screenToWorld(stageLocal(ev.clientX, ev.clientY));
      sdrag.x = +(w.x + off.x).toFixed(1); sdrag.y = +(w.y + off.y).toFixed(1);
      store.live(); requestOverlay();
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); if (sdrag) { sdrag = null; store.commit('Move light source'); store.emit('selection'); requestOverlay(); } };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    return true;
  });
  overlayExtras.push(() => {
    const hs = handles(); if (!hs.length) return '';
    let s = '';
    for (const h of hs) {
      const p = store.worldToScreen(worldOf(h));
      if (h.aim) {
        const src = store.worldToScreen(worldOf({ ...h, kx: 'x', ky: 'y' }));
        s += `<line x1="${src.x}" y1="${src.y}" x2="${p.x}" y2="${p.y}" class="ov-light-aim"/><circle cx="${p.x}" cy="${p.y}" r="5" class="ov-light-dot${drag === h ? ' drag' : ''}"/>`;
        continue;
      }
      const c = String(h.fx.p.color || '#ffe9b0').slice(0, 7);
      let rays = '';
      for (let i = 0; i < 8; i++) { const a = (i * Math.PI) / 4; rays += `M${(p.x + Math.cos(a) * 10).toFixed(1)},${(p.y + Math.sin(a) * 10).toFixed(1)}L${(p.x + Math.cos(a) * 14).toFixed(1)},${(p.y + Math.sin(a) * 14).toFixed(1)}`; }
      s += `<g class="ov-light${drag === h ? ' drag' : ''}"><path d="${rays}" class="ov-light-rays"/><circle cx="${p.x}" cy="${p.y}" r="7" style="fill:${c}"/><text x="${p.x + 16}" y="${p.y + 4}">${h.label}</text></g>`;
    }
    return s;
  });
  preDown.push(e => {
    const hs = handles(); if (!hs.length) return false;
    let best: Handle | null = null, bd = 12;
    for (const h of hs) { const p = store.worldToScreen(worldOf(h)); const d = Math.hypot(p.x - e.sx, p.y - e.sy); if (d < bd) { bd = d; best = h; } }
    if (!best) return false;
    drag = best;
    const Mi = inv(best.M);
    const mv = (ev: PointerEvent) => {
      if (!drag) return;
      const w = store.screenToWorld(stageLocal(ev.clientX, ev.clientY)), l = ap(Mi, w.x, w.y);
      drag.fx.p[drag.kx] = +(((l.x - drag.box.x) / drag.box.w) * 100).toFixed(1);
      drag.fx.p[drag.ky] = +(((l.y - drag.box.y) / drag.box.h) * 100).toFixed(1);
      store.live(); requestOverlay();
    };
    const up = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', up); if (drag) { drag = null; store.commit('Move light'); store.emit('selection'); requestOverlay(); } };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', up);
    return true;
  });
  store.on(w => { if (w === 'layer' || w === 'prefs') requestOverlay(); });
}
