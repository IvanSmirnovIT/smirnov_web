// Простая русская админ-панель поверх GitHub API (без сервера и БД)
const STORE_KEY = 'smirnovbim_admin_auth_v1';
const BRANCH = 'main';
const POST_CATS = ['Новости', 'Статья', 'Разбор ошибок', 'BIM-практика', 'Нормативная база', 'Видео'];

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'
};

let auth = null; // { repo, token }
let activeTab = 'posts';
let editingPost = null; // null = список, иначе объект { file, sha, data, isNew }
const dataCache = {}; // path -> { sha, data }
const localImgPreview = {}; // 'assets/uploads/...' -> dataUrl (чтобы фото было видно сразу до сборки Pages)

// ==================== БАЗОВЫЕ УТИЛИТЫ ====================
function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function fromBase64Utf8(b64) {
  const bin = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function slugify(str) {
  const lat = String(str || '').trim().toLowerCase().split('').map(c => (c in TRANSLIT ? TRANSLIT[c] : c)).join('');
  return lat.replace(/[^a-z0-9\-_]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 70).replace(/-+$/, '');
}

function setStatus(text, type) {
  const el = document.getElementById('admStatus');
  if (!el) return;
  el.style.display = text ? '' : 'none';
  el.textContent = text;
  el.className = 'adm-status' + (type ? ' ' + type : '');
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2800);
}

function imgDisplaySrc(relPath) {
  const s = String(relPath || '').trim().replace(/^\/+/, '');
  if (!s) return '';
  if (/^https?:\/\//i.test(s) || /^data:/i.test(s)) return s;
  if (localImgPreview[s]) return localImgPreview[s];
  if (auth) return `https://raw.githubusercontent.com/${auth.repo}/${BRANCH}/${s}`;
  return s;
}

// ==================== GITHUB API ====================
async function ghRequest(apiPath, opts = {}) {
  const res = await fetch('https://api.github.com' + apiPath, {
    ...opts,
    headers: {
      'Accept': 'application/vnd.github+json',
      'Authorization': 'Bearer ' + auth.token,
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {})
    }
  });
  if (!res.ok) {
    let msg = `Ошибка GitHub (${res.status})`;
    try {
      const err = await res.json();
      if (err && err.message) msg += ': ' + err.message;
    } catch (e) {}
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  return res.json();
}

async function ghGetJson(filePath) {
  const info = await ghRequest(`/repos/${auth.repo}/contents/${filePath}?ref=${BRANCH}&_=${Date.now()}`);
  const data = JSON.parse(fromBase64Utf8(info.content));
  dataCache[filePath] = { sha: info.sha, data };
  return dataCache[filePath];
}

async function ghSaveJson(filePath, data, message, explicitSha) {
  setStatus('Сохраняю на GitHub...', 'busy');
  const sha = explicitSha !== undefined ? explicitSha : (dataCache[filePath] ? dataCache[filePath].sha : undefined);
  const body = {
    message,
    content: toBase64Utf8(JSON.stringify(data, null, 2) + '\n'),
    branch: BRANCH
  };
  if (sha) body.sha = sha;
  const res = await ghRequest(`/repos/${auth.repo}/contents/${filePath}`, {
    method: 'PUT',
    body: JSON.stringify(body)
  });
  dataCache[filePath] = { sha: res.content.sha, data };
  setStatus('Сохранено · сайт обновится через ~1 мин', 'ok');
  showToast('Сохранено на GitHub! Сайт обновится через ~1 минуту');
  return res;
}

async function ghDeleteFile(filePath, sha, message) {
  setStatus('Удаляю...', 'busy');
  await ghRequest(`/repos/${auth.repo}/contents/${filePath}`, {
    method: 'DELETE',
    body: JSON.stringify({ message, sha, branch: BRANCH })
  });
  delete dataCache[filePath];
  setStatus('Удалено · сайт обновится через ~1 мин', 'ok');
  showToast('Удалено');
}

async function ghListDir(dirPath) {
  try {
    const items = await ghRequest(`/repos/${auth.repo}/contents/${dirPath}?ref=${BRANCH}&_=${Date.now()}`);
    return Array.isArray(items) ? items : [];
  } catch (e) {
    return [];
  }
}

async function ghUploadImage(file, targetPath) {
  if (!file) return '';
  setStatus('Загружаю фото...', 'busy');
  const buf = await file.arrayBuffer();
  const b64 = arrayBufferToBase64(buf);

  let cleanPath = targetPath;
  let existingSha;
  if (!cleanPath) {
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    const base = slugify(file.name.replace(/\.[^.]+$/, '')) || 'image';
    cleanPath = `assets/uploads/${Date.now()}-${base}.${ext}`;
  } else {
    try {
      const ex = await ghRequest(`/repos/${auth.repo}/contents/${cleanPath}?ref=${BRANCH}&_=${Date.now()}`);
      existingSha = ex.sha;
    } catch (e) {}
  }

  const body = {
    message: `Загрузка фото: ${cleanPath}`,
    content: b64,
    branch: BRANCH
  };
  if (existingSha) body.sha = existingSha;
  await ghRequest(`/repos/${auth.repo}/contents/${cleanPath}`, {
    method: 'PUT',
    body: JSON.stringify(body)
  });

  // Сохраняем превью в память, чтобы фото сразу отобразилось в редакторе
  localImgPreview[cleanPath] = await new Promise(resolve => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(file);
  });

  setStatus('Фото загружено ✓', 'ok');
  showToast('Фото загружено');
  return cleanPath;
}

// ==================== ВХОД / ВЫХОД ====================
async function loginAdmin() {
  const repo = document.getElementById('repoInput').value.trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/, '').replace(/\/+$/, '');
  const token = document.getElementById('tokenInput').value.trim();
  const errEl = document.getElementById('loginError');
  errEl.style.display = 'none';

  if (!repo || !token) {
    errEl.textContent = 'Укажите репозиторий и ключ доступа.';
    errEl.style.display = 'block';
    return;
  }

  auth = { repo, token };
  const btn = document.getElementById('loginBtn');
  btn.disabled = true;
  btn.textContent = 'Проверяю доступ...';

  try {
    const info = await ghRequest(`/repos/${repo}`);
    if (info.permissions && info.permissions.push === false) {
      throw new Error('У этого ключа нет прав на запись в репозиторий (нужна галочка repo).');
    }
    localStorage.setItem(STORE_KEY, JSON.stringify(auth));
    openWorkspace();
  } catch (e) {
    auth = null;
    errEl.textContent = e.message;
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Войти в редактор';
  }
}

function logoutAdmin() {
  localStorage.removeItem(STORE_KEY);
  auth = null;
  document.getElementById('loginView').style.display = '';
  document.getElementById('appView').style.display = 'none';
  document.getElementById('admLogoutBtn').style.display = 'none';
  setStatus('');
}

function openWorkspace() {
  document.getElementById('loginView').style.display = 'none';
  document.getElementById('appView').style.display = '';
  document.getElementById('admLogoutBtn').style.display = '';
  document.getElementById('admRepoLabel').textContent = auth.repo + ' · ветка ' + BRANCH;
  setStatus('Подключено', 'ok');
  switchTab(activeTab);
}

function switchTab(tab) {
  activeTab = tab;
  editingPost = null;
  document.querySelectorAll('.adm-nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  const host = document.getElementById('admMain');
  host.innerHTML = '<p class="adm-muted">Загрузка...</p>';
  if (tab === 'posts') renderPostsTab();
  else if (tab === 'media') renderMediaTab();
  else if (tab === 'portfolio') renderPortfolioTab();
  else if (tab === 'services') renderServicesTab();
  else if (tab === 'faq') renderFaqTab();
  else if (tab === 'videos') renderVideosTab();
  else if (tab === 'contacts') renderContactsTab();
}

// ==================== 1. БЛОГ: СПИСОК И ВИЗУАЛЬНЫЙ РЕДАКТОР ====================
async function renderPostsTab() {
  const host = document.getElementById('admMain');
  const files = (await ghListDir('content/posts')).filter(f => f.name.endsWith('.json'));
  const posts = [];
  for (const f of files) {
    try {
      const obj = await ghGetJson(f.path);
      posts.push({ path: f.path, name: f.name, sha: obj.sha, data: obj.data });
    } catch (e) {}
  }
  posts.sort((a, b) => String(b.data.date || '').localeCompare(String(a.data.date || '')));

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Посты блога (${posts.length})</h2>
        <p class="adm-muted">Пишите статьи и новости с фотографиями — они появятся в разделе «Блог».</p>
      </div>
      <button class="btn" type="button" onclick="openNewPost()">+ Новый пост</button>
    </div>
    <div class="adm-list">
      ${posts.length ? posts.map((p, i) => `
        <div class="adm-item-row">
          ${p.data.cover ? `<img class="adm-item-thumb" src="${escapeHtml(imgDisplaySrc(p.data.cover))}" alt="">` : ''}
          <div class="adm-item-info">
            <div class="adm-item-title">${escapeHtml(p.data.title || p.name)}</div>
            <div class="adm-item-meta">
              <span>${escapeHtml(p.data.date || 'без даты')}</span>
              ${p.data.category ? `<span class="adm-badge">${escapeHtml(p.data.category)}</span>` : ''}
              ${p.data.draft ? `<span class="adm-badge draft">Черновик</span>` : ''}
            </div>
          </div>
          <div class="adm-item-actions">
            <button class="btn outline sm" type="button" onclick="openPostByPath('${escapeHtml(p.path)}')">Редактировать</button>
            <button class="adm-danger-btn" type="button" onclick="deletePost('${escapeHtml(p.path)}', '${escapeHtml(p.sha)}', '${escapeHtml(p.data.title || p.name)}')">Удалить</button>
          </div>
        </div>
      `).join('') : '<div class="adm-subcard"><p class="adm-muted">Пока нет постов. Нажмите «+ Новый пост».</p></div>'}
    </div>
  `;
}

function openNewPost() {
  const today = new Date().toISOString().slice(0, 10);
  editingPost = {
    isNew: true,
    path: '',
    sha: undefined,
    data: {
      title: '',
      slug: '',
      date: today,
      category: 'Новости',
      cover: '',
      excerpt: '',
      tags: [],
      draft: false,
      body: '<p>Начните писать текст статьи здесь...</p>'
    }
  };
  renderPostEditor();
}

async function openPostByPath(filePath) {
  const entry = dataCache[filePath] || await ghGetJson(filePath);
  editingPost = {
    isNew: false,
    path: filePath,
    sha: entry.sha,
    data: JSON.parse(JSON.stringify(entry.data))
  };
  renderPostEditor();
}

async function deletePost(filePath, sha, title) {
  if (!confirm(`Удалить пост «${title}»?`)) return;
  try {
    await ghDeleteFile(filePath, sha, `Удалён пост: ${title}`);
    renderPostsTab();
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

function renderPostEditor() {
  const host = document.getElementById('admMain');
  const d = editingPost.data;
  const catOptions = POST_CATS.map(c => `<option value="${escapeHtml(c)}" ${d.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('');

  host.innerHTML = `
    <div class="adm-head-row">
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
        <button class="btn outline sm" type="button" onclick="switchTab('posts')">← Назад к списку</button>
        <h2>${editingPost.isNew ? 'Новый пост' : 'Редактирование поста'}</h2>
      </div>
      <button class="btn" type="button" id="savePostBtn" onclick="saveCurrentPost()">Сохранить и опубликовать</button>
    </div>

    <div class="adm-editor-split">
      <div>
        <div class="adm-subcard">
          <div class="adm-field">
            <label class="adm-label">Заголовок</label>
            <input class="adm-input" id="pTitle" type="text" value="${escapeHtml(d.title)}" placeholder="Например: Как выбрать УЗО для квартиры">
          </div>

          <div class="adm-grid-2">
            <div class="adm-field">
              <label class="adm-label">Дата публикации</label>
              <input class="adm-input" id="pDate" type="date" value="${escapeHtml(d.date || '')}">
            </div>
            <div class="adm-field">
              <label class="adm-label">Рубрика</label>
              <select class="adm-select" id="pCategory">${catOptions}</select>
            </div>
          </div>

          <div class="adm-field">
            <label class="adm-label">Обложка поста (можно перетащить фото прямо сюда)</label>
            <div class="adm-img-box" id="coverDrop">
              <img class="adm-img-preview" id="pCoverImg" src="${escapeHtml(imgDisplaySrc(d.cover))}" style="${d.cover ? '' : 'display:none;'}">
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                <label class="btn outline sm" style="cursor:pointer;">
                  Выбрать фото
                  <input type="file" accept="image/*" style="display:none;" onchange="handleCoverUpload(this.files[0])">
                </label>
                <button class="adm-danger-btn" id="pCoverClear" type="button" style="${d.cover ? '' : 'display:none;'}" onclick="clearPostCover()">Убрать</button>
              </div>
              <input type="hidden" id="pCover" value="${escapeHtml(d.cover || '')}">
            </div>
          </div>

          <div class="adm-field">
            <label class="adm-label">Краткое описание (для карточки в списке постов)</label>
            <textarea class="adm-textarea" id="pExcerpt" style="min-height:66px;">${escapeHtml(d.excerpt || '')}</textarea>
          </div>

          <div class="adm-field">
            <label class="adm-label">Текст статьи</label>
            <div class="adm-wysiwyg">
              <div class="adm-toolbar">
                <button class="adm-tool-btn" type="button" onclick="cmdExec('bold')"><strong>Ж</strong></button>
                <button class="adm-tool-btn" type="button" onclick="cmdExec('italic')"><em>К</em></button>
                <button class="adm-tool-btn" type="button" onclick="cmdBlock('H2')">Заголовок</button>
                <button class="adm-tool-btn" type="button" onclick="cmdBlock('H3')">Подзаголовок</button>
                <button class="adm-tool-btn" type="button" onclick="cmdBlock('P')">Обычный</button>
                <button class="adm-tool-btn" type="button" onclick="cmdExec('insertUnorderedList')">• Список</button>
                <button class="adm-tool-btn" type="button" onclick="cmdExec('insertOrderedList')">1. Список</button>
                <button class="adm-tool-btn" type="button" onclick="cmdBlock('BLOCKQUOTE')">Цитата</button>
                <button class="adm-tool-btn" type="button" onclick="insertLinkPrompt()">🔗 Ссылка</button>
                <label class="adm-tool-btn accent" style="cursor:pointer;">
                  📷 Вставить фото
                  <input type="file" accept="image/*" style="display:none;" onchange="insertEditorPhoto(this.files[0]);this.value='';">
                </label>
              </div>
              <div class="adm-wysiwyg-body" id="pBodyEditor" contenteditable="true" data-placeholder="Напишите текст статьи или перетащите сюда картинку...">${d.body || ''}</div>
            </div>
          </div>

          <div class="adm-grid-2">
            <div class="adm-field" style="margin-bottom:0;">
              <label class="adm-label">Теги (через запятую)</label>
              <input class="adm-input" id="pTags" type="text" value="${escapeHtml((d.tags || []).join(', '))}" placeholder="0,4 кВ, УЗО, Revit">
            </div>
            <div class="adm-field" style="display:flex;align-items:flex-end;margin-bottom:0;padding-bottom:8px;">
              <label class="adm-check">
                <input type="checkbox" id="pDraft" ${d.draft ? 'checked' : ''}>
                <span>Черновик (скрыть на сайте)</span>
              </label>
            </div>
          </div>
        </div>
      </div>

      <!-- Живой предпросмотр -->
      <aside class="adm-preview-box">
        <div class="adm-preview-kicker">Предпросмотр на сайте</div>
        <div id="pLivePreview"></div>
      </aside>
    </div>
  `;

  // Живое обновление предпросмотра
  ['pTitle', 'pDate', 'pCategory', 'pExcerpt', 'pTags', 'pDraft'].forEach(id => {
    document.getElementById(id).addEventListener('input', updatePostPreview);
  });
  const ed = document.getElementById('pBodyEditor');
  ed.addEventListener('input', updatePostPreview);

  // Drag & Drop обложки
  const drop = document.getElementById('coverDrop');
  drop.addEventListener('dragover', e => { e.preventDefault(); drop.classList.add('drag'); });
  drop.addEventListener('dragleave', () => drop.classList.remove('drag'));
  drop.addEventListener('drop', e => {
    e.preventDefault();
    drop.classList.remove('drag');
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && f.type.startsWith('image/')) handleCoverUpload(f);
  });

  // Drag & Drop фото прямо в текст поста
  ed.addEventListener('drop', e => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && f.type.startsWith('image/')) {
      e.preventDefault();
      insertEditorPhoto(f);
    }
  });

  // Подставляем рабочие ссылки на картинки в редакторе
  ed.querySelectorAll('img').forEach(img => {
    const raw = img.getAttribute('src') || '';
    if (raw && !/^https?:|^data:/i.test(raw)) {
      img.setAttribute('data-rel-src', raw);
      img.src = imgDisplaySrc(raw);
    }
  });

  updatePostPreview();
}

function cmdExec(cmd) {
  document.getElementById('pBodyEditor').focus();
  document.execCommand(cmd, false, null);
  updatePostPreview();
}

function cmdBlock(tag) {
  document.getElementById('pBodyEditor').focus();
  document.execCommand('formatBlock', false, tag);
  updatePostPreview();
}

function insertLinkPrompt() {
  const url = prompt('Введите адрес ссылки (https://...):');
  if (!url) return;
  document.getElementById('pBodyEditor').focus();
  document.execCommand('createLink', false, url);
  updatePostPreview();
}

async function handleCoverUpload(file) {
  if (!file) return;
  try {
    const rel = await ghUploadImage(file);
    document.getElementById('pCover').value = rel;
    const img = document.getElementById('pCoverImg');
    img.src = imgDisplaySrc(rel);
    img.style.display = '';
    document.getElementById('pCoverClear').style.display = '';
    updatePostPreview();
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

function clearPostCover() {
  document.getElementById('pCover').value = '';
  document.getElementById('pCoverImg').style.display = 'none';
  document.getElementById('pCoverClear').style.display = 'none';
  updatePostPreview();
}

async function insertEditorPhoto(file) {
  if (!file) return;
  try {
    const rel = await ghUploadImage(file);
    const ed = document.getElementById('pBodyEditor');
    ed.focus();
    const img = document.createElement('img');
    img.src = imgDisplaySrc(rel);
    img.setAttribute('data-rel-src', rel);
    img.alt = '';
    const sel = window.getSelection();
    if (sel && sel.rangeCount && ed.contains(sel.anchorNode)) {
      const range = sel.getRangeAt(0);
      range.deleteContents();
      range.insertNode(img);
      range.collapse(false);
    } else {
      ed.appendChild(img);
    }
    updatePostPreview();
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

function extractCleanEditorHtml() {
  const clone = document.getElementById('pBodyEditor').cloneNode(true);
  clone.querySelectorAll('img').forEach(img => {
    const rel = img.getAttribute('data-rel-src');
    if (rel) {
      img.setAttribute('src', rel);
      img.removeAttribute('data-rel-src');
    } else {
      const src = img.getAttribute('src') || '';
      const m = src.match(/assets\/uploads\/.+$/);
      if (m) img.setAttribute('src', m[0]);
    }
  });
  return clone.innerHTML.trim();
}

function updatePostPreview() {
  const title = document.getElementById('pTitle').value || 'Без заголовка';
  const date = document.getElementById('pDate').value;
  const cat = document.getElementById('pCategory').value;
  const cover = document.getElementById('pCover').value;
  const excerpt = document.getElementById('pExcerpt').value;
  const bodyHtml = document.getElementById('pBodyEditor').innerHTML;
  const tags = document.getElementById('pTags').value.split(',').map(s => s.trim()).filter(Boolean);

  document.getElementById('pLivePreview').innerHTML = `
    <div class="post-meta">
      ${cat ? `<span class="post-cat">${escapeHtml(cat)}</span>` : ''}
      <span>${formatDate(date)}</span>
    </div>
    <h1 class="post-title" style="font-size:28px;">${escapeHtml(title)}</h1>
    ${excerpt ? `<p class="post-lead" style="font-size:15px;">${escapeHtml(excerpt)}</p>` : ''}
    ${cover ? `<div class="post-hero-img"><img src="${escapeHtml(imgDisplaySrc(cover))}" alt=""></div>` : ''}
    <div class="post-body" style="font-size:15px;">${bodyHtml}</div>
    ${tags.length ? `<div class="post-tags">${tags.map(t => `<span class="inline-tag">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
  `;
}

async function saveCurrentPost() {
  const title = document.getElementById('pTitle').value.trim();
  if (!title) { alert('Введите заголовок поста.'); return; }

  const date = document.getElementById('pDate').value || new Date().toISOString().slice(0, 10);
  const slug = editingPost.data.slug || slugify(title) || ('post-' + Date.now());
  const payload = {
    title,
    slug,
    date,
    category: document.getElementById('pCategory').value,
    cover: document.getElementById('pCover').value.trim(),
    excerpt: document.getElementById('pExcerpt').value.trim(),
    tags: document.getElementById('pTags').value.split(',').map(s => s.trim()).filter(Boolean),
    draft: document.getElementById('pDraft').checked,
    body: extractCleanEditorHtml()
  };

  let targetPath = editingPost.path;
  if (editingPost.isNew || !targetPath) {
    targetPath = `content/posts/${date}-${slug}.json`;
  }

  const btn = document.getElementById('savePostBtn');
  btn.disabled = true;
  try {
    const res = await ghSaveJson(targetPath, payload, `Пост: ${title}`, editingPost.sha);
    editingPost.isNew = false;
    editingPost.path = targetPath;
    editingPost.sha = res.content.sha;
    editingPost.data = payload;
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  } finally {
    btn.disabled = false;
  }
}

// ==================== 2. ФОТО И АВТОР ====================
async function renderMediaTab() {
  const host = document.getElementById('admMain');
  const uploads = (await ghListDir('assets/uploads')).filter(f => /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name));

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Фотографии и портрет автора</h2>
        <p class="adm-muted">Замените главное фото на первой странице или загрузите картинки для статей.</p>
      </div>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head">
        <strong>Главное фото автора на главной странице</strong>
      </div>
      <div class="adm-img-box">
        <img class="adm-img-preview" id="authorImg" src="${escapeHtml(imgDisplaySrc('assets/author.jpg'))}" style="width:96px;height:120px;">
        <div>
          <p class="adm-muted" style="margin-bottom:10px;">Файл <code>assets/author.jpg</code> отображается в шапке главной страницы.</p>
          <label class="btn sm" style="cursor:pointer;">
            Заменить фото автора
            <input type="file" accept="image/jpeg,image/png,image/webp" style="display:none;" onchange="replaceAuthorPhoto(this.files[0])">
          </label>
        </div>
      </div>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head">
        <strong>Загруженные картинки (${uploads.length})</strong>
        <label class="btn outline sm" style="cursor:pointer;">
          + Загрузить фото
          <input type="file" accept="image/*" multiple style="display:none;" onchange="uploadToGallery(this.files)">
        </label>
      </div>
      <div class="adm-media-grid">
        ${uploads.length ? uploads.map(f => `
          <div class="adm-media-card">
            <img src="${escapeHtml(imgDisplaySrc(f.path))}" alt="">
            <div class="adm-media-card-body">
              <div class="adm-media-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
              <div style="display:flex;gap:6px;">
                <button class="btn outline sm" type="button" style="flex:1;" onclick="copyMediaPath('${escapeHtml(f.path)}')">Путь</button>
                <button class="adm-danger-btn" type="button" onclick="deleteMedia('${escapeHtml(f.path)}', '${escapeHtml(f.sha)}')">✕</button>
              </div>
            </div>
          </div>
        `).join('') : '<p class="adm-muted">Загруженных фото пока нет.</p>'}
      </div>
    </div>
  `;
}

async function replaceAuthorPhoto(file) {
  if (!file) return;
  try {
    await ghUploadImage(file, 'assets/author.jpg');
    document.getElementById('authorImg').src = imgDisplaySrc('assets/author.jpg');
    showToast('Фото автора обновлено! Сайт обновится через ~1 минуту');
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

async function uploadToGallery(files) {
  if (!files || !files.length) return;
  try {
    for (const f of files) await ghUploadImage(f);
    renderMediaTab();
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

function copyMediaPath(p) {
  navigator.clipboard.writeText(p).then(() => showToast('Путь скопирован: ' + p));
}

async function deleteMedia(path, sha) {
  if (!confirm('Удалить это фото? Если оно используется в посте, картинка пропадёт.')) return;
  try {
    await ghDeleteFile(path, sha, `Удалено фото: ${path}`);
    renderMediaTab();
  } catch (e) {
    alert(e.message);
  }
}

// ==================== 3. ПОРТФОЛИО ====================
async function renderPortfolioTab(useCache) {
  const host = document.getElementById('admMain');
  const { data } = useCache && dataCache['content/data/portfolio.json']
    ? dataCache['content/data/portfolio.json']
    : await ghGetJson('content/data/portfolio.json');
  const items = data.items || [];

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Портфолио — проекты (${items.length})</h2>
        <p class="adm-muted">Редактируйте описания проектов и загружайте реальные фото/рендеры вместо эскизов.</p>
      </div>
      <div style="display:flex;gap:10px;">
        <button class="btn outline" type="button" onclick="addPortfolioItem()">+ Добавить проект</button>
        <button class="btn" type="button" onclick="savePortfolio()">Сохранить всё</button>
      </div>
    </div>
    <div id="pfList">
      ${items.map((c, idx) => `
        <div class="adm-subcard" data-pf-idx="${idx}">
          <div class="adm-subcard-head">
            <strong>Проект #${idx + 1}: ${escapeHtml(c.title || 'Новый проект')}</strong>
            <button class="adm-danger-btn" type="button" onclick="removePortfolioItem(${idx})">Удалить</button>
          </div>
          <div class="adm-grid-2">
            <div class="adm-field"><label class="adm-label">Название объекта</label><input class="adm-input pf-title" value="${escapeHtml(c.title || '')}"></div>
            <div class="adm-field"><label class="adm-label">Метка сверху (например КЕЙС 01 · REVIT BIM)</label><input class="adm-input pf-code" value="${escapeHtml(c.code || '')}"></div>
            <div class="adm-field"><label class="adm-label">Площадь / ввод</label><input class="adm-input pf-area" value="${escapeHtml(c.area || '')}"></div>
            <div class="adm-field"><label class="adm-label">Ключевой показатель на карточке</label><input class="adm-input pf-metric" value="${escapeHtml(c.highlightMetric || '')}"></div>
          </div>
          <div class="adm-field">
            <label class="adm-label">Фото или рендер проекта (если пусто — рисуется чертёж-эскиз)</label>
            <div class="adm-img-box">
              <img class="adm-img-preview pf-img-el" src="${escapeHtml(imgDisplaySrc(c.image))}" style="${c.image ? '' : 'display:none;'}">
              <label class="btn outline sm" style="cursor:pointer;">
                Загрузить фото
                <input type="file" accept="image/*" style="display:none;" onchange="uploadPortfolioPhoto(${idx}, this.files[0])">
              </label>
              <button class="adm-danger-btn pf-clear-btn" type="button" style="${c.image ? '' : 'display:none;'}" onclick="clearPortfolioPhoto(${idx})">Убрать фото</button>
              <input type="hidden" class="pf-image" value="${escapeHtml(c.image || '')}">
            </div>
          </div>
          <div class="adm-field"><label class="adm-label">Описание</label><textarea class="adm-textarea pf-desc">${escapeHtml(c.desc || '')}</textarea></div>
          <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Теги (через запятую)</label><input class="adm-input pf-tags" value="${escapeHtml((c.tags || []).join(', '))}"></div>
        </div>
      `).join('')}
    </div>
  `;
}

function collectPortfolioFromDom() {
  const items = dataCache['content/data/portfolio.json'].data.items;
  document.querySelectorAll('[data-pf-idx]').forEach(card => {
    const i = parseInt(card.dataset.pfIdx, 10);
    items[i].title = card.querySelector('.pf-title').value.trim();
    items[i].code = card.querySelector('.pf-code').value.trim();
    items[i].area = card.querySelector('.pf-area').value.trim();
    items[i].highlightMetric = card.querySelector('.pf-metric').value.trim();
    items[i].image = card.querySelector('.pf-image').value.trim();
    items[i].desc = card.querySelector('.pf-desc').value.trim();
    items[i].tags = card.querySelector('.pf-tags').value.split(',').map(s => s.trim()).filter(Boolean);
  });
}

async function uploadPortfolioPhoto(idx, file) {
  if (!file) return;
  try {
    collectPortfolioFromDom();
    const rel = await ghUploadImage(file);
    dataCache['content/data/portfolio.json'].data.items[idx].image = rel;
    renderPortfolioTab(true);
  } catch (e) {
    alert(e.message);
  }
}

function clearPortfolioPhoto(idx) {
  collectPortfolioFromDom();
  dataCache['content/data/portfolio.json'].data.items[idx].image = '';
  renderPortfolioTab(true);
}

function addPortfolioItem() {
  collectPortfolioFromDom();
  const items = dataCache['content/data/portfolio.json'].data.items;
  items.push({
    id: 'case-' + String(items.length + 1).padStart(2, '0'),
    code: 'КЕЙС ' + String(items.length + 1).padStart(2, '0'),
    category: ['eom'],
    categoryLabel: 'ЭОМ',
    area: '',
    highlightMetric: '',
    title: 'Новый проект',
    desc: '',
    image: '',
    tags: [],
    solutions: [],
    sheets: [],
    orderObj: 'Квартира / апартаменты',
    orderSec: 'ЭОМ (Электроснабжение и щит)'
  });
  renderPortfolioTab(true);
}

function removePortfolioItem(idx) {
  if (!confirm('Удалить этот проект из портфолио?')) return;
  collectPortfolioFromDom();
  dataCache['content/data/portfolio.json'].data.items.splice(idx, 1);
  renderPortfolioTab(true);
}

async function savePortfolio() {
  try {
    collectPortfolioFromDom();
    await ghSaveJson('content/data/portfolio.json', dataCache['content/data/portfolio.json'].data, 'Обновление портфолио');
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

// ==================== 4. УСЛУГИ ====================
async function renderServicesTab() {
  const host = document.getElementById('admMain');
  const { data } = await ghGetJson('content/data/services.json');
  const items = data.items || [];

  host.innerHTML = `
    <div class="adm-head-row">
      <div><h2>Услуги (${items.length})</h2><p class="adm-muted">Раздел «Проектная практика».</p></div>
      <button class="btn" type="button" onclick="saveServices()">Сохранить всё</button>
    </div>
    ${items.map((s, i) => `
      <div class="adm-subcard" data-sv-idx="${i}">
        <div class="adm-subcard-head"><strong>${escapeHtml(s.code || 'Услуга #' + (i + 1))}</strong></div>
        <div class="adm-grid-2">
          <div class="adm-field"><label class="adm-label">Название</label><input class="adm-input sv-title" value="${escapeHtml(s.title || '')}"></div>
          <div class="adm-field"><label class="adm-label">Показатели (строка внизу)</label><input class="adm-input sv-metrics" value="${escapeHtml(s.typicalMetrics || '')}"></div>
        </div>
        <div class="adm-field"><label class="adm-label">Описание</label><textarea class="adm-textarea sv-desc">${escapeHtml(s.desc || '')}</textarea></div>
        <div class="adm-field"><label class="adm-label">Польза для заказчика</label><textarea class="adm-textarea sv-val" style="min-height:64px;">${escapeHtml(s.clientValue || '')}</textarea></div>
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Что получает заказчик (по 1 пункту на строке)</label><textarea class="adm-textarea sv-deliv">${escapeHtml((s.deliverables || []).join('\n'))}</textarea></div>
      </div>
    `).join('')}
  `;
}

async function saveServices() {
  const items = dataCache['content/data/services.json'].data.items;
  document.querySelectorAll('[data-sv-idx]').forEach(card => {
    const i = parseInt(card.dataset.svIdx, 10);
    items[i].title = card.querySelector('.sv-title').value.trim();
    items[i].typicalMetrics = card.querySelector('.sv-metrics').value.trim();
    items[i].desc = card.querySelector('.sv-desc').value.trim();
    items[i].clientValue = card.querySelector('.sv-val').value.trim();
    items[i].deliverables = card.querySelector('.sv-deliv').value.split('\n').map(s => s.trim()).filter(Boolean);
  });
  try {
    await ghSaveJson('content/data/services.json', dataCache['content/data/services.json'].data, 'Обновление услуг');
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

// ==================== 5. ЧАСТЫЕ ВОПРОСЫ (FAQ) ====================
async function renderFaqTab(useCache) {
  const host = document.getElementById('admMain');
  const { data } = useCache && dataCache['content/data/faq.json']
    ? dataCache['content/data/faq.json']
    : await ghGetJson('content/data/faq.json');
  const items = data.items || [];

  host.innerHTML = `
    <div class="adm-head-row">
      <div><h2>Частые вопросы (${items.length})</h2><p class="adm-muted">Вопросы и ответы на странице «Практика».</p></div>
      <div style="display:flex;gap:10px;">
        <button class="btn outline" type="button" onclick="addFaqItem()">+ Добавить вопрос</button>
        <button class="btn" type="button" onclick="saveFaq()">Сохранить всё</button>
      </div>
    </div>
    ${items.map((f, i) => `
      <div class="adm-subcard" data-fq-idx="${i}">
        <div class="adm-subcard-head">
          <strong>Вопрос #${i + 1}</strong>
          <button class="adm-danger-btn" type="button" onclick="removeFaqItem(${i})">Удалить</button>
        </div>
        <div class="adm-field"><label class="adm-label">Вопрос</label><input class="adm-input fq-q" value="${escapeHtml(f.q || '')}"></div>
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Ответ</label><textarea class="adm-textarea fq-a">${escapeHtml(f.a || '')}</textarea></div>
      </div>
    `).join('')}
  `;
}

function collectFaqFromDom() {
  const items = dataCache['content/data/faq.json'].data.items;
  document.querySelectorAll('[data-fq-idx]').forEach(card => {
    const i = parseInt(card.dataset.fqIdx, 10);
    items[i].q = card.querySelector('.fq-q').value.trim();
    items[i].a = card.querySelector('.fq-a').value.trim();
  });
}

function addFaqItem() {
  collectFaqFromDom();
  dataCache['content/data/faq.json'].data.items.push({ q: '', a: '' });
  renderFaqTab(true);
}

function removeFaqItem(idx) {
  collectFaqFromDom();
  dataCache['content/data/faq.json'].data.items.splice(idx, 1);
  renderFaqTab(true);
}

async function saveFaq() {
  collectFaqFromDom();
  try {
    await ghSaveJson('content/data/faq.json', dataCache['content/data/faq.json'].data, 'Обновление FAQ');
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

// ==================== 6. ВИДЕОЛЕКЦИИ ====================
async function renderVideosTab() {
  const host = document.getElementById('admMain');
  const { data } = await ghGetJson('content/data/videos.json');
  const items = data.items || [];

  host.innerHTML = `
    <div class="adm-head-row">
      <div><h2>Видеолекции (${items.length})</h2><p class="adm-muted">Просто вставьте ссылку на YouTube, VK или RuTube — выпуск сам станет «Опубликовано».</p></div>
      <button class="btn" type="button" onclick="saveVideos()">Сохранить всё</button>
    </div>
    ${items.map((v, i) => `
      <div class="adm-subcard" data-vd-idx="${i}">
        <div class="adm-subcard-head"><strong>${escapeHtml(v.code || '')} · ${escapeHtml(v.title || '')}</strong></div>
        <div class="adm-grid-2">
          <div class="adm-field"><label class="adm-label">Название</label><input class="adm-input vd-title" value="${escapeHtml(v.title || '')}"></div>
          <div class="adm-field"><label class="adm-label">Статус (если ссылки пустые)</label>
            <select class="adm-select vd-status">
              <option value="planned" ${v.status === 'planned' ? 'selected' : ''}>В плане</option>
              <option value="recording" ${v.status === 'recording' ? 'selected' : ''}>Идёт запись</option>
            </select>
          </div>
          <div class="adm-field"><label class="adm-label">Ссылка YouTube</label><input class="adm-input vd-yt" value="${escapeHtml(v.youtube || '')}" placeholder="https://youtube.com/..."></div>
          <div class="adm-field"><label class="adm-label">Ссылка VK Видео</label><input class="adm-input vd-vk" value="${escapeHtml(v.vk || '')}" placeholder="https://vk.com/..."></div>
        </div>
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Ссылка RuTube</label><input class="adm-input vd-rt" value="${escapeHtml(v.rutube || '')}" placeholder="https://rutube.ru/..."></div>
      </div>
    `).join('')}
  `;
}

async function saveVideos() {
  const items = dataCache['content/data/videos.json'].data.items;
  document.querySelectorAll('[data-vd-idx]').forEach(card => {
    const i = parseInt(card.dataset.vdIdx, 10);
    items[i].title = card.querySelector('.vd-title').value.trim();
    items[i].status = card.querySelector('.vd-status').value;
    items[i].youtube = card.querySelector('.vd-yt').value.trim();
    items[i].vk = card.querySelector('.vd-vk').value.trim();
    items[i].rutube = card.querySelector('.vd-rt').value.trim();
  });
  try {
    await ghSaveJson('content/data/videos.json', dataCache['content/data/videos.json'].data, 'Обновление видеолекций');
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

// ==================== 7. КОНТАКТЫ ====================
async function renderContactsTab() {
  const host = document.getElementById('admMain');
  const { data } = await ghGetJson('content/data/contacts.json');

  host.innerHTML = `
    <div class="adm-head-row">
      <div><h2>Контакты и площадки</h2><p class="adm-muted">Реквизиты для приёма ТЗ и ссылки на соцсети.</p></div>
      <button class="btn" type="button" onclick="saveContacts()">Сохранить контакты</button>
    </div>

    <div class="adm-subcard">
      <div class="adm-grid-2">
        <div class="adm-field"><label class="adm-label">Ник в Telegram (без @ — для кнопки отправки ТЗ)</label><input class="adm-input" id="cTg" value="${escapeHtml(data.telegramUsername || '')}" placeholder="ivansmirnov"></div>
        <div class="adm-field"><label class="adm-label">Электронная почта</label><input class="adm-input" id="cEmail" value="${escapeHtml(data.email || '')}" placeholder="kabinet.smirnov@gmail.com"></div>
      </div>
    </div>

    ${(data.platforms || []).map((p, i) => `
      <div class="adm-subcard" data-pl-idx="${i}">
        <div class="adm-subcard-head"><strong>${escapeHtml(p.title || p.id)}</strong></div>
        <div class="adm-grid-2">
          <div class="adm-field"><label class="adm-label">Название карточки</label><input class="adm-input pl-title" value="${escapeHtml(p.title || '')}"></div>
          <div class="adm-field"><label class="adm-label">Ссылка (URL)</label><input class="adm-input pl-url" value="${escapeHtml(p.url || '')}" placeholder="https://..."></div>
        </div>
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Описание</label><textarea class="adm-textarea pl-desc" style="min-height:62px;">${escapeHtml(p.desc || '')}</textarea></div>
      </div>
    `).join('')}
  `;
}

async function saveContacts() {
  const d = dataCache['content/data/contacts.json'].data;
  d.telegramUsername = document.getElementById('cTg').value.trim().replace(/^@/, '');
  d.email = document.getElementById('cEmail').value.trim();
  document.querySelectorAll('[data-pl-idx]').forEach(card => {
    const i = parseInt(card.dataset.plIdx, 10);
    d.platforms[i].title = card.querySelector('.pl-title').value.trim();
    d.platforms[i].url = card.querySelector('.pl-url').value.trim();
    d.platforms[i].desc = card.querySelector('.pl-desc').value.trim();
  });
  try {
    await ghSaveJson('content/data/contacts.json', d, 'Обновление контактов');
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

// ==================== СТАРТ ====================
(function initAdmin() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (saved && saved.repo && saved.token) {
      auth = saved;
      openWorkspace();
    }
  } catch (e) {}
})();
