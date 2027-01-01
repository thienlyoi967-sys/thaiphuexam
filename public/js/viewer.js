// Xem tệp ngay trên web: ảnh, PDF (pdf.js) và bản xem nhanh Word/PowerPoint (đọc nội dung bằng JSZip).
import { $, esc, icon, modal } from './ui.js';
import { t } from './i18n.js';

const PDF = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.2.108/';
const ZIP = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAX_PAGES = 80;

let pdfReady = null;
function loadPdf() {
  pdfReady ||= (async () => {
    const pdfjs = await import(`${PDF}legacy/build/pdf.min.mjs`);
    const workerUrl = `${PDF}legacy/build/pdf.worker.min.mjs`;
    pdfjs.GlobalWorkerOptions.workerSrc = workerUrl; // dự phòng: chạy trong luồng chính
    try {
      // Luồng phụ phải cùng nguồn, nên tạo từ blob rồi nạp mã từ CDN vào trong đó.
      const code = `import('${workerUrl}').then(() => postMessage('tp-ready'), () => postMessage('tp-fail'));`;
      const worker = new Worker(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })), { type: 'module' });
      const ok = await new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 8000);
        worker.onmessage = (e) => { if (String(e.data).startsWith('tp-')) { clearTimeout(timer); resolve(e.data === 'tp-ready'); } };
        worker.onerror = () => { clearTimeout(timer); resolve(false); };
      });
      worker.onmessage = null;
      if (ok) pdfjs.GlobalWorkerOptions.workerPort = worker;
      else worker.terminate();
    } catch { /* dùng dự phòng */ }
    return pdfjs;
  })().catch((err) => { pdfReady = null; throw err; });
  return pdfReady;
}

let zipReady = null;
function loadZip() {
  zipReady ||= new Promise((resolve, reject) => {
    if (window.JSZip) return resolve(window.JSZip);
    const s = document.createElement('script');
    s.src = ZIP;
    s.onload = () => resolve(window.JSZip);
    s.onerror = () => { zipReady = null; s.remove(); reject(new Error('jszip')); };
    document.head.append(s);
  });
  return zipReady;
}

async function download(src) {
  const res = await fetch(src);
  if (!res.ok) throw new Error(String(res.status));
  return res.arrayBuffer();
}

const node = (tag, cls, text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text != null) el.textContent = text;
  return el;
};

/* ---------- PDF ---------- */
async function showPdf(box, src, state) {
  const pdfjs = await loadPdf();
  const data = new Uint8Array(await download(src));
  if (!state.alive) return;
  const task = pdfjs.getDocument({ data, cMapUrl: `${PDF}cmaps/`, cMapPacked: true, standardFontDataUrl: `${PDF}standard_fonts/`, wasmUrl: `${PDF}wasm/` });
  state.cleanup.push(() => task.destroy());
  const doc = await task.promise;
  if (!state.alive) return;
  box.textContent = '';
  const total = Math.min(doc.numPages, MAX_PAGES);
  const first = await doc.getPage(1);
  const shape = first.getViewport({ scale: 1 });
  const draw = async (holder) => {
    const page = await doc.getPage(Number(holder.dataset.page));
    if (!state.alive) return;
    const base = page.getViewport({ scale: 1 });
    const scale = (holder.clientWidth || 600) / base.width;
    const viewport = page.getViewport({ scale: scale * Math.min(window.devicePixelRatio || 1, 2) });
    const canvas = node('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    await page.render({ canvas, viewport }).promise;
    holder.style.aspectRatio = `${base.width} / ${base.height}`;
    holder.replaceChildren(canvas);
  };
  // Chỉ vẽ trang khi cuộn tới, cho nhẹ máy điện thoại.
  const seen = new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen.unobserve(e.target);
      draw(e.target).catch(() => { if (state.alive) e.target.textContent = t('Không vẽ được trang này.'); });
    }
  }, { root: box, rootMargin: '300px' });
  state.cleanup.push(() => seen.disconnect());
  for (let i = 1; i <= total; i++) {
    const holder = node('div', 'xem-page');
    holder.dataset.page = i;
    holder.style.aspectRatio = `${shape.width} / ${shape.height}`;
    box.append(holder);
    seen.observe(holder);
  }
  if (doc.numPages > total) box.append(node('p', 'muted center', `${t('Chỉ hiện')} ${total}/${doc.numPages} ${t('trang. Tải xuống để xem hết.')}`));
}

/* ---------- Word, PowerPoint: xem nhanh nội dung ---------- */
const kids = (el, name) => [...(el?.children || [])].filter((c) => c.localName === name);
const kid = (el, name) => kids(el, name)[0];
const inside = (el, name) => [...el.getElementsByTagNameNS('*', name)];
const attr = (el, name) => el?.getAttribute(name) ?? null;
const relId = (el, name) => el?.getAttributeNS(REL, name) || attr(el, `r:${name}`);

async function xml(zip, path) {
  const entry = zip.file(path);
  if (!entry) return null;
  if (entry._data?.uncompressedSize > 20_000_000) throw new Error('large');
  return new DOMParser().parseFromString(await entry.async('string'), 'application/xml');
}

const resolvePath = (base, target) => {
  if (target.startsWith('/')) return target.slice(1);
  const parts = base.split('/').slice(0, -1);
  for (const p of target.split('/')) {
    if (p === '..') parts.pop();
    else if (p !== '.') parts.push(p);
  }
  return parts.join('/');
};

async function relations(zip, part) {
  const file = part.replace(/([^/]+)$/, '_rels/$1.rels');
  const doc = await xml(zip, file);
  return new Map(doc ? inside(doc, 'Relationship').filter((r) => attr(r, 'TargetMode') !== 'External').map((r) => [attr(r, 'Id'), resolvePath(part, attr(r, 'Target'))]) : []);
}

async function picture(zip, path, state) {
  const type = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }[String(path).split('.').pop().toLowerCase()];
  const entry = path && zip.file(path);
  if (!type || !entry || entry._data?.uncompressedSize > 15_000_000) return node('span', 'muted', `[${t('hình')}]`);
  const url = URL.createObjectURL(new Blob([await entry.async('uint8array')], { type }));
  state.cleanup.push(() => URL.revokeObjectURL(url));
  const img = node('img');
  img.src = url;
  img.alt = '';
  return img;
}

async function showDocx(box, zip, state) {
  const doc = await xml(zip, 'word/document.xml');
  const rels = await relations(zip, 'word/document.xml');
  const body = doc && inside(doc, 'body')[0];
  if (!body) throw new Error('empty');
  let count = 0;

  const paragraph = async (p) => {
    const props = kid(p, 'pPr');
    const style = attr(kid(props, 'pStyle'), 'w:val') || '';
    const heading = /^(heading|title|u?tiude)/i.test(style) || /^Heading\d/.test(style);
    const el = node(heading ? (/1$|title/i.test(style) ? 'h3' : 'h4') : 'p', kid(props, 'numPr') ? 'xem-li' : '');
    const align = attr(kid(props, 'jc'), 'w:val');
    if (align === 'center') el.classList.add('center');
    for (const run of inside(p, 'r')) {
      const format = kid(run, 'rPr');
      const on = (name) => { const x = kid(format, name); return x && !['0', 'false', 'none'].includes(attr(x, 'w:val')); };
      for (const part of run.children) {
        if (part.localName === 't') {
          const span = node('span', [on('b') && 'b', on('i') && 'i', on('u') && 'u'].filter(Boolean).join(' '), part.textContent);
          el.append(span);
        } else if (part.localName === 'tab') el.append('\u2003');
        else if (part.localName === 'br') el.append(node('br'));
        else if (part.localName === 'drawing' || part.localName === 'pict') {
          const id = relId(inside(part, 'blip')[0], 'embed') || relId(inside(part, 'imagedata')[0], 'id');
          el.append(await picture(zip, rels.get(id), state));
        }
      }
    }
    return el;
  };

  const blocks = async (from, into) => {
    for (const child of from.children) {
      if (++count > 4000 || !state.alive) return;
      if (child.localName === 'p') into.append(await paragraph(child));
      else if (child.localName === 'tbl') {
        const table = node('table');
        for (const tr of kids(child, 'tr')) {
          const row = table.insertRow();
          for (const tc of kids(tr, 'tc')) await blocks(tc, row.insertCell());
        }
        const wrap = node('div', 'table-wrap');
        wrap.append(table);
        into.append(wrap);
      } else if (child.localName === 'sdt') await blocks(kid(child, 'sdtContent') || child, into);
    }
  };

  const page = node('article', 'xem-doc');
  await blocks(body, page);
  if (state.alive) box.replaceChildren(page);
}

async function showPptx(box, zip, state) {
  const deck = await xml(zip, 'ppt/presentation.xml');
  const rels = await relations(zip, 'ppt/presentation.xml');
  const slides = deck ? inside(deck, 'sldId').map((s) => rels.get(relId(s, 'id'))).filter(Boolean).slice(0, 200) : [];
  if (!slides.length) throw new Error('empty');
  box.textContent = '';
  for (const [index, path] of slides.entries()) {
    if (!state.alive) return;
    const slide = await xml(zip, path);
    const links = await relations(zip, path);
    const card = node('section', 'xem-slide');
    card.append(node('small', '', `${t('Trang')} ${index + 1}/${slides.length}`));
    const walk = async (el) => {
      if (el.localName === 'sp') {
        const title = /title/i.test(attr(inside(el, 'ph')[0], 'type') || '');
        for (const p of inside(el, 'p')) {
          const text = inside(p, 't').map((x) => x.textContent).join('');
          if (text.trim()) card.append(node(title ? 'h4' : 'p', '', text));
        }
      } else if (el.localName === 'pic') card.append(await picture(zip, links.get(relId(inside(el, 'blip')[0], 'embed')), state));
      else if (el.localName === 'tbl') {
        const table = node('table');
        for (const tr of kids(el, 'tr')) {
          const row = table.insertRow();
          for (const tc of kids(tr, 'tc')) row.insertCell().textContent = inside(tc, 't').map((x) => x.textContent).join(' ');
        }
        const wrap = node('div', 'table-wrap');
        wrap.append(table);
        card.append(wrap);
      } else for (const child of el.children) await walk(child);
    };
    const tree = slide && inside(slide, 'spTree')[0];
    if (tree) await walk(tree);
    box.append(card);
  }
}

/* ---------- Hộp xem tệp ---------- */
/** file = {id, name}. office: hàm trả về liên kết tạm để mở bằng trình xem của Microsoft (chỉ thư viện). */
export function openFile(file, { office } = {}) {
  const src = `/api/tep/${Number(file.id)}`;
  const ext = String(file.name).split('.').pop().toLowerCase();
  const isOffice = ext === 'docx' || ext === 'pptx';
  const state = { alive: true, cleanup: [] };
  const m = modal({
    title: file.name, wide: true,
    html: `<div class="row wrap">
        <a class="btn small" href="${src}?tai=1" download>${icon('download')} ${t('Tải xuống')}</a>
        ${ext === 'pdf' ? `<a class="btn ghost small" href="${src}" target="_blank" rel="noopener">${icon('eye')} ${t('Mở trong tab mới')}</a>` : ''}
        ${isOffice && office ? `<span data-office><button type="button" class="btn ghost small">${icon('globe')} ${t('Xem đúng bố cục')}</button></span>` : ''}
      </div>
      ${isOffice ? `<p class="muted small">${t('Bản xem nhanh: chữ, bảng và hình. Bố cục và công thức có thể khác bản gốc.')}</p>` : ''}
      <div class="xem" data-xem><p class="center"><span class="typing"><i></i><i></i><i></i></span></p></div>`,
    onClose: () => {
      state.alive = false;
      for (const fn of state.cleanup) { try { fn(); } catch { /* đã dọn */ } }
    }
  });
  m.el.classList.add('xem-modal');
  const box = $('[data-xem]', m.el);
  const failed = () => {
    if (!state.alive) return;
    box.innerHTML = `<p class="empty">${icon('folder')}<br>${esc(t('Không xem trực tiếp được tệp này. Hãy tải xuống để mở.'))}</p>`;
  };

  const officeButton = $('[data-office] button', m.el);
  if (officeButton) officeButton.onclick = async () => {
    officeButton.disabled = true;
    try {
      const url = new URL(await office(), location.origin).href;
      $('[data-office]', m.el).innerHTML = `<a class="btn small" target="_blank" rel="noopener" href="https://view.officeapps.live.com/op/view.aspx?src=${encodeURIComponent(url)}">${icon('arrow')} ${t('Mở trình xem Microsoft')}</a>
        <small>${t('Tệp sẽ được gửi tới dịch vụ của Microsoft qua liên kết dùng trong 10 phút.')}</small>`;
    } catch (err) { officeButton.disabled = false; officeButton.textContent = err.message; }
  };

  if (['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
    const img = node('img', 'xem-img');
    img.alt = file.name;
    img.onerror = failed;
    img.src = src;
    box.replaceChildren(img);
  } else if (ext === 'pdf') showPdf(box, src, state).catch(failed);
  else if (isOffice) {
    (async () => {
      const JSZip = await loadZip();
      const zip = await JSZip.loadAsync(await download(src));
      await (ext === 'docx' ? showDocx : showPptx)(box, zip, state);
    })().catch(failed);
  } else failed();
  return m;
}
