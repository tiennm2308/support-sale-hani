// gas/Code.gs: login (Google + email code), 48-hour sessions, data save/load. Synthetic accounts only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {loadBackend} from './gas-support.mjs';

const H = 3600000;
function setup() {
  let now = Date.UTC(2099, 0, 10, 3, 0, 0);
  const b = loadBackend({clock: () => now});
  b.tick = (ms) => { now += ms; };
  b.login = () => {
    const s = b.call({op: 'start', idToken: b.idToken('hani@example.com')});
    assert.equal(s.ok, true, JSON.stringify(s));
    const v = b.call({op: 'verify', challengeId: s.challengeId, code: b.lastCode()});
    assert.equal(v.ok, true, JSON.stringify(v));
    return v;
  };
  return b;
}
const data = (n = 1) => ({format: 1, settings: {shopName: 'Hani'}, products: [{id: 'p1', name: 'Sample ' + n}], customers: [], orders: [], templates: []});

test('only the allowed Google account gets a code; others are refused without mail', () => {
  const b = setup();
  const other = b.call({op: 'start', idToken: b.idToken('someone@example.com')});
  assert.deepEqual([other.ok, other.error], [false, 'FORBIDDEN']);
  const bad = b.call({op: 'start', idToken: 'forged-token-0123456789'});
  assert.equal(bad.error, 'GOOGLE_INVALID');
  const wrongAud = b.call({op: 'start', idToken: b.idToken('hani@example.com', {aud: 'other-app'})});
  assert.equal(wrongAud.error, 'GOOGLE_INVALID');
  const unverified = b.call({op: 'start', idToken: b.idToken('hani@example.com', {email_verified: 'false'})});
  assert.equal(unverified.error, 'FORBIDDEN');
  assert.equal(b.mail.length, 0);
  const ok = b.call({op: 'start', idToken: b.idToken('HANI@example.com'.toLowerCase())});
  assert.equal(ok.ok, true);
  assert.equal(b.mail.length, 1);
  assert.equal(b.mail[0].to, 'hani@example.com');
  assert.match(ok.sentTo, /^ha•••@example\.com$/);
  assert.ok(!JSON.stringify(ok).includes(b.lastCode()), 'code never returned to the browser');
});

test('the email code is required, single-use, expires in 10 minutes, and locks after 5 misses', () => {
  const b = setup();
  let s = b.call({op: 'start', idToken: b.idToken('hani@example.com')});
  for (let i = 0; i < 4; i++) assert.equal(b.call({op: 'verify', challengeId: s.challengeId, code: '00000000'}).error, 'CODE_INVALID');
  assert.equal(b.call({op: 'verify', challengeId: s.challengeId, code: '00000000'}).error, 'LOCKED', '5th miss locks');
  assert.equal(b.call({op: 'verify', challengeId: s.challengeId, code: b.lastCode()}).error, 'LOCKED');
  b.tick(16 * 60000);
  s = b.call({op: 'start', idToken: b.idToken('hani@example.com')});
  b.tick(11 * 60000);
  assert.equal(b.call({op: 'verify', challengeId: s.challengeId, code: b.lastCode()}).error, 'CODE_EXPIRED');
  s = b.call({op: 'start', idToken: b.idToken('hani@example.com')});
  const v = b.call({op: 'verify', challengeId: s.challengeId, code: b.lastCode()});
  assert.equal(v.ok, true);
  assert.equal(b.call({op: 'verify', challengeId: s.challengeId, code: b.lastCode()}).error, 'CODE_EXPIRED', 'single use');
});

test('resend cooldown and hourly cap', () => {
  const b = setup();
  assert.equal(b.call({op: 'start', idToken: b.idToken('hani@example.com')}).ok, true);
  assert.equal(b.call({op: 'start', idToken: b.idToken('hani@example.com')}).error, 'COOLDOWN');
  for (let i = 0; i < 4; i++) { b.tick(61000); assert.equal(b.call({op: 'start', idToken: b.idToken('hani@example.com')}).ok, true); }
  b.tick(61000);
  assert.equal(b.call({op: 'start', idToken: b.idToken('hani@example.com')}).error, 'RATE_LIMIT');
  assert.equal(b.mail.length, 5);
});

test('sessions last exactly 48 hours with no renewal; logout ends them', () => {
  const b = setup();
  const v = b.login();
  assert.equal(v.expiresAt - Date.UTC(2099, 0, 10, 3, 0, 0), 48 * H);
  assert.equal(b.call({op: 'status', token: v.token}).authenticated, true);
  b.tick(47 * H);
  assert.equal(b.call({op: 'load', token: v.token}).ok, true, 'still valid at 47h');
  b.tick(H + 1000);
  assert.equal(b.call({op: 'load', token: v.token}).error, 'AUTH_REQUIRED', 'expired after 48h despite use');
  const v2 = b.login();
  assert.equal(b.call({op: 'logout', token: v2.token}).ok, true);
  assert.equal(b.call({op: 'load', token: v2.token}).error, 'AUTH_REQUIRED');
  assert.equal(b.call({op: 'load', token: 'f'.repeat(64)}).error, 'AUTH_REQUIRED');
  assert.ok(![...b.props.values()].some((x) => x.includes(v2.token)), 'tokens stored only as hashes');
});

test('data needs a session, saves with version check and keeps daily backups', () => {
  const b = setup();
  assert.equal(b.call({op: 'save', data: data(), baseVersion: 0}).error, 'AUTH_REQUIRED');
  const {token} = b.login();
  assert.deepEqual(b.call({op: 'load', token}).data, null);
  const s1 = b.call({op: 'save', token, data: data(1), baseVersion: 0});
  assert.equal(s1.version, 1);
  assert.equal(b.call({op: 'save', token, data: data(2), baseVersion: 0}).error, 'CONFLICT');
  assert.equal(b.call({op: 'save', token, data: data(2), baseVersion: 1}).version, 2);
  assert.equal(b.call({op: 'load', token}).data.products[0].name, 'Sample 2');
  assert.equal(b.files.size, 2, 'data file + one backup for the day');
  assert.equal(b.call({op: 'save', token, data: {settings: {}, products: 'x'}, baseVersion: 2}).error, 'BAD_DATA');
  for (let d = 1; d <= 20; d++) { b.tick(24 * H); if (d % 2 === 0) b.login(); }
});

test('rejects malformed requests and reports readiness without leaking the allowed email', () => {
  const b = setup();
  const cfg = b.call({op: 'config'});
  assert.equal(cfg.ready, true);
  assert.ok(!JSON.stringify(cfg).includes('hani@'));
  assert.equal(b.call({op: 'nope'}).error, 'BAD_REQUEST');
  const raw = JSON.parse(b.ctx.doPost({postData: {contents: '{not json'}}).text);
  assert.equal(raw.ok, false);
  b.props.delete('ALLOWED_EMAIL');
  assert.equal(b.call({op: 'start', idToken: 'x'.repeat(30)}).error, 'NOT_READY');
});
