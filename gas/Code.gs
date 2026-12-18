/**
 * Support Sale Hani: API backend (Google Apps Script web app, execute as owner, access: anyone).
 *
 * Login = Google Sign-In (ID token must belong to the one allowed account)
 *       + an 8-digit code emailed to that account (MFA)
 *       → a session token that lives exactly 48 hours (no sliding renewal).
 * Data = one private JSON file in the owner's Drive, with a dated backup copy per day.
 *
 * Script Properties set by the owner (never committed):
 *   ALLOWED_EMAIL      the only account that may sign in
 *   GOOGLE_CLIENT_ID   OAuth client ID the web page signs in with (ID token audience)
 */
var SESSION_TTL_MS = 48 * 60 * 60 * 1000;
var OTP_TTL_MS = 10 * 60 * 1000;
var RESEND_MS = 60 * 1000;
var MAX_CODES_PER_HOUR = 5;
var MAX_STARTS_PER_HOUR = 30;
var MAX_FAILURES = 5;
var LOCK_MS = 15 * 60 * 1000;
var MAX_SESSIONS = 5;
var MAX_DATA_BYTES = 5 * 1024 * 1024;
var BACKUPS_KEPT = 14;
var AUTH_KEY = 'SSH_AUTH_V1';
var DATA_KEY = 'SSH_DATA_V1';
var APP_NAME = 'Support Sale Hani';

/* ---------------- HTTP ---------------- */

function doGet() {
  return json_({ ok: true, app: 'support-sale-hani', api: 1 });
}

function doPost(e) {
  var out;
  try {
    var body = e && e.postData && e.postData.contents;
    if (!body || body.length > MAX_DATA_BYTES + 4096) throw err_('BAD_REQUEST', 'Yêu cầu không hợp lệ.');
    var req = JSON.parse(body);
    out = handle_(req, Date.now());
    out.ok = true;
  } catch (ex) {
    var m = String(ex && ex.message || ex).match(/^\[(\w+)\]\s*(.*)$/);
    out = m ? { ok: false, error: m[1], message: m[2] } : { ok: false, error: 'SERVER', message: 'Lỗi máy chủ. Thử lại sau.' };
    if (!m) console.error('doPost failed: ' + (ex && ex.stack || ex));
  }
  return json_(out);
}

function handle_(req, now) {
  switch (req && req.op) {
    case 'config': return { ready: !!(prop_('ALLOWED_EMAIL') && prop_('GOOGLE_CLIENT_ID')), clientId: prop_('GOOGLE_CLIENT_ID') || '' };
    case 'start': return startLogin_(req.idToken, now);
    case 'verify': return verifyCode_(req.challengeId, req.code, now);
    case 'status': return status_(req.token, now);
    case 'load': requireSession_(req.token, now); return loadData_();
    case 'save': requireSession_(req.token, now); return saveData_(req.data, req.baseVersion, now);
    case 'logout': return logout_(req.token, now);
    default: throw err_('BAD_REQUEST', 'Thao tác không hợp lệ.');
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function err_(code, msg) { return new Error('[' + code + '] ' + msg); }
function prop_(k) { return PropertiesService.getScriptProperties().getProperty(k); }
function setProp_(k, v) { PropertiesService.getScriptProperties().setProperty(k, v); }

function locked_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw err_('BUSY', 'Máy chủ đang bận. Thử lại sau vài giây.');
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ---------------- crypto helpers ---------------- */

function randomToken_() {
  // Utilities.getUuid is java.util.UUID.randomUUID (CSPRNG).
  return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
}
function randomCode_() {
  var n;
  do { n = parseInt(Utilities.getUuid().replace(/-/g, '').slice(0, 8), 16); } while (n >= 4200000000); // no modulo bias
  return String(n % 100000000);
}
function pad8_(s) { s = String(s); while (s.length < 8) s = '0' + s; return s; }
function hex_(bytes) { return bytes.map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join(''); }
function sha_(v) { return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, v, Utilities.Charset.UTF_8)); }
function secret_() {
  var k = prop_('SSH_OTP_SECRET');
  if (!k) { k = randomToken_(); setProp_('SSH_OTP_SECRET', k); }
  return k;
}
function otpHash_(id, code) { return hex_(Utilities.computeHmacSha256Signature('otp|' + id + '|' + code, secret_(), Utilities.Charset.UTF_8)); }
function same_(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function maskEmail_(e) {
  var p = String(e).split('@');
  return p[0].slice(0, 2) + '•••' + (p[0].length > 4 ? p[0].slice(-1) : '') + '@' + p[1];
}

/* ---------------- auth state ---------------- */

function authState_(now) {
  var raw = prop_(AUTH_KEY);
  var s = raw ? JSON.parse(raw) : {};
  var allowed = allowedEmail_();
  s.sessions = (s.sessions || []).filter(function (x) { return x.expiresAt > now && x.email === allowed; });
  s.sent = (s.sent || []).filter(function (t) { return t > now - 3600000; });
  s.starts = (s.starts || []).filter(function (t) { return t > now - 3600000; });
  s.failures = (s.failures || []).filter(function (t) { return t > now - LOCK_MS; });
  s.blockedUntil = s.blockedUntil > now ? s.blockedUntil : 0;
  if (s.challenge && s.challenge.expiresAt <= now) s.challenge = null;
  return s;
}
function saveAuth_(s) { setProp_(AUTH_KEY, JSON.stringify(s)); }
function allowedEmail_() { return String(prop_('ALLOWED_EMAIL') || '').trim().toLowerCase(); }

/** Verify a Google ID token with Google's tokeninfo endpoint (signature, expiry, audience, email). */
function verifyGoogle_(idToken) {
  if (typeof idToken !== 'string' || idToken.length < 20 || idToken.length > 4096) throw err_('GOOGLE_INVALID', 'Đăng nhập Google không hợp lệ. Thử lại.');
  var res = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(idToken), { muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) throw err_('GOOGLE_INVALID', 'Đăng nhập Google không hợp lệ hoặc đã hết hạn. Thử lại.');
  var info = JSON.parse(res.getContentText());
  var clientId = prop_('GOOGLE_CLIENT_ID');
  var issOk = info.iss === 'accounts.google.com' || info.iss === 'https://accounts.google.com';
  if (!clientId || info.aud !== clientId || !issOk || Number(info.exp) * 1000 < Date.now()) throw err_('GOOGLE_INVALID', 'Đăng nhập Google không hợp lệ. Thử lại.');
  if (String(info.email_verified) !== 'true') throw err_('FORBIDDEN', 'Tài khoản Google chưa xác minh email.');
  return String(info.email || '').toLowerCase();
}

function startLogin_(idToken, now) {
  var allowed = allowedEmail_();
  if (!allowed || !prop_('GOOGLE_CLIENT_ID')) throw err_('NOT_READY', 'Máy chủ chưa được cấu hình.');
  // Count every attempt (also invalid ones) so the endpoint cannot be used to burn quota.
  locked_(function () {
    var s = authState_(now);
    if (s.starts.length >= MAX_STARTS_PER_HOUR) throw err_('RATE_LIMIT', 'Quá nhiều lần thử. Đợi một lúc rồi thử lại.');
    s.starts.push(now); saveAuth_(s);
  });
  var email = verifyGoogle_(idToken);
  if (email !== allowed) throw err_('FORBIDDEN', 'Tài khoản này không có quyền truy cập.');
  return locked_(function () {
    var s = authState_(now);
    if (s.blockedUntil) throw err_('LOCKED', 'Nhập sai quá nhiều lần. Đợi 15 phút rồi thử lại.');
    var last = s.sent.length ? s.sent[s.sent.length - 1] : 0;
    if (now - last < RESEND_MS) throw err_('COOLDOWN', 'Đợi ' + Math.ceil((RESEND_MS - (now - last)) / 1000) + ' giây rồi gửi lại mã.');
    if (s.sent.length >= MAX_CODES_PER_HOUR) throw err_('RATE_LIMIT', 'Đã gửi ' + MAX_CODES_PER_HOUR + ' mã trong một giờ. Thử lại sau.');
    if (MailApp.getRemainingDailyQuota() < 1) throw err_('MAIL_QUOTA', 'Hết hạn mức gửi email hôm nay. Thử lại ngày mai.');
    var id = randomToken_(), code = pad8_(randomCode_());
    s.challenge = { id: id, hash: otpHash_(id, code), email: allowed, expiresAt: now + OTP_TTL_MS };
    s.sent.push(now);
    saveAuth_(s);
    try {
      MailApp.sendEmail({
        to: allowed, name: APP_NAME, subject: APP_NAME + ': mã đăng nhập ' + code.slice(0, 4) + '…',
        body: 'Mã đăng nhập ' + APP_NAME + ': ' + code + '\n\n' +
          'Mã có hiệu lực 10 phút và chỉ dùng được một lần. Sau khi nhập, phiên đăng nhập có hiệu lực 48 giờ.\n' +
          'Nếu bạn không vừa đăng nhập, hãy bỏ qua email này và không chia sẻ mã với ai.',
      });
    } catch (ex) {
      s.challenge = null; saveAuth_(s);
      throw err_('SEND_FAILED', 'Chưa gửi được email. Thử lại sau 60 giây.');
    }
    // The code is never returned or logged: email is the only channel.
    return { challengeId: id, sentTo: maskEmail_(allowed), expiresAt: now + OTP_TTL_MS, resendAt: now + RESEND_MS };
  });
}

function verifyCode_(challengeId, code, now) {
  return locked_(function () {
    var s = authState_(now), c = s.challenge;
    if (s.blockedUntil) throw err_('LOCKED', 'Nhập sai quá nhiều lần. Đợi 15 phút rồi thử lại.');
    if (!c) { saveAuth_(s); throw err_('CODE_EXPIRED', 'Mã đã hết hạn hoặc đã dùng. Gửi mã mới.'); }
    var ok = typeof challengeId === 'string' && challengeId === c.id && typeof code === 'string' && /^\d{8}$/.test(code) && same_(c.hash, otpHash_(c.id, code));
    if (!ok) {
      s.failures.push(now);
      if (s.failures.length >= MAX_FAILURES) { s.blockedUntil = now + LOCK_MS; s.challenge = null; }
      saveAuth_(s);
      if (s.blockedUntil) throw err_('LOCKED', 'Nhập sai ' + MAX_FAILURES + ' lần. Tạm khoá 15 phút.');
      throw err_('CODE_INVALID', 'Mã không đúng. Còn ' + (MAX_FAILURES - s.failures.length) + ' lần thử.');
    }
    var token = randomToken_(), expiresAt = now + SESSION_TTL_MS;
    s.challenge = null; s.failures = []; s.blockedUntil = 0;
    s.sessions.push({ hash: sha_(token), email: c.email, issuedAt: now, expiresAt: expiresAt });
    s.sessions = s.sessions.slice(-MAX_SESSIONS);
    saveAuth_(s);
    return { token: token, expiresAt: expiresAt, email: maskEmail_(c.email) };
  });
}

function findSession_(s, token) {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return null;
  var h = sha_(token);
  for (var i = 0; i < s.sessions.length; i++) if (same_(s.sessions[i].hash, h)) return s.sessions[i];
  return null;
}
function requireSession_(token, now) {
  var s = authState_(now), x = findSession_(s, token);
  if (!x) throw err_('AUTH_REQUIRED', 'Phiên đăng nhập đã hết hạn. Đăng nhập lại.');
  return x;
}
function status_(token, now) {
  var x = findSession_(authState_(now), token);
  return { authenticated: !!x, expiresAt: x ? x.expiresAt : null, serverNow: now };
}
function logout_(token, now) {
  return locked_(function () {
    var s = authState_(now), x = findSession_(s, token);
    if (x) s.sessions = s.sessions.filter(function (y) { return y !== x; });
    saveAuth_(s);
    return {};
  });
}

/* ---------------- data ---------------- */

function dataMeta_() { var raw = prop_(DATA_KEY); return raw ? JSON.parse(raw) : { fileId: '', version: 0, savedAt: '', backups: [] }; }

function loadData_() {
  var m = dataMeta_();
  if (!m.fileId) return { data: null, version: 0, savedAt: '' };
  var text = DriveApp.getFileById(m.fileId).getBlob().getDataAsString('UTF-8');
  return { data: JSON.parse(text), version: m.version, savedAt: m.savedAt };
}

function validData_(d) {
  return d && typeof d === 'object' && !Array.isArray(d) && d.settings && typeof d.settings === 'object' &&
    ['products', 'customers', 'orders', 'templates'].every(function (k) { return Array.isArray(d[k]); });
}

function saveData_(data, baseVersion, now) {
  if (!validData_(data)) throw err_('BAD_DATA', 'Dữ liệu không hợp lệ.');
  var text = JSON.stringify(data);
  if (text.length > MAX_DATA_BYTES) throw err_('TOO_LARGE', 'Dữ liệu vượt 5 MB.');
  return locked_(function () {
    var m = dataMeta_();
    if (Number(baseVersion) !== m.version) throw err_('CONFLICT', 'Dữ liệu đã được sửa ở thiết bị khác. Tải lại để xem bản mới nhất.');
    var day = Utilities.formatDate(new Date(now), 'Asia/Tokyo', 'yyyy-MM-dd');
    if (!m.fileId) {
      m.fileId = DriveApp.createFile('support-sale-hani-data.json', text, 'application/json').getId();
    } else {
      var file = DriveApp.getFileById(m.fileId);
      m.backups = m.backups || [];
      if (!m.backups.length || m.backups[m.backups.length - 1].day !== day) {
        // First save of the day: keep yesterday's state as a dated copy before overwriting.
        var copy = DriveApp.createFile('support-sale-hani-backup-' + day + '.json', file.getBlob().getDataAsString('UTF-8'), 'application/json');
        m.backups.push({ day: day, fileId: copy.getId() });
        while (m.backups.length > BACKUPS_KEPT) {
          var old = m.backups.shift();
          try { DriveApp.getFileById(old.fileId).setTrashed(true); } catch (ex) { /* already gone */ }
        }
      }
      file.setContent(text);
    }
    m.version += 1;
    m.savedAt = new Date(now).toISOString();
    setProp_(DATA_KEY, JSON.stringify(m));
    return { version: m.version, savedAt: m.savedAt };
  });
}

/* ---------------- owner tools (run from the Apps Script editor) ---------------- */

/** Revoke every session (e.g. a device was lost). */
function revokeAllSessions() {
  var s = authState_(Date.now()); s.sessions = []; saveAuth_(s);
  return 'Đã đăng xuất mọi thiết bị.';
}
