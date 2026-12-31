import { $, $$, icon, options, toast, LEVELS } from '../ui.js';
import { t } from '../i18n.js';
import { state, api, refreshMe, store } from '../core.js';
import { subjectField } from './teacher.js';

export function render(view, params, { mode, afterLogin }) {
  const register = mode === 'register';
  view.innerHTML = `
  <div class="auth">
    <section class="panel">
      <img class="auth-logo" src="/assets/logo-full.webp" alt="Thaiphu Exam – Học thông minh – Giải bài nhanh – Tiến bộ mỗi ngày!">
      <div class="tabs"><a href="#/dang-nhap" aria-selected="${!register}">${t('Đăng nhập')}</a><a href="#/dang-ky" aria-selected="${register}">${t('Đăng ký')}</a></div>
      ${register && !state.registrationOpen ? `<p class="form-error">${t('Hệ thống đang tạm ngưng đăng ký tài khoản mới.')}</p>` : `
      <form class="stack">
        ${register ? `<fieldset class="role-pick"><legend>${t('Bạn là')}</legend>
          <label><input type="radio" name="role" value="student" required><span>${icon('user')} ${t('Học sinh')}</span></label>
          <label><input type="radio" name="role" value="teacher" required><span>${icon('cap')} ${t('Giáo viên')}</span></label>
        </fieldset>
        <div class="stack" data-teacher hidden>
          <label>${t('Trường / nơi đang dạy')}<input name="school" maxlength="120" minlength="2" disabled required></label>
          ${subjectField()}
          <p class="muted small">${t('Bạn dùng web ngay sau khi tạo. Quyền giáo viên có sau khi quản trị viên xác thực.')}</p>
        </div>` : ''}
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
  const teacherBox = $('[data-teacher]', form);
  const pickRole = () => {
    const teacher = $('[name=role]:checked', form)?.value === 'teacher';
    teacherBox.hidden = !teacher;
    $$('input, select', teacherBox).forEach((el) => { el.disabled = !teacher; });
  };
  if (teacherBox) {
    pickRole();
    $$('[name=role]', form).forEach((el) => { el.onchange = pickRole; });
  }
  form.onsubmit = async (e) => {
    e.preventDefault();
    const button = $('button', form);
    const error = $('.form-error', form);
    error.textContent = '';
    button.disabled = true;
    try {
      const { role, school, subject, ...fields } = Object.fromEntries(new FormData(form));
      const data = await api(register ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body: fields });
      if (data.needCode) {
        $('[data-code]', form).hidden = false;
        $('[name=code]', form).focus();
        return;
      }
      await refreshMe();
      if (role === 'teacher') {
        // Tài khoản đã tạo xong; gửi tiếp yêu cầu xác thực cho quản trị viên.
        try {
          await api('/api/giao-vien/yeu-cau', { method: 'POST', body: { school, subject } });
          toast(t('Đã tạo tài khoản và gửi yêu cầu xác thực giáo viên.'), 'ok');
        } catch {
          toast(t('Đã tạo tài khoản. Chưa gửi được yêu cầu xác thực, hãy gửi lại trong Cài đặt.'), 'error');
        }
      }
      const back = store.get('tp_return');
      store.set('tp_return', '');
      afterLogin(back && !/dang-(nhap|ky)/.test(back) ? back : '#/');
    } catch (err) {
      error.textContent = err.message;
    } finally { button.disabled = false; }
  };
}
