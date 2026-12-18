# Changelog

## 0.3.0 (2026-12-18)
- Chatbot runs on free tiers: Gemini (Google Search grounding for sources) first, Groq fallback; OpenAI only if
  the owner adds a paid key. Provider shown under each reply.

## 0.2.0 (2026-12-18)
- **Trợ lý AI** (chatbot) as the home page: answers from the shop's products, stock, orders and templates via the
  owner's OpenAI API key (Apps Script, `store:false`, daily cap); suggested prompts, copy button, per-tab history.
- Several allowed accounts (`ALLOWED_EMAILS`), each with its own code, lockout and sessions.
- Mobile: "Thêm" menu reaches messages, settings and logout.
- Per-account chat memory on the server (separate Drive file per account, 200 messages; clear button).
- Response speed: Instant / Normal / Deep thinking (reasoning effort; web search in Normal and Deep).
- Grounded answers: shop-data references and web sources listed under each reply; technical terms kept with
  a Vietnamese explanation in parentheses.

## 0.1.0 (2026-12-18)
- First version: today dashboard, orders, customers & follow-ups, products & stock, message templates and quick quotes,
  settings, JSON backup/import, CSV export.
- Login: Google Sign-In for one allowed account + 8-digit email code; 48-hour sessions.
- Apps Script backend storing data in a private Drive file with 14 daily backups; Pages deploy workflow.
