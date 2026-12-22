import { LIGHT_PRESETS, applyLightPreset } from './lightpresets';
import { store } from './store';
import * as ops from './ops';
import * as io from './io';
import * as dlg from './ui/dialogs';
import * as pat from './ui/patterns';
// image trace, recolor and warp dialogs are loaded the first time they're used (not at startup)
const art = () => import('./ui/artops');
import * as sym from './ui/symbols';
import * as anim from './ui/anim';
import { fit, zoomAt, zoomTo, zoomToRect, isTyping, requestOverlay, setViewRotation, viewRotation, abortPress } from './canvas';
import { tools, KEvt } from './tools/tool';
import { nudgeStep } from './tools/helpers';
import { drawSub } from './modifiers';
import * as fxb from './ui/fxbuilder';
import { EFFECTS, newEffect } from './effects';
import { viewState } from './render';
import { newLight } from './lightsrc';
/** view checks that live outside the drawing (for menu ticks) */
export const viewChecks = { grey: false };
import { newPage, cloneItem, uid } from './model';
import { shade } from './color';
import { dialStep } from './ui/dial';
import { perspectivePreset } from './tools/detail';
import { patternOntoPlane } from './persppattern';
import { setNodeType, deleteSelectedNodes, directSelectionCount, splitAtSelectedPoints, joinSelectedEnds } from './tools/direct';

export interface Command { id: string; label: string; cat: string; keys: string[]; run: () => void; when?: () => boolean }
export const commands: Command[] = [];
export const cmdMap = new Map<string, Command>();
function add(id: string, label: string, cat: string, keys: string[], run: () => void, when?: () => boolean) {
  const c = { id, label, cat, keys, run, when }; commands.push(c); cmdMap.set(id, c);
}
export function run(id: string) {
  const c = cmdMap.get(id);
  if (c && (!c.when || c.when())) { if (recording && recordable(id)) recording.push(id); c.run(); }
}
// ---------- actions (recorded command sequences) ----------
export interface Action { id: string; name: string; steps: string[]; each?: boolean }
let recording: string[] | null = null;
export const isRecording = () => !!recording;
const recordable = (id: string) => !/^(action\.|app\.|help\.)/.test(id) && id !== 'edit.undo' && id !== 'edit.redo';
export const actionsList = (): Action[] => ((store.prefs as any).actions ||= []);
/** Runs an action: once, or once per selected object; it's undone as one step. */
export function runAction(a: Action) {
  const from = store.undoCount;
  const once = () => { for (const s of a.steps) run(s); };
  if (a.each && store.selection.length > 1) { const ids = store.selection.slice(); for (const id of ids) { if (!store.get(id)) continue; store.select([id]); once(); } }
  else once();
  store.collapseHistory(from, 'Action: ' + a.name);
}
/** Each action is a command too: shortcuts, the command palette, menus and the quick wheels can use it. */
export function registerActions() {
  for (let i = commands.length - 1; i >= 0; i--) if (commands[i].id.startsWith('action.') && commands[i].id !== 'action.record' && commands[i].id !== 'action.manage') { cmdMap.delete(commands[i].id); commands.splice(i, 1); }
  for (const a of actionsList()) add('action.' + a.id, 'Action: ' + a.name, 'Actions', [], () => runAction(a));
  keyIndex = null;
}
function toggleRecording() {
  if (!recording) { recording = []; store.emit('prefs'); (window as any).tpToast?.('Recording an action: use menu commands, shortcuts or the quick wheels, then Stop recording'); return; }
  const steps = recording; recording = null; store.emit('prefs');
  if (!steps.length) { (window as any).tpToast?.('Nothing was recorded'); return; }
  void import('./ui/dialogs').then(m => m.promptDialog('Name this action', `Action ${actionsList().length + 1}`, name => {
    actionsList().push({ id: Math.random().toString(36).slice(2, 8), name: name || 'Action', steps });
    store.savePrefs(); registerActions(); store.emit('prefs');
    (window as any).tpToast?.(`Saved: ${steps.length} step${steps.length > 1 ? 's' : ''}. Find it in Edit → Actions, the command palette and the wheel settings`);
  }));
}
(window as any).tpRun = run;
export const keysFor = (id: string) => (store.prefs.keys[id] ?? cmdMap.get(id)?.keys ?? []);
export function keyLabel(k: string) {
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);
  return k.split('+').map(p => ({ mod: mac ? '⌘' : 'Ctrl', shift: mac ? '⇧' : 'Shift', alt: mac ? '⌥' : 'Alt', arrowleft: '←', arrowright: '→', arrowup: '↑', arrowdown: '↓', delete: 'Del', backspace: '⌫', escape: 'Esc', enter: 'Enter', ' ': 'Space', pageup: 'PgUp', pagedown: 'PgDn', tab: 'Tab' } as Record<string, string>)[p] || p.toUpperCase()).join(mac ? '' : '+');
}
export const shortcutFor = (id: string) => { const k = keysFor(id)[0]; return k ? keyLabel(k) : ''; };

const has = () => store.selection.length > 0;
const hasPaths = () => store.selectedPaths().length > 0;
const two = () => store.selection.length > 1;

// ---------- file ----------
add('file.new', 'New drawing…', 'File', ['mod+alt+n'], () => dlg.sizeDialog('new'));
add('file.open', 'Open…', 'File', ['mod+o'], () => io.openProject());
add('file.save', 'Save project', 'File', ['mod+s'], () => io.saveProject());
add('file.saveAs', 'Save as…', 'File', ['mod+shift+s'], () => io.saveProject(true));
add('file.import', 'Import image / SVG / PDF…', 'File', ['mod+i'], async () => { const fs = await io.pickFile('image/*,.svg,.pdf,.ai', true); for (const f of fs) await io.importFile(f); });
add('file.addFont', 'Add font file…', 'File', [], () => import('./ui/fonts').then(m => m.addFonts()));
add('file.export', 'Export…', 'File', ['mod+e'], () => dlg.exportDialog());
add('file.export1k', 'Quick export PNG 1K', 'File', [], () => dlg.quickExport(1024));
add('file.export2k', 'Quick export PNG 2K', 'File', ['mod+shift+e'], () => dlg.quickExport(2048));
add('file.export3k', 'Quick export PNG 3K', 'File', [], () => dlg.quickExport(3072));
add('file.export4k', 'Quick export PNG 4K', 'File', [], () => dlg.quickExport(4096));
add('file.exportPdf', 'Export PDF (all pages)', 'File', [], () => io.doExport({ format: 'pdf', transparent: false, selectionOnly: false, pages: 'all', quality: 1, padding: 0 }));
add('file.exportSvg', 'Export SVG', 'File', [], () => io.doExport({ format: 'svg', transparent: true, selectionOnly: false, pages: 'current', quality: 1, padding: 0 }));
add('file.copyPng', 'Copy as PNG', 'File', ['mod+shift+c'], () => io.copyAsPNG());
add('page.size', 'Page size…', 'File', [], () => dlg.sizeDialog('page'));
add('page.print', 'Print setup…', 'File', [], () => import('./ui/printui').then(m => m.printDialog()));
add('file.exportPrint', 'Export for print', 'File', [], () => dlg.printExport(), () => !!store.page.print);
add('doc.resolution', 'Project resolution…', 'File', [], () => dlg.resolutionDialog());

// ---------- edit ----------
add('edit.undo', 'Undo', 'Edit', ['mod+z'], () => store.undo());
add('edit.redo', 'Redo', 'Edit', ['mod+shift+z', 'mod+y'], () => store.redo());
add('edit.cut', 'Cut', 'Edit', ['mod+x'], () => ops.cut(), has);
add('edit.copy', 'Copy', 'Edit', ['mod+c'], () => ops.copy(), has);
add('edit.paste', 'Paste', 'Edit', ['mod+v'], () => ops.paste());
add('edit.pasteInPlace', 'Paste in place', 'Edit', ['mod+shift+v'], () => ops.paste(true));
add('edit.duplicate', 'Duplicate', 'Edit', ['mod+d'], () => ops.duplicate(), has);
add('edit.delete', 'Delete', 'Edit', ['delete', 'backspace'], () => { if (store.tool === 'direct' && directSelectionCount()) deleteSelectedNodes(); else ops.del(); });
add('edit.selectAll', 'Select all', 'Edit', ['mod+a'], () => ops.selectAll());
add('edit.deselect', 'Deselect', 'Edit', ['mod+shift+a'], () => store.deselect());
add('edit.invert', 'Invert selection', 'Edit', ['mod+shift+i'], () => ops.invertSelection());
add('edit.sameFill', 'Select same fill', 'Edit', [], () => ops.selectSame('fill'), has);
add('edit.sameStroke', 'Select same outline', 'Edit', [], () => ops.selectSame('stroke'), has);
add('edit.sameColour', 'Select same colour (fill or outline)', 'Edit', [], () => ops.selectSame('colour'), has);
add('edit.sameKind', 'Select same kind of object', 'Edit', [], () => ops.selectSame('kind'), has);
add('edit.sameEffects', 'Select same effects', 'Edit', [], () => ops.selectSame('effects'), has);
add('edit.sameLook', 'Select same appearance (colours, outline, effects…)', 'Edit', [], () => ops.selectSame('look'), has);
add('edit.sameOpacity', 'Select same opacity & blend', 'Edit', [], () => ops.selectSame('opacity'), has);
add('edit.sameName', 'Select same name', 'Edit', [], () => ops.selectSame('name'), has);
add('edit.sameSize', 'Select same size', 'Edit', [], () => ops.selectSame('size'), has);

// ---------- object ----------
add('obj.group', 'Group', 'Object', ['mod+g'], () => ops.group(), has);
add('obj.ungroup', 'Ungroup', 'Object', ['mod+shift+g'], () => ops.ungroup(), has);
add('obj.forward', 'Bring forward', 'Object', ['mod+]'], () => ops.arrange('forward'), has);
add('obj.backward', 'Send backward', 'Object', ['mod+['], () => ops.arrange('backward'), has);
add('obj.front', 'Bring to front', 'Object', ['mod+shift+]'], () => ops.arrange('front'), has);
add('obj.back', 'Send to back', 'Object', ['mod+shift+['], () => ops.arrange('back'), has);
add('obj.flipH', 'Flip horizontal', 'Object', ['shift+h'], () => ops.flip('h'), has);
add('obj.flipV', 'Flip vertical', 'Object', ['shift+v'], () => ops.flip('v'), has);
add('obj.rotCW', 'Rotate 90° clockwise', 'Object', ['shift+r'], () => ops.rotateSelection(90), has);
add('obj.rotCCW', 'Rotate 90° counter-clockwise', 'Object', ['alt+shift+r'], () => ops.rotateSelection(-90), has);
add('obj.lock', 'Lock / unlock', 'Object', ['mod+shift+l', 'mod+l'], () => { const s = store.selected(); const v = !s[0]?.locked; s.forEach(i => (i.locked = v)); if (v) store.selection = []; store.commit(v ? 'Lock' : 'Unlock'); store.emit('selection'); }, has);
add('obj.unlockAll', 'Unlock all', 'Object', ['mod+alt+l'], () => { store.page.layers.forEach(l => l.items.forEach(i => (i.locked = false))); store.commit('Unlock all'); });
add('obj.hide', 'Hide / show', 'Object', ['mod+shift+h'], () => { store.selected().forEach(i => (i.visible = !i.visible)); store.commit('Toggle visibility'); }, has);
add('obj.showAll', 'Show all', 'Object', ['mod+alt+h'], () => { store.page.layers.forEach(l => l.items.forEach(i => (i.visible = true))); store.commit('Show all'); });
add('obj.clip', 'Clip to shape below', 'Object', ['mod+alt+g'], () => ops.toggleClip(), has);
add('obj.clipGroup', 'Make clipping group (top shape masks)', 'Object', ['mod+7'], () => ops.makeClipGroup(), two);
add('obj.repeat', 'Step & repeat…', 'Object', ['mod+alt+d'], () => dlg.repeatDialog(), has);
add('obj.radial', 'Radial repeat…', 'Object', ['mod+alt+r'], () => dlg.repeatDialog(true), has);
add('obj.rasterize', 'Convert to bitmap', 'Object', [], () => ops.rasterizeSelection(2), has);
add('obj.bake', 'Apply transform', 'Object', [], () => ops.bakeTransform(), has);
for (const [k, l, key] of [['left', 'Align left', 'alt+a'], ['hcenter', 'Align horizontal centres', 'alt+h'], ['right', 'Align right', 'alt+d'], ['top', 'Align top', 'alt+w'], ['vcenter', 'Align vertical centres', 'alt+v'], ['bottom', 'Align bottom', 'alt+s']] as const)
  add('align.' + k, l, 'Align', [key], () => ops.align(k), has);
add('align.distH', 'Distribute horizontally', 'Align', ['alt+shift+h'], () => ops.distribute('h'), () => store.selection.length > 2);
add('align.distV', 'Distribute vertically', 'Align', ['alt+shift+v'], () => ops.distribute('v'), () => store.selection.length > 2);
add('align.spacing', 'Distribute with spacing…', 'Align', [], () => dlg.distributeGapDialog(), () => store.selection.length > 1);
add('obj.transformEach', 'Transform each…', 'Object', ['mod+alt+shift+d'], () => dlg.transformEachDialog(), has);
add('align.center', 'Centre on page', 'Align', ['alt+c'], () => { ops.align('hcenter', true); ops.align('vcenter', true); }, has);

// ---------- path ----------
add('path.unite', 'Union (merge shapes or a whole group)', 'Path', ['mod+alt+u'], () => ops.mergeShapes(), ops.canMerge);
add('path.subtract', 'Subtract front', 'Path', ['mod+alt+s'], () => ops.booleanOp('subtract'), two);
add('path.intersect', 'Intersect', 'Path', ['mod+alt+i'], () => ops.booleanOp('intersect'), two);
add('path.exclude', 'Exclude overlap', 'Path', ['mod+alt+x'], () => ops.booleanOp('exclude'), two);
add('path.divide', 'Divide into pieces', 'Path', ['mod+alt+/'], () => ops.booleanOp('divide'), two);
add('path.compound', 'Make compound path', 'Path', ['mod+8'], () => ops.makeCompound(), two);
add('path.break', 'Break apart', 'Path', ['mod+shift+8'], () => ops.breakApart(), hasPaths);
add('path.outline', 'Outline stroke', 'Path', ['mod+shift+o'], () => { if (store.selected().some(i => i.type === 'text')) void ops.textToShapes(); else ops.outlineStroke(); }, () => hasPaths() || store.selected().some(i => i.type === 'text'));
add('path.offset', 'Offset path…', 'Path', ['mod+alt+o'], () => dlg.offsetDialog(), hasPaths);
add('path.simplify', 'Simplify…', 'Path', ['alt+shift+s'], () => dlg.simplifyDialog(), hasPaths);
add('path.smooth', 'Smooth', 'Path', ['alt+shift+m'], () => ops.smooth(), hasPaths);
add('obj.trace', 'Image trace (bitmap to vector)…', 'Object', ['mod+alt+t'], () => { void art().then(m => m.traceDialog()); }, () => store.selected().some(i => i.type === 'image'));
add('color.recolor', 'Recolor artwork…', 'Colour', ['mod+shift+r'], () => { void art().then(m => m.recolorDialog()); });
add('edit.findReplace', 'Find & replace text…', 'Edit', ['mod+f'], () => dlg.findReplaceDialog());
add('text.onPath', 'Text on path (select a text and a path)', 'Object', [], () => ops.textOnPath(), () => store.selected().some(i => i.type === 'text') && store.selected().some(i => i.type === 'path'));
add('text.release', 'Release text from path', 'Object', [], () => ops.releaseTextPath(), () => store.selected().some(i => i.type === 'text' && !!(i as any).onPath));
add('text.title', 'Title style (outline + shadow)', 'Object', [], () => ops.titleStyle(), () => store.selected().some(i => i.type === 'text'));
add('text.toShapes', 'Convert text to shapes', 'Object', [], () => { void ops.textToShapes(); }, () => store.selected().some(i => i.type === 'text'));
add('obj.warp', 'Warp / envelope…', 'Object', ['mod+alt+w'], () => { void art().then(m => m.warpDialog()); }, has);
add('symbol.make', 'Make symbol from selection', 'Symbols', ['mod+alt+k'], () => sym.makeSymbol(), has);
add('symbol.edit', 'Edit symbol', 'Symbols', [], () => sym.editSymbol(), () => store.selected()[0]?.type === 'symbol');
add('symbol.detach', 'Detach instance (make editable copy)', 'Symbols', [], () => sym.detachSymbol(), () => store.selected().some(i => i.type === 'symbol'));
add('path.roundCorners', 'Round corners…', 'Path', ['alt+shift+o'], () => dlg.paramDialog('Round Corners', [{ key: 'r', label: 'Radius', v: 8, min: 0, max: 500, unit: 'px' }], v => ops.roundCorners(v.r)), hasPaths);
add('path.roughen', 'Roughen…', 'Path', [], () => dlg.roughenDialog(), hasPaths);
add('path.zigzag', 'Zig-zag…', 'Path', [], () => dlg.zigzagDialog(), hasPaths);
add('path.flatten', 'Flatten curves', 'Path', [], () => ops.flattenCurves(), hasPaths);
add('path.reverse', 'Reverse direction', 'Path', [], () => ops.reversePath(), hasPaths);
add('path.close', 'Close / open path', 'Path', ['mod+shift+j'], () => ops.toggleClosed(), hasPaths);
add('path.convert', 'Convert shape to path', 'Path', ['mod+shift+p'], () => ops.convertToPath(), hasPaths);
add('path.corner', 'Points: make corner', 'Path', [], () => setNodeType('corner'));
add('path.smoothPts', 'Points: make smooth', 'Path', [], () => setNodeType('smooth'));
add('path.applyMods', 'Apply shape modifiers', 'Path', [], () => {
  const ps = store.selectedPaths().filter(p => p.mods?.length);
  for (const p of ps) { p.sub = drawSub(p); delete p.shape; delete p.mods; }
  if (ps.length) store.commit('Apply modifiers');
}, () => store.selectedPaths().some(p => p.mods?.length));
add('path.splitAt', 'Points: split path here', 'Path', ['alt+x'], () => { if (!splitAtSelectedPoints()) ops.toast('Select points with Reshape first'); }, () => store.tool === 'direct' && directSelectionCount() > 0);
add('path.joinEnds', 'Points: join two ends', 'Path', ['mod+j'], () => { if (!joinSelectedEnds()) ops.toast('Select two end points of open lines with Reshape'); }, () => store.tool === 'direct' && directSelectionCount() === 2);

// ---------- shading ----------
add('shade.auto', 'Auto shade…', 'Shading', ['shift+s', 'mod+shift+k'], () => dlg.autoShadeDialog(), hasPaths);
add('shade.gradient', 'Gradient shade', 'Shading', ['alt+shift+g'], () => ops.gradientShade(), has);
add('shade.cast', 'Cast shadow…', 'Shading', ['alt+shift+c'], () => dlg.castShadowDialog(), has);
add('shade.darker', 'Darken colours (shadow tint)', 'Shading', ['alt+shift+['], () => ops.recolorSelection(c => shade(c, -0.15), 'Darken'), has);
add('shade.lighter', 'Lighten colours (light tint)', 'Shading', ['alt+shift+]'], () => ops.recolorSelection(c => shade(c, 0.15), 'Lighten'), has);
add('shade.blend', 'Blend shapes…', 'Shading', ['mod+alt+b'], () => dlg.paramDialog('Blend Shapes', [{ key: 's', label: 'Steps', v: store.opts.blendSteps, min: 1, max: 100 }], v => { store.opts.blendSteps = Math.max(1, Math.round(v.s)); ops.blendShapes(store.opts.blendSteps); }), () => store.selectedPaths().length > 1);
add('paint.inside', 'Toggle "paint inside" (strokes clip to the object they start on)', 'Shading', ['alt+shift+i'], () => { const q = store.opts as any; q.paintInside = !q.paintInside; store.savePrefs(); store.emit('opts'); ops.toast(q.paintInside ? 'Paint inside: on' : 'Paint inside: off'); });
add('shade.inside', 'Toggle "draw inside selection"', 'Shading', ['alt+i'], () => { store.opts.brushInside = !store.opts.brushInside; store.savePrefs(); store.emit('opts'); });

// ---------- effects ----------
for (const pr of LIGHT_PRESETS) add('fx.preset.' + pr.id, 'Light preset: ' + pr.name, 'Effects', [], () => applyLightPreset(pr.id));
add('view.lightHandles', 'Show light handles', 'View', [], () => { (store.prefs as any).lightHandles = (store.prefs as any).lightHandles === false; store.savePrefs(); store.emit('prefs'); requestOverlay(); });
for (const e of EFFECTS) add('fx.' + e.type, 'Add effect: ' + e.label, 'Effects', [], () => { store.selected().forEach(i => i.fx.push(newEffect(e.type))); store.commit('Add ' + e.label); store.emit('selection'); }, has);
add('pattern.new', 'Quick tile painter…', 'Patterns', [], () => pat.patternEditor(undefined, p => { if (store.selection.length) pat.applyPattern(p); }));
add('pattern.fromSelection', 'Make pattern from selection', 'Patterns', ['mod+alt+p'], () => pat.patternFromSelectionPage(), has);
add('pattern.newPage', 'New pattern page (draw a tile with every tool)', 'Patterns', ['mod+shift+alt+p'], () => pat.newPatternPage());
add('pattern.fromPage', 'Use this costume as a pattern', 'Patterns', [], () => pat.pageToPattern(), () => !store.page.pattern);
add('pattern.stopPage', 'Stop using this costume as a pattern tile', 'Patterns', [], () => pat.stopPagePattern(), () => !!store.page.pattern);
add('pattern.layer', 'Add pattern layer to selection', 'Patterns', ['mod+shift+b'], () => { const ids = pat.addPatternLayer(); if (ids?.length) (window as any).tpToast?.('Pattern layer added. Edit it in Properties → Pattern layers'); }, has);
add('brush.newPage', 'New brush page (draw a tip with every tool)', 'Library', [], () => pat.newBrushPage());
add('brush.fromPage', 'Use this costume as a brush', 'Library', [], () => pat.pageToBrush(), () => !store.page.brush);
add('brush.stopPage', 'Stop using this costume as a brush', 'Library', [], () => pat.stopPageBrush(), () => !!store.page.brush);
add('pattern.back', 'Back to costume', 'Page', ['shift+`'], () => pat.backFromPattern(), () => !!pat.patternReturnPage());
add('brush.fromSelection', 'Make brush tip from selection', 'Library', ['mod+alt+j'], () => pat.brushFromSelection(), has);
add('page.tween', 'Tween to next costume…', 'Page', [], () => dlg.tweenDialog());
add('page.importSheet', 'Import sprite sheet…', 'Page', [], async () => { const [f] = await io.pickFile('image/*'); if (f) dlg.spriteSheetDialog(f); });
add('page.rotationCentre', 'Set rotation centre', 'Page', [], () => store.setTool('rcenter'));
add('page.fromSelection', 'Selection to new costume', 'Page', [], () => ops.selectionToCostume(), has);
add('fx.newCostume', 'New effect costume…', 'Effects', [], () => fxb.newEffectDialog());
add('fx.stackToCostume', 'Turn effects into an effect costume', 'Effects', [], () => fxb.stackToCostume(), () => store.selected().some(i => i.fx.length > 0));
add('obj.blendPath', 'Blend along path', 'Object', [], () => ops.blendAlongPath(), () => store.selection.length === 2);
add('obj.perspPlane', 'Onto perspective plane', 'Object', [], () => ops.onPerspectivePlane(), has);
add('view.perspective', 'Show perspective guides', 'View', ['alt+shift+p'], () => {
  const p = store.page.persp;
  if (!p) { store.setTool('perspective'); ops.toast('Click to add a vanishing point, or pick a 1/2/3-point preset in the tool bar'); return; }
  p.on = !p.on; store.commit(p.on ? 'Show perspective' : 'Hide perspective'); store.emit('opts'); requestOverlay();
});
add('persp.assist', 'Perspective assist (strokes follow the guides)', 'View', ['alt+shift+a'], () => {
  store.opts.perspAssist = !store.opts.perspAssist; store.savePrefs(); store.emit('opts');
  ops.toast(store.opts.perspAssist ? 'Perspective assist on: strokes follow the vanishing points' : 'Perspective assist off');
});
add('obj.patternPersp', 'Pattern in perspective (onto the grid plane)', 'Object', [], () => patternOntoPlane(), () => store.selected().length > 0);
for (const n of [1, 2, 3] as const) add(`persp.p${n}`, `${n}-point perspective`, 'View', [], () => perspectivePreset(n));
add('obj.alongPath', 'Repeat along path…', 'Object', [], () => dlg.alongPathDialog(), () => store.selection.length > 1);
add('obj.stamp', 'Stamp selection', 'Object', [], () => store.setTool('stamp'), has);
add('obj.puppet', 'Puppet warp', 'Object', [], () => store.setTool('puppet'), () => store.selectedPaths().length > 0 || store.selected().some(i => i.type === 'group'));
add('view.rotLeft', 'Turn view left', 'View', ['alt+,'], () => { setViewRotation(Math.round(viewRotation().deg / 15) * 15 - 15); ops.toast(`View ${Math.round(viewRotation().deg)}°`); });
add('view.rotRight', 'Turn view right', 'View', ['alt+.'], () => { setViewRotation(Math.round(viewRotation().deg / 15) * 15 + 15); ops.toast(`View ${Math.round(viewRotation().deg)}°`); });
add('view.rotReset', 'Reset view rotation and flip', 'View', ['alt+0'], () => setViewRotation(0, false));
add('view.flip', 'Flip view horizontally', 'View', ['alt+f'], () => { setViewRotation(viewRotation().deg, !viewRotation().flip); ops.toast(viewRotation().flip ? 'View flipped (the drawing is unchanged)' : 'View flip off'); });
add('action.record', 'Record action / stop recording', 'Actions', [], () => toggleRecording());
add('action.manage', 'Manage actions…', 'Actions', [], () => { void import('./ui/actionsui').then(m => m.actionsDialog()); });
add('app.wheels', 'Customize quick wheels…', 'Edit', [], () => { void import('./ui/wheelprefs').then(m => m.wheelPrefsDialog()); });
add('view.measure', 'Measure', 'View', [], () => store.setTool('measure'));
add('page.toggleLast', 'Switch to previous page', 'Page', ['`'], () => pat.togglePreviousPage());
add('page.makeCostume', 'Make this a normal costume', 'Page', [], () => pat.makeCostume(), () => !pat.isCostume(store.page));
add('fx.clear', 'Clear effects', 'Effects', [], () => { store.selected().forEach(i => (i.fx = [])); store.commit('Clear effects'); store.emit('selection'); }, has);
add('fx.copy', 'Copy appearance', 'Effects', ['mod+alt+c'], () => { const s = store.selected()[0] as any; if (s) appearanceClip = JSON.stringify({ fill: s.fill, stroke: s.stroke, sw: s.sw, fx: s.fx, opacity: s.opacity, blend: s.blend }); }, has);
add('fx.paste', 'Paste appearance', 'Effects', ['mod+alt+v'], () => {
  if (!appearanceClip) return;
  const a = JSON.parse(appearanceClip);
  store.selected().forEach((i: any) => { if (i.type !== 'group' && i.type !== 'image' && i.type !== 'symbol') { if (a.fill) i.fill = a.fill; if (a.stroke) i.stroke = a.stroke; if (a.sw !== undefined) i.sw = a.sw; } i.fx = a.fx.map((e: any) => ({ ...e, id: uid('fx') })); i.opacity = a.opacity; i.blend = a.blend; });
  store.commit('Paste appearance'); store.emit('selection');
}, has);
let appearanceClip = '';

// ---------- layers & pages ----------
add('layer.new', 'New layer', 'Layer', ['mod+shift+n'], () => ops.addLayer());
add('layer.newAdjust', 'New adjustment layer (grade everything below)', 'Layer', [], () => ops.addAdjustmentLayer());
add('layer.duplicate', 'Duplicate layer', 'Layer', [], () => ops.duplicateLayer());
add('layer.delete', 'Delete layer', 'Layer', [], () => ops.deleteLayer());
add('layer.mergeDown', 'Merge layer down', 'Layer', ['mod+alt+e'], () => ops.mergeDown());
add('page.new', 'New page', 'Page', [], () => { const p = newPage('costume' + (store.doc.pages.filter(x => !x.pattern && !x.brush && !x.symbol).length + 1), store.page.w, store.page.h); store.doc.pages.splice(store.pageIdx + 1, 0, p); store.commit('New page'); store.setPage(store.pageIdx + 1); });
add('page.duplicate', 'Duplicate page', 'Page', [], () => {
  const src = store.page; const p = JSON.parse(JSON.stringify(src)); p.id = uid('P'); p.name = src.name + ' copy';
  p.layers.forEach((l: any) => { l.id = uid('L'); l.items = l.items.map((i: any) => cloneItem(i)); });
  store.doc.pages.splice(store.pageIdx + 1, 0, p); store.commit('Duplicate page'); store.setPage(store.pageIdx + 1);
});
add('page.delete', 'Delete page', 'Page', [], () => { if (store.doc.pages.length < 2) return; const gone = store.page.id; store.doc.patterns = (store.doc.patterns || []).filter(p => p.page !== gone); store.doc.pages.splice(store.pageIdx, 1); store.commit('Delete page'); store.setPage(Math.max(0, store.pageIdx - 1)); });
add('anim.onion', 'Onion skin (show neighbouring costumes)', 'Page', ['alt+o'], () => { store.prefs.onion = !store.prefs.onion; store.savePrefs(); store.emit('prefs'); store.live(); });
add('anim.play', 'Play costumes…', 'Page', ['alt+p'], () => anim.playDialog());
add('file.exportSprite3', 'Export Scratch sprite (.sprite3, vector)', 'File', [], () => anim.exportSprite3('svg'));
add('file.exportSprite3Png', 'Export Scratch sprite (.sprite3, bitmap 2×)', 'File', [], () => anim.exportSprite3('png'));
add('file.importSprite3', 'Import Scratch sprite (.sprite3)…', 'File', [], () => anim.importSprite3());
add('file.spriteSheet', 'Export sprite sheet…', 'File', [], () => anim.spriteSheetDialog());
add('page.next', 'Next page', 'Page', ['pagedown'], () => store.setPage(store.pageIdx + 1));
add('page.prev', 'Previous page', 'Page', ['pageup'], () => store.setPage(store.pageIdx - 1));

// ---------- view ----------
add('view.zoomIn', 'Zoom in', 'View', ['mod+=', '='], () => zoomAt(1.25));
add('view.zoomOut', 'Zoom out', 'View', ['mod+-', '-'], () => zoomAt(0.8));
add('view.fit', 'Fit page', 'View', ['mod+0', 'shift+1'], () => fit());
add('view.actual', 'Actual size (100%)', 'View', ['shift+0', 'mod+1'], () => zoomTo(1));
add('view.selection', 'Zoom to selection', 'View', ['shift+2'], () => { const b = store.selectionBounds(); if (b) zoomToRect(b); }, has);
add('view.grid', 'Show grid', 'View', ["'"], () => togglePref('showGrid'));
add('view.snapGrid', 'Snap to grid', 'View', ["shift+'"], () => togglePref('snapGrid'));
add('view.snapObj', 'Smart guides (snap to objects)', 'View', [';'], () => togglePref('snapObjects'));
add('view.snapPixel', 'Snap to pixels', 'View', ['shift+;'], () => togglePref('snapPixel'));
add('view.outline', 'Outline view', 'View', ['mod+shift+y'], () => { togglePref('outlineView'); store.live(); });
// value / readability checks (editor only: exports are unaffected)
add('view.grey', 'Grey values (check light and dark)', 'View', ['alt+g'], () => { const el = document.getElementById('art-stack'); const on = !el?.classList.contains('view-grey'); el?.classList.toggle('view-grey', on); viewChecks.grey = on; store.emit('prefs'); });
add('view.silhouette', 'Silhouette view (check shapes read)', 'View', ['alt+k'], () => { viewState.sil = !viewState.sil; store.live(); store.emit('prefs'); });
add('view.soloOff', 'Stop soloing effect', 'View', [], () => { viewState.solo = ''; store.live(); store.emit('prefs'); }, () => !!viewState.solo);
add('light.add', 'Add light source', 'Effects', [], () => { const l = newLight(store.page); store.commit('Add light source'); store.emit('pages'); ops.toast(`Added “${l.name}”. Set an effect's “Follow light” to it; drag the sun to move every effect that follows it.`); });
add('path.body', 'Make spine body (line → tapered body)', 'Path', [], () => ops.makeSpineBody(), hasPaths);
add('path.bodyScales', 'Scales Along Body…', 'Path', [], () => dlg.bodyScalesDialog(), () => store.selection.length > 0);
add('path.bodyMerge', 'Merge Bodies (one body, blended joins)', 'Path', [], () => ops.mergeBodies());
add('obj.spanGradient', 'Spread one gradient across selection', 'Object', [], () => ops.spanGradient(), () => store.selection.length > 1);
add('gen.ridge', 'New ridge (mountains, skyline)', 'Object', [], () => ops.generateShape('ridge'));
add('gen.cloud', 'New cloud bank', 'Object', [], () => ops.generateShape('cloud'));
add('obj.twin', 'Mirrored Twin (linked)…', 'Object', [], () => dlg.twinDialog(), () => store.selection.length > 0);
add('obj.unlinkTwin', 'Unlink Mirrored Twin', 'Object', [], () => import('./twins').then(t => t.unlinkTwins()), () => store.selection.length > 0);
add('obj.membrane', 'Membrane between bones…', 'Object', [], () => dlg.membraneDialog(), () => store.selection.length > 1);
add('view.rulers', 'Show rulers & guides', 'View', ['mod+r'], () => { store.prefs.rulers = !store.prefs.rulers; store.savePrefs(); store.emit('prefs'); requestOverlay(); });
add('view.printGuides', 'Show print guides (bleed, trim, safe)', 'View', [], () => { togglePref('printGuides'); });
add('view.clearGuides', 'Clear guides', 'View', [], () => { store.page.guides = []; store.commit('Clear guides'); });
add('view.dim', 'Dim outside page', 'View', [], () => { togglePref('dimOutside'); store.live(); });
add('view.panels', 'Toggle side panels', 'View', ['tab', 'mod+\\'], () => { togglePref('dockCollapsed'); });
add('view.uiBigger', 'Larger interface', 'View', ['mod+alt+='], () => { store.prefs.uiScale = Math.min(1.5, Math.round(((store.prefs.uiScale || 1) + 0.05) * 100) / 100); store.savePrefs(); dlg.applyUiScale(); });
add('view.uiSmaller', 'Smaller interface', 'View', ['mod+alt+-'], () => { store.prefs.uiScale = Math.max(0.7, Math.round(((store.prefs.uiScale || 1) - 0.05) * 100) / 100); store.savePrefs(); dlg.applyUiScale(); });
add('view.uiReset', 'Reset interface size & panels', 'View', [], () => { store.prefs.uiScale = 1; store.prefs.dockWidth = 0; store.prefs.pagesWidth = 0; store.savePrefs(); location.reload(); });
add('view.theme', 'Toggle light / dark theme', 'View', [], () => { store.prefs.theme = store.prefs.theme === 'dark' ? 'light' : 'dark'; store.savePrefs(); store.emit('theme'); });

// ---------- colour ----------
add('color.importPalette', 'Import palette (.gpl, .hex, .txt)…', 'Colour', [], async () => {
  const [f] = await io.pickFile('.gpl,.hex,.txt,.pal,text/plain'); if (!f) return;
  const cols = ops.parsePalette(await f.text());
  if (!cols.length) { ops.toast('No colours found in that file'); return; }
  store.doc.swatches = [...new Set([...store.doc.swatches, ...cols])]; store.commit('Import palette'); ops.toast(`${cols.length} colours added to the swatches`);
});
add('color.exportPalette', 'Export swatches as palette (.gpl)', 'Colour', [], () => { if (!store.doc.swatches.length) { ops.toast('No swatches yet'); return; } io.download(`${store.doc.name || 'TurboPaint'} palette.gpl`, ops.paletteGpl(store.doc.name || 'TurboPaint', store.doc.swatches)); });
add('color.paletteFromArt', 'Swatches from colours in use', 'Colour', [], () => { const cols = ops.coloursInUse(); store.doc.swatches = [...new Set([...store.doc.swatches, ...cols])]; store.commit('Swatches from artwork'); ops.toast(`${cols.length} colours from the ${store.selection.length ? 'selection' : 'costume'}`); });
add('color.clearSwatches', 'Clear swatches', 'Colour', [], () => { store.doc.swatches = []; store.commit('Clear swatches'); });
add('color.swap', 'Swap fill and outline', 'Colour', ['x'], () => { [store.fill, store.stroke] = [store.stroke, store.fill]; if (store.fill.t === 'none' && store.stroke.t === 'none') store.stroke = { t: 'solid', c: '#000000ff' }; applyPaintsToSelection(); store.emit('paint'); });
add('color.default', 'Default colours', 'Colour', ['d'], () => { store.fill = { t: 'solid', c: '#9966ffff' }; store.stroke = { t: 'solid', c: '#000000ff' }; store.strokeWidth = 4; store.emit('paint'); });
add('color.noFill', 'No fill', 'Colour', ['/'], () => { store.fill = { t: 'none' }; applyPaintsToSelection(); store.emit('paint'); });

// ---------- tool options ----------
add('brush.bigger', 'Increase brush size', 'Tools', [']'], () => sizeStep(1));
add('brush.smaller', 'Decrease brush size', 'Tools', ['['], () => sizeStep(-1));
add('tool.stronger', 'Increase tool strength', 'Tools', ['.'], () => { if (!dialStep('strength', 1)) (window as any).tpToast?.('This tool has no strength to change'); });
add('tool.weaker', 'Decrease tool strength', 'Tools', [','], () => { if (!dialStep('strength', -1)) (window as any).tpToast?.('This tool has no strength to change'); });
add('brush.symmetry', 'Cycle symmetry mode', 'Tools', ['alt+m'], () => { const m = ['off', 'x', 'y', 'xy', 'radial'] as const; store.opts.symmetry = m[(m.indexOf(store.opts.symmetry) + 1) % m.length]; store.savePrefs(); store.emit('opts'); requestOverlay(); (window as any).tpToast?.('Symmetry: ' + store.opts.symmetry); });
add('tool.prev', 'Previous tool', 'Tools', ['alt+`'], () => { if (store.prevTool) store.setTool(store.prevTool); });

// ---------- nudge ----------
// one step is about a screen pixel at the current zoom (1 px when zoomed out), so close-up edits move by what you see;
// Shift ×10, Ctrl or Alt ×0.1
const nudge = (dx: number, dy: number, m: { shift?: boolean; ctrl?: boolean; alt?: boolean }) => { const s = nudgeStep(m); ops.moveSelection(dx * s, dy * s, 'Nudge'); };
for (const [k, dx, dy] of [['arrowleft', -1, 0], ['arrowright', 1, 0], ['arrowup', 0, -1], ['arrowdown', 0, 1]] as const) {
  add('nudge.' + k, 'Nudge ' + k.slice(5), 'Edit', [k], () => nudge(dx, dy, {}), has);
  add('nudgeFine.' + k, 'Nudge ' + k.slice(5) + ' ×0.1', 'Edit', ['mod+' + k, 'alt+' + k], () => nudge(dx, dy, { ctrl: true }), has);
  add('nudgeBig.' + k, 'Nudge ' + k.slice(5) + ' ×10', 'Edit', ['shift+' + k], () => nudge(dx, dy, { shift: true }), has);
}

// ---------- help ----------
add('pref.returnToSelect', 'Return to Select after clicking empty canvas', 'View', [], () => { store.prefs.returnToSelect = !store.prefs.returnToSelect; store.savePrefs(); store.emit('prefs'); (window as any).tpToast?.('Return to Select: ' + (store.prefs.returnToSelect ? 'on' : 'off')); });
add('app.prefs', 'Preferences…', 'Edit', ['mod+,'], () => dlg.prefsDialog());
add('help.shortcuts', 'Keyboard shortcuts', 'Help', ['shift+/', 'f1'], () => (window as any).tpShortcuts?.());
add('help.palette', 'Command palette', 'Help', ['mod+k', 'mod+/', 'mod+shift+p'], () => (window as any).tpPalette?.());
add('sel.enter', 'Edit inside (enter group / reshape path)', 'Edit', ['enter'], () => {
  const s = store.selected();
  if (s.length === 1 && s[0].type === 'group' && s[0].children.length) { store.scope = s[0].id; store.select(s[0].children.filter(c => !c.clip).map(c => c.id)); }
  else if (s.length && s.every(i => i.type === 'path')) store.setTool('direct');
  else if (s.length === 1 && s[0].type === 'text') (window as any).tpEditText?.(s[0].id);
}, has);
add('sel.parent', 'Select parent group', 'Edit', ['shift+enter'], () => { if (store.scope) { const g = store.scope; const f = store.find(g); store.scope = f && f.path.length ? f.path[f.path.length - 1].id : null; store.select([g]); } });
add('sel.next', 'Select next object (above)', 'Edit', ['alt+]'], () => cycleSelection(1));
add('sel.prev', 'Select previous object (below)', 'Edit', ['alt+['], () => cycleSelection(-1));
add('stroke.thicker', 'Thicker outline', 'Colour', ['shift+]'], () => strokeStep(1));
add('stroke.thinner', 'Thinner outline', 'Colour', ['shift+['], () => strokeStep(-1));
for (let d = 0; d <= 9; d++) add('opacity.' + d, `Opacity ${d === 0 ? 100 : d * 10}%`, 'Colour', [String(d)], () => {
  const v = d === 0 ? 1 : d / 10;
  if (store.selection.length) { store.selected().forEach(i => (i.opacity = v)); store.commit('Opacity'); store.emit('selection'); (window as any).tpToast?.(`Opacity ${Math.round(v * 100)}%`); }
});
add('edit.escape', 'Exit group / deselect', 'Edit', ['escape'], () => { if (store.scope) { const g = store.scope; store.scope = null; store.select([g]); } else store.deselect(); });

// tool commands are added after tools are registered
// Pressing a group's key again cycles through the related tools (like Photoshop's tool groups).
const TOOL_CYCLES: Record<string, string[]> = { rect: ['rect', 'polygon', 'star'], brush: ['brush', 'pencil', 'patternBrush'], shade: ['shade', 'spray'] };
const TOOL_ALIASES: Record<string, string[]> = { shade: ['u'] };
let lastToolTap = { id: '', at: 0 };
export function registerToolCommands() {
  for (const t of Object.values(tools)) {
    const cyc = TOOL_CYCLES[t.id];
    add('tool.' + t.id, 'Tool: ' + t.label + (cyc ? ' (double-tap to cycle)' : ''), 'Tools', [t.key, ...(TOOL_ALIASES[t.id] || [])].filter(Boolean), () => {
      // a quick second tap cycles through related tools; a single tap always picks the main one
      const quick = Date.now() - lastToolTap.at < 700 && lastToolTap.id === t.id;
      lastToolTap = { id: t.id, at: Date.now() };
      if (cyc && quick && cyc.includes(store.tool)) store.setTool(cyc[(cyc.indexOf(store.tool) + 1) % cyc.length]);
      else store.setTool(t.id);
    });
  }
}
function cycleSelection(dir: number) {
  const list = store.scopeContainer().filter(i => i.visible && !i.locked);
  if (!list.length) return;
  const cur = store.selection.length ? list.findIndex(i => i.id === store.selection[store.selection.length - 1]) : -1;
  const next = list[(cur + dir + list.length) % list.length];
  store.select([next.id]);
}
function strokeStep(dir: number) {
  const s = store.selected().filter(i => i.type === 'path' || i.type === 'text') as any[];
  const base = s.length ? s[0].sw : store.strokeWidth;
  const step = base < 2 ? 0.25 : base < 10 ? 1 : 2;
  const v = Math.max(0, Math.round((base + dir * step) * 100) / 100);
  store.strokeWidth = v;
  if (s.length) { s.forEach(i => { i.sw = v; if (v > 0 && i.stroke.t === 'none') i.stroke = { t: 'solid', c: '#000000ff' }; }); store.commit('Outline width'); }
  store.emit('paint'); (window as any).tpToast?.(`Outline ${v} px`);
}

function togglePref(k: 'showGrid' | 'snapGrid' | 'snapObjects' | 'snapPixel' | 'outlineView' | 'dimOutside' | 'dockCollapsed' | 'printGuides') {
  (store.prefs as any)[k] = !store.prefs[k]; store.savePrefs(); store.emit('prefs'); store.live();
}
function sizeStep(dir: number) {
  if (dialStep('size', dir)) return;
  (window as any).tpToast?.('This tool has no size to change');
}
export function applyPaintsToSelection() {
  const sel = store.selected(); if (!sel.length) return;
  const visit = (i: any) => { if (i.type === 'group') i.children.forEach(visit); else if (i.type !== 'image' && i.type !== 'symbol') { i.fill = JSON.parse(JSON.stringify(store.fill)); i.stroke = JSON.parse(JSON.stringify(store.stroke)); } };
  sel.forEach(visit); store.commit('Colour');
}

// ---------- key dispatch ----------
const CODE: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Equal: '=', Minus: '-', Quote: "'", Semicolon: ';', Slash: '/', Backslash: '\\', Comma: ',', Period: '.', Backquote: '`', NumpadAdd: '=', NumpadSubtract: '-' };
export function eventKey(e: KeyboardEvent): string {
  let k = CODE[e.code] || (e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.code.startsWith('Digit') ? e.code.slice(5) : e.key.toLowerCase());
  if (k === 'esc') k = 'escape';
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('mod');
  if (e.altKey) parts.push('alt');
  if (e.shiftKey) parts.push('shift');
  if (['control', 'meta', 'alt', 'shift'].includes(k)) return '';
  parts.push(k);
  return parts.join('+');
}
function normalize(k: string) {
  const ps = k.toLowerCase().split('+'); const key = ps.pop()!;
  const mods = ['mod', 'alt', 'shift'].filter(m => ps.includes(m));
  return [...mods, key].join('+');
}
let keyIndex: Map<string, string> | null = null;
export function rebuildKeyIndex() {
  keyIndex = new Map();
  for (const c of commands) for (const k of keysFor(c.id)) if (k) keyIndex.set(normalize(k), c.id);
}
store.on(w => { if (w === 'keys') rebuildKeyIndex(); });

window.addEventListener('keydown', e => {
  if (document.querySelector('.modal-wrap')) return;
  if (isTyping(e)) return;
  const k = eventKey(e); if (!k) return;
  const t = tools[store.tool];
  const ke: KEvt = { key: e.key, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey || e.metaKey, raw: e };
  if (t?.keydown?.(ke)) { e.preventDefault(); requestOverlay(); return; }
  if (e.key === 'Escape' && abortPress()) { e.preventDefault(); return; }
  if (!keyIndex) rebuildKeyIndex();
  const id = keyIndex!.get(k);
  if (!id) return;
  e.preventDefault();
  if (id.startsWith('tool.')) {
    if (e.repeat) return; // holding a tool key must not keep cycling
    spring = { code: e.code, prev: store.tool, at: Date.now() };
  }
  run(id);
});
// Spring-loaded tools: hold a tool's key, use it, and the previous tool comes back on release.
let spring: { code: string; prev: string; at: number } | null = null;
window.addEventListener('keyup', e => {
  if (!spring || e.code !== spring.code) return;
  const s = spring; spring = null;
  if (Date.now() - s.at > 450 && s.prev !== store.tool && store.prefs.springTools) store.setTool(s.prev);
});

// ---------- keymap presets ----------
export const KEYMAP_PRESETS: Record<string, { label: string; keys: Record<string, string[]> }> = {
  default: { label: 'TurboPaint (default)', keys: {} },
  illustrator: { label: 'Illustrator-style', keys: {
    'tool.rect': ['m'], 'tool.ellipse': ['l'], 'tool.line': ['\\'], 'tool.eraser': ['shift+e'], 'tool.knife': ['shift+k'],
    'tool.blend': ['w'], 'tool.fill': ['k'], 'tool.shade': ['s'], 'tool.spray': ['shift+s'], 'shade.auto': ['mod+shift+k'],
    'obj.lock': ['mod+2'], 'obj.unlockAll': ['mod+alt+2'], 'obj.hide': ['mod+3'], 'obj.showAll': ['mod+alt+3'],
    'obj.clipGroup': ['mod+7'], 'view.outline': ['mod+y'], 'path.compound': ['mod+8'], 'view.grid': ["mod+'"],
  } },
  figma: { label: 'Figma-style', keys: {
    'tool.pencil': ['shift+p'], 'tool.eyedropper': ['i'], 'view.actual': ['shift+0'], 'view.fit': ['shift+1'],
    'obj.lock': ['mod+shift+l'], 'obj.hide': ['mod+shift+h'], 'view.panels': ['mod+\\'], 'help.palette': ['mod+/', 'mod+k'],
    'edit.pasteInPlace': ['mod+shift+v'], 'obj.ungroup': ['mod+shift+g', 'mod+backspace'],
  } },
};
export function applyKeymapPreset(name: string) {
  const p = KEYMAP_PRESETS[name]; if (!p) return;
  store.prefs.keys = JSON.parse(JSON.stringify(p.keys));
  store.prefs.keymap = name;
  // drop the preset's keys from any other command so nothing is bound twice
  const used = new Set(Object.values(p.keys).flat());
  for (const c of commands) if (!p.keys[c.id]) { const ks = c.keys.filter(k => used.has(k)); if (ks.length) store.prefs.keys[c.id] = c.keys.filter(k => !used.has(k)); }
  store.savePrefs(); rebuildKeyIndex(); store.emit('keys');
}
registerActions();
