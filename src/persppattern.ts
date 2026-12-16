/**
 * Patterns in perspective: SVG patterns can only be repeated flat (no projective transform), so a pattern that
 * should recede along a wall or floor is turned into real tiles laid on the perspective grid's plane, each tile's
 * art bent through the camera (perspective.ts), and clipped to the object like a pattern layer.
 */
import { store } from './store';
import { Item, PathItem, GroupItem, PatternPaint, Mat, IDENTITY, newGroup, newPath, solid, NONE, cloneItem, SubPath, Paint } from './model';
import { itemSub, transformSub, mul, inv, paper, fromPaper, Pt } from './geom';
import { builtinBody } from './effects';
import { plane, planeAt, pageToPlane, planeToPage, mapSub, Plane } from './perspective';
import { toast } from './ops';

const MAX_CELLS = 2500;

/** One repeat of a pattern: its art (paths in cell units), the cell size and how rows/columns are offset. */
interface Cell { items: PathItem[]; w: number; h: number; vbW: number; repeat: 'grid' | 'brick' | 'halfdrop'; skipped: number }

/** Flattened paths of a page's art, in page units (groups resolved; text and images are not included). */
function pageArt(pageId: string): { items: PathItem[]; skipped: number } {
  const page = store.doc.pages.find(p => p.id === pageId);
  const items: PathItem[] = []; let skipped = 0;
  if (!page) return { items, skipped };
  const visit = (list: Item[], M: Mat) => {
    for (const it of list) {
      if (!it.visible) continue;
      const W = mul(M, it.m);
      if (it.type === 'group') { visit(it.children, W); continue; }
      if (it.type !== 'path') { skipped++; continue; }
      const c = cloneItem(it) as PathItem;
      c.sub = transformSub(itemSub(it), W); delete c.shape; c.m = [...IDENTITY] as Mat; c.clip = false;
      items.push(c);
    }
  };
  for (const l of page.layers) if (l.visible !== false) visit(l.items, [...IDENTITY] as Mat);
  if (page.bg) items.unshift(newPath([{ closed: true, pts: [[0, 0], [page.w, 0], [page.w, page.h], [0, page.h]].map(([x, y]) => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0 })) }], solid(page.bg), NONE, 0, 'Tile background'));
  return { items, skipped };
}

/** Paths from tile markup (built-in tiles and painted ones); `color` replaces currentColor / uncoloured art. */
function svgArt(body: string, vb: number[], color: string | null): PathItem[] {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb.join(' ')}" width="${vb[2]}" height="${vb[3]}" color="#000">${body.replace(/currentColor/g, '#000000')}</svg>`;
  const out: PathItem[] = [];
  let root: paper.Item | null = null;
  // paper reads its view's size while importing; lend it one as the SVG import does (io.ts)
  const pj = paper.project as any, hadView = pj._view;
  if (!hadView) pj._view = { getSize: () => new paper.Size(vb[2], vb[3]), getViewSize: () => new paper.Size(vb[2], vb[3]) };
  try { root = paper.project.importSVG(svg, { insert: false, expandShapes: true, applyMatrix: true } as any); } catch { return out; }
  finally { if (!hadView) pj._view = hadView; }
  const visit = (it: paper.Item) => {
    if ((it as any).clipMask) return; // the viewport clip paper adds
    if (it.className === 'Path' || it.className === 'CompoundPath') {
      const pi = it as paper.PathItem;
      const sub = fromPaper(pi);
      if (!sub.length) return;
      const hex = (c: paper.Color | null) => (c ? (color || c.toCSS(true)) : null);
      const f = hex(pi.fillColor), s = pi.strokeWidth > 0 ? hex(pi.strokeColor) : null;
      const hasFill = !!f && !(pi.className === 'Path' && !(pi as paper.Path).closed && !!s);
      out.push(newPath(sub, hasFill ? solid(normalize(f!)) : NONE, s ? solid(normalize(s)) : NONE, s ? pi.strokeWidth : 0, 'Tile art'));
      return;
    }
    (it.children || []).forEach(visit);
  };
  if (root) visit(root);
  return out;
}
const normalize = (c: string) => (c.length === 7 ? c + 'ff' : c);

function cellOf(p: PatternPaint): Cell | null {
  const col = normalize((p.c || '#000000ff').slice(0, 9));
  if (p.id.startsWith('custom:')) {
    const cp = (store.doc.patterns || []).find(x => x.id === p.id.slice(7));
    if (!cp) return null;
    if (cp.page) {
      const page = store.doc.pages.find(pg => pg.id === cp.page); if (!page) return null;
      const { items, skipped } = pageArt(page.id);
      const repeat = page.pattern?.repeat || 'grid';
      return { items, w: page.w, h: page.h, vbW: repeat === 'grid' ? page.w : page.w * 2, repeat, skipped };
    }
    const items = svgArt(cp.body, cp.vb, cp.colored ? null : col);
    return { items, w: cp.vb[2], h: cp.vb[3], vbW: cp.vb[2], repeat: 'grid', skipped: 0 };
  }
  const items = svgArt(builtinBody(p.id, 16, p.w), [0, 0, 16, 16], col);
  return { items, w: 16, h: 16, vbW: 16, repeat: 'grid', skipped: 0 };
}

/** Sample points along an outline (anchors and curve midpoints), page units. */
function outlinePts(sub: SubPath[]): Pt[] {
  const out: Pt[] = [];
  for (const s of sub) s.pts.forEach((a, i) => {
    out.push({ x: a.x, y: a.y });
    const b = s.pts[(i + 1) % s.pts.length];
    if (b) for (const t of [0.25, 0.5, 0.75]) {
      const u = 1 - t;
      out.push({
        x: u * u * u * a.x + 3 * u * u * t * (a.x + a.ox) + 3 * u * t * t * (b.x + b.ix) + t * t * t * b.x,
        y: u * u * u * a.y + 3 * u * u * t * (a.y + a.oy) + 3 * u * t * t * (b.y + b.iy) + t * t * t * b.y,
      });
    }
  });
  return out;
}

/**
 * Builds the tiles of pattern `p` lying on plane `pl`, covering the outline `world` (page units). Returns the tile
 * paths in page units, or a reason it can't.
 */
function buildTiles(p: PatternPaint, world: SubPath[], pl: Plane): { items: PathItem[]; skipped: number } | string {
  const cell = cellOf(p); if (!cell) return 'That pattern no longer exists';
  if (!cell.items.length) return 'The pattern has no shapes to lay out (text and images in a pattern tile are not bent)';
  // plane-space box of the object (only the part in front of the horizon)
  const pts = outlinePts(world).map(q => pageToPlane(pl, q)).filter(Boolean) as Pt[];
  if (!pts.length) return 'The object is past the horizon of the grid plane: move it or the grid';
  const k = Math.max(0.5, p.s) / cell.vbW; // cell units → plane units
  const a = ((p.a || 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  // pattern space (cell units, before rotation) ← plane space, to find which cells are needed
  const toPat = (q: Pt) => { const x = q.x - p.x, y = q.y - p.y; return { x: (x * ca + y * sa) / k, y: (-x * sa + y * ca) / k }; };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of pts.map(toPat)) { x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y); }
  const W = cell.w, H = cell.h;
  const i0 = Math.floor(x0 / W) - 1, i1 = Math.ceil(x1 / W) + 1, j0 = Math.floor(y0 / H) - 1, j1 = Math.ceil(y1 / H) + 1;
  if ((i1 - i0) * (j1 - j0) > MAX_CELLS) return `That would take ${((i1 - i0) * (j1 - j0)).toLocaleString()} tiles: make the pattern bigger (its Scale) or the object smaller`;
  const toPage = (x: number, y: number) => { const X = x * k, Y = y * k; return planeToPage(pl, X * ca - Y * sa + p.x, X * sa + Y * ca + p.y); };
  // the object's page box, to skip tiles that can't be seen
  let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
  for (const s of world) for (const q of s.pts) { bx0 = Math.min(bx0, q.x); by0 = Math.min(by0, q.y); bx1 = Math.max(bx1, q.x); by1 = Math.max(by1, q.y); }
  const out: PathItem[] = [];
  // a small bound on each art piece's own box, so pieces off the object are dropped before bending
  const artBox = cell.items.map(it => { let ax0 = Infinity, ay0 = Infinity, ax1 = -Infinity, ay1 = -Infinity; for (const s of it.sub) for (const q of s.pts) { ax0 = Math.min(ax0, q.x, q.x + q.ix, q.x + q.ox); ay0 = Math.min(ay0, q.y, q.y + q.iy, q.y + q.oy); ax1 = Math.max(ax1, q.x, q.x + q.ix, q.x + q.ox); ay1 = Math.max(ay1, q.y, q.y + q.iy, q.y + q.oy); } return { ax0, ay0, ax1, ay1 }; });
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
    let ox = i * W, oy = j * H;
    if (cell.repeat === 'brick' && (j & 1)) ox += W / 2;
    if (cell.repeat === 'halfdrop' && (i & 1)) oy += H / 2;
    cell.items.forEach((art, n) => {
      const b = artBox[n];
      // corners of this piece on the page: skip it when it's past the horizon or nowhere near the object
      const cs = [[b.ax0, b.ay0], [b.ax1, b.ay0], [b.ax1, b.ay1], [b.ax0, b.ay1]].map(([x, y]) => toPage(x + ox, y + oy));
      if (cs.some(c => !c)) return;
      const cx0 = Math.min(...cs.map(c => c!.x)), cx1 = Math.max(...cs.map(c => c!.x)), cy0 = Math.min(...cs.map(c => c!.y)), cy1 = Math.max(...cs.map(c => c!.y));
      if (cx1 < bx0 || cx0 > bx1 || cy1 < by0 || cy0 > by1) return;
      const sub = mapSub(art.sub, (x, y) => toPage(x + ox, y + oy));
      if (!sub) return;
      const c = cloneItem(art) as PathItem;
      c.sub = sub;
      // outlines shrink with distance too (measured across the piece's middle)
      if (c.sw > 0) {
        const mx = (b.ax0 + b.ax1) / 2 + ox, my = (b.ay0 + b.ay1) / 2 + oy, A = toPage(mx, my), B = toPage(mx + 1, my);
        if (A && B) c.sw = +(c.sw * Math.hypot(B.x - A.x, B.y - A.y)).toFixed(3);
      }
      out.push(c);
    });
  }
  return { items: out, skipped: cell.skipped };
}

const isPatternPath = (it: Item | undefined): it is PathItem => !!it && it.type === 'path' && it.fill.t === 'pattern';

/**
 * Turns the patterns of the selected objects into tiles in perspective on the grid plane: pattern-filled objects
 * get the bent pattern as a clipped layer on top (the object keeps its shape), and their pattern layers are
 * replaced by bent ones. Returns how many patterns were converted.
 */
export function patternOntoPlane(ids: string[] = store.selection, quiet = false, on: Plane | null = null): number {
  const pl = on || plane();
  if (!pl) { if (!quiet) toast('Choose a grid plane (floor or wall) in the Perspective tool first: the pattern is laid on it'); return 0; }
  const targets: { layer: PathItem; base: PathItem | null }[] = [];
  const seen = new Set<string>();
  const add = (layer: PathItem, base: PathItem | null) => { if (!seen.has(layer.id)) { seen.add(layer.id); targets.push({ layer, base }); } };
  const visit = (it: Item) => {
    if (it.locked) return;
    if (it.type === 'group') { it.children.forEach(visit); return; }
    if (isPatternPath(it)) add(it, null);
    // its pattern layers (clipped pattern-filled items stacked right above it)
    const f = store.find(it.id); if (!f || it.clip) return;
    for (let i = f.index + 1; i < f.parent.length && f.parent[i].clip; i++) { const c = f.parent[i]; if (isPatternPath(c)) add(c, null); }
  };
  ids.forEach(id => { const it = store.get(id); if (it) visit(it); });
  if (!targets.length) { if (!quiet) toast('Select an object with a pattern fill or pattern layers'); return 0; }
  let done = 0, skipped = 0, why = '';
  for (const { layer } of targets) {
    const f = store.find(layer.id); if (!f) continue;
    const Wm = store.worldMatrix(layer.id);
    const world = transformSub(itemSub(layer), Wm);
    const paint = layer.fill as PatternPaint;
    // the pattern's own coordinates are measured on the plane from the object's first point, so it starts there
    // a wall is the one standing on the floor at the object's lowest-left corner (where it meets the floor)
    let tpl = pl;
    if (!on && store.page.persp?.grid && store.page.persp.grid !== 'floor') {
      let x0 = Infinity, y1 = -Infinity; for (const sb of world) for (const q of sb.pts) { x0 = Math.min(x0, q.x); y1 = Math.max(y1, q.y); }
      let best: Pt | null = null, bd = Infinity;
      for (const sb of world) for (const q of sb.pts) { const d = Math.hypot(q.x - x0, q.y - y1); if (d < bd) { bd = d; best = q; } }
      if (best) tpl = planeAt(store.page.persp.grid, best) || pl;
    }
    const r = buildTiles(paint, world, tpl);
    if (typeof r === 'string') { why = r; continue; }
    skipped += r.skipped;
    const Pi = inv(store.parentMatrix(layer.id));
    for (const t of r.items) t.sub = transformSub(t.sub, Pi);
    const g: GroupItem = newGroup(r.items, 'Pattern in perspective');
    g.opacity = (paint.o ?? 1) * (layer.opacity ?? 1);
    g.blend = layer.blend;
    g.clip = true;
    if (layer.clip) {
      // a pattern layer: the bent tiles take its place (clipped to the same object)
      f.parent.splice(f.index, 1, g);
    } else {
      // a pattern-filled object: it keeps its shape (now an invisible fill that still clips) with the bent
      // pattern clipped on top of it
      layer.fill = solid('#ffffff00') as Paint;
      f.parent.splice(f.index + 1, 0, g);
    }
    done++;
  }
  if (done) store.commit('Pattern in perspective');
  if (!quiet) {
    if (!done) toast(why || 'Nothing to convert');
    else toast(`Pattern${done > 1 ? 's' : ''} laid on the ${store.page.persp?.grid === 'floor' ? 'floor' : 'wall'} in perspective${skipped ? ` (${skipped} text/image piece${skipped > 1 ? 's' : ''} in the tile left out)` : ''}`);
  }
  return done;
}
