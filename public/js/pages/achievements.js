// Trang Thành tích: giấy khen đã nhận, tiến độ khóa học, chuỗi ngày học. Kèm trang tra cứu giấy khen (quét mã QR).
import { $, $$, esc, icon, fmtDate } from '../ui.js';
import { t } from '../i18n.js';
import { state, api, store } from '../core.js';
import { openCertificate, showCertificate, downloadCertificate, printCertificate, vnDay } from '../certificate.js';

const thinking = () => `<p class="thinking"><span class="typing"><i></i><i></i><i></i></span> ${t('Đang tải…')}</p>`;
const failed = (message) => `<p class="form-error" role="alert">${esc(message)}</p>`;

export function render(view) {
  let alive = true;
  view.innerHTML = `
  <header class="page-head">
    <span class="head-icon">${icon('trophy')}</span>
    <div><h1>${t('Thành')} <span>${t('tích')}</span></h1><p>${t('Giấy khen và quá trình học của bạn')}</p></div>
  </header>
  <div class="stack" data-root>${thinking()}</div>`;
  const root = $('[data-root]', view);

  Promise.all([api('/api/giay-khen'), api('/api/luyen-tap/tien-bo').catch(() => null)]).then(([d, progress]) => {
    if (!alive) return;
    const seen = Number(store.get(`tp_cert_${state.user.id}`, 0));
    const latest = d.mine.reduce((max, c) => Math.max(max, c.id), 0);
    store.set(`tp_cert_${state.user.id}`, String(Math.max(seen, latest)));
    const lessons = d.courses.reduce((s, c) => s + c.done, 0);
    const tiles = [['trophy', d.mine.length, 'Giấy khen'], ['book', d.courses.length, 'Khóa đang học'], ['check', lessons, 'Bài đã học xong']];
    if (progress?.streak) tiles.push(['bolt', progress.streak.current, 'Ngày học liên tiếp']);
    root.innerHTML = `
      <div class="stats kh-stats">${tiles.map(([ic, n, label]) => `<div class="panel">${icon(ic)}<b>${n}</b><span>${t(label)}</span></div>`).join('')}</div>
      ${d.issued ? `<a class="notice" href="#/cai-dat?tab=giay-khen"><span>${icon('cap')} ${t('Bạn là giáo viên: cấp giấy khen cho học sinh trong Cài đặt.')}</span>${icon('right')}</a>` : ''}
      <section class="panel stack">
        <h3>${icon('trophy')} ${t('Giấy khen của tôi')}</h3>
        ${d.mine.length ? `<div class="cert-grid">${d.mine.map((c, i) => `
          <article class="cert-card">
            <button type="button" class="cert-thumb" data-open="${i}" aria-label="${t('Xem giấy khen')} ${esc(c.courseTitle)}"><span data-thumb="${i}"></span></button>
            <b>${esc(c.courseTitle)}</b>
            <small>${c.code} · ${vnDay(c.issuedAt)} · GV. ${esc(c.teacherName)}${c.id > seen ? ` <em class="tag ok">${t('Mới')}</em>` : ''}</small>
          </article>`).join('')}</div>`
    : `<p class="empty">${icon('trophy')}<br>${t('Chưa có giấy khen. Khi giáo viên gửi, giấy khen sẽ hiện ở đây.')}</p>`}
      </section>
      <section class="panel stack">
        <h3>${icon('chart')} ${t('Khóa học đang học')}</h3>
        ${d.courses.length ? d.courses.map((c) => `<a class="kh-row-progress" href="#/khoa-hoc?id=${c.id}">
          <b>${esc(c.title)}</b><small>GV. ${esc(c.teacher)} · ${c.done}/${c.total} ${t('bài')}</small>
          <div class="kh-progress"><i style="width:${c.total ? Math.round((c.done / c.total) * 100) : 0}%"></i></div></a>`).join('')
    : `<p class="muted">${t('Bạn chưa đăng ký khóa học nào.')} <a href="#/khoa-hoc">${t('Xem khóa học')}</a></p>`}
      </section>`;
    $$('[data-open]', root).forEach((b) => { b.onclick = () => openCertificate(d.mine[Number(b.dataset.open)]); });
    // Vẽ lần lượt để điện thoại yếu không bị đơ.
    (async () => {
      for (const [i, c] of d.mine.slice(0, 24).entries()) {
        const slot = $(`[data-thumb="${i}"]`, root);
        if (!alive || !slot) return;
        await showCertificate(slot, c, 0.4);
      }
    })();
  }).catch((err) => { if (alive) root.innerHTML = failed(err.message); });

  return () => { alive = false; };
}

/** Trang công khai mở từ mã QR: cho biết giấy khen có thật và còn hiệu lực không. */
export const verify = {
  render(view, params) {
    let alive = true;
    view.innerHTML = `
    <header class="page-head"><span class="head-icon">${icon('shield')}</span><div><h1>${t('Tra cứu giấy khen')}</h1><p>${t('Kiểm tra giấy khen do Thaiphu Exam cấp')}</p></div></header>
    <div class="stack narrow" data-root>${thinking()}</div>`;
    const root = $('[data-root]', view);
    api(`/api/chung-nhan?k=${encodeURIComponent(params.get('k') || '')}`).then((c) => {
      if (!alive) return;
      root.innerHTML = `
        <section class="panel stack">
          <p class="cert-state ${c.revoked ? 'bad' : 'ok'}">${icon(c.revoked ? 'x' : 'check')} <b>${t(c.revoked ? 'Giấy khen này đã bị thu hồi' : 'Giấy khen hợp lệ')}</b></p>
          <table><tbody>
            <tr><th>${t('Họ tên')}</th><td>${esc(c.name)}</td></tr>
            <tr><th>${t('Khóa học')}</th><td>${esc(c.courseTitle)}</td></tr>
            <tr><th>${t('Mã chứng nhận')}</th><td>${c.code}</td></tr>
            <tr><th>${t('Ngày cấp')}</th><td>${vnDay(c.issuedAt)}</td></tr>
            <tr><th>${t('Giáo viên cấp')}</th><td>${esc(c.teacherName)}</td></tr>
          </tbody></table>
          ${c.revoked ? '' : `<div class="cert-box"></div>
          <div class="row wrap center"><button type="button" class="btn" data-download>${icon('download')} ${t('Tải ảnh')}</button><button type="button" class="btn ghost" data-print>${icon('book')} ${t('In / lưu PDF')}</button></div>`}
          <p class="muted small">${t('Hãy đối chiếu họ tên, khóa học và mã trên giấy với bảng này.')}</p>
        </section>`;
      if (c.revoked) return;
      showCertificate($('.cert-box', root), c);
      $('[data-download]', root).onclick = () => downloadCertificate(c);
      $('[data-print]', root).onclick = () => printCertificate(c);
    }).catch((err) => {
      if (alive) root.innerHTML = `<section class="panel stack"><p class="cert-state bad">${icon('x')} <b>${esc(err.message)}</b></p><p class="muted">${t('Nếu bạn đang kiểm tra một tờ giấy khen, tờ đó có thể không phải do hệ thống cấp.')}</p></section>`;
    });
    return () => { alive = false; };
  }
};
