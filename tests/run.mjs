// TurboPaint regression tests: drives the built app in a real (headless) browser and checks what tools and
// commands actually do to the document.
//
//   npm test                 build, then run every test
//   node tests/run.mjs pdf   run only tests whose name contains "pdf" (uses the existing dist/ build)
//
// Needs Playwright (npm i -D playwright && npx playwright install chromium). Without its browser download,
// an installed Chrome or Edge is used instead.
import { preview } from 'vite';
import { createRequire } from 'node:module';
import path from 'node:path';
import { cases } from './cases.mjs';

const filter = process.argv.slice(2).join(' ').toLowerCase();
// a project install first, then a global one (NODE_PATH)
const pw = await import('playwright').catch(() => import('playwright-core')).catch(() => {
  for (const dir of (process.env.NODE_PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const name of ['playwright', 'playwright-core']) { try { return createRequire(path.join(dir, 'x.js'))(name); } catch { /* next */ } }
  }
  return null;
});
if (!pw) { console.error('Playwright is not installed: npm i -D playwright && npx playwright install chromium'); process.exit(2); }

async function launch() {
  const errors = [];
  for (const opts of [{}, { channel: 'chrome' }, { channel: 'msedge' }, { executablePath: '/opt/pw-browsers/chromium' }]) {
    try { return await pw.chromium.launch({ ...opts, args: ['--no-sandbox'] }); } catch (e) { errors.push(String(e.message).split('\n')[0]); }
  }
  throw new Error('No browser could be started:\n  ' + errors.join('\n  '));
}

const server = await preview({ preview: { port: 0, strictPort: false, open: false }, logLevel: 'silent' });
const url = server.resolvedUrls?.local?.[0] || `http://localhost:${server.httpServer.address().port}/`;
const browser = await launch();
const list = cases.filter(c => !filter || c.name.toLowerCase().includes(filter));
let failed = 0;
const t0 = Date.now();
for (const c of list) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(e.message));
  // synthetic pointer events have no real pointer to capture
  await page.addInitScript(() => { Element.prototype.setPointerCapture = function () {}; Element.prototype.releasePointerCapture = function () {}; });
  const t = Date.now();
  try {
    await page.goto(url);
    await page.evaluate(() => { indexedDB.deleteDatabase('turbopaint'); localStorage.clear(); });
    await page.reload();
    await page.waitForFunction(() => !!window.tpStore && !!document.querySelector('.toolbox .tool'));
    await page.waitForTimeout(300);
    await c.run(page, helpers(page));
    if (pageErrors.length) throw new Error('page error: ' + pageErrors[0]);
    console.log(`  ok    ${c.name}  (${Date.now() - t} ms)`);
  } catch (e) {
    failed++;
    console.log(`  FAIL  ${c.name}\n        ${String(e.message || e).split('\n').join('\n        ')}`);
  }
  await ctx.close();
}
await browser.close();
await server.close();
console.log(`\n${list.length - failed}/${list.length} passed in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
process.exit(failed ? 1 : 0);

function helpers(page) {
  const stagePt = ([x, y]) => [x, y];
  return {
    /** Pointer stroke on the canvas: points in canvas-element pixels; opts.pen, opts.pressure, opts.tiltX/Y, opts.keepDown */
    async stroke(pts, opts = {}) {
      await page.evaluate(([pts, o]) => {
        const st = document.querySelector('.stage'); const r = st.getBoundingClientRect();
        const ev = (type, [x, y]) => st.dispatchEvent(new PointerEvent(type, {
          bubbles: true, clientX: r.left + x, clientY: r.top + y, pointerId: 5, pointerType: o.pen ? 'pen' : 'mouse',
          pressure: o.pressure ?? (o.pen ? 0.7 : 0.5), tiltX: o.tiltX || 0, tiltY: o.tiltY || 0, altKey: !!o.alt, shiftKey: !!o.shift,
          button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerup' ? 0 : 1, isPrimary: true,
        }));
        ev('pointerdown', pts[0]); for (const q of pts.slice(1)) ev('pointermove', q);
        if (!o.keepDown) ev('pointerup', pts[pts.length - 1]);
      }, [pts.map(stagePt), opts]);
      await page.waitForTimeout(opts.wait ?? 120);
    },
    async up(pt) {
      await page.evaluate(([x, y]) => { const st = document.querySelector('.stage'); const r = st.getBoundingClientRect(); st.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.left + x, clientY: r.top + y, pointerId: 5, pointerType: 'mouse', button: 0, buttons: 0, isPrimary: true })); }, pt);
      await page.waitForTimeout(120);
    },
    /** A wavy line of points from a to b */
    line(a, b, n = 30, wave = 0) { return Array.from({ length: n + 1 }, (_, i) => [a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n + Math.sin(i / 3) * wave]); },
    /** Canvas-element pixel for a document point */
    async screen(x, y) { return page.evaluate(([x, y]) => { const p = tpStore.worldToScreen({ x, y }); return [p.x, p.y]; }, [x, y]); },
    items: () => page.evaluate(() => tpStore.page.layers.flatMap(l => l.items).map(i => JSON.parse(JSON.stringify(i)))),
    tool: id => page.evaluate(id => tpStore.setTool(id), id),
    run: id => page.evaluate(id => tpRun(id), id),
    eq(a, b, what) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); },
    ok(v, what) { if (!v) throw new Error(what); },
    near(a, b, tol, what) { if (Math.abs(a - b) > tol) throw new Error(`${what}: expected ≈${b} (±${tol}), got ${a}`); },
  };
}
