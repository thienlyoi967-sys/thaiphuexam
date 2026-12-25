import { $, $$, esc, icon, toast, copyText } from './ui.js';
import { t } from './i18n.js';
import { state, api, stream, requireLogin } from './core.js';
import { liveRenderer, renderMarkdown } from './markdown.js';
import { pickFile, fileToCanvas, toDataUrl } from './media.js';
import { reportAnswer } from './report.js';

const AVATAR = '<img class="chat-avatar" src="/assets/bot-tutor.webp" alt="">';

/** Khung trò chuyện dùng chung cho "Gia sư AI" và tab "Chat với AI". */
export function createChat(root, { kind, getSubject, greeting, suggestions = [] }) {
  root.innerHTML = `
    <div class="chat-log" aria-live="polite"></div>
    <div class="chat-attach" hidden><img alt=""><span>${t('Ảnh đính kèm')}</span><button type="button" class="icon-btn" aria-label="${t('Bỏ ảnh')}">${icon('x')}</button></div>
    <form class="chat-form">
      <button type="button" class="icon-btn" data-attach aria-label="${t('Đính kèm ảnh')}" title="${t('Đính kèm ảnh')}">${icon('clip')}</button>
      <textarea rows="1" maxlength="8000" placeholder="${t('Nhập câu hỏi của bạn…')}" aria-label="${t('Nhập câu hỏi của bạn…')}"></textarea>
      <button class="send" aria-label="${t('Gửi')}">${icon('send')}</button>
    </form>`;
  const log = $('.chat-log', root);
  const form = $('form', root);
  const input = $('textarea', root);
  const sendBtn = $('.send', root);
  const attachBar = $('.chat-attach', root);

  let conversationId = null;
  let solutionId = null;
  let local = []; // dùng khi người học tắt "Lưu lịch sử"
  let image = null;
  let controller = null;
  let generation = 0; // tăng khi đổi cuộc trò chuyện, để bỏ qua kết quả cũ

  const persists = () => kind === 'tutor' || state.user?.settings.saveHistory !== false;
  const scroll = () => { log.scrollTop = log.scrollHeight; };
  const nearBottom = () => log.scrollHeight - log.scrollTop - log.clientHeight < 120;

  function bubble(role, html, imageUrl) {
    const el = document.createElement('div');
    el.className = `msg ${role}`;
    el.innerHTML = `${role === 'assistant' ? AVATAR : ''}<div class="bubble">${imageUrl ? `<img class="msg-image" src="${esc(imageUrl)}" alt="${t('Ảnh đính kèm')}">` : ''}<div class="md">${html}</div></div>`;
    log.append(el);
    scroll();
    return el;
  }

  function addCopy(el, text) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'copy-btn';
    b.innerHTML = `${icon('copy')} ${t('Sao chép')}`;
    b.onclick = () => copyText(text);
    const r = document.createElement('button');
    r.type = 'button';
    r.className = 'copy-btn report-btn';
    r.innerHTML = `${icon('flag')} ${t('Báo cáo')}`;
    r.onclick = () => reportAnswer(text);
    $('.bubble', el).append(b, r);
  }

  function intro() {
    log.innerHTML = '';
    bubble('assistant', renderMarkdown(t(greeting)));
    if (suggestions.length) {
      const box = document.createElement('div');
      box.className = 'suggest';
      box.innerHTML = `<p>✨ ${t('Gợi ý câu hỏi:')}</p><div>${suggestions.map((s) => `<button type="button" class="chip">${esc(t(s))}</button>`).join('')}</div>`;
      $$('.chip', box).forEach((c) => { c.onclick = () => send(c.textContent); });
      log.append(box);
    }
    log.scrollTop = 0;
  }

  function setImage(dataUrl) {
    image = dataUrl;
    attachBar.hidden = !dataUrl;
    if (dataUrl) $('img', attachBar).src = dataUrl;
  }

  function setBusy(busy) {
    sendBtn.innerHTML = icon(busy ? 'stop' : 'send');
    sendBtn.setAttribute('aria-label', t(busy ? 'Dừng' : 'Gửi'));
  }

  async function send(text) {
    text = String(text ?? '').trim();
    if (controller || (!text && !image)) return;
    if (!requireLogin()) return;
    if (!state.aiReady) return toast(t('Hệ thống chưa được cấu hình AI. Hãy liên hệ quản trị viên.'), 'error');

    const attached = image;
    const mine = generation;
    $('.suggest', log)?.remove();
    const userEl = bubble('user', esc(text).replace(/\n/g, '<br>'), attached);
    const botEl = bubble('assistant', '<span class="typing"><i></i><i></i><i></i></span>');
    const md = $('.md', botEl);
    const live = liveRenderer(md, () => { if (nearBottom()) scroll(); });
    input.value = '';
    input.style.height = '';
    setImage(null);
    const ctrl = (controller = new AbortController());
    setBusy(true);

    try {
      const body = { kind, subject: getSubject?.(), message: text, image: attached, conversationId, solutionId };
      if (!persists()) body.history = local;
      const done = await stream('/api/chat', body, { signal: ctrl.signal, onDelta: (d) => live.push(d) });
      if (mine !== generation) return;
      conversationId = done.conversationId;
      local.push({ role: 'user', content: text || t('(ảnh đính kèm)') }, { role: 'assistant', content: done.text });
      live.finish(done.text);
      addCopy(botEl, done.text);
    } catch (err) {
      if (mine !== generation) return;
      if (err.name === 'AbortError') {
        live.finish(`${live.text}\n\n*${t('(Đã dừng)')}*`);
        // Máy chủ giữ lại phần đã trả lời: lấy mã cuộc trò chuyện vừa tạo để hỏi tiếp đúng chỗ.
        if (persists() && !conversationId && live.text) {
          setTimeout(async () => {
            const { items } = await api(`/api/conversations?kind=${kind}`).catch(() => ({ items: [] }));
            if (mine === generation && !conversationId && items[0]) conversationId = items[0].id;
          }, 700);
        }
      } else {
        live.finish('');
        md.innerHTML = `<p class="form-error">${esc(err.message)}</p><button type="button" class="btn small">${t('Thử lại')}</button>`;
        $('button', md).onclick = () => { userEl.remove(); botEl.remove(); setImage(attached); send(text); };
      }
    } finally {
      if (controller === ctrl) { controller = null; setBusy(false); }
    }
  }

  function abort() {
    controller?.abort();
  }

  function reset() {
    generation++;
    abort();
    controller = null;
    setBusy(false);
    conversationId = solutionId = null;
    local = [];
    setImage(null);
    intro();
  }

  form.onsubmit = (e) => { e.preventDefault(); controller ? abort() : send(input.value); };
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) {
      e.preventDefault();
      if (!controller) send(input.value);
    }
  };
  input.oninput = () => { input.style.height = 'auto'; input.style.height = `${Math.min(input.scrollHeight, 140)}px`; };
  $('[data-attach]', root).onclick = async () => {
    const file = await pickFile();
    if (!file) return;
    try { setImage(toDataUrl(await fileToCanvas(file))); } catch (err) { toast(err.message, 'error'); }
  };
  $('button', attachBar).onclick = () => setImage(null);
  intro();

  return {
    reset,
    destroy: () => { generation++; abort(); },
    get conversationId() { return conversationId; },
    setText(value) { input.value = value; input.oninput(); input.focus(); },
    async load(id) {
      reset();
      const mine = generation;
      const data = await api(`/api/conversations/${id}`);
      if (mine !== generation) return null;
      log.innerHTML = '';
      conversationId = id;
      for (const m of data.messages) {
        const el = bubble(m.role, m.role === 'user' ? esc(m.content).replace(/\n/g, '<br>') : renderMarkdown(m.content), m.imageUrl);
        if (m.role === 'assistant') addCopy(el, m.content);
      }
      scroll();
      return data.conversation;
    },
    /** Hỏi thêm về một bài giải. */
    follow(solution) {
      reset();
      if (solution.id) solutionId = solution.id;
      else local = [{ role: 'user', content: solution.question || t('(ảnh bài tập)') }, { role: 'assistant', content: solution.answer }];
      log.innerHTML = '';
      bubble('assistant', `<p>${t('Bạn muốn hỏi thêm gì về bài')} <strong>${esc(solution.title)}</strong>?</p>`);
    }
  };
}
