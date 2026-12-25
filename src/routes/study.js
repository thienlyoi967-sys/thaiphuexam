import { get, all, run, pruneImages } from '../db.js';
import { route, openStream, rateLimit, HttpError } from '../http.js';
import { acquireAI, askAI, solvePrompt, tutorPrompt, OCR_PROMPT } from '../ai.js';
import { hasSupabaseAuth, sbRequest } from '../supabase.js';
import { str, pickSubject, pickLevel, parseImage, saveImage, loadImage, settingsOf } from './common.js';

const BIG = 7 * 1024 * 1024;
const enc = (v) => encodeURIComponent(String(v));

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

async function ownSolution(user, id) {
  if (hasSupabaseAuth()) {
    const rows = await sbRequest('solutions', {
      query: `id=eq.${enc(id)}&user_id=eq.${enc(user.id)}&select=*&limit=1`
    });
    const row = rows?.[0];
    if (!row) throw new HttpError(404, 'Không tìm thấy bài giải.');
    return row;
  }
  const row = get('SELECT * FROM solutions WHERE id=? AND user_id=?', id, user.id);
  if (!row) throw new HttpError(404, 'Không tìm thấy bài giải.');
  return row;
}

const solveMessage = (question, hasImage) => ({
  role: 'user',
  text: question ? `Hãy giải bài tập sau${hasImage ? ' (xem thêm ảnh)' : ''}:\n${question}` : 'Hãy giải bài tập trong ảnh này.'
});

async function persistImage(userId, image) {
  if (!image) return null;
  if (hasSupabaseAuth()) {
    const id = `${userId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    await sbRequest('images', {
      method: 'POST',
      body: {
        id,
        user_id: userId,
        mime: image.mime,
        data: Buffer.from(image.data).toString('base64'),
        created_at: Date.now()
      },
      prefer: 'return=minimal'
    });
    return id;
  }
  return saveImage(userId, image);
}

async function readImage(userId, imageId) {
  if (!imageId) return null;
  if (hasSupabaseAuth()) {
    const rows = await sbRequest('images', {
      query: `id=eq.${enc(imageId)}&user_id=eq.${enc(userId)}&select=mime,data&limit=1`
    });
    const row = rows?.[0];
    if (!row) return null;
    return { mime: row.mime, data: Buffer.from(row.data, 'base64') };
  }
  return loadImage(userId, imageId);
}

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
    if (settings.saveHistory) {
      const imageId = await persistImage(user.id, image);
      if (hasSupabaseAuth()) {
        const rows = await sbRequest('solutions', {
          method: 'POST',
          body: {
            user_id: user.id,
            title: solution.title,
            subject,
            level,
            question,
            answer: out.text,
            source,
            image_id: imageId,
            model: out.model,
            duration_ms: out.durationMs,
            created_at: now,
            updated_at: now
          },
          prefer: 'return=representation'
        });
        solution = solutionRow(rows?.[0] || { ...solution, image_id: imageId, duration_ms: out.durationMs, created_at: now, updated_at: now });
      } else {
        const id = Number(run(
          `INSERT INTO solutions(user_id,title,subject,level,question,answer,source,image_id,model,duration_ms,created_at,updated_at)
           VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
          user.id, solution.title, subject, level, question, out.text, source, imageId, out.model, out.durationMs, now, now).lastInsertRowid);
        solution = solutionRow(await ownSolution(user, id));
      }
    }
    stream.send('done', { solution, saved: settings.saveHistory });
  });
});

route('POST', '/api/history/:id/resolve', { auth: true }, async ({ res, user, params }) => {
  const row = await ownSolution(user, params.id);
  const image = await readImage(user.id, row.image_id);
  const settings = settingsOf(user);
  const release = acquireAI(user);
  await streamed(res, release, async (stream) => {
    const out = await askAI({
      userId: user.id, kind: 'solve', signal: stream.signal,
      system: solvePrompt({ subject: row.subject, level: row.level, language: settings.language, hasImage: Boolean(image) }),
      messages: [{ ...solveMessage(row.question, image), image }],
      onDelta: (text) => stream.send('delta', { text })
    });
    const now = Date.now();
    if (hasSupabaseAuth()) {
      const rows = await sbRequest('solutions', {
        method: 'PATCH',
        query: `id=eq.${enc(row.id)}&user_id=eq.${enc(user.id)}`,
        body: { answer: out.text, model: out.model, duration_ms: out.durationMs, updated_at: now },
        prefer: 'return=representation'
      });
      stream.send('done', { solution: solutionRow(rows?.[0] || { ...row, answer: out.text, model: out.model, duration_ms: out.durationMs, updated_at: now }), saved: true });
      return;
    }
    run('UPDATE solutions SET answer=?, model=?, duration_ms=?, updated_at=? WHERE id=? AND user_id=?',
      out.text, out.model, out.durationMs, now, row.id, user.id);
    stream.send('done', { solution: solutionRow(await ownSolution(user, row.id)), saved: true });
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
  let rows;
  if (hasSupabaseAuth()) {
    const filters = [`user_id=eq.${enc(user.id)}`, 'select=id,title,subject,source,created_at,updated_at,question,answer', 'order=updated_at.desc'];
    if (subject && pickSubject(subject) === subject) filters.push(`subject=eq.${enc(subject)}`);
    rows = await sbRequest('solutions', { query: filters.join('&') });
  } else {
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

route('GET', '/api/history/:id', { auth: true }, async ({ user, params }) => ({ solution: solutionRow(await ownSolution(user, params.id)) }));

route('DELETE', '/api/history/:id', { auth: true }, async ({ user, params }) => {
  await ownSolution(user, params.id);
  if (hasSupabaseAuth()) {
    await sbRequest('solutions', { method: 'DELETE', query: `id=eq.${enc(params.id)}&user_id=eq.${enc(user.id)}` });
    return { ok: true };
  }
  run('DELETE FROM solutions WHERE id=? AND user_id=?', params.id, user.id);
  pruneImages(user.id);
  return { ok: true };
});

route('DELETE', '/api/history', { auth: true }, async ({ user }) => {
  if (hasSupabaseAuth()) {
    const removed = await sbRequest('solutions', {
      method: 'DELETE',
      query: `user_id=eq.${enc(user.id)}`,
      prefer: 'return=representation'
    });
    await sbRequest('conversations', { method: 'DELETE', query: `user_id=eq.${enc(user.id)}&kind=eq.solve` });
    return { removed: removed?.length || 0 };
  }
  const r = run('DELETE FROM solutions WHERE user_id=?', user.id);
  run("DELETE FROM conversations WHERE user_id=? AND kind='solve'", user.id);
  pruneImages(user.id);
  return { removed: Number(r.changes) };
});

route('GET', '/api/images/:id', { auth: true }, async ({ res, user, params }) => {
  if (hasSupabaseAuth()) {
    const rows = await sbRequest('images', {
      query: `id=eq.${enc(params.id)}&user_id=eq.${enc(user.id)}&select=mime,data&limit=1`
    });
    const row = rows?.[0];
    if (!row) throw new HttpError(404, 'Không tìm thấy ảnh.');
    res.writeHead(200, { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=86400' });
    res.end(Buffer.from(row.data, 'base64'));
    return;
  }
  const row = get('SELECT mime, data FROM images WHERE id=? AND user_id=?', params.id, user.id);
  if (!row) throw new HttpError(404, 'Không tìm thấy ảnh.');
  res.writeHead(200, { 'Content-Type': row.mime, 'Cache-Control': 'private, max-age=86400' });
  res.end(Buffer.from(row.data));
});

/* ---------- Trò chuyện ---------- */
async function ownConversation(user, id) {
  if (hasSupabaseAuth()) {
    const rows = await sbRequest('conversations', {
      query: `id=eq.${enc(id)}&user_id=eq.${enc(user.id)}&select=*&limit=1`
    });
    const row = rows?.[0];
    if (!row) throw new HttpError(404, 'Không tìm thấy cuộc trò chuyện.');
    return row;
  }
  const row = get('SELECT * FROM conversations WHERE id=? AND user_id=?', id, user.id);
  if (!row) throw new HttpError(404, 'Không tìm thấy cuộc trò chuyện.');
  return row;
}

route('GET', '/api/conversations', { auth: true }, async ({ user, query }) => {
  const kind = query.get('kind') === 'solve' ? 'solve' : 'tutor';
  if (hasSupabaseAuth()) {
    const rows = await sbRequest('conversations', {
      query: `user_id=eq.${enc(user.id)}&kind=eq.${enc(kind)}&select=id,title,subject,updated_at&order=updated_at.desc&limit=50`
    });
    return { items: (rows || []).map((r) => ({ id: r.id, title: r.title, subject: r.subject, updatedAt: r.updated_at })) };
  }
  return {
    items: all('SELECT id,title,subject,updated_at AS updatedAt FROM conversations WHERE user_id=? AND kind=? ORDER BY updated_at DESC LIMIT 50',
      user.id, kind)
  };
});

route('GET', '/api/conversations/:id', { auth: true }, async ({ user, params }) => {
  const c = await ownConversation(user, params.id);
  const msgs = hasSupabaseAuth()
    ? await sbRequest('messages', { query: `conversation_id=eq.${enc(c.id)}&select=role,content,image_id&order=id.asc` })
    : all('SELECT role, content, image_id FROM messages WHERE conversation_id=? ORDER BY id', c.id);
  return {
    conversation: { id: c.id, title: c.title, subject: c.subject, kind: c.kind, solutionId: c.solution_id },
    messages: (msgs || []).map((m) => ({ role: m.role, content: m.content, imageUrl: m.image_id ? `/api/images/${m.image_id}` : null }))
  };
});

route('DELETE', '/api/conversations/:id', { auth: true }, async ({ user, params }) => {
  await ownConversation(user, params.id);
  if (hasSupabaseAuth()) {
    await sbRequest('conversations', { method: 'DELETE', query: `id=eq.${enc(params.id)}&user_id=eq.${enc(user.id)}` });
    return { ok: true };
  }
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
  let conversation = persist && body.conversationId ? await ownConversation(user, Number(body.conversationId)) : null;
  const solution = !conversation && body.solutionId ? await ownSolution(user, Number(body.solutionId)) : null;
  const subject = pickSubject(body.subject || conversation?.subject || solution?.subject);

  // Ngữ cảnh trước đó
  let history = [];
  let seed = [];
  if (conversation) {
    const rows = hasSupabaseAuth()
      ? (await sbRequest('messages', { query: `conversation_id=eq.${enc(conversation.id)}&select=role,content,image_id&order=id.desc&limit=20` }))?.reverse() || []
      : all('SELECT role, content, image_id FROM messages WHERE conversation_id=? ORDER BY id DESC LIMIT 20', conversation.id).reverse();
    history = rows.map((m) => ({ role: m.role, text: m.content, imageId: m.image_id }));
  } else if (solution) {
    seed = [
      { role: 'user', text: solveMessage(solution.question, solution.image_id).text, imageId: solution.image_id },
      { role: 'assistant', text: solution.answer }
    ];
    history = seed;
  }
  // Tắt lưu lịch sử: trình duyệt gửi kèm các lượt trước (nối sau bài giải gốc nếu có).
  if (!persist && Array.isArray(body.history)) {
    history = [...seed, ...body.history.slice(-12)
      .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
      .map((m) => ({ role: m.role, text: m.content.slice(0, 20000) }))];
  }
  while (history.length && history[0].role !== 'user') history.shift();

  // Chỉ gửi kèm lại ảnh gần nhất để tiết kiệm.
  const lastImage = image ? -1 : history.findLastIndex((m) => m.imageId);
  const messages = await Promise.all(history.map(async (m, i) => ({
    role: m.role, text: m.text, image: i === lastImage ? await readImage(user.id, m.imageId) : null
  })));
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
      const now = Date.now();
      let id = conversation?.id;
      const imageId = await persistImage(user.id, image);

      if (hasSupabaseAuth()) {
        if (!id) {
          const title = solution?.title || makeTitle(text, answer);
          const rows = await sbRequest('conversations', {
            method: 'POST',
            body: {
              user_id: user.id,
              kind,
              title,
              subject,
              solution_id: solution?.id ?? null,
              created_at: now,
              updated_at: now
            },
            prefer: 'return=representation'
          });
          id = rows?.[0]?.id;
          if (!id) return null;
          for (const m of seed) {
            await sbRequest('messages', {
              method: 'POST',
              body: { conversation_id: id, role: m.role, content: m.text, image_id: m.imageId ?? null, created_at: now },
              prefer: 'return=minimal'
            });
          }
        } else {
          const existing = await sbRequest('conversations', { query: `id=eq.${enc(id)}&select=id&limit=1` });
          if (!existing?.length) return null;
        }
        await sbRequest('messages', {
          method: 'POST',
          body: { conversation_id: id, role: 'user', content: text, image_id: imageId, created_at: now },
          prefer: 'return=minimal'
        });
        await sbRequest('messages', {
          method: 'POST',
          body: { conversation_id: id, role: 'assistant', content: answer, image_id: null, created_at: now },
          prefer: 'return=minimal'
        });
        await sbRequest('conversations', {
          method: 'PATCH',
          query: `id=eq.${enc(id)}`,
          body: { updated_at: now, subject },
          prefer: 'return=minimal'
        });
        return id;
      }

      if (!id) {
        const title = solution?.title || makeTitle(text, answer);
        id = Number(run('INSERT INTO conversations(user_id,kind,title,subject,solution_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',
          user.id, kind, title, subject, solution?.id ?? null, now, now).lastInsertRowid);
        for (const m of seed) {
          run('INSERT INTO messages(conversation_id,role,content,image_id,created_at) VALUES(?,?,?,?,?)', id, m.role, m.text, m.imageId ?? null, now);
        }
      } else if (!get('SELECT 1 FROM conversations WHERE id=?', id)) return null;
      run('INSERT INTO messages(conversation_id,role,content,image_id,created_at) VALUES(?,?,?,?,?)', id, 'user', text, imageId, now);
      run('INSERT INTO messages(conversation_id,role,content,image_id,created_at) VALUES(?,?,?,?,?)', id, 'assistant', answer, null, now);
      run('UPDATE conversations SET updated_at=?, subject=? WHERE id=?', now, subject, id);
      return id;
    };

    try {
      const out = await askAI({
        userId: user.id, kind, system, messages, signal: stream.signal,
        onDelta: (delta) => stream.send('delta', { text: delta })
      });
      const conversationId = await save(out.text);
      stream.send('done', { conversationId, text: out.text });
    } catch (err) {
      if (err.partial) await save(err.partial);
      throw err;
    }
  });
});

/* ---------- Báo cáo câu trả lời không phù hợp ---------- */
route('POST', '/api/reports', { auth: true }, async ({ user, body }) => {
  rateLimit(`report:${user.id}`, 10, 3600_000);
  const reason = ['unsafe', 'wrong', 'other'].includes(body.reason) ? body.reason : 'other';
  const note = str(body.note, { max: 500, name: 'Mô tả' });
  const excerpt = String(body.excerpt || '').slice(0, 4000);
  if (!excerpt.trim()) throw new HttpError(400, 'Không có nội dung để báo cáo.');
  if (hasSupabaseAuth()) {
    await sbRequest('reports', {
      method: 'POST',
      body: { user_id: user.id, reason, note, excerpt, created_at: Date.now() },
      prefer: 'return=minimal'
    });
    return { ok: true };
  }
  run('INSERT INTO reports(user_id,reason,note,excerpt,created_at) VALUES(?,?,?,?,?)', user.id, reason, note, excerpt, Date.now());
  return { ok: true };
});
