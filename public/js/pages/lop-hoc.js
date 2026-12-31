// Trang Lớp học: học sinh vào lớp bằng mã và làm bài được giao; thầy cô tạo lớp, giao đề, xem bảng điểm.
import { $, $$, esc, icon, toast, options, confirmDialog, copyText, fmtDate, SUBJECTS } from '../ui.js';
import { t } from '../i18n.js';
import { api } from '../core.js';
import { renderMarkdown } from '../markdown.js';
import { reviewPaper, printPaper, examSubjects } from './thi-thu.js';

const style = document.createElement('style');
style.textContent = `
.cl-code{font-size:2rem;font-weight:800;letter-spacing:.3rem;color:var(--cyan);font-variant-numeric:tabular-nums}
.cl-row{display:flex;gap:.5rem;flex-wrap:wrap;align-items:flex-end}
.cl-row input{flex:1;min-width:10rem}
.cl-table{width:100%;border-collapse:collapse;font-size:.92rem}
.cl-table td,.cl-table th{padding:.45rem .35rem;border-bottom:1px solid var(--line);text-align:left;overflow-wrap:anywhere}
.cl-table td:last-child,.cl-table th:last-child{text-align:right;white-space:nowrap}`;
document.head.append(style);

const md = (text) => `<div class="md">${renderMarkdown(text)}</div>`;
const thinking = (label) => `<p class="thinking"><span class="typing"><i></i><i></i><i></i></span> ${esc(label)}</p>`;
const failed = (message) => `<p class="form-error" role="alert">${esc(message)}</p>`;
const num = (x) => Number(x).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
const GRADES = Array.from({ length: 12 }, (_, i) => [String(i + 1), `Lớp ${i + 1}`]);
const STATUS = { new: 'Chưa làm', doing: 'Đang làm', done: 'Đã nộp', late: 'Quá hạn' };
const due = (ms) => (ms ? `${t('Hạn nộp')}: ${fmtDate(ms)}` : t('Không có hạn nộp'));

/** Bảng điểm cho Excel (phân cách bằng tab, mở đúng cột ở mọi cài đặt vùng); ô bắt đầu bằng = + - @ được chặn để không chạy như công thức. */
export function toCsv(rows) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replaceAll('"', '""')}"`;
  };
  return `\ufeff${rows.map((r) => r.map(cell).join('\t')).join('\r\n')}`;
}

// Excel đọc đúng tiếng Việt và đúng cột nhất với UTF-16.
const utf16 = (text) => new Uint8Array(Array.from({ length: text.length }, (_, i) => [text.charCodeAt(i) & 255, text.charCodeAt(i) >> 8]).flat());

export function render(view, params) {
  let alive = true;
  const classId = Number(params.get('id')) || 0;
  const resultId = Number(params.get('kq')) || 0;

  view.innerHTML = `
  <div class="lt">
    <header class="page-head">
      <span class="head-icon">${icon('users')}</span>
      <div><h1>${t('Lớp')} <span>${t('học')}</span></h1><p>${t('Vào lớp bằng mã, làm bài thầy cô giao.')}</p></div>
    </header>
    <a class="btn ghost small ex-back" data-back href="#/${classId || resultId ? 'lop-hoc' : 'luyen-tap'}">← ${t(classId || resultId ? 'Các lớp' : 'Luyện tập')}</a>
    <div class="lt" data-root>${thinking(t('Đang tải…'))}</div>
  </div>`;
  const root = $('[data-root]', view);

  // Gọi API từ một nút bấm: khóa nút, báo lỗi, rồi chạy tiếp nếu trang còn mở.
  async function act(button, url, options_, after) {
    button.disabled = true;
    try {
      const result = await api(url, options_);
      if (alive) after?.(result);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      button.disabled = false;
    }
  }
  const ask = async (message, label, button, url, options_, after) => {
    if (await confirmDialog(message, label)) act(button, url, options_, after);
  };

  /* ---------- Trang chính ---------- */
  async function home() {
    try {
      const d = await api('/api/lop');
      if (!alive) return;
      root.innerHTML = `
        <section class="panel stack">
          <h3>${icon('plus')} ${t('Vào lớp')}</h3>
          <div class="cl-row"><input data-code maxlength="12" autocapitalize="characters" autocomplete="off" placeholder="${t('Mã lớp 6 ký tự')}" aria-label="${t('Mã lớp 6 ký tự')}"><button type="button" class="btn" data-join>${t('Vào lớp')}</button></div>
          <p class="muted small">${t('Thầy cô lớp đó sẽ thấy tên của bạn và điểm các bài được giao.')}</p>
          <div class="ex-list">${d.joined.map((c) => `<a class="ex-item" href="#/lop-hoc?id=${c.id}"><div><b>${esc(c.name)}</b><p>${esc(c.teacher)}</p></div><b>${c.todo ? `${c.todo} ${t('bài cần làm')}` : icon('check')}</b></a>`).join('') || `<p class="empty">${t('Bạn chưa vào lớp nào.')}</p>`}</div>
        </section>
        ${d.teacher ? `<section class="panel stack">
          <h3>${icon('cap')} ${t('Lớp tôi dạy')}</h3>
          <div class="cl-row"><input data-name maxlength="60" placeholder="${t('Tên lớp, ví dụ: Toán 12A1')}" aria-label="${t('Tên lớp')}"><button type="button" class="btn" data-create>${t('Tạo lớp')}</button></div>
          <div class="ex-list">${d.teaching.map((c) => `<a class="ex-item" href="#/lop-hoc?id=${c.id}"><div><b>${esc(c.name)}</b><p>${c.students} ${t('học sinh')} · ${c.assignments} ${t('bài')}</p></div><b>${esc(c.code)}</b></a>`).join('') || `<p class="empty">${t('Chưa có lớp nào.')}</p>`}</div>
        </section>` : ''}
        ${d.admin ? `<section class="panel stack">
          <h3>${icon('shield')} ${t('Cấp quyền thầy cô')}</h3>
          <p class="muted small">${t('Chỉ cấp cho người bạn biết rõ là thầy cô: họ tạo được lớp và thấy tên, điểm của học sinh trong lớp.')}</p>
          <div class="cl-row"><input type="email" data-email placeholder="${t('Email đã đăng ký của thầy cô')}" aria-label="Email"><button type="button" class="btn" data-grant>${t('Cấp quyền')}</button></div>
          <div class="ex-list">${d.teachers.map((x) => `<div class="ex-item"><div><b>${esc(x.name)}</b><p>${esc(x.email)}</p></div><button type="button" class="btn ghost small" data-revoke="${x.id}">${t('Thu quyền')}</button></div>`).join('') || `<p class="empty">${t('Chưa cấp cho ai. Tài khoản quản trị luôn có quyền này.')}</p>`}</div>
        </section>` : ''}`;
      $('[data-join]', root).onclick = (e) => act(e.currentTarget, '/api/lop/vao', { method: 'POST', body: { code: $('[data-code]', root).value } }, (r) => { location.hash = `#/lop-hoc?id=${r.id}`; });
      const create = $('[data-create]', root);
      if (create) create.onclick = () => act(create, '/api/lop', { method: 'POST', body: { name: $('[data-name]', root).value } }, (r) => { location.hash = `#/lop-hoc?id=${r.id}`; });
      const grant = $('[data-grant]', root);
      if (grant) grant.onclick = () => act(grant, '/api/lop/giao-vien', { method: 'POST', body: { email: $('[data-email]', root).value } }, (r) => { toast(`${t('Đã cấp quyền cho')} ${r.name}`, 'ok'); home(); });
      $$('[data-revoke]', root).forEach((b) => { b.onclick = () => ask(t('Thu quyền thầy cô của người này?'), 'Thu quyền', b, `/api/lop/giao-vien/${b.dataset.revoke}`, { method: 'DELETE' }, home); });
    } catch (err) {
      if (alive) root.innerHTML = failed(err.message);
    }
  }

  /* ---------- Một lớp ---------- */
  async function classPage() {
    try {
      const c = await api(`/api/lop/${classId}`);
      if (!alive) return;
      if (c.role === 'teacher') teacherClass(c); else studentClass(c);
    } catch (err) {
      if (alive) root.innerHTML = failed(err.message);
    }
  }

  function studentClass(c) {
    root.innerHTML = `
      <section class="panel stack">
        <h3>${esc(c.name)}</h3>
        <p class="muted small">${t('Thầy cô')}: ${esc(c.teacher)}</p>
        <div class="ex-list">${c.assignments.map((a) => `
          <div class="ex-item"><div><b>${esc(a.title)}</b><p>${a.minutes} ${t('phút')} · ${due(a.dueAt)} · ${t(STATUS[a.status])}${a.score != null ? ` · ${num(a.score)} ${t('điểm')}` : ''}</p></div>
          ${a.status === 'new' ? `<button type="button" class="btn small" data-start="${a.id}">${t('Làm bài')}</button>`
    : a.status === 'late' ? '' : `<a class="btn small" href="#/thi-thu?bai=${a.attemptId}">${t(a.status === 'done' ? 'Xem lại' : 'Làm tiếp')}</a>`}</div>`).join('') || `<p class="empty">${t('Thầy cô chưa giao bài nào.')}</p>`}</div>
        <button type="button" class="btn ghost" data-leave>${t('Rời lớp')}</button>
      </section>`;
    $$('[data-start]', root).forEach((b) => {
      b.onclick = () => ask(t('Bài này chỉ làm một lần và đồng hồ chạy ngay. Bắt đầu?'), 'Bắt đầu', b, `/api/lop/bai/${b.dataset.start}/lam`, { method: 'POST', body: {} }, (r) => { location.hash = `#/thi-thu?bai=${r.id}`; });
    });
    $('[data-leave]', root).onclick = (e) => ask(t('Rời lớp này?'), 'Rời lớp', e.currentTarget, `/api/lop/${classId}/roi`, { method: 'POST', body: {} }, () => { location.hash = '#/lop-hoc'; });
  }

  function teacherClass(c) {
    root.innerHTML = `
      <section class="panel stack">
        <h3>${esc(c.name)}</h3>
        <div class="cl-row"><span class="cl-code">${esc(c.code)}</span><button type="button" class="btn ghost small" data-copy>${icon('copy')} ${t('Sao chép mã')}</button></div>
        <p class="muted small">${t('Gửi mã này cho học sinh. Các em vào Luyện tập → Lớp học → nhập mã.')}</p>
      </section>
      <section class="panel stack" data-compose></section>
      <section class="panel stack">
        <h3>${icon('list')} ${t('Bài đã giao')}</h3>
        <div class="ex-list">${c.assignments.map((a) => `
          <div class="ex-item"><div><b>${esc(a.title)}</b><p>${due(a.dueAt)} · ${a.done}/${c.members.length} ${t('đã nộp')}${a.average != null ? ` · ${t('trung bình')} ${num(a.average)}` : ''}</p></div>
          <div class="lt-actions"><a class="btn small" href="#/lop-hoc?kq=${a.id}">${t('Bảng điểm')}</a><button type="button" class="btn ghost small" data-drop="${a.id}" aria-label="${t('Xóa bài')}">${icon('trash')}</button></div></div>`).join('') || `<p class="empty">${t('Chưa giao bài nào.')}</p>`}</div>
      </section>
      <section class="panel stack">
        <h3>${icon('users')} ${t('Học sinh')} (${c.members.length})</h3>
        <div class="ex-list">${c.members.map((m) => `<div class="ex-item"><b>${esc(m.name)}</b><button type="button" class="btn ghost small" data-kick="${m.id}" aria-label="${t('Xóa khỏi lớp')}">${icon('x')}</button></div>`).join('') || `<p class="empty">${t('Chưa có học sinh nào vào lớp.')}</p>`}</div>
        <button type="button" class="btn ghost" data-delete>${icon('trash')} ${t('Xóa lớp')}</button>
      </section>`;
    $('[data-copy]', root).onclick = () => copyText(c.code);
    $$('[data-drop]', root).forEach((b) => { b.onclick = () => ask(t('Xóa bài này? Học sinh sẽ không thấy nữa.'), 'Xóa', b, `/api/lop/bai/${b.dataset.drop}`, { method: 'DELETE' }, classPage); });
    $$('[data-kick]', root).forEach((b) => { b.onclick = () => ask(t('Xóa học sinh này khỏi lớp?'), 'Xóa', b, `/api/lop/${classId}/hs/${b.dataset.kick}`, { method: 'DELETE' }, classPage); });
    $('[data-delete]', root).onclick = (e) => ask(t('Xóa cả lớp cùng danh sách bài và học sinh? Không khôi phục được.'), 'Xóa lớp', e.currentTarget, `/api/lop/${classId}`, { method: 'DELETE' }, () => { location.hash = '#/lop-hoc'; });
    compose($('[data-compose]', root));
  }

  /* ---------- Soạn đề và giao ---------- */
  function compose(box, message = '') {
    box.innerHTML = `
      <h3>${icon('edit')} ${t('Giao bài mới')}</h3>
      <div class="lt-grid">
        <label>${t('Loại đề')}<select data-kind>${options([['tracnghiem', 'Trắc nghiệm theo chủ đề'], ['thpt', 'Đề thi thử tốt nghiệp']], 'tracnghiem')}</select></label>
        <label>${t('Môn học')}<select data-subject></select></label>
        <label data-quiz>${t('Lớp')}<select data-grade>${options(GRADES, '12')}</select></label>
        <label data-quiz>${t('Số câu')}<select data-count>${options([['5', '5 câu'], ['10', '10 câu'], ['15', '15 câu'], ['20', '20 câu']], '10')}</select></label>
      </div>
      <label data-quiz>${t('Chủ đề (không bắt buộc)')}<input data-topic maxlength="100" placeholder="${t('Ví dụ: phương trình bậc hai')}"></label>
      <label class="check"><input type="checkbox" data-fresh> ${t('Thêm câu mới bằng AI')}</label>
      <button type="button" class="btn block" data-make>${icon('bolt')} ${t('Soạn đề để xem trước')}</button>
      ${message ? failed(message) : ''}`;
    const kind = $('[data-kind]', box);
    const sync = () => {
      const exam = kind.value === 'thpt';
      $$('[data-quiz]', box).forEach((el) => { el.hidden = exam; });
      const current = $('[data-subject]', box).value || 'math';
      const list = exam ? examSubjects() : SUBJECTS.filter(([id]) => id !== 'auto').map(([id, label]) => [id, label]);
      $('[data-subject]', box).innerHTML = options(list, list.some(([id]) => id === current) ? current : 'math');
    };
    kind.onchange = sync;
    sync();
    $('[data-make]', box).onclick = async () => {
      const body = {
        kind: kind.value, subject: $('[data-subject]', box).value, grade: Number($('[data-grade]', box).value),
        count: Number($('[data-count]', box).value), topic: $('[data-topic]', box).value.trim(), fresh: $('[data-fresh]', box).checked
      };
      box.innerHTML = thinking(t('AI đang soạn đề, đề thi thử có thể mất 1–3 phút…'));
      try {
        const paper = await api(`/api/lop/${classId}/de`, { method: 'POST', body });
        if (alive) review(box, paper);
      } catch (err) { if (alive) compose(box, err.message); }
    };
  }

  function review(box, paper) {
    box.innerHTML = `
      <h3>${icon('search')} ${t('Xem trước đề')}</h3>
      <p>${t('Đề do AI soạn. Thầy cô đọc lại đáp án trước khi giao; câu sai thì bấm bỏ.')}</p>
      <label>${t('Tên bài')}<input data-title maxlength="80" value="${esc(paper.title)}"></label>
      <label>${t('Hạn nộp (không bắt buộc)')}<input type="datetime-local" data-due></label>
      <p class="muted small">${t('Có hạn nộp thì học sinh chỉ xem được đáp án sau hạn đó.')}</p>
      <div class="lt-actions"><button type="button" class="btn" data-give>${icon('send')} ${t('Giao cho lớp')}</button><button type="button" class="btn ghost" data-print="1">${icon('download')} ${t('In kèm đáp án')}</button><button type="button" class="btn ghost" data-print="0">${icon('download')} ${t('In đề')}</button><button type="button" class="btn ghost" data-again>${t('Soạn đề khác')}</button></div>
      ${reviewPaper(paper.questions, (i) => `<div><button type="button" class="btn ghost small" data-bad="${i}">${icon('x')} ${t(paper.kind === 'thpt' ? 'Đổi câu khác' : 'Bỏ câu này')}</button></div>`)}`;
    $$('[data-print]', box).forEach((b) => { b.onclick = () => printPaper(paper, b.dataset.print === '1'); });
    $('[data-again]', box).onclick = () => compose(box);
    $$('[data-bad]', box).forEach((b) => {
      b.onclick = () => {
        const keep = { title: $('[data-title]', box).value, due: $('[data-due]', box).value };
        act(b, `/api/lop/${classId}/bo-cau`, { method: 'POST', body: { paperId: paper.paperId, index: Number(b.dataset.bad) } }, (next) => {
          const top = window.scrollY;
          review(box, next);
          $('[data-title]', box).value = keep.title;
          $('[data-due]', box).value = keep.due;
          window.scrollTo(0, top);
        });
      };
    });
    $('[data-give]', box).onclick = (e) => {
      const when = $('[data-due]', box).value;
      act(e.currentTarget, `/api/lop/${classId}/giao`, { method: 'POST', body: { paperId: paper.paperId, title: $('[data-title]', box).value, dueAt: when ? new Date(when).getTime() : 0 } }, () => { toast(t('Đã giao bài cho lớp.'), 'ok'); classPage(); });
    };
    box.scrollIntoView({ block: 'start' });
  }

  /* ---------- Bảng điểm ---------- */
  async function results() {
    try {
      const r = await api(`/api/lop/bai/${resultId}/ket-qua`);
      if (!alive) return;
      $('[data-back]', view).href = `#/lop-hoc?id=${r.classId}`;
      $('[data-back]', view).textContent = `← ${r.className}`;
      const done = r.rows.filter((x) => x.status === 'done').length;
      root.innerHTML = `
        <section class="panel stack">
          <h3>${esc(r.title)}</h3>
          <p class="muted small">${due(r.dueAt)} · ${done}/${r.rows.length} ${t('đã nộp')}${r.average != null ? ` · ${t('trung bình')} ${num(r.average)}` : ''}</p>
          <table class="cl-table"><thead><tr><th>${t('Học sinh')}</th><th>${t('Trạng thái')}</th><th>${t('Điểm')}</th></tr></thead>
            <tbody>${r.rows.map((x) => `<tr><td>${esc(x.name)}</td><td>${t(STATUS[x.status])}</td><td>${x.score != null ? num(x.score) : '—'}</td></tr>`).join('')}</tbody></table>
          <button type="button" class="btn ghost" data-csv>${icon('download')} ${t('Tải bảng điểm (mở bằng Excel)')}</button>
        </section>
        ${r.hardest.length ? `<section class="panel stack"><h3>${icon('flag')} ${t('Câu nhiều em sai nhất')}</h3>${r.hardest.map((q) => `<div class="lt-q"><b>${r.kind === 'thpt' ? `${t('Phần')} ${['I', 'II', 'III'][q.part - 1]}, ${t('câu')}` : t('Câu')} ${q.number}: ${q.percent}% ${t('chưa trọn điểm')}</b>${md(q.question)}</div>`).join('')}</section>` : ''}`;
      $('[data-csv]', root).onclick = () => {
        const csv = toCsv([['Học sinh', 'Trạng thái', 'Điểm', 'Nộp lúc'], ...r.rows.map((x) => [x.name, STATUS[x.status], x.score != null ? String(x.score).replace('.', ',') : '', x.at ? fmtDate(x.at) : ''])]);
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([utf16(csv)], { type: 'text/csv;charset=utf-16le' }));
        link.download = 'bang-diem.csv';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
      };
    } catch (err) {
      if (alive) root.innerHTML = failed(err.message);
    }
  }

  if (resultId) results(); else if (classId) classPage(); else home();
  return () => { alive = false; };
}
