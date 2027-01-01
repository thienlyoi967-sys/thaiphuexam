// Tin nhắn riêng giữa giáo viên và học sinh cùng lớp hoặc khóa. Học sinh không nhắn được cho nhau.
// Người khác chỉ thấy tên, không thấy email. Quản trị viên chỉ đọc được cuộc trò chuyện đã bị báo cáo.
import { HttpError, rateLimit } from '../http.js';
import { all } from '../db.js';
import { hasSupabaseAuth, sbRequest } from '../supabase.js';
import { store } from './thi-thu.js';
import { isTeacher } from './lop-hoc.js';
import {
  school, uid, block, first, idList, adminIds, accounts, studentsOf, teachersFor, notify, fileInfo, freshFiles, bindFiles,
  purgeThreads
} from './truong-hoc.js';

const PAGE = 50;
const GONE = 'Tài khoản đã xóa';

const side = (thread, user) => (thread.teacher_id === uid(user) ? 'teacher' : thread.student_id === uid(user) ? 'student' : null);
const otherSide = (mine) => (mine === 'teacher' ? 'student' : 'teacher');

async function participant(user, id) {
  const thread = await first('tn_threads', { id: Number(id) });
  const mine = thread && side(thread, user);
  if (!mine) throw new HttpError(404, 'Không tìm thấy cuộc trò chuyện.');
  return { thread, mine };
}

/** Còn học chung lớp/khóa thì mới gửi được tin mới; lịch sử cũ vẫn xem được. */
async function canSend(user, thread) {
  if (thread.teacher_id === uid(user)) return (await isTeacher(user)) && (await studentsOf(user.id)).has(thread.student_id);
  return (await teachersFor(user.id)).has(thread.teacher_id);
}

async function messagesOf(threadId, { after = 0, before = 0, limit = PAGE } = {}) {
  let rows;
  if (hasSupabaseAuth()) {
    const query = new URLSearchParams({ thread_id: `eq.${Number(threadId)}`, order: after ? 'id.asc' : 'id.desc', limit: String(limit) });
    if (after) query.set('id', `gt.${after}`);
    else if (before) query.set('id', `lt.${before}`);
    rows = (await sbRequest('tn_messages', { query: query.toString() })) || [];
  } else {
    const range = after ? ' AND id>?' : before ? ' AND id<?' : '';
    rows = all(`SELECT * FROM tn_messages WHERE thread_id=?${range} ORDER BY id ${after ? 'ASC' : 'DESC'} LIMIT ?`,
      Number(threadId), ...(after || before ? [after || before] : []), limit);
  }
  return after ? rows : rows.reverse();
}

async function withFiles(rows) {
  const files = new Map((await store.find('tep_files', { id: rows.map((r) => Number(r.file_id)).filter(Boolean) })).map((f) => [Number(f.id), fileInfo(f)]));
  return rows.map((r) => ({ id: Number(r.id), from: Number(r.sender_id), body: r.body, at: Number(r.created_at), file: files.get(Number(r.file_id)) || null }));
}

school('GET', '/api/tin-nhan', async ({ user }) => {
  const me = uid(user);
  const rows = [
    ...(await store.find('tn_threads', { teacher_id: me }, { order: 'last_at desc', limit: 500 })),
    ...(await store.find('tn_threads', { student_id: me }, { order: 'last_at desc', limit: 500 }))
  ].filter((t) => t.last_text).sort((a, b) => Number(b.last_at) - Number(a.last_at));
  const names = await accounts(rows.map((t) => (t.teacher_id === me ? t.student_id : t.teacher_id)));
  const teacher = await isTeacher(user);
  const students = teacher ? await studentsOf(me) : new Map();
  const teachers = await teachersFor(me);
  const result = {
    teacher, admin: user.role === 'admin',
    threads: rows.map((t) => {
      const mine = side(t, user);
      const other = mine === 'teacher' ? t.student_id : t.teacher_id;
      return {
        id: Number(t.id), name: names.get(other)?.name || GONE, role: otherSide(mine),
        lastText: t.last_text, lastAt: Number(t.last_at), unread: Number(t[`${mine}_unread`]),
        canSend: mine === 'teacher' ? students.has(other) : teachers.has(other)
      };
    })
  };
  if (user.role === 'admin') result.reports = (await store.find('tn_reports', { handled_at: null }, { select: 'id' })).length;
  return result;
});

/** Danh bạ: giáo viên thấy học sinh của mình, học sinh thấy giáo viên của mình. */
school('GET', '/api/tin-nhan/lien-he', async ({ user }) => {
  const students = (await isTeacher(user)) ? await studentsOf(user.id) : new Map();
  const list = (map, role) => [...map].map(([id, item]) => ({ userId: Number(id), name: item.name, role, groups: [...new Set(item.groups)] }));
  const contacts = [...list(await teachersFor(user.id), 'teacher'), ...list(students, 'student')];
  return { contacts: contacts.sort((a, b) => a.name.localeCompare(b.name, 'vi')) };
});

school('POST', '/api/tin-nhan', async ({ user, body }) => {
  rateLimit(`tin-mo:${user.id}`, 30, 60_000);
  const me = uid(user);
  const other = String(Number(body.userId) || 0);
  let pair = null;
  if (other !== me) {
    if ((await teachersFor(me)).has(other)) pair = { teacher_id: other, student_id: me };
    else if ((await isTeacher(user)) && (await studentsOf(me)).has(other)) pair = { teacher_id: me, student_id: other };
  }
  if (!pair) throw new HttpError(403, 'Bạn chỉ nhắn được với giáo viên hoặc học sinh trong lớp, khóa của mình.');
  if (!(await first('tn_threads', pair))) {
    const now = Date.now();
    await store.insert('tn_threads', { ...pair, last_text: '', last_at: now, teacher_unread: 0, student_unread: 0, created_at: now }, { ignore: 'teacher_id,student_id' });
  }
  return { id: Number((await first('tn_threads', pair)).id) };
});

school('GET', '/api/tin-nhan/:id', async ({ user, params, query }) => {
  const { thread, mine } = await participant(user, params.id);
  const after = Math.max(0, Math.floor(Number(query.get('sau')) || 0));
  const before = Math.max(0, Math.floor(Number(query.get('truoc')) || 0));
  const rows = await messagesOf(thread.id, { after, before });
  if (Number(thread[`${mine}_unread`])) {
    await store.update('tn_threads', { id: Number(thread.id) }, { [`${mine}_unread`]: 0 });
    await store.update('tb_notifications', { user_id: uid(user), link: `tin-nhan/${Number(thread.id)}`, read_at: null }, { read_at: Date.now() });
  }
  const messages = await withFiles(rows);
  const result = { messages };
  if (!after) result.more = rows.length === PAGE;
  // Lần gọi định kỳ chỉ lấy tin mới, không cần tính lại quyền.
  if (!after && !before) {
    const other = mine === 'teacher' ? thread.student_id : thread.teacher_id;
    Object.assign(result, {
      id: Number(thread.id), name: (await accounts([other])).get(other)?.name || GONE, role: otherSide(mine), canSend: await canSend(user, thread)
    });
  }
  return result;
});

school('POST', '/api/tin-nhan/:id', async ({ user, params, body }) => {
  rateLimit(`tin:${user.id}`, 30, 60_000);
  const { thread, mine } = await participant(user, params.id);
  if (!(await canSend(user, thread))) throw new HttpError(403, 'Hai người không còn chung lớp hoặc khóa nên không gửi được tin mới.');
  const text = block(body.body, 2000);
  const files = await freshFiles(user, 'tin', idList([body.fileId], 1));
  if (!text && !files.length) throw new HttpError(400, 'Hãy nhập tin nhắn hoặc chọn tệp.');
  await bindFiles(files, thread.id);
  const now = Date.now();
  const message = await store.insert('tn_messages', {
    thread_id: Number(thread.id), sender_id: uid(user), body: text, file_id: files.length ? Number(files[0].id) : 0, created_at: now
  });
  const preview = (text || (files[0].mime.startsWith('image/') ? '[Hình ảnh]' : `[Tệp] ${files[0].name}`)).replace(/\s+/g, ' ').slice(0, 80);
  const theirs = otherSide(mine);
  await store.update('tn_threads', { id: Number(thread.id) }, { last_text: preview, last_at: now, [`${theirs}_unread`]: Number(thread[`${theirs}_unread`]) + 1 });
  // Mỗi cuộc trò chuyện chỉ giữ một thông báo chưa đọc.
  const to = thread[`${theirs}_id`];
  const link = `tin-nhan/${Number(thread.id)}`;
  await store.remove('tb_notifications', { user_id: to, link, read_at: null });
  await notify([to], { kind: 'tin', title: `Tin nhắn mới từ ${user.name}`, body: preview, link });
  return { message: (await withFiles([message]))[0] };
});

/* ---------- Báo cáo ---------- */
school('POST', '/api/tin-nhan/:id/bao-cao', async ({ user, params, body }) => {
  rateLimit(`tin-bc:${user.id}`, 5, 3600_000);
  const { thread } = await participant(user, params.id);
  const reason = block(body.reason, 500);
  if (reason.length < 5) throw new HttpError(400, 'Hãy ghi ngắn gọn lý do báo cáo.');
  if (!(await first('tn_reports', { thread_id: Number(thread.id), reporter_id: uid(user), handled_at: null }))) {
    await store.insert('tn_reports', { thread_id: Number(thread.id), reporter_id: uid(user), reason, created_at: Date.now() });
    await notify(await adminIds(), { kind: 'bao_cao', title: 'Có cuộc trò chuyện bị báo cáo', body: reason, link: 'tin-nhan/bao-cao' });
  }
  return { ok: true };
});

school('GET', '/api/tin-nhan/bao-cao', async () => {
  const reports = await store.find('tn_reports', { handled_at: null }, { order: 'id desc', limit: 200 });
  const threads = new Map((await store.find('tn_threads', { id: reports.map((r) => Number(r.thread_id)) })).map((t) => [Number(t.id), t]));
  const names = await accounts([...threads.values()].flatMap((t) => [t.teacher_id, t.student_id]));
  const name = (id) => names.get(id)?.name || GONE;
  return {
    reports: reports.filter((r) => threads.has(Number(r.thread_id))).map((r) => {
      const t = threads.get(Number(r.thread_id));
      return { id: Number(r.id), teacher: name(t.teacher_id), student: name(t.student_id), reporter: name(r.reporter_id), reason: r.reason, at: Number(r.created_at) };
    })
  };
}, { admin: true });

school('GET', '/api/tin-nhan/bao-cao/:id', async ({ params }) => {
  const report = await first('tn_reports', { id: params.id, handled_at: null });
  const thread = report && (await first('tn_threads', { id: Number(report.thread_id) }));
  if (!thread) throw new HttpError(404, 'Không tìm thấy báo cáo.');
  const names = await accounts([thread.teacher_id, thread.student_id]);
  const messages = await withFiles(await messagesOf(thread.id, { limit: 200 }));
  return {
    id: Number(report.id), reason: report.reason,
    messages: messages.map((m) => ({ ...m, name: names.get(String(m.from))?.name || GONE }))
  };
}, { admin: true });

school('POST', '/api/tin-nhan/bao-cao/:id/xong', async ({ params }) => {
  const report = await first('tn_reports', { id: params.id, handled_at: null });
  await store.update('tn_reports', { id: params.id, handled_at: null }, { handled_at: Date.now() });
  // Xử lý xong, nếu một bên đã xóa tài khoản thì xóa hẳn cuộc trò chuyện đang giữ.
  const thread = report && (await first('tn_threads', { id: Number(report.thread_id) }));
  if (thread && [thread.teacher_id, thread.student_id].some((id) => id.startsWith('xoa:'))
    && !(await first('tn_reports', { thread_id: Number(thread.id), handled_at: null }))) await purgeThreads([Number(thread.id)]);
  return { ok: true };
}, { admin: true });
