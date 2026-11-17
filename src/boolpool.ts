// A small pool of shape-union workers (boolworker.ts). Unions run as a tournament: the two smallest shapes
// ready are united next, on whichever worker is free, so several cores work at once and every union meets
// shapes of similar size. The page stays responsive meanwhile.
import BoolWorker from './boolworker?worker&inline';
import { paper } from './geom';

/** A shape as plain numbers: per subpath, [x, y, inX, inY, outX, outY] for every point. */
export interface Geo { rule: 'nonzero' | 'evenodd'; subs: { closed: boolean; d: Float64Array }[] }

export function toGeo(item: paper.PathItem): Geo {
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
  return { rule: (item.fillRule as Geo['rule']) || 'nonzero', subs };
}
export function fromGeo(g: Geo): paper.PathItem {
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
const size = (g: Geo) => g.subs.reduce((n, s) => n + s.d.length, 0);

let pool: Worker[] | null = null;
const idle: Worker[] = [];
const queue: { op: 'unite' | 'intersect'; a: Geo; b: Geo; res: (g: Geo) => void; rej: (e: Error) => void }[] = [];
function workers() {
  if (!pool) {
    const n = Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 4) - 1));
    pool = Array.from({ length: n }, () => new BoolWorker());
    idle.push(...pool);
  }
  return pool;
}
let nextId = 1;
function drain() {
  while (idle.length && queue.length) {
    const w = idle.pop()!, job = queue.shift()!, id = nextId++;
    // a worker that can't start or crashes: fail the job (the caller then computes it on the page)
    const onErr = () => { w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); clearTimeout(guard); job.rej(new Error('worker error')); };
    const guard = window.setTimeout(onErr, 120000);
    const onMsg = (e: MessageEvent<{ id: number; r?: Geo; err?: string }>) => {
      if (e.data.id !== id) return;
      w.removeEventListener('message', onMsg); w.removeEventListener('error', onErr); clearTimeout(guard);
      idle.push(w);
      if (e.data.err || !e.data.r) job.rej(new Error(e.data.err || 'failed')); else job.res(e.data.r);
      drain();
    };
    w.addEventListener('message', onMsg); w.addEventListener('error', onErr);
    w.postMessage({ id, op: job.op, a: job.a, b: job.b }, [...job.a.subs, ...job.b.subs].map(s => s.d.buffer));
  }
}
/** One boolean operation on a background worker (the shapes' buffers are handed over). */
export function inWorker(op: 'unite' | 'intersect', a: Geo, b: Geo): Promise<Geo> {
  workers();
  return new Promise((res, rej) => { queue.push({ op, a, b, res, rej }); drain(); });
}

/** Union of all shapes, computed in the workers. `progress` gets the fraction done (0–1). */
export function uniteInWorkers(shapes: Geo[], progress?: (f: number) => void): Promise<Geo> {
  return new Promise((resolve, reject) => {
    const ready = shapes.filter(g => g.subs.length);
    if (!ready.length) { resolve({ rule: 'nonzero', subs: [] }); return; }
    const total = ready.length - 1;
    let done = 0, inflight = 0, failed = false;
    const slots = workers().length;
    const pump = () => {
      if (failed) return;
      if (ready.length === 1 && !inflight) { resolve(ready[0]); return; }
      while (inflight < slots && ready.length >= 2) {
        ready.sort((a, b) => size(a) - size(b));
        const a = ready.shift()!, b = ready.shift()!;
        inflight++;
        inWorker('unite', a, b).then(r => { inflight--; ready.push(r); done++; progress?.(done / total); pump(); }, e => { failed = true; reject(e); });
      }
    };
    pump();
  });
}
export const workersAvailable = () => typeof Worker !== 'undefined';
