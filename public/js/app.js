import { $, $$, esc, icon, toast, modal, fmtDate } from './ui.js';
import { t, lang, setLang } from './i18n.js';
import { state, api, refreshMe, saveSettings, store } from './core.js';
import { loadKatex } from './markdown.js';
import * as home from './pages/home.js';
import * as solve from './pages/solve.js';
import * as tutor from './pages/tutor.js';
import * as history from './pages/history.js';
import * as settings from './pages/settings.js';
import * as auth from './pages/auth.js';
import * as about from './pages/about.js';
import * as admin from './pages/admin.js';
import * as practice from './pages/practice.js';
import * as exam from './pages/thi-thu.js';
import * as classroom from './pages/lop-hoc.js';
import * as courses from './pages/courses.js';
import * as achievements from './pages/achievements.js';

const ROUTES = {
  '': { page: home, title: 'Trang chủ' },
  'giai-bai-tap': { page: solve, title: 'Giải bài tập' },
  'gia-su': { page: tutor, title: 'Gia sư' },
  'luyen-tap': { page: practice, title: 'Luyện tập', login: true },
  'thi-thu': { page: exam, title: 'Thi thử', login: true },
  'lop-hoc': { page: classroom, title: 'Lớp học', login: true },
  'khoa-hoc': { page: courses, title: 'Khóa học', login: true },
  'thanh-tich': { page: achievements, title: 'Thành tích', login: true },
  'chung-nhan': { page: achievements.verify, title: 'Tra cứu giấy khen' },
  'lich-su': { page: history, title: 'Lịch sử', login: true },
  'cai-dat': { page: settings, title: 'Cài đặt' },
  'gioi-thieu': { page: about, title: 'Giới thiệu' },
  'dang-nhap': { page: auth, title: 'Đăng nhập', mode: 'login' },
  'dang-ky': { page: auth, title: 'Đăng ký', mode: 'register' },
  'quan-tri': { page: admin, title: 'Quản trị', login: true, admin: true }
};

let cleanup = null;

const nav = (path, ic, label) => `<a href="#/${path}" data-nav="${path}">${icon(ic)}<span>${t(label)}</span></a>`;
const brand = '<a class="brand" href="#/"><img src="/assets/logo-icon.webp" alt=""><span>Thaiphu <b>Exam</b></span></a>';

function shell() {
  const u = state.user;
  document.documentElement.lang = lang();
  $('#app').innerHTML = `
  <aside class="sidebar">
    ${brand}
    <nav>${nav('', 'home', 'Trang chủ')}${nav('giai-bai-tap', 'calc', 'Giải bài tập')}${nav('gia-su', 'users', 'Gia sư')}${nav('luyen-tap', 'target', 'Luyện tập')}${nav('thi-thu', 'cap', 'Thi thử')}${nav('lop-hoc', 'users', 'Lớp học')}${nav('khoa-hoc', 'book', 'Khóa học')}${nav('thanh-tich', 'trophy', 'Thành tích')}</nav>
    <hr>
    <nav>${nav('lich-su', 'history', 'Lịch sử')}${nav('cai-dat', 'gear', 'Cài đặt')}${nav('gioi-thieu', 'info', 'Giới thiệu')}${u?.role === 'admin' ? nav('quan-tri', 'shield', 'Quản trị') : ''}</nav>
    <div class="promo">${icon('trophy')}<p>${t('Học tốt hơn')}<br>${t('cùng Thaiphu Exam!')}</p>${icon('chart')}</div>
  </aside>
  <div class="main">
    <header class="topbar">
      ${brand}
      <form class="search" role="search">${icon('search')}<input type="search" maxlength="100" placeholder="${t('Tìm kiếm bài tập, môn học…')}" aria-label="${t('Tìm kiếm bài tập, môn học…')}"></form>
      <nav class="topnav">${nav('', 'home', 'Trang chủ')}${nav('giai-bai-tap', 'calc', 'Giải bài tập')}${nav('gia-su', 'users', 'Gia sư')}${nav('luyen-tap', 'target', 'Luyện tập')}${nav('lich-su', 'history', 'Lịch sử')}</nav>
      <div class="actions">
        <button type="button" class="icon-btn" data-theme-toggle aria-label="${t('Đổi giao diện')}" title="${t('Đổi giao diện')}"></button>
        ${u ? `<button type="button" class="icon-btn bell" data-bell aria-label="${t('Thông báo')}">${icon('bell')}<i hidden></i></button>` : ''}
        ${u ? `<button type="button" class="avatar" data-menu aria-label="${t('Tài khoản')}" aria-expanded="false">${u.avatar ? `<img src="${esc(u.avatar)}" alt="">` : icon('user')}</button>`
      : `<a class="btn small" href="#/dang-nhap">${t('Đăng nhập')}</a>`}
        ${u ? `<div class="menu" hidden>
          <p><b>${esc(u.name)}</b><small>${esc(u.email)}</small>${state.usage?.limit != null ? `<small data-usage></small>` : ''}</p>
          <a href="#/khoa-hoc">${icon('book')} ${t('Khóa học')}</a>
          <a href="#/thanh-tich">${icon('trophy')} ${t('Thành tích')}</a>
          <a href="#/cai-dat">${icon('gear')} ${t('Cài đặt')}</a>
          <a href="#/gioi-thieu">${icon('info')} ${t('Giới thiệu')}</a>
          ${u.role === 'admin' ? `<a href="#/quan-tri">${icon('shield')} ${t('Quản trị')}</a>` : ''}
          <button type="button" data-logout>${icon('logout')} ${t('Đăng xuất')}</button>
        </div>` : ''}
      </div>
    </header>
    <main id="view" tabindex="-1"></main>
    <footer>Thaiphu Exam • ${t('Học tập không giới hạn')} • ${t('Vươn tới tương lai')}</footer>
  </div>
  <nav class="tabbar">${nav('', 'home', 'Trang chủ')}${nav('giai-bai-tap', 'calc', 'Giải bài')}${nav('gia-su', 'users', 'Gia sư')}${nav('luyen-tap', 'target', 'Luyện tập')}${nav('lich-su', 'history', 'Lịch sử')}${nav('cai-dat', 'gear', 'Cài đặt')}</nav>`;

  $('.search').onsubmit = (e) => {
    e.preventDefault();
    const q = $('input', e.target).value.trim();
    if (q) location.hash = `#/lich-su?q=${encodeURIComponent(q)}`;
  };
  $('[data-theme-toggle]').onclick = () => {
    const order = ['navy', 'light', 'dark'];
    setTheme(order[(order.indexOf(document.documentElement.dataset.theme) + 1) % 3]);
    $$('[data-theme-id]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.themeId === document.documentElement.dataset.theme));
  };
  paintThemeButton();
  if (u) {
    const menu = $('.menu');
    const button = $('[data-menu]');
    button.onclick = (e) => {
      e.stopPropagation();
      menu.hidden = !menu.hidden;
      button.setAttribute('aria-expanded', !menu.hidden);
      const usage = $('[data-usage]', menu);
      if (usage) usage.textContent = `${t('Lượt AI hôm nay')}: ${state.usage.used}/${state.usage.limit}`;
    };
    menu.onclick = (e) => { if (e.target.closest('a,button')) menu.hidden = true; };
    $('[data-logout]').onclick = logout;
    $('[data-bell]').onclick = showAnnouncements;
    paintBell();
  }
}

document.addEventListener('click', (e) => {
  const menu = $('.menu');
  if (menu && !menu.hidden && !menu.contains(e.target)) menu.hidden = true;
});

function paintThemeButton() {
  const button = $('[data-theme-toggle]');
  if (button) button.innerHTML = icon(document.documentElement.dataset.theme === 'light' ? 'sun' : 'moon');
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  store.set('tp_theme', theme);
  paintThemeButton();
  saveSettings({ theme }).catch((err) => toast(err.message, 'error'));
}

/** Áp dụng giao diện và ngôn ngữ đã lưu trong tài khoản (đồng bộ giữa các thiết bị). */
function applyAccountSettings() {
  const s = state.user?.settings;
  if (!s) return;
  document.documentElement.dataset.theme = s.theme;
  store.set('tp_theme', s.theme);
  setLang(s.language);
}

const unread = () => state.announcements.filter((a) => a.id > (state.user?.settings.seenAnnouncement || 0)).length;
function paintBell() {
  const dot = $('[data-bell] i');
  if (dot) { const n = unread(); dot.hidden = !n; dot.textContent = n > 9 ? '9+' : n; }
}
window.addEventListener('tp:me', paintBell);

function showAnnouncements() {
  modal({
    title: t('Thông báo'),
    html: state.announcements.length
      ? state.announcements.map((a) => `<article class="news"><b>${esc(a.title)}</b><small>${fmtDate(a.created_at)}</small><p>${esc(a.body)}</p></article>`).join('')
      : `<p class="empty">${t('Chưa có thông báo.')}</p>`
  });
  const latest = state.announcements[0]?.id;
  if (latest) saveSettings({ seenAnnouncement: latest }).then(paintBell).catch(() => {});
}

async function logout() {
  try {
    await api('/api/auth/logout', { method: 'POST', body: {} });
    await refreshMe();
    location.hash = '#/';
    render();
    toast(t('Đã đăng xuất.'), 'ok');
  } catch (err) { toast(err.message, 'error'); }
}

function render() {
  cleanup?.();
  cleanup = null;
  $$('dialog.modal').forEach((d) => d.close());
  const [path, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  let route = ROUTES[path] || ROUTES[''];
  let mode = route.mode;
  if (route.login && !state.user) {
    store.set('tp_return', location.hash);
    route = ROUTES['dang-nhap'];
    mode = 'login';
  } else if (route.admin && state.user.role !== 'admin') route = ROUTES[''];

  shell();
  const current = Object.keys(ROUTES).find((k) => ROUTES[k] === route);
  $('#app').dataset.page = current || 'home';
  $$('[data-nav]').forEach((a) => { if (a.dataset.nav === current) a.setAttribute('aria-current', 'page'); });
  document.title = `${t(route.title)} – Thaiphu Exam`;

  cleanup = route.page.render($('#view'), new URLSearchParams(query), {
    mode, setTheme, logout,
    rerender: (language) => { if (typeof language === 'string') setLang(language); render(); },
    afterLogin: (hash) => {
      applyAccountSettings();
      if (location.hash === hash) render(); else location.hash = hash;
    }
  }) || null;
}

/* ---------- Nhắc học mỗi ngày ---------- */
async function remind() {
  const s = state.user?.settings;
  if (!s?.notifyStudy) return;
  const now = new Date();
  const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const today = now.toDateString();
  if (time !== s.reminderTime || store.get('tp_reminded') === today) return;
  store.set('tp_reminded', today);
  const message = t('Đến giờ học rồi! Cùng Thaiphu Exam ôn bài nhé.');
  toast(message);
  if (window.Notification?.permission !== 'granted') return;
  const options = { body: message, icon: '/assets/icon-192.png' };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) await registration.showNotification('Thaiphu Exam', options);
    else new Notification('Thaiphu Exam', options);
  } catch { /* đã có thông báo trong trang */ }
}

async function start() {
  loadKatex();
  setLang(store.get('tp_lang') || 'vi');
  try {
    await refreshMe();
    applyAccountSettings();
  } catch (err) { toast(err.message, 'error'); }
  window.addEventListener('hashchange', () => { render(); window.scrollTo(0, 0); });
  render();
  navigator.serviceWorker?.register('/sw.js').catch(() => {});
  setInterval(remind, 20_000);
}

start();
