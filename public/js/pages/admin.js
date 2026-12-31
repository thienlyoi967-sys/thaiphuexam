import { $, $$, esc, icon, toast, confirmDialog, modal, copyText, fmtDate, options, LEVELS } from '../ui.js';
import { t } from '../i18n.js';
import { state, api, refreshMe } from '../core.js';

const TABS = [['stats', 'Tổng quan', 'chart'], ['teachers', 'Giáo viên', 'cap'], ['users', 'Người dùng', 'users'], ['ai', 'Cấu hình AI', 'gear'], ['news', 'Thông báo', 'bell'], ['reports', 'Báo cáo', 'flag'], ['logs', 'Nhật ký', 'list']];
const KINDS = { solve: 'Giải bài', tutor: 'Gia sư', ocr: 'OCR', test: 'Kiểm tra' };
const TYPES = [['system', 'Hệ thống'], ['feature', 'Tính năng mới'], ['promo', 'Khuyến mãi']];

export function render(view, params) {
  let alive = true;
  view.innerHTML = `
  <header class="page-head"><span class="head-icon">${icon('shield')}</span><div><h1>${t('Quản trị')}</h1><p>${t('Quản lý người dùng, AI và thông báo')}</p></div></header>
  <div class="tabs">${TABS.map(([id, label, ic]) => `<button type="button" data-tab="${id}">${icon(ic)} ${t(label)}</button>`).join('')}</div>
  <div data-body></div>`;
  const body = $('[data-body]', view);
  let tab = TABS.some(([id]) => id === params.get('tab')) ? params.get('tab') : 'stats';

  const act = async (fn) => {
    try { await fn(); await show(tab); } catch (err) { toast(err.message, 'error'); }
  };

  const pages = {
    async stats() {
      const s = await api('/api/admin/stats');
      const max = Math.max(1, ...s.days.map((d) => d.requests));
      return {
        html: `<div class="stats">${[['Người dùng', s.users], ['Đăng ký mới hôm nay', s.newToday], ['Hoạt động hôm nay', s.activeToday], ['Bài giải đã lưu', s.solutions], ['Cuộc trò chuyện Gia sư', s.conversations], ['Lượt gọi AI hôm nay', s.requestsToday], ['Lỗi AI hôm nay', s.errorsToday], ['Báo cáo chờ xử lý', s.openReports]]
          .map(([label, n]) => `<div class="panel"><b>${n}</b><span>${t(label)}</span></div>`).join('')}</div>
          <section class="panel"><h3>${t('Lượt gọi AI 7 ngày gần đây')}</h3><div class="bars">${s.days
            .map((d) => `<div><b>${d.requests}</b><i style="height:${Math.round((d.requests / max) * 100)}%"></i><span>${new Date(d.from).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', timeZone: 'Asia/Ho_Chi_Minh' })}</span></div>`).join('')}</div></section>`
      };
    },

    async users(query = '', offset = 0) {
      const { items, total } = await api(`/api/admin/users?q=${encodeURIComponent(query)}&offset=${offset}`);
      return {
        html: `<section class="panel"><form class="row" data-search><input type="search" name="q" value="${esc(query)}" placeholder="${t('Tìm theo tên hoặc email…')}"><button class="btn small">${icon('search')} ${t('Tìm')}</button></form>
          <div class="table-wrap"><table><thead><tr><th>${t('Người dùng')}</th><th>${t('Vai trò')}</th><th>${t('Trạng thái')}</th><th>${t('Bài giải')}</th><th>${t('Lượt AI')}</th><th>${t('Đăng nhập gần nhất')}</th><th>${t('Thao tác')}</th></tr></thead><tbody>
          ${items.map((u) => `<tr data-id="${u.id}" data-status="${u.status}" data-role="${u.role}"><td><b>${esc(u.name)}</b><small>${esc(u.email)}</small></td>
            <td>${u.role === 'admin' ? 'Admin' : t(LEVELS.find((l) => l[0] === u.level)?.[1] || 'Người học khác')}</td>
            <td><em class="tag ${u.status === 'active' ? 'ok' : 'bad'}">${t(u.status === 'active' ? 'Hoạt động' : 'Đã khóa')}</em></td>
            <td>${u.solutions}</td><td>${u.requests}</td><td>${fmtDate(u.lastLoginAt)}</td>
            <td>${u.id === state.user.id ? `<small>${t('(bạn)')}</small>` : `<div class="row">
              <button type="button" class="icon-btn" data-do="lock" title="${t(u.status === 'active' ? 'Khóa' : 'Mở khóa')}">${icon('lock')}</button>
              <button type="button" class="icon-btn" data-do="role" title="${t(u.role === 'admin' ? 'Gỡ quyền quản trị' : 'Cấp quyền quản trị')}">${icon('crown')}</button>
              <button type="button" class="icon-btn" data-do="password" title="${t('Cấp lại mật khẩu')}">${icon('refresh')}</button>
              <button type="button" class="icon-btn" data-do="delete" title="${t('Xóa')}">${icon('trash')}</button></div>`}</td></tr>`).join('')}
          </tbody></table></div>
          <div class="row end"><span class="muted">${total} ${t('tài khoản')}</span><button type="button" class="btn ghost small" data-prev ${offset ? '' : 'disabled'}>‹</button><button type="button" class="btn ghost small" data-next ${offset + 20 < total ? '' : 'disabled'}>›</button></div></section>`,
        bind() {
          const go = (q, o) => show('users', q, o);
          $('[data-search]', body).onsubmit = (e) => { e.preventDefault(); go(new FormData(e.target).get('q'), 0); };
          $('[data-prev]', body).onclick = () => go(query, offset - 20);
          $('[data-next]', body).onclick = () => go(query, offset + 20);
          $$('[data-do]', body).forEach((b) => {
            b.onclick = async () => {
              const row = b.closest('tr').dataset;
              const url = `/api/admin/users/${row.id}`;
              const what = b.dataset.do;
              if (!(await confirmDialog(`${b.title}?`))) return;
              if (what === 'lock') return act(() => api(url, { method: 'PATCH', body: { status: row.status === 'active' ? 'locked' : 'active' } }));
              if (what === 'role') return act(() => api(url, { method: 'PATCH', body: { role: row.role === 'admin' ? 'user' : 'admin' } }));
              if (what === 'delete') return act(() => api(url, { method: 'DELETE' }));
              try {
                const { password } = await api(`${url}/reset-password`, { method: 'POST', body: {} });
                const m = modal({ title: t('Mật khẩu tạm thời'), html: `<p class="secret">${esc(password)}</p><p>${t('Gửi cho người dùng và nhắc họ đổi mật khẩu sau khi đăng nhập.')}</p><button type="button" class="btn block">${t('Sao chép')}</button>` });
                $('.btn', m.el).onclick = () => copyText(password);
              } catch (err) { toast(err.message, 'error'); }
            };
          });
        }
      };
    },

    async teachers() {
      const { requests, teachers } = await api('/api/giao-vien/danh-sach');
      const who = (x) => `<div class="conv"><b>${esc(x.name)}</b><small>${esc(x.email)}</small>${x.school || x.subject ? `<small>${esc(x.school)}${x.subject ? ` · ${t('Môn')} ${esc(x.subject)}` : ''}</small>` : ''}</div>`;
      return {
        html: `<section class="panel narrow"><h3>${t('Chờ xác thực')} (${requests.length})</h3>
          <p class="muted small">${t('Chỉ duyệt khi bạn chắc đây là giáo viên (hỏi trực tiếp hoặc liên hệ qua email). Giáo viên tạo được khóa học, giao đề, cấp giấy khen mang tên Thaiphu Exam.')}</p>
          <ul class="conv-list">${requests.map((x) => `<li data-id="${x.id}" data-name="${esc(x.name)}">${who(x)}<div class="stack"><button type="button" class="btn small" data-do="ok">${icon('check')} ${t('Duyệt')}</button><button type="button" class="btn ghost small" data-do="no">${t('Từ chối')}</button></div></li>`).join('') || `<li class="empty">${t('Không có yêu cầu nào.')}</li>`}</ul></section>
          <section class="panel narrow"><h3>${t('Giáo viên đã duyệt')} (${teachers.length})</h3>
          <ul class="conv-list">${teachers.map((x) => `<li data-id="${x.id}" data-name="${esc(x.name)}">${who(x)}<button type="button" class="btn ghost small" data-do="revoke">${t('Gỡ quyền')}</button></li>`).join('') || `<li class="empty">${t('Chưa có giáo viên nào.')}</li>`}</ul></section>`,
        bind() {
          $$('[data-do]', body).forEach((b) => {
            b.onclick = async () => {
              const { id, name } = b.closest('li').dataset;
              if (b.dataset.do === 'revoke') {
                if (!(await confirmDialog(`${t('Gỡ quyền giáo viên và thu hồi mọi giấy khen đã cấp của')} ${name}?`, 'Gỡ quyền'))) return;
                return act(() => api(`/api/giao-vien/${id}/thu-hoi`, { method: 'POST', body: { certificates: true } }));
              }
              const approve = b.dataset.do === 'ok';
              if (!(await confirmDialog(`${t(approve ? 'Xác nhận đây là giáo viên' : 'Từ chối yêu cầu của')} ${name}?`, approve ? 'Duyệt' : 'Từ chối'))) return;
              act(() => api(`/api/giao-vien/${id}/duyet`, { method: 'POST', body: { approve } }));
            };
          });
        }
      };
    },

    async ai() {
      const c = await api('/api/admin/config');
      return {
        html: `<section class="panel narrow"><h3>${t('Nhà cung cấp AI')}</h3><form class="stack">
          <label>${t('Nhà cung cấp')}<select name="provider">${c.providers.map((p) => `<option value="${p.id}"${p.id === c.provider ? ' selected' : ''}>${esc(p.label)} — ${t(p.hasKey ? 'đã có key' : 'chưa có key')}</option>`).join('')}</select></label>
          <label>${t('Model (để trống dùng mặc định)')}<input name="model" value="${esc(c.modelOverride)}" placeholder="${esc(c.model)}"></label>
          <label>${t('Số lượt AI mỗi người mỗi ngày')}<input name="dailyLimit" type="number" min="0" max="100000" value="${c.dailyLimit}" required></label>
          <label class="check"><input type="checkbox" name="registrationOpen"${c.registrationOpen ? ' checked' : ''}> ${t('Cho phép đăng ký tài khoản mới')}</label>
          <p class="muted small">${t('API key chỉ đặt trong tệp .env trên máy chủ, không bao giờ gửi tới trình duyệt.')}</p>
          <div class="row wrap"><button class="btn">${t('Lưu')}</button><button type="button" class="btn ghost" data-test>${icon('bolt')} ${t('Kiểm tra kết nối')}</button></div>
          <p data-result></p></form></section>`,
        bind() {
          const form = $('form', body);
          form.onsubmit = (e) => {
            e.preventDefault();
            const f = new FormData(form);
            act(async () => {
              await api('/api/admin/config', { method: 'PUT', body: { provider: f.get('provider'), model: f.get('model'), dailyLimit: Number(f.get('dailyLimit')), registrationOpen: f.has('registrationOpen') } });
              await refreshMe();
              toast(t('Đã lưu cài đặt.'), 'ok');
            });
          };
          $('[data-test]', body).onclick = async (e) => {
            const button = e.currentTarget;
            const out = $('[data-result]', body);
            button.disabled = true;
            out.textContent = t('Đang kiểm tra cấu hình đã lưu…');
            try {
              const r = await api('/api/admin/config/test', { method: 'POST', body: {} });
              out.textContent = `✅ ${r.model}: "${r.reply.trim()}" (${r.durationMs} ms)`;
            } catch (err) { out.textContent = `❌ ${err.message}`; }
            button.disabled = false;
          };
        }
      };
    },

    async news() {
      const { items } = await api('/api/admin/announcements');
      return {
        html: `<section class="panel narrow"><h3>${t('Gửi thông báo mới')}</h3><form class="stack">
          <label>${t('Loại')}<select name="type">${options(TYPES, 'system')}</select></label>
          <label>${t('Tiêu đề')}<input name="title" maxlength="120" required></label>
          <label>${t('Nội dung')}<textarea name="body" rows="3" maxlength="1000" required></textarea></label>
          <button class="btn">${icon('send')} ${t('Đăng')}</button></form></section>
          <section class="panel narrow"><h3>${t('Đã đăng')}</h3><ul class="conv-list">${items.map((a) => `<li data-id="${a.id}"><div class="conv"><b>${esc(a.title)}</b><small>${t(TYPES.find((x) => x[0] === a.type)?.[1] || '')} · ${fmtDate(a.created_at)}</small><p>${esc(a.body)}</p></div><button type="button" class="icon-btn" aria-label="${t('Xóa')}">${icon('trash')}</button></li>`).join('') || `<li class="empty">${t('Chưa có thông báo.')}</li>`}</ul></section>`,
        bind() {
          $('form', body).onsubmit = (e) => {
            e.preventDefault();
            const data = Object.fromEntries(new FormData(e.target));
            act(async () => { await api('/api/admin/announcements', { method: 'POST', body: data }); await refreshMe(); toast(t('Đã đăng thông báo.'), 'ok'); });
          };
          $$('li[data-id] button', body).forEach((b) => {
            b.onclick = async () => {
              if (await confirmDialog(t('Xóa thông báo này?'), 'Xóa')) act(async () => { await api(`/api/admin/announcements/${b.closest('li').dataset.id}`, { method: 'DELETE' }); await refreshMe(); });
            };
          });
        }
      };
    },

    async reports() {
      const { items } = await api('/api/admin/reports');
      const REASONS = { unsafe: 'Nội dung không phù hợp hoặc gây hại', wrong: 'Trả lời sai', other: 'Lý do khác' };
      return {
        html: `<section class="panel narrow"><h3>${t('Câu trả lời bị báo cáo')}</h3><ul class="conv-list">${items.map((r) => `<li data-id="${r.id}"><div class="conv"><b>${t(REASONS[r.reason] || 'Lý do khác')}</b>
            <small>${esc(r.email)} · ${fmtDate(r.createdAt)}</small>${r.note ? `<p>${esc(r.note)}</p>` : ''}
            <details><summary>${t('Xem câu trả lời')}</summary><p class="excerpt">${esc(r.excerpt)}</p></details></div>
            ${r.status === 'open' ? `<button type="button" class="btn ghost small">${icon('check')} ${t('Đã xử lý')}</button>` : `<em class="tag ok">${t('Đã xử lý')}</em>`}</li>`).join('') || `<li class="empty">${t('Chưa có báo cáo.')}</li>`}</ul></section>`,
        bind() {
          $$('li[data-id] > button', body).forEach((b) => {
            b.onclick = () => act(() => api(`/api/admin/reports/${b.closest('li').dataset.id}`, { method: 'PATCH', body: {} }));
          });
        }
      };
    },

    async logs() {
      const { items } = await api('/api/admin/logs');
      return {
        html: `<section class="panel"><h3>${t('100 lượt gọi AI gần nhất')}</h3><div class="table-wrap"><table><thead><tr><th>${t('Thời gian')}</th><th>Email</th><th>${t('Loại')}</th><th>Model</th><th>${t('Kết quả')}</th><th>ms</th></tr></thead><tbody>
          ${items.map((l) => `<tr><td>${fmtDate(l.createdAt)}</td><td>${esc(l.email || '—')}</td><td>${t(KINDS[l.kind] || l.kind)}</td><td>${esc(l.model)}</td>
            <td>${l.ok ? '<em class="tag ok">OK</em>' : `<em class="tag bad" title="${esc(l.error)}">${t('Lỗi')}</em><small>${esc((l.error || '').slice(0, 90))}</small>`}</td><td>${l.durationMs}</td></tr>`).join('') || `<tr><td colspan="6">${t('Chưa có dữ liệu.')}</td></tr>`}
          </tbody></table></div></section>`
      };
    }
  };

  async function show(id, ...args) {
    tab = id;
    $$('[data-tab]', view).forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === id));
    try {
      const page = await pages[id](...args);
      if (!alive || tab !== id) return;
      body.innerHTML = page.html;
      page.bind?.();
    } catch (err) { toast(err.message, 'error'); }
  }
  $$('[data-tab]', view).forEach((b) => { b.onclick = () => show(b.dataset.tab); });
  show(tab);
  return () => { alive = false; };
}
