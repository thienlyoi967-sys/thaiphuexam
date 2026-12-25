import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* không có .env: dùng biến môi trường */ }

const env = (k, d = '') => (process.env[k] ?? '').trim() || d;

export const config = {
  port: Number(env('PORT', '3000')),
  host: env('HOST', '0.0.0.0'),
  dataDir: path.resolve(ROOT, env('DATA_DIR', './data')),
  publicDir: path.join(ROOT, 'public'),
  trustProxy: env('TRUST_PROXY', '0') === '1',
  adminEmail: env('ADMIN_EMAIL').toLowerCase(),
  adminPassword: env('ADMIN_PASSWORD'),
  provider: env('AI_PROVIDER').toLowerCase(),
  model: env('AI_MODEL'),
  dailyLimit: Number(env('DAILY_AI_LIMIT', '50')),
  // Điều khoản Gemini API cấm dùng cho ứng dụng mà người dưới 18 tuổi có thể truy cập,
  // nên Gemini chỉ bật khi người vận hành tự xác nhận chỉ có người từ 18 tuổi dùng.
  adultsOnly: env('GEMINI_CHI_NGUOI_TU_18', '0') === '1',
  keys: {
    gemini: env('GEMINI_API_KEY'),
    anthropic: env('ANTHROPIC_API_KEY'),
    openai: env('OPENAI_API_KEY')
  },
  baseUrls: {
    gemini: env('GEMINI_BASE_URL', 'https://generativelanguage.googleapis.com'),
    anthropic: env('ANTHROPIC_BASE_URL', 'https://api.anthropic.com'),
    openai: env('OPENAI_BASE_URL', 'https://api.openai.com/v1')
  }
};
