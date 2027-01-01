import { t, lang } from './i18n.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const ICONS = {
  task: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1M9 13l2 2 4-4"/>',
  heart: '<path d="M12 20s-8-4.900-8-10.500A4.500 4.500 0 0112 6.700a4.500 4.500 0 018 2.800C20 15.100 12 20 12 20z"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  folder: '<path d="M3 6a1 1 0 011-1h5l2 2h9a1 1 0 011 1v11a1 1 0 01-1 1H4a1 1 0 01-1-1z"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  dots: '<path d="M5 12h.01M12 12h.01M19 12h.01"/>',
  play: '<path d="M7 4l13 8-13 8z"/>',
  filter: '<path d="M4 5h16l-6 7v6l-4 2v-8z"/>',
  eye: '<path d="M2 12s3.500-7 10-7 10 7 10 7-3.500 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
  flag: '<path d="M5 21V4h12l-2.5 4.5L17 13H5"/>',
  home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>',
  calc: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8M8 11h.01M12 11h.01M16 11h.01M8 15h.01M12 15h.01M16 15v3M8 18h.01M12 18h.01"/>',
  users: '<circle cx="9" cy="8" r="4"/><path d="M2 21c0-4 3-6 7-6s7 2 7 6M16 4.5a4 4 0 010 7M18 15c2.5.6 4 2.6 4 6"/>',
  history: '<path d="M3 12a9 9 0 109-9 9 9 0 00-7.5 4"/><path d="M3 2v5h5M12 7v5l3 3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9L7 7M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7h.01"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 011 1v10a1 1 0 01-1 1H4a1 1 0 01-1-1V9a1 1 0 011-1z"/><circle cx="12" cy="13" r="4"/>',
  scan: '<path d="M3 8V5a2 2 0 012-2h3M16 3h3a2 2 0 012 2v3M21 16v3a2 2 0 01-2 2h-3M8 21H5a2 2 0 01-2-2v-3M7 12h10"/>',
  chat: '<path d="M21 11.5a9 8 0 01-13 7L3 20l1.6-4.6A8 8 0 1121 11.5z"/><path d="M8 12h.01M12 12h.01M16 12h.01"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.5-4.5"/>',
  moon: '<path d="M20 14.5A8.5 8.5 0 019.5 4 8.5 8.5 0 1020 14.5z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.5-6 8-6s8 2 8 6"/>',
  bell: '<path d="M6 9a6 6 0 0112 0c0 6 2 7 2 8H4c0-1 2-2 2-8M10 21h4"/>',
  send: '<path d="M22 2L11 13M22 2l-7 20-4-9-9-4z"/>',
  clip: '<path d="M21 11l-8.500 8.500a5 5 0 01-7-7L14 4a3.300 3.300 0 014.700 4.700l-8.500 8.500a1.700 1.700 0 01-2.400-2.400L15.500 7"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
  refresh: '<path d="M20 12a8 8 0 01-14 5.300M4 12a8 8 0 0114-5.300M18 2v5h-5M6 22v-5h5"/>',
  download: '<path d="M12 3v12M7 11l5 5 5-5M4 21h16"/>',
  copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  arrow: '<path d="M4 12h16M14 6l6 6-6 6"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
  book: '<path d="M12 6C10 4 7 4 3 5v14c4-1 7-1 9 1 2-2 5-2 9-1V5c-4-1-7-1-9 1zm0 0v14"/>',
  star: '<path d="M12 3l2.8 5.7 6.200.9-4.500 4.400 1 6.200-5.500-2.900-5.500 2.900 1-6.200L3 9.600l6.200-.9z"/>',
  logout: '<path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9"/>',
  shield: '<path d="M12 3l8 3v5c0 5-3.500 8.500-8 10-4.500-1.500-8-5-8-10V6z"/><path d="M9 12l2 2 4-4"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
  atom: '<circle cx="12" cy="12" r="1.500"/><ellipse cx="12" cy="12" rx="10" ry="4"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(120 12 12)"/>',
  flask: '<path d="M9 3h6M10 3v6L5 19a1.500 1.500 0 001.300 2h11.400a1.500 1.500 0 001.300-2L14 9V3M7.500 15h9"/>',
  leaf: '<path d="M5 19C4 10 10 4 20 4c0 10-6 16-15 15zM5 19c3-5 6-7 10-9"/>',
  crown: '<path d="M3 8l4 4 5-7 5 7 4-4-2 11H5z"/>',
  trophy: '<path d="M7 4h10v5a5 5 0 01-10 0zM7 6H4a3 3 0 003 4M17 6h3a3 3 0 01-3 4M12 14v4M8 21h8M9 18h6"/>',
  chart: '<path d="M4 20V11M10 20V6M16 20v-8M2 20h20"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  rotate: '<path d="M21 12a9 9 0 11-3-6.700M21 3v6h-6"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16zM13.500 6.500l4 4"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 7 9-7"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="M21 16l-5-5L5 21"/>',
  keyboard: '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.500 9a2.500 2.500 0 115 0c0 2-2.500 2-2.500 4M12 17h.01"/>',
  cap: '<path d="M2 9l10-5 10 5-10 5zM6 11v5c3 3 9 3 12 0v-5M22 9v6"/>',
  flag: '<path d="M5 21V4M5 4h13l-2 4 2 4H5"/>'
};

export const icon = (name, cls = '') =>
  `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ''}</svg>`;

export const SUBJECTS = [
  ['auto', 'Tự nhận diện', 'bolt'], ['math', 'Toán học', 'calc'], ['physics', 'Vật lý', 'atom'], ['chemistry', 'Hóa học', 'flask'],
  ['biology', 'Sinh học', 'leaf'], ['literature', 'Ngữ văn', 'book'], ['english', 'Tiếng Anh', 'globe'], ['history', 'Lịch sử', 'history'],
  ['geography', 'Địa lý', 'globe'], ['informatics', 'Tin học', 'keyboard'], ['other', 'Môn khác', 'star']
];
export const LEVELS = [['tieuhoc', 'Tiểu học'], ['thcs', 'THCS (lớp 6–9)'], ['thpt', 'THPT (lớp 10–12)'], ['daihoc', 'Đại học'], ['khac', 'Người học khác']];

export const subjectInfo = (id) => SUBJECTS.find((s) => s[0] === id) || SUBJECTS[0];
export const options = (list, selected) =>
  list.map(([id, label]) => `<option value="${id}"${id === selected ? ' selected' : ''}>${esc(t(label))}</option>`).join('');

export const fmtDate = (ts) => (ts ? new Date(ts).toLocaleString(lang() === 'en' ? 'en-GB' : 'vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
}) : '—');

export function toast(message, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 4500);
}

/** Hộp thoại. onClose được gọi một lần khi đóng bằng bất kỳ cách nào. */
export function modal({ title, html, wide = false, onClose }) {
  const dlg = document.createElement('dialog');
  dlg.className = `modal${wide ? ' wide' : ''}`;
  dlg.innerHTML = `<header><h3>${esc(title)}</h3><button type="button" class="icon-btn" data-close aria-label="${t('Đóng')}">${icon('x')}</button></header><div class="modal-body">${html}</div>`;
  document.body.append(dlg);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    if (dlg.open) dlg.close();
    dlg.remove();
    onClose?.();
  };
  dlg.addEventListener('close', close);
  dlg.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  dlg.showModal();
  return { el: dlg, close };
}

export function confirmDialog(message, okLabel = 'Đồng ý') {
  return new Promise((resolve) => {
    let answer = false;
    const m = modal({
      title: t('Xác nhận'),
      html: `<p>${esc(message)}</p><div class="row end"><button class="btn ghost" data-close>${t('Hủy')}</button><button class="btn danger" data-ok>${esc(t(okLabel))}</button></div>`,
      onClose: () => resolve(answer)
    });
    $('[data-ok]', m.el).onclick = () => { answer = true; m.close(); };
  });
}

/** Biểu mẫu trong hộp thoại; onSubmit ném lỗi để giữ hộp thoại mở. */
export function formDialog({ title, fields, submit = 'Lưu', intro = '', onSubmit }) {
  const m = modal({
    title,
    html: `<form class="stack">${intro}${fields}<p class="form-error" role="alert"></p><button class="btn block">${esc(t(submit))}</button></form>`
  });
  const form = $('form', m.el);
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = $('button.btn', form);
    button.disabled = true;
    try {
      await onSubmit(Object.fromEntries(new FormData(form)), m);
    } catch (err) {
      $('.form-error', form).textContent = err.message;
    } finally { button.disabled = false; }
  };
  return m;
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast(t('Đã sao chép.'), 'ok');
  } catch { toast(t('Trình duyệt không cho phép sao chép.'), 'error'); }
}

/** Xuất PDF bằng hộp thoại in của trình duyệt (giữ đúng tiếng Việt và công thức). */
export function printDocument(title, bodyHtml) {
  document.getElementById('print-root')?.remove();
  const root = document.createElement('div');
  root.id = 'print-root';
  root.innerHTML = `<h1>Thaiphu Exam</h1><h2>${esc(title)}</h2>${bodyHtml}`;
  document.body.append(root);
  window.addEventListener('afterprint', () => root.remove(), { once: true });
  window.print();
}
