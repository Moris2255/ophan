import { icon } from '../icons.js';
import { act, errorOf, inApp, isOn, loadPrograms, openWindow, paused, programs, setOn, setPaused } from '../programs.js';
import { h, iconButton } from '../util.js';
import { t } from '../i18n.js';

const $ = (id) => document.getElementById(id);
let message = '';

const attempt = (fn) => async () => {
  message = '';
  try { await fn(); } catch (err) { message = t(err.message); }
  paint();
};
const reload = attempt(loadPrograms);

function row(p) {
  const on = isOn(p), error = t(errorOf(p));
  const toggle = p.script && iconButton(on ? 'eye' : 'eye-off', on ? t('Turn off') : t('Turn on'), attempt(() => setOn(p, !on)), { 'aria-pressed': String(on) });
  toggle?.classList?.add('eye');
  return h('div', { class: `source program${p.script && !on ? ' off' : ''}` },
    h('div', { class: 'source-head' }, icon(p.icon), h('strong', { class: 'name' }, p.name), p.ai && h('span', { class: 'ai-badge', title: t('Made by the AI') }, icon('sparkles', 12)),
      inApp && iconButton('folder-open', t('Open folder'), attempt(() => act('folder', { id: p.id }))), toggle),
    p.description && h('div', { class: 'muted' }, p.description),
    error && h('div', { class: 'error' }, error),
    (p.view || p.start) && h('div', { class: 'program-buttons' },
      p.view && h('button', { class: 'btn', type: 'button', onclick: () => openWindow(p) }, icon('app-window', 14), t('Open')),
      p.start && inApp && h('button', { class: 'btn', type: 'button', onclick: attempt(() => act('start', { id: p.id })) }, icon('play', 14), t('Start'))));
}

export function paint() {
  $('program-error').textContent = message;
  $('program-error').hidden = !message;
  $('program-list').replaceChildren(...(programs.length ? programs.map(row) : [h('div', { class: 'empty' }, t('No add-ons yet'))]));
  for (const b of document.querySelectorAll('.only-app')) b.hidden = !inApp;
}

export function initPrograms() {
  const name = h('input', { class: 'field', type: 'text', placeholder: 'Name', maxlength: '60', 'aria-label': t('Name of the new add-on') });
  const form = h('form', { class: 'key-form', hidden: true, onsubmit: (e) => {
    e.preventDefault();
    if (!name.value.trim()) return;
    attempt(async () => { await act('new', { name: name.value }); name.value = ''; form.hidden = true; await loadPrograms(); })();
  } }, name, h('button', { class: 'btn primary', type: 'submit' }, t('Create')));
  $('program-actions').append(
    h('div', { class: 'program-buttons' },
      h('button', { class: 'btn only-app', type: 'button', title: t('Add an EXE, script, shortcut or HTML file'), onclick: attempt(async () => { if ((await act('add')).ok) await loadPrograms(); }) }, icon('plus', 14), t('Add')),
      h('button', { class: 'btn', type: 'button', title: t('Create your own script from a template'), onclick: () => { form.hidden = !form.hidden; if (!form.hidden) name.focus(); } }, icon('file-plus', 14), t('New')),
      h('span', { class: 'gap' }),
      h('button', { class: 'icon-btn only-app', type: 'button', title: t('Open add-ons folder'), 'aria-label': t('Open add-ons folder'), onclick: attempt(() => act('folder')) }, icon('folder-open')),
      iconButton('refresh-cw', t('Reload'), reload)),
    paused() ? h('div', { id: 'program-paused', class: 'key-form' }, h('span', { class: 'name' }, t('Add-ons are paused')), h('button', { class: 'btn primary', type: 'button', onclick: () => setPaused(false) }, t('Turn on')))
      : h('div', { class: 'muted', id: 'program-hint' }, t('Something looks wrong? Ctrl + Shift + A pauses all add-ons.')),
    form, h('div', { id: 'program-error', class: 'error', hidden: true }));
  reload();
}
