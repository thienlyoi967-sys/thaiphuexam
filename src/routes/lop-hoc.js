// Lớp học: thầy cô tạo lớp, học sinh vào bằng mã, giao đề, xem điểm cả lớp.
// Chỉ quản trị viên cấp quyền "thầy cô". Thầy cô chỉ thấy tên và điểm bài được giao; không có nhắn tin.
// Bảng mới: lop_teachers, lop_classes, lop_members, lop_assignments (tệp supabase-cap-nhat.sql).
import crypto from 'node:crypto';
import { HttpError, rateLimit } from '../http.js';
import { db, get, all } from '../db.js';
import { hasSupabaseAuth, sbRequest } from '../supabase.js';
import { SUBJECTS } from '../ai.js';
import { notify } from '../notify.js';
import { pickIds, printable } from './luyen-tap.js';
import { api, store, FORMATS, buildPaper, paperById, startExam, settle, gradeExam, cleanAnswers } from './thi-thu.js';

if (!hasSupabaseAuth()) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS lop_teachers (user_id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
  CREATE TABLE IF NOT EXISTS lop_classes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, teacher_id TEXT NOT NULL, name TEXT NOT NULL, code TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS lop_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT, class_id INTEGER NOT NULL REFERENCES lop_classes(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL, name TEXT NOT NULL, joined_at INTEGER NOT NULL, UNIQUE(class_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS lop_assignments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, class_id INTEGER NOT NULL REFERENCES lop_classes(id) ON DELETE CASCADE,
    paper_id INTEGER NOT NULL REFERENCES thi_papers(id) ON DELETE CASCADE, title TEXT NOT NULL,
    due_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );`);
}

const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // bỏ các ký tự dễ nhầm
const MAX_CLASSES = 30;
const MAX_STUDENTS = 200;
const MAX_ASSIGNMENTS = 100;

async function userByEmail(email) {
  if (!hasSupabaseAuth()) return get('SELECT id, name, email FROM users WHERE email=?', email);
  const query = new URLSearchParams({ email: `eq.${email}`, select: 'id,name,email', limit: '1' });
  return (await sbRequest('users', { query: query.toString() }))?.[0];
}

export async function usersById(ids) {
  const list = ids.map(Number).filter(Number.isSafeInteger);
  if (!list.length) return [];
  if (!hasSupabaseAuth()) return all(`SELECT id, name, email, role FROM users WHERE id IN (${list.map(() => '?')})`, ...list);
  const query = new URLSearchParams({ id: `in.(${list.join(',')})`, select: 'id,name,email,role' });
  return (await sbRequest('users', { query: query.toString() })) || [];
}

export const isTeacher = async (user) => user.role === 'admin' || (await store.find('lop_teachers', { user_id: String(user.id) }, { limit: 1 })).length > 0;

export async function requireTeacher(user) {
  if (!(await isTeacher(user))) throw new HttpError(403, 'Tài khoản này chưa được cấp quyền thầy cô.');
}

const classById = async (id) => (await store.find('lop_classes', { id: Number(id) }, { limit: 1 }))[0];

async function ownedClass(user, id) {
  const room = await classById(id);
  if (!room || !(await isTeacher(user)) || (room.teacher_id !== String(user.id) && user.role !== 'admin')) throw new HttpError(404, 'Không tìm thấy lớp.');
  return room;
}

const membership = async (classId, user) => (await store.find('lop_members', { class_id: Number(classId), user_id: String(user.id) }, { limit: 1 }))[0];

/** Học sinh của lớp; người đã xóa tài khoản thì gỡ tên khỏi lớp. */
async function membersOf(classId) {
  const rows = await store.find('lop_members', { class_id: Number(classId) }, { order: 'name asc', limit: MAX_STUDENTS });
  const alive = new Set((await usersById(rows.map((r) => r.user_id))).map((u) => String(u.id)));
  for (const r of rows.filter((x) => !alive.has(x.user_id))) await store.remove('lop_members', { id: Number(r.id) });
  return rows.filter((r) => alive.has(r.user_id));
}

async function assignmentById(id) {
  const [item] = await store.find('lop_assignments', { id: Number(id) }, { limit: 1 });
  if (!item) throw new HttpError(404, 'Không tìm thấy bài được giao.');
  return item;
}

/* ---------- Trang chính ---------- */
api('GET', '/api/lop', async ({ user }) => {
  const uid = String(user.id);
  const teacher = await isTeacher(user);
  const mine = teacher ? await store.find('lop_classes', { teacher_id: uid }, { order: 'id desc' }) : [];
  const joinedRows = await store.find('lop_members', { user_id: uid }, { limit: 100 });
  const joined = await store.find('lop_classes', { id: joinedRows.map((r) => Number(r.class_id)) }, { order: 'id desc' });
  const ids = [...mine, ...joined].map((c) => Number(c.id));
  const [members, assignments] = await Promise.all([
    store.find('lop_members', { class_id: mine.map((c) => Number(c.id)) }, { select: 'class_id', limit: 10000 }),
    store.find('lop_assignments', { class_id: ids }, { limit: 10000 })
  ]);
  const attempts = await store.find('thi_attempts', { user_id: uid, assignment_id: assignments.map((a) => Number(a.id)) }, { select: 'assignment_id,submitted_at' });
  const done = new Set(attempts.filter((a) => a.submitted_at != null).map((a) => Number(a.assignment_id)));
  const teachers = new Map((await usersById([...new Set(joined.map((c) => c.teacher_id))])).map((u) => [String(u.id), u.name]));
  const inClass = (list, id) => list.filter((x) => Number(x.class_id) === Number(id));
  const result = {
    teacher, admin: user.role === 'admin',
    teaching: mine.map((c) => ({ id: Number(c.id), name: c.name, code: c.code, students: inClass(members, c.id).length, assignments: inClass(assignments, c.id).length })),
    joined: joined.map((c) => ({
      id: Number(c.id), name: c.name, teacher: teachers.get(c.teacher_id) || '',
      todo: inClass(assignments, c.id).filter((a) => !done.has(Number(a.id)) && (!Number(a.due_at) || Number(a.due_at) > Date.now())).length
    }))
  };
  if (user.role === 'admin') {
    const rows = await store.find('lop_teachers', {}, { order: 'created_at desc' });
    const accounts = new Map((await usersById(rows.map((r) => r.user_id))).map((u) => [String(u.id), u]));
    result.teachers = rows.filter((r) => accounts.has(r.user_id)).map((r) => ({ id: Number(r.user_id), name: accounts.get(r.user_id).name, email: accounts.get(r.user_id).email }));
  }
  return result;
});

/* ---------- Cấp quyền thầy cô (chỉ quản trị viên) ---------- */
api('POST', '/api/lop/giao-vien', async ({ body }) => {
  const email = String(body.email || '').trim().toLowerCase().slice(0, 254);
  const found = email && (await userByEmail(email));
  if (!found) throw new HttpError(404, 'Chưa có tài khoản nào dùng email này. Thầy cô cần đăng ký trước.');
  await store.insert('lop_teachers', { user_id: String(found.id), name: found.name, created_at: Date.now() }, { ignore: 'user_id' });
  return { ok: true, name: found.name };
}, { admin: true });

api('DELETE', '/api/lop/giao-vien/:id', async ({ params }) => {
  await store.remove('lop_teachers', { user_id: String(params.id) });
  return { ok: true };
}, { admin: true });

/* ---------- Lớp ---------- */
api('POST', '/api/lop', async ({ user, body }) => {
  await requireTeacher(user);
  rateLimit(`lop-tao:${user.id}`, 6, 60_000);
  const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (name.length < 2) throw new HttpError(400, 'Hãy đặt tên lớp.');
  if ((await store.find('lop_classes', { teacher_id: String(user.id) }, { select: 'id' })).length >= MAX_CLASSES) throw new HttpError(400, 'Bạn đã có quá nhiều lớp. Hãy xóa bớt lớp cũ.');
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = Array.from({ length: 6 }, () => CODE_CHARS[crypto.randomInt(CODE_CHARS.length)]).join('');
    const room = await store.insert('lop_classes', { teacher_id: String(user.id), name, code, created_at: Date.now() }, { ignore: 'code' });
    if (room) return { id: Number(room.id), code };
  }
  throw new HttpError(503, 'Chưa tạo được mã lớp. Hãy thử lại.');
});

api('POST', '/api/lop/vao', async ({ user, body, ip }) => {
  rateLimit(`lop-vao:${user.id}`, 6, 60_000);
  rateLimit(`lop-vao-ip:${ip}`, 1000, 3600_000); // cả trường có thể chung một mạng
  const code = String(body.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const [room] = code.length === 6 ? await store.find('lop_classes', { code }, { limit: 1 }) : [];
  if (!room) throw new HttpError(404, 'Không có lớp nào dùng mã này. Hãy hỏi lại thầy cô.');
  if (room.teacher_id === String(user.id)) throw new HttpError(400, 'Đây là lớp của chính bạn.');
  if (!(await membership(room.id, user))) {
    if ((await store.find('lop_members', { class_id: Number(room.id) }, { select: 'id' })).length >= MAX_STUDENTS) throw new HttpError(400, 'Lớp đã đủ người.');
    await store.insert('lop_members', { class_id: Number(room.id), user_id: String(user.id), name: String(user.name).slice(0, 80), joined_at: Date.now() }, { ignore: 'class_id,user_id' });
  }
  return { id: Number(room.id) };
});

api('GET', '/api/lop/:id', async ({ user, params }) => {
  const room = await classById(params.id);
  const owner = room && (room.teacher_id === String(user.id) || user.role === 'admin') && (await isTeacher(user));
  if (!room || (!owner && !(await membership(room.id, user)))) throw new HttpError(404, 'Không tìm thấy lớp.');
  const assignments = await store.find('lop_assignments', { class_id: Number(room.id) }, { order: 'id desc', limit: MAX_ASSIGNMENTS });
  const ids = assignments.map((a) => Number(a.id));
  const basic = (a) => ({ id: Number(a.id), title: a.title, dueAt: Number(a.due_at), createdAt: Number(a.created_at) });

  if (owner) {
    const members = await membersOf(room.id);
    const inRoom = new Set(members.map((m) => m.user_id));
    const attempts = (await store.find('thi_attempts', { assignment_id: ids }, { select: 'assignment_id,user_id,submitted_at,score', limit: MAX_STUDENTS * MAX_ASSIGNMENTS }))
      .filter((a) => a.submitted_at != null && inRoom.has(a.user_id));
    return {
      role: 'teacher', id: Number(room.id), name: room.name, code: room.code,
      members: members.map((m) => ({ id: Number(m.id), name: m.name, joinedAt: Number(m.joined_at) })),
      assignments: assignments.map((a) => {
        const scores = attempts.filter((x) => Number(x.assignment_id) === Number(a.id)).map((x) => Number(x.score));
        return { ...basic(a), done: scores.length, average: scores.length ? Math.round((scores.reduce((s, x) => s + x, 0) / scores.length) * 100) / 100 : null };
      })
    };
  }

  const attempts = await store.find('thi_attempts', { user_id: String(user.id), assignment_id: ids }, { select: 'id,assignment_id,submitted_at,score,deadline' });
  const papers = new Map((await store.find('thi_papers', { id: assignments.map((a) => Number(a.paper_id)) }, { select: 'id,minutes,subject' })).map((p) => [Number(p.id), p]));
  const [teacher] = await usersById([room.teacher_id]);
  return {
    role: 'student', id: Number(room.id), name: room.name, teacher: teacher?.name || '',
    assignments: assignments.map((a) => {
      const mine = attempts.find((x) => Number(x.assignment_id) === Number(a.id));
      const done = mine && (mine.submitted_at != null || Date.now() > Number(mine.deadline) + 90_000);
      return {
        ...basic(a), minutes: Number(papers.get(Number(a.paper_id))?.minutes) || 0, attemptId: mine ? Number(mine.id) : null,
        status: done ? 'done' : mine ? 'doing' : Number(a.due_at) && Date.now() >= Number(a.due_at) ? 'late' : 'new',
        score: mine?.submitted_at != null ? Number(mine.score) : null
      };
    })
  };
});

api('DELETE', '/api/lop/:id', async ({ user, params }) => {
  const room = await ownedClass(user, params.id);
  await store.remove('lop_assignments', { class_id: Number(room.id) });
  await store.remove('lop_members', { class_id: Number(room.id) });
  await store.remove('lop_classes', { id: Number(room.id) });
  return { ok: true };
});

api('DELETE', '/api/lop/:id/hs/:member', async ({ user, params }) => {
  const room = await ownedClass(user, params.id);
  await store.remove('lop_members', { id: params.member, class_id: Number(room.id) });
  return { ok: true };
});

api('POST', '/api/lop/:id/roi', async ({ user, params }) => {
  await store.remove('lop_members', { class_id: params.id, user_id: String(user.id) });
  return { ok: true };
});

/* ---------- Soạn đề và giao bài ---------- */
const preview = (paper) => ({
  paperId: Number(paper.id), title: paper.title, subject: paper.subject, grade: Number(paper.grade), kind: paper.kind, minutes: Number(paper.minutes),
  questions: paper.data.questions.map((q) => ({
    part: q.part, question: q.question, answer: q.answer, explanation: q.explanation,
    ...(q.options ? { options: q.options } : {}), ...(q.statements ? { statements: q.statements } : {})
  }))
});

api('POST', '/api/lop/:id/de', async ({ user, params, body }) => {
  await ownedClass(user, params.id);
  rateLimit(`lop-de:${user.id}`, 6, 60_000);
  if (body.kind === 'thpt') {
    return preview(await buildPaper(user, String(body.subject), { fresh: Boolean(body.fresh), limit: 15 }));
  }
  const picked = await pickIds(user, body);
  const quiz = await printable(picked.subject, picked.grade, picked.topic, picked.ids);
  const questions = quiz.questions.map((q) => ({ part: 1, ref: q.id, question: q.question, options: q.options, answer: q.correct, explanation: q.explanation }));
  return preview(await store.insert('thi_papers', {
    subject: picked.subject, grade: picked.grade, kind: 'tracnghiem',
    title: `${SUBJECTS[picked.subject]} lớp ${picked.grade}${picked.topic ? ` – ${picked.topic}` : ''}`,
    data: { questions }, minutes: Math.ceil(questions.length * 1.5), created_by: String(user.id), shared: false, hidden: false, created_at: Date.now()
  }));
});

/** Đề riêng của thầy cô, chưa giao cho lớp nào thì còn sửa được. */
async function draft(user, paperId) {
  const paper = await paperById(paperId);
  if (!paper || paper.shared || (paper.created_by !== String(user.id) && user.role !== 'admin')) throw new HttpError(404, 'Không tìm thấy đề.');
  return paper;
}

api('POST', '/api/lop/:id/bo-cau', async ({ user, params, body }) => {
  await ownedClass(user, params.id);
  const paper = await draft(user, body.paperId);
  if ((await store.find('lop_assignments', { paper_id: Number(paper.id) }, { limit: 1 })).length) throw new HttpError(400, 'Đề đã giao thì không sửa được.');
  const questions = [...paper.data.questions];
  const index = Number(body.index);
  const bad = questions[index];
  if (!bad) throw new HttpError(400, 'Không tìm thấy câu cần bỏ.');
  if (paper.kind === 'thpt') {
    // Thay bằng câu khác cùng phần để đề vẫn đúng cấu trúc, rồi loại câu hỏng khỏi kho.
    const used = new Set(questions.map((q) => q.ref));
    const spare = (await store.find('thi_questions', { subject: paper.subject, part: bad.part }, { order: 'id desc', limit: 200 })).filter((r) => !used.has(Number(r.id)));
    if (!spare.length) throw new HttpError(400, 'Kho chưa có câu thay thế. Hãy soạn đề mới với ô "Thêm câu mới bằng AI".');
    const next = spare[crypto.randomInt(spare.length)];
    questions[index] = { ...next.data, part: bad.part, ref: Number(next.id) };
    await store.remove('thi_questions', { id: Number(bad.ref) });
  } else {
    if (questions.length <= 1) throw new HttpError(400, 'Đề phải còn ít nhất một câu.');
    questions.splice(index, 1);
  }
  const minutes = paper.kind === 'thpt' ? FORMATS[paper.subject].minutes : Math.ceil(questions.length * 1.5);
  await store.update('thi_papers', { id: Number(paper.id) }, { data: { questions }, minutes });
  return preview({ ...paper, data: { questions }, minutes });
});

api('POST', '/api/lop/:id/giao', async ({ user, params, body }) => {
  const room = await ownedClass(user, params.id);
  const paper = await draft(user, body.paperId);
  const dueAt = Math.round(Number(body.dueAt)) || 0;
  if (dueAt && (dueAt < Date.now() + 60_000 || dueAt > Date.now() + 366 * 86_400_000)) throw new HttpError(400, 'Hạn nộp phải ở tương lai và trong vòng một năm.');
  if ((await store.find('lop_assignments', { class_id: Number(room.id) }, { select: 'id' })).length >= MAX_ASSIGNMENTS) throw new HttpError(400, 'Lớp đã có quá nhiều bài. Hãy xóa bớt bài cũ.');
  const title = String(body.title || '').replace(/\s+/g, ' ').trim().slice(0, 80) || paper.title;
  const item = await store.insert('lop_assignments', { class_id: Number(room.id), paper_id: Number(paper.id), title, due_at: dueAt, created_at: Date.now() });
  const members = await store.find('lop_members', { class_id: Number(room.id) }, { select: 'user_id' });
  await notify(members.map((m) => m.user_id), { kind: 'bai_moi', title: `Đề mới: ${title}`, body: `Lớp ${room.name}`, link: `lop-hoc/${Number(room.id)}` });
  return { id: Number(item.id) };
});

api('DELETE', '/api/lop/bai/:id', async ({ user, params }) => {
  const item = await assignmentById(params.id);
  await ownedClass(user, item.class_id);
  await store.remove('lop_assignments', { id: Number(item.id) });
  return { ok: true };
});

api('POST', '/api/lop/bai/:id/lam', async ({ user, params }) => {
  const item = await assignmentById(params.id);
  if (!(await membership(item.class_id, user))) throw new HttpError(404, 'Không tìm thấy bài được giao.');
  const paper = await paperById(item.paper_id);
  if (!paper) throw new HttpError(404, 'Không tìm thấy đề.');
  return startExam(user, paper, { assignmentId: Number(item.id), dueAt: Number(item.due_at) });
});

api('GET', '/api/lop/bai/:id/ket-qua', async ({ user, params }) => {
  const item = await assignmentById(params.id);
  const room = await ownedClass(user, item.class_id);
  const paper = await paperById(item.paper_id);
  if (!paper) throw new HttpError(404, 'Không tìm thấy đề.');
  const members = await membersOf(room.id);
  const found = await store.find('thi_attempts', { assignment_id: Number(item.id) }, { limit: MAX_STUDENTS * 2 });
  const attempts = new Map();
  for (const a of found) attempts.set(a.user_id, await settle(a, paper));
  const submitted = members.map((m) => attempts.get(m.user_id)).filter((a) => a && a.submitted_at != null);
  const graded = submitted.map((a) => gradeExam(paper, cleanAnswers(paper, a.answers)).items);
  const hardest = paper.data.questions
    .map((q, i) => ({ part: q.part, number: paper.data.questions.slice(0, i + 1).filter((x) => x.part === q.part).length, question: q.question, wrong: graded.filter((g) => g[i].points < g[i].max).length }))
    .filter((x) => x.wrong)
    .sort((a, b) => b.wrong - a.wrong)
    .slice(0, 5)
    .map((x) => ({ ...x, percent: Math.round((x.wrong / graded.length) * 100) }));
  return {
    classId: Number(room.id), className: room.name, title: item.title, dueAt: Number(item.due_at), kind: paper.kind,
    average: submitted.length ? Math.round((submitted.reduce((s, a) => s + Number(a.score), 0) / submitted.length) * 100) / 100 : null,
    rows: members.map((m) => {
      const a = attempts.get(m.user_id);
      return {
        name: m.name, status: !a ? 'new' : a.submitted_at != null ? 'done' : 'doing',
        score: a?.submitted_at != null ? Number(a.score) : null, at: a?.submitted_at != null ? Number(a.submitted_at) : null
      };
    }),
    hardest
  };
});
