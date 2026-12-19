// In-memory Apps Script services so gas/Code.gs runs in Node (tests and the local dev server).
import {readFileSync, readdirSync} from 'node:fs';
import {createHash, createHmac, randomUUID} from 'node:crypto';
import vm from 'node:vm';

const signed = (buf) => [...buf].map((b) => (b > 127 ? b - 256 : b));

// openai(request) / llm(request) → {status, body}: stand in for the AI APIs (Gemini, Groq, OpenAI).
// request = {url, headers, body}. Tests and the dev server never reach a real AI API.
const LLM_HOSTS = ['https://api.openai.com/', 'https://generativelanguage.googleapis.com/', 'https://api.groq.com/'];
export function loadBackend({allowedEmail = 'hani@example.com', clientId = 'test-client', tokens = {}, clock, openai, llm} = {}) {
  const props = new Map([['ALLOWED_EMAILS', allowedEmail], ['GOOGLE_CLIENT_ID', clientId]]);
  const openaiCalls = [], llmCalls = [];
  const mail = [], files = new Map(), fetches = [], cache = new Map();
  let fileSeq = 0, mailQuota = 100;
  const file = (id) => {
    const f = files.get(id); if (!f) throw new Error('No file ' + id);
    return {
      getId: () => id,
      getName: () => f.name,
      getBlob: () => ({getDataAsString: () => f.content}),
      setContent: (c) => { f.content = c; },
      setTrashed: (t) => { f.trashed = t; },
    };
  };
  const ctx = {
    console: {log() {}, error() {}},
    Date: clock ? class extends Date { constructor(...a) { super(...(a.length ? a : [clock()])); } static now() { return clock(); } } : Date,
    PropertiesService: {getScriptProperties: () => ({
      getProperty: (k) => (props.has(k) ? props.get(k) : null),
      setProperty: (k, v) => { props.set(k, String(v)); },
      deleteProperty: (k) => { props.delete(k); },
    })},
    LockService: {getScriptLock: () => ({tryLock: () => true, releaseLock() {}})},
    CacheService: {getScriptCache: () => ({ // values ≤ 100 KB like Apps Script
      putAll: (o) => { for (const [k, v] of Object.entries(o)) { if (String(v).length > 100000) throw new Error('cache value too large'); cache.set(k, String(v)); } },
      getAll: (keys) => Object.fromEntries(keys.filter((k) => cache.has(k)).map((k) => [k, cache.get(k)])),
    })},
    Utilities: {
      getUuid: () => randomUUID(),
      DigestAlgorithm: {SHA_256: 'sha256'}, Charset: {UTF_8: 'utf8'},
      computeDigest: (alg, v) => signed(createHash('sha256').update(String(v), 'utf8').digest()),
      computeHmacSha256Signature: (v, k) => signed(createHmac('sha256', k).update(String(v), 'utf8').digest()),
      formatDate: (d, tz, fmt) => new Date(d.getTime() + 9 * 3600000).toISOString().slice(0, 10),
    },
    MailApp: {getRemainingDailyQuota: () => mailQuota, sendEmail: (m) => { mail.push(m); mailQuota--; }},
    UrlFetchApp: {fetch: (url, opts) => {
      fetches.push(url);
      if (LLM_HOSTS.some((h) => url.startsWith(h))) {
        const req = {url, headers: opts.headers, body: JSON.parse(opts.payload)};
        llmCalls.push(req);
        if (url === 'https://api.openai.com/v1/responses') openaiCalls.push(req);
        const r = llm ? llm(req) : (openai && url.includes('openai.com')) ? openai(req) : {status: 500, body: {}};
        return {getResponseCode: () => r.status, getContentText: () => JSON.stringify(r.body)};
      }
      if (!url.startsWith('https://oauth2.googleapis.com/tokeninfo?')) throw new Error('Unexpected fetch ' + url);
      const tok = decodeURIComponent(url.split('id_token=')[1]);
      const info = tokens[tok];
      return {getResponseCode: () => (info ? 200 : 400), getContentText: () => JSON.stringify(info || {error: 'invalid_token'})};
    }},
    DriveApp: {
      createFile: (name, content) => { const id = 'f' + (++fileSeq); files.set(id, {name, content, trashed: false}); return file(id); },
      getFileById: (id) => file(id),
    },
    ContentService: {MimeType: {JSON: 'json'}, createTextOutput: (t) => ({text: t, setMimeType() { return this; }})},
  };
  vm.createContext(ctx);
  // Every .gs file, A–Z, like Apps Script loads them.
  for (const f of readdirSync(new URL('../gas/', import.meta.url)).filter((x) => x.endsWith('.gs')).sort()) vm.runInContext(readFileSync(new URL('../gas/' + f, import.meta.url), 'utf8'), ctx);
  const call = (req) => JSON.parse(ctx.doPost({postData: {contents: JSON.stringify(req)}}).text);
  const idToken = (email, extra = {}) => {
    const t = 'tok-' + randomUUID();
    tokens[t] = Object.assign({iss: 'https://accounts.google.com', aud: clientId, email, email_verified: 'true', exp: String(Math.floor((clock ? clock() : Date.now()) / 1000) + 3600)}, extra);
    return t;
  };
  const lastCode = () => { const m = mail[mail.length - 1]; return m && m.body.match(/: (\d{8})/)[1]; };
  return {ctx, call, props, openaiCalls, llmCalls, mail, files, fetches, tokens, idToken, lastCode, setMailQuota: (n) => { mailQuota = n; }};
}
