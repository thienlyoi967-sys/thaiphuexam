import { $, $$, esc, icon, toast, confirmDialog, formDialog, copyText, options, LEVELS } from '../ui.js';
import { t, lang } from '../i18n.js';
import { state, api, saveSettings, refreshMe } from '../core.js';
import { pickFile, fileToCanvas } from '../media.js';
import { teacherInfo, cachedTeacher, teacherDashboard, teacherRequestCard } from './teacher.js';

const THEMES = [['navy', 'Navy', '(Mặc định)'], ['light', 'Sáng', ''], ['dark', 'Dark Mode', '']];
const input = (name, label, type = 'text', extra = '') => `<label>${t(label)}<input name="${name}" type="${type}" ${extra} required></label>`;
const toggle = (key, ic, label, checked) =>
  `<label class="switch-row">${icon(ic)}<span>${t(label)}</span><input type="checkbox" role="switch" data-toggle="${key}"${checked ? ' checked' : ''}><i></i></label>`;
const linkRow = (action, ic, label) => `<button type="button" class="link-row" data-action="${action}">${icon(ic)}<span>${label}</span>${icon('right')}</button>`;

export function render(view, params, { setTheme, rerender, logout }) {
  let alive = true;
  let stopDashboard = null;
  const u = state.user;
  const s = u?.settings;
  const theme = document.documentElement.dataset.theme;

  view.innerHTML = `
  <header class="page-head">
    <span class="head-icon">${icon('gear')}</span>
    <div><h1>${t('Cài đặt')}</h1><p>${t('Tùy chỉnh trải nghiệm học tập của bạn')}</p></div>
    <img class="head-bot" src="/assets/bot-settings.webp" alt="">
    <p class="quote">${t('Cùng Thaiphu Exam')}<br>${t('chinh phục tri thức!')}</p>
  </header>
  <div class="cards">
    <section class="panel" data-card="account">
      <h3>${icon('user')} ${t('Thông tin tài khoản')}</h3>
      ${u ? `<div class="account">
          <button type="button" class="avatar big" data-action="avatar" aria-label="${t('Đổi ảnh đại diện')}">${u.avatar ? `<img src="${esc(u.avatar)}" alt="">` : icon('user')}<span>${icon('edit')}</span></button>
          <div><b>${esc(u.name)}</b><small>${esc(u.email)}</small><small>${t(LEVELS.find((l) => l[0] === u.level)?.[1] || '')}</small></div>
          <button type="button" class="btn ghost small" data-action="profile">${icon('edit')} ${t('Chỉnh sửa')}</button>
        </div>`
    : `<p class="muted">${t('Đăng nhập để lưu lịch sử và đồng bộ trên mọi thiết bị.')}</p><a class="btn" href="#/dang-nhap">${t('Đăng nhập / Đăng ký')}</a>`}
    </section>

    <section class="panel" data-card="theme">
      <h3>${icon('sun')} ${t('Giao diện')}</h3>
      <div class="themes">${THEMES.map(([id, name, note]) => `<button type="button" data-theme-id="${id}" aria-pressed="${theme === id}"><span class="swatch ${id}">${icon('check')}</span><b>${t(name)}</b><small>${note ? t(note) : '&nbsp;'}</small></button>`).join('')}</div>
    </section>

    ${u ? `<section class="panel" data-card="notify">
      <h3>${icon('bell')} ${t('Thông báo')}</h3>
      ${toggle('notifyStudy', 'bell', 'Nhận thông báo nhắc nhở học tập', s.notifyStudy)}
      <label class="sub-row">${t('Giờ nhắc học')}<input type="time" data-time value="${esc(s.reminderTime)}"></label>
      ${toggle('notifyFeature', 'star', 'Thông báo tính năng mới', s.notifyFeature)}
      ${toggle('notifyPromo', 'mail', 'Nhận thông báo khuyến mãi', s.notifyPromo)}
      <p class="muted small">${t('Nhắc học hoạt động khi trang web đang mở.')}</p>
    </section>` : ''}

    <section class="panel" data-card="other">
      <h3>${icon('gear')} ${t('Tùy chọn khác')}</h3>
      <label class="switch-row">${icon('globe')}<span>${t('Ngôn ngữ')}</span><select data-lang><option value="vi"${lang() === 'vi' ? ' selected' : ''}>Tiếng Việt</option><option value="en"${lang() === 'en' ? ' selected' : ''}>English</option></select></label>
      ${u ? toggle('saveHistory', 'history', 'Lưu lịch sử bài giải', s.saveHistory) + toggle('pdfExport', 'download', 'Tải kết quả dưới dạng PDF', s.pdfExport) : ''}
    </section>

    ${u ? `<section class="panel" data-card="security">
      <h3>${icon('shield')} ${t('Bảo mật')}</h3>
      ${linkRow('password', 'lock', t('Đổi mật khẩu'))}
      ${linkRow('2fa', 'shield', `${t('Xác thực 2 lớp (2FA)')} <em class="tag ${u.totpEnabled ? 'ok' : ''}">${t(u.totpEnabled ? 'Đang bật' : 'Đang tắt')}</em>`)}
      ${linkRow('others', 'logout', t('Đăng xuất khỏi thiết bị khác'))}
      ${linkRow('delete', 'trash', t('Xóa tài khoản'))}
    </section>` : ''}

    <section class="panel about-card" data-card="about">
      <h3>${icon('info')} ${t('Giới thiệu')}</h3>
      <a href="#/gioi-thieu" class="about-brand"><img src="/assets/logo-icon.webp" alt=""><span><b>Thaiphu <em>Exam</em></b><small>${t('Học thông minh – Giải bài nhanh – Tiến bộ mỗi ngày!')}</small></span></a>
      <span class="tag">${t('Phiên bản')} v1.0.0</span>
    </section>
  </div>
  ${u ? `<div class="row center" data-card="logoutRow"><button type="button" class="btn ghost" data-action="logout">${icon('logout')} ${t('Đăng xuất')}</button></div>` : ''}`;

  const save = async (patch) => {
    try { await saveSettings(patch); toast(t('Đã lưu cài đặt.'), 'ok'); } catch (err) { toast(err.message, 'error'); rerender(); }
  };

  $$('[data-theme-id]', view).forEach((b) => {
    b.onclick = () => {
      setTheme(b.dataset.themeId);
      $$('[data-theme-id]', view).forEach((x) => x.setAttribute('aria-pressed', x === b));
    };
  });
  $('[data-lang]', view).onchange = async (e) => {
    const value = e.target.value;
    try { await saveSettings({ language: value }); } catch (err) { toast(err.message, 'error'); }
    rerender(value);
  };
  $$('[data-toggle]', view).forEach((box) => {
    box.onchange = async () => {
      const key = box.dataset.toggle;
      if (key === 'notifyStudy' && box.checked) {
        const permission = 'Notification' in window ? await Notification.requestPermission() : 'denied';
        if (permission !== 'granted') {
          box.checked = false;
          return toast(t('Trình duyệt chưa cho phép gửi thông báo.'), 'error');
        }
      }
      await save({ [key]: box.checked });
      if (key === 'notifyFeature' || key === 'notifyPromo') await refreshMe().then(rerender).catch(() => {});
    };
  });
  const time = $('[data-time]', view);
  if (time) time.onchange = () => time.value && save({ reminderTime: time.value });

  const actions = {
    logout,
    async avatar() {
      const file = await pickFile();
      if (!file) return;
      try {
        const source = await fileToCanvas(file);
        const side = Math.min(source.width, source.height);
        const out = Object.assign(document.createElement('canvas'), { width: 160, height: 160 });
        out.getContext('2d').drawImage(source, (source.width - side) / 2, (source.height - side) / 2, side, side, 0, 0, 160, 160);
        const { user } = await api('/api/account', { method: 'PATCH', body: { avatar: out.toDataURL('image/jpeg', 0.85) } });
        state.user = user;
        rerender();
      } catch (err) { toast(err.message, 'error'); }
    },
    profile() {
      formDialog({
        title: t('Chỉnh sửa thông tin'),
        fields: `${input('name', 'Họ tên', 'text', `maxlength="60" value="${esc(u.name)}"`)}<label>${t('Cấp học')}<select name="level">${options(LEVELS, u.level)}</select></label>
          ${u.avatar ? `<label class="check"><input type="checkbox" name="removeAvatar"> ${t('Xóa ảnh đại diện')}</label>` : ''}`,
        async onSubmit(data, m) {
          const { user } = await api('/api/account', { method: 'PATCH', body: { name: data.name, level: data.level, ...(data.removeAvatar ? { avatar: null } : {}) } });
          state.user = user;
          try { localStorage.setItem('tp_level', user.level); } catch { /* bỏ qua */ }
          m.close();
          rerender();
        }
      });
    },
    password() {
      formDialog({
        title: t('Đổi mật khẩu'),
        fields: input('current', 'Mật khẩu hiện tại', 'password', 'autocomplete="current-password"')
          + input('next', 'Mật khẩu mới (ít nhất 8 ký tự, có chữ và số)', 'password', 'autocomplete="new-password" minlength="8"')
          + input('again', 'Nhập lại mật khẩu mới', 'password', 'autocomplete="new-password"'),
        async onSubmit(data, m) {
          if (data.next !== data.again) throw new Error(t('Mật khẩu nhập lại không khớp.'));
          await api('/api/account/password', { method: 'POST', body: data });
          m.close();
          toast(t('Đã đổi mật khẩu. Các thiết bị khác đã được đăng xuất.'), 'ok');
        }
      });
    },
    '2fa'() {
      if (u.totpEnabled) {
        return formDialog({
          title: t('Tắt xác thực 2 lớp'), submit: 'Tắt 2FA',
          fields: input('password', 'Mật khẩu hiện tại', 'password', 'autocomplete="current-password"'),
          async onSubmit(data, m) {
            await api('/api/account/2fa/disable', { method: 'POST', body: data });
            await refreshMe();
            m.close();
            rerender();
          }
        });
      }
      formDialog({
        title: t('Bật xác thực 2 lớp'), submit: 'Tiếp tục',
        fields: input('password', 'Mật khẩu hiện tại', 'password', 'autocomplete="current-password"'),
        async onSubmit(data, first) {
          const { secret, uri } = await api('/api/account/2fa/setup', { method: 'POST', body: data });
          first.close();
          const second = formDialog({
            title: t('Bật xác thực 2 lớp'), submit: 'Bật 2FA',
            intro: `<p>${t('Mở Google Authenticator (hoặc ứng dụng tương tự), chọn "Nhập khóa thiết lập" và dán khóa sau:')}</p>
              <p class="secret">${secret.match(/.{1,4}/g).join(' ')}</p>
              <div class="row wrap"><button type="button" class="btn ghost small" data-copy-secret>${icon('copy')} ${t('Sao chép khóa')}</button><a class="btn ghost small" href="${esc(uri)}">${t('Mở ứng dụng xác thực')}</a></div>`,
            fields: input('code', 'Nhập mã 6 số trong ứng dụng', 'text', 'inputmode="numeric" pattern="\\d{6}" maxlength="6" autocomplete="one-time-code"'),
            async onSubmit(values, m) {
              await api('/api/account/2fa/enable', { method: 'POST', body: values });
              await refreshMe();
              m.close();
              toast(t('Đã bật xác thực 2 lớp.'), 'ok');
              rerender();
            }
          });
          $('[data-copy-secret]', second.el).onclick = () => copyText(secret);
        }
      });
    },
    async others() {
      if (!(await confirmDialog(t('Đăng xuất khỏi tất cả thiết bị khác?')))) return;
      try {
        const { removed } = await api('/api/account/logout-others', { method: 'POST', body: {} });
        toast(`${t('Đã đăng xuất số phiên:')} ${removed}`, 'ok');
      } catch (err) { toast(err.message, 'error'); }
    },
    delete() {
      formDialog({
        title: t('Xóa tài khoản'), submit: 'Xóa vĩnh viễn',
        intro: `<p>${t('Toàn bộ bài giải, cuộc trò chuyện và ảnh của bạn sẽ bị xóa vĩnh viễn.')}</p>`,
        fields: input('password', 'Mật khẩu hiện tại', 'password', 'autocomplete="current-password"'),
        async onSubmit(data, m) {
          await api('/api/account/delete', { method: 'POST', body: data });
          m.close();
          state.user = null;
          location.hash = '#/';
        }
      });
    }
  };
  $$('[data-action]', view).forEach((b) => { b.onclick = () => actions[b.dataset.action](); });

  if (!u) return undefined;
  // Giáo viên đã được duyệt: đổi sang bảng điều khiển. Người khác: thêm khung gửi yêu cầu xác thực.
  const mount = (info) => {
    if (info.teacher) {
      const cards = Object.fromEntries($$('[data-card]', view).map((el) => [el.dataset.card, el]));
      stopDashboard = teacherDashboard(view, { info, params, cards, actions });
    } else {
      $('.cards', view).append(teacherRequestCard(info, rerender));
    }
  };
  const cached = cachedTeacher();
  if (cached?.teacher) {
    mount(cached);
    teacherInfo().catch(() => {});
  } else {
    teacherInfo().then((info) => { if (alive) mount(info); }).catch(() => {});
  }
  return () => { alive = false; stopDashboard?.(); };
}
