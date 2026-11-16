// Variable-width strokes (like Illustrator's Width tool / Inkscape's Power Stroke).
import { SubPath } from './model';
import { subJSON } from './fastjson';
import { paper, toPaper, simplifyTo } from './geom';

export interface WidthPt { t: number; w: number }

export const WIDTH_PROFILES: Record<string, WidthPt[]> = {
  'Uniform': [],
  'Taper both': [{ t: 0, w: 0.05 }, { t: 0.5, w: 1.25 }, { t: 1, w: 0.05 }],
  'Taper end': [{ t: 0, w: 1.15 }, { t: 1, w: 0.05 }],
  'Taper start': [{ t: 0, w: 0.05 }, { t: 1, w: 1.15 }],
  'Bulge': [{ t: 0, w: 0.4 }, { t: 0.5, w: 1.8 }, { t: 1, w: 0.4 }],
  'Pinch': [{ t: 0, w: 1.4 }, { t: 0.5, w: 0.25 }, { t: 1, w: 1.4 }],
  'Ink (brush pen)': [{ t: 0, w: 0.15 }, { t: 0.12, w: 1.1 }, { t: 0.6, w: 0.9 }, { t: 1, w: 0.1 }],
  'Wave': [{ t: 0, w: 0.5 }, { t: 0.2, w: 1.4 }, { t: 0.4, w: 0.5 }, { t: 0.6, w: 1.4 }, { t: 0.8, w: 0.5 }, { t: 1, w: 1.2 }],
};

/** Width multiplier at position t (0..1) with smooth interpolation between points. */
export function widthAt(wp: WidthPt[], t: number): number {
  if (!wp.length) return 1;
  const pts = [...wp].sort((a, b) => a.t - b.t);
  if (t <= pts[0].t) return pts[0].w;
  if (t >= pts[pts.length - 1].t) return pts[pts.length - 1].w;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    if (t >= a.t && t <= b.t) { const k = (t - a.t) / (b.t - a.t || 1); const s = k * k * (3 - 2 * k); return a.w + (b.w - a.w) * s; }
  }
  return 1;
}

const cache = new Map<string, string>();
/** Path data for the filled outline of a variable-width stroke (use fill-rule evenodd). */
export function widthOutlineD(sub: SubPath[], sw: number, wp: WidthPt[], cap: string): string {
  const key = subJSON(sub) + '|' + sw + '|' + JSON.stringify(wp) + '|' + cap;
  const hit = cache.get(key); if (hit !== undefined) return hit;
  let d = '';
  for (const s of sub) {
    if (s.pts.length < 2) continue;
    const path = toPaper([s]) as paper.Path;
    const L = path.length; if (!L) continue;
    const N = Math.max(16, Math.min(500, Math.round(L / 1.5)));
    const left: paper.Point[] = [], right: paper.Point[] = [];
    for (let i = 0; i <= N; i++) {
      const o = Math.min(L, (L * i) / N);
      const pt = path.getPointAt(o), n = path.getNormalAt(o);
      if (!pt || !n) continue;
      const w = (sw * Math.max(0, widthAt(wp, i / N))) / 2;
      left.push(pt.add(n.multiply(w))); right.push(pt.subtract(n.multiply(w)));
    }
    const ring = (ps: paper.Point[], closed: boolean) => {
      const p = new paper.Path({ segments: ps, closed, insert: false } as any);
      simplifyTo(p, 0.15);
      return p.pathData;
    };
    if (s.closed) { d += ring(left, true) + ring(right, true); continue; }
    // open stroke: one outline with optional round caps
    const pts = [...left];
    const tEnd = path.getTangentAt(L) || new paper.Point(1, 0), tStart = path.getTangentAt(0) || new paper.Point(1, 0);
    if (cap === 'round') addArc(pts, left[left.length - 1], right[right.length - 1], tEnd);
    pts.push(...right.reverse());
    if (cap === 'round') addArc(pts, right[right.length - 1], left[0], tStart.multiply(-1));
    d += ring(pts, true);
  }
  if (cache.size > 300) cache.clear();
  cache.set(key, d);
  return d;
}
/** Half-circle from a to b that bulges in direction `out`. */
function addArc(pts: paper.Point[], a: paper.Point, b: paper.Point, out: paper.Point) {
  const c = a.add(b).divide(2), r = a.getDistance(b) / 2;
  if (r < 0.01) return;
  const u = a.subtract(c), o = out.normalize(r);
  for (let k = 1; k < 8; k++) { const th = (Math.PI * k) / 8; pts.push(c.add(u.multiply(Math.cos(th))).add(o.multiply(Math.sin(th)))); }
}
