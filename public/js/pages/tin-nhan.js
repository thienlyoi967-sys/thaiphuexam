// Tin nhắn riêng giữa giáo viên và học sinh: danh sách, cuộc trò chuyện (tự cập nhật), gửi ảnh/PDF, báo cáo.
import { $, $$, esc, icon, toast, modal, formDialog, confirmDialog, fmtDate } from '../ui.js';
import { t } from '../i18n.js';
import { api, state } from '../core.js';
import { ACCEPT, uploadFile, chooseFiles, fileButton, fileIcon, bindFiles } from '../tep.js';

const ROLE = { teacher: 'Giáo viên', student: 'Học sinh' };
const loading = () => `<p class="center"><span class="typing"><i></i><i></i><i></i></span></p>`;
const failed = (message) => `<p class="form-error" role="alert">${esc(message)}</p>`;
const isImage = (name) => /\.(png|jpe?g|webp)$/i.test(name);
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const changed = () => window.dispatchEvent(new Event('tp:notes')); // cập nhật số chưa đọc trên menu

const bubble = (m, mine, name = '') => `<div class="msg${mine ? ' user' : ''}" data-id="${m.id}"><div class="bubble">
  ${name ? `<b class="tn-from">${esc(name)}</b>` : ''}
  ${m.file ? (isImage(m.file.name)
    ? `<button type="button" class="tn-img" data-file="${m.file.id}" data-name="${esc(m.file.name)}" data-size="${m.file.size}" aria-label="${esc(m.file.name)}"><img src="/api/tep/${m.file.id}" alt="${esc(m.file.name)}" loading="lazy"></button>`
    : fileButton(m.file)) : ''}
  ${m.body ? `<p>${esc(m.body)}</p>` : ''}
  <time>${fmtDate(m.at)}</time></div></div>`;

export function render(view, params) {
  const ctx = { alive: true, timers: [] };
  const id = params.get('id') || '';
  const reports = id === 'bao-cao';
  const threadId = reports ? 0 : Number(id) || 0;
  view.innerHTML = `<div class="tn" data-open="${threadId || (reports && params.get('r')) ? 1 : 0}">
    <section class="panel tn-side">
      <header><h3>${icon('chat')} ${t('Tin nhắn')}</h3><button type="button" class="btn small" data-new>${icon('plus')} ${t('Tin mới')}</button></header>
      <div class="tabs tn-tabs" hidden><a href="#/tin-nhan" aria-selected="${!reports}">${t('Trò chuyện')}</a><a href="#/tin-nhan?id=bao-cao" aria-selected="${reports}">${t('Báo cáo')} <b data-nreport></b></a></div>
      <div data-list>${loading()}</div>
      <small class="tn-note">${icon('lock')} ${t('Chỉ giáo viên và học sinh cùng lớp hoặc khóa nhắn được cho nhau. Email không hiển thị. Quản trị viên chỉ đọc khi có báo cáo.')}</small>
    </section>
    <section class="panel tn-main" data-main><p class="empty">${icon('chat')}<br>${t('Chọn một cuộc trò chuyện hoặc bấm “Tin mới”.')}</p></section>
  </div>`;

  $('[data-new]', view).onclick = () => newChat(ctx);
  const list = () => threadList(view, ctx, { threadId, reports, report: Number(params.get('r')) || 0 });
  list().catch((err) => { if (ctx.alive) $('[data-list]', view).innerHTML = failed(err.message); });
  if (!reports) ctx.timers.push(setInterval(() => { if (document.visibilityState === 'visible') list().catch(() => {}); }, 12_000));
  if (threadId) conversation(view, ctx, threadId, list).catch((err) => { if (ctx.alive) $('[data-main]', view).innerHTML = `${backLink()}${failed(err.message)}`; });
  if (reports && params.get('r')) reportView(view, ctx, Number(params.get('r'))).catch((err) => { if (ctx.alive) $('[data-main]', view).innerHTML = failed(err.message); });

  return () => { ctx.alive = false; ctx.timers.forEach(clearInterval); };
}

const backLink = (to = '#/tin-nhan') => `<a class="icon-btn tn-back" href="${to}" aria-label="${t('Quay lại')}">${icon('left')}</a>`;

async function threadList(view, ctx, { threadId, reports, report }) {
  const data = await api('/api/tin-nhan');
  if (!ctx.alive) return;
  const box = $('[data-list]', view);
  if (data.admin && (data.reports || reports)) {
    $('.tn-tabs', view).hidden = false;
    $('[data-nreport]', view).textContent = data.reports ? `(${data.reports})` : '';
  }
  if (reports) {
    const r = await api('/api/tin-nhan/bao-cao');
    if (!ctx.alive) return;
    box.innerHTML = r.reports.map((x) => `<a class="tn-item${x.id === report ? ' active' : ''}" href="#/tin-nhan?id=bao-cao&r=${x.id}">
      <span class="tn-face">${icon('flag')}</span><span class="tn-text"><b>${esc(x.teacher)} – ${esc(x.student)}</b><small>${esc(x.reporter)}: ${esc(x.reason)}</small><small>${fmtDate(x.at)}</small></span></a>`).join('')
      || `<p class="empty">${t('Không có báo cáo nào đang chờ.')}</p>`;
    return;
  }
  box.innerHTML = data.threads.map((x) => `<a class="tn-item${x.id === threadId ? ' active' : ''}" href="#/tin-nhan?id=${x.id}">
    <span class="tn-face">${icon(x.role === 'teacher' ? 'cap' : 'user')}</span>
    <span class="tn-text"><b>${esc(x.name)}</b><small>${esc(x.lastText)}</small></span>
    <span class="tn-side-info">${x.unread && x.id !== threadId ? `<i class="badge">${x.unread > 99 ? '99+' : x.unread}</i>` : ''}<small>${shortTime(x.lastAt)}</small></span></a>`).join('')
    || `<p class="empty">${t('Chưa có cuộc trò chuyện nào.')}</p>`;
}

const shortTime = (at) => {
  const d = new Date(at);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit' });
};

async function newChat(ctx) {
  let contacts;
  try { ({ contacts } = await api('/api/tin-nhan/lien-he')); } catch (err) { toast(err.message, 'error'); return; }
  if (!ctx.alive) return;
  const m = modal({
    title: t('Nhắn tin mới'),
    html: contacts.length
      ? `<input type="search" maxlength="60" placeholder="${t('Tìm theo tên hoặc lớp…')}" aria-label="${t('Tìm theo tên hoặc lớp…')}"><div class="tn-contacts" data-contacts></div>`
      : `<p class="muted">${t('Chưa có ai để nhắn. Học sinh cần vào lớp bằng mã (mục Lớp học) hoặc đăng ký khóa học của giáo viên.')}</p>`
  });
  if (!contacts.length) return;
  const box = $('[data-contacts]', m.el);
  const paint = (q = '') => {
    const shown = contacts.filter((c) => plain(`${c.name} ${c.groups.join(' ')}`).includes(plain(q)));
    box.innerHTML = shown.map((c) => `<button type="button" class="tn-item" data-user="${c.userId}">
      <span class="tn-face">${icon(c.role === 'teacher' ? 'cap' : 'user')}</span>
      <span class="tn-text"><b>${esc(c.name)}</b><small>${t(ROLE[c.role])} · ${esc(c.groups.join(', '))}</small></span></button>`).join('') || `<p class="empty">${t('Không tìm thấy.')}</p>`;
    $$('[data-user]', box).forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          const { id } = await api('/api/tin-nhan', { method: 'POST', body: { userId: Number(b.dataset.user) } });
          m.close();
          location.hash = `#/tin-nhan?id=${id}`;
        } catch (err) { toast(err.message, 'error'); b.disabled = false; }
      };
    });
  };
  $('input', m.el).oninput = (e) => paint(e.target.value);
  paint();
}

async function conversation(view, ctx, id, refreshList) {
  const main = $('[data-main]', view);
  main.innerHTML = loading();
  const data = await api(`/api/tin-nhan/${id}`);
  if (!ctx.alive) return;
  changed();
  const me = Number(state.user.id);
  main.innerHTML = `
    <header class="tn-head">${backLink()}<div><b>${esc(data.name)}</b><small>${t(ROLE[data.role])}</small></div>
      <button type="button" class="icon-btn" data-report aria-label="${t('Báo cáo')}" title="${t('Báo cáo')}">${icon('flag')}</button></header>
    <div class="chat">
      <div class="chat-log" data-log aria-live="polite">
        ${data.more ? `<button type="button" class="chip tn-more" data-more>${t('Xem tin cũ hơn')}</button>` : ''}
      </div>
      ${data.canSend ? `<div class="chat-attach" data-attach hidden></div>
      <form class="chat-form">
        <button type="button" class="icon-btn" data-clip aria-label="${t('Gửi ảnh hoặc PDF')}" title="${t('Gửi ảnh hoặc PDF')}">${icon('clip')}</button>
        <textarea rows="1" maxlength="2000" placeholder="${t('Nhập tin nhắn…')}" aria-label="${t('Nhập tin nhắn…')}"></textarea>
        <button class="send" aria-label="${t('Gửi')}">${icon('send')}</button>
      </form>` : `<p class="notice"><span>${icon('lock')} ${t('Hai người không còn chung lớp hoặc khóa. Bạn vẫn xem được lịch sử, nhưng không gửi tin mới.')}</span></p>`}
    </div>`;

  const log = $('[data-log]', main);
  const seen = new Set();
  let cursor = 0; // chỉ tăng theo tin nhận từ máy chủ khi đọc, để không bỏ sót
  let oldest = data.messages[0]?.id || 0;
  const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 90;
  const toBottom = () => { log.scrollTop = log.scrollHeight; };

  const add = (messages) => {
    const stick = nearBottom();
    for (const m of messages) {
      if (seen.has(m.id)) continue;
      seen.add(m.id);
      const later = $$('.msg', log).find((el) => Number(el.dataset.id) > m.id);
      const holder = document.createElement('template');
      holder.innerHTML = bubble(m, m.from === me).trim();
      const el = holder.content.firstChild;
      log.insertBefore(el, later || null);
      bindFiles(el);
      const img = $('img', el);
      if (img) img.onload = () => { if (stick) toBottom(); };
    }
    $('.tn-empty', log)?.remove();
    if (!seen.size) log.insertAdjacentHTML('beforeend', `<p class="empty tn-empty">${t('Chưa có tin nhắn. Hãy gửi lời chào đầu tiên.')}</p>`);
    if (stick) toBottom();
  };
  add(data.messages);
  cursor = data.messages.at(-1)?.id || 0;
  toBottom();

  const more = $('[data-more]', log);
  if (more) more.onclick = async () => {
    more.disabled = true;
    try {
      const older = await api(`/api/tin-nhan/${id}?truoc=${oldest}`);
      const height = log.scrollHeight;
      add(older.messages);
      oldest = older.messages[0]?.id || oldest;
      log.scrollTop += log.scrollHeight - height;
      if (older.more) more.disabled = false;
      else more.remove();
    } catch (err) { toast(err.message, 'error'); more.disabled = false; }
  };

  let polling = false;
  const poll = async () => {
    if (polling || document.visibilityState !== 'visible') return;
    polling = true;
    try {
      // Cuộc trò chuyện chưa có tin nào thì hỏi lại từ đầu.
      const fresh = await api(cursor ? `/api/tin-nhan/${id}?sau=${cursor}` : `/api/tin-nhan/${id}`);
      if (!ctx.alive) return;
      if (fresh.messages.length) {
        add(fresh.messages);
        cursor = Math.max(cursor, fresh.messages.at(-1).id);
        if (fresh.messages.some((m) => m.from !== me)) { changed(); refreshList().catch(() => {}); }
      }
    } catch { /* lần sau thử lại */ } finally { polling = false; }
  };
  ctx.timers.push(setInterval(poll, 4000));

  $('[data-report]', main).onclick = () => formDialog({
    title: t('Báo cáo cuộc trò chuyện'), submit: 'Gửi báo cáo',
    intro: `<p class="muted small">${t('Quản trị viên sẽ xem được nội dung cuộc trò chuyện này để xử lý. Nếu bạn đang gặp nguy hiểm, hãy báo ngay cho người lớn tin cậy hoặc gọi 111.')}</p>`,
    fields: `<label>${t('Lý do')}<textarea name="reason" rows="4" minlength="5" maxlength="500" required></textarea></label>`,
    async onSubmit(form, m) {
      await api(`/api/tin-nhan/${id}/bao-cao`, { method: 'POST', body: form });
      m.close();
      toast(t('Đã gửi báo cáo cho quản trị viên.'), 'ok');
    }
  });

  const form = $('form', main);
  if (!form) return;
  const text = $('textarea', form);
  const attachBox = $('[data-attach]', main);
  const sendButton = $('.send', form);
  let file = null;
  let uploading = false;
  const paintFile = () => {
    attachBox.hidden = !file && !uploading;
    attachBox.innerHTML = uploading ? `<span class="typing"><i></i><i></i><i></i></span> ${t('Đang tải tệp lên…')}`
      : file ? `${isImage(file.name) ? `<img src="/api/tep/${file.id}" alt="">` : icon(fileIcon(file.name))}<span>${esc(file.name)}</span><button type="button" class="icon-btn" aria-label="${t('Bỏ tệp')}">${icon('x')}</button>` : '';
    const drop = $('button', attachBox);
    if (drop) drop.onclick = () => { file = null; paintFile(); };
  };
  $('[data-clip]', form).onclick = async () => {
    const [chosen] = await chooseFiles(ACCEPT.tin);
    if (!chosen) return;
    uploading = true;
    paintFile();
    try { file = await uploadFile('tin', chosen); } catch (err) { toast(err.message, 'error'); }
    uploading = false;
    paintFile();
  };
  const grow = () => { text.style.height = 'auto'; text.style.height = `${Math.min(text.scrollHeight, 130)}px`; };
  text.oninput = grow;
  // Máy tính: Enter để gửi, Shift+Enter xuống dòng. Điện thoại: Enter xuống dòng.
  text.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); form.requestSubmit(); }
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (uploading || sendButton.disabled || (!text.value.trim() && !file)) return;
    sendButton.disabled = true;
    const sending = { body: text.value, fileId: file?.id || 0 };
    try {
      const { message } = await api(`/api/tin-nhan/${id}`, { method: 'POST', body: sending });
      if (text.value === sending.body) text.value = '';
      file = null;
      paintFile();
      grow();
      add([message]);
      toBottom();
      refreshList().catch(() => {});
    } catch (err) { toast(err.message, 'error'); }
    sendButton.disabled = false;
  };
}

/* ---------- Quản trị viên xem cuộc trò chuyện bị báo cáo ---------- */
async function reportView(view, ctx, reportId) {
  const main = $('[data-main]', view);
  main.innerHTML = loading();
  const data = await api(`/api/tin-nhan/bao-cao/${reportId}`);
  if (!ctx.alive) return;
  main.innerHTML = `
    <header class="tn-head">${backLink('#/tin-nhan?id=bao-cao')}<div><b>${t('Nội dung bị báo cáo')}</b><small>${esc(data.reason)}</small></div>
      <button type="button" class="btn small" data-done>${icon('check')} ${t('Đã xử lý')}</button></header>
    <div class="chat"><div class="chat-log">${data.messages.map((m) => bubble(m, false, m.name)).join('')}</div></div>`;
  bindFiles(main);
  const log = $('.chat-log', main);
  log.scrollTop = log.scrollHeight;
  $('[data-done]', main).onclick = async () => {
    if (!(await confirmDialog(t('Đánh dấu đã xử lý? Sau đó quản trị viên không xem lại được cuộc trò chuyện này.'), 'Đã xử lý'))) return;
    try {
      await api(`/api/tin-nhan/bao-cao/${reportId}/xong`, { method: 'POST', body: {} });
      location.hash = '#/tin-nhan?id=bao-cao';
    } catch (err) { toast(err.message, 'error'); }
  };
}
