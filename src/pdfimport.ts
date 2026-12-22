// PDF (and PDF-compatible .ai) import. The page's drawing operators are read with pdf.js and turned into
// ordinary editable TurboPaint shapes: paths with their fills, outlines, line ends, dashes, transparency and
// gradients. Text and embedded pictures can't become shapes this way; when a page has any, the whole page is
// also placed underneath as a hidden picture, so nothing is lost and it can be shown or traced.
import { store } from './store';
import { newPath, newGroup, newImage, newPage, NONE, uid, type Paint, type SubPath, type PNode, type PathItem, type Item } from './model';
import { toast } from './ops';

type M6 = [number, number, number, number, number, number];
const mul = (a: M6, b: M6): M6 => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
const ap = (m: M6, x: number, y: number) => ({ x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
const hexA = (hex: string, a: number) => hex.slice(0, 7) + Math.round(Math.max(0, Math.min(1, a)) * 255).toString(16).padStart(2, '0');
const node = (x: number, y: number): PNode => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0, k: 'corner' });

interface GState {
  ctm: M6; fill: string | { grad: any; m: M6 }; stroke: string; fa: number; sa: number;
  lw: number; cap: 'butt' | 'round' | 'square'; join: 'miter' | 'round' | 'bevel'; dash: number[];
  clip: SubPath[] | null;
}
export interface PdfImportResult { pages: number; shapes: number; skippedText: number; skippedImages: number }

export async function importPDF(data: ArrayBuffer, name: string): Promise<PdfImportResult> {
  const pdfjs = await import('pdfjs-dist');
  const workerUrl = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const OPS = pdfjs.OPS as Record<string, number>;
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false }).promise;
  const res: PdfImportResult = { pages: 0, shapes: 0, skippedText: 0, skippedImages: 0 };
  const madePages: number[] = [];
  const N = Math.min(doc.numPages, 50);
  for (let pn = 1; pn <= N; pn++) {
    const page = await doc.getPage(pn);
    const vp = page.getViewport({ scale: 96 / 72 });
    const ol = await page.getOperatorList();
    const items: Item[] = [];
    let st: GState = { ctm: vp.transform as M6, fill: '#000000', stroke: '#000000', fa: 1, sa: 1, lw: 1, cap: 'butt', join: 'miter', dash: [], clip: null };
    const stack: GState[] = [];
    let path: SubPath[] = [], cur: SubPath | null = null;
    let text = 0, imgs = 0;
    const scaleOf = (m: M6) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || 1;
    const gradPaint = (grad: any, m: M6, sub: SubPath[]): Paint | null => {
      // ["RadialAxial", "axial"|"radial", bbox, colorStops, p0, p1, r0, r1]
      if (!grad || grad[0] !== 'RadialAxial') return null;
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const s of sub) for (const q of s.pts) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
      const w = x1 - x0 || 1, h = y1 - y0 || 1, u = (p: { x: number; y: number }) => ({ x: (p.x - x0) / w, y: (p.y - y0) / h });
      const stops = (grad[3] as [number, string][]).map(([o, c]) => ({ o, c: hexA(c, st.fa) }));
      const a = ap(m, grad[4][0], grad[4][1]), b = ap(m, grad[5][0], grad[5][1]);
      if (grad[1] === 'axial') { const ua = u(a), ub = u(b); return { t: 'linear', stops, x1: ua.x, y1: ua.y, x2: ub.x, y2: ub.y } as Paint; }
      const c = u(b), r = (grad[7] || 1) * scaleOf(m);
      return { t: 'radial', stops, x1: c.x, y1: c.y, x2: c.x + r / w, y2: c.y } as Paint;
    };
    const emit = (doFill: boolean, doStroke: boolean, eo: boolean) => {
      const sub = path.filter(s => s.pts.length > 1 || (s.pts.length === 1 && doStroke));
      path = []; cur = null;
      if (!sub.length) return;
      let fill: Paint = NONE;
      if (doFill) {
        if (typeof st.fill === 'string') fill = { t: 'solid', c: hexA(st.fill, st.fa) } as Paint;
        else fill = gradPaint(st.fill.grad, st.fill.m, sub) || ({ t: 'solid', c: hexA('#808080', st.fa) } as Paint);
      }
      const stroke: Paint = doStroke ? ({ t: 'solid', c: hexA(st.stroke, st.sa) } as Paint) : NONE;
      const k = scaleOf(st.ctm);
      const it = newPath(sub, fill, stroke, doStroke ? Math.max(0.1, st.lw * k) : 0, 'PDF shape');
      if (eo) it.rule = 'evenodd';
      if (doStroke) { it.cap = st.cap; it.join = st.join; if (st.dash.length) it.dash = st.dash.map(d => d * k); }
      items.push(it); res.shapes++;
    };
    const fns = ol.fnArray, args = ol.argsArray;
    for (let i = 0; i < fns.length; i++) {
      const fn = fns[i], a = args[i] as any[];
      switch (fn) {
        case OPS.save: stack.push({ ...st, dash: [...st.dash] }); break;
        case OPS.restore: if (stack.length) st = stack.pop()!; break;
        case OPS.transform: st.ctm = mul(st.ctm, a as M6); break;
        case OPS.paintFormXObjectBegin: stack.push({ ...st }); if (a?.[0]) st.ctm = mul(st.ctm, a[0] as M6); break;
        case OPS.paintFormXObjectEnd: if (stack.length) st = stack.pop()!; break;
        case OPS.beginGroup: stack.push({ ...st }); if (a?.[0]?.matrix) st.ctm = mul(st.ctm, a[0].matrix as M6); break;
        case OPS.endGroup: if (stack.length) st = stack.pop()!; break;
        case OPS.setLineWidth: st.lw = a[0]; break;
        case OPS.setLineCap: st.cap = (['butt', 'round', 'square'] as const)[a[0]] || 'butt'; break;
        case OPS.setLineJoin: st.join = (['miter', 'round', 'bevel'] as const)[a[0]] || 'miter'; break;
        case OPS.setDash: st.dash = [...(a[0] || [])]; break;
        case OPS.setGState:
          for (const [k, v] of a[0] as [string, any][]) {
            if (k === 'LW') st.lw = v; else if (k === 'ca') st.fa = v; else if (k === 'CA') st.sa = v;
            else if (k === 'LC') st.cap = (['butt', 'round', 'square'] as const)[v] || 'butt';
            else if (k === 'LJ') st.join = (['miter', 'round', 'bevel'] as const)[v] || 'miter';
            else if (k === 'D') st.dash = [...(v?.[0] || [])];
          }
          break;
        case OPS.setFillRGBColor: st.fill = typeof a[0] === 'string' ? a[0] : '#' + [a[0], a[1], a[2]].map((v: number) => Math.round(v).toString(16).padStart(2, '0')).join(''); break;
        case OPS.setStrokeRGBColor: st.stroke = typeof a[0] === 'string' ? a[0] : '#' + [a[0], a[1], a[2]].map((v: number) => Math.round(v).toString(16).padStart(2, '0')).join(''); break;
        case OPS.setFillTransparent: st.fa = 0; break;
        case OPS.setFillColorN:
          // a shading pattern (gradient): its coordinates are in the page's default space
          if (a[0] === 'Shading') { try { const ir = page.objs.has(a[1]) ? page.objs.get(a[1]) : page.commonObjs.get(a[1]); st.fill = { grad: ir, m: mul(vp.transform as M6, (a[2] || [1, 0, 0, 1, 0, 0]) as M6) }; } catch { st.fill = '#808080'; } }
          else st.fill = '#808080';
          break;
        case OPS.constructPath: {
          const [ops, xs] = a as [number[], number[]];
          let j = 0, lx = 0, ly = 0;
          const P = (x: number, y: number) => ap(st.ctm, x, y);
          for (const op of ops) {
            if (op === OPS.rectangle) {
              const x = xs[j++], y = xs[j++], w = xs[j++], h = xs[j++];
              path.push({ closed: true, pts: [P(x, y), P(x + w, y), P(x + w, y + h), P(x, y + h)].map(q => node(q.x, q.y)) }); cur = null; lx = x; ly = y;
            } else if (op === OPS.moveTo) {
              lx = xs[j++]; ly = xs[j++]; const q = P(lx, ly); cur = { closed: false, pts: [node(q.x, q.y)] }; path.push(cur);
            } else if (op === OPS.lineTo) {
              lx = xs[j++]; ly = xs[j++]; const q = P(lx, ly); if (!cur) { cur = { closed: false, pts: [] }; path.push(cur); } cur.pts.push(node(q.x, q.y));
            } else if (op === OPS.curveTo || op === OPS.curveTo2 || op === OPS.curveTo3) {
              let c1x: number, c1y: number, c2x: number, c2y: number, ex: number, ey: number;
              if (op === OPS.curveTo) { c1x = xs[j++]; c1y = xs[j++]; c2x = xs[j++]; c2y = xs[j++]; ex = xs[j++]; ey = xs[j++]; }
              else if (op === OPS.curveTo2) { c1x = lx; c1y = ly; c2x = xs[j++]; c2y = xs[j++]; ex = xs[j++]; ey = xs[j++]; }
              else { c1x = xs[j++]; c1y = xs[j++]; ex = xs[j++]; ey = xs[j++]; c2x = ex; c2y = ey; }
              if (!cur) { const q = P(lx, ly); cur = { closed: false, pts: [node(q.x, q.y)] }; path.push(cur); }
              const prev = cur.pts[cur.pts.length - 1], c1 = P(c1x, c1y), c2 = P(c2x, c2y), e = P(ex, ey);
              prev.ox = c1.x - prev.x; prev.oy = c1.y - prev.y;
              const n = node(e.x, e.y); n.ix = c2.x - e.x; n.iy = c2.y - e.y; cur.pts.push(n);
              lx = ex; ly = ey;
            } else if (op === OPS.closePath) {
              if (cur && cur.pts.length > 1) {
                // a closing point that repeats the first merges into it (keeping its incoming handle)
                const f = cur.pts[0], l = cur.pts[cur.pts.length - 1];
                if (Math.hypot(f.x - l.x, f.y - l.y) < 1e-6) { f.ix = l.ix; f.iy = l.iy; cur.pts.pop(); }
                cur.closed = true;
              }
              cur = null;
            }
          }
          break;
        }
        case OPS.closePath: if (cur) { cur.closed = true; cur = null; } break;
        case OPS.fill: emit(true, false, false); break;
        case OPS.eoFill: emit(true, false, true); break;
        case OPS.stroke: emit(false, true, false); break;
        case OPS.closeStroke: path.forEach(s => (s.closed = true)); emit(false, true, false); break;
        case OPS.fillStroke: emit(true, true, false); break;
        case OPS.eoFillStroke: emit(true, true, true); break;
        case OPS.closeFillStroke: path.forEach(s => (s.closed = true)); emit(true, true, false); break;
        case OPS.closeEOFillStroke: path.forEach(s => (s.closed = true)); emit(true, true, true); break;
        case OPS.clip: case OPS.eoClip: st.clip = path.map(s => ({ closed: true, pts: s.pts.map(q => ({ ...q })) })); break;
        case OPS.endPath: path = []; cur = null; break;
        case OPS.shadingFill: {
          // a gradient painted through the current clip (how Illustrator writes gradient-filled shapes)
          if (!st.clip?.length) break;
          try {
            const ir = page.objs.has(a[0]) ? page.objs.get(a[0]) : page.commonObjs.get(a[0]);
            const fill = gradPaint(ir, st.ctm, st.clip);
            if (fill) { items.push(newPath(st.clip.map(s => ({ ...s, pts: s.pts.map(q => ({ ...q })) })), fill, NONE, 0, 'PDF gradient')); res.shapes++; }
          } catch { /* not readable: skip */ }
          break;
        }
        case OPS.showText: case OPS.showSpacedText: case OPS.nextLineShowText: case OPS.nextLineSetSpacingShowText: text++; break;
        case OPS.paintImageXObject: case OPS.paintInlineImageXObject: case OPS.paintImageMaskXObject: case OPS.paintImageXObjectRepeat: imgs++; break;
      }
    }
    res.skippedText += text; res.skippedImages += imgs;
    // a costume per PDF page (the first fills the current costume when it's empty)
    const W = Math.round(vp.width), H = Math.round(vp.height);
    let target = store.page;
    const empty = store.page.layers.every(l => !l.items.length);
    if (pn > 1 || !empty) {
      const pg = newPage(N > 1 ? `${name} ${pn}` : name, W, H);
      store.doc.pages.splice(store.pageIdx + 1 + madePages.length, 0, pg);
      target = pg;
    } else { target.w = W; target.h = H; }
    madePages.push(store.doc.pages.indexOf(target));
    const layer = target.layers[target.layers.length - 1];
    if (text || imgs) {
      // what couldn't become shapes: the page as a picture underneath (hidden; show it in Layers)
      const c = document.createElement('canvas'); const k = 2;
      const rv = page.getViewport({ scale: (96 / 72) * k });
      c.width = Math.ceil(rv.width); c.height = Math.ceil(rv.height);
      await page.render({ canvasContext: c.getContext('2d')!, viewport: rv }).promise;
      const aid = uid('A'); store.doc.assets[aid] = c.toDataURL('image/png'); c.width = c.height = 0;
      const im = newImage(aid, W, H); im.name = 'PDF page as picture (text & images)'; im.visible = false;
      layer.items.push(im);
    }
    // PDF writers often paint a shape's fill and its outline as two separate paths: put them back together
    // (one shape, the outline drawn over the fill, whichever order they came in)
    const sig = (it: PathItem) => it.sub.map(sb => (sb.closed ? 'z' : 'o') + sb.pts.map(q => `${q.x.toFixed(2)},${q.y.toFixed(2)}`).join(' ')).join('|');
    for (let i = items.length - 1; i > 0; i--) {
      const A = items[i - 1] as PathItem, B = items[i] as PathItem;
      const aF = A.fill.t !== 'none' && A.stroke.t === 'none', aS = A.fill.t === 'none' && A.stroke.t !== 'none';
      const bF = B.fill.t !== 'none' && B.stroke.t === 'none', bS = B.fill.t === 'none' && B.stroke.t !== 'none';
      if (!((aF && bS) || (aS && bF)) || sig(A) !== sig(B)) continue;
      const F = aF ? A : B, S = aF ? B : A;
      S.fill = F.fill; S.rule = F.rule; S.name = 'PDF shape';
      items.splice(items.indexOf(F), 1);
      if (i > items.length - 1) i = items.length;
    }
    if (items.length) layer.items.push(items.length === 1 ? items[0] : newGroup(items, `${name}${N > 1 ? ' ' + pn : ''}`));
    res.pages++;
    page.cleanup();
  }
  await doc.destroy();
  store.assetsChanged();
  store.commit('Import PDF');
  if (madePages.length) store.setPage(madePages[0]);
  return res;
}
/** Re-exported so callers can type the group items. */
export type { PathItem };
