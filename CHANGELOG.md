# Changelog

## 0.8.3 (2026-12-20)
- Video colour "Đỏ đen · Hani": black background, red accent, flat cards with square corners, a thin red rule
  and a spaced HANI wordmark on every frame.

## 0.8.2 (2026-12-20)
- Theme "Đỏ đen · Hani" (Cài đặt → Giao diện, per device): red, black and white, flat, dark sidebar with a
  letter-spaced HANI wordmark (also on the mobile top bar), dark bottom navigation. The pink theme stays the default.

## 0.8.1 (2026-12-19)
- Connect Muse like a TV sign-in: `node tools/muse-worker.mjs --connect <API URL> --voice` makes its own secret on the
  Mac and sends only its hash with the device name; the Tạo video page shows "<device> muốn kết nối · mã 123 456"
  and a signed-in user taps "Đồng ý kết nối" (no copy-pasting a key back). Requests expire after 15 minutes.
  The page re-checks every 10 s while Muse is off, shows which Mac runs it, and the exact command to run.

## 0.8.0 (2026-12-19)
- Cloned voice: the user records a short sample of their own voice (consent checkbox; any device's microphone);
  the owner's Mac reads every scene's line in that voice with the open-source Fun-CosyVoice3 model
  (`tools/voice_clone.py`, run by `tools/muse-worker.mjs --voice`), styled per line by the voice director
  (katakana reading with breaths and emphasis, a style among happy / soft / slow / fast / loud, speed), learned
  from the trend research. Clips are placed at their scenes and mixed into the MP4; lines that run past their scene
  are listed. Japanese and English only. Mac-only: no paid API, no Gemini fallback; sample deletable any time.

## 0.7.0 (2026-12-19)
- Video studio, Muse first: every agent step (trend research, coordinator plan, each segment, final merge, and the
  new crew) runs on Muse through the owner's Mac worker (`tools/muse-worker.mjs`, which drives the local
  muse-web-mcp bridge) whenever the worker is online; when the Mac is off, Muse fails or a task waits too long, the
  step falls back to Gemini automatically. The page shows which engine did each step. Several Muse slots (one
  Chrome profile each) can work in parallel (`--setup-slots N`, `--slots N`).
- Trend research: name a page to follow (+ reference reels and a goal) → page style, rising Reels trends and 3
  options; choosing one fills the request and guides the coordinator. Facebook is not scraped: the agent reads what
  it can open or search.
- Smaller pieces: the coordinator splits into 3–8 segments; after the merge four crew agents run in parallel:
  voice (timed lines + how to read them), shots (what to film per scene), sound (music to search for, effects, mix)
  and post (caption, hashtags, pinned comment, time, cover). Production kit download (.md).
- Sound in the video file: read-along voice recording with the microphone of the device that opens the page (the
  line for each scene is shown large), or an uploaded voice / music file; mixed into the MP4 through Web Audio.
  Clips filmed on the phone can be dropped into a scene. Fixes the page widening on phones (`main` min-width).

## 0.6.0 (2026-12-19)
- Video studio (page "Tạo video", or type "tạo video …" in the chat): a coordinator agent splits the request into
  3–6 segments, one agent per segment writes its scenes (the page runs them in parallel, each in its own Apps Script
  execution, with web search for facts), then the coordinator merges, fixes timing / repetition / compliance and lists
  what to check before posting. The page draws the storyboard on a canvas (title, bullets, number, compare, photo,
  call-to-action; 9:16, 16:9, 1:1; three palettes) and records an MP4 (WebM where MP4 is not available) in the
  browser. Scenes are editable; photos stay on the device; a voice-over script and a post caption are provided.
  Free providers only (Gemini, then Groq; never OpenAI); `VIDEO_DAILY_LIMIT` (default 10 per day).

## 0.5.1 (2026-12-19)
- Assistant coaches how to talk to the customer: every explanation about a customer, product, price or subsidy ends with
  "🗣 Nói với khách thế nào" (2–4 natural keigo lines with Vietnamese translation, ending in an easy next step).
- Subsidies (補助金): the assistant checks official sources at three levels (national CEV, prefecture, city) for the
  customer's area: amount for the model, conditions, deadline and budget status, who applies, net price estimate.
- Customer "Khu vực" (prefecture / city only, no street address) is sent to the assistant for subsidy lookups;
  the deal's subsidy estimate is sent too. Deal window: "Hỏi trợ lý" pre-fills a subsidy + talk-track question.

## 0.5.0 (2026-12-19)
- Rebuilt for a car sales advisor instead of an online shop: Pipeline (lead → test drive → consultation / quote →
  ordered → delivered / lost) replaces orders; Car models & reference prices (official source + date checked) replace
  products and stock; Today shows monthly deliveries vs goal, test drives in 7 days, customers to contact, upcoming
  deliveries and stalled deals; message templates are Japanese keigo (inquiry thanks, test drive, after test drive,
  quote, delivery date, after delivery); daily email lists test drives and deliveries. Data format 2; format 1 data
  is migrated on load (customers kept, orders → deals, products → models; stock and cost dropped).
- Profile (Hồ sơ): role & company, start date, products, customer language, sales process, KPI, goals, tone,
  learning needs; filled by hand or by a short interview; sent with every question.
- Assistant reworked for a new sales advisor: mentor mode for the first ~6 months (daily 5-minute lesson,
  role-play), customer messages in the customer's language (Japanese keigo) with a Vietnamese translation,
  product / price / subsidy facts only from official sources with citations, privacy reminders.
- Structured memory: type, customer, due date, done; edit / add / mark done in the Bộ nhớ panel; Sửa / Hoàn tác
  under each "Đã ghi nhớ".
- Facts taken from pasted customer messages are only proposed; the user taps Lưu to keep them.
- "Hôm nay" brief on the chat page (due tasks, follow-ups, unpaid orders, low stock, monthly goal pace) and an
  optional daily reminder email (`dailyReminder` trigger).
- Style learning: 👍 or "Sửa thành…" saves a reply as an example of the owner's tone.
- Daily backup of the memory file (14 kept). Done items and tasks 30+ days overdue leave the prompt.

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
