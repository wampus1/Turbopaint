// Shape union off the main thread. Merging a detailed drawing means uniting hundreds of outlines with
// thousands of curves; paper.js does this well but slowly, and on the main thread it froze the app for
// seconds. Several of these workers unite pairs of shapes in parallel (see boolpool.ts).
import paper from 'paper/dist/paper-core';
import type { Geo } from './boolpool';

paper.setup(new paper.Size(1, 1));

function build(g: Geo): paper.PathItem {
  const paths = g.subs.map(s => {
    const p = new paper.Path({ insert: false } as any);
    const d = s.d, segs: paper.Segment[] = [];
    for (let i = 0; i < d.length; i += 6) segs.push(new paper.Segment(new paper.Point(d[i], d[i + 1]), new paper.Point(d[i + 2], d[i + 3]), new paper.Point(d[i + 4], d[i + 5])));
    p.addSegments(segs); p.closed = s.closed;
    return p;
  });
  const c = new paper.CompoundPath({ children: paths, insert: false } as any);
  c.fillRule = g.rule;
  return c;
}
function dump(item: paper.Item): Geo {
  const subs: Geo['subs'] = [];
  const visit = (it: paper.Item) => {
    if (it instanceof paper.Path) {
      const sg = it.segments; if (!sg.length) return;
      const d = new Float64Array(sg.length * 6);
      sg.forEach((s, i) => { d[i * 6] = s.point.x; d[i * 6 + 1] = s.point.y; d[i * 6 + 2] = s.handleIn.x; d[i * 6 + 3] = s.handleIn.y; d[i * 6 + 4] = s.handleOut.x; d[i * 6 + 5] = s.handleOut.y; });
      subs.push({ closed: it.closed, d });
    } else if (it.children) it.children.forEach(visit);
  };
  visit(item);
  return { rule: ((item as paper.PathItem).fillRule as Geo['rule']) || 'nonzero', subs };
}
self.onmessage = (e: MessageEvent<{ id: number; op: 'unite' | 'intersect'; a: Geo; b: Geo }>) => {
  const { id, op, a, b } = e.data;
  try {
    const r = dump(op === 'intersect' ? build(a).intersect(build(b)) : build(a).unite(build(b)));
    (self as any).postMessage({ id, r }, r.subs.map(s => s.d.buffer));
  } catch (err) {
    (self as any).postMessage({ id, err: String(err) });
  }
};
