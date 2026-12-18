// Reiter „Programme“: Liste, Ein- und Ausschalten, Hinzufügen.
import { icon } from '../icons.js';
import { act, errorOf, inApp, isOn, loadPrograms, openWindow, programs, setOn } from '../programs.js';
import { h, iconButton } from '../util.js';

const $ = (id) => document.getElementById(id);
let message = '';

const attempt = (fn) => async () => {
  message = '';
  try { await fn(); } catch (err) { message = err.message; }
  paint();
};
const reload = attempt(loadPrograms);

function row(p) {
  const on = isOn(p), error = errorOf(p);
  const toggle = p.script && iconButton(on ? 'eye' : 'eye-off', on ? 'Ausschalten' : 'Einschalten', attempt(() => setOn(p, !on)), { 'aria-pressed': String(on) });
  toggle?.classList?.add('eye');
  return h('div', { class: `source program${p.script && !on ? ' off' : ''}` },
    h('div', { class: 'source-head' }, icon(p.icon), h('strong', { class: 'name' }, p.name),
      inApp && iconButton('folder-open', 'Ordner öffnen', attempt(() => act('folder', { id: p.id }))), toggle),
    p.description && h('div', { class: 'muted' }, p.description),
    error && h('div', { class: 'error' }, error),
    (p.view || p.start) && h('div', { class: 'program-buttons' },
      p.view && h('button', { class: 'btn', type: 'button', onclick: () => openWindow(p) }, icon('app-window', 14), 'Öffnen'),
      p.start && inApp && h('button', { class: 'btn', type: 'button', onclick: attempt(() => act('start', { id: p.id })) }, icon('play', 14), 'Starten')));
}

function paint() {
  $('program-error').textContent = message;
  $('program-error').hidden = !message;
  $('program-list').replaceChildren(...(programs.length ? programs.map(row) : [h('div', { class: 'empty' }, 'Noch keine Programme')]));
  for (const b of document.querySelectorAll('.only-app')) b.hidden = !inApp;
}

export function initPrograms() {
  const name = h('input', { class: 'field', type: 'text', placeholder: 'Name', maxlength: '60', 'aria-label': 'Name des neuen Programms' });
  const form = h('form', { class: 'key-form', hidden: true, onsubmit: (e) => {
    e.preventDefault();
    if (!name.value.trim()) return;
    attempt(async () => { await act('new', { name: name.value }); name.value = ''; form.hidden = true; await loadPrograms(); })();
  } }, name, h('button', { class: 'btn primary', type: 'submit' }, 'Anlegen'));
  $('program-actions').append(
    h('div', { class: 'program-buttons' },
      h('button', { class: 'btn only-app', type: 'button', title: 'EXE, Skript, Verknüpfung oder HTML-Datei eintragen', onclick: attempt(async () => { if ((await act('add')).ok) await loadPrograms(); }) }, icon('plus', 14), 'Hinzufügen'),
      h('button', { class: 'btn', type: 'button', title: 'Eigenes Skript aus einer Vorlage anlegen', onclick: () => { form.hidden = !form.hidden; if (!form.hidden) name.focus(); } }, icon('file-plus', 14), 'Neu'),
      h('span', { class: 'gap' }),
      h('button', { class: 'icon-btn only-app', type: 'button', title: 'Programme-Ordner öffnen', 'aria-label': 'Programme-Ordner öffnen', onclick: attempt(() => act('folder')) }, icon('folder-open')),
      iconButton('refresh-cw', 'Neu laden', reload)),
    form, h('div', { id: 'program-error', class: 'error', hidden: true }));
  reload();
}
