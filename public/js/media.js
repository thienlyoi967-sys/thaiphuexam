import { $, icon, modal, toast, esc } from './ui.js';
import { t } from './i18n.js';

export function pickFile({ capture = false } = {}) {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    if (capture) input.capture = 'environment';
    input.onchange = () => resolve(input.files[0] || null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

function toCanvas(source, width, height, max) {
  const scale = Math.min(1, max / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

export async function fileToCanvas(file) {
  if (!file || !file.type.startsWith('image/')) throw new Error(t('Hãy chọn một tệp ảnh.'));
  if (file.size > 25 * 1024 * 1024) throw new Error(t('Ảnh quá lớn (tối đa 25 MB).'));
  let bitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error(t('Không đọc được ảnh này. Hãy dùng ảnh JPG hoặc PNG.')); }
  const canvas = toCanvas(bitmap, bitmap.width, bitmap.height, 2200);
  bitmap.close();
  return canvas;
}

/** Nén ảnh trước khi gửi: cạnh dài tối đa `max` điểm ảnh. */
export const toDataUrl = (canvas, max = 1600, quality = 0.85) =>
  toCanvas(canvas, canvas.width, canvas.height, max).toDataURL('image/jpeg', quality);

/* ---------- Camera ---------- */
export function openCamera() {
  return new Promise((resolve) => {
    let media = null;
    let facing = 'environment';
    let result = null;
    let closed = false;
    const stop = () => media?.getTracks().forEach((track) => track.stop());
    const m = modal({
      title: t('Chụp ảnh bài tập'), wide: true,
      html: `<div class="camera"><video playsinline autoplay muted></video><p class="camera-msg">${t('Đang mở camera…')}</p></div>
        <div class="row center wrap">
          <button class="btn" data-shot disabled>${icon('camera')} ${t('Chụp')}</button>
          <button class="btn ghost" data-switch>${icon('refresh')} ${t('Đổi camera')}</button>
          <button class="btn ghost" data-native>${icon('image')} ${t('Dùng ứng dụng máy ảnh / chọn ảnh')}</button>
        </div>`,
      onClose: () => { closed = true; stop(); resolve(result); }
    });
    const video = $('video', m.el);
    const msg = $('.camera-msg', m.el);
    const shot = $('[data-shot]', m.el);

    async function start() {
      stop();
      shot.disabled = true;
      msg.hidden = false;
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('unsupported');
        media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
        if (closed) return stop();
        video.srcObject = media;
        await video.play();
        msg.hidden = true;
        shot.disabled = false;
      } catch (err) {
        msg.textContent = err.name === 'NotAllowedError'
          ? t('Bạn chưa cho phép dùng camera. Hãy cấp quyền trong trình duyệt hoặc chọn ảnh.')
          : t('Không mở được camera (cần HTTPS hoặc localhost). Hãy dùng nút chọn ảnh bên dưới.');
      }
    }
    shot.onclick = () => {
      result = toCanvas(video, video.videoWidth, video.videoHeight, 2200);
      m.close();
    };
    $('[data-switch]', m.el).onclick = () => { facing = facing === 'environment' ? 'user' : 'environment'; start(); };
    $('[data-native]', m.el).onclick = async () => {
      const file = await pickFile({ capture: true });
      if (!file) return;
      try { result = await fileToCanvas(file); m.close(); } catch (err) { toast(err.message, 'error'); }
    };
    start();
  });
}

/* ---------- Cắt và xoay ảnh ---------- */
function rotate(canvas) {
  const out = document.createElement('canvas');
  out.width = canvas.height;
  out.height = canvas.width;
  const ctx = out.getContext('2d');
  ctx.translate(out.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(canvas, 0, 0);
  return out;
}

export function cropDialog(input) {
  return new Promise((resolve) => {
    let canvas = input;
    let box = null;
    let result = null;
    const m = modal({
      title: t('Cắt và xoay ảnh'), wide: true,
      html: `<p class="muted">${t('Kéo trên ảnh để chọn vùng cần lấy.')}</p>
        <div class="crop"><div class="crop-stage"><img alt="" draggable="false"><div class="crop-box" hidden></div></div></div>
        <div class="row center wrap"><button class="btn ghost" data-rotate>${icon('rotate')} ${t('Xoay')}</button><button class="btn" data-ok>${icon('check')} ${t('Xong')}</button></div>`,
      onClose: () => resolve(result)
    });
    const img = $('img', m.el);
    const stage = $('.crop-stage', m.el);
    const overlay = $('.crop-box', m.el);
    const draw = () => { img.src = canvas.toDataURL('image/jpeg', 0.9); box = null; overlay.hidden = true; };
    const point = (e) => {
      const r = img.getBoundingClientRect();
      return { x: Math.min(Math.max(e.clientX - r.left, 0), r.width), y: Math.min(Math.max(e.clientY - r.top, 0), r.height), r };
    };
    let start = null;
    stage.onpointerdown = (e) => { e.preventDefault(); start = point(e); stage.setPointerCapture(e.pointerId); };
    stage.onpointermove = (e) => {
      if (!start) return;
      const p = point(e);
      box = { x: Math.min(p.x, start.x) / p.r.width, y: Math.min(p.y, start.y) / p.r.height, w: Math.abs(p.x - start.x) / p.r.width, h: Math.abs(p.y - start.y) / p.r.height };
      Object.assign(overlay.style, { left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.w * 100}%`, height: `${box.h * 100}%` });
      overlay.hidden = false;
    };
    stage.onpointerup = stage.onpointercancel = () => { start = null; };
    $('[data-rotate]', m.el).onclick = () => { canvas = rotate(canvas); draw(); };
    $('[data-ok]', m.el).onclick = () => {
      result = canvas;
      if (box && box.w > 0.03 && box.h > 0.03) {
        const out = document.createElement('canvas');
        out.width = Math.round(box.w * canvas.width);
        out.height = Math.round(box.h * canvas.height);
        out.getContext('2d').drawImage(canvas, box.x * canvas.width, box.y * canvas.height, out.width, out.height, 0, 0, out.width, out.height);
        result = out;
      }
      m.close();
    };
    draw();
  });
}

/* ---------- OCR ngay trên máy (Tesseract.js: tiếng Việt + tiếng Anh) ---------- */
let tesseractScript;
function loadTesseract() {
  tesseractScript ??= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload = () => resolve(window.Tesseract);
    s.onerror = () => { tesseractScript = null; s.remove(); reject(new Error(t('Không tải được bộ nhận dạng chữ. Hãy kiểm tra mạng hoặc dùng OCR bằng AI.'))); };
    document.head.append(s);
  });
  return tesseractScript;
}

/** Chuyển ảnh sang xám, tăng tương phản và phóng to ảnh nhỏ để nhận dạng tốt hơn. */
function preprocess(canvas) {
  const scale = Math.min(2, Math.max(1, 1600 / canvas.width));
  const out = document.createElement('canvas');
  out.width = Math.round(canvas.width * scale);
  out.height = Math.round(canvas.height * scale);
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  const image = ctx.getImageData(0, 0, out.width, out.height);
  const px = image.data;
  for (let i = 0; i < px.length; i += 4) {
    const gray = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    const v = Math.max(0, Math.min(255, (gray - 128) * 1.35 + 135));
    px[i] = px[i + 1] = px[i + 2] = v;
  }
  ctx.putImageData(image, 0, 0);
  return out;
}

export async function ocrLocal(canvas, onProgress) {
  const Tesseract = await loadTesseract();
  const worker = await Tesseract.createWorker(['vie', 'eng'], 1, {
    logger: (m) => onProgress?.(m.status === 'recognizing text' ? `${t('Đang nhận dạng')} ${Math.round(m.progress * 100)}%` : t('Đang tải dữ liệu tiếng Việt và tiếng Anh…'))
  });
  try {
    const { data } = await worker.recognize(preprocess(canvas));
    return data.text.trim();
  } finally { await worker.terminate(); }
}
