// Sperre: Passwort, Sicherheitsschlüssel (mit einem nachgebauten Schlüssel), Protokoll, Ausschalten.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

process.env.OPHAN_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'ophan-sperre-'));
const lock = await import('../server/lock.js');
const PORT = 4173, sha = (x) => crypto.createHash('sha256').update(x).digest(), b64u = (b) => Buffer.from(b).toString('base64url');
const req = (cookie, setup) => ({ headers: { ...(cookie && { cookie: `${lock.COOKIE}=${cookie}` }), ...(setup && { 'x-setup': setup }) } });

// Winziger CBOR-Schreiber, genug für einen Test-Schlüssel
function cbor(v) {
  const head = (type, n) => (n < 24 ? Buffer.from([(type << 5) | n]) : n < 256 ? Buffer.from([(type << 5) | 24, n]) : Buffer.from([(type << 5) | 25, n >> 8, n & 255]));
  if (Number.isInteger(v)) return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === 'string') return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  const e = [...(v instanceof Map ? v : Object.entries(v))];
  return Buffer.concat([head(5, e.length), ...e.flatMap(([k, x]) => [cbor(k), cbor(x)])]);
}
// Nachgebauter Sicherheitsschlüssel
function fakeKey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' }), id = crypto.randomBytes(16);
  let count = 0;
  const client = (type, challenge) => Buffer.from(JSON.stringify({ type, challenge, origin: `http://localhost:${PORT}` }));
  return {
    create(challenge) {
      const cose = cbor(new Map([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, 'base64url')], [-3, Buffer.from(jwk.y, 'base64url')]]));
      const len = Buffer.alloc(2); len.writeUInt16BE(id.length);
      const auth = Buffer.concat([sha('localhost'), Buffer.from([0x41]), Buffer.alloc(4), Buffer.alloc(16), len, id, cose]);
      return { id: b64u(id), clientDataJSON: b64u(client('webauthn.create', challenge)), attestationObject: b64u(cbor({ fmt: 'none', attStmt: {}, authData: auth })) };
    },
    get(challenge, { touched = true, at = count + 1 } = {}) {
      count = at;
      const c = Buffer.alloc(4); c.writeUInt32BE(count);
      const auth = Buffer.concat([sha('localhost'), Buffer.from([touched ? 1 : 0]), c]), cd = client('webauthn.get', challenge);
      return { id: b64u(id), clientDataJSON: b64u(cd), authenticatorData: b64u(auth), signature: b64u(crypto.sign('sha256', Buffer.concat([auth, sha(cd)]), privateKey)) };
    },
  };
}
const throwsCode = (fn, code) => assert.throws(fn, (e) => e.code === code);

test('Sperre: aus bis ein Passwort gesetzt ist, dann Passwort, Schlüssel ohne PIN, Protokoll, Ausschalten', () => {
  assert.equal(lock.enabled(), false);
  assert.equal(lock.allowed(req()), true);
  throwsCode(() => lock.setPassword(req(), { password: '123' }), 400);
  throwsCode(() => lock.registerOptions(req(), { kind: 'key' }), 400); // erst Passwort
  const on = lock.setPassword(req(), { password: 'geheim123' });
  assert.equal(lock.enabled(), true);
  const s = lock.enter(on.code);
  assert.ok(s && lock.allowed(req(s)) && !lock.allowed(req()));
  throwsCode(() => lock.setPassword(req(), { password: 'fremd1234' }), 401); // gesperrt: niemand ändert was
  throwsCode(() => lock.unlock({ method: 'password', password: 'falsch' }, PORT), 403);
  assert.equal(lock.enter(lock.unlock({ method: 'password', password: 'geheim123' }, PORT).code) !== null, true);

  const key = fakeKey(), o = lock.registerOptions(req(s), { kind: 'key' });
  assert.equal(o.verification, 'discouraged'); // nur antippen, kein PIN
  lock.register(req(s), { kind: 'key', name: 'Schlüssel 1', credential: key.create(o.challenge) }, PORT);
  assert.equal(lock.state(req(s)).keys.length, 1);

  lock.lockNow();
  assert.equal(lock.allowed(req(s)), false); // Sperren wirft alle Sitzungen raus
  const ok = lock.unlock({ method: 'key', credential: key.get(lock.challenge().challenge) }, PORT);
  assert.ok(lock.enter(ok.code));
  throwsCode(() => lock.unlock({ method: 'key', credential: key.get(lock.challenge().challenge, { touched: false }) }, PORT), 403);
  throwsCode(() => lock.unlock({ method: 'key', credential: key.get('ausgedacht') }, PORT), 403); // nicht vom Server
  throwsCode(() => lock.unlock({ method: 'key', credential: key.get(lock.challenge().challenge, { at: 1 }) }, PORT), 403); // Zähler zurück = Kopie
  assert.equal(lock.enter(ok.code), null); // Code nur einmal

  const setup = lock.setupCode(req(lock.enter(lock.unlock({ method: 'password', password: 'geheim123' }, PORT).code))).code;
  const log = lock.state(req(null, setup)).log.map((e) => e.what);
  for (const w of ['lock on', 'unlocked', 'failed', 'key added', 'locked']) assert.ok(log.includes(w), w);
  assert.deepEqual(lock.state(req()).log, []); // Protokoll nur entsperrt
  lock.off(req(null, setup));
  assert.equal(lock.enabled(), false);
  assert.ok(JSON.parse(fs.readFileSync(path.join(process.env.OPHAN_DATA, 'sperre.json'), 'utf8')).log.length > 5);
});

test('Sperre: Fehlversuche bremsen immer länger, auch nach einem Neustart', async () => {
  const s = lock.setPassword(req(), { password: 'geheim123' });
  if (s.code) lock.enter(s.code);
  for (let i = 0; i < 5; i++) assert.throws(() => lock.unlock({ method: 'password', password: 'falsch' }, PORT), (e) => e.code === 403);
  assert.throws(() => lock.unlock({ method: 'password', password: 'geheim123' }, PORT), (e) => e.code === 429 && /30 s/.test(e.message));
  const saved = JSON.parse(fs.readFileSync(path.join(process.env.OPHAN_DATA, 'sperre.json'), 'utf8')).tries;
  assert.equal(saved.level, 1);
  assert.ok(saved.waitUntil > Date.now() + 25_000);
  const again = await import('../server/lock.js?neustart'); // App neu gestartet: die Pause gilt weiter
  assert.throws(() => again.unlock({ method: 'password', password: 'geheim123' }, PORT), (e) => e.code === 429);
  assert.deepEqual(lock.WAITS, [30, 120, 600, 1800, 3600]);
});
