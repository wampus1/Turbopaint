import { store } from './store';
import { noteBackgroundWork } from './perfmodel';
import { fastJSON } from './fastjson';
import { Doc, Item, newPath, newGroup, newText, newImage, solid, NONE, Paint, uid, PathItem, walkItems, newPage } from './model';
import { paper, fromPaper, mul, translate, scaleM } from './geom';
import { pageToSVG } from './render';
import { applyTransform, toast } from './ops';
import { rasterize, withDPI, trimBox } from './print';

// ---------- download helpers ----------
export function download(name: string, data: Blob | string) {
  const a = document.createElement('a');
  a.href = typeof data === 'string' ? data : URL.createObjectURL(data);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  if (typeof data !== 'string') setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
export function pickFile(accept: string, multiple = false): Promise<File[]> {
  return new Promise(res => {
    const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = multiple;
    i.onchange = () => res([...(i.files || [])]);
    i.click();
  });
}
const readText = (f: Blob) => f.text();
const readDataURL = (f: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = rej; r.readAsDataURL(f); });
const safe = (s: string) => (s || 'drawing').replace(/[^\w\- ]+/g, '').trim() || 'drawing';

// ---------- project ----------
interface DesktopFiles {
  saveInfo(name: string, preferred?: string | null): Promise<{ path: string; dir: string; exists: boolean }>;
  writeFile(path: string, text: string): Promise<boolean>;
  saveAs(name: string): Promise<string | null>;
  openFile(): Promise<{ path: string; name: string; data: string } | null>;
}
const desktop = () => (window as any).tpDesktop as (DesktopFiles & { isDesktop: boolean }) | undefined;
/** Files the user already agreed to overwrite this session (so Ctrl+S doesn't ask every time). */
const confirmed = new Set<string>();
const handles = new Map<string, any>(); // browser File System Access handles by file name
let desktopPath: string | null = null;  // where the current drawing was opened from / saved to
async function askOverwrite(file: string, where?: string): Promise<boolean> {
  const { confirmAsync } = await import('./ui/dialogs');
  return confirmAsync('Replace existing file?', `A save file named “${file}” already exists${where ? ` in ${where}` : ''}. Do you want to overwrite it with this drawing?`, 'Overwrite');
}
export async function saveProject(saveAs = false) {
  const name = safe(store.doc.name) + '.tpaint';
  const json = fastJSON(store.doc);
  const d = desktop();
  if (d?.saveInfo) {
    let target: string;
    if (saveAs) { const p = await d.saveAs(name); if (!p) return; target = p; confirmed.add(p); }
    else {
      const info = await d.saveInfo(name, desktopPath);
      target = info.path;
      if (info.exists && !confirmed.has(target) && !(await askOverwrite(name, info.dir))) return;
    }
    await d.writeFile(target, json);
    confirmed.add(target); desktopPath = target;
    store.dirty = false; toast('Saved to ' + target);
    return;
  }
  const w = window as any;
  if (w.showSaveFilePicker) {
    let hnd = saveAs ? null : handles.get(name);
    if (hnd && !confirmed.has(name) && !(await askOverwrite(name))) return;
    if (!hnd) {
      try { hnd = await w.showSaveFilePicker({ suggestedName: name, types: [{ description: 'TurboPaint drawing', accept: { 'application/json': ['.tpaint'] } }] }); }
      catch { return; } // cancelled (the system dialog already asked about overwriting)
      handles.set(hnd.name, hnd);
    }
    const ws = await hnd.createWritable(); await ws.write(json); await ws.close();
    confirmed.add(hnd.name);
    store.dirty = false; toast('Saved ' + hnd.name);
    return;
  }
  download(name, new Blob([json], { type: 'application/json' }));
  store.dirty = false;
  toast('Project downloaded (this browser can’t overwrite files, so it may be saved as a copy)');
}
function loadProjectText(text: string, fileName: string) {
  const d = JSON.parse(text) as Doc;
  if (!d.pages) throw new Error('not a project');
  store.loadDoc(d);
  toast('Opened ' + fileName);
}
export async function openProject() {
  const d = desktop();
  if (d?.openFile) {
    const r = await d.openFile(); if (!r) return;
    const bytes = Uint8Array.from(atob(r.data), c => c.charCodeAt(0));
    if (/\.(tpaint|json)$/i.test(r.name)) {
      try { loadProjectText(new TextDecoder().decode(bytes), r.name); desktopPath = r.path; } catch { toast('Could not open that file'); }
    } else await importFile(new File([bytes], r.name, { type: /\.svg$/i.test(r.name) ? 'image/svg+xml' : 'image/' + (r.name.split('.').pop() || 'png').replace('jpg', 'jpeg') }));
    return;
  }
  const w = window as any;
  if (w.showOpenFilePicker) {
    let hnd: any;
    try { [hnd] = await w.showOpenFilePicker({ types: [{ description: 'TurboPaint drawing or image', accept: { 'application/json': ['.tpaint', '.json'], 'image/*': ['.svg', '.png', '.jpg', '.jpeg', '.webp', '.gif'], 'application/pdf': ['.pdf', '.ai'] } }] }); } catch { return; }
    const f: File = await hnd.getFile();
    if (/\.(tpaint|json)$/i.test(f.name)) { try { loadProjectText(await f.text(), f.name); handles.set(f.name, hnd); } catch { toast('Could not open that file'); } }
    else await importFile(f);
    return;
  }
  const [f] = await pickFile('.tpaint,.json,.svg,.pdf,.ai,image/*');
  if (!f) return;
  if (f.name.endsWith('.svg') || f.type === 'image/svg+xml' || f.type.startsWith('image/') || /\.(pdf|ai)$/i.test(f.name)) { await importFile(f); return; }
  try { loadProjectText(await readText(f), f.name); } catch { toast('Could not open that file'); }
}

// ---------- export ----------
export type ExportFormat = 'png' | 'jpeg' | 'webp' | 'svg' | 'pdf';
export interface ExportOpts {
  format: ExportFormat; longEdge?: number; scale?: number; transparent: boolean; selectionOnly: boolean; pages: 'current' | 'all'; quality: number; padding: number;
  /** print export: size from the page's print setup at this DPI (overrides longEdge / scale) */ dpi?: number;
  /** print export: leave out the bleed (the final trimmed size) */ trim?: boolean;
  /** PDF: one picture per page instead of vector shapes */ pdfFlat?: boolean;
}
export function exportBox(pageIdx: number, selectionOnly: boolean, padding = 0, trim = false) {
  const page = store.doc.pages[pageIdx];
  if (trim && page.print) return trimBox(page);
  if (selectionOnly && pageIdx === store.pageIdx && store.selection.length) {
    const b = store.selectionBounds();
    if (b) return { x: b.x - padding, y: b.y - padding, w: b.w + padding * 2, h: b.h + padding * 2 };
  }
  return { x: 0, y: 0, w: page.w, h: page.h };
}
export function exportSize(box: { w: number; h: number }, o: Pick<ExportOpts, 'longEdge' | 'scale' | 'dpi'>, page = store.page) {
  const s = o.dpi && page.print ? (o.dpi / page.print.ppi) : o.longEdge ? o.longEdge / Math.max(box.w, box.h) : o.scale || 1;
  return { w: Math.max(1, Math.round(box.w * s)), h: Math.max(1, Math.round(box.h * s)), s };
}
export async function renderExport(pageIdx: number, o: ExportOpts, onProgress?: (f: number) => void): Promise<{ blob: Blob; name: string }> {
  const page = store.doc.pages[pageIdx];
  if (o.dpi && !page.print) o = { ...o, dpi: undefined, scale: o.dpi / 96 };
  const box = exportBox(pageIdx, o.selectionOnly && !o.dpi, o.padding, !!o.trim);
  const only = o.selectionOnly && !o.dpi && pageIdx === store.pageIdx && store.selection.length ? new Set(store.selection) : null;
  const svg = pageToSVG(store.doc, page, { bg: !o.transparent, only, box });
  const base = safe(store.doc.name) + (store.doc.pages.length > 1 ? '-' + safe(page.name) : '');
  if (o.format === 'svg') return { blob: new Blob([svg], { type: 'image/svg+xml' }), name: base + '.svg' };
  const { w, h } = exportSize(box, o, page);
  const bg = o.format === 'jpeg' ? (page.bg || '#ffffff') : (!o.transparent ? page.bg : null);
  const canvas = await rasterize(svg, box, w, h, bg, onProgress);
  let blob = await new Promise<Blob>((res, rej) => canvas.toBlob(b => (b ? res(b) : rej(new Error('encode failed'))), 'image/' + o.format, o.quality));
  canvas.width = canvas.height = 0; // free the pixels now (big print exports)
  if (o.dpi) blob = await withDPI(blob, o.dpi);
  const tag = o.dpi ? `-${o.dpi}dpi${o.trim ? '-trim' : ''}` : o.longEdge ? `-${Math.round(o.longEdge / 1024)}k` : o.scale && o.scale !== 1 ? `@${o.scale}x` : '';
  return { blob, name: `${base}${tag}.${o.format === 'jpeg' ? 'jpg' : o.format}` };
}
export async function doExport(o: ExportOpts) {
  if (o.format === 'pdf') {
    // one PDF with a page per costume; vector shapes, effects as print-resolution pictures
    try {
      const { exportPDF } = await import('./pdf');
      const r = await exportPDF({ pages: o.pages, dpi: o.dpi || 300, transparent: o.transparent, flatten: o.pdfFlat }, m => toast(m));
      download(r.name, r.blob);
      toast(`Exported PDF · ${r.report.pages} page${r.report.pages === 1 ? '' : 's'}${r.report.raster ? ` · ${r.report.raster} effect area${r.report.raster === 1 ? '' : 's'} as pictures` : ' · all vector'}`);
    } catch (err) { console.error(err); toast('PDF export failed'); }
    return;
  }
  const idxs = o.pages === 'all' ? store.doc.pages.map((_, i) => i) : [store.pageIdx];
  const big = (i: number) => { const pg = store.doc.pages[i]; const b = exportBox(i, o.selectionOnly && !o.dpi, o.padding, !!o.trim); const s = exportSize(b, o, pg); return s.w * s.h > 16e6; };
  for (const i of idxs) {
    const r = await renderExport(i, o, big(i) ? f => toast(`Rendering print export… ${Math.round(f * 100)}%`) : undefined);
    download(r.name, r.blob);
  }
  toast(idxs.length > 1 ? `Exported ${idxs.length} pages` : 'Exported');
}
export async function copyAsPNG() {
  try {
    const r = await renderExport(store.pageIdx, { format: 'png', scale: 2, transparent: true, selectionOnly: store.selection.length > 0, pages: 'current', quality: 1, padding: 4 });
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': r.blob })]);
    toast('Copied image to clipboard');
  } catch { toast('Clipboard not available'); }
}

// ---------- import ----------
export async function importFile(f: File, at?: { x: number; y: number }) {
  if (f.name.endsWith('.tpaint')) {
    try { store.loadDoc(JSON.parse(await readText(f))); } catch { toast('Invalid project'); }
    return;
  }
  if (f.type === 'application/pdf' || /\.(pdf|ai)$/i.test(f.name)) {
    // PDF and PDF-compatible Illustrator files: their drawing becomes editable shapes
    try {
      toast('Reading PDF…');
      const { importPDF } = await import('./pdfimport');
      const r = await importPDF(await f.arrayBuffer(), f.name.replace(/\.(pdf|ai)$/i, ''));
      const left = r.skippedText + r.skippedImages;
      toast(`Imported ${r.shapes} shape${r.shapes === 1 ? '' : 's'} from ${r.pages} page${r.pages === 1 ? '' : 's'}` + (left ? ` · text and pictures are in a hidden picture layer underneath (Layers)` : ''));
    } catch (err) { console.error(err); toast(/\.ai$/i.test(f.name) ? 'Could not read that .ai file (save it from Illustrator with "Create PDF Compatible File" on)' : 'Could not read that PDF'); }
    return;
  }
  if (f.type === 'image/svg+xml' || f.name.endsWith('.svg')) { importSVG(await readText(f), f.name.replace(/\.svg$/i, '')); return; }
  if (f.type.startsWith('image/')) { await importImage(await readDataURL(f), f.name, at); return; }
  toast('Unsupported file type');
}
export async function importImage(url: string, name = 'Image', at?: { x: number; y: number }) {
  const img = new Image();
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(); img.src = url; });
  const aid = uid('A');
  store.doc.assets[aid] = url;
  const p = store.page;
  let w = img.naturalWidth, h = img.naturalHeight;
  const fitS = Math.min(1, (p.w * 0.9) / w, (p.h * 0.9) / h);
  w *= fitS; h *= fitS;
  const it = newImage(aid, w, h);
  it.name = name.replace(/\.[a-z]+$/i, '').slice(0, 40) || 'Image';
  const cx = at?.x ?? p.w / 2, cy = at?.y ?? p.h / 2;
  it.m = [1, 0, 0, 1, cx - w / 2, cy - h / 2];
  if (w < 64 && h < 64) it.pixelated = true;
  store.layer.items.push(it);
  store.assetsChanged();
  store.selection = [it.id];
  store.commit('Import image'); store.emit('selection');
}

function paintFrom(c: paper.Color | null, item: paper.Item, opacity = 1): Paint {
  if (!c) return NONE;
  if (c.gradient) {
    const b = item.bounds;
    const o = (c as any).origin as paper.Point, d = (c as any).destination as paper.Point;
    const u = (p: paper.Point) => ({ x: (p.x - b.x) / (b.width || 1), y: (p.y - b.y) / (b.height || 1) });
    const uo = u(o), ud = u(d);
    return { t: c.gradient.radial ? 'radial' : 'linear', x1: uo.x, y1: uo.y, x2: ud.x, y2: ud.y,
      stops: c.gradient.stops.map(s => ({ o: s.offset ?? 0, c: colorHex(s.color, opacity) })) };
  }
  return solid(colorHex(c, opacity));
}
function colorHex(c: paper.Color, op = 1) {
  const a = Math.round(Math.max(0, Math.min(1, (c.alpha ?? 1) * op)) * 255).toString(16).padStart(2, '0');
  return c.toCSS(true) + a;
}
function convertPaper(it: paper.Item, root = false): Item | null {
  if (!it.visible) return null;
  if (it instanceof paper.Group || (it as any).className === 'Layer') {
    const kids: Item[] = [];
    const clipped = (it as paper.Group).clipped;
    let mask = false;
    for (const c of it.children) {
      if ((c as any).clipMask) {
        // the outer viewBox clip adds nothing (the page clips anyway); real masks stay as invisible clip bases
        if (root) continue;
        const k = convertPaper(c);
        if (k && k.type === 'path') { k.fill = solid('#000000ff'); k.stroke = NONE; k.opacity = 0; k.name = 'Clip mask'; kids.push(k); mask = true; }
        continue;
      }
      const k = convertPaper(c);
      if (!k) continue;
      if (clipped && mask) k.clip = true;
      kids.push(k);
    }
    if (!kids.length) return null;
    if (kids.length === 1 && !mask && it.opacity === 1) return kids[0];
    const g = newGroup(kids, it.name || 'Group');
    g.opacity = it.opacity;
    return g;
  }
  if (it instanceof paper.Path || it instanceof paper.CompoundPath) {
    const sub = fromPaper(it);
    if (!sub.length) return null;
    const p: PathItem = newPath(sub, paintFrom(it.fillColor, it), it.strokeWidth ? paintFrom(it.strokeColor, it) : NONE, it.strokeColor ? it.strokeWidth : 0, it.name || 'Path');
    p.rule = (it as any).fillRule === 'evenodd' ? 'evenodd' : 'nonzero';
    p.cap = (it.strokeCap as any) || 'butt'; p.join = (it.strokeJoin as any) || 'miter';
    if (it.dashArray?.length) p.dash = it.dashArray;
    p.opacity = it.opacity;
    if (it.blendMode && it.blendMode !== 'normal') p.blend = it.blendMode as any;
    return p;
  }
  if (it instanceof paper.PointText) {
    const t = newText(it.content, paintFrom(it.fillColor, it), it.fontSize as number);
    const m = it.matrix;
    t.m = [m.a, m.b, m.c, m.d, it.point.x - 0, it.point.y - (it.fontSize as number) * 0.85];
    t.weight = typeof it.fontWeight === 'number' ? it.fontWeight : (String(it.fontWeight).includes('bold') ? 700 : 400);
    return t;
  }
  if (it instanceof paper.Raster) {
    const src = (it as any).source as string;
    if (!src) return null;
    const aid = uid('A'); store.doc.assets[aid] = src;
    const im = newImage(aid, it.width, it.height);
    const m = it.matrix;
    im.m = [m.a, m.b, m.c, m.d, m.tx, m.ty];
    im.m = mul(im.m, translate(-it.width / 2, -it.height / 2));
    return im;
  }
  return null;
}
export function importSVG(text: string, name = 'Imported SVG') {
  let root: paper.Item;
  // paper.js reads its view's size while importing (for sizes given in %); the view is removed at start-up for
  // speed, so a stand-in is lent for the import (without it every SVG import failed)
  const pj = paper.project as any, hadView = pj._view;
  if (!hadView) pj._view = { getSize: () => new paper.Size(store.page.w, store.page.h), getViewSize: () => new paper.Size(store.page.w, store.page.h) };
  try { root = paper.project.importSVG(text, { insert: false, expandShapes: true, applyMatrix: true } as any) as paper.Item; }
  catch (e) { console.warn('SVG import failed', e); toast('Could not read that SVG'); return; }
  finally { if (!hadView) pj._view = hadView; }
  if (!root) { toast('Empty SVG'); return; }
  // strip the background clip that paper adds for the svg viewport
  const it = convertPaper(root, true);
  if (!it) { toast('Nothing to import'); return; }
  it.name = name;
  store.layer.items.push(it);
  store.live();
  const b = store.bounds(it.id);
  const p = store.page;
  if (b && (b.w > p.w || b.h > p.h || b.x < -p.w || b.y < -p.h)) {
    const s = Math.min(1, (p.w * 0.9) / b.w, (p.h * 0.9) / b.h);
    applyTransform(it, mul(translate(p.w / 2, p.h / 2), mul(scaleM(s, s), translate(-(b.x + b.w / 2), -(b.y + b.h / 2)))), true);
  }
  store.assetsChanged();
  store.selection = [it.id];
  store.commit('Import SVG'); store.emit('selection');
}
export function newDocument(w: number, h: number, name = 'Untitled') {
  const d: Doc = { version: 1, name, pages: [newPage('costume1', w, h)], assets: {}, swatches: [...store.doc.swatches] };
  store.loadDoc(d);
  store.emit('fit');
}

// ---------- autosave ----------
const DB = 'turbopaint', STORE = 'autosave';
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
let lastAssetKey = '';
/*
 * Autosave, incrementally. Serialising a big drawing in one go (tens of MB of JSON) and handing it to the
 * database froze the app for a quarter of a second a couple of seconds after every edit. Instead each
 * top-level object is stored as its own record, serialised in idle slices, and only the ones whose JSON
 * changed are written; a small manifest (the document with each layer's objects replaced by their record
 * keys) ties them together.
 */
const written = new Map<string, string>(); // record key -> JSON last written
let saveRun = 0;
const recKey = (pageId: string, itemId: string) => 'i:' + pageId + ':' + itemId;
function idle(): Promise<{ timeRemaining: () => number }> {
  return new Promise(r => { const ric = (window as any).requestIdleCallback; if (ric) ric(r, { timeout: 2000 }); else setTimeout(() => r({ timeRemaining: () => 8 }), 16); });
}
export async function autosave(now = false) {
  const run = ++saveRun;
  try {
    const doc = store.doc, epoch = store.dataEpoch;
    const changed: [string, string][] = [];
    const keys = new Set<string>();
    const order = new Map<object, string>();
    let dl = now ? null : await idle();
    for (const p of doc.pages) for (const l of p.layers) for (const it of l.items) {
      if (dl && dl.timeRemaining() < 3) {
        dl = await idle(); noteBackgroundWork();
        // edited meanwhile, or a newer save started: that one will save it
        if (run !== saveRun) return;
        if (store.doc !== doc || store.dataEpoch !== epoch) { scheduleRetry(); return; }
      }
      let k = recKey(p.id, it.id); if (keys.has(k)) { let n = 2; while (keys.has(k + '#' + n)) n++; k += '#' + n; } // (ids should be unique, but never lose an object)
      keys.add(k); order.set(it, k);
      const j = fastJSON(it);
      if (written.get(k) !== j) changed.push([k, j]);
    }
    const manifest = fastJSON({ ...doc, assets: {}, pages: doc.pages.map(p => ({ ...p, layers: p.layers.map(l => ({ ...l, items: l.items.map(it => order.get(it)!) })) })) });
    const db = await idb();
    if (run !== saveRun) return;
    const tx = db.transaction(STORE, 'readwrite'), os = tx.objectStore(STORE);
    // images and fonts are large and rarely change: store them separately, only when they change
    const assets = doc.assets;
    const aKey = Object.keys(assets).sort().join(',');
    if (aKey !== lastAssetKey) { os.put(JSON.stringify(assets), 'assets'); lastAssetKey = aKey; }
    for (const [k, j] of changed) { os.put(j, k); written.set(k, j); }
    for (const k of [...written.keys()]) if (!keys.has(k)) { os.delete(k); written.delete(k); }
    os.put(manifest, 'doc2');
    os.delete('doc'); // the old single-record format
    os.put(Date.now(), 'time');
  } catch { /* storage unavailable */ }
}
let retryT = 0;
function scheduleRetry() { clearTimeout(retryT); retryT = window.setTimeout(() => autosave(), 1500); }
export async function loadAutosave(): Promise<{ doc: Doc; time: number } | null> {
  try {
    const db = await idb();
    const get = (k: string) => new Promise<any>(res => { const r = db.transaction(STORE).objectStore(STORE).get(k); r.onsuccess = () => res(r.result); r.onerror = () => res(null); });
    const t = await get('time'), a = await get('assets');
    let doc: Doc | null = null;
    const m = await get('doc2');
    if (m) {
      const md = JSON.parse(m) as Doc;
      const all = await new Promise<Map<string, string>>(res => {
        const out = new Map<string, string>();
        const r = db.transaction(STORE).objectStore(STORE).openCursor(IDBKeyRange.bound('i:', 'i:\uffff'));
        r.onsuccess = () => { const c = r.result; if (!c) return res(out); out.set(c.key as string, c.value); c.continue(); };
        r.onerror = () => res(out);
      });
      for (const p of md.pages) for (const l of p.layers) l.items = (l.items as unknown as string[]).map(k => { const j = all.get(k); if (j !== undefined) written.set(k, j); return j ? JSON.parse(j) : null; }).filter(Boolean);
      doc = md;
    } else {
      const d = await get('doc');
      if (d) doc = JSON.parse(d) as Doc;
    }
    if (!doc) return null;
    if (a) { doc.assets = { ...JSON.parse(a), ...doc.assets }; lastAssetKey = Object.keys(doc.assets).sort().join(','); }
    return { doc, time: t || 0 };
  } catch { return null; }
}
export function countItems(d: Doc) { let n = 0; d.pages.forEach(p => p.layers.forEach(l => walkItems(l.items, () => { n++; }))); return n; }

(window as any).tpRenderExport = (o: ExportOpts) => renderExport(store.pageIdx, o).then(async r => ({ url: (o as any).keepUrl ? URL.createObjectURL(r.blob) : '', name: r.name, size: r.blob.size, type: r.blob.type, head: Array.from(new Uint8Array(await r.blob.slice(0, 80).arrayBuffer())) }));
