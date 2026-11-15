import './styles.css';
import { store } from './store';
import './tools/select';
import './tools/direct';
import './tools/brushes';
import './tools/shapes';
import './tools/text';
import './commands';
import { buildApp } from './ui/app';
import { fit, renderAssets, renderDoc } from './canvas';
import { autosave, loadAutosave, countItems } from './io';
import { newDoc } from './model';
import { isPressed, overlayExtras } from './canvas';
import { selectionOverlay } from './tools/select';

// show the selection outline while drawing with other tools
overlayExtras.push(() => (store.tool === 'select' || store.tool === 'direct' || store.tool === 'gradient' ? '' : selectionOverlay(null, false)));

const { toast } = buildApp(document.getElementById('root')!);
store.resetHistory();
renderAssets();
requestAnimationFrame(() => fit());
window.addEventListener('resize', () => { /* keep view centred on first layout only */ });

// restore the previous session
loadAutosave().then(saved => {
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
  t = window.setTimeout(() => { if (!isPressed()) autosave(); }, 800);
});
window.addEventListener('beforeunload', () => { autosave(); });
void renderDoc;
