import { $, $$, esc, icon, toast, copyText, printDocument, options, SUBJECTS, LEVELS } from '../ui.js';
import { t } from '../i18n.js';
import { state, api, stream, store, requireLogin, refreshMe } from '../core.js';
import { liveRenderer } from '../markdown.js';
import { pickFile, fileToCanvas, toDataUrl, openCamera, cropDialog, ocrLocal } from '../media.js';
import { createChat } from '../chat.js';
import { reportAnswer } from '../report.js';
import { openPractice } from './practice.js';

const TABS = [['camera', 'Chụp ảnh', 'camera'], ['scan', 'Quét đề', 'scan'], ['text', 'Nhập đề', 'keyboard'], ['chat', 'Chat với AI', 'chat']];
const SYMBOLS = ['²', '³', '√', 'π', '≤', '≥', '≠', '×', '÷', '°', '∠', '∆', '→', '∈', '∞', '½'];

export function render(view, params) {
  let tab = TABS.some(([id]) => id === params.get('tab')) ? params.get('tab') : 'camera';
  let canvas = null;       // ảnh đang chọn
  let imageSource = 'upload';
  let controller = null;
  let current = null;      // bài giải đang hiển thị
  let lastRequest = null;
  let alive = true;

  const level = store.get('tp_level') || state.user?.level || 'thpt';

  view.innerHTML = `
  <header class="page-head">
    <span class="head-icon">${icon('calc')}</span>
    <div><h1>${t('Giải bài')} <span>${t('tập')}</span></h1><p>${t('Chụp ảnh, quét đề hoặc nhập câu hỏi để nhận lời giải chi tiết!')}</p></div>
    <p class="quote">“${t('Học thông minh')}<br>${t('Thành công dễ dàng!')}”</p>
  </header>

  ${state.user ? '' : `<div class="notice"><span>${t('Hãy đăng nhập trước khi chụp ảnh hoặc gõ đề để nhận lời giải và không bị mất nội dung.')}</span><button type="button" class="btn small" data-login>${t('Đăng nhập')}</button></div>`}

  <div class="split solve-grid">
    <section class="panel solver">
      <div class="tabs" role="tablist">${TABS.map(([id, label, ic]) => `<button type="button" role="tab" data-tab="${id}">${icon(ic)} ${t(label)}</button>`).join('')}</div>
      <div class="filters">
        <label>${t('Cấp học')}<select data-level>${options(LEVELS, level)}</select></label>
        <label>${t('Môn học')}<select data-subject>${options(SUBJECTS, params.get('subject') || 'auto')}</select></label>
      </div>

      <div data-pane="camera scan">
        <div class="dropzone" data-drop tabindex="0" role="button">
          <span class="drop-icon">${icon('camera')}</span>
          <b data-drop-title></b>
          <small>${t('Hỗ trợ: Toán, Lý, Hóa, Văn, Anh,…')}</small>
        </div>
        <div class="preview" hidden>
          <img alt="${t('Ảnh bài tập')}">
          <div class="row center wrap">
            <button type="button" class="btn ghost small" data-crop>${icon('rotate')} ${t('Cắt / xoay')}</button>
            <button type="button" class="btn ghost small" data-retake>${icon('camera')} ${t('Chụp lại')}</button>
            <button type="button" class="btn ghost small" data-remove>${icon('trash')} ${t('Xóa ảnh')}</button>
          </div>
        </div>
        <p class="or"><span>${t('hoặc')}</span></p>
        <div class="row center"><button type="button" class="btn ghost" data-choose>${icon('image')} ${t('Chọn ảnh từ thiết bị')}</button></div>
      </div>

      <div data-pane="camera" class="stack">
        <textarea data-note rows="2" maxlength="2000" placeholder="${t('Ghi chú thêm (không bắt buộc), ví dụ: chỉ giải câu 2')}"></textarea>
        <button type="button" class="btn block" data-solve-image>${icon('bolt')} ${t('Giải bài trong ảnh')}</button>
      </div>

      <div data-pane="scan" class="stack">
        <div class="row center wrap">
          <button type="button" class="btn" data-ocr-ai>${icon('scan')} ${t('Quét bằng AI')}</button>
          <button type="button" class="btn ghost" data-ocr-local>${icon('scan')} ${t('Quét trên máy (Việt + Anh)')}</button>
        </div>
        <p class="muted small center" data-ocr-status>${t('Quét bằng AI đọc tốt công thức. Quét trên máy không tốn lượt AI, hợp với chữ in.')}</p>
        <textarea data-ocr-text rows="7" maxlength="12000" placeholder="${t('Chữ nhận dạng được sẽ hiện ở đây. Bạn có thể sửa trước khi giải.')}"></textarea>
        <button type="button" class="btn block" data-solve-scan>${icon('bolt')} ${t('Giải đề này')}</button>
      </div>

      <div data-pane="text" class="stack">
        <textarea data-text rows="8" maxlength="12000" placeholder="${t('Nhập hoặc dán đề bài vào đây…')}"></textarea>
        <div class="symbols">${SYMBOLS.map((s) => `<button type="button" class="chip">${s}</button>`).join('')}</div>
        <button type="button" class="btn block" data-solve-text>${icon('bolt')} ${t('Giải bài')}</button>
        <button type="button" class="btn ghost block" data-hint>${icon('help')} ${t('Chỉ gợi ý để mình tự giải')}</button>
      </div>

      <div data-pane="chat" class="chat embedded"></div>
    </section>

    <aside class="panel assistant">
      <header><h3>⚡ ${t('Trợ lý AI')}</h3><span class="status ${state.aiReady ? 'on' : 'off'}">${state.aiReady ? 'Online' : t('Chưa cấu hình')}</span></header>
      <div class="assistant-art"><img src="/assets/bot-solve.webp" alt=""><p class="speech">${t('Gửi bài tập cho mình nhé! Mình sẽ giải chi tiết từng bước cho bạn')} 😊</p></div>
      <button type="button" class="example" data-example><b>${t('Ví dụ câu hỏi:')}</b><span>“${t('Giải phương trình: x² + 2x − 3 = 0')}”</span></button>
    </aside>
  </div>

  <section class="panel result" hidden>
    <header>
      <h3>${icon('check')} ${t('Lời giải chi tiết')}</h3>
      <div class="row wrap" data-actions></div>
    </header>
    <div class="md" data-answer></div>
    <p class="muted small" data-meta></p>
  </section>

  <div class="panel perks">
    ${[['check', 'Nhanh chóng', 'Lời giải hiện ngay'], ['target', 'Cẩn thận', 'AI tự kiểm tra lại kết quả'], ['book', 'Chi tiết', 'Giải thích rõ ràng'], ['star', 'Tiện lợi', 'Mọi lúc, mọi nơi']]
      .map(([ic, a, b]) => `<div>${icon(ic)}<span><b>${t(a)}</b>${t(b)}</span></div>`).join('')}
  </div>
  <p class="disclaimer">${t('Bạn đang dùng trí tuệ nhân tạo (AI), không phải người thật. AI có thể nhầm lẫn, hãy kiểm tra lại các kết quả quan trọng.')}</p>`;

  const levelSel = $('[data-level]', view);
  const subjectSel = $('[data-subject]', view);
  const drop = $('[data-drop]', view);
  const preview = $('.preview', view);
  const result = $('.result', view);
  const answer = $('[data-answer]', view);
  const ocrText = $('[data-ocr-text]', view);
  const textArea = $('[data-text]', view);
  const ocrStatus = $('[data-ocr-status]', view);

  const chat = createChat($('.chat', view), {
    kind: 'solve',
    getSubject: () => subjectSel.value,
    greeting: 'Xin chào! 👋 Hãy gửi đề bài, mình sẽ giải từng bước và bạn có thể hỏi tiếp nhé.'
  });

  /* ----- Tab ----- */
  function showTab(id) {
    tab = id;
    $$('[data-tab]', view).forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === id));
    $$('[data-pane]', view).forEach((p) => { p.hidden = !p.dataset.pane.split(' ').includes(id); });
    $('[data-drop-title]', view).textContent = t(id === 'scan' ? 'Nhấn để chụp đề hoặc kéo thả ảnh vào đây' : 'Nhấn để chụp ảnh hoặc kéo thả ảnh vào đây');
  }
  $$('[data-tab]', view).forEach((b) => { b.onclick = () => showTab(b.dataset.tab); });
  levelSel.onchange = () => store.set('tp_level', levelSel.value);

  /* ----- Ảnh ----- */
  function setCanvas(next, source = imageSource) {
    canvas = next;
    imageSource = source;
    drop.hidden = Boolean(next);
    preview.hidden = !next;
    if (next) $('img', preview).src = toDataUrl(next, 1200);
  }
  async function useFile(file, source = 'upload') {
    if (!file) return;
    try { setCanvas(await fileToCanvas(file), source); } catch (err) { toast(err.message, 'error'); }
  }
  async function capture() {
    const shot = await openCamera();
    if (shot && alive) {
      const cropped = await cropDialog(shot);
      setCanvas(cropped || shot, 'camera');
    }
  }
  drop.onclick = capture;
  drop.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); capture(); } };
  drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); useFile(e.dataTransfer.files[0]); };
  const onPaste = (e) => {
    const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
    if (file && (tab === 'camera' || tab === 'scan')) { e.preventDefault(); useFile(file); }
  };
  document.addEventListener('paste', onPaste);
  $('[data-choose]', view).onclick = async () => useFile(await pickFile());
  $('[data-retake]', view).onclick = capture;
  $('[data-remove]', view).onclick = () => setCanvas(null);
  $('[data-crop]', view).onclick = async () => { const out = await cropDialog(canvas); if (out) setCanvas(out); };

  /* ----- OCR ----- */
  async function runOcr(button, job) {
    if (!canvas) return toast(t('Hãy chụp hoặc chọn ảnh trước.'), 'error');
    button.disabled = true;
    ocrStatus.textContent = t('Đang nhận dạng');
    try {
      const text = await job();
      ocrText.value = text;
      ocrStatus.textContent = text ? t('Đã quét xong. Hãy kiểm tra lại nội dung trước khi giải.') : t('Không nhận dạng được chữ. Hãy chụp rõ hơn.');
    } catch (err) {
      ocrStatus.textContent = err.message;
      toast(err.message, 'error');
    } finally { button.disabled = false; }
  }
  $('[data-ocr-ai]', view).onclick = (e) => {
    if (!requireLogin()) return;
    runOcr(e.currentTarget, async () => (await api('/api/ocr', { method: 'POST', body: { image: toDataUrl(canvas, 2000, 0.88) } })).text);
  };
  $('[data-ocr-local]', view).onclick = (e) => runOcr(e.currentTarget, () => ocrLocal(canvas, (s) => { ocrStatus.textContent = s; }));

  /* ----- Giải bài ----- */
  function actions(running) {
    const box = $('[data-actions]', view);
    if (running) {
      box.innerHTML = `<button type="button" class="btn ghost small" data-stop>${icon('stop')} ${t('Dừng')}</button>`;
      $('[data-stop]', box).onclick = () => controller?.abort();
      return;
    }
    const pdf = state.user?.settings.pdfExport !== false;
    box.innerHTML = !current ? '' : `
      <button type="button" class="btn ghost small" data-copy>${icon('copy')} ${t('Sao chép')}</button>
      ${pdf ? `<button type="button" class="btn ghost small" data-pdf>${icon('download')} ${t('Tải PDF')}</button>` : ''}
      <button type="button" class="btn ghost small" data-again>${icon('refresh')} ${t('Giải lại')}</button>
      <button type="button" class="btn ghost small" data-report>${icon('flag')} ${t('Báo cáo')}</button>
      <button type="button" class="btn ghost small" data-similar>${icon('plus')} ${t('3 bài tương tự')}</button>
      <button type="button" class="btn small" data-follow>${icon('chat')} ${t('Hỏi thêm')}</button>`;
    if (!current) return;
    $('[data-copy]', box).onclick = () => copyText(current.answer);
    $('[data-similar]', box).onclick = () => openPractice('tuongtu', current.question || current.answer);
    $('[data-report]', box).onclick = () => reportAnswer(current.answer);
    if (pdf) $('[data-pdf]', box).onclick = () => printDocument(current.title, `${current.question ? `<p><b>${t('Đề bài')}:</b> ${esc(current.question)}</p>` : ''}${answer.innerHTML}`);
    $('[data-again]', box).onclick = () => run(current.id ? { url: `/api/history/${current.id}/resolve` } : lastRequest);
    $('[data-follow]', box).onclick = () => { chat.follow(current); showTab('chat'); $('.solver', view).scrollIntoView({ behavior: 'smooth' }); };
  }

  async function run(request) {
    if (controller || !request) return;
    if (!requireLogin()) return;
    if (!state.aiReady) return toast(t('Hệ thống chưa được cấu hình AI. Hãy liên hệ quản trị viên.'), 'error');
    const previous = current;
    const ctrl = (controller = new AbortController());
    current = null;
    result.hidden = false;
    $('[data-meta]', view).textContent = '';
    answer.innerHTML = `<p class="thinking"><span class="typing"><i></i><i></i><i></i></span> ${t('AI đang giải bài, bạn đợi chút nhé…')}</p>`;
    const live = liveRenderer(answer);
    actions(true);
    result.scrollIntoView({ behavior: 'smooth', block: 'start' });
    try {
      const done = await stream(request.url, request.body, { signal: ctrl.signal, onDelta: (d) => live.push(d) });
      current = done.solution;
      live.finish(current.answer);
      $('[data-meta]', view).textContent = `${t('Thời gian giải')}: ${(current.durationMs / 1000).toFixed(1)}s · Model: ${current.model}${done.saved ? ` · ${t('Đã lưu vào Lịch sử')}` : ''}`;
      refreshMe().catch(() => {});
    } catch (err) {
      if (err.name === 'AbortError') live.finish(`${live.text}\n\n*${t('(Đã dừng)')}*`);
      else {
        live.finish('');
        answer.innerHTML = `<p class="form-error">${esc(err.message)}</p><button type="button" class="btn small" data-retry>${t('Thử lại')}</button>`;
        $('[data-retry]', answer).onclick = () => { current = previous; run(request); };
      }
    } finally {
      controller = null;
      if (alive) actions(false);
    }
  }

  function solve(question, withImage, source) {
    question = question.trim();
    if (withImage && !canvas) return toast(t('Hãy chụp hoặc chọn ảnh trước.'), 'error');
    if (!withImage && !question) return toast(t('Hãy nhập đề bài.'), 'error');
    lastRequest = {
      url: '/api/solve',
      body: { question, image: withImage ? toDataUrl(canvas) : null, subject: subjectSel.value, level: levelSel.value, source }
    };
    run(lastRequest);
  }

  $('[data-solve-image]', view).onclick = () => solve($('[data-note]', view).value, true, imageSource);
  // Đề quét được có thể chứa hình vẽ nên gửi kèm ảnh gốc.
  $('[data-solve-scan]', view).onclick = () => {
    if (!ocrText.value.trim()) return toast(t('Chưa có nội dung. Hãy quét ảnh hoặc tự nhập đề.'), 'error');
    solve(ocrText.value, Boolean(canvas), 'scan');
  };
  $('[data-solve-text]', view).onclick = () => solve(textArea.value, false, 'text');
  $('[data-hint]', view).onclick = () => {
    if (!requireLogin()) return;
    if (!textArea.value.trim()) return toast(t('Hãy nhập đề bài.'), 'error');
    openPractice('goiy', textArea.value.trim());
  };

  $$('.symbols .chip', view).forEach((chip) => {
    chip.onclick = () => {
      textArea.setRangeText(chip.textContent, textArea.selectionStart, textArea.selectionEnd, 'end');
      textArea.focus();
    };
  });
  $('[data-example]', view).onclick = () => {
    textArea.value = t('Giải phương trình: x² + 2x − 3 = 0');
    showTab('text');
  };

  if (!state.user) $('[data-login]', view).onclick = () => requireLogin();
  showTab(tab);
  if (params.get('open') === '1') capture();
  const followId = Number(params.get('solution'));
  if (followId && state.user) {
    api(`/api/history/${followId}`).then(({ solution }) => { if (alive) { chat.follow(solution); showTab('chat'); } })
      .catch((err) => toast(err.message, 'error'));
  }

  return () => {
    alive = false;
    controller?.abort();
    chat.destroy();
    document.removeEventListener('paste', onPaste);
  };
}
