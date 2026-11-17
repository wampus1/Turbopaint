// blob: URLs for SVG markup, made by a worker (see blobworker.ts), with a fallback on the page.
import BlobWorker from './blobworker?worker&inline';

let w: Worker | null = null, broken = false, next = 1;
const waiting = new Map<number, (url: string) => void>();
function worker(): Worker | null {
  if (broken) return null;
  if (!w) {
    try {
      w = new BlobWorker();
      w.onmessage = (e: MessageEvent<{ id: number; url: string }>) => { const f = waiting.get(e.data.id); waiting.delete(e.data.id); f?.(e.data.url); };
      w.onerror = () => { broken = true; for (const [, f] of waiting) f(''); waiting.clear(); };
    } catch { broken = true; return null; }
  }
  return w;
}
const local = (svg: string) => URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
/** A URL for this SVG markup (revoke it when done). */
export function svgURL(svg: string): Promise<string> {
  const wk = worker();
  if (!wk) return Promise.resolve(local(svg));
  const id = next++;
  return new Promise(res => { waiting.set(id, url => res(url || local(svg))); wk.postMessage({ id, svg }); });
}
