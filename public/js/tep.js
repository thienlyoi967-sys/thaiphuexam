// Tệp đính kèm: tải lên, chọn nhiều tệp, hiển thị danh sách. Dùng chung cho Bài tập, Tin nhắn, Thư viện.
import { $, $$, esc, icon, toast } from './ui.js';
import { t } from './i18n.js';
import { api } from './core.js';
import { fileToCanvas, toDataUrl } from './media.js';
import { openFile } from './viewer.js';

export const MAX_BYTES = 10 * 1024 * 1024;
export const ACCEPT = { all: '.pdf,.png,.jpg,.jpeg,.webp,.docx,.pptx', tin: '.pdf,.png,.jpg,.jpeg,.webp' };

export const fileSize = (n) => (n >= 1048576 ? `${(n / 1048576).toLocaleString('vi-VN', { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const fileKind = (name) => (/\.(png|jpe?g|webp)$/i.test(name) ? 'anh' : name.split('.').pop().toLowerCase());
export const fileIcon = (name) => ({ anh: 'image', pptx: 'chart', docx: 'book' }[fileKind(name)] || 'folder');

const base64Of = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
  reader.onerror = () => reject(new Error(t('Không đọc được tệp này.')));
  reader.readAsDataURL(file);
});

/** Tải một tệp lên máy chủ. Ảnh lớn được thu nhỏ trước cho nhẹ. */
export async function uploadFile(kind, file) {
  let name = file.name || 'anh.jpg';
  let data;
  if (/^image\/(jpeg|png|webp)$/.test(file.type) && file.size > 1.5 * 1048576) {
    data = toDataUrl(await fileToCanvas(file), 2000, 0.85).split(',')[1];
    name = `${name.replace(/\.[^.]*$/, '')}.jpg`;
  } else {
    if (file.size > MAX_BYTES) throw new Error(`${name}: ${t('Tệp quá lớn (tối đa 10 MB).')}`);
    data = await base64Of(file);
  }
  // Máy chủ đang bận nhận tệp của người khác thì đợi một chút rồi gửi lại.
  for (let tries = 1; ; tries++) {
    try { return await api('/api/tep', { method: 'POST', body: { kind, name, data } }); } catch (err) {
      if (err.status !== 429 || tries >= 4) throw err;
      await new Promise((resolve) => setTimeout(resolve, tries * 2000));
    }
  }
}

export function chooseFiles(accept, multiple = false) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve([...input.files]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}

/** Nút mở một tệp. Gọi bindFiles(khung) sau khi chèn vào trang. */
export const fileButton = (f) => `<button type="button" class="tep" data-file="${f.id}" data-name="${esc(f.name)}" data-size="${f.size}">
  ${icon(fileIcon(f.name))}<span><b>${esc(f.name)}</b><small>${fileSize(f.size)}</small></span></button>`;
export const fileList = (files) => (files.length ? `<div class="tep-list">${files.map(fileButton).join('')}</div>` : '');
export function bindFiles(root) {
  $$('[data-file]', root).forEach((b) => { b.onclick = () => openFile({ id: Number(b.dataset.file), name: b.dataset.name, size: Number(b.dataset.size) }); });
}

/** Ẩn dòng báo lỗi cũ ngay khi người dùng sửa biểu mẫu hoặc đổi tệp. */
export function clearErrorOnEdit(form) {
  const clear = () => { const error = form.querySelector('.form-error'); if (error) error.textContent = ''; };
  form.addEventListener('input', clear);
  form.addEventListener('change', clear);
}

/** Ô chọn tệp: tải lên ngay khi chọn. Trả về { ids(), busy() }. */
export function filePicker(box, { kind, max = 5, initial = [], accept = ACCEPT.all, label = 'Đính kèm tệp' }) {
  let files = [...initial];
  let busy = 0;
  const paint = () => {
    box.dispatchEvent(new Event('input', { bubbles: true }));
    box.innerHTML = `
      <div class="tep-list">${files.map((f) => `<div class="tep">${icon(fileIcon(f.name))}<span><b>${esc(f.name)}</b><small>${fileSize(f.size)}</small></span>
        <button type="button" class="icon-btn" data-drop="${f.id}" aria-label="${t('Bỏ tệp')}">${icon('x')}</button></div>`).join('')}
        ${busy ? `<div class="tep"><span class="typing"><i></i><i></i><i></i></span><span>${t('Đang tải tệp lên…')}</span></div>` : ''}</div>
      ${max === 1 || files.length + busy < max ? `<button type="button" class="btn ghost small" data-add>${icon('clip')} ${t(max === 1 && files.length ? 'Đổi tệp' : label)}</button>` : ''}
      <small>PDF, DOCX, PPTX, ${t('ảnh')} · ${t('mỗi tệp tối đa 10 MB')}</small>`;
    $$('[data-drop]', box).forEach((b) => { b.onclick = () => { files = files.filter((f) => f.id !== Number(b.dataset.drop)); paint(); }; });
    const add = $('[data-add]', box);
    if (add) add.onclick = async () => {
      const chosen = await chooseFiles(accept, max > 1);
      const room = max === 1 ? 1 : max - files.length - busy;
      if (chosen.length > room) toast(`${t('Chỉ đính kèm được tối đa')} ${max} ${t('tệp')}.`, 'error');
      for (const file of chosen.slice(0, room)) {
        busy++;
        paint();
        try {
          const saved = await uploadFile(kind, file);
          files = max === 1 ? [saved] : [...files, saved];
        } catch (err) { toast(err.message, 'error'); }
        busy--;
        paint();
      }
    };
  };
  paint();
  return { ids: () => files.map((f) => f.id), files: () => files, busy: () => busy > 0 };
}
