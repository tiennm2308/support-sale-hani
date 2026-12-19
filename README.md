# Support Sale Hani

Trợ lý cho **nhân viên tư vấn bán ô tô điện** (sales advisor tại showroom ở Nhật): **pipeline khách**
(mới quan tâm → lái thử → tư vấn / báo giá → đặt xe → giao xe), lịch liên hệ lại, mẫu xe & giá tham khảo có nguồn,
tin nhắn mẫu tiếng Nhật kính ngữ, và trợ lý AI kiêm thư ký, mentor cho người mới, sales supervisor và sales consultant.
Tên hãng, mẫu xe và thông tin cá nhân không nằm trong code: người dùng tự nhập (Hồ sơ, Mẫu xe).

- Giao diện: trang tĩnh trên GitHub Pages (`web/`), tiếng Việt, dùng tốt trên điện thoại.
- Đăng nhập 2 lớp: **Google** (chỉ đúng 1 tài khoản được phép) **+ mã 8 số gửi về email** (MFA).
  Phiên đăng nhập sống **đúng 48 giờ**, hết hạn là phải xác minh lại.
- Dữ liệu: file JSON riêng tư trong Google Drive của chủ, do backend Apps Script (`gas/`) đọc/ghi;
  tự sao lưu một bản mỗi ngày, giữ 14 ngày. Không có analytics hay tracker.

## Chức năng

| Trang | Làm gì |
|---|---|
| Trợ lý AI | Chat; bản tin "☀️ Hôm nay"; bộ nhớ (khách, việc có hạn, mục tiêu); hồ sơ công việc; bài học hằng ngày cho người mới; soạn tin tiếng Nhật kèm dịch |
| Hôm nay | Giao xe / đặt xe / lái thử / khách mới trong tháng (so với mục tiêu số xe), lịch lái thử 7 ngày, khách cần liên hệ lại, giao xe sắp tới, cơ hội đứng yên > 7 ngày, pipeline theo giai đoạn |
| Pipeline | Mỗi cơ hội: khách, mẫu xe, màu / tuỳ chọn, giá tham khảo, thanh toán (tiền mặt / vay / thuê), trợ cấp ước tính, xe cũ đổi, ngày lái thử / đặt / giao; giai đoạn Mới quan tâm → Lái thử → Tư vấn / báo giá → Đã đặt · chờ giao → Đã giao xe / Không mua (giao xe thì tự hẹn hỏi thăm sau giao) |
| Khách hàng | Nguồn khách, SĐT, email / LINE, nhãn, ghi chú nhu cầu, ngày hẹn liên hệ, các cơ hội của khách |
| Mẫu xe & giá | Mẫu, cấu hình, giá tham khảo, nguồn chính thức và ngày kiểm tra (nhắc kiểm tra lại sau 30 ngày) |
| Tin nhắn mẫu | Soạn cho khách theo mẫu (お問い合わせのお礼, 試乗のご案内, 試乗のお礼, お見積り, 納車日のご案内, 納車後のご連絡) với `{ten}`, `{toi}`, `{mau_xe}`, `{ngay_lai_thu}`, `{ngay_giao}`, `{gia}`, `{ma}` |
| Tạo video | Nhập page muốn làm theo → trợ lý tìm phong cách page và trend Reels, đề xuất 3 phương án → chọn một → điều phối chia 3–8 mảng → mỗi mảng một trợ lý → ghép & kiểm tra → 4 trợ lý: giọng đọc, phân cảnh quay, âm thanh, đăng bài → thu giọng (mic của máy đang mở trang) hoặc tải giọng / nhạc, thả clip vào cảnh → dựng MP4 có tiếng. Mọi bước chạy bằng Muse khi worker trên máy Mac đang chạy, không thì Gemini |
| Cài đặt & sao lưu | Tên ký trong tin nhắn, JPY/VND, số ngày hẹn liên hệ lại; tải / nhập file sao lưu, xuất pipeline CSV, đăng xuất |

Dữ liệu cũ dạng shop (format 1: sản phẩm / đơn hàng) được tự chuyển sang dạng mới khi mở app: khách giữ nguyên,
đơn → cơ hội, sản phẩm → mẫu xe; tồn kho và giá vốn bị bỏ. Máy chủ vẫn giữ bản sao 14 ngày trước đó.

## Phát triển

```bash
npm test        # unit test logic + backend (Apps Script chạy giả lập trong Node)
npm run dev     # http://127.0.0.1:8790 — backend giả lập, nút "Dev: đăng nhập thử", mã OTP in ra terminal
```

Không cần cài package nào (Node ≥ 20). Chỉ dùng dữ liệu mẫu (giả).

## Triển khai (chủ sở hữu làm, một lần)

1. **Backend Apps Script** (tài khoản Google của chủ):
   - Tạo project mới tại script.google.com, dán `gas/Code.gs` và `gas/appsscript.json` (hoặc `clasp push` từ `gas/`).
   - Project Settings → Script Properties:
     - `ALLOWED_EMAILS` = các email được đăng nhập, cách nhau bằng dấu phẩy (ví dụ `a@gmail.com,b@gmail.com`).
       Xoá một email khỏi danh sách là phiên của email đó hết hiệu lực ngay.
     - `GOOGLE_CLIENT_ID` = OAuth client ID ở bước 2.
     - `GEMINI_API_KEY` = key **miễn phí** của Google AI Studio (aistudio.google.com/apikey → Create API key;
       không cần thẻ, không bật billing) để bật **Trợ lý AI**. Có Google Search kèm nguồn.
     - Tuỳ chọn `GROQ_API_KEY` = key **miễn phí** của Groq (console.groq.com/keys), dự phòng khi Gemini hết lượt (không tìm web).
     - Tuỳ chọn trả phí `OPENAI_API_KEY`: chỉ dùng khi hai cái trên đều hết lượt. Không đặt thì không bao giờ tốn tiền.
     - Tuỳ chọn: `GEMINI_MODEL`, `GROQ_MODEL`, `OPENAI_MODEL`, `CHAT_DAILY_LIMIT` (mặc định 150 lượt/ngày cho tất cả).
     - Tuỳ chọn `MEMORY_EMAILS`: tài khoản được lưu lịch sử và bộ nhớ. Mặc định là email **đầu tiên** trong
       `ALLOWED_EMAILS`; các tài khoản khác chat được nhưng không lưu gì.
   - Tuỳ chọn **email nhắc việc mỗi sáng**: trong trình soạn Apps Script → Triggers (⏰) → Add Trigger → hàm
     `dailyReminder`, Time-driven, Day timer, 8–9am. Chỉ gửi cho tài khoản có bộ nhớ, và chỉ khi có việc đến hạn,
     khách cần chăm sóc hoặc đơn còn nợ.
     - Lưu ý bản miễn phí: Google/Groq có thể dùng nội dung gửi lên để cải thiện dịch vụ. App không gửi số điện thoại,
       địa chỉ hay ghi chú của khách, nhưng tên sản phẩm, giá, tên khách và câu hỏi thì có.
   - Deploy → New deployment → Web app: *Execute as: Me*, *Who has access: Anyone*. Cấp quyền (gửi mail, gọi tokeninfo và OpenAI, file Drive do app tạo).
   - Đã deploy trước đó: dán `Code.gs` mới rồi Deploy → Manage deployments → Edit → *New version* (URL giữ nguyên).
   - Chép URL `/exec`.
2. **Google OAuth client** (Google Cloud Console → Credentials → OAuth client ID → Web application):
   Authorized JavaScript origins: `https://<user>.github.io`. Nếu consent screen đang ở chế độ *Testing*,
   thêm mọi email được phép vào *Test users*. Chỉ cần scope `openid email profile`.
3. **GitHub**: Settings → Secrets and variables → Actions → *Variables*: `API_URL` (URL `/exec`), `GOOGLE_CLIENT_ID`.
   Settings → Pages → Source: *GitHub Actions*. Chạy lại workflow “Test and deploy to GitHub Pages”.

Đăng xuất mọi thiết bị: chạy hàm `revokeAllSessions` trong trình soạn Apps Script.

Xem `ARCHITECTURE.md` cho sơ đồ và ranh giới bảo mật.

### Muse cho trang Tạo video (máy Mac của chủ tài khoản)

1. Cần cầu nối `~/AI-Workspace/muse-web-mcp` đã đăng nhập Muse (`.venv/bin/python server.py --login`).
2. Trên trang Tạo video bấm **Kết nối Muse**, chạy lệnh hiện ra: `node tools/muse-worker.mjs --pair <mã>` (một lần;
   mã lưu ở `~/.config/support-sale-hani/muse-worker.json`, quyền 600, không nằm trong repo).
3. Chạy `node tools/muse-worker.mjs` khi muốn Muse làm việc (không phải LaunchAgent; Ctrl+C để dừng).
4. Song song: `node tools/muse-worker.mjs --setup-slots 3`, đăng nhập Muse một lần cho mỗi slot mới theo lệnh in ra,
   rồi `node tools/muse-worker.mjs` (dùng 3 slot). Máy tắt thì các bước tự chuyển sang Gemini.

### Giọng nhân bản (máy Mac của chủ tài khoản)

Hani thu một câu mẫu (5–20 giây) bằng mic của máy đang mở trang, đánh dấu đồng ý. Máy Mac đọc lời từng cảnh bằng
giọng đó (mô hình mã nguồn mở Fun-CosyVoice3, chạy CPU, khoảng 15 giây xử lý cho mỗi giây giọng). Chỉ tiếng Nhật và
tiếng Anh. Cài một lần (khoảng 6 GB, ngoài repo):

```bash
mkdir -p ~/AI-Workspace/tools/voice-clone && cd ~/AI-Workspace/tools/voice-clone
git clone --recursive --depth 1 https://github.com/FunAudioLLM/CosyVoice.git
uv venv -p 3.10 .venv
uv pip install -p .venv/bin/python "setuptools<70" wheel numpy==1.26.4 torch==2.2.2 torchaudio==2.2.2 numba==0.60.0 llvmlite==0.43.0
uv pip install -p .venv/bin/python --no-build-isolation openai-whisper==20231117
grep -v -E "^--|deepspeed|tensorrt|onnxruntime-gpu|gradio|fastapi|uvicorn|tensorboard|^torch|grpcio" CosyVoice/requirements.txt > req-mac.txt
uv pip install -p .venv/bin/python numba==0.60.0 llvmlite==0.43.0 -r req-mac.txt "fugashi[unidic-lite]" pykakasi
cd CosyVoice && ../.venv/bin/python -c "from huggingface_hub import snapshot_download as d; d('FunAudioLLM/Fun-CosyVoice3-0.5B-2512', local_dir='pretrained_models/Fun-CosyVoice3-0.5B', allow_patterns=['cosyvoice3.yaml','llm.pt','flow.pt','hift.pt','campplus.onnx','speech_tokenizer_v3.onnx','spk2info.pt','CosyVoice-BlankEN/*'])"
```

Cần `ffmpeg` (`/usr/local/bin/ffmpeg`). Chạy worker kèm giọng: `node tools/muse-worker.mjs --voice` (một việc giọng mỗi
lúc, cạnh các slot Muse).

### Kết nối Muse (một lần)

Trên máy Mac, trong thư mục repo: `node tools/muse-worker.mjs --connect <URL /exec của Apps Script> --voice`
(trang Tạo video hiện sẵn lệnh đúng, bấm "Sao chép lệnh"). Máy Mac hiện một mã 6 số; trên web bấm "Đồng ý kết nối"
khi đúng mã. Khoá bí mật nằm lại trên máy Mac (`~/.config/support-sale-hani/muse-worker.json`, quyền 600), máy chủ
chỉ giữ hash. Những lần sau chỉ cần `node tools/muse-worker.mjs --voice`.
