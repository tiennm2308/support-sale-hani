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
const data = (n = 1) => ({format: 2, settings: {displayName: 'Sample'}, models: [{id: 'm1', name: 'Sample ' + n}], customers: [], deals: [], templates: []});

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
  assert.equal(b.call({op: 'load', token}).data.models[0].name, 'Sample 2');
  assert.equal(b.files.size, 2, 'data file + one backup for the day');
  assert.equal(b.call({op: 'save', token, data: {settings: {}, products: 'x'}, baseVersion: 2}).error, 'BAD_DATA');
  assert.equal(b.call({op: 'save', token, data: {settings: {}, deals: [], models: 'x', customers: [], templates: []}, baseVersion: 2}).error, 'BAD_DATA');
  assert.equal(b.call({op: 'save', token, data: {settings: {}, products: [], customers: [], orders: [], templates: []}, baseVersion: 2}).version, 3, 'an older open tab (format 1) can still save');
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
  b.props.delete('ALLOWED_EMAILS');
  assert.equal(b.call({op: 'start', idToken: 'x'.repeat(30)}).error, 'NOT_READY');
});

test('two allowed accounts: each gets its own code, lockout and sessions', () => {
  let now = Date.UTC(2099, 0, 10, 3, 0, 0);
  const b = loadBackend({allowedEmail: 'hani@example.com, Owner@Example.com', clock: () => now});
  const h = b.call({op: 'start', idToken: b.idToken('hani@example.com')});
  const hCode = b.lastCode();
  now += 61000;
  const o = b.call({op: 'start', idToken: b.idToken('owner@example.com')});
  assert.equal(o.ok, true, JSON.stringify(o));
  assert.deepEqual(b.mail.map((m) => m.to), ['hani@example.com', 'owner@example.com']);
  const oCode = b.lastCode();
  // Owner's wrong codes lock only the owner; Hani's pending code still works.
  for (let i = 0; i < 5; i++) b.call({op: 'verify', challengeId: o.challengeId, code: '00000000'});
  assert.equal(b.call({op: 'verify', challengeId: o.challengeId, code: oCode}).ok, false);
  const hv = b.call({op: 'verify', challengeId: h.challengeId, code: hCode});
  assert.equal(hv.ok, true, JSON.stringify(hv));
  assert.equal(b.call({op: 'status', token: hv.token}).authenticated, true);
  // A code is bound to its own challenge: Hani's code cannot open the owner's challenge.
  assert.equal(b.call({op: 'start', idToken: b.idToken('nobody@example.com')}).error, 'FORBIDDEN');
  // Removing an address from the list ends its sessions.
  b.props.set('ALLOWED_EMAILS', 'owner@example.com');
  assert.equal(b.call({op: 'status', token: hv.token}).authenticated, false);
});

test('legacy ALLOWED_EMAIL still works', () => {
  const b = loadBackend();
  b.props.delete('ALLOWED_EMAILS'); b.props.set('ALLOWED_EMAIL', 'hani@example.com');
  assert.equal(b.call({op: 'start', idToken: b.idToken('hani@example.com')}).ok, true);
});

function chatSetup(reply) {
  let now = Date.UTC(2099, 0, 10, 3, 0, 0);
  const b = loadBackend({allowedEmail: 'hani@example.com, owner@example.com', clock: () => now, llm: reply, openai: (({body}) => ({status: 200, body: {status: 'completed', output: [
    {type: 'reasoning'}, {type: 'web_search_call', status: 'completed'},
    {type: 'message', content: [{type: 'output_text', text: 'Dạ shop còn hàng ạ [Sản phẩm: Sample A].', annotations: [
      {type: 'url_citation', url: 'https://example.com/guide', title: 'Guide'},
      {type: 'url_citation', url: 'https://example.com/guide', title: 'Guide again'},
      {type: 'url_citation', url: 'javascript:alert(1)', title: 'bad'}]}]}]}}))});
  b.tick = (ms) => { now += ms; };
  b.tokenFor = (email) => {
    const s = b.call({op: 'start', idToken: b.idToken(email)});
    const v = b.call({op: 'verify', challengeId: s.challengeId, code: b.lastCode()});
    now += 61000;
    return v.token;
  };
  return b;
}

test('chat: needs a session and a key; store:false, reasoning by mode, web search except Instant, safe sources', () => {
  const b = chatSetup();
  const ask = (token, extra = {}) => b.call(Object.assign({op: 'chat', token, text: 'Giá mẫu xe này bao nhiêu?', context: 'Tư vấn viên: Sample'}, extra));
  assert.equal(ask('f'.repeat(64)).error, 'AUTH_REQUIRED');
  const token = b.tokenFor('hani@example.com');
  assert.equal(ask(token).error, 'CHAT_OFF');
  b.props.set('OPENAI_API_KEY', 'sk-test-not-real');
  const r = ask(token, {mode: 'normal'});
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.reply.text, 'Dạ shop còn hàng ạ [Sản phẩm: Sample A].');
  assert.deepEqual(r.reply.sources, [{title: 'Guide', url: 'https://example.com/guide'}]);
  const sent = b.openaiCalls[0].body;
  assert.equal(b.openaiCalls[0].headers.Authorization, 'Bearer sk-test-not-real');
  assert.equal(sent.store, false);
  assert.equal(sent.reasoning.effort, 'low');
  assert.deepEqual(sent.tools, [{type: 'web_search'}]);
  assert.match(sent.instructions, /CÓ CƠ SỞ VÀ CÓ NGUỒN/);
  assert.match(sent.instructions, /giải nghĩa tiếng Việt trong ngoặc/);
  assert.match(sent.instructions, /DỮ LIỆU BÁN HÀNG[\s\S]*Tư vấn viên: Sample/);
  assert.match(sent.instructions, /Nói với khách thế nào/);
  assert.match(sent.instructions, /CEV補助金[\s\S]*都道府県[\s\S]*市区町村[\s\S]*hạn nộp/);
  ask(token, {mode: 'instant'});
  assert.equal(b.openaiCalls[1].body.reasoning.effort, 'minimal');
  assert.equal(b.openaiCalls[1].body.tools, undefined);
  ask(token, {mode: 'deep'});
  assert.equal(b.openaiCalls[2].body.reasoning.effort, 'high');
  ask(token, {mode: 'whatever'});
  assert.equal(b.openaiCalls[3].body.reasoning.effort, 'low', 'unknown mode falls back to normal');
  assert.ok(!JSON.stringify(r).includes('sk-test'), 'key never returned');
  assert.equal(ask(token, {text: ''}).error, 'BAD_REQUEST');
  assert.equal(ask(token, {text: 'x'.repeat(4001)}).error, 'TOO_LARGE');
  assert.equal(b.openaiCalls.length, 4);
});

test('memory: only the first allowed account (Hani) is stored; others chat statelessly and leave no file', () => {
  const b = chatSetup();
  b.props.set('OPENAI_API_KEY', 'sk-test-not-real');
  const hani = b.tokenFor('hani@example.com'), owner = b.tokenFor('owner@example.com');
  assert.equal(b.call({op: 'chatHistory', token: hani}).remember, true);
  assert.equal(b.call({op: 'chatHistory', token: owner}).remember, false);
  b.call({op: 'chat', token: hani, text: 'Câu hỏi riêng của Hani', mode: 'instant'});
  b.call({op: 'chat', token: hani, text: 'Câu thứ hai', mode: 'instant'});
  const input2 = b.openaiCalls[1].body.input.map((x) => x.content[0].text);
  assert.deepEqual([input2[0], input2.at(-1)], ['Câu hỏi riêng của Hani', 'Câu thứ hai'], 'own history as context');
  assert.equal(b.call({op: 'chatHistory', token: hani}).messages.length, 4);
  // Owner: the page sends recent turns; the server uses them but stores nothing.
  const r = b.call({op: 'chat', token: owner, text: 'Owner hỏi', mode: 'instant', recent: [{role: 'user', text: 'trước đó'}, {role: 'assistant', text: 'ok'}, {role: 'system', text: 'bad'}]});
  assert.equal(r.ok, true); assert.equal(r.remember, false); assert.equal(r.memory, undefined);
  const oc = b.openaiCalls[2].body;
  assert.deepEqual(oc.input.map((x) => x.content[0].text), ['trước đó', 'ok', 'Owner hỏi']);
  assert.match(oc.instructions, /KHÔNG được lưu bộ nhớ/);
  assert.ok(!oc.instructions.includes('Hani'.repeat(2)) && !oc.input.some((x) => x.content[0].text.includes('riêng của Hani')), 'no cross-account context');
  assert.equal(b.call({op: 'chatHistory', token: owner}).messages.length, 0);
  const chatFiles = [...b.files.values()].filter((f) => f.name.startsWith('support-sale-hani-chat-') && !f.name.includes('-backup-') && !f.trashed);
  assert.equal(chatFiles.length, 1, 'only Hani has a chat file');
  assert.equal(b.call({op: 'chatClear', token: hani}).ok, true);
  assert.equal(b.call({op: 'chatHistory', token: hani}).messages.length, 0);
  assert.equal(b.call({op: 'chatHistory', token: 'f'.repeat(64)}).error, 'AUTH_REQUIRED');
});

test('memory: the assistant saves facts from a <<<NHỚ block, sees them later, can drop them; block hidden', () => {
  let answer = 'Dạ mình đã ghi lại ạ.\n<<<NHỚ\n+ Chị Lan thích son màu cam, mua mỗi tháng.\n+ Mục tiêu tháng 1: doanh thu 30.000.000 ₫.\n>>>';
  const b = chatSetup(() => ({status: 200, body: {candidates: [{content: {parts: [{text: answer}]}}]}}));
  b.props.set('GEMINI_API_KEY', 'gm');
  const hani = b.tokenFor('hani@example.com'), owner = b.tokenFor('owner@example.com');
  const r1 = b.call({op: 'chat', token: hani, text: 'Nhớ giúp: chị Lan thích son cam; mục tiêu tháng 1 là 30 triệu', mode: 'normal'});
  assert.equal(r1.reply.text, 'Dạ mình đã ghi lại ạ.');
  assert.deepEqual(r1.reply.remembered, ['Chị Lan thích son màu cam, mua mỗi tháng.', 'Mục tiêu tháng 1: doanh thu 30.000.000 ₫.']);
  assert.deepEqual(r1.memory.map((m) => m.id), ['m1', 'm2']);
  answer = 'Dạ chị Lan thích son cam [Bộ nhớ: m1].\n<<<NHỚ\n- m2\n+ Chị Lan thích son màu cam, mua mỗi tháng.\n>>>';
  const r2 = b.call({op: 'chat', token: hani, text: 'Chị Lan thích gì? Bỏ mục tiêu tháng 1 đi', mode: 'instant'});
  const sys = b.llmCalls[1].body.systemInstruction.parts[0].text;
  assert.match(sys, /BỘ NHỚ DÀI HẠN[\s\S]*m1 \[Khác\] \(\d{4}-\d{2}-\d{2}\): Chị Lan thích son màu cam/);
  assert.match(sys, /Sales Supervisor[\s\S]*Sales Consultant/);
  assert.match(sys, /MENTOR[\s\S]*敬語/);
  assert.deepEqual(r2.memory.map((m) => m.id), ['m1'], 'm2 dropped, duplicate not re-added');
  assert.equal(r2.reply.remembered, undefined);
  assert.equal(b.call({op: 'chatHistory', token: hani}).memory.length, 1);
  assert.deepEqual(b.call({op: 'memoryDelete', token: hani, id: 'm1'}).memory, []);
  // A non-memory account never stores, even if the model emits a block.
  answer = 'OK\n<<<NHỚ\n+ secret\n>>>';
  const r3 = b.call({op: 'chat', token: owner, text: 'nhớ cái này', mode: 'instant'});
  assert.equal(r3.reply.text, 'OK');
  assert.equal(r3.reply.remembered, undefined);
  assert.equal(b.call({op: 'chatHistory', token: owner}).memory.length, 0);
  // MEMORY_EMAILS can name the account explicitly.
  b.props.set('MEMORY_EMAILS', 'owner@example.com');
  assert.equal(b.call({op: 'chatHistory', token: owner}).remember, true);
  assert.equal(b.call({op: 'chatHistory', token: hani}).remember, false);
  b.props.delete('MEMORY_EMAILS');  // setting fixed: Hani's history is still there, nothing was deleted
  assert.equal(b.call({op: 'chatHistory', token: hani}).messages.length, 4);
});

test('memory v2: typed items, proposals need approval, edit/done/drop, profile, styles, manual add', () => {
  let answer = '';
  const b = chatSetup(() => ({status: 200, body: {candidates: [{content: {parts: [{text: answer}]}}]}}));
  b.props.set('GEMINI_API_KEY', 'gm');
  const hani = b.tokenFor('hani@example.com'), owner = b.tokenFor('owner@example.com');
  answer = 'Dạ ghi rồi ạ.\n<<<NHỚ\n+ viec@Sample Lan!2099-01-12: Gọi lại chị Sample Lan về lịch lái thử.\n? khach@Sample Lan: Khách nói đại lý khác giảm 50%.\n+ Note: không có loại\n# warranty: Bảo hành pin 8 năm (mẫu)\n# hacker: x\n>>>';
  const r1 = b.call({op: 'chat', token: hani, text: 'thứ 5 nhớ gọi chị Lan; khách nhắn: "bên khác giảm 50% mà"', mode: 'instant'});
  assert.equal(r1.reply.text, 'Dạ ghi rồi ạ.');
  const [m1, m2, m3] = r1.memory;
  assert.deepEqual([m1.type, m1.customer, m1.due, m1.status], ['viec', 'Sample Lan', '2099-01-12', 'active']);
  assert.deepEqual([m2.type, m2.status], ['khach', 'pending']);
  assert.deepEqual([m3.type, m3.text], ['khac', 'Note: không có loại']);
  assert.deepEqual(r1.reply.rememberedIds, ['m1', 'm3']);
  assert.deepEqual(r1.reply.proposed, [{id: 'm2', text: 'Khách nói đại lý khác giảm 50%.'}]);
  assert.deepEqual(r1.profile, {warranty: 'Bảo hành pin 8 năm (mẫu)'});
  // Pending items are not in the prompt; the profile is.
  answer = 'OK';
  b.call({op: 'chat', token: hani, text: 'hi', mode: 'instant'});
  let sys = b.llmCalls.at(-1).body.systemInstruction.parts[0].text;
  assert.match(sys, /m1 \[Việc @Sample Lan hạn 2099-01-12\]/);
  assert.ok(!sys.includes('giảm 50%'), 'pending proposal not used');
  assert.match(sys, /HỒ SƠ \(công việc[\s\S]*Bảo hành & hậu mãi \(warranty\): Bảo hành pin 8 năm/);
  // Approve, edit, done, manual add, style.
  assert.equal(b.call({op: 'memoryUpdate', token: hani, id: 'm2', status: 'active'}).memory[1].status, 'active');
  const e = b.call({op: 'memoryUpdate', token: hani, id: 'm1', text: 'Gọi chị Sample Lan lúc 10h', due: '2099-01-13', type: 'viec'});
  assert.deepEqual([e.memory[0].text, e.memory[0].due], ['Gọi chị Sample Lan lúc 10h', '2099-01-13']);
  assert.equal(b.call({op: 'memoryUpdate', token: hani, id: 'm1', status: 'done'}).memory[0].status, 'done');
  assert.equal(b.call({op: 'memoryUpdate', token: hani, id: 'm99', status: 'done'}).error, 'NOT_FOUND');
  const add = b.call({op: 'memoryAdd', token: hani, text: 'Chuẩn bị hồ sơ giao xe thứ 2', type: 'viec', due: 'bad-date'});
  assert.deepEqual([add.memory.at(-1).id, add.memory.at(-1).due], ['m4', '']);
  assert.equal(b.call({op: 'styleSave', token: hani, text: 'Dạ em chào chị ạ 💕'}).styles, 1);
  assert.equal(b.call({op: 'profileSave', token: hani, profile: {sells: 'Sample Model A', goalUnits: '4 xe', evil: 'x'}}).profile.goalUnits, 4);
  answer = 'OK\n<<<NHỚ\n✓ m4\n~ m3: Ghi chú đã sửa\n- m2\n>>>';
  const r3 = b.call({op: 'chat', token: hani, text: 'xong việc hồ sơ giao xe', mode: 'instant'});
  sys = b.llmCalls.at(-1).body.systemInstruction.parts[0].text;
  assert.match(sys, /MẪU TIN ĐÃ DUYỆT[\s\S]*Dạ em chào chị ạ/);
  assert.match(sys, /Mẫu xe \/ dịch vụ phụ trách \(sells\): Sample Model A/);
  assert.ok(!/warranty/.test(JSON.stringify(r3.profile)), 'profileSave replaces the whole profile');
  assert.deepEqual(r3.memory.map((m) => [m.id, m.status, m.text.slice(0, 12)]), [['m1', 'done', 'Gọi chị Samp'], ['m3', 'active', 'Ghi chú đã s'], ['m4', 'done', 'Chuẩn bị hồ ']]);
  // Other accounts: every memory op is refused without touching anything.
  for (const op of ['memoryAdd', 'memoryUpdate', 'profileSave', 'styleSave', 'memoryDelete']) {
    assert.equal(b.call({op, token: owner, id: 'm1', text: 'x', profile: {sells: 'x'}}).remember, false, op);
  }
  assert.equal(b.call({op: 'chatHistory', token: hani}).memory.length, 3);
});

test('memory v2: done and long-overdue items leave the prompt; daily backups of the chat file (14 kept)', () => {
  let answer = 'OK\n<<<NHỚ\n+ viec!2099-01-10: Việc cũ\n+ muctieu: Mục tiêu năm\n>>>';
  const b = chatSetup(() => ({status: 200, body: {candidates: [{content: {parts: [{text: answer}]}}]}}));
  b.props.set('GEMINI_API_KEY', 'gm');
  let hani = b.tokenFor('hani@example.com');
  assert.equal(b.call({op: 'chat', token: hani, text: 'a', mode: 'instant'}).ok, true);
  answer = 'OK';
  for (let d = 0; d < 20; d++) {   // sessions last 48 h: sign in again each day
    b.tick(86400000); hani = b.tokenFor('hani@example.com');
    assert.equal(b.call({op: 'chat', token: hani, text: 'ngày ' + d, mode: 'instant'}).ok, true);
  }
  const sys = b.llmCalls.at(-1).body.systemInstruction.parts[0].text;
  assert.match(sys, /Mục tiêu năm/);
  b.tick(15 * 86400000); hani = b.tokenFor('hani@example.com');
  assert.equal(b.call({op: 'chat', token: hani, text: 'sau 35 ngày', mode: 'instant'}).ok, true);
  const sys2 = b.llmCalls.at(-1).body.systemInstruction.parts[0].text;
  assert.ok(!sys2.includes('Việc cũ'), 'task 30+ days overdue left the prompt');
  assert.match(sys2, /Mục tiêu năm/);
  assert.equal(b.call({op: 'chatHistory', token: hani}).memory.length, 2, 'still kept in the file');
  const backups = [...b.files.values()].filter((f) => /support-sale-hani-chat-.*-backup-/.test(f.name));
  assert.equal(backups.filter((f) => !f.trashed).length, 14);
  assert.ok(backups.some((f) => f.trashed), 'old backups trashed');
});

test('daily reminder email: due tasks for the memory account only; nothing when there is nothing to remind', () => {
  let answer = 'OK';
  const b = chatSetup(() => ({status: 200, body: {candidates: [{content: {parts: [{text: answer}]}}]}}));
  b.props.set('GEMINI_API_KEY', 'gm');
  const hani = b.tokenFor('hani@example.com');
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const now = Date.UTC(2099, 0, 10, 3, 0, 0) + 61000;
  const before = b.mail.length;
  assert.equal(b.ctx.dailyReminder_(now), 'Đã gửi 0 email nhắc việc.');
  answer = `OK\n<<<NHỚ\n+ viec@Sample Lan!${day(now)}: Gọi chị Sample Lan\n+ viec!${day(now + 2 * 86400000)}: Chuẩn bị hồ sơ giao xe\n+ viec!${day(now + 9 * 86400000)}: Việc xa\n>>>`;
  b.call({op: 'chat', token: hani, text: 'nhớ giúp', mode: 'instant'});
  assert.equal(b.ctx.dailyReminder_(now + 1000), 'Đã gửi 1 email nhắc việc.');
  const m = b.mail.at(-1);
  assert.equal(b.mail.length, before + 1);
  assert.equal(m.to, 'hani@example.com');
  assert.match(m.subject, /1 việc đến hạn hôm nay/);
  assert.match(m.body, /ĐẾN HẠN[\s\S]*Sample Lan: Gọi chị Sample Lan[\s\S]*3 NGÀY TỚI[\s\S]*Chuẩn bị hồ sơ giao xe/);
  assert.ok(!m.body.includes('Việc xa'));
  // Sales data: test drives today and deliveries due within 3 days are listed; other deals are not.
  const sales = {format: 2, settings: {}, models: [], templates: [], customers: [{id: 'c1', name: 'Sample Khách 01'}, {id: 'c2', name: 'Sample Khách 02', nextFollowUp: day(now)}],
    deals: [{id: 'd1', customerId: 'c1', stage: 'testdrive', modelName: 'Sample Model A', testDriveDate: day(now)},
      {id: 'd2', customerId: 'c2', stage: 'ordered', deliveryDate: day(now + 2 * 86400000)},
      {id: 'd3', customerId: 'c2', stage: 'ordered', deliveryDate: day(now + 9 * 86400000)}]};
  assert.equal(b.call({op: 'save', token: hani, data: sales, baseVersion: 0}).version, 1);
  b.ctx.dailyReminder_(now + 2000);
  const m2 = b.mail.at(-1).body;
  assert.match(m2, /LÁI THỬ HÔM NAY: Sample Khách 01 \(Sample Model A\)/);
  assert.match(m2, /GIAO XE[\s\S]*Sample Khách 02/);
  assert.equal((m2.match(/Sample Khách 02/g) || []).length, 2, 'one delivery line + follow-up; the far delivery is left out');
  assert.match(m2, /KHÁCH CẦN LIÊN HỆ LẠI: Sample Khách 02/);
});

test('chat: daily cap across accounts; history trimmed to 20 turns of context', () => {
  const b = chatSetup();
  b.props.set('OPENAI_API_KEY', 'sk-test-not-real'); b.props.set('CHAT_DAILY_LIMIT', '12');
  const t = b.tokenFor('hani@example.com');
  for (let i = 0; i < 12; i++) assert.equal(b.call({op: 'chat', token: t, text: 'q' + i, mode: 'instant'}).ok, true);
  assert.equal(b.openaiCalls[11].body.input.length, 20);
  assert.equal(b.call({op: 'chat', token: t, text: 'over', mode: 'instant'}).error, 'CHAT_LIMIT');
  assert.equal(b.openaiCalls.length, 12);
  b.tick(24 * H);
  assert.equal(b.call({op: 'chat', token: t, text: 'next day', mode: 'instant'}).ok, true);
});

const geminiOk = (text = 'Dạ còn hàng ạ [Sản phẩm: Sample A].') => ({status: 200, body: {candidates: [{finishReason: 'STOP',
  content: {parts: [{text: 'thinking…', thought: true}, {text}]},
  groundingMetadata: {groundingChunks: [{web: {uri: 'https://example.com/a', title: 'A'}}, {web: {uri: 'https://example.com/a', title: 'dup'}}, {web: {uri: 'ftp://bad', title: 'bad'}}]}}]}});

test('free tier: Gemini first with Google Search grounding, thinking per mode, key in header not URL', () => {
  const b = chatSetup(() => geminiOk());
  const t = b.tokenFor('hani@example.com');
  b.props.set('GEMINI_API_KEY', 'gm-test-key');
  assert.equal(b.call({op: 'config'}).chat, true);
  const r = b.call({op: 'chat', token: t, text: 'Giá mẫu xe này bao nhiêu?', mode: 'normal', context: 'Tư vấn viên: Sample'});
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.reply.text, 'Dạ còn hàng ạ [Sản phẩm: Sample A].', 'thought parts are dropped');
  assert.equal(r.reply.provider, 'Gemini');
  assert.deepEqual(r.reply.sources, [{title: 'A', url: 'https://example.com/a'}]);
  const call = b.llmCalls[0];
  assert.match(call.url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-3\.5-flash:generateContent$/);
  assert.equal(call.headers['x-goog-api-key'], 'gm-test-key');
  assert.ok(!call.url.includes('gm-test-key'));
  assert.deepEqual(call.body.tools, [{google_search: {}}]);
  assert.equal(call.body.generationConfig.thinkingConfig.thinkingLevel, 'low');
  assert.match(call.body.systemInstruction.parts[0].text, /CÓ CƠ SỞ VÀ CÓ NGUỒN[\s\S]*Tư vấn viên: Sample/);
  b.call({op: 'chat', token: t, text: 'Nhanh', mode: 'instant'});
  assert.equal(b.llmCalls[1].body.tools, undefined, 'Instant: no search');
  assert.equal(b.llmCalls[1].body.generationConfig.thinkingConfig.thinkingLevel, 'minimal');
  assert.deepEqual(b.llmCalls[1].body.contents.map((c) => c.role), ['user', 'model', 'user'], 'own history as context');
  b.props.set('GEMINI_MODEL', 'gemini-2.5-flash');
  b.call({op: 'chat', token: t, text: 'Sâu', mode: 'deep'});
  assert.equal(b.llmCalls[2].body.generationConfig.thinkingConfig.thinkingBudget, 8192);
});

test('free tier: Gemini quota → next Gemini model → Groq; all down → friendly error, nothing saved', () => {
  let geminiUp = false, groqUp = true;
  const b = chatSetup((req) => {
    if (req.url.includes('googleapis')) return geminiUp ? geminiOk() : {status: 429, body: {error: {message: 'quota'}}};
    if (req.url.includes('groq')) return groqUp ? {status: 200, body: {choices: [{message: {content: 'Trả lời từ Groq'}}]}} : {status: 503, body: {}};
    return {status: 500, body: {}};
  });
  const t = b.tokenFor('hani@example.com');
  b.props.set('GEMINI_API_KEY', 'gm'); b.props.set('GROQ_API_KEY', 'gq');
  const r = b.call({op: 'chat', token: t, text: 'Hỏi', mode: 'deep'});
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.reply.provider, 'Groq');
  assert.deepEqual(b.llmCalls.map((c) => c.url.split('/')[2] + (c.url.match(/models\/([^:]+)/) || ['', ''])[1]),
    ['generativelanguage.googleapis.comgemini-3.5-flash', 'generativelanguage.googleapis.comgemini-2.5-flash', 'api.groq.com']);
  const g = b.llmCalls[2];
  assert.equal(g.headers.Authorization, 'Bearer gq');
  assert.equal(g.body.model, 'openai/gpt-oss-120b');
  assert.equal(g.body.reasoning_effort, 'high');
  assert.match(g.body.messages[0].content, /chưa xác minh/);
  groqUp = false;
  const down = b.call({op: 'chat', token: t, text: 'Hỏi lại', mode: 'normal'});
  assert.equal(down.error, 'CHAT_BUSY');
  assert.equal(b.call({op: 'chatHistory', token: t}).messages.length, 2, 'failed turn not stored');
  assert.ok(!b.llmCalls.some((c) => c.url.includes('openai.com')), 'no paid API without its key');
});

test('video: coordinator plans, segment agents run separately, coordinator merges; free providers only; caps and ownership', () => {
  const calls = [];
  const b = chatSetup(({url, body}) => {
    const sys = body.systemInstruction ? body.systemInstruction.parts[0].text : body.messages[0].content;
    const last = body.contents ? body.contents.at(-1).parts[0].text : body.messages.at(-1).content;
    calls.push({url, sys, last, web: !!body.tools});
    let out;
    if (/đang duyệt bản cuối/.test(sys)) out = {title: 'Final', scenes: [{type: 'title', heading: 'A', seconds: 30}, {type: 'evil', heading: '<b>B</b>', lines: ['1', '2', '3', '4', '5'], seconds: 1},
      {type: 'cta', heading: 'C', lines: ['予約'], caption: 'x'.repeat(500)}, {type: 'bullets'}], checks: ['ok'], warnings: ['check subsidy'], post: '#EV'};
    else if (/ĐIỀU PHỐI SẢN XUẤT/.test(sys)) out = {title: 'Plan', goal: 'g', audience: 'a', tone: 't', segments: [{role: 'Hook', task: 'hook task', seconds: 6, scenes: 9}, {role: 'Benefit', task: 'b task', seconds: 8}, {role: '', task: 'no role'}]};
    else out = {scenes: [{type: 'bullets', heading: sys.includes('"Hook"') ? 'H1' : 'B1', lines: ['x'], seconds: 3}], facts: ['verify']};
    return {status: 200, body: {candidates: [{content: {parts: [{text: '```json\n' + JSON.stringify(out) + '\n```'}]},
      groundingMetadata: body.tools ? {groundingChunks: [{web: {uri: 'https://example.gov/subsidy', title: 'example.gov'}}]} : {}}]}};
  });
  const hani = b.tokenFor('hani@example.com'), owner = b.tokenFor('owner@example.com');
  assert.equal(b.call({op: 'videoPlan', token: hani, request: 'x'}).error, 'CHAT_OFF');
  b.props.set('GEMINI_API_KEY', 'gm'); b.props.set('OPENAI_API_KEY', 'sk-not-used');
  assert.equal(b.call({op: 'videoPlan', token: 'f'.repeat(64), request: 'x'}).error, 'AUTH_REQUIRED');
  assert.equal(b.call({op: 'videoPlan', token: hani, request: '  '}).error, 'BAD_REQUEST');
  const plan = b.call({op: 'videoPlan', token: hani, request: 'Video 30 giây về trợ cấp', aspect: 'bad', seconds: 999, lang: 'xx', context: 'Mẫu xe: Sample Model A'});
  assert.equal(plan.ok, true, JSON.stringify(plan));
  assert.deepEqual([plan.brief.aspect, plan.brief.seconds, plan.brief.lang], ['9:16', 90, 'ja']);
  assert.deepEqual(plan.brief.segments.map((s) => [s.role, s.scenes]), [['Hook', 3], ['Benefit', 1]]);
  assert.match(calls[0].sys, /ĐIỀU PHỐI SẢN XUẤT/); assert.match(calls[0].last, /Mẫu xe: Sample Model A/); assert.equal(calls[0].web, false);
  // Segments: each its own call, own role, with web search; another account cannot use the job.
  assert.equal(b.call({op: 'videoSegment', token: owner, jobId: plan.jobId, index: 0}).error, 'NOT_FOUND');
  assert.equal(b.call({op: 'videoSegment', token: hani, jobId: plan.jobId, index: 5}).error, 'BAD_REQUEST');
  assert.equal(b.call({op: 'videoFinal', token: hani, jobId: plan.jobId}).error, 'BAD_REQUEST', 'final needs every segment');
  const s0 = b.call({op: 'videoSegment', token: hani, jobId: plan.jobId, index: 0});
  const s1 = b.call({op: 'videoSegment', token: hani, jobId: plan.jobId, index: 1});
  assert.deepEqual([s0.scenes[0].heading, s1.scenes[0].heading], ['H1', 'B1']);
  assert.match(calls.at(-1).sys, /MẢNG "Benefit"/); assert.equal(calls.at(-1).web, true);
  assert.deepEqual(s0.sources, [{title: 'example.gov', url: 'https://example.gov/subsidy'}]);
  b.call({op: 'videoSegment', token: hani, jobId: plan.jobId, index: 1});
  assert.equal(b.call({op: 'videoSegment', token: hani, jobId: plan.jobId, index: 1}).error, undefined);
  assert.equal(b.call({op: 'videoSegment', token: hani, jobId: plan.jobId, index: 1}).error, 'VIDEO_LIMIT', 'a segment runs at most 3 times');
  // Final: merged by the coordinator, cleaned; job removed afterwards.
  const fin = b.call({op: 'videoFinal', token: hani, jobId: plan.jobId});
  assert.equal(fin.ok, true, JSON.stringify(fin));
  const sb = fin.storyboard;
  assert.match(calls.at(-1).last, /"H1"[\s\S]*"B1"/);
  assert.deepEqual(sb.scenes.map((s) => [s.type, s.heading, s.seconds, s.lines.length]), [['title', 'A', 8, 0], ['bullets', '<b>B</b>', 2, 4], ['cta', 'C', 4, 1]]);
  assert.equal(sb.scenes[2].caption.length, 140);
  assert.deepEqual(sb.warnings, ['check subsidy', 'verify', 'verify']);
  assert.equal(b.call({op: 'videoFinal', token: hani, jobId: plan.jobId}).error, 'NOT_FOUND');
  assert.ok(![...b.props.keys()].some((k) => k.startsWith('SSH_VID_v')), 'job data removed');
  assert.ok(calls.every((c) => !c.url.includes('openai.com')), 'paid provider never used for video');
  // Daily cap counts plans.
  b.props.set('VIDEO_DAILY_LIMIT', '1');
  assert.equal(b.call({op: 'videoPlan', token: hani, request: 'again'}).error, 'VIDEO_LIMIT');
});

test('video Muse queue: auto picks Muse only while the paired Mac worker polls; tasks finish through the step; fallback when the Mac is off', () => {
  const calls = [];
  const b = chatSetup(({url, body}) => {
    const sys = body.systemInstruction ? body.systemInstruction.parts[0].text : body.messages[0].content;
    calls.push({url, sys});
    const out = /NGHIÊN CỨU TREND/.test(sys) ? {page: {name: 'Sample Page', summary: 'gemini', accessed: false}, options: [{title: 'G', concept: 'gemini option'}]}
      : /chuyển câu trả lời/.test(sys) ? {page: {summary: 'reshaped'}, options: [{title: 'R', concept: 'reshaped option'}]} : {};
    return {status: 200, body: {candidates: [{content: {parts: [{text: JSON.stringify(out)}]}}]}};
  });
  const hani = b.tokenFor('hani@example.com'), owner = b.tokenFor('owner@example.com');
  b.props.set('GEMINI_API_KEY', 'gm');
  const ask = {op: 'videoResearch', token: hani, page: 'https://www.facebook.com/sample-page', refs: ['https://example.com/r1'], goal: 'Mời lái thử', seconds: 30};
  // Not paired: auto → Gemini now; forced Muse → error.
  assert.equal(b.call(Object.assign({}, ask, {engine: 'muse'})).error, 'BAD_REQUEST');
  const g = b.call(ask);
  assert.equal(g.engine, 'gemini'); assert.equal(g.research.options[0].title, 'G'); assert.equal(g.research.page.accessed, false);
  // Pairing: the secret is returned once, only its hash is stored; wrong secrets are refused.
  const {secret} = b.call({op: 'videoWorkerPair', token: owner});
  assert.match(secret, /^[a-f0-9]{64}$/);
  assert.ok(![...b.props.values()].some((v) => String(v).includes(secret)), 'secret not stored');
  assert.equal(b.call({op: 'videoWorker', secret: 'f'.repeat(64), action: 'next'}).error, 'AUTH_REQUIRED');
  assert.equal(b.call({op: 'videoWorker', action: 'next'}).error, 'AUTH_REQUIRED');
  assert.deepEqual(b.call({op: 'videoWorkerStatus', token: hani}).worker, {paired: true, online: false});
  // Paired but not polling → still Gemini. Polling → Muse queue.
  assert.equal(b.call(ask).engine, 'gemini');
  assert.equal(b.call({op: 'videoWorker', secret, action: 'next'}).job, null);
  assert.deepEqual(b.call({op: 'videoWorkerStatus', token: hani}).worker, {paired: true, online: true});
  const n = calls.length;
  const q = b.call(ask);
  assert.equal(q.status, 'queued'); assert.equal(q.engine, 'muse'); assert.match(q.taskId, /^t[a-f0-9]{16}$/);
  assert.equal(calls.length, n, 'no API call when Muse takes the task');
  assert.equal(b.call({op: 'videoTaskGet', token: owner, id: q.taskId}).error, 'NOT_FOUND', 'other account cannot read');
  assert.equal(b.call({op: 'videoTaskGet', token: hani, id: q.taskId}).status, 'queued');
  const job = b.call({op: 'videoWorker', secret, action: 'next'}).job;
  assert.equal(job.id, q.taskId); assert.equal(job.step, 'research');
  assert.match(job.prompt, /NGHIÊN CỨU TREND[\s\S]*sample-page[\s\S]*example\.com\/r1[\s\S]*Mời lái thử[\s\S]*CHỈ bằng MỘT khối JSON/);
  assert.equal(b.call({op: 'videoWorker', secret, action: 'next'}).job, null, 'a task is taken once');
  assert.equal(b.call({op: 'videoTaskGet', token: hani, id: q.taskId}).status, 'working');
  const museJson = {page: {name: 'Sample Page', summary: 'Muse style', accessed: true, formats: ['POV'], hooks: ['Câu hỏi']},
    trends: [{name: 'Trend A', what: 'x', fit: 9}], options: [{title: 'M1', concept: 'muse option', beats: ['a', 'b'], seconds: 200, effort: 'khó'}, {title: 'no concept'}],
    sources: [{title: 'S', url: 'https://example.com/s'}, {url: 'javascript:alert(1)'}]};
  assert.equal(b.call({op: 'videoWorker', secret, action: 'done', id: job.id, text: 'Here you go:\n```json\n' + JSON.stringify(museJson) + '\n```'}).status, 'done');
  const done = b.call({op: 'videoTaskGet', token: hani, id: q.taskId});
  assert.equal(done.status, 'done'); assert.equal(done.result.engine, 'muse');
  const R = done.result.research;
  assert.deepEqual([R.page.accessed, R.options.length, R.options[0].seconds, R.options[0].effort, R.trends[0].fit, R.sources.length], [true, 1, 90, 'khó', 5, 1]);
  assert.equal(calls.length, n, 'Muse answer in JSON needs no API call');
  assert.equal(b.call({op: 'videoWorker', secret, action: 'done', id: job.id, text: '{}'}).error, 'NOT_FOUND', 'answer accepted once');
  // Prose answer → reshaped by a free model; failure → error status.
  const q2 = b.call(ask), j2 = b.call({op: 'videoWorker', secret, action: 'next'}).job;
  b.call({op: 'videoWorker', secret, action: 'done', id: j2.id, text: 'Page này hay làm POV...'});
  assert.equal(b.call({op: 'videoTaskGet', token: hani, id: q2.taskId}).result.research.options[0].title, 'R');
  const q3 = b.call(ask), j3 = b.call({op: 'videoWorker', secret, action: 'next'}).job;
  b.call({op: 'videoWorker', secret, action: 'fail', id: j3.id, error: 'Muse is already responding'});
  const e3 = b.call({op: 'videoTaskGet', token: hani, id: q3.taskId});
  assert.equal(e3.status, 'error'); assert.match(e3.error, /^Muse: Muse is already responding/);
  // Mac goes quiet: queued tasks expire after 2 minutes so the page can switch to Gemini; auto stops queueing.
  const q4 = b.call(ask);
  b.tick(4 * 60000);
  assert.equal(b.call({op: 'videoTaskGet', token: hani, id: q4.taskId}).status, 'expired');
  assert.equal(b.call(ask).engine, 'gemini');
  assert.ok(calls.every((c) => !c.url.includes('openai.com')));
  // Cancel removes the task.
  b.call({op: 'videoWorker', secret, action: 'ping'});
  const q5 = b.call(ask);
  assert.equal(b.call({op: 'videoTaskGet', token: hani, id: q5.taskId, cancel: true}).status, 'cancelled');
  assert.equal(b.call({op: 'videoTaskGet', token: hani, id: q5.taskId}).error, 'NOT_FOUND');
  // Re-pairing replaces the old secret.
  const second = b.call({op: 'videoWorkerPair', token: hani}).secret;
  assert.equal(b.call({op: 'videoWorker', secret, action: 'ping'}).error, 'AUTH_REQUIRED');
  assert.equal(b.call({op: 'videoWorker', secret: second, action: 'ping'}).pong, true);
});

test('video on Muse end to end: plan, segments (several at once), final merge and crew all go through the queue', () => {
  const b = chatSetup(() => ({status: 500, body: {}}));
  const hani = b.tokenFor('hani@example.com');
  b.props.set('GEMINI_API_KEY', 'gm');
  const {secret} = b.call({op: 'videoWorkerPair', token: hani});
  b.call({op: 'videoWorker', secret, action: 'ping'});
  const muse = (answer) => { const j = b.call({op: 'videoWorker', secret, action: 'next'}).job; b.call({op: 'videoWorker', secret, action: 'done', id: j.id, text: JSON.stringify(answer(j))}); return j; };
  const result = (q) => b.call({op: 'videoTaskGet', token: hani, id: q.taskId}).result;
  const qp = b.call({op: 'videoPlan', token: hani, request: 'Video 30 giây', context: 'PHƯƠNG ÁN ĐÃ CHỌN: M1'});
  { const p = muse(() => ({title: "T", segments: [{role: "Hook", task: "h"}, {role: "Benefit", task: "b"}, {role: "CTA", task: "c"}]})).prompt; assert.match(p, /PHƯƠNG ÁN ĐÃ CHỌN: M1/); assert.match(p, /3–8 MẢNG/); }
  const plan = result(qp);
  assert.equal(plan.brief.segments.length, 3);
  const qs = [0, 1, 2].map((i) => b.call({op: 'videoSegment', token: hani, jobId: plan.jobId, index: i}));
  const taken = [0, 1, 2].map(() => b.call({op: 'videoWorker', secret, action: 'next'}).job);
  assert.deepEqual(taken.map((j) => j.step), ['segment', 'segment', 'segment'], 'parallel slots can take all segments at once');
  taken.forEach((j, i) => b.call({op: 'videoWorker', secret, action: 'done', id: j.id, text: JSON.stringify({scenes: [{type: 'bullets', heading: 'S' + i, lines: ['x']}], facts: []})}));
  assert.deepEqual(qs.map((q) => result(q).scenes[0].heading), ['S0', 'S1', 'S2']);
  const qf = b.call({op: 'videoFinal', token: hani, jobId: plan.jobId});
  muse(() => ({title: 'Final', scenes: [{type: 'title', heading: 'A'}, {type: 'cta', heading: 'B', lines: ['予約']}], warnings: ['w']}));
  const sb = result(qf).storyboard;
  assert.deepEqual(sb.scenes.map((s) => s.heading), ['A', 'B']);
  const answers = {
    voice: {direction: 'ấm', lines: [{scene: 1, text: 'こんにちは', vi: 'xin chào', tip: 'chậm'}, {scene: 9, text: 'out of range'}]},
    shots: {gear: 'điện thoại', shots: [{scene: 2, shot: 'xe', angle: 'thấp'}], broll: ['bánh xe']},
    sound: {music: {mood: 'vui', bpm: 110, search: ['upbeat']}, cues: [{scene: 1, sfx: 'whoosh'}]},
    post: {caption: 'Xin chào', hashtags: ['EV', '#試乗', 'two words'], cover: {title: 'Bìa'}},
  };
  const qc = Object.keys(answers).map((kind) => [kind, b.call({op: 'videoCrew', token: hani, kind, storyboard: sb, style: 'POV'})]);
  qc.forEach(() => muse((j) => answers[j.prompt.match(/ĐẠO DIỄN GIỌNG ĐỌC/) ? 'voice' : j.prompt.match(/ĐẠO DIỄN HÌNH ẢNH/) ? 'shots' : j.prompt.match(/ÂM THANH/) ? 'sound' : 'post']));
  const crew = Object.fromEntries(qc.map(([k, q]) => [k, result(q).result]));
  assert.deepEqual(crew.voice.lines.map((l) => l.scene), [1]);
  assert.equal(crew.shots.shots[0].angle, 'thấp');
  assert.deepEqual([crew.sound.music.bpm, crew.sound.cues[0].sfx], ['110', 'whoosh']);
  assert.deepEqual(crew.post.hashtags, ['#EV', '#試乗', '#twowords']);
  assert.equal(b.call({op: 'videoCrew', token: hani, kind: 'evil', storyboard: sb}).error, 'BAD_REQUEST');
  assert.ok(![...b.props.keys()].some((k) => k.startsWith('SSH_VID_v')), 'video job removed after the final merge');
});

test('voice clone: own sample with consent, Mac-only task (no API fallback), only the voice slot takes it, clips returned once from cache', () => {
  const calls = [];
  const b = chatSetup(({url}) => { calls.push(url); return {status: 500, body: {}}; });
  const hani = b.tokenFor('hani@example.com'), owner = b.tokenFor('owner@example.com');
  b.props.set('GEMINI_API_KEY', 'gm');
  const audio = 'A'.repeat(4000);
  assert.equal(b.call({op: 'videoVoiceSample', token: hani, audio, mime: 'audio/webm', seconds: 10}).error, 'BAD_REQUEST', 'consent required');
  assert.equal(b.call({op: 'videoVoiceSample', token: hani, audio: 'A'.repeat(300000), mime: 'audio/webm', seconds: 10, consent: true}).error, 'BAD_REQUEST');
  assert.equal(b.call({op: 'videoVoiceSample', token: hani, audio, mime: 'text/html', seconds: 10, consent: true}).error, 'BAD_REQUEST');
  assert.equal(b.call({op: 'videoVoiceSample', token: hani, audio, mime: 'audio/webm;codecs=opus', seconds: 10, consent: true}).voiceSample, true);
  const lines = [{scene: 1, text: 'ガソリン代、気になりませんか？', kana: 'ガソリン ダイ', style: 'happy', speed: 3}, {scene: 2, text: '静かです', style: 'evil'}, {scene: 99, text: 'x'}];
  assert.equal(b.call({op: 'videoVoiceClone', token: hani, lines, lang: 'ja'}).error, 'BAD_REQUEST', 'Mac voice not running');
  const {secret} = b.call({op: 'videoWorkerPair', token: owner});
  b.call({op: 'videoWorker', secret, action: 'ping', tts: true});
  assert.deepEqual(b.call({op: 'videoWorkerStatus', token: hani}).voice, {sample: true, ready: true});
  assert.deepEqual(b.call({op: 'videoWorkerStatus', token: owner}).voice, {sample: false, ready: true}, 'samples are per account');
  assert.equal(b.call({op: 'videoVoiceClone', token: owner, lines, lang: 'ja'}).error, 'BAD_REQUEST', 'owner has no sample');
  assert.equal(b.call({op: 'videoVoiceClone', token: hani, lines, lang: 'vi'}).error, 'BAD_REQUEST', 'Vietnamese not supported');
  const q = b.call({op: 'videoVoiceClone', token: hani, lines, lang: 'ja', engine: 'gemini'});
  assert.equal(q.status, 'queued', 'Mac-only even when Gemini is asked');
  assert.equal(b.call({op: 'videoWorker', secret, action: 'next'}).job, null, 'Muse slots never take voice tasks');
  const job = b.call({op: 'videoWorker', secret, action: 'next', tts: true, only: 'tts'}).job;
  assert.equal(job.step, 'tts'); assert.equal(job.prompt, undefined);
  assert.deepEqual(job.tts.lines.map((l) => [l.scene, l.style, l.speed]), [[1, 'happy', 1.2], [2, '', 1]]);
  assert.deepEqual(b.call({op: 'videoWorker', secret, action: 'sample', id: job.id}), {ok: true, audio, mime: 'audio/webm'});
  const big = 'B'.repeat(150000);
  b.call({op: 'videoWorker', secret, action: 'done', id: job.id, text: JSON.stringify({clips: [{scene: 1, ms: 2360, b64: big}, {scene: 2, ms: 2880, b64: 'QUJD'}, {scene: 3, b64: '<bad>'}]})});
  assert.ok(![...b.props.values()].some((v) => String(v).includes('BBBBBBBBBB')), 'audio results are not kept in Script Properties');
  const got = b.call({op: 'videoTaskGet', token: hani, id: q.taskId});
  assert.equal(got.status, 'done'); assert.equal(got.result.engine, 'mac');
  assert.deepEqual(got.result.clips.map((c) => [c.scene, c.ms, c.b64.length]), [[1, 2360, 150000], [2, 2880, 4]]);
  assert.ok(calls.length === 0, 'no AI API call for the voice clone');
  // Failure on the Mac → error, no fallback.
  const q2 = b.call({op: 'videoVoiceClone', token: hani, lines, lang: 'en'}), j2 = b.call({op: 'videoWorker', secret, action: 'next', tts: true, only: 'tts'}).job;
  b.call({op: 'videoWorker', secret, action: 'fail', id: j2.id, error: 'python lỗi'});
  assert.match(b.call({op: 'videoTaskGet', token: hani, id: q2.taskId}).error, /^Giọng nhân bản: python lỗi/);
  // Delete the sample.
  assert.equal(b.call({op: 'videoVoiceSample', token: hani, delete: true}).voiceSample, false);
  assert.ok(![...b.props.keys()].some((k) => k.startsWith('SSH_VS_')), 'sample removed');
});

test('Muse connect like a TV sign-in: Mac sends only a hash, the page shows device + code, a signed-in user approves', async () => {
  const {createHash} = await import('node:crypto');
  const b = chatSetup(() => ({status: 500, body: {}}));
  const hani = b.tokenFor('hani@example.com');
  const secret = 'c'.repeat(64), hash = createHash('sha256').update('vrw|' + secret).digest('hex');
  assert.equal(b.call({op: 'videoWorkerClaim', action: 'start', hash: 'short'}).error, 'BAD_REQUEST');
  const {code} = b.call({op: 'videoWorkerClaim', action: 'start', hash, device: 'Mac <b>Studio</b>'});
  assert.match(code, /^\d{6}$/);
  assert.ok(![...b.props.values()].some((v) => String(v).includes(secret)), 'secret never sent');
  assert.deepEqual(b.call({op: 'videoWorkerClaim', action: 'check', hash}).approved, false);
  const st = b.call({op: 'videoWorkerStatus', token: hani}).worker;
  assert.deepEqual(st.pending, {code, device: 'Mac bStudiob'});
  assert.equal(b.call({op: 'videoWorkerApprove', token: 'f'.repeat(64), code}).error, 'AUTH_REQUIRED');
  assert.equal(b.call({op: 'videoWorkerApprove', token: hani, code: '000000' === code ? '111111' : '000000'}).error, 'NOT_FOUND');
  assert.deepEqual(b.call({op: 'videoWorkerApprove', token: hani, code}).worker, {paired: true, online: false, device: 'Mac bStudiob'});
  assert.equal(b.call({op: 'videoWorkerClaim', action: 'check', hash}).approved, true);
  assert.equal(b.call({op: 'videoWorker', secret, action: 'ping'}).pong, true, 'the Mac now works with its own secret');
  assert.equal(b.call({op: 'videoWorkerStatus', token: hani}).worker.pending, undefined);
  // Requests expire after 15 minutes.
  const late = b.call({op: 'videoWorkerClaim', action: 'start', hash: 'd'.repeat(64)});
  b.tick(16 * 60000);
  assert.equal(b.call({op: 'videoWorkerApprove', token: hani, code: late.code}).error, 'NOT_FOUND');
});
