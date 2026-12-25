import { get, run, all } from '../db.js';
import { route, rateLimit, HttpError } from '../http.js';
import {
  hashPassword, verifyPassword, checkPasswordRules, createSession, destroySession,
  newTotpSecret, verifyTotp
} from '../auth.js';
import { aiSettings, usedToday } from '../ai.js';
import { config } from '../config.js';
import { publicUser, settingsOf, str, pickLevel, parseImage } from './common.js';
import { getConfig } from '../db.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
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
  rateLimit(`register:${ip}`, 40, 3600_000); // đủ cho cả một lớp học chung mạng
  const name = str(body.name, { min: 2, max: 60, name: 'Họ tên' });
  const email = str(body.email, { max: 120, name: 'Email' }).toLowerCase();
  if (!EMAIL.test(email)) throw new HttpError(400, 'Email không hợp lệ.');
  checkPasswordRules(body.password);
  if (body.consent !== true && body.consent !== 'on') {
    throw new HttpError(400, config.adultsOnly
      ? 'Bạn cần xác nhận đủ 18 tuổi để đăng ký.'
      : 'Bạn cần đồng ý với mục An toàn & quyền riêng tư để đăng ký.');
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
  createSession(req, res, id);
  return { user: publicUser(get('SELECT * FROM users WHERE id=?', id)) };
});

route('POST', '/api/auth/login', {}, async ({ req, res, body, ip }) => {
  const email = str(body.email, { max: 120, name: 'Email' }).toLowerCase();
  rateLimit(`login-ip:${ip}`, 100, 600_000);
  rateLimit(`login:${ip}:${email}`, 10, 600_000);
  const user = get('SELECT * FROM users WHERE email=?', email);
  // Vẫn băm khi email không tồn tại để thời gian phản hồi giống nhau.
  const ok = user ? await verifyPassword(body.password || '', user.pass_hash) : (await hashPassword('x'), false);
  if (!ok) throw new HttpError(401, 'Email hoặc mật khẩu không đúng.');
  if (user.status !== 'active') throw new HttpError(403, 'Tài khoản đã bị khóa. Hãy liên hệ quản trị viên.');
  if (user.totp_enabled) {
    if (!body.code) return { needCode: true };
    const step = verifyTotp(user.totp_secret, body.code, user.totp_last_step);
    if (!step) throw new HttpError(401, 'Mã xác thực không đúng hoặc đã dùng.');
    run('UPDATE users SET totp_last_step=? WHERE id=?', step, user.id);
  }
  createSession(req, res, user.id);
  return { user: publicUser(user) };
});

route('POST', '/api/auth/logout', {}, ({ req, res }) => { destroySession(req, res); return { ok: true }; });

route('PATCH', '/api/account', { auth: true }, ({ user, body }) => {
  const name = body.name === undefined ? user.name : str(body.name, { min: 2, max: 60, name: 'Họ tên' });
  const level = pickLevel(body.level, user.level);
  let avatar = user.avatar;
  if (body.avatar === null) avatar = null;
  else if (body.avatar) { parseImage(body.avatar, 120 * 1024); avatar = body.avatar; }
  run('UPDATE users SET name=?, level=?, avatar=? WHERE id=?', name, level, avatar, user.id);
  return { user: publicUser(get('SELECT * FROM users WHERE id=?', user.id)) };
});

route('PATCH', '/api/account/settings', { auth: true }, ({ user, body }) => {
  const s = settingsOf(user);
  if (['navy', 'light', 'dark'].includes(body.theme)) s.theme = body.theme;
  if (['vi', 'en'].includes(body.language)) s.language = body.language;
  for (const k of ['saveHistory', 'pdfExport', 'notifyStudy', 'notifyFeature', 'notifyPromo']) {
    if (typeof body[k] === 'boolean') s[k] = body[k];
  }
  if (/^([01]\d|2[0-3]):[0-5]\d$/.test(body.reminderTime || '')) s.reminderTime = body.reminderTime;
  if (Number.isInteger(body.seenAnnouncement)) s.seenAnnouncement = body.seenAnnouncement;
  run('UPDATE users SET settings=? WHERE id=?', JSON.stringify(s), user.id);
  return { settings: s };
});

async function requirePassword(user, password) {
  rateLimit(`pw:${user.id}`, 10, 600_000);
  if (!(await verifyPassword(password || '', user.pass_hash))) throw new HttpError(400, 'Mật khẩu hiện tại không đúng.');
}

route('POST', '/api/account/password', { auth: true }, async ({ req, res, user, body }) => {
  await requirePassword(user, body.current);
  checkPasswordRules(body.next);
  run('UPDATE users SET pass_hash=? WHERE id=?', await hashPassword(body.next), user.id);
  run('DELETE FROM sessions WHERE user_id=?', user.id);
  createSession(req, res, user.id);
  return { ok: true };
});

route('POST', '/api/account/2fa/setup', { auth: true }, async ({ user, body }) => {
  if (user.totp_enabled) throw new HttpError(400, 'Xác thực 2 lớp đã được bật.');
  await requirePassword(user, body.password);
  const secret = newTotpSecret();
  run('UPDATE users SET totp_secret=? WHERE id=?', secret, user.id);
  const uri = `otpauth://totp/${encodeURIComponent('Thaiphu Exam:' + user.email)}?secret=${secret}&issuer=${encodeURIComponent('Thaiphu Exam')}`;
  return { secret, uri };
});

route('POST', '/api/account/2fa/enable', { auth: true }, ({ user, body }) => {
  rateLimit(`2fa:${user.id}`, 10, 600_000);
  const step = user.totp_secret && verifyTotp(user.totp_secret, body.code);
  if (!step) throw new HttpError(400, 'Mã xác thực không đúng hoặc đã dùng.');
  run('UPDATE users SET totp_enabled=1, totp_last_step=? WHERE id=?', step, user.id);
  return { ok: true };
});

route('POST', '/api/account/2fa/disable', { auth: true }, async ({ user, body }) => {
  await requirePassword(user, body.password);
  run('UPDATE users SET totp_enabled=0, totp_secret=NULL, totp_last_step=0 WHERE id=?', user.id);
  return { ok: true };
});

route('POST', '/api/account/logout-others', { auth: true }, ({ user, sessionHash }) => {
  const r = run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', user.id, sessionHash);
  return { removed: Number(r.changes) };
});

route('POST', '/api/account/delete', { auth: true }, async ({ req, res, user, body }) => {
  await requirePassword(user, body.password);
  if (user.role === 'admin' && get("SELECT COUNT(*) n FROM users WHERE role='admin'").n <= 1) {
    throw new HttpError(400, 'Không thể xóa quản trị viên duy nhất.');
  }
  destroySession(req, res);
  run('DELETE FROM users WHERE id=?', user.id);
  return { ok: true };
});
