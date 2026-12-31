// Luyện tập: thi trắc nghiệm (câu ngẫu nhiên, tính giờ, tự chấm), sổ lỗi sai, gợi ý từng bước, bài tương tự,
// bảng tiến bộ, chuỗi ngày học, đề theo chủ đề, đề để in, bắt lỗi AI, dạy lại cho AI, soát bài của mình.
// Tệp độc lập. Chỉ dùng 3 bảng mới (quiz_questions, quiz_attempts, quiz_mistakes), không đổi bảng cũ.
// AI: Cloudflare Workers AI (biến CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN). Chấm điểm bằng code.
import crypto from 'node:crypto';
import { route, HttpError, rateLimit } from '../http.js';
import { db, get, all, run } from '../db.js';
import { hasSupabaseAuth, sbRequest } from '../supabase.js';
import { SUBJECTS, dayStart } from '../ai.js';

const env = (k, d = '') => (process.env[k] || '').trim() || d;
const LETTERS = ['A', 'B', 'C', 'D'];
const BATCH = 5;
const MAX_BATCHES = 5;

/* ---------- Lưu trữ: Supabase nếu web đang dùng Supabase, không thì SQLite ---------- */
if (!hasSupabaseAuth()) {
  db.exec(`
  CREATE TABLE IF NOT EXISTS quiz_questions (
    id INTEGER PRIMARY KEY, subject TEXT NOT NULL, grade INTEGER NOT NULL, question TEXT NOT NULL,
    options TEXT NOT NULL, answer INTEGER NOT NULL, explanation TEXT NOT NULL DEFAULT '', hash TEXT NOT NULL UNIQUE,
    reporters TEXT NOT NULL DEFAULT '', hidden INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS quiz_attempts (
    id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, subject TEXT NOT NULL, grade INTEGER NOT NULL, items TEXT NOT NULL,
    created_at INTEGER NOT NULL, deadline BIGINT NOT NULL, submitted_at INTEGER, score INTEGER, answers TEXT
  );
  CREATE TABLE IF NOT EXISTS quiz_mistakes (
    id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, question_id INTEGER NOT NULL REFERENCES quiz_questions(id) ON DELETE CASCADE,
    chosen INTEGER, created_at INTEGER NOT NULL, UNIQUE(user_id, question_id)
  );`);
}

const qs = (o) => new URLSearchParams(o).toString();
const inList = (ids) => `in.(${ids.map(Number).join(',')})`;
const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
const asQuestion = (r) => r && { ...r, id: Number(r.id), options: parse(r.options), answer: Number(r.answer), hidden: Boolean(r.hidden) };
const asAttempt = (r) => r && {
  ...r, id: Number(r.id), grade: Number(r.grade), items: parse(r.items), deadline: Number(r.deadline),
  answers: r.answers == null ? null : parse(r.answers), submitted_at: r.submitted_at == null ? null : Number(r.submitted_at)
};

const remoteStore = {
  async candidates(subject, grade, topic = '') {
    const rows = await sbRequest('quiz_questions', { query: qs({ subject: `eq.${subject}`, grade: `eq.${grade}`, hidden: 'eq.false', hash: topic ? `like.t-${topic}-*` : 'not.like.t-*', select: 'id', order: 'id.desc', limit: '1000' }) });
    return (rows || []).map((r) => Number(r.id));
  },
  async insertQuestions(list) {
    const rows = await sbRequest('quiz_questions', { method: 'POST', query: 'on_conflict=hash', body: list, prefer: 'resolution=ignore-duplicates,return=representation' });
    return (rows || []).map((r) => Number(r.id));
  },
  async questions(ids) {
    if (!ids.length) return [];
    const rows = await sbRequest('quiz_questions', { query: qs({ id: inList(ids) }) });
    return (rows || []).map(asQuestion);
  },
  async saveReport(id, reporters, hidden) {
    await sbRequest('quiz_questions', { method: 'PATCH', query: qs({ id: `eq.${id}` }), body: { reporters, hidden }, prefer: 'return=minimal' });
  },
  async createAttempt(a) {
    const rows = await sbRequest('quiz_attempts', { method: 'POST', body: a, prefer: 'return=representation' });
    return asAttempt(rows?.[0]);
  },
  async attempt(id, userId) {
    const rows = await sbRequest('quiz_attempts', { query: qs({ id: `eq.${id}`, user_id: `eq.${userId}`, limit: '1' }) });
    return asAttempt(rows?.[0]);
  },
  // Chỉ ghi được một lần: nộp lại không đổi điểm.
  async finishAttempt(id, patch) {
    const rows = await sbRequest('quiz_attempts', { method: 'PATCH', query: qs({ id: `eq.${id}`, submitted_at: 'is.null' }), body: patch, prefer: 'return=representation' });
    return Boolean(rows?.length);
  },
  async history(userId) {
    const rows = await sbRequest('quiz_attempts', { query: qs({ user_id: `eq.${userId}`, submitted_at: 'not.is.null', select: 'subject,grade,score,items,answers,submitted_at', order: 'submitted_at.desc', limit: '500' }) });
    return (rows || []).map(asAttempt);
  },
  async addMistake(m) {
    await sbRequest('quiz_mistakes', { method: 'POST', query: 'on_conflict=user_id,question_id', body: m, prefer: 'resolution=merge-duplicates,return=minimal' });
  },
  async removeMistake(userId, questionId) {
    await sbRequest('quiz_mistakes', { method: 'DELETE', query: qs({ user_id: `eq.${userId}`, question_id: `eq.${questionId}` }) });
  },
  async mistakes(userId) {
    const rows = await sbRequest('quiz_mistakes', { query: qs({ user_id: `eq.${userId}`, order: 'created_at.desc', limit: '200' }) });
    return (rows || []).map((r) => ({ questionId: Number(r.question_id), chosen: r.chosen == null ? null : Number(r.chosen), createdAt: Number(r.created_at) }));
  }
};

const localStore = {
  async candidates(subject, grade, topic = '') {
    return all(`SELECT id FROM quiz_questions WHERE subject=? AND grade=? AND hidden=0 AND hash ${topic ? '' : 'NOT '}LIKE ?`,
      subject, grade, topic ? `t-${topic}-%` : 't-%').map((r) => Number(r.id));
  },
  async insertQuestions(list) {
    const ids = [];
    for (const q of list) {
      const r = run(`INSERT OR IGNORE INTO quiz_questions(subject,grade,question,options,answer,explanation,hash,created_at) VALUES(?,?,?,?,?,?,?,?)`,
        q.subject, q.grade, q.question, JSON.stringify(q.options), q.answer, q.explanation, q.hash, q.created_at);
      if (r.changes) ids.push(Number(r.lastInsertRowid));
    }
    return ids;
  },
  async questions(ids) {
    return ids.length ? all(`SELECT * FROM quiz_questions WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids.map(Number)).map(asQuestion) : [];
  },
  async saveReport(id, reporters, hidden) {
    run('UPDATE quiz_questions SET reporters=?, hidden=? WHERE id=?', reporters, hidden ? 1 : 0, id);
  },
  async createAttempt(a) {
    const r = run('INSERT INTO quiz_attempts(user_id,subject,grade,items,created_at,deadline) VALUES(?,?,?,?,?,?)',
      a.user_id, a.subject, a.grade, JSON.stringify(a.items), a.created_at, a.deadline);
    return asAttempt(get('SELECT * FROM quiz_attempts WHERE id=?', r.lastInsertRowid));
  },
  async attempt(id, userId) {
    return asAttempt(get('SELECT * FROM quiz_attempts WHERE id=? AND user_id=?', id, userId));
  },
  async finishAttempt(id, p) {
    return Boolean(run('UPDATE quiz_attempts SET submitted_at=?, score=?, answers=? WHERE id=? AND submitted_at IS NULL',
      p.submitted_at, p.score, JSON.stringify(p.answers), id).changes);
  },
  async history(userId) {
    return all('SELECT subject, grade, score, items, answers, submitted_at, 0 AS deadline, 0 AS id FROM quiz_attempts WHERE user_id=? AND submitted_at IS NOT NULL ORDER BY submitted_at DESC LIMIT 500', userId).map(asAttempt);
  },
  async addMistake(m) {
    run(`INSERT INTO quiz_mistakes(user_id,question_id,chosen,created_at) VALUES(?,?,?,?)
         ON CONFLICT(user_id,question_id) DO UPDATE SET chosen=excluded.chosen, created_at=excluded.created_at`,
      m.user_id, m.question_id, m.chosen, m.created_at);
  },
  async removeMistake(userId, questionId) {
    run('DELETE FROM quiz_mistakes WHERE user_id=? AND question_id=?', userId, questionId);
  },
  async mistakes(userId) {
    return all('SELECT question_id, chosen, created_at FROM quiz_mistakes WHERE user_id=? ORDER BY created_at DESC LIMIT 200', userId)
      .map((r) => ({ questionId: Number(r.question_id), chosen: r.chosen == null ? null : Number(r.chosen), createdAt: Number(r.created_at) }));
  }
};

const store = hasSupabaseAuth() ? remoteStore : localStore;

/** Đăng ký route: lỗi thiếu bảng trên Supabase được báo rõ cho quản trị viên. */
function api(method, path, handler, options = {}) {
  route(method, path, { auth: true, ...options }, async (ctx) => {
    try {
      return await handler(ctx);
    } catch (err) {
      if (err instanceof HttpError) throw err;
      console.error('[luyen-tap]', err.message);
      if (/^Supabase quiz_/.test(err.message)) {
        throw new HttpError(503, ctx.user.role === 'admin'
          ? 'Không đọc/ghi được bảng luyện tập trên Supabase. Hãy chạy tệp supabase-luyen-tap.sql trong Supabase → SQL Editor, rồi thử lại.'
          : 'Tính năng luyện tập đang được cài đặt. Vui lòng quay lại sau.');
      }
      throw err;
    }
  });
}

/* ---------- AI ---------- */
export const aiReady = () => Boolean(env('CLOUDFLARE_ACCOUNT_ID') && env('CLOUDFLARE_API_TOKEN'));

export async function askCloudflare(system, user, maxTokens, history = [], timeoutMs = 75_000) {
  if (!aiReady()) throw new HttpError(503, 'Chưa cấu hình AI cho phần luyện tập (CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN).');
  const model = env('CLOUDFLARE_MODEL', '@cf/zai-org/glm-4.7-flash');
  const base = env('CLOUDFLARE_BASE_URL', `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env('CLOUDFLARE_ACCOUNT_ID'))}/ai/v1`);
  let res;
  let data;
  try {
    res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env('CLOUDFLARE_API_TOKEN')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, stream: false, max_completion_tokens: maxTokens,
        ...(model.startsWith('@cf/zai-org/') ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        messages: [{ role: 'system', content: system }, ...history, { role: 'user', content: user }]
      }),
      signal: AbortSignal.timeout(timeoutMs)
    });
    data = await res.json().catch(() => ({}));
  } catch (err) {
    throw new HttpError(502, err.name === 'TimeoutError' ? 'AI trả lời quá lâu. Hãy thử lại.' : 'Không kết nối được AI. Hãy thử lại.');
  }
  if (!res.ok) {
    const first = data.errors?.[0] || data.error || data;
    console.error(`[luyen-tap AI] HTTP ${res.status}: ${String(first.message || '').slice(0, 300)}`);
    if (Number(first.code) === 3036 || /\b3036\b/.test(first.message || '')) throw new HttpError(429, 'AI đã hết hạn mức miễn phí hôm nay. Mở lại lúc 7 giờ sáng (giờ Việt Nam).');
    if (res.status === 429) throw new HttpError(429, 'AI đang quá đông. Thử lại sau ít phút.');
    throw new HttpError(502, `AI đang lỗi (HTTP ${res.status}). Hãy thử lại sau.`);
  }
  const text = String(data.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
  if (!text) throw new HttpError(502, 'AI không trả về nội dung. Hãy thử lại.');
  return text.normalize('NFC');
}

export const SYSTEM = `Bạn là giáo viên của Thaiphu Exam, dạy theo chương trình phổ thông Việt Nam.
Viết tiếng Việt chuẩn (môn Tiếng Anh thì câu hỏi bằng tiếng Anh, giải thích bằng tiếng Việt). Không dùng chữ Trung Quốc.
Công thức viết bằng LaTeX trong $...$. Không bịa dữ kiện. Người học có thể là trẻ em: chỉ nội dung học tập, phù hợp lứa tuổi.`;

// Giới hạn lượt gọi AI để một người không dùng hết hạn mức chung.
const used = new Map();
const running = new Set();
export function takeTurn(user) {
  const key = `${dayStart()}:${user.id}`;
  const limit = Number(env('LUYEN_TAP_LUOT_NGAY', '30')) || 30;
  if (running.has(user.id)) throw new HttpError(429, 'Đợi yêu cầu trước xong đã nhé.');
  if (user.role !== 'admin' && (used.get(key) || 0) >= limit) throw new HttpError(429, 'Bạn đã dùng hết lượt AI luyện tập hôm nay.');
  rateLimit(`luyen-tap:${user.id}`, 6, 60_000);
  used.set(key, (used.get(key) || 0) + 1);
  running.add(user.id);
  return (ok) => {
    running.delete(user.id);
    if (!ok) used.set(key, used.get(key) - 1);
  };
}

/* ---------- Đọc câu trả lời của AI (dạng chữ, tránh JSON vì LaTeX dễ làm hỏng) ---------- */
// Bỏ vạch ngăn và dấu ** bị thừa một bên (giữ nguyên chữ in đậm đủ cặp).
const clean = (s) => {
  const out = String(s || '').replace(/^\s*(```\w*|---+|\*\*\*+)\s*$/gm, '').trim();
  return (out.match(/\*\*/g) || []).length % 2 ? out.replace(/^\*\*\s*|\s*\*\*$/, '').trim() : out;
};
const norm = (s) => s.toLowerCase().replace(/[\s$.,;:]+/g, '');

export function parseQuiz(text) {
  const head = /^[ \t]*(?:#{1,6}[ \t]*)?\*{0,2}Câu(?:[ \t]+hỏi)?(?:[ \t]*\d+[ \t]*\*{0,2}[ \t]*[:.)]?|[ \t]*\*{0,2}[ \t]*:|[ \t]*\*{0,2}[ \t]*$)\*{0,2}/imu;
  const out = [];
  for (const block of String(text).normalize('NFC').replace(/\r/g, '').split(new RegExp(head.source, 'imu')).slice(1)) {
    const marks = [...block.matchAll(/^[ \t]*\*{0,2}([A-D])[ \t]*[.):]\*{0,2}[ \t]*/gmu)];
    const key = /^[ \t*]*ĐÁP[ \t]*ÁN(?:[ \t]*ĐÚNG)?[ \t*]*[:\-]?[ \t*]*\$?([A-D])(?![\p{L}\d])/imu.exec(block);
    if (marks.length < 4 || !key || marks.slice(0, 4).map((m) => m[1]).join('') !== 'ABCD' || key.index < marks[3].index) continue;
    const question = clean(block.slice(0, marks[0].index));
    const options = [0, 1, 2, 3].map((i) => clean(block.slice(marks[i].index + marks[i][0].length, i < 3 ? marks[i + 1].index : key.index)));
    const explanation = clean(/GIẢI[ \t]*THÍCH[ \t*]*[:\-]?([\s\S]*)$/iu.exec(block.slice(key.index))?.[1]);
    if (question.length < 5 || !explanation || options.some((o) => !o) || new Set(options.map(norm)).size < 4) continue;
    out.push({ question: question.slice(0, 2000), options: options.map((o) => o.slice(0, 500)), answer: LETTERS.indexOf(key[1].toUpperCase()), explanation: explanation.slice(0, 2000) });
  }
  return out;
}

export function parseChecks(text) {
  const out = new Map();
  for (const m of String(text).matchAll(/KQ[ \t]*(\d+)[ \t*]*[:=][ \t*]*\$?([A-D0])/giu)) {
    out.set(Number(m[1]), LETTERS.indexOf(m[2].toUpperCase()));
  }
  return out;
}

const ANGLES = ['Mức nhận biết và thông hiểu.', 'Mức vận dụng.', 'Chọn kiến thức học kỳ 1.', 'Chọn kiến thức học kỳ 2.', 'Chọn các dạng bài hay gặp trong đề kiểm tra.'];

/** Tạo một đợt câu hỏi, rồi cho AI giải lại mà không xem đáp án; câu nào lệch thì bỏ. */
async function makeBatch(subject, grade, angle, topic = '') {
  const only = topic ? `\nChỉ hỏi đúng chủ đề «${topic}». Nếu đây không phải nội dung học của môn ${SUBJECTS[subject]} hoặc không phù hợp lứa tuổi thì không soạn câu nào, chỉ trả lời: KHÔNG PHÙ HỢP.` : '';
  const text = await askCloudflare(SYSTEM, `Soạn ${BATCH} câu trắc nghiệm môn ${SUBJECTS[subject]} lớp ${grade}. ${angle}${only}
Mỗi câu viết đúng theo mẫu, không thêm lời dẫn:
### CÂU
<nội dung câu hỏi>
A. <phương án>
B. <phương án>
C. <phương án>
D. <phương án>
ĐÁP ÁN: <A, B, C hoặc D>
GIẢI THÍCH: <ngắn gọn, vì sao đúng>

Quy tắc: chỉ một phương án đúng; đủ dữ kiện, không cần hình vẽ; không dùng phương án kiểu "Cả A và B" hay "Tất cả đều đúng"; phần giải thích không nhắc tới chữ cái A, B, C, D.`, 3500);
  const list = parseQuiz(text);
  if (!list.length) return [];
  try {
    const paper = list.map((q, i) => `Câu ${i + 1}: ${q.question}\n${q.options.map((o, j) => `${LETTERS[j]}. ${o}`).join('\n')}`).join('\n\n');
    const checks = parseChecks(await askCloudflare(SYSTEM, `Giải ngắn gọn từng câu trắc nghiệm sau. Cuối cùng, mỗi câu ghi đúng một dòng "KQ <số câu>: <chữ cái>". Nếu không có phương án đúng hoặc có hơn một phương án đúng thì ghi "KQ <số câu>: 0".\n\n${paper}`, 2500));
    if (checks.size) return list.filter((q, i) => checks.get(i + 1) === q.answer);
  } catch (err) { console.error('[luyen-tap kiểm tra đáp án]', err.message); }
  return list;
}

export const shuffle = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// Câu có nhắc tới chữ cái phương án thì giữ nguyên thứ tự đáp án để không bị lệch.
export const fixedOrder = (q) => /(đáp án|phương án|câu|cả)\s+[ABCD](?![\p{L}])|[ABCD]\s+và\s+[ABCD](?![\p{L}])|tất cả (đều|các)|đáp án trên/u.test(`${q.options.join(' | ')} | ${q.explanation}`);

/* ---------- Đề thi ---------- */
const orderFor = (q) => (fixedOrder(q) ? [0, 1, 2, 3] : shuffle([0, 1, 2, 3]));

/** Đề để in: có luôn đáp án, không tính giờ, không chấm, không ghi vào tiến bộ. */
export async function printable(subject, grade, topic, ids) {
  const found = new Map((await store.questions(ids)).map((q) => [q.id, q]));
  const questions = ids.filter((id) => found.has(id)).map((id) => {
    const q = found.get(id);
    const order = orderFor(q);
    return { id, question: q.question, options: order.map((i) => q.options[i]), correct: order.indexOf(q.answer), explanation: q.explanation };
  });
  if (!questions.length) throw new HttpError(503, 'Chưa đủ câu hỏi để tạo đề. Hãy thử lại.');
  return { print: true, subject, grade, topic, total: questions.length, questions };
}

async function startAttempt(user, subject, grade, ids, topic = '') {
  const found = new Map((await store.questions(ids)).map((q) => [q.id, q]));
  const items = ids.filter((id) => found.has(id)).map((id) => ({ id, order: orderFor(found.get(id)) }));
  if (topic && items.length) items[0].t = topic; // tên chủ đề đi kèm đề, không cần thêm cột
  if (!items.length) throw new HttpError(503, 'Chưa đủ câu hỏi để tạo đề. Hãy thử lại.');
  const now = Date.now();
  const attempt = await store.createAttempt({
    user_id: String(user.id), subject, grade, items, created_at: now, deadline: now + Math.ceil(items.length * 1.5) * 60_000
  });
  return view(attempt);
}

/** Dữ liệu gửi cho trình duyệt. Chưa nộp bài thì không có đáp án và giải thích. */
async function view(attempt) {
  const found = new Map((await store.questions(attempt.items.map((i) => i.id))).map((q) => [q.id, q]));
  const done = attempt.submitted_at != null;
  const questions = attempt.items.map((item, n) => {
    const q = found.get(item.id);
    if (!q) return { id: item.id, question: '(Câu hỏi đã bị xóa)', options: [] };
    return {
      id: q.id, question: q.question, options: item.order.map((i) => q.options[i]),
      ...(done ? { chosen: attempt.answers?.[n] ?? null, correct: item.order.indexOf(q.answer), explanation: q.explanation } : {})
    };
  });
  return {
    id: attempt.id, subject: attempt.subject, grade: attempt.grade, topic: attempt.items[0]?.t || '', total: attempt.items.length, submitted: done,
    remainingMs: done ? 0 : Math.max(0, attempt.deadline - Date.now()),
    ...(done ? { score: Number(attempt.score), overtime: attempt.submitted_at > attempt.deadline + 30_000 } : {}),
    questions
  };
}

const ownAttempt = async (user, id) => {
  const attempt = await store.attempt(id, String(user.id));
  if (!attempt) throw new HttpError(404, 'Không tìm thấy đề thi.');
  return attempt;
};

api('GET', '/api/luyen-tap', async ({ user }) => {
  const list = await store.mistakes(String(user.id));
  return { ai: aiReady(), mistakes: list.length };
});

/** Chọn câu cho một đề (dùng lại kho, thiếu thì nhờ AI soạn thêm). */
export async function pickIds(user, body) {
  const subject = Object.hasOwn(SUBJECTS, body.subject) && body.subject !== 'auto' ? body.subject : 'math';
  const grade = Math.min(12, Math.max(1, Math.round(Number(body.grade)) || 9));
  const count = [5, 10, 15, 20].includes(Number(body.count)) ? Number(body.count) : 10;
  const topic = String(body.topic || '').normalize('NFC').replace(/[«»\s]+/g, ' ').trim().slice(0, 100);
  const simple = topic.toLowerCase().replace(/[\s.,;:!?"'“”()–-]+/g, ' ').trim();
  const topicKey = simple ? crypto.createHash('sha256').update(simple).digest('hex').slice(0, 16) : '';
  const name = topicKey ? topic : '';
  rateLimit(`luyen-tap-de:${user.id}`, 10, 60_000);

  let pool = await store.candidates(subject, grade, topicKey);
  let fresh = [];
  const short = count - pool.length;
  const batches = short > 0 ? Math.min(MAX_BATCHES, Math.ceil((short + 2) / BATCH)) : (body.fresh || pool.length < count * 2) ? 1 : 0;
  if (batches && (aiReady() || short > 0)) {
    let release = null;
    let ok = false;
    try {
      release = takeTurn(user);
      const start = crypto.randomInt(ANGLES.length);
      // Đề theo chủ đề không chia theo học kỳ.
      const angles = name ? [ANGLES[0], ANGLES[1], ANGLES[4]] : ANGLES;
      const results = await Promise.allSettled(Array.from({ length: batches }, (_, i) => makeBatch(subject, grade, angles[(start + i) % angles.length], name)));
      const made = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
      const failure = results.find((r) => r.status === 'rejected')?.reason;
      if (!made.length && failure) throw failure;
      ok = made.length > 0;
      if (made.length) {
        const now = Date.now();
        const rows = new Map(made.map((q) => {
          const hash = crypto.createHash('sha256').update(`${subject}|${grade}|${norm(q.question)}|${q.options.map(norm).sort().join('|')}`).digest('hex');
          const key = topicKey ? `t-${topicKey}-${hash}` : hash;
          return [key, { ...q, subject, grade, hash: key, created_at: now }];
        }));
        fresh = await store.insertQuestions([...rows.values()]);
        pool = await store.candidates(subject, grade, topicKey);
      }
    } catch (err) {
      // Ngân hàng đã có sẵn đủ vài câu thì vẫn cho làm bài, kể cả khi AI đang lỗi hoặc hết lượt.
      if (pool.length < Math.min(count, 3)) throw err;
    } finally {
      release?.(ok);
    }
  }
  const first = body.fresh ? shuffle(fresh).slice(0, count) : [];
  const ids = shuffle([...first, ...shuffle(pool.filter((id) => !first.includes(id))).slice(0, count - first.length)]);
  if (name && !ids.length) throw new HttpError(400, 'AI chưa soạn được câu nào cho chủ đề này. Hãy kiểm tra chủ đề có đúng môn và lớp không, rồi thử lại.');
  return { subject, grade, topic: name, ids };
}

api('POST', '/api/luyen-tap/de', async ({ user, body }) => {
  const p = await pickIds(user, body);
  return body.print ? printable(p.subject, p.grade, p.topic, p.ids) : startAttempt(user, p.subject, p.grade, p.ids, p.topic);
});

api('GET', '/api/luyen-tap/de/:id', async ({ user, params }) => view(await ownAttempt(user, params.id)));

api('POST', '/api/luyen-tap/de/:id/nop', async ({ user, params, body }) => {
  const attempt = await ownAttempt(user, params.id);
  if (attempt.submitted_at != null) return view(attempt);
  const answers = attempt.items.map((_, i) => {
    const a = Array.isArray(body.answers) ? body.answers[i] : null;
    return Number.isInteger(a) && a >= 0 && a <= 3 ? a : null;
  });
  const found = new Map((await store.questions(attempt.items.map((i) => i.id))).map((q) => [q.id, q]));
  const graded = attempt.items.map((item, n) => {
    const q = found.get(item.id);
    const chosen = answers[n] == null ? null : item.order[answers[n]]; // đổi về thứ tự gốc
    return { q, chosen, right: Boolean(q) && chosen === q.answer };
  });
  const now = Date.now();
  const patch = { submitted_at: now, score: graded.filter((g) => g.right).length, answers };
  if (await store.finishAttempt(attempt.id, patch)) {
    for (const g of graded) {
      if (!g.q) continue;
      if (g.right) await store.removeMistake(String(user.id), g.q.id);
      else await store.addMistake({ user_id: String(user.id), question_id: g.q.id, chosen: g.chosen, created_at: now });
    }
  }
  return view(await ownAttempt(user, params.id));
});

api('POST', '/api/luyen-tap/cau/:id/bao-sai', async ({ user, params }) => {
  rateLimit(`luyen-tap-bao:${user.id}`, 10, 3600_000);
  const [q] = await store.questions([params.id]);
  if (!q) throw new HttpError(404, 'Không tìm thấy câu hỏi.');
  const who = new Set(String(q.reporters || '').split(',').filter(Boolean));
  who.add(String(user.id));
  // Quản trị viên báo là ẩn ngay; người dùng thường thì cần 2 người khác nhau.
  const hidden = q.hidden || user.role === 'admin' || who.size >= 2;
  await store.saveReport(q.id, [...who].join(','), hidden);
  await store.removeMistake(String(user.id), q.id);
  return { ok: true, hidden };
});

/* ---------- Sổ lỗi sai ---------- */
api('GET', '/api/luyen-tap/loi-sai', async ({ user }) => {
  const list = await store.mistakes(String(user.id));
  const found = new Map((await store.questions(list.map((m) => m.questionId))).map((q) => [q.id, q]));
  return {
    items: list.filter((m) => found.has(m.questionId) && !found.get(m.questionId).hidden).map((m) => {
      const q = found.get(m.questionId);
      return {
        id: q.id, subject: q.subject, grade: q.grade, question: q.question, explanation: q.explanation,
        correct: q.options[q.answer], chosen: m.chosen == null ? null : q.options[m.chosen]
      };
    })
  };
});

api('DELETE', '/api/luyen-tap/loi-sai/:id', async ({ user, params }) => {
  await store.removeMistake(String(user.id), params.id);
  return { ok: true };
});

api('POST', '/api/luyen-tap/on-lai', async ({ user }) => {
  rateLimit(`luyen-tap-de:${user.id}`, 10, 60_000);
  const list = await store.mistakes(String(user.id));
  const found = (await store.questions(list.map((m) => m.questionId))).filter((q) => !q.hidden);
  if (!found.length) throw new HttpError(400, 'Sổ lỗi sai đang trống.');
  const picked = shuffle(found).slice(0, 10);
  const same = (key) => (picked.every((q) => q[key] === picked[0][key]) ? picked[0][key] : null);
  return startAttempt(user, same('subject') || 'other', Number(same('grade')) || 0, picked.map((q) => q.id));
});

/* ---------- Gợi ý từng bước ---------- */
export function parseHints(text) {
  const all = String(text).normalize('NFC').replace(/\r/g, '');
  const end = /^[ \t]*(?:#{1,6}[ \t]*\*{0,2}LỜI[ \t]*GIẢI(?:[ \t]+(?:ĐẦY ĐỦ|CHI TIẾT))?|\*{0,2}LỜI[ \t]*GIẢI(?:[ \t]+(?:ĐẦY ĐỦ|CHI TIẾT))?(?=[ \t*]*(?::|$)))[ \t*]*:?/imu.exec(all);
  if (!end) return { hints: [], solution: '' };
  const hints = all.slice(0, end.index).split(/^[ \t]*(?:#{1,6}[ \t]*)?\*{0,2}GỢI[ \t]*Ý[ \t]*\d+[ \t*]*[:.\-]?/imu).slice(1).map(clean).filter(Boolean);
  return { hints, solution: clean(all.slice(end.index + end[0].length)) };
}

async function helper(user, body, prompt, read) {
  const question = String(body.question || '').trim().slice(0, 4000);
  if (question.length < 5) throw new HttpError(400, 'Hãy nhập đề bài.');
  const release = takeTurn(user);
  let ok = false;
  try {
    const out = read(await askCloudflare(SYSTEM, `${prompt}\n\nĐỀ BÀI:\n${question}`, 3000));
    if (!out) throw new HttpError(502, 'AI trả lời chưa đúng mẫu. Hãy thử lại.');
    ok = true;
    return out;
  } finally { release(ok); }
}

api('POST', '/api/luyen-tap/goi-y', ({ user, body }) => helper(user, body,
  `Giúp học sinh TỰ giải bài dưới đây. Viết đúng 4 phần với tiêu đề như sau:
### GỢI Ý 1
(hướng nghĩ: cần dùng kiến thức nào; chưa tính gì)
### GỢI Ý 2
(bước đầu tiên nên làm)
### GỢI Ý 3
(các bước tiếp theo, chưa nêu kết quả cuối)
### LỜI GIẢI
(lời giải đầy đủ và đáp án)`,
  (text) => {
    const r = parseHints(text);
    return r.hints.length && r.solution ? r : null;
  }), { bodyLimit: 64 * 1024 });

export function parseSimilar(text) {
  return String(text).normalize('NFC').split(/^[ \t]*(?:#{1,6}[ \t]*)?\*{0,2}BÀI[ \t]*\d+\*{0,2}[ \t]*[:.)]?\*{0,2}/imu).slice(1)
    .map((block) => {
      const [question, ...rest] = block.split(/^[ \t]*\*{0,2}ĐÁP[ \t]*ÁN\*{0,2}[ \t]*[:\-]?\*{0,2}/imu);
      return { question: clean(question), answer: clean(rest.join('\n')) };
    })
    .filter((x) => x.question && x.answer).slice(0, 3);
}

api('POST', '/api/luyen-tap/tuong-tu', ({ user, body }) => helper(user, body,
  `Soạn 3 bài tập cùng dạng, cùng mức độ với bài dưới đây nhưng đổi số liệu hoặc tình huống. Tự giải để chắc bài giải được. Viết đúng mẫu:
### BÀI 1
(đề bài)
ĐÁP ÁN:
(cách làm ngắn gọn và kết quả)
### BÀI 2
...
### BÀI 3
...`,
  (text) => {
    const items = parseSimilar(text);
    return items.length ? { items } : null;
  }), { bodyLimit: 64 * 1024 });

/* ---------- Bảng tiến bộ (chỉ tính từ điểm thi đã lưu, không gọi AI) ---------- */
const DAY = 86_400_000;
const VN = 7 * 3600_000;
// Tuần bắt đầu từ thứ Hai, theo giờ Việt Nam (ngày 01/01/1970 là thứ Năm).
const weekOf = (ms) => Math.floor((Math.floor((ms + VN) / DAY) + 3) / 7);

const dayOf = (ms) => Math.floor((ms + VN) / DAY); // ngày theo giờ Việt Nam
// Ngày được tính: nộp một đề và trả lời ít nhất một nửa số câu.
const studied = (r) => {
  const answered = (r.answers || []).filter((a) => a != null).length;
  return answered > 0 && answered * 2 >= r.items.length;
};
export function streakOf(list, now = Date.now()) {
  const days = new Set(list.filter(studied).map((r) => dayOf(r.submitted_at)));
  const today = dayOf(now);
  let current = 0;
  // Hôm nay chưa học thì chuỗi tính đến hôm qua vẫn còn.
  for (let d = days.has(today) ? today : today - 1; days.has(d); d--) current++;
  let best = 0;
  let length = 0;
  let previous = null;
  for (const d of [...days].sort((a, b) => a - b)) {
    length = previous === d - 1 ? length + 1 : 1;
    best = Math.max(best, length);
    previous = d;
  }
  return {
    current, best, today: days.has(today),
    last7: Array.from({ length: 7 }, (_, i) => ({ start: (today - 6 + i) * DAY - VN, done: days.has(today - 6 + i) }))
  };
}

export function summarize(list, now = Date.now()) {
  const sum = (rows) => rows.reduce((a, r) => ({ exams: a.exams + 1, score: a.score + Number(r.score || 0), questions: a.questions + r.items.length }), { exams: 0, score: 0, questions: 0 });
  const percent = (x) => (x.questions ? Math.round((x.score / x.questions) * 100) : null);
  const pack = (rows) => { const x = sum(rows); return { exams: x.exams, questions: x.questions, percent: percent(x) }; };
  // Đề ôn lại gộp nhiều môn được lưu với lớp 0.
  const subjects = [...new Set(list.filter((r) => Number(r.grade) > 0).map((r) => r.subject))];
  const current = weekOf(now);
  return {
    ...pack(list),
    streak: streakOf(list, now),
    bySubject: subjects.map((id) => ({ subject: id, ...pack(list.filter((r) => r.subject === id && Number(r.grade) > 0)) })).sort((a, b) => a.percent - b.percent),
    weeks: Array.from({ length: 6 }, (_, i) => {
      const week = current - 5 + i;
      return { start: (week * 7 - 3) * DAY - VN, ...pack(list.filter((r) => weekOf(r.submitted_at) === week)) };
    }),
    recent: list.slice(0, 5).map((r) => ({ subject: r.subject, grade: Number(r.grade), topic: r.items[0]?.t || '', score: Number(r.score), total: r.items.length, at: r.submitted_at }))
  };
}

// Nơi khác (thi thử) đăng ký thêm lịch sử làm bài để tính chuỗi ngày.
export const studySources = [];
api('GET', '/api/luyen-tap/tien-bo', async ({ user }) => {
  const id = String(user.id);
  const list = await store.history(id);
  const extra = await Promise.all(studySources.map((source) => source(id).catch(() => [])));
  return { ...summarize(list), streak: streakOf([...list, ...extra.flat()]) };
});

/* ---------- Bắt lỗi AI ---------- */
// Đáp án được mã hóa rồi gửi kèm đề, nên không cần bảng mới và người làm không đọc được.
const secret = crypto.createHash('sha256').update(`bat-loi|${env('CLOUDFLARE_API_TOKEN') || env('SUPABASE_SERVICE_ROLE_KEY') || crypto.randomUUID()}`).digest();
function seal(data) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', secret, iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}
function unseal(token) {
  try {
    const raw = Buffer.from(String(token), 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', secret, raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
  } catch { return null; }
}

export function parseHunt(text) {
  const head = /^[ \t]*(?:#{1,6}[ \t]*)?\*{0,2}(ĐỀ(?:[ \t]+BÀI)?|BƯỚC[ \t]*SAI|BƯỚC[ \t]*\d+|VÌ[ \t]*SAO(?:[ \t]*SAI)?|SỬA[ \t]*LẠI)\*{0,2}[ \t]*(?=[:.\-*]|$)[ \t*:.\-]*/imu;
  const parts = String(text).normalize('NFC').replace(/\r/g, '').split(new RegExp(head.source, 'imu'));
  const out = { problem: '', steps: [], wrong: 0, why: '', fix: '' };
  for (let i = 1; i < parts.length; i += 2) {
    const name = parts[i].toUpperCase().replace(/\s+/g, ' ');
    const body = clean(parts[i + 1]);
    if (name.startsWith('ĐỀ')) out.problem = body;
    else if (/BƯỚC ?SAI/.test(name)) out.wrong = Number(/\d+/.exec(body)?.[0] || 0);
    else if (name.startsWith('BƯỚC')) { if (Number(/\d+/.exec(name)[0]) === out.steps.length + 1) out.steps.push(body); }
    else if (name.startsWith('VÌ')) out.why = body;
    else out.fix = body;
  }
  const ok = out.problem.length >= 5 && out.steps.length >= 3 && out.steps.length <= 7 && out.steps.every(Boolean)
    && out.wrong >= 1 && out.wrong <= out.steps.length && out.why && out.fix
    && !out.steps.some((x) => /cố ý|\(sai\)|bước sai|sai ở đây/iu.test(x));
  return ok ? out : null;
}

const HUNT_SUBJECTS = ['math', 'physics', 'chemistry', 'informatics'];

async function makeHunt(subject, grade) {
  const at = crypto.randomInt(2, 5);
  const made = parseHunt(await askCloudflare(SYSTEM, `Soạn một bài "bắt lỗi" môn ${SUBJECTS[subject]} lớp ${grade}. ${ANGLES[crypto.randomInt(ANGLES.length)]}
Viết đề bài và lời giải đúng 4 bước. CỐ Ý làm sai DUY NHẤT ở bước ${at} (sai dấu, sai công thức, tính nhầm hoặc lập luận sai); các bước trước đó đúng hoàn toàn, các bước sau tính tiếp từ kết quả sai. Trong 4 bước không được để lộ là có lỗi.
Viết đúng mẫu, không thêm lời dẫn:
### ĐỀ
...
### BƯỚC 1
...
### BƯỚC 2
...
### BƯỚC 3
...
### BƯỚC 4
...
### BƯỚC SAI: ${at}
### VÌ SAO SAI
...
### SỬA LẠI
(viết lại cho đúng từ bước sai đến đáp án)`, 2500));
  if (!made) return null;
  const paper = `${made.problem}\n\n${made.steps.map((x, i) => `Bước ${i + 1}: ${x}`).join('\n')}`;
  const checked = parseChecks(await askCloudflare(SYSTEM, `Dưới đây là một đề bài và lời giải theo từng bước, có thể có lỗi. Tự tính lại từng bước rồi tìm bước ĐẦU TIÊN bị sai. Dòng cuối ghi đúng dạng "KQ 1: <chữ cái>", trong đó A = bước 1, B = bước 2, C = bước 3, D = bước 4, còn 0 = không bước nào sai.\n\n${paper}`, 2000));
  // Người soạn và người soát phải chỉ cùng một bước thì mới dùng.
  return checked.has(1) && checked.get(1) !== made.wrong - 1 ? null : made;
}

api('POST', '/api/luyen-tap/bat-loi', async ({ user, body }) => {
  const subject = HUNT_SUBJECTS.includes(body.subject) ? body.subject : 'math';
  const grade = Math.min(12, Math.max(1, Math.round(Number(body.grade)) || 9));
  const release = takeTurn(user);
  let ok = false;
  try {
    const made = (await makeHunt(subject, grade)) || (await makeHunt(subject, grade));
    if (!made) throw new HttpError(502, 'AI chưa soạn được bài đủ chắc chắn. Hãy bấm tạo lại.');
    ok = true;
    const token = seal({ u: String(user.id), w: made.wrong, why: made.why, fix: made.fix, exp: Date.now() + DAY });
    return { token, problem: made.problem, steps: made.steps };
  } finally { release(ok); }
});

api('POST', '/api/luyen-tap/bat-loi/tra-loi', async ({ user, body }) => {
  const data = unseal(body.token);
  if (!data || data.u !== String(user.id) || data.exp < Date.now()) throw new HttpError(400, 'Bài này đã hết hạn. Hãy tạo bài khác.');
  return { correct: Number(body.step) === data.w, wrong: data.w, why: data.why, fix: data.fix };
});

/* ---------- Dạy lại cho AI ---------- */
const OPENING = 'Mình sẽ giảng cho bạn chủ đề này. Bạn hỏi đi.';

api('POST', '/api/luyen-tap/day-lai', async ({ user, body }) => {
  const topic = String(body.topic || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (topic.length < 3) throw new HttpError(400, 'Hãy nhập chủ đề bạn muốn giảng.');
  const history = (Array.isArray(body.history) ? body.history : []).slice(-12)
    .map((m) => ({ role: m?.role === 'ai' ? 'assistant' : 'user', content: String(m?.text || '').trim().slice(0, 1500) }))
    .filter((m) => m.content);
  const finish = Boolean(body.finish);
  if (finish && !history.some((m) => m.role === 'user')) throw new HttpError(400, 'Bạn giảng ít nhất một lượt rồi mới nhận xét được.');
  if (!finish && history.length && history.at(-1).role !== 'user') throw new HttpError(400, 'Hãy viết phần giảng của bạn.');
  if (history[0]?.role === 'assistant') history.unshift({ role: 'user', content: OPENING });

  const safety = 'Chỉ nói chuyện học. Nếu người học kể chuyện buồn, nguy hiểm hoặc muốn làm hại bản thân, hãy khuyên họ nói ngay với người lớn tin cậy hoặc gọi Tổng đài bảo vệ trẻ em 111.';
  const system = finish
    ? `${SYSTEM}\nNgười học vừa giảng lại chủ đề "${topic}". Hãy nhận xét thẳng thắn và tử tế, không khen quá lời. ${safety}`
    : `Bạn đóng vai Bin, một bạn cùng lớp chưa hiểu chủ đề "${topic}" và đang nghe người học giảng. Xưng "mình", gọi "bạn". Mỗi lượt chỉ viết 1 đến 3 câu ngắn, hỏi đúng MỘT câu: hỏi chỗ chưa rõ, xin ví dụ, hoặc nêu một chỗ hay hiểu nhầm để bạn ấy sửa. Không tự giảng, không đưa đáp án. Viết tiếng Việt, công thức trong $...$, không dùng chữ Trung Quốc. ${safety}`;
  const last = finish
    ? 'Thôi đóng vai. Hãy nhận xét phần mình đã giảng theo mẫu:\n### Mức hiểu: (Chưa vững / Khá / Vững)\n### Bạn làm tốt\n### Chỗ sai hoặc còn mơ hồ\n### Nên ôn thêm'
    : history.length ? history.pop().content : OPENING;

  const release = takeTurn(user);
  let ok = false;
  try {
    const reply = await askCloudflare(system, last, finish ? 2000 : 600, history);
    ok = true;
    return { reply };
  } finally { release(ok); }
}, { bodyLimit: 128 * 1024 });

/* ---------- Soát bài của mình ---------- */
export function cutReview(text) {
  const all = String(text).normalize('NFC');
  const start = /^[ \t]*(?:#{1,6}[ \t]*)?\*{0,2}KẾT[ \t]*QUẢ/imu.exec(all);
  return start ? all.slice(start.index).trim() : '';
}

api('POST', '/api/luyen-tap/soat-bai', async ({ user, body }) => {
  const work = String(body.solution || '').trim().slice(0, 6000);
  if (work.length < 3) throw new HttpError(400, 'Hãy nhập bài làm của bạn.');
  return helper(user, body, `Soát bài làm của học sinh cho đề bài ở cuối. Trước hết tự giải nháp ngắn trong phần NHÁP rồi mới so từng bước. Trong các phần sau phần NHÁP không được giải hộ và không viết đáp án cuối.
Viết đúng mẫu:
### NHÁP
...
### KẾT QUẢ
(ghi "Đúng" hoặc "Có lỗi")
### SAI TỪ BƯỚC
(trích đúng dòng sai đầu tiên trong bài làm; nếu đúng hết ghi "Không có")
### VÌ SAO
...
### GỢI Ý SỬA
(gợi ý để tự sửa; nếu đúng hết thì góp ý trình bày)

BÀI LÀM CỦA HỌC SINH:
${work}`, (text) => {
    const review = cutReview(text);
    return review ? { review } : null;
  });
}, { bodyLimit: 64 * 1024 });
