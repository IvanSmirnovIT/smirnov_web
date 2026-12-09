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
  if (src) return `<img src="${escapeHtml(src)}" alt="${escapeHtml(p.title)}" loading="lazy">`;
  return `<div class="post-cover-fallback">${escapeHtml(p.category || 'Блог')}</div>`;
}
