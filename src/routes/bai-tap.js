// Bài tập giáo viên giao: giao cho lớp/khóa hoặc từng học sinh, nộp trực tuyến, chấm và trả bài.
// Người nhận được ghi vào bt_work ngay khi giao, nên biết được ai đã nộp, ai chưa.
import { HttpError, rateLimit } from '../http.js';
import { SUBJECTS } from '../ai.js';
import { store } from './thi-thu.js';
import { isTeacher, requireTeacher } from './lop-hoc.js';
import {
  school, uid, oneLine, block, first, idList, insertMany, accounts, groupsOf, studentsOf, notify,
  fileInfo, filesOf, freshFiles, bindFiles, replaceFiles, deleteFiles,
  visibleTeachers
} from './truong-hoc.js';

const MAX_ASSIGNMENTS = 300;
const MAX_RECIPIENTS = 200;
const MAX_FILES = 5;

const status = (w, due) => (w.graded_at ? 'graded' : w.submitted_at ? 'submitted' : due && Date.now() > due ? 'missing' : 'todo');
const basic = (a) => ({ id: Number(a.id), title: a.title, subject: a.subject, dueAt: Number(a.due_at), createdAt: Number(a.created_at) });
const workView = (w, due, files) => ({
  workId: Number(w.id), userId: Number(w.user_id), name: w.name, status: status(w, due),
  submittedAt: w.submitted_at ? Number(w.submitted_at) : null, late: Boolean(Number(w.late)), answer: w.answer,
  score: w.score == null ? null : Number(w.score), comment: w.comment,
  files: files.filter((f) => Number(f.ref_id) === Number(w.id)).map(fileInfo)
});

function fields(body, current) {
  const title = oneLine(body.title, 120);
  if (title.length < 2) throw new HttpError(400, 'Hãy nhập tên bài tập.');
  const subject = String(body.subject || '');
  if (!Object.hasOwn(SUBJECTS, subject) || subject === 'auto') throw new HttpError(400, 'Hãy chọn môn học.');
  const dueAt = Math.round(Number(body.dueAt)) || 0;
  if (dueAt && dueAt !== Number(current?.due_at) && (dueAt < Date.now() + 60_000 || dueAt > Date.now() + 366 * 86_400_000)) {
    throw new HttpError(400, 'Hạn nộp phải ở tương lai và trong vòng một năm.');
  }
  return { title, subject, body: block(body.body, 10_000), due_at: dueAt };
}

async function owned(user, id) {
  const item = await first('bt_assignments', { id: Number(id) });
  if (!item || item.teacher_id !== uid(user) || !(await isTeacher(user))) throw new HttpError(404, 'Không tìm thấy bài tập.');
  return item;
}

/** Chỉ giao được cho học sinh trong lớp hoặc khóa của chính mình. */
async function checkRecipients(user, ids) {
  const students = await studentsOf(user.id);
  if (ids.some((id) => !students.has(String(id)))) throw new HttpError(400, 'Có người nhận không thuộc lớp hoặc khóa của bạn.');
  return students;
}

const workRows = (assignmentId, ids, students) => ids.map((id) => ({
  assignment_id: Number(assignmentId), user_id: String(id), name: String(students.get(String(id)).name).slice(0, 80), answer: '', late: 0, comment: ''
}));

const announce = (user, item, ids, title) => notify(ids, {
  kind: 'bai_moi', title: `${title}: ${item.title}`,
  body: `${user.name} · ${SUBJECTS[item.subject]}`, link: `bai-tap/${Number(item.id)}`
});

school('GET', '/api/bai-tap', async ({ user }) => {
  const me = uid(user);
  const teacher = await isTeacher(user);

  const mine = await store.find('bt_work', { user_id: me }, { order: 'id desc', limit: 200 });
  const received = new Map((await store.find('bt_assignments', { id: mine.map((w) => Number(w.assignment_id)) })).map((a) => [Number(a.id), a]));
  const teachers = await accounts([...received.values()].map((a) => a.teacher_id));

  const given = teacher ? await store.find('bt_assignments', { teacher_id: me }, { order: 'id desc', limit: MAX_ASSIGNMENTS }) : [];
  const works = await store.find('bt_work', { assignment_id: given.map((a) => Number(a.id)) }, { select: 'assignment_id,submitted_at,graded_at', limit: 60_000 });
  const count = new Map();
  for (const w of works) {
    const c = count.get(Number(w.assignment_id)) || { total: 0, submitted: 0, graded: 0 };
    c.total++;
    if (w.submitted_at) c.submitted++;
    if (w.graded_at) c.graded++;
    count.set(Number(w.assignment_id), c);
  }

  return {
    teacher,
    given: given.map((a) => ({ ...basic(a), ...(count.get(Number(a.id)) || { total: 0, submitted: 0, graded: 0 }) })),
    received: mine.filter((w) => received.has(Number(w.assignment_id))).map((w) => {
      const a = received.get(Number(w.assignment_id));
      return {
        ...basic(a), teacher: teachers.get(a.teacher_id)?.name || '', status: status(w, Number(a.due_at)),
        late: Boolean(Number(w.late)), score: w.score == null || !w.graded_at ? null : Number(w.score)
      };
    })
  };
});

school('GET', '/api/bai-tap/nguoi-nhan', async ({ user }) => {
  await requireTeacher(user);
  return { groups: await groupsOf(user.id) };
});

school('GET', '/api/bai-tap/:id', async ({ user, params }) => {
  const item = await first('bt_assignments', { id: params.id });
  if (!item) throw new HttpError(404, 'Không tìm thấy bài tập.');
  const me = uid(user);
  const due = Number(item.due_at);
  const base = async () => ({ ...basic(item), body: item.body, files: (await filesOf('bt_de', [item.id])).map(fileInfo) });

  if (item.teacher_id === me && (await isTeacher(user))) {
    const works = await store.find('bt_work', { assignment_id: params.id }, { order: 'name asc', limit: 1000 });
    const files = await filesOf('bt_nop', works.map((w) => w.id));
    return { role: 'teacher', ...(await base()), rows: works.map((w) => workView(w, due, files)) };
  }
  const work = await first('bt_work', { assignment_id: params.id, user_id: me });
  if (!work) throw new HttpError(404, 'Không tìm thấy bài tập.');
  const teacher = (await accounts([item.teacher_id])).get(item.teacher_id);
  const view = workView(work, due, await filesOf('bt_nop', [work.id]));
  // Điểm và nhận xét chỉ hiện sau khi thầy cô trả bài.
  if (!work.graded_at) Object.assign(view, { score: null, comment: '' });
  return { role: 'student', ...(await base()), teacher: teacher?.name || '', work: view };
});

school('POST', '/api/bai-tap', async ({ user, body }) => {
  await requireTeacher(user);
  rateLimit(`bt-tao:${user.id}`, 20, 60_000);
  const data = fields(body);
  const recipients = idList(body.recipients, MAX_RECIPIENTS + 1);
  if (!recipients.length) throw new HttpError(400, 'Hãy chọn ít nhất một học sinh.');
  if (recipients.length > MAX_RECIPIENTS) throw new HttpError(400, `Mỗi bài giao tối đa ${MAX_RECIPIENTS} học sinh.`);
  const students = await checkRecipients(user, recipients);
  const fileIds = idList(body.files, MAX_FILES);
  if (!data.body && !fileIds.length) throw new HttpError(400, 'Hãy nhập đề bài hoặc đính kèm tệp đề.');
  if ((await store.find('bt_assignments', { teacher_id: uid(user) }, { select: 'id' })).length >= MAX_ASSIGNMENTS) {
    throw new HttpError(400, 'Bạn đã có quá nhiều bài tập. Hãy xóa bớt bài cũ.');
  }
  const files = await freshFiles(user, 'bt_de', fileIds);
  const now = Date.now();
  const item = await store.insert('bt_assignments', { teacher_id: uid(user), ...data, created_at: now, updated_at: now });
  await insertMany('bt_work', workRows(item.id, recipients, students));
  await bindFiles(files, item.id);
  await announce(user, item, recipients, 'Bài tập mới');
  return { id: Number(item.id) };
});

school('PATCH', '/api/bai-tap/:id', async ({ user, params, body }) => {
  const item = await owned(user, params.id);
  rateLimit(`bt-sua:${user.id}`, 20, 60_000);
  const data = fields(body, item);
  const works = await store.find('bt_work', { assignment_id: params.id }, { select: 'id,user_id,submitted_at,graded_at', limit: 1000 });
  const have = new Set(works.map((w) => w.user_id));

  let added = [];
  let removed = [];
  if (body.recipients !== undefined) {
    const wanted = idList(body.recipients, MAX_RECIPIENTS + 1);
    if (!wanted.length) throw new HttpError(400, 'Hãy chọn ít nhất một học sinh.');
    if (wanted.length > MAX_RECIPIENTS) throw new HttpError(400, `Mỗi bài giao tối đa ${MAX_RECIPIENTS} học sinh.`);
    added = wanted.filter((id) => !have.has(String(id)));
    const keep = new Set(wanted.map(String));
    removed = works.filter((w) => !keep.has(w.user_id));
    if (removed.some((w) => w.submitted_at || w.graded_at)) throw new HttpError(400, 'Không bỏ được học sinh đã nộp bài.');
  }
  const students = added.length ? await checkRecipients(user, added) : null;
  if (body.files !== undefined) {
    const fileIds = idList(body.files, MAX_FILES);
    if (!data.body && !fileIds.length) throw new HttpError(400, 'Hãy nhập đề bài hoặc đính kèm tệp đề.');
    await replaceFiles(user, 'bt_de', params.id, fileIds);
  } else if (!data.body && !(await filesOf('bt_de', [params.id])).length) {
    throw new HttpError(400, 'Hãy nhập đề bài hoặc đính kèm tệp đề.');
  }

  await store.update('bt_assignments', { id: params.id }, { ...data, updated_at: Date.now() });
  // Chỉ gỡ người vẫn chưa nộp ngay lúc này.
  if (removed.length) await store.remove('bt_work', { id: removed.map((w) => Number(w.id)), submitted_at: null, graded_at: null });
  const next = { ...item, ...data };
  if (added.length) {
    await insertMany('bt_work', workRows(item.id, added, students));
    await announce(user, next, added, 'Bài tập mới');
  }
  if (data.due_at !== Number(item.due_at) || data.body !== item.body) {
    const gone = new Set(removed.map((w) => w.user_id));
    await announce(user, next, works.filter((w) => !gone.has(w.user_id) && !w.graded_at).map((w) => w.user_id), 'Bài tập được cập nhật');
  }
  return { ok: true };
});

school('DELETE', '/api/bai-tap/:id', async ({ user, params }) => {
  await owned(user, params.id);
  const works = await store.find('bt_work', { assignment_id: params.id }, { select: 'id', limit: 1000 });
  await deleteFiles([...(await filesOf('bt_de', [params.id])), ...(await filesOf('bt_nop', works.map((w) => w.id)))]);
  await store.remove('bt_work', { assignment_id: params.id });
  await store.remove('bt_assignments', { id: params.id });
  return { ok: true };
});

school('POST', '/api/bai-tap/:id/nop', async ({ user, params, body }) => {
  rateLimit(`bt-nop:${user.id}`, 10, 60_000);
  const work = await first('bt_work', { assignment_id: params.id, user_id: uid(user) });
  const item = work && (await first('bt_assignments', { id: params.id }));
  if (!item) throw new HttpError(404, 'Không tìm thấy bài tập.');
  if (work.graded_at) throw new HttpError(400, 'Bài đã được chấm nên không nộp lại được.');
  const answer = block(body.answer, 10_000);
  const fileIds = idList(body.files, MAX_FILES);
  if (!answer && !fileIds.length) throw new HttpError(400, 'Hãy nhập câu trả lời hoặc đính kèm tệp.');
  if (!(await visibleTeachers([item.teacher_id])).has(item.teacher_id)) throw new HttpError(403, 'Thầy cô giao bài này hiện không còn quyền giáo viên nên không nhận bài.');
  const now = Date.now();
  const late = Number(item.due_at) && now > Number(item.due_at) ? 1 : 0;
  await replaceFiles(user, 'bt_nop', work.id, fileIds, async () => {
    // Chỉ ghi khi bài chưa được chấm, kể cả khi thầy cô vừa chấm cách đây một chút.
    const saved = await store.update('bt_work', { id: Number(work.id), graded_at: null }, { answer, submitted_at: now, late });
    if (!saved) throw new HttpError(400, 'Bài đã được chấm nên không nộp lại được.');
  });
  await notify([item.teacher_id], {
    kind: 'bai_nop', title: `${user.name} đã nộp bài${late ? ' (muộn)' : ''}`, body: item.title, link: `bai-tap/${Number(item.id)}`
  });
  return { ok: true, late: Boolean(late) };
});

school('POST', '/api/bai-tap/:id/cham', async ({ user, params, body }) => {
  const item = await owned(user, params.id);
  rateLimit(`bt-cham:${user.id}`, 120, 60_000);
  const work = await first('bt_work', { id: Number(body.workId) || 0, assignment_id: params.id });
  if (!work) throw new HttpError(404, 'Không tìm thấy bài làm.');
  if (!work.submitted_at && status(work, Number(item.due_at)) !== 'missing' && !work.graded_at) {
    throw new HttpError(400, 'Học sinh chưa nộp bài và chưa hết hạn.');
  }
  const blank = body.score === null || body.score === undefined || String(body.score).trim() === '';
  const score = blank ? null : Math.round(Number(String(body.score).replace(',', '.')) * 100) / 100;
  if (!blank && !(score >= 0 && score <= 10)) throw new HttpError(400, 'Điểm phải từ 0 đến 10.');
  const comment = block(body.comment, 2000);
  if (score === null && !comment) throw new HttpError(400, 'Hãy nhập điểm hoặc nhận xét.');
  await store.update('bt_work', { id: Number(work.id) }, { score, comment, graded_at: Date.now() });
  await notify([work.user_id], {
    kind: 'bai_tra', title: `Đã trả bài: ${item.title}`,
    body: score === null ? 'Thầy cô đã gửi nhận xét.' : `Điểm ${String(score).replace('.', ',')}/10`, link: `bai-tap/${Number(item.id)}`
  });
  return { ok: true };
});
