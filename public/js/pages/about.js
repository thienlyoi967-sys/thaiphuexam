import { icon } from '../ui.js';
import { t } from '../i18n.js';

export function render(view) {
  view.innerHTML = `
  <header class="page-head"><span class="head-icon">${icon('info')}</span><div><h1>${t('Giới thiệu')}</h1><p>Thaiphu Exam – ${t('Nền tảng học tập AI')}</p></div></header>
  <div class="cards">
    <section class="panel"><h3>${icon('cap')} ${t('Dành cho ai?')}</h3><p>${t('Thaiphu Exam hỗ trợ học sinh Tiểu học, THCS, THPT, sinh viên và người tự học.')}</p></section>
    <section class="panel"><h3>${icon('bolt')} ${t('Bạn làm được gì?')}</h3>
      <ul><li>${t('Giải bài từ đề nhập tay, ảnh chụp hoặc ảnh tải lên.')}</li><li>${t('Quét chữ tiếng Việt và tiếng Anh bằng OCR.')}</li><li>${t('Hỏi đáp và học cùng Gia sư AI.')}</li><li>${t('Lưu, tìm và giải lại bài tập trên mọi thiết bị.')}</li></ul></section>
    <section class="panel"><h3>${icon('shield')} ${t('An toàn & quyền riêng tư')}</h3>
      <ul>${[
        'Bạn đang trò chuyện với trí tuệ nhân tạo (AI), không phải người thật.',
        'Đề bài, ảnh và tin nhắn được gửi tới dịch vụ AI do quản trị viên chọn để tạo câu trả lời.',
        'Đừng gửi địa chỉ, số điện thoại, ảnh khuôn mặt, giấy tờ hay bí mật của bản thân và người khác.',
        'Thấy câu trả lời sai hoặc không phù hợp, hãy bấm "Báo cáo" để quản trị viên xem lại.',
        'Trong Cài đặt, bạn có thể tắt lưu lịch sử, xóa lịch sử hoặc xóa tài khoản.',
        'Nếu đang gặp nguy hiểm, hãy nói ngay với người lớn tin cậy và gọi 111 (bảo vệ trẻ em) hoặc 115 (cấp cứu).'
      ].map((line) => `<li>${t(line)}</li>`).join('')}</ul></section>
    <section class="panel"><h3>${icon('target')} ${t('Học đúng cách')}</h3><p>${t('Hãy tự làm trước, sau đó đối chiếu với lời giải. AI có thể nhầm lẫn, vì vậy hãy hỏi thầy cô khi còn nghi ngờ.')}</p></section>
  </div>`;
}
