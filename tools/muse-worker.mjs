#!/usr/bin/env node
// Muse worker for the video studio. Runs on the owner's Mac: takes queued video tasks (trend research, coordinator,
// segments, final merge, voice / shots / sound / post) from the Hani backend, asks Muse through the local
// muse-web-mcp bridge (the Muse web chat in its own logged-in Chrome profile; this script never reads cookies or
// tokens), and posts the answer back.
//
// Parallel: one bridge profile = one Muse chat at a time. Each extra "slot" is its own Chrome profile (its own
// MUSE_CONFIG), logged in once; the worker then runs one task per slot at the same time.
//
//   node tools/muse-worker.mjs --connect <API URL>   once: ask to connect; approve it on the page (Tạo video), then it runs
//   node tools/muse-worker.mjs --pair <code>   (older way) save the pairing code shown on the page
//   node tools/muse-worker.mjs                  run (polls every 10 s; Ctrl+C to stop)
//   node tools/muse-worker.mjs --once           take at most one task, then exit
//   node tools/muse-worker.mjs --setup-slots 3  prepare 3 slots (prints the one-time Muse login for each new one)
//   node tools/muse-worker.mjs --slots 3        run 3 tasks in parallel (default: the slots prepared)
//   node tools/muse-worker.mjs --voice          also run the voice clone (one task at a time, CPU heavy):
//        tools/voice_clone.py with Fun-CosyVoice3 in ~/AI-Workspace/tools/voice-clone (see README), plus ffmpeg
//
// The pairing code is kept in ~/.config/support-sale-hani/muse-worker.json (mode 600), never in the repo.
// It is not a LaunchAgent: start it yourself when you want Muse to work.
// MUSE_CMD='["/path/python","/path/server.py"]' overrides the bridge command (tests use a fake).
import {spawn} from 'node:child_process';
import {readFileSync, writeFileSync, mkdirSync, chmodSync, mkdtempSync, rmSync, existsSync} from 'node:fs';
import {homedir, tmpdir, hostname} from 'node:os';
import {createHash, randomBytes} from 'node:crypto';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const CONFIG_DIR = join(homedir(), '.config', 'support-sale-hani');
const CONFIG = process.env.HANI_WORKER_CONFIG || join(CONFIG_DIR, 'muse-worker.json');
const slotConfig = (k) => join(CONFIG_DIR, `muse-slot-${k}.json`);
const MAX_SLOTS = 6;
const BRIDGE = join(homedir(), 'AI-Workspace', 'muse-web-mcp');
const DEFAULT_CMD = [join(BRIDGE, '.venv', 'bin', 'python'), join(BRIDGE, 'server.py')];
const POLL_MS = 10_000;
const HERE = dirname(fileURLToPath(import.meta.url));
const VOICE_HOME = join(homedir(), 'AI-Workspace', 'tools', 'voice-clone');
const VOICE = {
  python: process.env.VOICE_PY || join(VOICE_HOME, '.venv', 'bin', 'python'),
  script: process.env.VOICE_SCRIPT || join(HERE, 'voice_clone.py'),
  ffmpeg: process.env.FFMPEG || '/usr/local/bin/ffmpeg',
  timeoutMs: 35 * 60_000,
};
const MIME_EXT = {'audio/webm': 'webm', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/aac': 'aac', 'audio/ogg': 'ogg', 'audio/wav': 'wav', 'audio/mpeg': 'mp3'};

function run(cmd, args, {input, timeoutMs = 120_000, env} = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {stdio: ['pipe', 'pipe', 'pipe'], env: Object.assign({}, process.env, env)});
    let out = '', err = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { err += c; });
    const timer = setTimeout(() => { child.kill('SIGTERM'); reject(new Error(`${cmd.split('/').pop()} quá thời gian`)); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => { clearTimeout(timer); code === 0 ? resolve(out) : reject(new Error(`${cmd.split('/').pop()} lỗi (mã ${code}): ${err.trim().split('\n').slice(-2).join(' ').slice(0, 200)}`)); });
    child.stdin.end(input || '');
  });
}
export function voiceAvailable(v = VOICE) { return existsSync(v.python) && existsSync(v.script) && existsSync(v.ffmpeg); }
/** Voice clone task: fetch the user's sample, run the local model, return {clips: [{scene, ms, b64 (AAC)}]} as text. */
export function makeVoice(v = VOICE) {
  return async (job, api, secret) => {
    const dir = mkdtempSync(join(tmpdir(), 'hani-voice-'));
    try {
      const smp = await api({op: 'videoWorker', secret, action: 'sample', id: job.id});
      const raw = join(dir, 'sample.' + (MIME_EXT[smp.mime] || 'webm')), wav = join(dir, 'sample.wav');
      writeFileSync(raw, Buffer.from(smp.audio, 'base64'));
      await run(v.ffmpeg, ['-loglevel', 'error', '-y', '-i', raw, '-t', '20', '-ar', '16000', '-ac', '1', wav]);
      const res = JSON.parse((await run(v.python, [v.script], {input: JSON.stringify({sample: wav, out: dir, lang: job.tts.lang, lines: job.tts.lines}), timeoutMs: v.timeoutMs})).trim().split('\n').pop());
      const clips = [];
      for (const c of res.clips) {
        const m4a = c.wav.replace(/\.wav$/, '.m4a');
        await run(v.ffmpeg, ['-loglevel', 'error', '-y', '-i', c.wav, '-c:a', 'aac', '-b:a', '40k', '-ac', '1', m4a]);
        clips.push({scene: c.scene, ms: Math.round(c.seconds * 1000), b64: readFileSync(m4a).toString('base64')});
      }
      return JSON.stringify({clips});
    } finally { rmSync(dir, {recursive: true, force: true}); }
  };
}
const MUSE_TIMEOUT_MS = 8 * 60_000;

/** Pairing code (base64url JSON {u, s}) → {url, secret}. Only Apps Script /exec URLs, or the local dev server. */
export function parsePairCode(code) {
  let d;
  try { d = JSON.parse(Buffer.from(String(code).trim(), 'base64url').toString('utf8')); } catch { throw new Error('Mã kết nối không đọc được. Sao chép lại từ trang Tạo video.'); }
  const url = String(d && d.u || ''), secret = String(d && d.s || '');
  const ok = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url) || /^http:\/\/(127\.0\.0\.1|localhost):\d+\/api$/.test(url);
  if (!ok || !/^[a-f0-9]{64}$/.test(secret)) throw new Error('Mã kết nối không hợp lệ.');
  return {url, secret};
}

const API_URL = /^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$|^http:\/\/(127\.0\.0\.1|localhost):\d+\/api$/;
/** TV-style connect: own secret, only its hash leaves the Mac; waits until a signed-in user approves on the page. */
export async function connectWorker({url, api, device = 'Mac ' + hostname().split('.')[0], log = console.log, wait = (ms) => new Promise((r) => setTimeout(r, ms)), timeoutMs = 15 * 60_000}) {
  if (!API_URL.test(String(url))) throw new Error('Địa chỉ máy chủ không hợp lệ (cần URL /exec của Apps Script).');
  const secret = randomBytes(32).toString('hex'), hash = createHash('sha256').update('vrw|' + secret).digest('hex');
  const {code} = await api({op: 'videoWorkerClaim', action: 'start', hash, device});
  log(`Mở trang Tạo video trên web Hani và bấm "Đồng ý kết nối" (mã ${code.slice(0, 3)} ${code.slice(3)}, máy "${device}").`);
  for (const t0 = Date.now(); Date.now() - t0 < timeoutMs;) {
    await wait(4000);
    if ((await api({op: 'videoWorkerClaim', action: 'check', hash})).approved) return {url, secret};
  }
  throw new Error('Hết 15 phút chưa được đồng ý. Chạy lại lệnh kết nối.');
}
function saveConfig(cfg) {
  mkdirSync(dirname(CONFIG), {recursive: true, mode: 0o700});
  writeFileSync(CONFIG, JSON.stringify(cfg), {mode: 0o600}); chmodSync(CONFIG, 0o600);
}

export function makeApi(url, fetchImpl = fetch) {
  return async (body) => {
    const res = await fetchImpl(url, {method: 'POST', headers: {'Content-Type': 'text/plain;charset=utf-8'}, body: JSON.stringify(body), redirect: 'follow'});
    const text = await res.text();
    let d; try { d = JSON.parse(text); } catch { throw Object.assign(new Error(`Máy chủ trả lời lạ (HTTP ${res.status}).`), {code: 'SERVER'}); }
    if (!d.ok) throw Object.assign(new Error(d.message || d.error), {code: d.error});
    return d;
  };
}

/** Ask Muse through the bridge. A per-call marker keeps only this answer (the web chat keeps history). */
export function makeAsk(cmd = DEFAULT_CMD, timeoutMs = MUSE_TIMEOUT_MS, env = {}) {
  return (prompt) => new Promise((resolve, reject) => {
    const marker = `HANI-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    const child = spawn(cmd[0], [...cmd.slice(1), '--ask', `Begin your reply with the exact line ${marker}\n\n${prompt}`],
      {cwd: dirname(cmd[cmd.length - 1]), stdio: ['ignore', 'pipe', 'pipe'], detached: true, env: Object.assign({}, process.env, env)});
    let out = '';
    child.stdout.on('data', (c) => { out += c; });
    child.stderr.on('data', (c) => { out += c; });
    const timer = setTimeout(() => { try { process.kill(-child.pid, 'SIGTERM'); } catch { child.kill('SIGTERM'); } reject(new Error('Muse quá thời gian trả lời')); }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(`Không chạy được cầu nối Muse: ${e.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`Cầu nối Muse lỗi (mã ${code}): ${out.trim().slice(-160)}`));
      resolve(out.includes(marker) ? out.slice(out.lastIndexOf(marker) + marker.length).trim() : out.trim());
    });
  });
}

/** Take one task; returns false when the queue is empty. Prompts and answers are not logged (they hold the profile). */
export async function runOnce({api, secret, ask, voice, log = console.log, slot = 1}) {
  const r = await api(Object.assign({op: 'videoWorker', secret, action: 'next'}, voice ? {tts: true, only: 'tts'} : {}));
  if (!r.job) return false;
  const t0 = Date.now();
  log(`[slot ${slot}] → ${r.job.step} ${r.job.id}: ${r.job.step === 'tts' ? 'tạo giọng nhân bản (vài phút)…' : 'hỏi Muse…'}`);
  let text;
  try { text = r.job.step === 'tts' ? await voice(r.job, api, secret) : await ask(r.job.prompt); } catch (e) {
    log(`[slot ${slot}] ✗ ${r.job.id}: ${e.message}`);
    await api({op: 'videoWorker', secret, action: 'fail', id: r.job.id, error: String(e.message).slice(0, 200)});
    return true;
  }
  const done = await api({op: 'videoWorker', secret, action: 'done', id: r.job.id, text});
  log(`[slot ${slot}] ${done.status === 'done' ? '✓' : '✗'} ${r.job.id}: ${done.status} sau ${Math.round((Date.now() - t0) / 1000)} giây (${text.length} ký tự)`);
  return true;
}

function readConfig() {
  try { return JSON.parse(readFileSync(CONFIG, 'utf8')); } catch { return null; }
}

/** Slot k ≥ 2: a copy of the bridge config with its own Chrome profile. Returns the env for that slot. */
export function slotEnv(k) { return k <= 1 ? {} : {MUSE_CONFIG: slotConfig(k)}; }
function setupSlots(n) {
  const base = JSON.parse(readFileSync(join(BRIDGE, 'config.json'), 'utf8'));
  mkdirSync(CONFIG_DIR, {recursive: true, mode: 0o700});
  const cfg = readConfig() || {};
  for (let k = 2; k <= n; k++) {
    writeFileSync(slotConfig(k), JSON.stringify(Object.assign({}, base, {profile_dir: `~/.muse-web-mcp/chrome-profile-${k}`}), null, 2), {mode: 0o600});
    console.log(`Slot ${k}: đăng nhập Muse một lần:\n  MUSE_CONFIG=${slotConfig(k)} ${DEFAULT_CMD.join(' ')} --login`);
  }
  if (cfg.url) writeFileSync(CONFIG, JSON.stringify(Object.assign(cfg, {slots: n})), {mode: 0o600});
  console.log(`Xong: ${n} slot (slot 1 dùng profile Muse hiện có). Chạy: node tools/muse-worker.mjs`);
}

async function main(argv) {
  const ns = argv.indexOf('--setup-slots');
  if (ns >= 0) return setupSlots(Math.max(1, Math.min(MAX_SLOTS, Number(argv[ns + 1]) || 1)));
  const i = argv.indexOf('--pair');
  if (i >= 0) {
    const p = parsePairCode(argv[i + 1] || '');
    mkdirSync(dirname(CONFIG), {recursive: true, mode: 0o700});
    writeFileSync(CONFIG, JSON.stringify(p), {mode: 0o600}); chmodSync(CONFIG, 0o600);
    await makeApi(p.url)({op: 'videoWorker', secret: p.secret, action: 'ping'});
    console.log(`Đã kết nối. Lưu ở ${CONFIG}. Chạy: node tools/muse-worker.mjs`);
    return;
  }
  const ci = argv.indexOf('--connect');
  if (ci >= 0) {
    const url = argv[ci + 1] || '';
    const got = await connectWorker({url, api: makeApi(url)});
    saveConfig(Object.assign(readConfig() || {}, got));
    console.log(`Đã kết nối. Lưu ở ${CONFIG}.`);
  }
  const cfg = readConfig();
  if (!cfg) { console.error('Chưa kết nối. Trên trang Tạo video bấm "Kết nối Muse", rồi chạy: node tools/muse-worker.mjs --pair <mã>'); process.exit(2); }
  const cmd = process.env.MUSE_CMD ? JSON.parse(process.env.MUSE_CMD) : DEFAULT_CMD;
  const api = makeApi(cfg.url);
  const si = argv.indexOf('--slots');
  const slots = Math.max(1, Math.min(MAX_SLOTS, Number(si >= 0 ? argv[si + 1] : cfg.slots) || 1));
  const ctx = (k) => ({api, secret: cfg.secret, ask: makeAsk(cmd, MUSE_TIMEOUT_MS, slotEnv(k)), slot: k});
  const withVoice = argv.includes('--voice');
  if (withVoice && !voiceAvailable()) { console.error(`Chưa cài giọng nhân bản: cần ${VOICE.python}, ${VOICE.script} và ffmpeg (xem README).`); process.exit(2); }
  if (argv.includes('--once')) { await runOnce(ctx(1)); return; }
  console.log(`Muse worker đang chạy với ${slots} slot song song${withVoice ? ' + 1 slot giọng nhân bản' : ''} (Ctrl+C để dừng).`);
  const loop = async (k) => {
    await new Promise((r) => setTimeout(r, (k - 1) * 1500)); // stagger so slots don't poll at the same instant
    for (;;) {
      let busy = false;
      try { busy = await runOnce(ctx(k)); } catch (e) {
        if (e.code === 'AUTH_REQUIRED') { console.error(e.message); process.exit(3); }
        console.error(`[slot ${k}] lỗi tạm thời: ${e.message}`);
      }
      if (!busy) await new Promise((r) => setTimeout(r, POLL_MS));
    }
  };
  const voiceLoop = async () => {
    const vctx = {api, secret: cfg.secret, voice: makeVoice(), slot: 'giọng'};
    for (;;) {
      let busy = false;
      try { busy = await runOnce(vctx); } catch (e) {
        if (e.code === 'AUTH_REQUIRED') { console.error(e.message); process.exit(3); }
        console.error(`[giọng] lỗi tạm thời: ${e.message}`);
      }
      if (!busy) await new Promise((r) => setTimeout(r, POLL_MS));
    }
  };
  await Promise.all(Array.from({length: slots}, (_, i) => loop(i + 1)).concat(withVoice ? [voiceLoop()] : []));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
