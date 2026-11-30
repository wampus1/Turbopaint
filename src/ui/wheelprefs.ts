// Preferences → Quick wheels: choose what each wheel holds (the project wheel and one per tool).
import { store } from '../store';
import { h, segmented } from './dom';
import { modal } from './dialogs';
import { tools, toolOrder } from '../tools/tool';
import { commands } from '../commands';
import { wheelItems, wheelCatalog, defaultWheel, wheelMarkup, wheelRadius, WheelItem } from './wheel';

const labelOf = (it: WheelItem) => (typeof it.label === 'function' ? it.label() : it.label) || '(empty)';
/** Name of slot i of n (slot 0 points straight up, then clockwise). */
function slotName(i: number, n: number) {
  const deg = (i * 360) / n;
  if (n === 12) return `${i === 0 ? 12 : i} o'clock`;
  const names = ['Up', 'Up-right', 'Right', 'Down-right', 'Down', 'Down-left', 'Left', 'Up-left'];
  return names[Math.round(deg / 45) % 8];
}
/** Moves a layout to a new slot count, keeping each item at the nearest direction it had. */
function resize(ids: string[], m: number): string[] {
  const n = ids.length, out: string[] = new Array(m).fill('empty'), used = new Set<number>();
  for (let j = 0; j < m; j++) {
    const a = j / m;
    let best = -1, bd = Infinity;
    for (let i = 0; i < n; i++) { if (used.has(i)) continue; let d = Math.abs(i / n - a); d = Math.min(d, 1 - d); if (d < bd - 1e-9) { bd = d; best = i; } }
    if (best >= 0 && bd <= 0.5 / Math.min(n, m) + 1e-9) { out[j] = ids[best]; used.add(best); }
  }
  return out;
}

export function wheelPrefsDialog(start = store.tool) {
  const P = store.prefs as any;
  P.wheels ??= {};
  const keys = ['project', ...toolOrder.filter(t => tools[t] && tools[t].label)];
  let key = keys.includes(start) ? start : 'project';
  let slot = 0;
  const body = h('div', { class: 'wheel-prefs' });
  const ids = () => wheelItems(key).map(it => it.id || 'empty');
  const setIds = (list: string[]) => { P.wheels[key] = list; store.savePrefs(); render(); };

  function render() {
    const items = wheelItems(key), n = items.length, R = wheelRadius(n);
    const cat = wheelCatalog(key);
    if (slot >= n) slot = 0;
    // the preview: click a slice to edit it
    const pv = h('div', { class: 'wp-preview', style: { width: R * 2 + 'px', height: R * 2 + 'px' } });
    pv.innerHTML = wheelMarkup(items.map(it => ({ ...it, off: undefined })), slot, key === 'project' ? 'Project' : tools[key]?.label || key, R, R, R, true);
    pv.addEventListener('click', (e: MouseEvent) => {
      const r = pv.getBoundingClientRect(), dx = e.clientX - r.left - R, dy = e.clientY - r.top - R;
      if (Math.hypot(dx, dy) < 38) return;
      const step = (Math.PI * 2) / n;
      let a = Math.atan2(dy, dx) + Math.PI / 2 + step / 2; a = ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
      slot = Math.floor(a / step) % n; render();
    });
    // what a slot can hold, grouped
    const own = defaultWheel(key);
    const groups: [string, WheelItem[]][] = [
      [key === 'project' ? 'Project' : `${tools[key]?.label || key} settings`, own],
      ['Colour', ['pick:fill', 'pick:stroke', 'last:fill', 'swap', 'filled', 'width:up', 'width:down'].map(i => cat.get(i)!).filter(Boolean)],
      ['Switch tool', ['back', ...toolOrder.map(t => 'tool:' + t), 'shape:rect', 'shape:ellipse', 'shape:polygon', 'shape:star'].map(i => cat.get(i)!).filter(Boolean)],
      ...[...new Set(commands.map(c => c.cat))].map(c => [`Commands: ${c}`, commands.filter(x => x.cat === c).map(x => cat.get('cmd:' + x.id)!).filter(Boolean)] as [string, WheelItem[]]),
      ['Other', ['cycle:symmetry', 'empty'].map(i => cat.get(i)!).filter(Boolean)],
    ];
    const cur = ids();
    const sel = h('select', { class: 'wp-select', onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; const l = ids(); l[slot] = v; setIds(l); } }) as HTMLSelectElement;
    for (const [g, list] of groups) {
      const og = document.createElement('optgroup'); og.label = g;
      for (const it of list) { const op = document.createElement('option'); op.value = it.id!; op.textContent = labelOf(it); if (it.id === cur[slot]) op.selected = true; og.appendChild(op); }
      sel.appendChild(og);
    }
    body.replaceChildren(
      h('div', { class: 'row' }, h('label', { class: 'mlabel' }, 'Wheel'),
        (() => { const s2 = h('select', { onchange: (e: Event) => { key = (e.target as HTMLSelectElement).value; slot = 0; render(); } }) as HTMLSelectElement;
          for (const k of keys) { const op = document.createElement('option'); op.value = k; op.textContent = k === 'project' ? 'Project (right button)' : `${tools[k].label} (hold left button)`; if (k === key) op.selected = true; s2.appendChild(op); }
          return s2; })(),
        h('label', { class: 'mlabel' }, 'Slices'), segmented(String(n), [{ v: '4', l: '4' }, { v: '8', l: '8' }, { v: '12', l: '12' }], v => setIds(resize(ids(), +v)))),
      h('div', { class: 'wp-main' }, pv,
        h('div', { class: 'wp-side' },
          h('div', { class: 'wp-slot' }, h('b', null, slotName(slot, n)), ' slice'), sel,
          h('div', { class: 'row' },
            h('button', { class: 'btn small', onclick: () => { const l = ids(); [l[slot], l[(slot + n - 1) % n]] = [l[(slot + n - 1) % n], l[slot]]; slot = (slot + n - 1) % n; setIds(l); } }, '↺ Move'),
            h('button', { class: 'btn small', onclick: () => { const l = ids(); [l[slot], l[(slot + 1) % n]] = [l[(slot + 1) % n], l[slot]]; slot = (slot + 1) % n; setIds(l); } }, 'Move ↻')),
          h('p', { class: 'para dim' }, 'Click a slice in the preview, then choose what it does. Any menu command, tool or colour action can go on any wheel.'),
          h('div', { class: 'row' },
            h('button', { class: 'btn small', onclick: () => { delete P.wheels[key]; store.savePrefs(); render(); } }, 'Reset this wheel'),
            h('button', { class: 'btn small', onclick: () => { P.wheels = {}; store.savePrefs(); render(); } }, 'Reset all')))));
  }
  render();
  modal('Quick wheels', body, [{ label: 'Done', primary: true }], { wide: true });
}
