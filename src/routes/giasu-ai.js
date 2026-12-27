// Gia sư AI: thêm Cloudflare Workers AI, Groq và NVIDIA NIM bên cạnh AI chính. Tệp độc lập, không sửa phần còn lại của web.
// Gemini vẫn đi qua khung chat gốc (/api/chat). Các AI ở đây không ghi gì vào cơ sở dữ liệu.
//
// Cloudflare: gói Workers Free có 10.000 neuron/ngày, hết thì báo lỗi chứ không tính tiền
// (đừng nâng lên Workers Paid nếu không muốn bị tính phí). Mọi tài khoản đã đăng nhập dùng được.
// NVIDIA NIM: gói miễn phí là gói DÙNG THỬ (NVIDIA API Trial Terms): chỉ để thử nghiệm, đánh giá,
// không dùng cho người dùng thật, không gửi thông tin cá nhân. Vì vậy chỉ tài khoản quản trị dùng được.
import { route, HttpError, rateLimit } from '../http.js';

const env = (k, d = '') => (process.env[k] || '').trim() || d;
const DAILY = 50; // mặc định: mỗi người, mỗi AI, mỗi ngày
const used = new Map();

const SYSTEM = `Bạn là gia sư của Thaiphu Exam. Giải thích rõ ràng, từng bước, bằng ngôn ngữ của người hỏi (mặc định tiếng Việt).
Viết công thức bằng LaTeX đặt trong $...$. Nếu không chắc, hãy nói là không chắc, không tự bịa.
Người hỏi có thể là học sinh: chỉ hỗ trợ việc học và giữ nội dung phù hợp lứa tuổi.`;

const PROVIDERS = {
  cloudflare: {
    name: 'Cloudflare AI',
    keyName: 'CLOUDFLARE_API_TOKEN',
    required: ['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN'],
    // Chưa cấu hình thì người dùng thường không thấy gì; CLOUDFLARE_CHI_QUAN_TRI=1 để thử trước.
    allowed: (user) => user.role === 'admin' || (configured(PROVIDERS.cloudflare) && env('CLOUDFLARE_CHI_QUAN_TRI') !== '1'),
    model: () => env('CLOUDFLARE_MODEL', '@cf/zai-org/glm-4.7-flash'),
    base: () => env('CLOUDFLARE_BASE_URL', `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env('CLOUDFLARE_ACCOUNT_ID'))}/ai/v1`),
    // Tắt "suy nghĩ" để tiết kiệm hạn mức chung; bật bằng CLOUDFLARE_SUY_NGHI=1.
    body: (model) => {
      const think = env('CLOUDFLARE_SUY_NGHI') === '1';
      return {
        max_completion_tokens: think ? 4096 : 2048,
        ...(model.startsWith('@cf/zai-org/') ? { chat_template_kwargs: { enable_thinking: think } } : {})
      };
    },
    daily: () => Number(env('CLOUDFLARE_LUOT_MOI_NGUOI', '20')) || 20,
    perMinute: 30, // cả web
    perUserMinute: 5,
    error: cloudflareError
  },
  groq: {
    name: 'Groq',
    keyName: 'GROQ_API_KEY',
    allowed: (user) => user.role === 'admin' || env('GROQ_CHI_NGUOI_TU_18') === '1',
    model: () => env('GROQ_MODEL', 'qwen/qwen3.8-27b'),
    base: () => env('GROQ_BASE_URL', 'https://api.groq.com/openai/v1'),
    body: (model) => ({ max_completion_tokens: 4096, ...(model.startsWith('qwen/') ? { reasoning_format: 'hidden' } : {}) })
  },
  nvidia: {
    name: 'NVIDIA NIM',
    keyName: 'NVIDIA_API_KEY',
    allowed: (user) => user.role === 'admin',
    model: () => env('NVIDIA_MODEL', 'z-ai/glm-5.3-flash'),
    base: () => env('NVIDIA_BASE_URL', 'https://integrate.api.nvidia.com/v1'),
    body: () => ({ max_tokens: 4096 }),
    perMinute: 20 // gói dùng thử khoảng 40 yêu cầu/phút
  }
};

function configured(p) {
  return (p.required || [p.keyName]).every((k) => env(k));
}

const status = (p, user) => ({
  allowed: Boolean(user) && p.allowed(user),
  configured: configured(p),
  model: p.model()
});

route('GET', '/api/giasu-ai', {}, ({ user }) => ({
  cloudflare: status(PROVIDERS.cloudflare, user),
  groq: status(PROVIDERS.groq, user),
  nvidia: status(PROVIDERS.nvidia, user)
}));

/** Mã lỗi riêng của Workers AI (tài liệu "Errors"). Người dùng thường không thấy chi tiết cấu hình. */
function cloudflareError(p, res, data, user) {
  const first = data.errors?.[0] || data.error || data;
  const code = Number(first.code ?? data.internalCode) || Number(String(first.message || '').match(/\b(3036|3040|5035|5007|3007|3006)\b/)?.[1]);
  const setup = (detail) => new HttpError(502, user.role === 'admin' ? detail : `${p.name} tạm thời không dùng được. Hãy chọn AI khác.`);
  if (code === 3036) return new HttpError(429, `${p.name} đã hết hạn mức miễn phí hôm nay (chung cho cả web). Mở lại lúc 7 giờ sáng (giờ Việt Nam).`);
  if (code === 3040) return new HttpError(429, `${p.name} đang quá đông. Thử lại sau ít phút.`);
  if (code === 3007 || res.status === 408) return new HttpError(504, `${p.name} trả lời quá lâu. Thử lại hoặc chọn AI khác.`);
  if (code === 3006 || res.status === 413) return new HttpError(413, 'Cuộc trò chuyện quá dài. Hãy xóa và hỏi lại.');
  if (code === 5035) return setup(`Model ${p.model()} cần gói Workers Paid (có tính phí). Đổi CLOUDFLARE_MODEL sang model của gói Free.`);
  if (code === 5007 || res.status === 404) return setup(`Không tìm thấy model ${p.model()} hoặc Account ID sai. Kiểm tra CLOUDFLARE_MODEL và CLOUDFLARE_ACCOUNT_ID.`);
  if (res.status === 401 || res.status === 403) return setup('Token hoặc Account ID của Cloudflare sai, hoặc token thiếu quyền Workers AI.');
  if (res.status === 429) return new HttpError(429, `${p.name} đang nhận quá nhiều yêu cầu. Thử lại sau ít phút.`);
  return setup(`${p.name} đang lỗi (HTTP ${res.status}). Các AI khác vẫn dùng được.`);
}

/** Đổi mã lỗi của nhà cung cấp thành thông báo dễ hiểu. Không tự chuyển sang AI hay gói khác. */
function providerError(p, res) {
  const n = p.name;
  const wait = Number(res.headers.get('retry-after'));
  switch (res.status) {
    case 401: return new HttpError(502, `Key ${n} sai hoặc đã hết hạn. Kiểm tra ${p.keyName} trên Render.`);
    case 402: return new HttpError(429, `Đã hết hạn mức miễn phí của ${n}. Web không tự mua thêm.`);
    case 403: return new HttpError(502, `Key ${n} không có quyền dùng model ${p.model()}.`);
    case 404:
    case 410: return new HttpError(502, `Model ${p.model()} không còn trên ${n}. Đổi sang model khác bằng biến ${n === 'Groq' ? 'GROQ_MODEL' : 'NVIDIA_MODEL'}.`);
    case 413: return new HttpError(413, `Cuộc trò chuyện quá dài so với gói miễn phí của ${n}. Hãy xóa và hỏi lại.`);
    case 429: return new HttpError(429, `${n} đang hết lượt miễn phí. Thử lại sau ${wait > 0 ? `${Math.ceil(wait)} giây` : 'ít phút'}.`);
    default: return new HttpError(502, `${n} đang lỗi (HTTP ${res.status}). Các AI khác vẫn dùng được.`);
  }
}

async function ask(p, messages, user) {
  const seconds = Number(env('AI_PHU_TIMEOUT_GIAY', '90')) || 90;
  const model = p.model();
  let res;
  let data;
  try {
    res = await fetch(`${p.base()}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env(p.keyName)}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ model, stream: false, ...p.body(model), messages: [{ role: 'system', content: SYSTEM }, ...messages] }),
      signal: AbortSignal.timeout(seconds * 1000)
    });
    if (res.status === 202) throw new HttpError(503, `${p.name} đang quá tải (yêu cầu bị xếp hàng). Thử lại sau.`);
    data = await res.json().catch((err) => {
      if (err.name === 'TimeoutError' || err.name === 'AbortError') throw err;
      return {};
    });
  } catch (err) {
    if (err instanceof HttpError) throw err;
    if (err.name === 'TimeoutError' || err.name === 'AbortError') {
      throw new HttpError(504, `${p.name} trả lời quá lâu (hơn ${seconds} giây). Thử lại hoặc chọn AI khác.`);
    }
    console.error(`[${p.name}] lỗi kết nối: ${err.cause?.code || err.message}`);
    throw new HttpError(502, `Không kết nối được ${p.name}. Các AI khác vẫn dùng được.`);
  }
  if (!res.ok) {
    console.error(`[${p.name}] HTTP ${res.status}: ${String(data.error?.message || data.errors?.[0]?.message || data.message || data.detail || data.title || '').slice(0, 300)}`);
    throw p.error ? p.error(p, res, data, user) : providerError(p, res);
  }
  const choice = data.choices?.[0];
  const answer = String(choice?.message?.content || '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
  if (!answer) throw new HttpError(502, `${p.name} không trả về câu trả lời. Hãy thử lại.`);
  return { answer, model, truncated: choice.finish_reason === 'length' };
}

route('POST', '/api/giasu-ai', { auth: true, bodyLimit: 256 * 1024 }, async ({ user, body }) => {
  const id = Object.hasOwn(PROVIDERS, body.provider) ? body.provider : null;
  const p = id && PROVIDERS[id];
  if (!p) throw new HttpError(400, 'Không có nhà cung cấp AI này.');
  if (!p.allowed(user)) throw new HttpError(403, `Tài khoản này chưa được dùng ${p.name}.`);
  if (!configured(p)) throw new HttpError(503, `${p.name} chưa được cấu hình. Thêm ${(p.required || [p.keyName]).join(' và ')} trên Render. Các AI khác vẫn dùng được.`);

  // Chỉ nhận vai trò user/assistant; giữ 12 lượt gần nhất để không vượt hạn mức.
  const messages = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string' && m.content.trim())
    .slice(-12)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 8000) }));
  while (messages[0]?.role === 'assistant') messages.shift();
  if (messages.at(-1)?.role !== 'user') throw new HttpError(400, 'Chưa có câu hỏi.');
  const subject = String(body.subject || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  if (subject) messages[messages.length - 1].content = `[Môn: ${subject}]\n${messages.at(-1).content}`;

  const uid = user.id ?? user.email;
  const key = `${new Date().toISOString().slice(0, 10)}:${id}:${uid}`;
  if ((used.get(key) || 0) >= (p.daily?.() ?? DAILY)) throw new HttpError(429, `Bạn đã dùng hết lượt hỏi ${p.name} hôm nay.`);
  if (p.perUserMinute) rateLimit(`giasu-ai:${id}:${uid}`, p.perUserMinute, 60_000);
  if (p.perMinute) rateLimit(`giasu-ai:${id}`, p.perMinute, 60_000);
  used.set(key, (used.get(key) || 0) + 1);
  try {
    return await ask(p, messages, user);
  } catch (err) {
    used.set(key, used.get(key) - 1); // lỗi thì không tính lượt
    throw err;
  }
});
