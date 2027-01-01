import { $, icon } from '../ui.js';
import { t } from '../i18n.js';
import { state, store } from '../core.js';
import { teacherInfo } from './teacher.js';

export function render(view) {
  let alive = true;
  view.innerHTML = `
  <div class="stack" data-alerts hidden></div>
  <section class="hero">
    <div class="hero-text">
      <h1>Thaiphu <span>Exam</span></h1>
      <p class="slogan">${t('Học thông minh – Giải bài nhanh – Tiến bộ mỗi ngày!')}</p>
      <p class="hero-note"><b>⚡</b> ${t('AI đồng hành cùng bạn trên hành trình học tập!')}</p>
    </div>
    <div class="hero-art" aria-hidden="true">
      <img class="bot" src="/assets/bot-home.webp" alt="">
      <img class="tile pi" src="/assets/tile-pi.webp" alt="">
      <img class="tile atom" src="/assets/tile-atom.webp" alt="">
      <img class="tile book" src="/assets/tile-book.webp" alt="">
    </div>
  </section>

  <section class="feature-cards">
    <a class="fcard blue" href="#/giai-bai-tap">
      <span class="pill">${t('Giải bài tập nhanh chóng')}</span>
      <h2>${t('Giải bài tập')}</h2>
      <p>${t('Chụp ảnh, quét đề hoặc nhập câu hỏi để nhận lời giải chi tiết từ AI.')}</p>
      <span class="btn">${icon('camera')} ${t('Bắt đầu ngay')} ${icon('arrow')}</span>
      <img src="/assets/art-solve.webp" alt="">
    </a>
    <a class="fcard purple" href="#/gia-su">
      <span class="pill">${t('Học có người đồng hành')}</span>
      <h2>${t('Gia sư AI')}</h2>
      <p>${t('Đặt câu hỏi, nhận giải thích chi tiết và ôn tập hiệu quả cùng Gia sư AI.')}</p>
      <span class="btn">${icon('users')} ${t('Trò chuyện ngay')} ${icon('arrow')}</span>
      <img src="/assets/art-tutor.webp" alt="">
    </a>
  </section>

  <section class="panel tools">
    <h3>${t('Công cụ hỗ trợ học tập')}</h3>
    <a href="#/giai-bai-tap?tab=camera&open=1">${icon('camera')}<span><b>${t('Chụp ảnh')}</b>${t('bài tập')}</span></a>
    <a href="#/giai-bai-tap?tab=scan">${icon('scan')}<span><b>${t('Quét đề')}</b>(Scan / OCR)</span></a>
    <a href="#/giai-bai-tap?tab=chat">${icon('chat')}<span><b>${t('Chat với AI')}</b>${t('hỏi đáp mọi lúc')}</span></a>
  </section>

  <section class="panel tools kh-home">
    <h3>${t('Học cùng thầy cô')}</h3>
    <a href="#/khoa-hoc">${icon('book')}<span><b>${t('Khóa học')}</b>${t('bài giảng của giáo viên')}</span></a>
    <a href="#/thanh-tich">${icon('trophy')}<span><b>${t('Thành tích')}</b>${t('giấy khen của bạn')}</span></a>
    <a href="#/lop-hoc">${icon('users')}<span><b>${t('Lớp học')}</b>${t('đề thi của lớp')}</span></a>
    <a href="#/bai-tap">${icon('task')}<span><b>${t('Bài tập')}</b>${t('thầy cô giao')}</span></a>
    <a href="#/tin-nhan">${icon('chat')}<span><b>${t('Tin nhắn')}</b>${t('với giáo viên')}</span></a>
    <a href="#/thu-vien">${icon('folder')}<span><b>${t('Thư viện')}</b>${t('tài liệu học tập')}</span></a>
  </section>`;

  // Báo cho quản trị viên có giáo viên chờ duyệt, và cho học sinh có giấy khen mới.
  if (state.user) {
    teacherInfo().then((info) => {
      if (!alive) return;
      const alerts = [];
      if (info.pending) alerts.push(['#/quan-tri?tab=teachers', 'cap', `${info.pending} ${t('giáo viên đang chờ bạn xác thực.')}`]);
      if (info.latestCert > Number(store.get(`tp_cert_${state.user.id}`, 0))) alerts.push(['#/thanh-tich', 'trophy', t('Bạn vừa nhận được giấy khen mới. Bấm để xem.')]);
      const box = $('[data-alerts]', view);
      box.hidden = !alerts.length;
      box.innerHTML = alerts.map(([href, ic, text]) => `<a class="notice" href="${href}"><span>${icon(ic)} ${text}</span>${icon('right')}</a>`).join('');
    }).catch(() => {});
  }
  return () => { alive = false; };
}
