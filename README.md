# Support Sale Hani

Trợ lý bán hàng cho shop online nhỏ: **đơn hàng, khách hàng, lịch chăm sóc khách, sản phẩm & tồn kho,
mẫu tin nhắn và báo giá nhanh** (sao chép một chạm để dán vào Zalo / Messenger / Instagram).

- Giao diện: trang tĩnh trên GitHub Pages (`web/`), tiếng Việt, dùng tốt trên điện thoại.
- Đăng nhập 2 lớp: **Google** (chỉ đúng 1 tài khoản được phép) **+ mã 8 số gửi về email** (MFA).
  Phiên đăng nhập sống **đúng 48 giờ**, hết hạn là phải xác minh lại.
- Dữ liệu: file JSON riêng tư trong Google Drive của chủ, do backend Apps Script (`gas/`) đọc/ghi;
  tự sao lưu một bản mỗi ngày, giữ 14 ngày. Không có analytics hay tracker.

## Chức năng

| Trang | Làm gì |
|---|---|
| Hôm nay | Doanh thu/lợi nhuận tháng, đơn đang xử lý, khách còn nợ, khách đến hẹn chăm sóc, đơn chậm, bán chạy, sắp hết hàng |
| Đơn hàng | Tạo đơn nhiều sản phẩm, giảm giá, phí ship, tiền cọc; trạng thái Mới → Đã chốt → Đang giao → Hoàn tất / Huỷ (hoàn tất thì trừ kho và hẹn chăm sóc khách) |
| Khách hàng | Kênh liên hệ, nick, SĐT, địa chỉ, tag, ghi chú; tổng mua, lịch sử đơn, ngày hẹn chăm sóc |
| Sản phẩm | Giá bán, giá vốn, lãi/sp, tồn kho, hàng đang giữ cho đơn |
| Tin nhắn & báo giá | Báo giá nhanh → sao chép hoặc tạo đơn; mẫu tin nhắn với `{ten}`, `{shop}`, `{san_pham}`, `{tong}`, `{ma_don}`, `{da_tra}`, `{con_lai}` |
| Cài đặt & sao lưu | Tên shop, VND/JPY, số ngày hẹn chăm sóc, ngưỡng sắp hết; tải/nhập file sao lưu, xuất CSV, đăng xuất |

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
