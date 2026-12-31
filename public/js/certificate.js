// Vẽ giấy khen theo đúng mẫu: phôi trắng + họ tên, tên khóa học, mã chứng nhận, ngày cấp, mã QR tra cứu.
import { qrMatrix } from './qr.js';
import { $, esc, icon, modal, toast } from './ui.js';
import { t } from './i18n.js';

const W = 1536;
const H = 1024;
const SANS = '"Be Vietnam Pro", "Segoe UI", Roboto, Arial, sans-serif';
const CDN = 'https://cdn.jsdelivr.net/fontsource/fonts/dancing-script:vf@5.3.0/';
const SUBSETS = [
  ['vietnamese', 'U+0102-0103, U+0110-0111, U+0128-0129, U+0168-0169, U+01A0-01A1, U+01AF-01B0, U+0300-0301, U+0303-0304, U+0308-0309, U+0323, U+0329, U+1EA0-1EF9, U+20AB'],
  ['latin-ext', 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2C60-2C7F, U+A720-A7FF'],
  ['latin', 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+2000-206F, U+20AC, U+2122']
];

let scriptFont;
/** Chữ viết tay cho họ tên: Dancing Script (SIL OFL); không tải được thì dùng phông dự phòng đi kèm web. */
function loadScript() {
  scriptFont ||= (async () => {
    try {
      const faces = SUBSETS.map(([subset, unicodeRange]) => new FontFace('TP Script', `url(${CDN}${subset}-wght-normal.woff2)`, { weight: '400 700', unicodeRange }));
      const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 6000));
      await Promise.race([Promise.all(faces.map((f) => f.load())), timeout]);
      faces.forEach((f) => document.fonts.add(f));
      return { family: '"TP Script"', weight: 700 };
    } catch {
      try {
        const backup = new FontFace('TP Script Backup', 'url(/assets/chu-viet-tay.otf)');
        await backup.load();
        document.fonts.add(backup);
        return { family: '"TP Script Backup"', weight: 400 };
      } catch { return { family: 'cursive', weight: 700 }; }
    }
  })();
  return scriptFont;
}

const images = new Map();
function loadImage(src) {
  if (!images.has(src)) {
    const img = new Image();
    img.src = src;
    images.set(src, img.decode().then(() => img, (err) => { images.delete(src); throw err; }));
  }
  return images.get(src);
}

export const vnDay = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10).split('-').reverse().join('/');
export const verifyUrl = (token) => `${location.origin}/#/chung-nhan?k=${token}`;

function wrap(c, text, max) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const last = lines[lines.length - 1];
    const next = last ? `${last} ${word}` : word;
    if (!last || c.measureText(next).width <= max) lines[lines.length - 1] = next;
    else lines.push(word);
  }
  return lines;
}

/** data: {name, courseTitle, code, issuedAt, token}; không có token thì là bản xem trước. */
export async function drawCertificate(data, scale = 1) {
  const [template, book, script] = await Promise.all([loadImage('/assets/giay-khen-phoi.jpg'), loadImage('/assets/giay-khen-icon.png'), loadScript()]);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(W * scale);
  canvas.height = Math.round(H * scale);
  const c = canvas.getContext('2d');
  c.scale(scale, scale);
  c.imageSmoothingQuality = 'high';
  c.drawImage(template, 0, 0, W, H);

  // Họ tên
  const name = String(data.name || '').normalize('NFC');
  let size = 108;
  c.font = `${script.weight} ${size}px ${script.family}`;
  const box = c.measureText(name);
  // Co chữ lại nếu tên quá dài, hoặc dấu chồng quá cao sẽ chạm dòng chữ phía trên.
  size = Math.floor(size * Math.min(1, 740 / box.width, 86 / box.actualBoundingBoxAscent));
  c.font = `${script.weight} ${size}px ${script.family}`;
  const ink = c.createLinearGradient(0, 360, 0, 460);
  ink.addColorStop(0, '#0a2c9c');
  ink.addColorStop(1, '#03126a');
  c.fillStyle = ink;
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.fillText(name, 828, 438);

  // Tên khóa học trong khung, có biểu tượng quyển sách bên trái
  const title = String(data.courseTitle || '').normalize('NFC');
  const MAX = 750;
  let fontSize = 30;
  let lines = [title];
  const setFont = () => { c.font = `700 ${fontSize}px ${SANS}`; };
  setFont();
  while (c.measureText(title).width > MAX && fontSize > 25) { fontSize--; setFont(); }
  if (c.measureText(title).width > MAX) {
    fontSize = 24;
    setFont();
    lines = wrap(c, title, MAX);
    while (lines.length > 2 && fontSize > 16) { fontSize--; setFont(); lines = wrap(c, title, MAX); }
  }
  const textWidth = Math.min(MAX, Math.max(...lines.map((line) => c.measureText(line).width)));
  const left = 830 - (64 + 34 + textWidth) / 2;
  c.drawImage(book, left, 551, 64, 45);
  c.fillStyle = '#071255';
  c.textBaseline = 'middle';
  const lineHeight = Math.round(fontSize * 1.12);
  lines.slice(0, 2).forEach((line, i) => {
    c.fillText(line, left + 98 + textWidth / 2, 575 + (i - (Math.min(lines.length, 2) - 1) / 2) * lineHeight, MAX);
  });

  // Mã chứng nhận và ngày cấp
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.fillStyle = '#02054a';
  c.font = `700 19px ${SANS}`;
  c.fillText(data.code || '', 92, 739, 214);
  c.fillText(data.issuedAt ? vnDay(data.issuedAt) : '', 92, 796, 214);

  // Mã QR (vẽ theo đúng điểm ảnh để quét được)
  c.setTransform(1, 0, 0, 1, 0, 0);
  if (data.token) {
    const matrix = qrMatrix(verifyUrl(data.token));
    const cell = Math.max(1, Math.floor((118 * scale) / matrix.length));
    const side = cell * matrix.length;
    const x = Math.round(204 * scale - side / 2);
    const y = Math.round(888 * scale - side / 2);
    c.fillStyle = '#fff';
    c.fillRect(x - 2 * cell, y - 2 * cell, side + 4 * cell, side + 4 * cell);
    c.fillStyle = '#08080a';
    matrix.forEach((row, r) => row.forEach((dark, k) => dark && c.fillRect(x + k * cell, y + r * cell, cell, cell)));
  } else {
    c.scale(scale, scale);
    c.strokeStyle = '#7f9cd6';
    c.setLineDash([7, 5]);
    c.lineWidth = 2;
    c.strokeRect(150, 834, 108, 108);
    c.fillStyle = '#4a66a8';
    c.textAlign = 'center';
    c.font = `600 17px ${SANS}`;
    c.fillText('Mã QR', 204, 885);
    c.fillText('tạo khi gửi', 204, 908);
  }
  return canvas;
}

/** Đặt giấy khen (co theo khung) vào một phần tử. */
export async function showCertificate(element, data, scale = 1) {
  try {
    const canvas = await drawCertificate(data, scale);
    canvas.className = 'cert-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `Giấy khen của ${data.name} – ${data.courseTitle}`);
    element.replaceChildren(canvas);
  } catch {
    element.textContent = t('Không tải được mẫu giấy khen. Hãy kiểm tra mạng rồi thử lại.');
  }
}

export async function downloadCertificate(data) {
  try {
    const canvas = await drawCertificate(data, 1.5);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.93));
    const url = URL.createObjectURL(blob);
    const link = Object.assign(document.createElement('a'), { href: url, download: `giay-khen-${data.code}.jpg` });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  } catch { toast(t('Không tải được giấy khen. Hãy thử lại.'), 'error'); }
}

/** In hoặc lưu PDF: một trang A4 ngang chỉ có giấy khen. */
export async function printCertificate(data) {
  try {
    const canvas = await drawCertificate(data, 2);
    document.getElementById('print-root')?.remove();
    const root = Object.assign(document.createElement('div'), { id: 'print-root', className: 'cert-print' });
    const img = new Image();
    img.src = canvas.toDataURL('image/jpeg', 0.95);
    const style = Object.assign(document.createElement('style'), { textContent: '@page { size: A4 landscape; margin: 0; }' });
    root.append(style, img);
    document.body.append(root);
    await img.decode();
    window.addEventListener('afterprint', () => root.remove(), { once: true });
    window.print();
  } catch { toast(t('Không in được giấy khen. Hãy thử tải ảnh.'), 'error'); }
}

/** Hộp thoại xem giấy khen kèm nút tải và in. */
export function openCertificate(data) {
  const m = modal({
    title: t('Giấy khen'), wide: true,
    html: `<div class="cert-box">${esc(t('Đang tạo giấy khen…'))}</div>
      ${data.revoked ? `<p class="form-error">${t('Giấy khen này đã bị thu hồi.')}</p>` : `<div class="row wrap center">
        <button type="button" class="btn" data-download>${icon('download')} ${t('Tải ảnh')}</button>
        <button type="button" class="btn ghost" data-print>${icon('book')} ${t('In / lưu PDF')}</button>
      </div>`}`
  });
  showCertificate($('.cert-box', m.el), data);
  if (!data.revoked) {
    $('[data-download]', m.el).onclick = () => downloadCertificate(data);
    $('[data-print]', m.el).onclick = () => printCertificate(data);
  }
  return m;
}
