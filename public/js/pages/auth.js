import { $, options, LEVELS } from '../ui.js';
import { t } from '../i18n.js';
import { state, api, refreshMe, store } from '../core.js';

export function render(view, params, { mode, afterLogin }) {
  const register = mode === 'register';
  view.innerHTML = `
  <div class="auth">
    <section class="panel">
      <img class="auth-logo" src="/assets/logo-full.webp" alt="Thaiphu Exam – Học thông minh – Giải bài nhanh – Tiến bộ mỗi ngày!">
      <div class="tabs"><a href="#/dang-nhap" aria-selected="${!register}">${t('Đăng nhập')}</a><a href="#/dang-ky" aria-selected="${register}">${t('Đăng ký')}</a></div>
      ${register && !state.registrationOpen ? `<p class="form-error">${t('Hệ thống đang tạm ngưng đăng ký tài khoản mới.')}</p>` : `
      <form class="stack">
        ${register ? `<label>${t('Họ tên')}<input name="name" autocomplete="name" minlength="2" maxlength="60" required></label>` : ''}
        <label>Email<input name="email" type="email" autocomplete="email" maxlength="120" required></label>
        <label>${t(register ? 'Mật khẩu (ít nhất 8 ký tự, có chữ và số)' : 'Mật khẩu')}<input name="password" type="password" autocomplete="${register ? 'new-password' : 'current-password'}" ${register ? 'minlength="8"' : ''} required></label>
        ${register ? `<label>${t('Cấp học')}<select name="level">${options(LEVELS, 'thpt')}</select></label>` : ''}
        ${register ? `<label class="check consent"><input type="checkbox" name="consent" required><span>${t('Tôi đã đọc mục')} <a href="#/gioi-thieu" target="_blank" rel="noopener">${t('An toàn & quyền riêng tư')}</a>. ${t(state.adultsOnly ? 'Tôi đủ 18 tuổi trở lên.' : 'Nếu tôi dưới 18 tuổi, cha mẹ hoặc người giám hộ đã đồng ý cho tôi dùng.')}</span></label>` : ''}
        <label data-code hidden>${t('Mã xác thực 2 lớp')}<input name="code" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></label>
        <p class="form-error" role="alert"></p>
        <button class="btn block">${t(register ? 'Tạo tài khoản' : 'Đăng nhập')}</button>
        ${register ? '' : `<p class="muted small center">${t('Quên mật khẩu? Hãy liên hệ quản trị viên để được cấp lại.')}</p>`}
      </form>`}
    </section>
  </div>`;

  const form = $('form', view);
  if (!form) return;
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = $('button', form);
    const error = $('.form-error', form);
    error.textContent = '';
    button.disabled = true;
    try {
      const data = await api(register ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body: Object.fromEntries(new FormData(form)) });
      if (data.needCode) {
        $('[data-code]', form).hidden = false;
        $('[name=code]', form).focus();
        return;
      }
      await refreshMe();
      const back = store.get('tp_return');
      store.set('tp_return', '');
      afterLogin(back && !/dang-(nhap|ky)/.test(back) ? back : '#/');
    } catch (err) {
      error.textContent = err.message;
    } finally { button.disabled = false; }
  };
}
