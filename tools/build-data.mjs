// Сборка данных сайта из папки content/ в assets/site-data.js, assets/course-04kv-data.js,
// assets/blog-data.js, статические SEO-страницы blog/*.html и карту сайта sitemap.xml.
// Запуск: node tools/build-data.mjs (выполняется локально и в GitHub Actions при каждом пуше в main)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = path.join(root, 'content', 'data');
const postsDir = path.join(root, 'content', 'posts');

const SITE = 'https://smirnovbim.ru';
const ASSET_VERSION = '20261231v2';

// Порядок и соответствие: JS-константа -> файл в content/data
// wrap: true — файл хранит массив в поле "items" (удобно для редактирования в админке)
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

// Админка сохраняет картинки как "/assets/uploads/..." — приводим путь к относительному,
// чтобы сайт одинаково работал на домене, в подпапке GitHub Pages и локально.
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
    throw new Error(`Ошибка синтаксиса JSON в файле ${path.relative(root, file)}: ${e.message}`);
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
    if (wrap && !Array.isArray(value)) throw new Error(`В файле content/data/${file} нет массива "items"`);
    if (!wrap && (!value || typeof value !== 'object' || Array.isArray(value))) {
      throw new Error(`content/data/${file} должен содержать JSON-объект`);
    }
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
  return path.basename(file, '.json')
    .replace(/^\d{4}-\d{2}-\d{2}-/, '')
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'
};

function cleanSlug(s) {
  const latin = String(s || '')
    .trim()
    .toLowerCase()
    .split('')
    .map(ch => (ch in TRANSLIT ? TRANSLIT[ch] : ch))
    .join('');
  return latin
    .replace(/[^a-z0-9\-_]+/g, '-')
    .replace(/-{2,}/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
}

function isValidIsoDate(str) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(str || ''))) return false;
  const [y, m, d] = str.split('-').map(Number);
  if (y < 2020 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && (dt.getUTCMonth() + 1) === m && dt.getUTCDate() === d;
}

function fileMtimeIsoDate(filePath, fallbackIso) {
  try {
    const stat = fs.statSync(filePath);
    const iso = stat.mtime.toISOString().slice(0, 10);
    if (isValidIsoDate(iso)) {
      return iso > fallbackIso ? fallbackIso : iso;
    }
  } catch (_) {}
  return fallbackIso;
}

function buildBlogData() {
  const posts = [];
  const usedSlugs = new Set();
  if (fs.existsSync(postsDir)) {
    for (const f of fs.readdirSync(postsDir).filter(n => n.toLowerCase().endsWith('.json')).sort()) {
      const p = readJson(path.join(postsDir, f));
      if (!p || !String(p.title || '').trim()) throw new Error(`У поста content/posts/${f} отсутствует заголовок`);
      if (p.draft === true) continue;

      let slug = cleanSlug(p.slug) || slugFromFile(f) || cleanSlug(p.title) || ('post-' + (posts.length + 1));
      while (usedSlugs.has(slug)) slug += '-2';
      usedSlugs.add(slug);

      const rawDate = String(p.date || '').trim().slice(0, 10);
      const fileDateMatch = f.match(/^(\d{4}-\d{2}-\d{2})-/);
      const safeDate = isValidIsoDate(rawDate)
        ? rawDate
        : (fileDateMatch && isValidIsoDate(fileDateMatch[1]) ? fileDateMatch[1] : new Date().toISOString().slice(0, 10));

      posts.push(normalizeUploads({
        slug,
        title: String(p.title).trim(),
        date: safeDate,
        category: String(p.category || '').trim(),
        cover: String(p.cover || '').trim(),
        excerpt: String(p.excerpt || '').trim(),
        body: String(p.body || '').trim(),
        tags: Array.isArray(p.tags) ? p.tags.map(t => String(t).trim()).filter(Boolean) : []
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
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function serializeJsonLd(obj) {
  return JSON.stringify(obj)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const MONTHS_RU = [
  'января', 'февраля', 'марта', 'апреля', 'мая', 'июня',
  'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'
];

function formatDateRu(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return '';
  return `${parseInt(m[3], 10)} ${MONTHS_RU[parseInt(m[2], 10) - 1] || ''} ${m[1]}`;
}

function stripTags(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&laquo;|&raquo;|&quot;/gi, '"')
    .replace(/&mdash;|&ndash;/gi, '—')
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function computeReadingStats(html) {
  const plain = stripTags(html);
  const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
  const minutes = Math.max(1, Math.round(words / 185));
  return { wordCount: words, readingMinutes: minutes };
}

// Добавляет стабильные id к заголовкам h2/h3, loading="lazy" к изображениям и формирует оглавление статьи
function enhancePostBody(rawBody, selfRelUrl) {
  const toc = [];
  const usedIds = new Set();

  let html = String(rawBody || '').replace(/<(h[23])(\s[^>]*)?>([\s\S]*?)<\/\1>/gi, (full, tag, attrs = '', inner) => {
    const level = tag.toLowerCase();
    const titleText = stripTags(inner);
    if (!titleText) return full;

    const existingIdMatch = attrs.match(/\bid\s*=\s*["']([^"']+)["']/i);
    let id = existingIdMatch ? existingIdMatch[1].trim() : '';
    if (!id) {
      id = cleanSlug(titleText).slice(0, 48) || ('sec-' + (toc.length + 1));
    }
    while (usedIds.has(id)) id += '-' + (toc.length + 1);
    usedIds.add(id);

    toc.push({ level, id, text: titleText });
    if (existingIdMatch) return full;
    return `<${level}${attrs} id="${xmlEsc(id)}">${inner}</${level}>`;
  });

  // Ленивая загрузка иллюстраций внутри тела статьи
  html = html.replace(/<img\b(?![^>]*\bloading=)([^>]*)>/gi, '<img loading="lazy" decoding="async"$1>');

  const tocHtml = toc.length >= 2
    ? `<nav class="post-toc" aria-label="Содержание статьи">
        <div class="post-toc-title">Содержание разбора</div>
        <ol class="post-toc-list">
          ${toc.map(item => `<li class="post-toc-item ${item.level === 'h3' ? 'is-sub' : ''}"><a href="${xmlEsc(selfRelUrl)}#${xmlEsc(item.id)}">${xmlEsc(item.text)}</a></li>`).join('\n          ')}
        </ol>
      </nav>`
    : '';

  return { bodyHtml: html, tocHtml };
}

function inferContactServicePreset(post) {
  const hay = `${post.title} ${post.category} ${(post.tags || []).join(' ')}`.toLowerCase();
  if (/ахп|подсвет|фасад|dialux|свет/.test(hay)) return 'ahp';
  if (/нку|щит|вру|грщ|автомат|узо|pen/.test(hay)) return 'nku';
  if (/заземл|молние|суп|дсуп|куп|tt|tn-c-s/.test(hay)) return 'grounding';
  if (/асуз|автоматизац|knx|умн/.test(hay)) return 'asuz';
  return 'eom';
}

function buildBlogPostsHtml(posts) {
  const blogOutDir = path.join(root, 'blog');
  fs.mkdirSync(blogOutDir, { recursive: true });
  for (const old of fs.readdirSync(blogOutDir)) {
    if (old.endsWith('.html')) fs.unlinkSync(path.join(blogOutDir, old));
  }

  for (let i = 0; i < posts.length; i++) {
    const p = posts[i];
    const newer = posts[i - 1];
    const older = posts[i + 1];

    const plainText = stripTags(p.body);
    const desc = (p.excerpt || plainText.slice(0, 170)).trim();
    const encodedSlug = encodeURIComponent(p.slug);
    const selfRelUrl = `blog/${encodedSlug}.html`;
    const pageUrl = `${SITE}/${selfRelUrl}`;

    const coverRel = p.cover && !/^(javascript|data:text)/i.test(p.cover)
      ? p.cover.replace(/^\/+/, '')
      : '';
    const ogImg = coverRel
      ? (/^https?:\/\//i.test(coverRel) ? coverRel : `${SITE}/${coverRel}`)
      : `${SITE}/assets/author.jpg`;

    const { wordCount, readingMinutes } = computeReadingStats(p.body);
    const { bodyHtml, tocHtml } = enhancePostBody(p.body, selfRelUrl);
    const servicePreset = inferContactServicePreset(p);
    const contactBriefHref = `contact.html?source=blog&service=${encodeURIComponent(servicePreset)}&post=${encodedSlug}&topic=${encodeURIComponent(p.title)}#briefBuilder`;

    const isoDateTime = isValidIsoDate(p.date) ? `${p.date}T09:00:00+03:00` : undefined;
    const articleTagsMeta = (p.tags || [])
      .map(t => `<meta property="article:tag" content="${xmlEsc(t)}">`)
      .join('\n');

    const ldJson = serializeJsonLd({
      '@context': 'https://schema.org',
      '@graph': [
        {
          '@type': 'BlogPosting',
          '@id': `${pageUrl}#article`,
          mainEntityOfPage: {
            '@type': 'WebPage',
            '@id': pageUrl
          },
          headline: p.title,
          description: desc,
          image: [ogImg],
          datePublished: isoDateTime || p.date || undefined,
          dateModified: isoDateTime || p.date || undefined,
          inLanguage: 'ru-RU',
          articleSection: p.category || 'Инженерная практика',
          keywords: (p.tags && p.tags.length) ? p.tags.join(', ') : undefined,
          wordCount: wordCount > 0 ? wordCount : undefined,
          timeRequired: `PT${readingMinutes}M`,
          author: {
            '@type': 'Person',
            '@id': `${SITE}/#person`,
            name: 'Иван Смирнов',
            alternateName: 'Смирнов И. С.',
            jobTitle: 'Инженер-проектировщик ЭОМ 0,4 кВ и BIM MEP',
            url: `${SITE}/`
          },
          publisher: {
            '@type': 'Person',
            '@id': `${SITE}/#person`,
            name: 'Иван Смирнов',
            url: `${SITE}/`
          }
        },
        {
          '@type': 'BreadcrumbList',
          '@id': `${pageUrl}#breadcrumbs`,
          itemListElement: [
            {
              '@type': 'ListItem',
              position: 1,
              name: 'Главная',
              item: `${SITE}/`
            },
            {
              '@type': 'ListItem',
              position: 2,
              name: 'Блог',
              item: `${SITE}/blog.html`
            },
            {
              '@type': 'ListItem',
              position: 3,
              name: p.title,
              item: pageUrl
            }
          ]
        }
      ]
    });

    const html = `<!DOCTYPE html>
<html lang="ru">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="dark">
<meta name="theme-color" content="#080A0F">
<base href="../">
<title>${xmlEsc(p.title)} • Иван Смирнов</title>
<meta name="description" content="${xmlEsc(desc)}">
<meta name="author" content="Иван Смирнов">
<meta name="robots" content="index, follow, max-image-preview:large">
<link rel="canonical" href="${xmlEsc(pageUrl)}">
<meta property="og:type" content="article">
<meta property="og:locale" content="ru_RU">
<meta property="og:site_name" content="Иван Смирнов · BIM MEP и сети 0,4 кВ">
<meta property="og:title" content="${xmlEsc(p.title)}">
<meta property="og:description" content="${xmlEsc(desc)}">
<meta property="og:url" content="${xmlEsc(pageUrl)}">
<meta property="og:image" content="${xmlEsc(ogImg)}">
<meta property="og:image:alt" content="${xmlEsc(p.title)}">
${isoDateTime ? `<meta property="article:published_time" content="${xmlEsc(isoDateTime)}">\n<meta property="article:modified_time" content="${xmlEsc(isoDateTime)}">` : ''}
<meta property="article:author" content="Иван Смирнов">
${p.category ? `<meta property="article:section" content="${xmlEsc(p.category)}">` : ''}
${articleTagsMeta}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${xmlEsc(p.title)}">
<meta name="twitter:description" content="${xmlEsc(desc)}">
<meta name="twitter:image" content="${xmlEsc(ogImg)}">
<meta name="twitter:image:alt" content="${xmlEsc(p.title)}">
<script type="application/ld+json">${ldJson}</script>
<link rel="manifest" href="manifest.webmanifest">
<link rel="icon" type="image/png" sizes="192x192" href="assets/uploads/1796656329779-logo_revit.png">
<link rel="icon" type="image/svg+xml" href="assets/icon.svg">
<link rel="apple-touch-icon" href="assets/uploads/1796656329779-logo_revit.png">
<style>
  html,body{background:#080A0F;color:#F3F5F8;margin:0}
  .site-header{min-height:68px}
  .post-breadcrumbs{display:flex;flex-wrap:wrap;align-items:center;gap:8px;font-family:var(--font-mono,monospace);font-size:11.5px;color:var(--ink-dim,#687387);margin-bottom:16px}
  .post-breadcrumbs a{color:var(--ink-muted,#9BA4B5);text-decoration:none;transition:color .18s ease}
  .post-breadcrumbs a:hover{color:var(--gold-bright,#E0BE8B)}
  .post-breadcrumbs-sep{opacity:.45}
  .post-reading-time{color:var(--ink-dim,#687387);font-family:var(--font-mono,monospace);font-size:11.5px}
  .post-toc{margin:20px 0 26px;padding:16px 20px;border-radius:10px;border:1px solid var(--rule,rgba(255,255,255,.09));background:rgba(16,22,33,.66)}
  .post-toc-title{font-family:var(--font-mono,monospace);font-size:11px;letter-spacing:.11em;text-transform:uppercase;color:var(--gold,#C8A26A);margin-bottom:10px}
  .post-toc-list{margin:0;padding-left:18px;display:grid;gap:6px;font-size:13.5px;line-height:1.45}
  .post-toc-item.is-sub{margin-left:14px;font-size:12.8px}
  .post-toc-list a{color:var(--ink-muted,#9BA4B5);text-decoration:none}
  .post-toc-list a:hover{color:var(--ink,#F3F5F8);text-decoration:underline}
</style>
<link rel="stylesheet" href="assets/site.css?v=${ASSET_VERSION}">
<link rel="stylesheet" href="assets/blog.css?v=${ASSET_VERSION}">
</head>
<body>
<a class="skip-link" href="#mainContent">Перейти к тексту статьи</a>

<header id="siteHeader"></header>

<main id="mainContent">
  <section class="band">
    <div class="container">
      <article class="post-wrap">
        <nav class="post-breadcrumbs" aria-label="Хлебные крошки">
          <a href="index.html">Главная</a>
          <span class="post-breadcrumbs-sep" aria-hidden="true">/</span>
          <a href="blog.html">Блог</a>
          ${p.category ? `<span class="post-breadcrumbs-sep" aria-hidden="true">/</span><span>${xmlEsc(p.category)}</span>` : ''}
        </nav>

        <header class="post-header">
          <div class="post-meta">
            ${p.category ? `<span class="post-cat">${xmlEsc(p.category)}</span>` : ''}
            <time datetime="${xmlEsc(p.date)}">${xmlEsc(formatDateRu(p.date))}</time>
            <span class="post-reading-time" aria-label="Время чтения">· ~${readingMinutes} мин чтения</span>
          </div>
          <h1 class="post-title">${xmlEsc(p.title)}</h1>
          ${p.excerpt ? `<p class="post-lead">${xmlEsc(p.excerpt)}</p>` : ''}
        </header>

        ${coverRel ? `<figure class="post-hero-img"><img src="${xmlEsc(coverRel)}" alt="${xmlEsc(p.title)}" decoding="async" fetchpriority="high"></figure>` : ''}
        ${tocHtml}
        <div class="post-body">${bodyHtml}</div>
        ${(p.tags && p.tags.length) ? `<div class="post-tags" aria-label="Теги статьи">${p.tags.map(t => `<a class="inline-tag" href="blog.html?tag=${encodeURIComponent(t)}">${xmlEsc(t)}</a>`).join('')}</div>` : ''}

        <aside class="portal-cta-card" style="margin:28px 0 18px;" aria-label="Переход к расчёту проекта" data-spotlight>
          <div style="max-width:580px;">
            <span class="eyebrow" style="margin-bottom:6px;">ПРОЕКТНАЯ ПРАКТИКА · ЭОМ 0,4 КВ · НКУ · BIM MEP</span>
            <h2 style="font-family:var(--font-serif);font-weight:400;font-size:20px;margin:0 0 6px;">Нужен проект ЭОМ, расчёт щита НКУ или проверка по нормам?</h2>
            <p style="font-size:13.2px;color:var(--ink-muted);line-height:1.56;margin:0;">Рабочая документация стадии «Р» и координированная BIM-модель в Autodesk Revit MEP, AutoCAD и nanoCAD по действующим ГОСТ, СП и ПУЭ.</p>
          </div>
          <div class="btn-row">
            <a class="btn sm" href="${xmlEsc(contactBriefHref)}">Сформировать ТЗ →</a>
            <button class="btn outline sm" type="button" id="postQuickLeadBtn" data-post-title="${xmlEsc(p.title)}">Быстрая заявка</button>
            <a class="btn outline sm" href="practice.html">Паспорта объектов</a>
          </div>
        </aside>

        <div class="post-footer-bar">
          <a class="post-back" href="blog.html" style="margin:0;">← Все статьи блога</a>
          <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap;">
            <button class="btn outline sm" type="button" id="copyPostLink">Скопировать ссылку</button>
            <a class="text-link" href="${xmlEsc(contactBriefHref)}">Конструктор ТЗ (7 параметров) →</a>
          </div>
        </div>

        ${(newer || older) ? `<nav class="post-nav" aria-label="Соседние статьи блога">
          ${older ? `<a href="blog/${encodeURIComponent(older.slug)}.html"><small>← Предыдущая статья</small><span>${xmlEsc(older.title)}</span></a>` : '<div></div>'}
          ${newer ? `<a class="next" href="blog/${encodeURIComponent(newer.slug)}.html"><small>Следующая статья →</small><span>${xmlEsc(newer.title)}</span></a>` : '<div></div>'}
        </nav>` : ''}
      </article>
    </div>
  </section>
</main>

<footer id="siteFooter"></footer>

<script src="assets/site-data.js?v=${ASSET_VERSION}"></script>
<script src="assets/site-common.js?v=${ASSET_VERSION}"></script>
<script>
  initChrome('blog');
  const cpBtn = document.getElementById('copyPostLink');
  if (cpBtn) {
    cpBtn.addEventListener('click', function () {
      copyTextFallback(window.location.href).then(function () {
        showToast('Ссылка на статью скопирована');
      });
    });
  }
  const qlBtn = document.getElementById('postQuickLeadBtn');
  if (qlBtn) {
    qlBtn.addEventListener('click', function () {
      const title = qlBtn.getAttribute('data-post-title') || '';
      if (typeof openQuickLeadModal === 'function') {
        openQuickLeadModal({ source: 'Статья блога', context: title });
      }
    });
  }
</script>
</body>
</html>
`;
    fs.writeFileSync(path.join(blogOutDir, `${p.slug}.html`), html, 'utf8');
  }
}

function buildSitemap(posts) {
  const today = new Date().toISOString().slice(0, 10);
  const urlMap = new Map();

  function addUrl(loc, lastmod, changefreq, priority) {
    if (!loc || !loc.startsWith(SITE + '/')) return;
    const safeDate = isValidIsoDate(lastmod) ? (lastmod > today ? today : lastmod) : today;
    if (!urlMap.has(loc)) {
      urlMap.set(loc, { loc, lastmod: safeDate, changefreq, priority });
    }
  }

  const latestPostDate = (posts.length && isValidIsoDate(posts[0].date)) ? posts[0].date : today;

  // Основные публичные страницы портала (служебные /admin.html и редирект /post.html исключены)
  addUrl(`${SITE}/`, fileMtimeIsoDate(path.join(root, 'index.html'), today), 'weekly', '1.0');
  addUrl(`${SITE}/practice.html`, fileMtimeIsoDate(path.join(root, 'practice.html'), today), 'weekly', '0.9');
  addUrl(`${SITE}/education.html`, fileMtimeIsoDate(path.join(root, 'education.html'), today), 'weekly', '0.9');
  addUrl(`${SITE}/research.html`, fileMtimeIsoDate(path.join(root, 'research.html'), today), 'monthly', '0.8');
  addUrl(`${SITE}/blog.html`, latestPostDate > fileMtimeIsoDate(path.join(root, 'blog.html'), today) ? latestPostDate : fileMtimeIsoDate(path.join(root, 'blog.html'), today), 'weekly', '0.8');
  addUrl(`${SITE}/contact.html`, fileMtimeIsoDate(path.join(root, 'contact.html'), today), 'monthly', '0.8');

  // Готовые интерактивные стенды и конспекты (только реально существующие файлы)
  for (const standFile of ['block1-stands.json', 'block2-stands.json']) {
    const full = path.join(dataDir, standFile);
    if (!fs.existsSync(full)) continue;
    const data = readJson(full);
    for (const item of (data.items || [])) {
      if (!item || item.status !== 'ready') continue;
      for (const [rawRel, prio] of [[item.url, '0.75'], [item.notesUrl, '0.65']]) {
        if (!rawRel) continue;
        const cleanRel = String(rawRel).trim().replace(/^\/+/, '').split(/[?#]/)[0];
        if (!cleanRel || cleanRel.includes('..')) continue;
        const diskPath = path.join(root, cleanRel);
        if (!fs.existsSync(diskPath)) continue;
        const encodedRel = cleanRel.split('/').map(encodeURIComponent).join('/');
        addUrl(`${SITE}/${encodedRel}`, fileMtimeIsoDate(diskPath, today), 'monthly', prio);
      }
    }
  }

  // Все опубликованные статьи блога
  for (const p of posts) {
    addUrl(
      `${SITE}/blog/${encodeURIComponent(p.slug)}.html`,
      p.date || today,
      'monthly',
      '0.75'
    );
  }

  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...Array.from(urlMap.values()).map(u => `  <url><loc>${xmlEsc(u.loc)}</loc><lastmod>${u.lastmod}</lastmod><changefreq>${u.changefreq}</changefreq><priority>${u.priority}</priority></url>`),
    '</urlset>',
    ''
  ];
  fs.writeFileSync(path.join(root, 'sitemap.xml'), lines.join('\n'), 'utf8');
  return urlMap.size;
}

function escapeCdata(str) {
  return String(str || '').replace(/]]>/g, ']]]]><![CDATA[>');
}

function absolutizeHtmlUrls(html) {
  return String(html || '')
    .replace(/(src|href)=(["'])(?!https?:\/\/|mailto:|tel:|#|data:)([^"']+)\2/gi, (_, attr, quote, rel) => {
      const clean = rel.replace(/^\/+/, '');
      return `${attr}=${quote}${SITE}/${clean}${quote}`;
    });
}

function mimeFromUrl(url) {
  const lower = String(url || '').toLowerCase().split('?')[0];
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

function toRfc2822Date(isoDate) {
  if (isValidIsoDate(isoDate)) {
    const d = new Date(`${isoDate}T09:00:00+03:00`);
    if (!Number.isNaN(d.getTime())) return d.toUTCString();
  }
  return new Date().toUTCString();
}

function buildRssFeeds(posts) {
  const nowRfc = new Date().toUTCString();

  const stdItems = posts.map(p => {
    const url = `${SITE}/blog/${encodeURIComponent(p.slug)}.html`;
    const pubDate = toRfc2822Date(p.date);
    const desc = p.excerpt || '';
    const coverAbs = p.cover
      ? (/^https?:\/\//i.test(p.cover) ? p.cover : `${SITE}/${String(p.cover).replace(/^\/+/, '')}`)
      : '';
    return [
      '    <item>',
      `      <title>${xmlEsc(p.title)}</title>`,
      `      <link>${xmlEsc(url)}</link>`,
      `      <guid isPermaLink="true">${xmlEsc(url)}</guid>`,
      `      <pubDate>${pubDate}</pubDate>`,
      p.category ? `      <category>${xmlEsc(p.category)}</category>` : '',
      coverAbs ? `      <enclosure url="${xmlEsc(coverAbs)}" type="${mimeFromUrl(coverAbs)}" length="0" />` : '',
      `      <description><![CDATA[${escapeCdata(desc)}]]></description>`,
      '    </item>'
    ].filter(Boolean).join('\n');
  });

  const rssXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>Блог Ивана Смирнова — ЭОМ, 0,4 кВ и BIM</title>',
    `    <link>${SITE}/blog.html</link>`,
    `    <atom:link href="${SITE}/rss.xml" rel="self" type="application/rss+xml" />`,
    '    <description>Инженерные разборы сетей 0,4 кВ, проектирования ЭОМ/АСУЗ в Revit BIM, защиты щитов НКУ и нормативной базы ГОСТ/СП/ПУЭ.</description>',
    '    <language>ru</language>',
    `    <lastBuildDate>${nowRfc}</lastBuildDate>`,
    ...stdItems,
    '  </channel>',
    '</rss>',
    ''
  ].join('\n');
  fs.writeFileSync(path.join(root, 'rss.xml'), rssXml, 'utf8');

  const zenItems = posts.map(p => {
    const url = `${SITE}/blog/${encodeURIComponent(p.slug)}.html`;
    const pubDate = toRfc2822Date(p.date);
    const desc = p.excerpt || '';
    const coverAbs = p.cover
      ? (/^https?:\/\//i.test(p.cover) ? p.cover : `${SITE}/${String(p.cover).replace(/^\/+/, '')}`)
      : '';
    const fullBody = absolutizeHtmlUrls(p.body || '');
    const coverFigure = coverAbs
      ? `<figure><img src="${xmlEsc(coverAbs)}" alt="${xmlEsc(p.title)}" /></figure>\n`
      : '';
    const contentHtml = `${coverFigure}${fullBody}\n<p>Оригинал статьи и интерактивные стенды: <a href="${xmlEsc(url)}">smirnovbim.ru</a></p>`;

    return [
      '    <item>',
      `      <title>${xmlEsc(p.title)}</title>`,
      `      <link>${xmlEsc(url)}</link>`,
      `      <guid isPermaLink="true">${xmlEsc(url)}</guid>`,
      `      <pubDate>${pubDate}</pubDate>`,
      '      <author>Иван Смирнов</author>',
      '      <category>native-yes</category>',
      coverAbs ? `      <enclosure url="${xmlEsc(coverAbs)}" type="${mimeFromUrl(coverAbs)}" length="0" />` : '',
      `      <description><![CDATA[${escapeCdata(desc)}]]></description>`,
      `      <content:encoded><![CDATA[${escapeCdata(contentHtml)}]]></content:encoded>`,
      '    </item>'
    ].filter(Boolean).join('\n');
  });

  const zenXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:media="http://search.yahoo.com/mrss/" xmlns:atom="http://www.w3.org/2005/Atom">',
    '  <channel>',
    '    <title>Блог Ивана Смирнова — ЭОМ, 0,4 кВ и BIM</title>',
    `    <link>${SITE}/blog.html</link>`,
    `    <atom:link href="${SITE}/zen-rss.xml" rel="self" type="application/rss+xml" />`,
    '    <description>Инженерные разборы сетей 0,4 кВ, проектирования ЭОМ/АСУЗ в Revit BIM, защиты щитов НКУ и нормативной базы ГОСТ/СП/ПУЭ.</description>',
    '    <language>ru</language>',
    `    <lastBuildDate>${nowRfc}</lastBuildDate>`,
    ...zenItems,
    '  </channel>',
    '</rss>',
    ''
  ].join('\n');
  fs.writeFileSync(path.join(root, 'zen-rss.xml'), zenXml, 'utf8');
}

buildSiteData();
const posts = buildBlogData();
buildBlogPostsHtml(posts);
const urlCount = buildSitemap(posts);
buildRssFeeds(posts);
console.log(`Готово [?v=${ASSET_VERSION}]: assets/site-data.js (${DATA_MAP.length} разделов), assets/blog-data.js (${posts.length} постов в /blog/), sitemap.xml (${urlCount} URL), rss.xml и zen-rss.xml.`);
