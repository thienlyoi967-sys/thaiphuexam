import { esc } from './ui.js';

/* ---------- Công thức toán (KaTeX, tải từ CDN; không có mạng thì hiện mã LaTeX) ---------- */
const CDN = 'https://cdn.jsdelivr.net/npm/katex@0.16/dist';
const katexOptions = (display) => ({ displayMode: display, throwOnError: false, trust: false });

export function loadKatex() {
  const css = Object.assign(document.createElement('link'), { rel: 'stylesheet', href: `${CDN}/katex.min.css` });
  const js = Object.assign(document.createElement('script'), { src: `${CDN}/katex.min.js` });
  js.onload = () => {
    document.querySelectorAll('.math-raw').forEach((el) => {
      el.outerHTML = window.katex.renderToString(el.dataset.tex, katexOptions(el.dataset.display === '1'));
    });
  };
  document.head.append(css, js);
}

function renderMath({ tex, display }) {
  if (window.katex) return window.katex.renderToString(tex, katexOptions(display));
  const d = display ? '$$' : '$';
  return `<span class="math-raw" data-tex="${esc(tex)}" data-display="${display ? 1 : 0}">${d}${esc(tex)}${d}</span>`;
}

/* ---------- Markdown an toàn: mọi nội dung đều được thoát HTML trước ---------- */
const inline = (s) => esc(s)
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
  .replace(/(?<![*\w])\*(?!\s)([^*\n]+?)(?<!\s)\*(?![*\w])/g, '<em>$1</em>')
  .replace(/~~(.+?)~~/g, '<del>$1</del>')
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');

const LIST = /^(\s*)([-*+]|\d{1,3}[.)])\s+(.*)$/;
const TABLE_SEP = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;
const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function renderMarkdown(source) {
  const math = [];
  const code = [];
  const keepCode = (html) => `\u0000C${code.push(html) - 1}\u0000`;
  const keepMath = (tex, display) => `\u0000M${math.push({ tex: tex.trim(), display }) - 1}\u0000`;

  const text = String(source ?? '').replace(/\r\n?/g, '\n').replace(/\u0000/g, '')
    .replace(/```[\w+-]*\n?([\s\S]*?)(?:```|$)/g, (_, c) => `\n${keepCode(`<pre><code>${esc(c.replace(/\n$/, ''))}</code></pre>`)}\n`)
    .replace(/`([^`\n]+)`/g, (_, c) => keepCode(`<code>${esc(c)}</code>`))
    .replace(/\$\$([\s\S]+?)\$\$/g, (_, x) => keepMath(x, true))
    .replace(/\\\[([\s\S]+?)\\\]/g, (_, x) => keepMath(x, true))
    .replace(/\\\(([\s\S]+?)\\\)/g, (_, x) => keepMath(x, false))
    .replace(/(?<![\\$])\$(?![\s$])((?:\\.|[^$\n\\])+?)(?<!\s)\$(?!\d)/g, (_, x) => keepMath(x, false));

  const lines = text.split('\n');
  const out = [];
  let para = [];
  const flush = () => {
    if (para.length) out.push(`<p>${para.map(inline).join('<br>')}</p>`);
    para = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if (!line.trim()) flush();
    else if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) {
      flush();
      const level = Math.min(m[1].length + 1, 5);
      out.push(`<h${level}>${inline(m[2])}</h${level}>`);
    } else if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); out.push('<hr>'); }
    else if (/^\s*>/.test(line)) {
      flush();
      const quote = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
      i--;
      out.push(`<blockquote>${quote.map(inline).join('<br>')}</blockquote>`);
    } else if (line.includes('|') && TABLE_SEP.test(lines[i + 1] || '')) {
      flush();
      const head = cells(line);
      const rows = [];
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) rows.push(cells(lines[i]));
      i--;
      out.push(`<div class="table-wrap"><table><thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows
        .map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
    } else if (LIST.test(line)) {
      flush();
      const stack = [];
      let html = '';
      for (; i < lines.length; i++) {
        const item = LIST.exec(lines[i]);
        if (!item) {
          if (stack.length && /^\s{2,}\S/.test(lines[i])) { html += `<br>${inline(lines[i].trim())}`; continue; }
          break;
        }
        const indent = item[1].length;
        const ordered = /\d/.test(item[2]);
        while (stack.length && indent < stack.at(-1).indent) html += `</li></${stack.pop().tag}>`;
        const top = stack.at(-1);
        if (!top || indent > top.indent) {
          const tag = ordered ? 'ol' : 'ul';
          const start = ordered ? parseInt(item[2], 10) : 1;
          html += `<${tag}${start > 1 ? ` start="${start}"` : ''}><li>`;
          stack.push({ indent, tag });
        } else html += '</li><li>';
        html += inline(item[3]);
      }
      i--;
      while (stack.length) html += `</li></${stack.pop().tag}>`;
      out.push(html);
    } else if (/^\u0000C\d+\u0000$/.test(line.trim())) { flush(); out.push(line.trim()); }
    else para.push(line);
  }
  flush();
  return out.join('')
    .replace(/\u0000C(\d+)\u0000/g, (_, i) => code[i] ?? '')
    .replace(/\u0000M(\d+)\u0000/g, (_, i) => renderMath(math[i]));
}

/** Cập nhật nội dung đang truyền về, tối đa một lần mỗi khung hình. */
export function liveRenderer(el, afterRender) {
  let text = '';
  let queued = false;
  let stopped = false;
  return {
    push(delta) {
      text += delta;
      if (queued || stopped) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        if (stopped) return;
        el.innerHTML = renderMarkdown(text);
        afterRender?.();
      });
    },
    finish(finalText = text) {
      stopped = true;
      text = finalText;
      el.innerHTML = renderMarkdown(text);
      afterRender?.();
    },
    get text() { return text; }
  };
}
