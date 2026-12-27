// Thanh chọn AI (Gemini / Cloudflare / Groq / NVIDIA NIM) ở trang Gia sư. Độc lập với code còn lại.
// Chọn Gemini: khung chat gốc giữ nguyên. Chọn AI khác: hiện khung riêng, không lưu lịch sử.
const realFetch = window.fetch.bind(window);
let headers = { 'X-Requested-With': 'ThaiphuExam' };
let choice = 'gemini';
const empty = () => ({ cloudflare: [], groq: [], nvidia: [] });
let chats = empty(); // chỉ giữ trong bộ nhớ của tab này
const busy = new Set();
let failed = {}; // lỗi gần nhất của từng AI
let view = null; // phần tử đang hiển thị trên trang

const NAMES = { gemini: 'Gemini', cloudflare: 'Cloudflare', groq: 'Groq', nvidia: 'NVIDIA NIM' };
const NOTES = {
  cloudflare: 'Bạn đang hỏi một AI chạy trên Cloudflare; câu hỏi được gửi tới Cloudflare để trả lời. Đừng nhập thông tin cá nhân. AI có thể sai, hãy kiểm tra lại. Không lưu vào Lịch sử.',
  groq: 'Câu trả lời của Groq không lưu vào Lịch sử.',
  nvidia: 'Bản dùng thử của NVIDIA, chỉ để quản trị thử nghiệm. Không nhập thông tin cá nhân; NVIDIA có thể ghi lại nội dung. Không lưu vào Lịch sử.'
};

window.fetch = (input, init) => {
  try {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin === location.origin && url.pathname.startsWith('/api/') && url.pathname !== '/api/giasu-ai') {
      if (init?.headers) headers = init.headers; // dùng lại header đăng nhập của web
      if (url.pathname.startsWith('/api/auth/')) { // đổi tài khoản: xóa hội thoại của người trước
        choice = 'gemini';
        chats = empty();
        failed = {};
      }
    }
  } catch { /* không ảnh hưởng tới yêu cầu gốc */ }
  return realFetch(input, init);
};

const style = document.createElement('style');
style.textContent = `
.gsai-tabs{display:flex;flex-wrap:wrap;gap:.4rem;margin:0 0 .7rem}
.gsai-tabs button{flex:1 0 auto;padding:0 .6rem;min-height:40px;border-radius:12px;border:1px solid var(--line);background:var(--inset);color:var(--muted);font:600 .9rem inherit;font-family:inherit;cursor:pointer}
.gsai-tabs button[aria-pressed="true"]{color:#fff;background:linear-gradient(135deg,var(--primary),var(--primary2));border-color:var(--line2)}
.gsai-note{font-size:.8rem;color:var(--muted);margin:0 0 .5rem}
.gsai-note button{background:none;border:0;padding:0;color:var(--cyan);text-decoration:underline;cursor:pointer;font:inherit}
.gsai-mode>.chat:not(.gsai-box),.gsai-mode>header [data-new],.gsai-mode>header [data-list],.gsai-mode>header .status{display:none!important}
.gsai-box[hidden]{display:none}
.gsai-actions{display:flex;gap:.5rem;margin-top:.5rem}`;
document.head.append(style);

const el = (tag, className, text) => Object.assign(document.createElement(tag), { className, textContent: text ?? '' });

async function markdown(target, text) {
  try {
    const { renderMarkdown } = await import('./markdown.js');
    target.innerHTML = renderMarkdown(text);
  } catch { target.textContent = text; }
}

function bubble(log, role, text) {
  const msg = el('div', `msg ${role}`);
  const box = el('div', 'bubble');
  const body = el('div', 'md', role === 'user' ? text : '');
  if (role === 'user') body.style.whiteSpace = 'pre-wrap';
  else markdown(body, text).then(() => { log.scrollTop = log.scrollHeight; });
  box.append(body);
  msg.append(box);
  log.append(msg);
  log.scrollTop = log.scrollHeight;
  return msg;
}

/** Nút Sao chép và Báo cáo dưới mỗi câu trả lời, giống khung chat chính. */
function actions(msg, text) {
  const row = el('div', 'gsai-actions');
  const copy = el('button', 'copy-btn', 'Sao chép');
  copy.type = 'button';
  copy.onclick = () => navigator.clipboard?.writeText(text).then(() => { copy.textContent = 'Đã chép'; }, () => {});
  const report = el('button', 'copy-btn report-btn', 'Báo cáo');
  report.type = 'button';
  report.onclick = async () => {
    try { (await import('./report.js')).reportAnswer(text); } catch { report.textContent = 'Chưa gửi được'; }
  };
  row.append(copy, report);
  msg.querySelector('.bubble').append(row);
}

/** Vẽ lại khung của AI đang chọn. */
function paint() {
  if (!view?.panel.isConnected) return;
  const { panel, tabs, box, log, note, send, info } = view;
  const other = choice !== 'gemini';
  panel.classList.toggle('gsai-mode', other);
  box.hidden = !other;
  for (const b of tabs.children) b.setAttribute('aria-pressed', String(b.dataset.ai === choice));
  if (!other) return;

  const provider = info[choice];
  note.textContent = `${NOTES[choice]} `;
  const clear = el('button', '', 'Xóa trò chuyện');
  clear.type = 'button';
  clear.onclick = () => { chats[choice] = []; delete failed[choice]; paint(); };
  note.append(clear);

  log.textContent = '';
  if (!provider.configured) {
    bubble(log, 'assistant', `**${NAMES[choice]} chưa được cấu hình** trên máy chủ. Gemini và các AI khác vẫn dùng bình thường.`);
  } else {
    bubble(log, 'assistant', `Mình đang dùng **${NAMES[choice]}** (\`${provider.model}\`). Bạn muốn hỏi gì?`);
    for (const m of chats[choice]) {
      const msg = bubble(log, m.role, m.content);
      if (m.role === 'assistant') actions(msg, m.content);
    }
    if (busy.has(choice)) bubble(log, 'assistant', 'Đang trả lời…');
    if (failed[choice]) {
      bubble(log, 'assistant', failed[choice].message);
      if (!view.input.value) view.input.value = failed[choice].text;
    }
  }
  send.disabled = !provider.configured || busy.has(choice);
}

async function submit(input) {
  const provider = choice;
  const text = input.value.trim();
  if (!text || busy.has(provider) || !view.info[provider].configured) return;
  input.value = '';
  delete failed[provider];
  const history = chats[provider];
  const question = { role: 'user', content: text };
  history.push(question);
  busy.add(provider);
  paint();

  try {
    const subject = document.querySelector('[data-subject][aria-pressed="true"] span')?.textContent || '';
    const h = new Headers(headers);
    h.set('Content-Type', 'application/json');
    const res = await realFetch('/api/giasu-ai', {
      method: 'POST', headers: h,
      body: JSON.stringify({ provider, subject, messages: history.map(({ role, content }) => ({ role, content })) })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Đã có lỗi xảy ra.');
    history.push({ role: 'assistant', content: data.answer + (data.truncated ? '\n\n*(Câu trả lời bị cắt do quá dài.)*' : '') });
  } catch (err) {
    if (chats[provider] === history) {
      const message = err.message === 'Failed to fetch' ? 'Không kết nối được máy chủ.' : err.message;
      failed[provider] = { message, text };
    }
    history.splice(history.indexOf(question), 1); // trả câu hỏi về ô nhập để thử lại
  } finally {
    busy.delete(provider);
  }
  if (chats[provider] !== history) return; // đã xóa hoặc đổi tài khoản trong lúc chờ
  paint();
}

function build(panel, info) {
  const tabs = el('div', 'gsai-tabs');
  tabs.setAttribute('role', 'group');
  tabs.setAttribute('aria-label', 'Chọn AI');
  for (const id of ['gemini', 'cloudflare', 'groq', 'nvidia']) {
    if (id !== 'gemini' && !info[id]?.allowed) continue;
    const b = el('button', '', NAMES[id]);
    b.type = 'button';
    b.dataset.ai = id;
    b.onclick = () => { choice = id; paint(); };
    tabs.append(b);
  }

  const box = el('div', 'chat gsai-box');
  const note = el('p', 'gsai-note');
  const log = el('div', 'chat-log');
  log.setAttribute('aria-live', 'polite');
  const form = el('form', 'chat-form');
  const input = document.createElement('textarea');
  input.rows = 1;
  input.maxLength = 8000;
  input.placeholder = 'Nhập câu hỏi của bạn…';
  input.setAttribute('aria-label', input.placeholder);
  const send = el('button', 'send', '➤');
  send.setAttribute('aria-label', 'Gửi');
  form.append(input, send);
  form.onsubmit = (e) => { e.preventDefault(); submit(input); };
  input.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) {
      e.preventDefault();
      submit(input);
    }
  };
  box.append(note, log, form);

  const header = panel.querySelector(':scope > header');
  if (header) header.after(tabs, box); else panel.prepend(tabs, box);
  view = { panel, tabs, box, log, note, input, send, info };
  if (choice !== 'gemini' && !info[choice].allowed) choice = 'gemini';
  paint();
}

async function inject() {
  if (!location.hash.startsWith('#/gia-su')) return;
  const panel = document.querySelector('.chat-panel');
  if (!panel || panel.dataset.gsai) return;
  panel.dataset.gsai = '1';
  try {
    const res = await realFetch('/api/giasu-ai', { headers });
    if (!res.ok) return;
    const info = await res.json();
    // Không có quyền dùng AI nào khác (khách, người dùng thường): giao diện giữ nguyên như cũ.
    if (panel.isConnected && ['cloudflare', 'groq', 'nvidia'].some((id) => info[id]?.allowed)) build(panel, info);
  } catch { /* AI chính vẫn dùng bình thường */ }
}

new MutationObserver(inject).observe(document.getElementById('app') || document.body, { childList: true, subtree: true });
inject();
