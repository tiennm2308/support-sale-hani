// web/logic.js: totals, stock, dashboard, templates, backup validation. Synthetic data.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
const L = createRequire(import.meta.url)('../web/logic.js');
const T = '2099-07-15';

test('money formats VND and JPY as integers', () => {
  assert.equal(L.formatMoney(1234567, 'VND'), '1.234.567 ₫');
  assert.equal(L.formatMoney(-1500, 'JPY'), '-¥1,500');
  assert.equal(L.formatMoney(12.6, 'JPY'), '¥13');
});

test('order totals: ship fee is passed through, discount reduces revenue', () => {
  const o = L.cleanOrder({items: [{name: 'A', qty: 2, price: 100, cost: 60}], discount: 20, shipFee: 30, paid: 50});
  assert.deepEqual(L.orderTotals(o), {subtotal: 200, cost: 120, total: 210, revenue: 180, profit: 60, due: 160, qty: 2});
});

test('stock is deducted once on done and restored when reopened or cancelled', () => {
  let s = L.sampleState(T);
  const before = s.products.find((p) => p.id === 'p2').stock;
  s = L.setOrderStatus(s, 'o3', 'done');
  assert.equal(s.products.find((p) => p.id === 'p2').stock, before - 2);
  assert.equal(s.orders.find((o) => o.id === 'o3').paid, L.orderTotals(s.orders.find((o) => o.id === 'o3')).total, 'done = fully paid');
  s = L.setOrderStatus(s, 'o3', 'done');
  assert.equal(s.products.find((p) => p.id === 'p2').stock, before - 2, 'idempotent');
  s = L.setOrderStatus(s, 'o3', 'cancelled');
  assert.equal(s.products.find((p) => p.id === 'p2').stock, before);
  assert.throws(() => L.setOrderStatus(s, 'o3', 'bogus'));
});

test('dashboard: month revenue/profit, open pipeline, debts, follow-ups, low stock, stale orders', () => {
  const d = L.dashboard(L.sampleState(T), T);
  assert.equal(d.revenue, 880000);
  assert.equal(d.profit, 430000);
  assert.equal(d.open, 3);
  assert.equal(d.unpaid, 1210000);
  assert.deepEqual(d.followUps.map((c) => c.id), ['c1', 'c2']);
  assert.deepEqual(d.lowStock.map((p) => p.id), ['p2', 'p4']);
  assert.deepEqual(d.stale.map((o) => o.code), ['HN-0003']);
  assert.deepEqual([d.top[0].name, d.top[0].qty, d.top[0].revenue], ['Sample Son C', 4, 880000]);
});

test('order codes increase; templates fill known keys and keep unknown ones', () => {
  const s = L.sampleState(T);
  assert.equal(L.nextOrderCode(s), 'HN-0006');
  const ctx = L.templateContext(s, {customer: s.customers[0], order: s.orders[2]});
  const text = L.fillTemplate('Hi {ten} {ma_don} {tong} {con_lai} {other}', ctx);
  assert.equal(text, 'Hi Sample Khách 01 HN-0003 590.000 ₫ 390.000 ₫ {other}');
  assert.match(L.itemsText(s.orders[3].items, 'VND'), /• Sample Son C x2: 440\.000 ₫/);
});

test('backup round-trips and rejects foreign or hostile files', () => {
  const s = L.sampleState(T);
  const back = L.parseBackup(L.backupJson(s, '2099-07-15T00:00:00Z'));
  assert.equal(back.orders.length, 5);
  assert.deepEqual(L.dashboard(back, T).revenue, 880000);
  assert.throws(() => L.parseBackup('{'), /JSON/);
  assert.throws(() => L.parseBackup(JSON.stringify({app: 'other', data: {}})), /Không phải/);
  const evil = L.parseBackup(JSON.stringify({app: 'support-sale-hani', data: {settings: {currency: 'BTC', shopName: '<script>'}, products: [{id: 'x', name: 'n', price: -5, stock: 'abc'}], orders: 'nope'}}));
  assert.equal(evil.settings.currency, 'VND');
  assert.equal(evil.products[0].price, 0);
  assert.deepEqual(evil.orders, []);
});

test('CSV export has a BOM, quotes fields and labels statuses', () => {
  const csv = L.ordersCsv(L.sampleState(T));
  assert.ok(csv.startsWith('\ufeff"Mã đơn"'));
  assert.match(csv, /"HN-0005".*"Mới"/);
});

test('chatContext: shop facts for the bot, never phone/address/handle/notes, bounded size', () => {
  const s = L.sampleState('2099-01-10');
  s.customers[0].phone = '0900111222'; s.customers[0].address = '1 Sample Street'; s.customers[0].handle = '@secret.handle'; s.customers[0].note = 'private note';
  const ctx = L.chatContext(s, '2099-01-10');
  assert.match(ctx, /Shop: Hani/);
  assert.match(ctx, /SẢN PHẨM ĐANG BÁN/);
  for (const p of s.products.filter((x) => x.active)) assert.ok(ctx.includes(p.name), p.name);
  assert.match(ctx, /ĐƠN GẦN ĐÂY/);
  assert.ok(ctx.includes(s.customers[0].name));
  for (const secret of ['0900111222', '1 Sample Street', '@secret.handle', 'private note']) assert.ok(!ctx.includes(secret), secret);
  const big = L.clone(s);
  for (let i = 0; i < 2000; i++) big.products.push(L.cleanProduct({id: 'x' + i, name: 'Sample product ' + i, price: 1000, stock: 5}));
  const small = L.chatContext(big, '2099-01-10', 5000);
  assert.ok(small.length <= 5000);
  assert.match(small, /lược bớt/);
});

test('brief: memory tasks, shop to-dos and goal pace', () => {
  const st = L.sampleState('2099-03-15');
  const mem = [
    {id: 'm1', type: 'viec', due: '2099-03-14', status: 'active', text: 'quá hạn'},
    {id: 'm2', type: 'viec', due: '2099-03-15', status: 'active', text: 'hôm nay'},
    {id: 'm3', type: 'viec', due: '2099-03-18', status: 'active', text: '3 ngày'},
    {id: 'm4', type: 'viec', due: '2099-03-19', status: 'active', text: 'xa'},
    {id: 'm5', type: 'viec', due: '2099-03-15', status: 'done', text: 'xong'},
    {id: 'm6', type: 'khach', status: 'pending', text: 'chờ'},
  ];
  const b = L.brief(st, mem, {goalRevenue: 1000000}, '2099-03-15');
  assert.deepEqual(b.due.map((m) => m.id), ['m1', 'm2']);
  assert.deepEqual(b.soon.map((m) => m.id), ['m3']);
  assert.equal(b.pending, 1);
  assert.equal(b.goal, 1000000);
  assert.equal(b.expectedPct, 48);
  assert.equal(b.goalPct, Math.floor(b.revenue * 100 / 1000000));
  assert.equal(L.brief(st, [], {}, '2099-03-15').goalPct, null);
});
