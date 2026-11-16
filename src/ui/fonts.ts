// User-uploaded fonts: stored in the document, registered with the browser, embedded in exports.
import { store } from '../store';
import { userFonts, allFonts, DocFont, Doc, uid } from '../model';
import { select } from './dom';
import { pickFile } from '../io';
import { toast } from '../ops';

const loaded = new Map<string, string>();
/** Registers every font stored in the document so text can use it. */
export async function registerDocFonts(doc: Doc = store.doc) {
  const jobs = (doc.fonts || []).map(async f => {
    userFonts.add(f.name);
    const data = doc.assets[f.asset]; if (!data || loaded.get(f.name) === f.asset) return;
    try { const ff = new FontFace(f.name, `url(${data})`); await ff.load(); (document.fonts as any).add(ff); loaded.set(f.name, f.asset); }
    catch { toast(`Couldn't load font “${f.name}”`); }
  });
  await Promise.all(jobs);
  store.live();
}
const readURL = (f: Blob) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result as string); r.onerror = rej; r.readAsDataURL(f); });
export async function addFonts(): Promise<string | null> {
  const files = await pickFile('.ttf,.otf,.woff,.woff2,font/*', true);
  let last: string | null = null;
  for (const file of files) {
    const name = file.name.replace(/\.(ttf|otf|woff2?|)$/i, '').replace(/[-_]+/g, ' ').trim() || 'Custom font';
    const data = await readURL(file);
    const list = store.doc.fonts || (store.doc.fonts = []);
    const asset = uid('F'); store.doc.assets[asset] = data;
    const existing = list.find(f => f.name === name);
    if (existing) existing.asset = asset; else list.push({ name, asset } as DocFont);
    last = name;
  }
  if (!last) return null;
  await registerDocFonts();
  store.commit('Add font');
  toast(files.length > 1 ? `Added ${files.length} fonts` : `Added font “${last}”`);
  return last;
}
/** Font dropdown with the built-in fonts, uploaded fonts and an "Add font…" entry. */
export function fontSelect(value: string, onChange: (v: string) => void) {
  const ADD = '__add__';
  const opts = [...allFonts().map(f => ({ v: f, l: userFonts.has(f) ? '★ ' + f : f })), { v: ADD, l: '+ Add font file…' }];
  const s = select(value, opts, async v => {
    if (v === ADD) { (s as HTMLSelectElement).value = value; const name = await addFonts(); if (name) onChange(name); return; }
    onChange(v);
  });
  return s;
}
/** @font-face rules for fonts used on a page, so exported SVG/PNG keep them. */
export function fontFaceCss(doc: Doc, used: Set<string>) {
  return (doc.fonts || []).filter(f => used.has(f.name)).map(f => `@font-face{font-family:"${f.name.replace(/"/g, '')}";src:url(${doc.assets[f.asset]});}`).join('');
}
