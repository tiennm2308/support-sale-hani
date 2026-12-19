/* Support Sale Hani: pure domain logic (no DOM). Runs in the browser (window.SSH) and in Node (tests). */
(function (root) {
  'use strict';
  const STATUSES = ['new', 'confirmed', 'shipping', 'done', 'cancelled'];
  const STATUS_LABEL = { new: 'Mới', confirmed: 'Đã chốt', shipping: 'Đang giao', done: 'Hoàn tất', cancelled: 'Đã huỷ' };
  const OPEN = ['new', 'confirmed', 'shipping'];
  const CHANNELS = ['Zalo', 'Facebook', 'Instagram', 'TikTok', 'Điện thoại', 'Trực tiếp', 'Khác'];
  const CURRENCIES = ['VND', 'JPY'];
  const FORMAT_VERSION = 1;

  const int = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };
  const nonNeg = (v) => Math.max(0, int(v));
  const str = (v, max = 500) => String(v == null ? '' : v).trim().slice(0, max);
  const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

  function formatMoney(amount, currency) {
    const v = int(amount);
    const s = Math.abs(v).toLocaleString('en-US');
    return (v < 0 ? '-' : '') + (currency === 'JPY' ? '¥' + s : s.replace(/,/g, '.') + ' ₫');
  }

  function emptyState() {
    return {
      format: FORMAT_VERSION,
      settings: { shopName: 'Hani', currency: 'VND', followUpDays: 3, lowStock: 3, orderPrefix: 'HN' },
      products: [], customers: [], orders: [], templates: defaultTemplates(), seq: 0,
    };
  }

  function defaultTemplates() {
    return [
      { id: 't-hello', title: 'Chào khách mới', body: 'Chào {ten} ạ, {shop} cảm ơn bạn đã quan tâm. Bạn cần tư vấn sản phẩm nào để mình gửi thông tin chi tiết nhé?' },
      { id: 't-quote', title: 'Báo giá', body: 'Dạ {shop} gửi {ten} báo giá:\n{san_pham}\nTổng: {tong}\nBạn xác nhận giúp mình để lên đơn nhé ạ.' },
      { id: 't-confirm', title: 'Xác nhận đơn', body: 'Đơn {ma_don} của {ten} đã được xác nhận:\n{san_pham}\nTổng: {tong} · Đã cọc: {da_tra} · Còn lại: {con_lai}\nCảm ơn bạn đã ủng hộ {shop}!' },
      { id: 't-ship', title: 'Báo đang giao', body: 'Đơn {ma_don} đã được gửi đi ạ. {ten} chú ý điện thoại giúp shop nhé. Cần hỗ trợ gì cứ nhắn {shop} ạ.' },
      { id: 't-care', title: 'Chăm sóc sau bán', body: 'Chào {ten}, sản phẩm {shop} gửi bạn dùng có ổn không ạ? Nếu cần hỗ trợ hay muốn đặt thêm, bạn nhắn mình nhé.' },
    ];
  }

  function nextId(state, prefix) { state.seq = int(state.seq) + 1; return prefix + '-' + state.seq.toString(36) + '-' + Date.now().toString(36).slice(-4); }

  function nextOrderCode(state) {
    const prefix = str(state.settings.orderPrefix, 6) || 'HN';
    const max = state.orders.reduce((m, o) => {
      const mm = String(o.code || '').match(/-(\d+)$/);
      return mm ? Math.max(m, Number(mm[1])) : m;
    }, 0);
    return prefix + '-' + String(max + 1).padStart(4, '0');
  }

  function cleanProduct(x) {
    return { id: str(x.id, 40), name: str(x.name, 120), sku: str(x.sku, 40), category: str(x.category, 60),
      price: nonNeg(x.price), cost: nonNeg(x.cost), stock: int(x.stock), note: str(x.note, 1000), active: x.active !== false };
  }
  function cleanCustomer(x) {
    return { id: str(x.id, 40), name: str(x.name, 120), phone: str(x.phone, 40), channel: CHANNELS.includes(x.channel) ? x.channel : 'Khác',
      handle: str(x.handle, 120), address: str(x.address, 300), tags: str(x.tags, 200), note: str(x.note, 2000),
      nextFollowUp: isDate(x.nextFollowUp) ? x.nextFollowUp : '', createdAt: isDate(x.createdAt) ? x.createdAt : '' };
  }
  function cleanOrder(x) {
    return {
      id: str(x.id, 40), code: str(x.code, 20), customerId: str(x.customerId, 40), date: isDate(x.date) ? x.date : '',
      items: (Array.isArray(x.items) ? x.items : []).slice(0, 100).map((it) => ({
        productId: str(it.productId, 40), name: str(it.name, 120), qty: Math.max(1, int(it.qty)), price: nonNeg(it.price), cost: nonNeg(it.cost),
      })).filter((it) => it.name),
      discount: nonNeg(x.discount), shipFee: nonNeg(x.shipFee), paid: nonNeg(x.paid),
      status: STATUSES.includes(x.status) ? x.status : 'new', stockApplied: !!x.stockApplied, note: str(x.note, 2000),
    };
  }

  function orderTotals(o) {
    const subtotal = o.items.reduce((s, it) => s + it.qty * it.price, 0);
    const cost = o.items.reduce((s, it) => s + it.qty * it.cost, 0);
    const total = Math.max(0, subtotal - o.discount) + o.shipFee;
    const revenue = Math.max(0, subtotal - o.discount);   // phí ship thu hộ không tính vào doanh thu
    return { subtotal, cost, total, revenue, profit: revenue - cost, due: Math.max(0, total - o.paid), qty: o.items.reduce((s, it) => s + it.qty, 0) };
  }

  /** Đổi trạng thái đơn; trừ kho khi hoàn tất, hoàn kho nếu huỷ/mở lại đơn đã trừ. Trả về state mới. */
  function setOrderStatus(state, id, status) {
    if (!STATUSES.includes(status)) throw new Error('Trạng thái không hợp lệ');
    const s = clone(state);
    const o = s.orders.find((x) => x.id === id);
    if (!o) throw new Error('Không tìm thấy đơn');
    const apply = (sign) => o.items.forEach((it) => {
      const p = s.products.find((x) => x.id === it.productId);
      if (p) p.stock = int(p.stock) + sign * it.qty;
    });
    if (status === 'done' && !o.stockApplied) { apply(-1); o.stockApplied = true; }
    if (status !== 'done' && o.stockApplied) { apply(1); o.stockApplied = false; }
    o.status = status;
    if (status === 'done') o.paid = Math.max(o.paid, orderTotals(o).total);
    return s;
  }

  /** Số đang giữ cho đơn chưa xong (để biết còn bán được bao nhiêu). */
  function reservedQty(state, productId) {
    return state.orders.filter((o) => OPEN.includes(o.status))
      .reduce((s, o) => s + o.items.filter((it) => it.productId === productId).reduce((a, it) => a + it.qty, 0), 0);
  }

  function customerStats(state, customerId) {
    const list = state.orders.filter((o) => o.customerId === customerId && o.status !== 'cancelled');
    const done = list.filter((o) => o.status === 'done');
    return {
      orders: list.length, spent: done.reduce((s, o) => s + orderTotals(o).revenue, 0),
      lastOrder: list.map((o) => o.date).sort().pop() || '', open: list.filter((o) => OPEN.includes(o.status)).length,
    };
  }

  function addDays(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

  function dashboard(state, today) {
    const month = today.slice(0, 7);
    const live = state.orders.filter((o) => o.status !== 'cancelled');
    const inMonth = live.filter((o) => o.date.startsWith(month));
    const doneMonth = inMonth.filter((o) => o.status === 'done');
    const t = (list, k) => list.reduce((s, o) => s + orderTotals(o)[k], 0);
    const prevMonth = addDays(month + '-01', -1).slice(0, 7);
    const prevDone = live.filter((o) => o.status === 'done' && o.date.startsWith(prevMonth));
    const open = live.filter((o) => OPEN.includes(o.status));
    const top = {};
    inMonth.forEach((o) => o.items.forEach((it) => {
      const k = it.productId || it.name;
      top[k] = top[k] || { name: it.name, qty: 0, revenue: 0 };
      top[k].qty += it.qty; top[k].revenue += it.qty * it.price;
    }));
    const byId = Object.fromEntries(state.customers.map((c) => [c.id, c]));
    const followUps = state.customers.filter((c) => c.nextFollowUp && c.nextFollowUp <= today)
      .sort((a, b) => a.nextFollowUp.localeCompare(b.nextFollowUp));
    const lowStock = state.products.filter((p) => p.active && int(p.stock) - reservedQty(state, p.id) <= int(state.settings.lowStock));
    const stale = open.filter((o) => o.date && o.date <= addDays(today, -3)).sort((a, b) => a.date.localeCompare(b.date));
    const unpaid = live.filter((o) => o.status !== 'new' && orderTotals(o).due > 0);
    return {
      month, revenue: t(doneMonth, 'revenue'), profit: t(doneMonth, 'profit'), prevRevenue: t(prevDone, 'revenue'),
      pipeline: t(open, 'revenue'), orders: inMonth.length, doneOrders: doneMonth.length, open: open.length,
      unpaid: unpaid.reduce((s, o) => s + orderTotals(o).due, 0), unpaidOrders: unpaid,
      top: Object.values(top).sort((a, b) => b.revenue - a.revenue).slice(0, 5),
      followUps, lowStock, stale, customerOf: (o) => byId[o.customerId],
      newCustomers: state.customers.filter((c) => (c.createdAt || '').startsWith(month)).length,
    };
  }

  function itemsText(items, currency) {
    return items.map((it) => `• ${it.name} x${it.qty}: ${formatMoney(it.qty * it.price, currency)}`).join('\n');
  }

  function fillTemplate(body, ctx) {
    return String(body).replace(/\{(\w+)\}/g, (m, k) => (ctx[k] != null && ctx[k] !== '' ? String(ctx[k]) : m));
  }

  function templateContext(state, { customer, order, items } = {}) {
    const cur = state.settings.currency;
    const its = order ? order.items : items || [];
    const fake = order || cleanOrder({ items: its });
    const t = orderTotals(fake);
    return {
      shop: state.settings.shopName, ten: customer ? customer.name : 'bạn', ma_don: order ? order.code : '',
      san_pham: itemsText(its, cur), tong: formatMoney(t.total, cur), da_tra: formatMoney(fake.paid, cur), con_lai: formatMoney(t.due, cur),
    };
  }

  /** Kiểm tra file sao lưu trước khi nhập (không tin dữ liệu ngoài). */
  function parseBackup(text) {
    let raw;
    try { raw = JSON.parse(text); } catch (e) { throw new Error('File không phải JSON hợp lệ'); }
    if (!raw || raw.app !== 'support-sale-hani' || !raw.data) throw new Error('Không phải file sao lưu của Support Sale Hani');
    const d = raw.data, base = emptyState();
    const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
    return {
      format: FORMAT_VERSION,
      settings: {
        shopName: str(d.settings && d.settings.shopName, 60) || base.settings.shopName,
        currency: CURRENCIES.includes(d.settings && d.settings.currency) ? d.settings.currency : 'VND',
        followUpDays: Math.min(60, Math.max(1, int(d.settings && d.settings.followUpDays) || 3)),
        lowStock: nonNeg(d.settings && d.settings.lowStock),
        orderPrefix: str(d.settings && d.settings.orderPrefix, 6) || 'HN',
      },
      products: arr(d.products, 5000).map(cleanProduct).filter((p) => p.id && p.name),
      customers: arr(d.customers, 20000).map(cleanCustomer).filter((c) => c.id && c.name),
      orders: arr(d.orders, 50000).map(cleanOrder).filter((o) => o.id),
      templates: arr(d.templates, 100).map((t) => ({ id: str(t.id, 40), title: str(t.title, 80), body: str(t.body, 3000) })).filter((t) => t.id && t.title),
      seq: nonNeg(d.seq),
    };
  }

  function backupJson(state, now) {
    return JSON.stringify({ app: 'support-sale-hani', format: FORMAT_VERSION, savedAt: now, data: state }, null, 2);
  }

  function ordersCsv(state) {
    const byId = Object.fromEntries(state.customers.map((c) => [c.id, c]));
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const head = ['Mã đơn', 'Ngày', 'Khách', 'Điện thoại', 'Sản phẩm', 'Doanh thu', 'Phí ship', 'Tổng', 'Đã trả', 'Còn lại', 'Lợi nhuận', 'Trạng thái'];
    const rows = state.orders.slice().sort((a, b) => a.date.localeCompare(b.date)).map((o) => {
      const t = orderTotals(o), c = byId[o.customerId] || {};
      return [o.code, o.date, c.name, c.phone, o.items.map((it) => `${it.name} x${it.qty}`).join('; '), t.revenue, o.shipFee, t.total, o.paid, t.due, t.profit, STATUS_LABEL[o.status]];
    });
    return '\ufeff' + [head].concat(rows).map((r) => r.map(q).join(',')).join('\r\n');
  }

  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  /** Dữ liệu mẫu (giả) để dùng thử. */
  function sampleState(today) {
    const s = emptyState();
    const P = (id, name, category, price, cost, stock) => cleanProduct({ id, name, category, price, cost, stock, sku: id.toUpperCase() });
    s.products = [P('p1', 'Sample Serum A', 'Dưỡng da', 350000, 180000, 12), P('p2', 'Sample Kem chống nắng B', 'Dưỡng da', 280000, 140000, 4),
      P('p3', 'Sample Son C', 'Trang điểm', 220000, 90000, 20), P('p4', 'Sample Combo D', 'Combo', 690000, 360000, 2)];
    const C = (id, name, channel, follow, created) => cleanCustomer({ id, name, channel, phone: '090000000' + id.slice(1), nextFollowUp: follow, createdAt: created, tags: id === 'c1' ? 'VIP' : '' });
    s.customers = [C('c1', 'Sample Khách 01', 'Zalo', addDays(today, -1), addDays(today, -60)), C('c2', 'Sample Khách 02', 'Facebook', today, addDays(today, -2)),
      C('c3', 'Sample Khách 03', 'Instagram', addDays(today, 5), addDays(today, -20))];
    const O = (id, n, cust, date, items, status, paid, extra) => cleanOrder(Object.assign({ id, code: 'HN-' + String(n).padStart(4, '0'), customerId: cust, date, items, status, paid }, extra));
    const it = (p, qty) => { const x = s.products.find((y) => y.id === p); return { productId: p, name: x.name, qty, price: x.price, cost: x.cost }; };
    s.orders = [
      O('o1', 1, 'c1', addDays(today, -40), [it('p1', 2)], 'done', 700000, { stockApplied: true }),
      O('o2', 2, 'c1', addDays(today, -6), [it('p4', 1), it('p3', 1)], 'done', 910000, { stockApplied: true, discount: 30000, shipFee: 30000 }),
      O('o3', 3, 'c2', addDays(today, -4), [it('p2', 2)], 'confirmed', 200000, { shipFee: 30000 }),
      O('o4', 4, 'c3', addDays(today, -1), [it('p1', 1), it('p3', 2)], 'shipping', 0, { shipFee: 30000 }),
      O('o5', 5, 'c2', today, [it('p3', 1)], 'new', 0),
    ];
    s.seq = 20;
    return s;
  }

  /**
   * Shop facts sent with each chatbot question (plain text, bounded). Customer phone, address, social
   * handle and notes are never included: the bot only needs names, channels and what was ordered.
   */
  /** Morning brief for the memory account: tasks from memory plus the shop's own to-dos and goal pace. */
  function brief(state, memory, profile, today) {
    const d = dashboard(state, today);
    const tasks = (memory || []).filter((m) => m.status === 'active' && m.type === 'viec' && isDate(m.due)).sort((a, b) => a.due.localeCompare(b.due));
    const soonEnd = addDays(today, 3);
    const goal = int((profile || {}).goalRevenue);
    const [y, mo, day] = today.split('-').map(Number), days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    return {
      due: tasks.filter((m) => m.due <= today), soon: tasks.filter((m) => m.due > today && m.due <= soonEnd),
      pending: (memory || []).filter((m) => m.status === 'pending').length,
      followUps: d.followUps, unpaidOrders: d.unpaidOrders.length, unpaid: d.unpaid, lowStock: d.lowStock, stale: d.stale.length,
      revenue: d.revenue, goal, goalPct: goal > 0 ? Math.floor((d.revenue * 100) / goal) : null, expectedPct: Math.round((day * 100) / days),
    };
  }

  function chatContext(state, today, maxChars = 24000) {
    const cur = state.settings.currency;
    const m = (v) => formatMoney(v, cur);
    const d = dashboard(state, today);
    const byId = Object.fromEntries(state.customers.map((c) => [c.id, c]));
    const one = (v, n) => str(v, n).replace(/\s+/g, ' ');
    const lines = [
      `Shop: ${one(state.settings.shopName, 60)} · tiền tệ ${cur} · hôm nay ${today}`,
      `Tháng ${d.month}: doanh thu ${m(d.revenue)}, lãi gộp ${m(d.profit)}, ${d.orders} đơn (${d.doneOrders} hoàn tất), đang mở ${d.open} đơn trị giá ${m(d.pipeline)}, khách còn nợ ${m(d.unpaid)}`,
      '', 'SẢN PHẨM ĐANG BÁN (tên | mã | nhóm | giá bán | giá vốn | còn có thể bán | ghi chú):',
    ];
    const products = state.products.filter((p) => p.active).map((p) => {
      const avail = int(p.stock) - reservedQty(state, p.id);
      return `- ${one(p.name, 120)} | ${one(p.sku, 40) || '-'} | ${one(p.category, 60) || '-'} | ${m(p.price)} | ${m(p.cost)} | ${avail} | ${one(p.note, 200) || '-'}`;
    });
    const stopped = state.products.filter((p) => !p.active).map((p) => one(p.name, 80));
    const orders = state.orders.slice().sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 40).map((o) => {
      const t = orderTotals(o), c = byId[o.customerId];
      return `- ${o.code} | ${o.date || '-'} | ${STATUS_LABEL[o.status]} | ${c ? one(c.name, 60) : 'Khách lẻ'} | ${o.items.map((it) => one(it.name, 60) + ' x' + it.qty).join(', ')} | tổng ${m(t.total)} | còn thu ${m(t.due)}`;
    });
    const customers = state.customers.slice(0, 80).map((c) => {
      const s = customerStats(state, c.id);
      return `- ${one(c.name, 60)} | ${c.channel} | ${one(c.tags, 80) || '-'} | ${s.orders} đơn, đã mua ${m(s.spent)}${c.nextFollowUp ? ' | hẹn chăm sóc ' + c.nextFollowUp : ''}`;
    });
    const templates = state.templates.map((t) => `- ${one(t.title, 60)}: ${one(t.body, 400)}`);
    const sections = [
      [lines.pop(), products.length ? products : ['(chưa có sản phẩm)']],
      ['NGỪNG BÁN:', stopped.length ? [stopped.join(', ')] : []],
      ['ĐƠN GẦN ĐÂY (mã | ngày | trạng thái | khách | hàng | tổng | còn thu):', orders],
      ['KHÁCH (tên | kênh | nhãn | lịch sử):', customers],
      ['MẪU TIN NHẮN CỦA SHOP:', templates],
    ];
    let out = lines.join('\n');
    for (const [title, rows] of sections) {
      if (!rows.length) continue;
      let block = '\n\n' + title;
      for (const r of rows) {
        if (out.length + block.length + r.length + 40 > maxChars) { block += '\n(… còn nữa, đã lược bớt)'; break; }
        block += '\n' + r;
      }
      if (out.length + block.length > maxChars) break;
      out += block;
    }
    return out.slice(0, maxChars);
  }

  const api = { STATUSES, STATUS_LABEL, OPEN, CHANNELS, CURRENCIES, formatMoney, emptyState, defaultTemplates, nextId, nextOrderCode,
    cleanProduct, cleanCustomer, cleanOrder, orderTotals, setOrderStatus, reservedQty, customerStats, addDays, dashboard,
    itemsText, fillTemplate, templateContext, parseBackup, backupJson, ordersCsv, sampleState, clone, chatContext, brief };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SSH = api;
})(typeof window !== 'undefined' ? window : globalThis);
