// Общие функции блога (blog.html и post.html)
function getPosts() {
  return (typeof BLOG_POSTS !== 'undefined' && Array.isArray(BLOG_POSTS)) ? BLOG_POSTS : [];
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function stripHtml(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function makeExcerpt(html, len) {
  const t = stripHtml(html);
  const max = len || 180;
  return t.length > max ? t.slice(0, max).replace(/\s+\S*$/, '') + '…' : t;
}

const MONTHS_RU = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

function formatDate(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return `${parseInt(m[3], 10)} ${MONTHS_RU[parseInt(m[2], 10) - 1] || ''} ${m[1]}`;
}

function postUrl(p) {
  return 'blog/' + encodeURIComponent(p.slug) + '.html';
}

function safeSrc(src) {
  const s = String(src || '').trim();
  return /^(javascript|data:text)/i.test(s) ? '' : s;
}

function coverHtml(p) {
  const src = safeSrc(p.cover);
  if (src) return `<img src="${escapeHtml(src)}" alt="${escapeHtml(p.title)}" loading="lazy" decoding="async">`;
  return `<div class="post-cover-fallback"><span>${escapeHtml(p.category || 'Инженерный разбор')}</span></div>`;
}

function estimateReadingTime(htmlOrPost) {
  const rawHtml = (htmlOrPost && typeof htmlOrPost === 'object')
    ? ((htmlOrPost.excerpt || '') + ' ' + (htmlOrPost.body || ''))
    : String(htmlOrPost || '');
  const text = stripHtml(rawHtml);
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const tablesOrBlocks = (rawHtml.match(/<(table|pre|blockquote|img)\b/gi) || []).length;
  // Технические статьи с формулами и нормативами читаются ~185 слов/мин + время на схемы/таблицы
  const minutes = Math.max(1, Math.round((words / 185) + (tablesOrBlocks * 0.35)));
  return {
    words,
    minutes,
    label: `~${minutes} мин чтения`
  };
}

function inferPostContactUrl(p) {
  if (!p) return 'contact.html?service=eom,nku#briefBuilder';
  const hay = [p.title || '', p.category || '', (p.tags || []).join(' ')].join(' ').toLowerCase();
  const params = new URLSearchParams();

  if (/коттедж|частн\S*\s+дом|вру|молниезащ|ижс/.test(hay)) {
    params.set('type', 'Загородный дом / коттедж');
  } else if (/фасад|подсвет|ахп|dialux/.test(hay)) {
    params.set('type', 'Фасад / архитектура (подсветка)');
  } else if (/квартир|ванн|куп|дсуп/.test(hay)) {
    params.set('type', 'Квартира / апартаменты');
  }

  const services = [];
  if (/щит|вру|ркн|pen|нку|узо/.test(hay)) services.push('eom', 'nku');
  if (/слаботоч|скс|wi-?fi|\bсс\b/.test(hay)) services.push('ss');
  if (/асуз|knx|wiren|автоматизац/.test(hay)) services.push('asuz');
  if (/ахп|подсвет|dialux/.test(hay)) services.push('ahp');
  if (/норм|пуэ|гост|сп\s*256|ошиб/.test(hay) && services.length < 2) services.push('audit');
  if (!services.length) services.push('eom', 'nku');

  params.set('service', [...new Set(services)].slice(0, 3).join(','));
  if (/revit|bim/.test(hay)) params.set('cad', 'revit');
  if (p.slug) params.set('post', p.slug);
  if (p.title) params.set('topic', p.title);

  return 'contact.html?' + params.toString() + '#briefBuilder';
}

function enhanceArticleDom(bodyEl, tocHostEl) {
  if (!bodyEl) return;

  // Оборачиваем таблицы для плавного горизонтального скролла на мобильных экранах
  bodyEl.querySelectorAll('table').forEach(tbl => {
    if (tbl.parentElement && tbl.parentElement.classList.contains('post-table-scroll')) return;
    const wrap = document.createElement('div');
    wrap.className = 'post-table-scroll';
    tbl.parentNode.insertBefore(wrap, tbl);
    wrap.appendChild(tbl);
  });

  // Авто-оглавление для статей с 2+ подзаголовками H2/H3
  const headings = [...bodyEl.querySelectorAll('h2, h3')].filter(h => (h.textContent || '').trim().length > 0);
  if (!tocHostEl) return;
  if (headings.length < 2) {
    tocHostEl.innerHTML = '';
    tocHostEl.style.display = 'none';
    return;
  }

  let h2Idx = 0;
  let subIdx = 0;
  const items = headings.map((h, i) => {
    const isH3 = h.tagName.toLowerCase() === 'h3';
    if (!isH3) {
      h2Idx++;
      subIdx = 0;
    } else {
      subIdx++;
    }
    const id = h.id || ('sec-' + (i + 1));
    h.id = id;
    const numLabel = isH3 ? `${h2Idx}.${subIdx}` : String(h2Idx).padStart(2, '0');
    return { id, text: h.textContent.trim(), isH3, numLabel };
  });

  tocHostEl.style.display = '';
  tocHostEl.innerHTML = `
    <nav class="post-toc" aria-label="Содержание статьи">
      <span class="post-toc-title">Содержание материала (${items.length})</span>
      <ol class="post-toc-list">
        ${items.map(it => `
          <li class="${it.isH3 ? 'toc-sub' : ''}">
            <a href="#${escapeHtml(it.id)}">
              <span class="post-toc-idx">${escapeHtml(it.numLabel)}</span>
              <span>${escapeHtml(it.text)}</span>
            </a>
          </li>
        `).join('')}
      </ol>
    </nav>
  `;
}
