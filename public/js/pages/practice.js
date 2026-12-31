// Trang Luyện tập: thi trắc nghiệm (theo chủ đề, in đề), chuỗi ngày học, gợi ý, bài tương tự, sổ lỗi sai, tiến bộ, bắt lỗi AI, dạy lại cho AI, soát bài.
import { $, $$, esc, icon, toast, options, confirmDialog, printDocument, subjectInfo, SUBJECTS } from '../ui.js';
import { t } from '../i18n.js';
import { state, api, store } from '../core.js';
import { renderMarkdown } from '../markdown.js';

const TABS = [['thi', 'Thi trắc nghiệm', 'target'], ['goiy', 'Gợi ý', 'help'], ['tuongtu', 'Tương tự', 'refresh'], ['loisai', 'Sổ lỗi sai', 'book'],
  ['tienbo', 'Tiến bộ', 'chart'], ['batloi', 'Bắt lỗi AI', 'flag'], ['daylai', 'Dạy lại AI', 'chat'], ['soatbai', 'Soát bài', 'check']];
const HUNT_SUBJECTS = ['math', 'physics', 'chemistry', 'informatics'];
const LETTERS = ['A', 'B', 'C', 'D'];
const GRADES = Array.from({ length: 12 }, (_, i) => [String(i + 1), `Lớp ${i + 1}`]);
const COUNTS = [['5', '5 câu'], ['10', '10 câu'], ['15', '15 câu'], ['20', '20 câu']];

const subjectName = (subject, grade) => (grade === 0 ? t('Ôn tổng hợp') : t(subjectInfo(subject)[1]));
const day = (ms) => new Date(ms).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' });
const WEEKDAYS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];

let seed = null; // đề được chuyển từ trang Giải bài tập
export function openPractice(tab, text) {
  seed = { tab, text };
  location.hash = '#/luyen-tap';
}

const style = document.createElement('style');
style.textContent = `
@media (max-width: 860px){.tabbar{grid-template-columns:repeat(6,minmax(0,1fr))}.tabbar a{font-size:.64rem}}
.lt{display:grid;gap:1.1rem;align-content:start}
.lt-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.7rem}
@media (max-width: 600px){.lt-grid{grid-template-columns:minmax(0,1fr)}}
.lt-bar{position:sticky;top:72px;z-index:5;display:flex;align-items:center;justify-content:space-between;gap:.6rem;flex-wrap:wrap;padding:.6rem .9rem;border:1px solid var(--line2);border-radius:14px;background:var(--solid)}
.lt-bar b{font-variant-numeric:tabular-nums;font-size:1.25rem}
.lt-bar.low b{color:var(--bad)}
.lt-q{border:1px solid var(--line);border-radius:16px;padding:.9rem;display:grid;gap:.5rem;min-width:0;margin:0}
.lt-q .md p{margin:0}
.lt-opt{display:flex;gap:.6rem;align-items:flex-start;padding:.55rem .7rem;border:1px solid var(--line);border-radius:12px;background:var(--inset);color:var(--text);font-size:1rem;cursor:pointer}
.lt-opt input{width:20px;height:20px;margin:.15rem 0 0;flex:none;accent-color:var(--primary)}
.lt-opt .md{flex:1}
.lt-opt.right{border-color:var(--ok);box-shadow:0 0 0 1px var(--ok) inset}
.lt-opt.wrong{border-color:var(--bad);box-shadow:0 0 0 1px var(--bad) inset}
.lt-score{text-align:center}
.lt-score b{display:block;font-size:2.6rem;color:var(--cyan)}
.lt-actions{display:flex;gap:.5rem;flex-wrap:wrap}
.lt-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:.5rem}
.lt-stats .lt-score{padding:.6rem .3rem;font-size:.8rem;line-height:1.3}.lt-stats .lt-score b{font-size:1.9rem;line-height:1.2}
@media (max-width: 860px){.lt .tabs{grid-template-columns:repeat(4,minmax(0,1fr));gap:.35rem}.lt .tabs button{flex-direction:column;gap:.2rem;padding:.45rem .15rem;font-size:.72rem;line-height:1.2;text-align:center}}
.lt-rows{display:grid;gap:.55rem}
.lt-row{display:grid;grid-template-columns:minmax(0,7.5rem) minmax(0,1fr) 3rem;gap:.6rem;align-items:center;font-size:.9rem}
.lt-track{height:12px;border-radius:6px;background:var(--inset);border:1px solid var(--line);overflow:hidden}
.lt-track i{display:block;height:100%;background:var(--primary);border-radius:6px}
.lt-row b{text-align:right;font-variant-numeric:tabular-nums}
.lt-step{display:block;width:100%;text-align:left;border:1px solid var(--line);border-radius:12px;background:var(--inset);color:var(--text);padding:.6rem .75rem;cursor:pointer;font:inherit}
.lt-step:disabled{cursor:default}
.lt-step.right{border-color:var(--ok);box-shadow:0 0 0 1px var(--ok) inset}
.lt-step.wrong{border-color:var(--bad);box-shadow:0 0 0 1px var(--bad) inset}
.lt-step .md p{margin:.2rem 0 0}
.lt-msg{max-width:88%;padding:.6rem .8rem;border-radius:14px;border:1px solid var(--line);background:var(--inset);min-width:0}
.lt-msg.me{justify-self:end;border-color:var(--line2)}
.lt-msg .md p{margin:0}
.lt-chat{display:grid;gap:.55rem}
.lt-streak{display:flex;align-items:center;justify-content:space-between;gap:.6rem;flex-wrap:wrap;padding:.7rem .9rem;border:1px solid var(--line2);border-radius:16px;background:var(--inset)}
.lt-streak[hidden]{display:none}
.lt-streak b{font-size:1.15rem}.lt-streak p{margin:0;font-size:.82rem;color:var(--muted)}
.lt-days{display:flex;gap:.3rem}
.lt-days span{display:grid;place-items:center;width:28px;height:28px;border-radius:50%;border:1px solid var(--line2);font-size:.64rem;color:var(--muted)}
.lt-days span.done{background:var(--primary);border-color:var(--primary);color:#fff;font-weight:700}
.lt-links{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.6rem}
.lt-links a{display:flex;gap:.55rem;align-items:center;padding:.65rem .75rem;border:1px solid var(--line2);border-radius:16px;background:var(--inset);color:var(--text);text-decoration:none}
.lt-links .ic{flex:none;color:var(--cyan)}
.lt-links b{display:block;font-size:.92rem;line-height:1.25}.lt-links small{display:block;font-size:.74rem;color:var(--muted)}
@media print{#print-root .lt-pq{break-inside:avoid;margin:0 0 .9rem}#print-root .lt-po{display:flex;gap:.4rem;padding-left:1rem}#print-root .md p{margin:.1rem 0}#print-root .lt-pkey{break-before:page}}`;
document.head.append(style);

const md = (text) => `<div class="md">${renderMarkdown(text)}</div>`;
const thinking = (label) => `<p class="thinking"><span class="typing"><i></i><i></i><i></i></span> ${esc(label)}</p>`;
const failed = (message) => `<p class="form-error" role="alert">${esc(message)}</p>`;
const paperName = (p) => [subjectName(p.subject, p.grade), p.grade ? `${t('lớp')} ${p.grade}` : ''].filter(Boolean).join(' ');

/* ---------- In đề / lưu PDF ---------- */
function printExam(p, withKey) {
  const list = p.questions.filter((q) => q.options.length);
  const sheet = list.map((q, n) => `<div class="lt-pq"><b>${t('Câu')} ${n + 1}.</b>${md(q.question)}${q.options.map((o, i) => `<div class="lt-po"><b>${LETTERS[i]}.</b>${md(o)}</div>`).join('')}</div>`).join('');
  const key = withKey ? `<div class="lt-pkey"><h2>${t('Đáp án')}</h2><p>${list.map((q, n) => `<b>${n + 1}</b>-${LETTERS[q.correct]}`).join(' &nbsp; ')}</p>${list.map((q, n) => (q.explanation ? `<div class="lt-pq"><b>${t('Câu')} ${n + 1}.</b>${md(q.explanation)}</div>` : '')).join('')}</div>` : '';
  printDocument(`${t('Đề trắc nghiệm')} ${paperName(p)}${p.topic ? ` – ${p.topic}` : ''}`,
    `<p>${t('Họ và tên')}: ............................................ ${t('Lớp')}: ..........</p>
     <p>${list.length} ${t('câu')} · ${t('Thời gian')}: ${Math.ceil(list.length * 1.5)} ${t('phút')}</p>${sheet}${key}`);
}
const printButtons = () => `<button type="button" class="btn ghost" data-print="0">${icon('download')} ${t('In đề')}</button><button type="button" class="btn ghost" data-print="1">${icon('download')} ${t('In kèm đáp án')}</button>`;
const bindPrint = (box, p) => $$('[data-print]', box).forEach((b) => { b.onclick = () => printExam(p, b.dataset.print === '1'); });
const topicLine = (p) => (p.topic ? `<p class="muted small">${t('Chủ đề')}: <b>${esc(p.topic)}</b></p>` : '');

export function render(view, params) {
  let alive = true;
  let timer = null;
  const incoming = seed;
  seed = null;
  let tab = incoming?.tab || params.get('tab') || 'thi';
  if (!TABS.some(([id]) => id === tab)) tab = 'thi';
  const key = `tp_quiz_${state.user?.id}`;
  const subjects = SUBJECTS.filter(([id]) => id !== 'auto').map(([id, label]) => [id, label]);

  view.innerHTML = `
  <div class="lt">
    <header class="page-head">
      <span class="head-icon">${icon('target')}</span>
      <div><h1>${t('Luyện')} <span>${t('tập')}</span></h1><p>${t('Thi thử, xin gợi ý và ôn lại những câu làm sai.')}</p></div>
    </header>
    <div class="lt-streak" data-streak hidden></div>
    <div class="lt-links">
      <a href="#/thi-thu">${icon('cap')}<span><b>${t('Thi thử tốt nghiệp')}</b><small>${t('Đề 3 phần, tính giờ')}</small></span></a>
      <a href="#/lop-hoc">${icon('users')}<span><b>${t('Lớp học')}</b><small>${t('Vào lớp, làm bài được giao')}</small></span></a>
    </div>
    <div class="tabs" role="tablist">${TABS.map(([id, label, ic]) => `<button type="button" role="tab" data-tab="${id}">${icon(ic)} ${t(label)}</button>`).join('')}</div>
    <section class="panel stack" data-pane="thi"></section>
    <section class="panel stack" data-pane="goiy"></section>
    <section class="panel stack" data-pane="tuongtu"></section>
    <section class="panel stack" data-pane="loisai"></section>
    <section class="panel stack" data-pane="tienbo"></section>
    <section class="panel stack" data-pane="batloi"></section>
    <section class="panel stack" data-pane="daylai"></section>
    <section class="panel stack" data-pane="soatbai"></section>
    <p class="disclaimer">${t('Câu hỏi và lời giải do AI (Cloudflare) tạo ra, có thể sai. Đừng nhập thông tin cá nhân.')}</p>
  </div>`;

  const pane = (id) => $(`[data-pane="${id}"]`, view);
  const quiz = pane('thi');

  function showTab(id) {
    tab = id;
    $$('[data-tab]', view).forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === id));
    $$('[data-pane]', view).forEach((p) => { p.hidden = p.dataset.pane !== id; });
    if (id === 'loisai') loadMistakes();
    if (id === 'tienbo') loadProgress();
  }
  $$('[data-tab]', view).forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });

  /* ---------- Chuỗi ngày học ---------- */
  async function loadStreak() {
    const box = $('[data-streak]', view);
    try {
      const { streak } = await api('/api/luyen-tap/tien-bo');
      if (!alive || !streak) return;
      box.innerHTML = `
        <div><b>🔥 ${streak.current} ${t('ngày liên tiếp')}</b><p>${streak.today ? t('Hôm nay bạn đã học ✅') : t('Nộp 1 đề hôm nay (trả lời ít nhất một nửa) để giữ chuỗi.')}${streak.best ? ` ${t('Kỷ lục')}: ${streak.best}.` : ''}</p></div>
        <div class="lt-days">${streak.last7.map((d) => `<span class="${d.done ? 'done' : ''}" title="${day(d.start)}${d.done ? ` – ${t('đã học')}` : ''}">${WEEKDAYS[new Date(d.start + 7 * 3600_000).getUTCDay()]}</span>`).join('')}</div>`;
      box.hidden = false;
    } catch {
      box.hidden = true;
    }
  }

  /* ---------- Thi trắc nghiệm ---------- */
  const stopTimer = () => { clearInterval(timer); timer = null; };
  const saved = () => { try { return JSON.parse(store.get(key)) || null; } catch { return null; } };

  function setup(message = '') {
    stopTimer();
    const level = state.user?.level;
    const grade = store.get('tp_grade') || (level === 'thcs' ? '9' : level === 'tieuhoc' ? '5' : '12');
    quiz.innerHTML = `
      <h3>${icon('target')} ${t('Tạo đề trắc nghiệm')}</h3>
      <div class="lt-grid">
        <label>${t('Môn học')}<select data-subject>${options(subjects, store.get('tp_quiz_subject') || 'math')}</select></label>
        <label>${t('Lớp')}<select data-grade>${options(GRADES, grade)}</select></label>
        <label>${t('Số câu')}<select data-count>${options(COUNTS, store.get('tp_quiz_count') || '10')}</select></label>
      </div>
      <label>${t('Chủ đề (không bắt buộc)')}<input data-topic maxlength="100" placeholder="${t('Ví dụ: phương trình bậc hai')}"></label>
      <label class="check"><input type="checkbox" data-fresh> ${t('Thêm câu mới bằng AI')}</label>
      <p class="muted small">${t('Câu hỏi được chọn ngẫu nhiên, đảo thứ tự đáp án. Thời gian: 1,5 phút mỗi câu.')}</p>
      <button type="button" class="btn block" data-start>${icon('bolt')} ${t('Bắt đầu làm bài')}</button>
      <button type="button" class="btn ghost block" data-paper>${icon('download')} ${t('Tạo đề để in / lưu PDF')}</button>
      ${message ? failed(message) : ''}`;
    const request = () => {
      const body = {
        subject: $('[data-subject]', quiz).value, grade: Number($('[data-grade]', quiz).value), count: Number($('[data-count]', quiz).value),
        topic: $('[data-topic]', quiz).value.trim(), fresh: $('[data-fresh]', quiz).checked
      };
      store.set('tp_quiz_subject', body.subject);
      store.set('tp_grade', String(body.grade));
      store.set('tp_quiz_count', String(body.count));
      return body;
    };
    $('[data-start]', quiz).onclick = () => start('/api/luyen-tap/de', request());
    $('[data-paper]', quiz).onclick = () => makePaper(request());
  }

  async function makePaper(body) {
    stopTimer();
    quiz.innerHTML = thinking(t('Đang chuẩn bị đề, có thể mất khoảng một phút…'));
    try {
      const paper = await api('/api/luyen-tap/de', { method: 'POST', body: { ...body, print: true } });
      if (!alive) return;
      showPaper(paper);
      if (paper.total < body.count) toast(`${t('Hiện mới có')} ${paper.total} ${t('câu cho đề này.')}`);
    } catch (err) {
      if (alive) setup(err.message);
    }
  }

  function showPaper(p) {
    quiz.innerHTML = `
      <h3>${icon('download')} ${t('Đề để in')}: ${esc(paperName(p))}</h3>
      ${topicLine(p)}
      <p class="muted small">${t('Đề này không tính giờ, không chấm và không tính vào tiến bộ. Trong hộp thoại in, chọn “Lưu dưới dạng PDF”. Nếu bấm mà không thấy gì, hãy mở web bằng Chrome hoặc Safari.')}</p>
      <div class="lt-actions">${printButtons()}<button type="button" class="btn" data-new>${icon('plus')} ${t('Đề khác')}</button></div>
      ${p.questions.map((q, n) => `<div class="lt-q"><b>${t('Câu')} ${n + 1}</b>${md(q.question)}${q.options.map((o, i) => `<div class="lt-opt"><b>${LETTERS[i]}.</b>${md(o)}</div>`).join('')}</div>`).join('')}`;
    bindPrint(quiz, p);
    $('[data-new]', quiz).onclick = () => setup();
  }

  async function start(url, body) {
    stopTimer();
    quiz.innerHTML = thinking(t('Đang chuẩn bị đề, có thể mất khoảng một phút…'));
    try {
      const attempt = await api(url, { method: 'POST', body });
      store.set(key, JSON.stringify({ id: attempt.id, answers: [] }));
      if (!alive) return;
      take(attempt, []);
      if (body.count && attempt.total < body.count) toast(`${t('Hiện mới có')} ${attempt.total} ${t('câu cho đề này.')}`);
    } catch (err) {
      if (alive) setup(err.message);
    }
  }

  function take(attempt, restored) {
    stopTimer();
    const answers = attempt.questions.map((_, i) => restored[i] ?? null);
    const end = Date.now() + attempt.remainingMs;
    let sending = false;
    quiz.innerHTML = `
      <div class="lt-bar"><span>⏱ <b data-clock></b></span><span data-progress></span><button type="button" class="btn small" data-submit>${t('Nộp bài')}</button></div>
      ${topicLine(attempt)}
      ${attempt.questions.map((q, n) => `<fieldset class="lt-q"><b>${t('Câu')} ${n + 1}</b>${md(q.question)}${q.options.map((o, i) =>
        `<label class="lt-opt"><input type="radio" name="q${n}" value="${i}"${answers[n] === i ? ' checked' : ''}><b>${LETTERS[i]}.</b>${md(o)}</label>`).join('')}</fieldset>`).join('')}
      <button type="button" class="btn block" data-submit>${icon('check')} ${t('Nộp bài')}</button>
      <p class="form-error" role="alert" data-error></p>`;
    const progress = () => { $('[data-progress]', quiz).textContent = `${t('Đã chọn')} ${answers.filter((a) => a != null).length}/${answers.length}`; };
    progress();
    $$('input[type=radio]', quiz).forEach((input) => {
      input.onchange = () => {
        answers[Number(input.name.slice(1))] = Number(input.value);
        store.set(key, JSON.stringify({ id: attempt.id, answers }));
        progress();
      };
    });

    async function submit() {
      if (sending) return;
      sending = true;
      $$('[data-submit]', quiz).forEach((b) => { b.disabled = true; });
      try {
        const result = await api(`/api/luyen-tap/de/${attempt.id}/nop`, { method: 'POST', body: { answers } });
        store.set(key, '');
        stopTimer();
        if (!alive) return;
        showResult(result);
        loadStreak();
      } catch (err) {
        sending = false;
        if (!alive) return;
        $('[data-error]', quiz).textContent = `${err.message} ${t('Bài làm vẫn còn, hãy bấm Nộp bài lại.')}`;
        $$('[data-submit]', quiz).forEach((b) => { b.disabled = false; });
      }
    }
    $$('[data-submit]', quiz).forEach((b) => {
      b.onclick = async () => {
        const blank = answers.filter((a) => a == null).length;
        if (blank && !(await confirmDialog(`${t('Còn câu chưa chọn:')} ${blank}. ${t('Vẫn nộp bài?')}`, 'Nộp bài'))) return;
        submit();
      };
    });

    let auto = false;
    const tick = () => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      const clock = $('[data-clock]', quiz);
      if (!clock) return;
      clock.textContent = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
      clock.closest('.lt-bar').classList.toggle('low', left <= 60);
      if (!left && !auto) {
        auto = true; // chỉ tự nộp một lần
        document.querySelectorAll('dialog.modal').forEach((d) => d.close());
        toast(t('Hết giờ, đang nộp bài…'));
        submit();
      }
    };
    timer = setInterval(tick, 500);
    tick();
  }

  function showResult(r) {
    quiz.innerHTML = `
      <div class="lt-score"><b>${r.score}/${r.total}</b>${t('câu đúng')} · ${(Math.round((r.score / r.total) * 100) / 10).toLocaleString('vi-VN')} ${t('điểm')}${r.overtime ? ` · ${t('nộp quá giờ')}` : ''}</div>
      ${topicLine(r)}
      <div class="lt-actions"><button type="button" class="btn" data-new>${icon('plus')} ${t('Làm đề mới')}</button>${r.score < r.total ? `<button type="button" class="btn ghost" data-go>${icon('book')} ${t('Xem sổ lỗi sai')}</button>` : ''}${printButtons()}</div>
      ${r.questions.map((q, n) => `<div class="lt-q"><b>${q.chosen === q.correct ? '✅' : '❌'} ${t('Câu')} ${n + 1}${q.chosen == null ? ` – ${t('bỏ trống')}` : ''}</b>${md(q.question)}${q.options.map((o, i) =>
        `<div class="lt-opt${i === q.correct ? ' right' : i === q.chosen ? ' wrong' : ''}"><b>${LETTERS[i]}.</b>${md(o)}</div>`).join('')}${q.explanation ? `<b>${t('Giải thích')}</b>${md(q.explanation)}` : ''}<div><button type="button" class="btn ghost small" data-report="${q.id}">${icon('flag')} ${t('Báo câu sai')}</button></div></div>`).join('')}`;
    $('[data-new]', quiz).onclick = () => setup();
    bindPrint(quiz, r);
    const go = $('[data-go]', quiz);
    if (go) go.onclick = () => showTab('loisai');
    $$('[data-report]', quiz).forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          await api(`/api/luyen-tap/cau/${b.dataset.report}/bao-sai`, { method: 'POST', body: {} });
          b.textContent = t('Đã báo, cảm ơn bạn');
        } catch (err) { b.disabled = false; toast(err.message, 'error'); }
      };
    });
    quiz.scrollIntoView({ block: 'start' });
  }

  async function resume() {
    const last = saved();
    if (!last?.id) return setup();
    quiz.innerHTML = thinking(t('Đang mở bài làm dở…'));
    try {
      const attempt = await api(`/api/luyen-tap/de/${last.id}`);
      if (!alive) return;
      if (attempt.submitted) { store.set(key, ''); return setup(); }
      take(attempt, last.answers || []);
    } catch (err) {
      if (!alive) return;
      if (err.status === 404) store.set(key, '');
      setup(err.status === 404 ? '' : err.message);
    }
  }

  /* ---------- Gợi ý từng bước / Bài tương tự ---------- */
  function helperPane(id, { title, button, waiting, url, show }) {
    const box = pane(id);
    box.innerHTML = `
      <h3>${title}</h3>
      <textarea data-q rows="5" maxlength="4000" placeholder="${t('Nhập hoặc dán đề bài vào đây…')}"></textarea>
      <button type="button" class="btn block" data-go>${button}</button>
      <div class="stack" data-out></div>`;
    const input = $('[data-q]', box);
    const out = $('[data-out]', box);
    const go = $('[data-go]', box);
    go.onclick = async () => {
      const question = input.value.trim();
      if (question.length < 5) return toast(t('Hãy nhập đề bài.'), 'error');
      go.disabled = true;
      out.innerHTML = thinking(waiting);
      try {
        const data = await api(url, { method: 'POST', body: { question } });
        if (alive) show(out, data);
      } catch (err) {
        out.innerHTML = failed(err.message);
      } finally { go.disabled = false; }
    };
    return { input, go };
  }

  const hints = helperPane('goiy', {
    title: `${icon('help')} ${t('Gợi ý để tự giải')}`,
    button: `${icon('bolt')} ${t('Lấy gợi ý')}`,
    waiting: t('AI đang chuẩn bị gợi ý…'),
    url: '/api/luyen-tap/goi-y',
    show(out, data) {
      const steps = [...data.hints.map((h, i) => [`${t('Gợi ý')} ${i + 1}`, h]), [t('Lời giải'), data.solution]];
      let shown = 0;
      out.innerHTML = '';
      const next = document.createElement('button');
      next.type = 'button';
      next.className = 'btn ghost';
      const reveal = () => {
        const [name, text] = steps[shown++];
        next.insertAdjacentHTML('beforebegin', `<div class="lt-q"><b>${esc(name)}</b>${md(text)}</div>`);
        if (shown >= steps.length) next.remove();
        else next.textContent = shown === steps.length - 1 ? t('Xem lời giải') : t('Gợi ý tiếp');
      };
      out.append(next);
      next.onclick = reveal;
      reveal();
    }
  });

  const similar = helperPane('tuongtu', {
    title: `${icon('refresh')} ${t('3 bài cùng dạng')}`,
    button: `${icon('bolt')} ${t('Tạo 3 bài tương tự')}`,
    waiting: t('AI đang soạn bài…'),
    url: '/api/luyen-tap/tuong-tu',
    show(out, data) {
      out.innerHTML = data.items.map((x, i) => `<div class="lt-q"><b>${t('Bài')} ${i + 1}</b>${md(x.question)}<details><summary>${t('Xem đáp án')}</summary>${md(x.answer)}</details></div>`).join('');
    }
  });

  /* ---------- Sổ lỗi sai ---------- */
  async function loadMistakes() {
    const box = pane('loisai');
    box.innerHTML = thinking(t('Đang tải…'));
    try {
      const { items } = await api('/api/luyen-tap/loi-sai');
      if (!alive) return;
      if (!items.length) {
        box.innerHTML = `<p class="empty">${t('Chưa có câu sai nào. Làm một đề trắc nghiệm để bắt đầu.')}</p>`;
        return;
      }
      box.innerHTML = `
        <button type="button" class="btn block" data-review>${icon('refresh')} ${t('Ôn lại ngẫu nhiên')} (${Math.min(items.length, 10)} ${t('câu')})</button>
        <p class="muted small">${t('Làm đúng lại câu nào thì câu đó tự ra khỏi sổ.')}</p>
        ${items.map((m) => `<div class="lt-q"><small>${esc(t(subjectInfo(m.subject)[1]))} · ${t('Lớp')} ${m.grade}</small>${md(m.question)}
          <details><summary>${t('Xem đáp án')}</summary>
            <b>${t('Đáp án đúng')}</b>${md(m.correct)}
            <b>${t('Bạn đã chọn')}</b>${m.chosen == null ? `<p class="muted">${t('bỏ trống')}</p>` : md(m.chosen)}
            <b>${t('Giải thích')}</b>${md(m.explanation)}
          </details>
          <div><button type="button" class="btn ghost small" data-del="${m.id}">${icon('trash')} ${t('Xóa khỏi sổ')}</button></div></div>`).join('')}`;
      $('[data-review]', box).onclick = async () => {
        const last = saved();
        if (last?.id && !(await confirmDialog(t('Bạn đang có một đề làm dở. Bỏ đề đó để ôn lại?'), 'Ôn lại'))) return showTab('thi');
        showTab('thi');
        start('/api/luyen-tap/on-lai', {});
      };
      $$('[data-del]', box).forEach((b) => {
        b.onclick = async () => {
          try {
            await api(`/api/luyen-tap/loi-sai/${b.dataset.del}`, { method: 'DELETE' });
            loadMistakes();
          } catch (err) { toast(err.message, 'error'); }
        };
      });
    } catch (err) {
      if (alive) box.innerHTML = failed(err.message);
    }
  }

  /* ---------- Bảng tiến bộ ---------- */
  const bar = (label, percent, note) => `<div class="lt-row" title="${esc(note)}"><span>${esc(label)}</span><span class="lt-track"><i style="width:${percent || 0}%"></i></span><b>${percent == null ? '—' : `${percent}%`}</b></div>`;
  async function loadProgress() {
    const box = pane('tienbo');
    box.innerHTML = thinking(t('Đang tải…'));
    try {
      const p = await api('/api/luyen-tap/tien-bo');
      if (!alive) return;
      if (!p.exams) {
        box.innerHTML = `<p class="empty">${t('Chưa có điểm nào. Làm một đề trắc nghiệm để bắt đầu.')}</p>`;
        return;
      }
      const weak = p.bySubject.find((s) => s.questions >= 5 && s.percent < 80);
      box.innerHTML = `
        <div class="lt-stats">
          <div class="lt-q lt-score"><b>${p.exams}</b>${t('đề đã làm')}</div>
          <div class="lt-q lt-score"><b>${(p.percent / 10).toLocaleString('vi-VN')}</b>${t('điểm TB (thang 10)')}</div>
          <div class="lt-q lt-score"><b>${p.questions}</b>${t('câu đã gặp')}</div>
        </div>
        ${weak ? `<p>📌 ${t('Nên ôn thêm')}: <b>${esc(t(subjectInfo(weak.subject)[1]))}</b> (${weak.percent}% ${t('câu đúng')}).</p>` : ''}
        ${p.bySubject.length ? `<h3>${t('Tỉ lệ đúng theo môn')}</h3><div class="lt-rows">${p.bySubject.map((s) => bar(t(subjectInfo(s.subject)[1]), s.percent, `${s.exams} ${t('đề')}, ${s.questions} ${t('câu')}`)).join('')}</div>` : ''}
        <h3>${t('6 tuần gần đây')}</h3>
        <div class="lt-rows">${p.weeks.map((w) => bar(`${t('Từ')} ${day(w.start)}`, w.percent, `${w.exams} ${t('đề')}`)).join('')}</div>
        <h3>${t('Đề gần nhất')}</h3>
        <div class="lt-rows">${p.recent.map((r) => `<div class="lt-row"><span>${day(r.at)}</span><span>${esc(subjectName(r.subject, r.grade))}${r.grade ? ` ${r.grade}` : ''}${r.topic ? ` · ${esc(r.topic)}` : ''}</span><b>${r.score}/${r.total}</b></div>`).join('')}</div>`;
    } catch (err) {
      if (alive) box.innerHTML = failed(err.message);
    }
  }

  /* ---------- Bắt lỗi AI ---------- */
  const hunt = pane('batloi');
  function huntSetup() {
    hunt.innerHTML = `
      <h3>${icon('flag')} ${t('Bắt lỗi AI')}</h3>
      <p class="muted small">${t('AI giải bài nhưng cố tình sai một bước. Bạn tìm bước sai đầu tiên.')}</p>
      <div class="lt-grid">
        <label>${t('Môn học')}<select data-subject>${options(subjects.filter(([id]) => HUNT_SUBJECTS.includes(id)), 'math')}</select></label>
        <label>${t('Lớp')}<select data-grade>${options(GRADES, store.get('tp_grade') || '9')}</select></label>
      </div>
      <button type="button" class="btn block" data-go>${icon('bolt')} ${t('Tạo bài')}</button>
      <div class="stack" data-out></div>`;
    const go = $('[data-go]', hunt);
    const out = $('[data-out]', hunt);
    go.onclick = async () => {
      go.disabled = true;
      out.innerHTML = thinking(t('AI đang soạn bài có bẫy…'));
      try {
        const data = await api('/api/luyen-tap/bat-loi', { method: 'POST', body: { subject: $('[data-subject]', hunt).value, grade: Number($('[data-grade]', hunt).value) } });
        if (alive) playHunt(out, data);
      } catch (err) {
        out.innerHTML = failed(err.message);
      } finally { go.disabled = false; }
    };
  }
  function playHunt(out, data) {
    out.innerHTML = `
      <div class="lt-q"><b>${t('Đề bài')}</b>${md(data.problem)}</div>
      <p class="muted small">${t('Chạm vào bước bạn cho là sai đầu tiên.')}</p>
      ${data.steps.map((s, i) => `<button type="button" class="lt-step" data-step="${i + 1}"><b>${t('Bước')} ${i + 1}</b>${md(s)}</button>`).join('')}
      <div class="stack" data-verdict></div>`;
    const steps = $$('[data-step]', out);
    steps.forEach((b) => {
      b.onclick = async () => {
        steps.forEach((x) => { x.disabled = true; });
        try {
          const r = await api('/api/luyen-tap/bat-loi/tra-loi', { method: 'POST', body: { token: data.token, step: Number(b.dataset.step) } });
          if (!r.correct) b.classList.add('wrong');
          steps[r.wrong - 1].classList.add('right');
          $('[data-verdict]', out).innerHTML = `<div class="lt-q"><b>${r.correct ? `✅ ${t('Bắt đúng lỗi!')}` : `❌ ${t('Chưa đúng. Lỗi nằm ở bước')} ${r.wrong}.`}</b>${md(r.why)}<b>${t('Sửa lại')}</b>${md(r.fix)}</div>`;
        } catch (err) {
          steps.forEach((x) => { x.disabled = false; });
          toast(err.message, 'error');
        }
      };
    });
  }

  /* ---------- Dạy lại cho AI ---------- */
  const teach = pane('daylai');
  function teachSetup() {
    teach.innerHTML = `
      <h3>${icon('chat')} ${t('Dạy lại cho AI')}</h3>
      <p class="muted small">${t('Bin là bạn cùng lớp do AI đóng vai, đang chưa hiểu bài. Bạn giảng, Bin hỏi lại, cuối cùng nhận xét bạn hiểu tới đâu.')}</p>
      <label>${t('Chủ đề bạn muốn giảng')}<input data-topic maxlength="200" placeholder="${t('Ví dụ: định lí Pytago')}"></label>
      <button type="button" class="btn block" data-start>${icon('bolt')} ${t('Bắt đầu giảng')}</button>`;
    $('[data-start]', teach).onclick = () => {
      const topic = $('[data-topic]', teach).value.trim();
      if (topic.length < 3) return toast(t('Hãy nhập chủ đề bạn muốn giảng.'), 'error');
      teachChat(topic);
    };
  }
  function teachChat(topic) {
    const history = [];
    teach.innerHTML = `
      <h3>${icon('chat')} ${esc(topic)}</h3>
      <div class="lt-chat" data-log></div>
      <textarea data-say rows="3" maxlength="1500" placeholder="${t('Giảng cho Bin ở đây…')}"></textarea>
      <div class="lt-actions"><button type="button" class="btn" data-send>${icon('send')} ${t('Gửi')}</button><button type="button" class="btn ghost" data-finish>${icon('check')} ${t('Kết thúc và nhận xét')}</button><button type="button" class="btn ghost" data-reset>${t('Chủ đề khác')}</button></div>`;
    const log = $('[data-log]', teach);
    const say = $('[data-say]', teach);
    const buttons = [$('[data-send]', teach), $('[data-finish]', teach)];
    const bubble = (who, html) => { log.insertAdjacentHTML('beforeend', `<div class="lt-msg ${who}">${html}</div>`); return log.lastElementChild; };

    async function turn(finish) {
      const text = say.value.trim();
      // Lượt đầu chưa có gì để gửi: để Bin hỏi trước.
      const opening = !history.length && !finish;
      if (!opening && !finish && !text) return;
      if (finish && !history.some((m) => m.role === 'me') && !text) return toast(t('Bạn giảng ít nhất một lượt đã nhé.'), 'error');
      buttons.forEach((b) => { b.disabled = true; });
      const mine = text && !opening ? bubble('me', md(text)) : null;
      const sent = mine ? [...history, { role: 'me', text }] : history;
      const wait = bubble('ai', thinking(finish ? t('Đang nhận xét…') : t('Bin đang nghĩ…')));
      try {
        const { reply } = await api('/api/luyen-tap/day-lai', { method: 'POST', body: { topic, history: sent, finish } });
        wait.innerHTML = md(reply);
        if (finish) {
          say.disabled = true;
          return;
        }
        if (mine) { history.push({ role: 'me', text }); say.value = ''; }
        history.push({ role: 'ai', text: reply });
        buttons.forEach((b) => { b.disabled = false; });
      } catch (err) {
        wait.remove();
        mine?.remove();
        toast(err.message, 'error');
        buttons.forEach((b) => { b.disabled = false; });
      }
    }
    buttons[0].onclick = () => turn(false);
    buttons[1].onclick = () => turn(true);
    $('[data-reset]', teach).onclick = teachSetup;
    turn(false);
  }

  /* ---------- Soát bài của mình ---------- */
  const review = pane('soatbai');
  review.innerHTML = `
    <h3>${icon('check')} ${t('Soát bài của mình')}</h3>
    <p class="muted small">${t('AI chỉ ra bạn sai từ bước nào và gợi ý sửa, không giải hộ.')}</p>
    <label>${t('Đề bài')}<textarea data-q rows="3" maxlength="4000" placeholder="${t('Nhập đề bài…')}"></textarea></label>
    <label>${t('Bài làm của bạn')}<textarea data-work rows="7" maxlength="6000" placeholder="${t('Gõ từng bước bạn đã làm, mỗi bước một dòng…')}"></textarea></label>
    <button type="button" class="btn block" data-go>${icon('check')} ${t('Soát bài')}</button>
    <div class="stack" data-out></div>`;
  $('[data-go]', review).onclick = async () => {
    const question = $('[data-q]', review).value.trim();
    const solution = $('[data-work]', review).value.trim();
    if (question.length < 5) return toast(t('Hãy nhập đề bài.'), 'error');
    if (solution.length < 3) return toast(t('Hãy nhập bài làm của bạn.'), 'error');
    const go = $('[data-go]', review);
    const out = $('[data-out]', review);
    go.disabled = true;
    out.innerHTML = thinking(t('AI đang soát từng bước…'));
    try {
      const data = await api('/api/luyen-tap/soat-bai', { method: 'POST', body: { question, solution } });
      if (alive) out.innerHTML = `<div class="lt-q">${md(data.review)}</div>`;
    } catch (err) {
      out.innerHTML = failed(err.message);
    } finally { go.disabled = false; }
  };

  huntSetup();
  teachSetup();
  loadStreak();
  resume();
  showTab(tab);
  if (incoming?.text) {
    const target = incoming.tab === 'goiy' ? hints : similar;
    target.input.value = incoming.text.slice(0, 4000);
    target.go.click();
  }

  return () => {
    alive = false;
    stopTimer();
  };
}
