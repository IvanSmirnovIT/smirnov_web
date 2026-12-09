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
  for (const { name, file, wrap } of DATA_MAP) {
    const full = path.join(dataDir, file);
    if (!fs.existsSync(full)) throw new Error(`Не найден файл данных: content/data/${file}`);
    const json = readJson(full);
    let value = wrap ? json.items : json;
    if (wrap && !Array.isArray(value)) throw new Error(`В файле content/data/${file} нет списка "items"`);
    if (!wrap && (typeof value !== 'object' || Array.isArray(value))) throw new Error(`content/data/${file} должен содержать объект`);
    value = normalizeUploads(value);
    parts.push(`const ${name} = ${JSON.stringify(value, null, 2)};`, '');
  }
  fs.writeFileSync(path.join(root, 'assets', 'site-data.js'), parts.join('\n'), 'utf8');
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

  // Добавляем все опубликованные посты блога
  for (const p of posts) {
    urls.push({
      loc: `${SITE}/post.html?p=${encodeURIComponent(p.slug)}`,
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
const urlCount = buildSitemap(posts);
console.log(`Готово: assets/site-data.js (${DATA_MAP.length} разделов), assets/blog-data.js (${posts.length} постов) и sitemap.xml (${urlCount} URL).`);
