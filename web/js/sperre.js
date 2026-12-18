// SPERRBILDSCHIRM und Einrichten der Sperre (server/lock.js).
// Läuft unter http://localhost:PORT, weil Sicherheitsschlüssel und Windows Hello (WebAuthn) keine IP-Adresse mögen.
// Entsperrt: Einmal-Code holen und damit zurück zur App unter 127.0.0.1.
import { icon } from './icons.js';
import { h } from './util.js';
import { lang, t } from './i18n.js';

const $ = (id) => document.getElementById(id);
const setup = new URLSearchParams(location.search).get('setup') ?? '';
const enc = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const dec = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const back = (code) => { location.href = `http://127.0.0.1:${location.port}/api/lock-enter?c=${encodeURIComponent(code)}`; };

async function call(name, body) {
  const r = await fetch(`/api/lock/${name}`, body === undefined ? { headers: { 'X-Setup': setup } }
    : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Setup': setup }, body: JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
}
let state = null, message = '', busy = false;
const say = (m) => { message = m; paint(); };
const keyError = (err) => (err.name === 'NotAllowedError' ? t('Cancelled or timed out. Try again.') : err.name === 'InvalidStateError' ? t('This key is already set up.') : t(err.message));

// ---------- Entsperren ----------
async function withKey() {
  if (busy) return;
  busy = true; say(t('Touch your key or confirm with Windows Hello…'));
  try {
    const c = await call('challenge', {});
    const cred = await navigator.credentials.get({ publicKey: {
      challenge: dec(c.challenge), rpId: c.rpId, timeout: 120_000, userVerification: 'discouraged',
      allowCredentials: c.allow.map((k) => ({ type: 'public-key', id: dec(k.id), transports: k.kind === 'hello' ? ['internal'] : ['usb', 'nfc', 'ble', 'hybrid'] })),
    } });
    const r = cred.response;
    const { code } = await call('unlock', { method: 'key', credential: { id: cred.id, clientDataJSON: enc(r.clientDataJSON), authenticatorData: enc(r.authenticatorData), signature: enc(r.signature) } });
    say(t('Unlocked'));
    back(code);
  } catch (err) { say(keyError(err)); } finally { busy = false; }
}
async function withPassword(pw) {
  try { const { code } = await call('unlock', { method: 'password', password: pw }); say(t('Unlocked')); back(code); } catch (err) { say(t(err.message)); }
}

// ---------- Einrichten ----------
async function addKey(kind) {
  try {
    const o = await call('register-options', { kind });
    say(kind === 'hello' ? t('Confirm with Windows Hello…') : t('Insert your key and touch it…'));
    const cred = await navigator.credentials.create({ publicKey: {
      challenge: dec(o.challenge), rp: o.rp, user: { ...o.user, id: dec(o.user.id) }, timeout: 120_000, attestation: 'none',
      pubKeyCredParams: o.algs.map((alg) => ({ type: 'public-key', alg })), excludeCredentials: o.exclude.map((id) => ({ type: 'public-key', id: dec(id) })),
      authenticatorSelection: { authenticatorAttachment: o.attachment, userVerification: o.verification, residentKey: 'discouraged' },
    } });
    const name = kind === 'hello' ? 'Windows Hello' : `${t('Security key')} ${state.keys.filter((k) => k.kind === 'key').length + 1}`;
    state = await call('register', { kind, name, credential: { id: cred.id, clientDataJSON: enc(cred.response.clientDataJSON), attestationObject: enc(cred.response.attestationObject) } });
    say(t('Added: {name}', { name }));
  } catch (err) { say(keyError(err)); }
}

const WHAT = { unlocked: 'Unlocked', failed: 'Failed attempt', locked: 'Locked', 'auto-locked': 'Locked automatically', 'windows-locked': 'Locked with Windows',
  'key added': 'Key added', 'key removed': 'Key removed', 'lock on': 'Lock turned on', 'password changed': 'Password changed', 'lock off': 'Lock turned off' };
const when = (ms) => new Date(ms).toLocaleString(lang === 'de' ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });

function paintSetup() {
  const s = state, pw = h('input', { class: 'field', type: 'password', autocomplete: 'new-password', placeholder: s.hasPassword ? t('New password') : t('Password (at least 6 characters)'), 'aria-label': t('Password') });
  const auto = h('select', { class: 'field', 'aria-label': t('Lock automatically'), onchange: async () => { state = await call('options', { autoMin: Number(auto.value) }); paint(); } },
    ...[[0, 'Never'], [5, 'after 5 minutes'], [15, 'after 15 minutes'], [30, 'after 30 minutes'], [60, 'after 1 hour']].map(([v, n]) => h('option', { value: v, selected: s.autoMin === v }, t(n))));
  return [
    h('div', { class: 'lock-head' }, icon('lock', 20), h('h1', {}, t('Lock Ophan'))),
    h('p', { class: 'muted' }, s.enabled ? t('Ophan starts locked. Unlock with a key, Windows Hello or the password.') : t('Off. Set a password to turn the lock on, then add keys or Windows Hello.')),
    h('div', { class: 'ai-sub' }, icon('key-round', 14), t('Password')),
    h('form', { class: 'key-form', onsubmit: async (e) => {
      e.preventDefault();
      try { const r = await call('password', { password: pw.value }); state = r; pw.value = ''; say(t(r.code ? 'Lock is on' : 'Password changed')); } catch (err) { say(t(err.message)); }
    } }, pw, h('button', { class: 'btn primary', type: 'submit' }, t(s.hasPassword ? 'Change' : 'Turn on'))),
    h('div', { class: 'ai-sub' }, icon('fingerprint', 14), t('Keys and Windows Hello')),
    ...s.keys.map((k) => h('div', { class: 'watch' }, icon(k.kind === 'hello' ? 'fingerprint' : 'usb', 16),
      h('div', { class: 'watch-text' }, h('strong', {}, k.name), h('div', { class: 'muted' }, t(k.kind === 'hello' ? 'Fingerprint, face or PIN' : 'Insert and touch, no PIN'))),
      h('button', { class: 'icon-btn', type: 'button', title: t('Remove'), 'aria-label': t('Remove'), onclick: async () => { state = await call('remove', { id: k.id }); say(t('Removed')); } }, icon('trash-2', 14)))),
    h('div', { class: 'program-buttons' },
      h('button', { class: 'btn', type: 'button', disabled: !s.hasPassword, onclick: () => addKey('key') }, icon('usb', 14), t('Add security key')),
      h('button', { class: 'btn', type: 'button', disabled: !s.hasPassword, onclick: () => addKey('hello') }, icon('fingerprint', 14), t('Add Windows Hello'))),
    !s.hasPassword && h('p', { class: 'muted' }, t('First a password, as a backup if a key gets lost.')),
    h('div', { class: 'ai-sub' }, icon('lock', 14), t('Lock automatically')),
    h('div', { class: 'key-form' }, auto),
    h('label', { class: 'ai-toggle' }, h('input', { type: 'checkbox', checked: s.onWinLock, onchange: async (e) => { state = await call('options', { onWinLock: e.target.checked }); paint(); } }), h('span', {}, t('Also when Windows is locked'))),
    h('div', { class: 'ai-sub' }, icon('list', 14), t('Log')),
    h('div', { class: 'lock-log' }, ...(s.log.length ? s.log.map((e) => h('div', { class: `lock-row${e.what === 'failed' ? ' bad' : ''}` }, h('span', { class: 'muted' }, when(e.t)), h('span', {}, t(WHAT[e.what] ?? e.what)), h('span', { class: 'muted' }, e.how ? t(e.how) : ''))) : [h('div', { class: 'muted' }, t('Nothing yet'))])),
    h('div', { class: 'program-buttons lock-foot' },
      h('button', { class: 'btn primary', type: 'button', onclick: async () => { try { back((await call('back', {})).code); } catch { location.href = `http://127.0.0.1:${location.port}/`; } } }, t('Back to Ophan')),
      h('span', { class: 'gap' }),
      s.enabled && h('button', { class: 'btn', type: 'button', onclick: async () => { if (!confirm(t('Turn the lock off and remove password and keys?'))) return; state = await call('off', {}); say(t('Lock is off')); } }, t('Turn lock off'))),
  ];
}

function paintLocked() {
  const pw = h('input', { class: 'field', type: 'password', autocomplete: 'current-password', placeholder: t('Password'), 'aria-label': t('Password') });
  return [
    h('img', { src: '/img/logo.svg', alt: '', width: 56, height: 56, class: 'lock-logo' }),
    h('h1', {}, t('Ophan is locked')),
    state.keys.length && h('button', { class: 'btn primary wide', type: 'button', onclick: withKey }, icon('key-round', 16), t('Unlock with key or Windows Hello')),
    h('form', { class: 'key-form', onsubmit: (e) => { e.preventDefault(); if (pw.value) withPassword(pw.value); pw.value = ''; } }, pw, h('button', { class: 'btn', type: 'submit' }, t('Unlock'))),
  ];
}

function paint() {
  const main = $('lock');
  main.classList.toggle('setup', !!state?.setup && !!setup);
  main.replaceChildren(...(state ? (setup && state.setup ? paintSetup() : paintLocked()) : []).filter(Boolean),
    message ? h('div', { class: 'lock-msg', role: 'status' }, message) : '');
}

(async () => {
  try { state = await call('state'); } catch (err) { message = err.message; }
  if (state && !setup && !state.enabled) { location.href = `http://127.0.0.1:${location.port}/`; return; } // nichts zu entsperren
  paint();
  if (state?.keys.length && !setup) withKey(); // Schlüssel einstecken, antippen, fertig
})();
