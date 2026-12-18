# Changelog

## 0.4.0 (2026-12-19)
- Hani Assistant: virtual secretary + Sales Supervisor + Sales Consultant.
- Long-term memory (📌): the assistant saves facts the user gives (customers, appointments, goals, to-dos) and uses
  them in every later answer; view/delete in the Bộ nhớ panel. "Nhớ giúp:" suggestion.
- Only the memory account (`MEMORY_EMAILS`, default: first of `ALLOWED_EMAILS`) is stored; other accounts chat
  without anything being saved.

## 0.3.1 (2026-12-19)
- Fix: the code screen re-rendered every second during the resend countdown, wiping the typed code and
  re-focusing the input (keyboard/Mail autofill jumping on phones). Only the resend button updates now.
- The code is checked automatically once 8 digits are typed or pasted (spaces allowed); a wrong code clears the box.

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
