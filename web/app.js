/* Support Sale Hani: user interface. Data lives on the private Apps Script backend; see ARCHITECTURE.md. */
(function () {
  'use strict';
  const L = window.SSH;
  const META = 'ssh.meta.v1';
  const SESSION = 'ssh.session.v1';
  const CFG = window.SSH_CONFIG || {};

  /* ---------- state ---------- */
  let S = null;               // business data, only in memory after login
  const CHAT_MODE = 'ssh.chatmode.v1';  // only the chosen speed is kept in the browser
  const MODES = [
    ['instant', 'Instant', 'Trả lời ngay từ dữ liệu shop, không tìm web'],
    ['normal', 'Normal', 'Cân bằng; tìm web khi cần, có nguồn tham khảo'],
    ['deep', 'Deep thinking', 'Suy nghĩ kỹ, phân tích sâu; chậm hơn'],
  ];
  const savedMode = () => { try { const m = localStorage.getItem(CHAT_MODE); return MODES.some((x) => x[0] === m) ? m : 'normal'; } catch (e) { return 'normal'; } };
  const UI = { tab: 'chat', chat: [], chatLoaded: false, remember: false, memory: [], profile: {}, profileFields: [], styles: 0, memFilter: 'active', chatDraft: '', chatBusy: false, chatUsage: '', chatMode: savedMode(), orderFilter: 'open', search: '', quote: [], quoteCustomer: '' };
  const SYNC = { version: 0, dirty: false, saving: false, error: '', savedAt: '', timer: 0 };

  function persist(next, message) {
    S = next;
    SYNC.dirty = true;
    scheduleSave(600);
    if (message) toast(message);
    render();
  }

  /* ---------- server ---------- */
  async function api(op, payload) {
    let res;
    try {
      res = await fetch(CFG.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ op }, payload)), redirect: 'follow', credentials: 'omit' });
    } catch (e) { throw Object.assign(new Error('Không kết nối được máy chủ. Kiểm tra mạng.'), { code: 'NETWORK' }); }
    let out;
    try { out = await res.json(); } catch (e) { throw Object.assign(new Error('Máy chủ trả lời không hợp lệ.'), { code: 'SERVER' }); }
    if (!out.ok) throw Object.assign(new Error(out.message || 'Lỗi máy chủ'), { code: out.error });
    return out;
  }
  const session = () => { try { const x = JSON.parse(localStorage.getItem(SESSION) || 'null'); return x && x.expiresAt > Date.now() ? x : null; } catch (e) { return null; } };
  const setSession = (x) => { try { if (x) localStorage.setItem(SESSION, JSON.stringify(x)); else localStorage.removeItem(SESSION); } catch (e) { /* ignore */ } };
  let expiryTimer;
  function watchExpiry() {
    clearTimeout(expiryTimer);
    const x = session(); if (!x) return;
    expiryTimer = setTimeout(() => authExpired(), Math.min(x.expiresAt - Date.now(), 2147483000));
  }

  function scheduleSave(ms) {
    clearTimeout(SYNC.timer);
    SYNC.timer = setTimeout(saveNow, ms);
  }
  async function saveNow() {
    if (SYNC.saving || !SYNC.dirty || !S) return;
    const x = session(); if (!x) return authExpired();
    SYNC.saving = true; SYNC.error = ''; renderSync();
    const snapshot = S;
    try {
      const r = await api('save', { token: x.token, data: snapshot, baseVersion: SYNC.version });
      SYNC.version = r.version; SYNC.savedAt = r.savedAt;
      if (S === snapshot) SYNC.dirty = false;
    } catch (e) {
      if (e.code === 'AUTH_REQUIRED') { SYNC.saving = false; return authExpired(); }
      if (e.code === 'CONFLICT') { SYNC.saving = false; return conflictModal(); }
      SYNC.error = e.message;
      scheduleSave(15000);
    } finally { SYNC.saving = false; renderSync(); }
    if (SYNC.dirty) scheduleSave(400);
  }
  function syncLabel() {
    if (SYNC.error) return ['red', 'Chưa lưu được · thử lại'];
    if (SYNC.saving || SYNC.dirty) return ['confirmed', 'Đang lưu…'];
    return ['done', 'Đã lưu'];
  }
  function renderSync() {
    const el = document.getElementById('sync'); if (!el) return;
    const [tone, text] = syncLabel();
    el.className = 'pill ' + tone; el.textContent = text; el.title = SYNC.error || (SYNC.savedAt ? 'Lưu lúc ' + new Date(SYNC.savedAt).toLocaleString('vi-VN') : '');
  }
  async function loadFromServer() {
    const x = session(); if (!x) return showLogin();
    showBoot('Đang tải dữ liệu…');
    try {
      const r = await api('load', { token: x.token });
      S = r.data ? L.parseBackup(JSON.stringify({ app: 'support-sale-hani', data: r.data })) : L.emptyState();
      SYNC.version = r.version; SYNC.savedAt = r.savedAt; SYNC.dirty = false; SYNC.error = '';
      document.body.classList.remove('locked');
      watchExpiry();
      render();
      loadChatHistory();
    } catch (e) {
      if (e.code === 'AUTH_REQUIRED') { setSession(null); return showLogin(); }
      showBoot(e.message, true);
    }
  }
  function conflictModal() {
    openModal('Dữ liệu đã thay đổi ở nơi khác', '<p>Có thiết bị khác vừa lưu dữ liệu mới hơn. Chọn cách xử lý:</p><p class="muted">“Dùng bản của tôi” sẽ ghi đè bản trên máy chủ bằng dữ liệu đang mở ở đây (bản cũ vẫn nằm trong bản sao lưu hằng ngày).</p>',
      '<button type="button" class="btn" data-act="conflict-reload">Tải bản mới nhất</button><button type="button" class="btn primary" data-act="conflict-mine">Dùng bản của tôi</button>', null);
  }
  const meta = () => { try { return JSON.parse(localStorage.getItem(META) || '{}'); } catch (e) { return {}; } };
  const setMeta = (m) => { try { localStorage.setItem(META, JSON.stringify(Object.assign(meta(), m))); } catch (e) { /* ignore */ } };

  /* ---------- helpers ---------- */
  const $ = (sel, el = document) => el.querySelector(sel);
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ESC[c]);
  const money = (n) => L.formatMoney(n, S.settings.currency);
  const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const fmtDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
  const customer = (id) => S.customers.find((c) => c.id === id);
  const product = (id) => S.products.find((p) => p.id === id);
  const statusPill = (st) => `<span class="pill ${st}">${esc(L.STATUS_LABEL[st])}</span>`;
  const daysAgo = (iso) => Math.round((Date.parse(today()) - Date.parse(iso)) / 86400000);

  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }
  async function copy(text) {
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    toast('Đã sao chép, dán vào khung chat');
  }
  function download(name, content, type) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([content], { type }));
    a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  /* ---------- navigation ---------- */
  const NAV = [
    ['chat', 'Trợ lý AI', '✦'], ['today', 'Hôm nay', '◎'], ['orders', 'Đơn hàng', '▤'], ['customers', 'Khách hàng', '☺'],
    ['products', 'Sản phẩm', '◈'], ['messages', 'Tin nhắn & báo giá', '✉'], ['settings', 'Cài đặt & sao lưu', '⚙'],
  ];
  const SHORT = { chat: 'Trợ lý', today: 'Hôm nay', orders: 'Đơn', customers: 'Khách', products: 'Hàng' };
  function navHtml(short) {
    const d = L.dashboard(S, today());
    const counts = { today: d.followUps.length, orders: d.open };
    const more = short && !SHORT[UI.tab];
    return NAV.filter((n) => !short || SHORT[n[0]]).map(([id, label, ico]) => `
      <button class="nav-btn ${UI.tab === id ? 'active' : ''}" data-act="tab:${id}" ${UI.tab === id ? 'aria-current="page"' : ''}>
        <span class="ico" aria-hidden="true">${ico}</span><span>${esc(short ? SHORT[id] : label)}</span>${counts[id] ? `<span class="count">${counts[id]}</span>` : ''}
      </button>`).join('') + (short ? `<button class="nav-btn ${more ? 'active' : ''}" data-act="more" aria-haspopup="dialog"><span class="ico" aria-hidden="true">⋯</span><span>Thêm</span></button>` : '');
  }

  /* ---------- login (Google + email code) ---------- */
  const LOGIN = { step: 'google', challengeId: '', sentTo: '', resendAt: 0, error: '', busy: false, idToken: '', shown: '', timer: 0 };
  const gate = () => document.getElementById('gate');
  function showBoot(text, retry) {
    document.body.classList.add('locked');
    gate().innerHTML = `<div class="gate-card"><span class="brand-mark big">H</span><h1>Support Sale Hani</h1><p>${esc(text)}</p>${retry ? '<button class="btn primary" data-act="retry">Thử lại</button>' : ''}</div>`;
  }
  const resendWait = () => Math.max(0, Math.ceil((LOGIN.resendAt - Date.now()) / 1000));
  /** Countdown on the "Gửi lại mã" button only: never re-render the form, so the code being typed or
   *  pasted from Mail keeps its value and the keyboard/focus stays put. */
  function tickResend() {
    clearInterval(LOGIN.timer); LOGIN.timer = 0;
    const paint = () => {
      const b = document.querySelector('[data-act=resend]');
      if (!b || LOGIN.step !== 'code') { clearInterval(LOGIN.timer); LOGIN.timer = 0; return; }
      const w = resendWait();
      b.disabled = w > 0 || LOGIN.busy; b.textContent = w ? `Gửi lại sau ${w}s` : 'Gửi lại mã';
      if (!w) { clearInterval(LOGIN.timer); LOGIN.timer = 0; }
    };
    paint(); if (resendWait()) LOGIN.timer = setInterval(paint, 1000);
  }
  function showLogin() {
    document.body.classList.add('locked');
    if (!CFG.apiUrl) return showBoot('Chưa cấu hình máy chủ (API_URL). Xem DEPLOYMENT trong README.');
    const L2 = LOGIN;
    const wait = resendWait();
    const old = document.getElementById('otp');
    const typed = old ? old.value : '', hadFocus = old && document.activeElement === old;
    gate().innerHTML = `<div class="gate-card" role="dialog" aria-labelledby="gateTitle">
      <span class="brand-mark big">H</span><h1 id="gateTitle">Support Sale Hani</h1>
      ${L2.step === 'google' ? `<p>Đăng nhập bằng tài khoản Google được cấp quyền. Sau đó một mã xác minh sẽ được gửi về email.</p>
        <div id="gsiButton" class="gsi-slot"></div>${CFG.devLogin ? '<button class="btn" data-act="dev-google">Dev: đăng nhập thử</button>' : ''}`
      : `<p>Đã gửi mã 8 số đến <b>${esc(L2.sentTo)}</b>. Mã có hiệu lực 10 phút.</p>
        <form id="codeForm" class="code-form" novalidate><input id="otp" inputmode="numeric" autocomplete="one-time-code" maxlength="16" placeholder="••••••••" aria-label="Mã xác minh 8 số" required>
          <button class="btn primary" ${L2.busy ? 'disabled' : ''}>Xác minh</button></form>
        <div class="gate-links"><button class="btn ghost small" data-act="resend" ${wait ? 'disabled' : ''}>${wait ? `Gửi lại sau ${wait}s` : 'Gửi lại mã'}</button><button class="btn ghost small" data-act="login-restart">Đổi tài khoản</button></div>`}
      ${L2.busy ? '<p class="muted">Đang xử lý…</p>' : ''}${L2.error ? `<p class="gate-error" role="alert">${esc(L2.error)}</p>` : ''}
      <p class="gate-note">Phiên đăng nhập có hiệu lực 48 giờ, sau đó cần xác minh lại.${CFG.version ? ` <span class="muted">· bản ${esc(CFG.version)}</span>` : ''}</p></div>`;
    if (L2.step === 'google') { L2.shown = 'google'; mountGoogle(); return; }
    const i = document.getElementById('otp');
    if (i) {
      i.value = typed;
      // Focus only when the code screen first appears (or kept focus): not on every update.
      if (L2.shown !== 'code' || hadFocus) i.focus({ preventScroll: true });
    }
    L2.shown = 'code';
    tickResend();
  }
  function mountGoogle() {
    const draw = () => {
      const slot = document.getElementById('gsiButton'); if (!slot || !window.google || !google.accounts) return;
      google.accounts.id.initialize({ client_id: CFG.googleClientId, callback: (r) => startLogin(r.credential), auto_select: false, cancel_on_tap_outside: true, itp_support: true });
      google.accounts.id.renderButton(slot, { theme: 'outline', size: 'large', text: 'signin_with', shape: 'pill', locale: 'vi', width: 260 });
    };
    if (!CFG.googleClientId) { if (!CFG.devLogin) LOGIN.error = 'Chưa cấu hình Google Client ID.'; return; }
    if (window.google && window.google.accounts) return draw();
    if (!document.getElementById('gsiScript')) {
      const sc = document.createElement('script'); sc.id = 'gsiScript'; sc.src = 'https://accounts.google.com/gsi/client'; sc.async = true; sc.onload = draw;
      sc.onerror = () => { LOGIN.error = 'Không tải được Google Sign-In. Kiểm tra mạng.'; showLogin(); };
      document.head.appendChild(sc);
    }
  }
  async function startLogin(idToken) {
    LOGIN.busy = true; LOGIN.error = ''; LOGIN.idToken = idToken; showLogin();
    try {
      const r = await api('start', { idToken });
      Object.assign(LOGIN, { step: 'code', challengeId: r.challengeId, sentTo: r.sentTo, resendAt: r.resendAt });
    } catch (e) { LOGIN.error = e.message; if (e.code === 'GOOGLE_INVALID' || e.code === 'FORBIDDEN') LOGIN.step = 'google'; }
    LOGIN.busy = false; showLogin();
  }
  async function verifyLogin(code) {
    if (!/^\d{8}$/.test(code)) { LOGIN.error = 'Nhập đủ 8 chữ số.'; return showLogin(); }
    LOGIN.busy = true; LOGIN.error = ''; showLogin();
    try {
      const r = await api('verify', { challengeId: LOGIN.challengeId, code });
      setSession({ token: r.token, expiresAt: r.expiresAt, email: r.email });
      Object.assign(LOGIN, { step: 'google', challengeId: '', idToken: '', busy: false, error: '' });
      if (S && SYNC.dirty) { document.body.classList.remove('locked'); watchExpiry(); render(); saveNow(); toast('Đã đăng nhập lại, đang lưu thay đổi'); }
      else await loadFromServer();
      return;
    } catch (e) {
      LOGIN.error = e.message;
      if (e.code === 'CODE_EXPIRED' || e.code === 'LOCKED') Object.assign(LOGIN, { step: 'google', challengeId: '' });
      const o = document.getElementById('otp'); if (o) o.value = '';  // wrong code: start again, focused
      LOGIN.shown = '';
    }
    LOGIN.busy = false; showLogin();
  }
  function authExpired() {
    setSession(null);
    LOGIN.error = SYNC.dirty ? 'Phiên 48 giờ đã hết. Đăng nhập lại để lưu các thay đổi đang chờ.' : 'Phiên đăng nhập đã hết hạn (48 giờ). Đăng nhập lại.';
    LOGIN.step = 'google';
    if (modal.open) closeModal();
    showLogin();
  }
  async function logout() {
    const x = session();
    if (SYNC.dirty) await saveNow();
    if (x) { try { await api('logout', { token: x.token }); } catch (e) { /* session is dropped locally anyway */ } }
    setSession(null); S = null; SYNC.dirty = false; UI.quote = []; UI.chat = []; UI.chatLoaded = false; UI.chatDraft = '';
    if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
    $('#main').innerHTML = ''; LOGIN.error = ''; LOGIN.step = 'google';
    showLogin();
  }

  /* ---------- chatbot ---------- */
  const CHAT_SUGGEST = [
    'Hôm nay mình cần làm gì? (lịch hẹn, khách cần gọi lại, việc đến hạn)',
    'Mình mới vào nghề: hướng dẫn mình chuẩn bị cho buổi tư vấn / lái thử tiếp theo',
    'Đóng vai một khách hàng khó tính để mình luyện tư vấn',
    'Soạn tin cảm ơn khách sau buổi lái thử (tiếng Nhật kính ngữ, kèm dịch)',
    'Khách nói "để tôi suy nghĩ thêm". Mình nên trả lời và theo dõi thế nào?',
    'Nhớ giúp mình: ',
  ];
  async function loadChatHistory() {
    const x = session(); if (!x) return;
    try {
      const r = await api('chatHistory', { token: x.token });
      UI.chat = r.messages || []; UI.remember = r.remember !== false; /* old backend (no flag) stored everyone */
      setMemState(r); UI.profileFields = r.profileFields || [];
    }
    catch (e) { if (e.code === 'AUTH_REQUIRED') return authExpired(); UI.chat = [{ role: 'assistant', text: 'Chưa tải được lịch sử chat: ' + e.message, error: true }]; }
    UI.chatLoaded = true; if (S && UI.tab === 'chat') { render(); }
  }
  function chatScroll() { const b = document.getElementById('chatLog'); if (b) b.scrollTop = b.scrollHeight; }
  async function sendChat(text) {
    text = String(text || '').trim();
    if (!text || UI.chatBusy) return;
    if (text.length > 4000) return toast('Tin nhắn tối đa 4000 ký tự');
    const x = session(); if (!x) return authExpired();
    UI.chat.push({ role: 'user', text, mode: UI.chatMode }); UI.chatDraft = ''; UI.chatBusy = true; render(); chatScroll();
    try {
      // Accounts without memory: the server keeps nothing, so the page sends the recent turns itself.
      const recent = UI.remember ? undefined : UI.chat.slice(0, -1).filter((m) => !m.error && !m.unsent).slice(-18).map((m) => ({ role: m.role, text: m.text }));
      const r = await api('chat', { token: x.token, text, mode: UI.chatMode, context: L.chatContext(S, today()), recent });
      UI.chat.push(r.reply);
      setMemState(r);
      UI.chatUsage = r.limit ? `${r.usedToday}/${r.limit} lượt hôm nay` : '';
    } catch (e) {
      if (e.code === 'AUTH_REQUIRED') { UI.chatBusy = false; return authExpired(); }
      UI.chat[UI.chat.length - 1].unsent = true;
      UI.chat.push({ role: 'assistant', text: e.message, error: true });
    }
    UI.chatBusy = false; render(); chatScroll();
    const box = document.getElementById('chatInput'); if (box) box.focus();
  }
  function setMemState(r) {
    if (!r) return;
    if (Array.isArray(r.memory)) UI.memory = r.memory;
    if (r.profile) UI.profile = r.profile;
    if (typeof r.styles === 'number') UI.styles = r.styles;
  }
  async function memApi(op, body, msg) {
    try { const r = await api(op, Object.assign({ token: session().token }, body)); setMemState(r); if (msg) toast(msg); return r; }
    catch (e) { if (e.code === 'AUTH_REQUIRED') authExpired(); else toast(e.message); return null; }
  }
  const TYPES = [['khach', 'Khách'], ['viec', 'Việc / lịch hẹn'], ['muctieu', 'Mục tiêu'], ['sothich', 'Sở thích của bạn'], ['quytac', 'Quy tắc shop'], ['khac', 'Khác']];
  const TYPE_ICO = { khach: '👤', viec: '⏰', muctieu: '🎯', sothich: '💡', quytac: '📏', khac: '📝' };
  const memById = (id) => UI.memory.find((m) => m.id === id);
  function memRow(m) {
    const t = today(), late = m.status === 'active' && m.due && m.due < t, now = m.status === 'active' && m.due === t;
    const meta = [TYPES.find((x) => x[0] === m.type)?.[1], m.customer && '@' + m.customer, m.due && ('hạn ' + fmtDate(m.due)), new Date(m.at).toLocaleDateString('vi-VN')].filter(Boolean).join(' · ');
    const btns = m.status === 'pending'
      ? `<button type="button" class="btn small primary" data-act="mem-accept:${esc(m.id)}">Lưu</button><button type="button" class="btn small ghost" data-act="mem-del:${esc(m.id)}">Bỏ</button>`
      : `${m.type === 'viec' ? `<button type="button" class="btn small ${m.status === 'done' ? 'ghost' : ''}" data-act="mem-done:${esc(m.id)}" title="${m.status === 'done' ? 'Mở lại' : 'Đánh dấu đã xong'}">${m.status === 'done' ? '↺' : '✓'}</button>` : ''}
         <button type="button" class="btn small ghost" data-act="mem-edit:${esc(m.id)}" aria-label="Sửa ${esc(m.id)}">Sửa</button>
         <button type="button" class="btn small ghost" data-act="mem-del:${esc(m.id)}" aria-label="Xoá ${esc(m.id)}">Xoá</button>`;
    return `<li class="${m.status === 'done' ? 'done' : ''}"><span class="mem-ico" aria-hidden="true">${TYPE_ICO[m.type] || '📝'}</span><div class="grow"><b>${esc(m.text)}</b>
      <small class="${late ? 'red' : now ? 'amber' : ''}">${esc(meta)}${late ? ' · quá hạn' : now ? ' · hôm nay' : ''}</small></div><div class="mem-btns">${btns}</div></li>`;
  }
  function memoryModal() {
    const counts = { active: 0, pending: 0, done: 0 };
    UI.memory.forEach((m) => { counts[m.status] = (counts[m.status] || 0) + 1; });
    if (UI.memFilter === 'pending' && !counts.pending) UI.memFilter = 'active';
    const f = UI.memFilter;
    const items = UI.memory.filter((m) => m.status === f).sort((a, b) =>
      f === 'active' ? ((a.due || '9999') .localeCompare(b.due || '9999') || b.at - a.at) : b.at - a.at);
    const tabs = [['active', 'Đang nhớ'], ['pending', 'Chờ duyệt'], ['done', 'Đã xong']].filter(([k]) => k !== 'pending' || counts.pending)
      .map(([k, l]) => `<button type="button" class="chip ${f === k ? 'active' : ''}" data-act="mem-filter:${k}">${l} (${counts[k] || 0})</button>`).join('');
    openModal(`Bộ nhớ (${UI.memory.length})`,
      `<div class="chips">${tabs}</div>
      <p class="sub">${f === 'pending' ? 'Trợ lý lấy những điều này từ tin nhắn khách bạn dán vào. Bấm Lưu nếu đúng.' : 'Muốn thêm: nhắn “Nhớ giúp: …”. Việc (⏰) có hạn sẽ hiện ở bản tin đầu ngày và email nhắc việc.'}</p>
      ${items.length ? `<ul class="list mem-list">${items.map(memRow).join('')}</ul>` : '<div class="empty"><b>Chưa có gì</b>Kể cho trợ lý về khách, lịch hẹn, mục tiêu hoặc nhắn “Nhớ giúp: …”.</div>'}`,
      `${UI.memory.length ? '<button type="button" class="btn danger left" data-act="mem-clear">Xoá toàn bộ</button>' : ''}<button type="button" class="btn" data-act="mem-add">+ Thêm</button>`);
  }
  function memEditModal(id) {
    const m = id ? memById(id) : { text: '', type: 'viec', customer: '', due: '' };
    if (!m) return;
    openModal(id ? 'Sửa mục nhớ' : 'Thêm vào bộ nhớ', `<div class="fields">
      ${field('Nội dung', `<textarea name="text" maxlength="300" required>${esc(m.text)}</textarea>`, true)}
      ${field('Loại', `<select name="type">${TYPES.map(([k, l]) => `<option value="${k}" ${m.type === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`)}
      ${field('Hạn (nếu là việc)', input('due', m.due, 'type="date"'))}
      ${field('Khách liên quan', input('customer', m.customer, 'maxlength="80" list="memCust"') + `<datalist id="memCust">${S.customers.map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist>`, true)}</div>`,
    `<button type="button" class="btn" data-act="memory">Huỷ</button><button class="btn primary" value="save">Lưu</button>`, () => {
      const body = { text: val('text').trim(), type: val('type'), due: val('due'), customer: val('customer').trim() };
      if (!body.text) return 'Cần nội dung';
      const op = id ? memApi('memoryUpdate', Object.assign({ id }, body), 'Đã lưu') : memApi('memoryAdd', body, 'Đã thêm vào bộ nhớ');
      op.then((r) => { if (r) { render(); memoryModal(); } });
      return 'keep';
    });
  }
  function profileModal() {
    const fields = UI.profileFields.length ? UI.profileFields : [];
    openModal('Hồ sơ', `<p class="sub">Trợ lý luôn dùng hồ sơ này khi trả lời: chính sách, giọng văn, mục tiêu. Bỏ trống mục chưa có. Có thể nhờ trợ lý phỏng vấn để điền giúp.</p>
      <div class="fields">${fields.map((f) => field(f.label, f.key === 'goalRevenue'
        ? input('pf_' + f.key, UI.profile[f.key] || '', 'type="number" min="0" inputmode="numeric"')
        : `<textarea name="pf_${f.key}" maxlength="${f.max}" rows="2">${esc(UI.profile[f.key] || '')}</textarea>`, f.key !== 'goalRevenue' && f.key !== 'hours' && f.key !== 'channels')).join('')}</div>`,
    `<button type="button" class="btn left" data-act="profile-interview">Phỏng vấn giúp mình</button><button type="button" class="btn" data-act="close">Huỷ</button><button class="btn primary" value="save">Lưu</button>`, () => {
      const profile = {}; fields.forEach((f) => { profile[f.key] = val('pf_' + f.key); });
      memApi('profileSave', { profile }, 'Đã lưu hồ sơ').then((r) => { if (r) { closeModal(); render(); } });
      return 'keep';
    });
  }
  function styleModal(i) {
    const m = UI.chat[Number(i)]; if (!m) return;
    openModal('Sửa thành mẫu của bạn', `<p class="sub">Sửa lại theo cách bạn hay nhắn khách. Trợ lý sẽ học giọng văn từ các mẫu này (đang có ${UI.styles}).</p>
      ${field('Nội dung', `<textarea name="style" rows="8" maxlength="1500">${esc(m.text)}</textarea>`, true)}`,
    `<button type="button" class="btn" data-act="close">Huỷ</button><button class="btn primary" value="save">Lưu làm mẫu</button>`, () => {
      const text = val('style').trim(); if (!text) return 'Chưa có nội dung';
      memApi('styleSave', { text }, 'Đã lưu mẫu giọng văn').then((r) => { if (r) { m.liked = true; closeModal(); render(); } });
      return 'keep';
    });
  }
  function briefHtml() {
    if (!UI.remember || !UI.chatLoaded) return '';
    const b = L.brief(S, UI.memory, UI.profile, today());
    const rows = [];
    b.due.forEach((m) => rows.push(`<li><span>${m.due < today() ? '<b class="red">Quá hạn</b>' : '<b class="amber">Hôm nay</b>'} ${esc(m.text)}</span><button class="btn small" data-act="mem-done:${esc(m.id)}">✓ Xong</button></li>`));
    b.soon.forEach((m) => rows.push(`<li><span><b>${esc(fmtDate(m.due))}</b> ${esc(m.text)}</span></li>`));
    const facts = [
      b.followUps.length && `<button class="chip" data-act="tab:customers">👤 ${b.followUps.length} khách cần chăm sóc</button>`,
      b.unpaidOrders && `<button class="chip" data-act="tab:orders">💸 ${b.unpaidOrders} đơn còn nợ ${esc(money(b.unpaid))}</button>`,
      b.lowStock.length && `<button class="chip" data-act="tab:products">📦 ${b.lowStock.length} hàng sắp hết</button>`,
      b.stale && `<button class="chip" data-act="tab:orders">⏳ ${b.stale} đơn mở quá 3 ngày</button>`,
      b.pending && `<button class="chip" data-act="memory-pending">📌 ${b.pending} điều chờ duyệt</button>`,
    ].filter(Boolean);
    const goal = b.goal ? `<div class="goal"><div class="goal-top"><span>🎯 Mục tiêu tháng: ${esc(money(b.revenue))} / ${esc(money(b.goal))}</span><b class="${b.goalPct >= b.expectedPct ? 'green' : 'amber'}">${b.goalPct}%</b></div>
      <div class="bar" role="progressbar" aria-valuenow="${Math.min(100, b.goalPct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${Math.min(100, b.goalPct)}%"></i><s style="left:${b.expectedPct}%" title="Tiến độ cần đạt hôm nay"></s></div>
      <small class="muted">${b.goalPct >= b.expectedPct ? 'Đang đúng tiến độ' : `Chậm hơn tiến độ (cần khoảng ${b.expectedPct}% vào hôm nay)`}</small></div>` : '';
    const empty = !rows.length && !facts.length && !goal;
    const noProfile = !Object.keys(UI.profile).length;
    const days = UI.profile.startDate ? Math.floor((Date.parse(today()) - Date.parse(UI.profile.startDate)) / 86400000) : null;
    const tenure = days != null && days >= 0 ? `<p class="muted small">${esc(UI.profile.role || 'Bắt đầu làm')} · ngày thứ ${days + 1}${days < 180 ? ' · <button class="btn small ghost" data-act="learn-today">📚 Bài học hôm nay</button>' : ''}</p>` : '';
    return `<section class="card brief"><div class="brief-head"><h2>☀️ Hôm nay</h2>
      <div><button class="btn small ghost" data-act="profile">🗂 Hồ sơ</button><button class="btn small" data-act="brief-ask">Lên kế hoạch hôm nay</button></div></div>
      ${tenure}${noProfile ? `<div class="notice small">Chưa có hồ sơ. Trợ lý sẽ hỗ trợ sát hơn khi biết chức danh, công ty, sản phẩm, ngày bắt đầu làm và mục tiêu. <button class="btn small" data-act="profile-interview">Phỏng vấn 2 phút</button> <button class="btn small ghost" data-act="profile">Tự điền</button></div>` : ''}
      ${rows.length ? `<ul class="brief-list">${rows.join('')}</ul>` : ''}
      ${facts.length ? `<div class="chips">${facts.join('')}</div>` : ''}${goal}
      ${empty ? '<p class="muted small">Không có việc đến hạn. Nhắn “Nhớ giúp: gọi chị A thứ 6” để trợ lý nhắc.</p>' : ''}</section>`;
  }
  const MODE_LABEL = Object.fromEntries(MODES.map((m) => [m[0], m[1]]));
  function sourcesHtml(list) {
    const ok = (list || []).filter((x) => /^https?:\/\//i.test(x.url));
    if (!ok.length) return '';
    return `<details class="sources" open><summary>Nguồn tham khảo (${ok.length})</summary><ol>${ok.map((x) => {
      let host = ''; try { host = new URL(x.url).hostname.replace(/^www\./, ''); } catch (e) { /* ignore */ }
      return `<li><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${esc(x.title || host)}</a> <small>${esc(host)}</small></li>`;
    }).join('')}</ol></details>`;
  }
  function rememberedHtml(m) {
    if (!m.remembered || !m.remembered.length) return '';
    const ids = (m.rememberedIds || []).filter((id) => memById(id));
    return `<div class="remembered">📌 Đã ghi nhớ: ${m.remembered.map(esc).join(' · ')}${ids.length ? `<span class="rem-btns">${ids.length === 1 ? `<button class="btn small ghost" data-act="mem-edit:${esc(ids[0])}">Sửa</button>` : '<button class="btn small ghost" data-act="memory">Xem</button>'}<button class="btn small ghost" data-act="mem-undo:${esc(ids.join(','))}">Hoàn tác</button></span>` : ''}</div>`;
  }
  function proposedHtml(m) {
    const items = (m.proposed || []).map((p) => memById(p.id)).filter((x) => x && x.status === 'pending');
    if (!items.length) return '';
    return `<div class="remembered proposed">📝 Lưu vào bộ nhớ?<ul>${items.map((x) => `<li><span>${esc(x.text)}</span><span class="rem-btns"><button class="btn small primary" data-act="mem-accept:${esc(x.id)}">Lưu</button><button class="btn small ghost" data-act="mem-del:${esc(x.id)}">Bỏ</button></span></li>`).join('')}</ul></div>`;
  }
  function chatPage() {
    const msgs = UI.chat.map((m, i) => `
      <div class="bubble ${m.role}${m.error ? ' error' : ''}">
        <div class="bubble-text">${esc(m.text)}</div>
        ${m.role === 'assistant' && !m.error ? sourcesHtml(m.sources) + `<div class="bubble-foot">${m.mode ? `<small>${esc([MODE_LABEL[m.mode] || m.mode, m.provider].filter(Boolean).join(' · '))}</small>` : ''}<button class="btn small ghost" data-act="chat-copy:${i}">Sao chép</button>${UI.remember ? `<button class="btn small ghost" data-act="chat-like:${i}" title="Lưu làm mẫu giọng văn" aria-label="Lưu làm mẫu giọng văn" ${m.liked ? 'disabled' : ''}>${m.liked ? '👍 Đã lưu' : '👍'}</button><button class="btn small ghost" data-act="chat-style:${i}">Sửa thành…</button>` : ''}</div>` : ''}
        ${rememberedHtml(m)}${proposedHtml(m)}${m.profileUpdated && m.profileUpdated.length ? `<div class="remembered">🗂 Đã cập nhật hồ sơ: ${m.profileUpdated.map((k) => esc((UI.profileFields.find((f) => f.key === k) || { label: k }).label)).join(', ')} <button class="btn small ghost" data-act="profile">Xem</button></div>` : ''}
        ${m.unsent ? '<small class="red">Chưa gửi được</small>' : ''}
      </div>`).join('');
    const intro = `<div class="chat-intro"><b>Chào bạn 👋 Mình là Hani Assistant: thư ký ảo, Sales Supervisor (giám sát bán hàng) và Sales Consultant (tư vấn bán hàng), kèm cặp bạn trong công việc bán hàng.</b>
      <p>${UI.remember ? 'Mình ghi nhớ những gì bạn kể (khách quen, lịch hẹn, mục tiêu, việc cần làm…) để nhắc và tư vấn về sau; xem hoặc xoá ở nút “Bộ nhớ”.' : 'Tài khoản này chỉ được hỏi đáp, mình không lưu và không ghi nhớ gì.'}
      Mình đọc sản phẩm, giá, tồn kho, đơn và mẫu tin nhắn của shop (không gửi số điện thoại hay địa chỉ khách); câu trả lời luôn ghi nguồn.</p>
      <div class="chips">${CHAT_SUGGEST.map((q, i) => `<button class="chip" data-act="chat-suggest:${i}">${esc(q)}</button>`).join('')}</div></div>`;
    return `
      <div class="page-head"><div><h1>Trợ lý AI</h1><p>Thư ký ảo · Mentor · Sales Supervisor · Sales Consultant</p></div>
        <div class="actions">${UI.chatUsage ? `<span class="muted small">${esc(UI.chatUsage)}</span>` : ''}${UI.remember ? `<button class="btn" data-act="memory">📌 Bộ nhớ (${UI.memory.filter((m) => m.status !== 'done').length})</button>` : ''}${UI.chat.length ? `<button class="btn ghost" data-act="chat-clear">${UI.remember ? 'Xoá lịch sử chat' : 'Cuộc trò chuyện mới'}</button>` : ''}</div></div>
      ${briefHtml()}
      ${UI.chatLoaded && !UI.remember ? '<div class="notice">Tài khoản này không được lưu: trợ lý không ghi nhớ, cuộc trò chuyện mất khi tải lại trang. Chỉ tài khoản chính mới có bộ nhớ.</div>' : ''}
      <section class="card chat">
        <div class="chat-modes" role="radiogroup" aria-label="Response speed">${MODES.map(([id, label, hint]) =>
          `<button type="button" class="chip ${UI.chatMode === id ? 'active' : ''}" role="radio" aria-checked="${UI.chatMode === id}" data-act="chat-mode:${id}" title="${esc(hint)}">${esc(label)}</button>`).join('')}
          <small class="muted">${esc((MODES.find((m) => m[0] === UI.chatMode) || MODES[1])[2])}</small></div>
        <div class="chat-log" id="chatLog" aria-live="polite">${!UI.chatLoaded ? '<div class="empty">Đang tải lịch sử chat…</div>' : UI.chat.length ? msgs : intro}${UI.chatBusy ? '<div class="bubble assistant typing" role="status">Đang soạn trả lời…</div>' : ''}</div>
        <form class="chat-form" id="chatForm">
          <label class="sr-only" for="chatInput">Nhập câu hỏi</label>
          <textarea id="chatInput" rows="2" maxlength="4000" placeholder="Hỏi trợ lý hoặc dán tin nhắn của khách… (Enter để gửi, Shift+Enter xuống dòng)">${esc(UI.chatDraft)}</textarea>
          <button class="btn primary" type="submit" ${UI.chatBusy ? 'disabled' : ''}>Gửi</button>
        </form>
        <p class="muted small chat-note">Câu trả lời do AI tạo, hãy đọc lại trước khi gửi khách.${UI.remember ? ' Lịch sử và bộ nhớ chỉ lưu cho tài khoản này.' : ''}</p>
      </section>`;
  };

  /* ---------- pages ---------- */
  const PAGES = { chat: chatPage };

  PAGES.today = function () {
    const t = today(), d = L.dashboard(S, t);
    const m = meta();
    const backupOld = (S.orders.length || S.customers.length) && (!m.lastBackup || daysAgo(m.lastBackup) > 7);
    const growth = d.prevRevenue ? Math.round((d.revenue - d.prevRevenue) / d.prevRevenue * 100) : null;
    const empty = !S.products.length && !S.customers.length && !S.orders.length;
    const orderRow = (o, extra) => {
      const c = customer(o.customerId), tt = L.orderTotals(o);
      return `<li><div class="grow"><b>${esc(o.code)} · ${esc(c ? c.name : 'Khách lẻ')}</b><small>${fmtDate(o.date)} · ${money(tt.total)}${extra ? ' · ' + extra(o, tt) : ''}</small></div>${statusPill(o.status)}<button class="btn small" data-act="order:${o.id}">Mở</button></li>`;
    };
    return `
      <div class="page-head"><div><h1>Chào ${esc(S.settings.shopName)} 👋</h1><p>${new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long' })} · việc cần làm hôm nay</p></div>
        <div class="actions"><button class="btn" data-act="new-customer">+ Khách</button><button class="btn primary" data-act="new-order">+ Tạo đơn</button></div></div>
      ${empty ? `<div class="card"><div class="empty"><b>Bắt đầu thôi!</b>Thêm sản phẩm và khách hàng đầu tiên, hoặc dùng dữ liệu mẫu để xem thử.<br><br>
        <button class="btn" data-act="tab:products">Thêm sản phẩm</button> <button class="btn" data-act="sample">Dùng dữ liệu mẫu</button></div></div>` : ''}
      ${backupOld ? `<div class="notice">Đã lâu chưa sao lưu dữ liệu. <button class="btn small" data-act="backup">Tải file sao lưu</button></div>` : ''}
      <div class="grid stats">
        <div class="stat accent"><span>Doanh thu tháng này</span><b>${money(d.revenue)}</b><small>${d.doneOrders} đơn hoàn tất${growth !== null ? ` · ${growth >= 0 ? '+' : ''}${growth}% so với tháng trước` : ''}</small></div>
        <div class="stat"><span>Lợi nhuận gộp</span><b>${money(d.profit)}</b><small>${d.revenue ? Math.round(d.profit / d.revenue * 100) + '% biên lợi nhuận' : 'Doanh thu − giá vốn'}</small></div>
        <div class="stat"><span>Đơn đang xử lý</span><b>${d.open}</b><small>Giá trị ${money(d.pipeline)}</small></div>
        <div class="stat"><span>Khách còn nợ</span><b class="${d.unpaid ? 'red' : ''}">${money(d.unpaid)}</b><small>${d.unpaidOrders.length} đơn chưa thu đủ</small></div>
      </div>
      <div class="grid two">
        <section class="card"><h2>Cần chăm sóc hôm nay</h2><p class="sub">Khách đến hẹn nhắn lại. Bấm “Nhắn” để lấy tin mẫu, “Xong” để hẹn lần sau.</p>
          ${d.followUps.length ? `<ul class="list">${d.followUps.map((c) => `<li><div class="grow"><b>${esc(c.name)}</b><small>${esc(c.channel)}${c.handle ? ' · ' + esc(c.handle) : ''} · hẹn ${fmtDate(c.nextFollowUp)}${c.nextFollowUp < t ? ' <span class="pill red">trễ ' + daysAgo(c.nextFollowUp) + ' ngày</span>' : ''}</small></div>
            <button class="btn small" data-act="msg-customer:${c.id}">Nhắn</button><button class="btn small" data-act="followed:${c.id}">Xong</button></li>`).join('')}</ul>`
            : '<div class="empty">Không có khách nào đến hẹn. 🎉</div>'}
        </section>
        <section class="card"><h2>Đơn cần đẩy</h2><p class="sub">Đơn chưa xong quá 3 ngày và đơn chưa thu đủ tiền</p>
          ${d.stale.length || d.unpaidOrders.length ? `<ul class="list">${d.stale.map((o) => orderRow(o, () => `<span class="red">${daysAgo(o.date)} ngày</span>`)).join('')}
            ${d.unpaidOrders.filter((o) => !d.stale.includes(o)).map((o) => orderRow(o, (x, tt) => `<span class="red">còn ${money(tt.due)}</span>`)).join('')}</ul>`
            : '<div class="empty">Mọi đơn đều đúng tiến độ.</div>'}
        </section>
        <section class="card"><h2>Bán chạy tháng này</h2><p class="sub">Theo doanh thu, tính cả đơn chưa hoàn tất</p>
          ${d.top.length ? `<ul class="list">${d.top.map((p) => `<li><div class="grow"><b>${esc(p.name)}</b><div class="bar"><i style="width:${Math.round(p.revenue / d.top[0].revenue * 100)}%"></i></div></div><span class="num">${p.qty} sp · ${money(p.revenue)}</span></li>`).join('')}</ul>`
            : '<div class="empty">Chưa có đơn trong tháng.</div>'}
        </section>
        <section class="card"><h2>Sắp hết hàng</h2><p class="sub">Còn ≤ ${S.settings.lowStock} sau khi trừ hàng đang giữ cho đơn</p>
          ${d.lowStock.length ? `<ul class="list">${d.lowStock.map((p) => { const free = p.stock - L.reservedQty(S, p.id); return `<li><div class="grow"><b>${esc(p.name)}</b><small>Tồn ${p.stock} · đang giữ ${L.reservedQty(S, p.id)}</small></div><span class="pill ${free <= 0 ? 'red' : 'confirmed'}">còn ${free}</span><button class="btn small" data-act="product:${p.id}">Sửa</button></li>`; }).join('')}</ul>`
            : '<div class="empty">Kho ổn.</div>'}
        </section>
      </div>`;
  };

  PAGES.orders = function () {
    const q = UI.search.toLowerCase();
    const filters = [['open', 'Đang xử lý'], ['new', 'Mới'], ['confirmed', 'Đã chốt'], ['shipping', 'Đang giao'], ['done', 'Hoàn tất'], ['cancelled', 'Đã huỷ'], ['all', 'Tất cả']];
    const list = S.orders.filter((o) => UI.orderFilter === 'all' || (UI.orderFilter === 'open' ? L.OPEN.includes(o.status) : o.status === UI.orderFilter))
      .filter((o) => { const c = customer(o.customerId); return !q || [o.code, c && c.name, c && c.phone, o.items.map((i) => i.name).join(' ')].join(' ').toLowerCase().includes(q); })
      .sort((a, b) => b.date.localeCompare(a.date) || b.code.localeCompare(a.code));
    return `
      <div class="page-head"><div><h1>Đơn hàng</h1><p>${S.orders.length} đơn · bấm vào đơn để đổi trạng thái, lấy tin nhắn xác nhận</p></div>
        <div class="actions"><button class="btn" data-act="csv">Xuất CSV</button><button class="btn primary" data-act="new-order">+ Tạo đơn</button></div></div>
      <div class="toolbar"><input type="search" id="search" placeholder="Tìm mã đơn, tên khách, SĐT, sản phẩm…" value="${esc(UI.search)}" aria-label="Tìm đơn">
        <div class="chips" role="group" aria-label="Lọc trạng thái">${filters.map(([k, v]) => `<button class="chip ${UI.orderFilter === k ? 'active' : ''}" data-act="ofilter:${k}">${v}</button>`).join('')}</div></div>
      <div class="card">${list.length ? `<div class="table-wrap"><table><thead><tr><th>Mã</th><th>Ngày</th><th>Khách</th><th class="hide-sm">Sản phẩm</th><th class="num">Tổng</th><th class="num hide-sm">Còn thu</th><th>Trạng thái</th></tr></thead><tbody>
        ${list.map((o) => { const c = customer(o.customerId), t = L.orderTotals(o); return `<tr class="click" data-act="order:${o.id}" tabindex="0"><td><b>${esc(o.code)}</b></td><td>${fmtDate(o.date)}</td><td>${esc(c ? c.name : 'Khách lẻ')}</td>
          <td class="hide-sm muted">${esc(o.items.map((i) => i.name + ' x' + i.qty).join(', '))}</td><td class="num">${money(t.total)}</td><td class="num hide-sm ${t.due ? 'red' : 'muted'}">${t.due ? money(t.due) : '—'}</td><td>${statusPill(o.status)}</td></tr>`; }).join('')}
        </tbody></table></div>` : '<div class="empty"><b>Không có đơn</b>Thử bộ lọc khác hoặc tạo đơn mới.</div>'}</div>`;
  };

  PAGES.customers = function () {
    const q = UI.search.toLowerCase();
    const list = S.customers.filter((c) => !q || [c.name, c.phone, c.handle, c.tags, c.channel].join(' ').toLowerCase().includes(q))
      .map((c) => Object.assign({ stats: L.customerStats(S, c.id) }, c))
      .sort((a, b) => b.stats.spent - a.stats.spent || a.name.localeCompare(b.name));
    return `
      <div class="page-head"><div><h1>Khách hàng</h1><p>${S.customers.length} khách · xếp theo tổng mua</p></div>
        <div class="actions"><button class="btn primary" data-act="new-customer">+ Thêm khách</button></div></div>
      <div class="toolbar"><input type="search" id="search" placeholder="Tìm tên, SĐT, nick, tag…" value="${esc(UI.search)}" aria-label="Tìm khách"></div>
      ${list.length ? `<div class="cards">${list.map((c) => `
        <button class="card item-card" data-act="customer:${c.id}">
          <div class="row"><h3>${esc(c.name)}</h3>${c.tags ? `<span class="pill brand">${esc(c.tags)}</span>` : ''}</div>
          <small class="muted">${esc(c.channel)}${c.phone ? ' · ' + esc(c.phone) : ''}${c.handle ? ' · ' + esc(c.handle) : ''}</small>
          <div class="row"><span>${c.stats.orders} đơn · <b>${money(c.stats.spent)}</b></span>${c.stats.open ? `<span class="pill confirmed">${c.stats.open} đang xử lý</span>` : ''}</div>
          <small class="${c.nextFollowUp && c.nextFollowUp <= today() ? 'red' : 'muted'}">${c.nextFollowUp ? 'Hẹn chăm sóc: ' + fmtDate(c.nextFollowUp) : 'Chưa hẹn chăm sóc'}${c.stats.lastOrder ? ' · mua gần nhất ' + fmtDate(c.stats.lastOrder) : ''}</small>
        </button>`).join('')}</div>` : '<div class="card"><div class="empty"><b>Chưa có khách</b>Thêm khách để theo dõi đơn và lịch chăm sóc.</div></div>'}`;
  };

  PAGES.products = function () {
    const q = UI.search.toLowerCase();
    const list = S.products.filter((p) => !q || [p.name, p.sku, p.category].join(' ').toLowerCase().includes(q))
      .sort((a, b) => (b.active - a.active) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
    return `
      <div class="page-head"><div><h1>Sản phẩm</h1><p>${S.products.filter((p) => p.active).length} đang bán · giá vốn chỉ hiện ở đây, không đưa vào tin nhắn</p></div>
        <div class="actions"><button class="btn primary" data-act="new-product">+ Thêm sản phẩm</button></div></div>
      <div class="toolbar"><input type="search" id="search" placeholder="Tìm tên, mã, nhóm…" value="${esc(UI.search)}" aria-label="Tìm sản phẩm"></div>
      <div class="card">${list.length ? `<div class="table-wrap"><table><thead><tr><th>Sản phẩm</th><th class="hide-sm">Nhóm</th><th class="num">Giá bán</th><th class="num hide-sm">Giá vốn</th><th class="num hide-sm">Lãi/sp</th><th class="num">Tồn</th><th class="num hide-sm">Đang giữ</th></tr></thead><tbody>
        ${list.map((p) => { const r = L.reservedQty(S, p.id), free = p.stock - r; return `<tr class="click" data-act="product:${p.id}" tabindex="0"><td><b>${esc(p.name)}</b>${p.active ? '' : ' <span class="pill">ngừng bán</span>'}<br><small class="muted">${esc(p.sku)}</small></td><td class="hide-sm">${esc(p.category)}</td>
          <td class="num">${money(p.price)}</td><td class="num hide-sm muted">${money(p.cost)}</td><td class="num hide-sm green">${money(p.price - p.cost)}</td>
          <td class="num ${free <= S.settings.lowStock ? 'red' : ''}">${p.stock}</td><td class="num hide-sm muted">${r || '—'}</td></tr>`; }).join('')}
        </tbody></table></div>` : '<div class="empty"><b>Chưa có sản phẩm</b>Thêm sản phẩm để tạo đơn và báo giá nhanh.</div>'}</div>`;
  };

  PAGES.messages = function () {
    const items = UI.quote.filter((x) => product(x.productId)).map((x) => { const p = product(x.productId); return { productId: p.id, name: p.name, qty: x.qty, price: p.price, cost: 0 }; });
    const c = customer(UI.quoteCustomer);
    const quoteTpl = S.templates.find((t) => t.id === 't-quote') || { body: '{san_pham}\nTổng: {tong}' };
    const text = items.length ? L.fillTemplate(quoteTpl.body, L.templateContext(S, { customer: c, items })) : '';
    const active = S.products.filter((p) => p.active);
    return `
      <div class="page-head"><div><h1>Tin nhắn & báo giá</h1><p>Soạn sẵn câu trả lời, sao chép một chạm để dán vào Zalo / Messenger / Instagram</p></div>
        <div class="actions"><button class="btn primary" data-act="new-template">+ Mẫu tin nhắn</button></div></div>
      <div class="grid two">
        <section class="card"><h2>Báo giá nhanh</h2><p class="sub">Chọn sản phẩm và số lượng, tin báo giá tự tạo theo mẫu “Báo giá”</p>
          <div class="fields"><label class="field"><span>Khách (tuỳ chọn)</span><select id="quoteCustomer"><option value="">Khách mới</option>${S.customers.map((x) => `<option value="${esc(x.id)}" ${x.id === UI.quoteCustomer ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
            <label class="field"><span>Thêm sản phẩm</span><select id="quoteAdd"><option value="">Chọn…</option>${active.map((p) => `<option value="${esc(p.id)}">${esc(p.name)} · ${money(p.price)}</option>`).join('')}</select></label></div>
          ${UI.quote.length ? `<ul class="list">${UI.quote.map((x, i) => { const p = product(x.productId); return p ? `<li><div class="grow"><b>${esc(p.name)}</b><small>${money(p.price)}</small></div>
            <input type="number" min="1" max="999" value="${x.qty}" data-quote-qty="${i}" style="width:72px" aria-label="Số lượng ${esc(p.name)}"><button class="btn small ghost" data-act="quote-del:${i}" aria-label="Bỏ">✕</button></li>` : ''; }).join('')}</ul>` : ''}
          ${text ? `<pre class="message">${esc(text)}</pre><div class="actions" style="margin-top:10px"><button class="btn primary" data-act="copy-quote">Sao chép báo giá</button><button class="btn" data-act="quote-to-order">Tạo đơn từ báo giá</button><button class="btn ghost" data-act="quote-clear">Xoá</button></div>`
            : '<div class="empty">Chưa chọn sản phẩm.</div>'}
        </section>
        <section class="card"><h2>Mẫu tin nhắn</h2><p class="sub">Dùng {ten}, {shop}, {san_pham}, {tong}, {ma_don}, {da_tra}, {con_lai}</p>
          <ul class="list">${S.templates.map((t) => `<li><div class="grow"><b>${esc(t.title)}</b><small>${esc(t.body.slice(0, 80))}${t.body.length > 80 ? '…' : ''}</small></div>
            <button class="btn small" data-act="copy-template:${t.id}">Chép</button><button class="btn small ghost" data-act="template:${t.id}">Sửa</button></li>`).join('')}</ul>
        </section>
      </div>`;
  };

  PAGES.settings = function () {
    const m = meta();
    return `
      <div class="page-head"><div><h1>Cài đặt & sao lưu</h1><p>Dữ liệu lưu riêng tư trên máy chủ của shop (Google Drive), tự sao lưu mỗi ngày</p></div>
        <div class="actions"><button class="btn" data-act="logout">Đăng xuất</button></div></div>
      <div class="grid two">
        <section class="card"><h2>Cửa hàng</h2><p class="sub">Tên shop dùng trong tin nhắn</p>
          <div class="fields">
            <label class="field"><span>Tên shop</span><input id="setShop" maxlength="60" value="${esc(S.settings.shopName)}"></label>
            <label class="field"><span>Tiền tệ</span><select id="setCurrency">${L.CURRENCIES.map((c) => `<option ${c === S.settings.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
            <label class="field"><span>Hẹn chăm sóc sau (ngày)</span><input id="setFollow" type="number" min="1" max="60" value="${S.settings.followUpDays}"></label>
            <label class="field"><span>Báo sắp hết khi còn ≤</span><input id="setLow" type="number" min="0" max="999" value="${S.settings.lowStock}"></label>
            <label class="field"><span>Tiền tố mã đơn</span><input id="setPrefix" maxlength="6" value="${esc(S.settings.orderPrefix)}"></label>
          </div>
          <div class="actions" style="margin-top:12px"><button class="btn primary" data-act="save-settings">Lưu cài đặt</button></div>
        </section>
        <section class="card"><h2>Sao lưu & chuyển máy</h2><p class="sub">Lần sao lưu gần nhất: ${m.lastBackup ? fmtDate(m.lastBackup) : 'chưa có'}</p>
          <div class="actions"><button class="btn primary" data-act="backup">Tải file sao lưu (.json)</button><button class="btn" data-act="import">Nhập từ file sao lưu</button><button class="btn" data-act="csv">Xuất đơn (CSV/Excel)</button></div>
          <p class="muted" style="font-size:13.5px">Đăng nhập ở máy nào cũng thấy cùng dữ liệu. Máy chủ giữ bản sao 14 ngày gần nhất; file tải về để cất riêng thêm. Nhập file sẽ thay toàn bộ dữ liệu hiện tại (có hỏi trước).</p>
          <p class="muted" style="font-size:13.5px">Phiên đăng nhập này hết hạn: <b>${session() ? new Date(session().expiresAt).toLocaleString('vi-VN') : '—'}</b></p>
          <h2 style="margin-top:18px">Dữ liệu mẫu</h2>
          <div class="actions"><button class="btn" data-act="sample">Nạp dữ liệu mẫu</button><button class="btn danger" data-act="wipe">Xoá toàn bộ dữ liệu</button></div>
        </section>
      </div>`;
  };

  /* ---------- modal ---------- */
  const modal = $('#modal'), form = $('#modalForm');
  let onSubmit = null;
  function openModal(title, body, foot, submit) {
    form.innerHTML = `<div class="modal-head"><h2>${esc(title)}</h2><button type="button" class="btn ghost small" data-act="close" aria-label="Đóng">✕</button></div>
      <div class="modal-body">${body}</div><div class="modal-foot">${foot}</div>`;
    onSubmit = submit;
    if (!modal.open) modal.showModal();
    const first = form.querySelector('input:not([type=hidden]), select, textarea'); if (first && window.innerWidth > 860) first.focus();
  }
  const closeModal = () => { modal.close(); onSubmit = null; };
  const val = (name) => { const el = form.elements[name]; return el ? el.value : ''; };
  const field = (label, html, wide) => `<label class="field" ${wide ? 'style="grid-column:1/-1"' : ''}><span>${esc(label)}</span>${html}</label>`;
  const input = (name, value, attrs = '') => `<input name="${name}" value="${esc(value)}" ${attrs}>`;
  const saveBtns = (del) => `${del ? `<button type="button" class="btn danger left" data-act="${del}">Xoá</button>` : ''}<button type="button" class="btn" data-act="close">Huỷ</button><button class="btn primary" value="save">Lưu</button>`;

  function productModal(id) {
    const p = id ? product(id) : L.cleanProduct({ active: true });
    openModal(id ? 'Sửa sản phẩm' : 'Thêm sản phẩm', `<div class="fields">
      ${field('Tên sản phẩm', input('name', p.name, 'required maxlength="120"'), true)}
      ${field('Mã (SKU)', input('sku', p.sku, 'maxlength="40"'))}${field('Nhóm', input('category', p.category, 'maxlength="60" list="cats"') + `<datalist id="cats">${[...new Set(S.products.map((x) => x.category).filter(Boolean))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>`)}
      ${field('Giá bán', input('price', p.price || '', 'type="number" min="0" inputmode="numeric" required'))}${field('Giá vốn', input('cost', p.cost || '', 'type="number" min="0" inputmode="numeric"'))}
      ${field('Tồn kho', input('stock', p.stock || 0, 'type="number" inputmode="numeric"'))}${field('Trạng thái', `<select name="active"><option value="1">Đang bán</option><option value="0" ${p.active ? '' : 'selected'}>Ngừng bán</option></select>`)}
      ${field('Ghi chú (công dụng, size…)', `<textarea name="note" maxlength="1000">${esc(p.note)}</textarea>`, true)}</div>`,
    saveBtns(id && `del-product:${id}`), () => {
      const x = L.cleanProduct({ id: id || L.nextId(S, 'p'), name: val('name'), sku: val('sku'), category: val('category'), price: val('price'), cost: val('cost'), stock: val('stock'), note: val('note'), active: val('active') === '1' });
      if (!x.name) return 'Cần tên sản phẩm';
      const s = L.clone(S); const i = s.products.findIndex((y) => y.id === x.id);
      if (i >= 0) s.products[i] = x; else s.products.push(x);
      s.seq = S.seq; persist(s, 'Đã lưu sản phẩm');
    });
  }

  function customerModal(id) {
    const c = id ? customer(id) : L.cleanCustomer({ channel: 'Zalo' });
    const st = id ? L.customerStats(S, id) : null;
    const orders = id ? S.orders.filter((o) => o.customerId === id).sort((a, b) => b.date.localeCompare(a.date)) : [];
    openModal(id ? c.name : 'Thêm khách hàng', `<div class="fields">
      ${field('Tên khách', input('name', c.name, 'required maxlength="120"'), true)}
      ${field('Kênh liên hệ', `<select name="channel">${L.CHANNELS.map((x) => `<option ${x === c.channel ? 'selected' : ''}>${x}</option>`).join('')}</select>`)}${field('Nick / link chat', input('handle', c.handle, 'maxlength="120"'))}
      ${field('Điện thoại', input('phone', c.phone, 'type="tel" maxlength="40"'))}${field('Tag (VIP, sỉ…)', input('tags', c.tags, 'maxlength="200"'))}
      ${field('Địa chỉ giao hàng', input('address', c.address, 'maxlength="300"'), true)}
      ${field('Hẹn chăm sóc', input('nextFollowUp', c.nextFollowUp, 'type="date"'))}
      ${field('Ghi chú (da, sở thích, lần tư vấn…)', `<textarea name="note" maxlength="2000">${esc(c.note)}</textarea>`, true)}</div>
      ${st ? `<div class="totals"><div><span>Số đơn</span><b>${st.orders}</b></div><div><span>Đã mua (hoàn tất)</span><b>${money(st.spent)}</b></div><div><span>Mua gần nhất</span><b>${fmtDate(st.lastOrder)}</b></div></div>
        ${orders.length ? `<ul class="list">${orders.slice(0, 8).map((o) => `<li><div class="grow"><b>${esc(o.code)}</b><small>${fmtDate(o.date)} · ${money(L.orderTotals(o).total)}</small></div>${statusPill(o.status)}<button type="button" class="btn small" data-act="order:${o.id}">Mở</button></li>`).join('')}</ul>` : ''}` : ''}`,
    `${id ? `<button type="button" class="btn danger left" data-act="del-customer:${id}">Xoá</button><button type="button" class="btn" data-act="msg-customer:${id}">Nhắn tin</button><button type="button" class="btn" data-act="new-order:${id}">Tạo đơn</button>` : ''}<button type="button" class="btn" data-act="close">Huỷ</button><button class="btn primary" value="save">Lưu</button>`,
    () => {
      const x = L.cleanCustomer({ id: id || L.nextId(S, 'c'), name: val('name'), channel: val('channel'), handle: val('handle'), phone: val('phone'), tags: val('tags'), address: val('address'), nextFollowUp: val('nextFollowUp'), note: val('note'), createdAt: id ? c.createdAt : today() });
      if (!x.name) return 'Cần tên khách';
      const s = L.clone(S); const i = s.customers.findIndex((y) => y.id === x.id);
      if (i >= 0) s.customers[i] = x; else s.customers.push(x);
      s.seq = S.seq; persist(s, 'Đã lưu khách hàng');
    });
  }

  let draft = null;
  function orderModal(id, preset) {
    const o = id ? L.clone(S.orders.find((x) => x.id === id)) : L.cleanOrder(Object.assign({ date: today(), status: 'new', items: [] }, preset));
    draft = o;
    const active = S.products.filter((p) => p.active || o.items.some((it) => it.productId === p.id));
    const lines = () => draft.items.map((it, i) => `<div class="line-item">
        <select data-line="${i}" data-k="productId" aria-label="Sản phẩm">${it.productId && !product(it.productId) ? `<option>${esc(it.name)}</option>` : ''}${active.map((p) => `<option value="${esc(p.id)}" ${p.id === it.productId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
        <input type="number" min="1" data-line="${i}" data-k="qty" value="${it.qty}" aria-label="Số lượng"><input type="number" min="0" data-line="${i}" data-k="price" value="${it.price}" aria-label="Đơn giá">
        <button type="button" class="btn small ghost" data-act="line-del:${i}" aria-label="Bỏ dòng">✕</button></div>`).join('');
    const totals = () => { const t = L.orderTotals(draft); return `<div><span>Tạm tính</span><span>${money(t.subtotal)}</span></div><div><span>Giảm giá / phí ship</span><span>−${money(draft.discount)} / +${money(draft.shipFee)}</span></div>
      <div class="big"><span>Tổng khách trả</span><span>${money(t.total)}</span></div><div><span>Còn phải thu</span><span class="${t.due ? 'red' : 'green'}">${money(t.due)}</span></div><div class="muted"><span>Lợi nhuận dự kiến</span><span>${money(t.profit)}</span></div>`; };
    openModal(id ? 'Đơn ' + o.code : 'Tạo đơn mới', `
      ${id ? `<div class="status-flow" role="group" aria-label="Trạng thái">${L.STATUSES.map((st) => `<button type="button" class="chip ${o.status === st ? 'active' : ''}" data-act="status:${id}:${st}">${L.STATUS_LABEL[st]}</button>`).join('')}</div>` : ''}
      <div class="fields">
        ${field('Khách hàng', `<select name="customerId"><option value="">Khách lẻ</option>${S.customers.map((c) => `<option value="${esc(c.id)}" ${c.id === o.customerId ? 'selected' : ''}>${esc(c.name)}${c.phone ? ' · ' + esc(c.phone) : ''}</option>`).join('')}</select>`)}
        ${field('Ngày đặt', input('date', o.date, 'type="date" required'))}</div>
      <div><div class="field"><span>Sản phẩm · SL · đơn giá</span></div><div class="line-items" id="lines">${lines()}</div>
        <button type="button" class="btn small" data-act="line-add" style="margin-top:8px" ${active.length ? '' : 'disabled'}>+ Thêm sản phẩm</button>${active.length ? '' : ' <small class="muted">Thêm sản phẩm ở trang Sản phẩm trước.</small>'}</div>
      <div class="fields">
        ${field('Giảm giá', input('discount', o.discount || '', 'type="number" min="0" data-money'))}${field('Phí ship thu khách', input('shipFee', o.shipFee || '', 'type="number" min="0" data-money'))}
        ${field('Khách đã trả / cọc', input('paid', o.paid || '', 'type="number" min="0" data-money'))}${field('Ghi chú', input('note', o.note, 'maxlength="2000"'))}</div>
      <div class="totals" id="totals">${totals()}</div>`,
    `${id ? `<button type="button" class="btn danger left" data-act="del-order:${id}">Xoá</button><button type="button" class="btn" data-act="msg-order:${id}">Tin nhắn</button>` : ''}<button type="button" class="btn" data-act="close">Huỷ</button><button class="btn primary" value="save">Lưu đơn</button>`,
    () => {
      readDraft();
      const x = L.cleanOrder(Object.assign({}, draft, { id: id || L.nextId(S, 'o'), code: id ? o.code : L.nextOrderCode(S) }));
      if (!x.date) return 'Cần ngày đặt';
      if (!x.items.length) return 'Đơn cần ít nhất 1 sản phẩm';
      const s = L.clone(S); const i = s.orders.findIndex((y) => y.id === x.id);
      if (i >= 0) { x.status = s.orders[i].status; x.stockApplied = s.orders[i].stockApplied; s.orders[i] = x; } else s.orders.push(x);
      s.seq = S.seq; persist(s, id ? 'Đã lưu đơn' : 'Đã tạo đơn ' + x.code);
    });
    draft._lines = lines; draft._totals = totals;
  }
  function readDraft() {
    if (!draft) return;
    draft.customerId = val('customerId'); draft.date = val('date'); draft.note = val('note');
    ['discount', 'shipFee', 'paid'].forEach((k) => { draft[k] = Math.max(0, Math.round(Number(val(k)) || 0)); });
  }
  function refreshDraft(full) {
    if (full) $('#lines').innerHTML = draft._lines();
    $('#totals').innerHTML = draft._totals();
  }

  function messageModal({ customerId, orderId }) {
    const o = orderId && S.orders.find((x) => x.id === orderId);
    const c = customer(customerId || (o && o.customerId));
    const ctx = L.templateContext(S, { customer: c, order: o });
    const pick = o ? (o.status === 'shipping' ? 't-ship' : o.status === 'done' ? 't-care' : 't-confirm') : 't-care';
    const tpl = S.templates.find((t) => t.id === pick) || S.templates[0];
    openModal('Tin nhắn cho ' + (c ? c.name : 'khách'), `
      ${field('Mẫu', `<select id="msgTpl">${S.templates.map((t) => `<option value="${esc(t.id)}" ${tpl && t.id === tpl.id ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}</select>`)}
      <label class="field"><span>Nội dung (sửa được trước khi chép)</span><textarea id="msgText" rows="8">${esc(tpl ? L.fillTemplate(tpl.body, ctx) : '')}</textarea></label>
      ${c ? `<small class="muted">${esc(c.channel)}${c.handle ? ' · ' + esc(c.handle) : ''}${c.phone ? ' · ' + esc(c.phone) : ''}</small>` : ''}`,
    `<button type="button" class="btn" data-act="close">Đóng</button><button type="button" class="btn primary" data-act="copy-msg">Sao chép</button>`, null);
    form.dataset.ctx = JSON.stringify(ctx);
  }

  function templateModal(id) {
    const t = id ? S.templates.find((x) => x.id === id) : { title: '', body: '' };
    openModal(id ? 'Sửa mẫu tin nhắn' : 'Mẫu tin nhắn mới', `
      ${field('Tên mẫu', input('title', t.title, 'required maxlength="80"'))}
      ${field('Nội dung', `<textarea name="body" rows="7" maxlength="3000">${esc(t.body)}</textarea>`)}
      <small class="muted">Từ khoá: {ten} tên khách · {shop} tên shop · {san_pham} danh sách · {tong} tổng · {ma_don} · {da_tra} · {con_lai}</small>`,
    saveBtns(id && `del-template:${id}`), () => {
      const x = { id: id || L.nextId(S, 't'), title: val('title').trim().slice(0, 80), body: val('body').slice(0, 3000) };
      if (!x.title) return 'Cần tên mẫu';
      const s = L.clone(S); const i = s.templates.findIndex((y) => y.id === x.id);
      if (i >= 0) s.templates[i] = x; else s.templates.push(x);
      s.seq = S.seq; persist(s, 'Đã lưu mẫu');
    });
  }

  function confirmModal(title, text, label, fn) {
    openModal(title, `<p>${esc(text)}</p>`, `<button type="button" class="btn" data-act="close">Huỷ</button><button class="btn primary">${esc(label)}</button>`, () => { fn(); });
  }

  /* ---------- actions ---------- */
  const remove = (kind, id, msg) => { const s = L.clone(S); s[kind] = s[kind].filter((x) => x.id !== id); closeModal(); persist(s, msg); };
  const ACT = {
    retry: () => loadFromServer(),
    'dev-google': () => startLogin('dev-id-token-for-local-testing-only'),
    resend: () => startLogin(LOGIN.idToken),
    'login-restart': () => { Object.assign(LOGIN, { step: 'google', error: '', challengeId: '' }); showLogin(); },
    logout: () => logout(),
    'conflict-reload': () => { closeModal(); SYNC.dirty = false; loadFromServer(); },
    'conflict-mine': async () => {
      closeModal();
      try { const r = await api('load', { token: session().token }); SYNC.version = r.version; SYNC.dirty = true; saveNow(); }
      catch (e) { if (e.code === 'AUTH_REQUIRED') authExpired(); else toast(e.message); }
    },
    'chat-suggest': (i) => {
      const q = CHAT_SUGGEST[Number(i)];
      if (!q.endsWith(': ')) return sendChat(q);
      UI.chatDraft = q; render(); const box = $('#chatInput'); box.focus(); box.setSelectionRange(q.length, q.length);
    },
    'chat-copy': (i) => copy(UI.chat[Number(i)].text),
    'chat-clear': () => {
      if (!UI.remember) { UI.chat = []; render(); return; }
      confirmModal('Xoá lịch sử chat?', 'Xoá các tin nhắn đã lưu. Bộ nhớ dài hạn (📌) vẫn giữ; muốn xoá thì vào nút Bộ nhớ.', 'Xoá', async () => {
        closeModal();
        try { await api('chatClear', { token: session().token }); UI.chat = []; render(); toast('Đã xoá lịch sử chat'); }
        catch (e) { if (e.code === 'AUTH_REQUIRED') authExpired(); else toast(e.message); }
      });
    },
    memory: () => memoryModal(),
    'memory-pending': () => { UI.memFilter = 'pending'; memoryModal(); },
    'mem-filter': (f) => { UI.memFilter = f; memoryModal(); },
    'mem-add': () => memEditModal(''),
    'mem-edit': (id) => memEditModal(id),
    'mem-del': async (id) => {
      const inModal = modal.open;
      if (await memApi('memoryDelete', { id }, id === '*' ? 'Đã xoá toàn bộ bộ nhớ' : 'Đã xoá')) { render(); if (inModal) memoryModal(); }
    },
    'mem-undo': async (ids) => { if (await memApi('memoryDelete', { id: ids }, 'Đã hoàn tác')) render(); },
    'mem-accept': async (id) => { const inModal = modal.open; if (await memApi('memoryUpdate', { id, status: 'active' }, 'Đã lưu vào bộ nhớ')) { render(); if (inModal) memoryModal(); } },
    'mem-done': async (id) => {
      const m = memById(id), inModal = modal.open; if (!m) return;
      if (await memApi('memoryUpdate', { id, status: m.status === 'done' ? 'active' : 'done' }, m.status === 'done' ? 'Đã mở lại' : 'Đã xong ✓')) { render(); if (inModal) memoryModal(); }
    },
    'mem-clear': () => confirmModal('Xoá toàn bộ bộ nhớ?', 'Trợ lý sẽ quên mọi điều đã ghi nhớ (hồ sơ vẫn giữ). Bản sao lưu hằng ngày trong Drive vẫn còn 14 ngày.', 'Xoá hết', () => { closeModal(); ACT['mem-del']('*'); }),
    profile: () => profileModal(),
    'profile-interview': () => { if (modal.open) closeModal(); UI.tab = 'chat'; sendChat('Phỏng vấn mình để lập hồ sơ nhé: hỏi từng câu một (chức danh và công ty, ngày bắt đầu làm, sản phẩm bán, khách hàng và ngôn ngữ với khách, quy trình bán, KPI, mục tiêu tháng, giọng văn, điều không được nói, điều mình đang cần học) và ghi lại từng câu trả lời.'); },
    'learn-today': () => sendChat('Cho mình bài học ngắn hôm nay (khoảng 5 phút) phù hợp với số ngày mình đã làm và điều mình đang cần học trong hồ sơ: 1 kiến thức sản phẩm hoặc quy trình (có nguồn chính thức), 1 mẹo giao tiếp với khách, và 2 câu hỏi kiểm tra cuối bài.'),
    'brief-ask': () => sendChat('Lên kế hoạch hôm nay cho mình: việc đến hạn trong bộ nhớ, khách cần chăm sóc, đơn còn nợ, hàng sắp hết và tiến độ mục tiêu tháng. Sắp xếp theo thứ tự ưu tiên, kèm tin nhắn mẫu nếu cần.'),
    'chat-like': async (i) => { const m = UI.chat[Number(i)]; if (m && await memApi('styleSave', { text: m.text }, 'Đã lưu làm mẫu giọng văn')) { m.liked = true; render(); } },
    'chat-style': (i) => styleModal(i),
    'chat-mode': (m) => { if (!MODE_LABEL[m]) return; UI.chatMode = m; try { localStorage.setItem(CHAT_MODE, m); } catch (e) { /* ignore */ } render(); },
    more: () => openModal('Thêm', `<div class="more-list">${NAV.filter((n) => !SHORT[n[0]]).map(([id, label, ico]) =>
      `<button type="button" class="nav-btn" data-act="tab:${id}"><span class="ico" aria-hidden="true">${ico}</span><span>${esc(label)}</span></button>`).join('')}
      <button type="button" class="nav-btn" data-act="logout"><span class="ico" aria-hidden="true">⎋</span><span>Đăng xuất</span></button></div>`, ''),
    tab: (id) => { if (modal.open) closeModal(); UI.tab = id; UI.search = ''; render(); $('#main').focus(); window.scrollTo(0, 0); },
    close: closeModal,
    'new-order': (cid) => orderModal(null, cid ? { customerId: cid } : {}),
    'new-customer': () => customerModal(null),
    'new-product': () => productModal(null),
    'new-template': () => templateModal(null),
    order: (id) => orderModal(id), customer: (id) => customerModal(id), product: (id) => productModal(id), template: (id) => templateModal(id),
    ofilter: (k) => { UI.orderFilter = k; render(); },
    status: (arg) => {
      const [id, st] = arg.split(':');
      let s = L.setOrderStatus(S, id, st);
      const o = s.orders.find((x) => x.id === id);
      if (st === 'done' && o.customerId) { const c = s.customers.find((x) => x.id === o.customerId); if (c) c.nextFollowUp = L.addDays(today(), S.settings.followUpDays); }
      persist(s, 'Đơn ' + o.code + ': ' + L.STATUS_LABEL[st] + (st === 'done' ? ' · đã trừ kho, hẹn chăm sóc khách' : ''));
      orderModal(id);
    },
    'line-add': () => { readDraft(); const p = S.products.find((x) => x.active); if (p) { draft.items.push({ productId: p.id, name: p.name, qty: 1, price: p.price, cost: p.cost }); refreshDraft(true); } },
    'line-del': (i) => { readDraft(); draft.items.splice(Number(i), 1); refreshDraft(true); },
    'del-order': (id) => confirmModal('Xoá đơn?', 'Xoá hẳn đơn này. Kho đã trừ (nếu có) sẽ không tự hoàn lại — hãy chuyển sang “Đã huỷ” nếu muốn hoàn kho.', 'Xoá đơn', () => remove('orders', id, 'Đã xoá đơn')),
    'del-customer': (id) => confirmModal('Xoá khách?', 'Đơn của khách vẫn giữ lại, hiển thị là “Khách lẻ”.', 'Xoá khách', () => remove('customers', id, 'Đã xoá khách')),
    'del-product': (id) => confirmModal('Xoá sản phẩm?', 'Các đơn cũ vẫn giữ tên và giá đã bán. Có thể chọn “Ngừng bán” thay vì xoá.', 'Xoá', () => remove('products', id, 'Đã xoá sản phẩm')),
    'del-template': (id) => confirmModal('Xoá mẫu?', 'Xoá mẫu tin nhắn này.', 'Xoá', () => remove('templates', id, 'Đã xoá mẫu')),
    'msg-customer': (id) => messageModal({ customerId: id }),
    'msg-order': (id) => messageModal({ orderId: id }),
    'copy-msg': () => copy($('#msgText').value),
    'copy-template': (id) => { const t = S.templates.find((x) => x.id === id); copy(L.fillTemplate(t.body, { shop: S.settings.shopName })); },
    followed: (id) => { const s = L.clone(S); const c = s.customers.find((x) => x.id === id); c.nextFollowUp = L.addDays(today(), S.settings.followUpDays); persist(s, 'Hẹn lại ' + c.name + ' ngày ' + fmtDate(c.nextFollowUp)); },
    'quote-del': (i) => { UI.quote.splice(Number(i), 1); render(); },
    'quote-clear': () => { UI.quote = []; render(); },
    'copy-quote': () => copy($('pre.message').textContent),
    'quote-to-order': () => orderModal(null, { customerId: UI.quoteCustomer, items: UI.quote.map((x) => { const p = product(x.productId); return { productId: p.id, name: p.name, qty: x.qty, price: p.price, cost: p.cost }; }) }),
    'save-settings': () => {
      const s = L.clone(S);
      s.settings.shopName = $('#setShop').value.trim().slice(0, 60) || 'Hani';
      s.settings.currency = L.CURRENCIES.includes($('#setCurrency').value) ? $('#setCurrency').value : 'VND';
      s.settings.followUpDays = Math.min(60, Math.max(1, Math.round(Number($('#setFollow').value) || 3)));
      s.settings.lowStock = Math.max(0, Math.round(Number($('#setLow').value) || 0));
      s.settings.orderPrefix = $('#setPrefix').value.trim().replace(/[^\w]/g, '').slice(0, 6) || 'HN';
      persist(s, 'Đã lưu cài đặt');
    },
    backup: () => { download(`support-sale-hani-${today()}.json`, L.backupJson(S, new Date().toISOString()), 'application/json'); setMeta({ lastBackup: today() }); toast('Đã tải file sao lưu'); render(); },
    csv: () => download(`don-hang-${today()}.csv`, L.ordersCsv(S), 'text/csv;charset=utf-8'),
    import: () => $('#importFile').click(),
    sample: () => confirmModal('Nạp dữ liệu mẫu?', 'Dữ liệu hiện tại sẽ được thay bằng dữ liệu mẫu (giả). Hãy tải file sao lưu trước nếu cần.', 'Nạp mẫu', () => { closeModal(); persist(L.sampleState(today()), 'Đã nạp dữ liệu mẫu'); }),
    wipe: () => confirmModal('Xoá toàn bộ dữ liệu?', 'Mọi sản phẩm, khách và đơn trên trình duyệt này sẽ bị xoá. Không hoàn tác được nếu chưa sao lưu.', 'Xoá hết', () => { closeModal(); persist(L.emptyState(), 'Đã xoá dữ liệu'); }),
  };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.disabled) return;
    if (!S && !['retry', 'dev-google', 'resend', 'login-restart'].includes(el.getAttribute('data-act').split(':')[0])) return;
    e.preventDefault();
    const act = el.getAttribute('data-act'), i = act.indexOf(':');
    const name = i < 0 ? act : act.slice(0, i);
    if (ACT[name]) ACT[name](i < 0 ? '' : act.slice(i + 1));
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.id === 'chatInput' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); return sendChat(e.target.value); }
    if (e.key === 'Enter' && e.target.matches('tr[data-act]')) e.target.click();
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!onSubmit) return closeModal();
    const fn = onSubmit, err = fn();
    if (err === 'keep') return;
    if (typeof err === 'string') return toast(err);
    if (onSubmit === fn) closeModal();
  });
  modal.addEventListener('close', () => { draft = null; });

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'chatInput') { UI.chatDraft = t.value; return; }
    if (t.id === 'search') {
      UI.search = t.value;
      const pos = t.selectionStart; render(); const s = $('#search'); s.focus(); s.setSelectionRange(pos, pos);
    } else if (t.closest('#modalForm') && draft) {
      if (t.dataset.line != null) {
        const it = draft.items[Number(t.dataset.line)], k = t.dataset.k;
        if (k === 'productId') { const p = product(t.value); Object.assign(it, { productId: p.id, name: p.name, price: p.price, cost: p.cost }); readDraft(); return refreshDraft(true); }
        it[k] = Math.max(k === 'qty' ? 1 : 0, Math.round(Number(t.value) || 0));
      }
      readDraft(); refreshDraft(false);
    }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'quoteAdd' && t.value) {
      const ex = UI.quote.find((x) => x.productId === t.value);
      if (ex) ex.qty += 1; else UI.quote.push({ productId: t.value, qty: 1 });
      render();
    } else if (t.id === 'quoteCustomer') { UI.quoteCustomer = t.value; render(); }
    else if (t.dataset.quoteQty != null) { UI.quote[Number(t.dataset.quoteQty)].qty = Math.min(999, Math.max(1, Math.round(Number(t.value) || 1))); render(); }
    else if (t.id === 'msgTpl') {
      const tpl = S.templates.find((x) => x.id === t.value);
      $('#msgText').value = L.fillTemplate(tpl.body, JSON.parse(form.dataset.ctx || '{}'));
    } else if (t.dataset.line != null && draft) {
      // selects fire "change"; handled in input for most browsers
    }
  });
  $('#importFile').addEventListener('change', (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) return toast('File quá lớn');
    file.text().then((text) => {
      let next;
      try { next = L.parseBackup(text); } catch (err) { return toast(err.message); }
      confirmModal('Nhập dữ liệu?', `File có ${next.products.length} sản phẩm, ${next.customers.length} khách, ${next.orders.length} đơn. Dữ liệu hiện tại sẽ bị thay thế.`, 'Nhập', () => { closeModal(); persist(next, 'Đã nhập dữ liệu'); });
    });
  });
  document.addEventListener('input', (e) => {
    if (e.target.id !== 'otp' || LOGIN.busy) return;
    const digits = e.target.value.replace(/\D/g, '').slice(0, 8);
    if (digits !== e.target.value) e.target.value = digits;
    if (digits.length === 8) verifyLogin(digits);
  });
  document.addEventListener('submit', (e) => {
    if (e.target.id === 'chatForm') { e.preventDefault(); return sendChat($('#chatInput').value); }
    if (e.target.id !== 'codeForm') return;
    e.preventDefault();
    verifyLogin(document.getElementById('otp').value.replace(/\D/g, ''));
  });
  window.addEventListener('beforeunload', (e) => { if (S && (SYNC.dirty || SYNC.saving)) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && SYNC.dirty) saveNow(); if (document.visibilityState === 'visible' && S && !session()) authExpired(); });

  /* ---------- render ---------- */
  function render() {
    if (!S) return;
    $('#shopName').textContent = S.settings.shopName;
    document.title = 'Support Sale ' + S.settings.shopName;
    $('#nav').innerHTML = navHtml(false);
    $('#bottomNav').innerHTML = navHtml(true);
    $('#main').innerHTML = `<div class="topline"><span id="sync"></span></div>` + (PAGES[UI.tab] || PAGES.today)();
    renderSync();
    if (UI.tab === 'chat') chatScroll();
  }
  if (session()) loadFromServer(); else showLogin();
})();
