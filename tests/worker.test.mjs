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

test('muse worker voice slot: fetches the sample, runs the model script, encodes clips, posts base64; only asks for voice tasks', async () => {
  const {makeVoice} = await import('../tools/muse-worker.mjs');
  const {mkdtempSync, writeFileSync} = await import('node:fs');
  const {join} = await import('node:path');
  const {tmpdir} = await import('node:os');
  const d = mkdtempSync(join(tmpdir(), 'fakevoice-'));
  // fake ffmpeg: copies the -i input to the last argument; fake model: writes one wav per line.
  writeFileSync(join(d, 'ffmpeg.mjs'), "import {copyFileSync} from 'node:fs'; const a=process.argv.slice(2); copyFileSync(a[a.indexOf('-i')+1], a[a.length-1]);");
  writeFileSync(join(d, 'model.mjs'), "import {writeFileSync} from 'node:fs'; let s=''; for await (const c of process.stdin) s+=c; const j=JSON.parse(s); const clips=j.lines.map(l=>{const p=j.out+'/scene_'+l.scene+'.wav'; writeFileSync(p, 'wav:'+l.text); return {scene:l.scene, wav:p, seconds:1.5};}); console.log('log line'); console.log(JSON.stringify({clips}));");
  writeFileSync(join(d, 'ffmpeg'), `#!/bin/sh\nexec node ${join(d, 'ffmpeg.mjs')} "$@"\n`, {mode: 0o755});
  writeFileSync(join(d, 'node-py'), `#!/bin/sh\nexec node "$@"\n`, {mode: 0o755});
  const voice = makeVoice({python: join(d, 'node-py'), script: join(d, 'model.mjs'), ffmpeg: join(d, 'ffmpeg'), timeoutMs: 20000});
  const sent = [];
  const api = async (body) => {
    sent.push(body);
    if (body.action === 'next') return {job: sent.filter((x) => x.action === 'next').length === 1 ? {id: 't1', step: 'tts', tts: {lang: 'ja', lines: [{scene: 1, text: 'あ'}, {scene: 2, text: 'い'}]}} : null};
    if (body.action === 'sample') return {audio: Buffer.from('sample').toString('base64'), mime: 'audio/webm'};
    return {status: 'done'};
  };
  assert.equal(await runOnce({api, secret: 's', voice, log: () => {}}), true);
  assert.deepEqual([sent[0].tts, sent[0].only], [true, 'tts']);
  const done = sent.find((x) => x.action === 'done');
  assert.deepEqual(JSON.parse(done.text).clips.map((c) => [c.scene, c.ms, Buffer.from(c.b64, 'base64').toString()]), [[1, 1500, 'wav:あ'], [2, 1500, 'wav:い']]);
});

test('muse worker connect: sends hash + device, prints the code, returns the secret once approved; rejects odd URLs', async () => {
  const {connectWorker} = await import('../tools/muse-worker.mjs');
  const {createHash} = await import('node:crypto');
  const sent = [], logs = [];
  let checks = 0;
  const api = async (b) => { sent.push(b); if (b.action === 'start') return {code: '042917'}; checks++; return {approved: checks >= 2}; };
  const got = await connectWorker({url: 'https://script.google.com/macros/s/AKfy_x/exec', api, device: 'Mac test', log: (m) => logs.push(m), wait: async () => {}});
  assert.match(got.secret, /^[a-f0-9]{64}$/);
  assert.equal(sent[0].hash, createHash('sha256').update('vrw|' + got.secret).digest('hex'));
  assert.ok(sent.every((x) => !JSON.stringify(x).includes(got.secret)), 'secret stays on the Mac');
  assert.match(logs[0], /mã 042 917/);
  await assert.rejects(connectWorker({url: 'https://evil.example/exec', api, wait: async () => {}}), /không hợp lệ/);
});
