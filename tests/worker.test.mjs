import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parsePairCode, runOnce, makeAsk, slotEnv} from '../tools/muse-worker.mjs';

const code = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

test('muse worker: pairing code accepts only Apps Script /exec or local dev URLs and a 64-hex secret', () => {
  const s = 'b'.repeat(64);
  assert.deepEqual(parsePairCode(code({u: 'https://script.google.com/macros/s/AKfy_sample-1/exec', s})), {url: 'https://script.google.com/macros/s/AKfy_sample-1/exec', secret: s});
  assert.deepEqual(parsePairCode(code({u: 'http://127.0.0.1:8790/api', s})).url, 'http://127.0.0.1:8790/api');
  for (const bad of [code({u: 'https://evil.example/exec', s}), code({u: 'http://script.google.com/macros/s/x/exec', s}), code({u: 'http://127.0.0.1:8790/api', s: 'short'}), 'not-base64!'])
    assert.throws(() => parsePairCode(bad));
  assert.deepEqual(slotEnv(1), {});
  assert.match(slotEnv(3).MUSE_CONFIG, /muse-slot-3\.json$/);
});

test('muse worker: takes one task, asks Muse, posts the answer; Muse errors are reported as fail; empty queue → false', async () => {
  const sent = [];
  let queue = [{id: 't1', step: 'research', prompt: 'P1'}, {id: 't2', step: 'plan', prompt: 'P2'}];
  const api = async (body) => { sent.push(body); if (body.action === 'next') return {job: queue.shift() || null}; return {status: 'done'}; };
  const ask = async (p) => { if (p === 'P2') throw new Error('Muse quá thời gian trả lời'); return `{"answer":"${p}"}`; };
  const log = () => {};
  assert.equal(await runOnce({api, secret: 's', ask, log}), true);
  assert.equal(await runOnce({api, secret: 's', ask, log}), true);
  assert.equal(await runOnce({api, secret: 's', ask, log}), false);
  assert.deepEqual(sent.filter((x) => x.action !== 'next').map((x) => [x.action, x.id, x.text || x.error]), [['done', 't1', '{"answer":"P1"}'], ['fail', 't2', 'Muse quá thời gian trả lời']]);
  assert.ok(sent.every((x) => x.op === 'videoWorker' && x.secret === 's'));
});

test('muse worker: the bridge call keeps only the answer after the per-call marker and passes the slot config', async () => {
  // Fake bridge: prints older chat history, then the marker line it was asked to start with, then the answer.
  const fake = ['node', '-e', `const p=process.argv[process.argv.indexOf('--ask')+1]; const m=p.match(/exact line (\\S+)/)[1]; console.log('old reply'); console.log(m); console.log('{"ok":"' + (process.env.MUSE_CONFIG||'default').slice(-16) + '"}');`, 'x.js'];
  const ask = makeAsk(fake, 10000, slotEnv(2));
  assert.equal(await ask('hello'), '{"ok":"muse-slot-2.json"}');
  const failing = makeAsk(['node', '-e', 'console.error("Chat input not found"); process.exit(1)', 'x.js'], 10000);
  await assert.rejects(failing('x'), /Cầu nối Muse lỗi \(mã 1\): Chat input not found/);
});
