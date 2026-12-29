// Сборка данных сайта из папки content/ в assets/site-data.js и assets/blog-data.js
// Запуск: node tools/build-data.mjs   (выполняется автоматически на GitHub при каждом сохранении в админке)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'content', 'data');
const postsDir = path.join(root, 'content', 'posts');

// Порядок и соответствие: JS-константа -> файл в content/data
// wrap: true  — файл хранит массив в поле "items" (так его удобнее редактировать в админке)
export const DATA_MAP = [
  { name: 'CONTACT_CONFIG', file: 'contacts.json', wrap: false },
  { name: 'SITE_TEXTS', file: 'site-texts.json', wrap: false },
  { name: 'COURSES_DATA', file: 'courses.json', wrap: true },
  { name: 'COURSE_04KV', file: 'course-04kv.json', wrap: false },
  { name: 'ENGINEERING_PRINCIPLES', file: 'principles.json', wrap: true },
  { name: 'SERVICES_DATA', file: 'services.json', wrap: true },
  { name: 'PORTFOLIO_CASES', file: 'portfolio.json', wrap: true },
  { name: 'PRACTICE_FAQ', file: 'faq.json', wrap: true },
  { name: 'RESEARCH_DIRECTIONS', file: 'research-directions.json', wrap: true },
  { name: 'MONOGRAPH_PARTS', file: 'monograph.json', wrap: true },
  { name: 'RESEARCH_ARTICLES', file: 'articles.json', wrap: true },
  { name: 'RESEARCH_LIBRARY', file: 'library.json', wrap: true },
  { name: 'BLOCK1_STANDS', file: 'block1-stands.json', wrap: true },
  { name: 'BLOCK1_ROADMAP', file: 'block1-roadmap.json', wrap: true },
  { name: 'BLOCK2_STANDS', file: 'block2-stands.json', wrap: true },
  { name: 'VIDEO_LECTURES', file: 'videos.json', wrap: true },
  { name: 'LOOKUP_DOCS', file: 'lookup.json', wrap: true }
];

// Админка сохраняет картинки как "/assets/uploads/..." — делаем путь относительным,
// чтобы сайт работал и в подпапке GitHub Pages (username.github.io/repo/), и при открытии с диска.
function normalizeUploads(value) {
  if (typeof value === 'string') {
    return value.replace(/(^|["'(\s=])\/assets\/uploads\//g, '$1assets/uploads/');
  }
  if (Array.isArray(value)) return value.map(normalizeUploads);
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) out[k] = v === null ? '' : normalizeUploads(v);
    return out;
  }
  return value;
}

function readJson(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  try {
    return JSON.parse(raw);
  } catch (e) {
    throw new Error(`Ошибка в файле ${path.relative(root, file)}: ${e.message}`);
  }
}

function buildSiteData() {
  const parts = [
    '// ВНИМАНИЕ: файл создаётся автоматически командой "node tools/build-data.mjs".',
    '// Не редактируйте его вручную — меняйте тексты в админке или в файлах content/data/*.json.',
    ''
  ];
  const courseParts = [
    '// ВНИМАНИЕ: файл создаётся автоматически командой "node tools/build-data.mjs" из content/data/course-04kv.json.',
    '// Подключается только на education.html, чтобы не перегружать главную и портфолио.',
    ''
  ];
  for (const { name, file, wrap } of DATA_MAP) {
    const full = path.join(dataDir, file);
    if (!fs.existsSync(full)) throw new Error(`Не найден файл данных: content/data/${file}`);
    const json = readJson(full);
    let value = wrap ? json.items : json;
    if (wrap && !Array.isArray(value)) throw new Error(`В файле content/data/${file} нет списка "items"`);
    if (!wrap && (typeof value !== 'object' || Array.isArray(value))) throw new Error(`content/data/${file} должен содержать объект`);
    value = normalizeUploads(value);
    const line = `const ${name} = ${JSON.stringify(value)};`;
    if (name === 'COURSE_04KV') {
      courseParts.push(line, '');
    } else {
      parts.push(line, '');
    }
  }
  fs.writeFileSync(path.join(root, 'assets', 'site-data.js'), parts.join('\n'), 'utf8');
  fs.writeFileSync(path.join(root, 'assets', 'course-04kv-data.js'), courseParts.join('\n'), 'utf8');
}

function slugFromFile(file) {
  return path.basename(file, '.json').toLowerCase().replace(/[^a-z0-9\-_]+/g, '-').replace(/^-+|-+$/g, '');
}

const TRANSLIT = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya' };

function cleanSlug(s) {
  const latin = String(s || '').trim().toLowerCase().split('').map(ch => (ch in TRANSLIT ? TRANSLIT[ch] : ch)).join('');
  return latin.replace(/[^a-z0-9\-_]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
}

function buildBlogData() {
  const posts = [];
  const usedSlugs = new Set();
  if (fs.existsSync(postsDir)) {
    for (const f of fs.readdirSync(postsDir).filter(n => n.toLowerCase().endsWith('.json')).sort()) {
      const p = readJson(path.join(postsDir, f));
      if (!p || !p.title) throw new Error(`У поста content/posts/${f} нет заголовка`);
      if (p.draft === true) continue;
      let slug = cleanSlug(p.slug) || cleanSlug(p.title) || slugFromFile(f) || ('post-' + (posts.length + 1));
      while (usedSlugs.has(slug)) slug += '-2';
      usedSlugs.add(slug);
      posts.push(normalizeUploads({
        slug,
        title: String(p.title),
        date: String(p.date || '').slice(0, 10),
        category: String(p.category || ''),
        cover: String(p.cover || ''),
        excerpt: String(p.excerpt || ''),
        body: String(p.body || ''),
        tags: Array.isArray(p.tags) ? p.tags.map(String).filter(Boolean) : []
      }));
    }
  }
  posts.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.title.localeCompare(b.title));
  const out = [
    '// ВНИМАНИЕ: файл создаётся автоматически командой "node tools/build-data.mjs" из папки content/posts.',
    '// Посты добавляются и редактируются в админке — вручную этот файл не меняйте.',
    '',
    `const BLOG_POSTS = ${JSON.stringify(posts, null, 2)};`,
    ''
  ];
  fs.writeFileSync(path.join(root, 'assets', 'blog-data.js'), out.join('\n'), 'utf8');
  return posts;
}

function xmlEsc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const MONTHS_RU = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
function formatDateRu(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return `${parseInt(m[3], 10)} ${MONTHS_RU[parseInt(m[2], 10) - 1] || ''} ${m[1]}`;
}

function stripTags(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function buildBlogPostsHtml(posts) {
  const SITE = 'https://smirnovbim.ru';
  const blogOutDir = path.join(root, 'blog');
  fs.mkdirSync(blogOutDir, { recursive: true });
  for (const old of fs.readdirSync(blogOutDir)) {
    if (old.endsWith('.html')) fs.unlinkSync(path.join(blogOutDir, old));
  }

  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    const newer = posts[i - 1];
    const older = posts[i + 1];
    const desc = p.excerpt || stripTags(p.body).slice(0, 170);
    const pageUrl = `${SITE}/blog/${encodeURIComponent(p.slug)}.html`;
    const coverRel = p.cover ? p.cover.replace(/^\/+/, '') : '';
    const ogImg = coverRel ? `${SITE}/${coverRel}` : `${SITE}/assets/author.jpg`;
    const ldJson = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: p.title,
      description: desc,
      datePublished: p.date || undefined,
      image: ogImg,
      mainEntityOfPage: pageUrl,
      author: { '@type': 'Person', name: 'Иван Смирнов', alternateName: 'Смирнов И. С.', url: `${SITE}/` }
    }).replace(/</g, '\\u003c');

    const html = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="theme-color" content="#080A0F">
<base href="../">
<title>${xmlEsc(p.title)} • Иван Смирнов</title>
<meta name="description" content="${xmlEsc(desc)}">
<link rel="canonical" href="${xmlEsc(pageUrl)}">
<meta property="og:type" content="article">
<meta property="og:locale" content="ru_RU">
<meta property="og:site_name" content="Иван Смирнов · BIM MEP и сети 0,4 кВ">
<meta property="og:title" content="${xmlEsc(p.title)}">
<meta property="og:description" content="${xmlEsc(desc)}">
<meta property="og:url" content="${xmlEsc(pageUrl)}">
<meta property="og:image" content="${xmlEsc(ogImg)}">
<script type="application/ld+json">${ldJson}</script>
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" type="image/png" sizes="192x192" href="assets/uploads/1796656329779-logo_revit.png">
<link rel="icon" type="image/svg+xml" href="assets/icon.svg">
<link rel="apple-touch-icon" href="assets/uploads/1796656329779-logo_revit.png">
<link rel="stylesheet" href="assets/site.css?v=20261229f">
<link rel="stylesheet" href="assets/blog.css?v=20261229f">
</head>
<body>

<header id="siteHeader"></header>

<main>
  <section class="band">
    <div class="container">
      <article class="post-wrap">
        <a class="post-back" href="blog.html">← Все посты</a>
        <div class="post-meta">
          ${p.category ? `<span class="post-cat">${xmlEsc(p.category)}</span>` : ''}
          <span>${xmlEsc(formatDateRu(p.date))}</span>
        </div>
        <h1 class="post-title">${xmlEsc(p.title)}</h1>
        ${p.excerpt ? `<p class="post-lead">${xmlEsc(p.excerpt)}</p>` : ''}
        ${coverRel ? `<div class="post-hero-img"><img src="${xmlEsc(coverRel)}" alt="${xmlEsc(p.title)}"></div>` : ''}
        <div class="post-body">${p.body}</div>
        ${(p.tags && p.tags.length) ? `<div class="post-tags">${p.tags.map(t => `<span class="inline-tag">${xmlEsc(t)}</span>`).join('')}</div>` : ''}
        <div class="portal-cta-card" style="margin:26px 0 18px;" data-spotlight>
          <div style="max-width:560px;">
            <span class="eyebrow" style="margin-bottom:6px;">АВТОР · ИВАН СМИРНОВ · ЭОМ И BIM MEP</span>
            <h3 style="font-family:var(--font-serif);font-weight:400;font-size:20px;margin-bottom:4px;">Нужен расчётно обоснованный проект электроснабжения?</h3>
            <p style="font-size:13px;color:var(--ink-muted);line-height:1.55;">Разработка ЭОМ, АСУЗ, СС и АХП в Autodesk Revit MEP и CAD по ГОСТ Р 21.101 и ПУЭ-7.</p>
          </div>
          <div class="btn-row">
            <button class="btn sm" type="button" onclick="openQuickLeadModal({ source: 'Статья блога' })">Заказать проект →</button>
            <a class="btn outline sm" href="practice.html">Портфолио</a>
          </div>
        </div>
        <div class="post-footer-bar">
          <button class="btn outline sm" type="button" id="copyPostLink">Скопировать ссылку на пост</button>
          <a class="text-link" href="contact.html">Собрать подробное ТЗ →</a>
        </div>
        ${(newer || older) ? `<nav class="post-nav" aria-label="Другие посты">
          ${older ? `<a href="blog/${encodeURIComponent(older.slug)}.html"><small>← Предыдущий</small><span>${xmlEsc(older.title)}</span></a>` : '<div></div>'}
          ${newer ? `<a class="next" href="blog/${encodeURIComponent(newer.slug)}.html"><small>Следующий →</small><span>${xmlEsc(newer.title)}</span></a>` : '<div></div>'}
        </nav>` : ''}
      </article>
    </div>
  </section>
</main>

<footer id="siteFooter"></footer>

<script src="assets/site-data.js?v=20261229f"></script>
<script src="assets/site-common.js?v=20261229f"></script>
<script>
  initChrome('blog');
  const cp = document.getElementById('copyPostLink');
  if (cp) cp.addEventListener('click', () => copyTextFallback(window.location.href).then(() => showToast('Ссылка на пост скопирована')));
</script>
</body>
</html>
`;
    fs.writeFileSync(path.join(blogOutDir, `${p.slug}.html`), html, 'utf8');
  }
}

function buildSitemap(posts) {
  const SITE = 'https://smirnovbim.ru';
  const today = new Date().toISOString().slice(0, 10);
  const urls = [
    { loc: `${SITE}/`, lastmod: today, changefreq: 'weekly', priority: '1.0' },
    { loc: `${SITE}/practice.html`, lastmod: today, changefreq: 'weekly', priority: '0.9' },
    { loc: `${SITE}/education.html`, lastmod: today, changefreq: 'weekly', priority: '0.9' },
    { loc: `${SITE}/research.html`, lastmod: today, changefreq: 'monthly', priority: '0.8' },
    { loc: `${SITE}/blog.html`, lastmod: today, changefreq: 'weekly', priority: '0.8' },
    { loc: `${SITE}/contact.html`, lastmod: today, changefreq: 'monthly', priority: '0.7' }
  ];

  // Добавляем готовые интерактивные стенды
  for (const standFile of ['block1-stands.json', 'block2-stands.json']) {
    const full = path.join(dataDir, standFile);
    if (!fs.existsSync(full)) continue;
    const data = readJson(full);
    for (const item of (data.items || [])) {
      if (item && item.status === 'ready' && item.url) {
        urls.push({ loc: `${SITE}/${item.url.replace(/^\/+/, '')}`, lastmod: today, changefreq: 'monthly', priority: '0.75' });
      }
      if (item && item.status === 'ready' && item.notesUrl) {
        urls.push({ loc: `${SITE}/${item.notesUrl.replace(/^\/+/, '')}`, lastmod: today, changefreq: 'monthly', priority: '0.65' });
      }
    }
  }

  // Добавляем все опубликованные посты блога (статические HTML-страницы)
  for (const p of posts) {
    urls.push({
      loc: `${SITE}/blog/${encodeURIComponent(p.slug)}.html`,
      lastmod: p.date || today,
      changefreq: 'monthly',
      priority: '0.75'
    });
  }

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map(u => `  <url><loc>${xmlEsc(u.loc)}</loc><lastmod>${u.lastmod}</lastmod><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`),
    '</urlset>',
    ''
  ];
  fs.writeFileSync(path.join(root, 'sitemap.xml'), lines.join('\n'), 'utf8');
  return urls.length;
}

buildSiteData();
const posts = buildBlogData();
buildBlogPostsHtml(posts);
const urlCount = buildSitemap(posts);
console.log(`Готово: assets/site-data.js (${DATA_MAP.length} разделов), assets/blog-data.js (${posts.length} постов в /blog/) и sitemap.xml (${urlCount} URL).`);
