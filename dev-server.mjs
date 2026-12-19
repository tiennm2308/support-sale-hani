// Local preview: serves web/ and runs gas/Code.gs in memory at /api with a fake Google account.
// The emailed code is printed here instead of being sent. 127.0.0.1 only; synthetic data only.
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname, join, normalize} from 'node:path';
import {loadBackend} from './tests/gas-support.mjs';

// Fake <<<NHỚ blocks so the memory UI can be tried without a real model.
function fakeMemory(last, sys) {
  if (!/BỘ NHỚ DÀI HẠN/.test(sys)) return '';
  const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
  if (/^nhớ giúp/i.test(last)) {
    const fact = last.replace(/^nhớ giúp( mình)?:\s*/i, '');
    return `\n<<<NHỚ\n+ ${/gọi|hẹn|nhắc|giao|nhập/i.test(fact) ? 'viec!' + day(0) : 'khac'}: ${fact}\n>>>`;
  }
  if (/khách nhắn/i.test(last)) return '\n<<<NHỚ\n? khach@Sample Khách: Khách hỏi còn hàng và giá.\n>>>';
  if (/phỏng vấn/i.test(last)) return '\n<<<NHỚ\n# sells: Sample Model A (dev)\n# goalUnits: 4\n>>>';
  return '';
}
import {fakeVideo} from './tests/fake-video.mjs';
const PORT = Number(process.env.PORT || 8790);
const DEV_TOKEN = 'dev-id-token-for-local-testing-only';
// Fake Gemini: echoes what it received. No real AI API is ever called from the dev server.
const fakeGemini = ({url, body}) => {
  const last = body.contents.at(-1).parts[0].text;
  const sys = body.systemInstruction.parts[0].text;
  if (/SẢN XUẤT|trong đội sản xuất video/.test(sys)) return {status: 200, body: {candidates: [{finishReason: 'STOP', content: {parts: [{text: fakeVideo(sys, last)}]},
    groundingMetadata: body.tools ? {groundingChunks: [{web: {uri: 'https://example.com/sample-source', title: 'Sample source (giả)'}}]} : {}}]}};
  const products = (sys.match(/^- .*$/gm) || []).length;
  const web = !!body.tools;
  const t = body.generationConfig.thinkingConfig;
  return {status: 200, body: {candidates: [{finishReason: 'STOP', content: {parts: [{text:
    `[Trả lời giả từ dev server · ${url.match(/models\/([^:]+)/)[1]}]\nBạn hỏi: “${last.slice(0, 200)}”\nthinking (mức suy nghĩ): ${t.thinkingLevel ?? t.thinkingBudget} · Google Search (tìm web): ${web ? 'có' : 'không'} · nhớ ${body.contents.length - 1} tin trước [Thống kê tháng]\nDữ liệu shop gửi kèm: ${products} dòng. Bộ nhớ: ${/BỘ NHỚ DÀI HẠN/.test(sys) ? (sys.match(/^- m\d+ /gm) || []).length + ' mục' : 'tắt'}.` +
    fakeMemory(last, sys)}]},
    groundingMetadata: web ? {groundingChunks: [{web: {uri: 'https://example.com/sample-source', title: 'Sample source (giả)'}}]} : {}}]}};
};
const b = loadBackend({allowedEmail: 'hani@example.com, owner@example.com', clientId: 'dev-client', llm: fakeGemini});
b.props.set('GEMINI_API_KEY', 'dev-fake-key');
b.tokens[DEV_TOKEN] = {iss: 'accounts.google.com', aud: 'dev-client', email: 'hani@example.com', email_verified: 'true', exp: '4102444800'};
const TYPES = {'.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json'};
const root = new URL('./web/', import.meta.url).pathname;

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname === '/api' && req.method === 'POST') {
    let body = ''; for await (const c of req) body += c;
    const sent = b.mail.length;
    const out = b.ctx.doPost({postData: {contents: body}}).text;
    if (b.mail.length > sent) console.log('[dev] email code for', b.mail.at(-1).to, '→', b.lastCode());
    res.writeHead(200, {'Content-Type': 'application/json'}); return res.end(out);
  }
  if (url.pathname === '/__dev/last-code') { res.writeHead(200); return res.end(b.lastCode() || ''); }
  if (url.pathname === '/config.js') {
    res.writeHead(200, {'Content-Type': TYPES['.js']});
    return res.end(`window.SSH_CONFIG = { apiUrl: '/api', googleClientId: '', devLogin: true };`);
  }
  const path = normalize(join(root, url.pathname === '/' ? 'index.html' : url.pathname));
  if (!path.startsWith(root)) { res.writeHead(403); return res.end(); }
  try { const data = await readFile(path); res.writeHead(200, {'Content-Type': TYPES[extname(path)] || 'application/octet-stream'}); res.end(data); }
  catch { res.writeHead(404); res.end('Not found'); }
}).listen(PORT, '127.0.0.1', () => console.log(`Support Sale Hani dev: http://127.0.0.1:${PORT}`));
