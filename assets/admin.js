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
  editingPfIdx = null;
  document.querySelectorAll('.adm-nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  const host = document.getElementById('admMain');
  host.innerHTML = '<p class="adm-muted">Загрузка...</p>';
  try {
    if (tab === 'posts') renderPostsTab();
    else if (tab === 'texts') renderTextsTab();
    else if (tab === 'media') renderMediaTab();
    else if (tab === 'portfolio') renderPortfolioTab();
    else if (tab === 'services') renderServicesTab();
    else if (tab === 'faq') renderFaqTab();
    else if (tab === 'library') renderLibraryTab();
    else if (tab === 'videos') renderVideosTab();
    else if (tab === 'courses') renderCoursesTab();
    else if (tab === 'leads') renderLeadsTab();
    else if (tab === 'users') renderUsersTab();
    else if (tab === 'contacts') renderContactsTab();
    else host.innerHTML = '<p class="adm-muted">Раздел не найден. Обновите страницу (Ctrl+F5).</p>';
  } catch (e) {
    host.innerHTML = `<div class="adm-subcard"><p style="color:#ff7b72;">Ошибка открытия вкладки: ${escapeHtml(e && e.message ? e.message : String(e))}</p></div>`;
  }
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
            <button class="btn outline sm" type="button" data-path="${escapeHtml(p.path)}" onclick="openPostByPath(this.dataset.path)">Редактировать</button>
            <button class="adm-danger-btn" type="button" data-path="${escapeHtml(p.path)}" data-sha="${escapeHtml(p.sha)}" data-title="${escapeHtml(p.data.title || p.name)}" onclick="deletePost(this.dataset.path, this.dataset.sha, this.dataset.title)">Удалить</button>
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

// ==================== 1Б. ТЕКСТЫ ВСЕХ СТРАНИЦ ====================
const TEXT_SECTIONS = [
  {
    id: 'common',
    label: 'Шапка и подвал',
    fields: [
      { key: 'brandName', label: 'Имя / бренд в шапке' },
      { key: 'brandSub', label: 'Подпись под именем в шапке' },
      { key: 'footerSub', label: 'Подпись под именем в подвале' },
      { key: 'footerDesc', label: 'Описание в подвале сайта', multi: true },
      { key: 'footerNotice', label: 'Текст уведомления «Статус материалов» в подвале', multi: true },
      { key: 'footerCopy', label: 'Нижняя строка копирайта' }
    ]
  },
  {
    id: 'home',
    label: 'Главная',
    fields: [
      { key: 'eyebrow', label: 'Верхняя плашка (над заголовком)' },
      { key: 'role', label: 'Должность / специализация' },
      { key: 'h1', label: 'Главный заголовок (H1)', multi: true },
      { key: 'lead', label: 'Вводный текст под заголовком', multi: true },
      { key: 'btnPractice', label: 'Кнопка 1 (Портфолио)' },
      { key: 'btnLab', label: 'Кнопка 2 (Лаборатория)' },
      { key: 'btnBrief', label: 'Кнопка 3 (Быстрое ТЗ)' },
      { key: 'jumpPulse', label: 'Ссылка-переход под кнопками (Главная)' },
      { key: 'portraitName', label: 'Имя на фото автора' },
      { key: 'portraitSub', label: 'Подпись на фото автора' },
      { key: 'portraitFooterLeft', label: 'Левая подпись под фото' },
      { key: 'portraitFooterRight', label: 'Правая подпись под фото' }
    ]
  },
  {
    id: 'portfolio',
    label: 'Портфолио',
    fields: [
      { key: 'eyebrow', label: 'Надзаголовок' },
      { key: 'h1', label: 'Главный заголовок (H1)', multi: true },
      { key: 'lead', label: 'Вводный текст', multi: true },
      { key: 'btnBrief', label: 'Кнопка 1' },
      { key: 'btnPortfolio', label: 'Кнопка 2' },
      { key: 'servicesTitle', label: 'Заголовок блока «5 направлений»' },
      { key: 'portfolioTitle', label: 'Заголовок блока «Портфолио объектов»' },
      { key: 'faqTitle', label: 'Заголовок блока «Частые вопросы»' },
      { key: 'ctaTitle', label: 'Заголовок блока призыва внизу страницы', multi: true },
      { key: 'ctaDesc', label: 'Текст блока призыва внизу страницы', multi: true }
    ]
  },
  {
    id: 'education',
    label: 'Обучение',
    fields: [
      { key: 'eyebrow', label: 'Надзаголовок' },
      { key: 'h1', label: 'Главный заголовок (H1)', multi: true },
      { key: 'lead', label: 'Вводный текст', multi: true }
    ]
  },
  {
    id: 'research',
    label: 'Наука',
    fields: [
      { key: 'eyebrow', label: 'Надзаголовок' },
      { key: 'h1', label: 'Главный заголовок (H1)', multi: true },
      { key: 'lead', label: 'Вводный текст', multi: true },
      { key: 'quote', label: 'Цитата в рамке справа', multi: true },
      { key: 'quoteMeta', label: 'Подпись под цитатой' },
      { key: 'libraryEyebrow', label: 'Надзаголовок раздела «Библиотека»' },
      { key: 'libraryTitle', label: 'Заголовок раздела «Библиотека»' },
      { key: 'libraryNote', label: 'Описание раздела «Библиотека»', multi: true },
      { key: 'ctaTitle', label: 'Заголовок блока внизу страницы', multi: true },
      { key: 'ctaDesc', label: 'Текст блока внизу страницы', multi: true }
    ]
  },
  {
    id: 'blog',
    label: 'Блог',
    fields: [
      { key: 'eyebrow', label: 'Надзаголовок' },
      { key: 'h1', label: 'Главный заголовок (H1)', multi: true },
      { key: 'lead', label: 'Вводный текст', multi: true }
    ]
  },
  {
    id: 'contact',
    label: 'Контакты',
    fields: [
      { key: 'eyebrow', label: 'Надзаголовок' },
      { key: 'h1', label: 'Главный заголовок (H1)', multi: true },
      { key: 'lead', label: 'Вводный текст', multi: true },
      { key: 'builderTitle', label: 'Заголовок конструктора ТЗ' },
      { key: 'builderNote', label: 'Пояснение справа от заголовка', multi: true }
    ]
  }
];

let activeTextSection = 'common';

async function renderTextsTab(useCache) {
  const host = document.getElementById('admMain');
  const { data } = useCache && dataCache['content/data/site-texts.json']
    ? dataCache['content/data/site-texts.json']
    : await ghGetJson('content/data/site-texts.json');

  const secObj = TEXT_SECTIONS.find(s => s.id === activeTextSection) || TEXT_SECTIONS[0];
  const values = data[secObj.id] || {};

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Тексты всех страниц сайта</h2>
        <p class="adm-muted">Выберите страницу ниже, измените любой заголовок, подпись или абзац и нажмите «Сохранить тексты».</p>
      </div>
      <button class="btn" type="button" onclick="saveSiteTexts()">Сохранить тексты</button>
    </div>

    <div class="filter-bar" style="margin-bottom:18px;">
      ${TEXT_SECTIONS.map(s => `
        <button class="filter-tab ${s.id === secObj.id ? 'active' : ''}" type="button" onclick="switchTextSection('${s.id}')">${escapeHtml(s.label)}</button>
      `).join('')}
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head"><strong>Страница: ${escapeHtml(secObj.label)}</strong></div>
      ${secObj.fields.map(f => `
        <div class="adm-field">
          <label class="adm-label">${escapeHtml(f.label)}</label>
          ${f.multi
            ? `<textarea class="adm-textarea st-input" data-st-key="${f.key}">${escapeHtml(values[f.key] || '')}</textarea>`
            : `<input class="adm-input st-input" data-st-key="${f.key}" value="${escapeHtml(values[f.key] || '')}">`
          }
        </div>
      `).join('')}
    </div>
  `;
}

function collectTextsFromDom() {
  const cache = dataCache['content/data/site-texts.json'];
  if (!cache) return;
  if (!cache.data[activeTextSection]) cache.data[activeTextSection] = {};
  document.querySelectorAll('.st-input').forEach(el => {
    const k = el.getAttribute('data-st-key');
    if (k) cache.data[activeTextSection][k] = el.value.trim();
  });
}

function switchTextSection(secId) {
  collectTextsFromDom();
  activeTextSection = secId;
  renderTextsTab(true);
}

async function saveSiteTexts() {
  collectTextsFromDom();
  try {
    await ghSaveJson('content/data/site-texts.json', dataCache['content/data/site-texts.json'].data, 'Обновление текстов сайта');
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

// ==================== 2. ФОТО, ЛОГОТИП И АВТОР ====================
async function renderMediaTab() {
  const host = document.getElementById('admMain');
  const [{ data: contacts }, rawUploads] = await Promise.all([
    ghGetJson('content/data/contacts.json'),
    ghListDir('assets/uploads')
  ]);
  const uploads = rawUploads.filter(f => /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name));
  const currentLogo = contacts.logo || '';

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Логотип, портрет и фотографии</h2>
        <p class="adm-muted">Управляйте логотипом в шапке сайта, главным фото автора и общей галереей картинок.</p>
      </div>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head">
        <strong>Логотип в шапке сайта (вместо монограммы «ИС»)</strong>
      </div>
      <div class="adm-img-box">
        ${currentLogo
          ? `<img class="adm-img-preview" id="brandLogoPreview" src="${escapeHtml(imgDisplaySrc(currentLogo))}" style="width:68px;height:68px;object-fit:contain;padding:4px;">`
          : `<div class="brand-monogram" id="brandLogoFallback" style="width:54px;height:54px;font-size:16px;">ИС</div>`}
        <div>
          <p class="adm-muted" style="margin-bottom:10px;">Рекомендуется PNG или SVG на прозрачном фоне (квадрат или близкий формат).</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <label class="btn sm" style="cursor:pointer;">
              Загрузить логотип
              <input type="file" accept="image/png,image/svg+xml,image/webp,image/jpeg" style="display:none;" onchange="uploadBrandLogo(this.files[0])">
            </label>
            ${currentLogo ? `<button class="adm-danger-btn" type="button" onclick="resetBrandLogo()">Вернуть «ИС»</button>` : ''}
          </div>
        </div>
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

async function uploadBrandLogo(file) {
  if (!file) return;
  try {
    const rel = await ghUploadImage(file);
    const entry = dataCache['content/data/contacts.json'] || await ghGetJson('content/data/contacts.json');
    entry.data.logo = rel;
    await ghSaveJson('content/data/contacts.json', entry.data, 'Обновлён логотип в шапке');
    renderMediaTab();
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

async function resetBrandLogo() {
  if (!confirm('Убрать загруженный логотип и вернуть монограмму «ИС»?')) return;
  try {
    const entry = dataCache['content/data/contacts.json'] || await ghGetJson('content/data/contacts.json');
    entry.data.logo = '';
    await ghSaveJson('content/data/contacts.json', entry.data, 'Возвращена монограмма ИС в шапке');
    renderMediaTab();
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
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

// ==================== 3. ПОРТФОЛИО (ОБЪЕКТЫ, ГАЛЕРЕЯ, ЖИЗНЕННЫЙ ЦИКЛ) ====================
const PF_CATS = [
  { id: 'ahp', label: 'Архитектурно-художественная подсветка (АХП)' },
  { id: 'eom', label: 'Инженерия и автоматизация жилья (ЭОМ)' },
  { id: 'asuz', label: 'Умный дом / АСУЗ' },
  { id: 'special', label: 'Специальные и промышленные объекты' },
  { id: 'nku', label: 'Щитовое оборудование и схемотехника НКУ' },
  { id: 'grounding', label: 'Заземление и молниезащита' },
  { id: 'light', label: 'Освещение' },
  { id: 'ss', label: 'Слаботочные системы (СС)' },
  { id: 'bim', label: 'BIM / Revit' }
];

const PF_PHOTO_KINDS = ['BIM 3D', 'Чертёж / схема', 'Фото щита / СМР', 'Готовый объект', 'ПНР / ЭТЛ', 'Другое'];

const DEFAULT_LIFECYCLE = [
  { stage: '01. Предпроектное обследование и ТЗ', status: 'done', date: '', note: 'Сбор исходных данных, ТУ, планов БТИ / дизайн-проекта.' },
  { stage: '02. Концепция и 3D BIM-модель (LOD 350)', status: 'done', date: '', note: 'Расчёт нагрузок, баланс фаз, проверка коллизий с ОВ/ВК.' },
  { stage: '03. Рабочая документация (Стадия «Р»)', status: 'done', date: '', note: 'Однолинейные схемы, планы трасс, спецификация по ГОСТ 21.110.' },
  { stage: '04. Сборка щитов и СМР', status: 'done', date: '', note: 'Комплектация НКУ, монтаж кабельных линий, расключение.' },
  { stage: '05. Авторский надзор', status: 'done', date: '', note: 'Контроль соответствия монтажа проекту и корректировка узлов.' },
  { stage: '06. ПНР, ЭТЛ и исполнительная документация', status: 'done', date: '', note: 'Замеры петли фаза-ноль, Rизол, УЗО и передача ИД.' }
];

let editingPfIdx = null;

async function renderPortfolioTab(useCache) {
  const host = document.getElementById('admMain');
  const { data } = useCache && dataCache['content/data/portfolio.json']
    ? dataCache['content/data/portfolio.json']
    : await ghGetJson('content/data/portfolio.json');
  const items = data.items || [];

  if (editingPfIdx !== null && items[editingPfIdx]) {
    renderPortfolioEditor(editingPfIdx);
    return;
  }
  editingPfIdx = null;

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Портфолио объектов (${items.length})</h2>
        <p class="adm-muted">Управляйте проектами: добавляйте галереи фотографий любых форматов и этапы жизненного цикла.</p>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button class="btn outline" type="button" onclick="addPortfolioItem()">+ Новый объект</button>
        <button class="btn" type="button" onclick="savePortfolio()">Сохранить изменения</button>
      </div>
    </div>
    <div class="adm-list">
      ${items.map((c, idx) => {
        const thumb = c.image || (Array.isArray(c.gallery) && c.gallery[0] && c.gallery[0].url) || '';
        const photoCount = (Array.isArray(c.gallery) ? c.gallery.length : 0) || (c.image ? 1 : 0);
        const lcCount = Array.isArray(c.lifecycle) ? c.lifecycle.length : 0;
        return `
          <div class="adm-item-row">
            ${thumb ? `<img class="adm-item-thumb" src="${escapeHtml(imgDisplaySrc(thumb))}" alt="">` : ''}
            <div class="adm-item-info">
              <div class="adm-item-title">${escapeHtml(c.title || 'Новый объект')}</div>
              <div class="adm-item-meta">
                <span>${escapeHtml(c.code || '')}</span>
                ${c.area ? `<span>${escapeHtml(c.area)}</span>` : ''}
                <span class="adm-badge">📷 ${photoCount} фото</span>
                ${lcCount ? `<span class="adm-badge">Этапов: ${lcCount}</span>` : ''}
              </div>
            </div>
            <div class="adm-item-actions">
              <button class="btn outline sm" type="button" onclick="openPortfolioEditor(${idx})">Редактировать</button>
              <button class="adm-danger-btn" type="button" onclick="removePortfolioItem(${idx})">Удалить</button>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function openPortfolioEditor(idx) {
  editingPfIdx = idx;
  renderPortfolioTab(true);
}

function closePortfolioEditor() {
  collectPortfolioEditorFromDom();
  editingPfIdx = null;
  renderPortfolioTab(true);
}

function renderPortfolioEditor(idx) {
  const host = document.getElementById('admMain');
  const c = dataCache['content/data/portfolio.json'].data.items[idx];
  const gallery = Array.isArray(c.gallery) ? c.gallery : [];
  if (c.image && !gallery.some(g => g.url === c.image)) {
    gallery.unshift({ url: c.image, caption: c.title || '', kind: 'Готовый объект' });
    c.gallery = gallery;
  }
  const lifecycle = Array.isArray(c.lifecycle) ? c.lifecycle : [];
  c.lifecycle = lifecycle;
  const cats = Array.isArray(c.category) ? c.category : [];

  host.innerHTML = `
    <div class="adm-head-row">
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
        <button class="btn outline sm" type="button" onclick="closePortfolioEditor()">← К списку объектов</button>
        <h2>Объект #${idx + 1}</h2>
      </div>
      <button class="btn" type="button" onclick="savePortfolioEditor()">Сохранить и опубликовать</button>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head"><strong>1. Паспорт объекта</strong></div>
      <div class="adm-grid-2">
        <div class="adm-field"><label class="adm-label">Название объекта</label><input class="adm-input" id="pfTitle" value="${escapeHtml(c.title || '')}"></div>
        <div class="adm-field"><label class="adm-label">Метка (например КЕЙС 01 · REVIT BIM)</label><input class="adm-input" id="pfCode" value="${escapeHtml(c.code || '')}"></div>
        <div class="adm-field"><label class="adm-label">Площадь / ввод (например 118 м² · 15 кВт 3Ф)</label><input class="adm-input" id="pfArea" value="${escapeHtml(c.area || '')}"></div>
        <div class="adm-field"><label class="adm-label">Ключевой показатель на карточке</label><input class="adm-input" id="pfMetric" value="${escapeHtml(c.highlightMetric || '')}"></div>
        <div class="adm-field"><label class="adm-label">Год реализации</label><input class="adm-input" id="pfYear" value="${escapeHtml(c.year || '')}" placeholder="2026"></div>
        <div class="adm-field"><label class="adm-label">Локация / город</label><input class="adm-input" id="pfLocation" value="${escapeHtml(c.location || '')}" placeholder="Москва, ЖК ..."></div>
        <div class="adm-field"><label class="adm-label">Среда / САПР</label><input class="adm-input" id="pfPlatform" value="${escapeHtml(c.bimPlatform || '')}" placeholder="Autodesk Revit MEP"></div>
        <div class="adm-field"><label class="adm-label">Текущая стадия (коротко для карточки)</label><input class="adm-input" id="pfStageSummary" value="${escapeHtml(c.stageSummary || '')}" placeholder="Сдан в эксплуатацию"></div>
      </div>

      <div class="adm-field">
        <label class="adm-label">Разделы фильтра на сайте</label>
        <div style="display:flex;gap:14px;flex-wrap:wrap;padding:6px 0;">
          ${PF_CATS.map(ct => `
            <label class="adm-check">
              <input type="checkbox" class="pf-cat-chk" value="${ct.id}" ${cats.includes(ct.id) ? 'checked' : ''}>
              <span>${ct.label}</span>
            </label>
          `).join('')}
        </div>
      </div>

      <div class="adm-field"><label class="adm-label">Описание объекта</label><textarea class="adm-textarea" id="pfDesc">${escapeHtml(c.desc || '')}</textarea></div>
      <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Теги (через запятую)</label><input class="adm-input" id="pfTags" value="${escapeHtml((c.tags || []).join(', '))}"></div>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head">
        <strong>2. Фотографии и чертежи объекта (${gallery.length})</strong>
        <label class="btn sm" style="cursor:pointer;">
          + Загрузить фото (можно несколько)
          <input type="file" accept="image/*" multiple style="display:none;" onchange="uploadPortfolioPhotos(${idx}, this.files);this.value='';">
        </label>
      </div>
      <p class="adm-muted" style="margin-bottom:12px;">Поддерживаются любые форматы и пропорции (вертикальные фото щитов, 3D-рендеры, широкие чертежи). Первое фото показывается на обложке.</p>
      <div id="pfGalleryList">
        ${gallery.length ? gallery.map((g, gi) => `
          <div class="adm-item-row" data-gal-idx="${gi}" style="margin-bottom:10px;align-items:flex-start;">
            <img class="adm-item-thumb" src="${escapeHtml(imgDisplaySrc(g.url))}" style="width:104px;height:78px;object-fit:contain;background:#080B12;">
            <div style="flex:1;display:grid;gap:8px;">
              <div class="adm-grid-2">
                <select class="adm-select pf-gal-kind">
                  ${PF_PHOTO_KINDS.map(k => `<option value="${escapeHtml(k)}" ${g.kind === k ? 'selected' : ''}>${escapeHtml(k)}</option>`).join('')}
                </select>
                <input class="adm-input pf-gal-cap" value="${escapeHtml(g.caption || '')}" placeholder="Подпись к фото">
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                ${gi > 0 ? `<button class="btn outline sm" type="button" onclick="makePortfolioCover(${idx}, ${gi})">Сделать главным</button>` : '<span class="adm-badge">Главное фото</span>'}
                <button class="adm-danger-btn" type="button" onclick="removePortfolioPhoto(${idx}, ${gi})">Удалить фото</button>
              </div>
            </div>
          </div>
        `).join('') : '<p class="adm-muted">Фотографий пока нет — пока на сайте отображается чертёж-эскиз.</p>'}
      </div>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head">
        <strong>3. Жизненный цикл объекта (${lifecycle.length})</strong>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          ${!lifecycle.length ? `<button class="btn outline sm" type="button" onclick="fillDefaultLifecycle(${idx})">+ Типовой цикл (6 этапов)</button>` : ''}
          <button class="btn outline sm" type="button" onclick="addLifecycleStep(${idx})">+ Добавить этап</button>
        </div>
      </div>
      <div id="pfLifecycleList">
        ${lifecycle.length ? lifecycle.map((s, si) => `
          <div class="adm-subcard" data-lc-idx="${si}" style="background:#0B0E15;margin-bottom:10px;padding:14px;">
            <div class="adm-grid-2">
              <div class="adm-field"><label class="adm-label">Этап</label><input class="adm-input pf-lc-stage" value="${escapeHtml(s.stage || '')}"></div>
              <div style="display:grid;grid-template-columns:1fr 1fr auto;gap:8px;align-items:end;margin-bottom:16px;">
                <div>
                  <label class="adm-label">Статус</label>
                  <select class="adm-select pf-lc-status">
                    <option value="done" ${s.status === 'done' ? 'selected' : ''}>Завершён</option>
                    <option value="active" ${s.status === 'active' ? 'selected' : ''}>В работе</option>
                    <option value="plan" ${s.status === 'plan' ? 'selected' : ''}>Планируется</option>
                  </select>
                </div>
                <div>
                  <label class="adm-label">Срок / дата</label>
                  <input class="adm-input pf-lc-date" value="${escapeHtml(s.date || '')}" placeholder="Q2 2026">
                </div>
                <button class="adm-danger-btn" type="button" onclick="removeLifecycleStep(${idx}, ${si})">✕</button>
              </div>
            </div>
            <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Что выполнено на этапе</label><input class="adm-input pf-lc-note" value="${escapeHtml(s.note || '')}"></div>
          </div>
        `).join('') : '<p class="adm-muted">Этапы не заданы. Нажмите «+ Типовой цикл (6 этапов)» или добавьте вручную.</p>'}
      </div>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head"><strong>4. Инженерные решения и листы документации</strong></div>
      <div class="adm-grid-2">
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Ключевые решения (по 1 пункту на строке)</label><textarea class="adm-textarea" id="pfSolutions" style="min-height:130px;">${escapeHtml((c.solutions || []).join('\n'))}</textarea></div>
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Выданные листы документации (по 1 на строке)</label><textarea class="adm-textarea" id="pfSheets" style="min-height:130px;">${escapeHtml((c.sheets || []).join('\n'))}</textarea></div>
      </div>
    </div>
  `;
}

function collectPortfolioEditorFromDom() {
  if (editingPfIdx === null) return;
  const c = dataCache['content/data/portfolio.json'].data.items[editingPfIdx];
  if (!c) return;
  const titleEl = document.getElementById('pfTitle');
  if (!titleEl) return;

  c.title = titleEl.value.trim();
  c.code = document.getElementById('pfCode').value.trim();
  c.area = document.getElementById('pfArea').value.trim();
  c.highlightMetric = document.getElementById('pfMetric').value.trim();
  c.year = document.getElementById('pfYear').value.trim();
  c.location = document.getElementById('pfLocation').value.trim();
  c.bimPlatform = document.getElementById('pfPlatform').value.trim();
  c.stageSummary = document.getElementById('pfStageSummary').value.trim();
  c.desc = document.getElementById('pfDesc').value.trim();
  c.tags = document.getElementById('pfTags').value.split(',').map(s => s.trim()).filter(Boolean);
  c.category = [...document.querySelectorAll('.pf-cat-chk:checked')].map(ch => ch.value);
  c.solutions = document.getElementById('pfSolutions').value.split('\n').map(s => s.trim()).filter(Boolean);
  c.sheets = document.getElementById('pfSheets').value.split('\n').map(s => s.trim()).filter(Boolean);

  if (Array.isArray(c.gallery)) {
    document.querySelectorAll('[data-gal-idx]').forEach(row => {
      const gi = parseInt(row.dataset.galIdx, 10);
      if (c.gallery[gi]) {
        c.gallery[gi].kind = row.querySelector('.pf-gal-kind').value;
        c.gallery[gi].caption = row.querySelector('.pf-gal-cap').value.trim();
      }
    });
    c.image = c.gallery[0] ? c.gallery[0].url : '';
  }

  if (Array.isArray(c.lifecycle)) {
    document.querySelectorAll('[data-lc-idx]').forEach(row => {
      const si = parseInt(row.dataset.lcIdx, 10);
      if (c.lifecycle[si]) {
        c.lifecycle[si].stage = row.querySelector('.pf-lc-stage').value.trim();
        c.lifecycle[si].status = row.querySelector('.pf-lc-status').value;
        c.lifecycle[si].date = row.querySelector('.pf-lc-date').value.trim();
        c.lifecycle[si].note = row.querySelector('.pf-lc-note').value.trim();
      }
    });
  }
}

async function uploadPortfolioPhotos(idx, files) {
  if (!files || !files.length) return;
  try {
    collectPortfolioEditorFromDom();
    const c = dataCache['content/data/portfolio.json'].data.items[idx];
    if (!Array.isArray(c.gallery)) c.gallery = [];
    for (const f of files) {
      const rel = await ghUploadImage(f);
      c.gallery.push({ url: rel, caption: '', kind: 'Готовый объект' });
    }
    c.image = c.gallery[0] ? c.gallery[0].url : '';
    renderPortfolioTab(true);
  } catch (e) {
    alert(e.message);
  }
}

function makePortfolioCover(idx, gi) {
  collectPortfolioEditorFromDom();
  const c = dataCache['content/data/portfolio.json'].data.items[idx];
  const [chosen] = c.gallery.splice(gi, 1);
  c.gallery.unshift(chosen);
  c.image = chosen.url;
  renderPortfolioTab(true);
}

function removePortfolioPhoto(idx, gi) {
  collectPortfolioEditorFromDom();
  const c = dataCache['content/data/portfolio.json'].data.items[idx];
  c.gallery.splice(gi, 1);
  c.image = c.gallery[0] ? c.gallery[0].url : '';
  renderPortfolioTab(true);
}

function fillDefaultLifecycle(idx) {
  collectPortfolioEditorFromDom();
  dataCache['content/data/portfolio.json'].data.items[idx].lifecycle = JSON.parse(JSON.stringify(DEFAULT_LIFECYCLE));
  renderPortfolioTab(true);
}

function addLifecycleStep(idx) {
  collectPortfolioEditorFromDom();
  const c = dataCache['content/data/portfolio.json'].data.items[idx];
  if (!Array.isArray(c.lifecycle)) c.lifecycle = [];
  c.lifecycle.push({ stage: '', status: 'done', date: '', note: '' });
  renderPortfolioTab(true);
}

function removeLifecycleStep(idx, si) {
  collectPortfolioEditorFromDom();
  dataCache['content/data/portfolio.json'].data.items[idx].lifecycle.splice(si, 1);
  renderPortfolioTab(true);
}

function addPortfolioItem() {
  const items = dataCache['content/data/portfolio.json'].data.items;
  items.push({
    id: 'case-' + String(items.length + 1).padStart(2, '0'),
    code: 'КЕЙС ' + String(items.length + 1).padStart(2, '0'),
    category: ['eom'],
    categoryLabel: 'ЭОМ',
    area: '',
    highlightMetric: '',
    year: String(new Date().getFullYear()),
    location: '',
    bimPlatform: 'Autodesk Revit MEP',
    stageSummary: 'В работе',
    title: 'Новый объект',
    desc: '',
    image: '',
    gallery: [],
    lifecycle: JSON.parse(JSON.stringify(DEFAULT_LIFECYCLE)),
    tags: [],
    solutions: [],
    sheets: [],
    orderObj: 'Квартира / апартаменты',
    orderSec: 'ЭОМ (Электроснабжение и щит)'
  });
  editingPfIdx = items.length - 1;
  renderPortfolioTab(true);
}

function removePortfolioItem(idx) {
  if (!confirm('Удалить этот объект из портфолио?')) return;
  dataCache['content/data/portfolio.json'].data.items.splice(idx, 1);
  editingPfIdx = null;
  renderPortfolioTab(true);
}

async function savePortfolioEditor() {
  collectPortfolioEditorFromDom();
  await savePortfolio();
}

async function savePortfolio() {
  try {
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

// ==================== 5B. ЛИЧНАЯ БИБЛИОТЕКА (НАУКА) ====================
const LIBRARY_ADMIN_CATS = [
  { value: 'physics', label: 'Физика и инженерия' },
  { value: 'algorithms', label: 'Задачи и алгоритмы' },
  { value: 'arch-data', label: 'Свет, архитектура и визуализация данных' },
  { value: 'logic', label: 'Логика и метод' }
];

async function renderLibraryTab(useCache) {
  const host = document.getElementById('admMain');
  const { data } = useCache && dataCache['content/data/library.json']
    ? dataCache['content/data/library.json']
    : await ghGetJson('content/data/library.json');
  const items = data.items || [];

  host.innerHTML = `
    <div class="adm-head-row">
      <div><h2>Личная библиотека (${items.length})</h2><p class="adm-muted">Книги в разделе «Литература, на которой строится подход» на странице «Наука».</p></div>
      <div style="display:flex;gap:10px;">
        <button class="btn outline" type="button" onclick="addLibraryItem()">+ Добавить книгу</button>
        <button class="btn" type="button" onclick="saveLibrary()">Сохранить всё</button>
      </div>
    </div>
    ${items.map((b, i) => `
      <div class="adm-subcard" data-lib-idx="${i}">
        <div class="adm-subcard-head">
          <strong>Книга #${escapeHtml(b.num || String(i + 1).padStart(2, '0'))} · ${escapeHtml(b.title || 'Новая книга')}</strong>
          <button class="adm-danger-btn" type="button" onclick="removeLibraryItem(${i})">Удалить</button>
        </div>
        <div style="display:grid;grid-template-columns:100px 1fr 1fr;gap:12px;">
          <div class="adm-field"><label class="adm-label">Номер</label><input class="adm-input lb-num" value="${escapeHtml(b.num || String(i + 1).padStart(2, '0'))}"></div>
          <div class="adm-field">
            <label class="adm-label">Рубрика</label>
            <select class="adm-input lb-cat">
              ${LIBRARY_ADMIN_CATS.map(c => `<option value="${c.value}" ${b.category === c.value ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
            </select>
          </div>
          <div class="adm-field"><label class="adm-label">Метка практики (внизу карточки)</label><input class="adm-input lb-focus" value="${escapeHtml(b.focus || '')}"></div>
        </div>
        <div style="display:grid;grid-template-columns:1fr 1.3fr;gap:12px;">
          <div class="adm-field"><label class="adm-label">Автор(ы)</label><input class="adm-input lb-author" value="${escapeHtml(b.author || '')}"></div>
          <div class="adm-field"><label class="adm-label">Название книги</label><input class="adm-input lb-title" value="${escapeHtml(b.title || '')}"></div>
        </div>
        <div class="adm-field"><label class="adm-label">Краткий тезис на карточке</label><textarea class="adm-textarea lb-note" style="min-height:66px;">${escapeHtml(b.note || '')}</textarea></div>
        <div class="adm-field"><label class="adm-label">Личная рецензия (в модальном окне, абзацы через пустую строку)</label><textarea class="adm-textarea lb-review" style="min-height:110px;">${escapeHtml(b.review || '')}</textarea></div>
        <div style="display:grid;grid-template-columns:1.4fr 1fr;gap:12px;">
          <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Цитата / ключевой принцип из книги</label><input class="adm-input lb-quote" value="${escapeHtml(b.quote || '')}"></div>
          <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Источник цитаты</label><input class="adm-input lb-qsrc" value="${escapeHtml(b.quoteSource || '')}"></div>
        </div>
      </div>
    `).join('')}
  `;
}

function collectLibraryFromDom() {
  const items = dataCache['content/data/library.json'].data.items;
  document.querySelectorAll('[data-lib-idx]').forEach(card => {
    const i = parseInt(card.dataset.libIdx, 10);
    const cat = card.querySelector('.lb-cat').value;
    const catObj = LIBRARY_ADMIN_CATS.find(c => c.value === cat) || LIBRARY_ADMIN_CATS[0];
    items[i].id = items[i].id || ('lib-' + String(i + 1).padStart(2, '0'));
    items[i].num = card.querySelector('.lb-num').value.trim() || String(i + 1).padStart(2, '0');
    items[i].category = cat;
    items[i].categoryLabel = catObj.label;
    items[i].author = card.querySelector('.lb-author').value.trim();
    items[i].title = card.querySelector('.lb-title').value.trim();
    items[i].note = card.querySelector('.lb-note').value.trim();
    items[i].focus = card.querySelector('.lb-focus').value.trim();
    items[i].review = card.querySelector('.lb-review').value.trim();
    items[i].quote = card.querySelector('.lb-quote').value.trim();
    items[i].quoteSource = card.querySelector('.lb-qsrc').value.trim();
  });
}

function addLibraryItem() {
  collectLibraryFromDom();
  const items = dataCache['content/data/library.json'].data.items;
  const nextNum = String(items.length + 1).padStart(2, '0');
  items.push({
    id: 'lib-' + nextNum,
    num: nextNum,
    category: 'physics',
    categoryLabel: 'Физика и инженерия',
    author: '',
    title: '',
    note: '',
    focus: ''
  });
  renderLibraryTab(true);
}

function removeLibraryItem(idx) {
  collectLibraryFromDom();
  dataCache['content/data/library.json'].data.items.splice(idx, 1);
  renderLibraryTab(true);
}

async function saveLibrary() {
  collectLibraryFromDom();
  try {
    await ghSaveJson('content/data/library.json', dataCache['content/data/library.json'].data, 'Обновление личной библиотеки');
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

// ==================== 6Б. КУРСЫ, БЛОКИ, ЛЕКЦИИ И КОНСТРУКТОР ТЕСТОВ ====================
let admSelectedCourseId = 'course-04kv';
let admLessonIdx = 0;

function getAdmCourseTarget(courseId) {
  const courses = (dataCache['content/data/courses.json'] && dataCache['content/data/courses.json'].data.items) || [];
  const meta = courses.find(c => c.id === courseId) || courses[0];
  if (!meta) return null;
  if (meta.id === 'course-04kv' && dataCache['content/data/course-04kv.json']) {
    const d = dataCache['content/data/course-04kv.json'].data;
    if (!Array.isArray(d.modules)) d.modules = [];
    if (!Array.isArray(d.lessons)) d.lessons = [];
    return {
      is04kv: true,
      filePath: 'content/data/course-04kv.json',
      meta,
      program: d
    };
  }
  if (!Array.isArray(meta.modules)) meta.modules = [];
  if (!Array.isArray(meta.lessons)) meta.lessons = [];
  return {
    is04kv: false,
    filePath: 'content/data/courses.json',
    meta,
    program: meta
  };
}

async function renderCoursesTab(useCache) {
  const host = document.getElementById('admMain');
  const [coursesEntry, c04Entry] = await Promise.all([
    useCache && dataCache['content/data/courses.json'] ? dataCache['content/data/courses.json'] : ghGetJson('content/data/courses.json'),
    useCache && dataCache['content/data/course-04kv.json'] ? dataCache['content/data/course-04kv.json'] : ghGetJson('content/data/course-04kv.json')
  ]);
  const items = coursesEntry.data.items || [];
  if (!items.some(c => c.id === admSelectedCourseId) && items.length) {
    admSelectedCourseId = items[0].id;
  }

  const target = getAdmCourseTarget(admSelectedCourseId);
  const modules = target ? target.program.modules : [];
  const lessons = target ? target.program.lessons : [];
  if (admLessonIdx >= lessons.length) admLessonIdx = Math.max(0, lessons.length - 1);
  const curLesson = lessons[admLessonIdx] || null;
  const qs = (curLesson && Array.isArray(curLesson.questions)) ? curLesson.questions : [];
  const passThr = target ? Number(target.program.passThreshold || target.meta.passThreshold || 8) : 8;

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Курсы в разделе «Обучение» (${items.length})</h2>
        <p class="adm-muted">Управляйте статусами курсов (Черновик / В разработке / Опубликован), тематическими блоками, лекциями, видео, стендами и тестами из 10 вопросов.</p>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap;">
        <button class="btn outline" type="button" onclick="addCourseItem()">+ Добавить курс</button>
        <button class="btn" type="button" onclick="saveCourses()">Сохранить каталог курсов</button>
      </div>
    </div>
    ${items.map((c, i) => `
      <div class="adm-subcard" data-cr-idx="${i}">
        <div class="adm-subcard-head">
          <strong>Курс #${i + 1}: ${escapeHtml(c.title || 'Новый курс')}</strong>
          <div style="display:flex;gap:8px;align-items:center;">
            <button class="btn outline sm" type="button" onclick="selectAdmCourseProgram('${escapeHtml(c.id)}')">Открыть программу →</button>
            <button class="adm-danger-btn" type="button" onclick="removeCourseItem(${i})">Удалить</button>
          </div>
        </div>
        <div class="adm-grid-2">
          <div class="adm-field"><label class="adm-label">Название курса</label><input class="adm-input cr-title" value="${escapeHtml(c.title || '')}"></div>
          <div class="adm-field"><label class="adm-label">Метка сверху (например Программа 02 · Скоро)</label><input class="adm-input cr-badge" value="${escapeHtml(c.badge || '')}"></div>
          <div class="adm-field"><label class="adm-label">Статус публикации</label>
            <select class="adm-select cr-status">
              <option value="open" ${c.status === 'open' ? 'selected' : ''}>Опубликован (открыт ученикам)</option>
              <option value="dev" ${c.status === 'dev' ? 'selected' : ''}>В разработке / Скоро (заблокирован)</option>
              <option value="draft" ${c.status === 'draft' ? 'selected' : ''}>Черновик (скрыт из каталога)</option>
            </select>
          </div>
          <div class="adm-field"><label class="adm-label">Порог сдачи теста (из 10 вопросов)</label><input class="adm-input cr-thr" type="number" min="1" max="10" value="${Number(c.passThreshold || 8)}"></div>
          <div class="adm-field"><label class="adm-label">Доступ</label>
            <select class="adm-select cr-access">
              <option value="free" ${c.access === 'free' ? 'selected' : ''}>Бесплатный</option>
              <option value="paid" ${c.access === 'paid' ? 'selected' : ''}>Платный</option>
            </select>
          </div>
          <div class="adm-field"><label class="adm-label">Подпись статуса / цены (внизу карточки)</label><input class="adm-input cr-price" value="${escapeHtml(c.priceLabel || '')}" placeholder="Открытый доступ / В разработке"></div>
          <div class="adm-field"><label class="adm-label">Текст кнопки</label><input class="adm-input cr-btn" value="${escapeHtml(c.actionLabel || '')}" placeholder="Открыть программу курса →"></div>
          <div class="adm-field"><label class="adm-label">Темы / теги (через запятую)</label><input class="adm-input cr-topics" value="${escapeHtml((c.topics || []).join(', '))}"></div>
        </div>
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Описание курса</label><textarea class="adm-textarea cr-desc">${escapeHtml(c.desc || '')}</textarea></div>
      </div>
    `).join('')}

    ${target ? `
      <div class="adm-subcard" id="admProgramEditor" style="margin-top:26px;border-color:rgba(200,162,106,0.42);">
        <div class="adm-subcard-head">
          <div>
            <strong>Программа курса: ${escapeHtml(target.meta.title)}</strong>
            <div class="adm-muted" style="font-size:12px;">Модулей: ${modules.length} · Лекций: ${lessons.length} · Порог теста: ${passThr}/10</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <select class="adm-select" style="width:auto;min-width:220px;" onchange="selectAdmCourseProgram(this.value)">
              ${items.map(c => `<option value="${escapeHtml(c.id)}" ${c.id === admSelectedCourseId ? 'selected' : ''}>${escapeHtml(c.title)}</option>`).join('')}
            </select>
            <button class="btn sm" type="button" onclick="saveCourseProgram()">Сохранить программу</button>
          </div>
        </div>

        <div class="adm-grid-2" style="margin-bottom:14px;">
          <div class="adm-field" style="margin-bottom:0;">
            <label class="adm-label">Порог прохождения теста по умолчанию (из 10)</label>
            <input class="adm-input" id="progPassThreshold" type="number" min="1" max="10" value="${passThr}">
          </div>
          <div class="adm-field" style="margin-bottom:0;display:flex;align-items:flex-end;gap:8px;">
            <button class="btn outline sm" type="button" onclick="addAdmModule()">+ Добавить блок (модуль)</button>
            <button class="btn outline sm" type="button" onclick="addAdmLesson()">+ Добавить лекцию</button>
          </div>
        </div>

        <!-- УПРАВЛЕНИЕ ТЕМАТИЧЕСКИМИ БЛОКАМИ (МОДУЛЯМИ) -->
        <div class="adm-subcard" style="background:#0B0E15;margin-bottom:16px;">
          <div class="adm-subcard-head">
            <strong>Тематические блоки / модули (${modules.length})</strong>
          </div>
          ${modules.length ? modules.map((m, mi) => `
            <div class="adm-subcard" data-am-idx="${mi}" style="background:#101522;padding:12px;margin-bottom:8px;">
              <div class="adm-subcard-head" style="margin-bottom:8px;">
                <strong>Блок ${String(m.num || (mi + 1)).padStart(2, '0')} (${escapeHtml(m.id || '')})</strong>
                <button class="adm-danger-btn" type="button" onclick="removeAdmModule(${mi})">Удалить блок</button>
              </div>
              <div class="adm-grid-2">
                <div class="adm-field"><label class="adm-label">Название блока</label><input class="adm-input am-title" value="${escapeHtml(m.title || '')}"></div>
                <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:8px;">
                  <div class="adm-field"><label class="adm-label">№ блока</label><input class="adm-input am-num" type="number" min="1" value="${m.num || (mi + 1)}"></div>
                  <div class="adm-field"><label class="adm-label">С лекции №</label><input class="adm-input am-from" type="number" min="1" value="${m.fromNum || ''}"></div>
                  <div class="adm-field"><label class="adm-label">По лекцию №</label><input class="adm-input am-to" type="number" min="1" value="${m.toNum || ''}"></div>
                </div>
              </div>
              <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Краткое описание блока</label><input class="adm-input am-desc" value="${escapeHtml(m.desc || '')}"></div>
            </div>
          `).join('') : '<p class="adm-muted">Блоки ещё не созданы. Нажмите «+ Добавить блок (модуль)».</p>'}
        </div>

        <!-- РЕДАКТОР ЛЕКЦИИ И ТЕСТА -->
        ${curLesson ? `
          <div class="adm-subcard" style="background:#0B0E15;">
            <div class="adm-subcard-head">
              <strong>Редактор лекции (${lessons.length} в курсе)</strong>
              <button class="adm-danger-btn" type="button" onclick="removeAdmLesson(${admLessonIdx})">Удалить лекцию</button>
            </div>
            <div class="adm-field">
              <label class="adm-label">Выберите лекцию для редактирования</label>
              <select class="adm-select" onchange="switchAdmLesson(parseInt(this.value,10))">
                ${lessons.map((l, li) => `<option value="${li}" ${li === admLessonIdx ? 'selected' : ''}>${String(l.num).padStart(2, '0')}. ${escapeHtml(l.title || 'Без названия')} ${l.status === 'ready' ? '(Готова)' : '(В разработке)'}</option>`).join('')}
              </select>
            </div>
            <div class="adm-grid-2">
              <div class="adm-field"><label class="adm-label">Заголовок лекции</label><input class="adm-input" id="lsAdmTitle" value="${escapeHtml(curLesson.title || '')}"></div>
              <div class="adm-field"><label class="adm-label">Статус лекции</label>
                <select class="adm-select" id="lsAdmStatus">
                  <option value="ready" ${curLesson.status === 'ready' ? 'selected' : ''}>Готова (открыта ученикам)</option>
                  <option value="planned" ${curLesson.status !== 'ready' ? 'selected' : ''}>В разработке</option>
                </select>
              </div>
              <div class="adm-field"><label class="adm-label">Порядковый номер лекции</label><input class="adm-input" id="lsAdmNum" type="number" min="1" value="${curLesson.num || (admLessonIdx + 1)}"></div>
              <div class="adm-field"><label class="adm-label">Привязка к блоку (модулю)</label>
                <select class="adm-select" id="lsAdmModule">
                  <option value="">По диапазону номеров блока</option>
                  ${modules.map(m => `<option value="${escapeHtml(m.id)}" ${curLesson.moduleId === m.id ? 'selected' : ''}>Блок ${m.num}: ${escapeHtml(m.title)}</option>`).join('')}
                </select>
              </div>
              <div class="adm-field"><label class="adm-label">Ссылка на видео (YouTube, VK, RuTube или .mp4)</label><input class="adm-input" id="lsAdmVideoUrl" value="${escapeHtml(curLesson.videoUrl || '')}" placeholder="https://youtube.com/watch?v=... или assets/uploads/lesson.mp4"></div>
              <div class="adm-field"><label class="adm-label">Код видео из медиатеки (опционально, например vid-01)</label><input class="adm-input" id="lsAdmVideo" value="${escapeHtml(curLesson.videoId || '')}"></div>
              <div class="adm-field"><label class="adm-label">URL-ссылка на информационный стенд</label><input class="adm-input" id="lsAdmStandUrl" value="${escapeHtml(curLesson.standUrl || '')}" placeholder="stands/block1/lec-01.html или https://..."></div>
              <div class="adm-field"><label class="adm-label">Код встроенного стенда (опционально, например lec-01)</label><input class="adm-input" id="lsAdmStand" value="${escapeHtml(curLesson.standId || '')}"></div>
            </div>
            <div class="adm-field"><label class="adm-label">Краткое содержание (конспект лекции)</label><textarea class="adm-textarea" id="lsAdmSummary" style="min-height:110px;">${escapeHtml(curLesson.summary || '')}</textarea></div>

            <div class="adm-subcard-head" style="margin-top:14px;">
              <strong>Конструктор теста (${qs.length} / 10 вопросов)</strong>
              <div style="display:flex;gap:8px;flex-wrap:wrap;">
                ${qs.length < 10 ? `<button class="btn outline sm" type="button" onclick="fillAdmQuestionsTo10()">Дополнить до 10 вопросов</button>` : ''}
                <button class="btn outline sm" type="button" onclick="addAdmQuestion()">+ Добавить вопрос</button>
              </div>
            </div>
            ${qs.map((q, qi) => {
              const isMulti = q.type === 'multi' || (Array.isArray(q.correctMultiple) && q.correctMultiple.length > 0);
              const corrStr = isMulti && Array.isArray(q.correctMultiple)
                ? q.correctMultiple.map(x => Number(x) + 1).join(', ')
                : String((Number(q.correct) || 0) + 1);
              return `
                <div class="adm-subcard" data-aq-idx="${qi}" style="background:#101522;padding:12px;margin-bottom:8px;">
                  <div class="adm-subcard-head" style="margin-bottom:8px;">
                    <strong>Вопрос ${qi + 1}</strong>
                    <button class="adm-danger-btn" type="button" onclick="removeAdmQuestion(${qi})">Удалить</button>
                  </div>
                  <div class="adm-field"><label class="adm-label">Текст вопроса</label><input class="adm-input aq-q" value="${escapeHtml(q.q || '')}"></div>
                  <div class="adm-grid-2">
                    <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Варианты ответов (по 1 на строке)</label><textarea class="adm-textarea aq-opts" style="min-height:88px;">${escapeHtml((q.options || []).join('\n'))}</textarea></div>
                    <div>
                      <div class="adm-field">
                        <label class="adm-label">Тип вопроса</label>
                        <select class="adm-select aq-type">
                          <option value="single" ${!isMulti ? 'selected' : ''}>Один правильный вариант</option>
                          <option value="multi" ${isMulti ? 'selected' : ''}>Несколько правильных вариантов</option>
                        </select>
                      </div>
                      <div class="adm-field" style="margin-bottom:0;">
                        <label class="adm-label">Номера правильных ответов (с 1, через запятую для нескольких)</label>
                        <input class="adm-input aq-corr" type="text" value="${escapeHtml(corrStr)}" placeholder="Например: 1 или 1, 3">
                      </div>
                    </div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        ` : '<p class="adm-muted">В этом курсе пока нет лекций. Нажмите «+ Добавить лекцию».</p>'}
      </div>
    ` : ''}
  `;
}

function collectAdmProgramFromDom() {
  const target = getAdmCourseTarget(admSelectedCourseId);
  if (!target) return;

  const thrEl = document.getElementById('progPassThreshold');
  if (thrEl) {
    const val = Math.min(10, Math.max(1, parseInt(thrEl.value, 10) || 8));
    target.program.passThreshold = val;
    target.meta.passThreshold = val;
  }

  // Собираем модули
  const modCards = document.querySelectorAll('[data-am-idx]');
  if (modCards.length) {
    modCards.forEach(box => {
      const mi = parseInt(box.dataset.amIdx, 10);
      const m = target.program.modules[mi];
      if (!m) return;
      m.title = box.querySelector('.am-title').value.trim();
      m.num = parseInt(box.querySelector('.am-num').value, 10) || (mi + 1);
      const fr = parseInt(box.querySelector('.am-from').value, 10);
      const to = parseInt(box.querySelector('.am-to').value, 10);
      if (Number.isFinite(fr)) m.fromNum = fr;
      else delete m.fromNum;
      if (Number.isFinite(to)) m.toNum = to;
      else delete m.toNum;
      m.desc = box.querySelector('.am-desc').value.trim();
    });
  }

  // Собираем текущую лекцию
  const l = target.program.lessons[admLessonIdx];
  const t = document.getElementById('lsAdmTitle');
  if (l && t) {
    l.title = t.value.trim();
    l.status = document.getElementById('lsAdmStatus').value;
    l.num = parseInt(document.getElementById('lsAdmNum').value, 10) || (admLessonIdx + 1);
    l.moduleId = document.getElementById('lsAdmModule').value || '';
    l.videoUrl = document.getElementById('lsAdmVideoUrl').value.trim();
    l.videoId = document.getElementById('lsAdmVideo').value.trim();
    l.standUrl = document.getElementById('lsAdmStandUrl').value.trim();
    l.standId = document.getElementById('lsAdmStand').value.trim();
    l.summary = document.getElementById('lsAdmSummary').value.trim();

    const qs = [];
    document.querySelectorAll('[data-aq-idx]').forEach(box => {
      const qText = box.querySelector('.aq-q').value.trim();
      const opts = box.querySelector('.aq-opts').value.split('\n').map(s => s.trim()).filter(Boolean);
      const qType = box.querySelector('.aq-type').value;
      const rawNums = box.querySelector('.aq-corr').value
        .split(/[,;\s]+/)
        .map(x => parseInt(x, 10) - 1)
        .filter(n => Number.isFinite(n) && n >= 0 && n < Math.max(opts.length, 1));

      if (!qText) return;
      if (qType === 'multi') {
        const uniq = [...new Set(rawNums.length ? rawNums : [0])];
        qs.push({ q: qText, options: opts, type: 'multi', correctMultiple: uniq, correct: uniq[0] });
      } else {
        qs.push({ q: qText, options: opts, correct: rawNums[0] !== undefined ? rawNums[0] : 0 });
      }
    });
    l.questions = qs;
  }
}

function selectAdmCourseProgram(courseId) {
  collectCoursesFromDom();
  collectAdmProgramFromDom();
  admSelectedCourseId = courseId;
  admLessonIdx = 0;
  renderCoursesTab(true);
  const el = document.getElementById('admProgramEditor');
  if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function addAdmModule() {
  collectAdmProgramFromDom();
  const target = getAdmCourseTarget(admSelectedCourseId);
  if (!target) return;
  const nextNum = target.program.modules.length + 1;
  target.program.modules.push({
    id: 'mod-' + Date.now().toString(36),
    num: nextNum,
    title: 'Новый тематический блок ' + nextNum,
    desc: ''
  });
  renderCoursesTab(true);
}

function removeAdmModule(mi) {
  if (!confirm('Удалить этот блок (модуль)?')) return;
  collectAdmProgramFromDom();
  const target = getAdmCourseTarget(admSelectedCourseId);
  if (!target) return;
  target.program.modules.splice(mi, 1);
  renderCoursesTab(true);
}

function addAdmLesson() {
  collectAdmProgramFromDom();
  const target = getAdmCourseTarget(admSelectedCourseId);
  if (!target) return;
  const maxNum = target.program.lessons.reduce((mx, l) => Math.max(mx, Number(l.num) || 0), 0);
  const firstModId = target.program.modules[0] ? target.program.modules[0].id : '';
  target.program.lessons.push({
    num: maxNum + 1,
    moduleId: firstModId,
    status: 'ready',
    title: 'Новая лекция ' + (maxNum + 1),
    summary: '',
    videoUrl: '',
    videoId: '',
    standUrl: '',
    standId: '',
    questions: []
  });
  admLessonIdx = target.program.lessons.length - 1;
  renderCoursesTab(true);
}

function removeAdmLesson(li) {
  if (!confirm('Удалить эту лекцию?')) return;
  collectAdmProgramFromDom();
  const target = getAdmCourseTarget(admSelectedCourseId);
  if (!target) return;
  target.program.lessons.splice(li, 1);
  admLessonIdx = Math.max(0, li - 1);
  renderCoursesTab(true);
}

function switchAdmLesson(idx) {
  collectAdmProgramFromDom();
  admLessonIdx = idx;
  renderCoursesTab(true);
}

function addAdmQuestion() {
  collectAdmProgramFromDom();
  const target = getAdmCourseTarget(admSelectedCourseId);
  const l = target && target.program.lessons[admLessonIdx];
  if (!l) return;
  if (!Array.isArray(l.questions)) l.questions = [];
  l.questions.push({ q: '', options: ['Вариант 1', 'Вариант 2', 'Вариант 3', 'Вариант 4'], correct: 0 });
  renderCoursesTab(true);
}

function fillAdmQuestionsTo10() {
  collectAdmProgramFromDom();
  const target = getAdmCourseTarget(admSelectedCourseId);
  const l = target && target.program.lessons[admLessonIdx];
  if (!l) return;
  if (!Array.isArray(l.questions)) l.questions = [];
  while (l.questions.length < 10) {
    l.questions.push({
      q: `Вопрос ${l.questions.length + 1}`,
      options: ['Вариант 1', 'Вариант 2', 'Вариант 3', 'Вариант 4'],
      correct: 0
    });
  }
  renderCoursesTab(true);
}

function removeAdmQuestion(qi) {
  collectAdmProgramFromDom();
  const target = getAdmCourseTarget(admSelectedCourseId);
  const l = target && target.program.lessons[admLessonIdx];
  if (!l || !Array.isArray(l.questions)) return;
  l.questions.splice(qi, 1);
  renderCoursesTab(true);
}

async function saveCourseProgram() {
  collectCoursesFromDom();
  collectAdmProgramFromDom();
  const target = getAdmCourseTarget(admSelectedCourseId);
  if (!target) return;
  try {
    if (target.is04kv) {
      await ghSaveJson('content/data/course-04kv.json', dataCache['content/data/course-04kv.json'].data, 'Обновление программы курса 0,4 кВ');
    } else {
      await ghSaveJson('content/data/courses.json', dataCache['content/data/courses.json'].data, `Обновление программы курса: ${target.meta.title}`);
    }
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

function collectCoursesFromDom() {
  const items = dataCache['content/data/courses.json'].data.items;
  document.querySelectorAll('[data-cr-idx]').forEach(card => {
    const i = parseInt(card.dataset.crIdx, 10);
    if (!items[i]) return;
    items[i].title = card.querySelector('.cr-title').value.trim();
    items[i].badge = card.querySelector('.cr-badge').value.trim();
    items[i].access = card.querySelector('.cr-access').value;
    items[i].status = card.querySelector('.cr-status').value;
    items[i].passThreshold = Math.min(10, Math.max(1, parseInt(card.querySelector('.cr-thr').value, 10) || 8));
    items[i].priceLabel = card.querySelector('.cr-price').value.trim();
    items[i].actionLabel = card.querySelector('.cr-btn').value.trim();
    items[i].desc = card.querySelector('.cr-desc').value.trim();
    items[i].topics = card.querySelector('.cr-topics').value.split(',').map(s => s.trim()).filter(Boolean);
  });
}

function addCourseItem() {
  collectCoursesFromDom();
  const items = dataCache['content/data/courses.json'].data.items;
  items.push({
    id: 'course-' + (items.length + 1),
    badge: 'Программа ' + String(items.length + 1).padStart(2, '0') + ' · Скоро',
    title: 'Новый курс',
    desc: '',
    access: 'paid',
    status: 'dev',
    passThreshold: 8,
    priceLabel: 'В разработке',
    topics: [],
    actionLabel: 'Скоро в доступе',
    actionUrl: '',
    modules: [],
    lessons: []
  });
  renderCoursesTab(true);
}

function removeCourseItem(idx) {
  if (!confirm('Удалить этот курс?')) return;
  collectCoursesFromDom();
  dataCache['content/data/courses.json'].data.items.splice(idx, 1);
  renderCoursesTab(true);
}

async function saveCourses() {
  collectCoursesFromDom();
  try {
    await ghSaveJson('content/data/courses.json', dataCache['content/data/courses.json'].data, 'Обновление каталога курсов');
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
        <div class="adm-field"><label class="adm-label">Ссылка для консультации: Смирнов И. С. (Telegram / WhatsApp / тел.)</label><input class="adm-input" id="cSmirnovUrl" value="${escapeHtml(data.smirnovConsultUrl || '')}" placeholder="https://t.me/..."></div>
        <div class="adm-field"><label class="adm-label">Ссылка для заказа проекта: Баранов М. М. (DOMOTICA)</label><input class="adm-input" id="cDirectorUrl" value="${escapeHtml(data.domoticaDirectorUrl || '')}" placeholder="https://t.me/... или https://domotica..."></div>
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
  d.smirnovConsultUrl = document.getElementById('cSmirnovUrl').value.trim();
  d.domoticaDirectorUrl = document.getElementById('cDirectorUrl').value.trim();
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

// ==================== 8. ПОЛЬЗОВАТЕЛИ (SUPABASE AUTH ADMIN) ====================
const SB_ADMIN_STORE_KEY = 'smirnovbim_supabase_admin_v1';
const SB_LOCAL_USERS_KEY = 'smirnov_local_users_v1';
let usersCache = { users: [], progressMap: {}, enrollMap: {}, query: '' };

function getSbAdminCfg() {
  try {
    const saved = JSON.parse(localStorage.getItem(SB_ADMIN_STORE_KEY) || 'null');
    const defUrl = (window.SMIRNOV_AUTH_CONFIG && window.SMIRNOV_AUTH_CONFIG.url) || 'https://jpokxqmxkqhkiikwrjgv.supabase.co';
    if (saved && saved.serviceKey) {
      return { url: (saved.url || defUrl).replace(/\/+$/, ''), serviceKey: saved.serviceKey.trim() };
    }
    return { url: defUrl.replace(/\/+$/, ''), serviceKey: '' };
  } catch (e) {
    return { url: 'https://jpokxqmxkqhkiikwrjgv.supabase.co', serviceKey: '' };
  }
}

function saveSbAdminCfg() {
  const urlEl = document.getElementById('sbAdminUrl');
  const keyEl = document.getElementById('sbAdminKey');
  const url = (urlEl ? urlEl.value : '').trim().replace(/\/+$/, '');
  const serviceKey = (keyEl ? keyEl.value : '').trim();
  if (!url || !serviceKey) {
    alert('Укажите URL проекта Supabase и ключ service_role / Secret.');
    return;
  }
  localStorage.setItem(SB_ADMIN_STORE_KEY, JSON.stringify({ url, serviceKey }));
  showToast('Ключ Supabase сохранён в этом браузере');
  renderUsersTab();
}

function clearSbAdminCfg() {
  localStorage.removeItem(SB_ADMIN_STORE_KEY);
  usersCache = { users: [], progressMap: {}, enrollMap: {}, query: '' };
  renderUsersTab();
}

async function sbAdminRequest(path, opts = {}) {
  const cfg = getSbAdminCfg();
  if (!cfg.serviceKey) throw new Error('Не задан service_role ключ Supabase');
  const res = await fetch(cfg.url + path, {
    ...opts,
    headers: {
      'apikey': cfg.serviceKey,
      'Authorization': 'Bearer ' + cfg.serviceKey,
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers || {})
    }
  });
  if (!res.ok) {
    let msg = `Ошибка Supabase (${res.status})`;
    try {
      const err = await res.json();
      if (err && (err.msg || err.message || err.error_description)) {
        msg += ': ' + (err.msg || err.message || err.error_description);
      }
    } catch (e) {}
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function fmtUserDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit'
    });
  } catch (e) {
    return String(iso);
  }
}

function getUserDevices(user) {
  const raw = user && user.user_metadata && Array.isArray(user.user_metadata.active_devices)
    ? user.user_metadata.active_devices
    : [];
  return raw.filter(d => d && typeof d.id === 'string' && d.id);
}

function getLocalFallbackUsers() {
  try {
    const arr = JSON.parse(localStorage.getItem(SB_LOCAL_USERS_KEY) || '[]');
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function deleteLocalFallbackUser(email) {
  if (!confirm(`Удалить локального пользователя ${email}?`)) return;
  const arr = getLocalFallbackUsers().filter(u => u.email !== email);
  localStorage.setItem(SB_LOCAL_USERS_KEY, JSON.stringify(arr));
  showToast('Локальный пользователь удалён');
  renderUsersListHtml();
}

async function renderUsersTab() {
  const host = document.getElementById('admMain');
  const cfg = getSbAdminCfg();

  if (!cfg.serviceKey) {
    const localUsers = getLocalFallbackUsers();
    host.innerHTML = `
      <div class="adm-head-row">
        <div>
          <h2>Пользователи</h2>
          <p class="adm-muted">Просмотр зарегистрированных аккаунтов, активных устройств, прогресса и удаление пользователей.</p>
        </div>
      </div>

      <div class="adm-subcard">
        <div class="adm-subcard-head"><strong>Подключение к Supabase Auth Admin</strong></div>
        <p class="adm-muted" style="margin-bottom:14px;">
          Публичный ключ сайта не имеет права читать список всех пользователей и удалять аккаунты.
          Чтобы управлять пользователями, введите секретный ключ <code>service_role</code> (или <code>sb_secret_...</code>) — он сохранится <strong>только в вашем браузере</strong> и никогда не попадёт в код сайта.
        </p>
        <div class="adm-grid-2">
          <div class="adm-field">
            <label class="adm-label" for="sbAdminUrl">URL проекта Supabase</label>
            <input class="adm-input" id="sbAdminUrl" value="${escapeHtml(cfg.url)}">
          </div>
          <div class="adm-field">
            <label class="adm-label" for="sbAdminKey">Ключ service_role / Secret key</label>
            <input class="adm-input" id="sbAdminKey" type="password" placeholder="eyJ... или sb_secret_...">
          </div>
        </div>
        <button class="btn" type="button" onclick="saveSbAdminCfg()">Подключить и загрузить пользователей</button>

        <div class="adm-help-box">
          <strong>Где взять ключ за 10 секунд:</strong>
          <ol>
            <li>Откройте <a href="https://supabase.com/dashboard" target="_blank" rel="noopener">Supabase Dashboard ↗</a> и выберите свой проект.</li>
            <li>Перейдите в <strong>Project Settings → API Keys</strong>.</li>
            <li>Скопируйте ключ <strong>service_role</strong> (или <strong>Secret key</strong>) и вставьте в поле выше.</li>
          </ol>
          <p style="margin-top:8px;"><strong>Важно про пароли:</strong> Supabase хранит пароли только в виде необратимого bcrypt-хеша, поэтому готовый пароль существующего пользователя прочитать невозможно — но вы сможете сразу задать ему новый пароль из админки.</p>
        </div>
      </div>

      ${localUsers.length ? `
        <div class="adm-subcard">
          <div class="adm-subcard-head"><strong>Локальные тестовые пользователи этого браузера (${localUsers.length})</strong></div>
          <div id="admLocalUsersWrap">${renderLocalUsersBlock(localUsers)}</div>
        </div>
      ` : ''}
    `;
    return;
  }

  host.innerHTML = '<p class="adm-muted">Загружаю пользователей из Supabase...</p>';
  try {
    setStatus('Загрузка пользователей...', 'busy');
    let allUsers = [];
    let page = 1;
    while (true) {
      const data = await sbAdminRequest(`/auth/v1/admin/users?page=${page}&per_page=1000`);
      const batch = (data && Array.isArray(data.users)) ? data.users : [];
      allUsers = allUsers.concat(batch);
      if (batch.length < 1000) break;
      page += 1;
    }
    allUsers.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));

    const progressMap = {};
    const enrollMap = {};
    try {
      const progRows = await sbAdminRequest('/rest/v1/course_progress?select=user_id,course_id,lesson_num');
      if (Array.isArray(progRows)) {
        progRows.forEach(r => {
          if (!r || !r.user_id) return;
          if (!progressMap[r.user_id]) progressMap[r.user_id] = new Set();
          progressMap[r.user_id].add(`${r.course_id || 'course-04kv'}:${r.lesson_num}`);
        });
      }
    } catch (e) {}

    try {
      const enrRows = await sbAdminRequest('/rest/v1/enrollments?select=user_id,course_id,status');
      if (Array.isArray(enrRows)) {
        enrRows.forEach(r => {
          if (!r || !r.user_id) return;
          if (!enrollMap[r.user_id]) enrollMap[r.user_id] = [];
          enrollMap[r.user_id].push(`${r.course_id} (${r.status})`);
        });
      }
    } catch (e) {}

    usersCache = { users: allUsers, progressMap, enrollMap, query: usersCache.query || '' };
    setStatus('Пользователи загружены', 'ok');
    renderUsersListHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    host.innerHTML = `
      <div class="adm-head-row">
        <div><h2>Пользователи</h2></div>
        <button class="btn outline sm" type="button" onclick="clearSbAdminCfg()">Сменить ключ Supabase</button>
      </div>
      <div class="adm-subcard">
        <p style="color:#ff7b72;margin-bottom:10px;">${escapeHtml(e.message)}</p>
        <p class="adm-muted">Проверьте, что указан именно <strong>service_role / Secret key</strong> (а не публичный <code>sb_publishable_...</code>).</p>
      </div>
    `;
  }
}

function renderLocalUsersBlock(localUsers) {
  return localUsers.map(u => {
    const devs = getUserDevices(u);
    return `
      <div class="adm-item-row" style="margin-bottom:8px;">
        <div class="adm-item-info">
          <div class="adm-item-title">${escapeHtml(u.email)} <span class="adm-badge">Локальный</span></div>
          <div class="adm-item-meta">
            <span>Имя: ${escapeHtml((u.user_metadata && u.user_metadata.full_name) || '—')}</span>
            <span>Устройств: ${devs.length} / 5</span>
          </div>
        </div>
        <div class="adm-item-actions">
          <button class="adm-danger-btn" type="button" data-email="${escapeHtml(u.email)}" onclick="deleteLocalFallbackUser(this.dataset.email)">Удалить</button>
        </div>
      </div>
    `;
  }).join('');
}

function filterUsersList(val) {
  usersCache.query = String(val || '');
  renderUsersCardsOnly();
}

function renderUsersListHtml() {
  const host = document.getElementById('admMain');
  const users = usersCache.users || [];
  const totalDevices = users.reduce((acc, u) => acc + getUserDevices(u).length, 0);
  const confirmedCount = users.filter(u => Boolean(u.email_confirmed_at || u.confirmed_at)).length;
  const activeProgressCount = users.filter(u => {
    const set = usersCache.progressMap[u.id];
    return set && set.size > 0;
  }).length;
  const localUsers = getLocalFallbackUsers();

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Пользователи (${users.length})</h2>
        <p class="adm-muted">Учётные записи из Supabase Auth, активные устройства (лимит 5) и прогресс обучения.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn outline sm" type="button" onclick="renderUsersTab()">↻ Обновить</button>
        <button class="btn outline sm" type="button" onclick="clearSbAdminCfg()">Отключить ключ</button>
      </div>
    </div>

    <div class="adm-stats-grid">
      <div class="adm-stat-card">
        <div class="adm-stat-val">${users.length}</div>
        <div class="adm-stat-label">Всего пользователей</div>
      </div>
      <div class="adm-stat-card">
        <div class="adm-stat-val">${totalDevices}</div>
        <div class="adm-stat-label">Активных устройств</div>
      </div>
      <div class="adm-stat-card">
        <div class="adm-stat-val">${confirmedCount}</div>
        <div class="adm-stat-label">Подтверждённых email</div>
      </div>
      <div class="adm-stat-card">
        <div class="adm-stat-val">${activeProgressCount}</div>
        <div class="adm-stat-label">Проходят курс (с прогрессом)</div>
      </div>
    </div>

    <div class="adm-field">
      <input class="adm-input" id="admUserSearch" type="search" value="${escapeHtml(usersCache.query || '')}" oninput="filterUsersList(this.value)" placeholder="Поиск по логину (email), имени, ID или названию устройства...">
    </div>

    <div id="admUsersCards"></div>

    ${localUsers.length ? `
      <div class="adm-subcard" style="margin-top:22px;">
        <div class="adm-subcard-head"><strong>Локальные тестовые пользователи этого браузера (${localUsers.length})</strong></div>
        <div id="admLocalUsersWrap">${renderLocalUsersBlock(localUsers)}</div>
      </div>
    ` : ''}
  `;
  renderUsersCardsOnly();
}

function renderUsersCardsOnly() {
  const wrap = document.getElementById('admUsersCards');
  if (!wrap) return;
  const q = (usersCache.query || '').trim().toLowerCase();
  const filtered = (usersCache.users || []).filter(u => {
    if (!q) return true;
    const name = (u.user_metadata && u.user_metadata.full_name) || '';
    const devs = getUserDevices(u).map(d => d.label || '').join(' ');
    return `${u.email || ''} ${name} ${u.id || ''} ${devs}`.toLowerCase().includes(q);
  });

  if (!filtered.length) {
    wrap.innerHTML = '<div class="adm-subcard"><p class="adm-muted">Пользователи по вашему запросу не найдены.</p></div>';
    return;
  }

  wrap.innerHTML = filtered.map((u, uIdx) => {
    const name = (u.user_metadata && u.user_metadata.full_name) || 'Без имени';
    const confirmed = Boolean(u.email_confirmed_at || u.confirmed_at);
    const devs = getUserDevices(u);
    const progSet = usersCache.progressMap[u.id];
    const progCount = progSet ? progSet.size : 0;
    const enrolls = usersCache.enrollMap[u.id] || [];

    return `
      <div class="adm-subcard" data-user-id="${escapeHtml(u.id)}">
        <div class="adm-subcard-head" style="flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:15.5px;color:var(--ink);">${escapeHtml(u.email || 'Без email')}</strong>
            <span class="adm-badge ${confirmed ? 'ok' : 'draft'}">${confirmed ? 'Подтверждён' : 'Не подтверждён'}</span>
            <span class="adm-badge ice">Устройств: ${devs.length} / 5</span>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn outline sm" type="button" data-uidx="${uIdx}" onclick="togglePassReset(this.dataset.uidx)">Сменить пароль</button>
            ${devs.length ? `<button class="btn outline sm" type="button" data-uid="${escapeHtml(u.id)}" onclick="clearUserDevices(this.dataset.uid)">Сбросить устройства</button>` : ''}
            <button class="adm-danger-btn" type="button" data-uid="${escapeHtml(u.id)}" data-label="${escapeHtml(u.email || u.id)}" onclick="deleteSupabaseUser(this.dataset.uid, this.dataset.label)">Удалить</button>
          </div>
        </div>

        <div class="adm-user-meta-grid">
          <div class="adm-user-meta-item">
            <small>Имя</small>
            <span>${escapeHtml(name)}</span>
          </div>
          <div class="adm-user-meta-item">
            <small>Пароль</small>
            <span style="color:var(--ink-muted);">Скрыт (bcrypt-хеш Supabase)</span>
          </div>
          <div class="adm-user-meta-item">
            <small>Прогресс по курсу</small>
            <span>${progCount} тем пройдено</span>
          </div>
          <div class="adm-user-meta-item">
            <small>Дата регистрации</small>
            <span>${escapeHtml(fmtUserDate(u.created_at))}</span>
          </div>
          <div class="adm-user-meta-item">
            <small>Последний вход</small>
            <span>${escapeHtml(fmtUserDate(u.last_sign_in_at))}</span>
          </div>
          <div class="adm-user-meta-item">
            <small>ID / Доступы</small>
            <span title="${escapeHtml(u.id)}">${escapeHtml((u.id || '').slice(0, 12))}… · ${enrolls.length ? escapeHtml(enrolls.join(', ')) : 'Базовый доступ'}</span>
          </div>
        </div>

        <div class="adm-device-list">
          ${devs.length ? devs.map(d => `
            <span class="adm-device-chip" title="Добавлено: ${escapeHtml(fmtUserDate(d.addedAt))} · Вход: ${escapeHtml(fmtUserDate(d.lastSeen))}">
              <strong>${escapeHtml(d.label || 'Устройство')}</strong>
              <span>(${escapeHtml(fmtUserDate(d.lastSeen))})</span>
              <button class="adm-device-del" type="button" title="Отвязать это устройство" data-uid="${escapeHtml(u.id)}" data-did="${escapeHtml(d.id)}" onclick="removeUserDevice(this.dataset.uid, this.dataset.did)">×</button>
            </span>
          `).join('') : '<span class="adm-muted" style="font-size:12.5px;">Активные устройства ещё не зафиксированы</span>'}
        </div>

        <div class="adm-inline-form" id="passForm_${uIdx}" style="display:none;">
          <input class="adm-input" id="newPass_${uIdx}" type="text" placeholder="Новый пароль (минимум 6 символов)" style="max-width:280px;">
          <button class="btn sm" type="button" data-uid="${escapeHtml(u.id)}" data-uidx="${uIdx}" onclick="submitNewUserPassword(this.dataset.uid, this.dataset.uidx)">Сохранить пароль</button>
          <button class="btn outline sm" type="button" data-uidx="${uIdx}" onclick="togglePassReset(this.dataset.uidx)">Отмена</button>
        </div>
      </div>
    `;
  }).join('');
}

function togglePassReset(uIdx) {
  const el = document.getElementById('passForm_' + uIdx);
  if (!el) return;
  el.style.display = el.style.display === 'none' ? 'flex' : 'none';
}

async function submitNewUserPassword(userId, uIdx) {
  const inp = document.getElementById('newPass_' + uIdx);
  const password = inp ? inp.value.trim() : '';
  if (password.length < 6) {
    alert('Пароль должен содержать минимум 6 символов.');
    return;
  }
  try {
    setStatus('Обновляю пароль...', 'busy');
    await sbAdminRequest(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: JSON.stringify({ password })
    });
    setStatus('Пароль обновлён', 'ok');
    showToast('Новый пароль установлен');
    togglePassReset(uIdx);
    if (inp) inp.value = '';
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

async function removeUserDevice(userId, deviceId) {
  const u = (usersCache.users || []).find(x => x.id === userId);
  if (!u) return;
  const nextDevices = getUserDevices(u).filter(d => d.id !== deviceId);
  try {
    setStatus('Отвязываю устройство...', 'busy');
    const updated = await sbAdminRequest(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: JSON.stringify({ user_metadata: { ...(u.user_metadata || {}), active_devices: nextDevices } })
    });
    if (updated && updated.id) {
      const idx = usersCache.users.findIndex(x => x.id === userId);
      if (idx >= 0) usersCache.users[idx] = updated;
    } else {
      u.user_metadata = { ...(u.user_metadata || {}), active_devices: nextDevices };
    }
    setStatus('Устройство отвязано', 'ok');
    showToast('Устройство удалено из аккаунта');
    renderUsersListHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

async function clearUserDevices(userId) {
  if (!confirm('Сбросить все активные устройства этого пользователя?')) return;
  const u = (usersCache.users || []).find(x => x.id === userId);
  if (!u) return;
  try {
    setStatus('Сбрасываю устройства...', 'busy');
    const updated = await sbAdminRequest(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: JSON.stringify({ user_metadata: { ...(u.user_metadata || {}), active_devices: [] } })
    });
    if (updated && updated.id) {
      const idx = usersCache.users.findIndex(x => x.id === userId);
      if (idx >= 0) usersCache.users[idx] = updated;
    } else {
      u.user_metadata = { ...(u.user_metadata || {}), active_devices: [] };
    }
    setStatus('Устройства сброшены', 'ok');
    showToast('Все устройства отвязаны');
    renderUsersListHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

async function deleteSupabaseUser(userId, label) {
  if (!confirm(`Удалить пользователя ${label}? Это действие необратимо.`)) return;
  try {
    setStatus('Удаляю пользователя...', 'busy');
    await sbAdminRequest(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
    usersCache.users = (usersCache.users || []).filter(x => x.id !== userId);
    setStatus('Пользователь удалён', 'ok');
    showToast('Пользователь удалён');
    renderUsersListHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

// ==================== 10. ЗАЯВКИ (SUPABASE CRM) ====================
let leadsCache = { items: [], statusFilter: 'all', query: '' };

const LEAD_STATUS_LABELS = {
  new: 'Новая',
  in_progress: 'В работе',
  done: 'Завершена',
  archived: 'Архив'
};

function saveSbAdminCfgFromLeads() {
  const urlEl = document.getElementById('sbAdminUrlLeads');
  const keyEl = document.getElementById('sbAdminKeyLeads');
  const url = (urlEl ? urlEl.value : '').trim().replace(/\/+$/, '');
  const serviceKey = (keyEl ? keyEl.value : '').trim();
  if (!url || !serviceKey) {
    alert('Укажите URL проекта Supabase и ключ service_role / Secret.');
    return;
  }
  localStorage.setItem(SB_ADMIN_STORE_KEY, JSON.stringify({ url, serviceKey }));
  showToast('Ключ Supabase сохранён в этом браузере');
  renderLeadsTab();
}

async function renderLeadsTab() {
  const host = document.getElementById('admMain');
  const cfg = getSbAdminCfg();

  if (!cfg.serviceKey) {
    host.innerHTML = `
      <div class="adm-head-row">
        <div>
          <h2>Заявки с сайта</h2>
          <p class="adm-muted">Заявки из формы на сайте и конструктора ТЗ (<code>contact.html</code>), сохранённые в Supabase.</p>
        </div>
      </div>
      <div class="adm-subcard">
        <div class="adm-subcard-head"><strong>Подключение к Supabase CRM</strong></div>
        <p class="adm-muted" style="margin-bottom:14px;">
          Для чтения заявок и смены статусов введите секретный ключ <code>service_role</code> (или <code>sb_secret_...</code>) — он сохранится только в вашем браузере.
        </p>
        <div class="adm-grid-2">
          <div class="adm-field">
            <label class="adm-label" for="sbAdminUrlLeads">URL проекта Supabase</label>
            <input class="adm-input" id="sbAdminUrlLeads" value="${escapeHtml(cfg.url)}">
          </div>
          <div class="adm-field">
            <label class="adm-label" for="sbAdminKeyLeads">Ключ service_role / Secret key</label>
            <input class="adm-input" id="sbAdminKeyLeads" type="password" placeholder="eyJ... или sb_secret_...">
          </div>
        </div>
        <button class="btn" type="button" onclick="saveSbAdminCfgFromLeads()">Подключить и загрузить заявки</button>
      </div>
    `;
    return;
  }

  host.innerHTML = '<p class="adm-muted">Загружаю заявки из Supabase...</p>';
  try {
    setStatus('Загрузка заявок...', 'busy');
    const rows = await sbAdminRequest('/rest/v1/project_leads?select=*&order=created_at.desc&limit=200');
    leadsCache.items = Array.isArray(rows) ? rows : [];
    setStatus('Заявки загружены', 'ok');
    renderLeadsViewHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    host.innerHTML = `
      <div class="adm-head-row">
        <div><h2>Заявки с сайта</h2></div>
        <button class="btn outline sm" type="button" onclick="renderLeadsTab()">↻ Повторить</button>
      </div>
      <div class="adm-subcard">
        <p style="color:#ff7b72;margin-bottom:10px;">${escapeHtml(e.message)}</p>
        <p class="adm-muted">
          Если таблица <code>project_leads</code> ещё не создана, откройте <strong>Supabase Dashboard → SQL Editor</strong> и выполните SQL-скрипт из файла <code>supabase/project_leads.sql</code> (инструкция в <code>supabase/README_SETUP.md</code>).
        </p>
      </div>
    `;
  }
}

function setLeadsStatusFilter(st) {
  leadsCache.statusFilter = st || 'all';
  renderLeadsViewHtml();
}

function filterLeadsQuery(q) {
  leadsCache.query = String(q || '');
  renderLeadsCardsOnly();
}

function renderLeadsViewHtml() {
  const host = document.getElementById('admMain');
  const all = leadsCache.items || [];
  const cntNew = all.filter(x => x.status === 'new').length;
  const cntWork = all.filter(x => x.status === 'in_progress').length;
  const cntDone = all.filter(x => x.status === 'done').length;

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Заявки с сайта (${all.length})</h2>
        <p class="adm-muted">Все обращения из конструктора ТЗ на странице контактов.</p>
      </div>
      <div class="adm-inline-actions">
        <button class="btn outline sm" type="button" onclick="renderLeadsTab()">↻ Обновить</button>
      </div>
    </div>

    <div class="adm-stats-grid">
      <div class="adm-stat-card"><span class="adm-stat-val">${all.length}</span><span class="adm-stat-label">Всего заявок</span></div>
      <div class="adm-stat-card"><span class="adm-stat-val" style="color:#E0BE8B;">${cntNew}</span><span class="adm-stat-label">Новых</span></div>
      <div class="adm-stat-card"><span class="adm-stat-val" style="color:#58A6FF;">${cntWork}</span><span class="adm-stat-label">В работе</span></div>
      <div class="adm-stat-card"><span class="adm-stat-val" style="color:#3FB950;">${cntDone}</span><span class="adm-stat-label">Завершено</span></div>
    </div>

    <div class="adm-subcard" style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;">
      <div class="adm-inline-actions" style="flex-wrap:wrap;">
        ${['all', 'new', 'in_progress', 'done', 'archived'].map(st => {
          const label = st === 'all' ? 'Все' : (LEAD_STATUS_LABELS[st] || st);
          const active = leadsCache.statusFilter === st ? 'btn sm' : 'btn outline sm';
          return `<button type="button" class="${active}" onclick="setLeadsStatusFilter('${st}')">${label}</button>`;
        }).join('')}
      </div>
      <input class="adm-input" style="max-width:280px;" type="search" placeholder="Поиск по имени, контакту, объекту..." value="${escapeHtml(leadsCache.query)}" oninput="filterLeadsQuery(this.value)">
    </div>

    <div id="admLeadsListHost"></div>
  `;
  renderLeadsCardsOnly();
}

function renderLeadsCardsOnly() {
  const host = document.getElementById('admLeadsListHost');
  if (!host) return;
  const q = (leadsCache.query || '').trim().toLowerCase();
  const st = leadsCache.statusFilter || 'all';

  const list = (leadsCache.items || []).filter(item => {
    if (st !== 'all' && item.status !== st) return false;
    if (!q) return true;
    const hay = [item.client_name, item.client_contact, item.obj_type, item.note, item.cad, (item.sections || []).join(' ')].join(' ').toLowerCase();
    return hay.includes(q);
  });

  if (!list.length) {
    host.innerHTML = '<div class="adm-subcard"><p class="adm-muted">Заявок по выбранному фильтру пока нет.</p></div>';
    return;
  }

  host.innerHTML = list.map(item => {
    const dt = item.created_at ? new Date(item.created_at).toLocaleString('ru-RU') : '—';
    const secs = Array.isArray(item.sections) ? item.sections.join(', ') : '';
    const stLabel = LEAD_STATUS_LABELS[item.status] || item.status || 'Новая';
    return `
      <div class="adm-subcard" style="margin-bottom:12px;">
        <div class="adm-head-row" style="margin-bottom:10px;">
          <div>
            <strong>${escapeHtml(item.client_name || 'Без имени')}</strong>
            <span style="color:#E0BE8B;margin-left:10px;font-family:monospace;">${escapeHtml(item.client_contact || '—')}</span>
            <span class="adm-badge" style="margin-left:8px;">${escapeHtml(stLabel)}</span>
          </div>
          <span class="adm-muted" style="font-size:12px;">${escapeHtml(dt)}</span>
        </div>

        <div class="adm-item-meta" style="margin-bottom:10px;flex-wrap:wrap;gap:10px;">
          <span>Объект: <strong>${escapeHtml(item.obj_type || '—')}</strong></span>
          <span>Разделы: <strong>${escapeHtml(secs || '—')}</strong></span>
          <span>Площадь: <strong>${escapeHtml(item.area || '—')}</strong></span>
          <span>Мощность: <strong>${escapeHtml(item.power || '—')}</strong></span>
          <span>Среда: <strong>${escapeHtml(item.cad || '—')}</strong></span>
        </div>

        ${item.note ? `<p style="font-size:13px;color:#c9d1d9;margin-bottom:10px;"><strong>Задачи:</strong> ${escapeHtml(item.note)}</p>` : ''}

        <div class="adm-inline-actions" style="flex-wrap:wrap;justify-content:space-between;">
          <div class="adm-inline-actions">
            <select class="adm-input" style="width:auto;padding:6px 10px;font-size:12.5px;" data-id="${escapeHtml(item.id)}" onchange="updateLeadStatus(this.dataset.id, this.value)">
              ${Object.entries(LEAD_STATUS_LABELS).map(([k, v]) => `<option value="${k}" ${item.status === k ? 'selected' : ''}>${v}</option>`).join('')}
            </select>
            <button class="btn outline sm" type="button" data-id="${escapeHtml(item.id)}" onclick="copyLeadMessage(this.dataset.id)">Скопировать ТЗ</button>
          </div>
          <button class="adm-danger-btn" type="button" data-id="${escapeHtml(item.id)}" onclick="deleteLead(this.dataset.id)">Удалить</button>
        </div>
      </div>
    `;
  }).join('');
}

async function updateLeadStatus(id, nextStatus) {
  try {
    setStatus('Обновляю статус...', 'busy');
    await sbAdminRequest(`/rest/v1/project_leads?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus })
    });
    const row = (leadsCache.items || []).find(x => x.id === id);
    if (row) row.status = nextStatus;
    setStatus('Статус обновлён', 'ok');
    showToast('Статус заявки обновлён');
    renderLeadsViewHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    alert(e.message);
  }
}

function copyLeadMessage(id) {
  const row = (leadsCache.items || []).find(x => x.id === id);
  if (!row) return;
  const text = row.message || [row.client_name, row.client_contact, row.obj_type, row.note].filter(Boolean).join('\n');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast('Текст заявки скопирован'));
  }
}

async function deleteLead(id) {
  if (!confirm('Удалить эту заявку из базы?')) return;
  try {
    setStatus('Удаляю заявку...', 'busy');
    await sbAdminRequest(`/rest/v1/project_leads?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
    leadsCache.items = (leadsCache.items || []).filter(x => x.id !== id);
    setStatus('Заявка удалена', 'ok');
    showToast('Заявка удалена');
    renderLeadsViewHtml();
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
