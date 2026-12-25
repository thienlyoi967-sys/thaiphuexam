import { $, $$, esc, icon, toast, modal, confirmDialog, fmtDate, subjectInfo } from '../ui.js';
import { t } from '../i18n.js';
import { state, api, store, requireLogin } from '../core.js';
import { createChat } from '../chat.js';

const POPULAR = ['math', 'physics', 'chemistry', 'literature', 'english', 'history', 'biology', 'geography', 'informatics'];

export function render(view, params) {
  let subject = params.get('subject') || store.get('tp_tutor_subject') || 'auto';

  view.innerHTML = `
  ${state.user ? '' : `<div class="notice"><span>${t('Hãy đăng nhập trước khi đặt câu hỏi cho Gia sư AI.')}</span><button type="button" class="btn small" data-login>${t('Đăng nhập')}</button></div>`}
  <div class="split tutor-grid">
    <div class="tutor-side">
      <div class="tutor-hero">
        <img src="/assets/bot-tutor.webp" alt="">
        <div><h1>${t('Gia sư')} <span>AI</span></h1><p class="hand">${t('Hỏi bất cứ điều gì, mình luôn ở đây để giúp bạn!')}</p></div>
      </div>
      <section class="panel tutor-subjects">
        <h3>⭐ ${t('Các môn học phổ biến')}</h3>
        <div class="subjects">${POPULAR.map((id) => { const [, label, ic] = subjectInfo(id); return `<button type="button" data-subject="${id}">${icon(ic)}<span>${t(label)}</span></button>`; }).join('')}</div>
      </section>
      <section class="panel tutor-highlights">
        <h3>⚡ ${t('Tính năng nổi bật')}</h3>
        <div class="highlights">
          ${[['chat', 'Trò chuyện tự nhiên như với gia sư thật'], ['bolt', 'Giải thích chi tiết, dễ hiểu'], ['chart', 'Hướng dẫn phương pháp học hiệu quả'], ['target', 'Trả lời nhanh, đúng trọng tâm']]
            .map(([ic, text]) => `<div>${icon(ic)}<span>${t(text)}</span></div>`).join('')}
        </div>
      </section>
    </div>
    <section class="panel chat-panel">
      <header>
        <h3>${icon('chat')} ${t('Trò chuyện với Gia sư AI')}</h3>
        <span class="status ${state.aiReady ? 'on' : 'off'}">${state.aiReady ? 'Online' : t('Chưa cấu hình')}</span>
        <button type="button" class="icon-btn" data-new title="${t('Cuộc trò chuyện mới')}" aria-label="${t('Cuộc trò chuyện mới')}">${icon('plus')}</button>
        <button type="button" class="icon-btn" data-list title="${t('Các cuộc trò chuyện')}" aria-label="${t('Các cuộc trò chuyện')}">${icon('list')}</button>
      </header>
      <div class="chat"></div>
    </section>
  </div>
  <p class="disclaimer">${t('Bạn đang dùng trí tuệ nhân tạo (AI), không phải người thật. AI có thể nhầm lẫn, hãy kiểm tra lại các kết quả quan trọng.')}</p>`;

  if (!state.user) $('[data-login]', view).onclick = () => requireLogin();

  const chat = createChat($('.chat', view), {
    kind: 'tutor',
    getSubject: () => subject,
    greeting: 'Xin chào! 👋\n\nMình là **Gia sư AI** của Thaiphu Exam! Bạn có thể hỏi mình về bài tập, kiến thức hoặc nhờ giải thích bài học nhé!',
    suggestions: ['Giải phương trình bậc 2', 'Công thức Vật lý chuyển động', 'Cách làm bài Văn nghị luận', 'Phân biệt thì hiện tại hoàn thành và quá khứ đơn']
  });

  function select(id) {
    subject = id;
    store.set('tp_tutor_subject', id);
    $$('[data-subject]', view).forEach((b) => b.setAttribute('aria-pressed', b.dataset.subject === id));
  }
  $$('[data-subject]', view).forEach((b) => {
    b.onclick = () => select(subject === b.dataset.subject ? 'auto' : b.dataset.subject);
  });
  select(subject);

  async function open(id) {
    try {
      const conversation = await chat.load(id);
      if (conversation) select(conversation.subject);
    } catch (err) { toast(err.message, 'error'); }
  }

  $('[data-new]', view).onclick = () => chat.reset();
  $('[data-list]', view).onclick = async () => {
    if (!requireLogin()) return;
    let items;
    try { ({ items } = await api('/api/conversations?kind=tutor')); } catch (err) { return toast(err.message, 'error'); }
    const m = modal({
      title: t('Các cuộc trò chuyện'),
      html: items.length
        ? `<ul class="conv-list">${items.map((c) => `<li data-id="${c.id}"><button type="button" class="conv"><b>${esc(c.title)}</b><small>${t(subjectInfo(c.subject)[1])} · ${fmtDate(c.updatedAt)}</small></button><button type="button" class="icon-btn" data-del aria-label="${t('Xóa')}">${icon('trash')}</button></li>`).join('')}</ul>`
        : `<p class="empty">${t('Chưa có cuộc trò chuyện nào.')}</p>`
    });
    $$('li', m.el).forEach((li) => {
      const id = Number(li.dataset.id);
      $('.conv', li).onclick = () => { m.close(); open(id); };
      $('[data-del]', li).onclick = async () => {
        if (!(await confirmDialog(t('Xóa cuộc trò chuyện này?'), 'Xóa'))) return;
        try {
          await api(`/api/conversations/${id}`, { method: 'DELETE' });
          li.remove();
          if (chat.conversationId === id) chat.reset();
        } catch (err) { toast(err.message, 'error'); }
      };
    });
  };

  return () => chat.destroy();
}
