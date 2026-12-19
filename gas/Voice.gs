/* Voice clone for the video studio. The user records a short sample of their own voice (with explicit consent) on
   whatever device opens the page; it is stored here (Script Properties, chunked, one sample per account) until they
   delete it. Step "tts" runs only on the owner's Mac (tools/muse-worker.mjs + tools/voice_clone.py, open-source
   Fun-CosyVoice3 on CPU): no paid API, no Gemini fallback. Results (AAC clips per scene) live in CacheService for
   6 hours and are returned once to the page. Vietnamese is not supported by the model. */
var VIDEO_STEPS = typeof VIDEO_STEPS === 'object' && VIDEO_STEPS ? VIDEO_STEPS : {}; // Apps Script loads files A–Z
var VOICE_SAMPLE_PREFIX = 'SSH_VS_';
var VOICE_SAMPLE_MAX = 200000;   // base64 characters (~150 KB of audio)
var VOICE_RESULT_MAX = 1100000;  // base64 characters for all clips of one video
var VOICE_TTS_USAGE_KEY = 'SSH_TTS_USAGE';
var TTS_STYLES = ['', 'happy', 'soft', 'slow', 'fast', 'loud'];
var VOICE_MIMES = ['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/wav', 'audio/mpeg', 'audio/aac', 'audio/x-m4a'];

function vsKey_(email) { return VOICE_SAMPLE_PREFIX + sha_('vs|' + email).slice(0, 24); }

/** Save (consent required) or delete the user's own voice sample. */
function videoVoiceSample_(email, req, now) {
  var key = vsKey_(email);
  if (req.delete === true) { locked_(function () { bigDel_(key); }); return { voiceSample: false }; }
  if (req.consent !== true) throw err_('BAD_REQUEST', 'Cần xác nhận đây là giọng của bạn và bạn đồng ý dùng nó.');
  var audio = typeof req.audio === 'string' ? req.audio : '';
  if (audio.length < 2000 || audio.length > VOICE_SAMPLE_MAX || !/^[A-Za-z0-9+/]+=*$/.test(audio)) throw err_('BAD_REQUEST', 'Mẫu giọng quá ngắn hoặc quá dài (5–20 giây).');
  var mime = String(req.mime || '').split(';')[0].toLowerCase();
  if (VOICE_MIMES.indexOf(mime) < 0) throw err_('BAD_REQUEST', 'Định dạng âm thanh không hỗ trợ.');
  var seconds = Number(req.seconds);
  if (!(seconds >= 4 && seconds <= 30)) throw err_('BAD_REQUEST', 'Mẫu giọng nên dài 5–20 giây.');
  locked_(function () { bigPut_(key, { audio: audio, mime: mime, seconds: Math.round(seconds * 10) / 10, created: now, consentAt: now }); });
  return { voiceSample: true, seconds: Math.round(seconds * 10) / 10 };
}

VIDEO_STEPS.tts = {
  mac: true,
  prep: function (email, req, now) {
    var lang = VIDEO_LANGS[req.lang] ? req.lang : 'ja';
    if (lang === 'vi') throw err_('BAD_REQUEST', 'Giọng nhân bản chưa hỗ trợ tiếng Việt (chỉ tiếng Nhật, tiếng Anh). Hãy thu giọng thật.');
    var key = vsKey_(email);
    if (!bigGet_(key)) throw err_('BAD_REQUEST', 'Chưa có mẫu giọng. Thu mẫu giọng trước.');
    var w = vrWorker_();
    if (!(w && w.ttsSeen && now - w.ttsSeen < VR_ONLINE_MS)) throw err_('BAD_REQUEST', 'Máy Mac chưa bật giọng nhân bản (chạy worker có --voice). Tạm thời hãy thu giọng thật.');
    var total = 0;
    var lines = (Array.isArray(req.lines) ? req.lines : []).slice(0, 14).map(function (l) {
      l = vrObj_(l);
      var sp = Number(l.speed), out = { scene: Math.round(Number(l.scene)), text: vStr_(l.text, 300), kana: vStr_(l.kana, 400),
        style: TTS_STYLES.indexOf(l.style) >= 0 ? l.style : '', speed: isFinite(sp) && sp ? Math.max(0.8, Math.min(1.2, sp)) : 1 };
      total += out.text.length;
      return out;
    }).filter(function (l) { return l.scene >= 1 && l.scene <= 14 && l.text; });
    if (!lines.length) throw err_('BAD_REQUEST', 'Chưa có lời đọc nào.');
    if (total > 1500) throw err_('BAD_REQUEST', 'Lời đọc quá dài (tối đa 1500 ký tự).');
    var limit = videoLimit_() * 2;
    vrCount_(VOICE_TTS_USAGE_KEY, limit, now, 'Đã tạo giọng ' + limit + ' lần hôm nay. Thử lại ngày mai.');
    return { system: '', prompt: '', web: false, state: { sampleKey: key, lang: lang, lines: lines } };
  },
  finish: function (d, sources, st, now, taskId) {
    var clips = (Array.isArray(d.clips) ? d.clips : []).slice(0, 14).map(function (c) {
      c = vrObj_(c);
      return { scene: Math.round(Number(c.scene)), b64: typeof c.b64 === 'string' ? c.b64 : '', ms: Math.max(0, Math.min(30000, Math.round(Number(c.ms) || 0))) };
    }).filter(function (c) { return c.scene >= 1 && c.scene <= 14 && c.b64 && /^[A-Za-z0-9+/]+=*$/.test(c.b64); });
    if (!clips.length) throw err_('BAD_REQUEST', 'không có đoạn giọng nào');
    var all = clips.map(function (c) { return c.b64; }).join('|');
    if (all.length > VOICE_RESULT_MAX) throw err_('BAD_REQUEST', 'kết quả quá lớn');
    var cache = CacheService.getScriptCache(), parts = Math.ceil(all.length / 90000), put = {};
    for (var i = 0; i < parts; i++) put['SSH_TTS_' + taskId + '_' + i] = all.slice(i * 90000, (i + 1) * 90000);
    cache.putAll(put, 21600);
    return { clips: clips.map(function (c) { return { scene: c.scene, ms: c.ms }; }), parts: parts };
  }
};
/** Done voice task → the clips with their audio (from the cache). */
function ttsAttach_(taskId, result) {
  var keys = [];
  for (var i = 0; i < result.parts; i++) keys.push('SSH_TTS_' + taskId + '_' + i);
  var got = CacheService.getScriptCache().getAll(keys), all = keys.map(function (k) { return got[k] || ''; }).join('');
  if (keys.some(function (k) { return !got[k]; })) throw err_('NOT_FOUND', 'Giọng đã tạo hết hạn (6 giờ). Tạo lại.');
  var b64 = all.split('|');
  return { engine: 'mac', clips: result.clips.map(function (c, k) { return { scene: c.scene, ms: c.ms, b64: b64[k] || '' }; }) };
}
function videoVoiceClone_(email, req, now) { return videoRun_('tts', email, req, now); }
