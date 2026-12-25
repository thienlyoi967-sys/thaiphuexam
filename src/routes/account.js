import { get, run, all, getConfig } from '../db.js';
import { route, rateLimit, HttpError } from '../http.js';
import {
  hashPassword, verifyPassword, checkPasswordRules, createSession, destroySession,
  newTotpSecret, verifyTotp
} from '../auth.js';
import { aiSettings, usedToday } from '../ai.js';
import { config } from '../config.js';
import { hasSupabaseAuth, sbRequest } from '../supabase.js';
import { publicUser, settingsOf, str, pickLevel, parseImage } from './common.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const enc = (v) => encodeURIComponent(String(v));
const registrationOpen = () => getConfig('registration_open', '1') === '1';

route('GET', '/api/health', {}, () => ({ ok: true, aiReady: aiSettings().ready }));

route('GET', '/api/me', {}, ({ user }) => {
  const ai = aiSettings();
  const base = { aiReady: ai.ready, registrationOpen: registrationOpen(), adultsOnly: config.adultsOnly };
  if (!user) return { ...base, user: null, announcements: [] };
  const s = settingsOf(user);
  const types = ['system', ...(s.notifyFeature ? ['feature'] : []), ...(s.notifyPromo ? ['promo'] : [])];
  const announcements = all(
    `SELECT id,type,title,body,created_at FROM announcements WHERE type IN (${types.map(() => '?').join(',')}) ORDER BY id DESC LIMIT 20`,
    ...types);
  return {
    ...base, user: publicUser(user), announcements,
    usage: { used: usedToday(user.id), limit: user.role === 'admin' ? null : ai.dailyLimit }
  };
});

route('POST', '/api/auth/register', {}, async ({ req, res, body, ip }) => {
  if (!registrationOpen()) throw new HttpError(403, 'Hệ thống đang tạm ngưng đăng ký tài khoản mới.');
  rateLimit(`register:${ip}`, 40, 3600_000);
  const name = str(body.name, { min: 2, max: 60, name: 'Họ tên' });
  const email = str(body.email, { max: 120, name: 'Email' }).toLowerCase();
  if (!EMAIL.test(email)) throw new HttpError(400, 'Email không hợp lệ.');
  checkPasswordRules(body.password);
  if (body.consent !== true && body.consent !== 'on') {
    throw new HttpError(400, config.adultsOnly
      ? 'Bạn cần xác nhận đủ 18 tuổi để đăng ký.'
      : 'Bạn cần đồng ý với mục An toàn & quyền riêng tư để đăng ký.');
  }

  if (hasSupabaseAuth()) {
    const exists = await sbRequest('users', { query: `email=eq.${enc(email)}&select=id&limit=1` });
    if (email === config.adminEmail || exists?.length) {
      throw new HttpError(409, 'Email này đã được sử dụng.');
    }
    const hash = await hashPassword(body.password);
    let created;
    try {
      const now = Date.now();
      const rows = await sbRequest('users', {
        method: 'POST',
        body: {
          email,
          name,
          pass_hash: hash,
          level: pickLevel(body.level, 'thpt'),
          created_at: now,
          consent_at: now
        },
        prefer: 'return=representation'
      });
      created = rows?.[0];
    } catch {
      throw new HttpError(409, 'Email này đã được sử dụng.');
    }
    if (!created) throw new HttpError(500, 'Không thể tạo tài khoản.');
    await createSession(req, res, created.id);
    return { user: publicUser(created) };
  }

  if (email === config.adminEmail || get('SELECT 1 FROM users WHERE email=?', email)) {
    throw new HttpError(409, 'Email này đã được sử dụng.');
  }
  const hash = await hashPassword(body.password);
  let id;
  try {
    id = Number(run('INSERT INTO users(email,name,pass_hash,level,created_at,consent_at) VALUES(?,?,?,?,?,?)',
      email, name, hash, pickLevel(body.level, 'thpt'), Date.now(), Date.now()).lastInsertRowid);
  } catch { throw new HttpError(409, 'Email này đã được sử dụng.'); }
  await createSession(req, res, id);
  return { user: publicUser(get('SELECT * FROM users WHERE id=?', id)) };
});

route('POST', '/api/auth/login', {}, async ({ req, res, body, ip }) => {
  const email = str(body.email, { max: 120, name: 'Email' }).toLowerCase();
  rateLimit(`login-ip:${ip}`, 100, 600_000);
  rateLimit(`login:${ip}:${email}`, 10, 600_000);

  const user = hasSupabaseAuth()
    ? (await sbRequest('users', { query: `email=eq.${enc(email)}&select=*&limit=1` }))?.[0]
    : get('SELECT * FROM users WHERE email=?', email);

  const ok = user ? await verifyPassword(body.password || '', user.pass_hash) : (await hashPassword('x'), false);
  if (!ok) throw new HttpError(401, 'Email hoặc mật khẩu không đúng.');
  if (user.status !== 'active') throw new HttpError(403, 'Tài khoản đã bị khóa. Hãy liên hệ quản trị viên.');
  if (user.totp_enabled) {
    if (!body.code) return { needCode: true };
    const step = verifyTotp(user.totp_secret, body.code, user.totp_last_step);
    if (!step) throw new HttpError(401, 'Mã xác thực không đúng hoặc đã dùng.');
    if (hasSupabaseAuth()) {
