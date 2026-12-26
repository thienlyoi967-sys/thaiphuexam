// Nút "So sánh với Groq" ở trang Giải bài tập. Độc lập với code còn lại: ghi nhớ đề vừa gửi
// tới /api/solve rồi gửi đúng đề đó tới /api/groq (dùng lại header đăng nhập của yêu cầu gốc).
const realFetch = window.fetch.bind(window);
let last = null;
let allowed = false;

const style = document.createElement('style');
style.textContent = `
#groq-btn{position:fixed;z-index:35;right:1rem;bottom:1.25rem;border:1px solid var(--line2,#48f);border-radius:999px;padding:.75rem 1.1rem;font:600 .95rem inherit;font-family:inherit;color:#fff;background:linear-gradient(135deg,var(--primary,#0a78ff),var(--primary2,#0456d6));box-shadow:0 6px 24px rgba(0,0,0,.35);cursor:pointer}
#groq-panel{position:fixed;z-index:40;right:1rem;bottom:1rem;width:min(520px,calc(100vw - 2rem));max-height:80vh;display:flex;flex-direction:column;background:var(--solid,#081a55);color:var(--text,#fff);border:1px solid var(--line2,#48f);border-radius:18px;box-shadow:0 12px 44px rgba(0,0,0,.5)}
#groq-panel header{display:flex;justify-content:space-between;align-items:center;gap:.5rem;padding:.7rem 1rem;border-bottom:1px solid var(--line,#357)}
#groq-panel header button{background:none;border:0;color:inherit;font-size:1.5rem;line-height:1;cursor:pointer;padding:.2rem .5rem}
#groq-body{overflow:auto;padding:.8rem 1rem}
#groq-panel small{display:block;padding:.55rem 1rem;border-top:1px solid var(--line,#357);color:var(--muted,#abd)}
@media (max-width:900px){#groq-btn{bottom:calc(5.2rem + env(safe-area-inset-bottom))}#groq-panel{left:.5rem;right:.5rem;width:auto;bottom:calc(4.8rem + env(safe-area-inset-bottom));max-height:70vh}}`;
document.head.append(style);

const button = Object.assign(document.createElement('button'), { id: 'groq-btn', type: 'button', textContent: 'So sánh với Groq', hidden: true });
const panel = Object.assign(document.createElement('section'), { id: 'groq-panel', hidden: true });
panel.innerHTML = '<header><strong>Câu trả lời của Groq</strong><button type="button" aria-label="Đóng">×</button></header><div id="groq-body" class="md"></div><small>Hai AI cùng đáp án vẫn có thể cùng sai. Nếu khác nhau, hãy kiểm tra từng bước.</small>';
document.body.append(button, panel);
const out = panel.querySelector('#groq-body');

const onSolvePage = () => location.hash.startsWith('#/giai-bai-tap');
function refresh() {
  button.hidden = !(allowed && last && onSolvePage() && panel.hidden);
  if (!onSolvePage()) panel.hidden = true;
}

async function check(headers) {
  try {
    const res = await realFetch('/api/groq', { headers });
    allowed = res.ok && (await res.json()).allowed === true;
  } catch { allowed = false; }
  refresh();
}

window.fetch = (input, init) => {
  try {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (url.origin === location.origin && url.pathname === '/api/solve' && init?.method === 'POST') {
      last = { body: JSON.parse(init.body), headers: init.headers, answer: null };
      panel.hidden = true;
      check(init.headers);
    } else if (url.pathname.startsWith('/api/auth/')) {
      // Đổi tài khoản: quên đề và quyền của người trước.
      last = null;
      allowed = false;
      panel.hidden = true;
      refresh();
    }
  } catch { /* không ảnh hưởng tới yêu cầu gốc */ }
  return realFetch(input, init);
};

async function render(request) {
  panel.hidden = false;
  refresh();
  if (request.answer) return show(request.answer);
  out.textContent = 'Đang hỏi Groq…';
  try {
    const { question, image, subject, level } = request.body;
    const res = await realFetch('/api/groq', {
      method: 'POST', headers: request.headers, body: JSON.stringify({ question, image, subject, level })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Đã có lỗi xảy ra.');
    request.answer = data.answer + (data.truncated ? '\n\n*(Câu trả lời bị cắt do quá dài.)*' : '');
    if (request === last) show(request.answer);
  } catch (err) {
    if (request === last) out.textContent = `${err.message} Đóng rồi bấm lại để thử.`;
  }
}

async function show(text) {
  try {
    const { renderMarkdown } = await import('./markdown.js');
    out.innerHTML = renderMarkdown(text);
  } catch { out.textContent = text; }
}

button.onclick = () => last && render(last);
panel.querySelector('header button').onclick = () => { panel.hidden = true; refresh(); };
window.addEventListener('hashchange', refresh);
