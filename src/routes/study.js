import { get, all, run, pruneImages } from '../db.js';
import { route, openStream, rateLimit, HttpError } from '../http.js';
import { acquireAI, askAI, solvePrompt, tutorPrompt, OCR_PROMPT } from '../ai.js';
import { str, pickSubject, pickLevel, parseImage, saveImage, loadImage, settingsOf } from './common.js';
import { hasSupabaseAuth, sbRequest } from '../supabase.js';

const BIG = 7 * 1024 * 1024;

function toBase64Data(image) {
  const raw = image?.data ?? image?.base64;
  if (!raw) return null;
  if (Buffer.isBuffer(raw) || raw instanceof Uint8Array) {
    return Buffer.from(raw).toString('base64');
  }
  if (typeof raw === 'string') {
    const cleaned = raw.replace(/^data:[^;]+;base64,/i, '').trim();
    return cleaned || null;
  }
  return null;
}

async function persistImage(userId, image) {
  if (!image) return { sqliteImageId: null, remoteImageId: null };
  if (hasSupabaseAuth()) {
    const base64 = toBase64Data(image);
    if (!base64) return { sqliteImageId: null, remoteImageId: null };
    const id = `${userId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    try {
      await sbRequest('images', {
        method: 'POST',
        body: {
          id,
          user_id: userId,
          mime: image.mime || 'image/jpeg',
          data: base64,
          created_at: Date.now()
        },
        prefer: 'return=minimal'
      });
      return { sqliteImageId: null, remoteImageId: id };
    } catch (err) {
      console.error('[persistImage]', err);
      return { sqliteImageId: null, remoteImageId: null };
    }
  }
  try {
    const sqliteImageId = saveImage(userId, image);
    return { sqliteImageId, remoteImageId: null };
  } catch (err) {
    console.error('[saveImage fallback]', err);
    return { sqliteImageId: null, remoteImageId: null };
  }
}

async function saveRemoteSolution(record) {
  const rows = await sbRequest('solutions', {
    method: 'POST',
    body: record,
    prefer: 'return=representation'
  });
  return Array.isArray(rows) ? rows[0] : rows;
}

async function listRemoteSolutions(userId, subject) {
  const params = new URLSearchParams({
    user_id: `eq.${userId}`,
    order: 'updated_at.desc',
    limit: '200'
  });
  if (subject && pickSubject(subject) === subject) {
    params.set('subject', `eq.${subject}`);
  }
  const rows = await sbRequest(`solutions?${params.toString()}`, { method: 'GET' });
  return Array.isArray(rows) ? rows : [];
}

/** Chạy một yêu cầu AI trả về theo luồng SSE. */
async function streamed(res, release, work) {
  const stream = openStream(res);
  try {
    await work(stream);
  } catch (err) {
    if (!stream.signal.aborted) {
      if (!(err instanceof HttpError)) console.error(err);
      stream.send('error', { message: err instanceof HttpError ? err.message : 'Máy chủ gặp lỗi.' });
    }
  } finally {
    release();
    stream.end();
  }
}

function makeTitle(question, answer) {
  let source = question;
  if (!source) source = /##\s*(?:Đề bài|Problem|Question)[^\n]*\n+([^\n]+)/i.exec(answer)?.[1] || 'Bài tập từ ảnh';
  const line = source.replace(/[#*`>$\\]/g, '').replace(/\s+/g, ' ').trim();
  return line.length > 70 ? line.slice(0, 67) + '…' : line || 'Bài tập';
}

const solutionRow = (r) => ({
  id: r.id, title: r.title, subject: r.subject, level: r.level, question: r.question, answer: r.answer,
  source: r.source, imageUrl: r.image_id ? `/api/images/${r.image_id}` : null, model: r.model,
  durationMs: r.duration_ms, createdAt: r.created_at, updatedAt: r.updated_at
});

const ownSolution = (user, id) => {
  const row = get('SELECT * FROM solutions WHERE id=? AND user_id=?', id, user.id);
  if (!row) throw new HttpError(404, 'Không tìm thấy bài giải.');
  return row;
};

const solveMessage = (question, hasImage) => ({
  role: 'user',
  text: question ? `Hãy giải bài tập sau${hasImage ? ' (xem thêm ảnh)' : ''}:\n${question}` : 'Hãy giải bài tập trong ảnh này.'
});

route('POST', '/api/solve', { auth: true, bodyLimit: BIG }, async ({ res, user, body }) => {
  const question = str(body.question, { max: 12000, name: 'Đề bài' });
  const image = parseImage(body.image);
  if (!question && !image) throw new HttpError(400, 'Hãy nhập đề bài hoặc chọn ảnh.');
  const subject = pickSubject(body.subject);
  const level = pickLevel(body.level, user.level);
  const source = ['text', 'camera', 'upload', 'scan'].includes(body.source) ? body.source : 'text';
  const settings = settingsOf(user);
  const release = acquireAI(user);
  await streamed(res, release, async (stream) => {
    const out = await askAI({
      userId: user.id, kind: 'solve', signal: stream.signal,
      system: solvePrompt({ subject, level, language: settings.language, hasImage: Boolean(image) }),
      messages: [{ ...solveMessage(question, image), image }],
      onDelta: (text) => stream.send('delta', { text })
    });
    const now = Date.now();
    let solution = {
      id: null, title: makeTitle(question, out.text), subject, level, question, answer: out.text, source,
      model: out.model, durationMs: out.durationMs, createdAt: now, updatedAt: now, imageUrl: null
    };
    let saved = false;
    if (settings.saveHistory) {
      try {
        const { sqliteImageId, remoteImageId } = image
          ? await persistImage(user.id, image)
          : { sqliteImageId: null, remoteImageId: null };

        if (hasSupabaseAuth()) {
          const remoteRow = await saveRemoteSolution({
            user_id: user.id,
            title: solution.title,
            subject,
            level,
            question,
            answer: out.text,
            source,
            image_id: remoteImageId,
            model: out.model,
            duration_ms: out.durationMs,
            created_at: now,
            updated_at: now
          });
          solution = solutionRow({
            ...(remoteRow || {}),
            id: remoteRow?.id ?? null,
            title: solution.title,
            subject,
            level,
            question,
            answer: out.text,
            source,
            image_id: remoteImageId,
            model: out.model,
            duration_ms: out.durationMs,
            created_at: now,
            updated_at: now
          });
          saved = true;
        } else {
          const id = Number(run(
            `INSERT INTO solutions(user_id,title,subject,level,question,answer,source,image_id,model,duration_ms,created_at,updated_at)
             VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
            user.id, solution.title, subject, level, question, out.text, source, sqliteImageId, out.model, out.durationMs, now, now
          ).lastInsertRowid);
          solution = solutionRow(ownSolution(user, id));
          saved = true;
        }
      } catch (err) {
        console.error('[solve saveHistory]', err);
      }
    }
    stream.send('done', { solution, saved });
  });
});

route('POST', '/api/history/:id/resolve', { auth: true }, async ({ res, user, params }) => {
  const row = ownSolution(user, params.id);
  const image = loadImage(user.id, row.image_id);
  const settings = settingsOf(user);
  const release = acquireAI(user);
  await streamed(res, release, async (stream) => {
    const out = await askAI({
      userId: user.id, kind: 'solve', signal: stream.signal,
      system: solvePrompt({ subject: row.subject, level: row.level, language: settings.language, hasImage: Boolean(image) }),
      messages: [{ ...solveMessage(row.question, image), image }],
      onDelta: (text) => stream.send('delta', { text })
    });
    run('UPDATE solutions SET answer=?, model=?, duration_ms=?, updated_at=? WHERE id=? AND user_id=?',
      out.text, out.model, out.durationMs, Date.now(), row.id, user.id);
    stream.send('done', { solution: solutionRow(ownSolution(user, row.id)), saved: true });
  });
});

route('POST', '/api/ocr', { auth: true, bodyLimit: BIG }, async ({ user, body }) => {
  const image = parseImage(body.image);
  if (!image) throw new HttpError(400, 'Chưa có ảnh để quét.');
  const release = acquireAI(user);
  try {
    const out = await askAI({
      userId: user.id, kind: 'ocr', system: OCR_PROMPT,
      messages: [{ role: 'user', text: 'Chép lại chữ trong ảnh.', image }]
    });
    return { text: out.text.trim() };
  } finally { release(); }
});

route('GET', '/api/history', { auth: true }, async ({ user, query }) => {
  const q = String(query.get('q') || '').trim().slice(0, 100);
  const subject = query.get('subject');
  let rows = [];
  if (hasSupabaseAuth()) {
    try {
      rows = await listRemoteSolutions(user.id, subject);
    } catch (err) {
      console.error('[history remote]', err);
    }
  }
  if (!rows.length) {
    const where = ['user_id=?'];
    const args = [user.id];
    if (subject && pickSubject(subject) === subject) { where.push('subject=?'); args.push(subject); }
    rows = all(`SELECT id,title,subject,source,created_at,updated_at,question,answer FROM solutions WHERE ${where.join(' AND ')} ORDER BY updated_at DESC`, ...args);
  }
  if (q) {
    const norm = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/gi, 'd').toLowerCase();
    const needle = norm(q);
    rows = rows.filter((r) => norm(`${r.title} ${r.question} ${r.answer}`).includes(needle));
  }
  const offset = Math.max(0, Number(query.get('offset')) || 0);
  return {
    total: rows.length,
    items: rows.slice(offset, offset + 50).map((r) => ({
      id: r.id, title: r.title, subject: r.subject, source: r.source, createdAt: r.created_at, updatedAt: r.updated_at
    }))
  };
});

route('GET', '/api/history/:id', { auth: true }, async ({ user, params }) => {
  if (hasSupabaseAuth()) {
    try {
      const rows = await sbRequest(`solutions?id=eq.${encodeURIComponent(params.id)}&user_id=eq.${encodeURIComponent(user.id)}&limit=1`, { method: 'GET' });
      if (Array.isArray(rows) && rows[0]) return { solution: solutionRow(rows[0]) };
    } catch (err) {
      console.error('[history detail remote]', err);
    }
  }
  return { solution: solutionRow(ownSolution(user, params.id)) };
});

route('DELETE', '/api/history/:id', { auth: true }, ({ user, params }) => {
  ownSolution(user, params.id);
  run('DELETE FROM solutions WHERE id=? AND user_id=?', params.id, user.id);
  pruneImages(user.id);
  return { ok: true };
});

route('DELETE', '/api/history', { auth: true }, ({ user }) => {
  const r = run('DELETE FROM solutions WHERE user_id=?', user.id);
  run("DELETE FROM conversations WHERE user_id=? AND kind='solve'", user.id);
  pruneImages(user.id);
  return { removed: Number(r.changes) };
});

route('GET', '/api/images/:id', { auth: true }, ({ res, user, params }) => {
  const row = get('SELECT mime, data FROM images WHERE id=? AND user_id=?', params.id, user.id);
  if (!row) throw new HttpError(404, 'Không tìm thấy ảnh.');
  res.writeHead(200, { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=86400' });
  res.end(Buffer.from(row.data));
});

/* ---------- Trò chuyện ---------- */
const ownConversation = (user, id) => {
  const row = get('SELECT * FROM conversations WHERE id=? AND user_id=?', id, user.id);
  if (!row) throw new HttpError(404, 'Không tìm thấy cuộc trò chuyện.');
  return row;
};

route('GET', '/api/conversations', { auth: true }, ({ user, query }) => ({
  items: all('SELECT id,title,subject,updated_at AS updatedAt FROM conversations WHERE user_id=? AND kind=? ORDER BY updated_at DESC LIMIT 50',
    user.id, query.get('kind') === 'solve' ? 'solve' : 'tutor')
}));

route('GET', '/api/conversations/:id', { auth: true }, ({ user, params }) => {
  const c = ownConversation(user, params.id);
  return {
    conversation: { id: c.id, title: c.title, subject: c.subject, kind: c.kind, solutionId: c.solution_id },
    messages: all('SELECT role, content, image_id FROM messages WHERE conversation_id=? ORDER BY id', c.id)
      .map((m) => ({ role: m.role, content: m.content, imageUrl: m.image_id ? `/api/images/${m.image_id}` : null }))
  };
});

route('DELETE', '/api/conversations/:id', { auth: true }, ({ user, params }) => {
  ownConversation(user, params.id);
  run('DELETE FROM conversations WHERE id=?', params.id);
  pruneImages(user.id);
  return { ok: true };
});

route('POST', '/api/chat', { auth: true, bodyLimit: BIG }, async ({ res, user, body }) => {
  const text = str(body.message, { max: 8000, name: 'Tin nhắn' });
  const image = parseImage(body.image);
  if (!text && !image) throw new HttpError(400, 'Hãy nhập nội dung tin nhắn.');
  const kind = body.kind === 'solve' ? 'solve' : 'tutor';
  const settings = settingsOf(user);
  const persist = kind === 'tutor' || settings.saveHistory;
  let conversation = persist && body.conversationId ? ownConversation(user, Number(body.conversationId)) : null;
  const solution = !conversation && body.solutionId ? ownSolution(user, Number(body.solutionId)) : null;
  const subject = pickSubject(body.subject || conversation?.subject || solution?.subject);

  let history = [];
  let seed = [];
  if (conversation) {
    history = all('SELECT role, content, image_id FROM messages WHERE conversation_id=? ORDER BY id DESC LIMIT 20', conversation.id)
      .reverse().map((m) => ({ role: m.role, text: m.content, imageId: m.image_id }));
  } else if (solution) {
    seed = [
      { role: 'user', text: solveMessage(solution.question, solution.image_id).text, imageId: solution.image_id },
      { role: 'assistant', text: solution.answer }
    ];
    history = seed;
  }
  if (!persist && Array.isArray(body.history)) {
    history = [...seed, ...body.history.slice(-12)
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, text: m.content.slice(0, 20000) }))];
  }
  while (history.length && history[0].role !== 'user') history.shift();

  const lastImage = image ? -1 : history.findLastIndex((m) => m.imageId);
  const messages = history.map((m, i) => ({
    role: m.role, text: m.text, image: i === lastImage ? loadImage(user.id, m.imageId) : null
  }));
  messages.push({ role: 'user', text, image });

  const release = acquireAI(user);
  await streamed(res, release, async (stream) => {
    const level = user.level;
    const prompt = kind === 'solve' ? solvePrompt : tutorPrompt;
    const system = kind === 'solve' && messages.length > 1
      ? tutorPrompt({ subject, level, language: settings.language })
      : prompt({ subject, level, language: settings.language, hasImage: Boolean(image) });

    const save = async (answer) => {
      if (!persist) return null;
      try {
        const now = Date.now();
        let id = conversation?.id;
        if (!id) {
          const title = solution?.title || makeTitle(text, answer);
          id = Number(run('INSERT INTO conversations(user_id,kind,title,subject,solution_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',
            user.id, kind, title, subject, solution?.id ?? null, now, now).lastInsertRowid);
          for (const m of seed) {
            run('INSERT INTO messages(conversation_id,role,content,image_id,created_at) VALUES(?,?,?,?,?)', id, m.role, m.text, m.imageId ?? null, now);
          }
        } else if (!get('SELECT 1 FROM conversations WHERE id=?', id)) return null;
        const { sqliteImageId } = image
          ? await persistImage(user.id, image)
          : { sqliteImageId: null };
        run('INSERT INTO messages(conversation_id,role,content,image_id,created_at) VALUES(?,?,?,?,?)', id, 'user', text, sqliteImageId, now);
        run('INSERT INTO messages(conversation_id,role,content,image_id,created_at) VALUES(?,?,?,?,?)', id, 'assistant', answer, null, now);
        run('UPDATE conversations SET updated_at=?, subject=? WHERE id=?', now, subject, id);
        return id;
      } catch (err) {
        console.error('[chat save]', err);
        return null;
      }
    };

    try {
      const out = await askAI({
        userId: user.id, kind, system, messages, signal: stream.signal,
        onDelta: (delta) => stream.send('delta', { text: delta })
      });
      stream.send('done', { conversationId: await save(out.text), text: out.text });
    } catch (err) {
      if (err.partial) await save(err.partial);
      throw err;
    }
  });
});

/* ---------- Báo cáo câu trả lời không phù hợp ---------- */
route('POST', '/api/reports', { auth: true }, ({ user, body }) => {
  rateLimit(`report:${user.id}`, 10, 3600_000);
  const reason = ['unsafe', 'wrong', 'other'].includes(body.reason) ? body.reason : 'other';
  const note = str(body.note, { max: 500, name: 'Mô tả' });
  const excerpt = String(body.excerpt || '').slice(0, 4000);
  if (!excerpt.trim()) throw new HttpError(400, 'Không có nội dung để báo cáo.');
  run('INSERT INTO reports(user_id,reason,note,excerpt,created_at) VALUES(?,?,?,?,?)', user.id, reason, note, excerpt, Date.now());
  return { ok: true };
});
