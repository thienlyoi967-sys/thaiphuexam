import { config } from './config.js';

export const hasSupabaseAuth = () => Boolean(config.supabaseUrl && config.supabaseServiceKey);

function restUrl(table, query = '') {
  const base = config.supabaseUrl.replace(/\/+$/, '');
  return `${base}/rest/v1/${table}${query ? `?${query}` : ''}`;
}

export async function sbRequest(table, { method = 'GET', query = '', body, prefer } = {}) {
  const headers = { apikey: config.supabaseServiceKey, 'Content-Type': 'application/json' };
  // Khóa cũ (eyJ...) cần thêm Authorization; khóa mới (sb_secret_...) không phải JWT nên chỉ gửi ở "apikey".
  if (!config.supabaseServiceKey.startsWith('sb_')) headers.Authorization = `Bearer ${config.supabaseServiceKey}`;
  if (prefer) headers.Prefer = prefer;

  const res = await fetch(restUrl(table, query), {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Supabase ${table} ${method} ${res.status}: ${errText.slice(0, 300)}`);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}
