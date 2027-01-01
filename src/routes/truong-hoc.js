// Phần dùng chung cho Bài tập, Tin nhắn và Thư viện: tạo bảng, quan hệ thầy trò, tệp và thông báo.
// Bảng mới: tep_files, tb_notifications, bt_*, tn_*, tv_* (tệp supabase-3-muc-moi.sql).
import crypto from 'node:crypto';
import { HttpError, rateLimit } from '../http.js';
import { db, all } from '../db.js';
import { hasSupabaseAuth, sbRequest } from '../supabase.js';
import { checkFile, newKey, putObject, removeObjects, sendFile, MAX_FILE_BYTES } from '../files.js';
import { insertMany, notify } from '../notify.js';
import { api, store } from './thi-thu.js';
import { isTeacher, usersById } from './lop-hoc.js';

if (!hasSupabaseAuth()) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS tep_files (
    id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id TEXT NOT NULL, kind TEXT NOT NULL, ref_id INTEGER NOT NULL DEFAULT 0,
    name TEXT NOT NULL, mime TEXT NOT NULL, size INTEGER NOT NULL, path TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS tep_files_ref ON tep_files(kind, ref_id);
  CREATE TABLE IF NOT EXISTS tb_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, read_at INTEGER
  );
  CREATE INDEX IF NOT EXISTS tb_user ON tb_notifications(user_id);
  CREATE TABLE IF NOT EXISTS bt_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, teacher_id TEXT NOT NULL, title TEXT NOT NULL, subject TEXT NOT NULL,
    body TEXT NOT NULL DEFAULT '', due_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS bt_work (
    id INTEGER PRIMARY KEY AUTOINCREMENT, assignment_id INTEGER NOT NULL REFERENCES bt_assignments(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL, name TEXT NOT NULL, answer TEXT NOT NULL DEFAULT '', submitted_at INTEGER, late INTEGER NOT NULL DEFAULT 0,
    score REAL, comment TEXT NOT NULL DEFAULT '', graded_at INTEGER, UNIQUE(assignment_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS tn_threads (
    id INTEGER PRIMARY KEY AUTOINCREMENT, teacher_id TEXT NOT NULL, student_id TEXT NOT NULL, last_text TEXT NOT NULL DEFAULT '',
    last_at INTEGER NOT NULL, teacher_unread INTEGER NOT NULL DEFAULT 0, student_unread INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, UNIQUE(teacher_id, student_id)
  );
  CREATE TABLE IF NOT EXISTS tn_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id INTEGER NOT NULL REFERENCES tn_threads(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', file_id INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS tn_messages_thread ON tn_messages(thread_id, id);
  CREATE TABLE IF NOT EXISTS tn_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT, thread_id INTEGER NOT NULL REFERENCES tn_threads(id) ON DELETE CASCADE,
    reporter_id TEXT NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL, handled_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS tv_docs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, teacher_id TEXT NOT NULL, title TEXT NOT NULL, subject TEXT NOT NULL,
    grade INTEGER NOT NULL DEFAULT 0, topic TEXT NOT NULL DEFAULT '', description TEXT NOT NULL DEFAULT '',
    audience TEXT NOT NULL DEFAULT 'all', file_id INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tv_favorites (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, doc_id INTEGER NOT NULL REFERENCES tv_docs(id) ON DELETE CASCADE,
    created_at INTEGER NOT NULL, UNIQUE(user_id, doc_id)
  );`);
}

export { insertMany, notify };
export const uid = (user) => String(user.id);
export const oneLine = (value, max) => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
export const block = (value, max) => String(value ?? '').normalize('NFC').replace(/\r\n?/g, '\n').trim().slice(0, max);
export const first = async (table, where) => (await store.find(table, where, { limit: 1 }))[0];
export const idList = (value, max) => [...new Set((Array.isArray(value) ? value : []).map(Number).filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, max);

/** Route của ba mục mới: thiếu bảng trên Supabase thì báo đúng tên tệp SQL cần chạy. */
export function school(method, pattern, handler, options = {}) {
  api(method, pattern, async (ctx) => {
    try {
      return await handler(ctx);
    } catch (err) {
      if (err instanceof HttpError || !/^Supabase (tep_|tb_|bt_|tn_|tv_|storage)/.test(err.message)) throw err;
      console.error('[truong-hoc]', err.message);
      throw new HttpError(503, ctx.user?.role === 'admin'
        ? `Chưa dùng được: hãy chạy tệp supabase-3-muc-moi.sql trên Supabase. Chi tiết: ${err.message.slice(0, 160)}`
        : 'Mục này chưa sẵn sàng. Vui lòng báo quản trị viên.');
    }
  }, options);
}

export async function adminIds() {
  if (!hasSupabaseAuth()) return all("SELECT id FROM users WHERE role='admin'").map((u) => String(u.id));
  return ((await sbRequest('users', { query: 'role=eq.admin&select=id' })) || []).map((u) => String(u.id));
}

export const accounts = async (ids) => new Map((await usersById([...new Set(ids)])).map((u) => [String(u.id), u]));

/* ---------- Quan hệ thầy trò: chỉ có qua Lớp học hoặc Khóa học ---------- */

/** Lớp và khóa của một giáo viên, kèm học sinh còn tài khoản. */
export async function groupsOf(teacherId) {
  const classes = await store.find('lop_classes', { teacher_id: String(teacherId) }, { order: 'created_at desc' });
  const courses = await store.find('kh_courses', { teacher_id: String(teacherId) }, { order: 'created_at desc', select: 'id,title' });
  const members = await store.find('lop_members', { class_id: classes.map((c) => Number(c.id)) }, { limit: 10_000, select: 'class_id,user_id,name' });
  const learners = await store.find('kh_enrollments', { course_id: courses.map((c) => Number(c.id)) }, { limit: 10_000, select: 'course_id,user_id,name' });
  const users = await accounts([...members, ...learners].map((r) => r.user_id));
  const group = (kind, id, name, rows) => ({
    kind, id: Number(id), name,
    students: rows.filter((r) => users.has(r.user_id) && r.user_id !== String(teacherId))
      .map((r) => ({ userId: Number(r.user_id), name: users.get(r.user_id).name })).sort((a, b) => a.name.localeCompare(b.name, 'vi'))
  });
  return [
    ...classes.map((c) => group('class', c.id, c.name, members.filter((m) => Number(m.class_id) === Number(c.id)))),
    ...courses.map((c) => group('course', c.id, c.title, learners.filter((m) => Number(m.course_id) === Number(c.id))))
  ];
}

/** Map<studentId, {name, groups}> của một giáo viên. */
export async function studentsOf(teacherId) {
  const map = new Map();
  for (const g of await groupsOf(teacherId)) {
    for (const s of g.students) {
      const item = map.get(String(s.userId)) || { name: s.name, groups: [] };
      item.groups.push(g.name);
      map.set(String(s.userId), item);
    }
  }
  return map;
}

/** Map<teacherId, {name, groups}> của một học sinh; chỉ giáo viên còn được duyệt. */
export async function teachersFor(studentId) {
  const sid = String(studentId);
  const members = await store.find('lop_members', { user_id: sid }, { select: 'class_id' });
  const learning = await store.find('kh_enrollments', { user_id: sid }, { select: 'course_id' });
  const classes = await store.find('lop_classes', { id: members.map((r) => Number(r.class_id)) }, { select: 'id,teacher_id,name' });
  const courses = await store.find('kh_courses', { id: learning.map((r) => Number(r.course_id)) }, { select: 'id,teacher_id,title' });
  const links = [...classes.map((c) => [c.teacher_id, c.name]), ...courses.map((c) => [c.teacher_id, c.title])].filter(([t]) => t !== sid);
  const ids = [...new Set(links.map(([t]) => t))];
  const users = await accounts(ids);
  const verified = new Set((await store.find('lop_teachers', { user_id: ids }, { select: 'user_id' })).map((r) => r.user_id));
  const map = new Map();
  for (const [teacher, group] of links) {
    const account = users.get(teacher);
    if (!account || !(verified.has(teacher) || account.role === 'admin')) continue;
    const item = map.get(teacher) || { name: account.name, groups: [] };
    item.groups.push(group);
    map.set(teacher, item);
  }
  return map;
}

/* ---------- Thông báo trong web ---------- */
school('GET', '/api/thong-bao', async ({ user }) => {
  const rows = await store.find('tb_notifications', { user_id: uid(user) }, { order: 'id desc', limit: 200 });
  // Giữ lại 100 thông báo gần nhất cho mỗi người.
  if (rows.length > 100) await store.remove('tb_notifications', { id: rows.slice(100).map((r) => Number(r.id)) });
  return {
    items: rows.slice(0, 40).map((r) => ({ id: Number(r.id), kind: r.kind, title: r.title, body: r.body, link: r.link, at: Number(r.created_at), read: Boolean(r.read_at) })),
    unread: rows.slice(0, 100).filter((r) => !r.read_at).length
  };
});

/** Gọi định kỳ: số thông báo và tin nhắn chưa đọc. */
school('GET', '/api/thong-bao/moi', async ({ user }) => {
  const me = uid(user);
  const rows = await store.find('tb_notifications', { user_id: me, read_at: null }, { order: 'id desc', limit: 100, select: 'id,title,body,link' });
  const asTeacher = await store.find('tn_threads', { teacher_id: me }, { select: 'teacher_unread', limit: 2000 });
  const asStudent = await store.find('tn_threads', { student_id: me }, { select: 'student_unread', limit: 2000 });
  return {
    unread: rows.length,
    chat: asTeacher.reduce((n, r) => n + Number(r.teacher_unread), 0) + asStudent.reduce((n, r) => n + Number(r.student_unread), 0),
    latest: rows[0] ? { id: Number(rows[0].id), title: rows[0].title, body: rows[0].body, link: rows[0].link } : null
  };
});

school('POST', '/api/thong-bao/doc', async ({ user }) => {
  await store.update('tb_notifications', { user_id: uid(user), read_at: null }, { read_at: Date.now() });
  return { ok: true };
});

/* ---------- Tệp tải lên ---------- */
const KINDS = {
  bt_de: { teacher: true },
  bt_nop: {},
  tin: { types: ['jpg', 'png', 'webp', 'pdf'] },
  tv: { teacher: true }
};
const QUOTA = { teacher: 500 * 1024 * 1024, student: 100 * 1024 * 1024 };

export const fileInfo = (f) => ({ id: Number(f.id), name: f.name, mime: f.mime, size: Number(f.size) });
export const filesOf = async (kind, refIds) => (await store.find('tep_files', { kind, ref_id: refIds.map(Number) }, { order: 'id asc', limit: 5000 }));

/** Các tệp vừa tải lên (chưa thuộc đâu) của chính người này; kiểm tra trước khi tạo bài/tin/tài liệu. */
export async function freshFiles(user, kind, ids) {
  if (!ids.length) return [];
  const rows = await store.find('tep_files', { id: ids, owner_id: uid(user), kind, ref_id: 0 });
  if (rows.length !== ids.length) throw new HttpError(400, 'Có tệp đính kèm không còn hợp lệ. Hãy tải lên lại.');
  return rows;
}

export async function bindFiles(rows, refId) {
  if (rows.length) await store.update('tep_files', { id: rows.map((r) => Number(r.id)) }, { ref_id: Number(refId) });
}

/** ids là danh sách đầy đủ sau khi sửa: giữ tệp cũ còn trong danh sách, gắn tệp mới, xóa tệp bị bỏ. */
export async function replaceFiles(user, kind, refId, ids, commit) {
  const current = await filesOf(kind, [refId]);
  const have = new Set(current.map((f) => Number(f.id)));
  const added = await freshFiles(user, kind, ids.filter((id) => !have.has(id)));
  await commit?.(); // ném lỗi thì không đụng tới tệp
  await bindFiles(added, refId);
  await deleteFiles(current.filter((f) => !ids.includes(Number(f.id))));
}

export async function deleteFiles(rows) {
  if (!rows.length) return;
  await removeObjects(rows.map((r) => r.path));
  await store.remove('tep_files', { id: rows.map((r) => Number(r.id)) });
}

/* Nhận tệp tốn bộ nhớ: chặn trước khi đọc dữ liệu. Mỗi người một tệp một lúc, cả web tối đa 3 tệp. */
const uploading = new Set();
function uploadGate({ user }) {
  rateLimit(`tep:${user.id}`, 40, 600_000);
  const me = uid(user);
  if (uploading.has(me) || uploading.size >= 3) throw new HttpError(429, 'Máy chủ đang bận nhận tệp khác. Vui lòng thử lại sau vài giây.');
  uploading.add(me);
  return () => uploading.delete(me);
}

/** Tệp tải lên mà không gửi đi quá một ngày thì xóa. */
async function cleanStale() {
  try {
    const rows = await store.find('tep_files', { ref_id: 0 }, { order: 'id asc', limit: 1000 });
    await deleteFiles(rows.filter((f) => Number(f.created_at) < Date.now() - 86_400_000).slice(0, 200));
  } catch (err) { if (!/tep_files/.test(err.message)) console.error('[don-tep]', err.message); }
}
setInterval(cleanStale, 3600_000).unref();

school('POST', '/api/tep', async ({ user, body }) => {
  const rule = Object.hasOwn(KINDS, body.kind) ? KINDS[body.kind] : null;
  if (!rule) throw new HttpError(400, 'Loại tệp đính kèm không hợp lệ.');
  const teacher = await isTeacher(user);
  if (rule.teacher && !teacher) throw new HttpError(403, 'Chỉ giáo viên đã xác thực được tải tệp ở mục này.');
  const file = checkFile(body.name, body.data, rule.types);

  const mine = await store.find('tep_files', { owner_id: uid(user) }, { select: 'id,size,ref_id,path,created_at', limit: 10_000 });
  // Dọn tệp đã tải lên nhưng không gửi đi quá một ngày.
  const stale = mine.filter((f) => !Number(f.ref_id) && Number(f.created_at) < Date.now() - 86_400_000);
  await deleteFiles(stale);
  const used = mine.filter((f) => !stale.includes(f)).reduce((n, f) => n + Number(f.size), 0);
  if (user.role !== 'admin' && used + file.buffer.length > QUOTA[teacher ? 'teacher' : 'student']) {
    throw new HttpError(413, 'Bạn đã dùng hết dung lượng lưu trữ. Hãy xóa bớt tệp cũ hoặc báo quản trị viên.');
  }

  const key = newKey(body.kind, file.ext);
  await putObject(key, file.buffer, file.mime);
  const row = await store.insert('tep_files', {
    owner_id: uid(user), kind: body.kind, ref_id: 0, name: file.name, mime: file.mime, size: file.buffer.length, path: key, created_at: Date.now()
  });
  return fileInfo(row);
}, { bodyLimit: Math.ceil((MAX_FILE_BYTES * 4) / 3) + 8192, gate: uploadGate });

/** Ai được mở tệp nào. Không có đường tắt cho quản trị viên với tin nhắn và bài nộp. */
export async function canRead(user, file) {
  const me = uid(user);
  const ref = Number(file.ref_id);
  if (!ref) return file.owner_id === me;
  if (file.kind === 'bt_de') {
    const a = await first('bt_assignments', { id: ref });
    return Boolean(a && ((a.teacher_id === me && (await isTeacher(user))) || (await first('bt_work', { assignment_id: ref, user_id: me }))));
  }
  if (file.kind === 'bt_nop') {
    const work = await first('bt_work', { id: ref });
    if (!work) return false;
    if (work.user_id === me) return true;
    return (await first('bt_assignments', { id: Number(work.assignment_id) }))?.teacher_id === me && (await isTeacher(user));
  }
  if (file.kind === 'tin') {
    const thread = await first('tn_threads', { id: ref });
    if (!thread) return false;
    if (thread.teacher_id === me || thread.student_id === me) return true;
    // Quản trị viên chỉ xem được khi một trong hai người đã báo cáo cuộc trò chuyện.
    return user.role === 'admin' && Boolean(await first('tn_reports', { thread_id: ref, handled_at: null }));
  }
  if (file.kind === 'tv') {
    const doc = await first('tv_docs', { id: ref });
    return Boolean(doc && (await canSeeDoc(user, doc)));
  }
  return false;
}

export async function canSeeDoc(user, doc, mine) {
  if (user.role === 'admin' || doc.teacher_id === uid(user)) return true;
  if (doc.audience !== 'all') return (mine || (await teachersFor(user.id))).has(doc.teacher_id);
  return (await visibleTeachers([doc.teacher_id])).has(doc.teacher_id);
}

/** Giáo viên còn được duyệt (tài liệu công khai của người đã bị thu quyền thì ẩn). */
export async function visibleTeachers(ids) {
  const users = await accounts(ids);
  const verified = new Set((await store.find('lop_teachers', { user_id: [...new Set(ids)] }, { select: 'user_id' })).map((r) => r.user_id));
  return new Map([...users].filter(([id, u]) => verified.has(id) || u.role === 'admin').map(([id, u]) => [id, u.name]));
}

school('GET', '/api/tep/:id', async ({ req, res, user, params, query }) => {
  const file = await first('tep_files', { id: params.id });
  if (!file || !(await canRead(user, file))) throw new HttpError(404, 'Không tìm thấy tệp.');
  await sendFile(req, res, file, { download: query.get('tai') === '1' });
});

/* ---------- Liên kết tạm cho trình xem Office (chỉ tài liệu trong thư viện) ---------- */
const linkSecret = crypto.randomBytes(32);
const sign = (text) => crypto.createHmac('sha256', linkSecret).update(text).digest('base64url');

export function tempToken(fileId, minutes = 10) {
  const text = `${Number(fileId)}.${Date.now() + minutes * 60_000}`;
  return `${text}.${sign(text)}`;
}

school('GET', '/api/xem-tam', async ({ req, res, query, ip }) => {
  rateLimit(`xem-tam:${ip}`, 120, 600_000);
  const [id, expires, mac = ''] = String(query.get('k') || '').split('.');
  const expected = sign(`${id}.${expires}`);
  const given = Buffer.from(mac);
  const ok = given.length === expected.length && crypto.timingSafeEqual(given, Buffer.from(expected)) && Number(expires) > Date.now();
  const file = ok ? await first('tep_files', { id: Number(id), kind: 'tv' }) : null;
  if (!file) throw new HttpError(404, 'Liên kết đã hết hạn.');
  await sendFile(req, res, file);
}, { auth: false });

/* ---------- Dọn dữ liệu khi xóa tài khoản ---------- */
// Chia danh sách dài thành từng đợt để địa chỉ gọi Supabase không quá dài.
const parts = (list) => Array.from({ length: Math.ceil(list.length / 200) }, (_, i) => list.slice(i * 200, i * 200 + 200));
const findIn = async (table, column, ids, extra = {}, options = {}) => {
  const rows = [];
  for (const part of parts(ids)) rows.push(...(await store.find(table, { ...extra, [column]: part }, { limit: 20_000, ...options })));
  return rows;
};
const removeIn = async (table, column, ids) => { for (const part of parts(ids)) await store.remove(table, { [column]: part }); };

/** Xóa hẳn cuộc trò chuyện: tệp, thông báo, tin nhắn và báo cáo. */
export async function purgeThreads(ids) {
  await deleteFiles(await findIn('tep_files', 'ref_id', ids, { kind: 'tin' }));
  await removeIn('tb_notifications', 'link', ids.map((id) => `tin-nhan/${id}`));
  await removeIn('tn_threads', 'id', ids); // tin nhắn và báo cáo đi theo
}

/* Đang bị báo cáo thì giữ lại làm bằng chứng tới khi quản trị xử lý xong.
   Đổi mã người đã xóa thành "xoa:…" để tài khoản mới không bao giờ nhận nhầm. */
async function holdThread(thread, id, name) {
  const gone = `xoa:${id}`;
  const where = { id: Number(thread.id) };
  await store.update('tn_threads', where, thread.teacher_id === id ? { teacher_id: gone } : { student_id: gone });
  await store.update('tn_messages', { thread_id: Number(thread.id), sender_id: id }, { sender_id: gone });
  for (const report of await store.find('tn_reports', { thread_id: Number(thread.id), handled_at: null })) {
    await store.update('tn_reports', { id: Number(report.id) }, { reason: `${report.reason}\n[Tài khoản đã xóa: ${name || 'không rõ tên'}]` });
  }
}

export async function forgetUser(userId, name = '') {
  const id = String(userId);
  try {
    const threads = [
      ...(await store.find('tn_threads', { teacher_id: id }, { limit: 5000 })),
      ...(await store.find('tn_threads', { student_id: id }, { limit: 5000 }))
    ];
    const reported = new Set((await findIn('tn_reports', 'thread_id', threads.map((t) => Number(t.id)), { handled_at: null })).map((r) => Number(r.thread_id)));
    for (const thread of threads) if (reported.has(Number(thread.id))) await holdThread(thread, id, name);
    await purgeThreads(threads.map((t) => Number(t.id)).filter((n) => !reported.has(n)));

    const assignments = (await store.find('bt_assignments', { teacher_id: id }, { select: 'id', limit: 5000 })).map((a) => Number(a.id));
    const theirWork = (await findIn('bt_work', 'assignment_id', assignments, {}, { select: 'id' })).map((w) => Number(w.id));
    const docs = (await store.find('tv_docs', { teacher_id: id }, { select: 'id', limit: 5000 })).map((d) => Number(d.id));
    const own = await store.find('tep_files', { owner_id: id }, { limit: 10_000 });
    await deleteFiles([
      ...own.filter((f) => !(f.kind === 'tin' && reported.has(Number(f.ref_id)))),
      ...(await findIn('tep_files', 'ref_id', theirWork, { kind: 'bt_nop' })).filter((f) => f.owner_id !== id)
    ]);
    await removeIn('tb_notifications', 'link', [...assignments.map((n) => `bai-tap/${n}`), ...docs.map((n) => `thu-vien/${n}`)]);
    await removeIn('bt_assignments', 'id', assignments);
    await store.remove('bt_work', { user_id: id });
    await removeIn('tv_docs', 'id', docs);
    await store.remove('tv_favorites', { user_id: id });
    await store.remove('tb_notifications', { user_id: id });
    // Chạy trên máy (SQLite) mã tài khoản có thể được cấp lại: thu luôn quyền thầy cô cũ.
    if (!hasSupabaseAuth()) {
      await store.remove('lop_teachers', { user_id: id });
      await store.remove('lop_members', { user_id: id });
      await store.update('lop_classes', { teacher_id: id }, { teacher_id: `xoa:${id}` });
      await store.update('kh_courses', { teacher_id: id }, { teacher_id: `xoa:${id}` });
    }
  } catch (err) { console.error('[don-du-lieu]', err.message); }
}
