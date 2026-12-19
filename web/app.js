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
    ['instant', 'Instant', 'Trả lời ngay từ dữ liệu của bạn, không tìm web'],
    ['normal', 'Normal', 'Cân bằng; tìm web khi cần, có nguồn tham khảo'],
    ['deep', 'Deep thinking', 'Suy nghĩ kỹ, phân tích sâu; chậm hơn'],
  ];
  const savedMode = () => { try { const m = localStorage.getItem(CHAT_MODE); return MODES.some((x) => x[0] === m) ? m : 'normal'; } catch (e) { return 'normal'; } };
  const UI = { tab: 'chat', chat: [], chatLoaded: false, remember: false, memory: [], profile: {}, profileFields: [], styles: 0, memFilter: 'active', chatDraft: '', chatBusy: false, chatUsage: '', chatMode: savedMode(), dealFilter: 'open', search: '', msgCustomer: '', msgDeal: '', msgTpl: '' };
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
  /* Colour theme, per device: 'rose' (default) or 'redblack' (red, black and white, wordmark "HANI"). */
  const THEMES = [['rose', 'Hồng', 'Mặc định'], ['redblack', 'Đỏ đen · Hani', 'Đỏ, đen, trắng tối giản']];
  const applyTheme = (t) => {
    const id = THEMES.some((x) => x[0] === t) ? t : 'rose';
    document.documentElement.dataset.theme = id;
    const tc = document.querySelector('meta[name="theme-color"]'); if (tc) tc.content = id === 'redblack' ? '#171a20' : '#c2185b';
    return id;
  };
  applyTheme(meta().theme);

  /* ---------- helpers ---------- */
  const $ = (sel, el = document) => el.querySelector(sel);
  const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ESC[c]);
  const money = (n) => L.formatMoney(n, S.settings.currency);
  const today = () => { const d = new Date(); return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10); };
  const fmtDate = (iso) => (iso ? iso.split('-').reverse().join('/') : '—');
  const customer = (id) => S.customers.find((c) => c.id === id);
  const model = (id) => S.models.find((p) => p.id === id);
  const stagePill = (st) => `<span class="pill st-${st}">${esc(L.STAGE_LABEL[st])}</span>`;
  const dealModel = (x) => [x.modelName, x.config].filter(Boolean).join(' · ');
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
    ['chat', 'Trợ lý AI', '✦'], ['today', 'Hôm nay', '◎'], ['deals', 'Pipeline', '▤'], ['customers', 'Khách hàng', '☺'],
    ['models', 'Mẫu xe & giá', '◈'], ['messages', 'Tin nhắn mẫu', '✉'], ['video', 'Tạo video', '▶'], ['settings', 'Cài đặt & sao lưu', '⚙'],
  ];
  const SHORT = { chat: 'Trợ lý', today: 'Hôm nay', deals: 'Pipeline', customers: 'Khách', models: 'Mẫu xe' };
  function navHtml(short) {
    const d = L.dashboard(S, today());
    const counts = { today: d.followUps.length + d.testDrivesSoon.filter((x) => x.testDriveDate === today()).length, deals: d.open };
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
    setSession(null); videoReset(); Object.assign(V, { request: '', page: '', refs: '', goal: '', research: null, option: -1, pair: '', worker: null, voice: null, music: null, st: {}, clone: { sample: false, ready: false }, consent: false, cloneNote: '' }); S = null; SYNC.dirty = false; UI.msgCustomer = ''; UI.chat = []; UI.chatLoaded = false; UI.chatDraft = '';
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
    'Tra trợ cấp (補助金) cho khách: mẫu xe … ở khu vực … (trung ương, tỉnh, thành phố, hạn nộp, giá thực trả) và cách nói với khách',
    'Tạo video: ',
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
    if (/^(tạo|làm|dựng)\s+(một\s+|1\s+|cái\s+)?video\b/i.test(text)) {
      // Video requests go to the studio: coordinator + segment agents + merge, then render.
      UI.chatDraft = ''; V.request = text.replace(/^(tạo|làm|dựng)\s+(một\s+|1\s+|cái\s+)?video\s*[:：]?\s*/i, '') || text;
      const page = (V.request.match(/https?:\/\/(?:[\w-]+\.)*(?:facebook\.com|fb\.watch|fb\.com)\/\S+/i) || [])[0];
      UI.tab = 'video'; if (vBusy() || vResearching()) return render();
      if (page) { V.page = page; V.goal = V.request.replace(page, '').replace(/\s+/g, ' ').trim(); V.request = ''; return videoResearch(); } // a page to follow: research first
      return videoStart();
    }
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
  const TYPES = [['khach', 'Khách'], ['viec', 'Việc / lịch hẹn'], ['muctieu', 'Mục tiêu'], ['sothich', 'Sở thích của bạn'], ['quytac', 'Quy tắc công việc'], ['khac', 'Khác']];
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
      <div class="fields">${fields.map((f) => field(f.label, f.key === 'goalUnits'
        ? input('pf_' + f.key, UI.profile[f.key] || '', 'type="number" min="0" inputmode="numeric"')
        : `<textarea name="pf_${f.key}" maxlength="${f.max}" rows="2">${esc(UI.profile[f.key] || '')}</textarea>`, f.key !== 'goalUnits' && f.key !== 'hours' && f.key !== 'channels' && f.key !== 'startDate')).join('')}</div>`,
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
      b.testDrivesToday && `<button class="chip" data-act="tab:today">🚗 ${b.testDrivesToday} buổi lái thử hôm nay</button>`,
      b.deliveriesSoon && `<button class="chip" data-act="tab:today">🔑 ${b.deliveriesSoon} xe sắp giao</button>`,
      b.stale && `<button class="chip" data-act="dfilter:open">⏳ ${b.stale} cơ hội đứng yên > 7 ngày</button>`,
      b.pending && `<button class="chip" data-act="memory-pending">📌 ${b.pending} điều chờ duyệt</button>`,
    ].filter(Boolean);
    const goal = b.goal ? `<div class="goal"><div class="goal-top"><span>🎯 Mục tiêu tháng: giao ${b.deliveries} / ${b.goal} xe</span><b class="${b.goalPct >= b.expectedPct ? 'green' : 'amber'}">${b.goalPct}%</b></div>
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
      Mình đọc pipeline, khách, mẫu xe & giá bạn đã nhập và mẫu tin nhắn (không gửi số điện thoại, email/LINE hay ghi chú của khách); câu trả lời luôn ghi nguồn.</p>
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
    const backupOld = (S.deals.length || S.customers.length) && (!m.lastBackup || daysAgo(m.lastBackup) > 7);
    const empty = !S.models.length && !S.customers.length && !S.deals.length;
    const goal = Number(UI.profile.goalUnits) || 0;
    const dealRow = (x, extra) => {
      const c = customer(x.customerId);
      return `<li><div class="grow"><b>${esc(c ? c.name : 'Khách chưa ghi')}</b><small>${esc(dealModel(x) || 'Chưa chọn mẫu xe')}${extra ? ' · ' + extra : ''}</small></div>${stagePill(x.stage)}<button class="btn small" data-act="deal:${x.id}">Mở</button></li>`;
    };
    const total = L.OPEN.reduce((s, st) => s + d.stageCounts[st], 0) || 1;
    return `
      <div class="page-head"><div><h1>Chào ${esc(S.settings.displayName || 'bạn')} 👋</h1><p>${new Date().toLocaleDateString('vi-VN', { weekday: 'long', day: 'numeric', month: 'long' })} · việc cần làm hôm nay</p></div>
        <div class="actions"><button class="btn" data-act="new-customer">+ Khách</button><button class="btn primary" data-act="new-deal">+ Cơ hội bán</button></div></div>
      ${empty ? `<div class="card"><div class="empty"><b>Bắt đầu thôi!</b>Thêm mẫu xe đang bán và khách đầu tiên, hoặc dùng dữ liệu mẫu để xem thử.<br><br>
        <button class="btn" data-act="tab:models">Thêm mẫu xe</button> <button class="btn" data-act="sample">Dùng dữ liệu mẫu</button></div></div>` : ''}
      ${backupOld ? `<div class="notice">Đã lâu chưa tải file sao lưu. <button class="btn small" data-act="backup">Tải file sao lưu</button></div>` : ''}
      <div class="grid stats">
        <div class="stat accent"><span>Giao xe tháng này</span><b>${d.deliveries}${goal ? ` / ${goal}` : ''}</b><small>${goal ? Math.floor(d.deliveries * 100 / goal) + '% mục tiêu · ' : ''}tháng trước ${d.prevDeliveries}</small></div>
        <div class="stat"><span>Đơn đặt xe</span><b>${d.orders}</b><small>Đặt trong tháng</small></div>
        <div class="stat"><span>Lái thử</span><b>${d.testDrives}</b><small>Đã diễn ra trong tháng</small></div>
        <div class="stat"><span>Khách mới</span><b>${d.newLeads}</b><small>${d.open} cơ hội đang mở</small></div>
      </div>
      <div class="grid two">
        <section class="card"><h2>Lịch lái thử 7 ngày tới</h2><p class="sub">Nhớ xác nhận lịch và nhắc khách mang bằng lái</p>
          ${d.testDrivesSoon.length ? `<ul class="list">${d.testDrivesSoon.map((x) => dealRow(x, `<b class="${x.testDriveDate === t ? 'amber' : ''}">${x.testDriveDate === t ? 'Hôm nay' : fmtDate(x.testDriveDate)}</b>`)).join('')}</ul>` : '<div class="empty">Chưa có lịch lái thử.</div>'}
        </section>
        <section class="card"><h2>Khách cần liên hệ lại</h2><p class="sub">Đến hẹn gọi / nhắn. “Nhắn” lấy tin mẫu, “Xong” hẹn lần sau sau ${S.settings.followUpDays} ngày.</p>
          ${d.followUps.length ? `<ul class="list">${d.followUps.map((c) => { const st = L.customerStats(S, c.id); return `<li><div class="grow"><b>${esc(c.name)}</b><small>${esc(c.channel)}${st.openStage ? ' · ' + esc(L.STAGE_LABEL[st.openStage]) : ''} · hẹn ${fmtDate(c.nextFollowUp)}${c.nextFollowUp < t ? ' <span class="pill red">trễ ' + daysAgo(c.nextFollowUp) + ' ngày</span>' : ''}</small></div>
            <button class="btn small" data-act="msg-customer:${c.id}">Nhắn</button><button class="btn small" data-act="followed:${c.id}">Xong</button></li>`; }).join('')}</ul>`
            : '<div class="empty">Không có khách nào đến hẹn. 🎉</div>'}
        </section>
        <section class="card"><h2>Giao xe sắp tới</h2><p class="sub">Đơn đã đặt, giao trong 14 ngày (hoặc đã qua ngày dự kiến)</p>
          ${d.deliveriesSoon.length ? `<ul class="list">${d.deliveriesSoon.map((x) => dealRow(x, `<span class="${x.deliveryDate < t ? 'red' : ''}">giao ${fmtDate(x.deliveryDate)}</span>`)).join('')}</ul>` : '<div class="empty">Chưa có lịch giao xe gần.</div>'}
        </section>
        <section class="card"><h2>Cơ hội đứng yên</h2><p class="sub">Chưa cập nhật hơn 7 ngày: gọi lại hoặc đóng lại cho gọn</p>
          ${d.stale.length ? `<ul class="list">${d.stale.map((x) => dealRow(x, `<span class="red">${daysAgo(x.updatedAt || x.createdAt)} ngày</span>`)).join('')}</ul>` : '<div class="empty">Mọi cơ hội đều đang được chăm sóc.</div>'}
        </section>
        <section class="card"><h2>Pipeline</h2><p class="sub">Cơ hội đang mở theo giai đoạn</p>
          <ul class="list">${L.OPEN.map((st) => `<li><div class="grow"><b>${esc(L.STAGE_LABEL[st])}</b><div class="bar"><i style="width:${Math.round(d.stageCounts[st] / total * 100)}%"></i></div></div><button class="btn small ghost" data-act="dfilter:${st}">${d.stageCounts[st]}</button></li>`).join('')}</ul>
        </section>
        <section class="card"><h2>Mẫu xe được đặt tháng này</h2><p class="sub">Theo ngày đặt</p>
          ${d.mix.length ? `<ul class="list">${d.mix.map((x) => `<li><div class="grow"><b>${esc(x.name)}</b><div class="bar"><i style="width:${Math.round(x.n / d.mix[0].n * 100)}%"></i></div></div><span class="num">${x.n} xe</span></li>`).join('')}</ul>` : '<div class="empty">Chưa có đơn đặt trong tháng.</div>'}
        </section>
      </div>`;
  };

  PAGES.deals = function () {
    const q = UI.search.toLowerCase();
    const filters = [['open', 'Đang mở'], ...L.STAGES.map((st) => [st, L.STAGE_LABEL[st]]), ['all', 'Tất cả']];
    const list = S.deals.filter((x) => UI.dealFilter === 'all' || (UI.dealFilter === 'open' ? L.OPEN.includes(x.stage) : x.stage === UI.dealFilter))
      .filter((x) => { const c = customer(x.customerId); return !q || [x.code, c && c.name, x.modelName, x.config].join(' ').toLowerCase().includes(q); })
      .sort((a, b) => (b.updatedAt || b.createdAt || '').localeCompare(a.updatedAt || a.createdAt || '') || b.code.localeCompare(a.code));
    return `
      <div class="page-head"><div><h1>Pipeline</h1><p>${S.deals.length} cơ hội · bấm để đổi giai đoạn, ghi ngày lái thử / đặt / giao và lấy tin nhắn</p></div>
        <div class="actions"><button class="btn" data-act="csv">Xuất CSV</button><button class="btn primary" data-act="new-deal">+ Cơ hội bán</button></div></div>
      <div class="toolbar"><input type="search" id="search" placeholder="Tìm mã, tên khách, mẫu xe…" value="${esc(UI.search)}" aria-label="Tìm cơ hội">
        <div class="chips" role="group" aria-label="Lọc giai đoạn">${filters.map(([k, v]) => `<button class="chip ${UI.dealFilter === k ? 'active' : ''}" data-act="dfilter:${k}">${esc(v)}</button>`).join('')}</div></div>
      <div class="card">${list.length ? `<div class="table-wrap"><table><thead><tr><th>Khách</th><th class="hide-sm">Mẫu xe</th><th>Giai đoạn</th><th class="hide-sm">Lái thử</th><th class="hide-sm">Đặt</th><th>Giao</th><th class="num hide-sm">Giá</th></tr></thead><tbody>
        ${list.map((x) => { const c = customer(x.customerId); return `<tr class="click" data-act="deal:${x.id}" tabindex="0"><td><b>${esc(c ? c.name : 'Khách chưa ghi')}</b><br><small class="muted">${esc(x.code)}</small></td>
          <td class="hide-sm">${esc(dealModel(x) || '—')}</td><td>${stagePill(x.stage)}</td><td class="hide-sm">${fmtDate(x.testDriveDate)}</td><td class="hide-sm">${fmtDate(x.orderDate)}</td>
          <td>${fmtDate(x.deliveryDate)}</td><td class="num hide-sm">${x.price ? money(x.price) : '—'}</td></tr>`; }).join('')}
        </tbody></table></div>` : '<div class="empty"><b>Không có cơ hội</b>Thử bộ lọc khác hoặc thêm cơ hội bán mới.</div>'}</div>`;
  };

  PAGES.customers = function () {
    const q = UI.search.toLowerCase();
    const list = S.customers.filter((c) => !q || [c.name, c.phone, c.handle, c.tags, c.channel].join(' ').toLowerCase().includes(q))
      .map((c) => Object.assign({ stats: L.customerStats(S, c.id) }, c))
      .sort((a, b) => (a.nextFollowUp || '9999').localeCompare(b.nextFollowUp || '9999') || a.name.localeCompare(b.name));
    return `
      <div class="page-head"><div><h1>Khách hàng</h1><p>${S.customers.length} khách · xếp theo ngày cần liên hệ</p></div>
        <div class="actions"><button class="btn primary" data-act="new-customer">+ Thêm khách</button></div></div>
      <div class="toolbar"><input type="search" id="search" placeholder="Tìm tên, SĐT, LINE/email, nhãn…" value="${esc(UI.search)}" aria-label="Tìm khách"></div>
      ${list.length ? `<div class="cards">${list.map((c) => `
        <button class="card item-card" data-act="customer:${c.id}">
          <div class="row"><h3>${esc(c.name)}</h3>${c.stats.openStage ? stagePill(c.stats.openStage) : c.stats.delivered ? `<span class="pill done">Đã giao ${c.stats.delivered} xe</span>` : ''}</div>
          <small class="muted">${c.area ? esc(c.area) + ' · ' : ''}${esc(c.channel)}${c.tags ? ' · ' + esc(c.tags) : ''}</small>
          <small class="${c.nextFollowUp && c.nextFollowUp <= today() ? 'red' : 'muted'}">${c.nextFollowUp ? 'Hẹn liên hệ: ' + fmtDate(c.nextFollowUp) : 'Chưa hẹn liên hệ'}${c.stats.lastActivity ? ' · cập nhật ' + fmtDate(c.stats.lastActivity) : ''}</small>
        </button>`).join('')}</div>` : '<div class="card"><div class="empty"><b>Chưa có khách</b>Thêm khách để theo dõi lái thử, đặt xe và lịch liên hệ.</div></div>'}`;
  };

  PAGES.models = function () {
    const q = UI.search.toLowerCase(), t = today();
    const list = S.models.filter((p) => !q || [p.name, p.trim, p.note].join(' ').toLowerCase().includes(q))
      .sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name) || a.trim.localeCompare(b.trim));
    const old = (p) => !p.checkedAt || p.checkedAt < L.addDays(t, -30);
    return `
      <div class="page-head"><div><h1>Mẫu xe & giá</h1><p>Giá tham khảo bạn tự nhập từ nguồn chính thức. Giá và trợ cấp hay thay đổi: ghi nguồn và ngày kiểm tra.</p></div>
        <div class="actions"><button class="btn primary" data-act="new-model">+ Thêm mẫu xe</button></div></div>
      <div class="toolbar"><input type="search" id="search" placeholder="Tìm mẫu xe, cấu hình…" value="${esc(UI.search)}" aria-label="Tìm mẫu xe"></div>
      <div class="card">${list.length ? `<div class="table-wrap"><table><thead><tr><th>Mẫu xe</th><th>Cấu hình</th><th class="num">Giá tham khảo</th><th class="hide-sm">Kiểm tra</th></tr></thead><tbody>
        ${list.map((p) => `<tr class="click" data-act="model:${p.id}" tabindex="0"><td><b>${esc(p.name)}</b>${p.active ? '' : ' <span class="pill">ngừng bán</span>'}${p.note ? `<br><small class="muted">${esc(p.note.slice(0, 60))}</small>` : ''}</td>
          <td>${esc(p.trim || '—')}</td><td class="num">${p.price ? money(p.price) : '—'}</td>
          <td class="hide-sm ${old(p) ? 'amber' : 'muted'}">${p.checkedAt ? fmtDate(p.checkedAt) : 'chưa kiểm tra'}${old(p) ? ' · nên kiểm tra lại' : ''}</td></tr>`).join('')}
        </tbody></table></div>` : '<div class="empty"><b>Chưa có mẫu xe</b>Thêm các mẫu / cấu hình bạn đang bán để tạo cơ hội và báo giá nhanh.</div>'}</div>`;
  };

  PAGES.messages = function () {
    const c = customer(UI.msgCustomer);
    const deals = c ? S.deals.filter((x) => x.customerId === c.id) : [];
    const deal = deals.find((x) => x.id === UI.msgDeal) || deals.slice().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0];
    const tpl = S.templates.find((x) => x.id === UI.msgTpl) || S.templates[0];
    const text = tpl ? L.fillTemplate(tpl.body, L.templateContext(S, { customer: c, deal })) : '';
    return `
      <div class="page-head"><div><h1>Tin nhắn mẫu</h1><p>Soạn sẵn tin cho khách (mặc định tiếng Nhật kính ngữ), sao chép một chạm để dán vào email / LINE / SMS</p></div>
        <div class="actions"><button class="btn primary" data-act="new-template">+ Mẫu tin nhắn</button></div></div>
      <div class="grid two">
        <section class="card"><h2>Soạn cho khách</h2><p class="sub">Chọn khách và mẫu: tên, mẫu xe, ngày lái thử / giao xe tự điền. Đọc lại trước khi gửi.</p>
          <div class="fields">
            <label class="field"><span>Khách</span><select id="msgCustomer"><option value="">Chọn khách…</option>${S.customers.map((x) => `<option value="${esc(x.id)}" ${x.id === UI.msgCustomer ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
            ${deals.length > 1 ? `<label class="field"><span>Cơ hội</span><select id="msgDeal">${deals.map((x) => `<option value="${esc(x.id)}" ${deal && x.id === deal.id ? 'selected' : ''}>${esc(x.code + ' · ' + (dealModel(x) || '—') + ' · ' + L.STAGE_LABEL[x.stage])}</option>`).join('')}</select></label>` : ''}
            <label class="field"><span>Mẫu</span><select id="msgTplSel">${S.templates.map((x) => `<option value="${esc(x.id)}" ${tpl && x.id === tpl.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select></label></div>
          ${text ? `<label class="field"><span>Nội dung (sửa được trước khi chép)</span><textarea id="msgText" rows="10">${esc(text)}</textarea></label>
            <div class="actions" style="margin-top:10px"><button class="btn primary" data-act="copy-msg">Sao chép</button></div>
            ${/\{\w+\}/.test(text) ? '<p class="muted small">Còn ô {…} chưa có dữ liệu: chọn khách / cơ hội hoặc sửa tay.</p>' : ''}` : '<div class="empty">Chưa có mẫu tin nhắn.</div>'}
        </section>
        <section class="card"><h2>Mẫu tin nhắn</h2><p class="sub">Dùng {ten} tên khách · {toi} tên bạn · {mau_xe} · {ngay_lai_thu} · {ngay_giao} · {gia} · {ma}</p>
          <ul class="list">${S.templates.map((x) => `<li><div class="grow"><b>${esc(x.title)}</b><small>${esc(x.body.slice(0, 70))}${x.body.length > 70 ? '…' : ''}</small></div>
            <button class="btn small ghost" data-act="template:${x.id}">Sửa</button></li>`).join('')}</ul>
        </section>
      </div>`;
  };

  /* ---------- video studio: trend research → coordinator → one agent per segment → coordinator merge → crew → file ----------
     Every step runs on Muse (the owner's Mac worker) when it is online; otherwise, or when Muse fails, on Gemini. */
  const V = UI.video = { request: '', aspect: '9:16', seconds: 30, lang: 'ja', palette: 'dark', modelIds: [], phase: 'idle', jobId: '', brief: null, segs: [],
    storyboard: null, images: {}, result: null, error: '', progress: 0,
    page: '', refs: '', goal: '', engine: 'auto', worker: null, pair: '', research: null, option: -1, st: {}, crew: {},
    voice: null, music: null, musicVol: 0.18, prompter: '', clone: { sample: false, ready: false }, consent: false, sampling: null, cloneNote: '' };
  const SAMPLE_TEXT = {
    ja: 'こんにちは。電気自動車のある暮らしを、一緒にのんびり考えてみませんか。今日は気軽に、なんでも聞いてくださいね。',
    en: 'Hello! Have you ever thought about life with an electric car? Feel free to ask me anything today, I am happy to help.',
    vi: 'Xin chào! Hôm nay mình cùng tìm hiểu cuộc sống với xe điện nhé. Bạn cứ thoải mái hỏi mình bất cứ điều gì.',
  };
  const VCANVAS = document.createElement('canvas');
  VCANVAS.className = 'video-canvas'; VCANVAS.setAttribute('aria-label', 'Khung xem trước video');
  const VSTATUS = { wait: ['Chờ', ''], queued: ['Chờ Muse', 'amber'], run: ['Đang làm…', 'amber'], done: ['Xong', 'done'], error: ['Lỗi', 'red'] };
  const CREW = [['voice', '🎙', 'Giọng đọc', 'Lời đọc từng cảnh khớp thời lượng, cách đọc'], ['shots', '🎥', 'Phân cảnh quay', 'Quay gì, góc máy, địa điểm, đạo cụ'],
    ['sound', '🎵', 'Âm thanh', 'Nhạc hợp trend, hiệu ứng, cách mix'], ['post', '📣', 'Đăng bài', 'Chú thích, hashtag, giờ đăng, ảnh bìa']];
  const vBusy = () => ['plan', 'segments', 'final', 'rendering', 'voicing'].includes(V.phase);
  const vResearching = () => ['queued', 'run'].includes((V.st.research || {}).status);
  const vsleep = (ms) => new Promise((r) => setTimeout(r, ms));
  let vRun = 0; // bumps on reset so old polls stop
  function videoReset() {
    SSHVideo.stop(); vRun++;
    if (V.result) URL.revokeObjectURL(V.result.url);
    Object.values(V.images).forEach((m) => URL.revokeObjectURL(m.src));
    Object.assign(V, { phase: 'idle', jobId: '', brief: null, segs: [], storyboard: null, images: {}, result: null, error: '', progress: 0, crew: {}, prompter: '' });
    Object.keys(V.st).filter((k) => k !== 'research').forEach((k) => delete V.st[k]);
  }
  function videoError(e) {
    if (e.code === 'AUTH_REQUIRED') return authExpired();
    V.error = e.message || 'Có lỗi.';
  }
  /** One agent step: Muse task (polled) or Gemini now. If Muse fails or the Mac is off, Gemini takes over (engine "auto"). */
  async function vcall(op, payload, key, mac) {
    const x = session(); if (!x) throw Object.assign(new Error('Phiên đăng nhập đã hết hạn.'), { code: 'AUTH_REQUIRED' });
    const run = vRun, set = (o) => { V.st[key] = Object.assign({}, V.st[key], o); render(); };
    set({ status: 'run', engine: mac ? 'mac' : V.engine === 'gemini' ? 'gemini' : '', error: '' });
    let r = await api(op, Object.assign({ token: x.token, engine: V.engine }, payload));
    if (r.worker) V.worker = r.worker;
    if (r.taskId) {
      set({ status: 'queued', engine: 'muse' });
      for (;;) {
        await vsleep(4000);
        if (run !== vRun) throw new Error('Đã huỷ.');
        const g = await api('videoTaskGet', { token: x.token, id: r.taskId });
        if (g.worker) V.worker = g.worker;
        if (g.status === 'done') { r = g.result; break; }
        if (g.status === 'queued' || g.status === 'working') { set({ status: g.status === 'working' ? 'run' : 'queued', ahead: g.ahead || 0 }); continue; }
        if (mac) throw new Error(g.error || 'Máy Mac không phản hồi. Kiểm tra worker (chạy với --voice).');
        if (V.engine === 'muse') throw new Error(g.error || 'Muse chưa trả lời. Kiểm tra worker trên máy Mac.');
        set({ status: 'run', engine: 'gemini', note: g.status === 'error' ? 'Muse lỗi, Gemini làm thay' : 'Máy Mac không phản hồi, Gemini làm thay' });
        r = await api(op, Object.assign({ token: x.token, engine: 'gemini' }, payload));
        break;
      }
    }
    set({ status: 'done', engine: r.engine || V.st[key].engine || 'gemini' });
    return r;
  }
  async function vstep(op, payload, key, mac) {
    try { return await vcall(op, payload, key, mac); } catch (e) {
      V.st[key] = Object.assign({}, V.st[key], { status: 'error', error: e.message });
      if (e.code === 'AUTH_REQUIRED') authExpired();
      render(); return null;
    }
  }
  const vStyle = () => (V.research ? L.researchStyle(V.research, V.research.options[V.option]) : '');
  const vContext = () => [L.videoContext(S, V.modelIds), vStyle()].filter(Boolean).join('\n');
  async function videoWorkerStatus() {
    const x = session(); if (!x) return;
    try { const r = await api('videoWorkerStatus', { token: x.token }); V.worker = r.worker; V.clone = r.voice || V.clone; render(); } catch (e) { /* shown as unknown */ }
  }
  async function videoPair() {
    const x = session(); if (!x) return authExpired();
    try {
      const r = await api('videoWorkerPair', { token: x.token });
      V.pair = L.pairCode(new URL(CFG.apiUrl, location.href).href, r.secret); V.worker = { paired: true, online: false }; render();
    } catch (e) { videoError(e); render(); }
  }
  async function videoResearch() {
    if (vResearching()) return;
    if (!V.page.trim() && !V.goal.trim()) { V.error = 'Nhập page muốn làm theo hoặc mục tiêu video.'; return render(); }
    V.error = ''; V.research = null; V.option = -1;
    const r = await vstep('videoResearch', { page: V.page.trim(), refs: V.refs.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 5), goal: V.goal.trim(),
      lang: V.lang, seconds: V.seconds, aspect: V.aspect, context: L.videoContext(S, V.modelIds) }, 'research');
    if (r) { V.research = r.research; render(); }
  }
  function videoChoose(i) {
    const o = V.research && V.research.options[i]; if (!o || vBusy()) return;
    V.option = i; V.request = L.researchRequest(o, V.goal);
    V.seconds = [15, 30, 45, 60].reduce((a, b) => (Math.abs(b - o.seconds) < Math.abs(a - o.seconds) ? b : a), 30);
    return videoStart();
  }
  async function videoRunSeg(i) {
    V.segs[i] = { status: 'run' };
    const r = await vstep('videoSegment', { jobId: V.jobId, index: i }, 'seg' + i);
    V.segs[i] = r ? { status: 'done', result: r } : { status: 'error', error: (V.st['seg' + i] || {}).error };
    render();
  }
  async function videoCrew(kind) {
    const r = await vstep('videoCrew', { kind, storyboard: V.storyboard, style: vStyle(), context: L.videoContext(S, V.modelIds) }, 'crew:' + kind);
    if (!r) return;
    V.crew[kind] = r.result;
    if (kind === 'voice') V.storyboard = L.applyVoice(V.storyboard, r.result);
    render();
  }
  async function videoFinal() {
    V.phase = 'final';
    const r = await vstep('videoFinal', { jobId: V.jobId }, 'final');
    if (!r) { V.phase = 'segments'; return render(); }
    V.storyboard = r.storyboard; V.phase = 'ready'; V.error = '';
    render(); videoStill();
    await Promise.all(CREW.map(([k]) => videoCrew(k)));
  }
  async function videoStart() {
    if (vBusy()) return;
    const request = V.request.trim();
    if (!request) { V.error = 'Mô tả video bạn muốn làm (hoặc chọn một phương án ở trên).'; return render(); }
    videoReset(); V.request = request; V.phase = 'plan'; render();
    const r = await vstep('videoPlan', { request, aspect: V.aspect, seconds: V.seconds, lang: V.lang, context: vContext() }, 'plan');
    if (!r) { V.phase = 'idle'; V.error = (V.st.plan || {}).error || ''; return render(); }
    V.jobId = r.jobId; V.brief = r.brief; V.segs = r.brief.segments.map(() => ({ status: 'wait' })); V.phase = 'segments'; render();
    await Promise.all(V.brief.segments.map((s, i) => videoRunSeg(i)));
    if (V.segs.every((s) => s.status === 'done')) await videoFinal();
  }
  function vOpts(extra) {
    return Object.assign({ palette: V.palette, images: V.images, signature: S.settings.displayName }, extra);
  }
  function videoStill() {
    if (!V.storyboard || !V.storyboard.scenes.length) return;
    try { SSHVideo.still(VCANVAS, V.storyboard, 1.2, vOpts()); } catch (e) { /* drawing errors are shown on play */ }
  }
  async function videoPlay(record) {
    if (!V.storyboard || ['rendering', 'voicing'].includes(V.phase)) return;
    if (record) { if (V.result) URL.revokeObjectURL(V.result.url); V.result = null; V.phase = 'rendering'; V.progress = 0; render(); }
    try {
      const out = await SSHVideo.play(VCANVAS, V.storyboard, vOpts({ record,
        audio: { voice: V.voice && V.voice.buffer, music: V.music && V.music.buffer, musicVolume: V.voice ? V.musicVol : Math.min(0.8, V.musicVol * 3) },
        onProgress: (p) => { V.progress = p; const el = $('#videoProg'); if (el) el.style.width = Math.round(p * 100) + '%'; } }));
      if (record && out) V.result = { url: URL.createObjectURL(out.blob), ext: out.ext, size: out.blob.size, audio: !!(V.voice || V.music) };
    } catch (e) { V.error = e.message; }
    if (record) V.phase = 'ready';
    render();
  }
  async function vDecode(blob) {
    const AC = window.AudioContext || window.webkitAudioContext, ctx = new AC();
    try { return await ctx.decodeAudioData(await blob.arrayBuffer()); } finally { ctx.close(); }
  }
  /** Read-along: the preview plays silently with the line for each scene shown big; the microphone records the voice. */
  async function videoRecordVoice() {
    if (!V.storyboard || vBusy() && V.phase !== 'ready') return;
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') { V.error = 'Trình duyệt này không thu âm được. Dùng Chrome / Safari mới, hoặc tải file giọng lên.'; return render(); }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (e) { V.error = 'Chưa được phép dùng micro. Cho phép micro cho trang này rồi thử lại.'; return render(); }
    const sb = V.storyboard, line = (i) => sb.scenes[i].narration || sb.scenes[i].caption || sb.scenes[i].heading;
    V.phase = 'voicing'; V.error = '';
    for (let k = 3; k > 0; k--) { V.prompter = `Bắt đầu sau ${k}… · ${line(0)}`; render(); await vsleep(1000); }
    const rec = new MediaRecorder(stream), chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise((r) => { rec.onstop = r; });
    rec.start();
    try {
      await SSHVideo.play(VCANVAS, sb, vOpts({ onScene: (i) => { V.prompter = line(i); const el = $('#prompter'); if (el) el.textContent = V.prompter; },
        onProgress: (p) => { const el = $('#videoProg'); if (el) el.style.width = Math.round(p * 100) + '%'; } }));
    } catch (e) { /* stopped */ }
    rec.stop(); await stopped; stream.getTracks().forEach((t) => t.stop());
    try {
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      if (V.voice) URL.revokeObjectURL(V.voice.url);
      V.voice = { buffer: await vDecode(blob), url: URL.createObjectURL(blob), label: 'Giọng bạn vừa thu' };
      toast('Đã thu giọng. Bấm "Dựng & tải video" để ghép vào video.');
    } catch (e) { V.error = 'Không đọc được bản thu. Thử lại.'; }
    V.phase = 'ready'; V.prompter = ''; render();
  }
  /** Own-voice sample for the voice clone: read the sentence shown, 5–20 s, stored only with consent. */
  async function videoRecordSample() {
    if (V.sampling) return;
    if (!V.consent) { V.error = 'Đánh dấu xác nhận đây là giọng của bạn trước khi thu.'; return render(); }
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') { V.error = 'Trình duyệt này không thu âm được.'; return render(); }
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); } catch (e) { V.error = 'Chưa được phép dùng micro. Cho phép micro cho trang này rồi thử lại.'; return render(); }
    const rec = new MediaRecorder(stream, { audioBitsPerSecond: 48000 }), chunks = [], t0 = performance.now();
    rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
    const stopped = new Promise((r) => { rec.onstop = r; });
    V.sampling = { rec, timer: setTimeout(() => { if (rec.state !== 'inactive') rec.stop(); }, 20000) }; V.error = ''; render();
    rec.start(); await stopped;
    clearTimeout(V.sampling.timer); stream.getTracks().forEach((t) => t.stop());
    const seconds = (performance.now() - t0) / 1000; V.sampling = null;
    if (seconds < 5) { V.error = 'Mẫu quá ngắn: đọc hết câu (khoảng 8–15 giây).'; return render(); }
    const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
    const audio = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(String(f.result).split(',')[1]); f.readAsDataURL(blob); });
    const x = session(); if (!x) return authExpired();
    try {
      await api('videoVoiceSample', { token: x.token, audio, mime: blob.type, seconds: Math.min(20, seconds), consent: true });
      V.clone = Object.assign({}, V.clone, { sample: true }); toast('Đã lưu mẫu giọng');
    } catch (e) { videoError(e); }
    render();
  }
  async function videoDeleteSample() {
    const x = session(); if (!x) return authExpired();
    try { await api('videoVoiceSample', { token: x.token, delete: true }); V.clone = Object.assign({}, V.clone, { sample: false }); toast('Đã xoá mẫu giọng'); } catch (e) { videoError(e); }
    render();
  }
  /** Cloned voice: the Mac speaks each scene's line in the user's voice, styled by the voice director; placed per scene. */
  async function videoClone() {
    const sb = V.storyboard; if (!sb) return;
    const vl = (V.crew.voice && V.crew.voice.lines) || [];
    const lines = sb.scenes.map((sc, i) => { const l = vl.find((x) => x.scene === i + 1) || {}; return { scene: i + 1, text: sc.narration || '', kana: l.kana || '', style: l.style || '', speed: l.speed || 1 }; }).filter((l) => l.text);
    if (!lines.length) { V.error = 'Chưa có lời đọc. Chờ trợ lý Giọng đọc hoặc tự nhập lời đọc ở từng cảnh.'; return render(); }
    V.cloneNote = '';
    const r = await vstep('videoVoiceClone', { lines, lang: sb.lang }, 'tts', true);
    if (!r) return;
    try {
      const AC = window.AudioContext || window.webkitAudioContext, ctx = new AC(), tl = L.videoTimeline(sb.scenes);
      const bufs = await Promise.all(r.clips.map(async (c) => { const bin = Uint8Array.from(atob(c.b64), (ch) => ch.charCodeAt(0)); return ctx.decodeAudioData(bin.buffer); }));
      const place = L.voicePlacement(tl, r.clips.map((c, k) => ({ scene: c.scene, ms: Math.round(bufs[k].duration * 1000) })));
      const sr = ctx.sampleRate, total = Math.max(tl.total, ...place.map((p) => p.end)), out = ctx.createBuffer(1, Math.ceil(total * sr), sr), data = out.getChannelData(0);
      place.forEach((p, k) => { const src = bufs[k].getChannelData(0), off = Math.round(p.at * sr); for (let j = 0; j < src.length && off + j < data.length; j++) data[off + j] += src[j]; });
      ctx.close();
      if (V.voice && V.voice.url) URL.revokeObjectURL(V.voice.url);
      V.voice = { buffer: out, url: URL.createObjectURL(new Blob([L.wavBytes(data, sr)], { type: 'audio/wav' })), label: 'Giọng nhân bản của bạn' };
      const over = place.filter((p) => p.over > 0.3);
      V.cloneNote = over.length ? `Lời đọc dài hơn cảnh: ${over.map((p) => `cảnh ${p.scene} (+${p.over}s)`).join(', ')}. Tăng số giây của cảnh đó hoặc rút gọn lời.` : '';
    } catch (e) { V.error = 'Không ghép được giọng nhân bản: ' + e.message; }
    render();
  }
  function videoKit() { return L.videoKitMarkdown(V.storyboard, V.crew, V.research, V.research && V.research.options[V.option]); }
  function videoScript() {
    const sb = V.storyboard, tl = L.videoTimeline(sb.scenes);
    const t = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
    return [sb.title, ''].concat(tl.items.map((it, i) => `[${t(it.start)}–${t(it.end)}] Cảnh ${i + 1}\n${it.scene.narration || it.scene.caption || it.scene.heading}`)).join('\n\n');
  }
  const engineBadge = (s) => (s && s.engine ? `<span class="pill ${s.engine === 'gemini' ? '' : 'brand'}">${s.engine === 'muse' ? 'Muse' : s.engine === 'mac' ? 'Máy Mac' : 'Gemini'}</span>` : '');
  function agentRow(ico, name, task, key, retry) {
    const s = V.st[key] || {}, st = VSTATUS[s.status] ? s.status : 'wait';
    const extra = st === 'queued' && s.ahead ? ` · ${s.ahead} việc đang chờ trước` : '';
    return `<li><span class="agent-ico" aria-hidden="true">${ico}</span><div class="grow"><b>${esc(name)}</b><small>${esc(task)}${esc(extra)}${s.note ? ` · ${esc(s.note)}` : ''}${st === 'error' && s.error ? ` · ${esc(s.error)}` : ''}</small></div>
      ${engineBadge(s)}<span class="pill ${VSTATUS[st][1]}">${VSTATUS[st][0]}</span>${st === 'error' && retry ? `<button class="btn small" data-act="${retry}">Thử lại</button>` : ''}</li>`;
  }
  let vStatusTimer = null;
  /** While the video page is open and Muse is not running, re-check every 10 s (picks up a Mac asking to connect). */
  function vWatchWorker() {
    if (vStatusTimer || UI.tab !== 'video' || (V.worker && V.worker.online && !V.worker.pending)) return;
    vStatusTimer = setTimeout(async () => { vStatusTimer = null; if (UI.tab === 'video' && session()) { await videoWorkerStatus(); vWatchWorker(); } }, 10000);
  }
  async function videoApprove() {
    const x = session(); if (!x) return authExpired();
    try { const r = await api('videoWorkerApprove', { token: x.token, code: V.worker.pending.code }); V.worker = r.worker; toast('Đã kết nối máy Mac. Worker sẽ bắt đầu nhận việc.'); } catch (e) { videoError(e); }
    render();
  }
  function museCard() {
    const w = V.worker, cmd = `node tools/muse-worker.mjs --connect ${new URL(CFG.apiUrl || '/api', location.href).href} --voice`;
    const state = !w ? 'Đang kiểm tra…' : w.online ? `🟢 Muse đang chạy${w.device ? ' trên ' + w.device : ''}: mọi bước sẽ do Muse làm` : w.paired ? `⚪ ${w.device || 'Máy Mac'} đã kết nối nhưng worker đang tắt: các bước sẽ do Gemini làm` : '⚪ Chưa kết nối Muse: các bước sẽ do Gemini làm';
    return `<details class="muse" ${(w && w.pending) || V.pair ? 'open' : ''}><summary>${state}</summary>
      ${w && w.pending ? `<div class="notice"><b>💻 ${esc(w.pending.device)}</b> muốn kết nối · mã <b>${esc(w.pending.code.slice(0, 3) + ' ' + w.pending.code.slice(3))}</b>
        <p class="small">Đúng mã đang hiện trên máy Mac thì bấm Đồng ý.</p><div class="actions"><button class="btn primary small" data-act="vapprove">Đồng ý kết nối</button></div></div>` : ''}
      <p class="muted small">Muse chạy trên máy Mac của chủ tài khoản (qua cầu nối muse-web-mcp). Máy tắt thì Gemini tự làm thay.</p>
      ${w && w.online ? '' : `<p class="small">${w && w.paired ? 'Bật lại worker' : 'Kết nối'}: trên máy Mac, trong thư mục support-sale-hani, chạy:</p><pre class="code">${esc(w && w.paired ? 'node tools/muse-worker.mjs --voice' : cmd)}</pre>
        <div class="actions"><button class="btn small" data-act="vcmdcopy">Sao chép lệnh</button><button class="btn small" data-act="vworker">Kiểm tra lại</button></div>
        ${w && w.paired ? '' : '<p class="muted small">Lệnh sẽ hiện một mã; trang này tự hiện nút "Đồng ý kết nối" trong vài giây.</p>'}`}
      <details><summary class="small">Cách khác: mã kết nối thủ công</summary>
        <div class="actions"><button class="btn small" data-act="vpair">${w && w.paired ? 'Tạo mã kết nối mới' : 'Tạo mã kết nối'}</button></div>
        ${w && w.paired && !V.pair ? '<p class="muted small">Tạo mã mới sẽ ngắt máy đã kết nối trước đó.</p>' : ''}
        ${V.pair ? `<pre class="code">node tools/muse-worker.mjs --pair ${esc(V.pair)}</pre><div class="actions"><button class="btn small" data-act="vpaircopy">Sao chép lệnh</button></div><p class="muted small">Mã này là khoá bí mật: đừng gửi cho người khác.</p>` : ''}
      </details>
    </details>`;
  }
  PAGES.video = function () {
    if (!V.worker && session()) setTimeout(videoWorkerStatus, 0);
    setTimeout(vWatchWorker, 0);
    const busy = vBusy(), b = V.brief, rs = vResearching(), R = V.research;
    const opt = (list, cur) => list.map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(cur) ? 'selected' : ''}>${esc(l)}</option>`).join('');
    let html = `
      <div class="page-head"><div><h1>Tạo video</h1><p>Nghiên cứu page & trend → chọn phương án → điều phối chia mảng → mỗi mảng một trợ lý → ghép & kiểm tra → giọng đọc, phân cảnh, âm thanh, đăng bài → file video</p></div></div>
      <section class="card video-form"><h2>1. Học theo page & trend</h2>${museCard()}
        <div class="fields">
          <label class="field full"><span>Page muốn làm theo</span><input id="vPage" maxlength="300" value="${esc(V.page)}" placeholder="Link hoặc tên page Facebook" ${rs ? 'disabled' : ''}></label>
          <label class="field full"><span>Reel tham khảo (không bắt buộc, mỗi dòng một link, tối đa 5)</span><textarea id="vRefs" rows="2" ${rs ? 'disabled' : ''}>${esc(V.refs)}</textarea></label>
          <label class="field full"><span>Mục tiêu video</span><textarea id="vGoal" rows="2" maxlength="800" placeholder="Ví dụ: mời gia đình có con nhỏ đặt lái thử, nói về chi phí sạc và trợ cấp" ${rs ? 'disabled' : ''}>${esc(V.goal)}</textarea></label>
          <label class="field"><span>Khổ</span><select id="vAspect" ${busy ? 'disabled' : ''}>${opt([['9:16', 'Dọc 9:16 (Reels, TikTok, LINE)'], ['16:9', 'Ngang 16:9 (YouTube, màn hình)'], ['1:1', 'Vuông 1:1']], V.aspect)}</select></label>
          <label class="field"><span>Độ dài</span><select id="vSeconds" ${busy ? 'disabled' : ''}>${opt([[15, '15 giây'], [30, '30 giây'], [45, '45 giây'], [60, '60 giây']], V.seconds)}</select></label>
          <label class="field"><span>Chữ trên video</span><select id="vLang" ${busy ? 'disabled' : ''}>${opt([['ja', '日本語 (khách Nhật)'], ['vi', 'Tiếng Việt'], ['en', 'English']], V.lang)}</select></label>
          <label class="field"><span>Ai làm</span><select id="vEngine" ${busy || rs ? 'disabled' : ''}>${opt([['auto', 'Tự động: Muse, máy tắt thì Gemini'], ['muse', 'Chỉ Muse (chờ máy Mac)'], ['gemini', 'Chỉ Gemini']], V.engine)}</select></label>
        </div>
        ${S.models.filter((m) => m.active).length ? `<div class="chips" role="group" aria-label="Mẫu xe dùng làm dữ liệu">${S.models.filter((m) => m.active).map((m) => `<button class="chip ${V.modelIds.includes(m.id) ? 'active' : ''}" data-act="vmodel:${m.id}" ${busy ? 'disabled' : ''}>${esc(m.name + (m.trim ? ' · ' + m.trim : ''))}</button>`).join('')}</div><p class="muted small">Chọn mẫu xe để trợ lý dùng giá & ghi chú bạn đã nhập. Không gửi dữ liệu khách hàng.</p>` : ''}
        <div class="actions" style="margin-top:10px"><button class="btn primary" data-act="vresearch" ${rs || busy ? 'disabled' : ''}>🔎 Tìm trend & đề xuất phương án</button></div>
        ${V.st.research ? `<ul class="list agents">${agentRow('🔎', 'Nghiên cứu page & trend', 'Phong cách page, trend Reels đang lên, 3 phương án', 'research', 'vresearch')}</ul>` : ''}
        <p class="muted small">Trợ lý xem những gì nó mở hoặc tìm được; Facebook không cho quét toàn bộ Reels, nên đây là phân tích xu hướng, không phải thống kê đầy đủ. Chỉ học phong cách, không sao chép nội dung.</p>
      </section>`;
    if (R) {
      const p = R.page;
      html += `<section class="card"><h2>Kết quả nghiên cứu</h2>
        ${p.summary ? `<p><b>${esc(p.name || V.page)}</b>${p.accessed ? '' : ' <span class="pill amber">không mở được page, dựa trên thông tin công khai</span>'}<br>${esc(p.summary)}</p>` : ''}
        ${[['Định dạng', p.formats], ['Kiểu mở đầu', p.hooks]].filter(([, v]) => v.length).map(([k, v]) => `<p class="small"><b>${k}:</b> ${esc(v.join(' · '))}</p>`).join('')}
        ${p.pacing || p.tone ? `<p class="small"><b>Nhịp & giọng:</b> ${esc([p.pacing, p.tone, p.cta].filter(Boolean).join(' · '))}</p>` : ''}
        ${R.trends.length ? `<details><summary>Trend đang lên (${R.trends.length})</summary><ul class="bullets">${R.trends.map((t) => `<li><b>${esc(t.name)}</b> ${'★'.repeat(t.fit)}<br><span class="small">${esc(t.what)}${t.why ? ' · ' + esc(t.why) : ''}${t.example ? ' · ví dụ: ' + esc(t.example) : ''}</span></li>`).join('')}</ul></details>` : ''}
        <div class="options">${R.options.map((o, i) => `<div class="option ${V.option === i ? 'active' : ''}"><b>${esc(o.title)}</b><span class="pill">${esc(o.effort)} · ${o.seconds}s</span>
          <p class="small">${esc(o.concept)}</p>${o.hook ? `<p class="small"><b>Mở đầu:</b> ${esc(o.hook)}</p>` : ''}
          ${o.beats.length ? `<ol class="small">${o.beats.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}${o.why ? `<p class="muted small">${esc(o.why)}</p>` : ''}
          <button class="btn ${V.option === i ? '' : 'primary'} small" data-act="vchoose:${i}" ${busy ? 'disabled' : ''}>${V.option === i ? 'Làm lại theo phương án này' : '🎬 Làm video theo phương án này'}</button></div>`).join('')}</div>
        ${R.cautions.length ? `<ul class="bullets warn">${R.cautions.map((c) => `<li>${esc(c)}</li>`).join('')}</ul>` : ''}
        ${R.sources.length ? `<details><summary>Nguồn (${R.sources.length})</summary><ul class="bullets">${R.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title || s.url)}</a></li>`).join('')}</ul></details>` : ''}
      </section>`;
    }
    html += `<section class="card"><h2>2. Làm video</h2>
      <label class="field full"><span>${R ? 'Yêu cầu (đã điền từ phương án; sửa thêm nếu muốn)' : 'Hoặc tự mô tả video'}</span><textarea id="vRequest" rows="3" maxlength="1500" placeholder="Ví dụ: Video 30 giây cho gia đình có con nhỏ: lợi ích xe điện, chi phí sạc so với xăng, trợ cấp ở 東京都, mời đặt lái thử" ${busy ? 'disabled' : ''}>${esc(V.request)}</textarea></label>
      <div class="actions" style="margin-top:10px"><button class="btn primary" data-act="vstart" ${busy ? 'disabled' : ''}>${V.phase === 'idle' ? '🎬 Tạo video' : '🎬 Tạo lại từ đầu'}</button>
        <label class="field inline"><span>Màu</span><select id="vPalette">${opt(Object.entries(SSHVideo.PALETTES).map(([k, p]) => [k, p.label]), V.palette)}</select></label></div>
      ${V.error ? `<div class="notice red">${esc(V.error)}</div>` : ''}</section>`;
    if (V.phase !== 'idle' || V.storyboard) {
      html += `<section class="card"><h2>Đội sản xuất${b ? ': ' + esc(b.title) : ''}</h2>${b ? `<p class="sub">${esc(b.goal)} · ${esc(b.audience)} · ${esc(b.tone)}</p>` : ''}
        <ul class="list agents">
          ${agentRow('🧭', 'Điều phối · lập kế hoạch', 'Hiểu yêu cầu, chia thành các mảng nhỏ', 'plan')}
          ${b ? b.segments.map((s, i) => agentRow('🧩', `Mảng ${i + 1} · ${s.role}`, `${s.task} (${s.seconds}s)`, 'seg' + i, `vseg:${i}`)).join('') : ''}
          ${agentRow('🧭', 'Điều phối · ghép & kiểm tra', 'Nối mạch, bỏ trùng, chỉnh thời lượng, kiểm tra quy tắc', 'final', V.segs.length && V.segs.every((s) => s.status === 'done') ? 'vfinal' : '')}
          ${CREW.map(([k, ico, name, task]) => agentRow(ico, name, task, 'crew:' + k, V.storyboard ? `vcrew:${k}` : '')).join('')}
          ${V.st.tts ? agentRow('🧬', 'Giọng nhân bản', 'Đọc lời từng cảnh bằng giọng của bạn, nhấn nhá theo trợ lý Giọng đọc (máy Mac, vài phút)', 'tts', 'vclone') : ''}
          <li><span class="agent-ico" aria-hidden="true">🎬</span><div class="grow"><b>Dựng video</b><small>Vẽ từng cảnh, ghép giọng & nhạc, ghi thành file trên máy của bạn</small></div><span class="pill ${V.result ? 'done' : V.phase === 'rendering' ? 'amber' : ''}">${V.result ? 'Xong' : V.phase === 'rendering' ? 'Đang dựng…' : 'Chờ'}</span></li>
        </ul></section>`;
    }
    const sb = V.storyboard;
    if (sb) {
      const tl = L.videoTimeline(sb.scenes), voicing = V.phase === 'voicing', rendering = V.phase === 'rendering';
      const C = V.crew;
      html += `<div class="grid two video-grid">
        <section class="card"><h2>Xem trước</h2><p class="sub">${sb.scenes.length} cảnh · ${Math.round(tl.total)} giây · ${esc(sb.aspect)}</p>
          <div id="videoStage" class="video-stage ar-${sb.aspect.replace(':', 'x')}"></div>
          ${voicing ? `<div id="prompter" class="prompter" aria-live="polite">${esc(V.prompter)}</div>` : ''}
          <div class="video-progress"><i id="videoProg" style="width:${Math.round(V.progress * 100)}%"></i></div>
          <div class="actions"><button class="btn" data-act="vplay" ${rendering || voicing ? 'disabled' : ''}>▶ Xem trước</button>
            <button class="btn primary" data-act="vrecord" ${rendering || voicing ? 'disabled' : ''}>${rendering ? 'Đang dựng… giữ tab này mở' : '⬇ Dựng & tải video'}</button></div>
          ${V.result ? `<video class="video-result" src="${V.result.url}" controls playsinline></video>
            <div class="actions"><a class="btn primary" href="${V.result.url}" download="${esc((sb.title || 'video').replace(/[\\/:*?"<>|]+/g, ' ').slice(0, 60))}.${V.result.ext}">Tải file .${V.result.ext} (${(V.result.size / 1048576).toFixed(1)} MB${V.result.audio ? ', có tiếng' : ''})</a></div>
            ${V.result.ext === 'webm' ? '<p class="muted small">Trình duyệt này chỉ xuất WebM. Chrome / Edge mới hoặc Safari xuất MP4 (dễ đăng LINE, Instagram hơn).</p>' : ''}` : ''}
          <h3>Âm thanh</h3>
          <div class="audio-rows">
            <div><b>Giọng đọc:</b> ${V.voice ? `${esc(V.voice.label)} ${V.voice.url ? `<audio src="${V.voice.url}" controls></audio>` : ''} <button class="btn small" data-act="vvoiceclear">Bỏ</button>` : '<span class="muted">chưa có</span>'}
              <div class="actions"><button class="btn small" data-act="vvoice" ${rendering || voicing ? 'disabled' : ''}>🎙 Thu giọng theo video</button><label class="btn small">⬆ Tải file giọng<input type="file" accept="audio/*" data-vaudio="voice" hidden></label></div>
              <p class="muted small">Thu giọng: video chạy im lặng, lời đọc từng cảnh hiện to bên dưới để bạn đọc theo.</p></div>
            <div class="clone"><b>🧬 Giọng nhân bản:</b> thu một câu ngắn bằng giọng thật, máy Mac đọc phần còn lại bằng giọng của bạn, nhấn nhá theo trend.
              ${V.clone.sample ? `<p class="small">✓ Đã có mẫu giọng của bạn. <button class="btn small" data-act="vsampledel">Xoá mẫu</button></p>`
                : `<label class="check small"><input type="checkbox" id="vConsent" ${V.consent ? 'checked' : ''}> Đây là giọng của tôi và tôi đồng ý dùng nó để tạo lời đọc cho video của mình.</label>
                  <p class="small">Đọc tự nhiên câu sau (8–15 giây):</p><p class="sample-text">${esc(SAMPLE_TEXT[sb.lang] || SAMPLE_TEXT.ja)}</p>
                  <div class="actions">${V.sampling ? '<button class="btn small primary" data-act="vsamplestop">⏹ Dừng & lưu mẫu</button> <span class="pill amber">Đang thu…</span>' : '<button class="btn small" data-act="vsample">🎙 Thu mẫu giọng</button>'}</div>`}
              <div class="actions"><button class="btn small primary" data-act="vclone" ${!V.clone.sample || !V.clone.ready || sb.lang === 'vi' || ['queued', 'run'].includes((V.st.tts || {}).status) ? 'disabled' : ''}>🧬 Đọc bằng giọng của tôi</button></div>
              <p class="muted small">${sb.lang === 'vi' ? 'Giọng nhân bản chưa hỗ trợ tiếng Việt: hãy thu giọng thật.' : V.clone.ready ? 'Máy Mac đang sẵn sàng. Mất khoảng 15 giây xử lý cho mỗi giây giọng nói.' : 'Cần máy Mac chạy worker với --voice. Trong lúc chờ, bạn vẫn thu giọng thật được.'}
                Mẫu giọng lưu trên máy chủ riêng của bạn đến khi bạn xoá.</p>
              ${V.cloneNote ? `<p class="small warn-text">${esc(V.cloneNote)}</p>` : ''}</div>
            <div><b>Nhạc nền:</b> ${V.music ? `${esc(V.music.label)} <button class="btn small" data-act="vmusicclear">Bỏ</button>` : '<span class="muted">chưa có</span>'}
              <div class="actions"><label class="btn small">⬆ Chọn file nhạc<input type="file" accept="audio/*" data-vaudio="music" hidden></label>
                <label class="field inline"><span>Âm lượng nhạc</span><select id="vMusicVol">${opt([[0.1, 'Nhỏ'], [0.18, 'Vừa'], [0.3, 'To']], V.musicVol)}</select></label></div>
              <p class="muted small">Chỉ dùng nhạc bạn có quyền dùng. Nhạc trend nên thêm trong app Facebook / Instagram khi đăng (thư viện có bản quyền).</p></div>
          </div>
          <div class="actions"><button class="btn small" data-act="vkit">⬇ Bộ sản xuất (.md)</button><button class="btn small" data-act="vscript">Kịch bản lồng tiếng (.txt)</button>${C.post || sb.post ? '<button class="btn small" data-act="vpost">Sao chép bài đăng</button>' : ''}</div>
          <p class="muted small">Ảnh, clip, giọng và nhạc bạn thêm chỉ nằm trên máy, không gửi lên máy chủ.</p>
        </section>
        <section class="card"><h2>Bộ sản xuất</h2>
          ${C.voice ? `<details open><summary>🎙 Giọng đọc</summary>${C.voice.direction ? `<p class="small">${esc(C.voice.direction)}</p>` : ''}<ol class="small">${C.voice.lines.map((l) => `<li value="${l.scene}">${esc(l.text)}${l.vi ? `<br><span class="muted">${esc(l.vi)}</span>` : ''}${l.tip ? `<br><i>${esc(l.tip)}</i>` : ''}</li>`).join('')}</ol></details>` : ''}
          ${C.shots ? `<details><summary>🎥 Phân cảnh quay</summary>${C.shots.gear ? `<p class="small">${esc(C.shots.gear)}</p>` : ''}<ol class="small">${C.shots.shots.map((s) => `<li value="${s.scene}">${esc([s.shot, s.angle, s.move, s.place, s.props].filter(Boolean).join(' · '))}${s.tip ? `<br><i>${esc(s.tip)}</i>` : ''}</li>`).join('')}</ol>${C.shots.broll.length ? `<p class="small"><b>Cảnh phụ nên quay:</b> ${esc(C.shots.broll.join(' · '))}</p>` : ''}<p class="muted small">Quay xong, thả clip vào đúng cảnh ở mục "Các cảnh".</p></details>` : ''}
          ${C.sound ? `<details><summary>🎵 Âm thanh</summary><p class="small">${esc([C.sound.music.mood, C.sound.music.bpm ? C.sound.music.bpm + ' BPM' : ''].filter(Boolean).join(' · '))}${C.sound.music.search.length ? `<br><b>Tìm nhạc:</b> ${esc(C.sound.music.search.join(', '))}` : ''}${C.sound.music.why ? `<br>${esc(C.sound.music.why)}` : ''}</p>${C.sound.cues.length ? `<ul class="small">${C.sound.cues.map((c) => `<li>Cảnh ${c.scene}: ${esc(c.sfx)}</li>`).join('')}</ul>` : ''}${C.sound.mix ? `<p class="small">${esc(C.sound.mix)}</p>` : ''}</details>` : ''}
          ${C.post ? `<details><summary>📣 Đăng bài</summary><p class="pre small">${esc(C.post.caption)}</p><p class="small">${esc(C.post.hashtags.join(' '))}</p>${C.post.pinned ? `<p class="small"><b>Bình luận ghim:</b> ${esc(C.post.pinned)}</p>` : ''}${C.post.time ? `<p class="small"><b>Giờ đăng:</b> ${esc(C.post.time)}</p>` : ''}${C.post.cover.title ? `<p class="small"><b>Ảnh bìa:</b> ${esc(C.post.cover.title)}${C.post.cover.hint ? ' · ' + esc(C.post.cover.hint) : ''}</p>` : ''}</details>` : ''}
          <h2 style="margin-top:14px">Kiểm tra trước khi đăng</h2>
          ${sb.warnings.length ? `<ul class="bullets warn">${sb.warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : '<p class="muted">Không có cảnh báo.</p>'}
          ${sb.checks.length ? `<details><summary>Điều phối đã kiểm tra (${sb.checks.length})</summary><ul class="bullets">${sb.checks.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
          ${sb.sources.length ? `<details><summary>Nguồn các mảng đã dùng (${sb.sources.length})</summary><ul class="bullets">${sb.sources.map((s) => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener noreferrer">${esc(s.title || s.url)}</a></li>`).join('')}</ul></details>` : ''}
        </section></div>
        <section class="card"><h2>Các cảnh</h2><p class="sub">Sửa chữ, thời lượng, hoặc thả ảnh / clip bạn quay vào cảnh (cảnh tự chuyển sang kiểu “Ảnh / clip”). Sửa xong bấm Xem trước.</p>
          <div class="scenes">${tl.items.map((it, i) => { const sc = it.scene, shot = C.shots && C.shots.shots.find((x) => x.scene === i + 1), m = V.images[i]; return `<div class="scene" data-scene="${i}">
            <div class="scene-head"><b>Cảnh ${i + 1}</b><span class="muted small">${it.start.toFixed(1)}–${it.end.toFixed(1)}s</span>
              <select data-vf="type" aria-label="Kiểu cảnh">${opt([['title', 'Tiêu đề'], ['bullets', 'Gạch đầu dòng'], ['number', 'Con số'], ['compare', 'So sánh'], ['image', 'Ảnh / clip'], ['cta', 'Kêu gọi']], sc.type)}</select>
              <input data-vf="seconds" type="number" min="2" max="8" step="0.5" value="${sc.seconds}" aria-label="Số giây"></div>
            <input data-vf="heading" value="${esc(sc.heading)}" placeholder="Tiêu đề" aria-label="Tiêu đề">
            ${sc.type === 'number' ? `<div class="two-inputs"><input data-vf="value" value="${esc(sc.value)}" placeholder="Con số" aria-label="Con số"><input data-vf="label" value="${esc(sc.label)}" placeholder="Chú thích" aria-label="Chú thích con số"></div>` : ''}
            ${sc.type === 'compare' ? `<div class="two-inputs"><input data-vf="left.label" value="${esc(sc.left.label)}" aria-label="Bên trái: nhãn"><input data-vf="left.value" value="${esc(sc.left.value)}" aria-label="Bên trái: giá trị"><input data-vf="right.label" value="${esc(sc.right.label)}" aria-label="Bên phải: nhãn"><input data-vf="right.value" value="${esc(sc.right.value)}" aria-label="Bên phải: giá trị"></div>` : ''}
            <textarea data-vf="lines" rows="2" placeholder="Mỗi dòng một ý" aria-label="Các dòng">${esc(sc.lines.join('\n'))}</textarea>
            <input data-vf="caption" value="${esc(sc.caption)}" placeholder="Phụ đề" aria-label="Phụ đề">
            <textarea data-vf="narration" rows="2" placeholder="Lời đọc" aria-label="Lời đọc">${esc(sc.narration)}</textarea>
            ${shot ? `<p class="muted small">🎥 ${esc(shot.shot)}${shot.angle ? ' · ' + esc(shot.angle) : ''}</p>` : ''}
            <label class="scene-photo">${m ? (m.pause ? '✓ Đã có clip · đổi' : '✓ Đã có ảnh · đổi') : '📷 Thêm ảnh / clip'}${sc.imageHint ? ` <small>(gợi ý: ${esc(sc.imageHint)})</small>` : ''}<input type="file" accept="image/*,video/*" data-vphoto="${i}" hidden></label>
          </div>`; }).join('')}</div></section>`;
    }
    return html;
  };

  PAGES.settings = function () {
    const m = meta();
    return `
      <div class="page-head"><div><h1>Cài đặt & sao lưu</h1><p>Dữ liệu lưu riêng tư trên Google Drive của tài khoản chủ, tự sao lưu mỗi ngày</p></div>
        <div class="actions"><button class="btn" data-act="logout">Đăng xuất</button></div></div>
      <div class="grid two">
        <section class="card"><h2>Thông tin của bạn</h2><p class="sub">Tên dùng để ký trong tin nhắn gửi khách ({toi})</p>
          <div class="fields">
            <label class="field"><span>Tên ký trong tin nhắn</span><input id="setName" maxlength="60" placeholder="Ví dụ: 担当 Sample" value="${esc(S.settings.displayName)}"></label>
            <label class="field"><span>Tiền tệ</span><select id="setCurrency">${L.CURRENCIES.map((c) => `<option ${c === S.settings.currency ? 'selected' : ''}>${c}</option>`).join('')}</select></label>
            <label class="field"><span>Hẹn liên hệ lại sau (ngày)</span><input id="setFollow" type="number" min="1" max="60" value="${S.settings.followUpDays}"></label>
            <label class="field"><span>Tiền tố mã cơ hội</span><input id="setPrefix" maxlength="6" value="${esc(S.settings.codePrefix)}"></label>
          </div>
          <div class="actions" style="margin-top:12px"><button class="btn primary" data-act="save-settings">Lưu cài đặt</button></div>
          <p class="muted small">Mục tiêu số xe giao mỗi tháng, chức danh, quy trình… đặt trong 🗂 Hồ sơ ở trang Trợ lý AI.</p>
        </section>
        <section class="card"><h2>Giao diện</h2><p class="sub">Màu của ứng dụng trên máy này</p>
          <div class="themes">${THEMES.map(([id, name, note]) => `<button class="theme-pick ${(document.documentElement.dataset.theme || 'rose') === id ? 'on' : ''}" data-act="theme:${id}" aria-pressed="${(document.documentElement.dataset.theme || 'rose') === id}">
            <span class="swatch sw-${id}"><i></i><i></i><i></i></span><b>${name}</b><small>${note}</small></button>`).join('')}</div>
        </section>
        <section class="card"><h2>Sao lưu & chuyển máy</h2><p class="sub">Lần tải file sao lưu gần nhất: ${m.lastBackup ? fmtDate(m.lastBackup) : 'chưa có'}</p>
          <div class="actions"><button class="btn primary" data-act="backup">Tải file sao lưu (.json)</button><button class="btn" data-act="import">Nhập từ file sao lưu</button><button class="btn" data-act="csv">Xuất pipeline (CSV/Excel)</button></div>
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

  function modelModal(id) {
    const p = id ? model(id) : L.cleanModel({ active: true, checkedAt: today() });
    openModal(id ? 'Sửa mẫu xe' : 'Thêm mẫu xe', `<div class="fields">
      ${field('Mẫu xe', input('name', p.name, 'required maxlength="120" list="modelNames"') + `<datalist id="modelNames">${[...new Set(S.models.map((x) => x.name))].map((n) => `<option value="${esc(n)}">`).join('')}</datalist>`)}
      ${field('Cấu hình / phiên bản', input('trim', p.trim, 'maxlength="120"'))}
      ${field('Giá tham khảo', input('price', p.price || '', 'type="number" min="0" inputmode="numeric"'))}${field('Ngày kiểm tra giá', input('checkedAt', p.checkedAt, 'type="date"'))}
      ${field('Nguồn chính thức (link hoặc tên tài liệu)', input('source', p.source, 'maxlength="300"'), true)}
      ${field('Trạng thái', `<select name="active"><option value="1">Đang bán</option><option value="0" ${p.active ? '' : 'selected'}>Ngừng bán</option></select>`)}
      ${field('Ghi chú (điểm nổi bật, thời gian giao dự kiến…)', `<textarea name="note" maxlength="1000">${esc(p.note)}</textarea>`, true)}</div>`,
    saveBtns(id && `del-model:${id}`), () => {
      const x = L.cleanModel({ id: id || L.nextId(S, 'm'), name: val('name'), trim: val('trim'), price: val('price'), checkedAt: val('checkedAt'), source: val('source'), note: val('note'), active: val('active') === '1' });
      if (!x.name) return 'Cần tên mẫu xe';
      const s = L.clone(S); const i = s.models.findIndex((y) => y.id === x.id);
      if (i >= 0) s.models[i] = x; else s.models.push(x);
      s.seq = S.seq; persist(s, 'Đã lưu mẫu xe');
    });
  }

  function customerModal(id) {
    const c = id ? customer(id) : L.cleanCustomer({ channel: 'Showroom (walk-in)', nextFollowUp: L.addDays(today(), S.settings.followUpDays) });
    const deals = id ? S.deals.filter((x) => x.customerId === id).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')) : [];
    openModal(id ? c.name : 'Thêm khách hàng', `<div class="fields">
      ${field('Tên khách', input('name', c.name, 'required maxlength="120"'), true)}
      ${field('Nguồn khách', `<select name="channel">${L.CHANNELS.map((x) => `<option ${x === c.channel ? 'selected' : ''}>${esc(x)}</option>`).join('')}</select>`)}${field('Email / LINE', input('handle', c.handle, 'maxlength="120"'))}
      ${field('Điện thoại', input('phone', c.phone, 'type="tel" maxlength="40"'))}${field('Nhãn (gia đình, có xe cũ, doanh nghiệp…)', input('tags', c.tags, 'maxlength="200"'))}
      ${field('Khu vực (tỉnh / thành phố, để tra trợ cấp)', input('area', c.area, 'maxlength="80" placeholder="Ví dụ: 東京都世田谷区"'))}${field('Hẹn liên hệ lại', input('nextFollowUp', c.nextFollowUp, 'type="date"'))}
      ${field('Ghi chú (nhu cầu, quãng đường, sạc tại nhà, ngân sách…)', `<textarea name="note" maxlength="2000">${esc(c.note)}</textarea>`, true)}</div>
      <p class="muted small">Điện thoại, Email/LINE và ghi chú chỉ lưu ở đây, không gửi cho trợ lý AI. Khu vực (chỉ tỉnh / thành phố, không ghi số nhà) được gửi để trợ lý tra trợ cấp.</p>
      ${deals.length ? `<ul class="list">${deals.slice(0, 8).map((x) => `<li><div class="grow"><b>${esc(dealModel(x) || x.code)}</b><small>${esc(x.code)}${x.deliveryDate ? ' · giao ' + fmtDate(x.deliveryDate) : x.testDriveDate ? ' · lái thử ' + fmtDate(x.testDriveDate) : ''}</small></div>${stagePill(x.stage)}<button type="button" class="btn small" data-act="deal:${x.id}">Mở</button></li>`).join('')}</ul>` : ''}`,
    `${id ? `<button type="button" class="btn danger left" data-act="del-customer:${id}">Xoá</button><button type="button" class="btn" data-act="msg-customer:${id}">Nhắn tin</button><button type="button" class="btn" data-act="new-deal:${id}">+ Cơ hội</button>` : ''}<button type="button" class="btn" data-act="close">Huỷ</button><button class="btn primary" value="save">Lưu</button>`,
    () => {
      const x = L.cleanCustomer({ id: id || L.nextId(S, 'c'), name: val('name'), channel: val('channel'), handle: val('handle'), phone: val('phone'), tags: val('tags'), area: val('area'), nextFollowUp: val('nextFollowUp'), note: val('note'), createdAt: id ? c.createdAt : today() });
      if (!x.name) return 'Cần tên khách';
      const s = L.clone(S); const i = s.customers.findIndex((y) => y.id === x.id);
      if (i >= 0) s.customers[i] = x; else s.customers.push(x);
      s.seq = S.seq; persist(s, 'Đã lưu khách hàng');
    });
  }

  function dealModal(id, preset) {
    const x = id ? S.deals.find((y) => y.id === id) : L.cleanDeal(Object.assign({ stage: 'lead', createdAt: today() }, preset));
    const models = S.models.filter((p) => p.active || p.id === x.modelId);
    openModal(id ? (customer(x.customerId) ? customer(x.customerId).name : 'Cơ hội') + ' · ' + x.code : 'Cơ hội bán mới', `
      ${id ? `<div class="status-flow" role="group" aria-label="Giai đoạn">${L.STAGES.map((st) => `<button type="button" class="chip ${x.stage === st ? 'active' : ''}" data-act="stage:${id}:${st}">${esc(L.STAGE_LABEL[st])}</button>`).join('')}</div>` : ''}
      <div class="fields">
        ${field('Khách hàng', `<select name="customerId" required><option value="">Chọn khách…</option>${S.customers.map((c) => `<option value="${esc(c.id)}" ${c.id === x.customerId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`)}
        ${id ? '' : field('Giai đoạn', `<select name="stage">${L.STAGES.map((st) => `<option value="${st}" ${st === x.stage ? 'selected' : ''}>${esc(L.STAGE_LABEL[st])}</option>`).join('')}</select>`)}
        ${field('Mẫu xe', `<select name="modelId" id="dealModel"><option value="">${models.length ? 'Chọn mẫu…' : 'Chưa có mẫu xe (thêm ở trang Mẫu xe)'}</option>${models.map((p) => `<option value="${esc(p.id)}" ${p.id === x.modelId ? 'selected' : ''}>${esc(p.name + (p.trim ? ' · ' + p.trim : ''))}</option>`).join('')}</select>`)}
        ${field('Màu / tuỳ chọn thêm', input('config', x.config, 'maxlength="300"'))}
        ${field('Giá (tham khảo)', input('price', x.price || '', 'type="number" min="0" inputmode="numeric" id="dealPrice"'))}${field('Thanh toán', `<select name="payment">${L.PAYMENTS.map((p) => `<option ${p === x.payment ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>`)}
        ${field('Ngày lái thử', input('testDriveDate', x.testDriveDate, 'type="date"'))}${field('Ngày đặt xe', input('orderDate', x.orderDate, 'type="date"'))}
        ${field('Ngày giao (dự kiến / thực tế)', input('deliveryDate', x.deliveryDate, 'type="date"'))}${field('Trợ cấp ước tính (tổng các cấp)', input('subsidy', x.subsidy || '', 'type="number" min="0" inputmode="numeric"'))}
        ${field('Xe cũ muốn đổi (nếu có)', input('tradeIn', x.tradeIn, 'maxlength="200"'), true)}
        ${x.stage === 'lost' ? field('Lý do không mua', input('lostReason', x.lostReason, 'maxlength="300"'), true) : ''}
        ${field('Ghi chú (không gửi cho trợ lý AI)', `<textarea name="note" maxlength="2000">${esc(x.note)}</textarea>`, true)}</div>
      <p class="muted small">Giá và trợ cấp chỉ là ước tính; kiểm tra lại trên hệ thống / trang chính thức trước khi báo khách.</p>`,
    `${id ? `<button type="button" class="btn danger left" data-act="del-deal:${id}">Xoá</button><button type="button" class="btn" data-act="msg-deal:${id}">Tin nhắn</button><button type="button" class="btn" data-act="ask-deal:${id}">Hỏi trợ lý</button>` : ''}<button type="button" class="btn" data-act="close">Huỷ</button><button class="btn primary" value="save">Lưu</button>`,
    () => {
      const m = model(val('modelId'));
      const y = L.cleanDeal(Object.assign({}, x, {
        id: id || L.nextId(S, 'd'), code: id ? x.code : L.nextDealCode(S), customerId: val('customerId'), stage: id ? x.stage : val('stage'),
        modelId: val('modelId'), modelName: m ? m.name : (val('modelId') ? x.modelName : ''), config: val('config') || (m && !id ? m.trim : val('config')),
        price: val('price'), payment: val('payment'), testDriveDate: val('testDriveDate'), orderDate: val('orderDate'), deliveryDate: val('deliveryDate'),
        subsidy: val('subsidy'), tradeIn: val('tradeIn'), lostReason: x.stage === 'lost' ? val('lostReason') : x.lostReason, note: val('note'), updatedAt: today(),
      }));
      if (!y.customerId) return 'Chọn khách hàng';
      const s = L.clone(S); const i = s.deals.findIndex((z) => z.id === y.id);
      if (i >= 0) s.deals[i] = y; else s.deals.push(y);
      s.seq = S.seq; persist(s, id ? 'Đã lưu cơ hội' : 'Đã tạo cơ hội ' + y.code);
    });
  }

  function messageModal({ customerId, dealId }) {
    const d = dealId && S.deals.find((x) => x.id === dealId);
    const c = customer(customerId || (d && d.customerId));
    const deal = d || (c && S.deals.filter((x) => x.customerId === c.id).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))[0]);
    const ctx = L.templateContext(S, { customer: c, deal });
    const pick = !deal ? 't-thanks' : { lead: 't-thanks', testdrive: deal.testDriveDate >= today() ? 't-testdrive' : 't-after', consult: 't-quote', ordered: 't-delivery', delivered: 't-care', lost: 't-thanks' }[deal.stage];
    const tpl = S.templates.find((t) => t.id === pick) || S.templates[0];
    openModal('Tin nhắn cho ' + (c ? c.name : 'khách'), `
      ${field('Mẫu', `<select id="msgTpl">${S.templates.map((t) => `<option value="${esc(t.id)}" ${tpl && t.id === tpl.id ? 'selected' : ''}>${esc(t.title)}</option>`).join('')}</select>`)}
      <label class="field"><span>Nội dung (sửa được trước khi chép)</span><textarea id="msgText" rows="10">${esc(tpl ? L.fillTemplate(tpl.body, ctx) : '')}</textarea></label>
      <p class="muted small" id="msgHole" ${tpl && /\{\w+\}/.test(L.fillTemplate(tpl.body, ctx)) ? '' : 'hidden'}>Còn ô {…} chưa có dữ liệu (ví dụ ngày giao chưa ghi): sửa tay trước khi gửi.</p>
      ${c ? `<small class="muted">${esc(c.channel)}${c.handle ? ' · ' + esc(c.handle) : ''}${c.phone ? ' · ' + esc(c.phone) : ''}</small>` : ''}`,
    `<button type="button" class="btn" data-act="close">Đóng</button><button type="button" class="btn primary" data-act="copy-msg">Sao chép</button>`, null);
    form.dataset.ctx = JSON.stringify(ctx);
  }

  function templateModal(id) {
    const t = id ? S.templates.find((x) => x.id === id) : { title: '', body: '' };
    openModal(id ? 'Sửa mẫu tin nhắn' : 'Mẫu tin nhắn mới', `
      ${field('Tên mẫu', input('title', t.title, 'required maxlength="80"'))}
      ${field('Nội dung', `<textarea name="body" rows="9" maxlength="3000">${esc(t.body)}</textarea>`)}
      <small class="muted">Từ khoá: {ten} tên khách · {toi} tên bạn · {mau_xe} mẫu xe · {ngay_lai_thu} · {ngay_giao} · {gia} giá · {ma} mã cơ hội</small>`,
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
    vstart: () => videoStart(),
    vseg: (i) => videoRunSeg(Number(i)).then(() => { if (V.segs.every((x) => x.status === 'done')) return videoFinal(); }),
    vfinal: () => videoFinal(),
    vmodel: (id) => { V.modelIds = V.modelIds.includes(id) ? V.modelIds.filter((x) => x !== id) : V.modelIds.concat(id); render(); },
    vplay: () => videoPlay(false),
    vrecord: () => videoPlay(true),
    vscript: () => download(`kich-ban-${today()}.txt`, videoScript(), 'text/plain;charset=utf-8'),
    vpost: () => copy(V.crew.post ? [V.crew.post.caption, V.crew.post.hashtags.join(' ')].filter(Boolean).join('\n\n') : V.storyboard.post),
    vkit: () => download(`bo-san-xuat-${today()}.md`, videoKit(), 'text/markdown;charset=utf-8'),
    vresearch: () => videoResearch(),
    vchoose: (i) => videoChoose(Number(i)),
    vcrew: (k) => videoCrew(k),
    vpair: () => videoPair(),
    vpaircopy: () => copy(`node tools/muse-worker.mjs --pair ${V.pair}`),
    vcmdcopy: () => copy(V.worker && V.worker.paired ? 'node tools/muse-worker.mjs --voice' : `node tools/muse-worker.mjs --connect ${new URL(CFG.apiUrl || '/api', location.href).href} --voice`),
    vapprove: () => videoApprove(),
    vworker: () => { V.worker = null; render(); return videoWorkerStatus(); },
    vvoice: () => videoRecordVoice(),
    vvoiceclear: () => { if (V.voice && V.voice.url) URL.revokeObjectURL(V.voice.url); V.voice = null; render(); },
    vmusicclear: () => { V.music = null; render(); },
    vsample: () => videoRecordSample(),
    vsamplestop: () => { if (V.sampling && V.sampling.rec.state !== 'inactive') V.sampling.rec.stop(); },
    vsampledel: () => videoDeleteSample(),
    vclone: () => videoClone(),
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
    'ask-deal': (id) => {
      const x = S.deals.find((y) => y.id === id); if (!x) return;
      const c = customer(x.customerId);
      const q = `Khách ${c ? c.name : x.code}${c && c.area ? ' ở ' + c.area : ' (chưa ghi khu vực)'}, ${L.STAGE_LABEL[x.stage]}, mẫu ${dealModel(x) || 'chưa chọn'}${x.price ? ', giá ' + money(x.price) : ''}, thanh toán ${x.payment}. Tra trợ cấp (trung ương, tỉnh, thành phố: số tiền, điều kiện, hạn nộp), tính giá thực trả, và chỉ mình cách nói với khách để chốt bước tiếp theo. `;
      modal.close(); UI.tab = 'chat'; UI.chatDraft = q; render();
      const box = $('#chatInput'); if (box) { box.focus(); box.setSelectionRange(q.length, q.length); }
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
    'brief-ask': () => sendChat('Lên kế hoạch hôm nay cho mình: việc đến hạn trong bộ nhớ, lịch lái thử, khách cần gọi lại, xe sắp giao, cơ hội đứng yên và tiến độ mục tiêu tháng. Sắp xếp theo thứ tự ưu tiên, kèm tin nhắn mẫu (tiếng Nhật, có dịch) nếu cần.'),
    'chat-like': async (i) => { const m = UI.chat[Number(i)]; if (m && await memApi('styleSave', { text: m.text }, 'Đã lưu làm mẫu giọng văn')) { m.liked = true; render(); } },
    'chat-style': (i) => styleModal(i),
    'chat-mode': (m) => { if (!MODE_LABEL[m]) return; UI.chatMode = m; try { localStorage.setItem(CHAT_MODE, m); } catch (e) { /* ignore */ } render(); },
    more: () => openModal('Thêm', `<div class="more-list">${NAV.filter((n) => !SHORT[n[0]]).map(([id, label, ico]) =>
      `<button type="button" class="nav-btn" data-act="tab:${id}"><span class="ico" aria-hidden="true">${ico}</span><span>${esc(label)}</span></button>`).join('')}
      <button type="button" class="nav-btn" data-act="logout"><span class="ico" aria-hidden="true">⎋</span><span>Đăng xuất</span></button></div>`, ''),
    tab: (id) => { if (modal.open) closeModal(); UI.tab = id; UI.search = ''; render(); $('#main').focus(); window.scrollTo(0, 0); },
    close: closeModal,
    'new-deal': (cid) => dealModal(null, cid ? { customerId: cid } : {}),
    'new-customer': () => customerModal(null),
    'new-model': () => modelModal(null),
    'new-template': () => templateModal(null),
    deal: (id) => dealModal(id), customer: (id) => customerModal(id), model: (id) => modelModal(id), template: (id) => templateModal(id),
    dfilter: (k) => { UI.dealFilter = k; UI.tab = 'deals'; render(); },
    stage: (arg) => {
      const [id, st] = arg.split(':');
      const s = L.setDealStage(S, id, st, today());
      const x = s.deals.find((y) => y.id === id);
      persist(s, x.code + ': ' + L.STAGE_LABEL[st] + (st === 'delivered' ? ' · đã hẹn hỏi thăm sau giao xe' : ''));
      dealModal(id);
    },
    'del-deal': (id) => confirmModal('Xoá cơ hội?', 'Xoá hẳn cơ hội này. Nếu khách không mua, nên chọn giai đoạn “Không mua” để giữ lịch sử.', 'Xoá', () => remove('deals', id, 'Đã xoá cơ hội')),
    'del-customer': (id) => confirmModal('Xoá khách?', 'Các cơ hội của khách vẫn giữ lại, hiển thị là “Khách chưa ghi”.', 'Xoá khách', () => remove('customers', id, 'Đã xoá khách')),
    'del-model': (id) => confirmModal('Xoá mẫu xe?', 'Các cơ hội cũ vẫn giữ tên mẫu xe. Có thể chọn “Ngừng bán” thay vì xoá.', 'Xoá', () => remove('models', id, 'Đã xoá mẫu xe')),
    'del-template': (id) => confirmModal('Xoá mẫu?', 'Xoá mẫu tin nhắn này.', 'Xoá', () => remove('templates', id, 'Đã xoá mẫu')),
    'msg-customer': (id) => messageModal({ customerId: id }),
    'msg-deal': (id) => messageModal({ dealId: id }),
    'copy-msg': () => copy($('#msgText').value),
    followed: (id) => { const s = L.clone(S); const c = s.customers.find((x) => x.id === id); c.nextFollowUp = L.addDays(today(), S.settings.followUpDays); persist(s, 'Hẹn lại ' + c.name + ' ngày ' + fmtDate(c.nextFollowUp)); },
    theme: (id) => { setMeta({ theme: applyTheme(id) }); render(); },
    'save-settings': () => {
      const s = L.clone(S);
      s.settings.displayName = $('#setName').value.trim().slice(0, 60);
      s.settings.currency = L.CURRENCIES.includes($('#setCurrency').value) ? $('#setCurrency').value : 'JPY';
      s.settings.followUpDays = Math.min(60, Math.max(1, Math.round(Number($('#setFollow').value) || 3)));
      s.settings.codePrefix = $('#setPrefix').value.trim().replace(/[^\w]/g, '').slice(0, 6) || 'D';
      persist(s, 'Đã lưu cài đặt');
    },
    backup: () => { download(`support-sale-hani-${today()}.json`, L.backupJson(S, new Date().toISOString()), 'application/json'); setMeta({ lastBackup: today() }); toast('Đã tải file sao lưu'); render(); },
    csv: () => download(`pipeline-${today()}.csv`, L.dealsCsv(S), 'text/csv;charset=utf-8'),
    import: () => $('#importFile').click(),
    sample: () => confirmModal('Nạp dữ liệu mẫu?', 'Dữ liệu hiện tại sẽ được thay bằng dữ liệu mẫu (giả). Hãy tải file sao lưu trước nếu cần.', 'Nạp mẫu', () => { closeModal(); persist(L.sampleState(today()), 'Đã nạp dữ liệu mẫu'); }),
    wipe: () => confirmModal('Xoá toàn bộ dữ liệu?', 'Mọi mẫu xe, khách và cơ hội sẽ bị xoá. Máy chủ vẫn giữ bản sao 14 ngày; nên tải file sao lưu trước.', 'Xoá hết', () => { closeModal(); persist(L.emptyState(), 'Đã xoá dữ liệu'); }),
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

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (t.id === 'chatInput') { UI.chatDraft = t.value; return; }
    if (t.id === 'vRequest') { V.request = t.value; return; }
    if (t.id === 'vPage') { V.page = t.value; return; }
    if (t.id === 'vRefs') { V.refs = t.value; return; }
    if (t.id === 'vGoal') { V.goal = t.value; return; }
    if (t.dataset && t.dataset.vf && V.storyboard) {
      const sc = V.storyboard.scenes[Number(t.closest('[data-scene]').dataset.scene)], k = t.dataset.vf;
      if (k === 'lines') sc.lines = t.value.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 4);
      else if (k === 'seconds') sc.seconds = Math.max(2, Math.min(8, Number(t.value) || 4));
      else if (k.includes('.')) { const [a, b] = k.split('.'); sc[a][b] = t.value.slice(0, 40); }
      else if (k !== 'type') sc[k] = t.value.slice(0, k === 'caption' ? 140 : k === 'narration' ? 300 : 80);
      videoStill(); return;
    }
    if (t.id === 'search') {
      UI.search = t.value;
      const pos = t.selectionStart; render(); const s = $('#search'); s.focus(); s.setSelectionRange(pos, pos);
    }
  });
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (t.id === 'vAspect') { V.aspect = t.value; return; }
    if (t.id === 'vSeconds') { V.seconds = Number(t.value); return; }
    if (t.id === 'vLang') { V.lang = t.value; return; }
    if (t.id === 'vPalette') { V.palette = t.value; videoStill(); return; }
    if (t.id === 'vEngine') { V.engine = t.value; return; }
    if (t.id === 'vConsent') { V.consent = t.checked; return; }
    if (t.id === 'vMusicVol') { V.musicVol = Number(t.value); return; }
    if (t.dataset && t.dataset.vaudio && t.files && t.files[0]) {
      const kind = t.dataset.vaudio, f = t.files[0]; t.value = '';
      if (f.size > 40 * 1048576) return toast('File quá lớn (tối đa 40 MB)');
      vDecode(f).then((buffer) => {
        if (kind === 'voice') { if (V.voice && V.voice.url) URL.revokeObjectURL(V.voice.url); V.voice = { buffer, url: URL.createObjectURL(f), label: f.name.slice(0, 60) }; }
        else V.music = { buffer, label: f.name.slice(0, 60) };
        render();
      }).catch(() => toast('Không đọc được file âm thanh này'));
      return;
    }
    if (t.dataset && t.dataset.vf === 'type' && V.storyboard) { V.storyboard.scenes[Number(t.closest('[data-scene]').dataset.scene)].type = t.value; render(); videoStill(); return; }
    if (t.dataset && t.dataset.vphoto != null && t.files && t.files[0]) {
      const i = Number(t.dataset.vphoto), f = t.files[0]; t.value = '';
      const put = (m) => { if (V.images[i]) { if (V.images[i].pause) V.images[i].pause(); URL.revokeObjectURL(V.images[i].src); } V.images[i] = m; V.storyboard.scenes[i].type = 'image'; render(); videoStill(); };
      if (/^video\//.test(f.type)) {
        const v = document.createElement('video');
        v.muted = true; v.playsInline = true; v.preload = 'auto'; v.loop = true;
        v.onloadeddata = () => { v.onloadeddata = null; v.currentTime = Math.min(0.5, (v.duration || 1) / 2); put(v); };
        v.onseeked = () => videoStill();
        v.onerror = () => toast('Không mở được clip này');
        v.src = URL.createObjectURL(f);
        return;
      }
      if (!/^image\//.test(f.type)) return toast('Hãy chọn ảnh hoặc clip');
      const img = new Image();
      img.onload = () => put(img);
      img.onerror = () => toast('Không mở được ảnh này');
      img.src = URL.createObjectURL(f);
      return;
    }
    if (t.id === 'msgCustomer') { UI.msgCustomer = t.value; UI.msgDeal = ''; render(); }
    else if (t.id === 'msgDeal') { UI.msgDeal = t.value; render(); }
    else if (t.id === 'msgTplSel') { UI.msgTpl = t.value; render(); }
    else if (t.id === 'dealModel') { const m = model(t.value), pr = $('#dealPrice'); if (m && pr && !Number(pr.value)) pr.value = m.price || ''; }
    else if (t.id === 'msgTpl') {
      const tpl = S.templates.find((x) => x.id === t.value);
      $('#msgText').value = L.fillTemplate(tpl.body, JSON.parse(form.dataset.ctx || '{}'));
      $('#msgHole').hidden = !/\{\w+\}/.test($('#msgText').value);
    }
  });
  $('#importFile').addEventListener('change', (e) => {
    const file = e.target.files[0]; e.target.value = '';
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) return toast('File quá lớn');
    file.text().then((text) => {
      let next;
      try { next = L.parseBackup(text); } catch (err) { return toast(err.message); }
      confirmModal('Nhập dữ liệu?', `File có ${next.models.length} mẫu xe, ${next.customers.length} khách, ${next.deals.length} cơ hội. Dữ liệu hiện tại sẽ bị thay thế.`, 'Nhập', () => { closeModal(); persist(next, 'Đã nhập dữ liệu'); });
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
    $('#shopName').textContent = S.settings.displayName || 'Hani';
    document.title = 'Support Sale Hani';
    $('#nav').innerHTML = navHtml(false);
    $('#bottomNav').innerHTML = navHtml(true);
    $('#main').innerHTML = `<div class="topline"><span class="wordmark-sm" aria-hidden="true">HANI</span><span id="sync"></span></div>` + (PAGES[UI.tab] || PAGES.today)();
    renderSync();
    if (UI.tab === 'chat') chatScroll();
    const stage = $('#videoStage');
    if (stage) { stage.appendChild(VCANVAS); if (!VCANVAS.width || VCANVAS.width === 300) videoStill(); }
  }
  if (session()) loadFromServer(); else showLogin();
})();
