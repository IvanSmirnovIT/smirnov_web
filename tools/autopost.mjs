// Автопубликация новых статей блога и видео YouTube в Telegram и ВКонтакте.
// Работает на Node.js 20+ без внешних зависимостей.
//
// Режимы запуска (через переменную MODE или первый аргумент CLI):
//   check         — проверить токены/права ботов (с SEND_TEST_MESSAGE=true отправит тест в канал)
//   publish       — опубликовать новые посты из content/posts/*.json и новые видео YouTube
//   publish_slug  — опубликовать конкретную статью по SLUG (даже если она уже в state)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const postsDir = path.join(root, 'content', 'posts');
const statePath = path.join(root, 'content', 'data', 'autopost-state.json');

const SITE = 'https://smirnovbim.ru';

const MODE = (process.argv[2] || process.env.MODE || 'check').trim();
const SEND_TEST = String(process.env.SEND_TEST_MESSAGE || '').toLowerCase() === 'true';
const TARGET_SLUG = (process.env.TARGET_SLUG || '').trim();
const TARGET_PLATFORM = (process.env.TARGET_PLATFORM || 'all').trim().toLowerCase();

const TG_BOT_TOKEN = (process.env.TG_BOT_TOKEN || '').trim();
const TG_CHANNEL_ID = (process.env.TG_CHANNEL_ID || '').trim();
let VK_TOKEN = (process.env.VK_TOKEN || '').trim();
const VK_GROUP_ID = (process.env.VK_GROUP_ID || '').trim().replace(/^-/, '');
const VK_CLIENT_ID = (process.env.VK_CLIENT_ID || '').trim();
const VK_DEVICE_ID = (process.env.VK_DEVICE_ID || '').trim();
const VK_REFRESH_TOKEN = (process.env.VK_REFRESH_TOKEN || '').trim();
const VK_REFRESH_OUT_FILE = (process.env.VK_REFRESH_OUT_FILE || '').trim();
const YOUTUBE_CHANNEL_ID = (process.env.YOUTUBE_CHANNEL_ID || '').trim();
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();

const hasVkConfig = Boolean(VK_GROUP_ID && (VK_TOKEN || (VK_CLIENT_ID && VK_DEVICE_ID && VK_REFRESH_TOKEN)));
let vkTokenRefreshed = false;

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function toTagHash(tag) {
  const clean = String(tag || '')
    .trim()
    .replace(/[^\p{L}\p{N}_]+/gu, '_')
    .replace(/^_+|_+$/g, '');
  return clean ? `#${clean}` : '';
}

function loadState() {
  if (!fs.existsSync(statePath)) {
    return { posts: {}, youtubeInitialized: false, youtube: {} };
  }
  const raw = fs.readFileSync(statePath, 'utf8').replace(/^\uFEFF/, '');
  const data = JSON.parse(raw);
  return {
    posts: data.posts || {},
    youtubeInitialized: Boolean(data.youtubeInitialized),
    youtube: data.youtube || {}
  };
}

function saveState(state) {
  fs.writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n', 'utf8');
}

function readAllPosts() {
  if (!fs.existsSync(postsDir)) return [];
  const files = fs.readdirSync(postsDir).filter(f => f.endsWith('.json')).sort();
  const list = [];
  for (const file of files) {
    const raw = fs.readFileSync(path.join(postsDir, file), 'utf8').replace(/^\uFEFF/, '');
    const post = JSON.parse(raw);
    if (!post.slug) continue;
    list.push({ ...post, _file: file });
  }
  return list;
}

function resolveCoverUrl(cover) {
  const c = String(cover || '').trim();
  if (!c) return '';
  if (/^https?:\/\//i.test(c)) return c;
  return `${SITE}/${c.replace(/^\/+/, '')}`;
}

async function tgCall(method, payload) {
  const res = await fetch(`https://api.telegram.org/bot${TG_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const json = await res.json();
  if (!json.ok) {
    throw new Error(`Telegram API ${method} error (${json.error_code}): ${json.description}`);
  }
  return json.result;
}

async function ensureVkAccessToken() {
  if (vkTokenRefreshed && VK_TOKEN) return VK_TOKEN;
  if (VK_CLIENT_ID && VK_DEVICE_ID && VK_REFRESH_TOKEN) {
    const state = crypto.randomBytes(16).toString('hex');
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: VK_REFRESH_TOKEN,
      client_id: VK_CLIENT_ID,
      device_id: VK_DEVICE_ID,
      state
    });
    const res = await fetch('https://id.vk.ru/oauth2/auth', { method: 'POST', body });
    const json = await res.json();
    if (!json.access_token) {
      throw new Error(`VK ID refresh_token error: ${json.error || 'unknown'} (${json.error_description || ''})`);
    }
    VK_TOKEN = json.access_token;
    vkTokenRefreshed = true;
    if (json.refresh_token && VK_REFRESH_OUT_FILE) {
      fs.writeFileSync(VK_REFRESH_OUT_FILE, json.refresh_token, 'utf8');
    }
    return VK_TOKEN;
  }
  if (!VK_TOKEN) {
    throw new Error('Не заданы VK_TOKEN или VK_CLIENT_ID/VK_DEVICE_ID/VK_REFRESH_TOKEN');
  }
  return VK_TOKEN;
}

async function vkCall(method, params) {
  const token = await ensureVkAccessToken();
  const body = new URLSearchParams({
    ...params,
    access_token: token,
    v: '5.199'
  });
  const res = await fetch(`https://api.vk.com/method/${method}`, {
    method: 'POST',
    body
  });
  const json = await res.json();
  if (json.error) {
    throw new Error(`VK API ${method} error (${json.error.error_code}): ${json.error.error_msg}`);
  }
  return json.response;
}

async function adaptTextWithGemini(post, platform) {
  if (!GEMINI_API_KEY) return null;
  const plainBody = stripHtml(post.body).slice(0, 3500);
  const prompt =
    platform === 'tg'
      ? `Напиши короткий инженерный анонс статьи для Telegram-канала (до 550 символов, без воды и инфобизнеса, 2–3 тезиса с буллитами "• "). Не добавляй заголовок и ссылку — они будут добавлены отдельно.\n\nЗаголовок: ${post.title}\nКратко: ${post.excerpt}\nТекст: ${plainBody}`
      : `Напиши короткий инженерный анонс статьи для группы ВКонтакте (до 700 символов, сдержанный профессиональный стиль, в конце короткий вопрос к коллегам по теме). Без ссылки — она прикрепится отдельно.\n\nЗаголовок: ${post.title}\nКратко: ${post.excerpt}\nТекст: ${plainBody}`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }]
        })
      }
    );
    const json = await res.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return text || null;
  } catch (err) {
    console.warn(`⚠️ Gemini API недоступен, используем стандартный excerpt: ${err.message}`);
    return null;
  }
}

function buildTelegramHtml(post, adapted) {
  const url = `${SITE}/blog/${post.slug}.html`;
  const summary = adapted || post.excerpt || stripHtml(post.body).slice(0, 300);
  const tags = (post.tags || []).slice(0, 4).map(toTagHash).filter(Boolean).join(' ');
  const parts = [
    `<b>${escapeHtml(post.title)}</b>`,
    '',
    escapeHtml(summary),
    '',
    `🔗 <a href="${url}">Читать полностью на smirnovbim.ru</a>`
  ];
  if (tags) parts.push('', escapeHtml(tags));
  return parts.join('\n');
}

function buildVkText(post, adapted) {
  const url = `${SITE}/blog/${post.slug}.html`;
  const summary = adapted || post.excerpt || stripHtml(post.body).slice(0, 400);
  const tags = (post.tags || []).slice(0, 4).map(toTagHash).filter(Boolean).join(' ');
  const parts = [post.title, '', summary, '', `Читать полностью: ${url}`];
  if (tags) parts.push('', tags);
  return parts.join('\n');
}

async function publishPostToTelegram(post) {
  const adapted = await adaptTextWithGemini(post, 'tg');
  const html = buildTelegramHtml(post, adapted);
  const coverUrl = resolveCoverUrl(post.cover);

  if (coverUrl && html.length <= 1020) {
    try {
      const msg = await tgCall('sendPhoto', {
        chat_id: TG_CHANNEL_ID,
        photo: coverUrl,
        caption: html,
        parse_mode: 'HTML'
      });
      console.log(`✅ Telegram (photo): отправлено "${post.slug}", message_id=${msg.message_id}`);
      return;
    } catch (err) {
      console.warn(`⚠️ Не удалось отправить обложку в Telegram (${err.message}), отправляю текстом...`);
    }
  }

  const msg = await tgCall('sendMessage', {
    chat_id: TG_CHANNEL_ID,
    text: html,
    parse_mode: 'HTML',
    disable_web_page_preview: false
  });
  console.log(`✅ Telegram: отправлено "${post.slug}", message_id=${msg.message_id}`);
}

async function uploadVkWallPhoto(imageUrl) {
  try {
    const imgRes = await fetch(imageUrl);
    if (!imgRes.ok) return '';
    const buf = await imgRes.arrayBuffer();
    const contentType = imgRes.headers.get('content-type') || 'image/jpeg';
    const ext = contentType.includes('png') ? 'png' : contentType.includes('webp') ? 'webp' : 'jpg';

    const uploadServer = await vkCall('photos.getWallUploadServer', { group_id: VK_GROUP_ID });
    const form = new FormData();
    form.append('photo', new Blob([buf], { type: contentType }), `cover.${ext}`);
    const upRes = await fetch(uploadServer.upload_url, { method: 'POST', body: form });
    const upJson = await upRes.json();
    if (!upJson.photo || upJson.photo === '[]') return '';

    const saved = await vkCall('photos.saveWallPhoto', {
      group_id: VK_GROUP_ID,
      photo: upJson.photo,
      server: String(upJson.server),
      hash: upJson.hash
    });
    const p = Array.isArray(saved) ? saved[0] : null;
    return p ? `photo${p.owner_id}_${p.id}` : '';
  } catch (err) {
    console.warn(`⚠️ Не удалось загрузить обложку в ВК (${err.message}), публикую текстом...`);
    return '';
  }
}

async function vkWallPostSafe(message, preferredAttachment) {
  const params = {
    owner_id: `-${VK_GROUP_ID}`,
    from_group: '1',
    message
  };
  if (preferredAttachment) params.attachments = preferredAttachment;
  try {
    return await vkCall('wall.post', params);
  } catch (err) {
    if (preferredAttachment && /link_photo_sizing_rule|100/i.test(err.message)) {
      console.warn(`⚠️ VK отклонил вложение (${err.message}), повторяю публикацию без attachments...`);
      delete params.attachments;
      return await vkCall('wall.post', params);
    }
    throw err;
  }
}

async function publishPostToVk(post) {
  const adapted = await adaptTextWithGemini(post, 'vk');
  const message = buildVkText(post, adapted);
  const coverUrl = resolveCoverUrl(post.cover);
  const photoAttachment = coverUrl ? await uploadVkWallPhoto(coverUrl) : '';
  const res = await vkWallPostSafe(message, photoAttachment);
  console.log(`✅ ВКонтакте: отправлено "${post.slug}", post_id=${res.post_id}`);
}

async function runCheck() {
  let hasErrors = false;

  console.log('=== Проверка подключений ===');

  if (!TG_BOT_TOKEN || !TG_CHANNEL_ID) {
    console.error('❌ Telegram: не заданы секреты TG_BOT_TOKEN и/или TG_CHANNEL_ID');
    hasErrors = true;
  } else {
    try {
      const me = await tgCall('getMe', {});
      console.log(`✅ Telegram Bot: @${me.username} (id: ${me.id})`);

      const chat = await tgCall('getChat', { chat_id: TG_CHANNEL_ID });
      console.log(`✅ Telegram Chat: "${chat.title || chat.username}" (id: ${chat.id}, type: ${chat.type})`);

      const member = await tgCall('getChatMember', { chat_id: TG_CHANNEL_ID, user_id: me.id });
      console.log(`ℹ️ Статус бота в канале: ${member.status}, can_post_messages=${member.can_post_messages ?? 'n/a'}`);
      if (member.status !== 'administrator' && member.status !== 'creator') {
        throw new Error('Бот не является администратором канала! Добавьте его в администраторы с правом публикации.');
      }
      if (chat.type === 'channel' && member.can_post_messages === false) {
        throw new Error('У бота нет права «Публикация сообщений» в канале.');
      }

      if (SEND_TEST) {
        const msg = await tgCall('sendMessage', {
          chat_id: TG_CHANNEL_ID,
          text: '✅ Тестовое сообщение: автопубликация с сайта <b>smirnovbim.ru</b> успешно подключена.',
          parse_mode: 'HTML'
        });
        console.log(`✅ Telegram: тестовое сообщение отправлено! message_id=${msg.message_id}`);
      } else {
        console.log('ℹ️ Тестовое сообщение не отправлялось (SEND_TEST_MESSAGE != true).');
      }
    } catch (err) {
      console.error(`❌ Telegram ошибка: ${err.message}`);
      hasErrors = true;
    }
  }

  if (hasVkConfig) {
    try {
      const groups = await vkCall('groups.getById', { group_id: VK_GROUP_ID });
      const g = groups.groups ? groups.groups[0] : groups[0];
      console.log(`✅ ВКонтакте группа: "${g?.name}" (id: ${VK_GROUP_ID})`);
    } catch (err) {
      console.error(`❌ ВКонтакте ошибка: ${err.message}`);
      hasErrors = true;
    }
  } else {
    console.log('⏭ ВКонтакте: секреты VK ещё не настроены (пропущено).');
  }

  if (YOUTUBE_CHANNEL_ID) {
    try {
      const rssUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(YOUTUBE_CHANNEL_ID)}`;
      const res = await fetch(rssUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const xml = await res.text();
      const count = (xml.match(/<entry>/g) || []).length;
      console.log(`✅ YouTube RSS доступен (видео в ленте: ${count})`);
    } catch (err) {
      console.error(`❌ YouTube RSS ошибка: ${err.message}`);
      hasErrors = true;
    }
  } else {
    console.log('⏭ YouTube: YOUTUBE_CHANNEL_ID ещё не настроен (пропущено).');
  }

  if (GEMINI_API_KEY) {
    console.log('✅ GEMINI_API_KEY задан (ИИ-адаптация анонсов включена).');
  } else {
    console.log('ℹ️ GEMINI_API_KEY не задан (будет использоваться стандартный excerpt статьи).');
  }

  if (hasErrors) process.exit(1);
}

async function checkYoutubeFeed(state) {
  if (!YOUTUBE_CHANNEL_ID) return false;
  const rssUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(YOUTUBE_CHANNEL_ID)}`;
  const res = await fetch(rssUrl);
  if (!res.ok) {
    console.warn(`⚠️ YouTube RSS HTTP ${res.status}`);
    return false;
  }
  const xml = await res.text();
  const entries = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(m => {
    const block = m[1];
    const id = (block.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || [])[1] || '';
    const title = (block.match(/<title>([^<]+)<\/title>/) || [])[1] || '';
    return { id, title, url: `https://www.youtube.com/watch?v=${id}` };
  }).filter(e => e.id);

  let changed = false;
  if (!state.youtubeInitialized) {
    for (const e of entries) {
      state.youtube[e.id] = { seeded: true };
    }
    state.youtubeInitialized = true;
    console.log(`ℹ️ YouTube: проиндексировано ${entries.length} существующих видео (без спама в канал).`);
    return true;
  }

  for (const e of entries.reverse()) {
    if (state.youtube[e.id]) continue;
    state.youtube[e.id] = {};
    if (TG_BOT_TOKEN && TG_CHANNEL_ID) {
      const text = `🎬 <b>Новое видео на YouTube</b>\n\n<b>${escapeHtml(e.title)}</b>\n\n🔗 ${e.url}`;
      await tgCall('sendMessage', { chat_id: TG_CHANNEL_ID, text, parse_mode: 'HTML' });
      state.youtube[e.id].tg = true;
      console.log(`✅ Telegram: анонс YouTube "${e.title}"`);
    }
    if (hasVkConfig) {
      await vkWallPostSafe(`Новое видео на YouTube: ${e.title}\n\n${e.url}`, e.url);
      state.youtube[e.id].vk = true;
      console.log(`✅ ВКонтакте: анонс YouTube "${e.title}"`);
    }
    changed = true;
  }
  return changed;
}

async function runPublish() {
  const state = loadState();
  const posts = readAllPosts().filter(p => !p.draft);
  let changed = false;

  for (const post of posts) {
    const entry = state.posts[post.slug] || {};
    let postChanged = false;

    if (TG_BOT_TOKEN && TG_CHANNEL_ID && !entry.tg) {
      await publishPostToTelegram(post);
      entry.tg = true;
      entry.publishedAt = new Date().toISOString();
      postChanged = true;
    }

    if (hasVkConfig && !entry.vk) {
      await publishPostToVk(post);
      entry.vk = true;
      entry.publishedAt = new Date().toISOString();
      postChanged = true;
    }

    if (postChanged) {
      state.posts[post.slug] = entry;
      changed = true;
    }
  }

  const ytChanged = await checkYoutubeFeed(state);
  if (changed || ytChanged) {
    saveState(state);
    console.log('✅ Состояние публикаций сохранено в content/data/autopost-state.json');
  } else {
    console.log('ℹ️ Новых материалов для публикации нет.');
  }
}

async function runPublishSlug() {
  if (!TARGET_SLUG) {
    throw new Error('Для режима publish_slug нужно указать TARGET_SLUG (например: obryv-nulya-fizika-i-zashchita-rkn).');
  }
  const posts = readAllPosts();
  const post = posts.find(p => p.slug === TARGET_SLUG);
  if (!post) {
    throw new Error(`Статья со slug "${TARGET_SLUG}" не найдена в content/posts/.`);
  }
  const wantTg = TARGET_PLATFORM === 'all' || TARGET_PLATFORM === 'tg';
  const wantVk = TARGET_PLATFORM === 'all' || TARGET_PLATFORM === 'vk';

  if (wantTg) {
    if (TG_BOT_TOKEN && TG_CHANNEL_ID) {
      await publishPostToTelegram(post);
    } else {
      console.log('⏭ Telegram не настроен.');
    }
  }
  if (wantVk) {
    if (hasVkConfig) {
      await publishPostToVk(post);
    } else {
      console.log('⏭ ВКонтакте не настроен.');
    }
  }
}

if (MODE === 'check') {
  await runCheck();
} else if (MODE === 'publish') {
  await runPublish();
} else if (MODE === 'publish_slug') {
  await runPublishSlug();
} else {
  throw new Error(`Неизвестный режим MODE="${MODE}". Ожидается: check | publish | publish_slug`);
}
