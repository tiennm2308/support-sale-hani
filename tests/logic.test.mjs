// web/logic.js: car sales pipeline, dashboard, templates, backup validation and v1 migration. Synthetic data.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const L = createRequire(import.meta.url)('../web/logic.js');
const T = '2099-07-15';

test('money formats VND and JPY as integers; Japanese dates', () => {
  assert.equal(L.formatMoney(1234567, 'VND'), '1.234.567 ₫');
  assert.equal(L.formatMoney(-1500, 'JPY'), '-¥1,500');
  assert.equal(L.formatMoney(12.6, 'JPY'), '¥13');
  assert.equal(L.jaDate('2099-07-05'), '2099年7月5日');
  assert.equal(L.jaDate('bad'), '');
});

test('defaults fit a car advisor in Japan: JPY, keigo templates, no shop fields', () => {
  const s = L.emptyState();
  assert.equal(s.settings.currency, 'JPY');
  assert.deepEqual(Object.keys(s).sort(), ['customers', 'deals', 'format', 'models', 'seq', 'settings', 'templates']);
  assert.ok(s.templates.every((t) => /様/.test(t.body) && /\{toi\}/.test(t.body)));
  assert.ok(s.templates.some((t) => /\{ngay_lai_thu\}/.test(t.body)) && s.templates.some((t) => /\{ngay_giao\}/.test(t.body)));
  assert.ok(!/shop|tồn kho|ship/i.test(JSON.stringify(s)));
});

test('stage changes: ordered and delivered fill dates; delivery books an after-sale follow-up', () => {
  let s = L.sampleState(T);
  s = L.setDealStage(s, 'd4', 'ordered', T);
  const d4 = s.deals.find((d) => d.id === 'd4');
  assert.equal(d4.orderDate, T);
  assert.equal(d4.updatedAt, T);
  s = L.setDealStage(s, 'd3', 'delivered', T);
  const d3 = s.deals.find((d) => d.id === 'd3');
  assert.equal(d3.deliveryDate, T, 'planned future date becomes the real one');
  assert.equal(d3.orderDate, L.addDays(T, -10), 'existing order date kept');
  assert.equal(s.customers.find((c) => c.id === 'c3').nextFollowUp, L.addDays(T, 15));
  assert.throws(() => L.setDealStage(s, 'd3', 'shipping', T), /không hợp lệ/);
  assert.throws(() => L.setDealStage(s, 'zz', 'lost', T), /Không tìm thấy/);
});

test('dashboard: monthly deliveries/orders/test drives, pipeline, follow-ups, upcoming and stale', () => {
  const s = L.sampleState(T);
  const d = L.dashboard(s, T);
  assert.equal(d.deliveries, 1);
  assert.equal(d.orders, 1, 'only d3 was ordered this month');
  assert.equal(d.testDrives, 0, 'future test drives do not count yet');
  assert.deepEqual(d.stageCounts, {lead: 0, testdrive: 1, consult: 1, ordered: 1});
  assert.deepEqual(d.testDrivesSoon.map((x) => x.id), ['d2']);
  assert.deepEqual(d.deliveriesSoon.map((x) => x.id), ['d3']);
  assert.deepEqual(d.followUps.map((c) => c.id), ['c1', 'c2']);
  assert.deepEqual(d.stale.map((x) => x.id), ['d4'], 'ordered deals are waiting on delivery, not stale');
  assert.equal(d.newLeads, 2);
});

test('deal codes increase; templates fill name, advisor, model, Japanese dates and price', () => {
  const s = L.sampleState(T);
  assert.equal(L.nextDealCode(s), 'D-0005');
  const ctx = L.templateContext(s, {customer: s.customers[2], deal: s.deals[2]});
  const text = L.fillTemplate(s.templates.find((t) => t.id === 't-delivery').body, ctx);
  assert.match(text, /^Sample Khách 03様/);
  assert.match(text, /Sample Model B Standard/);
  assert.match(text, /納車予定日：2099年7月24日/);
  assert.match(text, /Sample Advisor$/);
  assert.equal(L.fillTemplate('{ten} {unknown}', {ten: 'A'}), 'A {unknown}');
  assert.equal(ctx.gia, '¥5,800,000');
});

test('backup round-trips and rejects foreign or hostile files', () => {
  const s = L.sampleState(T);
  const back = L.parseBackup(L.backupJson(s, 'now'));
  assert.deepEqual(back, s);
  assert.throws(() => L.parseBackup('nope'), /JSON/);
  assert.throws(() => L.parseBackup('{"app":"other","data":{}}'), /Không phải/);
  const evil = L.parseBackup(JSON.stringify({app: 'support-sale-hani', data: {settings: {currency: 'BTC', codePrefix: '<s>'}, models: [{id: 'x', name: 'X', price: -5}], deals: [{id: 'd', stage: 'hack', payment: 'gold'}], customers: 'no'}}));
  assert.equal(evil.settings.currency, 'JPY');
  assert.equal(evil.settings.codePrefix, 's');
  assert.equal(evil.models[0].price, 0);
  assert.equal(evil.deals[0].stage, 'lead');
  assert.equal(evil.deals[0].payment, 'Chưa rõ');
  assert.deepEqual(evil.customers, []);
  assert.equal(evil.templates.length, 6, 'missing templates fall back to defaults');
});

test('format 1 (old shop layout) migrates: customers kept, orders → deals, products → models', () => {
  const v1 = {format: 1, settings: {shopName: 'Hani', currency: 'VND', followUpDays: 5, orderPrefix: 'HN'},
    products: [{id: 'p1', name: 'Sample Car', category: 'Long Range', price: 6000000, cost: 1, stock: 3, active: true}],
    customers: [{id: 'c1', name: 'Sample Khách', channel: 'Zalo', address: 'secret', nextFollowUp: '2099-07-20'}],
    orders: [{id: 'o1', code: 'HN-0001', customerId: 'c1', date: '2099-07-01', items: [{productId: 'p1', name: 'Sample Car', qty: 1, price: 6000000}], discount: 0, status: 'done'},
      {id: 'o2', code: 'HN-0002', customerId: 'c1', date: '2099-07-10', items: [{productId: 'p1', name: 'Sample Car', qty: 1, price: 6000000}], status: 'confirmed'}],
    templates: [{id: 't-hello', title: 'Old', body: 'Chào {ten}, {shop}'}], seq: 9};
  const s = L.parseBackup(JSON.stringify({app: 'support-sale-hani', data: v1}));
  assert.equal(s.format, 2);
  assert.deepEqual(s.settings, {displayName: '', currency: 'VND', followUpDays: 5, codePrefix: 'HN'});
  assert.deepEqual(s.models.map((m) => [m.name, m.trim, m.price]), [['Sample Car', 'Long Range', 6000000]]);
  assert.equal(s.customers[0].name, 'Sample Khách');
  assert.equal(s.customers[0].channel, 'Khác');
  assert.ok(!('address' in s.customers[0]));
  assert.deepEqual(s.deals.map((d) => [d.code, d.stage, d.orderDate, d.deliveryDate, d.modelId, d.price]),
    [['HN-0001', 'delivered', '2099-07-01', '2099-07-01', 'p1', 6000000], ['HN-0002', 'ordered', '2099-07-10', '', 'p1', 6000000]]);
  assert.ok(s.templates.every((t) => !/\{shop\}/.test(t.body)), 'shop templates replaced by advisor templates');
  assert.equal(s.seq, 9);
});

test('CSV export has a BOM, quotes fields and labels stages', () => {
  const csv = L.dealsCsv(L.sampleState(T));
  assert.ok(csv.startsWith('\ufeff"Mã"'));
  assert.match(csv, /"Đã đặt · chờ giao"/);
  assert.match(csv, /"Sample Khách 02"/);
});

test('chatContext: pipeline facts for the bot, never phone/handle/notes, bounded size', () => {
  const s = L.sampleState(T);
  s.customers[0].note = 'SECRET-NOTE'; s.customers[0].handle = 'line-secret'; s.deals[0].note = 'DEAL-SECRET';
  s.customers[2].area = '東京都世田谷区'; s.deals[2].subsidy = 650000;
  const ctx = L.chatContext(s, T);
  for (const c of s.customers) assert.ok(ctx.includes(c.name));
  for (const leak of ['090-0000', 'SECRET-NOTE', 'line-secret', 'DEAL-SECRET']) assert.ok(!ctx.includes(leak), leak);
  assert.match(ctx, /Sample Model A \| Long Range \| ¥6,000,000/);
  assert.match(ctx, /D-0003 \| Đã đặt · chờ giao \| Sample Khách 03/);
  assert.match(ctx, /giao 1 xe/);
  assert.match(ctx, /Sample Khách 03 \| 東京都世田谷区 \|/, 'area is sent so the assistant can look up local subsidies');
  assert.match(ctx, /Sample Khách 03 \(東京都世田谷区\)[^\n]*trợ cấp ước tính ¥650,000/);
  assert.match(ctx, /Sample Khách 01 \| chưa rõ khu vực/);
  assert.ok(!/shop|tồn kho/i.test(ctx));
  const big = L.emptyState();
  for (let i = 0; i < 3000; i++) big.customers.push(L.cleanCustomer({id: 'c' + i, name: 'Sample customer ' + i}));
  for (let i = 0; i < 3000; i++) big.deals.push(L.cleanDeal({id: 'd' + i, code: 'D-' + i, customerId: 'c' + i}));
  const small = L.chatContext(big, T, 5000);
  assert.ok(small.length <= 5000);
  assert.match(small, /lược bớt/);
});

test('brief: memory tasks, sales to-dos and monthly delivery goal', () => {
  const st = L.sampleState('2099-03-15');
  const mem = [
    {id: 'm1', type: 'viec', due: '2099-03-14', status: 'active', text: 'quá hạn'},
    {id: 'm2', type: 'viec', due: '2099-03-15', status: 'active', text: 'hôm nay'},
    {id: 'm3', type: 'viec', due: '2099-03-18', status: 'active', text: '3 ngày'},
    {id: 'm4', type: 'viec', due: '2099-03-19', status: 'active', text: 'xa'},
    {id: 'm5', type: 'viec', due: '2099-03-15', status: 'done', text: 'xong'},
    {id: 'm6', type: 'khach', status: 'pending', text: 'chờ'},
  ];
  const b = L.brief(st, mem, {goalUnits: 4}, '2099-03-15');
  assert.deepEqual(b.due.map((m) => m.id), ['m1', 'm2']);
  assert.deepEqual(b.soon.map((m) => m.id), ['m3']);
  assert.equal(b.pending, 1);
  assert.equal(b.goal, 4);
  assert.equal(b.deliveries, 1);
  assert.equal(b.goalPct, 25);
  assert.equal(b.expectedPct, 48);
  assert.equal(b.deliveriesSoon, 1);
  assert.equal(b.stale, 1);
  assert.equal(L.brief(st, [], {}, '2099-03-15').goalPct, null);
});

test('video helpers: sizes, timeline, scene at time, wrapping (CJK and words), recorder type, context without customers', () => {
  assert.deepEqual(L.videoSize('16:9'), {width: 1920, height: 1080});
  assert.deepEqual(L.videoSize('nope'), {width: 1080, height: 1920});
  const tl = L.videoTimeline([{seconds: 3}, {seconds: 20}, {}, {seconds: 1}]);
  assert.deepEqual(tl.items.map((x) => [x.start, x.end]), [[0, 3], [3, 11], [11, 15], [15, 17]]);
  assert.equal(tl.total, 17);
  assert.deepEqual([L.videoSceneAt(tl, 4).index, L.videoSceneAt(tl, 7).local, L.videoSceneAt(tl, 99).index], [1, 0.5, 3]);
  const m = (s) => s.length * 10;
  assert.deepEqual(L.wrapText('自宅で充電できます。', m, 50), ['自宅で充電', 'できます。']);
  assert.deepEqual(L.wrapText('save money every single day', m, 120), ['save money', 'every single', 'day']);
  assert.deepEqual(L.wrapText('あいうえおかきくけこさしすせそ', m, 50, 2), ['あいうえお', 'かきくけ…']);
  assert.deepEqual(L.wrapText('試乗のご予約はこちら', m, 90), ['試乗のご予', '約はこちら'], 'no one-character orphan');
  assert.deepEqual(L.videoMime((t) => t.startsWith('video/webm')), {type: 'video/webm;codecs=vp9', ext: 'webm'});
  assert.deepEqual(L.videoMime((t) => t === 'video/mp4'), {type: 'video/mp4', ext: 'mp4'});
  assert.deepEqual(L.videoMime(() => { throw new Error('x'); }), {type: '', ext: 'webm'});
  const s = L.sampleState('2099-07-15');
  const ctx = L.videoContext(s, [s.models[0].id]);
  assert.match(ctx, /Mẫu xe: Sample Model A Standard \| giá tham khảo ¥5,000,000/);
  assert.ok(!ctx.includes('Sample Model B') && !/Khách/.test(ctx), 'only chosen models, no customers');
});

test('video research helpers: request from an option, style text, pairing code, voice lines, production kit', () => {
  const o = {title: 'POV', concept: 'Một ngày với xe điện', hook: '朝の5分', format: 'POV', beats: ['Sáng', 'Sạc', 'Mời lái thử'], seconds: 30};
  assert.equal(L.researchRequest(o, 'thêm trợ cấp'), 'Làm video theo phương án "POV": Một ngày với xe điện\nMở đầu 3 giây: 朝の5分\nĐịnh dạng: POV\nCác nhịp: 1) Sáng 2) Sạc 3) Mời lái thử\nthêm trợ cấp');
  const R = {page: {name: 'Sample Page', summary: 'Ấm áp', formats: ['POV'], hooks: [], pacing: 'nhanh'}, trends: [{name: 'T1'}], options: [o]};
  assert.match(L.researchStyle(R, o), /PHONG CÁCH PAGE Sample Page: Ấm áp\nĐịnh dạng hay dùng: POV\nNhịp: nhanh\nTrend: T1\nPHƯƠNG ÁN ĐÃ CHỌN: POV/);
  const code = L.pairCode('http://127.0.0.1:8790/api', 'a'.repeat(64));
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(JSON.parse(Buffer.from(code, 'base64url').toString()), {u: 'http://127.0.0.1:8790/api', s: 'a'.repeat(64)});
  const sb = {title: 'T', aspect: '9:16', scenes: [{type: 'title', heading: 'A', lines: [], seconds: 3, narration: 'old'}, {type: 'cta', heading: 'B', lines: ['予約'], seconds: 4}], warnings: ['w'], sources: []};
  const v = L.applyVoice(sb, {lines: [{scene: 2, text: 'ご予約を'}]});
  assert.deepEqual(v.scenes.map((s) => s.narration), ['old', 'ご予約を']);
  assert.equal(sb.scenes[1].narration, undefined, 'original untouched');
  const md = L.videoKitMarkdown(v, {voice: {direction: 'ấm', lines: [{scene: 2, text: 'ご予約を', vi: 'mời đặt'}]}, shots: {shots: [{scene: 1, shot: 'xe', angle: 'thấp'}], broll: ['bánh']},
    sound: {music: {mood: 'vui', bpm: '110', search: ['upbeat']}, cues: []}, post: {caption: 'Xin chào', hashtags: ['#EV']}}, R, o);
  for (const s of ['# T', 'Phương án: **POV**', '### Cảnh 1 · 0:00–0:03 · title', '- 🎙 Lời đọc: old', '- 🎥 Quay: xe · thấp', '- 🎙 Lời đọc: ご予約を (mời đặt)', '## Cảnh phụ nên quay sẵn', 'vui · 110 BPM · tìm: upbeat', '## Đăng bài', '#EV', '## Kiểm tra trước khi đăng']) assert.ok(md.includes(s), s);
  assert.deepEqual(L.videoMime((t) => t === 'video/webm;codecs=vp9,opus', true), {type: 'video/webm;codecs=vp9,opus', ext: 'webm'});
});

test('voice clone helpers: placement per scene with overrun, WAV bytes', () => {
  const tl = L.videoTimeline([{seconds: 3}, {seconds: 4}]);
  assert.deepEqual(L.voicePlacement(tl, [{scene: 1, ms: 2000}, {scene: 2, ms: 5000}, {scene: 9, ms: 1}]),
    [{scene: 1, at: 0.15, end: 2.15, over: 0}, {scene: 2, at: 3.15, end: 8.15, over: 1.2}]);
  const w = L.wavBytes(new Float32Array([0, 1, -1]), 24000);
  assert.equal(w.length, 50);
  assert.equal(String.fromCharCode(...w.slice(0, 4)) + String.fromCharCode(...w.slice(8, 12)), 'RIFFWAVE');
  const v = new DataView(w.buffer);
  assert.deepEqual([v.getUint32(24, true), v.getInt16(46, true), v.getInt16(48, true)], [24000, 32767, -32768]);
});
