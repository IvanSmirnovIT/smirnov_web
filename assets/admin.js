// Инженерная CMS smirnovbim.ru — управление контентом, блогом, медиа, заявками и пользователями
// Работает поверх GitHub Contents/Actions API и серверного прокси Supabase (admin-proxy).
// Секреты никогда не хранятся в коде: токен администратора хранится только в localStorage / sessionStorage браузера.

const STORE_KEY = 'smirnovbim_admin_auth_v1';
const DRAFT_STORE_KEY = 'smirnovbim_post_drafts_v1';
const IMG_OPT_STORE_KEY = 'smirnovbim_img_opt_v1';
const SB_LEGACY_STORE_KEY = 'smirnovbim_supabase_admin_v1';
const SB_LOCAL_USERS_KEY = 'smirnov_local_users_v1';
const BRANCH = 'main';
const MAX_DEVICES = 5;

const POST_CATS = ['Статья', 'Разбор ошибок', 'BIM-практика', 'Нормативная база', 'Новости', 'Видео'];
const QUICK_POST_TAGS = ['0,4 кВ', 'ПУЭ-7', 'ГОСТ', 'СП 256', 'Revit MEP', 'ЭОМ', 'НКУ', 'УЗО', 'ДСУП', 'Заземление', 'АСУЗ', 'АХП'];
const ENG_SYMBOLS = ['Δ', 'ΔU%', 'φ', 'cos φ', 'sin φ', '√3', 'Ω', 'мм²', 'кВт', 'кВ·А', 'кА', 'η', 'ρ', '≤', '≥', '±', '≈', '×', '·', '°C', '«»', '—'];

const TRANSLIT = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya'
};

// Защитные фолбэки на случай автономной загрузки без blog-common.js
if (typeof window.escapeHtml !== 'function') {
  window.escapeHtml = function fallbackEscapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  };
}
if (typeof window.stripHtml !== 'function') {
  window.stripHtml = function fallbackStripHtml(html) {
    return String(html || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  };
}
if (typeof window.formatDate !== 'function') {
  const MONTHS_FALLBACK = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  window.formatDate = function fallbackFormatDate(iso) {
    const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    return `${parseInt(m[3], 10)} ${MONTHS_FALLBACK[parseInt(m[2], 10) - 1] || ''} ${m[1]}`;
  };
}

// ==================== ГЛОБАЛЬНОЕ СОСТОЯНИЕ ====================
let auth = null; // { repo, token, storageMode }
let activeTab = 'dashboard';
let isDirty = false;
let suppressDirtyTrack = false;

let editingPost = null; // { isNew, path, sha, slugLocked, viewMode, sourceMode, showSymbols, data }
let editingPfIdx = null;

const dataCache = {}; // filePath -> { sha, data }
const localImgPreview = {}; // 'assets/uploads/...' -> dataUrl
let postsListCache = []; // [{ path, name, sha, data }]
let uploadsListCache = []; // [{ name, path, sha, size }]
let lastCompressionNote = '';

const connState = {
  gh: {
    status: 'idle',
    rateRemaining: null,
    rateLimit: null,
    lastCommit: null, // { sha, shortSha, message, date, author, url }
    workflow: null, // { status, conclusion, name, updatedAt, url }
    error: ''
  },
  sb: {
    status: 'idle',
    latencyMs: null,
    configured: false,
    error: ''
  }
};

// Фильтры и сортировки списков
const uiFilters = {
  posts: { query: '', category: 'all', status: 'all', sort: 'date_desc' },
  portfolio: { query: '', section: 'all', sort: 'order' },
  services: { query: '' },
  faq: { query: '' },
  texts: { query: '' },
  media: { query: '', sort: 'newest' },
  courses: { lessonQuery: '', moduleFilter: 'all', statusFilter: 'all' },
  videos: { query: '', status: 'all' },
  library: { query: '', category: 'all' }
};

// ==================== БАЗОВЫЕ УТИЛИТЫ ====================
function toBase64Utf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function fromBase64Utf8(b64) {
  const bin = atob(String(b64 || '').replace(/\s+/g, ''));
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
  return lat.replace(/[^a-z0-9\-_]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '').slice(0, 76).replace(/-+$/, '');
}

function formatKb(bytes) {
  const kb = Math.max(1, Math.round((Number(bytes) || 0) / 1024));
  return kb >= 1024 ? (kb / 1024).toFixed(2).replace('.', ',') + ' МБ' : kb.toLocaleString('ru-RU') + ' КБ';
}

function fmtDateTimeRu(iso) {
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

function copyToClipboardSafe(text, toastMsg) {
  const val = String(text == null ? '' : text);
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(val).then(() => {
      if (toastMsg) showToast(toastMsg, { type: 'ok' });
    }).catch(() => fallbackCopyExec(val, toastMsg));
  }
  fallbackCopyExec(val, toastMsg);
  return Promise.resolve();
}

function fallbackCopyExec(val, toastMsg) {
  const ta = document.createElement('textarea');
  ta.value = val;
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (e) {}
  ta.remove();
  if (toastMsg) showToast(toastMsg, { type: 'ok' });
}

function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function imgDisplaySrc(relPath) {
  const s = String(relPath || '').trim().replace(/^\/+/, '');
  if (!s) return '';
  if (/^https?:\/\//i.test(s) || /^data:/i.test(s)) return s;
  if (localImgPreview[s]) return localImgPreview[s];
  if (auth) return `https://raw.githubusercontent.com/${auth.repo}/${BRANCH}/${s}`;
  return s;
}

function updateNavCount(tabId, value, hasAlert) {
  const el = document.querySelector(`[data-nav-count="${tabId}"]`);
  if (!el) return;
  el.textContent = value !== undefined && value !== null && value !== '' ? String(value) : '';
  el.classList.toggle('has-new', Boolean(hasAlert));
}

// ==================== СТАТУС, ТОСТЫ И МОДАЛЬНЫЕ ОКНА ====================
function setStatus(text, type) {
  const el = document.getElementById('admStatus');
  if (!el) return;
  el.style.display = text ? '' : 'none';
  el.textContent = text || '';
  el.className = 'adm-status' + (type ? ' ' + type : '');
}

function showToast(msg, opts = {}) {
  const stack = document.getElementById('admToastStack');
  if (!stack) return;
  const type = opts.type || 'ok';
  const duration = Number(opts.duration) || (type === 'err' ? 5200 : 3400);

  while (stack.children.length >= 4) {
    stack.firstElementChild.remove();
  }

  const item = document.createElement('div');
  item.className = `adm-toast-item is-${type}`;
  item.innerHTML = `
    <div>
      <div>${escapeHtml(msg)}</div>
      ${opts.sub ? `<span class="adm-toast-sub">${escapeHtml(opts.sub)}</span>` : ''}
    </div>
    <button class="adm-toast-close" type="button" aria-label="Закрыть">✕</button>
  `;
  const closeBtn = item.querySelector('.adm-toast-close');
  let removed = false;
  const removeSelf = () => {
    if (removed) return;
    removed = true;
    item.remove();
  };
  closeBtn.addEventListener('click', removeSelf);
  stack.appendChild(item);
  setTimeout(removeSelf, duration);
}

let activeModalResolver = null;

function openAdmModal({ title, html, footHtml, wide = false, onMount }) {
  const backdrop = document.getElementById('admModalBackdrop');
  const card = document.getElementById('admModalCard');
  const titleEl = document.getElementById('admModalTitle');
  const bodyEl = document.getElementById('admModalBody');
  const footEl = document.getElementById('admModalFoot');
  if (!backdrop || !card || !titleEl || !bodyEl || !footEl) return Promise.resolve(false);

  if (activeModalResolver) {
    const prev = activeModalResolver;
    activeModalResolver = null;
    prev(false);
  }

  card.classList.toggle('is-wide', Boolean(wide));
  titleEl.textContent = title || 'Окно';
  bodyEl.innerHTML = html || '';
  footEl.innerHTML = footHtml || '';
  backdrop.style.display = 'flex';

  return new Promise(resolve => {
    activeModalResolver = resolve;
    if (typeof onMount === 'function') {
      setTimeout(() => onMount(bodyEl, footEl), 15);
    } else {
      setTimeout(() => {
        const primary = footEl.querySelector('[data-modal-focus="1"]') || footEl.querySelector('button');
        if (primary) primary.focus();
      }, 15);
    }
  });
}

function closeAdmModal(result) {
  const backdrop = document.getElementById('admModalBackdrop');
  if (backdrop) backdrop.style.display = 'none';
  if (activeModalResolver) {
    const resolve = activeModalResolver;
    activeModalResolver = null;
    resolve(result);
  }
}

function confirmModal({ title = 'Подтверждение действия', message = '', html = '', confirmText = 'Подтвердить', cancelText = 'Отмена', danger = false }) {
  const bodyHtml = html || `<p style="color:var(--ink);font-size:14.5px;">${escapeHtml(message)}</p>`;
  const btnClass = danger ? 'adm-danger-btn' : 'btn sm';
  const footHtml = `
    <button class="btn outline sm" type="button" onclick="closeAdmModal(false)">${escapeHtml(cancelText)}</button>
    <button class="${btnClass}" type="button" data-modal-focus="1" onclick="closeAdmModal(true)">${escapeHtml(confirmText)}</button>
  `;
  return openAdmModal({ title, html: bodyHtml, footHtml, wide: false });
}

// ==================== ЗАЩИТА ОТ НЕСОХРАНЁННЫХ ИЗМЕНЕНИЙ И ГОРЯЧИЕ КЛАВИШИ ====================
function isSaveableTab(tab) {
  if (tab === 'posts') return Boolean(editingPost);
  return ['portfolio', 'services', 'faq', 'texts', 'courses', 'videos', 'library', 'contacts'].includes(tab);
}

function updateDirtyUi() {
  const badge = document.getElementById('admDirtyBadge');
  const saveBtn = document.getElementById('admQuickSaveBtn');
  if (badge) badge.style.display = isDirty ? 'inline-flex' : 'none';
  if (saveBtn) {
    const showSave = auth && (isDirty || isSaveableTab(activeTab));
    saveBtn.style.display = showSave ? 'inline-flex' : 'none';
  }
}

function markDirty() {
  if (suppressDirtyTrack || !auth) return;
  if (!isDirty) {
    isDirty = true;
    updateDirtyUi();
  }
}

function clearDirty() {
  isDirty = false;
  updateDirtyUi();
}

async function confirmDiscardIfDirty() {
  if (!isDirty) return true;
  const ok = await confirmModal({
    title: 'Есть несохранённые изменения',
    message: 'В текущем разделе остались несохранённые правки. Перейти без сохранения на GitHub?',
    confirmText: 'Сбросить правки и перейти',
    cancelText: 'Остаться в редакторе',
    danger: true
  });
  if (ok) clearDirty();
  return ok;
}

async function saveActiveContext() {
  if (!auth) return;
  if (activeTab === 'posts' && editingPost) return saveCurrentPost();
  if (activeTab === 'portfolio') return editingPfIdx !== null ? savePortfolioEditor() : savePortfolio();
  if (activeTab === 'services') return saveServices();
  if (activeTab === 'faq') return saveFaq();
  if (activeTab === 'texts') return saveSiteTexts();
  if (activeTab === 'courses') return saveCoursesAndProgram();
  if (activeTab === 'videos') return saveVideos();
  if (activeTab === 'library') return saveLibrary();
  if (activeTab === 'contacts') return saveContacts();
  showToast('В этом разделе изменения применяются мгновенно', { type: 'info' });
}

function toggleAdmSidebar() {
  const sb = document.getElementById('admSidebar');
  const bd = document.getElementById('admSidebarBackdrop');
  const btn = document.getElementById('admMenuToggle');
  if (!sb) return;
  const next = !sb.classList.contains('is-open');
  sb.classList.toggle('is-open', next);
  if (bd) bd.classList.toggle('is-open', next);
  if (btn) btn.setAttribute('aria-expanded', next ? 'true' : 'false');
}

function closeAdmSidebar() {
  const sb = document.getElementById('admSidebar');
  const bd = document.getElementById('admSidebarBackdrop');
  const btn = document.getElementById('admMenuToggle');
  if (sb) sb.classList.remove('is-open');
  if (bd) bd.classList.remove('is-open');
  if (btn) btn.setAttribute('aria-expanded', 'false');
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
  const rem = res.headers.get('x-ratelimit-remaining');
  const lim = res.headers.get('x-ratelimit-limit');
  if (rem !== null) connState.gh.rateRemaining = Number(rem);
  if (lim !== null) connState.gh.rateLimit = Number(lim);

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
  setStatus('Сохранение на GitHub…', 'busy');
  let sha = explicitSha !== undefined ? explicitSha : (dataCache[filePath] ? dataCache[filePath].sha : undefined);
  if (!sha && explicitSha !== null) {
    try {
      const cur = await ghRequest(`/repos/${auth.repo}/contents/${filePath}?ref=${BRANCH}&_=${Date.now()}`);
      if (cur && cur.sha) sha = cur.sha;
    } catch (e) {}
  }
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
  clearDirty();
  setStatus('Сохранено · идёт сборка GitHub Pages', 'ok');
  showToast('Сохранено в репозиторий GitHub', {
    type: 'ok',
    sub: `${filePath} · публикация Pages ~40–60 сек`
  });
  scheduleWorkflowPoll();
  return res;
}

async function ghDeleteFile(filePath, sha, message) {
  setStatus('Удаление файла…', 'busy');
  await ghRequest(`/repos/${auth.repo}/contents/${filePath}`, {
    method: 'DELETE',
    body: JSON.stringify({ message, sha, branch: BRANCH })
  });
  delete dataCache[filePath];
  setStatus('Удалено · идёт сборка GitHub Pages', 'ok');
  showToast('Файл удалён из репозитория', { type: 'ok', sub: filePath });
  scheduleWorkflowPoll();
}

async function ghListDir(dirPath) {
  try {
    const items = await ghRequest(`/repos/${auth.repo}/contents/${dirPath}?ref=${BRANCH}&_=${Date.now()}`);
    return Array.isArray(items) ? items : [];
  } catch (e) {
    return [];
  }
}

// ==================== ОПТИМИЗАЦИЯ ИЗОБРАЖЕНИЙ НА КЛИЕНТЕ (CANVAS) ====================
function getImgOptSettings() {
  const defaults = { enabled: true, maxDim: 1920, format: 'webp', quality: 0.84 };
  try {
    const saved = JSON.parse(localStorage.getItem(IMG_OPT_STORE_KEY) || 'null');
    if (!saved || typeof saved !== 'object') return defaults;
    return {
      enabled: saved.enabled !== false,
      maxDim: Number.isFinite(Number(saved.maxDim)) ? Number(saved.maxDim) : 1920,
      format: ['webp', 'jpeg', 'original'].includes(saved.format) ? saved.format : 'webp',
      quality: Number.isFinite(Number(saved.quality)) ? Math.min(0.96, Math.max(0.5, Number(saved.quality))) : 0.84
    };
  } catch (e) {
    return defaults;
  }
}

function updateImgOptSetting(key, rawValue) {
  const cur = getImgOptSettings();
  if (key === 'enabled') cur.enabled = Boolean(rawValue);
  else if (key === 'maxDim') cur.maxDim = parseInt(rawValue, 10) || 0;
  else if (key === 'format') cur.format = String(rawValue);
  else if (key === 'quality') cur.quality = parseFloat(rawValue) || 0.84;
  localStorage.setItem(IMG_OPT_STORE_KEY, JSON.stringify(cur));
  showToast('Параметры оптимизации фото сохранены', { type: 'info' });
}

function renderImgOptBarHtml() {
  const cfg = getImgOptSettings();
  return `
    <div class="adm-opt-bar">
      <div class="adm-opt-controls">
        <label class="adm-check" title="Сжимать большие снимки в браузере перед отправкой в репозиторий">
          <input type="checkbox" data-no-dirty="1" ${cfg.enabled ? 'checked' : ''} onchange="updateImgOptSetting('enabled', this.checked)">
          <span><strong>⚡ Автосжатие на клиенте (Canvas)</strong></span>
        </label>
        <select class="adm-select" data-no-dirty="1" aria-label="Максимальный размер стороны" onchange="updateImgOptSetting('maxDim', this.value)">
          <option value="2560" ${cfg.maxDim === 2560 ? 'selected' : ''}>Макс. 2560 px (QHD)</option>
          <option value="1920" ${cfg.maxDim === 1920 ? 'selected' : ''}>Макс. 1920 px (Full HD)</option>
          <option value="1600" ${cfg.maxDim === 1600 ? 'selected' : ''}>Макс. 1600 px</option>
          <option value="1280" ${cfg.maxDim === 1280 ? 'selected' : ''}>Макс. 1280 px</option>
          <option value="0" ${cfg.maxDim === 0 ? 'selected' : ''}>Исходное разрешение</option>
        </select>
        <select class="adm-select" data-no-dirty="1" aria-label="Целевой формат" onchange="updateImgOptSetting('format', this.value)">
          <option value="webp" ${cfg.format === 'webp' ? 'selected' : ''}>WebP (оптимально)</option>
          <option value="jpeg" ${cfg.format === 'jpeg' ? 'selected' : ''}>JPEG</option>
          <option value="original" ${cfg.format === 'original' ? 'selected' : ''}>Исходный формат</option>
        </select>
        <select class="adm-select" data-no-dirty="1" aria-label="Качество сжатия" onchange="updateImgOptSetting('quality', this.value)">
          <option value="0.92" ${Math.abs(cfg.quality - 0.92) < 0.02 ? 'selected' : ''}>Качество 92% (схемы)</option>
          <option value="0.84" ${Math.abs(cfg.quality - 0.84) < 0.02 ? 'selected' : ''}>Качество 84% (баланс)</option>
          <option value="0.76" ${Math.abs(cfg.quality - 0.76) < 0.02 ? 'selected' : ''}>Качество 76% (компактно)</option>
        </select>
      </div>
      <div class="adm-opt-log" id="admOptLastLog">${lastCompressionNote ? escapeHtml(lastCompressionNote) : 'Экономия трафика и ускорение загрузки витрины'}</div>
    </div>
  `;
}

function loadImgFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Не удалось декодировать изображение.'));
    };
    img.src = url;
  });
}

function canvasToBlobAsync(canvas, mime, quality) {
  return new Promise(resolve => {
    canvas.toBlob(blob => resolve(blob), mime, quality);
  });
}

async function optimizeImageClient(file, overrides = {}) {
  const origBytes = file.size || 0;
  const mimeIn = (file.type || '').toLowerCase();
  const cfg = getImgOptSettings();

  // SVG и GIF не растеризуем
  if (!mimeIn.startsWith('image/') || mimeIn.includes('svg') || mimeIn.includes('gif')) {
    return { file, origBytes, newBytes: origBytes, compressed: false, summary: `${formatKb(origBytes)} (без перекодирования)` };
  }
  if (!cfg.enabled && !overrides.forceMime) {
    return { file, origBytes, newBytes: origBytes, compressed: false, summary: `${formatKb(origBytes)} (оригинал)` };
  }

  let img;
  try {
    img = await loadImgFromFile(file);
  } catch (e) {
    return { file, origBytes, newBytes: origBytes, compressed: false, summary: `${formatKb(origBytes)} (оригинал)` };
  }

  const origW = img.naturalWidth || img.width || 1;
  const origH = img.naturalHeight || img.height || 1;
  const maxDim = overrides.maxDim !== undefined ? overrides.maxDim : cfg.maxDim;

  let newW = origW;
  let newH = origH;
  if (maxDim > 0 && (origW > maxDim || origH > maxDim)) {
    const ratio = Math.min(maxDim / origW, maxDim / origH);
    newW = Math.max(1, Math.round(origW * ratio));
    newH = Math.max(1, Math.round(origH * ratio));
  }
  const wasResized = newW !== origW || newH !== origH;

  let targetMime = overrides.forceMime || '';
  if (!targetMime) {
    if (overrides.preserveAlpha) {
      targetMime = cfg.format === 'webp' ? 'image/webp' : 'image/png';
    } else if (cfg.format === 'webp') {
      targetMime = 'image/webp';
    } else if (cfg.format === 'jpeg') {
      targetMime = 'image/jpeg';
    } else {
      targetMime = mimeIn === 'image/png' ? 'image/png' : (mimeIn === 'image/webp' ? 'image/webp' : 'image/jpeg');
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = newW;
  canvas.height = newH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { file, origBytes, newBytes: origBytes, compressed: false, summary: `${formatKb(origBytes)}` };
  }

  if (targetMime === 'image/jpeg') {
    ctx.fillStyle = '#080A0F';
    ctx.fillRect(0, 0, newW, newH);
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, newW, newH);

  const quality = overrides.quality || cfg.quality;
  let blob = await canvasToBlobAsync(canvas, targetMime, quality);

  // Фолбэк, если браузер не поддерживает кодирование WebP и вернул PNG
  if (targetMime === 'image/webp' && (!blob || blob.type !== 'image/webp')) {
    targetMime = overrides.preserveAlpha ? 'image/png' : 'image/jpeg';
    blob = await canvasToBlobAsync(canvas, targetMime, quality);
  }

  if (!blob) {
    return { file, origBytes, newBytes: origBytes, compressed: false, summary: `${formatKb(origBytes)}` };
  }

  // Если файл не уменьшался по разрешению и сжатый вариант оказался тяжелее оригинала — оставляем оригинал
  if (!wasResized && !overrides.forceMime && blob.size >= origBytes * 0.97) {
    return {
      file,
      origBytes,
      newBytes: origBytes,
      origW,
      origH,
      newW: origW,
      newH: origH,
      compressed: false,
      summary: `${formatKb(origBytes)} (${origW}×${origH}, уже оптимизирован)`
    };
  }

  const extMap = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png' };
  const ext = extMap[blob.type] || 'jpg';
  const baseName = (file.name || 'image').replace(/\.[^.]+$/, '');
  const outFile = new File([blob], `${baseName}.${ext}`, { type: blob.type });
  const savedPct = origBytes > 0 ? Math.round((1 - outFile.size / origBytes) * 100) : 0;
  const pctLabel = savedPct > 0 ? `−${savedPct}%` : `${savedPct}%`;
  const fmtUpper = ext.toUpperCase();
  const summary = `Было ${formatKb(origBytes)} → Стало ${formatKb(outFile.size)} (${pctLabel} · ${newW}×${newH} ${fmtUpper})`;

  return {
    file: outFile,
    origBytes,
    newBytes: outFile.size,
    origW,
    origH,
    newW,
    newH,
    compressed: true,
    summary
  };
}

async function ghUploadImage(rawFile, targetPath, optOverrides = {}) {
  if (!rawFile) return '';
  setStatus('Оптимизация и загрузка фото…', 'busy');

  const overrides = { ...optOverrides };
  if (targetPath && /\.jpe?g$/i.test(targetPath)) {
    overrides.forceMime = 'image/jpeg';
  }
  const optRes = await optimizeImageClient(rawFile, overrides);
  const file = optRes.file;
  lastCompressionNote = optRes.summary;
  const logEl = document.getElementById('admOptLastLog');
  if (logEl) logEl.textContent = lastCompressionNote;

  const buf = await file.arrayBuffer();
  const b64 = arrayBufferToBase64(buf);

  let cleanPath = targetPath;
  let existingSha;
  if (!cleanPath) {
    const ext = (file.name.split('.').pop() || 'webp').toLowerCase().replace(/[^a-z0-9]/g, '') || 'webp';
    const base = slugify(file.name.replace(/\.[^.]+$/, '')) || 'image';
    cleanPath = `assets/uploads/${Date.now()}-${base}.${ext}`;
  } else {
    try {
      const ex = await ghRequest(`/repos/${auth.repo}/contents/${cleanPath}?ref=${BRANCH}&_=${Date.now()}`);
      existingSha = ex.sha;
    } catch (e) {}
  }

  const body = {
    message: `Загрузка медиа: ${cleanPath}`,
    content: b64,
    branch: BRANCH
  };
  if (existingSha) body.sha = existingSha;
  await ghRequest(`/repos/${auth.repo}/contents/${cleanPath}`, {
    method: 'PUT',
    body: JSON.stringify(body)
  });

  localImgPreview[cleanPath] = await new Promise(resolve => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.readAsDataURL(file);
  });

  uploadsListCache = []; // сброс кэша медиатеки
  setStatus('Фото загружено ✓', 'ok');
  showToast('Изображение загружено в репозиторий', {
    type: 'ok',
    sub: optRes.summary
  });
  scheduleWorkflowPoll();
  return cleanPath;
}

// ==================== МОДАЛЬНЫЙ ВЫБОР ФОТО ИЗ МЕДИАТЕКИ ====================
async function openMediaPickerModal() {
  setStatus('Загрузка медиатеки…', 'busy');
  let uploads = uploadsListCache;
  if (!uploads.length) {
    const raw = await ghListDir('assets/uploads');
    uploads = raw.filter(f => /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name));
    uploads.sort((a, b) => b.name.localeCompare(a.name));
    uploadsListCache = uploads;
  }
  setStatus('Готово', 'ok');

  let chosenPath = '';
  const html = uploads.length ? `
    <div class="adm-field">
      <input class="adm-input" id="mpSearchInp" type="search" data-no-dirty="1" placeholder="Фильтр по имени файла в assets/uploads/…">
    </div>
    <div class="adm-media-grid" id="mpGrid" style="max-height:420px;overflow-y:auto;padding-right:4px;">
      ${uploads.map(f => `
        <button type="button" class="adm-media-card mp-pick-item" data-path="${escapeHtml(f.path)}" data-name="${escapeHtml(f.name.toLowerCase())}" style="text-align:left;cursor:pointer;">
          <img src="${escapeHtml(imgDisplaySrc(f.path))}" alt="" loading="lazy">
          <div class="adm-media-card-body">
            <div class="adm-media-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
            <div class="adm-media-size">${formatKb(f.size || 0)}</div>
          </div>
        </button>
      `).join('')}
    </div>
  ` : '<p class="adm-muted">В папке <code>assets/uploads/</code> пока нет загруженных изображений.</p>';

  const footHtml = `<button class="btn outline sm" type="button" onclick="closeAdmModal('')">Отмена</button>`;

  const res = await openAdmModal({
    title: `Выбор изображения из медиатеки (${uploads.length})`,
    html,
    footHtml,
    wide: true,
    onMount: (bodyEl) => {
      const inp = bodyEl.querySelector('#mpSearchInp');
      const items = bodyEl.querySelectorAll('.mp-pick-item');
      items.forEach(btn => {
        btn.addEventListener('click', () => {
          chosenPath = btn.getAttribute('data-path') || '';
          closeAdmModal(chosenPath);
        });
      });
      if (inp) {
        inp.focus();
        inp.addEventListener('input', () => {
          const q = inp.value.trim().toLowerCase();
          items.forEach(btn => {
            const nm = btn.getAttribute('data-name') || '';
            btn.style.display = (!q || nm.includes(q)) ? '' : 'none';
          });
        });
      }
    }
  });
  return typeof res === 'string' && res ? res : '';
}

// ==================== SUPABASE ADMIN PROXY ====================
function getSbAdminCfg() {
  const cfg = window.SMIRNOV_AUTH_CONFIG || {};
  const url = String(cfg.url || '').replace(/\/+$/, '');
  const pubKey = String(cfg.key || '').trim();
  return { url, pubKey };
}

async function sbAdminRequest(path, opts = {}) {
  const cfg = getSbAdminCfg();
  if (!cfg.url || !cfg.pubKey) {
    throw new Error('Конфигурация auth-config.js не загружена.');
  }
  if (!auth || !auth.token) {
    throw new Error('Войдите в админ-панель с помощью GitHub Token.');
  }
  const method = (opts.method || 'GET').toUpperCase();
  let bodyObj;
  if (opts.body !== undefined) {
    bodyObj = typeof opts.body === 'string' ? JSON.parse(opts.body) : opts.body;
  }
  const payload = opts.action ? { action: opts.action } : { path, method, body: bodyObj };

  const res = await fetch(cfg.url + '/functions/v1/admin-proxy', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'apikey': cfg.pubKey,
      'Authorization': 'Bearer ' + cfg.pubKey,
      'X-GitHub-Token': auth.token
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) {
    let msg = `Ошибка сервера (${res.status})`;
    try {
      const err = await res.json();
      if (err && (err.error || err.msg || err.message || err.error_description)) {
        msg += ': ' + (err.error || err.msg || err.message || err.error_description);
      }
    } catch (e) {}
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// ==================== ИНДИКАТОРЫ ПОДКЛЮЧЕНИЙ (GITHUB + SUPABASE) ====================
function renderConnectionChips() {
  const ghDot = document.getElementById('admGhDot');
  const ghTxt = document.getElementById('admGhText');
  const sbDot = document.getElementById('admSbDot');
  const sbTxt = document.getElementById('admSbText');

  if (ghDot && ghTxt) {
    const wf = connState.gh.workflow;
    let dotCls = 'adm-conn-dot is-idle';
    let label = `GitHub: ${BRANCH}`;
    if (connState.gh.status === 'err') {
      dotCls = 'adm-conn-dot is-err';
      label = 'GitHub: ошибка API';
    } else if (connState.gh.status === 'ok') {
      if (wf && (wf.status === 'in_progress' || wf.status === 'queued')) {
        dotCls = 'adm-conn-dot is-busy';
        label = `GitHub: ${BRANCH} · Сборка Pages…`;
      } else if (wf && wf.conclusion === 'failure') {
        dotCls = 'adm-conn-dot is-err';
        label = `GitHub: ${BRANCH} · Сбой сборки`;
      } else {
        dotCls = 'adm-conn-dot is-ok';
        const sha = connState.gh.lastCommit ? ` · ${connState.gh.lastCommit.shortSha}` : '';
        label = `GitHub: ${BRANCH}${sha} · Pages ✓`;
      }
    }
    ghDot.className = dotCls;
    ghTxt.textContent = label;
  }

  if (sbDot && sbTxt) {
    let dotCls = 'adm-conn-dot is-idle';
    let label = 'Supabase: проверка…';
    if (connState.sb.status === 'ok') {
      dotCls = 'adm-conn-dot is-ok';
      const newLeads = (leadsCache.items || []).filter(x => x.status === 'new').length;
      label = newLeads > 0 ? `Supabase: Proxy ✓ · Новых заявок: ${newLeads}` : 'Supabase: Admin Proxy ✓';
    } else if (connState.sb.status === 'err') {
      dotCls = 'adm-conn-dot is-err';
      label = 'Supabase: нет связи';
    }
    sbDot.className = dotCls;
    sbTxt.textContent = label;
  }
}

let workflowPollTimer = null;
function scheduleWorkflowPoll() {
  clearTimeout(workflowPollTimer);
  workflowPollTimer = setTimeout(() => {
    if (auth) refreshPortalConnections(false);
  }, 3800);
}

async function refreshPortalConnections(notifyToast) {
  if (!auth) return;

  // 1. GitHub: последний коммит ветки + последний запуск GitHub Actions Pages
  const ghTask = (async () => {
    try {
      const [commitInfo, runsInfo] = await Promise.all([
        ghRequest(`/repos/${auth.repo}/commits/${BRANCH}?_=${Date.now()}`),
        ghRequest(`/repos/${auth.repo}/actions/runs?branch=${BRANCH}&per_page=3&_=${Date.now()}`).catch(() => null)
      ]);
      if (commitInfo && commitInfo.sha) {
        connState.gh.lastCommit = {
          sha: commitInfo.sha,
          shortSha: commitInfo.sha.slice(0, 7),
          message: (commitInfo.commit && commitInfo.commit.message || '').split('\n')[0],
          date: commitInfo.commit && commitInfo.commit.committer && commitInfo.commit.committer.date,
          author: (commitInfo.commit && commitInfo.commit.author && commitInfo.commit.author.name) || 'Admin',
          url: commitInfo.html_url || `https://github.com/${auth.repo}/commit/${commitInfo.sha}`
        };
      }
      const run = runsInfo && Array.isArray(runsInfo.workflow_runs) ? runsInfo.workflow_runs[0] : null;
      if (run) {
        connState.gh.workflow = {
          status: run.status,
          conclusion: run.conclusion,
          name: run.name || 'GitHub Pages',
          updatedAt: run.updated_at || run.created_at,
          url: run.html_url || `https://github.com/${auth.repo}/actions`
        };
        if (run.status === 'in_progress' || run.status === 'queued') {
          scheduleWorkflowPoll();
        }
      }
      connState.gh.status = 'ok';
      connState.gh.error = '';
    } catch (e) {
      connState.gh.status = 'err';
      connState.gh.error = e.message || 'Ошибка GitHub API';
    }
  })();

  // 2. Supabase Admin Proxy: health / leads / users
  const sbTask = (async () => {
    const t0 = performance.now();
    try {
      const health = await sbAdminRequest('', { action: 'health' }).catch(() => null);
      const [leadsRows, usersRes] = await Promise.all([
        sbAdminRequest('/rest/v1/project_leads?select=*&order=created_at.desc&limit=300').catch(() => null),
        sbAdminRequest('/auth/v1/admin/users?page=1&per_page=200').catch(() => null)
      ]);
      connState.sb.latencyMs = Math.round(performance.now() - t0);
      if (Array.isArray(leadsRows)) {
        leadsCache.items = leadsRows;
        const cntNew = leadsRows.filter(x => x.status === 'new').length;
        updateNavCount('leads', cntNew > 0 ? `${cntNew} нов.` : leadsRows.length, cntNew > 0);
      }
      if (usersRes && Array.isArray(usersRes.users)) {
        if (!usersCache.users.length) usersCache.users = usersRes.users;
        updateNavCount('users', usersRes.users.length, false);
      }
      if (health || Array.isArray(leadsRows) || (usersRes && Array.isArray(usersRes.users))) {
        connState.sb.status = 'ok';
        connState.sb.configured = true;
        connState.sb.error = '';
      } else {
        throw new Error('Прокси Supabase не вернул данные.');
      }
    } catch (e) {
      connState.sb.status = 'err';
      connState.sb.error = e.message || 'Ошибка прокси Supabase';
    }
  })();

  await Promise.all([ghTask, sbTask]);
  renderConnectionChips();
  if (notifyToast) {
    showToast('Статус подключений обновлён', {
      type: connState.gh.status === 'ok' ? 'ok' : 'warn',
      sub: connState.gh.workflow
        ? `Pages: ${connState.gh.workflow.status === 'completed' ? (connState.gh.workflow.conclusion || 'ok') : 'идёт сборка'}`
        : undefined
    });
    if (activeTab === 'dashboard') renderDashboardTab(true);
  }
}

// ==================== ВХОД / ВЫХОД ====================
function toggleTokenVisibility() {
  const inp = document.getElementById('tokenInput');
  const btn = document.getElementById('toggleTokenBtn');
  if (!inp || !btn) return;
  const isPass = inp.type === 'password';
  inp.type = isPass ? 'text' : 'password';
  btn.textContent = isPass ? 'Скрыть' : 'Показать';
}

async function loginAdmin() {
  const repo = document.getElementById('repoInput').value.trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '');
  const token = document.getElementById('tokenInput').value.trim();
  const storageModeEl = document.getElementById('storageModeInput');
  const storageMode = storageModeEl ? storageModeEl.value : 'local';
  const errEl = document.getElementById('loginError');
  errEl.style.display = 'none';

  if (!repo || !token) {
    errEl.textContent = 'Укажите репозиторий и персональный ключ доступа GitHub.';
    errEl.style.display = 'block';
    return;
  }

  auth = { repo, token, storageMode };
  const btn = document.getElementById('loginBtn');
  btn.disabled = true;
  btn.textContent = 'Проверка прав доступа…';

  try {
    const info = await ghRequest(`/repos/${repo}`);
    if (info.permissions && info.permissions.push === false) {
      throw new Error('У этого ключа нет прав на запись в репозиторий (необходимо разрешение repo / Contents: Read & write).');
    }
    localStorage.removeItem(STORE_KEY);
    sessionStorage.removeItem(STORE_KEY);
    const targetStore = storageMode === 'session' ? sessionStorage : localStorage;
    targetStore.setItem(STORE_KEY, JSON.stringify({ repo, token, storageMode }));
    openWorkspace();
  } catch (e) {
    auth = null;
    errEl.textContent = e.message;
    errEl.style.display = 'block';
  } finally {
    btn.disabled = false;
    btn.textContent = 'Войти в панель управления';
  }
}

async function logoutAdmin() {
  if (!(await confirmDiscardIfDirty())) return;
  localStorage.removeItem(STORE_KEY);
  sessionStorage.removeItem(STORE_KEY);
  auth = null;
  clearDirty();
  closeAdmSidebar();
  document.getElementById('loginView').style.display = '';
  document.getElementById('appView').style.display = 'none';
  document.getElementById('admLogoutBtn').style.display = 'none';
  document.getElementById('admConnBar').style.display = 'none';
  document.getElementById('admMenuToggle').style.display = 'none';
  const tokenInp = document.getElementById('tokenInput');
  if (tokenInp) tokenInp.value = '';
  setStatus('');
}

function openWorkspace() {
  document.getElementById('loginView').style.display = 'none';
  document.getElementById('appView').style.display = '';
  document.getElementById('admLogoutBtn').style.display = '';
  document.getElementById('admConnBar').style.display = '';
  document.getElementById('admMenuToggle').style.display = '';
  const modeLabel = auth.storageMode === 'session' ? 'сессия' : 'устройство';
  document.getElementById('admRepoLabel').textContent = `${auth.repo} · ${BRANCH} (${modeLabel})`;
  setStatus('Подключено', 'ok');
  refreshPortalConnections(false);
  switchTab(activeTab, true);
}

async function switchTab(tab, skipGuard) {
  if (!skipGuard && !(await confirmDiscardIfDirty())) return;
  closeAdmSidebar();
  activeTab = tab;
  editingPost = null;
  editingPfIdx = null;
  clearDirty();

  document.querySelectorAll('.adm-nav-btn').forEach(b => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  updateDirtyUi();

  const host = document.getElementById('admMain');
  host.innerHTML = '<div class="adm-subcard"><p class="adm-muted">Загрузка данных раздела…</p></div>';
  try {
    if (tab === 'dashboard') await renderDashboardTab();
    else if (tab === 'mediahub') await renderMediaHubTab();
    else if (tab === 'posts') await renderPostsTab();
    else if (tab === 'texts') await renderTextsTab();
    else if (tab === 'media') await renderMediaTab();
    else if (tab === 'portfolio') await renderPortfolioTab();
    else if (tab === 'services') await renderServicesTab();
    else if (tab === 'faq') await renderFaqTab();
    else if (tab === 'library') await renderLibraryTab();
    else if (tab === 'videos') await renderVideosTab();
    else if (tab === 'courses') await renderCoursesTab();
    else if (tab === 'leads') await renderLeadsTab();
    else if (tab === 'users') await renderUsersTab();
    else if (tab === 'contacts') await renderContactsTab();
    else host.innerHTML = '<div class="adm-subcard"><p class="adm-muted">Раздел не найден. Обновите страницу (Ctrl+F5).</p></div>';
  } catch (e) {
    host.innerHTML = `
      <div class="adm-subcard">
        <p style="color:#ff7b72;margin-bottom:10px;">Ошибка загрузки раздела: ${escapeHtml(e && e.message ? e.message : String(e))}</p>
        <button class="btn outline sm" type="button" onclick="switchTab('${escapeHtml(tab)}', true)">↻ Повторить попытку</button>
      </div>
    `;
  }
}

// ==================== 0.5. МЕДИЙНОСТЬ (ПУЛЬТ ПЛОЩАДОК) ====================
const MEDIA_HUB_PATH = 'content/data/media-hub.json';
let mediaHubCache = null;

const DEFAULT_MEDIA_HUB_ITEMS = [
  {
    id: 'telegram-channel',
    icon: '✈️',
    title: 'Telegram-канал (@smirnovbim)',
    handle: '@smirnovbim',
    url: 'https://t.me/smirnovbim',
    studioUrl: 'https://web.telegram.org/a/',
    studioLabel: 'Telegram Web',
    status: 'Автопостинг: статьи + YouTube',
    note: 'Новые статьи сайта и ролики YouTube публикуются автоматически через @smirnovbim_post_bot.'
  },
  {
    id: 'youtube',
    icon: '▶️',
    title: 'YouTube (@smirnovbim)',
    handle: 'UCgciAkrC5RG729tQZUjHa8A',
    url: 'https://www.youtube.com/@smirnovbim',
    studioUrl: 'https://studio.youtube.com/channel/UCgciAkrC5RG729tQZUjHa8A',
    studioLabel: 'Творческая студия',
    status: 'Автоанонс в TG и ВК (каждый час)',
    note: 'Видеолекции и разборы сетей 0,4 кВ. При выходе ролика анонс сам улетает в Telegram и ВКонтакте.'
  },
  {
    id: 'vk-group',
    icon: '🔵',
    title: 'ВКонтакте — группа «ЭОМ»',
    handle: 'club244685267',
    url: 'https://vk.ru/club244685267',
    studioUrl: 'https://id.vk.ru/about/business/go/accounts/606432/apps/55011454/edit',
    studioLabel: 'Кабинет VK ID',
    status: 'Автопостинг: статьи + YouTube',
    note: 'Новые статьи и видео YouTube публикуются автоматически с автообновлением VK_REFRESH_TOKEN.'
  },
  {
    id: 'dzen',
    icon: '✦',
    title: 'Дзен — «СМИРНОВ. Инженер энергетик»',
    handle: 'dzen.ru/smirnovbim',
    url: 'https://dzen.ru/smirnovbim',
    studioUrl: 'https://dzen.ru/profile/editor/smirnovbim',
    studioLabel: 'Дзен Студия',
    status: 'RSS-импорт (zen-rss.xml)',
    note: 'Домен smirnovbim.ru подтверждён, подключена RSS-лента https://smirnovbim.ru/zen-rss.xml.'
  },
  {
    id: 'habr',
    icon: '💻',
    title: 'Хабр',
    handle: 'habr.com',
    url: 'https://habr.com/ru/feed/',
    studioUrl: 'https://habr.com/ru/sandbox/start/',
    studioLabel: 'Написать статью',
    status: 'Кнопка «📋 Для Хабра» в редакторе',
    note: 'В редакторе статьи в админке нажмите «📋 Для Хабра», чтобы скопировать готовый Markdown.'
  },
  {
    id: 'rutube',
    icon: '🎬',
    title: 'RuTube',
    handle: 'channel/14786868',
    url: 'https://rutube.ru/channel/14786868/',
    studioUrl: 'https://studio.rutube.ru/',
    studioLabel: 'RuTube Studio',
    status: 'Резервный видеоархив',
    note: 'Дублирующий архив видеоразборов и лекций.'
  },
  {
    id: 'telegram-personal',
    icon: '💬',
    title: 'Личный Telegram (@Smirnov_officiaI)',
    handle: '@Smirnov_officiaI',
    url: 'https://t.me/Smirnov_officiaI',
    studioUrl: '',
    studioLabel: '',
    status: 'Прямая связь с заказчиками',
    note: 'Контакт для консультаций и приёма заявок по проектированию.'
  },
  {
    id: 'github-autopost',
    icon: '⚙️',
    title: 'GitHub · Конвейер автопостинга',
    handle: 'IvanSmirnovIT/smirnov_web',
    url: 'https://github.com/IvanSmirnovIT/smirnov_web/actions/workflows/autopost.yml',
    studioUrl: 'https://github.com/IvanSmirnovIT/smirnov_web/settings/secrets/actions',
    studioLabel: 'GitHub Secrets',
    status: 'Активен (GitHub Actions)',
    note: 'Логи публикаций, ручная проверка подключений (Run workflow → check) и управление секретами.'
  }
];

async function copyMediaHubText(text, label) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    showToast(`${label || 'Ссылка'} скопирована`);
  } catch (e) {
    showToast('Не удалось скопировать', { type: 'err' });
  }
}

async function renderMediaHubTab(forceReload) {
  const host = document.getElementById('admMain');
  if (!mediaHubCache || forceReload) {
    try {
      const json = await ghGetJson(MEDIA_HUB_PATH);
      mediaHubCache = Array.isArray(json && json.items) ? json.items : JSON.parse(JSON.stringify(DEFAULT_MEDIA_HUB_ITEMS));
    } catch (_) {
      mediaHubCache = JSON.parse(JSON.stringify(DEFAULT_MEDIA_HUB_ITEMS));
    }
  }
  updateNavCount('mediahub', mediaHubCache.length);

  const cardsHtml = mediaHubCache.map((item, idx) => `
    <div class="adm-subcard" style="display:flex;flex-direction:column;justify-content:space-between;gap:12px;margin:0;">
      <div>
        <div style="display:flex;align-items:flex-start;justify-content:space-between;gap:8px;">
          <div style="display:flex;align-items:center;gap:10px;">
            <span style="font-size:22px;line-height:1;">${escapeHtml(item.icon || '🌐')}</span>
            <div>
              <div style="font-weight:600;font-size:15px;color:var(--text,#f0f2f5);">${escapeHtml(item.title || 'Площадка')}</div>
              ${item.handle ? `<div class="adm-muted" style="font-size:12px;">${escapeHtml(item.handle)}</div>` : ''}
            </div>
          </div>
          <div style="display:flex;gap:4px;">
            <button class="btn outline sm" type="button" onclick="openMediaHubEditor(${idx})" title="Редактировать" style="padding:4px 8px;">✎</button>
            <button class="adm-danger-btn" type="button" onclick="deleteMediaHubItem(${idx})" title="Удалить" style="padding:4px 8px;">✕</button>
          </div>
        </div>
        ${item.status ? `<div style="margin-top:10px;"><span class="adm-badge" style="font-size:11.5px;background:rgba(212,175,55,0.14);color:var(--gold,#d4af37);border:1px solid rgba(212,175,55,0.3);padding:3px 8px;border-radius:999px;">${escapeHtml(item.status)}</span></div>` : ''}
        ${item.note ? `<p class="adm-muted" style="font-size:12.5px;margin:10px 0 0;line-height:1.45;">${escapeHtml(item.note)}</p>` : ''}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:8px;border-top:1px solid rgba(255,255,255,0.07);">
        ${item.url ? `<a class="btn sm" href="${escapeHtml(item.url)}" target="_blank" rel="noopener">Открыть ↗</a>` : ''}
        ${item.studioUrl ? `<a class="btn outline sm" href="${escapeHtml(item.studioUrl)}" target="_blank" rel="noopener">${escapeHtml(item.studioLabel || 'Студия')} ↗</a>` : ''}
        ${item.url ? `<button class="btn outline sm" type="button" data-url="${escapeHtml(item.url)}" onclick="copyMediaHubText(this.dataset.url, 'Ссылка')">📋</button>` : ''}
      </div>
    </div>
  `).join('');

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>📡 Медийность — все ваши площадки</h2>
        <p class="adm-muted" style="margin:4px 0 0;font-size:13px;">Быстрый переход во все каналы, студии и конвейер автопостинга в один клик.</p>
      </div>
      <div class="adm-inline-actions">
        <button class="btn outline sm" type="button" onclick="renderMediaHubTab(true)">↻ Обновить</button>
        <button class="btn sm" type="button" onclick="openMediaHubEditor(-1)">+ Добавить площадку</button>
      </div>
    </div>

    <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px;margin-bottom:18px;">
      ${cardsHtml}
    </div>

    <div class="adm-subcard">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
        <div>
          <strong style="font-size:14px;">🔗 RSS-ленты сайта (для Дзена и агрегаторов)</strong>
          <div class="adm-muted" style="font-size:12.5px;margin-top:4px;">Генерируются автоматически при каждой публикации статьи на smirnovbim.ru</div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <a class="btn outline sm" href="https://smirnovbim.ru/zen-rss.xml" target="_blank" rel="noopener">zen-rss.xml ↗</a>
          <button class="btn outline sm" type="button" onclick="copyMediaHubText('https://smirnovbim.ru/zen-rss.xml', 'Ссылка zen-rss.xml')">📋 zen-rss.xml</button>
          <a class="btn outline sm" href="https://smirnovbim.ru/rss.xml" target="_blank" rel="noopener">rss.xml ↗</a>
          <button class="btn outline sm" type="button" onclick="copyMediaHubText('https://smirnovbim.ru/rss.xml', 'Ссылка rss.xml')">📋 rss.xml</button>
        </div>
      </div>
    </div>
  `;
}

function openMediaHubEditor(idx) {
  const isNew = idx < 0;
  const item = isNew
    ? { id: `media-${Date.now()}`, icon: '🌐', title: '', handle: '', url: '', studioUrl: '', studioLabel: 'Кабинет', status: '', note: '' }
    : mediaHubCache[idx];

  const body = `
    <div style="display:grid;gap:12px;">
      <div style="display:grid;grid-template-columns:80px 1fr;gap:10px;">
        <div class="adm-field" style="margin:0;">
          <label class="adm-label" for="mhIcon">Иконка</label>
          <input class="adm-input" id="mhIcon" type="text" value="${escapeHtml(item.icon || '🌐')}">
        </div>
        <div class="adm-field" style="margin:0;">
          <label class="adm-label" for="mhTitle">Название площадки *</label>
          <input class="adm-input" id="mhTitle" type="text" value="${escapeHtml(item.title || '')}" placeholder="Например: Boosty или Telegram-чат">
        </div>
      </div>
      <div class="adm-field" style="margin:0;">
        <label class="adm-label" for="mhUrl">Основная ссылка *</label>
        <input class="adm-input" id="mhUrl" type="url" value="${escapeHtml(item.url || '')}" placeholder="https://...">
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div class="adm-field" style="margin:0;">
          <label class="adm-label" for="mhStudioUrl">Ссылка на студию / кабинет</label>
          <input class="adm-input" id="mhStudioUrl" type="url" value="${escapeHtml(item.studioUrl || '')}" placeholder="https://...">
        </div>
        <div class="adm-field" style="margin:0;">
          <label class="adm-label" for="mhStudioLabel">Подпись кнопки кабинета</label>
          <input class="adm-input" id="mhStudioLabel" type="text" value="${escapeHtml(item.studioLabel || '')}" placeholder="Студия / Кабинет">
        </div>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px;">
        <div class="adm-field" style="margin:0;">
          <label class="adm-label" for="mhHandle">Ник / ID</label>
          <input class="adm-input" id="mhHandle" type="text" value="${escapeHtml(item.handle || '')}" placeholder="@smirnovbim">
        </div>
        <div class="adm-field" style="margin:0;">
          <label class="adm-label" for="mhStatus">Статус / автопостинг</label>
          <input class="adm-input" id="mhStatus" type="text" value="${escapeHtml(item.status || '')}" placeholder="Автопостинг / Ручной">
        </div>
      </div>
      <div class="adm-field" style="margin:0;">
        <label class="adm-label" for="mhNote">Заметка</label>
        <textarea class="adm-textarea" id="mhNote" rows="2" placeholder="Краткое описание роли площадки">${escapeHtml(item.note || '')}</textarea>
      </div>
    </div>
  `;

  openAdmModal({
    title: isNew ? 'Добавить площадку' : `Редактировать: ${item.title}`,
    html: body,
    footHtml: `
      <button class="btn outline sm" type="button" onclick="closeAdmModal(false)">Отмена</button>
      <button class="btn sm" type="button" id="mhSaveBtn" onclick="saveMediaHubItem(${idx})">Сохранить на GitHub</button>
    `
  });
}

async function saveMediaHubItem(idx) {
  const isNew = idx < 0;
  const item = isNew ? {} : (mediaHubCache[idx] || {});
  const title = (document.getElementById('mhTitle').value || '').trim();
  const url = (document.getElementById('mhUrl').value || '').trim();
  if (!title || !url) {
    showToast('Заполните название и основную ссылку', { type: 'err' });
    return;
  }
  const next = {
    id: item.id || `media-${Date.now()}`,
    icon: (document.getElementById('mhIcon').value || '🌐').trim(),
    title,
    handle: (document.getElementById('mhHandle').value || '').trim(),
    url,
    studioUrl: (document.getElementById('mhStudioUrl').value || '').trim(),
    studioLabel: (document.getElementById('mhStudioLabel').value || '').trim(),
    status: (document.getElementById('mhStatus').value || '').trim(),
    note: (document.getElementById('mhNote').value || '').trim()
  };
  const btn = document.getElementById('mhSaveBtn');
  if (btn) btn.disabled = true;
  const updated = [...mediaHubCache];
  if (isNew) updated.push(next);
  else updated[idx] = next;
  try {
    await ghSaveJson(MEDIA_HUB_PATH, { items: updated }, `Медийность: ${isNew ? 'добавлена' : 'обновлена'} площадка ${title}`);
    mediaHubCache = updated;
    closeAdmModal(true);
    showToast('Площадка сохранена');
    renderMediaHubTab(false);
  } catch (e) {
    showToast(e.message || 'Ошибка сохранения', { type: 'err' });
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function deleteMediaHubItem(idx) {
  const item = mediaHubCache[idx];
  if (!item) return;
  const ok = await confirmModal({
    title: 'Удалить площадку из списка?',
    message: `Площадка «${item.title}» будет удалена из вкладки «Медийность».`,
    confirmText: 'Удалить',
    danger: true
  });
  if (!ok) return;
  const updated = mediaHubCache.filter((_, i) => i !== idx);
  try {
    await ghSaveJson(MEDIA_HUB_PATH, { items: updated }, `Медийность: удалена площадка ${item.title}`);
    mediaHubCache = updated;
    showToast('Площадка удалена');
    renderMediaHubTab(false);
  } catch (e) {
    showToast(e.message || 'Ошибка удаления', { type: 'err' });
  }
}

// ==================== 0. ДАШБОРД СОСТОЯНИЯ ПОРТАЛА ====================
const PF_SHOWCASE_SECTIONS = [
  { key: 'ahp', code: '01 · АХП', title: 'Архитектурная подсветка' },
  { key: 'housing', code: '02 · ЭОМ И АСУЗ', title: 'Инженерия жилья' },
  { key: 'special', code: '03 · СПЕЦОБЪЕКТЫ', title: 'Пром. и спецобъекты' },
  { key: 'nku', code: '04 · НКУ И СХЕМЫ', title: 'Щиты и схемотехника' },
  { key: 'grounding', code: '05 · ЗУ И МЗ', title: 'Заземление и молниезащита' }
];

function matchAdminPortfolioSection(c, secKey) {
  const cats = Array.isArray(c && c.category) ? c.category : [];
  if (secKey === 'all') return true;
  if (secKey === 'ahp') return cats.includes('ahp');
  if (secKey === 'special') return cats.includes('special');
  if (secKey === 'nku') return cats.includes('nku');
  if (secKey === 'grounding') return cats.includes('grounding');
  if (secKey === 'housing') {
    return (cats.includes('asuz') || cats.includes('eom') || cats.includes('ss')) &&
      !cats.includes('special') && !cats.includes('ahp');
  }
  return cats.includes(secKey);
}

async function ensurePostsListLoaded(forceRefresh) {
  if (!forceRefresh && postsListCache.length) return postsListCache;
  const files = (await ghListDir('content/posts')).filter(f => f.name.endsWith('.json'));
  const loaded = await Promise.all(files.map(async f => {
    try {
      const obj = (!forceRefresh && dataCache[f.path]) ? dataCache[f.path] : await ghGetJson(f.path);
      return { path: f.path, name: f.name, sha: obj.sha, data: obj.data };
    } catch (e) {
      return null;
    }
  }));
  postsListCache = loaded.filter(Boolean);
  postsListCache.sort((a, b) => String(b.data.date || '').localeCompare(String(a.data.date || '')));
  updateNavCount('posts', postsListCache.length, false);
  return postsListCache;
}

async function getCachedOrFetchJson(path, forceRefresh) {
  if (!forceRefresh && dataCache[path]) return dataCache[path];
  return ghGetJson(path);
}

function jumpPortfolioSectionFromDash(secKey) {
  uiFilters.portfolio.section = secKey || 'all';
  switchTab('portfolio');
}

function startNewPostFromDash() {
  switchTab('posts').then(() => openNewPost());
}

function startNewCaseFromDash() {
  switchTab('portfolio').then(() => addPortfolioItem());
}

async function renderDashboardTab(useCachedOnly) {
  const host = document.getElementById('admMain');
  const force = !useCachedOnly;

  const [
    posts,
    pfEntry,
    svEntry,
    fqEntry,
    crEntry,
    c04Entry,
    st1Entry,
    st2Entry,
    vdEntry,
    lbEntry,
    rawUploads
  ] = await Promise.all([
    ensurePostsListLoaded(false),
    getCachedOrFetchJson('content/data/portfolio.json', false),
    getCachedOrFetchJson('content/data/services.json', false),
    getCachedOrFetchJson('content/data/faq.json', false),
    getCachedOrFetchJson('content/data/courses.json', false),
    getCachedOrFetchJson('content/data/course-04kv.json', false),
    getCachedOrFetchJson('content/data/block1-stands.json', false).catch(() => ({ data: { items: [] } })),
    getCachedOrFetchJson('content/data/block2-stands.json', false).catch(() => ({ data: { items: [] } })),
    getCachedOrFetchJson('content/data/videos.json', false),
    getCachedOrFetchJson('content/data/library.json', false),
    uploadsListCache.length ? Promise.resolve(uploadsListCache) : ghListDir('assets/uploads')
  ]);

  if (!uploadsListCache.length && Array.isArray(rawUploads)) {
    uploadsListCache = rawUploads.filter(f => /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name));
  }

  const pfItems = (pfEntry && pfEntry.data && pfEntry.data.items) || [];
  const svItems = (svEntry && svEntry.data && svEntry.data.items) || [];
  const fqItems = (fqEntry && fqEntry.data && fqEntry.data.items) || [];
  const crItems = (crEntry && crEntry.data && crEntry.data.items) || [];
  const c04Lessons = (c04Entry && c04Entry.data && c04Entry.data.lessons) || [];
  const readyLessons = c04Lessons.filter(l => l.status === 'ready').length;
  const standsAll = [...((st1Entry.data && st1Entry.data.items) || []), ...((st2Entry.data && st2Entry.data.items) || [])];
  const readyStands = standsAll.filter(s => s.status === 'ready').length;
  const vdItems = (vdEntry && vdEntry.data && vdEntry.data.items) || [];
  const pubVideos = vdItems.filter(v => v.youtube || v.vk || v.rutube).length;
  const lbItems = (lbEntry && lbEntry.data && lbEntry.data.items) || [];
  const totalUploadsBytes = uploadsListCache.reduce((acc, f) => acc + (Number(f.size) || 0), 0);

  // Обновляем счётчики в боковом меню
  updateNavCount('posts', posts.length);
  updateNavCount('portfolio', pfItems.length);
  updateNavCount('services', svItems.length);
  updateNavCount('faq', fqItems.length);
  updateNavCount('media', uploadsListCache.length);
  updateNavCount('courses', c04Lessons.length);
  updateNavCount('videos', vdItems.length);
  updateNavCount('library', lbItems.length);

  const pubPosts = posts.filter(p => !p.data.draft).length;
  const draftPosts = posts.length - pubPosts;
  const leads = leadsCache.items || [];
  const newLeads = leads.filter(x => x.status === 'new').length;
  const workLeads = leads.filter(x => x.status === 'in_progress').length;
  const users = usersCache.users || [];

  const wf = connState.gh.workflow;
  const cm = connState.gh.lastCommit;
  let wfBadgeHtml = '<span class="adm-badge">Проверка…</span>';
  if (wf) {
    if (wf.status === 'in_progress' || wf.status === 'queued') {
      wfBadgeHtml = '<span class="adm-badge draft">⟳ Идёт сборка Pages</span>';
    } else if (wf.conclusion === 'success') {
      wfBadgeHtml = '<span class="adm-badge ok">✓ Опубликовано (Pages OK)</span>';
    } else if (wf.conclusion === 'failure') {
      wfBadgeHtml = '<span class="adm-badge danger">✕ Ошибка сборки</span>';
    }
  }

  const localDrafts = getAllLocalPostDrafts();
  const latestLocalDraft = localDrafts[0] || null;

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Сводка инженерного портала</h2>
        <p class="adm-muted">Состояние контента, инфраструктуры публикации GitHub Pages и базы заявок Supabase.</p>
      </div>
      <div class="adm-inline-actions">
        <button class="btn outline sm" type="button" onclick="refreshDashboardFull()">↻ Обновить данные</button>
        <button class="btn sm" type="button" onclick="startNewPostFromDash()">+ Написать статью</button>
      </div>
    </div>

    ${latestLocalDraft ? `
      <div class="adm-draft-banner">
        <div>
          <strong>💾 Найден несохранённый черновик статьи в браузере:</strong>
          «${escapeHtml(latestLocalDraft.data.title || 'Без заголовка')}»
          <span class="adm-muted" style="font-size:12.5px;">(сохранён ${escapeHtml(fmtDateTimeRu(latestLocalDraft.savedAt))})</span>
        </div>
        <div class="adm-inline-actions">
          <button class="btn sm" type="button" onclick="restorePostDraftByKey('${escapeHtml(latestLocalDraft.key)}')">Восстановить и продолжить</button>
          <button class="adm-danger-btn" type="button" onclick="discardPostDraftByKey('${escapeHtml(latestLocalDraft.key)}', true)">Удалить черновик</button>
        </div>
      </div>
    ` : ''}

    <!-- Инфраструктура: GitHub API + Supabase Admin Proxy -->
    <div class="adm-sys-grid">
      <div class="adm-sys-card">
        <div class="adm-sys-head">
          <div class="adm-sys-title">
            <span class="adm-conn-dot ${connState.gh.status === 'ok' ? 'is-ok' : (connState.gh.status === 'err' ? 'is-err' : 'is-idle')}"></span>
            <span>GitHub API и сборка Pages</span>
          </div>
          ${wfBadgeHtml}
        </div>
        <div class="adm-sys-meta">
          <div>
            <small>Репозиторий / Ветка</small>
            <span><a href="https://github.com/${escapeHtml(auth.repo)}" target="_blank" rel="noopener">${escapeHtml(auth.repo)}</a> · <code>${BRANCH}</code></span>
          </div>
          <div>
            <small>Лимит GitHub API</small>
            <span>${connState.gh.rateRemaining !== null ? `${connState.gh.rateRemaining} / ${connState.gh.rateLimit || 5000} запр.` : 'Доступен (push ✓)'}</span>
          </div>
          <div>
            <small>Последний коммит</small>
            <span>${cm ? `<a href="${escapeHtml(cm.url)}" target="_blank" rel="noopener"><code>${escapeHtml(cm.shortSha)}</code> — ${escapeHtml(cm.message.slice(0, 48))}</a>` : 'Загрузка…'}</span>
          </div>
          <div>
            <small>Деплой GitHub Actions</small>
            <span>${wf ? `<a href="${escapeHtml(wf.url)}" target="_blank" rel="noopener">${escapeHtml(fmtDateTimeRu(wf.updatedAt))} ↗</a>` : '—'}</span>
          </div>
        </div>
      </div>

      <div class="adm-sys-card">
        <div class="adm-sys-head">
          <div class="adm-sys-title">
            <span class="adm-conn-dot ${connState.sb.status === 'ok' ? 'is-ok' : (connState.sb.status === 'err' ? 'is-err' : 'is-idle')}"></span>
            <span>Supabase Admin Proxy (CRM &amp; Auth)</span>
          </div>
          <span class="adm-badge ${connState.sb.status === 'ok' ? 'ok' : (connState.sb.status === 'err' ? 'danger' : '')}">
            ${connState.sb.status === 'ok' ? `Онлайн · ${connState.sb.latencyMs || '—'} мс` : (connState.sb.status === 'err' ? 'Ошибка связи' : 'Проверка…')}
          </span>
        </div>
        <div class="adm-sys-meta">
          <div>
            <small>Заявки заказчиков</small>
            <span>Всего: <strong>${leads.length}</strong>${newLeads ? ` · <strong style="color:var(--gold-bright);">Новых: ${newLeads}</strong>` : ''}</span>
          </div>
          <div>
            <small>Пользователи портала</small>
            <span>Учётных записей: <strong>${users.length}</strong> (лимит ${MAX_DEVICES} устр.)</span>
          </div>
          <div>
            <small>Режим безопасности</small>
            <span>Серверный Edge Proxy (без секретов в браузере)</span>
          </div>
          <div>
            <small>Быстрый переход</small>
            <span><a href="#leads" onclick="event.preventDefault();switchTab('leads')">Открыть заявки →</a> · <a href="#users" onclick="event.preventDefault();switchTab('users')">Пользователи →</a></span>
          </div>
        </div>
      </div>
    </div>

    <!-- Карточки количества материалов -->
    <div class="adm-kpi-grid">
      <button class="adm-kpi-card" type="button" onclick="switchTab('posts')">
        <div class="adm-kpi-top"><span>Посты блога</span><span>📝</span></div>
        <div class="adm-kpi-val">${posts.length}</div>
        <div class="adm-kpi-sub">
          <span>Опубликовано: <strong>${pubPosts}</strong></span>
          ${draftPosts ? `<span>Черновиков: <strong>${draftPosts}</strong></span>` : '<span>Все активны</span>'}
        </div>
      </button>

      <button class="adm-kpi-card" type="button" onclick="switchTab('portfolio')">
        <div class="adm-kpi-top"><span>Кейсы портфолио</span><span>🏗</span></div>
        <div class="adm-kpi-val">${pfItems.length}</div>
        <div class="adm-kpi-sub">
          <span>Витрина: <strong>5 разделов</strong></span>
          <span>Фото: <strong>${pfItems.reduce((s, c) => s + ((c.gallery && c.gallery.length) || (c.image ? 1 : 0)), 0)}</strong></span>
        </div>
      </button>

      <button class="adm-kpi-card" type="button" onclick="switchTab('services')">
        <div class="adm-kpi-top"><span>Услуги и FAQ</span><span>🛠</span></div>
        <div class="adm-kpi-val">${svItems.length} / ${fqItems.length}</div>
        <div class="adm-kpi-sub">
          <span>Направлений: <strong>${svItems.length}</strong></span>
          <span>Ответов FAQ: <strong>${fqItems.length}</strong></span>
        </div>
      </button>

      <button class="adm-kpi-card" type="button" onclick="switchTab('courses')">
        <div class="adm-kpi-top"><span>Лекции и стенды</span><span>🎓</span></div>
        <div class="adm-kpi-val">${readyLessons} / ${c04Lessons.length}</div>
        <div class="adm-kpi-sub">
          <span>Курсов: <strong>${crItems.length}</strong></span>
          <span>3D/HTML-стендов: <strong>${readyStands}/${standsAll.length}</strong></span>
        </div>
      </button>

      <button class="adm-kpi-card" type="button" onclick="switchTab('media')">
        <div class="adm-kpi-top"><span>Медиатека и видео</span><span>🖼</span></div>
        <div class="adm-kpi-val">${uploadsListCache.length}</div>
        <div class="adm-kpi-sub">
          <span>Объём uploads: <strong>${formatKb(totalUploadsBytes)}</strong></span>
          <span>Видео: <strong>${pubVideos}/${vdItems.length}</strong> · Книг: <strong>${lbItems.length}</strong></span>
        </div>
      </button>

      <button class="adm-kpi-card" type="button" onclick="switchTab('leads')">
        <div class="adm-kpi-top"><span>Заявки / Лиды</span><span>📋</span></div>
        <div class="adm-kpi-val">${leads.length}</div>
        <div class="adm-kpi-sub">
          <span style="${newLeads ? 'color:var(--gold-bright);' : ''}">Новых: <strong>${newLeads}</strong></span>
          <span>В работе: <strong>${workLeads}</strong></span>
        </div>
      </button>
    </div>

    <!-- Разбивка портфолио по 5 полноширинным разделам витрины practice.html -->
    <div class="adm-subcard">
      <div class="adm-subcard-head">
        <div>
          <strong>Распределение кейсов по 5 разделам витрины (practice.html)</strong>
          <div class="adm-muted" style="font-size:12px;">Нажмите на раздел, чтобы отфильтровать объекты этого направления</div>
        </div>
        <button class="btn outline sm" type="button" onclick="startNewCaseFromDash()">+ Добавить объект</button>
      </div>
      <div class="adm-pf-strip">
        ${PF_SHOWCASE_SECTIONS.map(sec => {
          const cnt = pfItems.filter(c => matchAdminPortfolioSection(c, sec.key)).length;
          return `
            <button class="adm-pf-cell" type="button" onclick="jumpPortfolioSectionFromDash('${sec.key}')">
              <span class="adm-pf-cell-code">${escapeHtml(sec.code)}</span>
              <span class="adm-pf-cell-name">${escapeHtml(sec.title)}</span>
              <span class="adm-pf-cell-cnt">${cnt} ${cnt === 1 ? 'объект' : (cnt >= 2 && cnt <= 4 ? 'объекта' : 'объектов')}</span>
            </button>
          `;
        }).join('')}
      </div>
    </div>

    <!-- Последние статьи и последние заявки -->
    <div class="adm-dash-cols">
      <div class="adm-subcard" style="margin-bottom:0;">
        <div class="adm-subcard-head">
          <strong>Последние публикации блога</strong>
          <button class="btn outline sm" type="button" onclick="switchTab('posts')">Все посты →</button>
        </div>
        <div class="adm-list">
          ${posts.slice(0, 4).map(p => `
            <div class="adm-item-row" style="padding:10px 12px;">
              <div class="adm-item-info">
                <div class="adm-item-title" style="font-size:14px;">${escapeHtml(p.data.title || p.name)}</div>
                <div class="adm-item-meta">
                  <span>${escapeHtml(p.data.date || '—')}</span>
                  ${p.data.category ? `<span class="adm-badge">${escapeHtml(p.data.category)}</span>` : ''}
                  ${p.data.draft ? '<span class="adm-badge draft">Черновик</span>' : ''}
                </div>
              </div>
              <button class="btn outline sm" type="button" data-path="${escapeHtml(p.path)}" onclick="switchTab('posts').then(() => openPostByPath(this.dataset.path))">Открыть</button>
            </div>
          `).join('') || '<p class="adm-muted">Постов пока нет.</p>'}
        </div>
      </div>

      <div class="adm-subcard" style="margin-bottom:0;">
        <div class="adm-subcard-head">
          <strong>Последние заявки заказчиков</strong>
          <button class="btn outline sm" type="button" onclick="switchTab('leads')">Все заявки →</button>
        </div>
        <div class="adm-list">
          ${leads.slice(0, 4).map(item => `
            <div class="adm-item-row" style="padding:10px 12px;">
              <div class="adm-item-info">
                <div class="adm-item-title" style="font-size:14px;">
                  ${escapeHtml(item.client_name || 'Заказчик')}
                  <span style="color:var(--gold-bright);font-family:var(--font-mono);font-size:12px;margin-left:6px;">${escapeHtml(item.client_contact || '')}</span>
                </div>
                <div class="adm-item-meta">
                  <span>${escapeHtml(item.obj_type || 'Объект не указан')}</span>
                  <span class="adm-badge ${item.status === 'new' ? 'draft' : (item.status === 'done' ? 'ok' : 'ice')}">${escapeHtml(LEAD_STATUS_LABELS[item.status] || item.status || 'Новая')}</span>
                </div>
              </div>
              <button class="btn outline sm" type="button" data-id="${escapeHtml(item.id)}" onclick="openLeadDetailModal(this.dataset.id)">ТЗ</button>
            </div>
          `).join('') || '<p class="adm-muted">Новых заявок пока нет или база не опрошена.</p>'}
        </div>
      </div>
    </div>
  `;
}

async function refreshDashboardFull() {
  setStatus('Обновление сводки…', 'busy');
  postsListCache = [];
  uploadsListCache = [];
  await refreshPortalConnections(false);
  await renderDashboardTab(false);
  setStatus('Сводка обновлена', 'ok');
  showToast('Данные портала актуализированы', { type: 'ok' });
}

// ==================== 1. СТУДИЯ ПОСТОВ БЛОГА (С АВТОЧЕРНОВИКОМ, ТУЛБАРОМ И SEO) ====================
function readPostDraftMap() {
  try {
    const raw = JSON.parse(localStorage.getItem(DRAFT_STORE_KEY) || '{}');
    return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  } catch (e) {
    return {};
  }
}

function writePostDraftMap(map) {
  try {
    localStorage.setItem(DRAFT_STORE_KEY, JSON.stringify(map));
  } catch (e) {}
}

function getAllLocalPostDrafts() {
  const map = readPostDraftMap();
  return Object.entries(map)
    .filter(([, v]) => v && v.data && typeof v.data === 'object')
    .map(([key, v]) => ({ key, ...v }))
    .sort((a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')));
}

function saveLocalPostDraft(draftKey, postMeta, payload) {
  const map = readPostDraftMap();
  map[draftKey] = {
    savedAt: new Date().toISOString(),
    isNew: Boolean(postMeta.isNew),
    path: postMeta.path || '',
    sha: postMeta.sha,
    data: payload
  };
  writePostDraftMap(map);
  const el = document.getElementById('pAutosaveStatus');
  if (el) {
    const t = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    el.textContent = `💾 Черновик в браузере: ${t}`;
  }
}

function removeLocalPostDraft(draftKey) {
  const map = readPostDraftMap();
  if (draftKey in map) {
    delete map[draftKey];
    writePostDraftMap(map);
  }
}

async function restorePostDraftByKey(draftKey) {
  if (!(await confirmDiscardIfDirty())) return;
  const map = readPostDraftMap();
  const entry = map[draftKey];
  if (!entry || !entry.data) {
    showToast('Черновик не найден', { type: 'warn' });
    return;
  }
  activeTab = 'posts';
  document.querySelectorAll('.adm-nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === 'posts'));

  let sha = entry.sha;
  if (!entry.isNew && entry.path && dataCache[entry.path]) {
    sha = dataCache[entry.path].sha;
  }
  editingPost = {
    isNew: Boolean(entry.isNew),
    path: entry.path || '',
    sha,
    slugLocked: Boolean(entry.data.slug),
    viewMode: 'split',
    sourceMode: false,
    showSymbols: false,
    data: JSON.parse(JSON.stringify(entry.data))
  };
  renderPostEditor();
  markDirty();
  showToast('Локальный черновик восстановлен', { type: 'ok' });
}

async function discardPostDraftByKey(draftKey, rerenderCurrent) {
  const ok = await confirmModal({
    title: 'Удалить локальный черновик?',
    message: 'Несохранённая копия из памяти браузера будет удалена. Опубликованная версия на GitHub не пострадает.',
    confirmText: 'Удалить черновик',
    danger: true
  });
  if (!ok) return;
  removeLocalPostDraft(draftKey);
  showToast('Локальный черновик удалён', { type: 'info' });
  if (rerenderCurrent) {
    if (activeTab === 'dashboard') renderDashboardTab(true);
    else if (activeTab === 'posts' && !editingPost) renderPostsTab(true);
    else if (activeTab === 'posts' && editingPost) renderPostEditor();
  }
}

function calcReadingMetrics(htmlText) {
  const plain = stripHtml(htmlText || '');
  const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0;
  const chars = plain.replace(/\s+/g, '').length;
  const mins = Math.max(1, Math.ceil(words / 180));
  return { words, chars, mins };
}

async function renderPostsTab(useCache) {
  const host = document.getElementById('admMain');
  const posts = await ensurePostsListLoaded(!useCache);
  const localDrafts = getAllLocalPostDrafts();

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Посты блога (${posts.length})</h2>
        <p class="adm-muted">Студия инженерных статей: ГОСТ/СП/ПУЭ выноски, формулы, таблицы, SEO-сниппет и автосохранение черновиков.</p>
      </div>
      <div class="adm-inline-actions">
        <button class="btn outline sm" type="button" onclick="renderPostsTab(false)">↻ Обновить</button>
        <button class="btn" type="button" onclick="openNewPost()">+ Новая статья</button>
      </div>
    </div>

    ${localDrafts.map(dr => `
      <div class="adm-draft-banner">
        <div>
          <strong>💾 Несохранённый локальный черновик:</strong>
          «${escapeHtml(dr.data.title || 'Новая статья без заголовка')}»
          <span class="adm-muted" style="font-size:12px;">(${dr.isNew ? 'новый пост' : escapeHtml(dr.path)} · ${escapeHtml(fmtDateTimeRu(dr.savedAt))})</span>
        </div>
        <div class="adm-inline-actions">
          <button class="btn sm" type="button" onclick="restorePostDraftByKey('${escapeHtml(dr.key)}')">Восстановить</button>
          <button class="adm-danger-btn" type="button" onclick="discardPostDraftByKey('${escapeHtml(dr.key)}', true)">Удалить</button>
        </div>
      </div>
    `).join('')}

    <div class="adm-controls-bar">
      <div class="adm-search-box">
        <input class="adm-input" type="search" data-no-dirty="1" placeholder="Поиск по заголовку, slug, тегам, тексту…" value="${escapeHtml(uiFilters.posts.query)}" oninput="setPostsFilter('query', this.value)">
      </div>
      <div class="adm-pill-tabs">
        ${['all', 'published', 'draft'].map(st => {
          const labels = { all: 'Все', published: 'Опубликованные', draft: 'Черновики' };
          return `<button type="button" class="adm-pill-btn ${uiFilters.posts.status === st ? 'active' : ''}" onclick="setPostsFilter('status', '${st}')">${labels[st]}</button>`;
        }).join('')}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <select class="adm-select adm-sort-select" data-no-dirty="1" onchange="setPostsFilter('category', this.value)">
          <option value="all" ${uiFilters.posts.category === 'all' ? 'selected' : ''}>Все рубрики</option>
          ${POST_CATS.map(c => `<option value="${escapeHtml(c)}" ${uiFilters.posts.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('')}
        </select>
        <select class="adm-select adm-sort-select" data-no-dirty="1" onchange="setPostsFilter('sort', this.value)">
          <option value="date_desc" ${uiFilters.posts.sort === 'date_desc' ? 'selected' : ''}>Сначала новые</option>
          <option value="date_asc" ${uiFilters.posts.sort === 'date_asc' ? 'selected' : ''}>Сначала старые</option>
          <option value="title_asc" ${uiFilters.posts.sort === 'title_asc' ? 'selected' : ''}>По заголовку (А–Я)</option>
        </select>
      </div>
    </div>

    <div class="adm-list" id="admPostsListWrap"></div>
  `;
  renderPostsRowsOnly();
}

function setPostsFilter(key, val) {
  uiFilters.posts[key] = val;
  if (key === 'query') renderPostsRowsOnly();
  else renderPostsTab(true);
}

function renderPostsRowsOnly() {
  const wrap = document.getElementById('admPostsListWrap');
  if (!wrap) return;
  const f = uiFilters.posts;
  const q = (f.query || '').trim().toLowerCase();

  const list = postsListCache.filter(p => {
    const d = p.data || {};
    if (f.status === 'published' && d.draft) return false;
    if (f.status === 'draft' && !d.draft) return false;
    if (f.category !== 'all' && d.category !== f.category) return false;
    if (!q) return true;
    const hay = [d.title, d.slug, d.excerpt, d.category, (d.tags || []).join(' '), p.name].join(' ').toLowerCase();
    return hay.includes(q);
  });

  if (f.sort === 'date_asc') {
    list.sort((a, b) => String(a.data.date || '').localeCompare(String(b.data.date || '')));
  } else if (f.sort === 'title_asc') {
    list.sort((a, b) => String(a.data.title || '').localeCompare(String(b.data.title || ''), 'ru'));
  } else {
    list.sort((a, b) => String(b.data.date || '').localeCompare(String(a.data.date || '')));
  }

  if (!list.length) {
    wrap.innerHTML = '<div class="adm-subcard"><p class="adm-muted">Статьи по заданному фильтру не найдены.</p></div>';
    return;
  }

  wrap.innerHTML = list.map(p => {
    const d = p.data || {};
    const m = calcReadingMetrics(d.body);
    const slug = d.slug || slugify(d.title);
    return `
      <div class="adm-item-row">
        ${d.cover ? `<img class="adm-item-thumb" src="${escapeHtml(imgDisplaySrc(d.cover))}" alt="">` : ''}
        <div class="adm-item-info">
          <div class="adm-item-title">${escapeHtml(d.title || p.name)}</div>
          <div class="adm-item-meta">
            <span>${escapeHtml(d.date || 'без даты')}</span>
            ${d.category ? `<span class="adm-badge">${escapeHtml(d.category)}</span>` : ''}
            ${d.draft ? '<span class="adm-badge draft">Черновик</span>' : '<span class="adm-badge ok">Опубликован</span>'}
            <span>~${m.mins} мин · ${m.words} сл.</span>
            ${slug ? `<code style="font-size:11px;color:var(--ink-dim);">/blog/${escapeHtml(slug)}.html</code>` : ''}
          </div>
        </div>
        <div class="adm-item-actions">
          ${!d.draft && slug ? `<a class="btn outline sm" href="blog/${encodeURIComponent(slug)}.html" target="_blank" rel="noopener" title="Открыть статью на сайте">↗</a>` : ''}
          <button class="btn outline sm" type="button" data-path="${escapeHtml(p.path)}" onclick="openPostByPath(this.dataset.path)">Редактировать</button>
          <button class="btn outline sm" type="button" data-path="${escapeHtml(p.path)}" onclick="duplicatePostByPath(this.dataset.path)" title="Создать копию поста">Копия</button>
          <button class="adm-danger-btn" type="button" data-path="${escapeHtml(p.path)}" data-sha="${escapeHtml(p.sha)}" data-title="${escapeHtml(d.title || p.name)}" onclick="deletePost(this.dataset.path, this.dataset.sha, this.dataset.title)">Удалить</button>
        </div>
      </div>
    `;
  }).join('');
}

function openNewPost() {
  const today = new Date().toISOString().slice(0, 10);
  const existingNewDraft = readPostDraftMap()['__new__'];

  editingPost = {
    isNew: true,
    path: '',
    sha: undefined,
    slugLocked: false,
    viewMode: 'split',
    sourceMode: false,
    showSymbols: false,
    data: {
      title: '',
      slug: '',
      date: today,
      category: 'Статья',
      cover: '',
      excerpt: '',
      tags: [],
      draft: false,
      body: '<p>Введите вводный тезис инженерного разбора…</p>'
    }
  };
  clearDirty();
  renderPostEditor();

  if (existingNewDraft && existingNewDraft.data && existingNewDraft.data.title) {
    showToast('Доступен несохранённый черновик новой статьи', {
      type: 'info',
      sub: `«${existingNewDraft.data.title}» — можно восстановить сверху`
    });
  }
}

async function openPostByPath(filePath) {
  if (!(await confirmDiscardIfDirty())) return;
  const entry = dataCache[filePath] || await ghGetJson(filePath);
  editingPost = {
    isNew: false,
    path: filePath,
    sha: entry.sha,
    slugLocked: true,
    viewMode: 'split',
    sourceMode: false,
    showSymbols: false,
    data: JSON.parse(JSON.stringify(entry.data))
  };
  clearDirty();
  renderPostEditor();
}

async function duplicatePostByPath(filePath) {
  const entry = dataCache[filePath] || await ghGetJson(filePath);
  const copy = JSON.parse(JSON.stringify(entry.data));
  const today = new Date().toISOString().slice(0, 10);
  copy.title = (copy.title || 'Статья') + ' (копия)';
  copy.slug = slugify(copy.title);
  copy.date = today;
  copy.draft = true;

  editingPost = {
    isNew: true,
    path: '',
    sha: undefined,
    slugLocked: false,
    viewMode: 'split',
    sourceMode: false,
    showSymbols: false,
    data: copy
  };
  renderPostEditor();
  markDirty();
  showToast('Создана копия статьи (помечена как черновик)', { type: 'info' });
}

async function deletePost(filePath, sha, title) {
  const ok = await confirmModal({
    title: 'Удаление статьи блога',
    message: `Вы действительно хотите удалить пост «${title}» (${filePath})? Это действие удалит JSON-файл из репозитория.`,
    confirmText: 'Удалить статью',
    danger: true
  });
  if (!ok) return;
  try {
    await ghDeleteFile(filePath, sha, `Удалён пост: ${title}`);
    removeLocalPostDraft(filePath);
    postsListCache = postsListCache.filter(p => p.path !== filePath);
    updateNavCount('posts', postsListCache.length);
    renderPostsTab(true);
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

async function backToPostsList() {
  if (!(await confirmDiscardIfDirty())) return;
  editingPost = null;
  renderPostsTab(true);
}

let postAutosaveTimer = null;
function schedulePostDraftAutosave() {
  if (!editingPost) return;
  clearTimeout(postAutosaveTimer);
  postAutosaveTimer = setTimeout(() => {
    if (!editingPost) return;
    const payload = collectPostPayloadFromDom();
    if (!payload) return;
    const draftKey = editingPost.path || '__new__';
    saveLocalPostDraft(draftKey, editingPost, payload);
  }, 1400);
}

function renderPostEditor() {
  const host = document.getElementById('admMain');
  const d = editingPost.data;
  const draftKey = editingPost.path || '__new__';
  const savedLocal = readPostDraftMap()[draftKey];
  const hasDifferentLocalDraft = savedLocal && savedLocal.data &&
    JSON.stringify(savedLocal.data) !== JSON.stringify(d);

  const catOptions = POST_CATS.map(c => `<option value="${escapeHtml(c)}" ${d.category === c ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('');
  const extraCat = d.category && !POST_CATS.includes(d.category)
    ? `<option value="${escapeHtml(d.category)}" selected>${escapeHtml(d.category)}</option>`
    : '';

  suppressDirtyTrack = true;
  host.innerHTML = `
    <div class="adm-head-row">
      <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
        <button class="btn outline sm" type="button" onclick="backToPostsList()">← К списку статей</button>
        <h2>${editingPost.isNew ? 'Новая статья блога' : 'Студия редактирования статьи'}</h2>
      </div>
      <div class="adm-inline-actions">
        <button class="btn outline sm" type="button" id="copyHabrBtn" onclick="copyPostForHabr()" title="Скопировать статью в формате Markdown для редактора Хабра">📋 Для Хабра</button>
        <button class="btn" type="button" id="savePostBtn" onclick="saveCurrentPost()">Сохранить и опубликовать</button>
      </div>
    </div>

    ${hasDifferentLocalDraft ? `
      <div class="adm-draft-banner">
        <div>
          <strong>💾 В браузере есть более свежий авточерновик этой статьи</strong>
          <span class="adm-muted" style="font-size:12.5px;">(от ${escapeHtml(fmtDateTimeRu(savedLocal.savedAt))})</span>
        </div>
        <div class="adm-inline-actions">
          <button class="btn sm" type="button" onclick="restorePostDraftByKey('${escapeHtml(draftKey)}')">Восстановить черновик</button>
          <button class="adm-danger-btn" type="button" onclick="discardPostDraftByKey('${escapeHtml(draftKey)}', true)">Отклонить</button>
        </div>
      </div>
    ` : ''}

    <div class="adm-subcard" style="padding:12px 16px;margin-bottom:14px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;">
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
        <strong style="font-size:13px;color:var(--gold,#d4af37);">📡 Отправить пост в соцсети:</strong>
        <button class="btn outline sm" type="button" onclick="dispatchPostToSocial('tg')">✈️ В Telegram</button>
        <button class="btn outline sm" type="button" onclick="dispatchPostToSocial('vk')">🔵 Во ВКонтакте</button>
        <button class="btn sm" type="button" onclick="dispatchPostToSocial('all')">🚀 В TG + ВК</button>
        <button class="btn outline sm" type="button" onclick="copyPostForHabr()">💻 Скопировать для Хабра</button>
        <a class="btn outline sm" href="https://dzen.ru/profile/editor/smirnovbim" target="_blank" rel="noopener" title="Статьи с сайта подтягиваются в Дзен автоматически через zen-rss.xml">✦ Дзен Студия ↗</a>
      </div>
      <span class="adm-muted" style="font-size:12px;">Отправляется последняя сохранённая версия статьи</span>
    </div>

    <div class="adm-studio-bar">
      <div class="adm-view-modes" role="tablist" aria-label="Режим отображения студии">
        <button type="button" class="adm-view-btn ${editingPost.viewMode === 'split' ? 'active' : ''}" onclick="setPostViewMode('split')">◫ Split-view</button>
        <button type="button" class="adm-view-btn ${editingPost.viewMode === 'edit' ? 'active' : ''}" onclick="setPostViewMode('edit')">✎ Редактор</button>
        <button type="button" class="adm-view-btn ${editingPost.viewMode === 'preview' ? 'active' : ''}" onclick="setPostViewMode('preview')">👁 Предпросмотр</button>
      </div>
      <div class="adm-studio-metrics">
        <span id="pMetricsLabel">0 слов · ~1 мин чтения</span>
        <span>·</span>
        <span id="pAutosaveStatus" style="color:var(--gold);">Автосохранение черновика активно</span>
      </div>
    </div>

    <div class="adm-editor-split mode-${escapeHtml(editingPost.viewMode)}" id="pStudioSplit">
      <div class="adm-editor-col">
        <div class="adm-subcard">
          <div class="adm-field">
            <label class="adm-label" for="pTitle">
              <span>Заголовок статьи <strong style="color:var(--gold);">*</strong></span>
              <span class="adm-label-hint" id="pTitleLenHint">0 симв.</span>
            </label>
            <input class="adm-input" id="pTitle" type="text" value="${escapeHtml(d.title || '')}" placeholder="Например: Селективность УЗО и защита линий 0,4 кВ по ГОСТ Р 50571">
          </div>

          <div class="adm-field">
            <label class="adm-label" for="pSlug">
              <span>URL-адрес статьи (slug) <strong style="color:var(--gold);">*</strong></span>
              <span class="adm-label-hint">${editingPost.slugLocked ? 'Ручной / зафиксирован' : 'Автотранслитерация'}</span>
            </label>
            <div class="adm-slug-row">
              <span class="adm-slug-prefix">smirnovbim.ru/blog/</span>
              <input class="adm-input" id="pSlug" type="text" value="${escapeHtml(d.slug || slugify(d.title))}" placeholder="selektivnost-uzo-04kv">
              <span class="adm-slug-prefix">.html</span>
              <button class="btn outline sm" type="button" onclick="regeneratePostSlug()" title="Сгенерировать латинский URL из заголовка">↻ Из заголовка</button>
            </div>
          </div>

          <div class="adm-grid-2">
            <div class="adm-field">
              <label class="adm-label" for="pDate">Дата публикации <strong style="color:var(--gold);">*</strong></label>
              <input class="adm-input" id="pDate" type="date" value="${escapeHtml(d.date || '')}">
            </div>
            <div class="adm-field">
              <label class="adm-label" for="pCategory">Рубрика</label>
              <select class="adm-select" id="pCategory">${extraCat}${catOptions}</select>
            </div>
          </div>

          <div class="adm-field">
            <label class="adm-label">Обложка статьи (16:9, перетащите файл или выберите)</label>
            ${renderImgOptBarHtml()}
            <div class="adm-img-box" id="coverDrop">
              <img class="adm-img-preview" id="pCoverImg" src="${escapeHtml(imgDisplaySrc(d.cover))}" style="${d.cover ? '' : 'display:none;'}" alt="">
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                <label class="btn outline sm" style="cursor:pointer;">
                  📷 Загрузить обложку
                  <input type="file" accept="image/*" data-no-dirty="1" style="display:none;" onchange="handleCoverUpload(this.files[0]);this.value='';">
                </label>
                <button class="btn outline sm" type="button" onclick="pickPostCoverFromLibrary()">🖼 Из медиатеки</button>
                <button class="adm-danger-btn" id="pCoverClear" type="button" style="${d.cover ? '' : 'display:none;'}" onclick="clearPostCover()">Убрать</button>
              </div>
              <input type="hidden" id="pCover" value="${escapeHtml(d.cover || '')}">
            </div>
          </div>

          <div class="adm-field">
            <label class="adm-label" for="pExcerpt">
              <span>Краткое описание (лид карточки и мета-description SEO)</span>
              <button class="adm-tool-btn" type="button" style="padding:2px 8px;font-size:11.5px;" onclick="fillExcerptFromBody()">⚡ Из первого абзаца</button>
            </label>
            <textarea class="adm-textarea" id="pExcerpt" style="min-height:68px;" placeholder="1–2 предложения сути разбора (рекомендуется 110–170 символов)…">${escapeHtml(d.excerpt || '')}</textarea>
          </div>

          <div class="adm-field">
            <label class="adm-label">
              <span>Содержание статьи</span>
              <span class="adm-label-hint">Поддерживается Drag &amp; Drop иллюстраций прямо в текст</span>
            </label>
            <div class="adm-wysiwyg">
              <div class="adm-toolbar">
                <button class="adm-tool-btn" type="button" title="Заголовок раздела H2" onclick="cmdBlock('H2')"><strong>H2</strong></button>
                <button class="adm-tool-btn" type="button" title="Подзаголовок H3" onclick="cmdBlock('H3')"><strong>H3</strong></button>
                <button class="adm-tool-btn" type="button" title="Подпункт H4" onclick="cmdBlock('H4')">H4</button>
                <button class="adm-tool-btn" type="button" title="Обычный абзац" onclick="cmdBlock('P')">Абзац</button>
                <span class="adm-tool-sep"></span>
                <button class="adm-tool-btn" type="button" title="Жирный (Ctrl+B)" onclick="cmdExec('bold')"><strong>Ж</strong></button>
                <button class="adm-tool-btn" type="button" title="Курсив (Ctrl+I)" onclick="cmdExec('italic')"><em>К</em></button>
                <button class="adm-tool-btn" type="button" title="Встроенный код / марка кабеля" onclick="wrapSelectionInlineCode()"><code>Код</code></button>
                <span class="adm-tool-sep"></span>
                <button class="adm-tool-btn" type="button" title="Маркированный список" onclick="cmdExec('insertUnorderedList')">• Список</button>
                <button class="adm-tool-btn" type="button" title="Нумерованный список" onclick="cmdExec('insertOrderedList')">1. Список</button>
                <span class="adm-tool-sep"></span>
                <button class="adm-tool-btn accent" type="button" title="Вставить цитату или требование ГОСТ / СП / ПУЭ" onclick="openNormativeCalloutModal()">📜 ГОСТ / ПУЭ</button>
                <button class="adm-tool-btn" type="button" title="Вставить блок расчёта, формулы или кода" onclick="openFormulaBlockModal()">∑ Формула</button>
                <button class="adm-tool-btn" type="button" title="Вставить инженерную таблицу" onclick="openTableBuilderModal()">⊞ Таблица</button>
                <span class="adm-tool-sep"></span>
                <label class="adm-tool-btn accent" style="cursor:pointer;" title="Загрузить иллюстрацию с подписью">
                  📷 Фото + подпись
                  <input type="file" accept="image/*" data-no-dirty="1" style="display:none;" onchange="insertEditorPhoto(this.files[0]);this.value='';">
                </label>
                <button class="adm-tool-btn" type="button" title="Вставить ранее загруженное фото из медиатеки" onclick="insertEditorPhotoFromLibrary()">🖼 Медиатека</button>
                <button class="adm-tool-btn" type="button" title="Вставить гиперссылку" onclick="openInsertLinkModal()">🔗 Ссылка</button>
                <button class="adm-tool-btn" type="button" title="Горизонтальный разделитель" onclick="insertEditorHtml('<hr><p></p>')">―</button>
                <button class="adm-tool-btn" id="pSymToggleBtn" type="button" title="Панель инженерных спецсимволов" onclick="toggleEditorSymbolsBar()">Ω Символы</button>
                <button class="adm-tool-btn" type="button" title="Очистить форматирование выделенного текста" onclick="cmdExec('removeFormat')">🧹</button>
                <button class="adm-tool-btn" id="pSrcToggleBtn" type="button" title="Переключить режим исходного HTML-кода" onclick="togglePostSourceMode()">&lt;/&gt; HTML</button>
              </div>

              <div class="adm-symbol-bar" id="pSymbolBar" style="display:none;">
                <span style="color:var(--ink-dim);margin-right:4px;">Вставка:</span>
                ${ENG_SYMBOLS.map(sym => `<button type="button" class="adm-sym-chip" data-sym="${escapeHtml(sym)}" onclick="insertSymbolAtCursor(this.dataset.sym)">${escapeHtml(sym)}</button>`).join('')}
              </div>

              <div class="adm-wysiwyg-body" id="pBodyEditor" contenteditable="true" data-placeholder="Напишите инженерный разбор, вставьте выноску ГОСТ/ПУЭ, таблицу или перетащите схему…">${d.body || ''}</div>
              <textarea class="adm-html-source" id="pBodySource" style="display:none;" spellcheck="false"></textarea>
            </div>
          </div>

          <div class="adm-field">
            <label class="adm-label" for="pTags">Теги статьи (через запятую)</label>
            <input class="adm-input" id="pTags" type="text" value="${escapeHtml((d.tags || []).join(', '))}" placeholder="0,4 кВ, УЗО, ГОСТ Р 50571, Revit MEP">
            <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:7px;">
              ${QUICK_POST_TAGS.map(t => `<button type="button" class="adm-sym-chip" style="color:var(--ink-muted);" data-tag="${escapeHtml(t)}" onclick="appendQuickPostTag(this.dataset.tag)">+ ${escapeHtml(t)}</button>`).join('')}
            </div>
          </div>

          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;padding-top:6px;">
            <label class="adm-check">
              <input type="checkbox" id="pDraft" ${d.draft ? 'checked' : ''}>
              <span>Сохранить как черновик (не публиковать в ленте и sitemap.xml)</span>
            </label>
            <span class="adm-muted" style="font-size:12px;">Файл: <code id="pTargetFileHint">${escapeHtml(editingPost.path || `content/posts/${d.date || 'YYYY-MM-DD'}-${d.slug || 'slug'}.json`)}</code></span>
          </div>
        </div>
      </div>

      <!-- Правая колонка: SEO-сниппет + Живой предпросмотр в реальной типографике -->
      <aside class="adm-preview-col">
        <div class="adm-seo-box">
          <div class="adm-preview-kicker" style="margin-bottom:10px;">
            <span>SEO-сниппет (Яндекс / Google)</span>
            <span id="pValidationBadge" class="adm-badge ok">JSON валиден</span>
          </div>
          <div class="adm-serp-url" id="pSerpUrl">https://smirnovbim.ru/blog/…</div>
          <div class="adm-serp-title" id="pSerpTitle">Заголовок статьи • Иван Смирнов</div>
          <div class="adm-serp-desc" id="pSerpDesc">Описание статьи в поисковой выдаче…</div>
          <div class="adm-seo-meters" id="pSeoMeters"></div>
        </div>

        <div class="adm-preview-box">
          <div class="adm-preview-kicker">
            <span>Живой предпросмотр страницы поста</span>
            <span>smirnovbim.ru</span>
          </div>
          <div id="pLivePreview"></div>
        </div>
      </aside>
    </div>
  `;
  suppressDirtyTrack = false;

  const titleInp = document.getElementById('pTitle');
  const slugInp = document.getElementById('pSlug');
  const ed = document.getElementById('pBodyEditor');
  const srcTa = document.getElementById('pBodySource');

  titleInp.addEventListener('input', () => {
    if (!editingPost.slugLocked) {
      slugInp.value = slugify(titleInp.value);
    }
    updatePostPreview();
    schedulePostDraftAutosave();
  });

  slugInp.addEventListener('input', () => {
    editingPost.slugLocked = Boolean(slugInp.value.trim());
    updatePostPreview();
    schedulePostDraftAutosave();
  });

  ['pDate', 'pCategory', 'pExcerpt', 'pTags', 'pDraft'].forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', () => {
        updatePostPreview();
        schedulePostDraftAutosave();
      });
      el.addEventListener('change', () => {
        updatePostPreview();
        schedulePostDraftAutosave();
      });
    }
  });

  ed.addEventListener('input', () => {
    markDirty();
    updatePostPreview();
    schedulePostDraftAutosave();
  });

  srcTa.addEventListener('input', () => {
    markDirty();
    ed.innerHTML = srcTa.value;
    hydrateEditorPreviewImages(ed);
    updatePostPreview();
    schedulePostDraftAutosave();
  });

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

  // Drag & Drop иллюстрации прямо в текст статьи
  ed.addEventListener('drop', e => {
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && f.type.startsWith('image/')) {
      e.preventDefault();
      insertEditorPhoto(f);
    }
  });

  hydrateEditorPreviewImages(ed);
  updatePostPreview();
  updateDirtyUi();
}

function hydrateEditorPreviewImages(container) {
  if (!container) return;
  container.querySelectorAll('img').forEach(img => {
    const raw = img.getAttribute('data-rel-src') || img.getAttribute('src') || '';
    if (raw && !/^https?:|^data:/i.test(raw)) {
      const clean = raw.replace(/^\/+/, '');
      img.setAttribute('data-rel-src', clean);
      img.src = imgDisplaySrc(clean);
    }
  });
}

function setPostViewMode(mode) {
  if (!editingPost) return;
  editingPost.viewMode = mode;
  const split = document.getElementById('pStudioSplit');
  if (split) split.className = `adm-editor-split mode-${mode}`;
  document.querySelectorAll('.adm-view-btn').forEach((btn, idx) => {
    const map = ['split', 'edit', 'preview'];
    btn.classList.toggle('active', map[idx] === mode);
  });
}

function toggleEditorSymbolsBar() {
  const bar = document.getElementById('pSymbolBar');
  const btn = document.getElementById('pSymToggleBtn');
  if (!bar) return;
  const show = bar.style.display === 'none';
  bar.style.display = show ? 'flex' : 'none';
  if (btn) btn.classList.toggle('active', show);
}

function togglePostSourceMode() {
  if (!editingPost) return;
  const ed = document.getElementById('pBodyEditor');
  const srcTa = document.getElementById('pBodySource');
  const btn = document.getElementById('pSrcToggleBtn');
  if (!ed || !srcTa) return;

  editingPost.sourceMode = !editingPost.sourceMode;
  if (editingPost.sourceMode) {
    srcTa.value = extractCleanEditorHtml();
    ed.style.display = 'none';
    srcTa.style.display = 'block';
    srcTa.focus();
  } else {
    ed.innerHTML = srcTa.value;
    hydrateEditorPreviewImages(ed);
    srcTa.style.display = 'none';
    ed.style.display = 'block';
    ed.focus();
    updatePostPreview();
  }
  if (btn) btn.classList.toggle('active', editingPost.sourceMode);
}

function regeneratePostSlug() {
  const titleEl = document.getElementById('pTitle');
  const slugEl = document.getElementById('pSlug');
  if (!titleEl || !slugEl) return;
  slugEl.value = slugify(titleEl.value) || ('post-' + Date.now());
  if (editingPost) editingPost.slugLocked = false;
  markDirty();
  updatePostPreview();
  schedulePostDraftAutosave();
}

function fillExcerptFromBody() {
  const exEl = document.getElementById('pExcerpt');
  if (!exEl) return;
  const cleanHtml = extractCleanEditorHtml();
  const tmp = document.createElement('div');
  tmp.innerHTML = cleanHtml;
  const firstP = tmp.querySelector('p');
  const raw = stripHtml(firstP ? firstP.innerHTML : cleanHtml);
  if (!raw) {
    showToast('Текст статьи пока пуст', { type: 'warn' });
    return;
  }
  exEl.value = raw.length > 168 ? raw.slice(0, 165).replace(/\s+\S*$/, '') + '…' : raw;
  markDirty();
  updatePostPreview();
  schedulePostDraftAutosave();
}

function appendQuickPostTag(tag) {
  const inp = document.getElementById('pTags');
  if (!inp) return;
  const cur = inp.value.split(',').map(s => s.trim()).filter(Boolean);
  if (!cur.some(t => t.toLowerCase() === tag.toLowerCase())) {
    cur.push(tag);
    inp.value = cur.join(', ');
    markDirty();
    updatePostPreview();
    schedulePostDraftAutosave();
  }
}

function ensureVisualEditorMode() {
  if (editingPost && editingPost.sourceMode) {
    togglePostSourceMode();
  }
}

function cmdExec(cmd) {
  ensureVisualEditorMode();
  const ed = document.getElementById('pBodyEditor');
  if (!ed) return;
  ed.focus();
  document.execCommand(cmd, false, null);
  markDirty();
  updatePostPreview();
  schedulePostDraftAutosave();
}

function cmdBlock(tag) {
  ensureVisualEditorMode();
  const ed = document.getElementById('pBodyEditor');
  if (!ed) return;
  ed.focus();
  document.execCommand('formatBlock', false, tag);
  markDirty();
  updatePostPreview();
  schedulePostDraftAutosave();
}

function insertEditorHtml(htmlChunk) {
  if (editingPost && editingPost.sourceMode) {
    const ta = document.getElementById('pBodySource');
    if (ta) {
      const start = ta.selectionStart || ta.value.length;
      const end = ta.selectionEnd || start;
      ta.value = ta.value.slice(0, start) + htmlChunk + ta.value.slice(end);
      const ed = document.getElementById('pBodyEditor');
      if (ed) {
        ed.innerHTML = ta.value;
        hydrateEditorPreviewImages(ed);
      }
    }
  } else {
    const ed = document.getElementById('pBodyEditor');
    if (!ed) return;
    ed.focus();
    const sel = window.getSelection();
    if (sel && sel.rangeCount && ed.contains(sel.anchorNode)) {
      document.execCommand('insertHTML', false, htmlChunk);
    } else {
      ed.insertAdjacentHTML('beforeend', htmlChunk);
    }
    hydrateEditorPreviewImages(ed);
  }
  markDirty();
  updatePostPreview();
  schedulePostDraftAutosave();
}

function insertSymbolAtCursor(sym) {
  const txt = sym === '«»' ? '«»' : sym;
  if (editingPost && editingPost.sourceMode) {
    insertEditorHtml(txt);
    return;
  }
  const ed = document.getElementById('pBodyEditor');
  if (!ed) return;
  ed.focus();
  document.execCommand('insertText', false, txt);
  markDirty();
  updatePostPreview();
  schedulePostDraftAutosave();
}

function wrapSelectionInlineCode() {
  ensureVisualEditorMode();
  const ed = document.getElementById('pBodyEditor');
  if (!ed) return;
  ed.focus();
  const sel = window.getSelection();
  const text = (sel && ed.contains(sel.anchorNode) ? sel.toString() : '').trim() || 'ППГнг(А)-HF 3×2,5';
  document.execCommand('insertHTML', false, `<code>${escapeHtml(text)}</code>&nbsp;`);
  markDirty();
  updatePostPreview();
  schedulePostDraftAutosave();
}

async function openNormativeCalloutModal() {
  const presets = [
    'ПУЭ-7, п. 1.7.135',
    'ГОСТ Р 50571.5.54-2024, п. 543.1',
    'ГОСТ Р 50571.4.41-2022',
    'СП 256.1325800.2016 (Изм. № 9)',
    'ГОСТ Р 21.101-2020',
    'Инженерный вывод'
  ];
  const html = `
    <div class="adm-field">
      <label class="adm-label">Нормативный документ / заголовок выноски</label>
      <input class="adm-input" id="mNormRef" data-no-dirty="1" value="ПУЭ-7, п. 1.7.135" placeholder="Например: ГОСТ Р 50571.5.54-2024, п. 543.1">
      <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:7px;">
        ${presets.map(p => `<button type="button" class="adm-sym-chip" onclick="document.getElementById('mNormRef').value=this.textContent">${escapeHtml(p)}</button>`).join('')}
      </div>
    </div>
    <div class="adm-field" style="margin-bottom:0;">
      <label class="adm-label">Текст требования или инженерного примечания</label>
      <textarea class="adm-textarea" id="mNormBody" data-no-dirty="1" style="min-height:100px;" placeholder="После разделения PEN-проводника на нулевой рабочий N и нулевой защитный PE объединять их вновь запрещается…"></textarea>
    </div>
  `;
  const footHtml = `
    <button class="btn outline sm" type="button" onclick="closeAdmModal(false)">Отмена</button>
    <button class="btn sm" type="button" data-modal-focus="1" onclick="closeAdmModal(true)">Вставить выноску</button>
  `;
  let normRef = '';
  let normBody = '';
  const ok = await openAdmModal({
    title: 'Выноска норматива (ГОСТ / СП / ПУЭ)',
    html,
    footHtml,
    onMount: (bodyEl) => {
      const b = bodyEl.querySelector('#mNormBody');
      if (b) b.focus();
      bodyEl.addEventListener('input', () => {
        normRef = (bodyEl.querySelector('#mNormRef').value || '').trim();
        normBody = (bodyEl.querySelector('#mNormBody').value || '').trim();
      });
      normRef = 'ПУЭ-7, п. 1.7.135';
    }
  });
  if (!ok || (!normBody && !normRef)) return;
  const chunk = `<blockquote>${normRef ? `<strong>${escapeHtml(normRef)}:</strong> ` : ''}${escapeHtml(normBody || 'Текст требования…')}</blockquote><p></p>`;
  insertEditorHtml(chunk);
}

async function openFormulaBlockModal() {
  const html = `
    <div class="adm-field">
      <label class="adm-label">Формула, электротехнический расчёт или фрагмент кода</label>
      <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:8px;">
        ${ENG_SYMBOLS.map(s => `<button type="button" class="adm-sym-chip" data-s="${escapeHtml(s)}" onclick="const t=document.getElementById('mFormulaTxt');t.value+=this.dataset.s;t.focus();">${escapeHtml(s)}</button>`).join('')}
      </div>
      <textarea class="adm-textarea" id="mFormulaTxt" data-no-dirty="1" style="font-family:var(--font-mono);min-height:120px;" placeholder="ΔU% = (2 · Iр · L · (R₀ · cos φ + X₀ · sin φ)) / (2,3) ≤ 3,0%"></textarea>
    </div>
  `;
  const footHtml = `
    <button class="btn outline sm" type="button" onclick="closeAdmModal(false)">Отмена</button>
    <button class="btn sm" type="button" data-modal-focus="1" onclick="closeAdmModal(true)">Вставить блок</button>
  `;
  let val = '';
  const ok = await openAdmModal({
    title: 'Расчётный / формульный блок',
    html,
    footHtml,
    onMount: (bodyEl) => {
      const ta = bodyEl.querySelector('#mFormulaTxt');
      if (ta) {
        ta.focus();
        ta.addEventListener('input', () => { val = ta.value; });
      }
    }
  });
  if (!ok || !val.trim()) return;
  insertEditorHtml(`<pre><code>${escapeHtml(val.trim())}</code></pre><p></p>`);
}

async function openTableBuilderModal() {
  const html = `
    <div class="adm-grid-2">
      <div class="adm-field">
        <label class="adm-label">Количество столбцов (2–6)</label>
        <input class="adm-input" id="mTblCols" type="number" min="2" max="6" value="3" data-no-dirty="1">
      </div>
      <div class="adm-field">
        <label class="adm-label">Количество строк данных (1–15)</label>
        <input class="adm-input" id="mTblRows" type="number" min="1" max="15" value="3" data-no-dirty="1">
      </div>
    </div>
    <div class="adm-field" style="margin-bottom:0;">
      <label class="adm-label">Заголовки столбцов (через вертикальную черту | или запятую)</label>
      <input class="adm-input" id="mTblHeaders" value="Параметр | Расчётное значение | Норматив" data-no-dirty="1">
    </div>
  `;
  const footHtml = `
    <button class="btn outline sm" type="button" onclick="closeAdmModal(false)">Отмена</button>
    <button class="btn sm" type="button" data-modal-focus="1" onclick="closeAdmModal(true)">Вставить таблицу</button>
  `;
  const state = { cols: 3, rows: 3, headers: 'Параметр | Расчётное значение | Норматив' };
  const ok = await openAdmModal({
    title: 'Вставка инженерной таблицы',
    html,
    footHtml,
    onMount: (bodyEl) => {
      const sync = () => {
        state.cols = Math.min(6, Math.max(2, parseInt(bodyEl.querySelector('#mTblCols').value, 10) || 3));
        state.rows = Math.min(15, Math.max(1, parseInt(bodyEl.querySelector('#mTblRows').value, 10) || 3));
        state.headers = bodyEl.querySelector('#mTblHeaders').value;
      };
      bodyEl.addEventListener('input', sync);
    }
  });
  if (!ok) return;
  const rawHeaders = state.headers.split(/\||,/).map(s => s.trim()).filter(Boolean);
  const ths = [];
  for (let c = 0; c < state.cols; c++) {
    ths.push(`<th>${escapeHtml(rawHeaders[c] || ('Столбец ' + (c + 1)))}</th>`);
  }
  const trs = [];
  for (let r = 0; r < state.rows; r++) {
    const tds = [];
    for (let c = 0; c < state.cols; c++) tds.push('<td>—</td>');
    trs.push(`<tr>${tds.join('')}</tr>`);
  }
  insertEditorHtml(`<table><thead><tr>${ths.join('')}</tr></thead><tbody>${trs.join('')}</tbody></table><p></p>`);
}

async function openInsertLinkModal() {
  const sel = window.getSelection();
  const ed = document.getElementById('pBodyEditor');
  const selectedTxt = (sel && ed && ed.contains(sel.anchorNode) ? sel.toString() : '').trim();

  const html = `
    <div class="adm-field">
      <label class="adm-label">Адрес ссылки (URL или страница портала)</label>
      <input class="adm-input" id="mLinkUrl" value="https://" data-no-dirty="1" placeholder="https://... или contact.html">
      <div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:7px;">
        <button type="button" class="adm-sym-chip" onclick="document.getElementById('mLinkUrl').value='contact.html'">Конструктор ТЗ (contact.html)</button>
        <button type="button" class="adm-sym-chip" onclick="document.getElementById('mLinkUrl').value='practice.html'">Портфолио (practice.html)</button>
        <button type="button" class="adm-sym-chip" onclick="document.getElementById('mLinkUrl').value='education.html'">База знаний (education.html)</button>
      </div>
    </div>
    <div class="adm-field" style="margin-bottom:0;">
      <label class="adm-label">Текст ссылки</label>
      <input class="adm-input" id="mLinkTxt" value="${escapeHtml(selectedTxt)}" data-no-dirty="1" placeholder="Например: Собрать ТЗ на проектирование ЭОМ">
    </div>
  `;
  const footHtml = `
    <button class="btn outline sm" type="button" onclick="closeAdmModal(false)">Отмена</button>
    <button class="btn sm" type="button" data-modal-focus="1" onclick="closeAdmModal(true)">Вставить ссылку</button>
  `;
  const st = { url: 'https://', text: selectedTxt };
  const ok = await openAdmModal({
    title: 'Вставка ссылки',
    html,
    footHtml,
    onMount: (bodyEl) => {
      const u = bodyEl.querySelector('#mLinkUrl');
      const t = bodyEl.querySelector('#mLinkTxt');
      if (u) u.focus();
      bodyEl.addEventListener('click', () => { st.url = u.value.trim(); st.text = t.value.trim(); });
      bodyEl.addEventListener('input', () => { st.url = u.value.trim(); st.text = t.value.trim(); });
    }
  });
  if (!ok || !st.url || st.url === 'https://') return;
  if (/^javascript:/i.test(st.url)) return;
  const label = st.text || st.url;
  const extAttrs = /^https?:\/\//i.test(st.url) ? ' target="_blank" rel="noopener"' : '';
  insertEditorHtml(`<a href="${escapeHtml(st.url)}"${extAttrs}>${escapeHtml(label)}</a>`);
}

async function promptFigureCaptionModal(relPath, defaultAlt) {
  const html = `
    <div style="display:flex;gap:14px;align-items:center;margin-bottom:14px;">
      <img src="${escapeHtml(imgDisplaySrc(relPath))}" alt="" style="width:120px;height:80px;object-fit:cover;border-radius:6px;border:1px solid var(--rule);">
      <div class="adm-muted" style="font-size:12.5px;">
        Файл: <code>${escapeHtml(relPath)}</code>
        ${lastCompressionNote ? `<div style="color:var(--ok);margin-top:4px;">${escapeHtml(lastCompressionNote)}</div>` : ''}
      </div>
    </div>
    <div class="adm-field" style="margin-bottom:0;">
      <label class="adm-label">Подпись под иллюстрацией (необязательно, отображается в <code>&lt;figcaption&gt;</code>)</label>
      <input class="adm-input" id="mFigCap" value="" data-no-dirty="1" placeholder="Например: Рис. 1. Схема селективности УЗО типа S и типа A во ВРУ">
    </div>
  `;
  const footHtml = `
    <button class="btn outline sm" type="button" onclick="closeAdmModal('__plain__')">Вставить без подписи</button>
    <button class="btn sm" type="button" data-modal-focus="1" onclick="closeAdmModal('__cap__')">Вставить с подписью</button>
  `;
  let cap = '';
  const mode = await openAdmModal({
    title: 'Параметры иллюстрации в статье',
    html,
    footHtml,
    onMount: (bodyEl) => {
      const inp = bodyEl.querySelector('#mFigCap');
      if (inp) {
        inp.focus();
        inp.addEventListener('input', () => { cap = inp.value.trim(); });
      }
    }
  });
  if (!mode) return;
  const altText = cap || defaultAlt || '';
  if (mode === '__cap__' && cap) {
    insertEditorHtml(`<figure><img src="${escapeHtml(relPath)}" data-rel-src="${escapeHtml(relPath)}" alt="${escapeHtml(altText)}"><figcaption>${escapeHtml(cap)}</figcaption></figure><p></p>`);
  } else {
    insertEditorHtml(`<p><img src="${escapeHtml(relPath)}" data-rel-src="${escapeHtml(relPath)}" alt="${escapeHtml(altText)}"></p>`);
  }
}

async function handleCoverUpload(file) {
  if (!file) return;
  try {
    const rel = await ghUploadImage(file);
    setPostCoverValue(rel);
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

async function pickPostCoverFromLibrary() {
  const chosen = await openMediaPickerModal();
  if (chosen) setPostCoverValue(chosen);
}

function setPostCoverValue(rel) {
  const inp = document.getElementById('pCover');
  const img = document.getElementById('pCoverImg');
  const clr = document.getElementById('pCoverClear');
  if (!inp || !img || !clr) return;
  inp.value = rel;
  img.src = rel ? imgDisplaySrc(rel) : '';
  img.style.display = rel ? '' : 'none';
  clr.style.display = rel ? '' : 'none';
  markDirty();
  updatePostPreview();
  schedulePostDraftAutosave();
}

function clearPostCover() {
  setPostCoverValue('');
}

async function insertEditorPhoto(file) {
  if (!file) return;
  try {
    const rel = await ghUploadImage(file);
    const titleVal = (document.getElementById('pTitle') && document.getElementById('pTitle').value.trim()) || '';
    await promptFigureCaptionModal(rel, titleVal);
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

async function insertEditorPhotoFromLibrary() {
  const chosen = await openMediaPickerModal();
  if (!chosen) return;
  const titleVal = (document.getElementById('pTitle') && document.getElementById('pTitle').value.trim()) || '';
  await promptFigureCaptionModal(chosen, titleVal);
}

function extractCleanEditorHtml() {
  if (editingPost && editingPost.sourceMode) {
    const srcTa = document.getElementById('pBodySource');
    if (srcTa) return srcTa.value.trim();
  }
  const ed = document.getElementById('pBodyEditor');
  if (!ed) return '';
  const clone = ed.cloneNode(true);
  clone.querySelectorAll('img').forEach(img => {
    const rel = img.getAttribute('data-rel-src');
    if (rel) {
      img.setAttribute('src', rel.replace(/^\/+/, ''));
      img.removeAttribute('data-rel-src');
    } else {
      const src = img.getAttribute('src') || '';
      const m = src.match(/assets\/uploads\/[^\s"'?]+/);
      if (m) img.setAttribute('src', m[0]);
    }
  });
  return clone.innerHTML.trim();
}

function collectPostPayloadFromDom() {
  const titleEl = document.getElementById('pTitle');
  if (!titleEl) return null;
  const title = titleEl.value.trim();
  const rawSlug = (document.getElementById('pSlug').value || '').trim();
  const slug = slugify(rawSlug) || slugify(title);
  const date = (document.getElementById('pDate').value || '').trim();
  return {
    title,
    slug,
    date,
    category: document.getElementById('pCategory').value,
    cover: (document.getElementById('pCover').value || '').trim().replace(/^\/+/, ''),
    excerpt: (document.getElementById('pExcerpt').value || '').trim(),
    tags: (document.getElementById('pTags').value || '').split(',').map(s => s.trim()).filter(Boolean),
    draft: Boolean(document.getElementById('pDraft').checked),
    body: extractCleanEditorHtml()
  };
}

function validatePostPayload(payload) {
  const errors = [];
  if (!payload.title || payload.title.length < 3) {
    errors.push('Укажите заголовок статьи (минимум 3 символа).');
  }
  if (!payload.slug || !/^[a-z0-9]+(?:-[a-z0-9_-]+)*$/.test(payload.slug)) {
    errors.push('Некорректный URL-slug (используйте латиницу, цифры и дефис).');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.date)) {
    errors.push('Укажите корректную дату публикации (ГГГГ-ММ-ДД).');
  }
  const plainBody = stripHtml(payload.body);
  const hasMedia = /<(img|table|iframe|svg)\b/i.test(payload.body);
  if (!payload.draft && plainBody.length < 15 && !hasMedia) {
    errors.push('Для публикации заполните текст статьи (или отметьте «Черновик»).');
  }
  if (/src=["'](data:image\/|blob:)/i.test(payload.body) || /^(data:|blob:)/i.test(payload.cover)) {
    errors.push('Обнаружено встроенное base64/blob изображение. Загрузите фото через кнопку «📷 Фото», чтобы сохранить путь в assets/uploads/.');
  }
  return errors;
}

function updatePostPreview() {
  const payload = collectPostPayloadFromDom();
  if (!payload) return;

  const metrics = calcReadingMetrics(payload.body);
  const metricsEl = document.getElementById('pMetricsLabel');
  if (metricsEl) {
    metricsEl.textContent = `${metrics.words} слов · ${metrics.chars.toLocaleString('ru-RU')} зн. · ~${metrics.mins} мин чтения`;
  }

  const titleLenEl = document.getElementById('pTitleLenHint');
  if (titleLenEl) titleLenEl.textContent = `${payload.title.length} симв.`;

  const fileHint = document.getElementById('pTargetFileHint');
  if (fileHint) {
    fileHint.textContent = (editingPost && !editingPost.isNew && editingPost.path)
      ? editingPost.path
      : `content/posts/${payload.date || 'YYYY-MM-DD'}-${payload.slug || 'slug'}.json`;
  }

  // Обновление SEO-сниппета
  const serpUrl = document.getElementById('pSerpUrl');
  const serpTitle = document.getElementById('pSerpTitle');
  const serpDesc = document.getElementById('pSerpDesc');
  const seoMeters = document.getElementById('pSeoMeters');
  const valBadge = document.getElementById('pValidationBadge');

  const effectiveDesc = payload.excerpt || stripHtml(payload.body).slice(0, 170);
  if (serpUrl) serpUrl.textContent = `https://smirnovbim.ru/blog/${payload.slug || 'url-stati'}.html`;
  if (serpTitle) serpTitle.textContent = `${payload.title || 'Заголовок статьи'} • Иван Смирнов`;
  if (serpDesc) {
    const dtPrefix = payload.date ? `${formatDate(payload.date)} — ` : '';
    serpDesc.textContent = dtPrefix + (effectiveDesc || 'Добавьте краткое описание (excerpt) для привлекательного сниппета в поиске…');
  }
  if (seoMeters) {
    const tLen = payload.title.length;
    const dLen = effectiveDesc.length;
    const tCls = (tLen >= 25 && tLen <= 75) ? 'is-good' : 'is-warn';
    const dCls = (dLen >= 80 && dLen <= 185) ? 'is-good' : 'is-warn';
    seoMeters.innerHTML = `
      <span class="${tCls}">Title: ${tLen}/70</span>
      <span class="${dCls}">Description: ${dLen}/170</span>
      <span class="${payload.cover ? 'is-good' : 'is-warn'}">OG-обложка: ${payload.cover ? 'задана ✓' : 'фолбэк автора'}</span>
      <span>Тегов: ${payload.tags.length}</span>
    `;
  }

  const errs = validatePostPayload(payload);
  if (valBadge) {
    valBadge.className = 'adm-badge ' + (errs.length ? 'draft' : 'ok');
    valBadge.textContent = errs.length ? `Проверить (${errs.length})` : 'JSON валиден ✓';
    valBadge.title = errs.join(' ');
  }

  // Живой предпросмотр тела статьи
  const previewEl = document.getElementById('pLivePreview');
  if (!previewEl) return;
  const ed = document.getElementById('pBodyEditor');
  const previewBodyHtml = ed ? ed.innerHTML : payload.body;

  previewEl.innerHTML = `
    <div class="post-meta">
      ${payload.category ? `<span class="post-cat">${escapeHtml(payload.category)}</span>` : ''}
      <span>${escapeHtml(formatDate(payload.date))}</span>
      <span>· ~${metrics.mins} мин чтения</span>
      ${payload.draft ? '<span class="adm-badge draft">ЧЕРНОВИК</span>' : ''}
    </div>
    <h1 class="post-title" style="font-size:27px;">${escapeHtml(payload.title || 'Без заголовка')}</h1>
    ${payload.excerpt ? `<p class="post-lead" style="font-size:15px;">${escapeHtml(payload.excerpt)}</p>` : ''}
    ${payload.cover ? `<div class="post-hero-img"><img src="${escapeHtml(imgDisplaySrc(payload.cover))}" alt=""></div>` : ''}
    <div class="post-body" style="font-size:15.5px;">${previewBodyHtml}</div>
    ${payload.tags.length ? `<div class="post-tags">${payload.tags.map(t => `<span class="inline-tag">${escapeHtml(t)}</span>`).join('')}</div>` : ''}
  `;
}

function htmlToHabrMarkdown(html) {
  const SITE = 'https://smirnovbim.ru';
  const toAbs = (raw) => {
    const s = String(raw || '').trim();
    if (!s || /^(https?:|mailto:|tel:|#|data:)/i.test(s)) return s;
    return `${SITE}/${s.replace(/^\/+/, '')}`;
  };
  const wrap = document.createElement('div');
  wrap.innerHTML = String(html || '');

  function walk(node, listCtx) {
    if (node.nodeType === 3) {
      return node.nodeValue.replace(/\s+/g, ' ');
    }
    if (node.nodeType !== 1) return '';
    const tag = node.tagName.toLowerCase();
    const inner = () => Array.from(node.childNodes).map(n => walk(n, listCtx)).join('');

    if (tag === 'br') return '  \n';
    if (tag === 'hr') return '\n---\n\n';
    if (tag === 'strong' || tag === 'b') {
      const t = inner().trim();
      return t ? `**${t}**` : '';
    }
    if (tag === 'em' || tag === 'i') {
      const t = inner().trim();
      return t ? `*${t}*` : '';
    }
    if (tag === 'code') {
      if (node.parentElement && node.parentElement.tagName.toLowerCase() === 'pre') {
        return node.textContent || '';
      }
      return '`' + (node.textContent || '').trim() + '`';
    }
    if (tag === 'pre') {
      return `\n\`\`\`\n${(node.textContent || '').trim()}\n\`\`\`\n\n`;
    }
    if (tag === 'a') {
      const href = toAbs(node.getAttribute('href') || '');
      const text = inner().trim() || href;
      return href ? `[${text}](${href})` : text;
    }
    if (tag === 'img') {
      const src = toAbs(node.getAttribute('src') || '');
      const alt = (node.getAttribute('alt') || '').trim();
      return src ? `\n![${alt}](${src})\n\n` : '';
    }
    if (tag === 'h1' || tag === 'h2') return `\n## ${inner().trim()}\n\n`;
    if (tag === 'h3') return `\n### ${inner().trim()}\n\n`;
    if (tag === 'h4') return `\n#### ${inner().trim()}\n\n`;
    if (tag === 'p') {
      const t = inner().trim();
      return t ? `${t}\n\n` : '';
    }
    if (tag === 'blockquote') {
      const lines = inner().trim().split('\n').map(l => `> ${l}`).join('\n');
      return lines ? `\n${lines}\n\n` : '';
    }
    if (tag === 'ul') {
      const items = Array.from(node.children)
        .filter(c => c.tagName.toLowerCase() === 'li')
        .map(li => `- ${walk(li, 'ul').trim()}`)
        .join('\n');
      return items ? `\n${items}\n\n` : '';
    }
    if (tag === 'ol') {
      const items = Array.from(node.children)
        .filter(c => c.tagName.toLowerCase() === 'li')
        .map((li, idx) => `${idx + 1}. ${walk(li, 'ol').trim()}`)
        .join('\n');
      return items ? `\n${items}\n\n` : '';
    }
    if (tag === 'li') return inner().trim();
    if (tag === 'figure') return `\n${inner().trim()}\n\n`;
    if (tag === 'figcaption') {
      const t = inner().trim();
      return t ? `*${t}*\n` : '';
    }
    return inner();
  }

  return walk(wrap, null)
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function copyPostForHabr() {
  if (!editingPost) return;
  const payload = collectPostPayloadFromDom();
  if (!payload) return;
  const SITE = 'https://smirnovbim.ru';
  const postUrl = payload.slug ? `${SITE}/blog/${encodeURIComponent(payload.slug)}.html` : `${SITE}/blog.html`;
  const coverAbs = payload.cover
    ? (/^https?:\/\//i.test(payload.cover) ? payload.cover : `${SITE}/${String(payload.cover).replace(/^\/+/, '')}`)
    : '';

  const parts = [];
  if (coverAbs) parts.push(`![${payload.title || ''}](${coverAbs})`);
  if (payload.excerpt) parts.push(payload.excerpt.trim());
  const mdBody = htmlToHabrMarkdown(payload.body || '');
  if (mdBody) parts.push(mdBody);
  parts.push(`---\n*Оригинал статьи и интерактивные стенды: [smirnovbim.ru](${postUrl})*`);

  const md = parts.join('\n\n').trim() + '\n';
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(md);
    } else {
      const ta = document.createElement('textarea');
      ta.value = md;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    showToast('Markdown для Хабра скопирован', { sub: 'Вставьте в редактор Хабра (Ctrl+V) и выберите хабы' });
  } catch (e) {
    showToast('Не удалось скопировать в буфер обмена', { type: 'err', sub: e.message });
  }
}

async function dispatchPostToSocial(platform) {
  if (!editingPost) return;
  const payload = collectPostPayloadFromDom();
  if (!payload || !payload.slug) {
    showToast('У статьи не указан URL-slug', { type: 'err' });
    return;
  }
  if (editingPost.isNew || !editingPost.path) {
    showToast('Сначала нажмите «Сохранить и опубликовать», чтобы статья попала на GitHub', { type: 'err' });
    return;
  }
  if (payload.draft) {
    showToast('Снимите галочку «Черновик» и сохраните статью перед отправкой', { type: 'err' });
    return;
  }

  const labelMap = { tg: 'Telegram (@smirnovbim)', vk: 'ВКонтакте («ЭОМ»)', all: 'Telegram + ВКонтакте' };
  const label = labelMap[platform] || platform;
  const ok = await confirmModal({
    title: `Опубликовать в ${label}?`,
    message: `Статья «${payload.title}» (${payload.slug}) будет отправлена через GitHub Actions в ${label}.`,
    confirmText: 'Отправить сейчас'
  });
  if (!ok) return;

  try {
    setStatus(`Отправка в ${label}…`, 'busy');
    const res = await fetch(`https://api.github.com/repos/${auth.repo}/actions/workflows/autopost.yml/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${auth.token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        ref: BRANCH,
        inputs: {
          mode: 'publish_slug',
          slug: payload.slug,
          platform: platform,
          send_test_message: false
        }
      })
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errJson = await res.json();
        if (errJson && errJson.message) msg = errJson.message;
      } catch (_) {}
      throw new Error(msg);
    }
    setStatus('Отправлено в очередь GitHub Actions', 'ok');
    showToast(`Запущена публикация в ${label}`, { sub: 'Пост появится в канале через ~15 секунд' });
  } catch (e) {
    setStatus('Ошибка запуска публикации', 'err');
    showToast(`Не удалось запустить публикацию: ${e.message}`, {
      type: 'err',
      sub: 'Проверьте, что у вашего GitHub-токена есть право repo/actions'
    });
  }
}

async function saveCurrentPost() {
  if (!editingPost) return;
  const payload = collectPostPayloadFromDom();
  if (!payload) return;

  const errs = validatePostPayload(payload);
  if (errs.length) {
    document.getElementById('pTitle').classList.toggle('is-invalid', !payload.title || payload.title.length < 3);
    document.getElementById('pSlug').classList.toggle('is-invalid', !payload.slug);
    showToast(errs[0], { type: 'err', sub: errs.length > 1 ? `Ещё замечаний: ${errs.length - 1}` : undefined });
    return;
  }

  let targetPath = editingPost.path;
  if (editingPost.isNew || !targetPath) {
    targetPath = `content/posts/${payload.date}-${payload.slug}.json`;
    // Защита от случайной перезаписи существующего поста с тем же именем файла
    const collision = postsListCache.find(p => p.path === targetPath);
    if (collision) {
      const overwrite = await confirmModal({
        title: 'Файл с таким URL уже существует',
        message: `В репозитории уже есть файл ${targetPath} («${collision.data.title}»). Измените URL-slug или подтвердите перезапись.`,
        confirmText: 'Перезаписать существующий',
        cancelText: 'Изменить slug',
        danger: true
      });
      if (!overwrite) return;
      editingPost.sha = collision.sha;
    }
  }

  const prevDraftKey = editingPost.path || '__new__';
  const btn = document.getElementById('savePostBtn');
  if (btn) btn.disabled = true;

  try {
    const res = await ghSaveJson(targetPath, payload, `Пост блога: ${payload.title}`, editingPost.sha);
    removeLocalPostDraft(prevDraftKey);
    removeLocalPostDraft(targetPath);

    editingPost.isNew = false;
    editingPost.path = targetPath;
    editingPost.sha = res.content.sha;
    editingPost.slugLocked = true;
    editingPost.data = JSON.parse(JSON.stringify(payload));

    const existingIdx = postsListCache.findIndex(p => p.path === targetPath);
    const entry = { path: targetPath, name: targetPath.split('/').pop(), sha: res.content.sha, data: editingPost.data };
    if (existingIdx >= 0) postsListCache[existingIdx] = entry;
    else postsListCache.unshift(entry);
    updateNavCount('posts', postsListCache.length);

    updatePostPreview();
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  } finally {
    if (btn) btn.disabled = false;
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
      { key: 'footerNotice', label: 'Краткий текст блока «Проектирование» в подвале', multi: true },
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
      { key: 'btnLab', label: 'Кнопка 2 (База знаний)' },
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
    label: 'База знаний',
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
  const q = (uiFilters.texts.query || '').trim().toLowerCase();

  const visibleFields = secObj.fields.filter(f => {
    if (!q) return true;
    const val = String(values[f.key] || '');
    return `${f.label} ${f.key} ${val}`.toLowerCase().includes(q);
  });

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Тексты страниц сайта</h2>
        <p class="adm-muted">Редактирование заголовков, подзаголовков и текстовых блоков без правки HTML-разметки.</p>
      </div>
      <button class="btn" type="button" onclick="saveSiteTexts()">Сохранить тексты</button>
    </div>

    <div class="adm-controls-bar">
      <div class="adm-pill-tabs">
        ${TEXT_SECTIONS.map(s => `
          <button class="adm-pill-btn ${s.id === secObj.id ? 'active' : ''}" type="button" onclick="switchTextSection('${s.id}')">${escapeHtml(s.label)}</button>
        `).join('')}
      </div>
      <div class="adm-search-box" style="max-width:260px;">
        <input class="adm-input" type="search" data-no-dirty="1" placeholder="Фильтр полей раздела…" value="${escapeHtml(uiFilters.texts.query)}" oninput="filterTextsFields(this.value)">
      </div>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head"><strong>Раздел: ${escapeHtml(secObj.label)}</strong></div>
      ${visibleFields.length ? visibleFields.map(f => `
        <div class="adm-field">
          <label class="adm-label">
            <span>${escapeHtml(f.label)}</span>
            <span class="adm-label-hint">${escapeHtml(f.key)}</span>
          </label>
          ${f.multi
            ? `<textarea class="adm-textarea st-input" data-st-key="${escapeHtml(f.key)}">${escapeHtml(values[f.key] || '')}</textarea>`
            : `<input class="adm-input st-input" data-st-key="${escapeHtml(f.key)}" value="${escapeHtml(values[f.key] || '')}">`
          }
        </div>
      `).join('') : '<p class="adm-muted">Полей по запросу в этом разделе не найдено.</p>'}
    </div>
  `;
}

function filterTextsFields(q) {
  collectTextsFromDom();
  uiFilters.texts.query = q;
  renderTextsTab(true);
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
    showToast(e.message, { type: 'err' });
  }
}

// ==================== 2. МЕДИАТЕКА, ЛОГОТИП, АВТОР И КЛИЕНТСКОЕ СЖАТИЕ ====================
async function renderMediaTab(useCache) {
  const host = document.getElementById('admMain');
  const [{ data: contacts }, rawUploads] = await Promise.all([
    useCache && dataCache['content/data/contacts.json'] ? dataCache['content/data/contacts.json'] : ghGetJson('content/data/contacts.json'),
    useCache && uploadsListCache.length ? Promise.resolve(uploadsListCache) : ghListDir('assets/uploads')
  ]);
  const uploads = rawUploads.filter(f => /\.(png|jpe?g|webp|gif|svg)$/i.test(f.name));
  uploadsListCache = uploads;
  updateNavCount('media', uploads.length);

  const totalBytes = uploads.reduce((s, f) => s + (Number(f.size) || 0), 0);
  const currentLogo = contacts.logo || '';

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Медиатека и клиентская оптимизация (${uploads.length})</h2>
        <p class="adm-muted">Сжатие фото через Canvas перед коммитом в <code>assets/uploads/</code> (общий объём: ${formatKb(totalBytes)}).</p>
      </div>
      <button class="btn outline sm" type="button" onclick="uploadsListCache=[];renderMediaTab(false)">↻ Обновить список</button>
    </div>

    ${renderImgOptBarHtml()}

    <div class="adm-grid-2">
      <div class="adm-subcard">
        <div class="adm-subcard-head">
          <strong>Логотип в шапке сайта (вместо «ИС»)</strong>
        </div>
        <div class="adm-img-box">
          ${currentLogo
            ? `<img class="adm-img-preview" id="brandLogoPreview" src="${escapeHtml(imgDisplaySrc(currentLogo))}" style="width:68px;height:68px;object-fit:contain;padding:4px;" alt="">`
            : `<div class="brand-monogram" id="brandLogoFallback" style="width:54px;height:54px;font-size:16px;">ИС</div>`}
          <div style="flex:1;min-width:180px;">
            <p class="adm-muted" style="margin-bottom:10px;font-size:12.5px;">PNG, WebP или SVG с прозрачным фоном.</p>
            <div style="display:flex;gap:8px;flex-wrap:wrap;">
              <label class="btn sm" style="cursor:pointer;">
                Загрузить логотип
                <input type="file" accept="image/png,image/svg+xml,image/webp,image/jpeg" data-no-dirty="1" style="display:none;" onchange="uploadBrandLogo(this.files[0]);this.value='';">
              </label>
              ${currentLogo ? `<button class="adm-danger-btn" type="button" onclick="resetBrandLogo()">Вернуть «ИС»</button>` : ''}
            </div>
          </div>
        </div>
      </div>

      <div class="adm-subcard">
        <div class="adm-subcard-head">
          <strong>Портрет автора на главной странице</strong>
        </div>
        <div class="adm-img-box">
          <img class="adm-img-preview" id="authorImg" src="${escapeHtml(imgDisplaySrc('assets/author.jpg'))}" style="width:84px;height:104px;" alt="">
          <div style="flex:1;min-width:180px;">
            <p class="adm-muted" style="margin-bottom:10px;font-size:12.5px;">Файл <code>assets/author.jpg</code> (автосжатие JPEG).</p>
            <label class="btn sm" style="cursor:pointer;">
              Заменить портрет
              <input type="file" accept="image/jpeg,image/png,image/webp" data-no-dirty="1" style="display:none;" onchange="replaceAuthorPhoto(this.files[0]);this.value='';">
            </label>
          </div>
        </div>
      </div>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head">
        <strong>Файлы в assets/uploads/ (${uploads.length})</strong>
        <label class="btn sm" style="cursor:pointer;">
          + Загрузить и сжать фото
          <input type="file" accept="image/*" multiple data-no-dirty="1" style="display:none;" onchange="uploadToGallery(this.files);this.value='';">
        </label>
      </div>

      <div class="adm-controls-bar" style="margin-bottom:12px;">
        <div class="adm-search-box">
          <input class="adm-input" type="search" data-no-dirty="1" placeholder="Поиск файла по названию…" value="${escapeHtml(uiFilters.media.query)}" oninput="setMediaFilter('query', this.value)">
        </div>
        <select class="adm-select adm-sort-select" data-no-dirty="1" onchange="setMediaFilter('sort', this.value)">
          <option value="newest" ${uiFilters.media.sort === 'newest' ? 'selected' : ''}>Сначала новые</option>
          <option value="size_desc" ${uiFilters.media.sort === 'size_desc' ? 'selected' : ''}>Сначала крупные (КБ)</option>
          <option value="name_asc" ${uiFilters.media.sort === 'name_asc' ? 'selected' : ''}>По имени файла (A–Z)</option>
        </select>
      </div>

      <div class="adm-media-grid" id="admMediaGridHost"></div>
    </div>
  `;
  renderMediaCardsOnly();
}

function setMediaFilter(key, val) {
  uiFilters.media[key] = val;
  renderMediaCardsOnly();
}

function renderMediaCardsOnly() {
  const wrap = document.getElementById('admMediaGridHost');
  if (!wrap) return;
  const q = (uiFilters.media.query || '').trim().toLowerCase();
  const list = uploadsListCache.filter(f => !q || f.name.toLowerCase().includes(q));

  if (uiFilters.media.sort === 'size_desc') {
    list.sort((a, b) => (Number(b.size) || 0) - (Number(a.size) || 0));
  } else if (uiFilters.media.sort === 'name_asc') {
    list.sort((a, b) => a.name.localeCompare(b.name));
  } else {
    list.sort((a, b) => b.name.localeCompare(a.name));
  }

  if (!list.length) {
    wrap.innerHTML = '<p class="adm-muted">Изображений по вашему запросу не найдено.</p>';
    return;
  }

  wrap.innerHTML = list.map(f => `
    <div class="adm-media-card">
      <img src="${escapeHtml(imgDisplaySrc(f.path))}" alt="" loading="lazy" data-path="${escapeHtml(f.path)}" data-size="${Number(f.size) || 0}" onclick="previewMediaModal(this.dataset.path, this.dataset.size)">
      <div class="adm-media-card-body">
        <div class="adm-media-name" title="${escapeHtml(f.name)}">${escapeHtml(f.name)}</div>
        <div class="adm-media-size">${formatKb(f.size || 0)}</div>
        <div style="display:flex;gap:6px;">
          <button class="btn outline sm" type="button" style="flex:1;" data-path="${escapeHtml(f.path)}" onclick="copyMediaPath(this.dataset.path)">Копировать путь</button>
          <button class="adm-danger-btn" type="button" data-path="${escapeHtml(f.path)}" data-sha="${escapeHtml(f.sha)}" onclick="deleteMedia(this.dataset.path, this.dataset.sha)" title="Удалить файл">✕</button>
        </div>
      </div>
    </div>
  `).join('');
}

function previewMediaModal(path, sizeBytes) {
  openAdmModal({
    title: path.split('/').pop(),
    wide: true,
    html: `
      <div style="text-align:center;background:#080A0F;padding:12px;border-radius:8px;border:1px solid var(--rule);margin-bottom:12px;">
        <img src="${escapeHtml(imgDisplaySrc(path))}" alt="" style="max-width:100%;max-height:56vh;object-fit:contain;">
      </div>
      <div class="adm-muted" style="font-size:12.5px;display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;">
        <span>Путь: <code>${escapeHtml(path)}</code></span>
        <span>Размер: <strong>${formatKb(sizeBytes)}</strong></span>
      </div>
    `,
    footHtml: `
      <button class="btn outline sm" type="button" data-path="${escapeHtml(path)}" onclick="copyMediaPath(this.dataset.path)">Скопировать путь</button>
      <button class="btn sm" type="button" data-modal-focus="1" onclick="closeAdmModal(true)">Закрыть</button>
    `
  });
}

async function uploadBrandLogo(file) {
  if (!file) return;
  try {
    const rel = await ghUploadImage(file, undefined, { preserveAlpha: true, maxDim: 512 });
    const entry = dataCache['content/data/contacts.json'] || await ghGetJson('content/data/contacts.json');
    entry.data.logo = rel;
    await ghSaveJson('content/data/contacts.json', entry.data, 'Обновлён логотип в шапке');
    renderMediaTab(true);
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

async function resetBrandLogo() {
  const ok = await confirmModal({
    title: 'Возврат монограммы «ИС»',
    message: 'Убрать пользовательский логотип в шапке и вернуть фирменную монограмму «ИС»?',
    confirmText: 'Вернуть «ИС»'
  });
  if (!ok) return;
  try {
    const entry = dataCache['content/data/contacts.json'] || await ghGetJson('content/data/contacts.json');
    entry.data.logo = '';
    await ghSaveJson('content/data/contacts.json', entry.data, 'Возвращена монограмма ИС в шапке');
    renderMediaTab(true);
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

async function replaceAuthorPhoto(file) {
  if (!file) return;
  try {
    await ghUploadImage(file, 'assets/author.jpg', { forceMime: 'image/jpeg', maxDim: 1200, quality: 0.88 });
    const imgEl = document.getElementById('authorImg');
    if (imgEl) imgEl.src = imgDisplaySrc('assets/author.jpg');
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

async function uploadToGallery(files) {
  if (!files || !files.length) return;
  try {
    let totalBefore = 0;
    let totalAfter = 0;
    for (const f of files) {
      totalBefore += f.size || 0;
      const optPreview = await optimizeImageClient(f);
      totalAfter += optPreview.newBytes || f.size || 0;
      await ghUploadImage(f);
    }
    if (files.length > 1) {
      const pct = totalBefore > 0 ? Math.round((1 - totalAfter / totalBefore) * 100) : 0;
      showToast(`Загружено файлов: ${files.length}`, {
        type: 'ok',
        sub: `Суммарно: ${formatKb(totalBefore)} → ${formatKb(totalAfter)} (−${Math.max(0, pct)}%)`
      });
    }
    uploadsListCache = [];
    renderMediaTab(false);
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

function copyMediaPath(p) {
  copyToClipboardSafe(p, 'Путь скопирован: ' + p);
}

async function deleteMedia(path, sha) {
  const ok = await confirmModal({
    title: 'Удаление изображения',
    message: `Удалить файл ${path}? Если изображение используется в статьях или кейсах портфолио, оно перестанет отображаться.`,
    confirmText: 'Удалить файл',
    danger: true
  });
  if (!ok) return;
  try {
    await ghDeleteFile(path, sha, `Удалено фото: ${path}`);
    uploadsListCache = uploadsListCache.filter(f => f.path !== path);
    renderMediaTab(true);
  } catch (e) {
    showToast(e.message, { type: 'err' });
  }
}

// ==================== 3. ПОРТФОЛИО (5 СЕКЦИЙ, ПОИСК, СОРТИРОВКА, СЖАТИЕ ФОТО) ====================
const PF_CATS = [
  { id: 'ahp', label: '01 · Архитектурно-художественная подсветка (АХП)' },
  { id: 'eom', label: '02 · Инженерия и электроснабжение жилья (ЭОМ)' },
  { id: 'asuz', label: '02 · Автоматизация зданий / Умный дом (АСУЗ)' },
  { id: 'ss', label: '02 · Слаботочные системы (СС)' },
  { id: 'special', label: '03 · Специальные и промышленные объекты' },
  { id: 'nku', label: '04 · Щитовое оборудование и схемотехника НКУ' },
  { id: 'grounding', label: '05 · Заземление и молниезащита' },
  { id: 'light', label: 'Светотехника / Освещение' },
  { id: 'bim', label: 'BIM / Revit MEP' }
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

async function renderPortfolioTab(useCache) {
  const host = document.getElementById('admMain');
  const { data } = useCache && dataCache['content/data/portfolio.json']
    ? dataCache['content/data/portfolio.json']
    : await ghGetJson('content/data/portfolio.json');
  const items = data.items || [];
  updateNavCount('portfolio', items.length);

  if (editingPfIdx !== null && items[editingPfIdx]) {
    renderPortfolioEditor(editingPfIdx);
    return;
  }
  editingPfIdx = null;

  const secCounts = { all: items.length };
  PF_SHOWCASE_SECTIONS.forEach(s => {
    secCounts[s.key] = items.filter(c => matchAdminPortfolioSection(c, s.key)).length;
  });

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Портфолио объектов (${items.length})</h2>
        <p class="adm-muted">Двухуровневая витрина из 5 разделов (<code>practice.html</code>), паспорта объектов, галереи с автосжатием и этапы работ.</p>
      </div>
      <div class="adm-inline-actions">
        <button class="btn outline" type="button" onclick="addPortfolioItem()">+ Новый объект</button>
        <button class="btn" type="button" onclick="savePortfolio()">Сохранить порядок и список</button>
      </div>
    </div>

    <div class="adm-controls-bar">
      <div class="adm-search-box">
        <input class="adm-input" type="search" data-no-dirty="1" placeholder="Поиск по названию, метке, городу, тегам…" value="${escapeHtml(uiFilters.portfolio.query)}" oninput="setPortfolioFilter('query', this.value)">
      </div>
      <div class="adm-pill-tabs">
        <button type="button" class="adm-pill-btn ${uiFilters.portfolio.section === 'all' ? 'active' : ''}" onclick="setPortfolioFilter('section', 'all')">Все (${secCounts.all})</button>
        ${PF_SHOWCASE_SECTIONS.map(s => `
          <button type="button" class="adm-pill-btn ${uiFilters.portfolio.section === s.key ? 'active' : ''}" onclick="setPortfolioFilter('section', '${s.key}')">${escapeHtml(s.code)} (${secCounts[s.key]})</button>
        `).join('')}
      </div>
      <select class="adm-select adm-sort-select" data-no-dirty="1" onchange="setPortfolioFilter('sort', this.value)">
        <option value="order" ${uiFilters.portfolio.sort === 'order' ? 'selected' : ''}>Порядок витрины</option>
        <option value="title_asc" ${uiFilters.portfolio.sort === 'title_asc' ? 'selected' : ''}>По названию (А–Я)</option>
        <option value="photos_desc" ${uiFilters.portfolio.sort === 'photos_desc' ? 'selected' : ''}>По числу фото</option>
      </select>
    </div>

    <div class="adm-list" id="admPortfolioListWrap"></div>
  `;
  renderPortfolioRowsOnly();
}

function setPortfolioFilter(key, val) {
  uiFilters.portfolio[key] = val;
  if (key === 'query' || key === 'sort') renderPortfolioRowsOnly();
  else renderPortfolioTab(true);
}

function renderPortfolioRowsOnly() {
  const wrap = document.getElementById('admPortfolioListWrap');
  if (!wrap || !dataCache['content/data/portfolio.json']) return;
  const items = dataCache['content/data/portfolio.json'].data.items || [];
  const f = uiFilters.portfolio;
  const q = (f.query || '').trim().toLowerCase();

  let indexed = items.map((c, idx) => ({ c, idx })).filter(({ c }) => {
    if (!matchAdminPortfolioSection(c, f.section)) return false;
    if (!q) return true;
    const hay = [c.title, c.code, c.area, c.location, c.desc, (c.tags || []).join(' '), (c.category || []).join(' ')].join(' ').toLowerCase();
    return hay.includes(q);
  });

  if (f.sort === 'title_asc') {
    indexed.sort((a, b) => String(a.c.title || '').localeCompare(String(b.c.title || ''), 'ru'));
  } else if (f.sort === 'photos_desc') {
    const cnt = x => (Array.isArray(x.gallery) ? x.gallery.length : 0) || (x.image ? 1 : 0);
    indexed.sort((a, b) => cnt(b.c) - cnt(a.c));
  }

  if (!indexed.length) {
    wrap.innerHTML = '<div class="adm-subcard"><p class="adm-muted">Объекты по заданному фильтру не найдены.</p></div>';
    return;
  }

  const canReorder = f.section === 'all' && !q && f.sort === 'order';

  wrap.innerHTML = indexed.map(({ c, idx }) => {
    const thumb = c.image || (Array.isArray(c.gallery) && c.gallery[0] && c.gallery[0].url) || '';
    const photoCount = (Array.isArray(c.gallery) ? c.gallery.length : 0) || (c.image ? 1 : 0);
    const lcCount = Array.isArray(c.lifecycle) ? c.lifecycle.length : 0;
    const matchedSecs = PF_SHOWCASE_SECTIONS.filter(s => matchAdminPortfolioSection(c, s.key)).map(s => s.code);
    return `
      <div class="adm-item-row">
        ${thumb ? `<img class="adm-item-thumb" src="${escapeHtml(imgDisplaySrc(thumb))}" alt="" loading="lazy">` : ''}
        <div class="adm-item-info">
          <div class="adm-item-title">${escapeHtml(c.title || 'Новый объект')}</div>
          <div class="adm-item-meta">
            ${c.code ? `<span>${escapeHtml(c.code)}</span>` : ''}
            ${c.area ? `<span>${escapeHtml(c.area)}</span>` : ''}
            ${matchedSecs.map(sc => `<span class="adm-badge">${escapeHtml(sc)}</span>`).join('')}
            <span class="adm-badge ice">📷 ${photoCount}</span>
            ${lcCount ? `<span class="adm-badge">Этапов: ${lcCount}</span>` : ''}
          </div>
        </div>
        <div class="adm-item-actions">
          ${canReorder ? `
            <button class="adm-move-btn" type="button" title="Выше" ${idx === 0 ? 'disabled' : ''} onclick="movePortfolioItem(${idx}, -1)">↑</button>
            <button class="adm-move-btn" type="button" title="Ниже" ${idx === items.length - 1 ? 'disabled' : ''} onclick="movePortfolioItem(${idx}, 1)">↓</button>
          ` : ''}
          <button class="btn outline sm" type="button" onclick="openPortfolioEditor(${idx})">Редактировать</button>
          <button class="adm-danger-btn" type="button" onclick="removePortfolioItem(${idx})">Удалить</button>
        </div>
      </div>
    `;
  }).join('');
}

function movePortfolioItem(idx, delta) {
  const items = dataCache['content/data/portfolio.json'].data.items;
  const target = idx + delta;
  if (target < 0 || target >= items.length) return;
  const [moved] = items.splice(idx, 1);
  items.splice(target, 0, moved);
  markDirty();
  renderPortfolioRowsOnly();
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
        <h2>Объект #${idx + 1}: ${escapeHtml((c.title || '').slice(0, 46))}</h2>
      </div>
      <button class="btn" type="button" onclick="savePortfolioEditor()">Сохранить и опубликовать</button>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head"><strong>1. Паспорт объекта и привязка к витрине</strong></div>
      <div class="adm-grid-2">
        <div class="adm-field"><label class="adm-label">Название объекта</label><input class="adm-input" id="pfTitle" value="${escapeHtml(c.title || '')}"></div>
        <div class="adm-field"><label class="adm-label">Метка сверху (например REVIT BIM · LOD 400)</label><input class="adm-input" id="pfCode" value="${escapeHtml(c.code || '')}"></div>
        <div class="adm-field"><label class="adm-label">Площадь / мощность (например 118 м² · 15 кВт 3Ф)</label><input class="adm-input" id="pfArea" value="${escapeHtml(c.area || '')}"></div>
        <div class="adm-field"><label class="adm-label">Ключевой показатель на карточке</label><input class="adm-input" id="pfMetric" value="${escapeHtml(c.highlightMetric || '')}"></div>
        <div class="adm-field"><label class="adm-label">Год реализации</label><input class="adm-input" id="pfYear" value="${escapeHtml(c.year || '')}" placeholder="2026"></div>
        <div class="adm-field"><label class="adm-label">Локация / город</label><input class="adm-input" id="pfLocation" value="${escapeHtml(c.location || '')}" placeholder="Москва"></div>
        <div class="adm-field"><label class="adm-label">Среда проектирования / САПР</label><input class="adm-input" id="pfPlatform" value="${escapeHtml(c.bimPlatform || '')}" placeholder="Autodesk Revit MEP"></div>
        <div class="adm-field"><label class="adm-label">Текущая стадия</label><input class="adm-input" id="pfStageSummary" value="${escapeHtml(c.stageSummary || '')}" placeholder="Сдан в эксплуатацию"></div>
      </div>

      <div class="adm-field">
        <label class="adm-label">Разделы витрины (5 направлений practice.html)</label>
        <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(270px,1fr));gap:8px;padding:6px 0;">
          ${PF_CATS.map(ct => `
            <label class="adm-check">
              <input type="checkbox" class="pf-cat-chk" value="${ct.id}" ${cats.includes(ct.id) ? 'checked' : ''}>
              <span>${escapeHtml(ct.label)}</span>
            </label>
          `).join('')}
        </div>
      </div>

      <div class="adm-field"><label class="adm-label">Описание объекта (первые 3 строки видны на превью карточки, полный текст — в модальном паспорте)</label><textarea class="adm-textarea" id="pfDesc" style="min-height:130px;">${escapeHtml(c.desc || '')}</textarea></div>

      <div class="adm-grid-3">
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Теги (через запятую)</label><input class="adm-input" id="pfTags" value="${escapeHtml((c.tags || []).join(', '))}"></div>
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Тип объекта для кнопки «Заказать ТЗ»</label><input class="adm-input" id="pfOrderObj" value="${escapeHtml(c.orderObj || 'Квартира / апартаменты')}"></div>
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Раздел проекта для кнопки «Заказать ТЗ»</label><input class="adm-input" id="pfOrderSec" value="${escapeHtml(c.orderSec || 'ЭОМ (Электроснабжение и щит)')}"></div>
      </div>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head">
        <strong>2. Галерея фотографий и чертежей (${gallery.length})</strong>
        <div class="adm-inline-actions">
          <button class="btn outline sm" type="button" onclick="pickPortfolioPhotoFromLibrary(${idx})">🖼 Из медиатеки</button>
          <label class="btn sm" style="cursor:pointer;">
            + Загрузить и сжать фото
            <input type="file" accept="image/*" multiple data-no-dirty="1" style="display:none;" onchange="uploadPortfolioPhotos(${idx}, this.files);this.value='';">
          </label>
        </div>
      </div>
      ${renderImgOptBarHtml()}
      <p class="adm-muted" style="margin-bottom:12px;">На карточке витрины обложка автоматически вписывается в формат <code>3:2</code> с мягким размытием краёв (<code>.case-blur-bg</code>), а остальные кадры подгружаются лениво (<code>data-src</code>) при открытии паспорта.</p>
      <div id="pfGalleryList">
        ${gallery.length ? gallery.map((g, gi) => `
          <div class="adm-item-row" data-gal-idx="${gi}" style="margin-bottom:10px;align-items:flex-start;">
            <img class="adm-item-thumb" src="${escapeHtml(imgDisplaySrc(g.url))}" style="width:108px;height:76px;object-fit:contain;background:#080B12;" alt="" loading="lazy">
            <div style="flex:1;display:grid;gap:8px;min-width:200px;">
              <div class="adm-grid-2">
                <select class="adm-select pf-gal-kind">
                  ${PF_PHOTO_KINDS.map(k => `<option value="${escapeHtml(k)}" ${g.kind === k ? 'selected' : ''}>${escapeHtml(k)}</option>`).join('')}
                </select>
                <input class="adm-input pf-gal-cap" value="${escapeHtml(g.caption || '')}" placeholder="Подпись к кадру / листу чертежа">
              </div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
                ${gi > 0 ? `<button class="btn outline sm" type="button" onclick="makePortfolioCover(${idx}, ${gi})">Сделать обложкой</button>` : '<span class="adm-badge ok">Обложка 3:2</span>'}
                <button class="adm-move-btn" type="button" title="Выше" ${gi === 0 ? 'disabled' : ''} onclick="movePortfolioPhoto(${idx}, ${gi}, -1)">↑</button>
                <button class="adm-move-btn" type="button" title="Ниже" ${gi === gallery.length - 1 ? 'disabled' : ''} onclick="movePortfolioPhoto(${idx}, ${gi}, 1)">↓</button>
                <code style="font-size:11px;color:var(--ink-dim);">${escapeHtml(g.url)}</code>
                <button class="adm-danger-btn" type="button" style="margin-left:auto;" onclick="removePortfolioPhoto(${idx}, ${gi})">Убрать из кейса</button>
              </div>
            </div>
          </div>
        `).join('') : '<p class="adm-muted">Фотографий пока нет — на сайте будет показан архитектурный векторный эскиз.</p>'}
      </div>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head">
        <strong>3. Жизненный цикл объекта (${lifecycle.length})</strong>
        <div class="adm-inline-actions">
          ${!lifecycle.length ? `<button class="btn outline sm" type="button" onclick="fillDefaultLifecycle(${idx})">+ Типовой цикл (6 этапов)</button>` : ''}
          <button class="btn outline sm" type="button" onclick="addLifecycleStep(${idx})">+ Добавить этап</button>
        </div>
      </div>
      <div id="pfLifecycleList">
        ${lifecycle.length ? lifecycle.map((s, si) => `
          <div class="adm-subcard" data-lc-idx="${si}" style="background:#0B0E15;margin-bottom:10px;padding:14px;">
            <div class="adm-grid-2">
              <div class="adm-field"><label class="adm-label">Этап</label><input class="adm-input pf-lc-stage" value="${escapeHtml(s.stage || '')}"></div>
              <div style="display:grid;grid-template-columns:1fr 1fr auto;gap:8px;align-items:end;margin-bottom:15px;">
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
            <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Выполненные работы</label><input class="adm-input pf-lc-note" value="${escapeHtml(s.note || '')}"></div>
          </div>
        `).join('') : '<p class="adm-muted">Этапы не заданы. Нажмите «+ Типовой цикл (6 этапов)» или добавьте вручную.</p>'}
      </div>
    </div>

    <div class="adm-subcard">
      <div class="adm-subcard-head"><strong>4. Инженерные решения и состав рабочей документации</strong></div>
      <div class="adm-grid-2">
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Ключевые инженерные решения (по 1 пункту на строке)</label><textarea class="adm-textarea" id="pfSolutions" style="min-height:140px;">${escapeHtml((c.solutions || []).join('\n'))}</textarea></div>
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Выданные листы документации (по 1 на строке)</label><textarea class="adm-textarea" id="pfSheets" style="min-height:140px;">${escapeHtml((c.sheets || []).join('\n'))}</textarea></div>
      </div>
    </div>
  `;
}

function collectPortfolioEditorFromDom() {
  if (editingPfIdx === null || !dataCache['content/data/portfolio.json']) return;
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
  c.orderObj = (document.getElementById('pfOrderObj').value || '').trim() || 'Квартира / апартаменты';
  c.orderSec = (document.getElementById('pfOrderSec').value || '').trim() || 'ЭОМ (Электроснабжение и щит)';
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
    markDirty();
    renderPortfolioTab(true);
  } catch (e) {
    showToast(e.message, { type: 'err' });
  }
}

async function pickPortfolioPhotoFromLibrary(idx) {
  const chosen = await openMediaPickerModal();
  if (!chosen) return;
  collectPortfolioEditorFromDom();
  const c = dataCache['content/data/portfolio.json'].data.items[idx];
  if (!Array.isArray(c.gallery)) c.gallery = [];
  c.gallery.push({ url: chosen, caption: '', kind: 'Готовый объект' });
  c.image = c.gallery[0] ? c.gallery[0].url : '';
  markDirty();
  renderPortfolioTab(true);
}

function makePortfolioCover(idx, gi) {
  collectPortfolioEditorFromDom();
  const c = dataCache['content/data/portfolio.json'].data.items[idx];
  const [chosen] = c.gallery.splice(gi, 1);
  c.gallery.unshift(chosen);
  c.image = chosen.url;
  markDirty();
  renderPortfolioTab(true);
}

function movePortfolioPhoto(idx, gi, delta) {
  collectPortfolioEditorFromDom();
  const c = dataCache['content/data/portfolio.json'].data.items[idx];
  const target = gi + delta;
  if (target < 0 || target >= c.gallery.length) return;
  const [item] = c.gallery.splice(gi, 1);
  c.gallery.splice(target, 0, item);
  c.image = c.gallery[0] ? c.gallery[0].url : '';
  markDirty();
  renderPortfolioTab(true);
}

function removePortfolioPhoto(idx, gi) {
  collectPortfolioEditorFromDom();
  const c = dataCache['content/data/portfolio.json'].data.items[idx];
  c.gallery.splice(gi, 1);
  c.image = c.gallery[0] ? c.gallery[0].url : '';
  markDirty();
  renderPortfolioTab(true);
}

function fillDefaultLifecycle(idx) {
  collectPortfolioEditorFromDom();
  dataCache['content/data/portfolio.json'].data.items[idx].lifecycle = JSON.parse(JSON.stringify(DEFAULT_LIFECYCLE));
  markDirty();
  renderPortfolioTab(true);
}

function addLifecycleStep(idx) {
  collectPortfolioEditorFromDom();
  const c = dataCache['content/data/portfolio.json'].data.items[idx];
  if (!Array.isArray(c.lifecycle)) c.lifecycle = [];
  c.lifecycle.push({ stage: '', status: 'done', date: '', note: '' });
  markDirty();
  renderPortfolioTab(true);
}

function removeLifecycleStep(idx, si) {
  collectPortfolioEditorFromDom();
  dataCache['content/data/portfolio.json'].data.items[idx].lifecycle.splice(si, 1);
  markDirty();
  renderPortfolioTab(true);
}

function addPortfolioItem() {
  const items = dataCache['content/data/portfolio.json'].data.items;
  const defaultCat = (uiFilters.portfolio.section && uiFilters.portfolio.section !== 'all' && uiFilters.portfolio.section !== 'housing')
    ? [uiFilters.portfolio.section]
    : ['eom'];
  items.push({
    id: 'case-' + String(items.length + 1).padStart(2, '0') + '-' + Date.now().toString(36).slice(-3),
    code: 'КЕЙС ' + String(items.length + 1).padStart(2, '0') + ' · REVIT BIM',
    category: defaultCat,
    categoryLabel: 'ЭОМ · BIM',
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
  markDirty();
  renderPortfolioTab(true);
}

async function removePortfolioItem(idx) {
  const item = dataCache['content/data/portfolio.json'].data.items[idx];
  const ok = await confirmModal({
    title: 'Удаление объекта портфолио',
    message: `Удалить объект «${(item && item.title) || '#' + (idx + 1)}» из списка портфолио? Не забудьте нажать «Сохранить» для записи изменений на GitHub.`,
    confirmText: 'Удалить объект',
    danger: true
  });
  if (!ok) return;
  dataCache['content/data/portfolio.json'].data.items.splice(idx, 1);
  editingPfIdx = null;
  markDirty();
  renderPortfolioTab(true);
}

async function savePortfolioEditor() {
  collectPortfolioEditorFromDom();
  await savePortfolio();
}

async function savePortfolio() {
  try {
    const items = dataCache['content/data/portfolio.json'].data.items || [];
    updateNavCount('portfolio', items.length);
    await ghSaveJson('content/data/portfolio.json', dataCache['content/data/portfolio.json'].data, 'Обновление портфолио');
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

// ==================== 4. УСЛУГИ ====================
async function renderServicesTab(useCache) {
  const host = document.getElementById('admMain');
  const { data } = useCache && dataCache['content/data/services.json']
    ? dataCache['content/data/services.json']
    : await ghGetJson('content/data/services.json');
  const items = data.items || [];
  updateNavCount('services', items.length);

  const q = (uiFilters.services.query || '').trim().toLowerCase();

  host.innerHTML = `
    <div class="adm-head-row">
      <div><h2>Услуги (${items.length})</h2><p class="adm-muted">Направления проектирования на странице «Проектная практика» с привязкой к конструктору ТЗ.</p></div>
      <div class="adm-inline-actions">
        <button class="btn outline" type="button" onclick="addServiceItem()">+ Добавить услугу</button>
        <button class="btn" type="button" onclick="saveServices()">Сохранить услуги</button>
      </div>
    </div>

    <div class="adm-controls-bar">
      <div class="adm-search-box">
        <input class="adm-input" type="search" data-no-dirty="1" placeholder="Поиск услуги по названию или описанию…" value="${escapeHtml(uiFilters.services.query)}" oninput="filterServicesList(this.value)">
      </div>
    </div>

    ${items.map((s, i) => {
      const match = !q || `${s.code || ''} ${s.title || ''} ${s.desc || ''} ${s.typicalMetrics || ''}`.toLowerCase().includes(q);
      return `
        <div class="adm-subcard" data-sv-idx="${i}" style="${match ? '' : 'display:none;'}">
          <div class="adm-subcard-head">
            <strong>${escapeHtml(s.code || 'Услуга #' + (i + 1))} · ${escapeHtml(s.title || '')}</strong>
            <div class="adm-inline-actions">
              <button class="adm-move-btn" type="button" ${i === 0 ? 'disabled' : ''} onclick="moveServiceItem(${i}, -1)">↑</button>
              <button class="adm-move-btn" type="button" ${i === items.length - 1 ? 'disabled' : ''} onclick="moveServiceItem(${i}, 1)">↓</button>
              <button class="adm-danger-btn" type="button" onclick="removeServiceItem(${i})">Удалить</button>
            </div>
          </div>
          <div class="adm-grid-3">
            <div class="adm-field"><label class="adm-label">Код направления</label><input class="adm-input sv-code" value="${escapeHtml(s.code || '')}" placeholder="01 · ЭОМ КВАРТИР"></div>
            <div class="adm-field"><label class="adm-label">Название</label><input class="adm-input sv-title" value="${escapeHtml(s.title || '')}"></div>
            <div class="adm-field"><label class="adm-label">Нормативы и метрики</label><input class="adm-input sv-metrics" value="${escapeHtml(s.typicalMetrics || '')}"></div>
          </div>
          <div class="adm-field"><label class="adm-label">Описание услуги</label><textarea class="adm-textarea sv-desc">${escapeHtml(s.desc || '')}</textarea></div>
          <div class="adm-field"><label class="adm-label">Инженерная ценность для заказчика</label><textarea class="adm-textarea sv-val" style="min-height:64px;">${escapeHtml(s.clientValue || '')}</textarea></div>
          <div class="adm-field"><label class="adm-label">Состав выдаваемой документации (по 1 пункту на строке)</label><textarea class="adm-textarea sv-deliv">${escapeHtml((s.deliverables || []).join('\n'))}</textarea></div>
          <div class="adm-grid-2">
            <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Предзаполнение ТЗ: Тип объекта</label><input class="adm-input sv-pobj" value="${escapeHtml(s.presetObj || '')}"></div>
            <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Предзаполнение ТЗ: Раздел проекта</label><input class="adm-input sv-psec" value="${escapeHtml(s.presetSec || '')}"></div>
          </div>
        </div>
      `;
    }).join('')}
  `;
}

function collectServicesFromDom() {
  if (!dataCache['content/data/services.json']) return;
  const items = dataCache['content/data/services.json'].data.items;
  document.querySelectorAll('[data-sv-idx]').forEach(card => {
    const i = parseInt(card.dataset.svIdx, 10);
    if (!items[i]) return;
    items[i].code = card.querySelector('.sv-code').value.trim();
    items[i].title = card.querySelector('.sv-title').value.trim();
    items[i].typicalMetrics = card.querySelector('.sv-metrics').value.trim();
    items[i].desc = card.querySelector('.sv-desc').value.trim();
    items[i].clientValue = card.querySelector('.sv-val').value.trim();
    items[i].deliverables = card.querySelector('.sv-deliv').value.split('\n').map(s => s.trim()).filter(Boolean);
    items[i].presetObj = card.querySelector('.sv-pobj').value.trim();
    items[i].presetSec = card.querySelector('.sv-psec').value.trim();
  });
}

function filterServicesList(q) {
  collectServicesFromDom();
  uiFilters.services.query = q;
  renderServicesTab(true);
}

function addServiceItem() {
  collectServicesFromDom();
  const items = dataCache['content/data/services.json'].data.items;
  const num = String(items.length + 1).padStart(2, '0');
  items.push({
    code: `${num} · НАПРАВЛЕНИЕ`,
    title: 'Новая инженерная услуга',
    desc: '',
    deliverables: [],
    clientValue: '',
    typicalMetrics: 'Revit BIM · ГОСТ Р 21.101',
    presetObj: 'Квартира / апартаменты',
    presetSec: 'ЭОМ (Электроснабжение и щит)'
  });
  markDirty();
  renderServicesTab(true);
}

function moveServiceItem(idx, delta) {
  collectServicesFromDom();
  const items = dataCache['content/data/services.json'].data.items;
  const target = idx + delta;
  if (target < 0 || target >= items.length) return;
  const [m] = items.splice(idx, 1);
  items.splice(target, 0, m);
  markDirty();
  renderServicesTab(true);
}

async function removeServiceItem(idx) {
  const s = dataCache['content/data/services.json'].data.items[idx];
  const ok = await confirmModal({
    title: 'Удаление услуги',
    message: `Удалить карточку услуги «${(s && s.title) || '#' + (idx + 1)}»?`,
    confirmText: 'Удалить',
    danger: true
  });
  if (!ok) return;
  collectServicesFromDom();
  dataCache['content/data/services.json'].data.items.splice(idx, 1);
  markDirty();
  renderServicesTab(true);
}

async function saveServices() {
  collectServicesFromDom();
  try {
    await ghSaveJson('content/data/services.json', dataCache['content/data/services.json'].data, 'Обновление услуг');
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

// ==================== 5. ЧАСТЫЕ ВОПРОСЫ (FAQ) ====================
async function renderFaqTab(useCache) {
  const host = document.getElementById('admMain');
  const { data } = useCache && dataCache['content/data/faq.json']
    ? dataCache['content/data/faq.json']
    : await ghGetJson('content/data/faq.json');
  const items = data.items || [];
  updateNavCount('faq', items.length);
  const q = (uiFilters.faq.query || '').trim().toLowerCase();

  host.innerHTML = `
    <div class="adm-head-row">
      <div><h2>Частые вопросы (${items.length})</h2><p class="adm-muted">Вопросы заказчиков и ответы на странице «Практика».</p></div>
      <div class="adm-inline-actions">
        <button class="btn outline" type="button" onclick="addFaqItem()">+ Добавить вопрос</button>
        <button class="btn" type="button" onclick="saveFaq()">Сохранить FAQ</button>
      </div>
    </div>

    <div class="adm-controls-bar">
      <div class="adm-search-box">
        <input class="adm-input" type="search" data-no-dirty="1" placeholder="Поиск по вопросам и ответам…" value="${escapeHtml(uiFilters.faq.query)}" oninput="filterFaqList(this.value)">
      </div>
    </div>

    ${items.map((f, i) => {
      const match = !q || `${f.q || ''} ${f.a || ''}`.toLowerCase().includes(q);
      return `
        <div class="adm-subcard" data-fq-idx="${i}" style="${match ? '' : 'display:none;'}">
          <div class="adm-subcard-head">
            <strong>Вопрос #${i + 1}</strong>
            <div class="adm-inline-actions">
              <button class="adm-move-btn" type="button" ${i === 0 ? 'disabled' : ''} onclick="moveFaqItem(${i}, -1)">↑</button>
              <button class="adm-move-btn" type="button" ${i === items.length - 1 ? 'disabled' : ''} onclick="moveFaqItem(${i}, 1)">↓</button>
              <button class="adm-danger-btn" type="button" onclick="removeFaqItem(${i})">Удалить</button>
            </div>
          </div>
          <div class="adm-field"><label class="adm-label">Вопрос</label><input class="adm-input fq-q" value="${escapeHtml(f.q || '')}"></div>
          <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Ответ</label><textarea class="adm-textarea fq-a">${escapeHtml(f.a || '')}</textarea></div>
        </div>
      `;
    }).join('')}
  `;
}

function collectFaqFromDom() {
  if (!dataCache['content/data/faq.json']) return;
  const items = dataCache['content/data/faq.json'].data.items;
  document.querySelectorAll('[data-fq-idx]').forEach(card => {
    const i = parseInt(card.dataset.fqIdx, 10);
    if (!items[i]) return;
    items[i].q = card.querySelector('.fq-q').value.trim();
    items[i].a = card.querySelector('.fq-a').value.trim();
  });
}

function filterFaqList(q) {
  collectFaqFromDom();
  uiFilters.faq.query = q;
  renderFaqTab(true);
}

function addFaqItem() {
  collectFaqFromDom();
  dataCache['content/data/faq.json'].data.items.push({ q: '', a: '' });
  markDirty();
  renderFaqTab(true);
}

function moveFaqItem(idx, delta) {
  collectFaqFromDom();
  const items = dataCache['content/data/faq.json'].data.items;
  const target = idx + delta;
  if (target < 0 || target >= items.length) return;
  const [m] = items.splice(idx, 1);
  items.splice(target, 0, m);
  markDirty();
  renderFaqTab(true);
}

async function removeFaqItem(idx) {
  const ok = await confirmModal({
    title: 'Удаление вопроса FAQ',
    message: `Удалить вопрос #${idx + 1} из списка?`,
    confirmText: 'Удалить',
    danger: true
  });
  if (!ok) return;
  collectFaqFromDom();
  dataCache['content/data/faq.json'].data.items.splice(idx, 1);
  markDirty();
  renderFaqTab(true);
}

async function saveFaq() {
  collectFaqFromDom();
  try {
    await ghSaveJson('content/data/faq.json', dataCache['content/data/faq.json'].data, 'Обновление FAQ');
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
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
  updateNavCount('library', items.length);

  const q = (uiFilters.library.query || '').trim().toLowerCase();
  const catF = uiFilters.library.category;

  host.innerHTML = `
    <div class="adm-head-row">
      <div><h2>Личная библиотека (${items.length})</h2><p class="adm-muted">Книги и рецензии на странице «Наука».</p></div>
      <div class="adm-inline-actions">
        <button class="btn outline" type="button" onclick="addLibraryItem()">+ Добавить книгу</button>
        <button class="btn" type="button" onclick="saveLibrary()">Сохранить всё</button>
      </div>
    </div>

    <div class="adm-controls-bar">
      <div class="adm-search-box">
        <input class="adm-input" type="search" data-no-dirty="1" placeholder="Поиск по автору, названию, тезису…" value="${escapeHtml(uiFilters.library.query)}" oninput="setLibraryFilter('query', this.value)">
      </div>
      <select class="adm-select adm-sort-select" data-no-dirty="1" onchange="setLibraryFilter('category', this.value)">
        <option value="all" ${catF === 'all' ? 'selected' : ''}>Все рубрики</option>
        ${LIBRARY_ADMIN_CATS.map(c => `<option value="${c.value}" ${catF === c.value ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
      </select>
    </div>

    ${items.map((b, i) => {
      const matchCat = catF === 'all' || b.category === catF;
      const matchQ = !q || `${b.author || ''} ${b.title || ''} ${b.note || ''} ${b.focus || ''}`.toLowerCase().includes(q);
      return `
        <div class="adm-subcard" data-lib-idx="${i}" style="${matchCat && matchQ ? '' : 'display:none;'}">
          <div class="adm-subcard-head">
            <strong>Книга #${escapeHtml(b.num || String(i + 1).padStart(2, '0'))} · ${escapeHtml(b.title || 'Новая книга')}</strong>
            <div class="adm-inline-actions">
              <button class="adm-move-btn" type="button" ${i === 0 ? 'disabled' : ''} onclick="moveLibraryItem(${i}, -1)">↑</button>
              <button class="adm-move-btn" type="button" ${i === items.length - 1 ? 'disabled' : ''} onclick="moveLibraryItem(${i}, 1)">↓</button>
              <button class="adm-danger-btn" type="button" onclick="removeLibraryItem(${i})">Удалить</button>
            </div>
          </div>
          <div class="adm-grid-3">
            <div class="adm-field"><label class="adm-label">Номер</label><input class="adm-input lb-num" value="${escapeHtml(b.num || String(i + 1).padStart(2, '0'))}"></div>
            <div class="adm-field">
              <label class="adm-label">Рубрика</label>
              <select class="adm-select lb-cat">
                ${LIBRARY_ADMIN_CATS.map(c => `<option value="${c.value}" ${b.category === c.value ? 'selected' : ''}>${escapeHtml(c.label)}</option>`).join('')}
              </select>
            </div>
            <div class="adm-field"><label class="adm-label">Метка практики</label><input class="adm-input lb-focus" value="${escapeHtml(b.focus || '')}"></div>
          </div>
          <div class="adm-grid-2">
            <div class="adm-field"><label class="adm-label">Автор(ы)</label><input class="adm-input lb-author" value="${escapeHtml(b.author || '')}"></div>
            <div class="adm-field"><label class="adm-label">Название книги</label><input class="adm-input lb-title" value="${escapeHtml(b.title || '')}"></div>
          </div>
          <div class="adm-field"><label class="adm-label">Краткий тезис на карточке</label><textarea class="adm-textarea lb-note" style="min-height:66px;">${escapeHtml(b.note || '')}</textarea></div>
          <div class="adm-field"><label class="adm-label">Личная рецензия (в модальном окне, абзацы через пустую строку)</label><textarea class="adm-textarea lb-review" style="min-height:110px;">${escapeHtml(b.review || '')}</textarea></div>
          <div class="adm-grid-2">
            <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Цитата / ключевой принцип</label><input class="adm-input lb-quote" value="${escapeHtml(b.quote || '')}"></div>
            <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Источник цитаты</label><input class="adm-input lb-qsrc" value="${escapeHtml(b.quoteSource || '')}"></div>
          </div>
        </div>
      `;
    }).join('')}
  `;
}

function setLibraryFilter(key, val) {
  collectLibraryFromDom();
  uiFilters.library[key] = val;
  renderLibraryTab(true);
}

function collectLibraryFromDom() {
  if (!dataCache['content/data/library.json']) return;
  const items = dataCache['content/data/library.json'].data.items;
  document.querySelectorAll('[data-lib-idx]').forEach(card => {
    const i = parseInt(card.dataset.libIdx, 10);
    if (!items[i]) return;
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
  markDirty();
  renderLibraryTab(true);
}

function moveLibraryItem(idx, delta) {
  collectLibraryFromDom();
  const items = dataCache['content/data/library.json'].data.items;
  const target = idx + delta;
  if (target < 0 || target >= items.length) return;
  const [m] = items.splice(idx, 1);
  items.splice(target, 0, m);
  markDirty();
  renderLibraryTab(true);
}

async function removeLibraryItem(idx) {
  const b = dataCache['content/data/library.json'].data.items[idx];
  const ok = await confirmModal({
    title: 'Удаление книги из библиотеки',
    message: `Удалить книгу «${(b && b.title) || '#' + (idx + 1)}»?`,
    confirmText: 'Удалить',
    danger: true
  });
  if (!ok) return;
  collectLibraryFromDom();
  dataCache['content/data/library.json'].data.items.splice(idx, 1);
  markDirty();
  renderLibraryTab(true);
}

async function saveLibrary() {
  collectLibraryFromDom();
  try {
    await ghSaveJson('content/data/library.json', dataCache['content/data/library.json'].data, 'Обновление личной библиотеки');
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

// ==================== 6. ВИДЕОЛЕКЦИИ ====================
async function renderVideosTab(useCache) {
  const host = document.getElementById('admMain');
  const { data } = useCache && dataCache['content/data/videos.json']
    ? dataCache['content/data/videos.json']
    : await ghGetJson('content/data/videos.json');
  const items = data.items || [];
  updateNavCount('videos', items.length);

  const q = (uiFilters.videos.query || '').trim().toLowerCase();
  const stF = uiFilters.videos.status;

  host.innerHTML = `
    <div class="adm-head-row">
      <div><h2>Видеолекции (${items.length})</h2><p class="adm-muted">Укажите ссылку на YouTube, VK Видео или RuTube — выпуск автоматически перейдёт в опубликованные.</p></div>
      <button class="btn" type="button" onclick="saveVideos()">Сохранить видеолекции</button>
    </div>

    <div class="adm-controls-bar">
      <div class="adm-search-box">
        <input class="adm-input" type="search" data-no-dirty="1" placeholder="Поиск видеолекции по коду или теме…" value="${escapeHtml(uiFilters.videos.query)}" oninput="setVideosFilter('query', this.value)">
      </div>
      <div class="adm-pill-tabs">
        ${[
          { id: 'all', label: 'Все' },
          { id: 'published', label: 'С видеоссылкой' },
          { id: 'recording', label: 'Идёт запись' },
          { id: 'planned', label: 'В плане' }
        ].map(t => `<button type="button" class="adm-pill-btn ${stF === t.id ? 'active' : ''}" onclick="setVideosFilter('status', '${t.id}')">${t.label}</button>`).join('')}
      </div>
    </div>

    ${items.map((v, i) => {
      const hasUrl = Boolean(v.youtube || v.vk || v.rutube);
      const matchSt = stF === 'all' ||
        (stF === 'published' && hasUrl) ||
        (stF === 'recording' && !hasUrl && v.status === 'recording') ||
        (stF === 'planned' && !hasUrl && v.status !== 'recording');
      const matchQ = !q || `${v.code || ''} ${v.title || ''}`.toLowerCase().includes(q);
      return `
        <div class="adm-subcard" data-vd-idx="${i}" style="${matchSt && matchQ ? '' : 'display:none;'}">
          <div class="adm-subcard-head">
            <strong>${escapeHtml(v.code || '')} · ${escapeHtml(v.title || '')}</strong>
            <span class="adm-badge ${hasUrl ? 'ok' : 'draft'}">${hasUrl ? 'Опубликовано' : (v.status === 'recording' ? 'Идёт запись' : 'В плане')}</span>
          </div>
          <div class="adm-grid-2">
            <div class="adm-field"><label class="adm-label">Название выпуска</label><input class="adm-input vd-title" value="${escapeHtml(v.title || '')}"></div>
            <div class="adm-field"><label class="adm-label">Статус (если ссылки пока не добавлены)</label>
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
      `;
    }).join('')}
  `;
}

function collectVideosFromDom() {
  if (!dataCache['content/data/videos.json']) return;
  const items = dataCache['content/data/videos.json'].data.items;
  document.querySelectorAll('[data-vd-idx]').forEach(card => {
    const i = parseInt(card.dataset.vdIdx, 10);
    if (!items[i]) return;
    items[i].title = card.querySelector('.vd-title').value.trim();
    items[i].status = card.querySelector('.vd-status').value;
    items[i].youtube = card.querySelector('.vd-yt').value.trim();
    items[i].vk = card.querySelector('.vd-vk').value.trim();
    items[i].rutube = card.querySelector('.vd-rt').value.trim();
  });
}

function setVideosFilter(key, val) {
  collectVideosFromDom();
  uiFilters.videos[key] = val;
  renderVideosTab(true);
}

async function saveVideos() {
  collectVideosFromDom();
  try {
    await ghSaveJson('content/data/videos.json', dataCache['content/data/videos.json'].data, 'Обновление видеолекций');
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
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
  const [coursesEntry] = await Promise.all([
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
  updateNavCount('courses', lessons.length);

  if (admLessonIdx >= lessons.length) admLessonIdx = Math.max(0, lessons.length - 1);

  // Фильтрация списка лекций для быстрого поиска среди 78 тем
  const cf = uiFilters.courses;
  const lq = (cf.lessonQuery || '').trim().toLowerCase();
  const filteredLessonIndices = lessons
    .map((l, li) => ({ l, li }))
    .filter(({ l }) => {
      if (cf.statusFilter === 'ready' && l.status !== 'ready') return false;
      if (cf.statusFilter === 'planned' && l.status === 'ready') return false;
      if (cf.moduleFilter !== 'all') {
        const mod = modules.find(m => m.id === cf.moduleFilter);
        const byId = l.moduleId === cf.moduleFilter;
        const num = Number(l.num);
        const byRange = mod && Number.isFinite(mod.fromNum) && Number.isFinite(mod.toNum) && num >= mod.fromNum && num <= mod.toNum;
        if (!byId && !byRange) return false;
      }
      if (!lq) return true;
      return `${l.num || ''} ${l.title || ''} ${l.summary || ''} ${l.standId || ''}`.toLowerCase().includes(lq);
    });

  if (filteredLessonIndices.length && !filteredLessonIndices.some(x => x.li === admLessonIdx)) {
    admLessonIdx = filteredLessonIndices[0].li;
  }

  const curLesson = lessons[admLessonIdx] || null;
  const qs = (curLesson && Array.isArray(curLesson.questions)) ? curLesson.questions : [];
  const passThr = target ? Number(target.program.passThreshold || target.meta.passThreshold || 8) : 8;
  const readyCount = lessons.filter(l => l.status === 'ready').length;

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Курсы, лекции и тесты (${items.length})</h2>
        <p class="adm-muted">Управление программами обучения, 77+ темами курса 0,4 кВ, стендами и контрольными тестами.</p>
      </div>
      <div class="adm-inline-actions">
        <button class="btn outline" type="button" onclick="addCourseItem()">+ Добавить курс</button>
        <button class="btn" type="button" onclick="saveCourses()">Сохранить каталог курсов</button>
      </div>
    </div>

    ${items.map((c, i) => `
      <div class="adm-subcard" data-cr-idx="${i}">
        <div class="adm-subcard-head">
          <strong>Курс #${i + 1}: ${escapeHtml(c.title || 'Новый курс')}</strong>
          <div class="adm-inline-actions">
            <button class="btn outline sm" type="button" onclick="selectAdmCourseProgram('${escapeHtml(c.id)}')">Программа и лекции →</button>
            <button class="adm-danger-btn" type="button" onclick="removeCourseItem(${i})">Удалить</button>
          </div>
        </div>
        <div class="adm-grid-2">
          <div class="adm-field"><label class="adm-label">Название курса</label><input class="adm-input cr-title" value="${escapeHtml(c.title || '')}"></div>
          <div class="adm-field"><label class="adm-label">Метка сверху</label><input class="adm-input cr-badge" value="${escapeHtml(c.badge || '')}"></div>
          <div class="adm-field"><label class="adm-label">Статус публикации</label>
            <select class="adm-select cr-status">
              <option value="open" ${c.status === 'open' ? 'selected' : ''}>Опубликован (открыт)</option>
              <option value="dev" ${c.status === 'dev' ? 'selected' : ''}>В разработке / Скоро</option>
              <option value="draft" ${c.status === 'draft' ? 'selected' : ''}>Черновик (скрыт)</option>
            </select>
          </div>
          <div class="adm-field"><label class="adm-label">Порог сдачи теста (из 10 вопросов)</label><input class="adm-input cr-thr" type="number" min="1" max="10" value="${Number(c.passThreshold || 8)}"></div>
          <div class="adm-field"><label class="adm-label">Формат доступа</label>
            <select class="adm-select cr-access">
              <option value="free" ${c.access === 'free' ? 'selected' : ''}>Бесплатный (после входа)</option>
              <option value="paid" ${c.access === 'paid' ? 'selected' : ''}>Платный</option>
            </select>
          </div>
          <div class="adm-field"><label class="adm-label">Подпись статуса / доступа</label><input class="adm-input cr-price" value="${escapeHtml(c.priceLabel || '')}"></div>
          <div class="adm-field"><label class="adm-label">Текст кнопки</label><input class="adm-input cr-btn" value="${escapeHtml(c.actionLabel || '')}"></div>
          <div class="adm-field"><label class="adm-label">Темы / теги (через запятую)</label><input class="adm-input cr-topics" value="${escapeHtml((c.topics || []).join(', '))}"></div>
        </div>
        <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Описание курса</label><textarea class="adm-textarea cr-desc">${escapeHtml(c.desc || '')}</textarea></div>
      </div>
    `).join('')}

    ${target ? `
      <div class="adm-subcard" id="admProgramEditor" style="margin-top:24px;border-color:rgba(200,162,106,0.45);">
        <div class="adm-subcard-head">
          <div>
            <strong>Программа курса: ${escapeHtml(target.meta.title)}</strong>
            <div class="adm-muted" style="font-size:12px;">Модулей: ${modules.length} · Лекций: ${lessons.length} (готово: ${readyCount}) · Порог теста: ${passThr}/10</div>
          </div>
          <div class="adm-inline-actions">
            <select class="adm-select" data-no-dirty="1" style="width:auto;min-width:210px;" onchange="selectAdmCourseProgram(this.value)">
              ${items.map(c => `<option value="${escapeHtml(c.id)}" ${c.id === admSelectedCourseId ? 'selected' : ''}>${escapeHtml(c.title)}</option>`).join('')}
            </select>
            <button class="btn sm" type="button" onclick="saveCourseProgram()">Сохранить программу курса</button>
          </div>
        </div>

        <div class="adm-grid-2" style="margin-bottom:14px;">
          <div class="adm-field" style="margin-bottom:0;">
            <label class="adm-label">Порог прохождения теста по умолчанию (из 10)</label>
            <input class="adm-input" id="progPassThreshold" type="number" min="1" max="10" value="${passThr}">
          </div>
          <div class="adm-field" style="margin-bottom:0;display:flex;align-items:flex-end;gap:8px;flex-wrap:wrap;">
            <button class="btn outline sm" type="button" onclick="addAdmModule()">+ Добавить блок (модуль)</button>
            <button class="btn outline sm" type="button" onclick="addAdmLesson()">+ Добавить лекцию</button>
          </div>
        </div>

        <!-- Тематические модули (сворачиваемый блок для экономии места) -->
        <details class="adm-subcard" style="background:#0B0E15;margin-bottom:16px;">
          <summary style="cursor:pointer;font-weight:600;color:var(--ink);">Тематические блоки / модули курса (${modules.length}) — нажмите, чтобы развернуть</summary>
          <div style="margin-top:14px;">
            ${modules.length ? modules.map((m, mi) => `
              <div class="adm-subcard" data-am-idx="${mi}" style="background:#101522;padding:12px;margin-bottom:8px;">
                <div class="adm-subcard-head" style="margin-bottom:8px;">
                  <strong>Блок ${String(m.num || (mi + 1)).padStart(2, '0')} (${escapeHtml(m.id || '')})</strong>
                  <button class="adm-danger-btn" type="button" onclick="removeAdmModule(${mi})">Удалить блок</button>
                </div>
                <div class="adm-grid-2">
                  <div class="adm-field"><label class="adm-label">Название блока</label><input class="adm-input am-title" value="${escapeHtml(m.title || '')}"></div>
                  <div class="adm-grid-3">
                    <div class="adm-field"><label class="adm-label">№ блока</label><input class="adm-input am-num" type="number" min="1" value="${m.num || (mi + 1)}"></div>
                    <div class="adm-field"><label class="adm-label">С лекции №</label><input class="adm-input am-from" type="number" min="1" value="${m.fromNum || ''}"></div>
                    <div class="adm-field"><label class="adm-label">По лекцию №</label><input class="adm-input am-to" type="number" min="1" value="${m.toNum || ''}"></div>
                  </div>
                </div>
                <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Описание блока</label><input class="adm-input am-desc" value="${escapeHtml(m.desc || '')}"></div>
              </div>
            `).join('') : '<p class="adm-muted">Модули ещё не созданы.</p>'}
          </div>
        </details>

        <!-- Быстрый поиск и фильтрация по лекциям курса -->
        <div class="adm-controls-bar" style="background:#0B0E15;">
          <div class="adm-search-box">
            <input class="adm-input" type="search" data-no-dirty="1" placeholder="Быстрый поиск лекции по №, названию, конспекту…" value="${escapeHtml(cf.lessonQuery)}" oninput="setCourseLessonFilter('lessonQuery', this.value)">
          </div>
          <select class="adm-select adm-sort-select" data-no-dirty="1" onchange="setCourseLessonFilter('moduleFilter', this.value)">
            <option value="all" ${cf.moduleFilter === 'all' ? 'selected' : ''}>Все модули</option>
            ${modules.map(m => `<option value="${escapeHtml(m.id)}" ${cf.moduleFilter === m.id ? 'selected' : ''}>Блок ${m.num}: ${escapeHtml(m.title)}</option>`).join('')}
          </select>
          <select class="adm-select adm-sort-select" data-no-dirty="1" onchange="setCourseLessonFilter('statusFilter', this.value)">
            <option value="all" ${cf.statusFilter === 'all' ? 'selected' : ''}>Все статусы (${lessons.length})</option>
            <option value="ready" ${cf.statusFilter === 'ready' ? 'selected' : ''}>Готовы (${readyCount})</option>
            <option value="planned" ${cf.statusFilter === 'planned' ? 'selected' : ''}>В разработке (${lessons.length - readyCount})</option>
          </select>
        </div>

        ${curLesson ? `
          <div class="adm-subcard" style="background:#0B0E15;margin-bottom:0;">
            <div class="adm-subcard-head">
              <strong>Редактор лекции (найдено: ${filteredLessonIndices.length} из ${lessons.length})</strong>
              <button class="adm-danger-btn" type="button" onclick="removeAdmLesson(${admLessonIdx})">Удалить лекцию</button>
            </div>
            <div class="adm-field">
              <label class="adm-label">Активная лекция</label>
              <select class="adm-select" data-no-dirty="1" onchange="switchAdmLesson(parseInt(this.value,10))">
                ${(filteredLessonIndices.length ? filteredLessonIndices : lessons.map((l, li) => ({ l, li }))).map(({ l, li }) => `
                  <option value="${li}" ${li === admLessonIdx ? 'selected' : ''}>
                    ${(l.isIntro || l.num === 0) ? escapeHtml(l.title || 'Введение') : `${String(l.num).padStart(2, '0')}. ${escapeHtml(l.title || 'Без названия')}`} ${l.status === 'ready' ? '✓ (Готова)' : '· (В разработке)'}
                  </option>
                `).join('')}
              </select>
            </div>
            <div class="adm-grid-2">
              <div class="adm-field"><label class="adm-label">Заголовок лекции</label><input class="adm-input" id="lsAdmTitle" value="${escapeHtml(curLesson.title || '')}"></div>
              <div class="adm-field"><label class="adm-label">Статус лекции</label>
                <select class="adm-select" id="lsAdmStatus">
                  <option value="ready" ${curLesson.status === 'ready' ? 'selected' : ''}>Готова (открыта пользователям)</option>
                  <option value="planned" ${curLesson.status !== 'ready' ? 'selected' : ''}>В разработке</option>
                </select>
              </div>
              <div class="adm-field"><label class="adm-label">Порядковый номер (0 — Введение)</label><input class="adm-input" id="lsAdmNum" type="number" min="0" value="${Number.isFinite(Number(curLesson.num)) ? Number(curLesson.num) : (admLessonIdx + 1)}"></div>
              <div class="adm-field"><label class="adm-label">Привязка к блоку (модулю)</label>
                <select class="adm-select" id="lsAdmModule">
                  <option value="">По диапазону номеров блока</option>
                  ${modules.map(m => `<option value="${escapeHtml(m.id)}" ${curLesson.moduleId === m.id ? 'selected' : ''}>Блок ${m.num}: ${escapeHtml(m.title)}</option>`).join('')}
                </select>
              </div>
              <div class="adm-field"><label class="adm-label">Ссылка на видео (YouTube, VK, RuTube или .mp4)</label><input class="adm-input" id="lsAdmVideoUrl" value="${escapeHtml(curLesson.videoUrl || '')}"></div>
              <div class="adm-field"><label class="adm-label">Код видео из медиатеки (напр. vid-01)</label><input class="adm-input" id="lsAdmVideo" value="${escapeHtml(curLesson.videoId || '')}"></div>
              <div class="adm-field"><label class="adm-label">URL интерактивного стенда</label><input class="adm-input" id="lsAdmStandUrl" value="${escapeHtml(curLesson.standUrl || '')}" placeholder="stands/block1/lec-01.html"></div>
              <div class="adm-field"><label class="adm-label">Код стенда (напр. lec-01)</label><input class="adm-input" id="lsAdmStand" value="${escapeHtml(curLesson.standId || '')}"></div>
            </div>
            <div class="adm-field"><label class="adm-label">Конспект лекции (summary)</label><textarea class="adm-textarea" id="lsAdmSummary" style="min-height:120px;">${escapeHtml(curLesson.summary || '')}</textarea></div>

            <div class="adm-subcard-head" style="margin-top:14px;">
              <strong>Конструктор контрольного теста (${qs.length} / 10 вопросов)</strong>
              <div class="adm-inline-actions">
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
                  <div class="adm-field"><label class="adm-label">Формулировка вопроса</label><input class="adm-input aq-q" value="${escapeHtml(q.q || '')}"></div>
                  <div class="adm-grid-2">
                    <div class="adm-field" style="margin-bottom:0;"><label class="adm-label">Варианты ответов (по 1 на строке)</label><textarea class="adm-textarea aq-opts" style="min-height:88px;">${escapeHtml((q.options || []).join('\n'))}</textarea></div>
                    <div>
                      <div class="adm-field">
                        <label class="adm-label">Тип вопроса</label>
                        <select class="adm-select aq-type">
                          <option value="single" ${!isMulti ? 'selected' : ''}>Один правильный ответ</option>
                          <option value="multi" ${isMulti ? 'selected' : ''}>Несколько правильных ответов</option>
                        </select>
                      </div>
                      <div class="adm-field" style="margin-bottom:0;">
                        <label class="adm-label">Номера верных ответов (с 1, через запятую)</label>
                        <input class="adm-input aq-corr" type="text" value="${escapeHtml(corrStr)}" placeholder="1 или 1, 3">
                      </div>
                    </div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        ` : '<p class="adm-muted">В этом курсе пока нет лекций.</p>'}
      </div>
    ` : ''}
  `;
}

function setCourseLessonFilter(key, val) {
  collectCoursesFromDom();
  collectAdmProgramFromDom();
  uiFilters.courses[key] = val;
  renderCoursesTab(true);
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

  const l = target.program.lessons[admLessonIdx];
  const t = document.getElementById('lsAdmTitle');
  if (l && t) {
    l.title = t.value.trim();
    l.status = document.getElementById('lsAdmStatus').value;
    const parsedNum = parseInt(document.getElementById('lsAdmNum').value, 10);
    l.num = Number.isFinite(parsedNum) ? parsedNum : (admLessonIdx + 1);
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
  uiFilters.courses = { lessonQuery: '', moduleFilter: 'all', statusFilter: 'all' };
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
  markDirty();
  renderCoursesTab(true);
}

async function removeAdmModule(mi) {
  const ok = await confirmModal({
    title: 'Удаление тематического блока',
    message: 'Удалить выбранный блок (модуль) из программы курса?',
    confirmText: 'Удалить блок',
    danger: true
  });
  if (!ok) return;
  collectAdmProgramFromDom();
  const target = getAdmCourseTarget(admSelectedCourseId);
  if (!target) return;
  target.program.modules.splice(mi, 1);
  markDirty();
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
  uiFilters.courses.lessonQuery = '';
  uiFilters.courses.statusFilter = 'all';
  markDirty();
  renderCoursesTab(true);
}

async function removeAdmLesson(li) {
  const target = getAdmCourseTarget(admSelectedCourseId);
  const l = target && target.program.lessons[li];
  const ok = await confirmModal({
    title: 'Удаление лекции',
    message: `Удалить лекцию «${(l && l.title) || '#' + (li + 1)}» и её тестовые вопросы?`,
    confirmText: 'Удалить лекцию',
    danger: true
  });
  if (!ok) return;
  collectAdmProgramFromDom();
  target.program.lessons.splice(li, 1);
  admLessonIdx = Math.max(0, li - 1);
  markDirty();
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
  markDirty();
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
  markDirty();
  renderCoursesTab(true);
}

function removeAdmQuestion(qi) {
  collectAdmProgramFromDom();
  const target = getAdmCourseTarget(admSelectedCourseId);
  const l = target && target.program.lessons[admLessonIdx];
  if (!l || !Array.isArray(l.questions)) return;
  l.questions.splice(qi, 1);
  markDirty();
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
    showToast(e.message, { type: 'err' });
  }
}

function collectCoursesFromDom() {
  if (!dataCache['content/data/courses.json']) return;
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
  markDirty();
  renderCoursesTab(true);
}

async function removeCourseItem(idx) {
  const c = dataCache['content/data/courses.json'].data.items[idx];
  const ok = await confirmModal({
    title: 'Удаление курса',
    message: `Удалить курс «${(c && c.title) || '#' + (idx + 1)}» из каталога?`,
    confirmText: 'Удалить курс',
    danger: true
  });
  if (!ok) return;
  collectCoursesFromDom();
  dataCache['content/data/courses.json'].data.items.splice(idx, 1);
  markDirty();
  renderCoursesTab(true);
}

async function saveCourses() {
  collectCoursesFromDom();
  try {
    await ghSaveJson('content/data/courses.json', dataCache['content/data/courses.json'].data, 'Обновление каталога курсов');
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

async function saveCoursesAndProgram() {
  collectCoursesFromDom();
  collectAdmProgramFromDom();
  const target = getAdmCourseTarget(admSelectedCourseId);
  try {
    await ghSaveJson('content/data/courses.json', dataCache['content/data/courses.json'].data, 'Обновление каталога курсов');
    if (target && target.is04kv && dataCache['content/data/course-04kv.json']) {
      await ghSaveJson('content/data/course-04kv.json', dataCache['content/data/course-04kv.json'].data, 'Обновление программы курса 0,4 кВ');
    }
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

// ==================== 7. КОНТАКТЫ ====================
async function renderContactsTab() {
  const host = document.getElementById('admMain');
  const { data } = await ghGetJson('content/data/contacts.json');

  host.innerHTML = `
    <div class="adm-head-row">
      <div><h2>Контакты и площадки</h2><p class="adm-muted">Реквизиты для приёма ТЗ и ссылки на профильные каналы.</p></div>
      <button class="btn" type="button" onclick="saveContacts()">Сохранить контакты</button>
    </div>

    <div class="adm-subcard">
      <div class="adm-grid-2">
        <div class="adm-field"><label class="adm-label">Ник в Telegram (без @ — для кнопки отправки ТЗ)</label><input class="adm-input" id="cTg" value="${escapeHtml(data.telegramUsername || '')}" placeholder="Smirnov_officiaI"></div>
        <div class="adm-field"><label class="adm-label">Телефон для прямой связи</label><input class="adm-input" id="cPhone" value="${escapeHtml(data.phone || '')}" placeholder="+7 (918) 446-83-88"></div>
        <div class="adm-field"><label class="adm-label">Электронная почта</label><input class="adm-input" id="cEmail" value="${escapeHtml(data.email || '')}" placeholder="kabinet.smirnov@gmail.com"></div>
        <div class="adm-field"><label class="adm-label">Ссылка для консультации: Смирнов И. С.</label><input class="adm-input" id="cSmirnovUrl" value="${escapeHtml(data.smirnovConsultUrl || '')}" placeholder="https://t.me/Smirnov_officiaI"></div>
      </div>
    </div>

    ${(data.platforms || []).map((p, i) => `
      <div class="adm-subcard" data-pl-idx="${i}">
        <div class="adm-subcard-head"><strong>${escapeHtml(p.title || p.id)}</strong></div>
        <div class="adm-grid-2">
          <div class="adm-field"><label class="adm-label">Название площадки</label><input class="adm-input pl-title" value="${escapeHtml(p.title || '')}"></div>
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
  d.phone = document.getElementById('cPhone').value.trim();
  d.email = document.getElementById('cEmail').value.trim();
  d.smirnovConsultUrl = document.getElementById('cSmirnovUrl').value.trim();
  d.domoticaDirectorUrl = '';
  document.querySelectorAll('[data-pl-idx]').forEach(card => {
    const i = parseInt(card.dataset.plIdx, 10);
    if (!d.platforms[i]) return;
    d.platforms[i].title = card.querySelector('.pl-title').value.trim();
    d.platforms[i].url = card.querySelector('.pl-url').value.trim();
    d.platforms[i].desc = card.querySelector('.pl-desc').value.trim();
  });
  try {
    await ghSaveJson('content/data/contacts.json', d, 'Обновление контактов');
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

// ==================== 8. ПОЛЬЗОВАТЕЛИ (SUPABASE AUTH ADMIN ЧЕРЕЗ ADMIN-PROXY) ====================
let usersCache = { users: [], progressMap: {}, enrollMap: {}, query: '', filter: 'all', sort: 'created_desc' };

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

async function deleteLocalFallbackUser(email) {
  const ok = await confirmModal({
    title: 'Удаление локального пользователя',
    message: `Удалить тестовую локальную учётную запись ${email} из этого браузера?`,
    confirmText: 'Удалить',
    danger: true
  });
  if (!ok) return;
  const arr = getLocalFallbackUsers().filter(u => u.email !== email);
  localStorage.setItem(SB_LOCAL_USERS_KEY, JSON.stringify(arr));
  showToast('Локальный пользователь удалён');
  renderUsersListHtml();
}

async function renderUsersTab() {
  const host = document.getElementById('admMain');
  host.innerHTML = '<div class="adm-subcard"><p class="adm-muted">Загрузка пользователей из Supabase Auth…</p></div>';
  try {
    setStatus('Загрузка пользователей…', 'busy');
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

    usersCache.users = allUsers;
    usersCache.progressMap = progressMap;
    usersCache.enrollMap = enrollMap;
    connState.sb.status = 'ok';
    updateNavCount('users', allUsers.length);
    renderConnectionChips();
    setStatus('Пользователи загружены', 'ok');
    renderUsersListHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    host.innerHTML = `
      <div class="adm-head-row">
        <div><h2>Пользователи</h2></div>
        <button class="btn outline sm" type="button" onclick="renderUsersTab()">↻ Повторить</button>
      </div>
      <div class="adm-subcard">
        <p style="color:#ff7b72;margin-bottom:10px;">${escapeHtml(e.message)}</p>
        <p class="adm-muted">Доступ к пользователям выполняется по вашему <strong>GitHub Token</strong> через серверный прокси <code>functions/v1/admin-proxy</code>.</p>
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
            <span>Устройств: ${devs.length} / ${MAX_DEVICES}</span>
          </div>
        </div>
        <div class="adm-item-actions">
          <button class="adm-danger-btn" type="button" data-email="${escapeHtml(u.email)}" onclick="deleteLocalFallbackUser(this.dataset.email)">Удалить</button>
        </div>
      </div>
    `;
  }).join('');
}

function setUsersFilter(key, val) {
  usersCache[key] = val;
  if (key === 'query' || key === 'sort') renderUsersCardsOnly();
  else renderUsersListHtml();
}

function exportUsersCsv() {
  const users = usersCache.users || [];
  if (!users.length) {
    showToast('Список пользователей пуст', { type: 'warn' });
    return;
  }
  const csvEsc = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const lines = [
    ['Email', 'Имя', 'Подтверждён', 'Устройств', 'Пройдено тем', 'Дата регистрации', 'Последний вход', 'ID'].map(csvEsc).join(';')
  ];
  users.forEach(u => {
    const name = (u.user_metadata && u.user_metadata.full_name) || '';
    const confirmed = (u.email_confirmed_at || u.confirmed_at) ? 'Да' : 'Нет';
    const devs = getUserDevices(u).length;
    const prog = usersCache.progressMap[u.id] ? usersCache.progressMap[u.id].size : 0;
    lines.push([u.email || '', name, confirmed, `${devs}/${MAX_DEVICES}`, prog, fmtDateTimeRu(u.created_at), fmtDateTimeRu(u.last_sign_in_at), u.id || ''].map(csvEsc).join(';'));
  });
  downloadTextFile(`smirnovbim-users-${new Date().toISOString().slice(0, 10)}.csv`, '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  showToast('Таблица пользователей выгружена в CSV', { type: 'ok' });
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
        <h2>Пользователи портала (${users.length})</h2>
        <p class="adm-muted">Учётные записи Supabase Auth, квота устройств (<code>MAX_DEVICES = ${MAX_DEVICES}</code>) и прогресс по курсам.</p>
      </div>
      <div class="adm-inline-actions">
        <button class="btn outline sm" type="button" onclick="exportUsersCsv()">⬇ Экспорт CSV</button>
        <button class="btn outline sm" type="button" onclick="renderUsersTab()">↻ Обновить</button>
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
        <div class="adm-stat-label">С прогрессом обучения</div>
      </div>
    </div>

    <div class="adm-controls-bar">
      <div class="adm-search-box">
        <input class="adm-input" id="admUserSearch" type="search" data-no-dirty="1" value="${escapeHtml(usersCache.query || '')}" oninput="setUsersFilter('query', this.value)" placeholder="Поиск по email, имени, ID или устройству…">
      </div>
      <div class="adm-pill-tabs">
        ${[
          { id: 'all', label: 'Все' },
          { id: 'progress', label: 'С прогрессом' },
          { id: 'confirmed', label: 'Подтверждённые' },
          { id: 'unconfirmed', label: 'Не подтверждённые' },
          { id: 'maxdev', label: `Устройств ≥ 4/${MAX_DEVICES}` }
        ].map(f => `<button type="button" class="adm-pill-btn ${usersCache.filter === f.id ? 'active' : ''}" onclick="setUsersFilter('filter', '${f.id}')">${f.label}</button>`).join('')}
      </div>
      <select class="adm-select adm-sort-select" data-no-dirty="1" onchange="setUsersFilter('sort', this.value)">
        <option value="created_desc" ${usersCache.sort === 'created_desc' ? 'selected' : ''}>Новые регистрации</option>
        <option value="signin_desc" ${usersCache.sort === 'signin_desc' ? 'selected' : ''}>По последнему входу</option>
        <option value="progress_desc" ${usersCache.sort === 'progress_desc' ? 'selected' : ''}>По прогрессу курса</option>
        <option value="devices_desc" ${usersCache.sort === 'devices_desc' ? 'selected' : ''}>По числу устройств</option>
      </select>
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
  const flt = usersCache.filter || 'all';

  const filtered = (usersCache.users || []).filter(u => {
    const confirmed = Boolean(u.email_confirmed_at || u.confirmed_at);
    const devs = getUserDevices(u);
    const progCount = usersCache.progressMap[u.id] ? usersCache.progressMap[u.id].size : 0;

    if (flt === 'progress' && progCount === 0) return false;
    if (flt === 'confirmed' && !confirmed) return false;
    if (flt === 'unconfirmed' && confirmed) return false;
    if (flt === 'maxdev' && devs.length < 4) return false;

    if (!q) return true;
    const name = (u.user_metadata && u.user_metadata.full_name) || '';
    const devLabels = devs.map(d => d.label || '').join(' ');
    return `${u.email || ''} ${name} ${u.id || ''} ${devLabels}`.toLowerCase().includes(q);
  });

  if (usersCache.sort === 'signin_desc') {
    filtered.sort((a, b) => String(b.last_sign_in_at || '').localeCompare(String(a.last_sign_in_at || '')));
  } else if (usersCache.sort === 'progress_desc') {
    const pc = x => (usersCache.progressMap[x.id] ? usersCache.progressMap[x.id].size : 0);
    filtered.sort((a, b) => pc(b) - pc(a));
  } else if (usersCache.sort === 'devices_desc') {
    filtered.sort((a, b) => getUserDevices(b).length - getUserDevices(a).length);
  } else {
    filtered.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }

  if (!filtered.length) {
    wrap.innerHTML = '<div class="adm-subcard"><p class="adm-muted">Пользователи по выбранному фильтру не найдены.</p></div>';
    return;
  }

  wrap.innerHTML = filtered.map((u, uIdx) => {
    const name = (u.user_metadata && u.user_metadata.full_name) || 'Без имени';
    const confirmed = Boolean(u.email_confirmed_at || u.confirmed_at);
    const devs = getUserDevices(u);
    const progSet = usersCache.progressMap[u.id];
    const progCount = progSet ? progSet.size : 0;
    const progLessons = progSet
      ? [...progSet].map(s => s.split(':')[1]).sort((a, b) => Number(a) - Number(b)).join(', ')
      : '';
    const enrolls = usersCache.enrollMap[u.id] || [];
    const devBadgeCls = devs.length >= MAX_DEVICES ? 'danger' : (devs.length >= 4 ? 'draft' : 'ice');

    return `
      <div class="adm-subcard" data-user-id="${escapeHtml(u.id)}">
        <div class="adm-subcard-head" style="flex-wrap:wrap;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:15.5px;color:var(--ink);">${escapeHtml(u.email || 'Без email')}</strong>
            ${u.email ? `<button class="adm-tool-btn" type="button" style="padding:2px 6px;font-size:11px;" data-em="${escapeHtml(u.email)}" onclick="copyToClipboardSafe(this.dataset.em, 'Email скопирован')" title="Скопировать email">📋</button>` : ''}
            <span class="adm-badge ${confirmed ? 'ok' : 'draft'}">${confirmed ? 'Подтверждён' : 'Не подтверждён'}</span>
            <span class="adm-badge ${devBadgeCls}">Устройств: ${devs.length} / ${MAX_DEVICES}</span>
          </div>
          <div class="adm-inline-actions">
            <button class="btn outline sm" type="button" data-uidx="${uIdx}" onclick="togglePassReset(this.dataset.uidx)">Сброс пароля</button>
            ${devs.length ? `<button class="btn outline sm" type="button" data-uid="${escapeHtml(u.id)}" onclick="clearUserDevices(this.dataset.uid)">Отвязать все устр.</button>` : ''}
            <button class="adm-danger-btn" type="button" data-uid="${escapeHtml(u.id)}" data-label="${escapeHtml(u.email || u.id)}" onclick="deleteSupabaseUser(this.dataset.uid, this.dataset.label)">Удалить</button>
          </div>
        </div>

        <div class="adm-user-meta-grid">
          <div class="adm-user-meta-item">
            <small>Имя пользователя</small>
            <span>${escapeHtml(name)}</span>
          </div>
          <div class="adm-user-meta-item">
            <small>Прогресс по курсу</small>
            <span title="${progLessons ? 'Темы: ' + escapeHtml(progLessons) : ''}">${progCount} тем пройдено${progLessons ? ` (№ ${escapeHtml(progLessons.slice(0, 34))}${progLessons.length > 34 ? '…' : ''})` : ''}</span>
          </div>
          <div class="adm-user-meta-item">
            <small>ID / Доступы</small>
            <span title="${escapeHtml(u.id)}"><code>${escapeHtml((u.id || '').slice(0, 10))}…</code> · ${enrolls.length ? escapeHtml(enrolls.join(', ')) : 'Базовый доступ'}</span>
          </div>
          <div class="adm-user-meta-item">
            <small>Дата регистрации</small>
            <span>${escapeHtml(fmtDateTimeRu(u.created_at))}</span>
          </div>
          <div class="adm-user-meta-item">
            <small>Последний вход</small>
            <span>${escapeHtml(fmtDateTimeRu(u.last_sign_in_at))}</span>
          </div>
          <div class="adm-user-meta-item">
            <small>Безопасность пароля</small>
            <span style="color:var(--ink-muted);">Защищён bcrypt-хешем Supabase</span>
          </div>
        </div>

        <div class="adm-device-list">
          ${devs.length ? devs.map(d => `
            <span class="adm-device-chip" title="Добавлено: ${escapeHtml(fmtDateTimeRu(d.addedAt))} · Вход: ${escapeHtml(fmtDateTimeRu(d.lastSeen))}">
              <strong>${escapeHtml(d.label || 'Устройство')}</strong>
              <span>(${escapeHtml(fmtDateTimeRu(d.lastSeen))})</span>
              <button class="adm-device-del" type="button" title="Отвязать это устройство" data-uid="${escapeHtml(u.id)}" data-did="${escapeHtml(d.id)}" onclick="removeUserDevice(this.dataset.uid, this.dataset.did)">×</button>
            </span>
          `).join('') : '<span class="adm-muted" style="font-size:12.5px;">Активные устройства не зафиксированы</span>'}
        </div>

        <div class="adm-inline-form" id="passForm_${uIdx}" style="display:none;">
          <input class="adm-input" id="newPass_${uIdx}" type="text" data-no-dirty="1" placeholder="Новый пароль (минимум 6 символов)" style="max-width:260px;">
          <button class="btn outline sm" type="button" data-uidx="${uIdx}" onclick="generateRandomUserPass(this.dataset.uidx)">Сгенерировать</button>
          <button class="btn sm" type="button" data-uid="${escapeHtml(u.id)}" data-uidx="${uIdx}" onclick="submitNewUserPassword(this.dataset.uid, this.dataset.uidx)">Установить пароль</button>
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

function generateRandomUserPass(uIdx) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#';
  const arr = new Uint32Array(12);
  crypto.getRandomValues(arr);
  let out = '';
  for (let i = 0; i < arr.length; i++) out += chars[arr[i] % chars.length];
  const inp = document.getElementById('newPass_' + uIdx);
  if (inp) {
    inp.value = out;
    copyToClipboardSafe(out, 'Сгенерированный пароль скопирован в буфер');
  }
}

async function submitNewUserPassword(userId, uIdx) {
  const inp = document.getElementById('newPass_' + uIdx);
  const password = inp ? inp.value.trim() : '';
  if (password.length < 6) {
    showToast('Пароль должен содержать не менее 6 символов', { type: 'warn' });
    return;
  }
  try {
    setStatus('Обновление пароля…', 'busy');
    await sbAdminRequest(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
      method: 'PUT',
      body: JSON.stringify({ password })
    });
    setStatus('Пароль обновлён', 'ok');
    showToast('Новый пароль пользователя установлен', { type: 'ok' });
    togglePassReset(uIdx);
    if (inp) inp.value = '';
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

async function removeUserDevice(userId, deviceId) {
  const u = (usersCache.users || []).find(x => x.id === userId);
  if (!u) return;
  const devObj = getUserDevices(u).find(d => d.id === deviceId);
  const ok = await confirmModal({
    title: 'Отвязка устройства',
    message: `Отвязать устройство «${(devObj && devObj.label) || deviceId}» от аккаунта ${u.email || userId}?`,
    confirmText: 'Отвязать устройство'
  });
  if (!ok) return;

  const nextDevices = getUserDevices(u).filter(d => d.id !== deviceId);
  try {
    setStatus('Отвязка устройства…', 'busy');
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
    showToast('Устройство отвязано от аккаунта', { type: 'ok' });
    renderUsersListHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

async function clearUserDevices(userId) {
  const u = (usersCache.users || []).find(x => x.id === userId);
  if (!u) return;
  const ok = await confirmModal({
    title: 'Сброс всех устройств пользователя',
    message: `Отвязать все активные устройства (${getUserDevices(u).length} шт.) у пользователя ${u.email || userId}?`,
    confirmText: 'Сбросить устройства',
    danger: true
  });
  if (!ok) return;

  try {
    setStatus('Сброс устройств…', 'busy');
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
    showToast('Все устройства пользователя отвязаны', { type: 'ok' });
    renderUsersListHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

async function deleteSupabaseUser(userId, label) {
  const ok = await confirmModal({
    title: 'Удаление пользователя',
    message: `Вы действительно хотите безвозвратно удалить учётную запись «${label}» из Supabase Auth?`,
    confirmText: 'Удалить навсегда',
    danger: true
  });
  if (!ok) return;
  try {
    setStatus('Удаление пользователя…', 'busy');
    await sbAdminRequest(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, { method: 'DELETE' });
    usersCache.users = (usersCache.users || []).filter(x => x.id !== userId);
    updateNavCount('users', usersCache.users.length);
    setStatus('Пользователь удалён', 'ok');
    showToast('Учётная запись удалена', { type: 'ok' });
    renderUsersListHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

// ==================== 9. ЗАЯВКИ ЗАКАЗЧИКОВ / ЛИДЫ (PROJECT_LEADS ЧЕРЕЗ ADMIN-PROXY) ====================
let leadsCache = { items: [], statusFilter: 'all', query: '', sort: 'date_desc' };

const LEAD_STATUS_LABELS = {
  new: 'Новая',
  in_progress: 'В работе',
  done: 'Завершена',
  archived: 'Архив'
};

function buildLeadFullText(row) {
  if (row.message && String(row.message).trim().length > 25) {
    return String(row.message).trim();
  }
  const secs = Array.isArray(row.sections) && row.sections.length ? row.sections.join(', ') : '—';
  return [
    `ЗАЯВКА НА ПРОЕКТИРОВАНИЕ · SMIRNOVBIM.RU`,
    `Дата: ${fmtDateTimeRu(row.created_at)}`,
    `Статус: ${LEAD_STATUS_LABELS[row.status] || row.status || 'Новая'}`,
    `Клиент: ${row.client_name || 'Не указано'}`,
    `Контакт: ${row.client_contact || '—'}`,
    `Тип объекта: ${row.obj_type || '—'}`,
    `Разделы: ${secs}`,
    `Площадь: ${row.area || '—'} · Мощность: ${row.power || '—'}`,
    `Среда САПР: ${row.cad || '—'}`,
    `Стадия / формат: ${row.stage || '—'}`,
    row.summary ? `Контекст: ${row.summary}` : '',
    row.note ? `Задачи и примечания:\n${row.note}` : '',
    row.source_url ? `Источник: ${row.source_url}` : ''
  ].filter(Boolean).join('\n');
}

function buildContactActionHref(rawContact) {
  const c = String(rawContact || '').trim();
  if (!c) return '';
  if (/^@[a-zA-Z0-9_]{3,}$/.test(c)) return `https://t.me/${c.slice(1)}`;
  if (/^https?:\/\/t\.me\//i.test(c)) return c;
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c)) return `mailto:${c}`;
  const digits = c.replace(/[^\d+]/g, '');
  if (digits.replace(/\D/g, '').length >= 10) return `tel:${digits}`;
  return '';
}

async function renderLeadsTab() {
  const host = document.getElementById('admMain');
  host.innerHTML = '<div class="adm-subcard"><p class="adm-muted">Загрузка заявок из таблицы project_leads…</p></div>';
  try {
    setStatus('Загрузка заявок…', 'busy');
    const rows = await sbAdminRequest('/rest/v1/project_leads?select=*&order=created_at.desc&limit=300');
    leadsCache.items = Array.isArray(rows) ? rows : [];
    const cntNew = leadsCache.items.filter(x => x.status === 'new').length;
    updateNavCount('leads', cntNew > 0 ? `${cntNew} нов.` : leadsCache.items.length, cntNew > 0);
    connState.sb.status = 'ok';
    renderConnectionChips();
    setStatus('Заявки загружены', 'ok');
    renderLeadsViewHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    host.innerHTML = `
      <div class="adm-head-row">
        <div><h2>Заявки / Лиды</h2></div>
        <button class="btn outline sm" type="button" onclick="renderLeadsTab()">↻ Повторить</button>
      </div>
      <div class="adm-subcard">
        <p style="color:#ff7b72;margin-bottom:10px;">${escapeHtml(e.message)}</p>
        <p class="adm-muted">
          Проверьте, что в проекте Supabase выполнена миграция <code>supabase/project_leads.sql</code> и задеплоена функция <code>admin-proxy</code>.
        </p>
      </div>
    `;
  }
}

function setLeadsFilter(key, val) {
  leadsCache[key] = val;
  if (key === 'query' || key === 'sort') renderLeadsCardsOnly();
  else renderLeadsViewHtml();
}

function getFilteredLeadsList() {
  const q = (leadsCache.query || '').trim().toLowerCase();
  const st = leadsCache.statusFilter || 'all';
  const list = (leadsCache.items || []).filter(item => {
    if (st !== 'all' && item.status !== st) return false;
    if (!q) return true;
    const hay = [
      item.client_name, item.client_contact, item.obj_type,
      item.note, item.summary, item.message, item.cad,
      item.area, item.power, item.stage, (item.sections || []).join(' ')
    ].join(' ').toLowerCase();
    return hay.includes(q);
  });

  if (leadsCache.sort === 'date_asc') {
    list.sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  } else if (leadsCache.sort === 'priority') {
    const rank = { new: 0, in_progress: 1, done: 2, archived: 3 };
    list.sort((a, b) => (rank[a.status] ?? 9) - (rank[b.status] ?? 9) || String(b.created_at || '').localeCompare(String(a.created_at || '')));
  } else {
    list.sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
  }
  return list;
}

function exportLeadsCsv() {
  const list = getFilteredLeadsList();
  if (!list.length) {
    showToast('Нет заявок для экспорта', { type: 'warn' });
    return;
  }
  const csvEsc = v => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const headers = ['Дата', 'Статус', 'Клиент', 'Контакт', 'Объект', 'Разделы', 'Площадь', 'Мощность', 'САПР', 'Стадия', 'Задачи / Примечание', 'Источник'];
  const rows = list.map(r => [
    fmtDateTimeRu(r.created_at),
    LEAD_STATUS_LABELS[r.status] || r.status || 'Новая',
    r.client_name || '',
    r.client_contact || '',
    r.obj_type || '',
    Array.isArray(r.sections) ? r.sections.join(', ') : '',
    r.area || '',
    r.power || '',
    r.cad || '',
    r.stage || '',
    (r.note || r.summary || '').replace(/\r?\n/g, ' '),
    r.source_url || ''
  ].map(csvEsc).join(';'));

  downloadTextFile(`smirnovbim-leads-${new Date().toISOString().slice(0, 10)}.csv`, '\uFEFF' + [headers.map(csvEsc).join(';'), ...rows].join('\r\n'), 'text/csv;charset=utf-8');
  showToast(`Экспортировано заявок в CSV: ${list.length}`, { type: 'ok' });
}

function exportLeadsJson() {
  const list = getFilteredLeadsList();
  if (!list.length) {
    showToast('Нет заявок для экспорта', { type: 'warn' });
    return;
  }
  downloadTextFile(`smirnovbim-leads-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(list, null, 2), 'application/json;charset=utf-8');
  showToast(`Экспортировано заявок в JSON: ${list.length}`, { type: 'ok' });
}

function renderLeadsViewHtml() {
  const host = document.getElementById('admMain');
  const all = leadsCache.items || [];
  const cnt = {
    all: all.length,
    new: all.filter(x => x.status === 'new').length,
    in_progress: all.filter(x => x.status === 'in_progress').length,
    done: all.filter(x => x.status === 'done').length,
    archived: all.filter(x => x.status === 'archived').length
  };

  host.innerHTML = `
    <div class="adm-head-row">
      <div>
        <h2>Заявки заказчиков / Лиды (${all.length})</h2>
        <p class="adm-muted">Обращения из конструктора ТЗ и быстрых форм заказа на сайте (<code>project_leads</code>).</p>
      </div>
      <div class="adm-inline-actions">
        <button class="btn outline sm" type="button" onclick="exportLeadsCsv()">⬇ Экспорт CSV</button>
        <button class="btn outline sm" type="button" onclick="exportLeadsJson()">⬇ JSON</button>
        <button class="btn outline sm" type="button" onclick="renderLeadsTab()">↻ Обновить</button>
      </div>
    </div>

    <div class="adm-stats-grid">
      <div class="adm-stat-card"><span class="adm-stat-val">${cnt.all}</span><span class="adm-stat-label">Всего обращений</span></div>
      <div class="adm-stat-card"><span class="adm-stat-val" style="color:#E0BE8B;">${cnt.new}</span><span class="adm-stat-label">Новые (ожидают ответа)</span></div>
      <div class="adm-stat-card"><span class="adm-stat-val" style="color:#58A6FF;">${cnt.in_progress}</span><span class="adm-stat-label">В работе / КП</span></div>
      <div class="adm-stat-card"><span class="adm-stat-val" style="color:#3FB950;">${cnt.done}</span><span class="adm-stat-label">Завершены</span></div>
    </div>

    <div class="adm-controls-bar">
      <div class="adm-pill-tabs">
        ${['all', 'new', 'in_progress', 'done', 'archived'].map(st => {
          const label = st === 'all' ? 'Все' : (LEAD_STATUS_LABELS[st] || st);
          return `<button type="button" class="adm-pill-btn ${leadsCache.statusFilter === st ? 'active' : ''}" onclick="setLeadsFilter('statusFilter', '${st}')">${label} (${cnt[st] || 0})</button>`;
        }).join('')}
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;flex:1;justify-content:flex-end;">
        <div class="adm-search-box" style="max-width:300px;">
          <input class="adm-input" type="search" data-no-dirty="1" placeholder="Поиск по клиенту, контакту, объекту, ТЗ…" value="${escapeHtml(leadsCache.query)}" oninput="setLeadsFilter('query', this.value)">
        </div>
        <select class="adm-select adm-sort-select" data-no-dirty="1" onchange="setLeadsFilter('sort', this.value)">
          <option value="date_desc" ${leadsCache.sort === 'date_desc' ? 'selected' : ''}>Сначала новые</option>
          <option value="priority" ${leadsCache.sort === 'priority' ? 'selected' : ''}>Приоритет (Новые → В работе)</option>
          <option value="date_asc" ${leadsCache.sort === 'date_asc' ? 'selected' : ''}>Сначала старые</option>
        </select>
      </div>
    </div>

    <div id="admLeadsListHost"></div>
  `;
  renderLeadsCardsOnly();
}

function renderLeadsCardsOnly() {
  const host = document.getElementById('admLeadsListHost');
  if (!host) return;
  const list = getFilteredLeadsList();

  if (!list.length) {
    host.innerHTML = '<div class="adm-subcard"><p class="adm-muted">Заявок по выбранному фильтру пока нет.</p></div>';
    return;
  }

  host.innerHTML = list.map(item => {
    const dt = fmtDateTimeRu(item.created_at);
    const secs = Array.isArray(item.sections) ? item.sections.join(', ') : '';
    const stLabel = LEAD_STATUS_LABELS[item.status] || item.status || 'Новая';
    const badgeCls = item.status === 'new' ? 'draft' : (item.status === 'done' ? 'ok' : (item.status === 'in_progress' ? 'ice' : ''));
    const contactHref = buildContactActionHref(item.client_contact);

    return `
      <div class="adm-subcard" style="margin-bottom:12px;">
        <div class="adm-head-row" style="margin-bottom:10px;">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <strong style="font-size:16px;color:var(--ink);">${escapeHtml(item.client_name || 'Имя не указано')}</strong>
            ${contactHref
              ? `<a href="${escapeHtml(contactHref)}" target="_blank" rel="noopener" style="color:var(--gold-bright);font-family:var(--font-mono);text-decoration:underline;">${escapeHtml(item.client_contact)}</a>`
              : `<span style="color:var(--gold-bright);font-family:var(--font-mono);">${escapeHtml(item.client_contact || '—')}</span>`}
            ${item.client_contact ? `<button class="adm-tool-btn" type="button" style="padding:2px 6px;font-size:11px;" data-cnt="${escapeHtml(item.client_contact)}" onclick="copyToClipboardSafe(this.dataset.cnt, 'Контакт скопирован')" title="Скопировать контакт">📋</button>` : ''}
            <span class="adm-badge ${badgeCls}">${escapeHtml(stLabel)}</span>
          </div>
          <span class="adm-muted" style="font-size:12px;font-family:var(--font-mono);">${escapeHtml(dt)}</span>
        </div>

        <div class="adm-item-meta" style="margin-bottom:10px;flex-wrap:wrap;gap:10px 14px;">
          <span>Объект: <strong style="color:var(--ink);">${escapeHtml(item.obj_type || '—')}</strong></span>
          <span>Разделы: <strong style="color:var(--ink);">${escapeHtml(secs || '—')}</strong></span>
          ${item.area ? `<span>Площадь: <strong style="color:var(--ink);">${escapeHtml(item.area)}</strong></span>` : ''}
          ${item.power ? `<span>Мощность: <strong style="color:var(--ink);">${escapeHtml(item.power)}</strong></span>` : ''}
          ${item.cad ? `<span>Среда: <strong style="color:var(--ink);">${escapeHtml(item.cad)}</strong></span>` : ''}
          ${item.stage ? `<span>Стадия: <strong style="color:var(--ink);">${escapeHtml(item.stage)}</strong></span>` : ''}
        </div>

        ${item.summary ? `<p style="font-size:12.5px;color:var(--gold-bright);margin-bottom:6px;">${escapeHtml(item.summary)}</p>` : ''}
        ${item.note ? `<p style="font-size:13.5px;color:#D9DEE7;margin-bottom:12px;line-height:1.55;"><strong>Задачи:</strong> ${escapeHtml(item.note)}</p>` : ''}

        <div class="adm-inline-actions" style="justify-content:space-between;padding-top:10px;border-top:1px solid var(--rule-subtle);">
          <div class="adm-inline-actions">
            <select class="adm-select" data-no-dirty="1" style="width:auto;padding:6px 10px;font-size:12.5px;" data-id="${escapeHtml(item.id)}" onchange="updateLeadStatus(this.dataset.id, this.value)">
              ${Object.entries(LEAD_STATUS_LABELS).map(([k, v]) => `<option value="${k}" ${item.status === k ? 'selected' : ''}>${v}</option>`).join('')}
            </select>
            <button class="btn sm" type="button" data-id="${escapeHtml(item.id)}" onclick="openLeadDetailModal(this.dataset.id)">Полное ТЗ</button>
            <button class="btn outline sm" type="button" data-id="${escapeHtml(item.id)}" onclick="copyLeadMessage(this.dataset.id)">Скопировать ТЗ</button>
          </div>
          <button class="adm-danger-btn" type="button" data-id="${escapeHtml(item.id)}" onclick="deleteLead(this.dataset.id)">Удалить</button>
        </div>
      </div>
    `;
  }).join('');
}

function openLeadDetailModal(id) {
  const row = (leadsCache.items || []).find(x => x.id === id);
  if (!row) return;
  const fullText = buildLeadFullText(row);
  const secs = Array.isArray(row.sections) && row.sections.length ? row.sections.join(', ') : '—';
  const contactHref = buildContactActionHref(row.client_contact);

  const html = `
    <div class="adm-user-meta-grid" style="margin-top:0;margin-bottom:14px;">
      <div class="adm-user-meta-item"><small>Заказчик</small><span><strong>${escapeHtml(row.client_name || 'Не указано')}</strong></span></div>
      <div class="adm-user-meta-item"><small>Контакт для связи</small><span>${contactHref ? `<a href="${escapeHtml(contactHref)}" target="_blank" rel="noopener" style="color:var(--gold-bright);text-decoration:underline;">${escapeHtml(row.client_contact)}</a>` : escapeHtml(row.client_contact || '—')}</span></div>
      <div class="adm-user-meta-item"><small>Дата заявки</small><span>${escapeHtml(fmtDateTimeRu(row.created_at))}</span></div>
      <div class="adm-user-meta-item"><small>Тип объекта</small><span>${escapeHtml(row.obj_type || '—')}</span></div>
      <div class="adm-user-meta-item"><small>Инженерные разделы</small><span>${escapeHtml(secs)}</span></div>
      <div class="adm-user-meta-item"><small>Площадь / Мощность</small><span>${escapeHtml(row.area || '—')} · ${escapeHtml(row.power || '—')}</span></div>
      <div class="adm-user-meta-item"><small>Среда САПР</small><span>${escapeHtml(row.cad || '—')}</span></div>
      <div class="adm-user-meta-item"><small>Стадия / Формат</small><span>${escapeHtml(row.stage || '—')}</span></div>
      <div class="adm-user-meta-item"><small>Страница-источник</small><span>${escapeHtml(row.source_url || 'smirnovbim.ru')}</span></div>
    </div>
    <div class="adm-label" style="margin-bottom:6px;"><span>Полный сформированный текст ТЗ заказчика</span><span class="adm-label-hint">ID: ${escapeHtml((row.id || '').slice(0, 8))}</span></div>
    <pre class="adm-tz-pre">${escapeHtml(fullText)}</pre>
  `;

  const footHtml = `
    <select class="adm-select" data-no-dirty="1" style="width:auto;margin-right:auto;padding:6px 10px;font-size:12.5px;" data-id="${escapeHtml(row.id)}" onchange="updateLeadStatus(this.dataset.id, this.value)">
      ${Object.entries(LEAD_STATUS_LABELS).map(([k, v]) => `<option value="${k}" ${row.status === k ? 'selected' : ''}>Статус: ${v}</option>`).join('')}
    </select>
    ${row.client_contact ? `<button class="btn outline sm" type="button" data-cnt="${escapeHtml(row.client_contact)}" onclick="copyToClipboardSafe(this.dataset.cnt, 'Контакт скопирован')">Копировать контакт</button>` : ''}
    <button class="btn outline sm" type="button" data-id="${escapeHtml(row.id)}" onclick="copyLeadMessage(this.dataset.id)">Скопировать всё ТЗ</button>
    <button class="btn sm" type="button" data-modal-focus="1" onclick="closeAdmModal(true)">Закрыть</button>
  `;

  openAdmModal({
    title: `Техническое задание заказчика · ${row.client_name || row.client_contact || 'Заявка'}`,
    html,
    footHtml,
    wide: true
  });
}

async function updateLeadStatus(id, nextStatus) {
  try {
    setStatus('Обновление статуса заявки…', 'busy');
    await sbAdminRequest(`/rest/v1/project_leads?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: nextStatus })
    });
    const row = (leadsCache.items || []).find(x => x.id === id);
    if (row) row.status = nextStatus;
    const cntNew = (leadsCache.items || []).filter(x => x.status === 'new').length;
    updateNavCount('leads', cntNew > 0 ? `${cntNew} нов.` : leadsCache.items.length, cntNew > 0);
    renderConnectionChips();
    setStatus('Статус обновлён', 'ok');
    showToast(`Статус заявки: ${LEAD_STATUS_LABELS[nextStatus] || nextStatus}`, { type: 'ok' });
    if (activeTab === 'leads') renderLeadsViewHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

function copyLeadMessage(id) {
  const row = (leadsCache.items || []).find(x => x.id === id);
  if (!row) return;
  copyToClipboardSafe(buildLeadFullText(row), 'Полный текст ТЗ скопирован в буфер');
}

async function deleteLead(id) {
  const row = (leadsCache.items || []).find(x => x.id === id);
  const ok = await confirmModal({
    title: 'Удаление заявки из базы',
    message: `Удалить заявку заказчика «${(row && (row.client_name || row.client_contact)) || id}»? Рекомендуется использовать статус «Архив», если заявка может понадобиться позже.`,
    confirmText: 'Удалить заявку',
    danger: true
  });
  if (!ok) return;
  try {
    setStatus('Удаление заявки…', 'busy');
    await sbAdminRequest(`/rest/v1/project_leads?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
    leadsCache.items = (leadsCache.items || []).filter(x => x.id !== id);
    const cntNew = leadsCache.items.filter(x => x.status === 'new').length;
    updateNavCount('leads', cntNew > 0 ? `${cntNew} нов.` : leadsCache.items.length, cntNew > 0);
    renderConnectionChips();
    setStatus('Заявка удалена', 'ok');
    showToast('Заявка удалена из базы', { type: 'ok' });
    if (activeTab === 'leads') renderLeadsViewHtml();
  } catch (e) {
    setStatus(e.message, 'err');
    showToast(e.message, { type: 'err' });
  }
}

// ==================== ГЛОБАЛЬНЫЕ СЛУШАТЕЛИ И ИНИЦИАЛИЗАЦИЯ ====================
(function bindAdminGlobalEvents() {
  // Автоматическое отслеживание несохранённых правок в рабочей области
  const mainEl = document.getElementById('admMain');
  if (mainEl) {
    const onFieldEdit = (e) => {
      const t = e.target;
      if (!t || (t.getAttribute && t.getAttribute('data-no-dirty') === '1')) return;
      if (t.matches && (t.matches('input, textarea, select') || t.isContentEditable)) {
        markDirty();
      }
    };
    mainEl.addEventListener('input', onFieldEdit);
    mainEl.addEventListener('change', onFieldEdit);
  }

  // Защита от случайного закрытия вкладки с несохранёнными правками
  window.addEventListener('beforeunload', (e) => {
    if (isDirty && auth) {
      e.preventDefault();
      e.returnValue = '';
    }
  });

  // Закрытие модального окна кликом по затемнённому фону
  const backdrop = document.getElementById('admModalBackdrop');
  if (backdrop) {
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeAdmModal(false);
    });
  }

  // Горячие клавиши: Ctrl+S (сохранение), Esc (закрытие модалки), Enter на форме входа
  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'S' || e.key === 'ы' || e.key === 'Ы')) {
      if (auth) {
        e.preventDefault();
        saveActiveContext();
      }
      return;
    }
    if (e.key === 'Escape') {
      const bd = document.getElementById('admModalBackdrop');
      if (bd && bd.style.display !== 'none') {
        e.preventDefault();
        closeAdmModal(false);
        return;
      }
      closeAdmSidebar();
    }
  });

  const tokenInp = document.getElementById('tokenInput');
  if (tokenInp) {
    tokenInp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        loginAdmin();
      }
    });
  }
})();

(function initAdmin() {
  try {
    // Очистка устаревшего ключа клиента Supabase (используется серверный admin-proxy)
    localStorage.removeItem(SB_LEGACY_STORE_KEY);
    const sessionSaved = JSON.parse(sessionStorage.getItem(STORE_KEY) || 'null');
    const localSaved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    const saved = (sessionSaved && sessionSaved.repo && sessionSaved.token) ? sessionSaved : localSaved;
    if (saved && saved.repo && saved.token) {
      auth = {
        repo: saved.repo,
        token: saved.token,
        storageMode: saved.storageMode || (sessionSaved ? 'session' : 'local')
      };
      openWorkspace();
    }
  } catch (e) {}
})();
