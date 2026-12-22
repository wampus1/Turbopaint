// The regression tests. Each gets a fresh, empty document; `h` holds the helpers from run.mjs.
// Points passed to h.stroke are canvas-element pixels; h.screen(x, y) converts a document point.

/** Draws a rectangle with the Rectangle tool between two document points. */
async function rect(page, h, a, b) {
  await h.tool('rect');
  await h.stroke([await h.screen(...a), await h.screen((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), await h.screen(...b)]);
}
const count = async page => page.evaluate(() => tpStore.page.layers.reduce((n, l) => n + l.items.length, 0));

export const cases = [
  {
    name: 'app starts with the grouped toolbox',
    async run(page, h) {
      h.eq(await page.locator('.toolbox .tool').count(), 14, 'toolbox slots');
      h.ok(await page.locator('.toolbox .tool.grouped').count() >= 8, 'grouped slots have flyouts');
    },
  },
  {
    name: 'flyout slot follows the shortcut key and opens on hold',
    async run(page, h) {
      await page.keyboard.press('k');
      h.eq(await page.evaluate(() => tpStore.tool), 'knife', 'K picks the knife');
      h.eq(await page.evaluate(() => document.querySelector('.toolbox .tool.on')?.getAttribute('aria-label')), 'Knife', 'eraser slot shows the knife');
      const slot = page.locator('.toolbox .tool[aria-label="Rectangle"]'); const bb = await slot.boundingBox();
      await page.mouse.move(bb.x + 10, bb.y + 10); await page.mouse.down(); await page.waitForTimeout(450); await page.mouse.up();
      h.eq((await page.locator('.fly-item .fly-lbl').allTextContents()), ['Rectangle', 'Ellipse', 'Polygon', 'Star'], 'shape flyout');
      await page.locator('.fly-item', { hasText: 'Star' }).click();
      h.eq(await page.evaluate(() => tpStore.tool), 'star', 'flyout pick');
    },
  },
  {
    name: 'rectangle tool draws and undo removes it',
    async run(page, h) {
      await rect(page, h, [100, 80], [220, 160]);
      const its = await h.items();
      h.eq(its.length, 1, 'one item');
      h.eq(its[0].shape?.k, 'rect', 'a live rectangle');
      h.near(its[0].shape.w, 120, 0.5, 'width'); h.near(its[0].shape.h, 80, 0.5, 'height');
      await h.run('edit.undo');
      h.eq(await count(page), 0, 'undone');
      await h.run('edit.redo');
      h.eq(await count(page), 1, 'redone');
    },
  },
  {
    name: 'a click with a shape tool makes nothing',
    async run(page, h) {
      await h.tool('rect');
      const p = await h.screen(200, 150);
      await h.stroke([p, [p[0] + 1, p[1] + 1]]);
      h.eq(await count(page), 0, 'no tiny shape');
    },
  },
  {
    name: 'brush stroke makes a shape; Esc cancels a stroke in progress',
    async run(page, h) {
      await h.tool('brush');
      await h.stroke(h.line(await h.screen(60, 100), await h.screen(300, 120), 30, 8));
      h.eq(await count(page), 1, 'stroke made');
      await h.stroke(h.line(await h.screen(60, 200), await h.screen(300, 220), 30, 8), { keepDown: true });
      await page.keyboard.press('Escape');
      await h.up(await h.screen(300, 220));
      h.eq(await count(page), 1, 'cancelled stroke left nothing');
    },
  },
  {
    name: 'select: Alt+click without dragging leaves no copy; drag moves',
    async run(page, h) {
      await rect(page, h, [100, 80], [220, 160]);
      await h.tool('select');
      const c = await h.screen(160, 120);
      await h.stroke([c, [c[0] + 1, c[1]]], { alt: true });
      h.eq(await count(page), 1, 'no duplicate from a click');
      await h.stroke(h.line(c, [c[0] + 100, c[1]], 10));
      const it = (await h.items())[0];
      h.near(it.m[4], 100 + 100 / (await page.evaluate(() => tpStore.view.zoom)), 2, 'moved right');
    },
  },
  {
    name: 'pen tilt turns a calligraphy nib',
    async run(page, h) {
      await h.tool('brush');
      await page.evaluate(() => { tpStore.opts.brushTip = 'calligraphy'; tpStore.opts.brushEditable = false; });
      const pts = h.line(await h.screen(60, 120), await h.screen(400, 120), 60, 25);
      const area = () => page.evaluate(() => { const it = tpStore.page.layers.flatMap(l => l.items).at(-1); const ps = it.sub[0].pts; let a = 0; for (let i = 0; i < ps.length; i++) { const p = ps[i], q = ps[(i + 1) % ps.length]; a += p.x * q.y - q.x * p.y; } return Math.abs(a / 2); });
      await h.stroke(pts, { pen: true, tiltX: 0, tiltY: 0 }); const a0 = await area();
      await h.stroke(pts.map(([x, y]) => [x, y + 150]), { pen: true, tiltX: 55, tiltY: 55 }); const a1 = await area();
      h.ok(Math.abs(a0 - a1) / a0 > 0.1, `tilted stroke should differ in shape (areas ${a0.toFixed(0)} vs ${a1.toFixed(0)})`);
    },
  },
  {
    name: 'paint tool paints pixels on a new paint layer, smudge and undo',
    async run(page, h) {
      await page.keyboard.press('Shift+J');
      h.eq(await page.evaluate(() => tpStore.tool), 'paint', 'Shift+J picks Paint');
      await page.evaluate(() => { tpStore.fill = { t: 'solid', c: '#ff0000ff' }; tpStore.opts.pxHard = 1; tpStore.opts.pxOpacity = 1; tpStore.opts.pxSize = 30; });
      await h.stroke(h.line(await h.screen(100, 100), await h.screen(300, 100), 30), { wait: 500 });
      const its = await h.items();
      h.eq(its.length, 1, 'one paint layer'); h.eq(its[0].type, 'image', 'it is a picture'); h.ok(its[0].paint, 'marked as a paint layer');
      const px = (x, y) => page.evaluate(async ([x, y]) => {
        const it = tpStore.page.layers.flatMap(l => l.items)[0]; const im = new Image(); im.src = tpStore.doc.assets[it.asset]; await im.decode();
        const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0);
        return [...g.getImageData(Math.round(x * im.width / it.w), Math.round(y * im.height / it.h), 1, 1).data];
      }, [x, y]);
      const mid = await px(200, 100);
      h.ok(mid[0] > 200 && mid[3] > 200 && mid[2] < 60, 'red paint at the stroke: ' + mid);
      h.eq((await px(200, 250))[3], 0, 'transparent away from it');
      await page.evaluate(() => { tpStore.opts.pxMode = 'erase'; });
      await h.stroke(h.line(await h.screen(200, 60), await h.screen(200, 140), 20), { wait: 500 });
      h.ok((await px(200, 100))[3] < 40, 'erased');
      await h.run('edit.undo'); await page.waitForTimeout(200);
      h.ok((await px(200, 100))[3] > 200, 'undo brings the paint back');
    },
  },
  {
    name: 'PDF export is vector and imports back as shapes',
    async run(page, h) {
      await rect(page, h, [40, 40], [200, 160]);
      await h.tool('brush');
      await h.stroke(h.line(await h.screen(60, 250), await h.screen(400, 260), 30, 10));
      const out = await page.evaluate(async () => {
        const r = await tpPdf.export({ pages: 'current', dpi: 150, transparent: false });
        const buf = await r.blob.arrayBuffer();
        const head = new TextDecoder().decode(new Uint8Array(buf.slice(0, 5)));
        tpStore.page.layers.forEach(l => (l.items = [])); tpStore.commit('clear');
        const im = await tpPdf.import(buf, 'roundtrip');
        return { head, report: r.report, im, n: tpStore.page.layers.flatMap(l => l.items).length };
      });
      h.eq(out.head, '%PDF-', 'a PDF file');
      h.eq(out.report.raster, 0, 'no effect areas turned into pictures');
      h.ok(out.im.shapes >= 2, 'shapes read back: ' + JSON.stringify(out.im));
    },
  },
  {
    name: 'saving and reopening keeps the drawing',
    async run(page, h) {
      await rect(page, h, [40, 40], [200, 160]);
      const before = await h.items();
      const text = await page.evaluate(() => JSON.stringify(tpStore.doc));
      await page.evaluate(() => { tpStore.page.layers.forEach(l => (l.items = [])); tpStore.commit('clear'); });
      h.eq(await count(page), 0, 'cleared');
      await page.evaluate(t => { tpStore.doc = JSON.parse(t); tpStore.setPage(0); tpStore.commit('restore'); }, text);
      h.eq((await h.items()).map(i => [i.m, i.shape]), before.map(i => [i.m, i.shape]), 'same geometry');
    },
  },
  {
    name: 'rich text: Ctrl+B and a colour on a selected word, kept through re-editing',
    async run(page, h) {
      await h.tool('text');
      const at = await h.screen(80, 100);
      await page.mouse.click((await page.locator('.stage').boundingBox()).x + at[0], (await page.locator('.stage').boundingBox()).y + at[1]);
      await page.waitForTimeout(250);
      await page.keyboard.type('Hello brave world');
      await page.evaluate(() => { const ed = document.getElementById('text-editor'); const r = document.createRange(); r.setStart(ed.firstChild, 6); r.setEnd(ed.firstChild, 11); getSelection().removeAllRanges(); getSelection().addRange(r); });
      await page.keyboard.press('Control+b');
      h.eq(await page.locator('.text-bar.on').count(), 1, 'formatting bar shown');
      await page.evaluate(() => { tpStore.recentColors.unshift('#e02020ff'); });
      // the bar's swatches are drawn when editing starts: use the colour command path directly
      await page.evaluate(() => document.execCommand('foreColor', false, 'rgb(224,32,32)'));
      await page.keyboard.press('Escape'); await page.waitForTimeout(200);
      let it = (await h.items())[0];
      h.eq(it.text, 'Hello brave world', 'text');
      h.eq(it.runs?.length, 1, 'one styled stretch: ' + JSON.stringify(it.runs));
      h.eq([it.runs[0].s, it.runs[0].e, it.runs[0].w, it.runs[0].c], [6, 11, 700, '#e02020ff'], 'bold red "brave"');
      const n0 = await page.evaluate(() => tpStore.historyLabels.undo.length);
      await page.evaluate(id => tpEditText(id), it.id); await page.waitForTimeout(200);
      await page.keyboard.press('Escape'); await page.waitForTimeout(200);
      it = (await h.items())[0];
      h.eq(it.runs, [{ s: 6, e: 11, w: 700, c: '#e02020ff' }], 'unchanged after re-editing');
      h.eq(await page.evaluate(() => tpStore.historyLabels.undo.length), n0, 'no history step for an edit that changed nothing');
      const svg = await page.evaluate(() => tpPageSVG({ bg: false }));
      h.ok(/<tspan font-weight="700" fill="#e02020">brave<\/tspan>/.test(svg), 'styled tspan in the drawing');
    },
  },
  {
    name: 'find & replace keeps styles; warp and justify render',
    async run(page, h) {
      await page.evaluate(() => {
        const t = tpModel.newText('E = mc2', { t: 'solid', c: '#000000ff' }, 24); t.runs = [{ s: 0, e: 1, w: 800 }, { s: 6, e: 7, v: 'sup' }]; tpStore.layer.items.push(t);
        const w = tpModel.newText('ARCH', { t: 'solid', c: '#000000ff' }, 24); w.warp = { k: 'arc', bend: 50 }; tpStore.layer.items.push(w);
        const j = tpModel.newText('one two three four five six seven', { t: 'solid', c: '#000000ff' }, 14); j.bw = 90; j.justify = true; tpStore.layer.items.push(j);
        tpStore.commit('x');
      });
      await h.run('edit.findReplace'); await page.waitForTimeout(150);
      await page.locator('.modal input').first().fill('mc'); await page.locator('.modal input').nth(1).fill('MC');
      await page.locator('.modal button', { hasText: 'Replace all' }).click(); await page.keyboard.press('Escape');
      const t = (await h.items())[0];
      h.eq(t.text, 'E = MC2', 'replaced');
      h.eq(t.runs, [{ s: 0, e: 1, w: 800 }, { s: 6, e: 7, v: 'sup' }], 'styles stay on their letters');
      const svg = await page.evaluate(() => tpPageSVG({ bg: false }));
      h.ok(/<textPath href="#tpw-/.test(svg), 'warped text set along its curve');
      h.ok(/word-spacing="/.test(svg), 'justified lines spread their words');
      h.ok(/baseline-shift="super"/.test(svg), 'superscript');
    },
  },
  {
    name: 'outline effect uses the fast blur-based growth',
    async run(page, h) {
      await page.evaluate(() => {
        const pts = [[0, 0], [100, 0], [100, 60], [0, 60]].map(([x, y]) => ({ x, y, ix: 0, iy: 0, ox: 0, oy: 0, k: 'corner' }));
        const it = tpModel.newPath([{ closed: true, pts }], { t: 'solid', c: '#40a060ff' }, { t: 'none' }, 0);
        it.fx = [tpModel.newEffect('outline')]; tpStore.layer.items.push(it); tpStore.commit('x');
      });
      const svg = await page.evaluate(() => tpPageSVG({ bg: false }));
      h.ok(!/feMorphology/.test(svg), 'no feMorphology (its cost grows with zoom)');
      h.ok(/feGaussianBlur/.test(svg), 'grown with blurs');
    },
  },
];
