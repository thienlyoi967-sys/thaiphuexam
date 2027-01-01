// Bài tập giáo viên giao: danh sách, giao bài, làm bài và nộp, chấm và trả bài.
import { $, $$, esc, icon, toast, confirmDialog, fmtDate } from '../ui.js';
import { t } from '../i18n.js';
import { api, state, store } from '../core.js';
import { COURSE_SUBJECTS, subjectName } from './courses.js';
import { fileList, bindFiles, filePicker, clearErrorOnEdit } from '../tep.js';

const STATUS = { todo: ['Chưa nộp', ''], missing: ['Quá hạn', 'bad'], submitted: ['Đã nộp', 'wait'], graded: ['Đã chấm', 'ok'] };
const tag = (status, late) => `<em class="tag ${STATUS[status][1]}">${t(STATUS[status][0])}${late ? ` · ${t('muộn')}` : ''}</em>`;
const score = (n) => Number(n).toLocaleString('vi-VN');
const loading = () => `<p class="panel center"><span class="typing"><i></i><i></i><i></i></span></p>`;
const failed = (message) => `<p class="panel form-error" role="alert">${esc(message)}</p>`;
const dueText = (at) => (at ? `${t('Hạn')}: ${fmtDate(at)}` : t('Không có hạn nộp'));

function remaining(at) {
  if (!at) return '';
  const left = at - Date.now();
  if (left <= 0) return t('Đã quá hạn');
  const hours = Math.floor(left / 3600_000);
  if (hours >= 48) return `${t('Còn')} ${Math.floor(hours / 24)} ${t('ngày')}`;
  return hours >= 1 ? `${t('Còn')} ${hours} ${t('giờ')}` : `${t('Còn')} ${Math.max(1, Math.floor(left / 60_000))} ${t('phút')}`;
}

const head = (title, sub, extra = '') => `<header class="page-head"><span class="head-icon">${icon('task')}</span><div><h1>${title}</h1><p>${sub}</p></div>${extra}</header>`;
const back = `<p class="back"><a href="#/bai-tap">${icon('left')} ${t('Tất cả bài tập')}</a></p>`;

let tab = '';

export function render(view, params) {
  const ctx = { alive: true };
  const id = Number(params.get('id')) || 0;
  view.innerHTML = loading();
  const show = id ? (params.get('sua') ? edit(view, ctx, id) : detail(view, ctx, id)) : params.get('tao') ? edit(view, ctx, 0) : list(view, ctx);
  show.catch((err) => { if (ctx.alive) view.innerHTML = `${id || params.get('tao') ? back : ''}${failed(err.message)}`; });
  return () => { ctx.alive = false; };
}

/* ---------- Danh sách ---------- */
async function list(view, ctx) {
  const data = await api('/api/bai-tap');
  if (!ctx.alive) return;
  const showTabs = data.teacher && data.received.length;
  if (!showTabs || !tab) tab = data.teacher ? 'given' : 'received';

  const givenCard = (a) => `<a class="ex-item bt-item" href="#/bai-tap?id=${a.id}">
    <div><b>${esc(a.title)}</b><p>${esc(subjectName(a.subject))} · ${dueText(a.dueAt)}</p></div>
    <span class="bt-side"><b>${a.submitted}/${a.total}</b><small>${t('đã nộp')} · ${a.graded} ${t('đã chấm')}</small></span></a>`;
  const receivedCard = (a) => `<a class="ex-item bt-item" href="#/bai-tap?id=${a.id}">
    <div><b>${esc(a.title)}</b><p>${esc(subjectName(a.subject))} · ${esc(a.teacher)}</p><p>${dueText(a.dueAt)}${a.status === 'todo' && a.dueAt ? ` · <b class="bt-left">${remaining(a.dueAt)}</b>` : ''}</p></div>
    <span class="bt-side">${tag(a.status, a.late)}${a.score != null ? `<b class="bt-score">${score(a.score)}</b>` : ''}</span></a>`;

  const paint = () => {
    const items = tab === 'given' ? data.given.map(givenCard) : data.received.map(receivedCard);
    const empty = tab === 'given' ? 'Bạn chưa giao bài nào.' : data.teacher ? 'Bạn chưa được giao bài nào.'
      : 'Bạn chưa được giao bài nào. Hãy vào lớp bằng mã (mục Lớp học) hoặc đăng ký khóa học của thầy cô.';
    $('[data-list]', view).innerHTML = items.length ? `<div class="ex-list">${items.join('')}</div>` : `<p class="empty">${icon('task')}<br>${t(empty)}</p>`;
    $$('[data-tab]', view).forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === tab));
  };

  view.innerHTML = `
    ${head(`${t('Bài')} <span>${t('tập')}</span>`, t(data.teacher ? 'Giao bài, chấm điểm và theo dõi học sinh' : 'Bài thầy cô giao cho bạn'))}
    ${data.teacher ? `<a class="btn bt-new" href="#/bai-tap?tao=1">${icon('plus')} ${t('Giao bài mới')}</a>` : ''}
    ${showTabs ? `<div class="tabs"><button type="button" data-tab="given">${t('Tôi giao')}</button><button type="button" data-tab="received">${t('Tôi nhận')}</button></div>` : ''}
    <section class="panel" data-list></section>`;
  $$('[data-tab]', view).forEach((b) => { b.onclick = () => { tab = b.dataset.tab; paint(); }; });
  paint();
}

/* ---------- Giao bài / sửa bài ---------- */
const localInput = (ms) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');

async function edit(view, ctx, id) {
  const [{ groups }, item] = await Promise.all([api('/api/bai-tap/nguoi-nhan'), id ? api(`/api/bai-tap/${id}`) : null]);
  if (!ctx.alive) return;
  if (item && item.role !== 'teacher') { location.hash = `#/bai-tap?id=${id}`; return; }
  const chosen = new Set((item?.rows || []).map((r) => r.userId));
  const locked = new Set((item?.rows || []).filter((r) => r.status === 'submitted' || r.status === 'graded').map((r) => r.userId));
  // Người đã nhận bài nhưng đã rời lớp vẫn phải giữ trong danh sách.
  const known = new Set(groups.flatMap((g) => g.students.map((s) => s.userId)));
  const others = (item?.rows || []).filter((r) => !known.has(r.userId)).map((r) => ({ userId: r.userId, name: r.name }));
  const all = others.length ? [...groups, { kind: 'other', name: t('Học sinh khác'), students: others }] : groups;

  view.innerHTML = `${back}
    ${head(t(id ? 'Sửa bài tập' : 'Giao bài mới'), t('Chọn người nhận, nhập đề và hạn nộp'))}
    <form class="panel stack" novalidate>
      <label>${t('Tên bài tập')}<input name="title" maxlength="120" value="${esc(item?.title || '')}" placeholder="${t('Ví dụ: Bài tập tuần 3 – Phương trình')}"></label>
      <div class="filters">
        <label>${t('Môn học')}<select name="subject">${COURSE_SUBJECTS.map(([v, n]) => `<option value="${v}"${(item?.subject || 'math') === v ? ' selected' : ''}>${esc(t(n))}</option>`).join('')}</select></label>
        <label>${t('Hạn nộp (không bắt buộc)')}<input type="datetime-local" name="due" value="${localInput(item?.dueAt)}"></label>
      </div>
      <label>${t('Đề bài')}<textarea name="body" rows="6" maxlength="10000" placeholder="${t('Nhập đề bài, yêu cầu…')}">${esc(item?.body || '')}</textarea></label>
      <div data-files></div>
      <fieldset class="bt-who"><legend>${t('Giao cho')} (<b data-count>0</b> ${t('học sinh')})</legend>
        ${all.length && all.some((g) => g.students.length) ? all.filter((g) => g.students.length).map((g, i) => `
          <details class="kh-lesson"${all.length === 1 ? ' open' : ''}>
            <summary>${icon(g.kind === 'course' ? 'book' : 'users')} <span>${esc(g.name)} <small>${g.students.length} ${t('học sinh')}</small></span></summary>
            <label class="check"><input type="checkbox" data-all="${i}"> <b>${t(g.kind === 'course' ? 'Chọn cả khóa' : g.kind === 'class' ? 'Chọn cả lớp' : 'Chọn tất cả')}</b></label>
            ${g.students.map((s) => `<label class="check"><input type="checkbox" data-user="${s.userId}"${locked.has(s.userId) ? ' disabled' : ''}> ${esc(s.name)}${locked.has(s.userId) ? ` <small>(${t('đã nộp')})</small>` : ''}</label>`).join('')}
          </details>`).join('')
    : `<p class="muted">${t('Chưa có học sinh. Hãy tạo lớp ở mục Lớp học và gửi mã lớp cho học sinh.')} <a href="#/lop-hoc">${t('Mở Lớp học')}</a></p>`}
      </fieldset>
      <p class="form-error" role="alert"></p>
      <button class="btn block">${icon('send')} ${t(id ? 'Lưu thay đổi' : 'Giao bài')}</button>
    </form>`;

  const form = $('form', view);
  const picker = filePicker($('[data-files]', view), { kind: 'bt_de', initial: item?.files || [], label: 'Đính kèm tệp đề' });
  const groupsShown = all.filter((g) => g.students.length);
  const sync = () => {
    $$('[data-user]', form).forEach((box) => { box.checked = chosen.has(Number(box.dataset.user)); });
    $$('[data-all]', form).forEach((box) => {
      const students = groupsShown[Number(box.dataset.all)].students;
      const n = students.filter((s) => chosen.has(s.userId)).length;
      box.checked = n === students.length;
      box.indeterminate = n > 0 && n < students.length;
    });
    $('[data-count]', form).textContent = chosen.size;
  };
  form.onchange = (e) => {
    const box = e.target;
    if (box.dataset.user) box.checked ? chosen.add(Number(box.dataset.user)) : chosen.delete(Number(box.dataset.user));
    else if (box.dataset.all) {
      for (const s of groupsShown[Number(box.dataset.all)].students) {
        if (box.checked) chosen.add(s.userId);
        else if (!locked.has(s.userId)) chosen.delete(s.userId);
      }
    } else return;
    sync();
  };
  sync();
  clearErrorOnEdit(form);

  form.onsubmit = async (e) => {
    e.preventDefault();
    const error = $('.form-error', form);
    const button = $('button.btn.block', form);
    if (picker.busy()) { error.textContent = t('Đợi tệp tải lên xong đã.'); return; }
    const data = new FormData(form);
    const due = String(data.get('due'));
    button.disabled = true;
    error.textContent = '';
    try {
      const body = {
        title: data.get('title'), subject: data.get('subject'), body: data.get('body'),
        dueAt: due ? new Date(due).getTime() : 0, recipients: [...chosen], files: picker.ids()
      };
      const saved = await api(id ? `/api/bai-tap/${id}` : '/api/bai-tap', { method: id ? 'PATCH' : 'POST', body });
      toast(t(id ? 'Đã lưu bài tập.' : 'Đã giao bài. Học sinh nhận được thông báo.'), 'ok');
      location.hash = `#/bai-tap?id=${id || saved.id}`;
    } catch (err) { error.textContent = err.message; button.disabled = false; }
  };
}

/* ---------- Chi tiết ---------- */
const question = (item) => `<section class="panel stack">
  <h3>${icon('book')} ${t('Đề bài')}</h3>
  ${item.body ? `<p class="bt-text">${esc(item.body)}</p>` : ''}${fileList(item.files)}
</section>`;

async function detail(view, ctx, id) {
  const item = await api(`/api/bai-tap/${id}`);
  if (!ctx.alive) return;
  if (item.role === 'teacher') teacherView(view, ctx, item);
  else studentView(view, ctx, item);
}

function studentView(view, ctx, item) {
  const work = item.work;
  const draftKey = `tp_bt_${state.user.id}_${item.id}`;
  const graded = work.status === 'graded';
  view.innerHTML = `${back}
    ${head(esc(item.title), `${esc(subjectName(item.subject))} · ${esc(item.teacher)} · ${dueText(item.dueAt)}`)}
    <p class="notice"><span>${tag(work.status, work.late)} ${work.submittedAt ? `${t('Nộp lúc')} ${fmtDate(work.submittedAt)}` : remaining(item.dueAt)}</span></p>
    ${question(item)}
    ${graded ? `<section class="panel stack bt-result">
      <h3>${icon('trophy')} ${t('Kết quả')}</h3>
      ${work.score != null ? `<p class="bt-big">${score(work.score)}<small>/10</small></p>` : ''}
      ${work.comment ? `<p class="bt-text"><b>${t('Nhận xét của thầy cô')}:</b>\n${esc(work.comment)}</p>` : ''}
    </section>
    <section class="panel stack"><h3>${icon('edit')} ${t('Bài bạn đã nộp')}</h3>
      ${work.answer ? `<p class="bt-text">${esc(work.answer)}</p>` : ''}${fileList(work.files)}
      ${!work.answer && !work.files.length ? `<p class="muted">${t('Bạn không nộp bài này.')}</p>` : ''}
    </section>` : `<form class="panel stack">
      <h3>${icon('edit')} ${t('Bài làm của bạn')}</h3>
      <label>${t('Câu trả lời')}<textarea name="answer" rows="8" maxlength="10000" placeholder="${t('Nhập câu trả lời, hoặc đính kèm ảnh chụp bài làm…')}">${esc(work.answer || store.get(draftKey, ''))}</textarea></label>
      <div data-files></div>
      <p class="form-error" role="alert"></p>
      <button class="btn block">${icon('send')} ${t(work.submittedAt ? 'Nộp lại' : 'Nộp bài')}</button>
      ${work.submittedAt ? `<small>${t('Bạn có thể nộp lại cho tới khi thầy cô chấm bài.')}</small>` : ''}
    </form>`}`;
  bindFiles(view);
  const form = $('form', view);
  if (!form) return;
  const picker = filePicker($('[data-files]', view), { kind: 'bt_nop', initial: work.files, label: 'Đính kèm bài làm' });
  $('textarea', form).oninput = (e) => store.set(draftKey, e.target.value); // giữ bản nháp nếu lỡ thoát trang
  clearErrorOnEdit(form);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const error = $('.form-error', form);
    const button = $('button.btn.block', form);
    if (picker.busy()) { error.textContent = t('Đợi tệp tải lên xong đã.'); return; }
    button.disabled = true;
    error.textContent = '';
    try {
      const r = await api(`/api/bai-tap/${item.id}/nop`, { method: 'POST', body: { answer: $('textarea', form).value, files: picker.ids() } });
      store.set(draftKey, '');
      toast(t(r.late ? 'Đã nộp bài (ghi nhận nộp muộn).' : 'Đã nộp bài.'), 'ok');
      if (ctx.alive) await detail(view, ctx, item.id);
    } catch (err) { error.textContent = err.message; button.disabled = false; }
  };
}

function teacherView(view, ctx, item) {
  const rows = item.rows;
  const done = (r) => r.status === 'submitted' || r.status === 'graded';
  const counts = { all: rows.length, done: rows.filter(done).length, not: rows.filter((r) => !done(r)).length, wait: rows.filter((r) => r.status === 'submitted').length };
  let filter = 'all';
  view.innerHTML = `${back}
    ${head(esc(item.title), `${esc(subjectName(item.subject))} · ${dueText(item.dueAt)}`)}
    <div class="row wrap"><a class="btn small" href="#/bai-tap?id=${item.id}&sua=1">${icon('edit')} ${t('Sửa bài')}</a>
      <button type="button" class="btn ghost small" data-delete>${icon('trash')} ${t('Xóa bài')}</button></div>
    ${question(item)}
    <section class="panel stack">
      <h3>${icon('users')} ${t('Bài nộp')}</h3>
      <div class="tabs bt-filter">
        <button type="button" data-f="all">${t('Tất cả')} (${counts.all})</button><button type="button" data-f="done">${t('Đã nộp')} (${counts.done})</button>
        <button type="button" data-f="not">${t('Chưa nộp')} (${counts.not})</button><button type="button" data-f="wait">${t('Chờ chấm')} (${counts.wait})</button>
      </div>
      <div class="stack" data-rows></div>
    </section>`;
  bindFiles(view);
  const box = $('[data-rows]', view);

  const rowHtml = (r) => {
    const canGrade = done(r) || r.status === 'missing';
    return `<details class="kh-lesson" data-work="${r.workId}">
      <summary>${icon('user')} <span class="bt-name">${esc(r.name)}</span> ${tag(r.status, r.late)}${r.score != null ? `<b class="bt-score">${score(r.score)}</b>` : ''}</summary>
      <div class="stack">
        ${r.submittedAt ? `<small>${t('Nộp lúc')} ${fmtDate(r.submittedAt)}</small>` : ''}
        ${r.answer ? `<p class="bt-text">${esc(r.answer)}</p>` : ''}${fileList(r.files)}
        ${canGrade ? `<form class="stack" data-grade="${r.workId}">
          <label>${t('Điểm (0–10)')}<input name="score" inputmode="decimal" maxlength="5" value="${r.score != null ? score(r.score) : ''}"></label>
          <label>${t('Nhận xét')}<textarea name="comment" rows="3" maxlength="2000">${esc(r.comment)}</textarea></label>
          <p class="form-error" role="alert"></p>
          <button class="btn small">${icon('check')} ${t(r.status === 'graded' ? 'Cập nhật điểm' : 'Trả bài')}</button>
        </form>` : `<small>${t('Chưa nộp bài.')}</small>`}
      </div></details>`;
  };

  const paint = (openId = 0) => {
    const shown = rows.filter((r) => filter === 'all' || (filter === 'done' ? done(r) : filter === 'not' ? !done(r) : r.status === 'submitted'));
    box.innerHTML = shown.map(rowHtml).join('') || `<p class="empty">${t('Không có học sinh nào ở mục này.')}</p>`;
    $$('[data-f]', view).forEach((b) => b.setAttribute('aria-selected', b.dataset.f === filter));
    if (openId) { const el = $(`[data-work="${openId}"]`, box); if (el) el.open = true; }
    bindFiles(box);
    $$('[data-grade]', box).forEach((form) => {
      clearErrorOnEdit(form);
      form.onsubmit = async (e) => {
        e.preventDefault();
        const button = $('button', form);
        const error = $('.form-error', form);
        button.disabled = true;
        error.textContent = '';
        try {
          const data = new FormData(form);
          await api(`/api/bai-tap/${item.id}/cham`, { method: 'POST', body: { workId: Number(form.dataset.grade), score: data.get('score'), comment: data.get('comment') } });
          toast(t('Đã trả bài cho học sinh.'), 'ok');
          if (ctx.alive) await detail(view, ctx, item.id);
        } catch (err) { error.textContent = err.message; button.disabled = false; }
      };
    });
  };
  $$('[data-f]', view).forEach((b) => { b.onclick = () => { filter = b.dataset.f; paint(); }; });
  $('[data-delete]', view).onclick = async () => {
    if (!(await confirmDialog(t('Xóa bài tập cùng toàn bộ bài nộp và điểm? Không khôi phục được.'), 'Xóa bài'))) return;
    try {
      await api(`/api/bai-tap/${item.id}`, { method: 'DELETE' });
      toast(t('Đã xóa bài tập.'), 'ok');
      location.hash = '#/bai-tap';
    } catch (err) { toast(err.message, 'error'); }
  };
  paint();
}
