// Trang Khóa học: danh sách (tìm, lọc theo môn và lớp) và trang từng khóa (bài giảng, tiến độ, đánh giá).
import { $, $$, esc, icon, toast, confirmDialog, fmtDate, SUBJECTS, subjectInfo } from '../ui.js';
import { t } from '../i18n.js';
import { api } from '../core.js';
import { renderMarkdown } from '../markdown.js';

export const COURSE_SUBJECTS = SUBJECTS.filter(([id]) => id !== 'auto');
export const GRADES = [['0', 'Mọi lớp'], ...Array.from({ length: 12 }, (_, i) => [String(i + 1), `Lớp ${i + 1}`])];
export const gradeName = (grade) => (Number(grade) ? `${t('Lớp')} ${grade}` : t('Mọi lớp'));
export const subjectName = (id) => t(subjectInfo(id)[1]);

/** Ảnh bìa khóa học; chưa có ảnh thì dùng nền màu theo môn. */
export const coverHtml = (course, badge = false) => `<span class="kh-cover sub-${esc(course.subject)}">
  ${course.cover ? `<img src="${esc(course.cover)}" alt="" loading="lazy">` : icon(subjectInfo(course.subject)[2])}
  ${badge ? `<em class="kh-badge sub-${esc(course.subject)}">${esc(subjectName(course.subject))}</em>` : ''}
</span>`;

export const ratingHtml = (course) => (course.rating
  ? `<span class="kh-star">${icon('star')} ${course.rating.toLocaleString('vi-VN')}</span>`
  : `<span class="muted">${t('Chưa có đánh giá')}</span>`);

const thinking = () => `<p class="thinking"><span class="typing"><i></i><i></i><i></i></span> ${t('Đang tải…')}</p>`;
const failed = (message) => `<p class="form-error" role="alert">${esc(message)}</p>`;
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();

export function render(view, params) {
  const id = Number(params.get('id')) || 0;
  return id ? detail(view, id) : catalog(view);
}

/* ---------- Danh sách ---------- */
const filter = { q: '', subject: '', grade: '', mine: false };

function catalog(view) {
  let alive = true;
  view.innerHTML = `
  <header class="page-head kh-banner">
    <span class="head-icon">${icon('book')}</span>
    <div><h1>${t('Khóa')} <span>${t('học')}</span></h1><p>${t('Học tập hiệu quả cùng khóa học của thầy cô')}</p></div>
  </header>
  <form class="kh-filters" data-filters>
    <label class="kh-search">${icon('search')}<input type="search" name="q" maxlength="80" value="${esc(filter.q)}" placeholder="${t('Tìm kiếm khóa học…')}" aria-label="${t('Tìm kiếm khóa học…')}"></label>
    <select name="subject" aria-label="${t('Môn học')}"><option value="">${t('Tất cả môn')}</option>${COURSE_SUBJECTS.map(([v, n]) => `<option value="${v}"${filter.subject === v ? ' selected' : ''}>${esc(t(n))}</option>`).join('')}</select>
    <select name="grade" aria-label="${t('Lớp')}"><option value="">${t('Tất cả lớp')}</option>${GRADES.slice(1).map(([v, n]) => `<option value="${v}"${filter.grade === v ? ' selected' : ''}>${t(n)}</option>`).join('')}</select>
    <button class="btn">${icon('filter')} ${t('Lọc')}</button>
  </form>
  <div class="tabs kh-two"><button type="button" data-mine="0" aria-selected="${!filter.mine}">${t('Tất cả')}</button><button type="button" data-mine="1" aria-selected="${filter.mine}">${t('Đang học')}</button></div>
  <div data-list>${thinking()}</div>`;

  const list = $('[data-list]', view);
  const form = $('[data-filters]', view);
  let data = null;

  const paint = () => {
    if (!data) return;
    const q = plain(filter.q.trim());
    const courses = data.courses.filter((c) => (!filter.mine || c.enrolled)
      && (!filter.subject || c.subject === filter.subject)
      && (!filter.grade || !c.grade || c.grade === Number(filter.grade))
      && (!q || plain(`${c.title} ${c.teacher} ${c.description}`).includes(q)));
    list.innerHTML = courses.length ? `<div class="kh-grid">${courses.map((c) => `
      <article class="kh-card">
        <a href="#/khoa-hoc?id=${c.id}" tabindex="-1">${coverHtml(c, true)}</a>
        <div class="kh-body">
          <h3><a href="#/khoa-hoc?id=${c.id}">${esc(c.title)}</a></h3>
          <p class="kh-meta">${icon('user')} <span>GV. ${esc(c.teacher)}</span><span class="tag">${gradeName(c.grade)}</span>${c.published ? '' : `<span class="tag bad">${t('Đang ẩn')}</span>`}</p>
          <p class="kh-meta">${icon('users')} <span>${c.students} ${t('học viên')}</span>${ratingHtml(c)}</p>
          ${c.enrolled || c.own
    ? `<a class="btn ghost block" href="#/khoa-hoc?id=${c.id}">${icon('book')} ${t(c.enrolled ? 'Vào học' : 'Khóa của bạn')}</a>`
    : `<button type="button" class="btn block" data-join="${c.id}">${icon('play')} ${t('Đăng ký học')}</button>`}
        </div>
      </article>`).join('')}</div>`
      : `<p class="panel empty">${icon('book')}<br>${t(data.courses.length ? 'Không có khóa học nào khớp bộ lọc.' : 'Chưa có khóa học nào. Khóa học do giáo viên đã được duyệt tạo ra.')}</p>`;

    $$('[data-join]', list).forEach((button) => {
      button.onclick = async () => {
        button.disabled = true;
        try {
          await api(`/api/khoa-hoc/${button.dataset.join}/dang-ky`, { method: 'POST', body: {} });
          toast(t('Đã đăng ký khóa học.'), 'ok');
          location.hash = `#/khoa-hoc?id=${button.dataset.join}`;
        } catch (err) { toast(err.message, 'error'); button.disabled = false; }
      };
    });
  };

  const read = () => {
    const f = new FormData(form);
    Object.assign(filter, { q: String(f.get('q')), subject: String(f.get('subject')), grade: String(f.get('grade')) });
    paint();
  };
  form.onsubmit = (e) => { e.preventDefault(); read(); };
  form.oninput = read;
  $$('[data-mine]', view).forEach((b) => {
    b.onclick = () => {
      filter.mine = b.dataset.mine === '1';
      $$('[data-mine]', view).forEach((x) => x.setAttribute('aria-selected', x === b));
      paint();
    };
  });

  api('/api/khoa-hoc').then((d) => { if (alive) { data = d; paint(); } }).catch((err) => { if (alive) list.innerHTML = failed(err.message); });
  return () => { alive = false; };
}

/* ---------- Trang một khóa ---------- */
function detail(view, id) {
  let alive = true;
  view.innerHTML = `<a class="btn ghost small ex-back" href="#/khoa-hoc">← ${t('Khóa học')}</a><div class="stack" data-root>${thinking()}</div>`;
  const root = $('[data-root]', view);
  const open = new Set(); // bài đang mở, giữ nguyên khi vẽ lại

  async function load() {
    let c;
    try { c = await api(`/api/khoa-hoc/${id}`); } catch (err) { if (alive) root.innerHTML = failed(err.message); return; }
    if (!alive) return;
    const studying = c.role === 'student';
    const seen = c.lessons.filter((l) => l.done).length;
    root.innerHTML = `
    <section class="panel kh-head">
      ${coverHtml(c, true)}
      <div class="stack">
        <h2>${esc(c.title)}</h2>
        <p class="kh-meta">${icon('user')} <span>GV. ${esc(c.teacher)}</span><span class="tag">${gradeName(c.grade)}</span></p>
        <p class="kh-meta">${icon('users')} <span>${c.students} ${t('học viên')}</span>${ratingHtml(c)}${c.ratings ? `<small>(${c.ratings} ${t('lượt')})</small>` : ''}</p>
        ${c.description ? `<p class="kh-desc">${esc(c.description)}</p>` : ''}
        ${studying && c.lessons.length ? `<div><div class="kh-progress"><i style="width:${Math.round((seen / c.lessons.length) * 100)}%"></i></div><small>${t('Đã học')} ${seen}/${c.lessons.length} ${t('bài')}</small></div>` : ''}
        <div class="row wrap">
          ${c.role === 'visitor' ? `<button type="button" class="btn" data-join>${icon('play')} ${t('Đăng ký học')}</button>` : ''}
          ${c.manage ? `<a class="btn ghost" href="#/cai-dat?tab=bai-giang&khoa=${c.id}">${icon('edit')} ${t('Quản lý bài giảng')}</a><button type="button" class="btn ghost" data-remove>${icon('trash')} ${t('Xóa khóa học')}</button>` : ''}
          ${studying ? `<button type="button" class="btn ghost small" data-leave>${t('Rời khóa học')}</button>` : ''}
        </div>
      </div>
    </section>
    ${c.notices.length ? `<section class="panel stack"><h3>${icon('bell')} ${t('Thông báo của giáo viên')}</h3>${c.notices.map((n) => `<article class="news"><small>${fmtDate(n.at)}</small><p>${esc(n.body)}</p></article>`).join('')}</section>` : ''}
    <section class="panel stack">
      <h3>${icon('list')} ${t('Bài giảng')} (${c.lessons.length})</h3>
      ${c.lessons.length ? c.lessons.map((l, i) => (c.role === 'visitor'
    ? `<p class="kh-lesson locked">${icon('lock')} <span>${i + 1}. ${esc(l.title)}</span></p>`
    : `<details class="kh-lesson" data-lesson="${l.id}"${open.has(l.id) ? ' open' : ''}>
            <summary>${l.done ? icon('check') : icon('book')} <span>${i + 1}. ${esc(l.title)}</span></summary>
            ${l.content ? `<div class="md">${renderMarkdown(l.content)}</div>` : ''}
            ${l.link ? `<p><a class="btn ghost small" href="${esc(l.link)}" target="_blank" rel="noopener noreferrer">${icon('globe')} ${t('Mở tài liệu / video')}</a></p>` : ''}
            ${studying ? `<label class="check"><input type="checkbox" data-done="${l.id}"${l.done ? ' checked' : ''}> ${t('Đã học xong')}</label>` : ''}
          </details>`)).join('') : `<p class="muted">${t('Giáo viên chưa đăng bài.')}</p>`}
    </section>
    ${studying ? `<section class="panel stack"><h3>${icon('star')} ${t('Đánh giá khóa học')}</h3>
      <div class="kh-rate">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-rate="${n}" aria-pressed="${c.myRating >= n}" aria-label="${n} ${t('sao')}">${icon('star')}</button>`).join('')}</div></section>` : ''}`;

    const act = async (url, body, after = load) => {
      try {
        await api(url, { method: 'POST', body });
        if (alive) await after();
      } catch (err) { toast(err.message, 'error'); }
    };
    const join = $('[data-join]', root);
    if (join) join.onclick = () => { join.disabled = true; act(`/api/khoa-hoc/${id}/dang-ky`, {}); };
    const leave = $('[data-leave]', root);
    if (leave) leave.onclick = async () => { if (await confirmDialog(t('Rời khóa học này? Tiến độ sẽ bị xóa.'))) act(`/api/khoa-hoc/${id}/roi`, {}); };
    const remove = $('[data-remove]', root);
    if (remove) {
      remove.onclick = async () => {
        if (!(await confirmDialog(t('Xóa khóa học cùng toàn bộ bài giảng và danh sách học viên?'), 'Xóa'))) return;
        try {
          await api(`/api/khoa-hoc/${id}`, { method: 'DELETE' });
          location.hash = '#/khoa-hoc';
        } catch (err) { toast(err.message, 'error'); }
      };
    }
    $$('[data-lesson]', root).forEach((d) => { d.ontoggle = () => (d.open ? open.add(Number(d.dataset.lesson)) : open.delete(Number(d.dataset.lesson))); });
    $$('[data-done]', root).forEach((box) => { box.onchange = () => act(`/api/khoa-hoc/${id}/tien-do`, { lessonId: Number(box.dataset.done), done: box.checked }); });
    $$('[data-rate]', root).forEach((b) => {
      b.onclick = () => act(`/api/khoa-hoc/${id}/danh-gia`, { rating: Number(b.dataset.rate) }, async () => { toast(t('Cảm ơn bạn đã đánh giá.'), 'ok'); await load(); });
    });
  }

  load();
  return () => { alive = false; };
}
