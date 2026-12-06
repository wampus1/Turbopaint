// Edit → Actions → Manage actions: rename, edit the steps of, run or delete recorded actions.
import { store } from '../store';
import { h, checkbox } from './dom';
import { modal } from './dialogs';
import { I } from './icons';
import { actionsList, registerActions, runAction, cmdMap, run, isRecording, Action } from '../commands';

export function actionsDialog() {
  const body = h('div', { class: 'act-dlg' });
  const save = () => { store.savePrefs(); registerActions(); store.emit('prefs'); };
  const render = () => {
    const list = actionsList();
    const card = (a: Action, ai: number) => h('div', { class: 'act-card' },
      h('div', { class: 'row' },
        h('input', { class: 'text-in', value: a.name, onkeydown: (e: KeyboardEvent) => e.stopPropagation(), onchange: (e: Event) => { a.name = (e.target as HTMLInputElement).value || a.name; save(); } }),
        h('button', { class: 'btn small primary', onclick: () => runAction(a) }, 'Run'),
        h('button', { class: 'mini-btn', 'data-tip': 'Delete this action', html: I.trash, onclick: () => { list.splice(ai, 1); save(); render(); } })),
      checkbox(!!a.each, 'Run once for each selected object (each one alone selected)', v => { a.each = v; save(); }),
      h('ol', { class: 'act-steps' }, ...a.steps.map((sid, si) => h('li', null,
        h('span', { class: 'grow' }, cmdMap.get(sid)?.label || sid),
        h('button', { class: 'mini-btn', disabled: si === 0 ? true : undefined, onclick: () => { [a.steps[si - 1], a.steps[si]] = [a.steps[si], a.steps[si - 1]]; save(); render(); } }, '↑'),
        h('button', { class: 'mini-btn', disabled: si === a.steps.length - 1 ? true : undefined, onclick: () => { [a.steps[si + 1], a.steps[si]] = [a.steps[si], a.steps[si + 1]]; save(); render(); } }, '↓'),
        h('button', { class: 'mini-btn', html: I.close, onclick: () => { a.steps.splice(si, 1); if (!a.steps.length) list.splice(ai, 1); save(); render(); } })))));
    body.replaceChildren(
      h('p', { class: 'para dim' }, 'An action replays menu commands in order (as one undo step). Record one with Edit → Actions → Record action, then use any commands: from menus, shortcuts, the command palette or the quick wheels. Actions can get their own shortcut (Help → Keyboard shortcuts) and a slice on any quick wheel.'),
      h('div', { class: 'row' }, h('button', { class: 'btn small', onclick: () => { run('action.record'); render(); } }, isRecording() ? '■ Stop recording' : '● Record action')),
      ...(list.length ? list.map(card) : [h('div', { class: 'hint' }, 'No actions yet.')]));
  };
  render();
  modal('Actions', body, [{ label: 'Done', primary: true }], { wide: true });
}
