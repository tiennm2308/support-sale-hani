# AGENTS.md: Support Sale Hani

Read `~/AI-Workspace/shared/knowledge-base/README.md` first (security rules, conventions, done).

- Stack: vanilla HTML/CSS/JS in `web/` (no build, no dependencies), Apps Script backend in `gas/`.
- Run `npm test` after any change; preview with `npm run dev` (synthetic data, fake Google account).
- Allowed accounts come from Script Property `ALLOWED_EMAILS` (comma separated). The chatbot uses keys from Script
  Properties only (`GEMINI_API_KEY`, `GROQ_API_KEY` free; `OPENAI_API_KEY` paid, optional); never call a real AI API
  (tests/dev use fakes). Keep free providers ahead of paid ones.
  Keep customer phone/address/handle/notes out of `chatContext`.
- **Never** put the allowed emails, the OpenAI key, OAuth client ID, API URL, tokens or real customer data in the repo.
- Keep login as Google ID token + 8-digit email code; sessions expire exactly 48 h after verification. Do not
  add sliding renewal, "remember me" or any bypass. The dev login exists only in `dev-server.mjs`.
- Do not add analytics, trackers or third-party scripts; keep the CSP in `web/index.html` tight.
- Money is integer VND or JPY. UI text is Vietnamese.
- Do not run `clasp push/deploy`; the owner deploys the backend.
