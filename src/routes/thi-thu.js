// Phòng thi thử tốt nghiệp THPT (Toán, Vật lí, Hóa học): đề 3 phần, tính giờ, tự lưu bài, tự chấm thang 10.
// Cấu trúc và cách chấm theo Quyết định 764/QĐ-BGDĐT (áp dụng từ 2025). Đề do AI soạn, không phải đề chính thức.
// Bảng mới: thi_questions, thi_papers, thi_attempts (tệp supabase-cap-nhat.sql).
import crypto from 'node:crypto';
import { route, HttpError, rateLimit } from '../http.js';
import { db, get, all, run } from '../db.js';
import { hasSupabaseAuth, sbRequest } from '../supabase.js';
import { SUBJECTS, dayStart } from '../ai.js';
import { askCloudflare, aiReady, SYSTEM, parseQuiz, parseChecks, shuffle, fixedOrder, takeTurn, studySources } from './luyen-tap.js';

export const FORMATS = {
  math: { minutes: 90, count: [12, 4, 6], point1: 0.25, point3: 0.5 },
  physics: { minutes: 50, count: [18, 4, 6], point1: 0.25, point3: 0.25 },
  chemistry: { minutes: 50, count: [18, 4, 6], point1: 0.25, point3: 0.25 }
};
const TF_POINTS = [0, 0.1, 0.25, 0.5, 1]; // đúng 1, 2, 3, 4 ý
const GRACE = 90_000; // nộp trễ tối đa do mạng chậm

/* ---------- Lưu trữ dùng chung cho thi thử và lớp học ---------- */
if (!hasSupabaseAuth()) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS thi_questions (
    id INTEGER PRIMARY KEY AUTOINCREMENT, subject TEXT NOT NULL, part INTEGER NOT NULL, data TEXT NOT NULL,
    hash TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS thi_papers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, subject TEXT NOT NULL, grade INTEGER NOT NULL DEFAULT 12, kind TEXT NOT NULL,
    title TEXT NOT NULL, data TEXT NOT NULL, minutes INTEGER NOT NULL, created_by TEXT NOT NULL,
    shared INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS thi_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, paper_id INTEGER NOT NULL REFERENCES thi_papers(id) ON DELETE CASCADE,
    assignment_id INTEGER NOT NULL DEFAULT 0, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, deadline INTEGER NOT NULL,
    reveal_at INTEGER NOT NULL DEFAULT 0, submitted_at INTEGER, score REAL, answers TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS thi_attempts_once ON thi_attempts(assignment_id, user_id) WHERE assignment_id > 0;`);
}

const JSON_COLS = ['data', 'answers', 'done'];
const read = (row) => {
  if (!row) return row;
  const out = { ...row };
  for (const k of JSON_COLS) if (typeof out[k] === 'string') out[k] = JSON.parse(out[k]);
  for (const k of ['shared', 'hidden', 'published', 'revoked']) if (k in out) out[k] = Boolean(out[k]);
  if (out.score != null) out.score = Number(out.score);
  return out;
};
const emptyList = (where) => Object.values(where).some((v) => Array.isArray(v) && !v.length);
const filters = (where) => new URLSearchParams(Object.entries(where).map(([k, v]) => [k, v === null ? 'is.null' : Array.isArray(v) ? `in.(${v.join(',')})` : `eq.${v}`]));

const PAGE = 1000;
const remoteStore = {
  async find(table, where = {}, { order, limit = 1000, select } = {}) {
    if (emptyList(where)) return [];
    const query = filters(where);
    if (select) query.set('select', select);
    // Supabase chỉ trả tối đa 1000 dòng mỗi lần, nên lấy theo từng trang.
    if (order || limit > PAGE) query.set('order', (order || 'id asc').replace(' ', '.'));
    const rows = [];
    for (;;) {
      const size = Math.min(PAGE, limit - rows.length);
      query.set('limit', String(size));
      if (rows.length) query.set('offset', String(rows.length));
      const page = (await sbRequest(table, { query: query.toString() })) || [];
      rows.push(...page);
      if (page.length < size || rows.length >= limit) return rows.map(read);
    }
  },
  async insert(table, row, { ignore } = {}) {
    const rows = await sbRequest(table, {
      method: 'POST', query: ignore ? `on_conflict=${ignore}` : '', body: row,
      prefer: `${ignore ? 'resolution=ignore-duplicates,' : ''}return=representation`
    });
    return rows?.[0] ? read(rows[0]) : null;
  },
  async update(table, where, patch) {
    const rows = await sbRequest(table, { method: 'PATCH', query: filters(where).toString(), body: patch, prefer: 'return=representation' });
    return rows?.length || 0;
  },
  async remove(table, where) {
    if (!emptyList(where)) await sbRequest(table, { method: 'DELETE', query: filters(where).toString() });
  }
};

const value = (v) => (typeof v === 'boolean' ? Number(v) : v !== null && typeof v === 'object' ? JSON.stringify(v) : v);
function condition(where) {
  const parts = [];
  const args = [];
  for (const [k, v] of Object.entries(where)) {
    if (v === null) parts.push(`${k} IS NULL`);
    else if (Array.isArray(v)) { parts.push(`${k} IN (${v.map(() => '?')})`); args.push(...v); } else { parts.push(`${k}=?`); args.push(value(v)); }
  }
  return { sql: parts.length ? ` WHERE ${parts.join(' AND ')}` : '', args };
}

const localStore = {
  async find(table, where = {}, { order, limit = 1000, select } = {}) {
    if (emptyList(where)) return [];
    const c = condition(where);
    return all(`SELECT ${select || '*'} FROM ${table}${c.sql}${order ? ` ORDER BY ${order}` : ''} LIMIT ${Number(limit)}`, ...c.args).map(read);
  },
  async insert(table, row, { ignore } = {}) {
    const keys = Object.keys(row);
    const r = run(`INSERT ${ignore ? 'OR IGNORE ' : ''}INTO ${table}(${keys}) VALUES(${keys.map(() => '?')})`, ...keys.map((k) => value(row[k])));
    return r.changes ? read(get(`SELECT * FROM ${table} WHERE rowid=?`, r.lastInsertRowid)) : null;
  },
  async update(table, where, patch) {
    const keys = Object.keys(patch);
    const c = condition(where);
    return Number(run(`UPDATE ${table} SET ${keys.map((k) => `${k}=?`)}${c.sql}`, ...keys.map((k) => value(patch[k])), ...c.args).changes);
  },
  async remove(table, where) {
    if (emptyList(where)) return;
    const c = condition(where);
    run(`DELETE FROM ${table}${c.sql}`, ...c.args);
  }
};

export const store = hasSupabaseAuth() ? remoteStore : localStore;

/** Đăng ký route: lỗi thiếu bảng trên Supabase được báo rõ cho quản trị viên. */
export function api(method, path, handler, options = {}) {
  route(method, path, { auth: true, ...options }, async (ctx) => {
    try {
      return await handler(ctx);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      console.error('[thi-lop]', err.message);
      if (/^Supabase (thi_|lop_|quiz_|kh_)/.test(err.message)) {
        throw new HttpError(503, ctx.user?.role === 'admin'
          ? 'Không đọc/ghi được bảng mới trên Supabase. Hãy chạy tệp supabase-cap-nhat.sql trong Supabase → SQL Editor, rồi thử lại.'
          : 'Tính năng đang được cài đặt. Vui lòng quay lại sau.');
      }
      throw err;
    }
  });
}

/* ---------- Soạn câu hỏi ---------- */
const TOPICS = {
  math: ['ứng dụng đạo hàm và đồ thị hàm số', 'nguyên hàm và tích phân', 'vectơ, tọa độ Oxyz, mặt phẳng, đường thẳng, mặt cầu', 'xác suất có điều kiện', 'thống kê với mẫu số liệu ghép nhóm', 'mũ, logarit, dãy số', 'hình học không gian'],
  physics: ['vật lí nhiệt', 'khí lí tưởng', 'từ trường và cảm ứng điện từ', 'vật lí hạt nhân và phóng xạ'],
  chemistry: ['ester và lipid', 'carbohydrate', 'amine, amino acid, protein', 'polymer', 'pin điện và điện phân', 'đại cương kim loại, nhóm IA và IIA', 'kim loại chuyển tiếp và phức chất']
};
const HEAD = /^[ \t]*(?:#{1,6}[ \t]*)?\*{0,2}Câu(?:[ \t]+hỏi)?(?:[ \t]*\d+[ \t]*\*{0,2}[ \t]*[:.)]?|[ \t]*\*{0,2}[ \t]*:|[ \t]*\*{0,2}[ \t]*$)\*{0,2}/imu;
const KEY = /^[ \t*]*ĐÁP[ \t]*(?:ÁN|SỐ)(?:[ \t]*ĐÚNG)?[ \t*]*[:\-]?/imu;
const EXPLAIN = /GIẢI[ \t]*THÍCH[ \t*]*[:\-]?([\s\S]*)$/iu;
const tidy = (s) => {
  const out = String(s || '').replace(/^\s*(```\w*|---+|\*\*\*+)\s*$/gm, '').trim();
  return (out.match(/\*\*/g) || []).length % 2 ? out.replace(/^\*\*\s*|\s*\*\*$/, '').trim() : out;
};
// Bỏ cách viết LaTeX của số để so đáp số: $2{,}5$ → 2,5.
const plain = (s) => String(s || '').normalize('NFC').replace(/\{,\}/g, ',').replace(/\\[,;!]|\$/g, '').replace(/−/g, '-');

export function toNumber(s) {
  const x = String(s ?? '').replace(/−/g, '-').replace(/\s+/g, '').replace(',', '.');
  return /^-?(\d+(\.\d*)?|\.\d+)$/.test(x) ? Number(x) : null;
}

const blocks = (text) => String(text).normalize('NFC').replace(/\r/g, '').split(new RegExp(HEAD.source, 'imu')).slice(1);

export function parseTrueFalse(text) {
  const out = [];
  for (const block of blocks(text)) {
    const marks = [...block.matchAll(/^[ \t]*(?:[-•][ \t]*)?\*{0,2}([a-d])[ \t]*[).]\*{0,2}[ \t]*/gmu)];
    const key = KEY.exec(block);
    if (marks.length < 4 || !key || marks.slice(0, 4).map((m) => m[1]).join('') !== 'abcd' || key.index < marks[3].index) continue;
    const tail = block.slice(key.index + key[0].length);
    const verdicts = tail.split(/GIẢI[ \t]*THÍCH/iu)[0].match(/(?<![\p{L}])(Đúng|Sai|Đ|S)(?![\p{L}])/giu) || [];
    const question = tidy(block.slice(0, marks[0].index));
    const statements = [0, 1, 2, 3].map((i) => tidy(block.slice(marks[i].index + marks[i][0].length, i < 3 ? marks[i + 1].index : key.index)));
    const explanation = tidy(EXPLAIN.exec(tail)?.[1]);
    if (question.length < 5 || verdicts.length !== 4 || statements.some((x) => !x) || !explanation) continue;
    out.push({ question: question.slice(0, 2000), statements: statements.map((x) => x.slice(0, 600)), answer: verdicts.map((v) => v[0].toUpperCase() === 'Đ'), explanation: explanation.slice(0, 3000) });
  }
  return out;
}

export function parseShort(text) {
  const out = [];
  for (const block of blocks(text)) {
    const key = KEY.exec(block);
    if (!key) continue;
    const tail = block.slice(key.index + key[0].length);
    const line = plain(tail.split('\n').map((x) => x.trim()).find(Boolean) || '').replace(/\*/g, '').trim();
    // Chỉ nhận một số (có thể kèm đơn vị), không nhận phân số hay căn.
    let answer = /^(-?\d+(?:[.,]\d+)?)[ \t.]*(?:[\p{L}%°][\p{L}\d%°/²³]*(?: [\p{L}%°][\p{L}\d%°/²³]*)*)?\.?$/u.exec(line)?.[1];
    if (/^-?[1-9]\d{0,2}\.\d{3}$/.test(answer || '')) answer = undefined; // "1.000": một nghìn hay một?
    answer = answer?.replace('.', ',');
    const question = tidy(block.slice(0, key.index));
    const explanation = tidy(EXPLAIN.exec(tail)?.[1]);
    if (question.length < 5 || !answer || answer.length > 6 || !explanation) continue;
    out.push({ question: question.slice(0, 2000), answer, explanation: explanation.slice(0, 3000) });
  }
  return out;
}

export function parseTrueFalseChecks(text) {
  const out = new Map();
  const source = String(text).normalize('NFC').replace(/(?<![\p{L}])Đúng(?![\p{L}])/giu, 'Đ').replace(/(?<![\p{L}])Sai(?![\p{L}])/giu, 'S');
  for (const m of source.matchAll(/KQ[ \t]*(\d+)[ \t*]*[:=][ \t*]*((?:[ĐDS](?![\p{L}])[ \t,;.\-|]*|[ĐDS](?=[ĐDS])){4})/giu)) {
    out.set(Number(m[1]), m[2].toUpperCase().replace(/[^ĐDS]/g, '').split('').map((c) => c !== 'S'));
  }
  return out;
}

export function parseShortChecks(text) {
  const out = new Map();
  for (const m of plain(text).matchAll(/KQ[ \t]*(\d+)[ \t*]*[:=≈][ \t*]*(-?\d+(?:[.,]\d+)?)(?![\d/^])/giu)) out.set(Number(m[1]), toNumber(m[2]));
  return out;
}

const PARTS = {
  1: {
    size: 7,
    name: 'trắc nghiệm nhiều lựa chọn',
    form: `Mỗi câu viết đúng mẫu:
### CÂU
<câu hỏi>
A. <phương án>
B. <phương án>
C. <phương án>
D. <phương án>
ĐÁP ÁN: <A, B, C hoặc D>
GIẢI THÍCH: <ngắn gọn>
Chỉ một phương án đúng; không nhắc chữ cái A, B, C, D trong phần giải thích.`,
    parse: parseQuiz,
    show: (q) => `${q.question}\n${q.options.map((o, j) => `${'ABCD'[j]}. ${o}`).join('\n')}`,
    check: 'Giải ngắn gọn từng câu trắc nghiệm sau. Cuối cùng, mỗi câu ghi đúng một dòng "KQ <số câu>: <chữ cái>". Nếu không có hoặc có hơn một phương án đúng thì ghi "KQ <số câu>: 0".',
    read: parseChecks,
    same: (q, got) => got === q.answer
  },
  2: {
    size: 5,
    name: 'đúng/sai',
    form: `Mỗi câu có một giả thiết hoặc tình huống chung và đúng 4 ý a), b), c), d) từ dễ đến khó, trong đó có cả ý đúng và ý sai. Viết đúng mẫu:
### CÂU
<giả thiết chung>
a) <ý>
b) <ý>
c) <ý>
d) <ý>
ĐÁP ÁN: <ví dụ: Đ, S, Đ, S>
GIẢI THÍCH: <giải thích lần lượt 4 ý>`,
    parse: parseTrueFalse,
    show: (q) => `${q.question}\n${q.statements.map((o, j) => `${'abcd'[j]}) ${o}`).join('\n')}`,
    check: 'Xét đúng sai: tự giải rồi xét từng ý trong các câu sau. Cuối cùng, mỗi câu ghi đúng một dòng "KQ <số câu>: <4 chữ Đ hoặc S theo thứ tự a, b, c, d>", ví dụ "KQ 1: ĐSĐS".',
    read: parseTrueFalseChecks,
    same: (q, got) => Boolean(got) && got.length === 4 && got.every((v, i) => v === q.answer[i])
  },
  3: {
    size: 8,
    name: 'trả lời ngắn',
    form: `Đáp án của mỗi câu là MỘT SỐ ngắn (tối đa 4 đến 5 ký tự, không phân số, không căn). Nếu cần làm tròn thì nêu rõ trong đề. Viết đúng mẫu:
### CÂU
<câu hỏi>
ĐÁP ÁN: <chỉ ghi số>
GIẢI THÍCH: <lời giải ngắn gọn>`,
    parse: parseShort,
    show: (q) => q.question,
    check: 'Tính đáp số: tự giải từng câu sau. Cuối cùng, mỗi câu ghi đúng một dòng "KQ <số câu>: <số>", số thập phân dùng dấu phẩy. Làm tròn đúng như đề yêu cầu.',
    read: parseShortChecks,
    same: (q, got) => got != null && got === toNumber(q.answer)
  }
};

/** Soạn một đợt câu, cho AI giải lại mà không xem đáp án; chỉ giữ câu khớp. */
async function makeBatch(subject, part) {
  const kind = PARTS[part];
  const topics = shuffle(TOPICS[subject]).slice(0, 3).join('; ');
  const list = kind.parse(await askCloudflare(SYSTEM, `Soạn ${kind.size} câu ${kind.name} môn ${SUBJECTS[subject]} theo dạng đề thi tốt nghiệp THPT (chủ yếu kiến thức lớp 12). Lấy từ các nội dung: ${topics}. Đủ dữ kiện, không cần hình vẽ.
${kind.form}`, 4500, [], 120_000));
  if (!list.length) return [];
  const paper = list.map((q, i) => `Câu ${i + 1}: ${kind.show(q)}`).join('\n\n');
  const checks = kind.read(await askCloudflare(SYSTEM, `${kind.check}\n\n${paper}`, 5000, [], 120_000));
  return list.filter((q, i) => kind.same(q, checks.get(i + 1)));
}

const norm = (s) => String(s).toLowerCase().replace(/[\s$.,;:]+/g, '');
const bank = async (subject, part) => (await store.find('thi_questions', { subject, part }, { select: 'id', order: 'id desc', limit: 1000 })).map((r) => Number(r.id));

/** Soạn thêm câu vào kho. wanted = số câu cần cho từng phần. Trả về id câu mới theo phần. */
async function fill(subject, wanted) {
  const jobs = [];
  wanted.forEach((n, i) => {
    for (let k = 0; k < Math.ceil(n / (PARTS[i + 1].size - 1)); k++) jobs.push({ part: i + 1 });
  });
  const results = await Promise.allSettled(jobs.map((j) => makeBatch(subject, j.part)));
  const fresh = [[], [], []];
  const now = Date.now();
  for (const [index, result] of results.entries()) {
    if (result.status !== 'fulfilled') continue;
    const { part } = jobs[index];
    for (const q of result.value) {
      const hash = crypto.createHash('sha256').update(`${subject}|${part}|${norm(q.question)}|${(q.options || q.statements || []).map(norm).join('|')}`).digest('hex');
      const row = await store.insert('thi_questions', { subject, part, data: q, hash, created_at: now }, { ignore: 'hash' });
      if (row) fresh[part - 1].push(Number(row.id));
    }
  }
  const failure = results.find((r) => r.status === 'rejected')?.reason;
  return { fresh, failure };
}

const made = new Map(); // số đề mới đã nhờ AI soạn hôm nay
const titleTime = () => new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/** Ghép một đề đúng cấu trúc: kho đủ dồi dào thì không tốn AI, thiếu thì soạn thêm. */
export async function buildPaper(user, subject, { shared = false, fresh = false, limit = 3 } = {}) {
  const f = FORMATS[subject];
  if (!f) throw new HttpError(400, 'Môn này chưa có đề thi thử.');
  let pools = await Promise.all([1, 2, 3].map((p) => bank(subject, p)));
  const wanted = f.count.map((n, i) => (fresh ? n : Math.max(0, Math.min(n, n * 2 - pools[i].length))));
  let newest = [[], [], []];
  const enough = () => f.count.every((n, i) => pools[i].length >= n);

  if (wanted.some(Boolean) && (aiReady() || !enough())) {
    const key = `${dayStart()}:${user.id}`;
    let release = null;
    let ok = false;
    try {
      if (user.role !== 'admin' && (made.get(key) || 0) >= limit) throw new HttpError(429, 'Hôm nay bạn đã soạn đủ số đề mới. Hãy làm các đề có sẵn.');
      release = takeTurn(user);
      let { fresh: ids, failure } = await fill(subject, wanted);
      newest = ids;
      pools = await Promise.all([1, 2, 3].map((p) => bank(subject, p)));
      if (!enough() && !failure) { // soạn bù phần còn thiếu một lần nữa
        ({ fresh: ids, failure } = await fill(subject, f.count.map((n, i) => Math.max(0, n - pools[i].length))));
        newest = newest.map((list, i) => [...list, ...ids[i]]);
        pools = await Promise.all([1, 2, 3].map((p) => bank(subject, p)));
      }
      ok = newest.some((list) => list.length);
      if (ok) made.set(key, (made.get(key) || 0) + 1);
      if (!enough()) {
        if (failure && !ok) throw failure;
        const missing = f.count.map((n, i) => Math.max(0, n - pools[i].length)).reduce((a, b) => a + b, 0);
        throw new HttpError(502, `AI chưa soạn đủ câu (còn thiếu ${missing}). Các câu đã soạn được giữ lại, bấm tạo đề lần nữa nhé.`);
      }
    } catch (err) {
      if (!enough()) throw err; // kho đủ câu thì vẫn ra đề khi AI lỗi hoặc hết lượt
    } finally {
      release?.(ok);
    }
  }
  if (!enough()) throw new HttpError(503, 'Chưa đủ câu hỏi để tạo đề. Hãy thử lại.');

  const picked = f.count.map((n, i) => {
    const first = fresh ? shuffle(newest[i]).slice(0, n) : [];
    return shuffle([...first, ...shuffle(pools[i].filter((id) => !first.includes(id))).slice(0, n - first.length)]);
  });
  const rows = new Map((await store.find('thi_questions', { id: picked.flat() })).map((r) => [Number(r.id), r]));
  const questions = picked.flatMap((ids, i) => ids.filter((id) => rows.has(id)).map((id) => paperQuestion(i + 1, rows.get(id))));
  return store.insert('thi_papers', {
    subject, grade: 12, kind: 'thpt', title: `${SUBJECTS[subject]} – đề ${titleTime()}`, data: { questions }, minutes: f.minutes,
    created_by: String(user.id), shared, hidden: false, created_at: Date.now()
  });
}

// Đảo phương án của phần I ngay khi ghép đề.
function paperQuestion(part, row) {
  const q = { ...row.data, part, ref: Number(row.id) };
  if (part !== 1) return q;
  const order = fixedOrder(q) ? [0, 1, 2, 3] : shuffle([0, 1, 2, 3]);
  return { ...q, options: order.map((i) => q.options[i]), answer: order.indexOf(q.answer) };
}

/* ---------- Chấm bài ---------- */
export function cleanAnswers(paper, raw) {
  return paper.data.questions.map((q, i) => {
    const a = Array.isArray(raw) ? raw[i] : null;
    if (q.part === 1) return Number.isInteger(a) && a >= 0 && a <= 3 ? a : null;
    if (q.part === 2) return [0, 1, 2, 3].map((j) => (typeof a?.[j] === 'boolean' ? a[j] : null));
    return typeof a === 'string' ? a.trim().slice(0, 12) : '';
  });
}

const round = (x) => Math.round(x * 100) / 100;
export function gradeExam(paper, answers) {
  const f = FORMATS[paper.subject];
  const list = paper.data.questions;
  const items = list.map((q, i) => {
    const a = answers?.[i];
    if (paper.kind !== 'thpt') return { part: 1, max: 10 / list.length, points: a === q.answer ? 10 / list.length : 0 };
    if (q.part === 1) return { part: 1, max: f.point1, points: a === q.answer ? f.point1 : 0 };
    if (q.part === 2) return { part: 2, max: 1, points: TF_POINTS[q.answer.filter((v, j) => a?.[j] === v).length] };
    const x = toNumber(a);
    return { part: 3, max: f.point3, points: x !== null && x === toNumber(q.answer) ? f.point3 : 0 };
  });
  const sum = (rows, key) => round(rows.reduce((total, r) => total + r[key], 0));
  return {
    score: sum(items, 'points'), items,
    parts: [1, 2, 3].map((part) => { const rows = items.filter((x) => x.part === part); return { part, points: sum(rows, 'points'), max: sum(rows, 'max') }; }).filter((p) => p.max)
  };
}

/* ---------- Lượt làm bài ---------- */
export async function paperById(id) {
  const [paper] = await store.find('thi_papers', { id: Number(id) || 0 }, { limit: 1 });
  return paper || null;
}

const attemptById = async (id) => (await store.find('thi_attempts', { id: Number(id) }, { limit: 1 }))[0];

// Chỉ ghi được một lần: nộp lại không đổi điểm.
async function finish(attempt, paper, answers, at) {
  await store.update('thi_attempts', { id: Number(attempt.id), submitted_at: null }, { submitted_at: at, score: gradeExam(paper, answers).score, answers });
  return attemptById(attempt.id);
}

/** Bài quá giờ mà chưa nộp thì chấm theo phần đã tự lưu. */
export async function settle(attempt, paper) {
  if (attempt.submitted_at != null || Date.now() <= Number(attempt.deadline) + GRACE) return attempt;
  return finish(attempt, paper, cleanAnswers(paper, attempt.answers), Number(attempt.deadline));
}

export function examView(attempt, paper) {
  const done = attempt.submitted_at != null;
  const revealAt = Number(attempt.reveal_at) || 0;
  const revealed = done && Date.now() >= revealAt;
  const answers = cleanAnswers(paper, attempt.answers);
  const graded = revealed ? gradeExam(paper, answers) : null;
  return {
    id: Number(attempt.id), title: paper.title, subject: paper.subject, grade: Number(paper.grade), kind: paper.kind, minutes: Number(paper.minutes),
    assignment: Number(attempt.assignment_id) > 0, submitted: done, revealed, revealAt,
    remainingMs: done ? 0 : Math.max(0, Number(attempt.deadline) - Date.now()),
    ...(done ? { score: Number(attempt.score) } : { saved: answers }),
    ...(revealed ? { parts: graded.parts } : {}),
    questions: paper.data.questions.map((q, i) => ({
      part: q.part, question: q.question,
      ...(q.options ? { options: q.options } : {}), ...(q.statements ? { statements: q.statements } : {}),
      ...(done ? { chosen: answers[i] } : {}),
      ...(revealed ? { answer: q.answer, explanation: q.explanation, points: graded.items[i].points } : {})
    }))
  };
}

export async function startExam(user, paper, { assignmentId = 0, dueAt = 0 } = {}) {
  const mine = { user_id: String(user.id), paper_id: Number(paper.id), assignment_id: assignmentId };
  const latest = async () => (await store.find('thi_attempts', mine, { order: 'id desc', limit: 1 }))[0];
  let attempt = await latest();
  if (attempt) attempt = await settle(attempt, paper);
  // Bài lớp giao chỉ làm một lần; đề tự luyện nộp rồi thì làm lại được.
  if (attempt && (attempt.submitted_at == null || assignmentId)) return examView(attempt, paper);
  const now = Date.now();
  if (dueAt && now >= dueAt) throw new HttpError(400, 'Bài này đã hết hạn nộp.');
  try {
    attempt = await store.insert('thi_attempts', {
      ...mine, created_at: now, deadline: Math.min(now + Number(paper.minutes) * 60_000, dueAt || Infinity), reveal_at: dueAt
    });
  } catch (err) {
    attempt = await latest(); // bấm hai lần cùng lúc
    if (!attempt) throw err;
  }
  return examView(attempt, paper);
}

async function ownAttempt(user, id) {
  const [attempt] = await store.find('thi_attempts', { id, user_id: String(user.id) }, { limit: 1 });
  const paper = attempt && (await paperById(attempt.paper_id));
  if (!paper) throw new HttpError(404, 'Không tìm thấy bài làm.');
  return { attempt: await settle(attempt, paper), paper };
}

/* ---------- API ---------- */
const PAPER_COLS = 'id,subject,title,minutes,created_by,created_at';

api('GET', '/api/thi', async ({ user }) => {
  const uid = String(user.id);
  const [papers, attempts] = await Promise.all([
    store.find('thi_papers', { shared: true, hidden: false }, { select: PAPER_COLS, order: 'id desc', limit: 30 }),
    store.find('thi_attempts', { user_id: uid }, { select: 'id,paper_id,assignment_id,submitted_at,score,deadline,created_at', order: 'id desc', limit: 100 })
  ]);
  const known = new Map(papers.map((p) => [Number(p.id), p]));
  const others = [...new Set(attempts.map((a) => Number(a.paper_id)).filter((id) => !known.has(id)))];
  for (const p of await store.find('thi_papers', { id: others }, { select: PAPER_COLS })) known.set(Number(p.id), p);
  const open = (a) => a.submitted_at == null && Date.now() <= Number(a.deadline) + GRACE;
  return {
    ai: aiReady(),
    subjects: Object.entries(FORMATS).map(([id, f]) => ({ id, minutes: f.minutes, count: f.count })),
    papers: papers.map((p) => {
      const mine = attempts.filter((a) => Number(a.paper_id) === Number(p.id) && !Number(a.assignment_id));
      const scores = mine.filter((a) => a.submitted_at != null).map((a) => Number(a.score));
      return {
        id: Number(p.id), subject: p.subject, title: p.title, minutes: Number(p.minutes), canRemove: user.role === 'admin' || p.created_by === uid,
        best: scores.length ? Math.max(...scores) : null, open: Number(mine.find(open)?.id) || null
      };
    }),
    history: attempts.slice(0, 10).map((a) => ({
      id: Number(a.id), title: known.get(Number(a.paper_id))?.title || '', at: Number(a.created_at), assignment: Number(a.assignment_id) > 0,
      submitted: a.submitted_at != null, score: a.submitted_at != null ? Number(a.score) : null, open: open(a)
    }))
  };
});

api('POST', '/api/thi/de', async ({ user, body }) => {
  rateLimit(`thi-de:${user.id}`, 5, 60_000);
  const paper = await buildPaper(user, String(body.subject), { shared: true, fresh: Boolean(body.fresh), limit: Number(process.env.THI_DE_NGAY) || 3 });
  return { paperId: Number(paper.id) };
});

api('DELETE', '/api/thi/de/:id', async ({ user, params }) => {
  const paper = await paperById(params.id);
  if (!paper || (user.role !== 'admin' && paper.created_by !== String(user.id))) throw new HttpError(404, 'Không tìm thấy đề.');
  await store.update('thi_papers', { id: params.id }, { hidden: true });
  return { ok: true };
});

api('POST', '/api/thi/bai', async ({ user, body }) => {
  const paper = await paperById(body.paperId);
  if (!paper || paper.hidden || (!paper.shared && paper.created_by !== String(user.id))) throw new HttpError(404, 'Không tìm thấy đề.');
  rateLimit(`thi-bai:${user.id}`, 12, 60_000);
  return startExam(user, paper);
});

api('GET', '/api/thi/bai/:id', async ({ user, params }) => {
  const { attempt, paper } = await ownAttempt(user, params.id);
  return examView(attempt, paper);
});

api('POST', '/api/thi/bai/:id/luu', async ({ user, params, body }) => {
  rateLimit(`thi-luu:${user.id}`, 60, 60_000);
  const { attempt, paper } = await ownAttempt(user, params.id);
  if (attempt.submitted_at != null) return { submitted: true };
  await store.update('thi_attempts', { id: params.id, submitted_at: null }, { answers: cleanAnswers(paper, body.answers) });
  return { submitted: false };
});

api('POST', '/api/thi/bai/:id/nop', async ({ user, params, body }) => {
  const { attempt, paper } = await ownAttempt(user, params.id);
  if (attempt.submitted_at != null) return examView(attempt, paper);
  return examView(await finish(attempt, paper, cleanAnswers(paper, body.answers), Date.now()), paper);
});

// Bài thi thử cũng được tính vào chuỗi ngày học.
studySources.push(async (userId) => {
  const rows = await store.find('thi_attempts', { user_id: userId }, { select: 'submitted_at,answers', order: 'id desc', limit: 200 });
  return rows.filter((r) => r.submitted_at != null).map((r) => {
    const answers = (r.answers || []).map((a) => (a === '' || a === null || (Array.isArray(a) && a.every((x) => x === null)) ? null : a));
    return { submitted_at: Number(r.submitted_at), answers, items: answers };
  });
});
