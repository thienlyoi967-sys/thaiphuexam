// Trang giáo viên trong Cài đặt: quản lý khóa học, bài giảng, thống kê, giấy khen, thông báo, bảo mật.
// Kèm phần gửi yêu cầu xác thực giáo viên cho tài khoản chưa được duyệt.
import { $, $$, esc, icon, toast, modal, confirmDialog, formDialog, fmtDate, options } from '../ui.js';
import { t } from '../i18n.js';
import { state, api } from '../core.js';
import { fileToCanvas } from '../media.js';
import { showCertificate, openCertificate, vnDay } from '../certificate.js';
import { COURSE_SUBJECTS, GRADES, gradeName, subjectName, coverHtml, ratingHtml } from './courses.js';

/* ---------- Trạng thái giáo viên của tài khoản đang đăng nhập ---------- */
let cache = null;
export const cachedTeacher = () => (cache && cache.userId === state.user?.id ? cache.data : null);
export async function teacherInfo() {
  if (!state.user) return null;
  const userId = state.user.id;
  const data = await api('/api/giao-vien');
  cache = { userId, data };
  return data;
}

export const subjectField = (selected = '') =>
  `<label>${t('Môn dạy')}<select name="subject">${COURSE_SUBJECTS.map(([, name]) => `<option${name === selected ? ' selected' : ''}>${name}</option>`).join('')}</select></label>`;

/** Khung "Bạn là giáo viên?" trong Cài đặt của tài khoản chưa được duyệt. */
export function teacherRequestCard(info, refresh) {
  const card = document.createElement('section');
  card.className = 'panel stack';
  const pending = info.status === 'pending';
  card.innerHTML = `
    <h3>${icon('cap')} ${t('Bạn là giáo viên?')}</h3>
    <p class="muted">${t(pending ? 'Yêu cầu xác thực của bạn đang chờ quản trị viên duyệt. Trong lúc chờ, bạn vẫn dùng web bình thường.'
    : info.status === 'rejected' ? 'Yêu cầu trước chưa được duyệt. Bạn có thể sửa thông tin và gửi lại.'
      : 'Gửi yêu cầu xác thực để tạo khóa học và cấp giấy khen cho học sinh.')}</p>
    ${pending ? `<p><em class="tag">${t('Đang chờ duyệt')}</em> <small>${esc(info.school)} · ${esc(info.subject)}</small></p>` : ''}
    <button type="button" class="btn ${pending ? 'ghost' : ''}">${icon('send')} ${t(pending ? 'Sửa thông tin đã gửi' : 'Gửi yêu cầu xác thực')}</button>`;
  $('button', card).onclick = () => formDialog({
    title: t('Xác thực giáo viên'), submit: 'Gửi',
    fields: `<label>${t('Trường / nơi đang dạy')}<input name="school" maxlength="120" minlength="2" value="${esc(info.school)}" required></label>${subjectField(info.subject)}
      <p class="muted small">${t('Quản trị viên có thể liên hệ qua email của bạn để kiểm tra.')}</p>`,
    async onSubmit(data, m) {
      await api('/api/giao-vien/yeu-cau', { method: 'POST', body: data });
      m.close();
      toast(t('Đã gửi yêu cầu xác thực giáo viên.'), 'ok');
      refresh();
    }
  });
  return card;
}

/* ---------- Bảng điều khiển giáo viên ---------- */
const TABS = [
  ['khoa-hoc', 'Quản lý khóa học', 'cap'], ['bai-giang', 'Tài liệu & Bài giảng', 'folder'], ['thong-ke', 'Thống kê', 'chart'],
  ['giay-khen', 'Giấy khen', 'trophy'], ['thong-bao', 'Thông báo', 'bell'], ['bao-mat', 'Bảo mật', 'shield']
];
let activeTab = 'khoa-hoc';
let activeCourse = 0;

const loading = `<p class="thinking"><span class="typing"><i></i><i></i><i></i></span></p>`;
const failed = (message) => `<p class="form-error" role="alert">${esc(message)}</p>`;
const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/gi, 'd').toLowerCase();

async function coverData(file) {
  const source = await fileToCanvas(file);
  const out = Object.assign(document.createElement('canvas'), { width: 640, height: 360 });
  const scale = Math.max(out.width / source.width, out.height / source.height);
  const w = source.width * scale;
  const h = source.height * scale;
  out.getContext('2d').drawImage(source, (out.width - w) / 2, (out.height - h) / 2, w, h);
  let quality = 0.85;
  let data = out.toDataURL('image/jpeg', quality);
  while (data.length > 200_000 && quality > 0.35) data = out.toDataURL('image/jpeg', (quality -= 0.1));
  return data;
}

function courseDialog(course, done) {
  formDialog({
    title: t(course ? 'Chỉnh sửa khóa học' : 'Tạo khóa học mới'), submit: course ? 'Lưu' : 'Tạo khóa học',
    fields: `
      <label>${t('Tên khóa học')}<input name="title" minlength="3" maxlength="90" value="${esc(course?.title || '')}" placeholder="${t('Ví dụ: Toán 7 – Nắm vững kiến thức cơ bản')}" required></label>
      <label>${t('Môn học')}<select name="subject">${options(COURSE_SUBJECTS, course?.subject || 'math')}</select></label>
      <label>${t('Lớp')}<select name="grade">${options(GRADES, String(course?.grade ?? 0))}</select></label>
      <label>${t('Mô tả ngắn')}<textarea name="description" rows="3" maxlength="600">${esc(course?.description || '')}</textarea></label>
      <label>${t('Ảnh bìa (không bắt buộc)')}<input name="cover" type="file" accept="image/*"></label>
      ${course?.cover ? `<label class="check"><input type="checkbox" name="removeCover"> ${t('Bỏ ảnh bìa hiện tại')}</label>` : ''}
      <label class="check"><input type="checkbox" name="published"${course && !course.published ? '' : ' checked'}> ${t('Hiện cho học sinh đăng ký')}</label>`,
    async onSubmit(data, m) {
      const body = { title: data.title, subject: data.subject, grade: Number(data.grade), description: data.description, published: Boolean(data.published) };
      if (data.cover?.size) body.cover = await coverData(data.cover);
      else if (data.removeCover) body.cover = null;
      const result = await api(course ? `/api/khoa-hoc/${course.id}` : '/api/khoa-hoc', { method: course ? 'PATCH' : 'POST', body });
      m.close();
      toast(t(course ? 'Đã lưu khóa học.' : 'Đã tạo khóa học.'), 'ok');
      done(result.id || course.id);
    }
  });
}

function lessonDialog(courseId, lesson, done) {
  formDialog({
    title: t(lesson ? 'Sửa bài giảng' : 'Thêm bài giảng'),
    fields: `
      <label>${t('Tên bài')}<input name="title" minlength="2" maxlength="120" value="${esc(lesson?.title || '')}" required></label>
      <label>${t('Nội dung bài (viết được công thức $...$)')}<textarea name="content" rows="8" maxlength="20000">${esc(lesson?.content || '')}</textarea></label>
      <label>${t('Liên kết tài liệu hoặc video (https://)')}<input name="link" type="url" maxlength="500" value="${esc(lesson?.link || '')}" placeholder="https://drive.google.com/…"></label>`,
    async onSubmit(data, m) {
      await api(lesson ? `/api/khoa-hoc/bai/${lesson.id}` : `/api/khoa-hoc/${courseId}/bai`, { method: lesson ? 'PATCH' : 'POST', body: data });
      m.close();
      toast(t('Đã lưu bài giảng.'), 'ok');
      done();
    }
  });
}

export function teacherDashboard(view, { info, params, cards, actions }) {
  let alive = true;
  let data = null; // GET /api/giang-day
  let query = '';
  const u = state.user;
  const wanted = params.get('tab');
  if (TABS.some(([id]) => id === wanted)) activeTab = wanted;
  if (Number(params.get('khoa'))) activeCourse = Number(params.get('khoa'));

  const root = document.createElement('div');
  root.className = 'gv';
  root.innerHTML = `
    <label class="kh-search gv-search">${icon('search')}<input type="search" maxlength="80" placeholder="${t('Tìm kiếm khóa học, bài học…')}" aria-label="${t('Tìm kiếm khóa học, bài học…')}"></label>
    <header class="page-head kh-banner">
      <span class="head-icon">${icon('gear')}</span>
      <div><h1>${t('Cài')} <span>${t('đặt')}</span></h1><p>${t('Quản lý tài khoản và các tùy chọn của bạn')}</p></div>
    </header>
    <div class="gv-grid">
      <aside class="stack gv-side">
        <section class="panel gv-profile">
          <h3>${t('Thông tin giáo viên')}</h3>
          <button type="button" class="gv-avatar" data-avatar aria-label="${t('Đổi ảnh đại diện')}">${u.avatar ? `<img src="${esc(u.avatar)}" alt="">` : icon('cap')}<i>${icon('check')}</i></button>
          <b class="gv-name">${esc(u.name)}</b>
          <em class="tag gv-role">${t('Giáo viên')}</em>
          <p>${icon('mail')} <span>${esc(u.email)}</span></p>
          <p>${icon('calendar')} <span>${t('Tham gia')}: ${vnDay(u.createdAt)}</span></p>
          ${info.school ? `<p>${icon('home')} <span>${esc(info.school)}</span></p>` : ''}
          <button type="button" class="btn ghost block" data-profile>${icon('edit')} ${t('Chỉnh sửa thông tin')}</button>
        </section>
        <section class="panel">
          <h3>${t('Thống kê của bạn')}</h3>
          <div class="gv-stats" data-stats>
            <div>${icon('book')}<b>–</b><span>${t('Khóa học đã tạo')}</span></div>
            <div>${icon('users')}<b>–</b><span>${t('Học sinh tham gia')}</span></div>
            <div class="gold">${icon('star')}<b>–</b><span>${t('Đánh giá trung bình')}</span></div>
          </div>
        </section>
      </aside>
      <div class="gv-main stack">
        <div class="tabs gv-tabs" role="tablist">${TABS.map(([id, label, ic]) => `<button type="button" role="tab" data-gv="${id}" aria-selected="${id === activeTab}">${icon(ic)} <span>${t(label)}</span></button>`).join('')}</div>
        <div class="stack" data-pane>${loading}</div>
      </div>
    </div>`;

  // Giữ lại các khung cài đặt đã gắn sẵn sự kiện, đưa vào đúng thẻ.
  const logoutRow = cards.logoutRow;
  view.replaceChildren(root);
  if (logoutRow) view.append(logoutRow);
  const pane = $('[data-pane]', root);
  $('[data-avatar]', root).onclick = actions.avatar;
  $('[data-profile]', root).onclick = actions.profile;
  $('.gv-search input', root).oninput = (e) => {
    query = plain(e.target.value.trim());
    if (activeTab !== 'khoa-hoc' && activeTab !== 'bai-giang') select('khoa-hoc');
    else filterItems();
  };
  const filterItems = () => $$('[data-search]', pane).forEach((el) => { el.hidden = query && !el.dataset.search.includes(query); });

  async function reload() {
    const d = await api('/api/giang-day');
    if (!alive) return;
    data = d;
    if (!d.courses.some((c) => c.id === activeCourse)) activeCourse = d.courses[0]?.id || 0;
    const values = [d.stats.courses, d.stats.students, d.stats.rating ? d.stats.rating.toLocaleString('vi-VN') : '—'];
    $$('[data-stats] b', root).forEach((b, i) => { b.textContent = values[i]; });
    await paint();
  }

  const refresh = () => reload().catch((err) => toast(err.message, 'error'));
  const post = async (url, body = {}, method = 'POST') => {
    try { await api(url, { method, body: method === 'DELETE' ? undefined : body }); await reload(); return true; } catch (err) { toast(err.message, 'error'); return false; }
  };

  const picker = (label) => `<label>${t(label)}<select data-course>${data.courses.map((c) => `<option value="${c.id}"${c.id === activeCourse ? ' selected' : ''}>${esc(c.title)}</option>`).join('')}</select></label>`;
  const needCourse = () => `<section class="panel empty">${icon('book')}<p>${t('Bạn chưa có khóa học nào. Hãy tạo khóa học đầu tiên.')}</p><button type="button" class="btn" data-new>${icon('plus')} ${t('Tạo khóa học mới')}</button></section>`;
  const bindPicker = () => {
    const box = $('[data-course]', pane);
    if (box) box.onchange = () => { activeCourse = Number(box.value); paint(); };
  };
  const bindNew = () => $$('[data-new]', pane).forEach((b) => { b.onclick = () => courseDialog(null, (id) => { activeCourse = id; refresh(); }); });

  const setPublished = (c, published) => post(`/api/khoa-hoc/${c.id}`, { title: c.title, subject: c.subject, grade: c.grade, description: c.description, published }, 'PATCH');

  function more(c) {
    const m = modal({
      title: c.title,
      html: `<div class="stack">
        <a class="btn ghost" href="#/khoa-hoc?id=${c.id}">${icon('eye')} ${t('Xem trang khóa học')}</a>
        <button type="button" class="btn ghost" data-go="bai-giang">${icon('folder')} ${t('Bài giảng')}</button>
        <button type="button" class="btn ghost" data-go="giay-khen">${icon('trophy')} ${t('Cấp giấy khen')}</button>
        <button type="button" class="btn ghost" data-toggle-course>${icon('lock')} ${t(c.published ? 'Ẩn khỏi danh sách' : 'Hiện lại cho học sinh')}</button>
      </div>`
    });
    $$('[data-go]', m.el).forEach((b) => { b.onclick = () => { activeCourse = c.id; certSource = `course:${c.id}`; m.close(); select(b.dataset.go); }; });
    $('[data-toggle-course]', m.el).onclick = () => { m.close(); setPublished(c, !c.published); };
  }

  const panes = {
    'khoa-hoc'() {
      pane.innerHTML = `
        <section class="panel stack">
          <header><div><h3>${icon('book')} ${t('Khóa học của tôi')}</h3><small>${t('Quản lý các khóa học bạn đã tạo')}</small></div>
            <button type="button" class="btn" data-new>${icon('plus')} ${t('Tạo khóa học mới')}</button></header>
          ${data.courses.map((c) => `
          <article class="gv-course" data-search="${esc(plain(`${c.title} ${subjectName(c.subject)} ${c.description}`))}" data-id="${c.id}">
            ${coverHtml(c)}
            <div class="gv-info">
              <b>${esc(c.title)}</b>
              <p class="kh-meta"><span>${icon('book')} ${esc(subjectName(c.subject))} · ${gradeName(c.grade)}</span><span>${icon('users')} ${c.students} ${t('học sinh')}</span>
                <em class="tag ${c.published ? 'ok' : 'bad'}">${t(c.published ? 'Đang hoạt động' : 'Đang ẩn')}</em></p>
              ${c.description ? `<small>${esc(c.description)}</small>` : ''}
            </div>
            <div class="gv-actions">
              <button type="button" class="btn ghost small" data-do="stats">${icon('chart')} ${t('Thống kê')}</button>
              <button type="button" class="btn ghost small" data-do="edit">${icon('edit')} ${t('Chỉnh sửa')}</button>
              <button type="button" class="btn ghost small gv-delete" data-do="delete">${icon('trash')} ${t('Xóa')}</button>
              <button type="button" class="icon-btn" data-do="more" aria-label="${t('Thêm lựa chọn')}">${icon('dots')}</button>
            </div>
          </article>`).join('') || `<p class="empty">${icon('book')}<br>${t('Bạn chưa có khóa học nào. Bấm "Tạo khóa học mới".')}</p>`}
        </section>`;
      bindNew();
      $$('[data-do]', pane).forEach((b) => {
        b.onclick = async () => {
          const c = data.courses.find((x) => x.id === Number(b.closest('[data-id]').dataset.id));
          const what = b.dataset.do;
          if (what === 'stats') { activeCourse = c.id; select('thong-ke'); } else if (what === 'edit') courseDialog(c, refresh);
          else if (what === 'more') more(c);
          else if (await confirmDialog(t('Xóa khóa học cùng toàn bộ bài giảng và danh sách học viên?'), 'Xóa')) post(`/api/khoa-hoc/${c.id}`, undefined, 'DELETE');
        };
      });
      filterItems();
    },

    async 'bai-giang'() {
      if (!data.courses.length) { pane.innerHTML = needCourse(); return bindNew(); }
      const id = activeCourse;
      const d = await api(`/api/giang-day/${id}`);
      if (!alive || activeTab !== 'bai-giang' || id !== activeCourse) return;
      pane.innerHTML = `
        <section class="panel stack">
          <header><h3>${icon('folder')} ${t('Tài liệu & Bài giảng')}</h3><button type="button" class="btn" data-add>${icon('plus')} ${t('Thêm bài')}</button></header>
          ${picker('Khóa học')}
          ${d.lessons.map((l, i) => `
          <article class="gv-lesson" data-search="${esc(plain(`${l.title} ${l.content}`))}" data-i="${i}">
            <div class="gv-info"><b>${i + 1}. ${esc(l.title)}</b>
              <small>${l.link ? `${icon('globe')} ${esc(l.link)}` : esc(l.content.slice(0, 120))}</small></div>
            <div class="gv-actions">
              <button type="button" class="icon-btn" data-do="up"${i ? '' : ' disabled'} aria-label="${t('Chuyển lên')}">↑</button>
              <button type="button" class="icon-btn" data-do="down"${i < d.lessons.length - 1 ? '' : ' disabled'} aria-label="${t('Chuyển xuống')}">↓</button>
              <button type="button" class="icon-btn" data-do="edit" aria-label="${t('Sửa')}">${icon('edit')}</button>
              <button type="button" class="icon-btn" data-do="delete" aria-label="${t('Xóa')}">${icon('trash')}</button>
            </div>
          </article>`).join('') || `<p class="muted">${t('Khóa này chưa có bài nào.')}</p>`}
          <p class="muted small">${t('Web chưa lưu được tệp. Hãy tải tài liệu, video lên Google Drive hoặc YouTube rồi dán liên kết.')}</p>
        </section>`;
      bindPicker();
      $('[data-add]', pane).onclick = () => lessonDialog(id, null, refresh);
      $$('[data-do]', pane).forEach((b) => {
        b.onclick = async () => {
          const lesson = d.lessons[Number(b.closest('[data-i]').dataset.i)];
          const what = b.dataset.do;
          if (what === 'edit') return lessonDialog(id, lesson, refresh);
          if (what === 'delete') {
            if (await confirmDialog(t('Xóa bài giảng này?'), 'Xóa')) post(`/api/khoa-hoc/bai/${lesson.id}`, undefined, 'DELETE');
            return;
          }
          post(`/api/khoa-hoc/bai/${lesson.id}/chuyen`, { up: what === 'up' });
        };
      });
      filterItems();
    },

    async 'thong-ke'() {
      if (!data.courses.length) { pane.innerHTML = needCourse(); return bindNew(); }
      const id = activeCourse;
      const d = await api(`/api/giang-day/${id}`);
      if (!alive || activeTab !== 'thong-ke' || id !== activeCourse) return;
      const c = data.courses.find((x) => x.id === id);
      const total = d.lessons.length;
      const finished = d.students.filter((s) => total && s.done === total).length;
      pane.innerHTML = `
        <section class="panel stack">
          <h3>${icon('chart')} ${t('Thống kê khóa học')}</h3>
          ${picker('Khóa học')}
          <div class="stats kh-stats">
            <div class="panel"><b>${d.students.length}</b><span>${t('Học sinh')}</span></div>
            <div class="panel"><b>${finished}</b><span>${t('Đã học hết bài')}</span></div>
            <div class="panel"><b>${total}</b><span>${t('Bài giảng')}</span></div>
            <div class="panel"><b>${c.rating ? c.rating.toLocaleString('vi-VN') : '—'}</b><span>${t('Đánh giá')} (${c.ratings})</span></div>
          </div>
          ${d.students.length ? `<div class="table-wrap"><table><thead><tr><th>${t('Học sinh')}</th><th>${t('Bài đã học')}</th><th>${t('Sao')}</th><th>${t('Đăng ký lúc')}</th></tr></thead><tbody>
            ${d.students.map((s) => `<tr><td>${esc(s.name)}</td><td>${s.done}/${total}</td><td>${s.rating || '—'}</td><td>${fmtDate(s.joinedAt)}</td></tr>`).join('')}</tbody></table></div>`
    : `<p class="muted">${t('Chưa có học sinh đăng ký khóa này.')}</p>`}
          <div class="row wrap">${ratingHtml(c)}</div>
        </section>`;
      bindPicker();
    },

    'giay-khen': certificates,

    async 'thong-bao'() {
      const id = activeCourse;
      const d = data.courses.length ? await api(`/api/giang-day/${id}`) : null;
      if (!alive || activeTab !== 'thong-bao' || id !== activeCourse) return;
      pane.innerHTML = d ? `
        <section class="panel stack">
          <h3>${icon('send')} ${t('Gửi thông báo cho học sinh trong khóa')}</h3>
          ${picker('Khóa học')}
          <form class="stack"><label>${t('Nội dung')}<textarea name="body" rows="3" minlength="2" maxlength="1000" required></textarea></label><button class="btn">${icon('send')} ${t('Đăng thông báo')}</button></form>
          ${d.notices.map((n) => `<article class="news row" data-id="${n.id}"><div class="gv-info"><small>${fmtDate(n.at)}</small><p>${esc(n.body)}</p></div><button type="button" class="icon-btn" aria-label="${t('Xóa')}">${icon('trash')}</button></article>`).join('')}
        </section>` : needCourse();
      if (cards.notify) pane.append(cards.notify);
      bindPicker();
      bindNew();
      const form = $('form', pane);
      if (form && d) {
        form.onsubmit = async (e) => {
          e.preventDefault();
          if (await post(`/api/khoa-hoc/${id}/thong-bao`, { body: new FormData(form).get('body') })) toast(t('Đã đăng thông báo.'), 'ok');
        };
      }
      $$('[data-id] button', pane).forEach((b) => {
        b.onclick = async () => {
          if (await confirmDialog(t('Xóa thông báo này?'), 'Xóa')) post(`/api/khoa-hoc/thong-bao/${b.closest('[data-id]').dataset.id}`, undefined, 'DELETE');
        };
      });
    },

    'bao-mat'() {
      const grid = document.createElement('div');
      grid.className = 'cards';
      grid.append(...[cards.security, cards.theme, cards.other, cards.about].filter(Boolean));
      pane.replaceChildren(grid);
    }
  };

  /* ---------- Cấp giấy khen ---------- */
  let certSource = '';
  async function certificates() {
    const issued = (await api('/api/giay-khen')).issued || [];
    if (!alive || activeTab !== 'giay-khen') return;
    const sources = [...data.courses.map((c) => `course:${c.id}`), ...data.classes.map((c) => `class:${c.id}`)];
    if (!sources.includes(certSource)) certSource = sources.includes(`course:${activeCourse}`) ? `course:${activeCourse}` : sources[0] || '';
    const titleOf = () => {
      const [kind, id] = certSource.split(':');
      return (kind === 'class' ? data.classes.find((c) => c.id === Number(id))?.name : data.courses.find((c) => c.id === Number(id))?.title) || '';
    };
    const option = (kind, c) => `<option value="${kind}:${c.id}"${certSource === `${kind}:${c.id}` ? ' selected' : ''}>${esc(c.title || c.name)} (${c.students})</option>`;
    pane.innerHTML = `
      <section class="panel stack">
        <h3>${icon('trophy')} ${t('Cấp giấy khen')}</h3>
        <p class="muted">${t('Điền thông tin, xem trước đúng mẫu, rồi gửi cho học sinh.')}</p>
        ${sources.length ? `<label>${t('Khóa học hoặc lớp')}<select data-source>
          ${data.courses.length ? `<optgroup label="${t('Khóa học')}">${data.courses.map((c) => option('course', c)).join('')}</optgroup>` : ''}
          ${data.classes.length ? `<optgroup label="${t('Lớp học')}">${data.classes.map((c) => option('class', c)).join('')}</optgroup>` : ''}
        </select></label>` : `<p class="notice">${t('Bạn chưa có khóa học hay lớp nào. Vẫn xem thử được mẫu; muốn gửi thì tạo khóa học và chờ học sinh đăng ký.')}</p>`}
        <label>${t('Tên khóa học in trên giấy')}<input data-title maxlength="90" value="${esc(titleOf() || 'Toán 7 – Nắm vững kiến thức cơ bản')}"></label>
        <label>${t('Ngày cấp')}<input data-date type="date" min="2024-01-01" max="${vnDay(Date.now()).split('/').reverse().join('-')}" value="${vnDay(Date.now()).split('/').reverse().join('-')}"></label>
        <div data-students></div>
        <label>${t('Tên xem thử')}<input data-sample maxlength="50" value="Nguyễn Văn A"></label>
        <div class="cert-box" data-preview>${loading}</div>
        <button type="button" class="btn block" data-send disabled>${icon('send')} ${t('Gửi giấy khen')}</button>
      </section>
      <section class="panel stack">
        <h3>${icon('list')} ${t('Đã cấp')} (${issued.length})</h3>
        ${issued.map((c, i) => `<article class="gv-lesson" data-i="${i}">
          <div class="gv-info"><b>${esc(c.name)}</b><small>${esc(c.courseTitle)} · ${c.code} · ${vnDay(c.issuedAt)}</small></div>
          <div class="gv-actions">${c.revoked ? `<em class="tag bad">${t('Đã thu hồi')}</em>` : `<button type="button" class="btn ghost small" data-do="view">${icon('eye')} ${t('Xem')}</button><button type="button" class="btn ghost small gv-delete" data-do="revoke">${t('Thu hồi')}</button>`}</div>
        </article>`).join('') || `<p class="muted">${t('Chưa cấp giấy khen nào.')}</p>`}
      </section>`;

    const box = $('[data-students]', pane);
    const title = $('[data-title]', pane);
    const date = $('[data-date]', pane);
    const sample = $('[data-sample]', pane);
    const send = $('[data-send]', pane);
    let students = [];
    let timer = 0;
    let turn = 0;

    const chosen = () => $$('[data-student]', box).filter((row) => $('input[type=checkbox]', row).checked)
      .map((row) => ({ userId: Number(row.dataset.student), name: $('input[type=text]', row).value.trim() }));
    const preview = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        const mine = ++turn;
        const list = chosen();
        const at = Date.parse(`${date.value}T05:00:00Z`);
        const holder = document.createElement('div');
        await showCertificate(holder, { name: list[0]?.name || sample.value, courseTitle: title.value.trim(), code: `TPX-${(date.value || '').slice(0, 4)}-······`, issuedAt: at || Date.now() });
        if (alive && mine === turn && activeTab === 'giay-khen') $('[data-preview]', pane)?.replaceChildren(...holder.childNodes);
      }, 350);
    };
    const sync = () => {
      const n = chosen().length;
      send.disabled = !n;
      send.innerHTML = `${icon('send')} ${n ? `${t('Gửi giấy khen cho')} ${n} ${t('học sinh')}` : t('Chọn học sinh để gửi')}`;
      sample.closest('label').hidden = n > 0;
      preview();
    };

    const loadStudents = async () => {
      if (!certSource) return sync();
      const source = certSource;
      const [kind, id] = source.split(':');
      box.innerHTML = loading;
      try {
        const d = await api(kind === 'class' ? `/api/giang-day/lop/${id}` : `/api/giang-day/${id}`);
        if (!alive || source !== certSource) return;
        students = d.students;
        box.innerHTML = students.length ? `
          <label class="check"><input type="checkbox" data-all> <b>${t('Chọn tất cả')} (${students.length})</b></label>
          <p class="muted small">${t('Tên bên dưới là tên sẽ in, sửa được trước khi gửi.')}</p>
          <div class="gv-students">${students.map((s) => `<div data-student="${s.userId}"><input type="checkbox" aria-label="${esc(s.name)}"><input type="text" maxlength="50" value="${esc(s.name)}"></div>`).join('')}</div>`
          : `<p class="muted">${t(kind === 'class' ? 'Lớp này chưa có học sinh.' : 'Chưa có học sinh đăng ký khóa này.')}</p>`;
        const all = $('[data-all]', box);
        if (all) all.onchange = () => { $$('[data-student] input[type=checkbox]', box).forEach((x, i) => { x.checked = all.checked && i < 100; }); sync(); };
        $$('[data-student]', box).forEach((row) => {
          $('input[type=checkbox]', row).onchange = sync;
          $('input[type=text]', row).oninput = preview;
        });
      } catch (err) { box.innerHTML = failed(err.message); }
      sync();
    };

    const select_ = $('[data-source]', pane);
    if (select_) select_.onchange = () => { certSource = select_.value; title.value = titleOf(); loadStudents(); };
    title.oninput = preview;
    date.onchange = preview;
    sample.oninput = preview;
    send.onclick = async () => {
      const recipients = chosen();
      const [kind, id] = certSource.split(':');
      if (!(await confirmDialog(`${t('Gửi giấy khen cho')} ${recipients.length} ${t('học sinh')}?`, 'Gửi'))) return;
      send.disabled = true;
      try {
        const r = await api('/api/giay-khen', { method: 'POST', body: { source: kind, sourceId: Number(id), courseTitle: title.value, date: date.value, recipients } });
        toast(`${t('Đã gửi')} ${r.sent} ${t('giấy khen')}.${r.skipped.length ? ` ${t('Bỏ qua người đã có')}: ${r.skipped.join(', ')}` : ''}`, r.sent ? 'ok' : 'info');
        await certificates();
      } catch (err) { toast(err.message, 'error'); send.disabled = false; }
    };
    $$('[data-do]', pane).forEach((b) => {
      b.onclick = async () => {
        const item = issued[Number(b.closest('[data-i]').dataset.i)];
        if (b.dataset.do === 'view') return openCertificate(item);
        if (!(await confirmDialog(`${t('Thu hồi giấy khen của')} ${item.name}?`, 'Thu hồi'))) return;
        try { await api(`/api/giay-khen/${item.id}/thu-hoi`, { method: 'POST', body: {} }); await certificates(); } catch (err) { toast(err.message, 'error'); }
      };
    });
    await loadStudents();
  }

  async function paint() {
    const id = activeTab;
    $$('[data-gv]', root).forEach((b) => b.setAttribute('aria-selected', b.dataset.gv === id));
    if (!data && id !== 'bao-mat') return;
    try { await panes[id](); } catch (err) { if (alive) pane.innerHTML = failed(err.message); }
  }

  function select(id) {
    activeTab = id;
    history.replaceState(null, '', `#/cai-dat?tab=${id}`);
    pane.innerHTML = loading;
    // Lấy lại số liệu mỗi lần đổi thẻ để số học sinh luôn đúng.
    if (data) refresh(); else paint();
  }
  $$('[data-gv]', root).forEach((b) => { b.onclick = () => select(b.dataset.gv); });

  paint();
  reload().catch((err) => { if (alive) pane.innerHTML = failed(err.message); });
  return () => { alive = false; };
}
