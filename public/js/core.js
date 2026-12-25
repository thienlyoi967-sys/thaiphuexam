import { t } from './i18n.js';

export const state = { user: null, aiReady: false, registrationOpen: true, adultsOnly: false, announcements: [], usage: null };

export const store = {
  get(k, d = null) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* chế độ riêng tư */ } }
};

export class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

function request(url, method, body, signal) {
  return fetch(url, {
    method, signal,
    headers: { 'X-Requested-With': 'ThaiphuExam', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  }).catch((err) => {
    if (err.name === 'AbortError') throw err;
    throw new ApiError(t('Không kết nối được máy chủ.'), 0);
  });
}

async function fail(res) {
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && state.user) {
    state.user = null;
    location.hash = '#/dang-nhap';
  }
  throw new ApiError(t(data.error || 'Đã có lỗi xảy ra.'), res.status);
}

export async function api(url, { method = 'GET', body, signal } = {}) {
  const res = await request(url, method, body, signal);
  if (!res.ok) await fail(res);
  return res.json();
}

/** Gửi yêu cầu và nhận câu trả lời AI theo luồng (SSE). */
export async function stream(url, body, { onDelta, signal } = {}) {
  const res = await request(url, 'POST', body || {}, signal);
  if (!res.ok) await fail(res);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const blocks = buffer.split('\n\n');
    buffer = blocks.pop();
    for (const block of blocks) {
      const event = /^event: (.*)$/m.exec(block)?.[1];
      const data = /^data: (.*)$/m.exec(block)?.[1];
      if (!event || !data) continue;
      const payload = JSON.parse(data);
      if (event === 'delta') onDelta?.(payload.text);
      if (event === 'error') throw new ApiError(t(payload.message), 502);
      if (event === 'done') return payload;
    }
  }
  throw new ApiError(t('Kết nối bị gián đoạn. Hãy thử lại.'), 0);
}

export async function refreshMe() {
  Object.assign(state, { usage: null }, await api('/api/me'));
  window.dispatchEvent(new Event('tp:me')); // để khung trang cập nhật chuông thông báo
}

export async function saveSettings(patch) {
  if (!state.user) return;
  const { settings } = await api('/api/account/settings', { method: 'PATCH', body: patch });
  state.user.settings = settings;
}

/** Yêu cầu đăng nhập trước khi dùng chức năng; trả về false nếu chưa. */
export function requireLogin() {
  if (state.user) return true;
  store.set('tp_return', location.hash);
  location.hash = '#/dang-nhap';
  return false;
}
