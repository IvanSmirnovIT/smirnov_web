// Регистрация, вход, личный кабинет, лимит до 5 устройств и облачная синхронизация через Supabase.
// Плавная инициализация без скачков текста в шапке, автооткрытий модального окна и ошибок при офлайне.
(function () {
  let sb = null;
  let _sdkPromise = null;
  let _bootPromise = null;
  let currentUser = null;
  let optimisticHint = null; // Безопасный несекретный UI-кэш последнего известного состояния шапки
  let userEnrollments = [];
  let _deviceLock = Promise.resolve();
  let _lastFocusedBeforeModal = null;

  const MAX_DEVICES = 5;
  const DEVICE_TOUCH_INTERVAL_MS = 15 * 60 * 1000;
  const DEVICE_ID_KEY = 'smirnov_device_id_v1';
  const LOCAL_USERS_KEY = 'smirnov_local_users_v1';
  const LOCAL_SESSION_KEY = 'smirnov_local_session_v1';
  const UI_HINT_KEY = 'smirnov_auth_ui_cache_v1';
  const LEGACY_UI_HINT_KEY = 'smirnov_auth_hint_v1';

  const SDK_CDNS = [
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js',
    'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.min.js'
  ];

  function cfg() {
    return (typeof window !== 'undefined' && window.SMIRNOV_AUTH_CONFIG) ? window.SMIRNOV_AUTH_CONFIG : null;
  }

  function isBrowserOffline() {
    return typeof navigator !== 'undefined' && navigator.onLine === false;
  }

  // Безопасный таймаут с обязательной очисткой таймера и подавлением поздних reject
  function withTimeout(promise, ms, label) {
    let timerId = null;
    const guarded = Promise.resolve(promise);
    guarded.catch(function () {});

    const timeoutPromise = new Promise(function (_, reject) {
      timerId = setTimeout(function () {
        reject(new Error(label || 'Превышено время ожидания ответа сервера'));
      }, ms);
    });

    return Promise.race([guarded, timeoutPromise]).finally(function () {
      if (timerId !== null) clearTimeout(timerId);
    });
  }

  // Последовательная очередь мутаций списка устройств для защиты от гонок MAX_DEVICES
  function withDeviceLock(fn) {
    const next = _deviceLock.then(fn, fn);
    _deviceLock = next.catch(function () {});
    return next;
  }

  function extractShortLabel(fullName, email) {
    const raw = String(fullName || '').trim() || String(email || '').trim();
    if (!raw) return 'Кабинет';
    const shortPart = raw.split(/\s+/)[0].split('@')[0].slice(0, 14);
    return shortPart || 'Кабинет';
  }

  function extractInitials(fullName, email) {
    const clean = String(fullName || '').trim();
    if (clean) {
      const parts = clean.split(/\s+/).filter(Boolean);
      if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
      if (parts[0]) return parts[0].slice(0, 2).toUpperCase();
    }
    const handle = String(email || '').split('@')[0].trim();
    return handle ? handle.slice(0, 2).toUpperCase() : 'ЛК';
  }

  function readUiHint() {
    try {
      const raw = localStorage.getItem(UI_HINT_KEY) || localStorage.getItem(LEGACY_UI_HINT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (parsed.loggedOut === true || parsed.authenticated === false) return null;
          if (parsed.loggedIn === true || parsed.authenticated === true || parsed.label || parsed.fullName) {
            const lbl = extractShortLabel(parsed.label || parsed.fullName || parsed.name, '');
            return {
              loggedIn: true,
              authenticated: true,
              label: lbl,
              initials: String(parsed.initials || '').slice(0, 2),
              displayName: String(parsed.fullName || parsed.displayName || parsed.name || lbl).slice(0, 60)
            };
          }
        }
      }
      // Фолбэк на сохранённый локально токен Supabase для совпадения с initChrome() в site-common.js
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        if (/^sb-[a-z0-9_-]+-auth-token$/i.test(k)) {
          const sbObj = JSON.parse(localStorage.getItem(k) || 'null');
          const sbUser = sbObj && (sbObj.user || (sbObj.currentSession && sbObj.currentSession.user));
          if (sbUser && sbUser.email) {
            const full = (sbUser.user_metadata && sbUser.user_metadata.full_name) || sbUser.email.split('@')[0];
            const lbl = extractShortLabel(full, sbUser.email);
            return {
              loggedIn: true,
              authenticated: true,
              label: lbl,
              initials: extractInitials(full, sbUser.email),
              displayName: String(full).slice(0, 60)
            };
          }
        }
      }
      return null;
    } catch (_) {
      return null;
    }
  }

  function writeUiHint(user) {
    if (!user) {
      clearUiHint();
      return;
    }
    const fullName = (user.user_metadata && user.user_metadata.full_name) ? String(user.user_metadata.full_name).trim() : '';
    const email = user.email ? String(user.email).trim() : '';
    const label = extractShortLabel(fullName, email);
    const displayName = (fullName || email.split('@')[0] || label).slice(0, 60);
    const hint = {
      authenticated: true,
      loggedIn: true,
      label: label,
      fullName: displayName,
      displayName: displayName,
      initials: extractInitials(fullName, email),
      updatedAt: Date.now()
    };
    optimisticHint = hint;
    try {
      localStorage.setItem(UI_HINT_KEY, JSON.stringify(hint));
    } catch (_) {}
  }

  function clearUiHint() {
    optimisticHint = null;
    try {
      localStorage.removeItem(UI_HINT_KEY);
      localStorage.removeItem(LEGACY_UI_HINT_KEY);
    } catch (_) {}
  }

  function hasAuthCallbackInUrl() {
    try {
      const h = window.location.hash || '';
      const s = window.location.search || '';
      return /(?:access_token|refresh_token|token_hash|type=signup|type=recovery|type=magiclink)=/i.test(h + '&' + s);
    } catch (_) {
      return false;
    }
  }

  function hasStoredSupabaseToken() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        if (/^sb-[a-z0-9_-]+-auth-token$/i.test(k)) {
          const val = localStorage.getItem(k);
          if (val && val !== 'null') return true;
        }
      }
    } catch (_) {}
    return false;
  }

  function hasPotentialCloudSession() {
    return Boolean(optimisticHint || hasStoredSupabaseToken() || hasAuthCallbackInUrl());
  }

  function loadScriptOnce(src, ms) {
    if (isBrowserOffline()) {
      return Promise.reject(new Error('NETWORK_OR_OFFLINE'));
    }
    return withTimeout(new Promise(function (resolve, reject) {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.crossOrigin = 'anonymous';
      s.onload = function () {
        s.onload = null;
        s.onerror = null;
        resolve();
      };
      s.onerror = function () {
        s.onload = null;
        s.onerror = null;
        if (s.parentNode) s.parentNode.removeChild(s);
        reject(new Error('NETWORK_OR_OFFLINE'));
      };
      (document.head || document.documentElement).appendChild(s);
    }), ms, 'NETWORK_OR_OFFLINE');
  }

  async function ensureClient() {
    if (sb) return sb;
    const c = cfg();
    if (!c || !c.url || !c.key) return null;
    if (isBrowserOffline()) return null;

    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      if (!_sdkPromise) {
        _sdkPromise = (async function () {
          let lastErr = null;
          for (let i = 0; i < SDK_CDNS.length; i++) {
            if (isBrowserOffline()) break;
            try {
              await loadScriptOnce(SDK_CDNS[i], 3800);
              if (window.supabase && typeof window.supabase.createClient === 'function') {
                return true;
              }
            } catch (err) {
              lastErr = err;
            }
          }
          _sdkPromise = null;
          throw lastErr || new Error('NETWORK_OR_OFFLINE');
        })();
      }
      try {
        await _sdkPromise;
      } catch (_) {
        _sdkPromise = null;
        return null;
      }
    }

    if (!window.supabase || typeof window.supabase.createClient !== 'function') {
      return null;
    }

    sb = window.supabase.createClient(c.url, c.key, {
      auth: {
        persistSession: true,
        autoRefreshToken: !isBrowserOffline(),
        detectSessionInUrl: hasAuthCallbackInUrl()
      }
    });
    return sb;
  }

  function getDeviceId() {
    try {
      let id = localStorage.getItem(DEVICE_ID_KEY);
      if (!id || typeof id !== 'string' || id.length > 64) {
        id = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
        localStorage.setItem(DEVICE_ID_KEY, id);
      }
      return id;
    } catch (_) {
      if (!window.__smirnovVolatileDevId) {
        window.__smirnovVolatileDevId = 'dev_mem_' + Math.random().toString(36).slice(2, 10);
      }
      return window.__smirnovVolatileDevId;
    }
  }

  function getDeviceLabel() {
    const ua = (typeof navigator !== 'undefined' && navigator.userAgent) ? navigator.userAgent : '';
    let os = 'Устройство';
    if (/iPhone/i.test(ua)) os = 'iPhone';
    else if (/iPad/i.test(ua)) os = 'iPad';
    else if (/Android/i.test(ua)) os = 'Android';
    else if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS X|Macintosh/i.test(ua)) os = 'Mac';
    else if (/Linux/i.test(ua)) os = 'Linux';

    let browser = '';
    if (/Edg\//i.test(ua)) browser = 'Edge';
    else if (/YaBrowser/i.test(ua)) browser = 'Яндекс';
    else if (/OPR\/|Opera/i.test(ua)) browser = 'Opera';
    else if (/Chrome\//i.test(ua) && !/Edg\//i.test(ua)) browser = 'Chrome';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = 'Safari';

    return browser ? (os + ' · ' + browser) : os;
  }

  function normalizeDevices(user) {
    const raw = user && user.user_metadata && Array.isArray(user.user_metadata.active_devices)
      ? user.user_metadata.active_devices
      : [];
    const byId = new Map();
    for (let i = 0; i < raw.length; i++) {
      const d = raw[i];
      if (!d || typeof d.id !== 'string') continue;
      const cleanId = d.id.trim().slice(0, 64);
      if (!cleanId) continue;
      const entry = {
        id: cleanId,
        label: String(d.label || 'Устройство').trim().slice(0, 80) || 'Устройство',
        addedAt: typeof d.addedAt === 'string' ? d.addedAt : new Date().toISOString(),
        lastSeen: typeof d.lastSeen === 'string' ? d.lastSeen : new Date().toISOString()
      };
      const prev = byId.get(cleanId);
      if (!prev || String(entry.lastSeen) >= String(prev.lastSeen)) {
        byId.set(cleanId, entry);
      }
    }
    return Array.from(byId.values());
  }

  async function safeSignOutLocal(client) {
    if (!client || !client.auth) return;
    try {
      await withTimeout(client.auth.signOut({ scope: 'local' }), 2500, 'signout timeout');
    } catch (_) {
      try { await withTimeout(client.auth.signOut(), 2000, 'signout fallback'); } catch (_e) {}
    }
  }

  function registerCurrentDeviceOnCloud(client, initialUser, isSignup) {
    return withDeviceLock(async function () {
      const devId = getDeviceId();
      const label = getDeviceLabel();
      const nowMs = Date.now();
      const nowIso = new Date(nowMs).toISOString();

      // Читаем актуальные метаданные с сервера, чтобы не перезаписать устройства других сессий
      let authoritativeUser = initialUser;
      if (!isSignup && client && client.auth && typeof client.auth.getUser === 'function') {
        try {
          const fresh = await withTimeout(client.auth.getUser(), 3500, 'getUser timeout');
          if (fresh && fresh.data && fresh.data.user) {
            authoritativeUser = fresh.data.user;
          }
        } catch (_) {}
      }

      const existing = normalizeDevices(authoritativeUser);
      const idx = existing.findIndex(function (d) { return d.id === devId; });

      if (idx === -1 && existing.length >= MAX_DEVICES && !isSignup) {
        await safeSignOutLocal(client);
        clearUiHint();
        throw new Error('DEVICE_LIMIT_REACHED:' + existing.length);
      }

      // Пропускаем лишнюю запись в облако, если это устройство уже отмечено менее 15 минут назад
      if (idx >= 0 && !isSignup) {
        const lastSeenMs = Date.parse(existing[idx].lastSeen || '') || 0;
        if (existing[idx].label === label && nowMs - lastSeenMs < DEVICE_TOUCH_INTERVAL_MS) {
          return authoritativeUser;
        }
      }

      const updated = existing.map(function (d) { return Object.assign({}, d); });
      if (idx >= 0) {
        updated[idx] = Object.assign({}, updated[idx], { label: label, lastSeen: nowIso });
      } else {
        updated.push({ id: devId, label: label, addedAt: nowIso, lastSeen: nowIso });
      }

      // Финальная защита инварианта MAX_DEVICES при параллельной регистрации
      const capped = updated.slice(-MAX_DEVICES);

      try {
        const res = await withTimeout(
          client.auth.updateUser({ data: { active_devices: capped } }),
          4000,
          'update device timeout'
        );
        if (res && res.data && res.data.user) return res.data.user;
      } catch (_) {}

      return Object.assign({}, authoritativeUser, {
        user_metadata: Object.assign({}, authoritativeUser.user_metadata || {}, { active_devices: capped })
      });
    });
  }

  function hashPass(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(16);
  }

  function localAuthFallback(mode, email, password, fullName) {
    const normEmail = email.trim().toLowerCase();
    const devId = getDeviceId();
    const label = getDeviceLabel();
    const nowIso = new Date().toISOString();

    let users = [];
    try {
      users = JSON.parse(localStorage.getItem(LOCAL_USERS_KEY) || '[]');
      if (!Array.isArray(users)) users = [];
    } catch (_) { users = []; }

    if (mode === 'register') {
      if (users.some(function (u) { return u.email === normEmail; })) {
        throw new Error('Пользователь с такой почтой уже зарегистрирован. Перейдите на вкладку «Вход».');
      }
      const u = {
        id: 'local_' + Date.now().toString(36),
        email: normEmail,
        passwordHash: hashPass(password),
        user_metadata: {
          full_name: fullName || normEmail.split('@')[0],
          active_devices: [{ id: devId, label: label, addedAt: nowIso, lastSeen: nowIso }]
        },
        isLocal: true
      };
      users.push(u);
      try {
        localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
        localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(u));
      } catch (_) {}
      return u;
    }

    const foundIdx = users.findIndex(function (u) {
      return u.email === normEmail && u.passwordHash === hashPass(password);
    });
    if (foundIdx === -1) {
      throw new Error('Неверная почта или пароль.');
    }
    const found = users[foundIdx];
    const existing = normalizeDevices(found);
    const dIdx = existing.findIndex(function (d) { return d.id === devId; });
    if (dIdx === -1 && existing.length >= MAX_DEVICES) {
      throw new Error('DEVICE_LIMIT_REACHED:' + existing.length);
    }
    const updated = existing.map(function (d) { return Object.assign({}, d); });
    if (dIdx >= 0) updated[dIdx] = Object.assign({}, updated[dIdx], { label: label, lastSeen: nowIso });
    else updated.push({ id: devId, label: label, addedAt: nowIso, lastSeen: nowIso });

    found.user_metadata = Object.assign({}, found.user_metadata || {}, { active_devices: updated.slice(-MAX_DEVICES) });
    users[foundIdx] = found;
    try {
      localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
      localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(found));
    } catch (_) {}
    return found;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function ensureModal() {
    if (document.getElementById('authModal')) return;
    if (!document.body) return;
    const wrap = document.createElement('div');
    wrap.id = 'authModal';
    wrap.className = 'modal-backdrop';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-labelledby', 'authTitle');
    wrap.onclick = function (e) { if (e.target === wrap) window.closeAuthModal(); };
    wrap.innerHTML = [
      '<div class="modal-sheet" style="max-width:480px;">',
      '  <div class="modal-head">',
      '    <div>',
      '      <span class="eyebrow" style="margin-bottom:4px;" id="authEyebrow">ЛИЧНЫЙ КАБИНЕТ</span>',
      '      <h2 class="editorial-h2" id="authTitle">Вход в кабинет</h2>',
      '    </div>',
      '    <button class="btn outline sm" type="button" onclick="closeAuthModal()">Закрыть ✕</button>',
      '  </div>',
      '  <div id="authBody"></div>',
      '</div>'
    ].join('\n');
    document.body.appendChild(wrap);
  }

  // Плавное обновление кнопки в шапке без лишних DOM-мутаций и прыжков ширины
  function updateHeaderButton() {
    const btn = document.getElementById('authHeaderBtn');
    const mob = document.getElementById('mobileDrawerAuth');

    const isAuthed = Boolean(currentUser || optimisticHint);
    let shortLabel = 'Кабинет';
    let fullDisplay = '';

    if (currentUser) {
      const fullName = (currentUser.user_metadata && currentUser.user_metadata.full_name) || '';
      shortLabel = extractShortLabel(fullName, currentUser.email);
      fullDisplay = fullName || currentUser.email || shortLabel;
    } else if (optimisticHint) {
      shortLabel = optimisticHint.label || 'Кабинет';
      fullDisplay = optimisticHint.displayName || shortLabel;
    }

    const sig = isAuthed ? ('1:' + shortLabel) : '0:Кабинет';

    if (btn) {
      btn.dataset.authReady = '1';
      btn.dataset.authState = isAuthed ? 'authenticated' : 'guest';
      if (btn.dataset.authSig !== sig) {
        btn.dataset.authSig = sig;
        if (btn.textContent !== shortLabel) {
          btn.textContent = shortLabel;
        }
        btn.classList.toggle('logged-in', isAuthed);
      }
      if (isAuthed) {
        btn.onclick = function () { window.openAuthModal('profile'); };
        btn.title = 'Личный кабинет: ' + fullDisplay;
        btn.setAttribute('aria-label', 'Личный кабинет: ' + fullDisplay);
      } else {
        btn.onclick = function () { window.openAuthModal('login'); };
        btn.title = 'Личный кабинет обучения';
        btn.setAttribute('aria-label', 'Войти в личный кабинет обучения');
      }
    }

    if (mob) {
      const mobSig = isAuthed ? ('1:' + fullDisplay) : '0:guest';
      if (mob.dataset.authSig !== mobSig) {
        mob.dataset.authSig = mobSig;
        if (isAuthed) {
          mob.innerHTML = [
            '<div style="font-size:12.5px;color:var(--ink-muted);">Вы вошли как <strong style="color:var(--ink);">' + esc(fullDisplay) + '</strong></div>',
            '<div style="display:flex;gap:8px;flex-wrap:wrap;">',
            '  <a class="btn sm" href="education.html" style="flex:1;justify-content:center;">База знаний</a>',
            '  <button class="btn outline sm" type="button" onclick="window._authLogout()">Выйти</button>',
            '</div>'
          ].join('\n');
        } else {
          mob.innerHTML = [
            '<div style="display:flex;gap:8px;flex-wrap:wrap;">',
            '  <button class="btn outline sm" type="button" style="flex:1;justify-content:center;" onclick="toggleMobileNav();window.openAuthModal(\'login\')">Войти в кабинет</button>',
            '  <button class="btn outline sm" type="button" style="flex:1;justify-content:center;" onclick="toggleMobileNav();window.openAuthModal(\'register\')">Регистрация</button>',
            '</div>'
          ].join('\n');
        }
      }
    }
  }

  function renderAuthForm(mode, msg, isErr) {
    ensureModal();
    const isReg = mode === 'register';
    const eyebrowEl = document.getElementById('authEyebrow');
    const titleEl = document.getElementById('authTitle');
    const bodyEl = document.getElementById('authBody');
    if (!bodyEl) return;

    if (eyebrowEl) eyebrowEl.textContent = 'ЛИЧНЫЙ КАБИНЕТ';
    if (titleEl) titleEl.textContent = isReg ? 'Регистрация' : 'Вход в кабинет';

    bodyEl.innerHTML = `
      <form id="authModalForm" onsubmit="event.preventDefault();window._authSubmit('${isReg ? 'register' : 'login'}');">
        <div class="filter-bar" style="margin-bottom:16px;">
          <button class="filter-tab ${!isReg ? 'active' : ''}" type="button" onclick="window._authMode('login')">Вход</button>
          <button class="filter-tab ${isReg ? 'active' : ''}" type="button" onclick="window._authMode('register')">Регистрация</button>
        </div>
        ${isReg ? `
          <div class="field-block" style="margin-bottom:12px;">
            <label class="field-label" for="authName">Имя и фамилия</label>
            <input class="input-editorial" id="authName" type="text" autocomplete="name" placeholder="Иван Петров">
          </div>` : ''}
        <div class="field-block" style="margin-bottom:12px;">
          <label class="field-label" for="authEmail">Электронная почта</label>
          <input class="input-editorial" id="authEmail" type="email" autocomplete="email" required placeholder="name@example.com">
        </div>
        <div class="field-block" style="margin-bottom:16px;">
          <label class="field-label" for="authPass">Пароль (минимум 6 символов)</label>
          <input class="input-editorial" id="authPass" type="password" autocomplete="${isReg ? 'new-password' : 'current-password'}" minlength="6" required placeholder="••••••">
        </div>
        ${msg ? `<p role="alert" style="font-size:13px;line-height:1.5;margin-bottom:14px;color:${isErr ? '#ff7b72' : 'var(--ok)'};">${esc(msg)}</p>` : ''}
        <button class="btn" type="submit" id="authSubmitBtn" style="width:100%;justify-content:center;">
          ${isReg ? 'Создать аккаунт' : 'Войти'}
        </button>
        <p style="font-size:11.5px;color:var(--ink-dim);margin-top:10px;text-align:center;">
          В один аккаунт можно войти одновременно с ${MAX_DEVICES} разных устройств.
        </p>
      </form>
    `;
  }

  function renderProfileView() {
    ensureModal();
    if (!currentUser) {
      renderAuthForm('login', '', false);
      return;
    }
    const name = (currentUser.user_metadata && currentUser.user_metadata.full_name) || 'Пользователь';
    let passedCount = 0;
    try {
      const local = JSON.parse(localStorage.getItem('smirnov_course_04kv_passed_v1') || '[]');
      if (Array.isArray(local)) passedCount = local.filter(function (n) { return Number(n) > 0; }).length;
    } catch (_) {}

    const devices = normalizeDevices(currentUser);
    const myDevId = getDeviceId();

    const eyebrowEl = document.getElementById('authEyebrow');
    const titleEl = document.getElementById('authTitle');
    const bodyEl = document.getElementById('authBody');
    if (!bodyEl) return;

    if (eyebrowEl) eyebrowEl.textContent = 'ВЫ АВТОРИЗОВАНЫ';
    if (titleEl) titleEl.textContent = name;

    bodyEl.innerHTML = `
      <div style="padding:14px 16px;border-radius:10px;border:1px solid var(--rule);background:rgba(14,18,27,0.72);margin-bottom:14px;">
        <div style="font-size:12.5px;color:var(--ink-muted);margin-bottom:4px;">Почта: <strong style="color:var(--ink);">${esc(currentUser.email)}</strong></div>
        <div style="font-size:12.5px;color:var(--ink-muted);margin-bottom:4px;">База 0,4 кВ: <strong style="color:var(--ok);">пройдено ${passedCount} из 77 тем</strong></div>
        <div style="font-size:12.5px;color:var(--ink-muted);">Активные устройства: <strong style="color:var(--gold-bright);">${devices.length} из ${MAX_DEVICES}</strong></div>
      </div>

      ${devices.length ? `
        <div style="margin-bottom:16px;">
          <span class="field-label" style="display:block;margin-bottom:8px;">Подключённые устройства (${devices.length}/${MAX_DEVICES})</span>
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${devices.map(function (d) {
              const isMe = d.id === myDevId;
              return `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:8px 11px;border-radius:8px;border:1px solid ${isMe ? 'rgba(200,162,106,0.42)' : 'var(--rule)'};background:rgba(14,18,27,0.55);font-size:12px;">
                  <span style="color:var(--ink);">
                    ${esc(d.label || 'Устройство')}
                    ${isMe ? '<span style="color:var(--gold-bright);margin-left:6px;font-size:11px;">(это устройство)</span>' : ''}
                  </span>
                  ${!isMe ? `<button type="button" class="btn outline sm" style="padding:3px 8px;font-size:11px;" data-dev-id="${esc(d.id)}" onclick="window._authRemoveDevice(this.dataset.devId)">Отвязать</button>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        </div>` : ''}

      ${userEnrollments.length ? `
        <div style="margin-bottom:16px;">
          <span class="field-label">Доступные разделы</span>
          <div class="inline-tags">${userEnrollments.map(function (e) { return '<span class="inline-tag">' + esc(e.course_id) + '</span>'; }).join('')}</div>
        </div>` : ''}
      <div class="btn-row" style="justify-content:space-between;">
        <a class="btn outline sm" href="education.html">Перейти в Базу знаний →</a>
        <button class="btn sm" type="button" onclick="window._authLogout()" style="background:rgba(255,123,114,0.16);border-color:rgba(255,123,114,0.45);color:#ff7b72;">Выйти</button>
      </div>
    `;
  }

  window._authRemoveDevice = function (targetId) {
    if (!currentUser || !targetId) return Promise.resolve();
    return withDeviceLock(async function () {
      if (!currentUser) return;
      if (currentUser.isLocal) {
        const updated = normalizeDevices(currentUser).filter(function (d) { return d.id !== targetId; });
        currentUser.user_metadata = Object.assign({}, currentUser.user_metadata || {}, { active_devices: updated });
        try {
          const users = JSON.parse(localStorage.getItem(LOCAL_USERS_KEY) || '[]');
          const idx = users.findIndex(function (u) { return u.email === currentUser.email; });
          if (idx >= 0) {
            users[idx].user_metadata = currentUser.user_metadata;
            localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
          }
          localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(currentUser));
        } catch (_) {}
      } else {
        const client = await ensureClient();
        if (client) {
          let baseUser = currentUser;
          try {
            const fresh = await withTimeout(client.auth.getUser(), 3000, 'getUser timeout');
            if (fresh && fresh.data && fresh.data.user) baseUser = fresh.data.user;
          } catch (_) {}
          const updated = normalizeDevices(baseUser).filter(function (d) { return d.id !== targetId; });
          try {
            const res = await withTimeout(
              client.auth.updateUser({ data: { active_devices: updated } }),
              4000,
              'removeDevice timeout'
            );
            if (res && res.data && res.data.user) currentUser = res.data.user;
            else currentUser = Object.assign({}, baseUser, { user_metadata: Object.assign({}, baseUser.user_metadata || {}, { active_devices: updated }) });
          } catch (_) {}
        }
      }
      renderProfileView();
      if (typeof showToast === 'function') showToast('Устройство отвязано');
    });
  };

  window.isUserAuthenticated = function () {
    return Boolean(currentUser || optimisticHint);
  };

  window.getCurrentUser = function () {
    return currentUser;
  };

  // Модальное окно открывается ТОЛЬКО по явному вызову пользователя или при клике на защищённый урок
  window.openAuthModal = async function (initialMode, reasonText) {
    ensureModal();
    const modal = document.getElementById('authModal');
    if (!modal) return;
    _lastFocusedBeforeModal = document.activeElement;

    const bodyEl = document.getElementById('authBody');
    if (bodyEl) bodyEl.dataset.reason = reasonText ? String(reasonText) : '';
    modal.classList.add('open');

    // Предварительно прогреваем SDK в фоне без блокировки UI
    ensureClient().catch(function () {});

    if (!currentUser && optimisticHint && _bootPromise) {
      if (bodyEl) {
        bodyEl.innerHTML = '<p style="font-size:13.5px;color:var(--ink-muted);padding:12px 0;">Загрузка данных профиля...</p>';
      }
      try { await withTimeout(_bootPromise, 3000, 'boot wait'); } catch (_) {}
    }

    if (currentUser) {
      renderProfileView();
    } else {
      const mode = initialMode === 'register' ? 'register' : 'login';
      renderAuthForm(mode, reasonText || '', false);
      setTimeout(function () {
        const firstInput = document.getElementById(mode === 'register' ? 'authName' : 'authEmail');
        if (firstInput) firstInput.focus();
      }, 40);
    }
  };

  window.closeAuthModal = function () {
    const m = document.getElementById('authModal');
    if (m && m.classList.contains('open')) {
      m.classList.remove('open');
      if (_lastFocusedBeforeModal && typeof _lastFocusedBeforeModal.focus === 'function') {
        try { _lastFocusedBeforeModal.focus(); } catch (_) {}
      }
      _lastFocusedBeforeModal = null;
    }
  };

  window._authMode = function (mode) {
    const bodyEl = document.getElementById('authBody');
    const reason = (bodyEl && bodyEl.dataset && bodyEl.dataset.reason) ? bodyEl.dataset.reason : '';
    renderAuthForm(mode, reason, false);
  };

  window._authSubmit = async function (mode) {
    const emailEl = document.getElementById('authEmail');
    const passEl = document.getElementById('authPass');
    const nameEl = document.getElementById('authName');

    const email = emailEl ? (emailEl.value || '').trim() : '';
    const password = passEl ? (passEl.value || '') : '';
    const fullName = nameEl ? nameEl.value.trim() : '';

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || password.length < 6) {
      renderAuthForm(mode, 'Укажите корректную электронную почту и пароль не короче 6 символов.', true);
      return;
    }

    const btn = document.getElementById('authSubmitBtn');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Проверка...';
    }

    try {
      let usedLocal = false;
      try {
        const client = await ensureClient();
        if (!client) throw new Error('NETWORK_OR_OFFLINE');

        if (mode === 'register') {
          const devId = getDeviceId();
          const label = getDeviceLabel();
          const nowIso = new Date().toISOString();
          const res = await withTimeout(client.auth.signUp({
            email: email,
            password: password,
            options: {
              data: {
                full_name: fullName,
                active_devices: [{ id: devId, label: label, addedAt: nowIso, lastSeen: nowIso }]
              }
            }
          }), 6500, 'NETWORK_OR_OFFLINE');
          if (res.error) throw res.error;

          if (res.data && res.data.session && res.data.user) {
            currentUser = await registerCurrentDeviceOnCloud(client, res.data.user, true);
            writeUiHint(currentUser);
            await syncAfterLogin();
            renderProfileView();
          } else {
            renderAuthForm('login', 'Аккаунт создан. Подтвердите адрес по ссылке из письма и выполните вход.', false);
            updateHeaderButton();
            return;
          }
        } else {
          const res = await withTimeout(
            client.auth.signInWithPassword({ email: email, password: password }),
            6500,
            'NETWORK_OR_OFFLINE'
          );
          if (res.error) throw res.error;
          currentUser = await registerCurrentDeviceOnCloud(client, res.data.user, false);
          writeUiHint(currentUser);
          await syncAfterLogin();
          renderProfileView();
        }
      } catch (netErr) {
        const msg = String((netErr && netErr.message) || '');
        const isNetworkErr = msg === 'NETWORK_OR_OFFLINE' ||
          /таймаут|ожидания|загрузить|инициализировать|failed to fetch|networkerror|network request failed|load failed/i.test(msg);
        if (!isNetworkErr) throw netErr;
        currentUser = localAuthFallback(mode, email, password, fullName);
        writeUiHint(currentUser);
        usedLocal = true;
        renderProfileView();
      }

      updateHeaderButton();
      if (typeof window.onAuthStateChanged === 'function') {
        window.onAuthStateChanged(currentUser);
      }
      if (usedLocal && typeof showToast === 'function') {
        showToast('Вход выполнен (автономный режим)');
      }
    } catch (e) {
      let errMsg = (e && e.message) ? String(e.message) : 'Ошибка авторизации';
      if (/^DEVICE_LIMIT_REACHED/i.test(errMsg)) {
        errMsg = 'Достигнут лимит: в этот аккаунт уже выполнен вход с ' + MAX_DEVICES + ' устройств. Выйдите на одном из них или отвяжите лишнее устройство в личном кабинете.';
      } else if (/invalid login credentials/i.test(errMsg)) {
        errMsg = 'Неверная почта или пароль.';
      } else if (/email not confirmed/i.test(errMsg)) {
        errMsg = 'Почта ещё не подтверждена. Перейдите по ссылке из письма.';
      } else if (/user already registered/i.test(errMsg)) {
        errMsg = 'Пользователь с такой почтой уже зарегистрирован. Перейдите на вкладку «Вход».';
      } else if (/rate limit|too many requests/i.test(errMsg)) {
        errMsg = 'Слишком много попыток входа. Пожалуйста, подождите минуту.';
      }
      renderAuthForm(mode, errMsg, true);
    }
  };

  window._authLogout = async function () {
    const devId = getDeviceId();
    const prevUser = currentUser;

    if (prevUser && prevUser.isLocal) {
      try {
        const users = JSON.parse(localStorage.getItem(LOCAL_USERS_KEY) || '[]');
        const idx = users.findIndex(function (u) { return u.email === prevUser.email; });
        if (idx >= 0) {
          const updated = normalizeDevices(users[idx]).filter(function (d) { return d.id !== devId; });
          users[idx].user_metadata = Object.assign({}, users[idx].user_metadata || {}, { active_devices: updated });
          localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
        }
      } catch (_) {}
    }

    try { localStorage.removeItem(LOCAL_SESSION_KEY); } catch (_) {}
    clearUiHint();
    currentUser = null;
    userEnrollments = [];
    updateHeaderButton();
    window.closeAuthModal();

    if (prevUser && !prevUser.isLocal) {
      await withDeviceLock(async function () {
        try {
          const client = await ensureClient();
          if (!client) return;
          let baseUser = prevUser;
          try {
            const fresh = await withTimeout(client.auth.getUser(), 2500, 'logout getUser');
            if (fresh && fresh.data && fresh.data.user) baseUser = fresh.data.user;
          } catch (_) {}
          const updated = normalizeDevices(baseUser).filter(function (d) { return d.id !== devId; });
          try {
            await withTimeout(client.auth.updateUser({ data: { active_devices: updated } }), 2500, 'logout update');
          } catch (_) {}
          await safeSignOutLocal(client);
        } catch (_) {}
      });
    }

    if (typeof showToast === 'function') showToast('Вы вышли из аккаунта');
    if (typeof window.onAuthStateChanged === 'function') {
      window.onAuthStateChanged(null);
    }
  };

  async function syncAfterLogin() {
    if (!sb || !currentUser || currentUser.isLocal || isBrowserOffline()) return;
    try {
      await withTimeout((async function () {
        const progRes = await sb
          .from('course_progress')
          .select('lesson_num')
          .eq('user_id', currentUser.id)
          .eq('course_id', 'course-04kv');

        const rows = progRes && Array.isArray(progRes.data) ? progRes.data : [];
        let local = [];
        try {
          local = JSON.parse(localStorage.getItem('smirnov_course_04kv_passed_v1') || '[]');
          if (!Array.isArray(local)) local = [];
        } catch (_) { local = []; }

        const merged = new Set(local);
        let changed = false;
        for (let i = 0; i < rows.length; i++) {
          const n = rows[i] && rows[i].lesson_num;
          if (typeof n === 'number' && !merged.has(n)) {
            merged.add(n);
            changed = true;
          }
        }
        if (changed) {
          try {
            localStorage.setItem('smirnov_course_04kv_passed_v1', JSON.stringify(Array.from(merged)));
          } catch (_) {}
        }

        const enrRes = await sb
          .from('enrollments')
          .select('course_id, status')
          .eq('user_id', currentUser.id)
          .eq('status', 'active');
        userEnrollments = (enrRes && Array.isArray(enrRes.data)) ? enrRes.data : [];

        if (changed) {
          if (typeof renderCourse04List === 'function') renderCourse04List();
          if (typeof renderCourseProgram === 'function') renderCourseProgram();
          if (typeof renderCourses === 'function') renderCourses();
        }
      })(), 4000, 'sync timeout');
    } catch (_) {}
  }

  window.syncLessonProgressToCloud = async function (lessonNum, courseId) {
    if (!currentUser || currentUser.isLocal || isBrowserOffline()) return;
    try {
      const client = sb || await ensureClient();
      if (!client) return;
      await withTimeout(
        client.from('course_progress').upsert({
          user_id: currentUser.id,
          course_id: courseId || 'course-04kv',
          lesson_num: lessonNum
        }, { onConflict: 'user_id,course_id,lesson_num' }),
        4000,
        'progress upsert timeout'
      );
    } catch (_) {}
  };

  window.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') window.closeAuthModal();
  });

  // Управление фоновым автообновлением токена при потере/восстановлении сети (без ошибок в консоли)
  window.addEventListener('offline', function () {
    if (sb && sb.auth && typeof sb.auth.stopAutoRefresh === 'function') {
      try { sb.auth.stopAutoRefresh(); } catch (_) {}
    }
  });
  window.addEventListener('online', function () {
    if (sb && sb.auth && typeof sb.auth.startAutoRefresh === 'function') {
      try { sb.auth.startAutoRefresh(); } catch (_) {}
    }
  });

  // Синхронизация состояния кнопки шапки между вкладками браузера
  window.addEventListener('storage', function (e) {
    if (!e) return;
    if (e.key === UI_HINT_KEY || e.key === LOCAL_SESSION_KEY) {
      optimisticHint = readUiHint();
      if (!optimisticHint) {
        try {
          const ls = JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || 'null');
          currentUser = (ls && ls.email) ? ls : null;
        } catch (_) { currentUser = null; }
      }
      updateHeaderButton();
    }
  });

  // ==================== СИНХРОННЫЙ МГНОВЕННЫЙ СТАРТ БЕЗ СКАЧКОВ UI ====================
  (function applyInstantAuthState() {
    try {
      const localSess = JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || 'null');
      if (localSess && localSess.email) {
        currentUser = localSess;
        writeUiHint(currentUser);
      } else {
        optimisticHint = readUiHint();
      }
    } catch (_) {}

    updateHeaderButton();
    if (!document.getElementById('authHeaderBtn') && document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', updateHeaderButton, { once: true });
    }
  })();

  // ==================== ТИХАЯ ФОНОВАЯ ПРОВЕРКА СЕССИИ ====================
  _bootPromise = (async function bootAuth() {
    const hadOptimistic = Boolean(currentUser || optimisticHint);
    if (hadOptimistic && typeof window.onAuthStateChanged === 'function') {
      try { window.onAuthStateChanged(currentUser || { email: '', user_metadata: { full_name: optimisticHint ? optimisticHint.displayName : '' } }); } catch (_) {}
    }

    // Если гость без локальных токенов и без OAuth/email-колбэка в URL — не грузим внешний CDN при открытии страницы
    if (!hasPotentialCloudSession()) {
      updateHeaderButton();
      return;
    }

    if (isBrowserOffline()) {
      updateHeaderButton();
      return;
    }

    try {
      const client = await ensureClient();
      if (!client) {
        updateHeaderButton();
        return;
      }

      const sessRes = await withTimeout(client.auth.getSession(), 4500, 'session timeout');
      const sessionUser = sessRes && sessRes.data && sessRes.data.session && sessRes.data.session.user
        ? sessRes.data.session.user
        : null;

      if (sessionUser) {
        const devId = getDeviceId();
        const devices = normalizeDevices(sessionUser);

        if (!devices.some(function (d) { return d.id === devId; }) && devices.length >= MAX_DEVICES) {
          await safeSignOutLocal(client);
          currentUser = null;
          clearUiHint();
          updateHeaderButton();
          if (hadOptimistic && typeof window.onAuthStateChanged === 'function') {
            window.onAuthStateChanged(null);
          }
          return;
        }

        try {
          currentUser = await registerCurrentDeviceOnCloud(client, sessionUser, false);
        } catch (limitErr) {
          if (/^DEVICE_LIMIT_REACHED/i.test(String((limitErr && limitErr.message) || ''))) {
            currentUser = null;
            clearUiHint();
            updateHeaderButton();
            if (hadOptimistic && typeof window.onAuthStateChanged === 'function') {
              window.onAuthStateChanged(null);
            }
            return;
          }
          currentUser = sessionUser;
        }

        writeUiHint(currentUser);
        updateHeaderButton();
        await syncAfterLogin();
        if (typeof window.onAuthStateChanged === 'function') {
          window.onAuthStateChanged(currentUser);
        }
      } else if (!currentUser || !currentUser.isLocal) {
        // Сервер/клиент подтвердил отсутствие активной сессии — мягко сбрасываем устаревший UI-кэш
        currentUser = null;
        clearUiHint();
        updateHeaderButton();
        if (hadOptimistic && typeof window.onAuthStateChanged === 'function') {
          window.onAuthStateChanged(null);
        }
      }
    } catch (_) {
      // При сетевом сбое / недоступности CDN сохраняем спокойное состояние без ошибок в консоли
      updateHeaderButton();
    }
  })();
})();
