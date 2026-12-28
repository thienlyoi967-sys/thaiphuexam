// Trang Luyện tập: thi trắc nghiệm, gợi ý từng bước, bài tương tự, sổ lỗi sai.
import { $, $$, esc, icon, toast, options, confirmDialog, subjectInfo, SUBJECTS } from '../ui.js';
import { t } from '../i18n.js';
import { state, api, store } from '../core.js';
import { renderMarkdown } from '../markdown.js';

const TABS = [['thi', 'Thi trắc nghiệm', 'target'], ['goiy', 'Gợi ý từng bước', 'help'], ['tuongtu', 'Bài tương tự', 'refresh'], ['loisai', 'Sổ lỗi sai', 'book']];
const LETTERS = ['A', 'B', 'C', 'D'];
const GRADES = Array.from({ length: 12 }, (_, i) => [String(i + 1), `Lớp ${i + 1}`]);
const COUNTS = [['5', '5 câu'], ['10', '10 câu'], ['15', '15 câu'], ['20', '20 câu']];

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
.lt-actions{display:flex;gap:.5rem;flex-wrap:wrap}`;
document.head.append(style);

const md = (text) => `<div class="md">${renderMarkdown(text)}</div>`;
const thinking = (label) => `<p class="thinking"><span class="typing"><i></i><i></i><i></i></span> ${esc(label)}</p>`;
const failed = (message) => `<p class="form-error" role="alert">${esc(message)}</p>`;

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
    <div class="tabs" role="tablist">${TABS.map(([id, label, ic]) => `<button type="button" role="tab" data-tab="${id}">${icon(ic)} ${t(label)}</button>`).join('')}</div>
    <section class="panel stack" data-pane="thi"></section>
    <section class="panel stack" data-pane="goiy"></section>
    <section class="panel stack" data-pane="tuongtu"></section>
    <section class="panel stack" data-pane="loisai"></section>
    <p class="disclaimer">${t('Câu hỏi và lời giải do AI (Cloudflare) tạo ra, có thể sai. Đừng nhập thông tin cá nhân.')}</p>
  </div>`;

  const pane = (id) => $(`[data-pane="${id}"]`, view);
  const quiz = pane('thi');

  function showTab(id) {
    tab = id;
    $$('[data-tab]', view).forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === id));
    $$('[data-pane]', view).forEach((p) => { p.hidden = p.dataset.pane !== id; });
    if (id === 'loisai') loadMistakes();
  }
  $$('[data-tab]', view).forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });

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
      <label class="check"><input type="checkbox" data-fresh> ${t('Thêm câu mới bằng AI')}</label>
      <p class="muted small">${t('Câu hỏi được chọn ngẫu nhiên, đảo thứ tự đáp án. Thời gian: 1,5 phút mỗi câu.')}</p>
      <button type="button" class="btn block" data-start>${icon('bolt')} ${t('Bắt đầu làm bài')}</button>
      ${message ? failed(message) : ''}`;
    $('[data-start]', quiz).onclick = async () => {
      const body = { subject: $('[data-subject]', quiz).value, grade: Number($('[data-grade]', quiz).value), count: Number($('[data-count]', quiz).value), fresh: $('[data-fresh]', quiz).checked };
      store.set('tp_quiz_subject', body.subject);
      store.set('tp_grade', String(body.grade));
      store.set('tp_quiz_count', String(body.count));
      await start('/api/luyen-tap/de', body);
    };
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
        if (alive) showResult(result);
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
      <div class="lt-actions"><button type="button" class="btn" data-new>${icon('plus')} ${t('Làm đề mới')}</button>${r.score < r.total ? `<button type="button" class="btn ghost" data-go>${icon('book')} ${t('Xem sổ lỗi sai')}</button>` : ''}</div>
      ${r.questions.map((q, n) => `<div class="lt-q"><b>${q.chosen === q.correct ? '✅' : '❌'} ${t('Câu')} ${n + 1}${q.chosen == null ? ` – ${t('bỏ trống')}` : ''}</b>${md(q.question)}${q.options.map((o, i) =>
        `<div class="lt-opt${i === q.correct ? ' right' : i === q.chosen ? ' wrong' : ''}"><b>${LETTERS[i]}.</b>${md(o)}</div>`).join('')}${q.explanation ? `<b>${t('Giải thích')}</b>${md(q.explanation)}` : ''}<div><button type="button" class="btn ghost small" data-report="${q.id}">${icon('flag')} ${t('Báo câu sai')}</button></div></div>`).join('')}`;
    $('[data-new]', quiz).onclick = () => setup();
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
