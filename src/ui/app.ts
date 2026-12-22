import { LIGHT_PRESETS } from '../lightpresets';
import { h, iconBtn, menu, MenuItem, numInput, slider, select, segmented, checkbox, popover, closePopover, menuPins } from './dom';
import { fastJSON } from '../fastjson';
import { store } from '../store';
import { I } from './icons';
import { tools, toolOrder } from '../tools/tool';
import { stage, fit, zoomAt, zoomTo, posListeners, overlayExtras, hitTest, isPressed, cursorUpdate, requestOverlay, renderDoc, stageRect, stageLocal, viewRotation, wheelHooks, rightClaimed, lastPointerScreen } from '../canvas';
import { isRecording, actionsList, commands, run, shortcutFor, keysFor, keyLabel, eventKey, cmdMap, rebuildKeyIndex, applyPaintsToSelection, registerToolCommands, KEYMAP_PRESETS, applyKeymapPreset } from '../commands';
import { paintCss, paintPicker } from './colorpicker';
import { toast } from '../ops';
import { normHex } from '../color';
import { snapTargets } from '../snap';
import { customFx } from '../effects';
import { openToolWheel, openProjectWheel, SIDE_KEYS, wheelOpen } from './wheel';
import { paintButton, propsEl, layersEl, historyEl, renderProps, renderLayers, renderHistory } from './panels';
import { modal, promptDialog } from './dialogs';
import { pageToSVG } from '../render';
import { patternRasterVersion } from '../patternraster';
import { tilesSnapshot, tilesActive } from '../tiles';
import { whenIdle } from '../idle';
import { perfOn, activePerf, PERF_FEATURES, perceived, ACTION_LABEL, noteBackgroundWork } from '../perfmodel';
import { gpu } from '../gpu';
import { tileProgress } from '../tiles';
import { vpSel, setVpSel, removeVanishingPoint, perspectivePreset } from '../tools/detail';
import { camera, VP_COLS } from '../perspective';
import { EFFECTS } from '../effects';
import { fontSelect } from './fonts';
import * as ops from '../ops';
import * as io from '../io';
import { finishText } from '../tools/text';
import { symbolPages, insertSymbol, symbolUses } from './symbols';
import { mountRulers } from '../guides';
import { editPattern as editPat, patternReturnPage, backFromPattern, currentPattern, pageToBrush, stopPageBrush, newBrushPage, brushPages, goToPage } from './patterns';
import { BUILTIN_TIPS, tipPreviewSvg, stabOf } from '../tools/brushes';
import { SPINE_PROFILES } from '../tools/spine';
import { viewChecks } from '../commands';
import { viewState } from '../render';
import { setSprayParticle, hasSprayParticle } from '../tools/brushes';
import { setSegments, alignPoints, distributePoints, setNodeType, deleteSelectedNodes } from '../tools/direct';

// Tool palette order mirrors the Scratch / TurboWarp paint editor, followed by the extra tools.
// Even-sized groups so the two-column grid never leaves a lone tool in a row.
const TOOL_ORDER = ['select', 'direct', 'brush', 'pencil', 'eraser', 'fill', 'text', 'line', 'pen', 'eyedropper', 'rect', 'ellipse', 'polygon', 'star', 'shapeBuilder', 'width', 'spine', 'blot', 'shade', 'lassoFill', 'colorSpot', 'spray', 'paint', 'patternBrush', 'gradient', 'blend', 'smooth', 'knife', 'perspective', 'zoom'];
const TOOL_SEP_BEFORE = new Set(['rect', 'shade']);
/**
 * The default toolbox groups related tools into flyout slots (Scratch's order first): 14 buttons instead of 29,
 * so every button keeps a comfortable size. The slot shows the group's last used tool; hold it, right-click it
 * or click it again while it's active to pick another. Shortcut keys reach every tool directly.
 */
const FLY_GROUPS: string[][] = [
  ['select'], ['direct', 'smooth', 'width'],
  ['brush', 'patternBrush', 'blot', 'paint'], ['pencil', 'spine'],
  ['eraser', 'knife'], ['fill', 'gradient'],
  ['text'], ['line', 'pen'],
  ['rect', 'ellipse', 'polygon', 'star'], ['eyedropper'],
  ['shade', 'colorSpot', 'lassoFill', 'spray'], ['shapeBuilder', 'blend'],
  ['perspective'], ['zoom'],
];
const FLY_SEP_BEFORE = new Set([10]);
const useFlyouts = () => !(store.prefs as any).toolbox && (store.prefs as any).flyouts !== false;
/** The toolbox as the user arranged it (Preferences → Customize toolbox), else the built-in order. */
function toolboxOrder(): string[] {
  const tb = (store.prefs as any).toolbox as { order: string[]; hidden: string[] } | undefined;
  if (!tb) return TOOL_ORDER;
  const known = tb.order.filter(id => tools[id]);
  // tools added in a later version show up at their usual place
  for (const id of TOOL_ORDER) if (!known.includes(id) && !tb.hidden.includes(id)) known.splice(Math.min(known.length, TOOL_ORDER.indexOf(id)), 0, id);
  return known.filter(id => !tb.hidden.includes(id));
}
/** Every tool, in toolbox order, then the ones not shown (menu tools like Measure can be added). */
function toolboxDialog(onChange: () => void) {
  const P = store.prefs as any;
  const all = [...new Set([...toolboxOrder(), ...TOOL_ORDER, ...toolOrder])].filter(id => tools[id] && tools[id].label);
  const shown = new Set(toolboxOrder());
  let order = all;
  const save = () => { P.toolbox = { order: order.filter(id => shown.has(id)), hidden: order.filter(id => !shown.has(id)) }; store.savePrefs(); onChange(); render(); };
  const list = h('div', { class: 'tb-list' });
  const render = () => {
    list.replaceChildren(...order.map((id, i) => h('div', { class: 'tb-row' + (shown.has(id) ? '' : ' off') },
      h('span', { class: 'tb-ic', html: tools[id].icon }),
      checkbox(shown.has(id), tools[id].label + (TOOL_ORDER.includes(id) ? '' : ' (menu tool)'), v => { if (v) shown.add(id); else shown.delete(id); save(); }),
      h('span', { class: 'grow' }),
      h('button', { class: 'mini-btn', disabled: i === 0 ? true : undefined, onclick: () => { [order[i - 1], order[i]] = [order[i], order[i - 1]]; order = [...order]; save(); } }, '↑'),
      h('button', { class: 'mini-btn', disabled: i === order.length - 1 ? true : undefined, onclick: () => { [order[i + 1], order[i]] = [order[i], order[i + 1]]; order = [...order]; save(); } }, '↓'))));
  };
  render();
  modal('Customize toolbox', h('div', null, h('p', { class: 'para dim' }, 'Tick the tools you want in the toolbox and order them. Menu tools (Measure, Stamp, Puppet warp, Rotation centre, Hand…) can be added too. Hidden tools still work from their shortcuts, menus and the quick wheels.'), list,
    h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => { delete P.toolbox; store.savePrefs(); onChange(); order = [...new Set([...TOOL_ORDER, ...toolOrder])].filter(id => tools[id] && tools[id].label); shown.clear(); TOOL_ORDER.forEach(x => shown.add(x)); render(); } }, 'Reset'))), [{ label: 'Done', primary: true }]);
}
/** Menu commands that belong with a tool: shown as buttons in its bar. */
const TOOL_ACTIONS: Record<string, string[]> = {
  spine: ['path.body', 'path.bodyMerge', 'path.bodyScales'],
  shade: ['shade.auto', 'shade.gradient', 'shade.cast', 'shade.darker', 'shade.lighter'],
  brush: ['path.smooth', 'path.simplify'], pencil: ['path.smooth', 'path.simplify'], smooth: ['path.smooth', 'path.simplify'],
  pen: ['path.convert', 'path.compound', 'path.break'], direct: ['path.convert', 'path.compound', 'path.break', 'path.simplify'],
  knife: ['path.divide', 'path.break'], eraser: ['path.divide', 'path.break'],
  shapeBuilder: ['path.unite', 'path.subtract', 'path.divide'],
  gradient: ['obj.spanGradient', 'shade.gradient'], width: ['path.outline'], blend: ['shade.blend', 'obj.blendPath'],
  blot: ['shade.darker', 'shade.lighter'], spray: ['shade.darker', 'shade.lighter'],
};
const TOOL_ACTION_NAMES: Record<string, string> = { 'path.body': 'Make body', 'path.bodyMerge': 'Merge bodies', 'path.bodyScales': 'Scales…', 'shade.auto': 'Auto shade…', 'shade.darker': 'Darker', 'shade.lighter': 'Lighter', 'path.convert': 'To path', 'path.compound': 'Compound', 'path.break': 'Break apart', 'path.divide': 'Divide', 'path.unite': 'Union', 'path.subtract': 'Subtract', 'obj.spanGradient': 'Span gradient', 'path.outline': 'Outline stroke', 'shade.blend': 'Blend shapes…', 'obj.blendPath': 'Blend along path', 'shade.cast': 'Cast shadow…', 'shade.gradient': 'Gradient shade' };
/** The settings a tool preset remembers, per tool (colours and outline width are always included). */
const PRESET_KEYS: Record<string, string[]> = {
  brush: ['brushSize', 'brushSmoothing', 'brushTaper', 'brushSoft', 'brushPressure', 'brushTip', 'brushNib', 'nibAngle', 'nibThin', 'brushMerge', 'brushInside', 'brushBehind', 'paintInside', 'stabilizers', 'pressureCurve', 'pressureGamma', 'pressureMin', 'pressureMax', 'symmetry', 'symmetryN'],
  blot: ['blotSize', 'blotVary', 'blotShade', 'blotOpacity', 'blotSoft', 'blotEdge', 'blotBlend', 'paintInside'],
  pencil: ['pencilWidth', 'pencilSmoothing', 'brushBehind', 'paintInside', 'stabilizers', 'symmetry', 'symmetryN'],
  eraser: ['eraserSize', 'eraserMode', 'eraserWhat', 'stabilizers'],
  shade: ['shadeSize', 'shadeMode', 'shadeAmount', 'shadeAcross', 'shadeUnified'],
  spray: ['spraySize'],
  paint: ['pxSize', 'pxHard', 'pxOpacity', 'pxMode'],
  rect: ['rectRadius'], ellipse: [], polygon: ['polySides', 'polyKind'], star: ['starPoints', 'starInner'],
  line: ['lineArrowStart', 'lineArrowEnd', 'lineDash'], pen: ['penCurve', 'lineDash'],
  text: ['textFont', 'textSize'],
};

export function buildApp(root: HTMLElement) {
  registerToolCommands();
  rebuildKeyIndex();
  const app = h('div', { id: 'app' });
  const applyTheme = () => { document.documentElement.className = `theme-${store.prefs.theme} accent-${store.prefs.accent}`; document.documentElement.style.colorScheme = store.prefs.theme; };
  applyTheme();

  // ---------------- menu bar ----------------
  const menus: Record<string, () => MenuItem[]> = {
    File: () => [c('file.new'), c('file.open'), c('file.save'), c('file.saveAs'), sep(), c('file.import'), c('file.addFont'), sep(), c('file.export'),
      { label: 'Quick export PNG', sub: [c('file.export1k'), c('file.export2k'), c('file.export3k'), c('file.export4k')] }, c('file.exportSvg'), c('file.exportPdf'), c('file.exportPrint'), c('file.copyPng'), sep(), { label: 'Scratch / TurboWarp', sub: [c('file.exportSprite3'), c('file.exportSprite3Png'), c('file.importSprite3'), sep(), c('file.spriteSheet'), c('page.importSheet'), sep(), c('page.tween'), c('page.fromSelection'), c('page.rotationCentre')] }, sep(), c('page.size'), { label: 'Print', sub: [c('page.print'), c('file.exportPrint'), { ...c('view.printGuides'), checked: store.prefs.printGuides !== false }] }, c('doc.resolution'), c('page.new'), c('page.duplicate'), c('page.delete')],
    Edit: () => [c('edit.undo'), c('edit.redo'), sep(), c('edit.cut'), c('edit.copy'), c('edit.paste'), c('edit.pasteInPlace'), c('edit.duplicate'), c('edit.delete'), sep(), c('edit.selectAll'), c('edit.deselect'), c('edit.invert'), c('edit.findReplace'), { label: 'Select same', sub: [c('edit.sameFill', 'Fill'), c('edit.sameStroke', 'Outline'), c('edit.sameColour', 'Colour (fill or outline)'), c('edit.sameLook', 'Whole appearance'), c('edit.sameEffects', 'Effects'), c('edit.sameKind', 'Kind of object'), c('edit.sameOpacity', 'Opacity & blend'), c('edit.sameSize', 'Size'), c('edit.sameName', 'Name')] }, sep(),
      { label: 'Actions', sub: [{ label: isRecording() ? '■ Stop recording' : '● Record action', run: () => run('action.record') }, c('action.manage'), ...(actionsList().length ? [sep()] : []), ...actionsList().map(a => c('action.' + a.id, a.name))] }, sep(), c('fx.copy'), c('fx.paste'), sep(), c('app.prefs'), c('app.wheels')],
    Object: () => [c('obj.group'), c('obj.ungroup'), sep(), { label: 'Arrange', sub: [c('obj.front'), c('obj.forward'), c('obj.backward'), c('obj.back')] },
      { label: 'Align', sub: ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'].map(k => c('align.' + k)).concat([sep(), c('align.distH'), c('align.distV'), c('align.spacing'), c('align.center'), sep(),
        ...([['selection', 'Align to selection'], ['page', 'Align to page'], ['key', 'Align to key object (first selected)']] as const).map(([v, l]) => ({ label: l, checked: ((store.opts as any).alignTo || 'selection') === v, run: () => { (store.opts as any).alignTo = v; store.savePrefs(); } }))]) },
      { label: 'Transform', sub: [c('obj.transformEach'), sep(), c('obj.flipH'), c('obj.flipV'), c('obj.rotCW'), c('obj.rotCCW'), c('obj.bake'), sep(), c('obj.puppet'), c('obj.perspPlane'), c('obj.patternPersp')] },
      sep(), c('obj.repeat'), c('obj.radial'), c('obj.alongPath'), c('obj.blendPath'), c('obj.stamp'), sep(), c('obj.spanGradient'), c('obj.membrane'), { label: 'Generate', sub: [c('gen.ridge'), c('gen.cloud')] }, sep(), c('obj.clip'), c('obj.clipGroup'), sep(), c('obj.lock'), c('obj.unlockAll'), c('obj.hide'), c('obj.showAll'), sep(), c('obj.rasterize'),
      { label: 'Layer', sub: [c('layer.new'), c('layer.newAdjust'), c('layer.duplicate'), c('layer.mergeDown'), c('layer.delete')] },
      sep(), { label: 'Symbols', sub: [c('symbol.make'), c('symbol.edit'), c('symbol.detach'), sep(), ...(symbolPages().length ? symbolPages().map(pg => ({ label: 'Insert “' + pg.name + '”', run: () => insertSymbol(pg.id) })) : [{ label: 'No symbols yet', disabled: true }])] },
      c('obj.twin'), c('obj.unlinkTwin'), c('obj.warp'), c('obj.trace')],
    Path: () => [c('path.unite'), c('path.subtract'), c('path.intersect'), c('path.exclude'), c('path.divide'), sep(), c('path.compound'), c('path.break'), sep(), c('path.outline'), c('path.offset'), c('path.convert'), sep(), c('path.applyMods'), c('path.body'), c('path.bodyMerge'), c('path.bodyScales'), sep(), c('path.simplify'), c('path.smooth'), c('path.flatten'), c('path.roughen'), c('path.zigzag'), sep(), c('path.reverse'), c('path.close'), c('path.corner'), c('path.smoothPts')],
    Shading: () => [c('shade.auto'), c('shade.gradient'), c('shade.cast'), c('shade.blend'), sep(), { label: 'Spray / Stipple tool', key: 'J', run: () => store.setTool('spray') }, { label: 'Blend tool', key: 'W', run: () => store.setTool('blend') }, sep(), c('shade.darker'), c('shade.lighter'), sep(), { label: 'Shade Brush tool', key: 'U', run: () => store.setTool('shade') }, { label: 'Wet Brush tool (watercolour blots)', key: 'Shift+O', run: () => store.setTool('blot') }, { label: 'Paint inside (strokes clip to the object they start on)', checked: !!(store.opts as any).paintInside, run: () => run('paint.inside') }, { label: 'Draw inside selection', checked: store.opts.brushInside, run: () => run('shade.inside') }, sep(),
      ...(['innerShadow', 'bevel', 'dropShadow', 'longShadow', 'innerGlow'] as const).map(t => c('fx.' + t))],
    Library: () => [{ label: 'Patterns', disabled: true }, c('pattern.newPage'), c('pattern.new'), store.page.pattern ? c('pattern.stopPage') : c('pattern.fromPage'), c('pattern.fromSelection'), c('pattern.layer'), { label: 'Pattern Brush tool', key: 'B ×3', run: () => store.setTool('patternBrush') },
      { label: 'Brushes', sub: [c('brush.newPage'), store.page.brush ? c('brush.stopPage') : c('brush.fromPage'), sep(), ...BUILTIN_TIPS.map(t => ({ label: t[0].toUpperCase() + t.slice(1), checked: store.opts.brushTip === t, run: () => { store.opts.brushTip = t; store.opts.brushNib = t === 'calligraphy' ? 'flat' : 'round'; store.savePrefs(); store.setTool('brush'); store.emit('opts'); } })),
        ...brushPages().map(pg => ({ label: pg.name, checked: store.opts.brushTip === 'brush:' + pg.id, run: () => { pageToBrush(pg.id, true); store.setTool('brush'); } }))] },
      { label: 'Symbols', sub: [c('symbol.make'), c('symbol.edit'), c('symbol.detach'), sep(), ...(symbolPages().length ? symbolPages().map(pg => ({ label: 'Insert “' + pg.name + '”', run: () => insertSymbol(pg.id) })) : [{ label: 'No symbols yet', disabled: true }])] }, sep(),
      { label: 'Edit pattern', sub: (store.doc.patterns || []).length ? (store.doc.patterns || []).map(p => ({ label: (p.page && store.doc.pages.find(pg => pg.id === p.page)?.name) || p.name, run: () => editPat(p.id) })) : [{ label: 'No custom patterns yet', disabled: true }] },
      ...(patternReturnPage() ? [sep(), { label: `Back to “${patternReturnPage()!.name}”`, run: () => backFromPattern() }] : [])],
    Effects: () => [...['Shading', 'Light', 'Texture', 'Stylize', 'Color', 'Blur & Distort'].map(g => ({ label: g, sub: EFFECTS.filter(e => e.group === g).map(e => c('fx.' + e.type, e.label)) })), { label: 'Light presets', sub: LIGHT_PRESETS.map(pr => c('fx.preset.' + pr.id, pr.name)) }, c('light.add'),
      { label: 'Custom (effect costumes)', sub: [...customFx.list().map(x => ({ label: x.name, disabled: !store.selection.length, run: () => { store.selected().forEach(i => i.fx.push(customFx.make(x.id))); store.commit('Add ' + x.name); } })), ...(customFx.list().length ? [sep()] : []), c('fx.newCostume')] },
      sep(), c('fx.clear'), c('fx.copy'), c('fx.paste'), c('fx.stackToCostume')],
    View: () => [c('view.zoomIn'), c('view.zoomOut'), c('view.fit'), c('view.actual'), c('view.selection'), sep(),
      { ...c('view.grid'), checked: store.prefs.showGrid }, { ...c('view.snapGrid'), checked: store.prefs.snapGrid }, { ...c('view.snapObj'), checked: store.prefs.snapObjects }, { ...c('view.snapPixel'), checked: store.prefs.snapPixel },
      { label: 'Snap to', sub: [...([['edges', 'Object edges'], ['centres', 'Object centres'], ['page', 'Page edges & centre'], ['guides', 'Guides']] as const).map(([k, l]) => ({ label: l, checked: (snapTargets() as any)[k], run: () => { const P = store.prefs as any; P.snapTo = { ...snapTargets(), [k]: !(snapTargets() as any)[k] }; store.savePrefs(); } })),
        sep(), ...[3, 6, 10, 16].map(d => ({ label: `Snap within ${d} px`, checked: ((store.prefs as any).snapDist ?? 6) === d, run: () => { (store.prefs as any).snapDist = d; store.savePrefs(); } }))] }, sep(),
      { ...c('view.outline'), checked: store.prefs.outlineView }, { ...c('view.grey'), checked: viewChecks.grey }, { ...c('view.silhouette'), checked: viewState.sil }, ...(viewState.solo ? [c('view.soloOff')] : []), { ...c('view.dim'), checked: store.prefs.dimOutside }, { ...c('view.panels'), checked: !store.prefs.dockCollapsed }, { ...c('pref.returnToSelect'), checked: store.prefs.returnToSelect }, { ...c('view.rulers'), checked: store.prefs.rulers }, { ...c('view.printGuides'), checked: store.prefs.printGuides !== false }, { ...c('view.lightHandles'), checked: (store.prefs as any).lightHandles !== false }, { ...c('anim.onion'), checked: store.prefs.onion }, c('anim.play'), { label: 'Lock guides', checked: store.prefs.guidesLocked, run: () => { store.prefs.guidesLocked = !store.prefs.guidesLocked; store.savePrefs(); } }, c('view.clearGuides'), c('view.measure'), sep(), { label: 'Turn view', sub: [c('view.rotLeft'), c('view.rotRight'), c('view.rotReset'), { label: 'Shift+Space+drag turns freely', disabled: true }] }, { ...c('view.flip'), checked: viewRotation().flip }, { label: 'Navigator when zoomed in', checked: store.prefs.navigator, run: () => { store.prefs.navigator = !store.prefs.navigator; store.savePrefs(); store.emit('prefs'); } }, { label: 'Pixel grid at high zoom', checked: store.prefs.pixelGrid, run: () => { store.prefs.pixelGrid = !store.prefs.pixelGrid; store.savePrefs(); requestOverlay(); } }, sep(),
      { label: 'Theme', sub: [{ label: 'Dark', checked: store.prefs.theme === 'dark', run: () => setTheme('dark') }, { label: 'Light', checked: store.prefs.theme === 'light', run: () => setTheme('light') }] },
      { label: 'Accent', sub: (['red', 'purple', 'blue', 'green'] as const).map(a => ({ label: a[0].toUpperCase() + a.slice(1), checked: store.prefs.accent === a, run: () => { store.prefs.accent = a; store.savePrefs(); applyTheme(); } })) }],
    Help: () => [c('help.shortcuts'), c('help.palette'), sep(), { label: 'About TurboPaint', run: about }],
  };
  function c(id: string, label?: string): MenuItem {
    const cmd = cmdMap.get(id)!;
    return { label: label || cmd.label, key: shortcutFor(id), run: () => run(id), disabled: cmd.when ? !cmd.when() : false, cmd: id };
  }
  const sep = (): MenuItem => ({ sep: true });
  const setTheme = (t: 'dark' | 'light') => { store.prefs.theme = t; store.savePrefs(); applyTheme(); };
  store.on(w => { if (w === 'theme') applyTheme(); });

  const menuBtns = Object.keys(menus).map(name => {
    const b = h('button', { class: 'mb-item' }, name);
    b.addEventListener('click', () => menu(b, menus[name]()));
    b.addEventListener('pointerenter', () => { if (document.querySelector('.menu-pop') && !b.classList.contains('open')) { closePopover(); menu(b, menus[name]()); } });
    return b;
  });
  const title = h('input', { class: 'mb-title', value: store.doc.name, spellcheck: 'false', 'aria-label': 'Drawing title', onkeydown: (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }, onchange: (e: Event) => { store.doc.name = (e.target as HTMLInputElement).value || 'Untitled'; store.commit('Rename drawing'); } }) as HTMLInputElement;
  store.on(w => { if (w === 'doc' && document.activeElement !== title) title.value = store.doc.name; });
  const menubar = h('header', { class: 'menubar' },
    h('div', { class: 'mb-logo', html: I.logo + '<span>TurboPaint</span>' }),
    h('div', { class: 'mb-menus' }, menuBtns),
    h('div', { class: 'mb-sep' }),
    title,
    h('div', { class: 'mb-grow' }),
    h('button', { class: 'mb-search', onclick: () => palette(), html: I.search + `<span>Search commands</span><kbd>${shortcutFor('help.palette')}</kbd>` }),
    h('button', { class: 'mb-icon', 'data-tip': 'Keyboard shortcuts', 'data-key': '?', html: I.keyboard, onclick: () => shortcutsDialog() }),
    h('button', { class: 'mb-icon', 'data-tip': 'Toggle theme', html: I.moon, onclick: () => setTheme(store.prefs.theme === 'dark' ? 'light' : 'dark') }),
    h('button', { class: 'mb-export', onclick: () => run('file.export'), html: I.download + '<span>Export</span>' }));

  // ---------------- editor top rows ----------------
  const labelled = (icon: string, label: string, cmd: string) => {
    const b = h('button', { class: 'lbtn', 'data-tip': cmdMap.get(cmd)!.label, 'data-key': shortcutFor(cmd), html: icon + `<span>${label}</span>`, onclick: () => run(cmd) });
    (b as any).cmd = cmd; return b;
  };
  const row1Btns = [
    labelled(I.group, 'Group', 'obj.group'), labelled(I.ungroup, 'Ungroup', 'obj.ungroup'),
    null,
    labelled(I.forward, 'Forward', 'obj.forward'), labelled(I.backward, 'Backward', 'obj.backward'), labelled(I.front, 'Front', 'obj.front'), labelled(I.back, 'Back', 'obj.back'),
    null,
    labelled(I.unite, 'Union', 'path.unite'), labelled(I.subtract, 'Subtract', 'path.subtract'), labelled(I.intersect, 'Intersect', 'path.intersect'), labelled(I.exclude, 'Exclude', 'path.exclude'), labelled(I.divide, 'Divide', 'path.divide'),
  ];
  const undoBtn = h('button', { class: 'round-btn left', 'data-tip': 'Undo', 'data-key': shortcutFor('edit.undo'), html: I.undo, onclick: () => store.undo() });
  const redoBtn = h('button', { class: 'round-btn right', 'data-tip': 'Redo', 'data-key': shortcutFor('edit.redo'), html: I.redo, onclick: () => store.redo() });
  const pageName = h('input', { class: 'costume-name', spellcheck: 'false', 'aria-label': 'Page name', onkeydown: (e: KeyboardEvent) => { e.stopPropagation(); if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }, onchange: (e: Event) => { store.page.name = (e.target as HTMLInputElement).value || store.page.name; store.commit('Rename page'); store.emit('pages'); } }) as HTMLInputElement;
  // commands pinned from the menus (the pin on each menu item): one click away in the top row
  const pinBox = h('div', { class: 'pin-box' });
  const pins = (): string[] => ((store.prefs as any).pins ||= []);
  const shortName = (id: string) => (cmdMap.get(id)?.label || id).replace(/\s*\(.*\)\s*/g, ' ').replace(/…$/, '').trim();
  const renderPins = () => {
    pinBox.replaceChildren(...(pins().length ? [h('div', { class: 'edivider' })] : []), ...pins().filter(id => cmdMap.has(id)).map(id => {
      const b = h('button', { class: 'pin-btn', 'data-tip': cmdMap.get(id)!.label + ' · right-click to unpin', 'data-key': shortcutFor(id), onclick: () => run(id),
        oncontextmenu: (e: MouseEvent) => { e.preventDefault(); menuPins.toggle!(id); } }, shortName(id));
      return b;
    }));
  };
  menuPins.has = id => pins().includes(id);
  menuPins.toggle = id => { const P = pins(), i = P.indexOf(id); if (i >= 0) P.splice(i, 1); else P.push(id); store.savePrefs(); renderPins(); };
  renderPins();
  const row1 = h('div', { class: 'erow erow1' },
    h('div', { class: 'egroup' }, h('span', { class: 'elabel' }, 'Page'), pageName),
    h('div', { class: 'egroup undo-group' }, undoBtn, redoBtn),
    ...row1Btns.map(b => b || h('div', { class: 'edivider' })),
    pinBox,
    h('div', { class: 'grow' }),
    h('button', { class: 'lbtn', html: I.more + '<span>More</span>', onclick: (e: MouseEvent) => menu(e.currentTarget as HTMLElement, [...(pins().length ? [...pins().filter(id => cmdMap.has(id)).map(id => c(id)), sep()] : []), c('obj.flipH'), c('obj.flipV'), c('obj.rotCW'), sep(), c('path.outline'), c('path.offset'), c('path.compound'), c('path.break'), sep(), c('shade.auto'), c('obj.repeat'), c('obj.clip'), c('obj.rasterize')]) }));
  let row1Queued = false;
  const refreshRow1 = () => {
    row1Btns.forEach(b => { if (b) { const cmd = cmdMap.get((b as any).cmd)!; (b as HTMLButtonElement).disabled = !!cmd.when && !cmd.when(); } });
    const { undo, redo } = store.historyLabels;
    undoBtn.toggleAttribute('disabled', !undo.length); redoBtn.toggleAttribute('disabled', !redo.length);
    undoBtn.dataset.tip = undo.length ? `Undo ${undo[undo.length - 1]}` : 'Nothing to undo';
    redoBtn.dataset.tip = redo.length ? `Redo ${redo[redo.length - 1]}` : 'Nothing to redo';
    if (document.activeElement !== pageName) pageName.value = store.page.name;
  };

  // fill / outline swatches (global paint + selection)
  // with a painting tool active, the toolbar colours are the tool's colours: the selected shape (kept
  // selected for "inside shape" painting) isn't recoloured
  const PAINT_TOOLS = new Set(['brush', 'pencil', 'spray', 'paint', 'shade', 'patternBrush', 'colorSpot', 'lassoFill', 'fill']);
  const editsSelection = () => store.selection.length > 0 && !PAINT_TOOLS.has(store.tool);
  const fillBtn = paintButton(() => store.fill, (p, final) => { store.fill = p; if (editsSelection()) { store.selected().forEach(applyFill(p)); final ? store.commit('Fill') : store.liveSel(); } }, 'Fill');
  const strokeBtn = paintButton(() => store.stroke, (p, final) => { store.stroke = p; if (editsSelection()) { store.selected().forEach(applyStroke(p)); final ? store.commit('Outline') : store.liveSel(); } }, 'Outline');
  const swIn = numInput(store.strokeWidth, (v, final) => { store.strokeWidth = v; const s = editsSelection() ? store.selected() : []; if (s.length) { s.forEach(setSw(v)); final ? store.commit('Outline width') : store.liveSel(); } }, { min: 0, max: 400, step: 1, width: '3.2rem' });
  const modeBar = h('div', { class: 'modebar' });
  // recent colours, always one click away: click = Fill, Shift+click or right-click = Outline
  const recentStrip = h('div', { class: 'recent-strip', 'data-tip': 'Recent colours: click for Fill, Shift+click or right-click for Outline' });
  const useColour = (c: string, outline: boolean) => {
    const p = { t: 'solid' as const, c };
    if (outline) { store.stroke = p; if (editsSelection()) { store.selected().forEach(applyStroke(p)); store.commit('Outline'); } }
    else { store.fill = p; if (editsSelection()) { store.selected().forEach(applyFill(p)); store.commit('Fill'); } }
    store.pushRecent(c); store.emit('paint');
  };
  let recentKey = '';
  const renderRecent = () => {
    // recent colours first, topped up with the document's swatches
    const list = [...new Set([...store.recentColors, ...(store.doc.swatches || [])].map(c => c.toLowerCase()))].slice(0, 6);
    const key = list.join();
    if (key === recentKey) return;
    recentKey = key;
    recentStrip.innerHTML = '';
    for (const c of list) recentStrip.append(h('button', { class: 'rc', style: { background: c.length > 7 ? c.slice(0, 7) : c }, 'aria-label': c,
      onclick: (e: MouseEvent) => useColour(c, e.shiftKey), oncontextmenu: (e: MouseEvent) => { e.preventDefault(); useColour(c, true); } }));
    recentStrip.classList.toggle('hidden', !list.length);
  };
  renderRecent();
  store.on(w => { if (w === 'paint' || w === 'doc' || w === 'pages') renderRecent(); });
  const row2 = h('div', { class: 'erow erow2' },
    h('div', { class: 'egroup' }, h('span', { class: 'elabel' }, 'Fill'), fillBtn),
    h('div', { class: 'egroup' }, h('span', { class: 'elabel' }, 'Outline'), strokeBtn, swIn),
    recentStrip,
    h('div', { class: 'edivider' }),
    modeBar);
  const syncPaint = () => {
    const s = store.selected()[0] as any;
    if (s && (s.type === 'path' || s.type === 'text') && !PAINT_TOOLS.has(store.tool)) { store.fill = JSON.parse(JSON.stringify(s.fill)); store.stroke = JSON.parse(JSON.stringify(s.stroke)); store.strokeWidth = s.sw; }
    (fillBtn as any).refresh(); (strokeBtn as any).refresh(); (swIn as any).set(store.strokeWidth);
  };
  store.on(w => { if (w === 'paint') { (fillBtn as any).refresh(); (strokeBtn as any).refresh(); (swIn as any).set(store.strokeWidth); } if (w === 'selection') syncPaint(); });

  // ---------------- toolbox ----------------
  const toolbox = h('div', { class: 'toolbox', role: 'toolbar', 'aria-label': 'Tools' });
  const toolBtns = new Map<string, HTMLElement>();
  // the toolbox can be rearranged, trimmed and extended (Preferences → Customize toolbox, or right-click it)
  const flyLast = (): Record<string, string> => ((store.prefs as any).flyLast ||= {});
  const openFlyout = (slot: HTMLElement, group: string[]) => {
    const list = h('div', { class: 'fly-list', role: 'menu' }, ...group.map(id => {
      const t = tools[id]; const k = shortcutFor('tool.' + id);
      return h('button', { class: 'fly-item' + (id === store.tool ? ' on' : ''), role: 'menuitem', onclick: () => { closePopover(); store.setTool(id); } },
        h('span', { class: 'fly-ic', html: t.icon }), h('span', { class: 'fly-lbl' }, t.label), k ? h('span', { class: 'fly-key' }, k) : null);
    }));
    popover(slot, list, { side: 'right', cls: 'fly-pop' });
  };
  const renderToolbox = () => {
    toolbox.innerHTML = ''; toolBtns.clear();
    toolbox.classList.toggle('flyouts', useFlyouts());
    if (useFlyouts()) {
      FLY_GROUPS.forEach((group, gi) => {
        const g = group.filter(id => tools[id]); if (!g.length) return;
        const shown = g.includes(store.tool) ? store.tool : g.includes(flyLast()[g[0]]) ? flyLast()[g[0]] : g[0];
        const t = tools[shown];
        const more = g.length > 1 ? ' · hold for ' + g.filter(x => x !== shown).map(x => tools[x].label).join(', ') : '';
        const b = h('button', { class: 'tool' + (g.length > 1 ? ' grouped' : ''), 'data-tip': t.label + more, 'data-key': shortcutFor('tool.' + shown), 'data-tip-side': 'right', html: t.icon, 'aria-label': t.label, 'aria-haspopup': g.length > 1 ? 'menu' : undefined });
        let holdT = 0, held = false;
        if (g.length > 1) {
          b.addEventListener('pointerdown', e => { if (e.button !== 0) return; held = false; holdT = window.setTimeout(() => { held = true; openFlyout(b, g); }, 320); });
          b.addEventListener('pointerup', () => clearTimeout(holdT));
          b.addEventListener('pointerleave', () => clearTimeout(holdT));
          b.addEventListener('contextmenu', e => { e.preventDefault(); e.stopPropagation(); openFlyout(b, g); });
        }
        b.addEventListener('click', () => { if (held) return; if (g.length > 1 && g.includes(store.tool)) openFlyout(b, g); else store.setTool(shown); });
        if (FLY_SEP_BEFORE.has(gi)) toolbox.append(h('div', { class: 'tool-sep' }));
        b.classList.toggle('on', g.includes(store.tool));
        g.forEach(id => toolBtns.set(id, b));
        toolbox.append(b);
      });
      requestAnimationFrame(() => fitToolbox());
      return;
    }
    for (const id of toolboxOrder()) {
      const t = tools[id]; if (!t) continue;
      const b = h('button', { class: 'tool', 'data-tip': t.label, 'data-key': shortcutFor('tool.' + id), 'data-tip-side': 'right', html: t.icon, 'aria-label': t.label, onclick: () => store.setTool(id) });
      if (TOOL_SEP_BEFORE.has(id) && !(store.prefs as any).toolbox) toolbox.append(h('div', { class: 'tool-sep' }));
      b.classList.toggle('on', id === store.tool);
      toolBtns.set(id, b); toolbox.append(b);
    }
    requestAnimationFrame(() => fitToolbox());
  };
  // every tool stays on screen: the buttons shrink (down to a compact size) when the window is too short for them all
  const fitToolbox = () => {
    const H = toolbox.clientHeight; if (!H) return;
    const n = toolbox.querySelectorAll('.tool').length, seps = toolbox.querySelectorAll('.tool-sep').length;
    const rows = Math.ceil(n / 2), rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const avail = H - 0.9 * rem - seps * (0.3 * rem + 1 + 0.3 * rem);
    const gap = 0.3 * rem, size = Math.max(1.75 * rem, Math.min(2.75 * rem, (avail - (rows - 1 + seps) * gap) / rows));
    toolbox.style.setProperty('--tb', size.toFixed(1) + 'px');
    toolbox.style.setProperty('--tb-gap', (size < 2.3 * rem ? 0.15 * rem : gap).toFixed(1) + 'px');
  };
  new ResizeObserver(() => fitToolbox()).observe(toolbox);
  renderToolbox();
  (window as any).tpToolboxDialog = () => toolboxDialog(renderToolbox);
  toolbox.addEventListener('contextmenu', e => { e.preventDefault(); menu({ x: e.clientX, y: e.clientY }, [
    { label: 'Group related tools (flyouts)', checked: useFlyouts(), disabled: !!(store.prefs as any).toolbox, run: () => { (store.prefs as any).flyouts = !useFlyouts(); store.savePrefs(); renderToolbox(); } },
    { label: 'Customize toolbox…', run: () => toolboxDialog(renderToolbox) }, { label: 'Reset toolbox', run: () => { delete (store.prefs as any).toolbox; store.savePrefs(); renderToolbox(); } }]); });
  store.on(w => { if (w === 'prefs') { renderToolbox(); document.body.classList.toggle('recording', isRecording()); } });

  // ---------------- canvas area ----------------
  const zoomCtl = h('div', { class: 'zoom-ctl' },
    h('button', { class: 'zbtn', 'data-tip': 'Zoom out', 'data-key': '-', html: I.zoomOut, onclick: () => zoomAt(0.8) }),
    h('button', { class: 'zbtn', 'data-tip': 'Fit page', 'data-key': shortcutFor('view.fit'), html: I.zoomReset, onclick: () => fit() }),
    h('button', { class: 'zbtn', 'data-tip': 'Zoom in', 'data-key': '=', html: I.zoomIn, onclick: () => zoomAt(1.25) }));
  const zoomLbl = h('button', { class: 'zoom-lbl', 'data-tip': 'Click for zoom presets' });
  zoomLbl.addEventListener('click', () => menu(zoomLbl, [25, 50, 100, 200, 400, 800].map(z => ({ label: z + '%', run: () => zoomTo(z / 100) })).concat([{ sep: true } as any, { label: 'Fit page', run: () => fit() }, { label: 'Zoom to selection', run: () => run('view.selection') }])));
  const coords = h('span', { class: 'st-coords' }, '—');
  const hint = h('span', { class: 'st-hint' });
  const toggle = (icon: string, tipText: string, key: keyof typeof store.prefs, cmd: string) => {
    const b = h('button', { class: 'st-toggle', 'data-tip': tipText, 'data-key': shortcutFor(cmd), html: icon, onclick: () => run(cmd) });
    const sync = () => b.classList.toggle('on', !!store.prefs[key]);
    sync(); store.on(w => { if (w === 'prefs' || w === 'doc') sync(); });
    return b;
  };
  // performance mode badge: in Dynamic mode it lights up while visual optimisations are switched on
  const perfBadge = h('button', { class: 'st-perf', onclick: () => run('app.prefs') });
  let perfQueued = false;
  const syncPerf = () => {
    perfQueued = false;
    const mode = store.prefs.perfMode || 'dynamic';
    const act = mode === 'dynamic' ? activePerf() : mode === 'optimized' ? PERF_FEATURES.map(f => f.k) : [];
    const tp = tileProgress();
    const drawing = tp && tp.total && tp.done < tp.total ? ` · drawing ${Math.round(tp.done * 100 / tp.total)}%` : '';
    perfBadge.textContent = (mode === 'dynamic' ? (act.length ? `⚡ Dynamic · ${act.length}` : 'Dynamic') : mode === 'optimized' ? 'Optimized' : 'Full quality') + drawing;
    perfBadge.classList.toggle('on', act.length > 0);
    perfBadge.dataset.tip = (mode === 'dynamic' ? 'Dynamic performance mode' : mode === 'optimized' ? 'Optimized mode' : 'Unoptimized mode') + (act.length ? ': ' + PERF_FEATURES.filter(f => act.includes(f.k)).map(f => f.label).join(', ') : ': everything drawn at full quality') + (mode === 'dynamic' && perceived().length ? ' · Recently: ' + perceived().map(p => `${ACTION_LABEL[p.a]} ${p.fps} fps${p.late ? ` (${p.late}% late frames)` : ''}`).join(', ') : '') + (gpu.software ? ` · Graphics acceleration is off (${gpu.renderer}): drawing on the CPU` : '') + ' · click for Preferences';
  };
  store.on(w => { if ((w === 'view' || w === 'doc' || w === 'prefs' || w === 'selection' || w === 'tiles') && !perfQueued) { perfQueued = true; requestAnimationFrame(syncPerf); } });
  requestAnimationFrame(syncPerf);
  const status = h('div', { class: 'statusbar' }, hint, h('span', { class: 'grow' }), perfBadge, coords,
    toggle(I.magnet, 'Smart guides', 'snapObjects', 'view.snapObj'), toggle(I.grid, 'Show grid', 'showGrid', 'view.grid'),
    h('button', { class: 'st-toggle', 'data-tip': 'Snap to grid', 'data-key': shortcutFor('view.snapGrid'), html: '<span class="st-txt">#</span>', onclick: () => run('view.snapGrid') }),
    toggle(I.outline, 'Outline view', 'outlineView', 'view.outline'),
    zoomLbl);
  const canvasWrap = h('div', { class: 'canvas-wrap' }, stage, zoomCtl);
  mountRulers(canvasWrap);
  // ---------- pattern page bar ----------
  // it sits in the status bar under the canvas (in place of the hint), so it never covers the tile being drawn
  const patBar = h('div', { class: 'pattern-bar' });
  hint.after(patBar);
  const backBtn = (back: ReturnType<typeof patternReturnPage>) => back ? h('button', { class: 'mini-btn add', 'data-tip': 'Back to the costume you were working on', 'data-key': shortcutFor('pattern.back'), onclick: () => backFromPattern() }, `← Back to ${back.name}`) : '';
  const asCostumeBtn = () => h('button', { class: 'mini-btn', 'data-tip': 'Turn this back into a normal costume', onclick: () => run('page.makeCostume') }, 'Make costume');
  let patBarKey = '';
  const renderPatBar = (force = false) => {
    const p = store.page;
    // rebuilt only when something it shows changes (not on every drawing update)
    const key = [p.id, p.w, p.h, JSON.stringify(p.pattern || null), !!p.symbol, !!p.brush, !!p.effect, p.name, store.opts.brushTip, patternReturnPage()?.id, p.symbol ? symbolUses(p.id) : ''].join('|');
    if (!force && key === patBarKey) return;
    patBarKey = key;
    const on = !!p.pattern || !!p.symbol || !!p.brush || !!p.effect;
    patBar.classList.toggle('on', on); hint.style.display = on ? 'none' : '';
    if (p.effect) {
      const back = patternReturnPage();
      const uses = store.doc.pages.reduce((n, pg) => n + pg.layers.reduce((m, l) => m + l.items.filter(i => i.fx.some(f => f.type === 'custom' && f.p.ref === p.id)).length, 0), 0);
      patBar.innerHTML = '';
      patBar.append(h('span', { class: 'pb-title', html: I.fx + '<span>Effect costume</span>' }), h('span', { class: 'mhint' }, `Build it in Properties · draw its Artwork here · used by ${uses} object${uses === 1 ? '' : 's'}`), h('span', { class: 'grow' }), asCostumeBtn(), backBtn(back));
      return;
    }
    if (p.brush && !p.pattern && !p.symbol) {
      const back = patternReturnPage();
      patBar.innerHTML = '';
      const active = store.opts.brushTip === 'brush:' + p.id;
      patBar.append(h('span', { class: 'pb-title', html: I.brush + '<span>Brush tip</span>' }), h('span', { class: 'mhint' }, 'Strokes painted with this tip update as you edit it'), h('span', { class: 'grow' }),
        h('button', { class: 'mini-btn' + (active ? ' on' : ''), onclick: () => { pageToBrush(p.id, true); toast('Brush tip selected'); store.setTool('brush'); } }, active ? 'Selected ✓' : 'Use this tip'),
        asCostumeBtn(), backBtn(back));
      return;
    }
    if (p.symbol && !p.pattern) {
      const back = patternReturnPage();
      patBar.innerHTML = '';
      patBar.append(h('span', { class: 'pb-title', html: I.symbol + '<span>Symbol</span>' }), h('span', { class: 'mhint' }, `${symbolUses(p.id)} instance(s) update as you edit`), h('span', { class: 'grow' }),
        backBtn(back));
      return;
    }
    if (!p.pattern) { patBar.innerHTML = ''; return; }
    const back = patternReturnPage();
    patBar.innerHTML = '';
    patBar.append(
      h('span', { class: 'pb-title', html: I.patterns + '<span>Pattern tile</span>' }),
      segmented(p.pattern.repeat, [{ v: 'grid', l: 'Grid' }, { v: 'brick', l: 'Brick' }, { v: 'halfdrop', l: 'Half-drop' }], v => { p.pattern!.repeat = v; store.commit('Pattern repeat'); }),
      select(String(p.w === p.h ? p.w : 'custom'), [16, 32, 48, 64, 96, 128, 256].map(v => ({ v: String(v), l: `${v} × ${v}` })).concat(p.w === p.h && [16, 32, 48, 64, 96, 128, 256].includes(p.w) ? [] : [{ v: 'custom', l: `${p.w} × ${p.h}` }]), v => { if (v === 'custom') return; p.w = p.h = +v; store.commit('Tile size'); store.emit('fit'); }),
      checkbox(p.pattern.preview !== false, 'Repeats', v => { p.pattern!.preview = v; store.commit(v ? 'Show repeats' : 'Hide repeats'); }),
      h('span', { class: 'grow' }),
      h('button', { class: 'mini-btn', 'data-tip': 'Put this pattern on the selected objects (on the page you came from)', onclick: () => { const pat = (store.doc.patterns || []).find(x => x.page === p.id); if (!pat) return; store.fill = { ...currentPattern(), id: 'custom:' + pat.id, s: Math.max(32, Math.min(p.w, 128)) }; store.emit('paint'); toast('Fill set to this pattern'); } }, 'Use as fill'),
      asCostumeBtn(), backBtn(back));
  };
  store.on(w => { if (w === 'pages' || w === 'prefs' || w === 'opts') renderPatBar(true); else if (w === 'doc') renderPatBar(); });
  // ---------- navigator (mini-map) for working zoomed in on details ----------
  // a bitmap (not a live SVG image): an SVG <img> of the whole drawing re-rasterises every time the box over it moves
  const navImg = h('canvas', { class: 'nav-img' }) as HTMLCanvasElement;
  const navView = h('div', { class: 'nav-view' });
  const nav = h('div', { class: 'navigator', 'data-tip': 'Navigator: drag to move around' }, navImg, navView);
  canvasWrap.append(nav);
  let navUrl = '', navTimer = 0;
  const navScale = () => { const p = store.page; const W = 150; return Math.min(W / p.w, 110 / p.h); };
  let navGen = 0;
  let navStale = true;
  const updateNavImage = () => {
    // built only while the navigator is showing (it shows when the page doesn't fit the view)
    if (!store.prefs.navigator || !nav.classList.contains('on')) { navStale = true; return; }
    navStale = false;
    const svg = pageToSVG(store.doc, store.page, { bg: true, lite: perfOn('litePreviews'), preview: true, decimate: Math.max(store.page.w, store.page.h) / 400 });
    if (navUrl) URL.revokeObjectURL(navUrl);
    navUrl = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
    const img = new Image(), gen = ++navGen, p = store.page, k = navScale(), dpr = window.devicePixelRatio || 1;
    img.onload = () => {
      if (gen !== navGen) return;
      navImg.width = Math.max(1, Math.round(p.w * k * dpr)); navImg.height = Math.max(1, Math.round(p.h * k * dpr));
      const c = navImg.getContext('2d'); if (!c) return;
      c.clearRect(0, 0, navImg.width, navImg.height);
      c.drawImage(img, 0, 0, navImg.width, navImg.height);
    };
    img.src = navUrl;
  };
  const updateNav = () => {
    const r = stageRect(), p = store.page, v = store.view;
    const tl = store.screenToWorld({ x: 0, y: 0 }), br = store.screenToWorld({ x: r.width, y: r.height });
    const visible = tl.x <= 0 && tl.y <= 0 && br.x >= p.w && br.y >= p.h;
    nav.classList.toggle('on', !visible && store.prefs.navigator);
    if (visible || !store.prefs.navigator) return;
    if (navStale) { navStale = false; whenIdle('nav', () => updateNavImage(), 150); }
    const k = navScale();
    nav.style.width = p.w * k + 'px'; nav.style.height = p.h * k + 'px';
    const x0 = Math.max(0, tl.x), y0 = Math.max(0, tl.y), x1 = Math.min(p.w, br.x), y1 = Math.min(p.h, br.y);
    // moved with a transform so the browser only re-composites it
    Object.assign(navView.style, { transform: `translate(${x0 * k}px, ${y0 * k}px)`, width: Math.max(2, (x1 - x0) * k) + 'px', height: Math.max(2, (y1 - y0) * k) + 'px' });
    void v;
  };
  nav.addEventListener('pointerdown', e => {
    e.stopPropagation(); nav.setPointerCapture(e.pointerId);
    const go = (ev: PointerEvent) => {
      const b = nav.getBoundingClientRect(), k = navScale(), r = stageRect();
      const wx = (ev.clientX - b.left) / k, wy = (ev.clientY - b.top) / k;
      store.setView({ x: r.width / 2 - wx * store.view.zoom, y: r.height / 2 - wy * store.view.zoom });
    };
    go(e);
    const up = () => { nav.removeEventListener('pointermove', go); nav.removeEventListener('pointerup', up); };
    nav.addEventListener('pointermove', go); nav.addEventListener('pointerup', up);
  });
  store.on(w => {
    if (w === 'view' || w === 'prefs') updateNav();
    if (w === 'doc' || w === 'pages' || w === 'fit') { updateNav(); whenIdle('nav', () => { updateNavImage(); updateNav(); }, w === 'doc' ? 1200 : 200); }
  });
  updateNavImage();

  // ---------- pixel grid when zoomed far in ----------
  overlayExtras.push(() => {
    const z = store.view.zoom; if (z < 8 || !store.prefs.pixelGrid) return '';
    const r = stageRect();
    const tl = store.screenToWorld({ x: 0, y: 0 }), br = store.screenToWorld({ x: r.width, y: r.height });
    const x0 = Math.floor(tl.x), x1 = Math.ceil(br.x), y0 = Math.floor(tl.y), y1 = Math.ceil(br.y);
    if ((x1 - x0) + (y1 - y0) > 600) return '';
    let d = '';
    for (let x = x0; x <= x1; x++) { const sx = Math.round(x * z + store.view.x) + 0.5; d += `M${sx} 0V${r.height}`; }
    for (let y = y0; y <= y1; y++) { const sy = Math.round(y * z + store.view.y) + 0.5; d += `M0 ${sy}H${r.width}`; }
    return `<path d="${d}" class="ov-pixgrid"/>`;
  });

  // ---------- selection readout ----------
  const selInfo = h('span', { class: 'st-sel' });
  coords.before(selInfo);
  const syncSel = () => {
    const n = store.selection.length;
    if (!n) { selInfo.textContent = ''; return; }
    const b = store.selectionBounds();
    selInfo.textContent = `${n === 1 ? store.selected()[0]?.name || '1 object' : n + ' objects'}${b ? ` · ${Math.round(b.w)} × ${Math.round(b.h)}` : ''}`;
  };
  let selQueued = false;
  store.on(w => { if ((w === 'selection' || w === 'doc') && !selQueued) { selQueued = true; requestAnimationFrame(() => { selQueued = false; syncSel(); }); } });
  requestAnimationFrame(() => syncSel());
  posListeners.push(e => { coords.textContent = `${Math.round(e.x)}, ${Math.round(e.y)}`; });
  const syncZoom = () => { zoomLbl.textContent = Math.round(store.view.zoom * 100) + '%'; };
  store.on(w => { if (w === 'view') syncZoom(); });
  const snapGridBtn = status.querySelectorAll('.st-toggle')[2] as HTMLElement;
  store.on(w => { if (w === 'prefs' || w === 'doc') snapGridBtn.classList.toggle('on', store.prefs.snapGrid); });

  // ---------------- pages (costume list) ----------------
  const pagesList = h('div', { class: 'pages-list' });
  const pages = h('aside', { class: 'pages' }, pagesList,
    h('div', { class: 'pages-tools' },
      (() => { const b = h('button', { class: 'pt-btn', 'data-tip': 'Onion skin: see the neighbouring costumes', 'data-key': shortcutFor('anim.onion'), html: I.onion, onclick: () => run('anim.onion') }); store.on(w => { if (w === 'prefs') b.classList.toggle('on', store.prefs.onion); }); b.classList.toggle('on', store.prefs.onion); return b; })(),
      h('button', { class: 'pt-btn', 'data-tip': 'Play costumes as an animation', 'data-key': shortcutFor('anim.play'), html: I.play, onclick: () => run('anim.play') })),
    (() => {
      const addBtn = h('button', { class: 'add-page', 'data-tip': 'New costume, pattern or brush', html: I.plus });
      addBtn.addEventListener('click', () => menu(addBtn, addMenu()));
      return addBtn;
    })());
  /** Everything that can be added from the pages panel, in one place. */
  const addMenu = (): MenuItem[] => {
    const hasSel = store.selection.length > 0;
    return [
      { label: 'New costume', run: () => run('page.new') },
      { label: 'New pattern tile', run: () => run('pattern.newPage') },
      { label: 'New brush tip', run: () => run('brush.newPage') },
      sep(),
      { label: 'Pattern from selection', run: () => run('pattern.fromSelection'), disabled: !hasSel },
      { label: 'Brush tip from selection', run: () => run('brush.fromSelection'), disabled: !hasSel },
      { label: 'Symbol from selection', run: () => run('symbol.make'), disabled: !hasSel },
    ] as MenuItem[];
  };
  const collapsedSecs = new Set<string>((() => { try { return JSON.parse(localStorage.getItem('tp-page-secs') || '[]'); } catch { return []; } })());
  let pagesTimer = 0;
  const thumbCache = new Map<string, { key: string; url: string }>();
  const renderPages = () => {
    pagesList.innerHTML = '';
    // costumes first, then the library (patterns, brushes, symbols) in their own collapsible sections
    const kind = (p: typeof store.page) => p.pattern ? 'pattern' : p.brush ? 'brush' : p.symbol ? 'symbol' : 'costume';
    const secs: { k: string; title: string; icon: string; add?: () => void; addTip?: string }[] = [
      { k: 'costume', title: 'Costumes', icon: I.layers, add: () => run('page.new'), addTip: 'New costume' },
      { k: 'pattern', title: 'Patterns', icon: I.patterns, add: () => run(store.selection.length ? 'pattern.fromSelection' : 'pattern.newPage'), addTip: 'New pattern tile (from the selection, if any)' },
      { k: 'brush', title: 'Brushes', icon: I.brush, add: () => run(store.selection.length ? 'brush.fromSelection' : 'brush.newPage'), addTip: 'New brush tip (from the selection, if any)' },
      { k: 'symbol', title: 'Symbols', icon: I.symbol, add: store.selection.length ? () => run('symbol.make') : undefined, addTip: 'Symbol from the selection' },
    ];
    const libCount = store.doc.pages.filter(p => kind(p) !== 'costume').length;
    let costumeNo = 0;
    for (const sec of secs) {
      const list = store.doc.pages.map((p, i) => ({ p, i })).filter(x => kind(x.p) === sec.k);
      if (!list.length && sec.k !== 'costume') continue;
      const closed = collapsedSecs.has(sec.k);
      const showHead = libCount > 0;
      if (showHead) {
        const head = h('div', { class: 'page-sec' + (closed ? ' closed' : '') + (list.some(x => x.i === store.pageIdx) ? ' cur' : '') },
          h('span', { class: 'ps-caret', html: I.chevronDown }), h('span', { class: 'ps-ic', html: sec.icon }), h('span', { class: 'ps-title' }, sec.title), h('span', { class: 'ps-n' }, String(list.length)),
          sec.add ? h('button', { class: 'ps-add', 'data-tip': sec.addTip || 'Add', html: I.plus, onclick: (e: MouseEvent) => { e.stopPropagation(); sec.add!(); } }) : null);
        head.addEventListener('click', () => {
          if (closed) collapsedSecs.delete(sec.k); else collapsedSecs.add(sec.k);
          try { localStorage.setItem('tp-page-secs', JSON.stringify([...collapsedSecs])); } catch { /* ignore */ }
          renderPages();
        });
        pagesList.append(head);
      }
      if (closed && !list.some(x => x.i === store.pageIdx)) continue;
      list.forEach(({ p, i }) => addTile(p, i, sec.k === 'costume' ? ++costumeNo : 0));
    }
  };
  const addTile = (p: typeof store.page, i: number, num: number) => {
    {
      const key = p.w + 'x' + p.h + (p.bg || '') + hashish(p) + '|' + patternRasterVersion();
      let cached = thumbCache.get(p.id);
      // out of date: keep showing the old picture and redraw it in idle time, one page per idle slot (a
      // detailed costume takes 50–150 ms to draw; several at once would be a visible hitch)
      if (!cached || cached.key !== key) queueThumb(p, key);
      if (!cached) { cached = { key: '', url: 'data:image/gif;base64,R0lGODlhAQABAAAAACw=' }; }
      const tile = h('div', { class: 'page-tile' + (i === store.pageIdx ? ' sel' : ''), draggable: 'true', onclick: () => { if (i !== store.pageIdx) store.setPage(i); } },
        num ? h('span', { class: 'page-num' }, String(num)) : null,
        h('div', { class: 'page-img' }, h('img', { src: cached.url, alt: '', 'data-thumb': p.id })),
        h('div', { class: 'page-name' }, p.name),
        h('div', { class: 'page-size' }, `${p.w}×${p.h}`),
        p.symbol ? h('span', { class: 'page-pat', 'data-tip': 'Symbol: instances update live', html: I.symbol }) : null,
        p.brush ? h('span', { class: 'page-pat', 'data-tip': 'Brush tip', html: I.brush }) : null,
        p.effect ? h('span', { class: 'page-pat', 'data-tip': 'Effect costume: a custom effect', html: I.fx }) : null,
        p.pattern ? h('span', { class: 'page-pat', 'data-tip': 'Pattern tile: used live wherever this pattern appears', html: I.patterns }) : null,
        store.doc.pages.length > 1 && i === store.pageIdx ? h('button', { class: 'page-del', 'data-tip': 'Delete page', html: I.close, onclick: (e: MouseEvent) => { e.stopPropagation(); run('page.delete'); } }) : null);
      tile.addEventListener('contextmenu', e => { e.preventDefault(); store.setPage(i); menu({ x: e.clientX, y: e.clientY }, [c('page.duplicate'), c('page.size'), sep(), p.pattern ? c('pattern.stopPage') : c('pattern.fromPage'), p.brush ? c('brush.stopPage') : c('brush.fromPage'), c('page.makeCostume'), sep(), c('page.delete')]); });
      tile.addEventListener('dragstart', e => { e.dataTransfer!.setData('text/tp-page', String(i)); });
      tile.addEventListener('dragover', e => { if (e.dataTransfer!.types.includes('text/tp-page')) e.preventDefault(); });
      tile.addEventListener('drop', e => { const from = +e.dataTransfer!.getData('text/tp-page'); if (isNaN(from) || from === i) return; const [pg] = store.doc.pages.splice(from, 1); store.doc.pages.splice(i, 0, pg); store.commit('Reorder pages'); store.setPage(i); });
      pagesList.append(tile);
    }
  };
  const thumbJobs = new Map<string, { p: typeof store.page; key: string; tries?: number }>();
  let thumbRunning = false;
  const queueThumb = (p: typeof store.page, key: string, tries = 0) => {
    thumbJobs.set(p.id, { p, key, tries });
    if (thumbRunning) return;
    thumbRunning = true;
    const next = () => {
      const ric = (window as any).requestIdleCallback;
      const run = () => {
        noteBackgroundWork();
        if (isPressed()) { setTimeout(next, 300); return; }
        const it = thumbJobs.entries().next();
        if (it.done) { thumbRunning = false; return; }
        const [id, job] = it.value; thumbJobs.delete(id);
        if (store.doc.pages.includes(job.p)) {
          const old = thumbCache.get(id);
          if (!old || old.key !== job.key) {
            // the costume being edited, all drawn by the tiles: its thumbnail is just those pixels scaled down
            const d = window.devicePixelRatio || 1, TH = Math.round(52 * d * 1.5), TW = Math.max(1, Math.round(TH * job.p.w / job.p.h));
            const snap = job.p === store.page ? tilesSnapshot(id, TW, TH) : null;
            // tiles still redrawing the edit: wait for them a little (much cheaper than drawing it again)
            if (!snap && job.p === store.page && tilesActive() && job.p.bg && (job.tries || 0) < 12) {
              setTimeout(() => { if (!thumbJobs.has(id)) queueThumb(job.p, job.key, (job.tries || 0) + 1); }, 400);
              next(); return;
            }
            if (snap) { (window as any).tpThumbFromTiles = ((window as any).tpThumbFromTiles || 0) + 1;
              snap.toBlob(b => {
                if (!b) return;
                const prevE = thumbCache.get(id); if (prevE) URL.revokeObjectURL(prevE.url);
                const entry = { key: job.key, url: URL.createObjectURL(b) };
                thumbCache.set(id, entry);
                document.querySelectorAll<HTMLImageElement>(`img[data-thumb="${CSS.escape(id)}"]`).forEach(el => { el.src = entry.url; });
              }, 'image/png');
              next(); return;
            }
            const svg = pageToSVG(store.doc, job.p, { bg: true, lite: perfOn('litePreviews'), preview: true, decimate: Math.max(job.p.w, job.p.h) / 200 });
            if (old) URL.revokeObjectURL(old.url);
            const entry = { key: job.key, url: URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })) };
            thumbCache.set(id, entry);
            bitmapThumb(id, entry, thumbCache);
          }
        }
        next();
      };
      if (ric) ric(run, { timeout: 3000 }); else setTimeout(run, 50);
    };
    next();
  };
  const schedulePages = (delay = 1200) => { if (delay === 0) { clearTimeout(pagesTimer); pagesTimer = window.setTimeout(renderPages, 0); return; } whenIdle('pages', renderPages, delay); };
  store.on(w => { if (w === 'doc') schedulePages(); if (w === 'pages') schedulePages(0); });

  // ---------------- dock ----------------
  let dockTab: 'layers' | 'history' = 'layers';
  const tabBtns = {
    layers: h('button', { class: 'dtab on', html: I.layers + '<span>Layers</span>', onclick: () => setTab('layers') }),
    history: h('button', { class: 'dtab', html: I.undo + '<span>History</span>', onclick: () => setTab('history') }),
  };
  const dockBottomBody = h('div', { class: 'dock-bbody' }, layersEl);
  const setTab = (t: typeof dockTab) => { dockTab = t; Object.entries(tabBtns).forEach(([k, b]) => b.classList.toggle('on', k === t)); dockBottomBody.innerHTML = ''; dockBottomBody.append(t === 'layers' ? layersEl : historyEl); if (t === 'history') renderHistory(); else renderLayers(); };
  const resizer = h('div', { class: 'dock-resizer' });
  const dockBottom = h('div', { class: 'dock-bottom' }, h('div', { class: 'dtabs' }, tabBtns.layers, tabBtns.history), dockBottomBody);
  const dock = h('aside', { class: 'dock' }, h('div', { class: 'dock-top' }, h('div', { class: 'dtabs' }, h('button', { class: 'dtab on static', html: I.sliders + '<span>Properties</span>' })), propsEl), resizer, dockBottom);
  resizer.addEventListener('pointerdown', e => {
    resizer.setPointerCapture(e.pointerId);
    const startY = e.clientY, startH = dockBottom.getBoundingClientRect().height;
    const mv = (ev: PointerEvent) => { dockBottom.style.height = Math.max(120, Math.min(innerHeight - 220, startH - (ev.clientY - startY))) + 'px'; };
    const up = () => { resizer.removeEventListener('pointermove', mv); resizer.removeEventListener('pointerup', up); };
    resizer.addEventListener('pointermove', mv); resizer.addEventListener('pointerup', up);
  });
  const syncDock = () => { app.classList.toggle('dock-collapsed', store.prefs.dockCollapsed); };
  // ---------- resizable side panels ----------
  const sideHandle = (panel: HTMLElement, key: 'dockWidth' | 'pagesWidth', side: 'left' | 'right', min: number, max: number) => {
    const hd = h('div', { class: 'side-resize ' + side, 'data-tip': 'Drag to resize · double-click to reset' });
    panel.append(hd);
    const apply = () => { const w = store.prefs[key]; panel.style.width = w ? w + 'px' : ''; };
    apply();
    hd.addEventListener('dblclick', () => { store.prefs[key] = 0; store.savePrefs(); apply(); requestOverlay(); });
    hd.addEventListener('pointerdown', e => {
      e.preventDefault(); hd.setPointerCapture(e.pointerId); hd.classList.add('drag');
      const x0 = e.clientX, w0 = panel.getBoundingClientRect().width;
      const mv = (ev: PointerEvent) => { const d = ev.clientX - x0; store.prefs[key] = Math.round(Math.max(min, Math.min(max, w0 + (side === 'left' ? -d : d)))); apply(); };
      const up = () => { hd.classList.remove('drag'); hd.removeEventListener('pointermove', mv); hd.removeEventListener('pointerup', up); store.savePrefs(); requestOverlay(); store.emit('view'); };
      hd.addEventListener('pointermove', mv); hd.addEventListener('pointerup', up);
    });
  };
  sideHandle(dock, 'dockWidth', 'left', 220, 560);
  sideHandle(pages, 'pagesWidth', 'right', 70, 220);
  store.on(w => { if (w === 'prefs') { syncDock(); requestAnimationFrame(() => requestOverlay()); } });

  const editor = h('section', { class: 'editor' },
    h('div', { class: 'etop' }, row1, row2),
    h('div', { class: 'ebody' }, toolbox, h('div', { class: 'canvas-col' }, canvasWrap, status)));
  app.append(menubar, h('main', { class: 'workspace' }, pages, editor, dock));
  root.append(app);
  syncDock();

  // ---------------- mode bar ----------------
  const renderModeBar = () => {
    modeBar.innerHTML = '';
    const t = store.tool;
    const o = store.opts;
    const set = <K extends keyof typeof o>(k: K, v: (typeof o)[K]) => { o[k] = v; store.savePrefs(); requestOverlay(); };
    const sizeCtl = (k: 'brushSize' | 'eraserSize' | 'shadeSize' | 'spraySize' | 'pencilWidth', icon: string) => {
      const n = numInput(o[k], v => { set(k, v); s.value = String(v); }, { min: 0.1, max: 500, step: o[k] < 3 ? 0.25 : 1, width: '3.2rem', precision: 2, unit: o.sizeOnScreen ? 'sp' : undefined });
      const s = slider(o[k], 0.5, 150, 0.5, v => { set(k, v); (n as any).set(v); }, 'short');
      return h('div', { class: 'mgroup', 'data-tip': o.sizeOnScreen ? 'Size in screen pixels (stays the same when zooming)' : 'Size  ·  [ and ] to change' }, h('span', { class: 'micon', html: icon }), n, s);
    };
    // a compact button + popover so long option lists never overflow the bar
    const optPop = (label: string, tags: (string | false)[], content: () => HTMLElement[]) => {
      const btn = h('button', { class: 'mini-btn opt-btn' }, label, h('span', { class: 'paint-caret', html: I.chevronDown }));
      btn.addEventListener('click', () => popover(btn, h('div', { class: 'opt-pop' }, ...content()), { cls: 'menu-pop', onClose: () => renderModeBar() }));
      return h('div', { class: 'mgroup' }, btn, ...tags.filter(Boolean).map(t => h('span', { class: 'mtag' }, t as string)));
    };
    const tipLabel = (t: string) => t.startsWith('brush:') ? (store.doc.pages.find(p => p.id === t.slice(6))?.name || 'Costume') : t[0].toUpperCase() + t.slice(1);
    const tipPicker = () => {
      const cur = o.brushTip || 'round';
      const btn = h('button', { class: 'mini-btn opt-btn tip-btn', 'data-tip': 'Brush tip shape' }, h('span', { class: 'tip-prev', html: cur.startsWith('brush:') ? I.patterns : tipPreviewSvg(cur) }), tipLabel(cur), h('span', { class: 'paint-caret', html: I.chevronDown }));
      btn.addEventListener('click', () => {
        const urls: string[] = [];
        const tile = (t: string, inner: HTMLElement | string, name: string) => {
          const b2 = h('button', { class: 'tip-tile' + (t === cur ? ' on' : ''), 'data-tip': name }, typeof inner === 'string' ? h('span', { html: inner }) : inner, h('span', { class: 'tip-name' }, name));
          b2.addEventListener('click', () => { o.brushTip = t; o.brushNib = t === 'calligraphy' ? 'flat' : 'round'; store.savePrefs(); closePopover(); renderModeBar(); requestOverlay(); });
          if (t.startsWith('brush:')) b2.addEventListener('dblclick', () => { closePopover(); goToPage(t.slice(6)); });
          return b2;
        };
        const grid = h('div', { class: 'tip-grid' }, ...BUILTIN_TIPS.map(t => tile(t, tipPreviewSvg(t), t[0].toUpperCase() + t.slice(1))),
          ...brushPages().map(pg => { const u = URL.createObjectURL(new Blob([pageToSVG(store.doc, pg, { bg: false })], { type: 'image/svg+xml' })); urls.push(u); return tile('brush:' + pg.id, h('img', { src: u, alt: '' }), pg.name); }));
        const stamp = cur !== 'round' && cur !== 'calligraphy';
        const sl = (label: string, k: 'tipSpacing' | 'tipScatter' | 'tipSizeJitter' | 'tipAngleJitter' | 'nibAngle' | 'nibThin', min: number, max: number, step: number) =>
          h('div', { class: 'row' }, lbl(label), slider(o[k], min, max, step, v => set(k, v)));
        popover(btn, h('div', { class: 'opt-pop tip-pop' },
          h('div', { class: 'picker-sub' }, 'Tip'), grid,
          cur === 'calligraphy' ? h('div', { class: 'tip-settings' }, sl('Angle', 'nibAngle', 0, 180, 1), sl('Thinnest', 'nibThin', 0.02, 1, 0.01)) : '',
          stamp ? h('div', { class: 'tip-settings' },
            sl('Spacing', 'tipSpacing', 0.05, 3, 0.05), sl('Scatter', 'tipScatter', 0, 2, 0.05), sl('Size jitter', 'tipSizeJitter', 0, 1, 0.05), sl('Angle jitter', 'tipAngleJitter', 0, 180, 1),
            checkbox(o.tipFollow, 'Rotate with the stroke direction', v => set('tipFollow', v)),
            cur.startsWith('brush:') ? checkbox(o.tipTint, 'Tint with the Fill colour', v => set('tipTint', v)) : '') : '',
          h('div', { class: 'pat-btns' },
            h('button', { class: 'mini-btn', 'data-tip': 'Draw a new tip with every tool', onclick: () => { closePopover(); newBrushPage(); } }, '+ Brush page'),
            store.selection.length ? h('button', { class: 'mini-btn', 'data-tip': 'Turn the selected artwork into a tip and paint with it', 'data-key': shortcutFor('brush.fromSelection'), onclick: () => { closePopover(); run('brush.fromSelection'); } }, 'From selection') : '',
            store.page.brush ? '' : h('button', { class: 'mini-btn', 'data-tip': 'Use the costume you are on as a brush tip', onclick: () => { closePopover(); pageToBrush(); } }, 'Use this costume'),
            cur.startsWith('brush:') ? h('button', { class: 'mini-btn', onclick: () => { closePopover(); goToPage(cur.slice(6)); } }, 'Edit tip') : '')), { cls: 'menu-pop', onClose: () => urls.forEach(u => URL.revokeObjectURL(u)) });
      });
      return h('div', { class: 'mgroup' }, btn);
    };
    const precision = () => optPop('Precision', [stabOf(t) > 0 && `Steady ${stabOf(t)}`, o.sizeOnScreen && 'Screen size', (o as any).pressureCurve && (o as any).pressureCurve !== 'normal' && ({ soft: 'Soft', firm: 'Firm', custom: 'Custom' } as any)[(o as any).pressureCurve]], () => {
      const val = h('span', { class: 'mlabel' }, String(stabOf(t)));
      // the stabilizer is remembered for each tool
      const setStab = (v: number) => { const m = ((o as any).stabilizers ||= {}) as Record<string, number>; m[t] = v; store.savePrefs(); val.textContent = String(v); };
      return [
        h('div', { class: 'row' }, lbl('Stabilizer'), slider(stabOf(t), 0, 60, 1, setStab), val),
        h('div', { class: 'hint' }, 'The line trails your cursor on a string, smoothing out shaky hands. Great for clean details. Set for this tool only.'),
        h('div', { class: 'row' }, lbl('Pen pressure'), segmented((o as any).pressureCurve || 'normal', [{ v: 'soft', l: 'Soft' }, { v: 'normal', l: 'Normal' }, { v: 'firm', l: 'Firm' }, { v: 'custom', l: 'Custom' }], v => { (o as any).pressureCurve = v; store.savePrefs(); renderModeBar(); })),
        // a custom response: how hard you need to press (curve), and the thinnest a light touch makes the line
        ...((o as any).pressureCurve === 'custom' ? [
          h('div', { class: 'row' }, lbl('Response'), slider((o as any).pressureGamma ?? 1, 0.25, 3, 0.05, v => { (o as any).pressureGamma = v; store.savePrefs(); }), h('span', { class: 'mlabel' }, 'light ↔ firm')),
          h('div', { class: 'row' }, lbl('Lightest touch'), slider(((o as any).pressureMin ?? 0) * 100, 0, 90, 1, v => { (o as any).pressureMin = v / 100; store.savePrefs(); }), h('span', { class: 'mlabel' }, '% size')),
          h('div', { class: 'row' }, lbl('Full size at'), slider(((o as any).pressureMax ?? 1) * 100, 30, 100, 1, v => { (o as any).pressureMax = v / 100; store.savePrefs(); }), h('span', { class: 'mlabel' }, '% pressure'))] : []),
        checkbox(o.sizeOnScreen, 'Keep brush size constant on screen (zoom in for finer strokes)', v => set('sizeOnScreen', v)),
        checkbox(o.brushSimulate, 'Simulate pen pressure from mouse speed', v => set('brushSimulate', v)),
        checkbox((o as any).penTilt !== false, 'Pen tilt turns the nib and widens strokes', v => set('penTilt' as any, v)),
      ];
    });
    const insideToggle = () => h('div', { class: 'mgroup', 'data-tip': 'Paint inside: strokes stay inside the object you start on (they are clipped to it, and stay separate and editable)', 'data-key': shortcutFor('paint.inside') }, checkbox(!!(o as any).paintInside, 'Inside', v => { (o as any).paintInside = v; store.savePrefs(); }));
    const symm = () => h('div', { class: 'mgroup' }, h('span', { class: 'micon', html: I.symmetry, 'data-tip': 'Symmetry', 'data-key': shortcutFor('brush.symmetry') }),
      select(o.symmetry, [{ v: 'off', l: 'No symmetry' }, { v: 'x', l: 'Mirror ↔' }, { v: 'y', l: 'Mirror ↕' }, { v: 'xy', l: 'Quad' }, { v: 'radial', l: 'Radial' }], v => { set('symmetry', v); renderModeBar(); }),
      o.symmetry === 'radial' ? numInput(o.symmetryN, v => set('symmetryN', Math.round(v)), { min: 2, max: 32, width: '2.6rem', precision: 0 }) : null);
    const lbl = (s: string) => h('span', { class: 'mlabel' }, s);
    const dashSel = () => h('div', { class: 'mgroup', 'data-tip': 'Outline style of new lines' }, select(o.lineDash || 'solid', [{ v: 'solid', l: 'Solid' }, { v: 'dash', l: 'Dashed' }, { v: 'dot', l: 'Dotted' }], v => set('lineDash', v as any)));
    const editBtns = () => [
      iconBtn(I.copy, 'Copy', () => run('edit.copy'), { label: 'Copy', cls: 'lbtn', key: shortcutFor('edit.copy') }),
      iconBtn(I.paste, 'Paste', () => run('edit.paste'), { label: 'Paste', cls: 'lbtn', key: shortcutFor('edit.paste') }),
      iconBtn(I.trash, 'Delete', () => run('edit.delete'), { label: 'Delete', cls: 'lbtn', key: 'Del' }),
      h('div', { class: 'edivider' }),
      iconBtn(I.flipH, 'Flip horizontal', () => run('obj.flipH'), { label: 'Flip Horizontal', cls: 'lbtn', key: shortcutFor('obj.flipH') }),
      iconBtn(I.flipV, 'Flip vertical', () => run('obj.flipV'), { label: 'Flip Vertical', cls: 'lbtn', key: shortcutFor('obj.flipV') }),
    ];
    let kids: (HTMLElement | null)[] = [];
    switch (t) {
      case 'select': kids = [...editBtns(), h('div', { class: 'edivider' }), h('div', { class: 'mgroup', 'data-tip': 'Alt+drag on empty canvas always lassoes' }, checkbox(o.lassoSelect, 'Lasso select', v => set('lassoSelect', v)))]; break;
      case 'direct': kids = [...editBtns(), h('div', { class: 'edivider' }), h('div', { class: 'mgroup' }, checkbox(o.lassoSelect, 'Lasso', v => set('lassoSelect', v))),
        h('button', { class: 'lbtn', html: '<svg class="ic" viewBox="0 0 20 20"><rect x="6" y="6" width="8" height="8" fill="currentColor"/><path d="M2 14 10 6l8 8" fill="none" stroke="currentColor" stroke-width="1.5"/></svg><span>Corner</span>', onclick: () => setNodeType('corner') }),
        h('button', { class: 'lbtn', html: '<svg class="ic" viewBox="0 0 20 20"><circle cx="10" cy="10" r="4" fill="currentColor"/><path d="M2 14c3-6 13-6 16 0" fill="none" stroke="currentColor" stroke-width="1.5"/></svg><span>Smooth</span>', onclick: () => setNodeType('smooth') }),
        h('button', { class: 'lbtn', html: I.trash + '<span>Delete point</span>', onclick: () => deleteSelectedNodes() }),
        optPop('Points', [], () => [
          h('div', { class: 'row' }, h('button', { class: 'btn small', 'data-tip': 'Mirrored handles: equal length, opposite directions', onclick: () => setNodeType('sym') }, 'Symmetric handles')),
          h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => setSegments('straight') }, 'Straighten segments'), h('button', { class: 'btn small', onclick: () => setSegments('curve') }, 'Curve segments')),
          h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => alignPoints('h') }, 'Align in a row'), h('button', { class: 'btn small', onclick: () => alignPoints('v') }, 'Align in a column'), h('button', { class: 'btn small', onclick: () => distributePoints() }, 'Space evenly')),
          h('p', { class: 'para dim' }, 'With two or more points selected, drag the dashed box’s corners to scale them and its knob to turn them.')])]; break;
      case 'brush': kids = [sizeCtl('brushSize', I.brush),
        h('div', { class: 'mgroup' }, lbl('Smoothing'), slider(o.brushSmoothing, 0, 1, 0.05, v => set('brushSmoothing', v), 'short')),
        h('div', { class: 'mgroup' }, lbl('Taper'), slider(o.brushTaper, 0, 1, 0.05, v => set('brushTaper', v), 'short')),
        h('div', { class: 'mgroup', 'data-tip': 'Soft edges: each stroke is feathered (painterly blending, glazes, glows). Soft strokes only merge with strokes of the same softness.' }, lbl('Soft'), slider((o as any).brushSoft || 0, 0, 1, 0.05, v => set('brushSoft' as any, v), 'short')),
        h('div', { class: 'mgroup', 'data-tip': 'Pen pressure; with a mouse, drawing faster makes thinner lines (see Options)' }, checkbox(o.brushPressure, 'Pressure', v => set('brushPressure', v))),
        precision(),
        tipPicker(),
        insideToggle(),
        optPop('Options', [o.brushInside && 'Inside', !o.brushMerge && 'No merge', (o as any).brushBehind && 'Behind', (o as any).brushIntoSel && 'Into selection', (o as any).brushEditable && 'Editable'], () => [
          checkbox(o.brushMerge, 'Merge with touching shapes of the same colour', v => set('brushMerge', v)),
          checkbox(o.brushInside, 'Draw inside the selected shape only', v => set('brushInside', v)),
          checkbox(!!(o as any).brushBehind, 'Draw behind (new strokes go under the shapes they overlap)', v => { (o as any).brushBehind = v; store.savePrefs(); }),
          checkbox(!!(o as any).brushIntoSel, 'Add to the selected shape (whatever its colour)', v => { (o as any).brushIntoSel = v; store.savePrefs(); renderModeBar(); }),
          checkbox(!!(o as any).brushEditable, 'Editable strokes (a line with a width profile: reshape, re-thicken and recolour it later)', v => { (o as any).brushEditable = v; store.savePrefs(); renderModeBar(); })]),
        symm()]; break;
      case 'patternBrush': kids = [sizeCtl('brushSize', I.patternBrush),
        h('div', { class: 'mgroup' }, (() => {
          const btn = h('button', { class: 'paint-btn', 'data-tip': 'Pattern to paint with' }, h('span', { class: 'paint-sw' }), h('span', { class: 'paint-caret', html: I.chevronDown }));
          (btn.firstChild as HTMLElement).style.background = paintCss(currentPattern());
          btn.addEventListener('click', () => popover(btn, paintPicker(currentPattern(), (pp, fin) => { if (pp.t !== 'pattern') return; (store.opts as any).patternPaint = pp; if (store.fill.t === 'pattern') store.fill = pp; if (fin) { store.savePrefs(); renderModeBar(); } }, { title: 'Pattern brush', allowNone: false, allowGradient: false }), { cls: 'picker-pop' }));
          return btn;
        })(), lbl('Pattern')),
        h('div', { class: 'mgroup' }, checkbox(o.shadeAcross, 'Across shapes', v => set('shadeAcross', v)), checkbox(o.brushPressure, 'Pressure', v => set('brushPressure', v)),
          h('span', { 'data-tip': 'The pattern turns to run along each stroke' }, checkbox(!!(o as any).patFollow, 'Follow stroke', v => { (o as any).patFollow = v; store.savePrefs(); }))),
        precision(), hintEl('Stays inside the shape you start on')]; break;
      case 'smooth': kids = [sizeCtl('smoothSize' as any, I.smoothTool), h('div', { class: 'mgroup' }, lbl('Strength'), slider(o.smoothStrength, 0.05, 1, 0.05, v => set('smoothStrength', v), 'short')), h('div', { class: 'mgroup', 'data-tip': 'Simplify removes points that barely change the shape, instead of smoothing them' }, segmented((o as any).smoothMode || 'smooth', [{ v: 'smooth', l: 'Smooth' }, { v: 'simplify', l: 'Simplify' }], v => { (o as any).smoothMode = v; store.savePrefs(); })), h('div', { class: 'mgroup', 'data-tip': 'Leave sharp corners alone' }, checkbox(!!(o as any).smoothKeepCorners, 'Keep corners', v => { (o as any).smoothKeepCorners = v; store.savePrefs(); })), hintEl('Drag along a jagged path')]; break;
      case 'blot': {
        const bo = o as any, sv = (k: string, v: unknown) => { bo[k] = v; store.savePrefs(); };
        kids = [h('div', { class: 'mgroup', 'data-tip': 'Blot size' }, h('span', { class: 'micon', html: I.blot }), numInput(+bo.blotSize || 40, v => sv('blotSize', v), { min: 2, max: 800, width: '3.2rem', unit: 'px' })),
          h('div', { class: 'mgroup', 'data-tip': 'How much the blots vary in size' }, lbl('Vary'), slider(bo.blotVary ?? 0.5, 0, 1, 0.05, v => sv('blotVary', v), 'short')),
          h('div', { class: 'mgroup', 'data-tip': 'How much each blot\'s shade varies from the Fill colour (darker and lighter)' }, lbl('Shades'), slider(bo.blotShade ?? 0.25, 0, 0.8, 0.02, v => sv('blotShade', v), 'short')),
          h('div', { class: 'mgroup' }, lbl('Opacity'), slider(bo.blotOpacity ?? 0.45, 0.02, 1, 0.01, v => sv('blotOpacity', v), 'short')),
          h('div', { class: 'mgroup', 'data-tip': 'Soft (blurred) edges' }, lbl('Soft'), slider(bo.blotSoft ?? 0.15, 0, 1, 0.02, v => sv('blotSoft', v), 'short')),
          h('div', { class: 'mgroup' }, segmented(bo.blotEdge || 'cloud', [{ v: 'cloud', l: 'Cloudy' }, { v: 'round', l: 'Round' }], v => sv('blotEdge', v))),
          h('div', { class: 'mgroup', 'data-tip': 'Multiply: overlapping blots build up darker, like glazes · Screen: pale back-runs' }, select(bo.blotBlend || 'multiply', [{ v: 'multiply', l: 'Glaze (multiply)' }, { v: 'normal', l: 'Normal' }, { v: 'screen', l: 'Lift (screen)' }], v => sv('blotBlend', v))),
          insideToggle(), hintEl('Uses the Fill colour')]; break;
      }
      case 'spine': {
        const so = o as any;
        kids = [h('div', { class: 'mgroup', 'data-tip': 'Body width (the widest part of the profile)' }, h('span', { class: 'micon', html: I.spine }), numInput(+so.spineWidth || 40, v => { so.spineWidth = v; store.savePrefs(); }, { min: 1, max: 600, width: '3.2rem', unit: 'px' })),
          h('div', { class: 'mgroup', 'data-tip': 'Width along the spine (edit it later with the diamond handles)' }, lbl('Shape'), select(so.spineProfile || 'Tail', Object.keys(SPINE_PROFILES).map(k => ({ v: k, l: k })), v => { so.spineProfile = v; store.savePrefs(); })),
          h('div', { class: 'mgroup' }, lbl('Ends'), segmented(so.spineEnds || 'round', [{ v: 'round', l: 'Round' }, { v: 'pointed', l: 'Point' }, { v: 'flat', l: 'Flat' }], v => { so.spineEnds = v; store.savePrefs(); })),
          h('div', { class: 'mgroup' }, lbl('Smoothing'), slider(so.spineSmooth ?? 0.5, 0, 1, 0.05, v => { so.spineSmooth = v; store.savePrefs(); }, 'short')),
          h('div', { class: 'mgroup', 'data-tip': 'Starting on or next to a body of a similar colour: carry on from the end of one of its centrelines, or grow a branch from its side' }, lbl('Join'),
            select(so.spineJoin || 'auto', [{ v: 'auto', l: 'Extend or branch' }, { v: 'branch', l: 'Branch only' }, { v: 'off', l: 'Off (new body)' }], v => { so.spineJoin = v; store.savePrefs(); })),
          h('div', { class: 'mgroup', 'data-tip': 'Join bodies of any colour, not only similar ones' }, checkbox(!!so.spineJoinAny, 'Any colour', v => { so.spineJoinAny = v; store.savePrefs(); })),
          h('div', { class: 'mgroup', 'data-tip': 'A branch is never wider than the body where it comes out' }, checkbox(so.spineFit !== false, 'Fit branches', v => { so.spineFit = v; store.savePrefs(); })),
          h('div', { class: 'mgroup', 'data-tip': 'With a pen: the pressure along the stroke sets the width' }, checkbox(!!so.spinePressure, 'Pressure', v => { so.spinePressure = v; store.savePrefs(); })),
          h('div', { class: 'mgroup' }, checkbox(!!so.spineOutline, 'Outline', v => { so.spineOutline = v; store.savePrefs(); })),
          hintEl('Diamonds: drag for width (Shift: one side, Ctrl: width only), right-click for more · Circles: move the spine')]; break;
      }
      case 'pencil': kids = [sizeCtl('pencilWidth', I.pencil),
        h('div', { class: 'mgroup' }, lbl('Smoothing'), slider(o.pencilSmoothing, 0, 1, 0.05, v => set('pencilSmoothing', v), 'short')),
        precision(), insideToggle(), optPop('Options', [(o as any).brushBehind && 'Behind', (o as any).pencilFill && 'Fills'], () => [checkbox(!!(o as any).brushBehind, 'Draw behind (new lines go under the shapes they overlap)', v => { (o as any).brushBehind = v; store.savePrefs(); }),
          checkbox(!!(o as any).pencilFill, 'Fill closed shapes (when the ends meet) with the Fill colour', v => { (o as any).pencilFill = v; store.savePrefs(); renderModeBar(); }),
          checkbox(o.brushPressure, 'Pen pressure sets the line\'s width', v => set('brushPressure', v))]), symm(), hintEl('Uses the Outline colour')]; break;
      case 'eraser': kids = [sizeCtl('eraserSize', I.eraser), h('div', { class: 'mgroup' }, segmented(o.eraserMode, [{ v: 'shapes', l: 'Active layer' }, { v: 'all', l: 'All layers' }], v => set('eraserMode', v))),
        h('div', { class: 'mgroup', 'data-tip': 'What the eraser cuts: everything, only lines (shapes without a fill), or only filled shapes' }, select((o as any).eraserWhat || 'all', [{ v: 'all', l: 'Erase everything' }, { v: 'lines', l: 'Lines only' }, { v: 'fills', l: 'Fills only' }], v => { (o as any).eraserWhat = v; store.savePrefs(); })),
        precision(), symm()]; break;
      case 'shade': kids = [sizeCtl('shadeSize', I.shade),
        h('div', { class: 'mgroup', 'data-tip': 'Hold Alt while painting to swap · Auto: light on the side facing Auto Shade\'s light direction, shadow on the other' }, segmented(o.shadeMode, [{ v: 'shadow', l: 'Shadow' }, { v: 'light', l: 'Light' }, { v: 'auto', l: 'Auto' }], v => set('shadeMode', v))),
        h('div', { class: 'mgroup' }, lbl('Strength'), slider(o.shadeAmount, 0.05, 1, 0.05, v => set('shadeAmount', v), 'short')),
        h('div', { class: 'mgroup' }, lbl('Soft'), numInput(o.shadeSoft, v => set('shadeSoft', v), { min: 0, max: 40, width: '2.6rem' })),
        precision(),
        h('div', { class: 'mgroup' }, (() => {
          const btn = h('button', { class: 'mini-btn opt-btn', 'data-tip': 'Style, blend, across shapes, unified tone' }, 'Options', h('span', { class: 'paint-caret', html: I.chevronDown }));
          btn.addEventListener('click', () => popover(btn, h('div', { class: 'opt-pop' },
            h('div', { class: 'row' }, lbl('Style'), select(o.shadeStyle, [{ v: 'solid', l: 'Solid' }, { v: 'hatch', l: 'Hatched' }, { v: 'crosshatch', l: 'Cross-hatched' }, { v: 'dots', l: 'Dots' }, { v: 'stipple', l: 'Stipple' }], v => { set('shadeStyle', v); renderModeBar(); })),
            h('div', { class: 'row' }, lbl('Blend'), select(o.shadeBlend, [{ v: 'normal', l: 'Normal' }, { v: 'multiply', l: 'Multiply' }, { v: 'screen', l: 'Screen' }, { v: 'overlay', l: 'Overlay' }, { v: 'soft-light', l: 'Soft light' }], v => set('shadeBlend', v))),
            checkbox(o.shadeAcross, 'Across shapes: one stroke shades every shape it touches', v => { set('shadeAcross', v); renderModeBar(); }),
            checkbox(o.shadeUnified, 'Unified tone: same shadow colour on every shape (multiply)', v => { set('shadeUnified', v); renderModeBar(); })), { cls: 'menu-pop' }));
          return btn;
        })(), o.shadeAcross ? h('span', { class: 'mtag' }, 'Across') : null, o.shadeUnified ? h('span', { class: 'mtag' }, 'Unified') : null, o.shadeStyle !== 'solid' ? h('span', { class: 'mtag' }, o.shadeStyle) : null)]; break;
      case 'paint': {
        const ox = o as any, setx = (k: string, v: any) => { ox[k] = v; store.savePrefs(); requestOverlay(); };
        const n = numInput(ox.pxSize ?? 24, v => { setx('pxSize', v); (sl as any).set?.(v); }, { min: 1, max: 400, width: '3.2rem', precision: 1 });
        const sl = slider(ox.pxSize ?? 24, 1, 200, 1, v => { setx('pxSize', v); (n as any).set(v); }, 'short');
        kids = [
          h('div', { class: 'mgroup', 'data-tip': 'Size  ·  [ and ] to change' }, h('span', { class: 'micon', html: I.paintPx }), n, sl),
          h('div', { class: 'mgroup' }, segmented(ox.pxMode || 'paint', [{ v: 'paint', l: 'Paint' }, { v: 'erase', l: 'Erase' }, { v: 'smudge', l: 'Smudge' }, { v: 'blur', l: 'Blur' }], v => { setx('pxMode', v); })),
          h('div', { class: 'mgroup', 'data-tip': 'Soft ↔ hard edge' }, lbl('Hardness'), slider((ox.pxHard ?? 0.4) * 100, 0, 100, 1, v => setx('pxHard', v / 100), 'short')),
          h('div', { class: 'mgroup', 'data-tip': 'How strong one stroke is (pen pressure adds up within it)' }, lbl('Opacity'), slider((ox.pxOpacity ?? 0.9) * 100, 1, 100, 1, v => setx('pxOpacity', v / 100), 'short')),
          h('div', { class: 'mgroup' }, h('button', { class: 'mini-btn', 'data-tip': 'Start a fresh paint layer on top (the next stroke makes it)', onclick: () => { store.select([]); toast('The next stroke starts a new paint layer'); (window as any).tpPaintNew = true; } }, 'New layer')),
        ];
        break;
      }
      case 'spray': kids = [sizeCtl('spraySize', I.spray),
        h('div', { class: 'mgroup' }, lbl('Density'), numInput(o.sprayDensity, v => set('sprayDensity', v), { min: 1, max: 60, width: '2.8rem', precision: 0 })),
        h('div', { class: 'mgroup' }, lbl('Dot'), numInput(o.sprayDot, v => set('sprayDot', v), { min: 0.3, max: 40, step: 0.5, width: '2.8rem' })),
        h('div', { class: 'mgroup' }, lbl('Variation'), slider(o.sprayVar, 0, 1, 0.05, v => set('sprayVar', v), 'short')),
        h('div', { class: 'mgroup' }, checkbox(o.sprayClip, 'Inside shape', v => set('sprayClip', v)), checkbox(o.sprayShade, 'Shade tone', v => set('sprayShade', v))),
        optPop('Particle', [(o as any).sprayCopies && hasSprayParticle() && 'Copies'], () => [
          segmented((o as any).sprayCopies && hasSprayParticle() ? 'copies' : 'dots', [{ v: 'dots', l: 'Dots' }, { v: 'copies', l: 'Copies of an object' }], v => {
            if (v === 'copies' && !hasSprayParticle() && !setSprayParticle()) { toast('Select the object to spray first'); renderModeBar(); return; }
            (o as any).sprayCopies = v === 'copies'; store.savePrefs(); renderModeBar();
          }),
          h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => { if (setSprayParticle()) { (o as any).sprayCopies = true; store.savePrefs(); toast('Spraying copies of the selection'); renderModeBar(); } else toast('Select the object to spray first'); } }, 'Use the selection')),
          h('div', { class: 'row' }, lbl('Turn copies up to'), numInput((o as any).sprayRotate ?? 180, v => { (o as any).sprayRotate = Math.max(0, Math.min(180, v)); store.savePrefs(); }, { min: 0, max: 180, width: '3rem', unit: '°', precision: 0 })),
          h('p', { class: 'para dim' }, 'Each dot becomes a copy, sized by the dot (Dot size, Variation and pen pressure).')])]; break;
      case 'blend': kids = [h('div', { class: 'mgroup' }, lbl('Steps'), numInput(o.blendSteps, v => set('blendSteps', Math.max(1, Math.round(v))), { min: 1, max: 100, width: '2.8rem', precision: 0 }), slider(o.blendSteps, 1, 30, 1, v => set('blendSteps', v), 'short')), hintEl('Click a shape, then a second shape')]; break;
      case 'rect': kids = [h('div', { class: 'mgroup' }, lbl('Corner radius'), numInput(o.rectRadius, v => set('rectRadius', v), { min: 0, max: 1000, width: '3.2rem' }), slider(o.rectRadius, 0, 100, 1, v => set('rectRadius', v), 'short')), symm(), hintEl('Shift: square · Alt: from centre')]; break;
      case 'ellipse': kids = [symm(), hintEl('Shift: circle · Alt: from centre')]; break;
      case 'polygon': kids = [h('div', { class: 'mgroup', 'data-tip': 'More live shapes: arrow, speech bubble, heart' }, select(o.polyKind || 'polygon', [{ v: 'polygon', l: 'Polygon' }, { v: 'arrow', l: 'Arrow' }, { v: 'bubble', l: 'Speech bubble' }, { v: 'heart', l: 'Heart' }], v => { o.polyKind = v as any; store.savePrefs(); renderModeBar(); })),
        (!o.polyKind || o.polyKind === 'polygon') ? h('div', { class: 'mgroup' }, lbl('Sides'), numInput(o.polySides, v => set('polySides', Math.round(v)), { min: 3, max: 64, width: '2.8rem', precision: 0 }), slider(o.polySides, 3, 16, 1, v => set('polySides', v), 'short')) : hintEl('Shift: keep proportions · Alt: from centre · adjust it in Properties'), symm()]; break;
      case 'star': kids = [h('div', { class: 'mgroup' }, lbl('Points'), numInput(o.starPoints, v => set('starPoints', Math.round(v)), { min: 3, max: 64, width: '2.8rem', precision: 0 })),
        h('div', { class: 'mgroup' }, lbl('Inner'), slider(o.starInner, 0.1, 0.95, 0.01, v => set('starInner', v), 'short')), symm()]; break;
      case 'line': kids = [h('div', { class: 'mgroup', 'data-tip': 'Ends join onto other lines\' ends (one object)' }, checkbox(o.lineConnect, 'Join ends', v => set('lineConnect', v))),
        h('div', { class: 'mgroup', 'data-tip': 'Ends that start or finish on a shape hold on to it: the line follows when the shape moves (moving the line itself lets go)' }, checkbox(!!(o as any).lineAttach, 'Attach to shapes', v => set('lineAttach' as any, v))),
        h('div', { class: 'mgroup' }, checkbox(o.lineArrowStart, 'Arrow start', v => { set('lineArrowStart', v); renderModeBar(); }), checkbox(o.lineArrowEnd, 'Arrow end', v => { set('lineArrowEnd', v); renderModeBar(); })),
        o.lineArrowStart || o.lineArrowEnd ? h('div', { class: 'mgroup', 'data-tip': 'Arrowhead style and size' }, select((o as any).arrowStyle || 'open', [{ v: 'open', l: 'Open' }, { v: 'triangle', l: 'Triangle' }, { v: 'dot', l: 'Dot' }, { v: 'bar', l: 'Bar' }], v => { (o as any).arrowStyle = v; store.savePrefs(); }), numInput(((o as any).arrowSize ?? 1) * 100, v => { (o as any).arrowSize = Math.max(0.2, v / 100); store.savePrefs(); }, { min: 20, max: 500, width: '3.4rem', unit: '%', precision: 0 })) : null,
        dashSel(), symm(), hintEl('Shift snaps the angle · Alt: from the centre')]; break;
      case 'pen': kids = [h('div', { class: 'mgroup', 'data-tip': 'Curve: each click adds a smooth point and the path curves through them (drag still sets handles yourself)' }, segmented(o.penCurve ? 'curve' : 'corner', [{ v: 'corner', l: 'Corners' }, { v: 'curve', l: 'Curve' }], v => set('penCurve', v === 'curve'))), dashSel(), symm(), hintEl('Start on the end of an open line to continue it')]; break;
      case 'fill': kids = [h('div', { class: 'mgroup' }, segmented(o.fillMode, [{ v: 'fill', l: 'Fill' }, { v: 'stroke', l: 'Outline' }], v => set('fillMode', v))), h('div', { class: 'mgroup' }, checkbox(o.fillRegion, 'Fill overlap regions', v => set('fillRegion', v))),
        h('div', { class: 'mgroup', 'data-tip': 'Clicking inside an area enclosed by lines fills it, even if the lines have small gaps' }, lbl('Close gaps'), slider(o.fillGap, 0, 20, 1, v => set('fillGap', v), 'short'), h('span', { class: 'mlabel' }, 'px')),
        hintEl('Ctrl+click: every shape of that colour · Alt+click: overlap region · Ctrl+click empty page: background')]; break;
      case 'eyedropper': kids = [h('div', { class: 'mgroup' }, lbl('Sample'), segmented(o.eyedropVisible === false ? 'paint' : 'visible', [{ v: 'visible', l: 'What you see' }, { v: 'paint', l: 'Object paint' }], v => set('eyedropVisible', v === 'visible'))),
        h('div', { class: 'mgroup', 'data-tip': 'Average over an area (for textured or noisy art)' }, select(String((o as any).eyedropArea || 1), [{ v: '1', l: '1 px' }, { v: '3', l: '3×3 average' }, { v: '5', l: '5×5 average' }, { v: '9', l: '9×9 average' }], v => { (o as any).eyedropArea = +v; store.savePrefs(); })),
        'EyeDropper' in window ? iconBtn(I.eyedropper, 'Pick a colour from anywhere on the screen (other windows too)', async () => { try { const r = await new (window as any).EyeDropper().open(); store.fill = { t: 'solid', c: normHex(r.sRGBHex) }; store.pushRecent(normHex(r.sRGBHex)); store.emit('paint'); renderModeBar(); } catch { /* cancelled */ } }, { label: 'Screen', cls: 'lbtn' }) : null,
        store.recentColors.length ? h('div', { class: 'mgroup recent-chips', 'data-tip': 'Recent colours: click to use as the Fill' }, ...store.recentColors.slice(0, 8).map(c => h('button', { class: 'chip', style: { background: c.slice(0, 7) }, onclick: () => { store.fill = { t: 'solid', c }; store.emit('paint'); } }))) : null]; break;
      case 'lassoFill': kids = [h('div', { class: 'mgroup', 'data-tip': 'Straight: click from corner to corner' }, segmented((o as any).lassoStraight ? 'straight' : 'free', [{ v: 'free', l: 'Freehand' }, { v: 'straight', l: 'Straight' }], v => { (o as any).lassoStraight = v === 'straight'; store.savePrefs(); })), h('div', { class: 'mgroup' }, checkbox(o.lassoClip, 'Starting on a shape shades inside it', v => set('lassoClip', v))), hintEl('Uses the Fill colour · Alt+loop erases shading')]; break;
      case 'colorSpot': kids = [h('div', { class: 'mgroup' }, lbl('Softness'), slider(o.spotSoft, 0.1, 1.5, 0.05, v => set('spotSoft', v), 'short')),
        h('div', { class: 'mgroup' }, lbl('Blend'), select(o.spotBlend, ['normal', 'multiply', 'screen', 'overlay', 'soft-light', 'color'].map(v => ({ v, l: v[0].toUpperCase() + v.slice(1) })), v => set('spotBlend', v))),
        hintEl('Drag to size a soft spot of the Fill colour · Click for a spot sized to the shape')]; break;
      case 'perspective': {
        const pp = store.page.persp, n = pp?.vps.length || 0, cam = camera();
        const one = cam?.kind === 1;
        const grid = pp?.grid || 'off';
        const setP = (f: (p: NonNullable<typeof pp>) => void, label: string) => { const q = store.page.persp; if (!q) return; f(q); store.commit(label); renderModeBar(); requestOverlay(); };
        kids = [
          // ready-made setups: points on an eye level, the 2/3-point ones just off the page (less distortion)
          h('div', { class: 'mgroup', 'data-tip': 'Start from a 1-, 2- or 3-point setup (replaces the points; drag them after)' },
            ...([1, 2, 3] as const).map(k => h('button', { class: 'mini-btn' + (n === k ? ' on' : ''), onclick: () => { perspectivePreset(k); renderModeBar(); } }, `${k}-pt`))),
          pp ? h('div', { class: 'mgroup', 'data-tip': 'Perspective grid: a floor or wall in true perspective. Shapes and "Selection onto plane" go onto it' },
            lbl('Grid'), select(grid, [{ v: 'off', l: 'Off' }, { v: 'floor', l: 'Floor' }, { v: 'left', l: one ? 'Back wall' : 'Left wall' }, { v: 'right', l: one ? 'Side wall' : 'Right wall' }], v => setP(q => { q.grid = v as any; q.on = true; }, 'Perspective grid')),
            grid !== 'off' ? numInput(pp.gs || 40, v => setP(q => { q.gs = Math.max(4, v); }, 'Grid size'), { min: 4, max: 1000, width: '3rem', precision: 0 }) : null) : null,
          pp ? h('div', { class: 'mgroup', 'data-key': shortcutFor('view.perspective') }, checkbox(!!pp.on, 'Show', v => setP(q => { q.on = v; }, v ? 'Show perspective' : 'Hide perspective'))) : null,
          h('div', { class: 'mgroup', 'data-tip': 'Line tool ends snap toward the vanishing points (and upright or level)' }, checkbox(o.perspSnap, 'Snap', v => set('perspSnap', v))),
          h('div', { class: 'mgroup', 'data-tip': 'Brush, Pencil and Eraser strokes lock to the perspective direction they start in (hold Ctrl as you start for a free stroke)', 'data-key': shortcutFor('persp.assist') }, checkbox(o.perspAssist, 'Assist', v => set('perspAssist', v))),
          h('div', { class: 'mgroup', 'data-tip': 'Rectangles, ellipses, polygons and stars are drawn on the grid plane (Ctrl: flat)' }, checkbox(o.perspShapes, 'On grid', v => set('perspShapes', v))),
          // one chip per vanishing point: click selects it, × removes it
          pp ? h('div', { class: 'mgroup vp-chips' }, ...pp.vps.map((_, i) => h('span', { class: 'vp-chip' + (i === vpSel ? ' on' : ''), style: { '--c': VP_COLS[i] } as any },
            h('button', { class: 'vp-pick', 'data-tip': 'Select this point', onclick: () => { setVpSel(i); renderModeBar(); requestOverlay(); } }, `${i + 1}`),
            h('button', { class: 'vp-x', 'data-tip': 'Remove this point', html: I.close, onclick: () => { removeVanishingPoint(i); renderModeBar(); } })))) : null,
          n ? h('button', { class: 'mini-btn', 'data-tip': 'Lay the selected shapes onto the grid plane (or, with no grid, the plane of point 1); their patterns follow', onclick: () => run('obj.perspPlane') }, 'Selection onto plane') : null,
          n && grid !== 'off' ? h('button', { class: 'mini-btn', 'data-tip': 'Bend the pattern fill / pattern layers of the selected objects onto the grid plane, so patterned walls and floors recede correctly (the objects keep their shapes)', onclick: () => run('obj.patternPersp') }, 'Pattern in perspective') : null,
          pp ? h('button', { class: 'mini-btn', onclick: () => { delete store.page.persp; store.commit('Clear perspective'); renderModeBar(); } }, 'Clear') : null,
          hintEl(pp ? 'Drag points, the horizon (eye level) or the ◆ grid origin · Shift: keep points on the horizon' : 'Pick a preset or click to place a vanishing point')];
        break;
      }
      case 'gradient': kids = [h('div', { class: 'mgroup' }, segmented(o.gradientType, [{ v: 'linear', l: 'Linear' }, { v: 'radial', l: 'Radial' }], v => set('gradientType', v))), hintEl('Edit stops in the Fill colour picker')]; break;
      case 'text': kids = [h('div', { class: 'mgroup' }, fontSelect(o.textFont, v => set('textFont', v)), numInput(o.textSize, v => set('textSize', v), { min: 4, max: 800, width: '3.2rem', unit: 'px' })), iconBtn(I.text, 'Title style: thick outline and a drop shadow on the selected text', () => run('text.title'), { label: 'Title style', cls: 'lbtn' })]; break;
      case 'shapeBuilder': kids = [h('div', { class: 'mgroup', 'data-tip': 'Paint: merged regions take the Fill colour instead of the first shape\'s look' }, segmented((o as any).sbPaint ? 'paint' : 'merge', [{ v: 'merge', l: 'Merge' }, { v: 'paint', l: 'Paint' }], v => { (o as any).sbPaint = v === 'paint'; store.savePrefs(); })), hintEl('Alt+drag deletes regions')]; break;
      case 'knife': kids = [h('div', { class: 'mgroup', 'data-tip': 'Space left between the pieces (0: they meet exactly)' }, lbl('Gap'), numInput((o as any).knifeGap || 0, v => { (o as any).knifeGap = Math.max(0, v); store.savePrefs(); }, { min: 0, max: 200, width: '3rem', unit: 'px' })), hintEl('Shift: straight cut · a closed loop cuts out its inside')]; break;
      case 'stamp': { const oa = o as any; kids = [
        h('div', { class: 'mgroup', 'data-tip': 'Each copy gets a random size up to this much bigger or smaller' }, lbl('Vary size'), slider(oa.stampSize ?? 0, 0, 0.9, 0.05, v => set('stampSize' as any, v), 'short')),
        h('div', { class: 'mgroup', 'data-tip': 'Each copy is turned by a random angle up to this many degrees' }, lbl('Vary angle'), slider(oa.stampAngle ?? 0, 0, 180, 5, v => set('stampAngle' as any, v), 'short')),
        h('div', { class: 'mgroup', 'data-tip': 'Each copy\'s colours shift hue by up to this many degrees' }, lbl('Vary colour'), slider(oa.stampHue ?? 0, 0, 180, 5, v => set('stampHue' as any, v), 'short')),
        h('div', { class: 'mgroup', 'data-tip': 'Gap between copies when dragging, relative to the stamp\'s size' }, lbl('Spacing'), slider(oa.stampGap ?? 0.9, 0.2, 3, 0.05, v => set('stampGap' as any, v), 'short')),
        hintEl('Alt+click picks a new stamp')]; break; }
      case 'zoom': case 'hand': kids = [iconBtn(I.zoomOut, 'Zoom out', () => zoomAt(0.8), { cls: 'lbtn', label: 'Out' }), iconBtn(I.zoomReset, 'Fit', () => fit(), { cls: 'lbtn', label: 'Fit' }), iconBtn(I.zoomIn, 'Zoom in', () => zoomAt(1.25), { cls: 'lbtn', label: 'In' }), iconBtn(I.zoomReset, '100%', () => zoomTo(1), { cls: 'lbtn', label: '100%' })]; break;
      default: kids = [hintEl(tools[t]?.hint || '')];
    }
    // drawing with perspective guides shown: a compact switch for the tool's perspective help, next to its options
    const pz = store.page.persp, cam = camera();
    if (pz?.vps.length && t === 'select' && cam) {
      // with the Select tool: pick the floor or a wall and lay the selection onto it, without switching tools
      if (t === 'select' && cam) {
        const one = cam.kind === 1;
        const el = h('div', { class: 'mgroup', 'data-tip': 'Turn the selected objects into a floor or wall: pick the plane, then Onto plane (their patterns follow)' },
          h('span', { class: 'micon', html: I.perspective }),
          select(pz.grid && pz.grid !== 'off' ? pz.grid : 'floor', [{ v: 'floor', l: 'Floor' }, { v: 'left', l: one ? 'Back wall' : 'Left wall' }, { v: 'right', l: one ? 'Side wall' : 'Right wall' }], v => { pz.grid = v as any; store.commit('Perspective grid'); requestOverlay(); }),
          h('button', { class: 'mini-btn', onclick: () => { if (!pz.grid || pz.grid === 'off') { pz.grid = 'floor'; } run('obj.perspPlane'); } }, 'Onto plane'));
        kids.unshift(el);
      }
    }
    if (pz?.on && pz.vps.length && t !== 'perspective') {
      const which = ['brush', 'pencil', 'eraser', 'shade', 'patternBrush'].includes(t) ? 'perspAssist' : ['rect', 'ellipse', 'polygon', 'star'].includes(t) && pz.grid && pz.grid !== 'off' ? 'perspShapes' : t === 'line' ? 'perspSnap' : null;
      if (which) {
        const el = h('div', { class: 'mgroup', 'data-tip': which === 'perspAssist' ? 'Strokes lock to the perspective direction they start in (Ctrl as you start: free stroke)' : which === 'perspShapes' ? 'Draw on the perspective grid plane (Ctrl: flat)' : 'Line ends snap toward the vanishing points', 'data-key': which === 'perspAssist' ? shortcutFor('persp.assist') : '' },
          h('span', { class: 'micon', html: I.perspective }), checkbox((o as any)[which], which === 'perspAssist' ? 'Assist' : which === 'perspShapes' ? 'On grid' : 'Snap', v => set(which as any, v)));
        // early in the row: with the guides shown it is what you reach for (later options fold into » first)
        kids.splice(Math.min(1, kids.length), 0, el);
      }
    }
    // the menu commands that go with this tool, right here instead of in the menus
    const acts = (TOOL_ACTIONS[t] || []).filter(id => cmdMap.has(id));
    if (acts.length) kids.push(h('div', { class: 'edivider' }), ...acts.map(id => { const cm = cmdMap.get(id)!; const b = h('button', { class: 'mini-btn opt-btn tool-act', 'data-tip': cm.label, 'data-key': shortcutFor(id), onclick: () => run(id) }, TOOL_ACTION_NAMES[id] || shortName(id)); return b; }));
    // saved setups for this tool (size, tip, smoothing… and the colours), one compact button
    if (PRESET_KEYS[t]) kids.push(presetsCtl(t));
    modeBar.append(...kids.filter(Boolean) as HTMLElement[]);
    fitModeBar();
  };
  // one row only: what doesn't fit goes behind a » button at the end (the hint text goes first)
  const fitModeBar = () => {
    const over = () => modeBar.scrollWidth > modeBar.clientWidth + 1;
    if (!modeBar.clientWidth || !over()) return;
    modeBar.querySelectorAll(':scope > .mhint').forEach(x => x.remove());
    if (!over()) return;
    const hold = h('div', { class: 'mb-overflow-pop' });
    const more = h('button', { class: 'mini-btn opt-btn mb-more', 'data-tip': 'More settings for this tool', onclick: () => popover(more, hold) }, '»');
    modeBar.append(more);
    const kids = [...modeBar.children].filter(c => c !== more);
    for (let i = kids.length - 1; i > 0 && over(); i--) {
      const k = kids[i];
      if (k.classList.contains('edivider')) { k.remove(); continue; }
      hold.prepend(k);
    }
  };
  let mbW = 0;
  new ResizeObserver(() => { const w = Math.round(modeBar.clientWidth); if (Math.abs(w - mbW) > 2) { mbW = w; renderModeBar(); } }).observe(modeBar);
  const presetsCtl = (t: string) => {
    const o = store.opts as any;
    const all = (o.toolPresets ||= {}) as Record<string, { name: string; opts: Record<string, unknown>; fill: unknown; stroke: unknown; sw: number }[]>;
    const list = all[t] || [];
    const btn = h('button', { class: 'mini-btn opt-btn', 'data-tip': 'Tool presets: save this setup (with its colours) and switch back to it in one click' }, 'Presets', h('span', { class: 'paint-caret', html: I.chevronDown }));
    btn.addEventListener('click', () => {
      const rows = list.map((pr, i) => h('div', { class: 'row preset-row' },
        h('button', { class: 'mini-btn', style: { flex: '1', justifyContent: 'flex-start' }, onclick: () => {
          Object.assign(o, JSON.parse(JSON.stringify(pr.opts)));
          store.fill = JSON.parse(JSON.stringify(pr.fill)); store.stroke = JSON.parse(JSON.stringify(pr.stroke)); store.strokeWidth = pr.sw;
          store.savePrefs(); store.emit('paint'); closePopover(); renderModeBar(); requestOverlay();
        } }, pr.name),
        h('button', { class: 'mini-btn', 'data-tip': 'Delete preset', html: I.close, onclick: () => { list.splice(i, 1); all[t] = list; store.savePrefs(); closePopover(); } })));
      const save = h('button', { class: 'btn small', onclick: () => {
        closePopover();
        promptDialog('Save preset', `${tools[t]?.label || t} ${list.length + 1}`, name => {
          if (!name) return;
          const snap: Record<string, unknown> = {};
          for (const k of PRESET_KEYS[t]) if (o[k] !== undefined) snap[k] = JSON.parse(JSON.stringify(o[k]));
          list.push({ name, opts: snap, fill: JSON.parse(JSON.stringify(store.fill)), stroke: JSON.parse(JSON.stringify(store.stroke)), sw: store.strokeWidth });
          all[t] = list; store.savePrefs();
        });
      } }, 'Save current setup…');
      popover(btn, h('div', { class: 'opt-pop' }, ...(rows.length ? rows : [h('div', { class: 'hint' }, 'No presets yet.')]), save), { cls: 'menu-pop' });
    });
    return h('div', { class: 'mgroup' }, btn);
  };
  const hintEl = (s: string) => h('span', { class: 'mhint', 'data-tip': s }, s);
  const syncTool = () => {
    if (useFlyouts()) {
      // the slot of the active tool's group shows that tool from now on
      const g = FLY_GROUPS.find(x => x.includes(store.tool));
      if (g && g.length > 1 && flyLast()[g[0]] !== store.tool) { flyLast()[g[0]] = store.tool; store.savePrefs(); }
      const b = toolBtns.get(store.tool);
      if (b && g && b.getAttribute('aria-label') !== tools[store.tool].label) renderToolbox();
      toolbox.querySelectorAll('.tool').forEach(x => x.classList.toggle('on', x === toolBtns.get(store.tool)));
    } else toolBtns.forEach((b, id) => b.classList.toggle('on', id === store.tool));
    hint.textContent = tools[store.tool]?.hint || '';
    renderModeBar();
    cursorUpdate();
  };
  let prevTool = store.tool, perspSig = '';
  store.on(w => {
    if (w === 'tool') { tools[prevTool]?.deactivate?.(); finishText(); tools[store.tool]?.activate?.(); prevTool = store.tool; syncTool(); }
    if (w === 'opts') renderModeBar();
    // the bar shows perspective controls while the page has guides: rebuild it when they come or go (opening a
    // file, switching pages, undo, toggling them), not only when the tool changes
    else if (w === 'pages' || w === 'history' || (w === 'doc' && !isPressed())) {
      const pz = store.page.persp, sig = pz ? `${pz.vps.length}|${pz.on}|${pz.grid}` : '';
      if (sig !== perspSig) { perspSig = sig; renderModeBar(); }
    }
    // toolbar enable states: skipped during drags (live 'doc' updates), coalesced to one per frame
    if (w === 'history' || w === 'selection' || (w === 'doc' && !isPressed())) { if (!row1Queued) { row1Queued = true; requestAnimationFrame(() => { row1Queued = false; refreshRow1(); }); } }
  });

  // ---------------- context menu ----------------
  /** Lay the selection onto the floor or a wall of the page's perspective (with its patterns). */
  const perspSub = (): MenuItem => {
    const one = camera()?.kind === 1;
    const onto = (g: 'floor' | 'left' | 'right') => () => { const p = store.page.persp; if (!p) return; p.grid = g; run('obj.perspPlane'); };
    return { label: 'Perspective', sub: [
      { label: 'Onto the floor', run: onto('floor') },
      { label: one ? 'Onto the back wall' : 'Onto the left wall', run: onto('left') },
      { label: one ? 'Onto the side wall' : 'Onto the right wall', run: onto('right') },
      sep(), c('obj.patternPersp'),
    ] };
  };
  const contextMenu = (e: MouseEvent) => {
    const layersSub: MenuItem[] = [...store.page.layers].reverse().map(l => ({ label: l.name, run: () => ops.moveToLayer(l.id), checked: l.id === store.layer.id }));
    const items: MenuItem[] = store.selection.length ? [
      c('edit.cut'), c('edit.copy'), c('edit.paste'), c('edit.duplicate'), c('edit.delete'), sep(),
      c('obj.group'), c('obj.ungroup'), { label: 'Arrange', sub: [c('obj.front'), c('obj.forward'), c('obj.backward'), c('obj.back')] },
      { label: 'Combine shapes', sub: [c('path.unite'), c('path.subtract'), c('path.intersect'), c('path.exclude'), c('path.divide'), sep(), c('path.compound'), c('path.break')] },
      { label: 'Shading', sub: [c('shade.auto'), c('shade.gradient'), c('shade.cast'), c('shade.darker'), c('shade.lighter')] },
      { label: 'Add effect', sub: EFFECTS.map(x => c('fx.' + x.type, x.label)) },
      { label: 'Move to layer', sub: layersSub },
      ...(store.page.persp?.vps.length ? [perspSub()] : []), sep(),
      c('obj.clip'), c('obj.lock'), c('obj.hide'), c('fx.copy'), c('fx.paste'), c('obj.rasterize'),
    ] : [c('edit.paste'), c('edit.pasteInPlace'), c('edit.selectAll'), sep(), c('file.import'), c('page.size'), sep(), c('view.fit'), c('view.grid')];
    menu({ x: e.clientX, y: e.clientY }, items);
  };
  (window as any).tpContext = contextMenu;
  // radial quick menus: hold the left button still for the tool's wheel, the right button for the project wheel
  const classicMenu = (x: number, y: number) => {
    const q = stageLocal(x, y);
    const id = hitTest(q.x, q.y, { near: true });
    if (id && !store.selection.includes(id)) store.select([id]);
    contextMenu({ clientX: x, clientY: y } as MouseEvent);
  };
  wheelHooks.tool = (x, y, b) => openToolWheel(x, y, b);
  wheelHooks.project = (x, y, _e, b) => {
    // right-clicking an object selects it first, so the wheel's and the menu's actions apply to it
    const q = stageLocal(x, y); const id = hitTest(q.x, q.y, { near: true });
    if (id && !store.selection.includes(id)) store.select([id]);
    openProjectWheel(x, y, classicMenu, b);
  };
  // mouse drivers that send the side buttons as Browser Back / Forward keys (held keys repeat: only the first
  // press counts; letting go is handled by the wheel itself)
  window.addEventListener('keydown', e => {
    const b = SIDE_KEYS[e.key]; if (!b) return;
    e.preventDefault();
    if (e.repeat || wheelOpen() || (e.target as HTMLElement).matches?.('input, textarea, select')) return;
    const which = (store.prefs as any).sideButtons || 'wheels';
    if (which === 'undo') { if (b === 3) store.undo(); else store.redo(); return; }
    if (which !== 'wheels') return;
    const p = lastPointerScreen(); const r = stage.getBoundingClientRect();
    const x = p ? p.x : r.left + r.width / 2, y = p ? p.y : r.top + r.height / 2;
    if (b === 3) wheelHooks.tool?.(x, y, 3); else wheelHooks.project?.(x, y, null as any, 4);
  });
  stage.addEventListener('contextmenu', e => {
    e.preventDefault();
    if (rightClaimed()) return; // a handle's own menu is open
    if (store.prefs.radialRight !== false) return; // the right button opened the project wheel
    const q = stageLocal(e.clientX, e.clientY);
    const id = hitTest(q.x, q.y, { near: true });
    if (id && !store.selection.includes(id)) store.select([id]);
    contextMenu(e);
  });

  // ---------------- drag & drop / paste ----------------
  stage.addEventListener('dragover', e => { e.preventDefault(); stage.classList.add('drop'); });
  stage.addEventListener('dragleave', () => stage.classList.remove('drop'));
  stage.addEventListener('drop', async e => {
    e.preventDefault(); stage.classList.remove('drop');
    const at = store.screenToWorld(stageLocal(e.clientX, e.clientY));
    for (const f of [...(e.dataTransfer?.files || [])]) await io.importFile(f, at);
  });
  window.addEventListener('paste', async e => {
    if ((e.target as HTMLElement).matches?.('input, textarea')) return;
    const items = [...(e.clipboardData?.items || [])];
    const img = items.find(i => i.type.startsWith('image/'));
    if (img) { e.preventDefault(); const f = img.getAsFile(); if (f) await io.importFile(f); return; }
    const txt = e.clipboardData?.getData('text/plain') || '';
    if (/^\s*<svg[\s>]/i.test(txt) || /^\s*<\?xml/.test(txt)) { e.preventDefault(); io.importSVG(txt, 'Pasted SVG'); }
  });

  // ---------------- toasts ----------------
  const toasts = h('div', { class: 'toasts' });
  document.body.append(toasts);
  const toast = (m: string, action?: { label: string; run: () => void }) => {
    const t = h('div', { class: 'toast' }, m, action ? h('button', { class: 'toast-btn', onclick: () => { action.run(); t.remove(); } }, action.label) : null);
    toasts.append(t);
    while (toasts.children.length > 3) toasts.firstElementChild!.remove(); // keep the stack short
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, action ? 7000 : 2200);
  };
  ops.setToast(toast);
  (window as any).tpToast = toast;
  (window as any).tpPalette = palette;
  (window as any).tpShortcuts = shortcutsDialog;

  // initial
  syncTool(); syncZoom(); refreshRow1(); renderProps(); renderLayers(); renderPages();
  return { toast };
}
const applyFill = (p: any) => (i: any) => { if (i.type === 'group') i.children.forEach(applyFill(p)); else if (i.type !== 'image' && i.type !== 'symbol') i.fill = JSON.parse(JSON.stringify(p)); };
const applyStroke = (p: any) => (i: any) => { if (i.type === 'group') i.children.forEach(applyStroke(p)); else if (i.type !== 'image' && i.type !== 'symbol') { i.stroke = JSON.parse(JSON.stringify(p)); if (p.t !== 'none' && !i.sw) i.sw = store.strokeWidth || 2; } };
const setSw = (v: number) => (i: any) => { if (i.type === 'group') i.children.forEach(setSw(v)); else if (i.type !== 'image' && i.type !== 'symbol') { i.sw = v; if (v > 0 && i.stroke.t === 'none') i.stroke = JSON.parse(JSON.stringify(store.stroke.t === 'none' ? { t: 'solid', c: '#000000ff' } : store.stroke)); } };
const hashMemo = new WeakMap<object, { epoch: number; h: number }>();
function hashish(p: any) {
  // unchanged drawing since last time (e.g. just switching costumes): same answer
  const m = hashMemo.get(p); if (m && m.epoch === store.dataEpoch) return m.h;
  const h = hashish0(p); hashMemo.set(p, { epoch: store.dataEpoch, h }); return h;
}
/*
 * Costume thumbnails start as an SVG image of the costume, then are turned into a plain bitmap at the size
 * they're shown. An SVG image may be drawn again whenever its tile repaints (hovering, selecting); for a
 * heavy costume that's hundreds of thousands of points each time, a bitmap is a quick copy.
 */
function bitmapThumb(pageId: string, entry: { key: string; url: string }, thumbCache: Map<string, { key: string; url: string }>) {
  const run = async () => {
    noteBackgroundWork();
    try {
      const img = new Image(); img.src = entry.url; await img.decode();
      if (thumbCache.get(pageId) !== entry) return;
      const d = window.devicePixelRatio || 1, H = Math.round(52 * d * 1.5); // a little sharper than shown
      const w = Math.max(1, Math.round(H * (img.naturalWidth || 4) / (img.naturalHeight || 3))), hh = H;
      const c = document.createElement('canvas'); c.width = w; c.height = hh;
      c.getContext('2d')!.drawImage(img, 0, 0, w, hh);
      const blob: Blob | null = await new Promise(res => c.toBlob(res, 'image/png'));
      if (!blob || thumbCache.get(pageId) !== entry) return;
      const old = entry.url;
      entry.url = URL.createObjectURL(blob);
      document.querySelectorAll<HTMLImageElement>(`img[data-thumb="${CSS.escape(pageId)}"]`).forEach(el => { el.src = entry.url; });
      URL.revokeObjectURL(old);
    } catch { /* stays an SVG image */ }
  };
  const ric = (window as any).requestIdleCallback; if (ric) ric(run, { timeout: 2000 }); else setTimeout(run, 50);
}
function hashish0(p: any) { const s = fastJSON(p.layers); let h2 = 0; for (let i = 0; i < s.length; i += 7) h2 = (h2 * 31 + s.charCodeAt(i)) | 0; return h2; }
void applyPaintsToSelection; void isPressed; void renderDoc; void popover;

// ---------------- command palette ----------------
function fuzzy(q: string, s: string) {
  q = q.toLowerCase(); s = s.toLowerCase();
  if (!q) return 1;
  if (s.includes(q)) return 100 - s.indexOf(q);
  let i = 0, score = 0;
  for (const ch of s) { if (ch === q[i]) { i++; score += 1; } if (i === q.length) return score; }
  return 0;
}
let recentCmds: string[] = [];
function palette() {
  if (document.querySelector('.palette')) return;
  const input = h('input', { class: 'pal-input', placeholder: 'Type a command…', spellcheck: 'false' }) as HTMLInputElement;
  const list = h('div', { class: 'pal-list' });
  let items: typeof commands = []; let idx = 0;
  const render = () => {
    const q = input.value.trim();
    items = commands.filter(c2 => !c2.id.startsWith('nudge')).map(c2 => ({ c2, s: Math.max(fuzzy(q, c2.label), fuzzy(q, c2.cat + ' ' + c2.label) * 0.8) + (recentCmds.includes(c2.id) && !q ? 50 - recentCmds.indexOf(c2.id) : 0) }))
      .filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 60).map(x => x.c2);
    idx = Math.min(idx, items.length - 1);
    list.innerHTML = '';
    items.forEach((c2, i) => {
      const dis = c2.when && !c2.when();
      const row = h('div', { class: 'pal-row' + (i === idx ? ' on' : '') + (dis ? ' dis' : '') }, h('span', { class: 'pal-cat' }, c2.cat), h('span', { class: 'pal-label' }, c2.label), shortcutFor(c2.id) ? h('kbd', null, shortcutFor(c2.id)) : null);
      row.addEventListener('click', () => exec(c2));
      row.addEventListener('pointermove', () => { if (idx !== i) { idx = i; list.querySelectorAll('.pal-row').forEach((r, k) => r.classList.toggle('on', k === idx)); } });
      list.append(row);
    });
  };
  const close = () => { wrap.remove(); };
  const exec = (c2: typeof commands[number]) => { close(); recentCmds = [c2.id, ...recentCmds.filter(x => x !== c2.id)].slice(0, 8); setTimeout(() => run(c2.id)); };
  input.addEventListener('input', () => { idx = 0; render(); });
  input.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowDown') { idx = Math.min(items.length - 1, idx + 1); render(); e.preventDefault(); (list.children[idx] as HTMLElement)?.scrollIntoView({ block: 'nearest' }); }
    if (e.key === 'ArrowUp') { idx = Math.max(0, idx - 1); render(); e.preventDefault(); (list.children[idx] as HTMLElement)?.scrollIntoView({ block: 'nearest' }); }
    if (e.key === 'Enter' && items[idx]) exec(items[idx]);
  });
  const wrap = h('div', { class: 'palette-wrap', onpointerdown: (e: PointerEvent) => { if (e.target === wrap) close(); } }, h('div', { class: 'palette' }, h('div', { class: 'pal-head', html: I.search }, input), list));
  document.body.append(wrap);
  render();
  input.focus();
}

// ---------------- shortcuts dialog (rebindable) ----------------
function shortcutsDialog() {
  const filter = h('input', { class: 'text-in', placeholder: 'Filter…' }) as HTMLInputElement;
  const list = h('div', { class: 'sc-list' });
  let capturing: { id: string; idx: number } | null = null;
  const render = () => {
    const q = filter.value.toLowerCase();
    list.innerHTML = '';
    const cats = [...new Set(commands.map(c2 => c2.cat))];
    for (const cat of cats) {
      const cs = commands.filter(c2 => c2.cat === cat && (c2.label.toLowerCase().includes(q) || keysFor(c2.id).join(' ').includes(q)) && !c2.id.startsWith('nudgeBig'));
      if (!cs.length) continue;
      list.append(h('div', { class: 'sc-cat' }, cat));
      for (const c2 of cs) {
        const ks = keysFor(c2.id);
        const custom = !!store.prefs.keys[c2.id];
        list.append(h('div', { class: 'sc-row' }, h('span', { class: 'sc-label' }, c2.label),
          h('span', { class: 'sc-keys' },
            ...ks.map((k, i) => h('button', { class: 'kchip' + (capturing?.id === c2.id && capturing.idx === i ? ' cap' : ''), 'data-tip': 'Click to rebind · right-click to remove', onclick: () => { capturing = { id: c2.id, idx: i }; render(); }, oncontextmenu: (e: MouseEvent) => { e.preventDefault(); setKeys(c2.id, ks.filter((_, j) => j !== i)); } }, capturing?.id === c2.id && capturing.idx === i ? 'Press keys…' : keyLabel(k))),
            capturing?.id === c2.id && capturing.idx === ks.length ? h('button', { class: 'kchip cap' }, 'Press keys…') : h('button', { class: 'kchip add', 'data-tip': 'Add shortcut', onclick: () => { capturing = { id: c2.id, idx: ks.length }; render(); } }, '+'),
            custom ? h('button', { class: 'kchip reset', 'data-tip': 'Reset to default', onclick: () => { delete store.prefs.keys[c2.id]; store.savePrefs(); store.emit('keys'); render(); } }, '↺') : null)));
      }
    }
  };
  const setKeys = (id: string, ks: string[]) => { store.prefs.keys[id] = ks; store.savePrefs(); store.emit('keys'); render(); };
  const onKey = (e: KeyboardEvent) => {
    if (!capturing) return;
    e.preventDefault(); e.stopPropagation();
    if (e.key === 'Escape') { capturing = null; render(); return; }
    const k = eventKey(e); if (!k) return;
    // remove from any other command first
    for (const c2 of commands) { const ks = keysFor(c2.id); if (ks.includes(k) && c2.id !== capturing.id) store.prefs.keys[c2.id] = ks.filter(x => x !== k); }
    const ks = [...keysFor(capturing.id)]; ks[capturing.idx] = k;
    const id = capturing.id; capturing = null; setKeys(id, ks);
  };
  document.addEventListener('keydown', onKey, true);
  filter.addEventListener('input', render);
  filter.addEventListener('keydown', e => e.stopPropagation());
  render();
  const presetSel = select(store.prefs.keymap || 'default', Object.entries(KEYMAP_PRESETS).map(([v, p]) => ({ v, l: p.label })), v => { applyKeymapPreset(v); render(); });
  modal('Keyboard shortcuts', h('div', { class: 'sc' },
    h('div', { class: 'row sc-top' }, h('span', { class: 'form-label' }, 'Preset'), presetSel, filter, h('button', { class: 'btn small', onclick: () => { applyKeymapPreset('default'); (presetSel as HTMLSelectElement).value = 'default'; render(); } }, 'Reset all')),
    h('div', { class: 'sc-tips' },
      h('span', null, h('kbd', null, 'Hold'), ' a tool key to use it briefly, release to return'),
      h('span', null, 'Double-tap ', h('kbd', null, 'R'), ' / ', h('kbd', null, 'B'), ' / ', h('kbd', null, 'S'), ' to cycle related tools'),
      h('span', null, h('kbd', null, '1'), '…', h('kbd', null, '0'), ' set opacity'),
      h('span', null, h('kbd', null, 'Enter'), ' edit inside · ', h('kbd', null, 'Shift+Enter'), ' go up'),
      h('span', null, h('kbd', null, 'Space'), ' pan · ', h('kbd', null, 'Alt'), '+drag duplicate · ', h('kbd', null, 'Ctrl'), ' while dragging: no snapping')),
    list), [{ label: 'Done', primary: true }], { wide: true, onClose: () => document.removeEventListener('keydown', onKey, true) });
}
function about() {
  modal('About TurboPaint', h('div', { class: 'para' },
    h('p', null, 'TurboPaint is a dedicated vector art editor with the look and feel of the TurboWarp / Scratch paint editor, extended with layers, pages, live shapes, boolean path operations, a shade brush, auto shading, a stack of non-destructive effects, symmetry drawing, and high-resolution export.'),
    h('p', { class: 'hint' }, 'Not affiliated with TurboWarp or the Scratch Foundation.')), [{ label: 'Close', primary: true }]);
}
void segmented;
