// Trang Thi thử tốt nghiệp THPT: chọn đề, làm bài tính giờ (tự lưu), xem kết quả.
// Các hàm hiển thị đề cũng được trang Lớp học dùng lại.
import { $, $$, esc, icon, toast, options, confirmDialog, printDocument, fmtDate, SUBJECTS, subjectInfo } from '../ui.js';
import { t } from '../i18n.js';
import { state, api, store } from '../core.js';
import { renderMarkdown } from '../markdown.js';

const LETTERS = ['A', 'B', 'C', 'D'];
const STATEMENTS = ['a', 'b', 'c', 'd'];
const PART_NAMES = { 1: 'PHẦN I. Trắc nghiệm nhiều lựa chọn', 2: 'PHẦN II. Đúng hay sai', 3: 'PHẦN III. Trả lời ngắn' };

const style = document.createElement('style');
style.textContent = `
.ex-part{margin:.4rem 0 0;font-size:1rem;color:var(--cyan)}
.ex-tf{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.5rem;align-items:center;border-top:1px solid var(--line);padding-top:.5rem}
.ex-tf .md p{margin:0}
.ex-pick{display:flex;gap:.35rem}
.ex-pick label,.ex-mark{display:grid;place-items:center;min-width:3.1rem;padding:.4rem .5rem;border:1px solid var(--line2);border-radius:10px;font-size:.85rem;cursor:pointer}
.ex-pick input{position:absolute;opacity:0;width:1px;height:1px}
.ex-pick input:checked+span{font-weight:700}
.ex-pick label:has(input:checked){background:var(--primary);border-color:var(--primary);color:#fff}
.ex-pick label:has(input:focus-visible){outline:2px solid var(--cyan);outline-offset:2px}
.ex-mark{cursor:default}
.ex-mark.right{border-color:var(--ok);box-shadow:0 0 0 1px var(--ok) inset}
.ex-mark.wrong{border-color:var(--bad);box-shadow:0 0 0 1px var(--bad) inset}
.ex-short{display:flex;gap:.5rem}
.ex-short input{flex:1;min-width:0;font-size:1.05rem}
.ex-list{display:grid;gap:.6rem}
.ex-item{display:flex;align-items:center;justify-content:space-between;gap:.6rem;flex-wrap:wrap;border:1px solid var(--line);border-radius:14px;padding:.7rem .85rem}
.ex-item p{margin:.1rem 0 0;font-size:.82rem;color:var(--muted)}
a.ex-item,a.ex-item:hover{color:inherit;text-decoration:none}
a.ex-item:hover{border-color:var(--primary)}
.ex-back{justify-self:start}
@media print{#print-root .ex-part{font-size:1.05rem}#print-root .ex-st{padding-left:1rem;display:flex;gap:.4rem}}`;
document.head.append(style);

const md = (text) => `<div class="md">${renderMarkdown(text)}</div>`;
const thinking = (label) => `<p class="thinking"><span class="typing"><i></i><i></i><i></i></span> ${esc(label)}</p>`;
const failed = (message) => `<p class="form-error" role="alert">${esc(message)}</p>`;
const num = (x) => Number(x).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
const yesNo = (v) => (v ? t('Đúng') : t('Sai'));
const groups = (questions) => [1, 2, 3].map((part) => ({ part, list: questions.map((q, i) => ({ q, i })).filter((x) => x.q.part === part) })).filter((g) => g.list.length);
export const subjectName = (id) => t(subjectInfo(id)[1]);
export const examSubjects = () => SUBJECTS.filter(([id]) => ['math', 'physics', 'chemistry'].includes(id)).map(([id, label]) => [id, label]);

/** Một câu ở chế độ xem: có đáp án thì tô đúng/sai theo lựa chọn (nếu có). */
export function reviewQuestion(q, number, extra = '') {
  const key = q.answer !== undefined;
  const chose = q.chosen !== undefined;
  let body = '';
  if (q.part === 1) {
    body = q.options.map((o, i) => `<div class="lt-opt${key && i === q.answer ? ' right' : chose && i === q.chosen ? (key ? ' wrong' : ' right') : ''}"><b>${LETTERS[i]}.</b>${md(o)}</div>`).join('');
  } else if (q.part === 2) {
    body = q.statements.map((s, i) => {
      const mine = chose ? q.chosen?.[i] : null;
      const mark = key ? (chose ? (mine === q.answer[i] ? 'right' : 'wrong') : 'right') : '';
      const label = key ? (chose ? `${mine == null ? '—' : yesNo(mine)}${mine === q.answer[i] ? '' : ` → ${yesNo(q.answer[i])}`}` : yesNo(q.answer[i])) : mine == null ? '—' : yesNo(mine);
      return `<div class="ex-tf"><div>${md(`**${STATEMENTS[i]})** ${s}`)}</div><span class="ex-mark ${mark}">${label}</span></div>`;
    }).join('');
  } else {
    body = `${chose ? `<p>${t('Bạn trả lời')}: <b>${esc(q.chosen || '—')}</b></p>` : ''}${key ? `<p>${t('Đáp án')}: <b>${esc(q.answer)}</b></p>` : ''}`;
  }
  const points = q.points !== undefined ? ` · ${num(q.points)} ${t('điểm')}` : '';
  return `<div class="lt-q"><b>${t('Câu')} ${number}${points}</b>${md(q.question)}${body}${q.explanation ? `<b>${t('Giải thích')}</b>${md(q.explanation)}` : ''}${extra}</div>`;
}

/** Cả đề ở chế độ xem. extra(index) cho phép gắn thêm nút dưới mỗi câu. */
export function reviewPaper(questions, extra) {
  return groups(questions).map((g) => `<h3 class="ex-part">${t(PART_NAMES[g.part])}</h3>${g.list.map(({ q, i }, n) => reviewQuestion(q, n + 1, extra?.(i))).join('')}`).join('');
}

export function printPaper(paper, withKey) {
  const sheet = groups(paper.questions).map((g) => `<h2 class="ex-part">${t(PART_NAMES[g.part])}</h2>${g.list.map(({ q }, n) => `<div class="lt-pq"><b>${t('Câu')} ${n + 1}.</b>${md(q.question)}${
    q.options ? q.options.map((o, i) => `<div class="lt-po"><b>${LETTERS[i]}.</b>${md(o)}</div>`).join('') : ''}${
    q.statements ? q.statements.map((s, i) => `<div class="ex-st"><b>${STATEMENTS[i]})</b>${md(s)}</div>`).join('') : ''}${
    q.part === 3 ? `<p>${t('Trả lời')}: ..................</p>` : ''}</div>`).join('')}`).join('');
  const answer = (q) => (q.part === 1 ? LETTERS[q.answer] : q.part === 2 ? q.answer.map((v, i) => `${STATEMENTS[i]}-${v ? 'Đ' : 'S'}`).join(', ') : q.answer);
  const key = withKey ? `<div class="lt-pkey"><h2>${t('Đáp án')}</h2>${groups(paper.questions).map((g) => `<h2 class="ex-part">${t(PART_NAMES[g.part])}</h2>${g.list.map(({ q }, n) => `<div class="lt-pq"><b>${t('Câu')} ${n + 1}: ${esc(String(answer(q)))}</b>${md(q.explanation || '')}</div>`).join('')}`).join('')}</div>` : '';
  printDocument(paper.title, `<p>${t('Họ và tên')}: ............................................ ${t('Lớp')}: ..........</p><p>${t('Thời gian')}: ${paper.minutes} ${t('phút')}</p>${sheet}${key}`);
}

export function render(view, params) {
  let alive = true;
  let timer = null;
  let flush = null; // lưu nốt khi rời trang
  const attemptId = Number(params.get('bai')) || 0;

  view.innerHTML = `
  <div class="lt">
    <header class="page-head">
      <span class="head-icon">${icon('cap')}</span>
      <div><h1>${t('Thi thử')} <span>${t('tốt nghiệp')}</span></h1><p>${t('Đề 3 phần theo cấu trúc từ 2025, tính giờ và tự chấm.')}</p></div>
    </header>
    <a class="btn ghost small ex-back" href="#/${attemptId ? 'thi-thu' : 'luyen-tap'}">← ${t(attemptId ? 'Danh sách đề' : 'Luyện tập')}</a>
    <section class="panel stack" data-box>${thinking(t('Đang tải…'))}</section>
    <p class="disclaimer">${t('Đề do AI (Cloudflare) soạn, không phải đề chính thức và có thể sai. Hãy hỏi lại thầy cô khi thấy lạ.')}</p>
  </div>`;
  const box = $('[data-box]', view);

  /* ---------- Danh sách đề ---------- */
  async function list(message = '') {
    try {
      const data = await api('/api/thi');
      if (!alive) return;
      const last = store.get('tp_exam_subject') || 'math';
      box.innerHTML = `
        <h3>${icon('plus')} ${t('Tạo đề mới')}</h3>
        <div class="lt-grid"><label>${t('Môn học')}<select data-subject>${options(examSubjects(), last)}</select></label></div>
        <label class="check"><input type="checkbox" data-fresh> ${t('Thêm câu mới bằng AI (lâu hơn)')}</label>
        <button type="button" class="btn block" data-create>${icon('bolt')} ${t('Tạo đề')}</button>
        <p class="muted small">${t('Toán 90 phút: 12 câu nhiều lựa chọn, 4 câu đúng/sai, 6 câu trả lời ngắn. Lí, Hóa 50 phút: 18, 4 và 6 câu.')}</p>
        ${message ? failed(message) : ''}
        <h3>${icon('list')} ${t('Đề có sẵn')}</h3>
        <div class="ex-list">${data.papers.map((p) => `
          <div class="ex-item"><div><b>${esc(p.title)}</b><p>${p.minutes} ${t('phút')}${p.best != null ? ` · ${t('điểm cao nhất')}: ${num(p.best)}` : ''}</p></div>
            <div class="lt-actions">${p.open
    ? `<a class="btn small" href="#/thi-thu?bai=${p.open}">${t('Làm tiếp')}</a>`
    : `<button type="button" class="btn small" data-take="${p.id}">${t(p.best != null ? 'Làm lại' : 'Làm bài')}</button>`}${
    p.canRemove ? `<button type="button" class="btn ghost small" data-remove="${p.id}" aria-label="${t('Ẩn đề')}">${icon('trash')}</button>` : ''}</div></div>`).join('') || `<p class="empty">${t('Chưa có đề nào. Hãy tạo đề đầu tiên.')}</p>`}</div>
        ${data.history.length ? `<h3>${icon('history')} ${t('Bài đã làm')}</h3><div class="ex-list">${data.history.map((h) => `
          <a class="ex-item" href="#/thi-thu?bai=${h.id}"><div><b>${esc(h.title)}</b><p>${fmtDate(h.at)}${h.assignment ? ` · ${t('bài lớp giao')}` : ''}</p></div><b>${h.submitted ? num(h.score) : t(h.open ? 'đang làm' : 'hết giờ')}</b></a>`).join('')}</div>` : ''}`;

      $('[data-create]', box).onclick = async () => {
        const subject = $('[data-subject]', box).value;
        const fresh = $('[data-fresh]', box).checked;
        store.set('tp_exam_subject', subject);
        box.innerHTML = thinking(t('AI đang soạn và kiểm đề, có thể mất 1–3 phút. Nếu mất kết nối, hãy tải lại trang sau ít phút.'));
        try {
          await api('/api/thi/de', { method: 'POST', body: { subject, fresh } });
          if (alive) { toast(t('Đã tạo đề.'), 'ok'); list(); }
        } catch (err) { if (alive) list(err.message); }
      };
      $$('[data-take]', box).forEach((b) => {
        b.onclick = async () => {
          if (!(await confirmDialog(t('Đồng hồ sẽ chạy ngay khi bạn bắt đầu. Bắt đầu làm bài?'), 'Bắt đầu'))) return;
          b.disabled = true;
          try {
            const attempt = await api('/api/thi/bai', { method: 'POST', body: { paperId: Number(b.dataset.take) } });
            location.hash = `#/thi-thu?bai=${attempt.id}`;
          } catch (err) { b.disabled = false; toast(err.message, 'error'); }
        };
      });
      $$('[data-remove]', box).forEach((b) => {
        b.onclick = async () => {
          if (!(await confirmDialog(t('Ẩn đề này khỏi danh sách?'), 'Ẩn đề'))) return;
          try { await api(`/api/thi/de/${b.dataset.remove}`, { method: 'DELETE' }); if (alive) list(); } catch (err) { toast(err.message, 'error'); }
        };
      });
    } catch (err) {
      if (alive) box.innerHTML = failed(err.message);
    }
  }

  /* ---------- Làm bài ---------- */
  function take(attempt) {
    const key = `tp_exam_${state.user?.id}_${attempt.id}`;
    let backup = null;
    try { backup = JSON.parse(store.get(key)); } catch { backup = null; }
    // Bản lưu trên máy mới hơn bản trên máy chủ nếu có.
    const answers = attempt.questions.map((q, i) => {
      const a = backup?.[i] ?? attempt.saved?.[i];
      if (q.part === 2) return [0, 1, 2, 3].map((j) => a?.[j] ?? null);
      return q.part === 3 ? String(a ?? '') : a ?? null;
    });
    const end = Date.now() + attempt.remainingMs;
    const answered = (a) => (Array.isArray(a) ? a.every((x) => x != null) : a != null && a !== '');
    let dirty = false;
    let saveTimer = null;
    let sending = false;

    box.innerHTML = `
      <h3>${esc(attempt.title)}</h3>
      <div class="lt-bar"><span>⏱ <b data-clock></b></span><span data-progress></span><button type="button" class="btn small" data-submit>${t('Nộp bài')}</button></div>
      <p class="muted small" data-saved>${t('Bài làm được tự lưu.')}</p>
      ${groups(attempt.questions).map((g) => `<h3 class="ex-part">${t(PART_NAMES[g.part])}</h3>${g.list.map(({ q, i }, n) => `
        <fieldset class="lt-q"><b>${t('Câu')} ${n + 1}</b>${md(q.question)}${
  q.part === 1 ? q.options.map((o, j) => `<label class="lt-opt"><input type="radio" name="q${i}" value="${j}"${answers[i] === j ? ' checked' : ''}><b>${LETTERS[j]}.</b>${md(o)}</label>`).join('')
    : q.part === 2 ? q.statements.map((s, j) => `<div class="ex-tf"><div>${md(`**${STATEMENTS[j]})** ${s}`)}</div><div class="ex-pick">${[true, false].map((v) => `<label><input type="radio" name="q${i}s${j}" value="${v ? 1 : 0}"${answers[i][j] === v ? ' checked' : ''}><span>${yesNo(v)}</span></label>`).join('')}</div></div>`).join('')
      : `<div class="ex-short"><input type="text" inputmode="decimal" autocomplete="off" maxlength="12" data-short="${i}" value="${esc(answers[i])}" placeholder="${t('Nhập số')}"><button type="button" class="btn ghost" data-sign="${i}" aria-label="${t('Đổi dấu âm dương')}">±</button></div>`}
        </fieldset>`).join('')}`).join('')}
      <button type="button" class="btn block" data-submit>${icon('check')} ${t('Nộp bài')}</button>
      <p class="form-error" role="alert" data-error></p>`;

    const progress = () => { $('[data-progress]', box).textContent = `${t('Đã làm')} ${answers.filter(answered).length}/${answers.length}`; };
    const save = async () => {
      clearTimeout(saveTimer);
      saveTimer = null;
      if (!dirty || sending) return;
      dirty = false;
      try {
        await api(`/api/thi/bai/${attempt.id}/luu`, { method: 'POST', body: { answers } });
        const note = $('[data-saved]', box);
        if (note) note.textContent = t('Đã lưu bài làm.');
      } catch {
        dirty = true;
        const note = $('[data-saved]', box);
        if (note) note.textContent = t('Chưa lưu được lên máy chủ, bài vẫn còn trên máy này.');
      }
    };
    const changed = () => {
      dirty = true;
      store.set(key, JSON.stringify(answers));
      progress();
      if (!saveTimer) saveTimer = setTimeout(save, 4000);
    };
    progress();
    $$('input[type=radio]', box).forEach((input) => {
      input.onchange = () => {
        const [, i, j] = /^q(\d+)(?:s(\d))?$/.exec(input.name);
        if (j === undefined) answers[Number(i)] = Number(input.value);
        else answers[Number(i)][Number(j)] = input.value === '1';
        changed();
      };
    });
    $$('[data-short]', box).forEach((input) => { input.oninput = () => { answers[Number(input.dataset.short)] = input.value.trim(); changed(); }; });
    $$('[data-sign]', box).forEach((button) => {
      button.onclick = () => {
        const input = $(`[data-short="${button.dataset.sign}"]`, box);
        input.value = /^[-−]/.test(input.value) ? input.value.slice(1) : `-${input.value}`;
        input.oninput();
      };
    });

    const onHide = () => { if (document.visibilityState === 'hidden') save(); };
    document.addEventListener('visibilitychange', onHide);
    const stop = () => { clearInterval(timer); clearTimeout(saveTimer); document.removeEventListener('visibilitychange', onHide); };
    flush = () => { save(); stop(); };

    async function submit() {
      if (sending) return;
      sending = true;
      $$('[data-submit]', box).forEach((b) => { b.disabled = true; });
      try {
        const result = await api(`/api/thi/bai/${attempt.id}/nop`, { method: 'POST', body: { answers } });
        store.set(key, '');
        stop();
        flush = null;
        if (alive) show(result);
      } catch (err) {
        sending = false;
        if (!alive) return;
        $('[data-error]', box).textContent = `${err.message} ${t('Bài làm vẫn còn, hãy bấm Nộp bài lại.')}`;
        $$('[data-submit]', box).forEach((b) => { b.disabled = false; });
      }
    }
    $$('[data-submit]', box).forEach((b) => {
      b.onclick = async () => {
        const blank = answers.filter((a) => !answered(a)).length;
        const message = blank ? `${t('Còn câu chưa làm xong:')} ${blank}. ${t('Vẫn nộp bài?')}` : t('Nộp bài ngay?');
        if (await confirmDialog(message, 'Nộp bài')) submit();
      };
    });

    let auto = false;
    const tick = () => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      const clock = $('[data-clock]', box);
      if (!clock) return;
      clock.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      clock.closest('.lt-bar').classList.toggle('low', left <= 300);
      if (!left && !auto) {
        auto = true;
        document.querySelectorAll('dialog.modal').forEach((d) => d.close());
        toast(t('Hết giờ, đang nộp bài…'));
        submit();
      }
    };
    timer = setInterval(tick, 500);
    tick();
  }

  /* ---------- Kết quả ---------- */
  function show(r) {
    box.innerHTML = `
      <h3>${esc(r.title)}</h3>
      <div class="lt-score"><b>${num(r.score)}</b>${t('điểm (thang 10)')}</div>
      ${r.revealed ? `
        ${r.kind === 'thpt' ? `<div class="lt-stats">${r.parts.map((p) => `<div class="lt-q lt-score"><b>${num(p.points)}</b>${t('Phần')} ${['I', 'II', 'III'][p.part - 1]} (${t('tối đa')} ${num(p.max)})</div>`).join('')}</div>` : ''}
        <div class="lt-actions"><button type="button" class="btn ghost" data-print="0">${icon('download')} ${t('In đề')}</button><button type="button" class="btn ghost" data-print="1">${icon('download')} ${t('In kèm đáp án')}</button></div>
        ${reviewPaper(r.questions)}`
    : `<p>${t('Đáp án sẽ mở sau hạn nộp')}: <b>${fmtDate(r.revealAt)}</b></p>`}`;
    $$('[data-print]', box).forEach((b) => { b.onclick = () => printPaper(r, b.dataset.print === '1'); });
    box.scrollIntoView({ block: 'start' });
  }

  async function open(id) {
    try {
      const attempt = await api(`/api/thi/bai/${id}`);
      if (!alive) return;
      if (attempt.assignment) { // bài lớp giao thì quay về trang Lớp học
        const back = $('.ex-back', view);
        back.href = '#/lop-hoc';
        back.textContent = `← ${t('Lớp học')}`;
      }
      if (attempt.submitted) show(attempt); else take(attempt);
    } catch (err) {
      if (alive) box.innerHTML = failed(err.message);
    }
  }

  if (attemptId) open(attemptId); else list();

  return () => {
    alive = false;
    clearInterval(timer);
    flush?.();
  };
}
