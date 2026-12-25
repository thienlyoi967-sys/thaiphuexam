import { config } from './config.js';
import { get, run, getConfig } from './db.js';
import { HttpError, rateLimit } from './http.js';
import { hasSupabaseAuth, sbRequest } from './supabase.js';

export const PROVIDERS = {
  anthropic: { label: 'Anthropic Claude', model: 'claude-sonnet-5-6' },
  openai: { label: 'OpenAI / tương thích', model: '' },
  ...(config.adultsOnly ? { gemini: { label: 'Google Gemini (chỉ từ 18 tuổi)', model: 'gemini-3.8-flash' } } : {})
};

/** Cấu hình AI đang dùng: cài đặt trong trang quản trị được ưu tiên hơn .env */
export function aiSettings() {
  let provider = getConfig('ai_provider') || config.provider;
  if (!PROVIDERS[provider]) provider = Object.keys(PROVIDERS).find((p) => config.keys[p]) || 'anthropic';
  const envModel = !config.provider || config.provider === provider ? config.model : '';
  const model = getConfig('ai_model') || envModel || PROVIDERS[provider].model;
  return {
    provider, model,
    key: config.keys[provider],
    ready: Boolean(config.keys[provider] && model),
    dailyLimit: Number(getConfig('daily_limit', config.dailyLimit))
  };
}

/* ---------- Hạn mức ---------- */
export function dayStart(now = Date.now()) {
  const offset = 7 * 3600 * 1000; // giờ Việt Nam
  return Math.floor((now + offset) / 86400000) * 86400000 - offset;
}

export const usedToday = (userId) => {
  try {
    return get('SELECT COUNT(*) n FROM usage_log WHERE user_id=? AND ok=1 AND created_at>=?', userId, dayStart())?.n ?? 0;
  } catch {
    return 0;
  }
};

const active = new Map(); // số yêu cầu AI đang chạy của mỗi người

/** Kiểm tra trước khi gọi AI; trả về hàm giải phóng. */
export function acquireAI(user) {
  const ai = aiSettings();
  if (!ai.ready) throw new HttpError(503, 'Chưa cấu hình API key AI. Quản trị viên hãy thêm key vào tệp .env rồi khởi động lại.');
  rateLimit(`ai:${user.id}`, 20, 60_000);
  const running = active.get(user.id) || 0;
  if (running >= 2) throw new HttpError(429, 'Hãy đợi câu trả lời trước hoàn tất.');
  if (user.role !== 'admin' && usedToday(user.id) + running >= ai.dailyLimit) {
    throw new HttpError(429, 'Bạn đã dùng hết lượt AI hôm nay. Hãy quay lại vào ngày mai.');
  }
  active.set(user.id, running + 1);
  return () => {
    const n = (active.get(user.id) || 1) - 1;
    n > 0 ? active.set(user.id, n) : active.delete(user.id);
  };
}

/* ---------- Gọi nhà cung cấp ---------- */
function buildRequest(ai, system, messages) {
  const base = config.baseUrls[ai.provider].replace(/\/+$/, '');
  if (ai.provider === 'anthropic') {
    return {
      url: `${base}/v1/messages`,
      headers: { 'x-api-key': ai.key, 'anthropic-version': '2023-06-01' },
      body: {
        model: ai.model, max_tokens: 16000, stream: true, system,
        messages: messages.map((m) => ({
          role: m.role,
          content: [
            ...(m.image ? [{ type: 'image', source: { type: 'base64', media_type: m.image.mime, data: m.image.base64 } }] : []),
            { type: 'text', text: m.text || '(ảnh đính kèm)' }
          ]
        }))
      }
    };
  }
  if (ai.provider === 'gemini') {
    return {
      url: `${base}/v1beta/models/${encodeURIComponent(ai.model)}:streamGenerateContent?alt=sse`,
      headers: { 'x-goog-api-key': ai.key },
      body: {
        system_instruction: { parts: [{ text: system }] },
        contents: messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [
            ...(m.image ? [{ inline_data: { mime_type: m.image.mime, data: m.image.base64 } }] : []),
            { text: m.text || '(ảnh đính kèm)' }
          ]
        })),
        generationConfig: { maxOutputTokens: 16384 }
      }
    };
  }
  return {
    url: `${base}/chat/completions`,
    headers: { Authorization: `Bearer ${ai.key}` },
    body: {
      model: ai.model, stream: true,
      messages: [
        { role: 'system', content: system },
        ...messages.map((m) => ({
          role: m.role,
          content: m.image
            ? [{ type: 'text', text: m.text || '(ảnh đính kèm)' }, { type: 'image_url', image_url: { url: `data:${m.image.mime};base64,${m.image.base64}` } }]
            : m.text
        }))
      ]
    }
  };
}

const TRUNCATED = '\n\n> ⚠️ Câu trả lời bị cắt vì quá dài. Hãy yêu cầu "viết tiếp".';

/** Đọc một sự kiện SSE của nhà cung cấp, trả về đoạn văn bản mới (nếu có). */
function extractText(provider, data) {
  if (data.error) throw new Error(data.error.message || 'Lỗi từ dịch vụ AI');
  if (provider === 'anthropic') {
    if (data.type === 'content_block_delta' && data.delta?.type === 'text_delta') return data.delta.text;
    if (data.type === 'message_delta' && data.delta?.stop_reason === 'max_tokens') return TRUNCATED;
    if (data.type === 'message_delta' && data.delta?.stop_reason === 'refusal') return '\n\nMình không thể hỗ trợ nội dung này.';
    return '';
  }
  if (provider === 'gemini') {
    if (data.promptFeedback?.blockReason) return 'Mình không thể hỗ trợ nội dung này.';
    const c = data.candidates?.[0];
    let text = (c?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
    if (c?.finishReason === 'MAX_TOKENS') text += TRUNCATED;
    return text;
  }
  const choice = data.choices?.[0];
  return (choice?.delta?.content || '') + (choice?.finish_reason === 'length' ? TRUNCATED : '');
}

const STATUS_MESSAGES = {
  400: 'Dịch vụ AI từ chối yêu cầu. Hãy kiểm tra ảnh, nội dung hoặc tên model.',
  401: 'API key AI không hợp lệ.',
  403: 'API key AI không có quyền dùng model này.',
  404: 'Không tìm thấy model AI. Hãy kiểm tra cấu hình.',
  429: 'Dịch vụ AI đang quá tải hoặc đã hết hạn mức. Hãy thử lại sau.'
};

async function recordUsage(entry) {
  if (hasSupabaseAuth()) {
    try {
      await sbRequest('usage_log', { method: 'POST', body: entry, prefer: 'return=minimal' });
      return;
    } catch {
      // Bỏ qua nếu bảng usage_log trên Supabase chưa tạo.
    }
  }
  try {
    run(
      'INSERT INTO usage_log(user_id,kind,provider,model,ok,error,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?)',
      entry.user_id, entry.kind, entry.provider, entry.model, entry.ok, entry.error, entry.duration_ms, entry.created_at
    );
  } catch (err) {
    console.warn('[usage_log]', err.message);
  }
}

/**
 * Gọi AI và trả kết quả theo luồng.
 * messages: [{ role:'user'|'assistant', text, image?:{mime,base64} }]
 */
export async function askAI({ userId, kind, system, messages, onDelta, signal }) {
  const ai = aiSettings();
  const started = Date.now();
  const timeout = AbortSignal.timeout(180_000);
  let full = '';
  let failure = null;
  try {
    const req = buildRequest(ai, system, messages);
    const res = await fetch(req.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...req.headers },
      body: JSON.stringify(req.body),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout
    });
    if (!res.ok) {
      const detail = (await res.text()).slice(0, 500);
      console.error(`[AI ${ai.provider} ${res.status}] ${detail}`);
      failure = `HTTP ${res.status}: ${detail}`;
      throw new HttpError(502, STATUS_MESSAGES[res.status] || 'Dịch vụ AI tạm thời gặp lỗi. Hãy thử lại.');
    }
    const decoder = new TextDecoder();
    let buffer = '';
    const handle = (line) => {
      if (!line.startsWith('data:')) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;
      const text = extractText(ai.provider, JSON.parse(payload));
      if (text) { full += text; onDelta?.(text); }
    };
    for await (const chunk of res.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop();
      lines.forEach(handle);
    }
    handle(buffer + decoder.decode());
    if (!full.trim()) throw new HttpError(502, 'AI không trả về nội dung. Hãy thử lại.');
    return { text: full, model: ai.model, durationMs: Date.now() - started };
  } catch (err) {
    failure ??= signal?.aborted ? 'Người dùng dừng' : String(err.message || err);
    if (signal?.aborted) { err.partial = full; throw err; }
    if (err instanceof HttpError) throw err;
    console.error('[AI]', err);
    throw new HttpError(502, timeout.aborted ? 'AI phản hồi quá lâu. Hãy thử lại.' : 'Không kết nối được dịch vụ AI. Hãy thử lại.');
  } finally {
    await recordUsage({
      user_id: userId,
      kind,
      provider: ai.provider,
      model: ai.model,
      ok: failure && !signal?.aborted ? 0 : 1,
      error: failure?.slice(0, 300) ?? null,
      duration_ms: Date.now() - started,
      created_at: Date.now()
    });
  }
}

/* ---------- Lời nhắc hệ thống ---------- */
export const SUBJECTS = {
  auto: 'Tự nhận diện', math: 'Toán học', physics: 'Vật lý', chemistry: 'Hóa học', biology: 'Sinh học',
  literature: 'Ngữ văn', english: 'Tiếng Anh', history: 'Lịch sử', geography: 'Địa lý', informatics: 'Tin học', other: 'Môn khác'
};
export const LEVELS = { tieuhoc: 'Tiểu học', thcs: 'THCS (lớp 6–9)', thpt: 'THPT (lớp 10–12)', daihoc: 'Đại học', khac: 'Người học khác' };

function baseRules({ subject, level, language }) {
  return [
    'Bạn là Gia sư AI của Thaiphu Exam, nền tảng học tập cho học sinh Việt Nam.',
    `Người học ở cấp: ${LEVELS[level] || LEVELS.thpt}. Môn: ${SUBJECTS[subject] || SUBJECTS.auto}. Dùng kiến thức và cách trình bày phù hợp cấp học này.`,
    language === 'en'
      ? 'Reply in English unless the learner asks for another language.'
      : 'Trả lời bằng tiếng Việt chuẩn chính tả, trừ khi người học yêu cầu ngôn ngữ khác.',
    'Trình bày bằng Markdown. Công thức viết bằng LaTeX: $...$ trong dòng, $$...$$ trên dòng riêng.',
    'Không bịa dữ kiện. Nếu đề thiếu, sai hoặc ảnh không đọc rõ, hãy nói rõ và hỏi lại.',
    'Người học có thể là trẻ em: giữ nội dung phù hợp lứa tuổi và tập trung vào học tập. Nếu các em nói đang gặp nguy hiểm hoặc muốn tự làm hại bản thân, hãy quan tâm, khuyên báo ngay cho người lớn tin cậy và gọi Tổng đài Bảo vệ Trẻ em 111 hoặc cấp cứu 115.'
  ].join('\n');
}

export const solvePrompt = (o) => `${baseRules(o)}
Nhiệm vụ: giải bài tập thật chi tiết theo cấu trúc:
${o.hasImage ? '## Đề bài\n(chép lại đề trong ảnh)\n' : ''}## Phân tích
## Lời giải từng bước
## Đáp án
## Ghi nhớ
Ở mỗi bước, giải thích vì sao làm như vậy. Tự kiểm tra lại kết quả trước khi ghi đáp án. Với bài trắc nghiệm, nêu rõ phương án đúng. Nếu có nhiều bài, giải lần lượt.`;

export const tutorPrompt = (o) => `${baseRules(o)}
Nhiệm vụ: trò chuyện như một gia sư kiên nhẫn. Giải thích dễ hiểu, có ví dụ, khuyến khích người học tự suy nghĩ; khi các em cần lời giải đầy đủ thì trình bày đủ. Trả lời gọn, đúng trọng tâm câu hỏi.`;

export const OCR_PROMPT = 'Bạn là công cụ OCR. Chép lại CHÍNH XÁC toàn bộ chữ trong ảnh (tiếng Việt hoặc tiếng Anh, công thức toán/lý/hóa nếu có). Không thêm lời bình luận hay giải thích.';
