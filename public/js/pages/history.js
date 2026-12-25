import { $, $$, esc, icon, toast, confirmDialog, copyText, printDocument, fmtDate, options, subjectInfo, SUBJECTS } from '../ui.js';
import { t } from '../i18n.js';
import { state, api, stream } from '../core.js';
import { renderMarkdown, liveRenderer } from '../markdown.js';
import { reportAnswer } from '../report.js';

export function render(view, params) {
  let selected = Number(params.get('id')) || null;
  let items = [];
  let total = 0;
  let controller = null;
  let timer = null;
  let token = 0;

  view.innerHTML = `
  <header class="page-head">
    <span class="head-icon">${icon('history')}</span>
    <div><h1>${t('Lịch sử')}</h1><p>${t('Xem lại các bài tập đã giải của bạn')}</p></div>
    <img class="head-bot" src="/assets/bot-history.webp" alt="">
    <p class="quote">${t('Học hôm nay,')}<br>${t('vững tương lai!')}</p>
  </header>
  <div class="split history-grid">
    <section class="panel">
      <header><h3>${icon('list')} ${t('Danh sách lịch sử')}</h3><button type="button" class="btn ghost small" data-clear>${icon('trash')} ${t('Xóa tất cả')}</button></header>
      <div class="filters">
        <input type="search" data-q maxlength="100" placeholder="${t('Tìm kiếm bài tập…')}" aria-label="${t('Tìm kiếm bài tập…')}">
        <select data-filter aria-label="${t('Môn học')}"><option value="">${t('Tất cả môn')}</option>${options(SUBJECTS, '')}</select>
      </div>
      <ul class="history-list"></ul>
      <button type="button" class="btn ghost block" data-more hidden>${t('Xem thêm')}</button>
    </section>
    <section class="panel detail"></section>
  </div>`;

  const list = $('.history-list', view);
  const detail = $('.detail', view);
  const search = $('[data-q]', view);
  const filter = $('[data-filter]', view);
  const more = $('[data-more]', view);
  search.value = params.get('q') || '';

  const emptyDetail = () => {
    detail.innerHTML = `<div class="empty">${icon('book')}<p>${t('Chọn một bài trong danh sách để xem lời giải.')}</p></div>`;
  };

  function drawList() {
    list.innerHTML = items.length ? items.map((it) => `
      <li><button type="button" data-id="${it.id}" class="${it.id === selected ? 'active' : ''}">
        ${icon(subjectInfo(it.subject)[2], 'big')}
        <span><b>${esc(it.title)}</b><small>${icon('history')} ${fmtDate(it.updatedAt)}</small></span>
        ${icon('right')}
      </button></li>`).join('')
      : `<li class="empty">${search.value || filter.value ? t('Không tìm thấy bài phù hợp.') : `${t('Bạn chưa có bài giải nào.')} <a href="#/giai-bai-tap">${t('Giải bài đầu tiên')}</a>`}</li>`;
    more.hidden = items.length >= total;
    $$('button[data-id]', list).forEach((b) => { b.onclick = () => open(Number(b.dataset.id), true); });
  }

  async function load(append = false) {
    const mine = ++token;
    try {
      const data = await api(`/api/history?q=${encodeURIComponent(search.value)}&subject=${filter.value}&offset=${append ? items.length : 0}`);
      if (mine !== token) return;
      items = append ? items.concat(data.items) : data.items;
      total = data.total;
      drawList();
    } catch (err) { toast(err.message, 'error'); }
  }

  async function open(id, scrollTo = false) {
    controller?.abort();
    selected = id;
    drawList();
    let s;
    try { ({ solution: s } = await api(`/api/history/${id}`)); } catch (err) { toast(err.message, 'error'); return emptyDetail(); }
    if (selected !== id) return;
    show(s);
    if (scrollTo && matchMedia('(max-width: 1100px)').matches) detail.scrollIntoView({ behavior: 'smooth' });
  }

  function show(s) {
    const pdf = state.user.settings.pdfExport !== false;
    detail.innerHTML = `
      <header><h3>${icon('book')} ${t('Chi tiết bài giải')}</h3><button type="button" class="btn ghost small" data-again>${icon('refresh')} ${t('Giải lại')}</button></header>
      <div class="question"><b>${icon('help')} ${t('Đề bài')}</b>
        ${s.question ? `<div class="md">${renderMarkdown(s.question)}</div>` : ''}
        ${s.imageUrl ? `<img src="${s.imageUrl}" alt="${t('Ảnh bài tập')}">` : ''}
      </div>
      <div class="solution"><b>${icon('check')} ${t('Lời giải chi tiết')}</b><div class="md">${renderMarkdown(s.answer)}</div></div>
      <p class="muted small">${t('Thời gian giải')}: ${fmtDate(s.updatedAt)} · ${t(subjectInfo(s.subject)[1])} · Model: ${esc(s.model)}</p>
      <div class="row wrap">
        <a class="btn small" href="#/giai-bai-tap?solution=${s.id}">${icon('chat')} ${t('Hỏi thêm')}</a>
        <button type="button" class="btn ghost small" data-copy>${icon('copy')} ${t('Sao chép')}</button>
        ${pdf ? `<button type="button" class="btn ghost small" data-pdf>${icon('download')} ${t('Tải PDF')}</button>` : ''}
        <button type="button" class="btn ghost small" data-report>${icon('flag')} ${t('Báo cáo')}</button>
        <button type="button" class="btn danger small" data-delete>${icon('trash')} ${t('Xóa')}</button>
      </div>`;
    $('[data-copy]', detail).onclick = () => copyText(s.answer);
    $('[data-report]', detail).onclick = () => reportAnswer(s.answer);
    if (pdf) $('[data-pdf]', detail).onclick = () => printDocument(s.title, $('.question', detail).innerHTML + $('.solution', detail).innerHTML);
    $('[data-delete]', detail).onclick = async () => {
      if (!(await confirmDialog(t('Xóa bài giải này? Không thể hoàn tác.'), 'Xóa'))) return;
      try {
        await api(`/api/history/${s.id}`, { method: 'DELETE' });
        selected = null;
        emptyDetail();
        await load();
        toast(t('Đã xóa.'), 'ok');
      } catch (err) { toast(err.message, 'error'); }
    };
    $('[data-again]', detail).onclick = async (e) => {
      if (!state.aiReady) return toast(t('Hệ thống chưa được cấu hình AI. Hãy liên hệ quản trị viên.'), 'error');
      const button = e.currentTarget;
      button.disabled = true;
      const box = $('.solution .md', detail);
      box.innerHTML = `<p class="thinking"><span class="typing"><i></i><i></i><i></i></span> ${t('AI đang giải bài, bạn đợi chút nhé…')}</p>`;
      const live = liveRenderer(box);
      const ctrl = (controller = new AbortController());
      try {
        const done = await stream(`/api/history/${s.id}/resolve`, {}, { signal: ctrl.signal, onDelta: (d) => live.push(d) });
        show(done.solution);
        toast(t('Đã giải lại.'), 'ok');
        load();
      } catch (err) {
        if (err.name === 'AbortError') return;
        live.finish(s.answer); // giữ lời giải cũ
        toast(err.message, 'error');
        button.disabled = false;
      }
    };
  }

  $('[data-clear]', view).onclick = async () => {
    if (!(await confirmDialog(t('Xóa TOÀN BỘ lịch sử bài giải? Không thể hoàn tác.'), 'Xóa tất cả'))) return;
    try {
      controller?.abort();
      await api('/api/history', { method: 'DELETE' });
      selected = null;
      emptyDetail();
      await load();
      toast(t('Đã xóa.'), 'ok');
    } catch (err) { toast(err.message, 'error'); }
  };
  search.oninput = () => { clearTimeout(timer); timer = setTimeout(load, 300); };
  filter.onchange = () => load();
  more.onclick = () => load(true);

  emptyDetail();
  load().then(() => {
    if (selected) open(selected);
    else if (items[0] && matchMedia('(min-width: 1101px)').matches) open(items[0].id);
  });

  return () => { controller?.abort(); clearTimeout(timer); token++; };
}
