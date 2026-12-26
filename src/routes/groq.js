// AI thứ hai (Groq) để đối chiếu đáp án. Tệp độc lập, không sửa phần còn lại của web.
// Bật bằng biến môi trường GROQ_API_KEY.
// Điều khoản Groq yêu cầu người dùng từ 18 tuổi, nên mặc định chỉ tài khoản quản trị dùng được.
// Chỉ đặt GROQ_CHI_NGUOI_TU_18=1 khi mọi người dùng web đều đủ 18 tuổi.
import { route, HttpError } from '../http.js';

const env = (k, d = '') => (process.env[k] || '').trim() || d;
const MODEL = () => env('GROQ_MODEL', 'qwen/qwen3.8-27b');
const DAILY = 30; // mỗi người mỗi ngày; gói free của Groq tính chung cho cả web
const used = new Map();

const allowed = (user) => Boolean(env('GROQ_API_KEY')) && Boolean(user) &&
  (user.role === 'admin' || env('GROQ_CHI_NGUOI_TU_18') === '1');

const SYSTEM = `Bạn là gia sư giải bài tập. Giải từng bước, rõ và gọn, bằng ngôn ngữ của đề bài (mặc định tiếng Việt).
Viết công thức bằng LaTeX đặt trong $...$. Dòng cuối ghi "**Đáp án:** ..." .
Nếu đề hoặc ảnh không rõ, hãy nói rõ chỗ nào không đọc được, không tự đoán.
Người hỏi có thể là học sinh: chỉ hỗ trợ việc học và giữ nội dung phù hợp lứa tuổi.`;

route('GET', '/api/groq', {}, ({ user }) => ({ allowed: allowed(user), model: MODEL() }));

route('POST', '/api/groq', { auth: true, bodyLimit: 7 * 1024 * 1024 }, async ({ user, body }) => {
  if (!allowed(user)) throw new HttpError(403, 'Tài khoản này chưa được dùng Groq.');

  const question = String(body.question || '').trim().slice(0, 8000);
  const image = typeof body.image === 'string' && /^data:image\/(png|jpeg|webp);base64,/.test(body.image) ? body.image : null;
  if (!question && !image) throw new HttpError(400, 'Chưa có đề bài.');

  const key = `${new Date().toDateString()}:${user.id ?? user.email}`;
  if ((used.get(key) || 0) >= DAILY) throw new HttpError(429, 'Bạn đã dùng hết lượt hỏi Groq hôm nay.');
  used.set(key, (used.get(key) || 0) + 1);

  const text = question || 'Hãy đọc đề trong ảnh rồi giải.';
  const model = MODEL();
  let res;
  try {
    res = await fetch(`${env('GROQ_BASE_URL', 'https://api.groq.com/openai/v1')}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env('GROQ_API_KEY')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        max_completion_tokens: 4096,
        ...(model.startsWith('qwen/') ? { reasoning_format: 'hidden' } : {}),
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: image ? [{ type: 'text', text }, { type: 'image_url', image_url: { url: image } }] : text }
        ]
      }),
      signal: AbortSignal.timeout(90_000)
    });
  } catch {
    used.set(key, used.get(key) - 1);
    throw new HttpError(502, 'Không kết nối được Groq. Hãy thử lại.');
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    used.set(key, used.get(key) - 1);
    console.error(`[Groq] HTTP ${res.status}: ${data.error?.message || ''}`);
    if (res.status === 429) throw new HttpError(429, 'Groq đang hết lượt miễn phí. Đợi một phút (hoặc đến mai) rồi thử lại.');
    if (res.status === 413) throw new HttpError(413, 'Đề hoặc ảnh quá lớn so với gói miễn phí của Groq. Hãy cắt ảnh nhỏ lại.');
    if (res.status === 401) throw new HttpError(502, 'Key Groq không đúng. Kiểm tra GROQ_API_KEY trên Render.');
    throw new HttpError(502, `Groq đang lỗi (HTTP ${res.status}). Xem Logs trên Render.`);
  }

  const choice = data.choices?.[0];
  const answer = String(choice?.message?.content || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
  if (!answer) throw new HttpError(502, 'Groq không trả về câu trả lời. Hãy thử lại.');
  return { answer, model, truncated: choice.finish_reason === 'length' };
});
