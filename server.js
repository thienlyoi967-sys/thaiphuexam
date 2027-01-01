import http from 'node:http';
import { config } from './src/config.js';
import { securityHeaders, sendJson, readJson, matchRoute, serveStatic, clientIp, HttpError } from './src/http.js';
import { currentSession, ensureAdmin } from './src/auth.js';
import { aiSettings } from './src/ai.js';
import './src/routes/account.js';
import './src/routes/study.js';
import './src/routes/admin.js';
import './src/routes/groq.js';
import './src/routes/giasu-ai.js';
import './src/routes/luyen-tap.js';
import './src/routes/thi-thu.js';
import './src/routes/lop-hoc.js';
import './src/routes/khoa-hoc.js';
import './src/routes/truong-hoc.js';
import './src/routes/bai-tap.js';
import './src/routes/tin-nhan.js';
import './src/routes/thu-vien.js';

/** Chống CSRF: yêu cầu thay đổi dữ liệu phải đến từ chính trang web này. */
function checkOrigin(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return;
  if (req.headers['x-requested-with'] !== 'ThaiphuExam') throw new HttpError(403, 'Yêu cầu không hợp lệ.');
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') throw new HttpError(403, 'Yêu cầu không hợp lệ.');
}

async function handleApi(req, res, url) {
  const match = matchRoute(req.method, url.pathname);
  if (!match) throw new HttpError(404, 'Không tìm thấy API.');
  checkOrigin(req);
  const session = await currentSession(req);
  if (match.options.auth && !session) throw new HttpError(401, 'Vui lòng đăng nhập để tiếp tục.');
  if (match.options.admin && session.user.role !== 'admin') throw new HttpError(403, 'Bạn không có quyền truy cập.');
  // Route nhận dữ liệu lớn có thể từ chối sớm, trước khi đọc vào bộ nhớ.
  const release = match.options.gate?.({ user: session?.user });
  try {
    const slow = release && setTimeout(() => req.destroy(), 180_000);
    let body;
    try { body = req.method === 'GET' ? {} : await readJson(req, match.options.bodyLimit || 256 * 1024); } finally { clearTimeout(slow); }
    const result = await match.handler({
      req, res, body, params: match.params, query: url.searchParams, ip: clientIp(req),
      user: session?.user || null, sessionHash: session?.hash
    });
    if (result !== undefined && !res.headersSent) sendJson(req, res, 200, result);
  } finally { release?.(); }
}

export const server = http.createServer(async (req, res) => {
  try {
    securityHeaders(req, res);
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
    else if (req.method === 'GET' || req.method === 'HEAD') await serveStatic(req, res, url.pathname);
    else throw new HttpError(405, 'Phương thức không được hỗ trợ.');
  } catch (err) {
    const status = err instanceof HttpError ? err.status : 500;
    if (status === 500) console.error(err);
    if (res.headersSent) return res.end();
    sendJson(req, res, status, { error: status === 500 ? 'Máy chủ gặp lỗi. Vui lòng thử lại.' : err.message });
  }
});

await ensureAdmin();
server.listen(config.port, config.host, () => {
  const ai = aiSettings();
  console.log(`\n  THAIPHU EXAM đang chạy tại http://localhost:${config.port}`);
  if (config.keys.gemini && !config.adultsOnly) {
    console.log('  [!] Có GEMINI_API_KEY nhưng Gemini đang tắt. Đọc mục "API AI" trong README trước khi bật.');
  }
  console.log(ai.ready ? `  AI: ${ai.provider} · ${ai.model}` : '  [!] Chưa có API key AI — xem tệp .env.example');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
  });
}
