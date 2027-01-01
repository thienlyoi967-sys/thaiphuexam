// Thư viện tài liệu: tìm, lọc, xem, tải, yêu thích; giáo viên đăng và sửa tài liệu của mình.
import { $, $$, esc, icon, toast, confirmDialog, fmtDate } from '../ui.js';
import { t } from '../i18n.js';
import { api } from '../core.js';
import { COURSE_SUBJECTS, GRADES, gradeName, subjectName } from './courses.js';
import { filePicker, fileSize, fileKind, fileIcon, clearErrorOnEdit } from '../tep.js';
import { openFile } from '../viewer.js';

const KIND = { pdf: 'PDF', docx: 'DOCX', pptx: 'PPTX', anh: 'Ảnh' };
const loading = () => `<p class="panel center"><span class="typing"><i></i><i></i><i></i></span></p>`;
const failed = (message) => `<p class="panel form-error" role="alert">${esc(message)}</p>`;
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();
const head = (title, sub) => `<header class="page-head"><span class="head-icon">${icon('folder')}</span><div><h1>${title}</h1><p>${sub}</p></div></header>`;
const back = `<p class="back"><a href="#/thu-vien">${icon('left')} ${t('Thư viện')}</a></p>`;

const filter = { q: '', subject: '', grade: '', topic: '', tab: 'all' };

export function render(view, params) {
  const ctx = { alive: true };
  const editing = Number(params.get('sua')) || 0;
  view.innerHTML = loading();
  const show = editing || params.get('dang') ? form(view, ctx, editing) : library(view, ctx, Number(params.get('id')) || 0);
  show.catch((err) => { if (ctx.alive) view.innerHTML = `${editing ? back : ''}${failed(err.message)}`; });
  return () => { ctx.alive = false; };
}

const open = (doc) => openFile(doc.file, { office: async () => (await api(`/api/thu-vien/${doc.id}/link`, { method: 'POST', body: {} })).url });

async function library(view, ctx, openId) {
  let data = await api('/api/thu-vien');
  if (!ctx.alive) return;
  if (filter.tab === 'mine' && !data.teacher) filter.tab = 'all';
  const topics = [...new Set(data.docs.map((d) => d.topic).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));
  if (!topics.includes(filter.topic)) filter.topic = '';
  const option = (value, label, chosen) => `<option value="${esc(value)}"${chosen === value ? ' selected' : ''}>${esc(label)}</option>`;

  view.innerHTML = `
    ${head(`${t('Thư viện')} <span>${t('tài liệu')}</span>`, t('Tài liệu học tập do thầy cô chia sẻ'))}
    ${data.teacher ? `<a class="btn bt-new" href="#/thu-vien?dang=1">${icon('plus')} ${t('Đăng tài liệu')}</a>` : ''}
    <form class="tv-filters" data-filters>
      <label class="kh-search">${icon('search')}<input type="search" name="q" maxlength="80" value="${esc(filter.q)}" placeholder="${t('Tìm tài liệu…')}" aria-label="${t('Tìm tài liệu…')}"></label>
      <select name="subject" aria-label="${t('Môn học')}">${option('', t('Tất cả môn'), filter.subject)}${COURSE_SUBJECTS.map(([v, n]) => option(v, t(n), filter.subject)).join('')}</select>
      <select name="grade" aria-label="${t('Khối lớp')}">${option('', t('Tất cả khối'), filter.grade)}${GRADES.slice(1).map(([v, n]) => option(v, t(n), filter.grade)).join('')}</select>
      <select name="topic" aria-label="${t('Chủ đề')}">${option('', t('Tất cả chủ đề'), filter.topic)}${topics.map((x) => option(x, x, filter.topic)).join('')}</select>
    </form>
    <div class="tabs tv-tabs"><button type="button" data-tab="all">${t('Tất cả')}</button><button type="button" data-tab="fav">${icon('heart')} ${t('Yêu thích')}</button>${data.teacher ? `<button type="button" data-tab="mine">${t('Của tôi')}</button>` : ''}</div>
    <div data-list></div>`;

  const list = $('[data-list]', view);
  const controls = $('[data-filters]', view);

  const paint = () => {
    const q = plain(filter.q.trim());
    const docs = data.docs.filter((d) => (filter.tab === 'all' || (filter.tab === 'fav' ? d.favorite : d.canEdit))
      && (!filter.subject || d.subject === filter.subject)
      && (!filter.grade || !d.grade || String(d.grade) === filter.grade)
      && (!filter.topic || d.topic === filter.topic)
      && (!q || plain(`${d.title} ${d.topic} ${d.description} ${d.teacher} ${d.file.name}`).includes(q)));
    $$('[data-tab]', view).forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === filter.tab));
    list.innerHTML = docs.length ? `<div class="kh-grid">${docs.map((d) => {
      const kind = fileKind(d.file.name);
      return `<article class="kh-card tv-card" data-doc="${d.id}">
        <div class="tv-top"><span class="tv-type ${kind}">${icon(fileIcon(d.file.name))} ${t(KIND[kind] || kind)}</span>
          <button type="button" class="icon-btn tv-heart" data-fav="${d.id}" aria-pressed="${d.favorite}" aria-label="${t('Yêu thích')}">${icon('heart')}</button></div>
        <div class="kh-body">
          <h3>${esc(d.title)}</h3>
          <p class="kh-meta"><span class="tag">${esc(subjectName(d.subject))}</span><span class="tag">${gradeName(d.grade)}</span>${d.topic ? `<span class="tag">${esc(d.topic)}</span>` : ''}${d.canEdit ? `<span class="tag ${d.audience === 'all' ? 'ok' : 'wait'}">${t(d.audience === 'all' ? 'Mọi người' : 'Học sinh của tôi')}</span>` : ''}</p>
          ${d.description ? `<p class="tv-desc">${esc(d.description)}</p>` : ''}
          <small>${icon('user')} ${esc(d.teacher)} · ${fmtDate(d.at)} · ${fileSize(d.file.size)}</small>
          <div class="tv-actions">
            <button type="button" class="btn small" data-view="${d.id}">${icon('eye')} ${t('Xem')}</button>
            <a class="btn ghost small" href="/api/tep/${d.file.id}?tai=1" download>${icon('download')} ${t('Tải')}</a>
            ${d.canEdit ? `<a class="icon-btn" href="#/thu-vien?sua=${d.id}" aria-label="${t('Sửa')}">${icon('edit')}</a>` : ''}
            ${d.canDelete ? `<button type="button" class="icon-btn" data-del="${d.id}" aria-label="${t('Xóa')}">${icon('trash')}</button>` : ''}
          </div>
        </div></article>`;
    }).join('')}</div>`
      : `<p class="panel empty">${icon('folder')}<br>${t(!data.docs.length ? 'Chưa có tài liệu nào.' : filter.tab === 'fav' ? 'Bạn chưa lưu tài liệu yêu thích nào.' : 'Không có tài liệu nào khớp bộ lọc.')}</p>`;

    const find = (id) => data.docs.find((d) => d.id === Number(id));
    $$('[data-view]', list).forEach((b) => { b.onclick = () => open(find(b.dataset.view)); });
    $$('[data-fav]', list).forEach((b) => {
      b.onclick = async () => {
        const doc = find(b.dataset.fav);
        b.disabled = true;
        try {
          await api(`/api/thu-vien/${doc.id}/yeu-thich`, { method: 'POST', body: { on: !doc.favorite } });
          doc.favorite = !doc.favorite;
          toast(t(doc.favorite ? 'Đã lưu vào yêu thích.' : 'Đã bỏ khỏi yêu thích.'), 'ok');
          paint();
        } catch (err) { toast(err.message, 'error'); b.disabled = false; }
      };
    });
    $$('[data-del]', list).forEach((b) => {
      b.onclick = async () => {
        if (!(await confirmDialog(t('Xóa tài liệu này? Không khôi phục được.'), 'Xóa'))) return;
        try {
          await api(`/api/thu-vien/${b.dataset.del}`, { method: 'DELETE' });
          data.docs = data.docs.filter((d) => d.id !== Number(b.dataset.del));
          toast(t('Đã xóa tài liệu.'), 'ok');
          paint();
        } catch (err) { toast(err.message, 'error'); }
      };
    });
  };

  const read = () => { Object.assign(filter, Object.fromEntries(new FormData(controls))); paint(); };
  controls.oninput = read;
  controls.onsubmit = (e) => { e.preventDefault(); read(); };
  $$('[data-tab]', view).forEach((b) => { b.onclick = () => { filter.tab = b.dataset.tab; paint(); }; });
  paint();

  // Mở từ thông báo: xem ngay tài liệu đó.
  if (openId) {
    const doc = data.docs.find((d) => d.id === openId);
    if (doc) open(doc);
    else toast(t('Tài liệu này không còn hoặc bạn không được xem.'), 'error');
  }
}

async function form(view, ctx, id) {
  const data = await api('/api/thu-vien');
  if (!ctx.alive) return;
  const doc = id ? data.docs.find((d) => d.id === id && d.canEdit) : null;
  if (!data.teacher || (id && !doc)) { location.hash = '#/thu-vien'; return; }
  const topics = [...new Set(data.docs.map((d) => d.topic).filter(Boolean))];
  view.innerHTML = `${back}
    ${head(t(id ? 'Sửa tài liệu' : 'Đăng tài liệu'), t('Phân loại theo môn, khối lớp và chủ đề để học sinh dễ tìm'))}
    <form class="panel stack" novalidate>
      <label>${t('Tên tài liệu')}<input name="title" maxlength="120" value="${esc(doc?.title || '')}"></label>
      <div class="filters">
        <label>${t('Môn học')}<select name="subject">${COURSE_SUBJECTS.map(([v, n]) => `<option value="${v}"${(doc?.subject || 'math') === v ? ' selected' : ''}>${esc(t(n))}</option>`).join('')}</select></label>
        <label>${t('Khối lớp')}<select name="grade">${GRADES.map(([v, n]) => `<option value="${v}"${String(doc?.grade || 0) === v ? ' selected' : ''}>${esc(t(n))}</option>`).join('')}</select></label>
      </div>
      <label>${t('Chủ đề')}<input name="topic" maxlength="60" list="tv-topics" value="${esc(doc?.topic || '')}" placeholder="${t('Ví dụ: Ôn thi học kì 1')}"></label>
      <datalist id="tv-topics">${topics.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>
      <label>${t('Ai được xem')}<select name="audience">
        <option value="mine"${doc?.audience !== 'all' ? ' selected' : ''}>${t('Chỉ học sinh trong lớp, khóa của tôi')}</option>
        <option value="all"${doc?.audience === 'all' ? ' selected' : ''}>${t('Mọi người có tài khoản Thaiphu Exam')}</option></select></label>
      <label>${t('Mô tả (không bắt buộc)')}<textarea name="description" rows="3" maxlength="1000">${esc(doc?.description || '')}</textarea></label>
      <div data-files></div>
      <p class="muted small">${t('Chỉ đăng tài liệu bạn có quyền chia sẻ. Không đưa thông tin cá nhân của học sinh vào tài liệu.')}</p>
      <p class="form-error" role="alert"></p>
      <button class="btn block">${icon('check')} ${t(id ? 'Lưu thay đổi' : 'Đăng tài liệu')}</button>
    </form>`;
  const el = $('form', view);
  const picker = filePicker($('[data-files]', view), { kind: 'tv', max: 1, initial: doc ? [doc.file] : [], label: 'Chọn tệp tài liệu' });
  clearErrorOnEdit(el);
  el.onsubmit = async (e) => {
    e.preventDefault();
    const error = $('.form-error', el);
    const button = $('button.btn.block', el);
    if (picker.busy()) { error.textContent = t('Đợi tệp tải lên xong đã.'); return; }
    if (!picker.ids().length) { error.textContent = t('Hãy chọn tệp tài liệu.'); return; }
    button.disabled = true;
    error.textContent = '';
    try {
      const body = { ...Object.fromEntries(new FormData(el)), fileId: picker.ids()[0] };
      await api(id ? `/api/thu-vien/${id}` : '/api/thu-vien', { method: id ? 'PATCH' : 'POST', body });
      toast(t(id ? 'Đã lưu tài liệu.' : 'Đã đăng. Học sinh của bạn nhận được thông báo.'), 'ok');
      location.hash = '#/thu-vien';
    } catch (err) { error.textContent = err.message; button.disabled = false; }
  };
}
