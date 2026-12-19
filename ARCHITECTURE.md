# Architecture: Support Sale Hani

```mermaid
flowchart LR
  U[Người bán<br/>trình duyệt] -->|tĩnh| P[GitHub Pages<br/>web/]
  U -->|1. Google Sign-In| G[Google Identity<br/>ID token]
  U -->|2. POST JSON| A[Apps Script web app<br/>gas/Code.gs]
  A -->|tokeninfo: chữ ký, aud, email| G
  A -->|3. mã 8 số| M[(Email của tài khoản được phép)]
  A -->|đọc/ghi| D[(Drive của chủ:<br/>support-sale-hani-data.json<br/>+ bản sao 14 ngày)]
  A --> SP[(Script Properties:<br/>cấu hình, phiên đã băm,<br/>giới hạn tần suất)]
```

## Thành phần

| File | Vai trò |
|---|---|
| `web/index.html` | Khung trang, CSP chặt (chỉ Google Sign-In và Apps Script), `noindex`, `no-referrer`. |
| `web/logic.js` | Logic thuần: tổng đơn, lợi nhuận, trừ/hoàn kho, dashboard, mẫu tin, báo giá, kiểm tra file sao lưu, CSV. Chạy được cả trong Node. |
| `web/app.js` | Giao diện, màn đăng nhập (Google → mã email), đồng bộ dữ liệu với backend (tự lưu, kiểm tra phiên bản), hết hạn phiên. |
| `web/styles.css` | Giao diện, mobile-first (thanh điều hướng dưới trên điện thoại). |
| `web/config.js` | `apiUrl`, `googleClientId`; workflow ghi đè từ biến GitHub khi deploy. |
| `gas/Code.gs` | API: `config`, `start` (xác minh Google + gửi mã), `verify` (cấp phiên 48h), `status`, `load`, `save`, `logout`. |
| `gas/appsscript.json` | Web app chạy dưới quyền chủ, truy cập ẩn danh; scope `script.send_mail`, `script.external_request`, `drive.file`. |
| `tests/` | `logic.test.mjs`, `backend.test.mjs` (Code.gs chạy trong VM với dịch vụ Apps Script giả lập `gas-support.mjs`). |
| `dev-server.mjs` | Máy chủ thử cục bộ (127.0.0.1) dùng chính `Code.gs` + tài khoản giả. |

## Dữ liệu

- Toàn bộ dữ liệu bán hàng (format 2: `models`, `customers`, `deals`, `templates`; format 1 dạng shop cũ được trang tự chuyển đổi) là một file JSON trong Drive của chủ (scope `drive.file`: app chỉ thấy file nó tạo).
  Lần lưu đầu tiên mỗi ngày giữ lại bản cũ thành `support-sale-hani-backup-YYYY-MM-DD.json` (14 bản).
- Lưu có kiểm tra phiên bản (`baseVersion`): hai thiết bị sửa cùng lúc sẽ báo xung đột, không ghi đè ngầm.
- Trình duyệt chỉ giữ token phiên và ngày sao lưu gần nhất trong `localStorage`; dữ liệu bán hàng chỉ nằm trong bộ nhớ.
- Tiền: số nguyên, đơn vị VND hoặc JPY (cài đặt).

## Ranh giới bảo mật

- **Danh sách tài khoản**: `ALLOWED_EMAILS` (hoặc `ALLOWED_EMAIL` cũ) nằm trong Script Properties, không có trong repo công khai.
  Mỗi tài khoản có mã, bộ đếm sai/khoá và tối đa 5 phiên riêng; xoá khỏi danh sách là mất phiên ngay.
  Backend kiểm tra ID token qua `oauth2.googleapis.com/tokeninfo`: issuer, `aud` = `GOOGLE_CLIENT_ID`, hạn, `email_verified`.
- **MFA**: chỉ sau khi Google hợp lệ đúng tài khoản mới gửi mã 8 số tới chính email đó. Mã băm HMAC, sống 10 phút,
  dùng một lần; sai 5 lần khoá 15 phút; gửi lại sau 60 giây, tối đa 5 mã/giờ; tối đa 30 lần thử đăng nhập/giờ.
  Mã không bao giờ trả về trình duyệt hay ghi log.
- **Phiên**: token ngẫu nhiên 128-bit ×2, server chỉ lưu SHA-256; hết hạn cố định 48 giờ (không gia hạn); tối đa 5 phiên;
  đăng xuất xoá phiên trên server. Frontend tự khoá khi đến hạn và giữ thay đổi chưa lưu để lưu sau khi đăng nhập lại.
- Mọi thao tác dữ liệu đều cần phiên hợp lệ. Backend kiểm tra hình dạng dữ liệu và giới hạn 5 MB.
- Nội dung người dùng luôn được escape khi hiển thị; file sao lưu nhập vào được làm sạch (`parseBackup`).

## Trợ lý AI (chatbot)

- Trang mặc định sau khi đăng nhập. Trình duyệt gửi `op: chat` gồm câu hỏi mới, tốc độ (`mode`) và
  `chatContext(S)` (logic.js): tên ký, thống kê tháng (giao / đặt / lái thử / khách mới), mẫu xe & giá tham khảo (có nguồn,
  ngày kiểm tra), 60 cơ hội gần nhất (giai đoạn, mẫu xe, ngày, giá, thanh toán), khách (tên, khu vực tỉnh / thành phố để tra trợ cấp, nguồn, nhãn, tình trạng) và
  mẫu tin nhắn; tối đa 24.000 ký tự. **Không gửi** số điện thoại, email / LINE, ghi chú của khách hay ghi chú cơ hội.
- **Vai trò**: "Hani Assistant" = thư ký ảo + Sales Supervisor + Sales Consultant (hướng dẫn hệ thống trong `Code.gs`).
- **Bộ nhớ chỉ cho tài khoản chính (Hani)**: `MEMORY_EMAILS` (mặc định là email **đầu tiên** trong `ALLOWED_EMAILS`).
  File Drive riêng `support-sale-hani-chat-<hash>.json` (format 3, tách khỏi dữ liệu bán hàng) chứa:
  - `messages`: lịch sử chat (1000 tin; 19 lượt gần nhất làm ngữ cảnh);
  - `profile`: **hồ sơ công việc** (chức danh, ngày bắt đầu, mẫu xe phụ trách, khách thường gặp, ngôn ngữ với khách,
    quy trình bán, KPI, mục tiêu số xe giao / tháng, giao xe, bảo hành, vay / thuê / trợ cấp, giọng văn, điều cấm nói, điều đang cần học), luôn gửi kèm mọi câu hỏi; người dùng tự điền hoặc để trợ lý phỏng vấn;
  - `memory`: mục nhớ `{id, type (khach/viec/muctieu/sothich/quytac/khac), customer, due, status (active/pending/done)}`;
  - `styles`: tối đa 30 **mẫu tin đã duyệt** (👍 hoặc "Sửa thành…"), 8 mẫu mới nhất gửi kèm để trợ lý học giọng văn.
  Mô hình sửa bộ nhớ bằng khối `<<<NHỚ` ở cuối câu trả lời: `+` thêm, `?` **đề xuất** (điều lấy từ tin nhắn khách dán
  vào; chỉ có hiệu lực khi người dùng bấm Lưu), `~` sửa, `✓` xong, `-` bỏ, `#` cập nhật hồ sơ. Server tách khối ra,
  kiểm tra (loại, ngày, trường hồ sơ hợp lệ) rồi lưu. Mục chờ duyệt, mục đã xong quá 30 ngày và việc quá hạn 30 ngày
  không gửi cho mô hình nữa (vẫn nằm trong file). Mỗi câu "📌 Đã ghi nhớ" có Sửa / Hoàn tác.
  **Sao lưu**: lần lưu đầu mỗi ngày giữ bản cũ thành `…-backup-YYYY-MM-DD.json`, giữ 14 bản (giống dữ liệu bán hàng).
  **Bản tin "Hôm nay"** trên trang chat (`L.brief`): việc đến hạn / quá hạn, 3 ngày tới, khách cần chăm sóc, đơn còn nợ,
  hàng sắp hết, tiến độ mục tiêu tháng. **Email nhắc việc** `dailyReminder()` khi chủ script thêm trigger hằng ngày;
  không có gì cần nhắc thì không gửi.
  Tài khoản khác vẫn chat được nhưng **server không đọc, không ghi gì** (mọi thao tác bộ nhớ trả `remember:false`):
  trang tự gửi vài lượt gần nhất để giữ mạch, tải lại là mất. Không có gì bị xoá tự động.
  File nằm trong Drive của chủ script (người deploy), nên về kỹ thuật chủ script mở được trong Drive.
- **Tốc độ**: Instant (suy nghĩ tối thiểu, không tìm web, chỉ dữ liệu của người dùng), Normal (suy nghĩ ít, có tìm web),
  Deep thinking (suy nghĩ nhiều, có tìm web, trả lời dài hơn). Lựa chọn lưu trong `localStorage`.
- **Có nguồn**: hướng dẫn bắt buộc ghi nguồn dữ liệu bán hàng dạng `[Mẫu xe: …]`, `[Cơ hội: …]`, `[Khách: …]`;
  giá, trợ cấp, thông số ngoài dữ liệu phải từ nguồn chính thức qua tìm kiếm web, link nguồn (`url_citation`) hiện dưới câu trả lời (chỉ http/https).
  Thuật ngữ chuyên môn giữ nguyên, kèm giải nghĩa tiếng Việt trong ngoặc.
- **Mô hình** (thử lần lượt, cái nào có key): Gemini (Google AI Studio free tier; `gemini-3.5-flash` rồi
  `gemini-2.5-flash`; Google Search grounding → `groundingChunks` thành nguồn; thinking theo tốc độ) → Groq
  (free tier, `openai/gpt-oss-120b`, không tìm web) → OpenAI (trả phí, chỉ khi chủ thêm key). 429/5xx/lỗi thì sang cái
  sau; tất cả lỗi thì báo `CHAT_BUSY` và không lưu lượt hỏi đó.
- Apps Script kiểm tra phiên, độ dài, trần `CHAT_DAILY_LIMIT`; key chỉ nằm trong Script Properties (gửi qua header).
- Bot không có công cụ nào ngoài tìm web: không sửa dữ liệu, không gửi tin. Tin nhắn khách và trang web là dữ liệu,
  không phải lệnh. Test và `npm run dev` dùng AI giả; không bao giờ gọi API thật.

## Build, deploy, test

- `npm test`: unit test logic và backend. CI chạy test trước khi deploy.
- Push lên `main` → GitHub Actions ghi `web/config.js` từ biến `API_URL`, `GOOGLE_CLIENT_ID` → deploy Pages.
- Backend Apps Script do chủ deploy (xem README). AI không chạy `clasp push/deploy`.

## Tạo video (`gas/Video.gs`, `web/video.js`)

- `videoPlan` (điều phối): yêu cầu + khổ + độ dài + ngôn ngữ + mẫu xe đã chọn (`videoContext`, không có dữ liệu khách) + HỒ SƠ
  → `brief` với 3–6 mảng (vai trò, việc, số giây, số cảnh). Đếm 1 video vào `VIDEO_DAILY_LIMIT` (mặc định 10/ngày).
  Job lưu ở Script Properties `SSH_VID_<id>` (chủ = hash email, hết hạn 6 giờ, dọn khi tạo job mới).
- `videoSegment` (mỗi mảng một trợ lý): trang gọi các mảng **song song**, mỗi lệnh là một lần chạy Apps Script riêng; trợ lý
  chỉ làm việc của mảng mình, được tìm web (nguồn lấy từ grounding). Mỗi mảng chạy tối đa 3 lần. Kết quả `SSH_VID_<id>_s<i>`.
- `videoFinal` (điều phối): đọc mọi mảng, ghép, bỏ trùng, chỉnh thời lượng, cảnh cuối là kêu gọi, kiểm tra quy tắc
  (không hứa ngoài chính sách, số trợ cấp là ước tính, không thông tin khách) → storyboard + `checks` + `warnings` + `post`.
  Xoá dữ liệu job sau khi xong. Mọi cảnh được làm sạch phía máy chủ (kiểu cảnh trong danh sách cho phép, 2–8 giây, độ dài chữ).
- Chỉ dùng nhà cung cấp miễn phí (Gemini, rồi Groq); không bao giờ dùng OpenAI cho video.
- Trình duyệt: `SSHVideo.play` vẽ từng khung lên canvas (1080×1920, 1920×1080 hoặc 1080×1080) và ghi bằng
  `MediaRecorder` (`canvas.captureStream(30)`), MP4 H.264 nếu trình duyệt hỗ trợ, nếu không thì WebM. Ảnh người dùng thêm
  chỉ là blob URL trên máy. Video không có tiếng; kịch bản lồng tiếng tải về dạng .txt. CSP thêm `blob:` cho `img-src`
  và `media-src`. Canvas được giữ ngoài `render()` và gắn lại sau mỗi lần vẽ trang để việc ghi không bị ngắt.

## Muse trước, Gemini dự phòng (`gas/Trend.gs`, `tools/muse-worker.mjs`)

- Mỗi bước video (`research`, `plan`, `segment`, `final`, `crew`) gồm `prep` (kiểm tra, đếm hạn mức, soạn prompt) và
  `finish` (làm sạch JSON, lưu kết quả). `videoRun_` chọn engine: `auto` (mặc định) = Muse nếu worker đã gọi
  `next` / `ping` trong 3 phút gần nhất, không thì Gemini → Groq; `muse` / `gemini` để ép.
- Muse: `prep` chạy ngay, việc vào hàng đợi `SSH_VR_<taskId>` (chia khối 8 KB vì Script Property tối đa 9 KB; giữ 6
  giờ). Trang hỏi `videoTaskGet` mỗi 4 giây. Việc chờ hết hạn khi máy Mac im lặng 2 phút hoặc sau 30 phút; việc Muse
  đang làm hết hạn sau 9 phút. Hết hạn hoặc lỗi → trang chạy lại bước đó với `engine: gemini`.
- Worker (`op: videoWorker`, không cần phiên đăng nhập): xác thực bằng mã ghép 64 hex (`videoWorkerPair` tạo, chỉ lưu
  hash SHA-256, so sánh thời gian hằng). `next` nhận việc cũ nhất (khoá script, mỗi việc chỉ giao một lần), `done`
  gửi câu trả lời của Muse → `finish` của bước; nếu Muse không trả JSON, một mô hình miễn phí chỉ chuyển câu trả lời
  sang JSON (không tìm web, không thêm thông tin). `fail` → lỗi, trang chuyển sang Gemini.
- Worker chạy trên máy Mac, gọi `muse-web-mcp/server.py --ask` (Chrome profile riêng đã đăng nhập; worker không đọc
  cookie / token). Mỗi slot là một profile (`MUSE_CONFIG`), nên nhiều việc chạy song song thật. Không ghi prompt hay
  câu trả lời vào log.
- Âm thanh: `SSHVideo.play` nhận `audio: {voice, music, musicVolume}` (AudioBuffer), nối qua Web Audio vào loa và vào
  `MediaStreamDestination`; track âm thanh được thêm vào luồng canvas trước khi ghi (MP4 AAC hoặc WebM Opus). Đồng hồ
  vẽ hình theo `AudioContext.currentTime` để hình và tiếng khớp. Thu giọng dùng `getUserMedia` của máy đang mở trang.

## Giọng nhân bản (`gas/Voice.gs`, `tools/voice_clone.py`)

- `videoVoiceSample`: mẫu giọng của chính người dùng (base64 ≤ 200 000 ký tự, 4–30 giây, MIME âm thanh), bắt buộc
  `consent: true`; lưu chia khối trong Script Properties theo hash email (`SSH_VS_…`), xoá bằng `delete: true`.
- Bước `tts` có `mac: true`: luôn vào hàng đợi, không bao giờ chạy bằng API. Chỉ nhận khi worker gọi `next` với
  `tts: true` (slot giọng gọi `only: 'tts'`; các slot Muse không nhận). Worker lấy mẫu bằng `action: 'sample'`,
  đổi sang WAV 16 kHz (ffmpeg), chạy `voice_clone.py` (Fun-CosyVoice3: `inference_cross_lingual` hoặc `inference_instruct2`
  với các instruction có sẵn của mô hình), mã hoá từng cảnh AAC 40 kbps, gửi `done`.
- Kết quả âm thanh để trong CacheService (khối 90 000 ký tự, 6 giờ), không trong Script Properties. Việc `tts` hết hạn
  sau 40 phút. Trang giải mã từng đoạn, đặt đoạn của cảnh n tại `start + 0.15 s` (`voicePlacement`), cộng vào một
  AudioBuffer làm giọng đọc rồi ghép vào MP4 như giọng thu thật.
- Trợ lý Giọng đọc trả thêm `kana` (katakana, `[breath]`, `<strong>`), `style`, `speed` cho từng câu; script chỉ giữ
  các thẻ mô hình hiểu. Thiếu kana thì fugashi / pykakasi chuyển.
