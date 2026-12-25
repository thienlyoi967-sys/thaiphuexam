# THAIPHU EXAM

**Học thông minh – Giải bài nhanh – Tiến bộ mỗi ngày!**

Website học tập với AI cho học sinh: giải bài tập từng bước, gia sư AI, lịch sử, cài đặt và trang quản trị. Giao diện dùng được trên điện thoại và máy tính, hỗ trợ tiếng Việt và tiếng Anh, có 3 giao diện màu.

Công nghệ: HTML, CSS, JavaScript thuần; máy chủ Node.js; cơ sở dữ liệu SQLite. Không cần cài thêm thư viện (`npm install`).

---

## 1. Chạy trên máy tính

Cần **Node.js 22.13 trở lên** (nên dùng bản 24): https://nodejs.org

1. Giải nén, mở cửa sổ lệnh trong thư mục `thaiphu-exam`.
2. Tạo tệp cấu hình:
   - macOS/Linux: `cp .env.example .env`
   - Windows: `copy .env.example .env`
3. Mở tệp `.env` và điền:
   - Key AI, ví dụ `ANTHROPIC_API_KEY` (xem mục 2).
   - `ADMIN_PASSWORD`: mật khẩu quản trị mạnh, ít nhất 8 ký tự.
4. Chạy: `npm start`
5. Mở http://localhost:3000

Đăng nhập quản trị bằng `ADMIN_EMAIL` và `ADMIN_PASSWORD`, rồi vào **Quản trị → Cấu hình AI → Kiểm tra kết nối**.

Mật khẩu trong `.env` chỉ dùng khi tạo tài khoản quản trị lần đầu. Muốn đổi về sau, hãy vào **Cài đặt**.

## 2. API AI

API key chỉ nằm trong `.env` trên máy chủ, không gửi xuống trình duyệt.

| Lựa chọn | Cần điền | Ghi chú |
|---|---|---|
| Claude (khuyên dùng) | `ANTHROPIC_API_KEY` | Lấy tại https://console.anthropic.com. Trả phí theo lượng dùng. |
| OpenAI hoặc dịch vụ tương thích | `OPENAI_API_KEY`, `AI_MODEL` (thêm `OPENAI_BASE_URL` nếu dùng dịch vụ khác) | Phải chọn model đọc được ảnh. Đọc kỹ điều khoản về người dùng nhỏ tuổi. |

### Dùng Google Gemini

Điều khoản Gemini API cấm dùng trong ứng dụng hướng tới, hoặc có thể được truy cập bởi, người dưới 18 tuổi: https://aistudio.google.com/docs/terms. Vì vậy **không dùng Gemini cho học sinh THCS/THPT**; công tắc bên dưới không thay đổi điều đó. Vi phạm có thể khiến key bị khóa.

Nếu mọi người dùng đều từ 18 tuổi (ví dụ bạn tự thử trên máy mình), điền trong `.env`:

```
GEMINI_API_KEY=key_cua_ban
GEMINI_CHI_NGUOI_TU_18=1
AI_PROVIDER=gemini
```

Khi bật, trang đăng ký yêu cầu xác nhận đủ 18 tuổi. Đây chỉ là tự khai, không phải xác minh.

Người đăng ký tài khoản API phải đủ điều kiện theo điều khoản của nhà cung cấp (thường là từ 18 tuổi).

`DAILY_AI_LIMIT` giới hạn số lượt AI mỗi học sinh mỗi ngày để kiểm soát chi phí. Nên đặt thêm hạn mức chi tiêu trong tài khoản API.

## 3. Trước khi cho học sinh sử dụng

**Đã có sẵn:**
- Thông báo người học đang dùng AI, không phải người thật.
- Nút **Báo cáo** trên câu trả lời và mục xử lý báo cáo trong trang quản trị.
- Lời nhắc hệ thống yêu cầu nội dung phù hợp lứa tuổi.
- Trang hướng dẫn an toàn, ô xác nhận phụ huynh đồng ý khi đăng ký.
- Xóa lịch sử, xóa tài khoản.

**Bạn (đơn vị vận hành) cần làm thêm:**
- Xác minh độ tuổi và lấy đồng ý của cha mẹ hoặc người giám hộ theo cách kiểm chứng được. Ô tích khi đăng ký **chưa phải** xác minh.
- Đăng chính sách quyền riêng tư và cam kết tuân thủ pháp luật lên website (sửa `public/js/pages/about.js`).
- Theo dõi báo cáo thường xuyên, có người chịu trách nhiệm xử lý.
- Nếu dùng Claude, đọc hướng dẫn cho tổ chức phục vụ người chưa thành niên: https://support.claude.com/en/articles/9307344 (nếu Anthropic cung cấp lời nhắc an toàn trẻ em, thêm vào hàm `baseRules` trong `src/ai.js`).
- Nếu dùng OpenAI, đọc https://developers.openai.com/api/docs/guides/safety-checks/under-18-api-guidance (dữ liệu trẻ dưới 13 tuổi yêu cầu bật chế độ không lưu dữ liệu).
- Ở Việt Nam, Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15 và Nghị định 356/2025/NĐ-CP có hiệu lực từ 01/01/2026, có quy định riêng cho dữ liệu trẻ em; Nghị định 330/2026/NĐ-CP quy định xử phạt. Nên hỏi người am hiểu pháp luật.

## 4. Camera và OCR

- Camera chỉ hoạt động trên `https://` hoặc `http://localhost`. Mở bằng địa chỉ IP qua `http://` sẽ không dùng được camera (vẫn chọn ảnh được).
- **Quét bằng AI**: đọc tốt công thức, có tính lượt AI.
- **Quét trên máy**: dùng Tesseract.js (tiếng Việt + Anh), tải bộ nhận dạng từ `cdn.jsdelivr.net` ở lần đầu; không tốn lượt AI, hợp với chữ in.
- Công thức toán hiển thị bằng KaTeX, cũng tải từ `cdn.jsdelivr.net`.

## 5. Đưa lên mạng

Cần máy chủ chạy Node.js liên tục và có ổ đĩa lưu lâu dài (VPS hoặc dịch vụ hỗ trợ Docker). Dịch vụ chỉ lưu web tĩnh sẽ không chạy được.

Đặt `TRUST_PROXY=1` khi chạy sau Nginx hoặc proxy. Cấu hình Nginx mẫu (thêm HTTPS, ví dụ bằng Certbot):

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_buffering off;
    proxy_read_timeout 200s;
    client_max_body_size 8m;
}
```

Docker:

```sh
docker build -t thaiphu-exam .
docker run -d --restart unless-stopped -p 127.0.0.1:3000:3000 \
  --env-file .env -e TRUST_PROXY=1 -v thaiphu-data:/app/data thaiphu-exam
```

**Sao lưu:** dừng máy chủ rồi chép cả thư mục `data/` (chứa tài khoản, lịch sử, ảnh).

## 6. Cấu trúc mã nguồn

```
server.js            Máy chủ
src/                 Cấu hình, cơ sở dữ liệu, đăng nhập, gọi AI
src/routes/          API tài khoản, học tập, quản trị
public/              Giao diện: index.html, css/, js/, assets/
```

## 7. Kiểm thử và giới hạn

**Đã kiểm thử** bằng máy chủ AI giả lập: đăng ký/đăng nhập, giải bài, camera giả lập, tải ảnh, chat, lịch sử, cài đặt, quản trị, bảo mật cơ bản và bố cục điện thoại (trên Chrome).

**Chưa kiểm thử:**
- API AI thật.
- Quét chữ trên máy (Tesseract.js) và KaTeX tải từ CDN thật.
- iPhone/Safari và camera thật.
- Build Docker và cấu hình Nginx mẫu.

**Giới hạn hiện tại:**
- Quên mật khẩu: quản trị viên cấp lại (chưa gửi email).
- Nhắc giờ học chỉ hoạt động khi trang web đang mở.
- SQLite phù hợp một máy chủ, quy mô trường/lớp.
