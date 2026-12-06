import { h, segmented, numInput, slider, menu } from './dom';
import { Paint, Stop, PatternPaint, defaultPatternPaint } from '../model';
import { PATTERNS, patternThumb, customPatterns } from '../effects';
import { patternEditor, newPatternPage, editPattern } from './patterns';
import { parseColor, rgbToHsv, hsvHex, toHex, normHex, ramp, harmonies, HSV } from '../color';
import { store } from '../store';
import { I } from './icons';
import { pickColorOnce } from '../tools/shapes';

export interface PickerOpts { allowNone?: boolean; allowGradient?: boolean; allowPattern?: boolean; title?: string }
let lastPattern: PatternPaint | null = null;

/** The colour/paint editor used in the fill & outline popovers. */
export function paintPicker(initial: Paint, onChange: (p: Paint, final: boolean) => void, o: PickerOpts = {}): HTMLElement {
  let paint: Paint = JSON.parse(JSON.stringify(initial));
  let stopIdx = 0;
  let lastSolid = paint.t === 'solid' || paint.t === 'pattern' ? paint.c : paint.t === 'none' ? '#9966ffff' : paint.stops[0].c;
  const root = h('div', { class: 'picker' });

  const curColor = (): string => paint.t === 'solid' || paint.t === 'pattern' ? paint.c : paint.t === 'none' ? lastSolid : paint.stops[Math.min(stopIdx, paint.stops.length - 1)].c;
  const setColor = (c: string, final: boolean) => {
    if (paint.t === 'none') paint = { t: 'solid', c };
    else if (paint.t === 'solid' || paint.t === 'pattern') paint.c = c;
    else paint.stops[Math.min(stopIdx, paint.stops.length - 1)].c = c;
    lastSolid = c;
    emit(final);
  };
  // live (dragging) updates are coalesced to one per animation frame; the final one is sent right away
  let liveQueued = 0;
  const emit = (final: boolean) => {
    if (final) {
      if (liveQueued) { cancelAnimationFrame(liveQueued); liveQueued = 0; }
      onChange(JSON.parse(JSON.stringify(paint)), true);
      refresh(); store.pushRecent(normHex(curColor()));
      return;
    }
    refresh(true);
    if (!liveQueued) liveQueued = requestAnimationFrame(() => { liveQueued = 0; onChange(JSON.parse(JSON.stringify(paint)), false); });
  };

  // ---- type selector ----
  const typeSeg = () => segmented(paint.t, [
    { v: 'solid', tip: 'Solid', icon: `<svg class="ic" viewBox="0 0 20 20"><rect x="3" y="3" width="14" height="14" rx="3" fill="currentColor"/></svg>` },
    ...(o.allowGradient !== false ? [
      { v: 'linear' as const, tip: 'Linear gradient', icon: `<svg class="ic" viewBox="0 0 20 20"><defs><linearGradient id="pl"><stop offset="0" stop-color="currentColor"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></linearGradient></defs><rect x="3" y="3" width="14" height="14" rx="3" fill="url(#pl)" stroke="currentColor"/></svg>` },
      { v: 'radial' as const, tip: 'Radial gradient', icon: `<svg class="ic" viewBox="0 0 20 20"><defs><radialGradient id="pr"><stop offset="0" stop-color="currentColor"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient></defs><rect x="3" y="3" width="14" height="14" rx="3" fill="url(#pr)" stroke="currentColor"/></svg>` },
    ] : []),
    ...(o.allowPattern !== false ? [{ v: 'pattern' as const, tip: 'Pattern', icon: `<svg class="ic" viewBox="0 0 20 20"><rect x="3" y="3" width="14" height="14" rx="3" fill="none" stroke="currentColor"/><g fill="currentColor"><circle cx="7" cy="7" r="1.6"/><circle cx="13" cy="7" r="1.6"/><circle cx="7" cy="13" r="1.6"/><circle cx="13" cy="13" r="1.6"/><circle cx="10" cy="10" r="1.6"/></g></svg>` }] : []),
    ...(o.allowNone !== false ? [{ v: 'none' as const, tip: 'None', icon: `<svg class="ic" viewBox="0 0 20 20"><rect x="3" y="3" width="14" height="14" rx="3" fill="#fff" stroke="#999"/><path d="M4 16 16 4" stroke="#ff4c4c" stroke-width="2"/></svg>` }] : []),
  ] as any, (t: Paint['t']) => {
    const c = curColor();
    if (paint.t === 'pattern') lastPattern = { ...paint };
    if (t === 'none') paint = { t: 'none' };
    else if (t === 'solid') paint = { t: 'solid', c };
    else if (t === 'pattern') paint = lastPattern ? { ...lastPattern, c } : { ...defaultPatternPaint(), c };
    else {
      const stops: Stop[] = paint.t === 'linear' || paint.t === 'radial' ? paint.stops : [{ o: 0, c }, { o: 1, c: toHex({ ...parseColor(c), a: 0 }) }];
      paint = t === 'linear' ? { t, stops, x1: 0, y1: 0.5, x2: 1, y2: 0.5 } : { t, stops, x1: 0.5, y1: 0.5, x2: 1, y2: 0.5 };
      stopIdx = 0;
    }
    emit(true);
  });
  const typeRow = h('div', { class: 'picker-row picker-types' });

  // ---- gradient bar ----
  const gradBar = h('div', { class: 'grad-bar' });
  const gradRow = h('div', { class: 'picker-grad' }, gradBar,
    h('div', { class: 'grad-actions' },
      h('button', { class: 'mini-btn', 'data-tip': 'Reverse stops', onclick: () => { if (paint.t === 'linear' || paint.t === 'radial') { paint.stops = paint.stops.map(s => ({ o: 1 - s.o, c: s.c })).reverse(); emit(true); } } }, '⇄'),
      h('button', { class: 'mini-btn', 'data-tip': 'Rotate 90°', onclick: () => { if (paint.t === 'linear') { const cx = 0.5, cy = 0.5; const r = (x: number, y: number) => [cx - (y - cy), cy + (x - cx)]; [paint.x1, paint.y1] = r(paint.x1, paint.y1); [paint.x2, paint.y2] = r(paint.x2, paint.y2); emit(true); } } }, '↻'),
      h('button', { class: 'mini-btn', 'data-tip': 'Remove stop', onclick: () => { if ((paint.t === 'linear' || paint.t === 'radial') && paint.stops.length > 2) { paint.stops.splice(stopIdx, 1); stopIdx = 0; emit(true); } } }, '−'),
      h('span', { class: 'hint' }, 'Click bar to add a stop')));
  gradBar.addEventListener('pointerdown', e => {
    if (paint.t !== 'linear' && paint.t !== 'radial') return;
    const r = gradBar.getBoundingClientRect();
    const pos = (x: number) => Math.max(0, Math.min(1, (x - r.left) / r.width));
    const t = e.target as HTMLElement;
    let idx = t.dataset.stop ? +t.dataset.stop : -1;
    if (idx < 0) {
      const o2 = pos(e.clientX);
      const sorted = [...paint.stops].sort((a, b) => a.o - b.o);
      let c = sorted[0].c;
      for (let i = 0; i < sorted.length - 1; i++) if (o2 >= sorted[i].o && o2 <= sorted[i + 1].o) { const k = (o2 - sorted[i].o) / (sorted[i + 1].o - sorted[i].o || 1); const a = parseColor(sorted[i].c), b = parseColor(sorted[i + 1].c); c = toHex({ r: a.r + (b.r - a.r) * k, g: a.g + (b.g - a.g) * k, b: a.b + (b.b - a.b) * k, a: a.a + (b.a - a.a) * k }); }
      paint.stops.push({ o: o2, c }); idx = paint.stops.length - 1;
    }
    stopIdx = idx;
    gradBar.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => { if (paint.t === 'linear' || paint.t === 'radial') { paint.stops[stopIdx].o = pos(ev.clientX); emit(false); } };
    const up = () => { gradBar.removeEventListener('pointermove', mv); gradBar.removeEventListener('pointerup', up); emit(true); };
    gradBar.addEventListener('pointermove', mv); gradBar.addEventListener('pointerup', up);
    refresh();
  });

  // ---- HSV sliders (Scratch style) ----
  let hsv: HSV = rgbToHsv(parseColor(curColor()));
  let alpha = parseColor(curColor()).a;
  const mkSlider = (labelTxt: string, key: 'h' | 's' | 'v' | 'a') => {
    const track = h('div', { class: 'hsv-track' });
    const thumb = h('div', { class: 'hsv-thumb' });
    track.appendChild(thumb);
    const val = h('span', { class: 'hsv-val' });
    const row = h('div', { class: 'hsv-row' }, h('div', { class: 'hsv-head' }, h('span', { class: 'hsv-label' }, labelTxt), val), track);
    track.addEventListener('pointerdown', e => {
      track.setPointerCapture(e.pointerId);
      const set = (ev: PointerEvent, final: boolean) => {
        const r = track.getBoundingClientRect();
        const t = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
        if (key === 'h') hsv.h = t * 360; else if (key === 's') hsv.s = t; else if (key === 'v') hsv.v = t; else alpha = t;
        setColor(hsvHex(hsv, alpha), final);
      };
      set(e, false);
      const mv = (ev: PointerEvent) => set(ev, false);
      const up = (ev: PointerEvent) => { set(ev, true); track.removeEventListener('pointermove', mv); track.removeEventListener('pointerup', up); };
      track.addEventListener('pointermove', mv); track.addEventListener('pointerup', up);
    });
    return { row, track, thumb, val, key };
  };
  const sliders = [mkSlider('Color', 'h'), mkSlider('Saturation', 's'), mkSlider('Brightness', 'v'), mkSlider('Opacity', 'a')];

  // ---- saturation / brightness square (optional, remembered) ----
  const sqDot = h('div', { class: 'sv-dot' });
  const sq = h('div', { class: 'sv-square' }, sqDot);
  let showSq = false; try { showSq = localStorage.getItem('tp-picker-square') === '1'; } catch { /* storage unavailable */ }
  sq.style.display = showSq ? '' : 'none';
  sq.addEventListener('pointerdown', e => {
    sq.setPointerCapture(e.pointerId);
    const set = (ev: PointerEvent, final: boolean) => {
      const r = sq.getBoundingClientRect();
      hsv.s = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      hsv.v = 1 - Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
      setColor(hsvHex(hsv, alpha), final);
    };
    set(e, false);
    const mv = (ev: PointerEvent) => set(ev, false);
    const up = (ev: PointerEvent) => { set(ev, true); sq.removeEventListener('pointermove', mv); sq.removeEventListener('pointerup', up); };
    sq.addEventListener('pointermove', mv); sq.addEventListener('pointerup', up);
  });
  const sqToggle = h('button', { class: 'mini-btn', 'data-tip': 'Show / hide the colour square', onclick: () => {
    showSq = !showSq; sq.style.display = showSq ? '' : 'none'; sqToggle.classList.toggle('on', showSq);
    try { localStorage.setItem('tp-picker-square', showSq ? '1' : '0'); } catch { /* ignore */ }
  } }, '▦');
  sqToggle.classList.toggle('on', showSq);

  // ---- hex + eyedropper ----
  const hex = h('input', { class: 'hex', spellcheck: 'false', maxlength: 9 }) as HTMLInputElement;
  hex.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') hex.blur(); });
  hex.addEventListener('change', () => { try { const c = parseColor(hex.value.startsWith('#') || /^rgb|^[a-z]/i.test(hex.value) ? hex.value : '#' + hex.value); setColor(toHex(c), true); } catch { refresh(); } });
  const eyedrop = h('button', { class: 'icon-btn', 'data-tip': 'Pick colour from a shape', html: I.eyedropper, onclick: () => pickColorOnce(c => setColor(normHex(c), true)) });
  const swapBtn = h('button', { class: 'icon-btn', 'data-tip': 'Swap fill & outline (X)', html: I.swap, onclick: () => (window as any).tpRun?.('color.swap') });
  const hexRow = h('div', { class: 'picker-row' }, h('span', { class: 'preview-chip' }), hex, eyedrop, swapBtn, sqToggle);

  // ---- shading ramp ----
  const rampRow = h('div', { class: 'ramp' });
  const harmRow = h('div', { class: 'harm' });
  const swRow = h('div', { class: 'swatches' });
  const recentRow = h('div', { class: 'swatches recent' });
  const chip = (c: string, tipText?: string, onClick?: () => void) => {
    const b = h('button', { class: 'chip', style: { '--c': c.slice(0, 7), '--a': String(parseColor(c).a) } as any, 'data-tip': tipText || normHex(c).slice(0, 7) });
    b.addEventListener('click', onClick || (() => { const p = parseColor(c); hsv = rgbToHsv(p); alpha = p.a; setColor(normHex(c), true); }));
    return b;
  };

  // ---- pattern library & controls ----
  const patBody = h('div', { class: 'picker-pat' });
  const setPat = (fn: (p: PatternPaint) => void, final: boolean) => { if (paint.t !== 'pattern') return; fn(paint); onChange(JSON.parse(JSON.stringify(paint)), final); if (final) refresh(); else drawLib(); };
  const lib = h('div', { class: 'pat-lib' });
  const drawLib = () => {
    if (paint.t !== 'pattern') return;
    const cur = paint.id, col = paint.c.slice(0, 7);
    lib.innerHTML = '';
    const tile = (id: string, label: string) => {
      const b = h('button', { class: 'pat-tile' + (id === cur ? ' on' : ''), 'data-tip': label });
      b.style.backgroundImage = `url("${patternThumb(id, col)}")`;
      b.addEventListener('click', () => setPat(p => { p.id = id; const cp = id.startsWith('custom:') && customPatterns.get(id.slice(7)); if (cp && cp.colored && p.s < 24) p.s = 48; }, true));
      b.addEventListener('dblclick', () => { if (id.startsWith('custom:')) editPattern(id.slice(7)); });
      return b;
    };
    PATTERNS.forEach(k => lib.appendChild(tile(k, k[0].toUpperCase() + k.slice(1))));
    (store.doc.patterns || []).forEach(cp => lib.appendChild(tile('custom:' + cp.id, (customPatterns.get(cp.id)?.name || cp.name) + ' (double-click to edit)')));
    // add a new pattern right from the library
    const add = h('button', { class: 'pat-tile pat-add', 'data-tip': 'New pattern', html: '+' });
    add.addEventListener('click', () => menu(add, [
      { label: 'Draw a new pattern tile', run: () => (window as any).tpRun?.('pattern.newPage') },
      { label: 'Pattern from selection', run: () => (window as any).tpRun?.('pattern.fromSelection'), disabled: !store.selection.length },
      { label: 'Use this costume as a pattern', run: () => (window as any).tpRun?.('pattern.fromPage'), disabled: !!store.page.pattern },
      { label: 'Quick tile painter…', run: () => (window as any).tpRun?.('pattern.new') },
    ]));
    lib.appendChild(add);
  };
  const patCtl = h('div', { class: 'pat-ctl' });
  const drawCtl = () => {
    if (paint.t !== 'pattern') return;
    const p = paint;
    const custom = p.id.startsWith('custom:') ? customPatterns.get(p.id.slice(7)) : null;
    const rowS = (label: string, v: number, min: number, max: number, step: number, fn: (p: PatternPaint, v: number) => void, unit = '') => {
      const n = numInput(v, (x, f) => { setPat(q => fn(q, x), f); sl.value = String(x); }, { label, min, max, step, unit, precision: step < 1 ? 2 : 0 });
      const sl = slider(v, min, max, step, (x, f) => { setPat(q => fn(q, x), f); (n as any).set(x); });
      return h('div', { class: 'pat-row' }, n, sl);
    };
    patCtl.innerHTML = '';
    patCtl.append(
      rowS('Scale', p.s, 2, 400, 1, (q, v) => (q.s = v), 'px'),
      rowS('Angle', p.a, 0, 360, 1, (q, v) => (q.a = v), '°'),
      custom ? '' as any : rowS('Weight', p.w, 0.05, 0.95, 0.01, (q, v) => (q.w = v)),
      rowS('Opacity', Math.round((p.o ?? 1) * 100), 0, 100, 1, (q, v) => (q.o = v / 100), '%'),
      h('div', { class: 'pat-btns' },
        h('button', { class: 'mini-btn', 'data-tip': 'Paint a tile in the quick pattern painter', onclick: () => patternEditor(undefined, cp => setPat(q => (q.id = 'custom:' + cp.id), true)) }, '+ Quick tile'),
        h('button', { class: 'mini-btn', 'data-tip': 'Create a pattern page and draw it with every tool', onclick: () => newPatternPage() }, '+ Pattern page'),
        custom ? h('button', { class: 'mini-btn', onclick: () => editPattern(p.id.slice(7)) }, 'Edit') : null));
    solidBody.style.display = custom?.colored ? 'none' : '';
  };
  patBody.append(h('div', { class: 'picker-sub' }, 'Patterns', h('span', { class: 'hint' }, 'colours apply to one-colour patterns')), lib, patCtl);

  const solidBody = h('div', { class: 'picker-body' });
  root.append(
    o.title ? h('div', { class: 'picker-title' }, o.title) : '',
    typeRow, gradRow, patBody, solidBody);
  solidBody.append(sq, ...sliders.map(s => s.row), hexRow,
    h('div', { class: 'picker-sub' }, 'Shading ramp', h('span', { class: 'hint' }, 'cool shadows → warm lights')), rampRow,
    h('div', { class: 'picker-sub' }, 'Harmony'), harmRow,
    h('div', { class: 'picker-sub' }, 'Swatches', h('button', { class: 'mini-btn', 'data-tip': 'Add current colour to swatches', onclick: () => { const c = normHex(curColor()); if (!store.doc.swatches.includes(c)) { store.doc.swatches.push(c); store.commit('Add swatch'); refresh(); } } }, '+'),
      h('button', { class: 'mini-btn', 'data-tip': 'Palettes: import, export, take colours from the artwork', onclick: (e: MouseEvent) => { const R = (window as any).tpRun as (id: string) => void; menu(e.currentTarget as HTMLElement, [{ label: 'Import palette (.gpl, .hex, .txt)…', run: () => { R('color.importPalette'); setTimeout(refresh, 400); } }, { label: 'Export swatches (.gpl)', run: () => R('color.exportPalette') }, { label: 'Add colours used in the artwork', run: () => { R('color.paletteFromArt'); refresh(); } }, { label: 'Clear swatches', run: () => { R('color.clearSwatches'); refresh(); } }]); } }, '⋯')), swRow,
    h('div', { class: 'picker-sub' }, 'Recent'), recentRow);

  /** `light` only updates the parts that change while dragging (sliders, square, hex, preview). */
  function refresh(light = false) {
    const isGrad = paint.t === 'linear' || paint.t === 'radial';
    if (!light) {
      typeRow.innerHTML = ''; typeRow.appendChild(typeSeg());
      gradRow.style.display = isGrad ? '' : 'none';
      patBody.style.display = paint.t === 'pattern' ? '' : 'none';
      solidBody.style.display = '';
      if (paint.t === 'pattern') { drawLib(); drawCtl(); }
      solidBody.style.opacity = paint.t === 'none' ? '0.45' : '';
    }
    const c = curColor();
    const p = parseColor(c);
    const h2 = rgbToHsv(p);
    // keep hue stable for greys
    if (h2.s > 0.01 && h2.v > 0.01) hsv.h = h2.h;
    if (h2.v > 0.01) hsv.s = h2.s;
    hsv.v = h2.v; alpha = p.a;
    if (isGrad) {
      const g = paint as Extract<Paint, { stops: Stop[] }>;
      const st = [...g.stops].sort((a, b) => a.o - b.o).map(s => `${rgba(s.c)} ${(s.o * 100).toFixed(1)}%`).join(',');
      gradBar.style.background = `linear-gradient(90deg, ${st}), var(--checker)`;
      const els = gradBar.querySelectorAll<HTMLElement>('.grad-stop');
      if (light && els.length === g.stops.length) g.stops.forEach((s, i) => { els[i].style.left = s.o * 100 + '%'; els[i].style.setProperty('--c', rgba(s.c)); els[i].classList.toggle('on', i === stopIdx); });
      else {
        gradBar.innerHTML = '';
        g.stops.forEach((s, i) => gradBar.appendChild(h('div', { class: 'grad-stop' + (i === stopIdx ? ' on' : ''), 'data-stop': i, style: { left: s.o * 100 + '%', '--c': rgba(s.c) } as any })));
      }
    }
    for (const s of sliders) {
      const v = s.key === 'h' ? hsv.h / 360 : s.key === 's' ? hsv.s : s.key === 'v' ? hsv.v : alpha;
      s.thumb.style.left = v * 100 + '%';
      s.val.textContent = String(Math.round(s.key === 'h' ? (hsv.h / 360) * 100 : v * 100));
      let bg = '';
      if (s.key === 'h') bg = `linear-gradient(90deg, ${[0, 60, 120, 180, 240, 300, 360].map(x => hsvHex({ h: x, s: hsv.s, v: hsv.v }).slice(0, 7)).join(',')})`;
      if (s.key === 's') bg = `linear-gradient(90deg, ${hsvHex({ h: hsv.h, s: 0, v: hsv.v }).slice(0, 7)}, ${hsvHex({ h: hsv.h, s: 1, v: hsv.v }).slice(0, 7)})`;
      if (s.key === 'v') bg = `linear-gradient(90deg, #000, ${hsvHex({ h: hsv.h, s: hsv.s, v: 1 }).slice(0, 7)})`;
      if (s.key === 'a') bg = `linear-gradient(90deg, transparent, ${c.slice(0, 7)}), var(--checker)`;
      s.track.style.background = bg;
    }
    if (document.activeElement !== hex) hex.value = normHex(c).slice(0, p.a < 1 ? 9 : 7).toUpperCase();
    (hexRow.querySelector('.preview-chip') as HTMLElement).style.background = `linear-gradient(${rgba(c)}, ${rgba(c)}), var(--checker)`;
    sq.style.background = `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, ${hsvHex({ h: hsv.h, s: 1, v: 1 }).slice(0, 7)})`;
    sqDot.style.left = hsv.s * 100 + '%'; sqDot.style.top = (1 - hsv.v) * 100 + '%';
    sqDot.style.background = c.slice(0, 7);
    if (light) return;
    rampRow.innerHTML = ''; ramp(c, 9).forEach((x, i) => rampRow.appendChild(chip(x, i < 4 ? 'Shadow ' + (4 - i) : i > 4 ? 'Light ' + (i - 4) : 'Base')));
    harmRow.innerHTML = ''; harmonies(c).forEach(hm => { const g = h('div', { class: 'harm-group', 'data-tip': hm.name }); hm.colors.forEach(x => g.appendChild(chip(x))); harmRow.appendChild(g); });
    swRow.innerHTML = '';
    store.doc.swatches.forEach(x => { const b = chip(x); b.addEventListener('contextmenu', e => { e.preventDefault(); store.doc.swatches = store.doc.swatches.filter(y => y !== x); store.commit('Remove swatch'); refresh(); }); swRow.appendChild(b); });
    recentRow.innerHTML = ''; store.recentColors.forEach(x => recentRow.appendChild(chip(x)));
    recentRow.previousElementSibling!.classList.toggle('hidden', !store.recentColors.length);
  }
  refresh();
  return root;
}
const rgba = (c: string) => { const p = parseColor(c); return `rgba(${p.r | 0},${p.g | 0},${p.b | 0},${p.a.toFixed(3)})`; };

/** CSS background for showing a paint in a swatch button. */
export function paintCss(p: Paint): string {
  if (p.t === 'none') return 'linear-gradient(135deg, transparent 45%, #ff4c4c 45%, #ff4c4c 55%, transparent 55%), #fff';
  if (p.t === 'solid') return `linear-gradient(${rgba(p.c)}, ${rgba(p.c)}), var(--checker)`;
  if (p.t === 'pattern') return `url("${patternThumb(p.id, p.c.slice(0, 7))}") center / 14px 14px, #fff`;
  const st = [...p.stops].sort((a, b) => a.o - b.o).map(s => `${rgba(s.c)} ${(s.o * 100).toFixed(0)}%`).join(',');
  return p.t === 'linear' ? `linear-gradient(${Math.round((Math.atan2(p.y2 - p.y1, p.x2 - p.x1) * 180) / Math.PI + 90)}deg, ${st}), var(--checker)` : `radial-gradient(circle, ${st}), var(--checker)`;
}
