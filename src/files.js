// Kho tệp cho bài tập, tin nhắn và thư viện.
// Trên Render: Supabase Storage (ngăn riêng tư). Chạy trên máy: thư mục DATA_DIR/tep.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { config } from './config.js';
import { HttpError } from './http.js';
import { hasSupabaseAuth } from './supabase.js';

export const BUCKET = 'thaiphu-tep';
export const MAX_FILE_BYTES = 10 * 1024 * 1024;

const zip = (b) => b.length > 30 && b.readUInt32LE(0) === 0x04034b50;
const TYPES = {
  pdf: ['application/pdf', (b) => b.subarray(0, 5).toString() === '%PDF-'],
  png: ['image/png', (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))],
  jpg: ['image/jpeg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  webp: ['image/webp', (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP'],
  // Tên các mục trong tệp zip không bị nén, nên tìm thấy được ngay trong dữ liệu.
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', (b) => zip(b) && b.includes('word/document.xml')],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation', (b) => zip(b) && b.includes('ppt/presentation.xml')]
};
export const ALL_TYPES = Object.keys(TYPES);

/* ---------- Bỏ thông tin ẩn trong ảnh (vị trí GPS, máy chụp…) ---------- */
function orientationOf(exif) {
  try {
    if (exif.toString('latin1', 0, 6) !== 'Exif\0\0') return 1;
    const tiff = exif.subarray(6);
    const le = tiff.toString('latin1', 0, 2) === 'II';
    const u16 = (o) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
    const ifd = le ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
    for (let i = 0, n = u16(ifd); i < n; i++) if (u16(ifd + 2 + i * 12) === 0x0112) return u16(ifd + 10 + i * 12);
  } catch { /* EXIF hỏng: coi như không xoay */ }
  return 1;
}
const rotationOnly = (value) => Buffer.from([0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0, 0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0]);

function endOfImage(b, i) {
  while (i + 1 < b.length) {
    const marker = b[i + 1];
    if (b[i] !== 0xff || marker === 0xff) i++;
    else if (marker === 0xd9) return i + 2;
    else if (marker === 0 || (marker >= 0xd0 && marker <= 0xd7)) i += 2;
    else if (i + 4 > b.length) break;
    else i += 2 + b.readUInt16BE(i + 2); // bảng hoặc lượt quét tiếp theo
  }
  return b.length;
}

function cleanJpeg(b) {
  const out = [b.subarray(0, 2)];
  let turn = 1;
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xda) break; // từ đây là dữ liệu điểm ảnh
    const end = i + 2 + b.readUInt16BE(i + 2);
    if (end < i + 4 || end > b.length) break; // tệp lạ: giữ nguyên phần còn lại
    if (marker === 0xe1) turn = Math.max(turn, orientationOf(b.subarray(i + 4, end)));
    // Giữ bảng màu (APP2, APP14) và phần đầu JFIF; bỏ mọi ghi chú khác.
    if (!((marker >= 0xe1 && marker <= 0xef && marker !== 0xe2 && marker !== 0xee) || marker === 0xfe)) out.push(b.subarray(i, end));
    i = end;
  }
  if (turn > 1 && turn <= 8) out.splice(1, 0, rotationOnly(turn));
  // Bỏ cả dữ liệu thừa nối sau ảnh (một số máy gắn thêm ảnh phụ kèm vị trí).
  out.push(b.subarray(i, endOfImage(b, i)));
  return Buffer.concat(out);
}

function cleanPng(b) {
  const out = [b.subarray(0, 8)];
  for (let i = 8; i + 12 <= b.length;) {
    const end = i + 12 + b.readUInt32BE(i);
    if (end > b.length) { out.push(b.subarray(i)); break; }
    const type = b.toString('latin1', i + 4, i + 8);
    if (!['eXIf', 'tEXt', 'zTXt', 'iTXt', 'tIME'].includes(type)) out.push(b.subarray(i, end));
    if (type === 'IEND') break;
    i = end;
  }
  return Buffer.concat(out);
}

function cleanWebp(b) {
  const out = [Buffer.from(b.subarray(0, 12))];
  for (let i = 12; i + 8 <= b.length;) {
    const size = b.readUInt32LE(i + 4);
    const end = i + 8 + size + (size % 2);
    if (i + 8 + size > b.length) { out.push(b.subarray(i)); break; }
    const type = b.toString('latin1', i, i + 4);
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = Buffer.from(b.subarray(i, end));
      if (type === 'VP8X') chunk[8] &= ~0x0c;
      out.push(chunk);
    }
    i = end;
  }
  const whole = Buffer.concat(out);
  whole.writeUInt32LE(whole.length - 8, 4);
  return whole;
}
const CLEAN = { jpg: cleanJpeg, png: cleanPng, webp: cleanWebp };

/** Kiểm tra tên và nội dung tệp. Loại tệp do nội dung quyết định, không tin trình duyệt. */
export function checkFile(name, base64, allowed = ALL_TYPES) {
  const clean = String(name || '').normalize('NFC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, ' ').replace(/\s+/g, ' ').trim();
  let ext = path.extname(clean).slice(1).toLowerCase();
  if (ext === 'jpeg') ext = 'jpg';
  const list = allowed.map((t) => (t === 'jpg' ? 'JPG' : t.toUpperCase())).join(', ');
  if (!allowed.includes(ext)) throw new HttpError(400, `Chỉ nhận tệp ${list}.`);
  if (typeof base64 !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw new HttpError(400, 'Dữ liệu tệp không hợp lệ.');
  const buffer = Buffer.from(base64, 'base64');
  if (!buffer.length) throw new HttpError(400, 'Tệp rỗng.');
  if (buffer.length > MAX_FILE_BYTES) throw new HttpError(413, 'Tệp quá lớn (tối đa 10 MB).');
  const [mime, matches] = TYPES[ext];
  if (!matches(buffer)) throw new HttpError(400, `Nội dung tệp không đúng loại .${ext}.`);
  const stem = clean.slice(0, clean.length - path.extname(clean).length).slice(0, 120).trim() || 'tep';
  return { name: `${stem}.${ext}`, ext, mime, buffer: CLEAN[ext] ? CLEAN[ext](buffer) : buffer };
}

/* ---------- Supabase Storage ---------- */
function storage(pathname, { method = 'GET', headers = {}, body } = {}) {
  const key = config.supabaseServiceKey;
  // Khóa kiểu mới (sb_secret_...) chỉ gửi ở "apikey"; khóa cũ cần thêm Authorization.
  const auth = key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  return fetch(`${config.supabaseUrl.replace(/\/+$/, '')}/storage/v1/${pathname}`, { method, headers: { ...auth, ...headers }, body });
}

const failed = async (res, what) => new Error(`Supabase storage ${what} ${res.status}: ${(await res.text().catch(() => '')).slice(0, 300)}`);

const localPath = (key) => {
  const root = path.join(config.dataDir, 'tep');
  const file = path.join(root, path.normalize(key));
  if (!file.startsWith(root + path.sep)) throw new HttpError(404, 'Không tìm thấy tệp.');
  return file;
};

export const newKey = (kind, ext) => `${kind}/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ext}`;

export async function putObject(key, buffer, mime) {
  if (!hasSupabaseAuth()) {
    await fs.promises.mkdir(path.dirname(localPath(key)), { recursive: true });
    return fs.promises.writeFile(localPath(key), buffer);
  }
  const send = () => storage(`object/${BUCKET}/${key}`, { method: 'POST', headers: { 'Content-Type': mime }, body: buffer });
  let res = await send();
  if (!res.ok) {
    const error = await failed(res, 'upload');
    if (!/bucket not found/i.test(error.message)) throw error;
    // Chưa có ngăn chứa: tạo ngăn riêng tư rồi gửi lại.
    const made = await storage('bucket', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false, file_size_limit: MAX_FILE_BYTES })
    });
    if (!made.ok) throw await failed(made, 'bucket');
    res = await send();
    if (!res.ok) throw await failed(res, 'upload');
  }
}

export async function removeObjects(keys) {
  if (!keys.length) return;
  if (!hasSupabaseAuth()) {
    for (const key of keys) await fs.promises.rm(localPath(key), { force: true });
    return;
  }
  const res = await storage(`object/${BUCKET}`, { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: keys }) });
  if (!res.ok) console.error((await failed(res, 'delete')).message);
}

/** Gửi tệp về trình duyệt. Người gọi phải tự kiểm tra quyền trước. */
export async function sendFile(req, res, file, { download = false } = {}) {
  let source;
  if (hasSupabaseAuth()) {
    const remote = await storage(`object/${BUCKET}/${file.path}`);
    if (!remote.ok) {
      if (remote.status === 404 || remote.status === 400) throw new HttpError(404, 'Tệp không còn trên kho lưu trữ.');
      throw await failed(remote, 'download');
    }
    source = Readable.fromWeb(remote.body);
  } else {
    if (!fs.existsSync(localPath(file.path))) throw new HttpError(404, 'Tệp không còn trên kho lưu trữ.');
    source = fs.createReadStream(localPath(file.path));
  }
  const inline = !download && (file.mime === 'application/pdf' || file.mime.startsWith('image/'));
  const ascii = file.name.replace(/[^\x20-\x7e]+/g, '_').replace(/["\\]/g, '_');
  res.statusCode = 200;
  res.setHeader('Content-Type', file.mime);
  res.setHeader('Content-Length', Number(file.size));
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`);
  res.setHeader('Cache-Control', 'private, no-store');
  // Tệp người dùng tải lên không được chạy mã trong tên miền của web.
  res.setHeader('Content-Security-Policy', file.mime === 'application/pdf' ? "frame-ancestors 'none'" : "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'");
  if (req.method === 'HEAD') { source.destroy(); return res.end(); }
  await pipeline(source, res).catch(() => {}); // người dùng đóng trang giữa chừng
}
