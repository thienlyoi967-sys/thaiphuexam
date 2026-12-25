import { icon } from '../ui.js';
import { t } from '../i18n.js';

export function render(view) {
  view.innerHTML = `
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
  </section>`;
}
