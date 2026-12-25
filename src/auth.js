import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { get, run } from './db.js';
import { config } from './config.js';
import { isHttps, parseCookies, HttpError } from './http.js';
import { hasSupabaseAuth, sbRequest } from './supabase.js';

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_MS = 30 * 24 * 3600 * 1000;
const COOKIE = 'tp_session';
const enc = (v) => encodeURIComponent(String(v));

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64, SCRYPT);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

export async function verifyPassword(password, stored) {
  const [salt, hex] = String(stored).split(':');
  if (!salt || !hex) return false;
  const key = await scrypt(String(password), Buffer.from(salt, 'hex'), 64, SCRYPT);
  return crypto.timingSafeEqual(key, Buffer.from(hex, 'hex'));
}

export function checkPasswordRules(password) {
  if (typeof password !== 'string' || password.length < 8 || password.length > 128 || !/\p{L}/u.test(password) || !/\d/.test(password)) {
    throw new HttpError(400, 'Mật khẩu cần ít nhất 8 ký tự, gồm cả chữ và số.');
  }
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function setCookie(req, res, value, maxAgeSec) {
  res.setHeader('Set-Cookie', `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${isHttps(req) ? '; Secure' : ''}`);
}

export async function createSession(req, res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  const hash = sha256(token);

  if (hasSupabaseAuth()) {
    await sbRequest('sessions', { method: 'DELETE', query: `expires_at=lt.${now}` });
    await sbRequest('sessions', {
      method: 'POST',
      body: { token_hash: hash, user_id: userId, created_at: now, expires_at: now + SESSION_MS },
      prefer: 'return=minimal'
    });
    await sbRequest('users', {
      method: 'PATCH',
      query: `id=eq.${enc(userId)}`,
      body: { last_login_at: now },
      prefer: 'return=minimal'
    });
  } else {
    run('DELETE FROM sessions WHERE expires_at < ?', now);
    run('INSERT INTO sessions(token_hash,user_id,created_at,expires_at) VALUES(?,?,?,?)', hash, userId, now, now + SESSION_MS);
    run('UPDATE users SET last_login_at=? WHERE id=?', now, userId);
  }
  setCookie(req, res, token, SESSION_MS / 1000);
}

export async function currentSession(req) {
  const token = parseCookies(req)[COOKIE];
  if (!token) return null;
  const hash = sha256(token);
  const now = Date.now();

  if (hasSupabaseAuth()) {
    const rows = await sbRequest('sessions', {
      query: `token_hash=eq.${enc(hash)}&expires_at=gt.${now}&select=user_id`
    });
    const sid = rows?.[0]?.user_id;
    if (!sid) return null;
    const users = await sbRequest('users', {
      query: `id=eq.${enc(sid)}&status=eq.active&select=*&limit=1`
    });
    const user = users?.[0];
    return user ? { user, hash } : null;
  }

  const user = get(`SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id
                    WHERE s.token_hash=? AND s.expires_at>? AND u.status='active'`, hash, now);
  return user ? { user, hash } : null;
}

export async function destroySession(req, res) {
  const token = parseCookies(req)[COOKIE];
  if (token) {
    const hash = sha256(token);
    if (hasSupabaseAuth()) {
      await sbRequest('sessions', { method: 'DELETE', query: `token_hash=eq.${enc(hash)}` });
    } else {
      run('DELETE FROM sessions WHERE token_hash=?', hash);
    }
  }
  setCookie(req, res, '', 0);
}

/* ---------- Xác thực 2 lớp (TOTP, RFC 6238) ---------- */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function newTotpSecret() {
  return [...crypto.randomBytes(32)].map((b) => B32[b & 31]).join('');
}

function base32Decode(text) {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of text) {
    value = (value << 5) | B32.indexOf(ch);
    bits += 5;
    if (bits >= 8) { bits -= 8; out.push((value >>> bits) & 255); }
  }
  return Buffer.from(out);
}

export function totpCode(secret, step) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const off = h[h.length - 1] & 15;
  return String((h.readUInt32BE(off) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

/** Trả về bước thời gian khớp, hoặc 0. Mỗi mã chỉ dùng được một lần. */
export function verifyTotp(secret, code, lastStep = 0) {
  const now = Math.floor(Date.now() / 30000);
  for (const step of [now - 1, now, now + 1]) {
    if (step > lastStep && totpCode(secret, step) === String(code).trim()) return step;
  }
  return 0;
}

/* ---------- Tài khoản quản trị từ biến môi trường ---------- */
export async function ensureAdmin() {
  const { adminEmail: email, adminPassword: password } = config;
  if (!email || !password) return;
  if (password.length < 8) return console.warn('[!] ADMIN_PASSWORD phải có ít nhất 8 ký tự — chưa tạo tài khoản quản trị.');

  if (hasSupabaseAuth()) {
    const rows = await sbRequest('users', { query: `email=eq.${enc(email)}&select=id,role&limit=1` });
    const existing = rows?.[0];
    if (existing?.role === 'admin') return;
    const hash = await hashPassword(password);
    if (existing) {
      await sbRequest('users', {
        method: 'PATCH',
        query: `id=eq.${enc(existing.id)}`,
        body: { role: 'admin', status: 'active', pass_hash: hash, totp_enabled: 0, totp_secret: null },
        prefer: 'return=minimal'
      });
      await sbRequest('sessions', { method: 'DELETE', query: `user_id=eq.${enc(existing.id)}` });
    } else {
      await sbRequest('users', {
        method: 'POST',
        body: { email, name: 'Quản trị viên', pass_hash: hash, role: 'admin', created_at: Date.now() },
        prefer: 'return=minimal'
      });
    }
    console.log(`[✓] Đã đồng bộ tài khoản quản trị trên Supabase: ${email}`);
    return;
  }

  const existing = get('SELECT id, role FROM users WHERE email=?', email);
  if (existing?.role === 'admin') return;
  const hash = await hashPassword(password);
  if (existing) {
    run("UPDATE users SET role='admin', status='active', pass_hash=?, totp_enabled=0, totp_secret=NULL WHERE id=?", hash, existing.id);
    run('DELETE FROM sessions WHERE user_id=?', existing.id);
  } else {
    run("INSERT INTO users(email,name,pass_hash,role,created_at) VALUES(?,?,?,'admin',?)", email, 'Quản trị viên', hash, Date.now());
  }
  console.log(`[✓] Đã tạo tài khoản quản trị: ${email}`);
}
