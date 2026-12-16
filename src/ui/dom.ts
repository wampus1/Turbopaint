type Child = Node | string | number | null | undefined | false | Child[];
type Attrs = Record<string, any> & { class?: string; style?: string | Partial<CSSStyleDeclaration> };

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs?: Attrs | null, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') { for (const [sk, sv] of Object.entries(v)) { if (sk.startsWith('--')) el.style.setProperty(sk, String(sv)); else (el.style as any)[sk] = sv; } }
    else if (k === 'html') el.innerHTML = v;
    else if (k in el && k !== 'list' && k !== 'type' && typeof v !== 'string') (el as any)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, kids);
  return el;
}
function append(el: Node, kids: Child[]) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) append(el, k);
    else el.appendChild(typeof k === 'object' ? k : document.createTextNode(String(k)));
  }
}
export const svgEl = (html: string) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild as HTMLElement; };

// ---------- tooltips ----------
const tip = h('div', { class: 'tooltip' });
document.body.appendChild(tip);
let tipTimer = 0;
document.addEventListener('pointerover', e => {
  const t = (e.target as HTMLElement).closest?.('[data-tip]') as HTMLElement | null;
  clearTimeout(tipTimer);
  if (!t) { tip.classList.remove('on'); return; }
  tipTimer = window.setTimeout(() => {
    const txt = t.dataset.tip!; const key = t.dataset.key;
    tip.innerHTML = '';
    tip.append(txt);
    if (key) tip.append(h('kbd', null, key));
    const r = t.getBoundingClientRect();
    tip.classList.add('on');
    const tr = tip.getBoundingClientRect();
    let x = r.left + r.width / 2 - tr.width / 2, y = r.bottom + 6;
    if (t.dataset.tipSide === 'right') { x = r.right + 8; y = r.top + r.height / 2 - tr.height / 2; }
    if (y + tr.height > innerHeight - 4) y = r.top - tr.height - 6;
    tip.style.left = Math.max(4, Math.min(innerWidth - tr.width - 4, x)) + 'px';
    tip.style.top = y + 'px';
  }, 450);
});
document.addEventListener('pointerdown', () => { clearTimeout(tipTimer); tip.classList.remove('on'); }, true);

// ---------- popovers ----------
let openPop: { el: HTMLElement; anchor: HTMLElement | null; close: () => void } | null = null;
export function popover(anchor: HTMLElement | { x: number; y: number }, content: HTMLElement, opts: { side?: 'bottom' | 'right'; cls?: string; onClose?: () => void } = {}) {
  // measured before the open popover closes: the anchor may be inside it (a setting moved behind a » button)
  const r0 = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : new DOMRect(anchor.x, anchor.y, 0, 0);
  closePopover();
  const el = h('div', { class: 'popover ' + (opts.cls || '') }, content);
  document.body.appendChild(el);
  const place = () => {
    const r = anchor instanceof HTMLElement && anchor.isConnected ? anchor.getBoundingClientRect() : r0;
    const pr = el.getBoundingClientRect();
    let x = opts.side === 'right' ? r.right + 8 : r.left + r.width / 2 - pr.width / 2;
    let y = opts.side === 'right' ? r.top : r.bottom + 10;
    x = Math.max(6, Math.min(innerWidth - pr.width - 6, x));
    if (y + pr.height > innerHeight - 6) y = Math.max(6, (opts.side === 'right' ? innerHeight - pr.height - 6 : r.top - pr.height - 10));
    el.style.left = x + 'px'; el.style.top = y + 'px';
    if (anchor instanceof HTMLElement && opts.side !== 'right') el.style.setProperty('--arrow-x', (r.left + r.width / 2 - x) + 'px');
  };
  place();
  const onDown = (e: PointerEvent) => {
    const t = e.target as Node;
    if (el.contains(t) || (anchor instanceof HTMLElement && anchor.contains(t))) return;
    if ((t as HTMLElement).closest?.('.popover, .modal-wrap')) return;
    closePopover();
  };
  setTimeout(() => document.addEventListener('pointerdown', onDown, true));
  openPop = { el, anchor: anchor instanceof HTMLElement ? anchor : null, close: () => { document.removeEventListener('pointerdown', onDown, true); el.remove(); opts.onClose?.(); } };
  return { el, reposition: place };
}
export function closePopover() { const p = openPop; openPop = null; p?.close(); }
export const popoverOpen = () => !!openPop;
export const popoverAnchor = () => openPop?.anchor || null;

// ---------- menus ----------
export interface MenuItem { label?: string; key?: string; run?: () => void; disabled?: boolean; checked?: boolean; sep?: boolean; sub?: MenuItem[]; icon?: string; /** a command id: the item can be pinned to the top bar */ cmd?: string }
/** Set by the UI: pins commands to the top bar (a pin on each menu item that runs a command). */
export const menuPins: { has?: (id: string) => boolean; toggle?: (id: string) => void } = {};
export function menu(at: HTMLElement | { x: number; y: number }, items: MenuItem[], side: 'bottom' | 'right' = 'bottom') {
  const list = buildMenu(items);
  const p = popover(at, list, { cls: 'menu-pop', side });
  // never past the window's edges: a menu that doesn't fit below its button opens above it (e.g. the add
  // button at the bottom of the costume list), and one taller than the window scrolls
  const H = p.el.offsetHeight, W = p.el.offsetWidth;
  if (H > innerHeight - 12) { p.el.style.maxHeight = innerHeight - 12 + 'px'; p.el.style.overflowY = 'auto'; }
  const h2 = Math.min(H, innerHeight - 12);
  const clampY = (y: number) => Math.max(6, Math.min(innerHeight - h2 - 6, y));
  if (!(at instanceof HTMLElement)) { p.el.style.left = Math.max(6, Math.min(at.x, innerWidth - W - 6)) + 'px'; p.el.style.top = clampY(at.y) + 'px'; }
  else if (side === 'bottom') {
    const r = at.getBoundingClientRect();
    p.el.style.left = Math.max(6, Math.min(r.left, innerWidth - W - 6)) + 'px';
    const below = r.bottom + 2, above = r.top - 2 - h2;
    p.el.style.top = clampY(below + h2 <= innerHeight - 6 || above < 6 ? below : above) + 'px';
  }
  return p;
}
const PIN_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 4h6l-1 6 3 3H7l3-3z"/><path d="M12 16v5"/></svg>';
function buildMenu(items: MenuItem[]): HTMLElement {
  const ul = h('div', { class: 'menu' });
  for (const it of items) {
    if (it.sep) { ul.appendChild(h('div', { class: 'menu-sep' })); continue; }
    const row = h('div', { class: 'menu-item' + (it.disabled ? ' disabled' : '') + (it.sub ? ' has-sub' : '') },
      h('span', { class: 'menu-check' }, it.checked ? '✓' : ''),
      it.icon ? h('span', { class: 'menu-icon', html: it.icon }) : null,
      h('span', { class: 'menu-label' }, it.label || ''),
      it.key ? h('span', { class: 'menu-key' }, it.key) : null,
      it.cmd && menuPins.toggle ? h('button', { class: 'menu-pin' + (menuPins.has!(it.cmd) ? ' on' : ''), 'data-tip': menuPins.has!(it.cmd) ? 'Unpin from the top bar' : 'Pin to the top bar (one click from then on)', html: PIN_SVG,
        onclick: (e: MouseEvent) => { e.stopPropagation(); menuPins.toggle!(it.cmd!); (e.currentTarget as HTMLElement).classList.toggle('on', menuPins.has!(it.cmd!)); } }) : null,
      it.sub ? h('span', { class: 'menu-arrow' }, '▸') : null);
    if (it.sub) {
      let subEl: HTMLElement | null = null;
      row.addEventListener('pointerenter', () => {
        ul.querySelectorAll(':scope > .submenu').forEach(x => x.remove());
        subEl = buildMenu(it.sub!); subEl.classList.add('submenu');
        ul.appendChild(subEl);
        const r = row.getBoundingClientRect(), ur = ul.getBoundingClientRect();
        // beside its row, kept inside the window (shifted up when it would run past the bottom)
        const sh = subEl.offsetHeight;
        const top = Math.max(6, Math.min(innerHeight - sh - 6, r.top - 4));
        subEl.style.top = top - ur.top + 'px';
        subEl.style.left = (r.right + subEl.offsetWidth > innerWidth - 6 ? -subEl.offsetWidth : ur.width - 4) + 'px';
      });
    } else row.addEventListener('pointerenter', () => ul.querySelectorAll(':scope > .submenu').forEach(x => x.remove()));
    if (!it.disabled && it.run) row.addEventListener('click', e => { e.stopPropagation(); closePopover(); it.run!(); });
    ul.appendChild(row);
  }
  return ul;
}

// ---------- form widgets ----------
export function numInput(value: number, onChange: (v: number, final: boolean) => void, o: { min?: number; max?: number; step?: number; unit?: string; cls?: string; label?: string; width?: string; precision?: number } = {}) {
  const prec = o.precision ?? 1;
  const fmt = (v: number) => String(Math.round(v * 10 ** prec) / 10 ** prec);
  const inp = h('input', { class: 'num ' + (o.cls || ''), type: 'text', inputmode: 'decimal', value: fmt(value), style: o.width ? { width: o.width } : undefined }) as HTMLInputElement;
  const clampV = (v: number) => Math.max(o.min ?? -Infinity, Math.min(o.max ?? Infinity, v));
  const commit = (final: boolean) => {
    let v: number;
    // maths works ("12*3"); starting with + * or / changes the current value ("*2", "+10"); "50%" is half of it
    let src = inp.value.trim();
    const pct = /%\s*$/.test(src); if (pct) src = src.replace(/%\s*$/, '');
    if (/^[+*/]/.test(src)) src = `(${value})${src}`;
    try { v = Function(`"use strict";return (${src.replace(/[^-+*/().\d\se]/g, '')})`)(); } catch { v = NaN; }
    if (pct && isFinite(v)) v = (value * v) / 100;
    if (!isFinite(v)) { inp.value = fmt(value); return; }
    v = clampV(v); value = v; inp.value = fmt(v); onChange(v, final);
  };
  inp.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Enter') { commit(true); inp.blur(); }
    if (e.key === 'Escape') { inp.value = fmt(value); inp.blur(); }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const st = (o.step ?? 1) * (e.shiftKey ? 10 : 1) * (e.key === 'ArrowUp' ? 1 : -1);
      value = clampV(value + st); inp.value = fmt(value); onChange(value, true);
    }
  });
  inp.addEventListener('change', () => commit(true));
  inp.addEventListener('focus', () => inp.select());
  // drag on label to scrub
  const box = h('span', { class: 'num-box' + (o.unit ? ' has-unit' : ''), style: o.width ? { width: o.width, flex: o.width === '100%' ? '1' : 'none' } : undefined }, inp, o.unit ? h('span', { class: 'field-unit' }, o.unit) : null);
  if (o.width) inp.style.width = '100%';
  const wrap = h('label', { class: 'field' + (o.label ? '' : ' nolabel') }, o.label ? h('span', { class: 'field-label scrub' }, o.label) : null, box);
  const lab = wrap.querySelector('.scrub') as HTMLElement | null;
  if (lab) lab.addEventListener('pointerdown', e => {
    e.preventDefault();
    const sx = e.clientX, v0 = value;
    lab.setPointerCapture(e.pointerId);
    const mv = (ev: PointerEvent) => { value = clampV(v0 + Math.round((ev.clientX - sx) / 2) * (o.step ?? 1) * (ev.shiftKey ? 10 : 1)); inp.value = fmt(value); onChange(value, false); };
    const up = () => { lab.removeEventListener('pointermove', mv); lab.removeEventListener('pointerup', up); onChange(value, true); };
    lab.addEventListener('pointermove', mv); lab.addEventListener('pointerup', up);
  });
  (wrap as any).set = (v: number) => { value = v; if (document.activeElement !== inp) inp.value = fmt(v); };
  return wrap;
}
export function slider(value: number, min: number, max: number, step: number, onChange: (v: number, final: boolean) => void, cls = '') {
  const s = h('input', { type: 'range', class: 'slider ' + cls, min, max, step, value }) as HTMLInputElement;
  s.value = String(value);
  s.addEventListener('input', () => onChange(+s.value, false));
  s.addEventListener('change', () => onChange(+s.value, true));
  s.addEventListener('keydown', e => e.stopPropagation());
  return s;
}
export function select<T extends string>(value: T, options: { v: T; l: string }[], onChange: (v: T) => void, cls = '') {
  const s = h('select', { class: 'dd ' + cls }, options.map(o => h('option', { value: o.v, selected: o.v === value ? true : undefined }, o.l))) as HTMLSelectElement;
  s.value = value;
  s.addEventListener('change', () => { onChange(s.value as T); s.blur(); });
  s.addEventListener('keydown', e => e.stopPropagation());
  return s;
}
export function checkbox(value: boolean, label: string, onChange: (v: boolean) => void) {
  const c = h('input', { type: 'checkbox' }) as HTMLInputElement; c.checked = value;
  c.addEventListener('change', () => onChange(c.checked));
  return h('label', { class: 'check' }, c, h('span', null, label));
}
export function iconBtn(icon: string, tipText: string, run: (e: MouseEvent) => void, o: { key?: string; cls?: string; active?: boolean; disabled?: boolean; label?: string } = {}) {
  const b = h('button', { class: 'icon-btn ' + (o.cls || '') + (o.active ? ' active' : ''), 'data-tip': tipText, 'data-key': o.key, disabled: o.disabled ? true : undefined, html: icon + (o.label ? `<span class="btn-label">${o.label}</span>` : '') });
  b.addEventListener('click', e => run(e));
  return b;
}
export function segmented<T extends string>(value: T, options: { v: T; l?: string; icon?: string; tip?: string }[], onChange: (v: T) => void) {
  const wrap = h('div', { class: 'seg' });
  options.forEach(o => {
    const b = h('button', { class: 'seg-btn' + (o.v === value ? ' on' : ''), 'data-tip': o.tip, html: (o.icon || '') + (o.l ? `<span>${o.l}</span>` : '') });
    b.addEventListener('click', () => { wrap.querySelectorAll('.seg-btn').forEach(x => x.classList.remove('on')); b.classList.add('on'); onChange(o.v); });
    wrap.appendChild(b);
  });
  return wrap;
}

/** Turns a label into a text box in place; Enter or clicking away saves, Escape cancels. */
export function inlineRename(label: HTMLElement, current: string, done: (v: string) => void) {
  const inp = h('input', { class: 'inline-rename', value: current, spellcheck: 'false' }) as HTMLInputElement;
  const saved = [...label.childNodes];
  label.replaceChildren(inp);
  inp.focus(); inp.select();
  let finished = false;
  const finish = (ok: boolean) => {
    if (finished) return; finished = true;
    const v = inp.value.trim();
    label.replaceChildren(...saved);
    if (ok && v && v !== current) done(v);
  };
  inp.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') finish(true); if (e.key === 'Escape') finish(false); });
  inp.addEventListener('blur', () => finish(true));
  inp.addEventListener('pointerdown', e => e.stopPropagation());
  inp.addEventListener('click', e => e.stopPropagation());
}
// Escape closes any open popover (colour picker, menus, tip picker…)
document.addEventListener('keydown', e => { if (e.key === 'Escape' && openPop && !document.querySelector('.modal-wrap')) { e.stopPropagation(); closePopover(); } }, true);
