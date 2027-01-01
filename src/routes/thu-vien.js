// Thư viện tài liệu: giáo viên đăng PDF, DOCX, PPTX, ảnh; học sinh tìm, xem, tải và lưu yêu thích.
import { HttpError, rateLimit } from '../http.js';
import { SUBJECTS } from '../ai.js';
import { store } from './thi-thu.js';
import { isTeacher, requireTeacher } from './lop-hoc.js';
import {
  school, uid, oneLine, block, first, idList, accounts, studentsOf, teachersFor, visibleTeachers, canSeeDoc, notify,
  fileInfo, filesOf, freshFiles, bindFiles, deleteFiles, tempToken
} from './truong-hoc.js';

const MAX_DOCS = 300;

function fields(body) {
  const title = oneLine(body.title, 120);
  if (title.length < 2) throw new HttpError(400, 'Hãy nhập tên tài liệu.');
  const subject = String(body.subject || '');
  if (!Object.hasOwn(SUBJECTS, subject) || subject === 'auto') throw new HttpError(400, 'Hãy chọn môn học.');
  const grade = Number(body.grade || 0);
  if (!Number.isInteger(grade) || grade < 0 || grade > 12) throw new HttpError(400, 'Khối lớp không hợp lệ.');
  return {
    title, subject, grade, topic: oneLine(body.topic, 60), description: block(body.description, 1000),
    audience: body.audience === 'all' ? 'all' : 'mine' // không chọn thì chỉ học sinh của mình
  };
}

async function visibleDoc(user, id) {
  const doc = await first('tv_docs', { id: Number(id) });
  if (!doc || !(await canSeeDoc(user, doc))) throw new HttpError(404, 'Không tìm thấy tài liệu.');
  return doc;
}

async function ownedDoc(user, id) {
  const doc = await first('tv_docs', { id: Number(id) });
  if (!doc || doc.teacher_id !== uid(user) || !(await isTeacher(user))) throw new HttpError(404, 'Không tìm thấy tài liệu.');
  return doc;
}

school('GET', '/api/thu-vien', async ({ user }) => {
  const me = uid(user);
  const teacher = await isTeacher(user);
  const newest = { order: 'id desc', limit: 1000 };
  let docs;
  if (user.role === 'admin') docs = await store.find('tv_docs', {}, newest);
  else {
    const mine = await teachersFor(me);
    const shared = await store.find('tv_docs', { audience: 'all' }, newest);
    const approved = await visibleTeachers(shared.map((d) => d.teacher_id));
    const found = [
      ...shared.filter((d) => approved.has(d.teacher_id)),
      ...(await store.find('tv_docs', { teacher_id: [...mine.keys()], audience: 'mine' }, newest)),
      ...(await store.find('tv_docs', { teacher_id: me }, newest))
    ];
    docs = [...new Map(found.map((d) => [Number(d.id), d])).values()].sort((a, b) => Number(b.id) - Number(a.id));
  }
  const ids = docs.map((d) => Number(d.id));
  const files = new Map((await filesOf('tv', ids)).map((f) => [Number(f.id), f]));
  const favorites = new Set((await store.find('tv_favorites', { user_id: me }, { select: 'doc_id', limit: 5000 })).map((r) => Number(r.doc_id)));
  const names = await accounts(docs.map((d) => d.teacher_id));
  return {
    teacher,
    docs: docs.filter((d) => files.has(Number(d.file_id))).map((d) => ({
      id: Number(d.id), title: d.title, subject: d.subject, grade: Number(d.grade), topic: d.topic, description: d.description,
      audience: d.audience, teacher: names.get(d.teacher_id)?.name || '', at: Number(d.created_at),
      canEdit: teacher && d.teacher_id === me, canDelete: d.teacher_id === me || user.role === 'admin',
      favorite: favorites.has(Number(d.id)), file: fileInfo(files.get(Number(d.file_id)))
    }))
  };
});

school('POST', '/api/thu-vien', async ({ user, body }) => {
  await requireTeacher(user);
  rateLimit(`tv-tao:${user.id}`, 20, 600_000);
  const data = fields(body);
  if ((await store.find('tv_docs', { teacher_id: uid(user) }, { select: 'id' })).length >= MAX_DOCS) {
    throw new HttpError(400, 'Bạn đã đăng quá nhiều tài liệu. Hãy xóa bớt tài liệu cũ.');
  }
  const [file] = await freshFiles(user, 'tv', idList([body.fileId], 1));
  if (!file) throw new HttpError(400, 'Hãy chọn tệp tài liệu.');
  const now = Date.now();
  const doc = await store.insert('tv_docs', { teacher_id: uid(user), ...data, file_id: Number(file.id), created_at: now, updated_at: now });
  await bindFiles([file], doc.id);
  await notify([...(await studentsOf(user.id)).keys()], {
    kind: 'tai_lieu', title: `Tài liệu mới: ${data.title}`, body: `${user.name} · ${SUBJECTS[data.subject]}`, link: `thu-vien/${Number(doc.id)}`
  });
  return { id: Number(doc.id) };
});

school('PATCH', '/api/thu-vien/:id', async ({ user, params, body }) => {
  const doc = await ownedDoc(user, params.id);
  rateLimit(`tv-sua:${user.id}`, 30, 600_000);
  const data = fields(body);
  const fileId = Number(body.fileId) || 0;
  if (fileId && fileId !== Number(doc.file_id)) {
    const [file] = await freshFiles(user, 'tv', [fileId]);
    const old = await filesOf('tv', [doc.id]);
    await bindFiles([file], doc.id);
    await store.update('tv_docs', { id: params.id }, { ...data, file_id: fileId, updated_at: Date.now() });
    await deleteFiles(old);
  } else {
    await store.update('tv_docs', { id: params.id }, { ...data, updated_at: Date.now() });
  }
  return { ok: true };
});

school('DELETE', '/api/thu-vien/:id', async ({ user, params }) => {
  const doc = user.role === 'admin' ? await first('tv_docs', { id: params.id }) : await ownedDoc(user, params.id);
  if (!doc) throw new HttpError(404, 'Không tìm thấy tài liệu.');
  await deleteFiles(await filesOf('tv', [doc.id]));
  await store.remove('tv_favorites', { doc_id: params.id });
  await store.remove('tv_docs', { id: params.id });
  return { ok: true };
});

school('POST', '/api/thu-vien/:id/yeu-thich', async ({ user, params, body }) => {
  rateLimit(`tv-yt:${user.id}`, 60, 60_000);
  await visibleDoc(user, params.id);
  const key = { user_id: uid(user), doc_id: params.id };
  if (body.on) await store.insert('tv_favorites', { ...key, created_at: Date.now() }, { ignore: 'user_id,doc_id' });
  else await store.remove('tv_favorites', key);
  return { ok: true };
});

/** Liên kết 10 phút để trình xem Office của Microsoft đọc được tệp Word/PowerPoint. */
school('POST', '/api/thu-vien/:id/link', async ({ user, params }) => {
  rateLimit(`tv-link:${user.id}`, 20, 600_000);
  const doc = await visibleDoc(user, params.id);
  const file = await first('tep_files', { id: Number(doc.file_id), kind: 'tv' });
  if (!file || !/\.(docx|pptx)$/.test(file.name)) throw new HttpError(400, 'Chỉ dùng cho tệp Word hoặc PowerPoint.');
  return { url: `/api/xem-tam?k=${encodeURIComponent(tempToken(file.id))}` };
});
