// Costume animation helpers: onion skin, playback preview, Scratch .sprite3 and sprite-sheet export.
import { h, numInput, segmented, checkbox, slider } from './dom';
import { modal } from './dialogs';
import { scalePage } from '../resolution';
import { store } from '../store';
import { Page, newPage, newImage, uid } from '../model';
import { renderPage, pageToSVG } from '../render';
import { svgToCanvas, toast } from '../ops';
import { download, importSVG, pickFile } from '../io';
import { zip, unzip, md5 } from '../zip';
import { setOnionProvider, overlayExtras } from '../canvas';

/** Costume pages = everything except pattern tiles and symbols. */
export const costumePages = () => store.doc.pages.filter(p => !p.pattern && !p.symbol && !p.brush && !p.effect);

// ---------- onion skin ----------
const rcOf = (p: Page) => p.rc ? p.rc : { x: p.w / 2, y: p.h / 2 };
// with onion skin on, the rotation centre shows as a faint crosshair (costumes line up on it)
overlayExtras.push(() => {
  if (!store.prefs.onion || store.tool === 'rcenter') return '';
  const q = store.worldToScreen(rcOf(store.page));
  return `<g class="ov-pivot" opacity="0.6"><path d="M${q.x - 10} ${q.y}h20M${q.x} ${q.y - 10}v20"/></g>`;
});
setOnionProvider(() => {
  if (!store.prefs.onion) return '';
  const list = costumePages(), cur = store.page;
  const i = list.indexOf(cur); if (i < 0) return '';
  let out = '';
  const ghost = (p: Page | undefined, tint: string, op: number) => {
    if (!p) return;
    const { defs, body } = renderPage(store.doc, p, { noSync: true });
    // ids belong to the other costume's items, so they can't clash; drop data-id so the ghost is never picked
    // costumes line up by their rotation centres, as they do when a sprite switches costume in Scratch
    const a = rcOf(cur), b = rcOf(p), dx = a.x - b.x, dy = a.y - b.y;
    out += `<g opacity="${op}" filter="url(#onion-${tint})"${dx || dy ? ` transform="translate(${dx} ${dy})"` : ''}><defs>${defs}</defs>${body.replace(/ data-id="[^"]*"/g, '')}</g>`;
  };
  ghost(list[i - 1], 'prev', 0.32);
  if (store.prefs.onionNext) ghost(list[i + 1], 'next', 0.22);
  return out;
});

// ---------- playback preview ----------
export function playDialog() {
  const pages = costumePages(); if (!pages.length) return;
  const urls = pages.map(p => URL.createObjectURL(new Blob([pageToSVG(store.doc, p, { bg: true })], { type: 'image/svg+xml' })));
  const img = h('img', { class: 'play-img', alt: '' }) as HTMLImageElement;
  // frames line up by their rotation centres (as in Scratch); the first costume's centre is the anchor
  const cross = h('div', { class: 'play-rc' });
  let showRc = false;
  const place = () => {
    const p = pages[i], k = img.clientWidth / p.w || 0, a = rcOf(pages[0]), b = rcOf(p);
    img.style.transform = k ? `translate(${(a.x - b.x) * k}px, ${(a.y - b.y) * k}px)` : '';
    cross.style.display = showRc && k ? '' : 'none';
    if (k) { cross.style.left = img.offsetLeft + a.x * k + 'px'; cross.style.top = img.offsetTop + a.y * k + 'px'; }
  };
  img.addEventListener('load', place);
  const label = h('div', { class: 'play-label' });
  let fps = 8, i = 0, mode: 'loop' | 'pingpong' | 'once' = 'loop', dir = 1, playing = true, timer = 0;
  const show = () => { img.src = urls[i]; place(); label.textContent = `${i + 1} / ${pages.length} · ${pages[i].name}`; };
  const tick = () => {
    if (!playing) return;
    if (mode === 'pingpong') { if (i + dir >= pages.length || i + dir < 0) dir = -dir; i += dir; }
    else if (i + 1 >= pages.length) { if (mode === 'once') { playing = false; playBtn.textContent = 'Play'; return; } i = 0; } else i++;
    show();
  };
  const restart = () => { clearInterval(timer); timer = window.setInterval(tick, 1000 / fps); };
  const playBtn = h('button', { class: 'btn small', onclick: () => { playing = !playing; playBtn.textContent = playing ? 'Pause' : 'Play'; } }, 'Pause');
  const body = h('div', { class: 'play' },
    h('div', { class: 'play-stage' }, img, cross), label,
    h('div', { class: 'row' }, playBtn,
      h('button', { class: 'btn small', onclick: () => { i = (i - 1 + pages.length) % pages.length; show(); } }, '◀'),
      h('button', { class: 'btn small', onclick: () => { i = (i + 1) % pages.length; show(); } }, '▶'),
      segmented(mode, [{ v: 'loop', l: 'Loop' }, { v: 'pingpong', l: 'Ping-pong' }, { v: 'once', l: 'Once' }], v => { mode = v; }),
      numInput(fps, v => { fps = Math.max(1, Math.min(60, v)); restart(); }, { label: 'FPS', min: 1, max: 60, precision: 0, width: '3.5rem' }),
      checkbox(false, 'Show rotation centre', v => { showRc = v; place(); })));
  show(); restart();
  modal('Play costumes', body, [{ label: 'Close', primary: true }], { wide: true, onClose: () => { clearInterval(timer); urls.forEach(u => URL.revokeObjectURL(u)); } });
}

// ---------- Scratch .sprite3 ----------
const enc = new TextEncoder();
async function costumeAsset(p: Page, format: 'svg' | 'png') {
  // costumes keep their original (1×) stage size in Scratch, whatever the project resolution
  const k = 1 / (store.doc.res || 1), w = p.w * k, hh = p.h * k;
  if (format === 'svg') {
    const data = enc.encode(pageToSVG(store.doc, p, { bg: true, outScale: k }));
    const id = md5(data);
    return { data, id, ext: 'svg', res: 1, cx: (p.rc ? p.rc.x : p.w / 2) * k, cy: (p.rc ? p.rc.y : p.h / 2) * k };
  }
  const c = await svgToCanvas(pageToSVG(store.doc, p, { bg: true }), Math.round(w * 2), Math.round(hh * 2), null);
  const blob = await new Promise<Blob>(r => c.toBlob(b => r(b!), 'image/png'));
  const data = new Uint8Array(await blob.arrayBuffer());
  return { data, id: md5(data), ext: 'png', res: 2, cx: (p.rc ? p.rc.x : p.w / 2) * k * 2, cy: (p.rc ? p.rc.y : p.h / 2) * k * 2 };
}
export async function exportSprite3(format: 'svg' | 'png', name = store.doc.name || 'Sprite1') {
  const pages = costumePages();
  const files: { name: string; data: Uint8Array }[] = [];
  const costumes = [];
  for (const p of pages) {
    const a = await costumeAsset(p, format);
    if (!files.some(f => f.name === `${a.id}.${a.ext}`)) files.push({ name: `${a.id}.${a.ext}`, data: a.data });
    costumes.push({ name: p.name, bitmapResolution: a.res, dataFormat: a.ext, assetId: a.id, md5ext: `${a.id}.${a.ext}`, rotationCenterX: a.cx, rotationCenterY: a.cy });
  }
  const sprite = { isStage: false, name, variables: {}, lists: {}, broadcasts: {}, blocks: {}, comments: {}, currentCostume: Math.max(0, pages.indexOf(store.page)), costumes, sounds: [], volume: 100, visible: true, x: 0, y: 0, size: 100, direction: 90, draggable: false, rotationStyle: 'all around', layerOrder: 1 };
  files.unshift({ name: 'sprite.json', data: enc.encode(JSON.stringify(sprite)) });
  download(`${name.replace(/[^\w\- ]+/g, '') || 'Sprite1'}.sprite3`, zip(files));
  toast(`Exported ${pages.length} costume(s). Drag the .sprite3 into TurboWarp or Scratch`);
}
export async function importSprite3() {
  const [f] = await pickFile('.sprite3,.zip'); if (!f) return;
  let entries: Map<string, Uint8Array>;
  try { entries = await unzip(await f.arrayBuffer()); } catch { toast('Not a .sprite3 file'); return; }
  const json = entries.get('sprite.json'); if (!json) { toast('No sprite.json in that file'); return; }
  const sprite = JSON.parse(new TextDecoder().decode(json));
  const dec = new TextDecoder();
  let added = 0;
  for (const c of sprite.costumes || []) {
    const data = entries.get(c.md5ext || `${c.assetId}.${c.dataFormat}`); if (!data) continue;
    const res = c.bitmapResolution || 1;
    if (c.dataFormat === 'svg') {
      const text = dec.decode(data);
      const m = text.match(/viewBox="([^"]+)"/);
      const vb = m ? m[1].split(/[\s,]+/).map(Number) : [0, 0, 480, 360];
      const page = newPage(c.name || 'costume', Math.max(1, Math.round(vb[2])), Math.max(1, Math.round(vb[3])));
      store.doc.pages.push(page); store.setPage(store.doc.pages.length - 1);
      importSVG(text, c.name);
      // costumes made at 1× (normal Scratch costumes) are scaled up to this project's resolution
      const pr = store.doc.res || 1, wm = text.match(/<svg[^>]*\swidth="([\d.]+)/);
      const svgScale = wm && vb[2] ? +wm[1] / vb[2] : 1;
      if (pr !== 1 && Math.abs(svgScale * pr - 1) > 0.01) scalePage(page, pr);
      if (typeof c.rotationCenterX === 'number' && vb[2] && vb[3]) page.rc = { x: c.rotationCenterX * page.w / vb[2], y: c.rotationCenterY * page.h / vb[3] };
    } else {
      const url = await new Promise<string>(r => { const fr = new FileReader(); fr.onload = () => r(fr.result as string); fr.readAsDataURL(new Blob([data as BlobPart], { type: 'image/' + c.dataFormat })); });
      const img = new Image(); await new Promise(r => { img.onload = r; img.src = url; });
      const pr = store.doc.res || 1, w = img.naturalWidth / res * pr, hh = img.naturalHeight / res * pr;
      const page = newPage(c.name || 'costume', Math.round(w), Math.round(hh));
      const aid = uid('A'); store.doc.assets[aid] = url;
      const it = newImage(aid, w, hh); it.name = c.name || 'Bitmap';
      page.layers[0].items.push(it);
      if (typeof c.rotationCenterX === 'number') page.rc = { x: c.rotationCenterX / res * pr, y: c.rotationCenterY / res * pr };
      store.doc.pages.push(page);
    }
    added++;
  }
  store.assetsChanged();
  store.commit('Import sprite');
  store.emit('pages');
  toast(`Imported ${added} costume(s) from ${sprite.name || f.name}`);
}

// ---------- sprite sheet ----------
export function spriteSheetDialog() {
  const pages = costumePages(); if (!pages.length) return;
  const o = { cols: Math.ceil(Math.sqrt(pages.length)), scale: 1, pad: 0, transparent: true };
  const info = h('div', { class: 'export-info' });
  const upd = () => { const cw = Math.max(...pages.map(p => p.w)), ch = Math.max(...pages.map(p => p.h)); const rows = Math.ceil(pages.length / o.cols); info.textContent = `${Math.round((cw + o.pad) * o.cols * o.scale)} × ${Math.round((ch + o.pad) * rows * o.scale)} px · ${pages.length} frames`; };
  const body = h('div', { class: 'grid1' },
    numInput(o.cols, v => { o.cols = Math.max(1, Math.round(v)); upd(); }, { label: 'Columns', min: 1, max: 64, precision: 0 }),
    numInput(o.scale, v => { o.scale = v; upd(); }, { label: 'Scale', min: 0.1, max: 8, step: 0.5, unit: '×' }),
    numInput(o.pad, v => { o.pad = v; upd(); }, { label: 'Padding', min: 0, max: 200, unit: 'px' }),
    checkbox(o.transparent, 'Transparent background', v => { o.transparent = v; }), info);
  upd();
  modal('Export sprite sheet', body, [{ label: 'Cancel' }, { label: 'Export PNG', primary: true, run: async () => {
    const cw = Math.max(...pages.map(p => p.w)), ch = Math.max(...pages.map(p => p.h));
    const rows = Math.ceil(pages.length / o.cols), s = o.scale;
    const out = document.createElement('canvas');
    out.width = Math.round((cw + o.pad) * o.cols * s); out.height = Math.round((ch + o.pad) * rows * s);
    const ctx = out.getContext('2d')!;
    for (let i = 0; i < pages.length; i++) {
      const p = pages[i];
      const c = await svgToCanvas(pageToSVG(store.doc, p, { bg: !o.transparent }), p.w * s, p.h * s, o.transparent ? null : (p.bg || '#ffffff'));
      ctx.drawImage(c, Math.round(((i % o.cols) * (cw + o.pad) + (cw - p.w) / 2) * s), Math.round((Math.floor(i / o.cols) * (ch + o.pad) + (ch - p.h) / 2) * s));
    }
    const blob = await new Promise<Blob>(r => out.toBlob(b => r(b!), 'image/png'));
    download(`${store.doc.name || 'sprite'}-sheet.png`, blob);
  } }]);
}
void slider;
