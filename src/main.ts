import './styles.css';
import { gpu } from './gpu';
import { store } from './store';
import './tools/select';
import './tools/direct';
import './tools/brushes';
import './tools/shapes';
import './tools/text';
import './tools/advanced';
import './tools/detail';
import './tools/extra';
import './tools/paint';
import { mountSpineHandles } from './tools/spine';
import './tools/blot';
import './twins';
import './commands';
import { buildApp } from './ui/app';
import { registerDocFonts } from './ui/fonts';
store.on(w => { if (w === 'assets') registerDocFonts(); });
import { fit, renderAssets, renderDoc } from './canvas';
import { autosave, loadAutosave, countItems, importFile } from './io';
import { newDoc } from './model';
import { isPressed, overlayExtras } from './canvas';
import { selectionOverlay } from './tools/select';
import { mountPrintGuides } from './print';
mountPrintGuides();
import { mountLightHandles } from './ui/lighthandles';
mountLightHandles();
mountSpineHandles();

// show the selection outline while drawing with other tools
overlayExtras.push(() => (store.tool === 'select' || store.tool === 'direct' || store.tool === 'gradient' ? '' : selectionOverlay(null, false)));

import { applyUiScale } from './ui/dialogs';
applyUiScale();
const { toast } = buildApp(document.getElementById('root')!);
store.resetHistory();
renderAssets();
requestAnimationFrame(() => fit());
window.addEventListener('resize', () => { /* keep view centred on first layout only */ });

// restore the previous session
// desktop build: open a file passed on the command line / via "Open with"
const desktop = (window as any).tpDesktop as { takePendingFile(): Promise<{ name: string; data: string } | null>; onOpenFile(cb: () => void): void } | undefined;
async function openPending() {
  const f = await desktop?.takePendingFile();
  if (!f) return false;
  const bytes = Uint8Array.from(atob(f.data), c => c.charCodeAt(0));
  const type = /\.svg$/i.test(f.name) ? 'image/svg+xml' : /\.png$/i.test(f.name) ? 'image/png' : /\.jpe?g$/i.test(f.name) ? 'image/jpeg' : /\.webp$/i.test(f.name) ? 'image/webp' : /\.gif$/i.test(f.name) ? 'image/gif' : 'application/json';
  await importFile(new File([bytes], f.name, { type }));
  requestAnimationFrame(() => fit());
  return true;
}
desktop?.onOpenFile(() => { openPending(); });

loadAutosave().then(async saved => {
  if (await openPending()) return;
  if (!saved || !countItems(saved.doc)) return;
  store.loadDoc(saved.doc);
  requestAnimationFrame(() => fit());
  toast('Restored your last drawing', { label: 'Start new', run: () => { store.loadDoc(newDoc()); requestAnimationFrame(() => fit()); } });
});

// autosave shortly after each change
let t = 0;
store.on(w => {
  if (w !== 'history') return;
  clearTimeout(t);
  t = window.setTimeout(() => { if (!isPressed()) autosave(); }, 2000);
});
window.addEventListener('beforeunload', () => { autosave(true); });
void renderDoc;
import { initPerfWatch } from './perfwatch';
initPerfWatch();
// handles for automated tests / scripting
import * as modelApi from './model';
import { newEffect as newFx } from './effects';
(window as any).tpModel = { ...modelApi, newEffect: newFx };

// drawing without graphics acceleration is much slower: say so once per launch, and where to look
if (gpu.software) setTimeout(() => (window as any).tpToast?.('Graphics acceleration is off, so TurboPaint is drawing on the CPU, which is much slower. Updating or enabling your graphics driver helps most.'), 1500);
// a soloed effect that was deleted (or undone away) would leave every effect hidden: stop soloing then
import { viewState } from './render';
store.on(w => {
  if (w !== 'history' || !viewState.solo) return;
  const id = viewState.solo;
  const has = (items: modelApi.Item[]): boolean => items.some(it => it.fx.some(e => e.id === id) || (it.type === 'group' && has(it.children)));
  if (!store.doc.pages.some(p => p.layers.some(l => l.fx.some(e => e.id === id) || has(l.items)))) { viewState.solo = ''; store.live(); store.emit('prefs'); }
});
// hooks for the regression tests (tests/run.mjs): the PDF code loads only when used
(window as any).tpPdf = {
  export: (o: any) => import('./pdf').then(m => m.exportPDF(o, () => {})),
  import: (buf: ArrayBuffer, name: string) => import('./pdfimport').then(m => m.importPDF(buf, name)),
};
