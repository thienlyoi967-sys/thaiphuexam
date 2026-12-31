// Xác thực giáo viên, khóa học và giấy khen.
// Đăng ký xong dùng web bình thường; quyền giáo viên chỉ có sau khi quản trị viên duyệt.
// Bảng mới: kh_teacher_requests, kh_courses, kh_lessons, kh_enrollments, kh_notices, kh_certificates (tệp supabase-cap-nhat.sql).
import crypto from 'node:crypto';
import { HttpError, rateLimit } from '../http.js';
import { db } from '../db.js';
import { hasSupabaseAuth } from '../supabase.js';
import { SUBJECTS } from '../ai.js';
import { parseImage } from './common.js';
import { api, store } from './thi-thu.js';
import { isTeacher, requireTeacher, usersById } from './lop-hoc.js';

if (!hasSupabaseAuth()) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS kh_teacher_requests (
    user_id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', school TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, decided_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS kh_courses (
    id INTEGER PRIMARY KEY AUTOINCREMENT, teacher_id TEXT NOT NULL, title TEXT NOT NULL, subject TEXT NOT NULL,
    grade INTEGER NOT NULL DEFAULT 0, description TEXT NOT NULL DEFAULT '', cover TEXT, cover_v INTEGER NOT NULL DEFAULT 0,
    published INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS kh_lessons (
    id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL REFERENCES kh_courses(id) ON DELETE CASCADE,
    title TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS kh_enrollments (
    id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL REFERENCES kh_courses(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL, name TEXT NOT NULL, done TEXT NOT NULL DEFAULT '[]', rating INTEGER, joined_at INTEGER NOT NULL,
    UNIQUE(course_id, user_id)
  );
  CREATE TABLE IF NOT EXISTS kh_notices (
    id INTEGER PRIMARY KEY AUTOINCREMENT, course_id INTEGER NOT NULL REFERENCES kh_courses(id) ON DELETE CASCADE,
    body TEXT NOT NULL, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS kh_certificates (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, teacher_id TEXT NOT NULL, course_id INTEGER NOT NULL DEFAULT 0,
    student_name TEXT NOT NULL, course_title TEXT NOT NULL, teacher_name TEXT NOT NULL, token TEXT NOT NULL UNIQUE,
    issued_at INTEGER NOT NULL, revoked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );`);
}

const MAX_COURSES = 50;
const MAX_LESSONS = 100;
const MAX_NOTICES = 100;
const MAX_LEARNERS = 2000;
const MAX_RECIPIENTS = 100;
const COVER_BYTES = 160 * 1024;
const COURSE_COLS = 'id,teacher_id,title,subject,grade,description,cover_v,published,created_at';

const oneLine = (value, max) => String(value ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().slice(0, max);
const first = async (table, where, options = {}) => (await store.find(table, where, { ...options, limit: 1 }))[0];
const uid = (user) => String(user.id);
const teacherIds = async (ids) => new Set((await store.find('lop_teachers', { user_id: ids })).map((r) => r.user_id));
const accounts = async (ids) => new Map((await usersById([...new Set(ids)])).map((u) => [String(u.id), u]));

/* ---------- Xác thực giáo viên ---------- */
api('GET', '/api/giao-vien', async ({ user }) => {
  const teacher = await isTeacher(user);
  const request = await first('kh_teacher_requests', { user_id: uid(user) });
  const certs = await store.find('kh_certificates', { user_id: uid(user), revoked: false }, { select: 'id', limit: 1000 });
  const result = {
    teacher, admin: user.role === 'admin',
    status: teacher ? 'approved' : request && request.status !== 'approved' ? request.status : 'none',
    school: request?.school || '', subject: request?.subject || '',
    certs: certs.length, latestCert: certs.reduce((max, c) => Math.max(max, Number(c.id)), 0)
  };
  if (user.role === 'admin') result.pending = (await store.find('kh_teacher_requests', { status: 'pending' }, { select: 'user_id' })).length;
  return result;
});

api('POST', '/api/giao-vien/yeu-cau', async ({ user, body }) => {
  rateLimit(`gv-yeu-cau:${user.id}`, 5, 3600_000);
  if (await isTeacher(user)) return { status: 'approved' };
  const school = oneLine(body.school, 120);
  const subject = oneLine(body.subject, 60);
  if (school.length < 2) throw new HttpError(400, 'Hãy ghi tên trường hoặc nơi bạn đang dạy.');
  if (subject.length < 2) throw new HttpError(400, 'Hãy ghi môn bạn dạy.');
  const data = { name: oneLine(user.name, 80), school, subject, status: 'pending', created_at: Date.now(), decided_at: null };
  if (!(await store.update('kh_teacher_requests', { user_id: uid(user) }, data))) {
    await store.insert('kh_teacher_requests', { user_id: uid(user), ...data }, { ignore: 'user_id' });
  }
  return { status: 'pending' };
});

api('GET', '/api/giao-vien/danh-sach', async () => {
  const requests = await store.find('kh_teacher_requests', {}, { order: 'created_at desc' });
  const teachers = await store.find('lop_teachers', {}, { order: 'created_at desc' });
  const users = await accounts([...requests, ...teachers].map((r) => r.user_id));
  const info = new Map(requests.map((r) => [r.user_id, r]));
  const person = (r) => ({
    id: Number(r.user_id), name: users.get(r.user_id).name, email: users.get(r.user_id).email,
    school: info.get(r.user_id)?.school || '', subject: info.get(r.user_id)?.subject || ''
  });
  const approved = new Set(teachers.map((t) => t.user_id));
  return {
    requests: requests.filter((r) => r.status === 'pending' && users.has(r.user_id) && !approved.has(r.user_id)).map((r) => ({ ...person(r), at: Number(r.created_at) })),
    teachers: teachers.filter((r) => users.has(r.user_id)).map((r) => ({ ...person(r), at: Number(r.created_at) }))
  };
}, { admin: true });

api('POST', '/api/giao-vien/:id/duyet', async ({ params, body }) => {
  const id = String(params.id);
  const account = (await usersById([id]))[0];
  if (!account || !(await first('kh_teacher_requests', { user_id: id }))) throw new HttpError(404, 'Không tìm thấy yêu cầu.');
  const approve = body.approve === true;
  if (approve) await store.insert('lop_teachers', { user_id: id, name: account.name, created_at: Date.now() }, { ignore: 'user_id' });
  await store.update('kh_teacher_requests', { user_id: id }, { status: approve ? 'approved' : 'rejected', decided_at: Date.now() });
  return { ok: true };
}, { admin: true });

api('POST', '/api/giao-vien/:id/thu-hoi', async ({ params, body }) => {
  const id = String(params.id);
  await store.remove('lop_teachers', { user_id: id });
  await store.update('kh_teacher_requests', { user_id: id }, { status: 'rejected', decided_at: Date.now() });
  if (body.certificates === true) await store.update('kh_certificates', { teacher_id: id }, { revoked: true });
  return { ok: true };
}, { admin: true });

/* ---------- Khóa học ---------- */
const courseById = (id, select = COURSE_COLS) => first('kh_courses', { id: Number(id) }, { select });
const enrollment = (courseId, user) => first('kh_enrollments', { course_id: Number(courseId), user_id: uid(user) });
const coverUrl = (c) => (Number(c.cover_v) ? `/api/khoa-hoc/anh/${c.id}?v=${c.cover_v}` : null);

/** Chỉ hiện khóa học của giáo viên còn được duyệt (hoặc của quản trị viên). */
async function teachersOf(courses) {
  const ids = [...new Set(courses.map((c) => c.teacher_id))];
  const [users, verified] = await Promise.all([accounts(ids), teacherIds(ids)]);
  return new Map(ids.filter((id) => users.has(id) && (verified.has(id) || users.get(id).role === 'admin')).map((id) => [id, users.get(id).name]));
}

async function countsFor(courseIds) {
  const rows = await store.find('kh_enrollments', { course_id: courseIds }, { select: 'course_id,user_id,rating', limit: 50_000 });
  const map = new Map(courseIds.map((id) => [id, { students: 0, sum: 0, ratings: 0, users: [] }]));
  for (const r of rows) {
    const item = map.get(Number(r.course_id));
    if (!item) continue;
    item.students++;
    item.users.push(r.user_id);
    if (Number(r.rating)) { item.sum += Number(r.rating); item.ratings++; }
  }
  return map;
}

const average = (sum, n) => (n ? Math.round((sum / n) * 10) / 10 : null);
const card = (c, counts) => ({
  id: Number(c.id), title: c.title, subject: c.subject, grade: Number(c.grade), description: c.description, cover: coverUrl(c),
  published: c.published, createdAt: Number(c.created_at),
  students: counts?.students || 0, ratings: counts?.ratings || 0, rating: average(counts?.sum, counts?.ratings)
});

async function ownedCourse(user, id) {
  const course = await courseById(id);
  const allowed = course && (user.role === 'admin' || (course.teacher_id === uid(user) && (await isTeacher(user))));
  if (!allowed) throw new HttpError(404, 'Không tìm thấy khóa học.');
  return course;
}

/** Khóa học người này được xem, kèm vai trò: owner, student hoặc visitor. */
async function visibleCourse(user, id) {
  const course = await courseById(id);
  if (course) {
    const teacher = (await teachersOf([course])).get(course.teacher_id);
    const mine = await enrollment(id, user);
    const owner = user.role === 'admin' || (course.teacher_id === uid(user) && teacher !== undefined);
    if (owner || (teacher !== undefined && (course.published || mine))) {
      return { course, teacher: teacher || '', mine, role: mine ? 'student' : owner ? 'owner' : 'visitor', owner };
    }
  }
  throw new HttpError(404, 'Không tìm thấy khóa học.');
}

api('GET', '/api/khoa-hoc', async ({ user }) => {
  const joined = new Set((await store.find('kh_enrollments', { user_id: uid(user) }, { select: 'course_id' })).map((r) => Number(r.course_id)));
  const [open, mine] = await Promise.all([
    store.find('kh_courses', { published: true }, { select: COURSE_COLS, order: 'id desc', limit: 300 }),
    store.find('kh_courses', { id: [...joined] }, { select: COURSE_COLS, order: 'id desc' })
  ]);
  const courses = [...new Map([...mine, ...open].map((c) => [Number(c.id), c])).values()].sort((a, b) => b.id - a.id);
  const teachers = await teachersOf(courses);
  const shown = courses.filter((c) => teachers.has(c.teacher_id));
  const counts = await countsFor(shown.map((c) => Number(c.id)));
  return {
    teacher: await isTeacher(user),
    courses: shown.map((c) => ({
      ...card(c, counts.get(Number(c.id))), teacher: teachers.get(c.teacher_id),
      enrolled: joined.has(Number(c.id)), own: c.teacher_id === uid(user)
    }))
  };
});

api('GET', '/api/khoa-hoc/anh/:id', async ({ res, params }) => {
  const row = await first('kh_courses', { id: params.id }, { select: 'cover' });
  const m = /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(row?.cover || '');
  if (!m) throw new HttpError(404, 'Không có ảnh.');
  const buffer = Buffer.from(m[2], 'base64');
  res.statusCode = 200;
  res.setHeader('Content-Type', m[1]);
  res.setHeader('Cache-Control', 'private, max-age=604800');
  res.setHeader('Content-Length', buffer.length);
  res.end(buffer);
});

function courseFields(body) {
  const title = oneLine(body.title, 90);
  if (title.length < 3) throw new HttpError(400, 'Tên khóa học cần ít nhất 3 ký tự.');
  const subject = Object.hasOwn(SUBJECTS, body.subject) && body.subject !== 'auto' ? body.subject : 'other';
  const grade = Number.isInteger(Number(body.grade)) && Number(body.grade) >= 0 && Number(body.grade) <= 12 ? Number(body.grade) : 0;
  const description = String(body.description ?? '').normalize('NFC').trim().slice(0, 600);
  const fields = { title, subject, grade, description, published: body.published !== false, updated_at: Date.now() };
  if (body.cover === null) Object.assign(fields, { cover: null, cover_v: 0 });
  else if (body.cover) {
    parseImage(body.cover, COVER_BYTES);
    Object.assign(fields, { cover: String(body.cover), cover_v: Date.now() });
  }
  return fields;
}

api('POST', '/api/khoa-hoc', async ({ user, body }) => {
  await requireTeacher(user);
  rateLimit(`kh-tao:${user.id}`, 8, 60_000);
  const fields = courseFields(body);
  if ((await store.find('kh_courses', { teacher_id: uid(user) }, { select: 'id' })).length >= MAX_COURSES) {
    throw new HttpError(400, 'Bạn đã có quá nhiều khóa học. Hãy xóa bớt khóa cũ.');
  }
  const course = await store.insert('kh_courses', { teacher_id: uid(user), ...fields, created_at: Date.now() });
  return { id: Number(course.id) };
}, { bodyLimit: 400 * 1024 });

api('PATCH', '/api/khoa-hoc/:id', async ({ user, params, body }) => {
  await ownedCourse(user, params.id);
  rateLimit(`kh-sua:${user.id}`, 30, 60_000);
  await store.update('kh_courses', { id: params.id }, courseFields(body));
  return { ok: true };
}, { bodyLimit: 400 * 1024 });

api('DELETE', '/api/khoa-hoc/:id', async ({ user, params }) => {
  await ownedCourse(user, params.id);
  await store.remove('kh_courses', { id: params.id }); // bài học, học viên, thông báo xóa theo
  return { ok: true };
});

api('GET', '/api/khoa-hoc/:id', async ({ user, params }) => {
  const { course, teacher, mine, role, owner } = await visibleCourse(user, params.id);
  const id = Number(course.id);
  const open = role !== 'visitor';
  const [lessons, counts, notices] = await Promise.all([
    store.find('kh_lessons', { course_id: id }, { select: open ? 'id,title,content,link,position' : 'id,title,position', order: 'position asc', limit: MAX_LESSONS }),
    countsFor([id]),
    open ? store.find('kh_notices', { course_id: id }, { order: 'id desc', limit: 20 }) : []
  ]);
  const done = new Set((mine?.done || []).map(Number));
  return {
    ...card(course, counts.get(id)), teacher, role, manage: owner,
    lessons: lessons.map((l) => ({ id: Number(l.id), title: l.title, ...(open ? { content: l.content, link: l.link, done: done.has(Number(l.id)) } : {}) })),
    notices: notices.map((n) => ({ body: n.body, at: Number(n.created_at) })),
    myRating: mine ? Number(mine.rating) || 0 : 0
  };
});

api('POST', '/api/khoa-hoc/:id/dang-ky', async ({ user, params }) => {
  rateLimit(`kh-dk:${user.id}`, 15, 60_000);
  const { course, mine } = await visibleCourse(user, params.id);
  if (course.teacher_id === uid(user)) throw new HttpError(400, 'Đây là khóa học của chính bạn.');
  if (!mine) {
    if ((await store.find('kh_enrollments', { course_id: params.id }, { select: 'id', limit: MAX_LEARNERS })).length >= MAX_LEARNERS) throw new HttpError(400, 'Khóa học đã đủ người.');
    await store.insert('kh_enrollments', { course_id: params.id, user_id: uid(user), name: oneLine(user.name, 80), done: [], joined_at: Date.now() }, { ignore: 'course_id,user_id' });
  }
  return { ok: true };
});

api('POST', '/api/khoa-hoc/:id/roi', async ({ user, params }) => {
  await store.remove('kh_enrollments', { course_id: params.id, user_id: uid(user) });
  return { ok: true };
});

async function learner(user, courseId) {
  const { mine } = await visibleCourse(user, courseId);
  if (!mine) throw new HttpError(403, 'Bạn chưa đăng ký khóa học này.');
  return mine;
}

api('POST', '/api/khoa-hoc/:id/tien-do', async ({ user, params, body }) => {
  rateLimit(`kh-td:${user.id}`, 60, 60_000);
  const mine = await learner(user, params.id);
  const lessons = (await store.find('kh_lessons', { course_id: params.id }, { select: 'id', limit: MAX_LESSONS })).map((l) => Number(l.id));
  const lessonId = Number(body.lessonId);
  if (!lessons.includes(lessonId)) throw new HttpError(404, 'Không tìm thấy bài học.');
  const done = new Set((mine.done || []).map(Number).filter((x) => lessons.includes(x)));
  if (body.done === false) done.delete(lessonId);
  else done.add(lessonId);
  await store.update('kh_enrollments', { id: Number(mine.id) }, { done: [...done] });
  return { done: done.size, total: lessons.length };
});

api('POST', '/api/khoa-hoc/:id/danh-gia', async ({ user, params, body }) => {
  rateLimit(`kh-dg:${user.id}`, 10, 60_000);
  const mine = await learner(user, params.id);
  const rating = Number(body.rating);
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new HttpError(400, 'Đánh giá từ 1 đến 5 sao.');
  await store.update('kh_enrollments', { id: Number(mine.id) }, { rating });
  return { ok: true };
});

/* ---------- Bài giảng và thông báo của khóa ---------- */
function lessonFields(body) {
  const title = oneLine(body.title, 120);
  if (title.length < 2) throw new HttpError(400, 'Hãy đặt tên bài học.');
  const content = String(body.content ?? '').normalize('NFC').trim();
  if (content.length > 20_000) throw new HttpError(400, 'Nội dung bài quá dài (tối đa 20.000 ký tự).');
  let link = String(body.link ?? '').trim();
  if (link) {
    let url;
    try { url = new URL(link); } catch { url = null; }
    if (url?.protocol !== 'https:' || link.length > 500) throw new HttpError(400, 'Liên kết phải bắt đầu bằng https://');
    link = url.href;
  }
  if (!content && !link) throw new HttpError(400, 'Hãy nhập nội dung hoặc dán liên kết tài liệu.');
  return { title, content, link };
}

api('POST', '/api/khoa-hoc/:id/bai', async ({ user, params, body }) => {
  await ownedCourse(user, params.id);
  rateLimit(`kh-bai:${user.id}`, 30, 60_000);
  const fields = lessonFields(body);
  const existing = await store.find('kh_lessons', { course_id: params.id }, { select: 'position', limit: MAX_LESSONS });
  if (existing.length >= MAX_LESSONS) throw new HttpError(400, 'Khóa học đã có quá nhiều bài.');
  const position = existing.reduce((max, l) => Math.max(max, Number(l.position)), 0) + 1;
  const lesson = await store.insert('kh_lessons', { course_id: params.id, ...fields, position, created_at: Date.now() });
  return { id: Number(lesson.id) };
});

async function ownedLesson(user, id) {
  const lesson = await first('kh_lessons', { id: Number(id) });
  if (!lesson) throw new HttpError(404, 'Không tìm thấy bài học.');
  await ownedCourse(user, lesson.course_id);
  return lesson;
}

api('PATCH', '/api/khoa-hoc/bai/:id', async ({ user, params, body }) => {
  await ownedLesson(user, params.id);
  rateLimit(`kh-bai:${user.id}`, 30, 60_000);
  await store.update('kh_lessons', { id: params.id }, lessonFields(body));
  return { ok: true };
});

api('DELETE', '/api/khoa-hoc/bai/:id', async ({ user, params }) => {
  await ownedLesson(user, params.id);
  await store.remove('kh_lessons', { id: params.id });
  return { ok: true };
});

api('POST', '/api/khoa-hoc/bai/:id/chuyen', async ({ user, params, body }) => {
  const lesson = await ownedLesson(user, params.id);
  const lessons = await store.find('kh_lessons', { course_id: Number(lesson.course_id) }, { select: 'id,position', order: 'position asc', limit: MAX_LESSONS });
  const index = lessons.findIndex((l) => Number(l.id) === params.id);
  const other = lessons[index + (body.up === true ? -1 : 1)];
  if (other) {
    await store.update('kh_lessons', { id: params.id }, { position: Number(other.position) });
    await store.update('kh_lessons', { id: Number(other.id) }, { position: Number(lesson.position) });
  }
  return { ok: true };
});

api('POST', '/api/khoa-hoc/:id/thong-bao', async ({ user, params, body }) => {
  await ownedCourse(user, params.id);
  rateLimit(`kh-tb:${user.id}`, 10, 60_000);
  const text = String(body.body ?? '').normalize('NFC').trim().slice(0, 1000);
  if (text.length < 2) throw new HttpError(400, 'Hãy nhập nội dung thông báo.');
  if ((await store.find('kh_notices', { course_id: params.id }, { select: 'id', limit: MAX_NOTICES })).length >= MAX_NOTICES) throw new HttpError(400, 'Đã đủ số thông báo. Hãy xóa bớt thông báo cũ.');
  await store.insert('kh_notices', { course_id: params.id, body: text, created_at: Date.now() });
  return { ok: true };
});

api('DELETE', '/api/khoa-hoc/thong-bao/:id', async ({ user, params }) => {
  const notice = await first('kh_notices', { id: params.id });
  if (!notice) throw new HttpError(404, 'Không tìm thấy thông báo.');
  await ownedCourse(user, notice.course_id);
  await store.remove('kh_notices', { id: params.id });
  return { ok: true };
});

/* ---------- Bảng điều khiển giáo viên ---------- */
api('GET', '/api/giang-day', async ({ user }) => {
  await requireTeacher(user);
  const courses = await store.find('kh_courses', { teacher_id: uid(user) }, { select: COURSE_COLS, order: 'id desc' });
  const ids = courses.map((c) => Number(c.id));
  const [counts, lessons, classes] = await Promise.all([
    countsFor(ids),
    store.find('kh_lessons', { course_id: ids }, { select: 'course_id', limit: MAX_COURSES * MAX_LESSONS }),
    store.find('lop_classes', { teacher_id: uid(user) }, { order: 'id desc' })
  ]);
  const members = await store.find('lop_members', { class_id: classes.map((c) => Number(c.id)) }, { select: 'class_id', limit: 10_000 });
  const all = [...counts.values()];
  return {
    courses: courses.map((c) => ({ ...card(c, counts.get(Number(c.id))), lessons: lessons.filter((l) => Number(l.course_id) === Number(c.id)).length })),
    stats: {
      courses: courses.length,
      students: new Set(all.flatMap((x) => x.users)).size,
      rating: average(all.reduce((s, x) => s + x.sum, 0), all.reduce((s, x) => s + x.ratings, 0))
    },
    classes: classes.map((c) => ({ id: Number(c.id), name: c.name, students: members.filter((m) => Number(m.class_id) === Number(c.id)).length }))
  };
});

/** Học viên còn tài khoản của một khóa. */
async function learnersOf(courseId) {
  const rows = await store.find('kh_enrollments', { course_id: Number(courseId) }, { order: 'name asc', limit: MAX_LEARNERS });
  const alive = await accounts(rows.map((r) => r.user_id));
  return rows.filter((r) => alive.has(r.user_id));
}

api('GET', '/api/giang-day/:id', async ({ user, params }) => {
  const course = await ownedCourse(user, params.id);
  const [lessons, students, notices] = await Promise.all([
    store.find('kh_lessons', { course_id: params.id }, { order: 'position asc', limit: MAX_LESSONS }),
    learnersOf(params.id),
    store.find('kh_notices', { course_id: params.id }, { order: 'id desc', limit: MAX_NOTICES })
  ]);
  const lessonIds = new Set(lessons.map((l) => Number(l.id)));
  return {
    course: { id: Number(course.id), title: course.title },
    lessons: lessons.map((l) => ({ id: Number(l.id), title: l.title, content: l.content, link: l.link })),
    students: students.map((s) => ({
      userId: Number(s.user_id), name: s.name, joinedAt: Number(s.joined_at), rating: Number(s.rating) || 0,
      done: (s.done || []).filter((x) => lessonIds.has(Number(x))).length
    })),
    notices: notices.map((n) => ({ id: Number(n.id), body: n.body, at: Number(n.created_at) }))
  };
});

/** Người nhận giấy khen: chỉ học viên khóa học hoặc thành viên lớp của chính giáo viên. */
async function recipientsOf(user, source, id) {
  if (source === 'class') {
    const room = await first('lop_classes', { id: Number(id) });
    if (!room || (room.teacher_id !== uid(user) && user.role !== 'admin')) throw new HttpError(404, 'Không tìm thấy lớp.');
    const rows = await store.find('lop_members', { class_id: Number(room.id) }, { order: 'name asc', limit: 200 });
    const alive = await accounts(rows.map((r) => r.user_id));
    return { courseId: 0, title: room.name, students: rows.filter((r) => alive.has(r.user_id)).map((r) => ({ userId: Number(r.user_id), name: r.name })) };
  }
  const course = await ownedCourse(user, Number(id));
  return { courseId: Number(course.id), title: course.title, students: (await learnersOf(course.id)).map((s) => ({ userId: Number(s.user_id), name: s.name })) };
}

api('GET', '/api/giang-day/lop/:id', async ({ user, params }) => {
  await requireTeacher(user);
  const { students } = await recipientsOf(user, 'class', params.id);
  return { students };
});

/* ---------- Giấy khen ---------- */
const vnDate = (ms) => new Date(ms + 7 * 3600_000).toISOString().slice(0, 10);
const certificate = (c) => ({
  id: Number(c.id), code: `TPX-${vnDate(Number(c.issued_at)).slice(0, 4)}-${String(c.id).padStart(6, '0')}`,
  token: c.token, name: c.student_name, courseTitle: c.course_title, teacherName: c.teacher_name,
  issuedAt: Number(c.issued_at), revoked: c.revoked
});

function issueDate(value) {
  if (!value) return Date.now();
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  const at = m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 5) : NaN; // 12 giờ trưa giờ Việt Nam
  if (!m || vnDate(at) !== value) throw new HttpError(400, 'Ngày cấp không hợp lệ.');
  if (value < '2024-01-01' || value > vnDate(Date.now())) throw new HttpError(400, 'Ngày cấp không được ở tương lai.');
  return at;
}

/** Tiến độ các khóa học người này đang học (cho trang Thành tích). */
async function progressOf(user) {
  const rows = await store.find('kh_enrollments', { user_id: uid(user) }, { limit: 200 });
  const ids = rows.map((r) => Number(r.course_id));
  const courses = await store.find('kh_courses', { id: ids }, { select: COURSE_COLS, order: 'id desc' });
  const teachers = await teachersOf(courses);
  const lessons = await store.find('kh_lessons', { course_id: ids }, { select: 'id,course_id', limit: 200 * MAX_LESSONS });
  return courses.filter((c) => teachers.has(c.teacher_id)).map((c) => {
    const own = new Set(lessons.filter((l) => Number(l.course_id) === Number(c.id)).map((l) => Number(l.id)));
    const mine = rows.find((r) => Number(r.course_id) === Number(c.id));
    return { id: Number(c.id), title: c.title, teacher: teachers.get(c.teacher_id), done: (mine.done || []).filter((x) => own.has(Number(x))).length, total: own.size };
  });
}

api('GET', '/api/giay-khen', async ({ user }) => {
  const mine = await store.find('kh_certificates', { user_id: uid(user), revoked: false }, { order: 'id desc', limit: 500 });
  const result = { mine: mine.map(certificate), courses: await progressOf(user) };
  if (await isTeacher(user)) result.issued = (await store.find('kh_certificates', { teacher_id: uid(user) }, { order: 'id desc', limit: 1000 })).map(certificate);
  return result;
});

api('POST', '/api/giay-khen', async ({ user, body }) => {
  await requireTeacher(user);
  rateLimit(`gk:${user.id}`, 20, 60_000);
  const source = await recipientsOf(user, body.source === 'class' ? 'class' : 'course', Number(body.sourceId) || 0);
  const courseTitle = oneLine(body.courseTitle, 90) || source.title;
  if (courseTitle.length < 3) throw new HttpError(400, 'Hãy ghi tên khóa học trên giấy khen.');
  const issuedAt = issueDate(body.date);
  const list = Array.isArray(body.recipients) ? body.recipients : [];
  if (!list.length) throw new HttpError(400, 'Hãy chọn ít nhất một học sinh.');
  if (list.length > MAX_RECIPIENTS) throw new HttpError(400, `Mỗi lần gửi tối đa ${MAX_RECIPIENTS} học sinh.`);
  const members = new Set(source.students.map((s) => s.userId));
  const chosen = new Map();
  for (const item of list) {
    const userId = Number(item?.userId);
    const name = oneLine(item?.name, 50);
    if (!members.has(userId)) throw new HttpError(400, 'Chỉ gửi được cho học sinh trong khóa học hoặc lớp của bạn.');
    if (name.length < 2) throw new HttpError(400, 'Tên in trên giấy khen cần ít nhất 2 ký tự.');
    chosen.set(userId, name);
  }
  const had = new Set((await store.find('kh_certificates', { teacher_id: uid(user), course_title: courseTitle, revoked: false }, { select: 'user_id', limit: 5000 })).map((c) => c.user_id));
  const skipped = [];
  let sent = 0;
  for (const [userId, name] of chosen) {
    if (had.has(String(userId))) { skipped.push(name); continue; }
    await store.insert('kh_certificates', {
      user_id: String(userId), teacher_id: uid(user), course_id: source.courseId, student_name: name, course_title: courseTitle,
      teacher_name: oneLine(user.name, 80), token: crypto.randomBytes(12).toString('base64url'),
      issued_at: issuedAt, revoked: false, created_at: Date.now()
    });
    sent++;
  }
  return { sent, skipped };
});

api('POST', '/api/giay-khen/:id/thu-hoi', async ({ user, params }) => {
  const item = await first('kh_certificates', { id: params.id });
  if (!item || (item.teacher_id !== uid(user) && user.role !== 'admin')) throw new HttpError(404, 'Không tìm thấy giấy khen.');
  await store.update('kh_certificates', { id: params.id }, { revoked: true });
  return { ok: true };
});

// Trang tra cứu công khai (quét mã QR): chỉ trả đúng những gì in trên giấy và tên giáo viên cấp.
api('GET', '/api/chung-nhan', async ({ query, ip }) => {
  rateLimit(`tra-cuu:${ip}`, 600, 60_000);
  const token = String(query.get('k') || '');
  const item = /^[A-Za-z0-9_-]{16}$/.test(token) ? await first('kh_certificates', { token }) : null;
  if (!item || !(await usersById([item.user_id])).length) throw new HttpError(404, 'Không tìm thấy giấy khen này.');
  return certificate(item);
}, { auth: false });
