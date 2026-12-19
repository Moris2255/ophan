// SPERRE: Ophan startet gesperrt, wenn ein Passwort oder ein Schlüssel eingerichtet ist.
// Entsperren mit Sicherheitsschlüssel (nur antippen), Windows Hello (Fingerabdruck, Gesicht, PIN) oder Passwort.
// Schlüssel und Hello laufen über WebAuthn. Das geht nur unter einem Namen wie „localhost“, nicht unter 127.0.0.1,
// darum hat der Sperrbildschirm eine eigene Seite unter http://localhost:PORT/sperre.html. Nach dem Entsperren
// gibt es einen Einmal-Code, mit dem die App unter 127.0.0.1 ihr Sitzungs-Cookie bekommt.
// Solange gesperrt ist, beantwortet der Server keine /api/-Anfrage der App.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from './util.js';

const FILE = path.join(DATA_DIR, 'sperre.json');
const RP = 'localhost';
const fail = (message, code = 400) => Object.assign(new Error(message), { code });
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const sha = (x) => crypto.createHash('sha256').update(x).digest();
const random = () => b64u(crypto.randomBytes(32));

let data = { password: null, keys: [], autoMin: 15, onWinLock: true, log: [], tries: { failed: 0, level: 0, waitUntil: 0 } };
try { data = { ...data, ...JSON.parse(fs.readFileSync(FILE, 'utf8')) }; } catch { /* noch nicht eingerichtet */ }
const save = () => { fs.mkdirSync(DATA_DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(data, null, 2)); };
export const enabled = () => !!(data.password || data.keys.length);
export function log(what, how = '') {
  data.log = [{ t: Date.now(), what, how }, ...data.log].slice(0, 100);
  save();
}

// ---------- Sitzungen und Einmal-Codes ----------
const sessions = new Set();
const codes = new Map(); // code -> { use: 'enter' | 'setup', until }
const challenges = new Map(); // challenge -> until
const code = (use, ms) => { const c = random(); codes.set(c, { use, until: Date.now() + ms }); return c; };
const take = (c, use, keep = false) => {
  const e = codes.get(c);
  if (!e || e.use !== use || e.until < Date.now()) return false;
  if (!keep) codes.delete(c);
  return true;
};
export const COOKIE = 'ophan_s';
export const cookieOf = (req) => (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
export const allowed = (req) => !enabled() || sessions.has(cookieOf(req));
export function enter(c) { // Einmal-Code gegen Sitzung tauschen
  if (!take(c, 'enter')) return null;
  const s = random();
  sessions.add(s);
  return s;
}
export function lockNow(why = 'locked') {
  if (!enabled()) return false;
  sessions.clear();
  log(why);
  return true;
}
const setupOk = (req) => !enabled() || allowed(req) || take(req.headers['x-setup'] ?? '', 'setup', true);
const needSetup = (req) => { if (!setupOk(req)) throw fail('locked', 401); };

// ---------- CBOR (nur was WebAuthn braucht) und COSE-Schlüssel ----------
export function cbor(buf, pos = 0) {
  const at = () => buf[pos++];
  const len = (info) => {
    if (info < 24) return info;
    const n = 1 << (info - 24), v = buf.readUIntBE(pos, Math.min(n, 6));
    pos += n;
    return v;
  };
  const item = () => {
    const b = at(), type = b >> 5, n = len(b & 31);
    if (type === 0) return n;
    if (type === 1) return -1 - n;
    if (type === 2) { const v = buf.subarray(pos, pos + n); pos += n; return v; }
    if (type === 3) { const v = buf.toString('utf8', pos, pos + n); pos += n; return v; }
    if (type === 4) return Array.from({ length: n }, item);
    if (type === 5) { const m = new Map(); for (let i = 0; i < n; i++) m.set(item(), item()); return m; }
    if (type === 7) return n === 20 ? false : n === 21 ? true : null;
    throw fail('unsupported data from the key');
  };
  const value = item();
  return { value, end: pos };
}
function coseToJwk(m) {
  const kty = m.get(1), alg = m.get(3);
  if (kty === 2 && m.get(-1) === 1) return { alg: alg ?? -7, jwk: { kty: 'EC', crv: 'P-256', x: b64u(m.get(-2)), y: b64u(m.get(-3)) } };
  if (kty === 3) return { alg: alg ?? -257, jwk: { kty: 'RSA', n: b64u(m.get(-1)), e: b64u(m.get(-2)) } };
  if (kty === 1 && m.get(-1) === 6) return { alg: -8, jwk: { kty: 'OKP', crv: 'Ed25519', x: b64u(m.get(-2)) } };
  throw fail('this key type is not supported');
}
function parseAuthData(a) {
  const flags = a[32], out = { rpIdHash: a.subarray(0, 32), up: !!(flags & 1), uv: !!(flags & 4), count: a.readUInt32BE(33) };
  if (flags & 64) { // Schlüssel neu angemeldet: Kennung und öffentlicher Schlüssel stehen mit drin
    const idLen = a.readUInt16BE(53);
    out.credId = a.subarray(55, 55 + idLen);
    out.cose = cbor(a, 55 + idLen).value;
  }
  return out;
}
function checkClient(json, type, origin) {
  const c = JSON.parse(Buffer.from(json, 'base64url').toString('utf8'));
  if (c.type !== type) throw fail('wrong answer from the key');
  if (c.origin !== origin) throw fail('wrong page');
  const until = challenges.get(c.challenge);
  challenges.delete(c.challenge);
  if (!until || until < Date.now()) throw fail('took too long, please try again');
}
const origin = (port) => `http://${RP}:${port}`;

// ---------- Fehlversuche bremsen ----------
// Je 5 Fehlversuche eine Pause, die jedes Mal länger wird (30 s, 2 min, 10 min, 30 min, dann 1 h).
// Steht in sperre.json, ein Neustart der App setzt sie also nicht zurück. Richtig entsperren setzt alles auf null.
export const WAITS = [30, 120, 600, 1800, 3600];
const tries = () => (data.tries = { failed: 0, level: 0, waitUntil: 0, ...data.tries });
const wait = (s) => (s < 120 ? `${s} s` : `${Math.ceil(s / 60)} min`);
function slow() { const left = Math.ceil((tries().waitUntil - Date.now()) / 1000); if (left > 0) throw fail(`too many tries, wait ${wait(left)}`, 429); }
function wrong(how, why) {
  const t = tries();
  t.failed++;
  if (t.failed >= 5) { t.waitUntil = Date.now() + WAITS[Math.min(t.level, WAITS.length - 1)] * 1000; t.level++; t.failed = 0; }
  log('failed', how); // speichert auch die Zähler
  throw fail(why, 403);
}
const good = () => { data.tries = { failed: 0, level: 0, waitUntil: 0 }; };

// ---------- Passwort ----------
const hashPw = (pw, salt) => crypto.scryptSync(pw, Buffer.from(salt, 'base64'), 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString('base64');

// ---------- Was die Sperr-Seite aufruft ----------
export function state(req) {
  const me = setupOk(req);
  return {
    enabled: enabled(), hasPassword: !!data.password, keys: data.keys.map((k) => ({ id: k.id, name: k.name, kind: k.kind, added: k.added })),
    autoMin: data.autoMin, onWinLock: data.onWinLock, log: me ? data.log.slice(0, 40) : [], setup: me,
  };
}
export function challenge() {
  const c = random();
  challenges.set(c, Date.now() + 3 * 60e3);
  return { challenge: c, rpId: RP, allow: data.keys.map((k) => ({ id: k.id, kind: k.kind })) };
}

export function unlock(body, port) {
  slow();
  if (!enabled()) throw fail('nothing to unlock');
  if (body.method === 'password') {
    if (!data.password || typeof body.password !== 'string') wrong('password', 'wrong password');
    const ok = crypto.timingSafeEqual(Buffer.from(hashPw(body.password, data.password.salt), 'base64'), Buffer.from(data.password.hash, 'base64'));
    if (!ok) wrong('password', 'wrong password');
    good();
    log('unlocked', 'password');
    return { code: code('enter', 60e3) };
  }
  const cr = body.credential ?? {}, key = data.keys.find((k) => k.id === cr.id);
  if (!key) wrong('key', 'this key is not set up');
  try { checkClient(cr.clientDataJSON, 'webauthn.get', origin(port)); } catch (err) { wrong(key.name, err.message); }
  const auth = Buffer.from(cr.authenticatorData, 'base64url'), a = parseAuthData(auth);
  if (!a.rpIdHash.equals(sha(RP)) || !a.up) wrong(key.name, 'the key was not touched');
  if (key.kind === 'hello' && !a.uv) wrong(key.name, 'Windows Hello did not confirm you');
  const signed = Buffer.concat([auth, sha(Buffer.from(cr.clientDataJSON, 'base64url'))]);
  const pub = crypto.createPublicKey({ key: key.jwk, format: 'jwk' }), sig = Buffer.from(cr.signature, 'base64url');
  const ok = key.alg === -8 ? crypto.verify(null, signed, pub, sig)
    : crypto.verify('sha256', signed, key.alg === -257 ? { key: pub, padding: crypto.constants.RSA_PKCS1_PADDING } : pub, sig);
  if (!ok) wrong(key.name, 'signature does not match');
  if (key.count && a.count && a.count <= key.count) wrong(key.name, 'this key looks copied (counter)');
  key.count = a.count;
  good();
  log('unlocked', key.name);
  return { code: code('enter', 60e3) };
}

// ---------- Einrichten (nur entsperrt oder mit Einrichtungs-Code) ----------
export function setupCode(req) {
  if (enabled() && !allowed(req)) throw fail('locked', 401);
  return { code: code('setup', 15 * 60e3) };
}
export function registerOptions(req, body) {
  needSetup(req);
  if (!data.password) throw fail('Set a password first, as a backup if the key is lost');
  const kind = body.kind === 'hello' ? 'hello' : 'key';
  return {
    challenge: challenge().challenge, rp: { id: RP, name: 'Ophan' }, user: { id: b64u('ophan-user'), name: 'Ophan', displayName: 'Ophan' },
    algs: [-7, -257, -8], exclude: data.keys.map((k) => k.id), kind,
    attachment: kind === 'hello' ? 'platform' : 'cross-platform', verification: kind === 'hello' ? 'required' : 'discouraged',
  };
}
export function register(req, body, port) {
  needSetup(req);
  const cr = body.credential ?? {}, kind = body.kind === 'hello' ? 'hello' : 'key';
  checkClient(cr.clientDataJSON, 'webauthn.create', origin(port));
  const att = cbor(Buffer.from(cr.attestationObject, 'base64url')).value, a = parseAuthData(att.get('authData'));
  if (!a.rpIdHash.equals(sha(RP)) || !a.up || !a.credId) throw fail('the key did not answer correctly');
  const { alg, jwk } = coseToJwk(a.cose);
  crypto.createPublicKey({ key: jwk, format: 'jwk' }); // prüft, ob der Schlüssel taugt
  const name = String(body.name || (kind === 'hello' ? 'Windows Hello' : 'Security key')).slice(0, 40);
  data.keys.push({ id: b64u(a.credId), name, kind, alg, jwk, count: a.count, added: Date.now() });
  log('key added', name);
  return state(req);
}
export function setPassword(req, body) {
  needSetup(req);
  const pw = String(body.password ?? '');
  if (pw.length < 6) throw fail('The password needs at least 6 characters');
  const salt = crypto.randomBytes(16).toString('base64');
  const first = !enabled();
  data.password = { salt, hash: hashPw(pw, salt) };
  log(first ? 'lock on' : 'password changed');
  return { ...state(req), code: first ? code('enter', 60e3) : undefined }; // die eigene Sitzung bleibt gültig
}
export function removeKey(req, body) {
  needSetup(req);
  const k = data.keys.find((x) => x.id === body.id);
  if (!k) throw fail('not found', 404);
  data.keys = data.keys.filter((x) => x !== k);
  log('key removed', k.name);
  return state(req);
}
export function options(req, body) {
  needSetup(req);
  if ([0, 5, 15, 30, 60].includes(Number(body.autoMin))) data.autoMin = Number(body.autoMin);
  if (typeof body.onWinLock === 'boolean') data.onWinLock = body.onWinLock;
  save();
  return state(req);
}
export function off(req) {
  needSetup(req);
  data.password = null; data.keys = [];
  sessions.clear();
  log('lock off');
  return state(req);
}
export const settings = () => ({ autoMin: data.autoMin, onWinLock: data.onWinLock });
export const enterCode = () => code('enter', 60e3); // nach dem Einrichten direkt zurück in die App
