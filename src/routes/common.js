import { get, run } from '../db.js';
import { HttpError } from '../http.js';
import { SUBJECTS, LEVELS } from '../ai.js';

export const DEFAULT_SETTINGS = {
  theme: 'navy', language: 'vi', saveHistory: true, pdfExport: true,
  notifyStudy: false, notifyFeature: true, notifyPromo: false, reminderTime: '20:00', seenAnnouncement: 0
};

export function settingsOf(user) {
  try { return { ...DEFAULT_SETTINGS, ...JSON.parse(user.settings || '{}') }; } catch { return { ...DEFAULT_SETTINGS }; }
}

export const publicUser = (u) => ({
  id: u.id, email: u.email, name: u.name, role: u.role, level: u.level, avatar: u.avatar,
  totpEnabled: Boolean(u.totp_enabled), createdAt: u.created_at, settings: settingsOf(u)
});

export function str(value, { max = 20000, min = 0, name = 'Nội dung' } = {}) {
  const s = typeof value === 'string' ? value.trim() : '';
  if (s.length < min) throw new HttpError(400, `${name} không được để trống.`);
  if (s.length > max) throw new HttpError(400, `${name} quá dài (tối đa ${max} ký tự).`);
  return s;
}

export const pick = (value, dict, fallback) => (Object.hasOwn(dict, value) ? value : fallback);
export const pickSubject = (v) => pick(v, SUBJECTS, 'auto');
export const pickLevel = (v, fallback) => pick(v, LEVELS, fallback);

const MAGIC = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])),
  'image/webp': (b) => b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP'
};

/** Kiểm tra ảnh dạng data URL; trả về {mime, base64, buffer} hoặc null. */
export function parseImage(dataUrl, maxBytes = 4 * 1024 * 1024) {
  if (!dataUrl) return null;
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(dataUrl));
  if (!m) throw new HttpError(400, 'Ảnh không hợp lệ. Chỉ nhận JPG, PNG hoặc WEBP.');
  const buffer = Buffer.from(m[2], 'base64');
  if (buffer.length > maxBytes) throw new HttpError(413, 'Ảnh quá lớn.');
  if (!MAGIC[m[1]](buffer)) throw new HttpError(400, 'Tệp không phải là ảnh hợp lệ.');
  return { mime: m[1], base64: m[2], buffer };
}

export const saveImage = (userId, image) =>
  Number(run('INSERT INTO images(user_id,mime,data,created_at) VALUES(?,?,?,?)', userId, image.mime, image.buffer, Date.now()).lastInsertRowid);

export function loadImage(userId, id) {
  if (!id) return null;
  const row = get('SELECT mime, data FROM images WHERE id=? AND user_id=?', id, userId);
  return row ? { mime: row.mime, base64: Buffer.from(row.data).toString('base64') } : null;
}
