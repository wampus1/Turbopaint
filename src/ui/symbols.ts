// Symbols: reusable artwork stored on its own page; every instance updates when the symbol page is edited.
import { store } from '../store';
import { newPage, SymbolItem, uid, cloneItem, newGroup, Item, Mat } from '../model';
import { translate, mul, inv } from '../geom';
import { toast, applyTransform, withClipRuns, sortedItems } from '../ops';
import { goToPage } from './patterns';

export const symbolPages = () => store.doc.pages.filter(p => p.symbol);
function newInstance(pageId: string, m: Mat): SymbolItem {
  const pg = store.doc.pages.find(p => p.id === pageId)!;
  return { id: uid(), name: pg.name, type: 'symbol', page: pageId, visible: true, locked: false, opacity: 1, blend: 'normal', m, fx: [] };
}
/** Moves the selection onto a new symbol page and replaces it with an instance in the same spot. */
export function makeSymbol() {
  const fs = sortedItems(withClipRuns(store.selection)); if (!fs.length) { toast('Select artwork to make a symbol'); return; }
  const b = store.selectionBounds(); if (!b) return;
  const pad = 2;
  const ox = Math.floor(b.x - pad), oy = Math.floor(b.y - pad);
  const page = newPage(`Symbol ${symbolPages().length + 1}`, Math.ceil(b.w + pad * 2), Math.ceil(b.h + pad * 2));
  page.symbol = true;
  const top = fs[fs.length - 1];
  const parent = top.parent, P = store.parentMatrix(top.item.id), topIdx = parent.indexOf(top.item);
  page.layers[0].items = fs.map(f => { const c = cloneItem(f.item, false); applyTransform(c, store.parentMatrix(f.item.id), false); applyTransform(c, translate(-ox, -oy), false); return c; });
  const removedBefore = fs.filter(f => f.parent === parent && parent.indexOf(f.item) < topIdx).length;
  fs.forEach(f => store.remove(f.item.id));
  store.doc.pages.push(page);
  const inst = newInstance(page.id, mul(inv(P), translate(ox, oy)));
  parent.splice(Math.max(0, topIdx - removedBefore + 1), 0, inst);
  store.selection = [inst.id];
  store.commit('Make symbol');
  store.emit('pages'); store.emit('selection');
  toast(`Made “${page.name}”. Double-click an instance to edit every copy at once`);
}
export function insertSymbol(pageId: string) {
  const pg = store.doc.pages.find(p => p.id === pageId); if (!pg) return;
  const p = store.page;
  let m: Mat = translate(p.w / 2 - pg.w / 2, p.h / 2 - pg.h / 2);
  if (store.scope) m = mul(inv(store.worldMatrix(store.scope)), m);
  const inst = newInstance(pageId, m);
  store.scopeContainer().push(inst);
  store.selection = [inst.id];
  store.commit('Insert symbol'); store.emit('selection');
}
export function editSymbol(id = store.selection[0]) {
  const it = id ? store.get(id) : null;
  if (it?.type === 'symbol') goToPage(it.page);
}
/** Replaces instances with an editable copy of the symbol's artwork. */
export function detachSymbol() {
  const ids: string[] = [];
  for (const id of store.selection) {
    const f = store.find(id); if (!f || f.item.type !== 'symbol') { ids.push(id); continue; }
    const pg = store.doc.pages.find(p => p.id === (f.item as SymbolItem).page); if (!pg) continue;
    const items: Item[] = pg.layers.filter(l => l.visible).flatMap(l => l.items.map(i => cloneItem(i)));
    const g = newGroup(items, f.item.name);
    g.m = [...f.item.m] as Mat; g.opacity = f.item.opacity; g.blend = f.item.blend; g.fx = f.item.fx;
    f.parent.splice(f.index, 1, g);
    ids.push(g.id);
  }
  store.selection = ids;
  store.commit('Detach symbol'); store.emit('selection');
}
/** Points every selected instance at a different symbol. */
export function swapSymbol(pageId: string) {
  store.selected().forEach(i => { if (i.type === 'symbol') { i.page = pageId; i.name = store.doc.pages.find(p => p.id === pageId)?.name || i.name; } });
  store.commit('Swap symbol');
}
export function symbolUses(pageId: string) {
  let n = 0;
  const visit = (items: Item[]) => items.forEach(i => { if (i.type === 'symbol' && i.page === pageId) n++; if (i.type === 'group') visit(i.children); });
  store.doc.pages.forEach(p => p.layers.forEach(l => visit(l.items)));
  return n;
}
