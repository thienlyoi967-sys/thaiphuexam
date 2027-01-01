import crypto from 'node:crypto';
import { get, all, run, setConfig, getConfig } from '../db.js';
import { route, HttpError } from '../http.js';
import { hashPassword } from '../auth.js';
import { PROVIDERS, aiSettings, askAI, dayStart } from '../ai.js';
import { config } from '../config.js';
import { str } from './common.js';
import { hasSupabaseAuth, sbRequest } from '../supabase.js';
import { usersById } from './lop-hoc.js';
import { forgetUser } from './truong-hoc.js';

const admin = { auth: true, admin: true };

async function sbSafeGet(path) {
  try {
    const data = await sbRequest(path, { method: 'GET' });
    return Array.isArray(data) ? data : [];
  } catch (err) {
    console.error('[admin supabase]', path, err?.message || err);
    return null;
  }
}

function mapSupabaseUser(u) {
  return {
    id: u.id,
    email: u.email || '',
    name: u.name || u.full_name || u.display_name || (u.email ? u.email.split('@')[0] : 'Người dùng'),
    role: u.role || 'user',
    status: u.status || 'active',
    level: u.level || '',
    createdAt: u.created_at ?? null,
    lastLoginAt: u.last_login_at ?? u.updated_at ?? null,
    solutions: Number(u.solutions_count ?? u.solutions ?? 0),
    requests: Number(u.requests_count ?? u.requests ?? 0)
  };
}

async function fetchSupabaseUsers() {
  for (const table of ['profiles', 'users']) {
    const rows = await sbSafeGet(`${table}?select=*&limit=500`);
    if (rows !== null) return { table, rows };
  }
  return { table: null, rows: [] };
}

route('GET', '/api/admin/stats', admin, async () => {
  const today = dayStart();
  const count = (sql, ...p) => get(sql, ...p).n;
  const days = [];
  for (let i = 6; i >= 0; i--) {
    const from = today - i * 86400000;
    days.push({ from, requests: count('SELECT COUNT(*) n FROM usage_log WHERE created_at>=? AND created_at<?', from, from + 86400000) });
  }

  let usersCount = count('SELECT COUNT(*) n FROM users');
  let solutionsCount = count('SELECT COUNT(*) n FROM solutions');
  let newTodayCount = count('SELECT COUNT(*) n FROM users WHERE created_at>=?', today);

  if (hasSupabaseAuth()) {
    const { rows: sbUsers } = await fetchSupabaseUsers();
    if (sbUsers.length) {
      usersCount = sbUsers.length;
      newTodayCount = sbUsers.filter((u) => Number(u.created_at) >= today).length;
    }
    const sbSolutions = await sbSafeGet('solutions?select=id&limit=1000');
    if (sbSolutions !== null) solutionsCount = sbSolutions.length;
  }

  return {
    users: usersCount,
    newToday: newTodayCount,
    activeToday: count('SELECT COUNT(DISTINCT user_id) n FROM usage_log WHERE created_at>=?', today),
    solutions: solutionsCount,
    conversations: count("SELECT COUNT(*) n FROM conversations WHERE kind='tutor'"),
    requestsToday: count('SELECT COUNT(*) n FROM usage_log WHERE created_at>=?', today),
    errorsToday: count('SELECT COUNT(*) n FROM usage_log WHERE ok=0 AND created_at>=?', today),
    openReports: count("SELECT COUNT(*) n FROM reports WHERE status='open'"),
    days
  };
});

route('GET', '/api/admin/users', admin, async ({ query }) => {
  const rawQ = String(query.get('q') || '').trim().slice(0, 80);
  const offset = Math.max(0, Number(query.get('offset')) || 0);

  if (hasSupabaseAuth()) {
    const { rows: sbUsers } = await fetchSupabaseUsers();
    if (sbUsers.length) {
      const needle = rawQ.toLowerCase();
      const filtered = sbUsers
        .map(mapSupabaseUser)
        .filter((u) => !needle || u.email.toLowerCase().includes(needle) || u.name.toLowerCase().includes(needle));
      return {
        total: filtered.length,
        items: filtered.slice(offset, offset + 20)
      };
    }
  }

  const q = `%${rawQ.replace(/[\\%_]/g, '\\$&')}%`;
  const where = "WHERE email LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\'";
  return {
    total: get(`SELECT COUNT(*) n FROM users ${where}`, q, q).n,
    items: all(`SELECT id,email,name,role,status,level,created_at AS createdAt,last_login_at AS lastLoginAt,
                (SELECT COUNT(*) FROM solutions s WHERE s.user_id=users.id) AS solutions,
                (SELECT COUNT(*) FROM usage_log l WHERE l.user_id=users.id) AS requests
                FROM users ${where} ORDER BY id DESC LIMIT 20 OFFSET ?`, q, q, offset)
  };
});

function target(user, id) {
  const row = get('SELECT id, role FROM users WHERE id=?', id);
  if (!row) throw new HttpError(404, 'Không tìm thấy người dùng.');
  if (row.id === user.id) throw new HttpError(400, 'Không thể thực hiện thao tác này trên chính bạn.');
  return row;
}

route('PATCH', '/api/admin/users/:id', admin, async ({ user, params, body }) => {
  if (hasSupabaseAuth()) {
    const patch = {};
    if (['active', 'locked'].includes(body.status)) patch.status = body.status;
    if (['user', 'admin'].includes(body.role)) patch.role = body.role;
    if (Object.keys(patch).length) {
      for (const table of ['profiles', 'users']) {
        try {
          await sbRequest(`${table}?id=eq.${encodeURIComponent(params.id)}`, {
            method: 'PATCH',
            body: patch,
            prefer: 'return=minimal'
          });
          return { ok: true };
        } catch {}
      }
    }
  }
  target(user, params.id);
  if (['active', 'locked'].includes(body.status)) {
    run('UPDATE users SET status=? WHERE id=?', body.status, params.id);
    if (body.status === 'locked') run('DELETE FROM sessions WHERE user_id=?', params.id);
  }
  if (['user', 'admin'].includes(body.role)) run('UPDATE users SET role=? WHERE id=?', body.role, params.id);
  return { ok: true };
});

route('POST', '/api/admin/users/:id/reset-password', admin, async ({ user, params }) => {
  target(user, params.id);
  const password = `Tp${crypto.randomBytes(6).toString('base64url')}7`;
  run('UPDATE users SET pass_hash=?, totp_enabled=0, totp_secret=NULL, totp_last_step=0 WHERE id=?', await hashPassword(password), params.id);
  run('DELETE FROM sessions WHERE user_id=?', params.id);
  return { password };
});

route('DELETE', '/api/admin/users/:id', admin, async ({ user, params }) => {
  const name = (await usersById([params.id]).catch(() => []))[0]?.name;
  if (hasSupabaseAuth()) {
    for (const table of ['profiles', 'users']) {
      try {
        await sbRequest(`${table}?id=eq.${encodeURIComponent(params.id)}`, { method: 'DELETE' });
        // Chỉ dọn bài tập, tin nhắn, tài liệu khi tài khoản đã thật sự mất.
        if (!(await usersById([params.id])).length) await forgetUser(params.id, name);
        return { ok: true };
      } catch {}
    }
  }
  target(user, params.id);
  run('DELETE FROM users WHERE id=?', params.id);
  await forgetUser(params.id, name);
  return { ok: true };
});

const configView = () => {
  const ai = aiSettings();
  return {
    provider: ai.provider, model: ai.model, modelOverride: getConfig('ai_model', ''), ready: ai.ready,
    dailyLimit: ai.dailyLimit, registrationOpen: getConfig('registration_open', '1') === '1',
    providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, defaultModel: p.model, hasKey: Boolean(config.keys[id]) }))
  };
};

route('GET', '/api/admin/config', admin, configView);

route('PUT', '/api/admin/config', admin, ({ body }) => {
  if (Object.hasOwn(PROVIDERS, body.provider)) setConfig('ai_provider', body.provider);
  if (typeof body.model === 'string') {
    const model = body.model.trim();
    if (model && !/^[\w.:/-]{1,100}$/.test(model)) throw new HttpError(400, 'Tên model không hợp lệ.');
    setConfig('ai_model', model);
  }
  if (Number.isInteger(body.dailyLimit) && body.dailyLimit >= 0 && body.dailyLimit <= 100000) setConfig('daily_limit', body.dailyLimit);
  if (typeof body.registrationOpen === 'boolean') setConfig('registration_open', body.registrationOpen ? '1' : '0');
  return configView();
});

route('POST', '/api/admin/config/test', admin, async ({ user }) => {
  if (!aiSettings().ready) throw new HttpError(503, 'Nhà cung cấp đang chọn chưa có API key hoặc model.');
  const out = await askAI({ userId: user.id, kind: 'test', system: 'Trả lời ngắn gọn.', messages: [{ role: 'user', text: 'Trả lời đúng một từ: OK' }] });
  return { reply: out.text.slice(0, 200), model: out.model, durationMs: out.durationMs };
});

route('GET', '/api/admin/announcements', admin, () => ({ items: all('SELECT * FROM announcements ORDER BY id DESC LIMIT 100') }));

route('POST', '/api/admin/announcements', admin, ({ body }) => {
  const type = ['system', 'feature', 'promo'].includes(body.type) ? body.type : 'system';
  run('INSERT INTO announcements(type,title,body,created_at) VALUES(?,?,?,?)', type,
    str(body.title, { min: 1, max: 120, name: 'Tiêu đề' }), str(body.body, { min: 1, max: 1000, name: 'Nội dung' }), Date.now());
  return { ok: true };
});

route('DELETE', '/api/admin/announcements/:id', admin, ({ params }) => {
  run('DELETE FROM announcements WHERE id=?', params.id);
  return { ok: true };
});

route('GET', '/api/admin/logs', admin, () => ({
  items: all(`SELECT l.id, l.kind, l.provider, l.model, l.ok, l.error, l.duration_ms AS durationMs, l.created_at AS createdAt, u.email
              FROM usage_log l LEFT JOIN users u ON u.id=l.user_id ORDER BY l.id DESC LIMIT 100`)
}));

route('GET', '/api/admin/reports', admin, () => ({
  items: all(`SELECT r.id, r.reason, r.note, r.excerpt, r.status, r.created_at AS createdAt, u.email
              FROM reports r JOIN users u ON u.id=r.user_id ORDER BY r.status DESC, r.id DESC LIMIT 100`)
}));

route('PATCH', '/api/admin/reports/:id', admin, ({ params }) => {
  run("UPDATE reports SET status='done' WHERE id=?", params.id);
  return { ok: true };
});
