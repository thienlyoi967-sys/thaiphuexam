// Thông báo trong web. Tách riêng để Lớp học dùng được mà không phụ thuộc vòng.
import { run } from './db.js';
import { hasSupabaseAuth, sbRequest } from './supabase.js';

/** Thêm nhiều dòng một lần. */
export async function insertMany(table, rows) {
  if (!rows.length) return;
  if (hasSupabaseAuth()) return void (await sbRequest(table, { method: 'POST', body: rows, prefer: 'return=minimal' }));
  for (const row of rows) {
    const keys = Object.keys(row);
    run(`INSERT OR IGNORE INTO ${table}(${keys}) VALUES(${keys.map(() => '?')})`, ...keys.map((k) => row[k]));
  }
}

const short = (value, max) => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);

/** Gửi thông báo. Lỗi gửi thông báo không được làm hỏng việc chính. */
export async function notify(userIds, { kind, title, body = '', link = '' }) {
  try {
    const now = Date.now();
    await insertMany('tb_notifications', [...new Set(userIds.map(String))].map((id) => ({
      user_id: id, kind, title: short(title, 160), body: short(body, 200), link, created_at: now
    })));
  } catch (err) { console.error('[thong-bao]', err.message); }
}
