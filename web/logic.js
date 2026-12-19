/* Support Sale Hani: pure domain logic (no DOM). Runs in the browser (window.SSH) and in Node (tests).
 * The user is a car sales advisor (not a shop owner): customers move through a pipeline
 * lead → test drive → consultation/quote → ordered → delivered (or lost). Brand and model names are data the
 * user enters, never hard-coded. */
(function (root) {
  'use strict';
  const STAGES = ['lead', 'testdrive', 'consult', 'ordered', 'delivered', 'lost'];
  const STAGE_LABEL = { lead: 'Mới quan tâm', testdrive: 'Lái thử', consult: 'Tư vấn / báo giá', ordered: 'Đã đặt · chờ giao', delivered: 'Đã giao xe', lost: 'Không mua' };
  const OPEN = ['lead', 'testdrive', 'consult', 'ordered'];
  const CHANNELS = ['Showroom (walk-in)', 'Đặt lái thử online', 'Website / form', 'Điện thoại', 'Email', 'LINE', 'Giới thiệu', 'Sự kiện', 'Khác'];
  const PAYMENTS = ['Chưa rõ', 'Tiền mặt', 'Vay (ローン)', 'Thuê (リース)'];
  const CURRENCIES = ['JPY', 'VND'];
  const FORMAT_VERSION = 2;

  const int = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };
  const nonNeg = (v) => Math.max(0, int(v));
  const str = (v, max = 500) => String(v == null ? '' : v).trim().slice(0, max);
  const isDate = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
  const date = (v) => (isDate(v) ? v : '');

  function formatMoney(amount, currency) {
    const v = int(amount);
    const s = Math.abs(v).toLocaleString('en-US');
    return (v < 0 ? '-' : '') + (currency === 'JPY' ? '¥' + s : s.replace(/,/g, '.') + ' ₫');
  }
  /** 2026-12-20 → 2026年12月20日 (for Japanese customer messages). */
  function jaDate(iso) { return isDate(iso) ? `${+iso.slice(0, 4)}年${+iso.slice(5, 7)}月${+iso.slice(8, 10)}日` : ''; }

  function emptyState() {
    return {
      format: FORMAT_VERSION,
      settings: { displayName: '', currency: 'JPY', followUpDays: 3, codePrefix: 'D' },
      models: [], customers: [], deals: [], templates: defaultTemplates(), seq: 0,
    };
  }

  /** Customer messages in Japanese business keigo (the advisor's customers are in Japan); editable. */
  function defaultTemplates() {
    return [
      { id: 't-thanks', title: 'Cảm ơn đã quan tâm (お問い合わせのお礼)', body: '{ten}様\n\nこの度はお問い合わせいただき、誠にありがとうございます。担当の{toi}と申します。\n{mau_xe}についてご不明な点がございましたら、お気軽にお申し付けください。試乗のご予約も承っております。\n\n今後ともどうぞよろしくお願いいたします。' },
      { id: 't-testdrive', title: 'Xác nhận lịch lái thử (試乗のご案内)', body: '{ten}様\n\n試乗のご予約をいただき、誠にありがとうございます。\n日時：{ngay_lai_thu}\n車種：{mau_xe}\n当日は運転免許証をお持ちくださいますよう、お願いいたします。\nお会いできることを楽しみにしております。\n\n{toi}' },
      { id: 't-after', title: 'Cảm ơn sau lái thử (試乗のお礼)', body: '{ten}様\n\n本日はお忙しい中、{mau_xe}の試乗にお越しいただき、誠にありがとうございました。\nお見積り、補助金、お支払い方法など、ご不明な点がございましたらいつでもご連絡ください。\n\n{toi}' },
      { id: 't-quote', title: 'Gửi báo giá (お見積りの送付)', body: '{ten}様\n\nご依頼いただきましたお見積りをお送りいたします。\n車種：{mau_xe}\n車両価格（参考）：{gia}\n※価格・補助金・納期は変更となる場合がございます。最新の情報は公式サイトにてご確認ください。\nご検討のほど、よろしくお願いいたします。\n\n{toi}' },
      { id: 't-delivery', title: 'Báo ngày giao xe (納車日のご案内)', body: '{ten}様\n\nご注文いただきました{mau_xe}の納車予定日が決まりましたので、ご案内いたします。\n納車予定日：{ngay_giao}\n当日のお手続きにつきましては、改めてご連絡いたします。\n\n{toi}' },
      { id: 't-care', title: 'Hỏi thăm sau giao xe (納車後のご連絡)', body: '{ten}様\n\n{mau_xe}をご納車いただいてからしばらく経ちましたが、その後お車の調子はいかがでしょうか。\nご不明な点やお困りのことがございましたら、お気軽にご連絡ください。\n\n{toi}' },
    ];
  }

  function nextId(state, prefix) { state.seq = int(state.seq) + 1; return prefix + '-' + state.seq.toString(36) + '-' + Date.now().toString(36).slice(-4); }

  function nextDealCode(state) {
    const prefix = str(state.settings.codePrefix, 6) || 'D';
    const max = state.deals.reduce((m, o) => { const mm = String(o.code || '').match(/-(\d+)$/); return mm ? Math.max(m, Number(mm[1])) : m; }, 0);
    return prefix + '-' + String(max + 1).padStart(4, '0');
  }

  function cleanModel(x) {
    return { id: str(x.id, 40), name: str(x.name, 120), trim: str(x.trim, 120), price: nonNeg(x.price), source: str(x.source, 300),
      checkedAt: date(x.checkedAt), note: str(x.note, 1000), active: x.active !== false };
  }
  function cleanCustomer(x) {
    return { id: str(x.id, 40), name: str(x.name, 120), phone: str(x.phone, 40), channel: CHANNELS.includes(x.channel) ? x.channel : 'Khác',
      handle: str(x.handle, 120), tags: str(x.tags, 200), area: str(x.area, 80), note: str(x.note, 2000),
      nextFollowUp: date(x.nextFollowUp), createdAt: date(x.createdAt) };
  }
  function cleanDeal(x) {
    return {
      id: str(x.id, 40), code: str(x.code, 20), customerId: str(x.customerId, 40), modelId: str(x.modelId, 40), modelName: str(x.modelName, 120),
      config: str(x.config, 300), stage: STAGES.includes(x.stage) ? x.stage : 'lead',
      testDriveDate: date(x.testDriveDate), orderDate: date(x.orderDate), deliveryDate: date(x.deliveryDate),
      price: nonNeg(x.price), payment: PAYMENTS.includes(x.payment) ? x.payment : 'Chưa rõ', tradeIn: str(x.tradeIn, 200), subsidy: nonNeg(x.subsidy),
      lostReason: str(x.lostReason, 300), note: str(x.note, 2000), createdAt: date(x.createdAt), updatedAt: date(x.updatedAt),
    };
  }

  /** Move a deal to another stage; fills the order / delivery date with today when missing and books an
   *  after-delivery follow-up for the customer. Returns a new state. */
  function setDealStage(state, id, stage, today) {
    if (!STAGES.includes(stage)) throw new Error('Giai đoạn không hợp lệ');
    const s = clone(state);
    const d = s.deals.find((x) => x.id === id);
    if (!d) throw new Error('Không tìm thấy cơ hội');
    d.stage = stage; d.updatedAt = today;
    if (stage === 'ordered' && !d.orderDate) d.orderDate = today;
    if (stage === 'delivered') {
      if (!d.orderDate) d.orderDate = today;
      if (!d.deliveryDate || d.deliveryDate > today) d.deliveryDate = today;
      const c = s.customers.find((x) => x.id === d.customerId);
      if (c) c.nextFollowUp = addDays(today, Math.max(7, int(s.settings.followUpDays) * 5));
    }
    return s;
  }

  function customerStats(state, customerId) {
    const list = state.deals.filter((d) => d.customerId === customerId);
    const open = list.filter((d) => OPEN.includes(d.stage)).sort((a, b) => STAGES.indexOf(b.stage) - STAGES.indexOf(a.stage));
    return { deals: list.length, delivered: list.filter((d) => d.stage === 'delivered').length, openStage: open.length ? open[0].stage : '',
      lastActivity: list.map((d) => d.updatedAt || d.createdAt).filter(Boolean).sort().pop() || '' };
  }

  function addDays(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }

  function dashboard(state, today) {
    const month = today.slice(0, 7);
    const prevMonth = addDays(month + '-01', -1).slice(0, 7);
    const deals = state.deals;
    const inM = (k, m = month) => (d) => (d[k] || '').startsWith(m);
    const delivered = deals.filter((d) => d.stage === 'delivered');
    const ordered = deals.filter((d) => d.stage === 'ordered' || d.stage === 'delivered');
    const open = deals.filter((d) => OPEN.includes(d.stage));
    const byId = Object.fromEntries(state.customers.map((c) => [c.id, c]));
    const week = addDays(today, 7), fortnight = addDays(today, 14);
    const mix = {};
    ordered.filter(inM('orderDate')).forEach((d) => { const k = d.modelName || 'Chưa chọn mẫu'; mix[k] = (mix[k] || 0) + 1; });
    return {
      month,
      deliveries: delivered.filter(inM('deliveryDate')).length, prevDeliveries: delivered.filter(inM('deliveryDate', prevMonth)).length,
      orders: ordered.filter(inM('orderDate')).length,
      testDrives: deals.filter(inM('testDriveDate')).filter((d) => d.testDriveDate <= today).length,
      newLeads: state.customers.filter((c) => (c.createdAt || '').startsWith(month)).length,
      open: open.length,
      stageCounts: Object.fromEntries(OPEN.map((st) => [st, open.filter((d) => d.stage === st).length])),
      testDrivesSoon: deals.filter((d) => ['lead', 'testdrive', 'consult'].includes(d.stage) && d.testDriveDate >= today && d.testDriveDate <= week)
        .sort((a, b) => a.testDriveDate.localeCompare(b.testDriveDate)),
      deliveriesSoon: deals.filter((d) => d.stage === 'ordered' && d.deliveryDate && d.deliveryDate <= fortnight)
        .sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate)),
      followUps: state.customers.filter((c) => c.nextFollowUp && c.nextFollowUp <= today).sort((a, b) => a.nextFollowUp.localeCompare(b.nextFollowUp)),
      stale: open.filter((d) => d.stage !== 'ordered' && (d.updatedAt || d.createdAt) && (d.updatedAt || d.createdAt) <= addDays(today, -7))
        .sort((a, b) => (a.updatedAt || a.createdAt).localeCompare(b.updatedAt || b.createdAt)),
      mix: Object.entries(mix).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n).slice(0, 5),
      customerOf: (d) => byId[d.customerId],
    };
  }

  function fillTemplate(body, ctx) {
    return String(body).replace(/\{(\w+)\}/g, (m, k) => (ctx[k] != null && ctx[k] !== '' ? String(ctx[k]) : m));
  }

  function templateContext(state, { customer, deal } = {}) {
    const model = deal && state.models.find((m) => m.id === deal.modelId);
    const name = deal ? [deal.modelName || (model && model.name), deal.config].filter(Boolean).join(' ') : '';
    return {
      ten: customer ? customer.name : '', toi: state.settings.displayName, mau_xe: name, ma: deal ? deal.code : '',
      ngay_lai_thu: deal ? jaDate(deal.testDriveDate) : '', ngay_giao: deal ? jaDate(deal.deliveryDate) : '',
      gia: deal && deal.price ? formatMoney(deal.price, state.settings.currency) : '',
    };
  }

  /** Format 1 was an online-shop layout (products / orders). Keep customers, turn orders into deals and
   *  products into models; stock and cost price have no meaning for a car advisor and are dropped. */
  function migrateV1(d) {
    const st = { new: 'consult', confirmed: 'ordered', shipping: 'ordered', done: 'delivered', cancelled: 'lost' };
    const items = (o) => (Array.isArray(o.items) ? o.items : []);
    return Object.assign({}, d, {
      settings: { displayName: d.settings && d.settings.shopName !== 'Hani' ? d.settings.shopName : '', currency: d.settings && d.settings.currency,
        followUpDays: d.settings && d.settings.followUpDays, codePrefix: d.settings && d.settings.orderPrefix },
      models: (d.products || []).map((p) => ({ id: p.id, name: p.name, trim: p.category, price: p.price, note: p.note, active: p.active })),
      deals: (d.orders || []).map((o) => {
        const sub = items(o).reduce((s, it) => s + nonNeg(it.qty) * nonNeg(it.price), 0);
        return { id: o.id, code: o.code, customerId: o.customerId, modelId: (items(o)[0] || {}).productId,
          modelName: items(o).map((it) => it.name + (nonNeg(it.qty) > 1 ? ' x' + it.qty : '')).join(', '),
          stage: st[o.status] || 'lead', orderDate: ['confirmed', 'shipping', 'done'].includes(o.status) ? o.date : '',
          deliveryDate: o.status === 'done' ? o.date : '', price: Math.max(0, sub - nonNeg(o.discount)), note: o.note, createdAt: o.date, updatedAt: o.date };
      }),
      templates: defaultTemplates(),
    });
  }

  /** Check a backup / server copy before use (never trust outside data). Accepts format 1 and 2. */
  function parseBackup(text) {
    let raw;
    try { raw = JSON.parse(text); } catch (e) { throw new Error('File không phải JSON hợp lệ'); }
    if (!raw || raw.app !== 'support-sale-hani' || !raw.data) throw new Error('Không phải file sao lưu của Support Sale Hani');
    let d = raw.data;
    if (!d.deals && (d.orders || d.products)) d = migrateV1(d);
    const base = emptyState(), set = d.settings || {};
    const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
    const templates = arr(d.templates, 100).map((t) => ({ id: str(t.id, 40), title: str(t.title, 80), body: str(t.body, 3000) })).filter((t) => t.id && t.title);
    return {
      format: FORMAT_VERSION,
      settings: {
        displayName: str(set.displayName, 60),
        currency: CURRENCIES.includes(set.currency) ? set.currency : base.settings.currency,
        followUpDays: Math.min(60, Math.max(1, int(set.followUpDays) || 3)),
        codePrefix: str(set.codePrefix, 6).replace(/[^\w]/g, '') || base.settings.codePrefix,
      },
      models: arr(d.models, 2000).map(cleanModel).filter((p) => p.id && p.name),
      customers: arr(d.customers, 20000).map(cleanCustomer).filter((c) => c.id && c.name),
      deals: arr(d.deals, 50000).map(cleanDeal).filter((o) => o.id),
      templates: templates.length ? templates : base.templates,
      seq: nonNeg(d.seq),
    };
  }

  function backupJson(state, now) {
    return JSON.stringify({ app: 'support-sale-hani', format: FORMAT_VERSION, savedAt: now, data: state }, null, 2);
  }

  function dealsCsv(state) {
    const byId = Object.fromEntries(state.customers.map((c) => [c.id, c]));
    const q = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const head = ['Mã', 'Khách', 'Kênh', 'Mẫu xe', 'Cấu hình', 'Giai đoạn', 'Lái thử', 'Ngày đặt', 'Ngày giao', 'Giá', 'Thanh toán', 'Trợ cấp ước tính', 'Xe cũ đổi'];
    const rows = state.deals.slice().sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')).map((d) => {
      const c = byId[d.customerId] || {};
      return [d.code, c.name, c.channel, d.modelName, d.config, STAGE_LABEL[d.stage], d.testDriveDate, d.orderDate, d.deliveryDate, d.price, d.payment, d.subsidy, d.tradeIn];
    });
    return '\ufeff' + [head].concat(rows).map((r) => r.map(q).join(',')).join('\r\n');
  }

  function clone(x) { return JSON.parse(JSON.stringify(x)); }

  /** Sample (fake) data to try the app. */
  function sampleState(today) {
    const s = emptyState();
    s.settings.displayName = 'Sample Advisor';
    s.models = [
      cleanModel({ id: 'm1', name: 'Sample Model A', trim: 'Standard', price: 5000000, source: 'https://example.com/sample-model-a', checkedAt: addDays(today, -3) }),
      cleanModel({ id: 'm2', name: 'Sample Model A', trim: 'Long Range', price: 6000000, source: 'https://example.com/sample-model-a', checkedAt: addDays(today, -40) }),
      cleanModel({ id: 'm3', name: 'Sample Model B', trim: 'Standard', price: 5800000, note: 'SUV 5 chỗ (mẫu)' }),
    ];
    const C = (id, name, channel, follow, created, tags) => cleanCustomer({ id, name, channel, phone: '090-0000-000' + id.slice(1), nextFollowUp: follow, createdAt: created, tags });
    s.customers = [
      C('c1', 'Sample Khách 01', 'Showroom (walk-in)', addDays(today, -1), addDays(today, -50), 'Gia đình'),
      C('c2', 'Sample Khách 02', 'Đặt lái thử online', today, addDays(today, -6), ''),
      C('c3', 'Sample Khách 03', 'Giới thiệu', addDays(today, 5), addDays(today, -20), 'Có xe cũ'),
      C('c4', 'Sample Khách 04', 'Website / form', '', addDays(today, -2), ''),
    ];
    const D = (id, n, c, m, stage, extra) => { const mm = s.models.find((x) => x.id === m); return cleanDeal(Object.assign({ id, code: 'D-' + String(n).padStart(4, '0'), customerId: c, modelId: m, modelName: mm.name, config: mm.trim, price: mm.price, stage }, extra)); };
    s.deals = [
      D('d1', 1, 'c1', 'm2', 'delivered', { testDriveDate: addDays(today, -45), orderDate: addDays(today, -40), deliveryDate: addDays(today, -5), payment: 'Vay (ローン)', subsidy: 650000, createdAt: addDays(today, -50), updatedAt: addDays(today, -5) }),
      D('d2', 2, 'c2', 'm1', 'testdrive', { testDriveDate: addDays(today, 1), createdAt: addDays(today, -6), updatedAt: addDays(today, -6) }),
      D('d3', 3, 'c3', 'm3', 'ordered', { testDriveDate: addDays(today, -18), orderDate: addDays(today, -10), deliveryDate: addDays(today, 9), payment: 'Tiền mặt', tradeIn: 'Xe xăng 2015 (mẫu)', createdAt: addDays(today, -20), updatedAt: addDays(today, -10) }),
      D('d4', 4, 'c4', 'm1', 'consult', { createdAt: addDays(today, -12), updatedAt: addDays(today, -9) }),
    ];
    s.seq = 20;
    return s;
  }

  /** Morning brief for the memory account: tasks from memory, today's sales to-dos and the monthly goal. */
  function brief(state, memory, profile, today) {
    const d = dashboard(state, today);
    const tasks = (memory || []).filter((m) => m.status === 'active' && m.type === 'viec' && isDate(m.due)).sort((a, b) => a.due.localeCompare(b.due));
    const soonEnd = addDays(today, 3);
    const goal = int((profile || {}).goalUnits);
    const [y, mo, day] = today.split('-').map(Number), days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
    return {
      due: tasks.filter((m) => m.due <= today), soon: tasks.filter((m) => m.due > today && m.due <= soonEnd),
      pending: (memory || []).filter((m) => m.status === 'pending').length,
      followUps: d.followUps, testDrivesToday: d.testDrivesSoon.filter((x) => x.testDriveDate === today).length,
      deliveriesSoon: d.deliveriesSoon.length, stale: d.stale.length,
      deliveries: d.deliveries, goal, goalPct: goal > 0 ? Math.floor((d.deliveries * 100) / goal) : null, expectedPct: Math.round((day * 100) / days),
    };
  }

  /**
   * Sales facts sent with each chatbot question (plain text, bounded). Customer phone, LINE/email handle and
   * notes, and deal notes, are never included: the bot only needs names, stages, models and dates.
   */
  function chatContext(state, today, maxChars = 24000) {
    const cur = state.settings.currency;
    const m = (v) => formatMoney(v, cur);
    const d = dashboard(state, today);
    const byId = Object.fromEntries(state.customers.map((c) => [c.id, c]));
    const one = (v, n) => str(v, n).replace(/\s+/g, ' ');
    const lines = [
      `Tư vấn viên: ${one(state.settings.displayName, 60) || '(chưa đặt tên)'} · tiền tệ ${cur} · hôm nay ${today}`,
      `Tháng ${d.month}: giao ${d.deliveries} xe (tháng trước ${d.prevDeliveries}), ${d.orders} đơn đặt, ${d.testDrives} buổi lái thử, ${d.newLeads} khách mới; pipeline đang mở ${d.open}: ` +
        OPEN.map((st) => `${STAGE_LABEL[st]} ${d.stageCounts[st]}`).join(', '),
      '', 'MẪU XE & GIÁ THAM KHẢO người dùng đã nhập (mẫu | cấu hình | giá | nguồn | ngày kiểm tra | ghi chú):',
    ];
    const models = state.models.filter((p) => p.active).map((p) =>
      `- ${one(p.name, 120)} | ${one(p.trim, 80) || '-'} | ${p.price ? m(p.price) : '-'} | ${one(p.source, 200) || 'chưa có nguồn'} | ${p.checkedAt || 'chưa kiểm tra'} | ${one(p.note, 200) || '-'}`);
    const deals = state.deals.slice().sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '')).slice(0, 60).map((x) => {
      const c = byId[x.customerId];
      return `- ${x.code} | ${STAGE_LABEL[x.stage]} | ${c ? one(c.name, 60) + (c.area ? ' (' + one(c.area, 40) + ')' : '') : 'Khách chưa ghi'} | ${one([x.modelName, x.config].filter(Boolean).join(' '), 120) || '-'} | lái thử ${x.testDriveDate || '-'} | đặt ${x.orderDate || '-'} | giao ${x.deliveryDate || '-'} | ${x.price ? m(x.price) : '-'} | ${x.payment}${x.subsidy ? ' | trợ cấp ước tính ' + m(x.subsidy) : ''}${x.tradeIn ? ' | có xe cũ đổi' : ''}${x.stage === 'lost' && x.lostReason ? ' | lý do: ' + one(x.lostReason, 100) : ''}`;
    });
    const customers = state.customers.slice(0, 80).map((c) => {
      const s = customerStats(state, c.id);
      return `- ${one(c.name, 60)} | ${one(c.area, 80) || 'chưa rõ khu vực'} | ${c.channel} | ${one(c.tags, 80) || '-'} | ${s.openStage ? STAGE_LABEL[s.openStage] : s.delivered ? 'đã giao ' + s.delivered + ' xe' : 'chưa có cơ hội'}${c.nextFollowUp ? ' | hẹn liên hệ ' + c.nextFollowUp : ''}`;
    });
    const templates = state.templates.map((t) => `- ${one(t.title, 80)}: ${one(t.body, 300)}`);
    const sections = [
      [lines.pop(), models.length ? models : ['(chưa nhập mẫu xe)']],
      ['CƠ HỘI BÁN (mã | giai đoạn | khách | mẫu xe | lái thử | đặt | giao | giá | thanh toán):', deals],
      ['KHÁCH (tên | khu vực | kênh | nhãn | tình trạng):', customers],
      ['MẪU TIN NHẮN:', templates],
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

  /* ---- video studio helpers (pure; the canvas renderer lives in video.js) ---- */
  const VIDEO_SIZES = { '9:16': [1080, 1920], '16:9': [1920, 1080], '1:1': [1080, 1080] };
  function videoSize(aspect) { const s = VIDEO_SIZES[aspect] || VIDEO_SIZES['9:16']; return { width: s[0], height: s[1] }; }
  /** Scenes → start/end seconds; each scene 2–8 s; returns {items, total}. */
  function videoTimeline(scenes) {
    let t = 0;
    const items = (Array.isArray(scenes) ? scenes : []).map((sc) => {
      const d = Math.max(2, Math.min(8, Number(sc && sc.seconds) || 4));
      const it = { scene: sc, start: t, end: t + d };
      t += d;
      return it;
    });
    return { items, total: t };
  }
  /** Scene at time t (seconds) with its local progress 0..1. */
  function videoSceneAt(timeline, t) {
    const items = timeline.items;
    if (!items.length) return null;
    const it = items.find((x) => t >= x.start && t < x.end) || items[items.length - 1];
    return { index: items.indexOf(it), item: it, local: Math.max(0, Math.min(1, (t - it.start) / (it.end - it.start))), elapsed: Math.max(0, t - it.start) };
  }
  /** Wraps text to lines no wider than maxWidth using measure(text) → px. Words break on spaces; CJK breaks per character;
   *  Japanese closing punctuation never starts a line. At most maxLines lines (last one ends with …). */
  function wrapText(text, measure, maxWidth, maxLines = 4) {
    const tokens = String(text || '').match(/[\u3000-\u9fff\uff00-\uffef]|[^\s\u3000-\u9fff\uff00-\uffef]+|\s+/g) || [];
    const lines = [];
    let cur = '';
    for (const tok of tokens) {
      if (/^\s+$/.test(tok)) { if (cur) cur += ' '; continue; }
      const next = cur + tok;
      if (!cur || measure(next.trimEnd()) <= maxWidth || /^[、。，．！？）」』ー…・]$/.test(tok)) { cur = next; continue; }
      lines.push(cur.trimEnd());
      cur = tok;
    }
    if (cur.trim()) lines.push(cur.trimEnd());
    // Japanese: no orphan of 1–2 characters on the last line; move characters down from the line above.
    const n = lines.length;
    if (n >= 2 && [...lines[n - 1]].length <= 2 && !/\s/.test(lines[n - 1] + lines[n - 2])) {
      let prev = [...lines[n - 2]], last = lines[n - 1];
      while (prev.length - 1 > [...last].length && measure(prev[prev.length - 1] + last) <= maxWidth && !/^[、。，．！？）」』ー…・]$/.test(prev[prev.length - 1])) last = prev.pop() + last;
      lines[n - 2] = prev.join(''); lines[n - 1] = last;
    }
    if (lines.length > maxLines) { const kept = lines.slice(0, maxLines); kept[maxLines - 1] = kept[maxLines - 1].replace(/.$/, '') + '…'; return kept; }
    return lines;
  }
  /** Best recordable type: MP4 (H.264) when the browser can, else WebM. isSupported = MediaRecorder.isTypeSupported. */
  function videoMime(isSupported, audio) {
    const list = audio
      ? ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      : ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
    const type = list.find((m) => { try { return isSupported(m); } catch (e) { return false; } }) || '';
    return { type, ext: /mp4/.test(type) ? 'mp4' : 'webm' };
  }
  /** The chosen research option → the request for the coordinator (≤ 1500 characters). */
  function researchRequest(option, extra) {
    const o = option || {};
    return [`Làm video theo phương án "${str(o.title, 100)}": ${str(o.concept, 500)}`,
      o.hook ? `Mở đầu 3 giây: ${str(o.hook, 200)}` : '', o.format ? `Định dạng: ${str(o.format, 120)}` : '',
      (o.beats || []).length ? `Các nhịp: ${o.beats.map((x, i) => `${i + 1}) ${str(x, 200)}`).join(' ')}` : '',
      str(extra, 400)].filter(Boolean).join('\n').slice(0, 1500);
  }
  /** Page style + chosen option, given to the coordinator and the crew as data (≤ 2000 characters). */
  function researchStyle(research, option) {
    const r = research || {}, p = r.page || {};
    return [p.name || p.summary ? `PHONG CÁCH PAGE ${str(p.name, 120)}: ${str(p.summary, 600)}` : '',
      (p.formats || []).length ? `Định dạng hay dùng: ${p.formats.join('; ')}` : '', (p.hooks || []).length ? `Kiểu mở đầu: ${p.hooks.join('; ')}` : '',
      p.pacing ? `Nhịp: ${p.pacing}` : '', p.tone ? `Giọng: ${p.tone}` : '', p.cta ? `Kêu gọi: ${p.cta}` : '',
      (r.trends || []).length ? `Trend: ${r.trends.slice(0, 4).map((t) => t.name).join('; ')}` : '',
      option ? `PHƯƠNG ÁN ĐÃ CHỌN: ${str(option.title, 100)}: ${str(option.concept, 400)} · mở đầu: ${str(option.hook, 200)}` : '']
      .filter(Boolean).join('\n').slice(0, 2000);
  }
  /** Pairing code for tools/muse-worker.mjs: base64url of {u: API URL, s: secret}. */
  function pairCode(url, secret) {
    const json = JSON.stringify({ u: url, s: secret });
    const b64 = typeof btoa === 'function' ? btoa(json) : Buffer.from(json, 'utf8').toString('base64');
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  /** The voice director's lines become the scenes' narration. */
  function applyVoice(storyboard, voice) {
    const lines = (voice && voice.lines) || [];
    return Object.assign({}, storyboard, { scenes: storyboard.scenes.map((sc, i) => {
      const l = lines.find((x) => x.scene === i + 1);
      return l && l.text ? Object.assign({}, sc, { narration: l.text }) : sc;
    }) });
  }
  /** Production kit as Markdown: storyboard, voice, shots, sound, post, research. */
  function videoKitMarkdown(sb, crew, research, option) {
    crew = crew || {};
    const tl = videoTimeline(sb.scenes), t = (x) => `${Math.floor(x / 60)}:${String(Math.round(x % 60)).padStart(2, '0')}`;
    const voice = crew.voice || {}, shots = crew.shots || {}, sound = crew.sound || {}, post = crew.post || {};
    const by = (list, n) => (list || []).filter((x) => x.scene === n);
    const out = [`# ${sb.title}`, '', `${sb.aspect} · ${Math.round(tl.total)} giây · ${sb.scenes.length} cảnh`];
    if (option) out.push('', `Phương án: **${option.title}**: ${option.concept}`);
    if (research && research.page && research.page.summary) out.push(`Phong cách page: ${research.page.summary}`);
    if (voice.direction) out.push('', '## Giọng đọc', voice.direction);
    if (shots.gear) out.push('', '## Thiết bị', shots.gear);
    out.push('', '## Phân cảnh');
    tl.items.forEach((it, i) => {
      const sc = it.scene, n = i + 1;
      out.push('', `### Cảnh ${n} · ${t(it.start)}–${t(it.end)} · ${sc.type}`);
      const text = [sc.heading, sc.value, sc.label, ...(sc.lines || []), sc.left && sc.left.value ? `${sc.left.label} ${sc.left.value} / ${sc.right.label} ${sc.right.value}` : ''].filter(Boolean);
      if (text.length) out.push(`- Chữ trên hình: ${text.join(' · ')}`);
      if (sc.caption) out.push(`- Phụ đề: ${sc.caption}`);
      by(voice.lines, n).forEach((l) => out.push(`- 🎙 Lời đọc: ${l.text}${l.vi ? ` (${l.vi})` : ''}${l.tip ? ` · cách đọc: ${l.tip}` : ''}`));
      if (!by(voice.lines, n).length && sc.narration) out.push(`- 🎙 Lời đọc: ${sc.narration}`);
      by(shots.shots, n).forEach((s) => out.push(`- 🎥 Quay: ${[s.shot, s.angle, s.move, s.place, s.props].filter(Boolean).join(' · ')}${s.tip ? ` · mẹo: ${s.tip}` : ''}`));
      by(sound.cues, n).forEach((c) => out.push(`- 🔊 Âm thanh: ${c.sfx}`));
    });
    if ((shots.broll || []).length) out.push('', '## Cảnh phụ nên quay sẵn', ...shots.broll.map((x) => `- ${x}`));
    if (sound.music) {
      const m = sound.music;
      out.push('', '## Nhạc', [m.mood, m.bpm ? `${m.bpm} BPM` : '', (m.search || []).length ? `tìm: ${m.search.join(', ')}` : ''].filter(Boolean).join(' · '));
      if (m.why) out.push(m.why);
      if (sound.mix) out.push(`Mix: ${sound.mix}`);
    }
    if (post.caption || sb.post) {
      out.push('', '## Đăng bài', post.caption || sb.post);
      if ((post.hashtags || []).length) out.push('', post.hashtags.join(' '));
      if (post.pinned) out.push('', `Bình luận ghim: ${post.pinned}`);
      if (post.time) out.push(`Giờ đăng: ${post.time}`);
      if (post.cover && post.cover.title) out.push(`Ảnh bìa: ${post.cover.title}${post.cover.hint ? ` · ${post.cover.hint}` : ''}`);
    }
    if ((sb.warnings || []).length) out.push('', '## Kiểm tra trước khi đăng', ...sb.warnings.map((w) => `- ${w}`));
    const src = (sb.sources || []).concat((research && research.sources) || []);
    if (src.length) out.push('', '## Nguồn', ...src.map((s) => `- ${s.title || s.url}: ${s.url}`));
    return out.join('\n') + '\n';
  }
  /** Where each cloned line goes: 0.15 s after its scene starts; `over` = seconds it runs past the scene. */
  function voicePlacement(timeline, clips) {
    return (clips || []).map((c) => {
      const it = timeline.items[c.scene - 1];
      if (!it) return null;
      const at = it.start + 0.15, end = at + c.ms / 1000;
      return { scene: c.scene, at, end, over: Math.max(0, Math.round((end - it.end) * 10) / 10) };
    }).filter(Boolean);
  }
  /** Mono float samples → 16-bit PCM WAV bytes (for previewing the assembled voice). */
  function wavBytes(samples, rate) {
    const n = samples.length, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
    v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, 'data'); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const x = Math.max(-1, Math.min(1, samples[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
    return new Uint8Array(buf);
  }
  /** Context sent to the video agents: the chosen car models only (no customer data). */
  function videoContext(state, modelIds) {
    const m = (v) => formatMoney(v, state.settings.currency);
    const pick = state.models.filter((x) => (modelIds || []).includes(x.id));
    return [`Tư vấn viên: ${str(state.settings.displayName, 60) || '(chưa đặt tên)'}`]
      .concat(pick.map((x) => `Mẫu xe: ${str(x.name, 120)} ${str(x.trim, 80)} | giá tham khảo ${x.price ? m(x.price) : '-'} | nguồn ${str(x.source, 200) || '-'} | kiểm tra ${x.checkedAt || '-'} | ${str(x.note, 200)}`))
      .join('\n');
  }

  const api = { STAGES, STAGE_LABEL, OPEN, CHANNELS, PAYMENTS, CURRENCIES, FORMAT_VERSION, formatMoney, jaDate, emptyState, defaultTemplates, nextId,
    nextDealCode, cleanModel, cleanCustomer, cleanDeal, setDealStage, customerStats, addDays, dashboard, fillTemplate, templateContext,
    migrateV1, parseBackup, backupJson, dealsCsv, sampleState, clone, chatContext, brief,
    videoSize, videoTimeline, videoSceneAt, wrapText, videoMime, videoContext, researchRequest, researchStyle, pairCode, applyVoice, videoKitMarkdown, voicePlacement, wavBytes };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.SSH = api;
})(typeof window !== 'undefined' ? window : globalThis);
