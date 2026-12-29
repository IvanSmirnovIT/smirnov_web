// Регистрация, вход, личный кабинет, лимит до 5 устройств и облачная синхронизация через Supabase
(function () {
  let sb = null;
  let _sdkPromise = null;
  let currentUser = null;
  let userEnrollments = [];
  const MAX_DEVICES = 5;
  const DEVICE_ID_KEY = 'smirnov_device_id_v1';
  const LOCAL_USERS_KEY = 'smirnov_local_users_v1';
  const LOCAL_SESSION_KEY = 'smirnov_local_session_v1';

  function cfg() {
    return window.SMIRNOV_AUTH_CONFIG || null;
  }

  function withTimeout(promise, ms, label) {
    return Promise.race([
      promise,
      new Promise((_, reject) => setTimeout(() => reject(new Error(label || 'Превышено время ожидания ответа сервера')), ms))
    ]);
  }

  function loadScriptWithTimeout(src, ms) {
    return withTimeout(new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(new Error('Не удалось загрузить модуль авторизации'));
      document.head.appendChild(s);
    }), ms, 'Таймаут загрузки модуля авторизации');
  }

  async function ensureClient() {
    if (sb) return sb;
    const c = cfg();
    if (!c || !c.url || !c.key) return null;
    if (!window.supabase || !window.supabase.createClient) {
      if (!_sdkPromise) {
        _sdkPromise = loadScriptWithTimeout(
          'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/dist/umd/supabase.min.js',
          4000
        ).catch(() => loadScriptWithTimeout(
          'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.min.js',
          4000
        ));
      }
      await _sdkPromise;
    }
    if (!window.supabase || !window.supabase.createClient) {
      throw new Error('Не удалось инициализировать клиент авторизации');
    }
    sb = window.supabase.createClient(c.url, c.key);
    return sb;
  }

  function getDeviceId() {
    try {
      let id = localStorage.getItem(DEVICE_ID_KEY);
      if (!id) {
        id = 'dev_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8);
        localStorage.setItem(DEVICE_ID_KEY, id);
      }
      return id;
    } catch (e) {
      return 'dev_session_' + Math.random().toString(36).slice(2, 8);
    }
  }

  function getDeviceLabel() {
    const ua = navigator.userAgent || '';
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

    return browser ? `${os} · ${browser}` : os;
  }

  function normalizeDevices(user) {
    const raw = user && user.user_metadata && Array.isArray(user.user_metadata.active_devices)
      ? user.user_metadata.active_devices
      : [];
    return raw.filter(d => d && typeof d.id === 'string' && d.id);
  }

  async function registerCurrentDeviceOnCloud(client, user, isSignup) {
    const devId = getDeviceId();
    const label = getDeviceLabel();
    const nowIso = new Date().toISOString();
    const existing = normalizeDevices(user);
    const idx = existing.findIndex(d => d.id === devId);

    if (idx === -1 && existing.length >= MAX_DEVICES && !isSignup) {
      try { await withTimeout(client.auth.signOut(), 3000); } catch (e) {}
      throw new Error(`DEVICE_LIMIT_REACHED:${existing.length}`);
    }

    const updated = existing.map(d => ({ ...d }));
    if (idx >= 0) {
      updated[idx] = { ...updated[idx], label, lastSeen: nowIso };
    } else {
      updated.push({ id: devId, label, addedAt: nowIso, lastSeen: nowIso });
    }

    try {
      const { data } = await withTimeout(
        client.auth.updateUser({ data: { active_devices: updated } }),
        4000,
        'update device timeout'
      );
      if (data && data.user) return data.user;
    } catch (e) {}

    // Fallback in-memory merge if updateUser timed out transiently
    const cloned = { ...user, user_metadata: { ...(user.user_metadata || {}), active_devices: updated } };
    return cloned;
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
    } catch (e) { users = []; }

    if (mode === 'register') {
      if (users.some(u => u.email === normEmail)) {
        throw new Error('Пользователь с такой почтой уже зарегистрирован. Перейдите на вкладку «Вход».');
      }
      const u = {
        id: 'local_' + Date.now().toString(36),
        email: normEmail,
        passwordHash: hashPass(password),
        user_metadata: {
          full_name: fullName || normEmail.split('@')[0],
          active_devices: [{ id: devId, label, addedAt: nowIso, lastSeen: nowIso }]
        },
        isLocal: true
      };
      users.push(u);
      localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
      localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(u));
      return u;
    } else {
      const foundIdx = users.findIndex(u => u.email === normEmail && u.passwordHash === hashPass(password));
      if (foundIdx === -1) {
        throw new Error('Неверная почта или пароль.');
      }
      const found = users[foundIdx];
      const existing = normalizeDevices(found);
      const dIdx = existing.findIndex(d => d.id === devId);
      if (dIdx === -1 && existing.length >= MAX_DEVICES) {
        throw new Error(`DEVICE_LIMIT_REACHED:${existing.length}`);
      }
      const updated = existing.map(d => ({ ...d }));
      if (dIdx >= 0) updated[dIdx] = { ...updated[dIdx], label, lastSeen: nowIso };
      else updated.push({ id: devId, label, addedAt: nowIso, lastSeen: nowIso });
      found.user_metadata = { ...(found.user_metadata || {}), active_devices: updated };
      users[foundIdx] = found;
      localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
      localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(found));
      return found;
    }
  }

  function ensureModal() {
    if (document.getElementById('authModal')) return;
    const wrap = document.createElement('div');
    wrap.id = 'authModal';
    wrap.className = 'modal-backdrop';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.onclick = e => { if (e.target === wrap) closeAuthModal(); };
    wrap.innerHTML = `
      <div class="modal-sheet" style="max-width:480px;">
        <div class="modal-head">
          <div>
            <span class="eyebrow" style="margin-bottom:4px;" id="authEyebrow">ЛИЧНЫЙ КАБИНЕТ</span>
            <h2 class="editorial-h2" id="authTitle">Вход в кабинет</h2>
          </div>
          <button class="btn outline sm" type="button" onclick="closeAuthModal()">Закрыть ✕</button>
        </div>
        <div id="authBody"></div>
      </div>
    `;
    document.body.appendChild(wrap);
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function updateHeaderButton() {
    const btn = document.getElementById('authHeaderBtn');
    const mob = document.getElementById('mobileDrawerAuth');
    if (btn) {
      if (currentUser) {
        const name = (currentUser.user_metadata && currentUser.user_metadata.full_name) || currentUser.email || 'Кабинет';
        btn.textContent = name.split(/\s+/)[0].split('@')[0].slice(0, 14);
        btn.classList.add('logged-in');
        btn.onclick = () => window.openAuthModal('profile');
        btn.title = 'Личный кабинет: ' + (currentUser.email || '');
      } else {
        btn.textContent = 'Кабинет';
        btn.classList.remove('logged-in');
        btn.onclick = () => window.openAuthModal('login');
        btn.title = 'Личный кабинет обучения';
      }
    }
    if (mob) {
      if (currentUser) {
        const name = (currentUser.user_metadata && currentUser.user_metadata.full_name) || currentUser.email || 'Пользователь';
        mob.innerHTML = `
          <div style="font-size:12.5px;color:var(--ink-muted);">Вы вошли как <strong style="color:var(--ink);">${esc(name)}</strong></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a class="btn sm" href="education.html" style="flex:1;justify-content:center;">База знаний</a>
            <button class="btn outline sm" type="button" onclick="window._authLogout()">Выйти</button>
          </div>
        `;
      } else {
        mob.innerHTML = `
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn sm" type="button" style="flex:1;justify-content:center;" onclick="toggleMobileNav();window.openAuthModal('register')">Регистрация</button>
            <button class="btn outline sm" type="button" style="flex:1;justify-content:center;" onclick="toggleMobileNav();window.openAuthModal('login')">Войти</button>
          </div>
        `;
      }
    }
  }

  function renderAuthForm(mode, msg, isErr) {
    ensureModal();
    const isReg = mode === 'register';
    document.getElementById('authEyebrow').textContent = 'ЛИЧНЫЙ КАБИНЕТ';
    document.getElementById('authTitle').textContent = isReg ? 'Регистрация' : 'Вход в кабинет';
    document.getElementById('authBody').innerHTML = `
      <div class="filter-bar" style="margin-bottom:16px;">
        <button class="filter-tab ${!isReg ? 'active' : ''}" type="button" onclick="window._authMode('login')">Вход</button>
        <button class="filter-tab ${isReg ? 'active' : ''}" type="button" onclick="window._authMode('register')">Регистрация</button>
      </div>
      ${isReg ? `
        <div class="field-block" style="margin-bottom:12px;">
          <label class="field-label" for="authName">Имя и фамилия</label>
          <input class="input-editorial" id="authName" type="text" placeholder="Иван Петров">
        </div>` : ''}
      <div class="field-block" style="margin-bottom:12px;">
        <label class="field-label" for="authEmail">Электронная почта</label>
        <input class="input-editorial" id="authEmail" type="email" placeholder="name@example.com">
      </div>
      <div class="field-block" style="margin-bottom:16px;">
        <label class="field-label" for="authPass">Пароль (минимум 6 символов)</label>
        <input class="input-editorial" id="authPass" type="password" placeholder="••••••">
      </div>
      ${msg ? `<p style="font-size:13px;line-height:1.5;margin-bottom:14px;color:${isErr ? '#ff7b72' : 'var(--ok)'};">${esc(msg)}</p>` : ''}
      <button class="btn" type="button" id="authSubmitBtn" style="width:100%;" onclick="window._authSubmit('${mode}')">
        ${isReg ? 'Создать аккаунт' : 'Войти'}
      </button>
      <p style="font-size:11.5px;color:var(--ink-dim);margin-top:10px;text-align:center;">
        В один аккаунт можно войти одновременно с ${MAX_DEVICES} разных устройств.
      </p>
    `;
  }

  function renderProfileView() {
    ensureModal();
    const name = (currentUser.user_metadata && currentUser.user_metadata.full_name) || 'Пользователь';
    let passedCount = 0;
    try {
      const local = JSON.parse(localStorage.getItem('smirnov_course_04kv_passed_v1') || '[]');
      if (Array.isArray(local)) passedCount = local.length;
    } catch (e) {}

    const devices = normalizeDevices(currentUser);
    const myDevId = getDeviceId();

    document.getElementById('authEyebrow').textContent = 'ВЫ АВТОРИЗОВАНЫ';
    document.getElementById('authTitle').textContent = name;
    document.getElementById('authBody').innerHTML = `
      <div style="padding:14px 16px;border-radius:10px;border:1px solid var(--rule);background:rgba(14,18,27,0.72);margin-bottom:14px;">
        <div style="font-size:12.5px;color:var(--ink-muted);margin-bottom:4px;">Почта: <strong style="color:var(--ink);">${esc(currentUser.email)}</strong></div>
        <div style="font-size:12.5px;color:var(--ink-muted);margin-bottom:4px;">База 0,4 кВ: <strong style="color:var(--ok);">пройдено ${passedCount} из 77 тем</strong></div>
        <div style="font-size:12.5px;color:var(--ink-muted);">Активные устройства: <strong style="color:var(--gold-bright);">${devices.length} из ${MAX_DEVICES}</strong></div>
      </div>

      ${devices.length ? `
        <div style="margin-bottom:16px;">
          <span class="field-label" style="display:block;margin-bottom:8px;">Подключённые устройства (${devices.length}/${MAX_DEVICES})</span>
          <div style="display:flex;flex-direction:column;gap:6px;">
            ${devices.map(d => {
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
          <div class="inline-tags">${userEnrollments.map(e => `<span class="inline-tag">${esc(e.course_id)}</span>`).join('')}</div>
        </div>` : ''}
      <div class="btn-row" style="justify-content:space-between;">
        <a class="btn outline sm" href="education.html">Перейти в Базу знаний →</a>
        <button class="btn sm" type="button" onclick="window._authLogout()" style="background:rgba(255,123,114,0.16);border-color:rgba(255,123,114,0.45);color:#ff7b72;">Выйти</button>
      </div>
    `;
  }

  window._authRemoveDevice = async function (targetId) {
    if (!currentUser || !targetId) return;
    const existing = normalizeDevices(currentUser);
    const updated = existing.filter(d => d.id !== targetId);

    if (currentUser.isLocal) {
      currentUser.user_metadata = { ...(currentUser.user_metadata || {}), active_devices: updated };
      try {
        const users = JSON.parse(localStorage.getItem(LOCAL_USERS_KEY) || '[]');
        const idx = users.findIndex(u => u.email === currentUser.email);
        if (idx >= 0) {
          users[idx].user_metadata = currentUser.user_metadata;
          localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
        }
        localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(currentUser));
      } catch (e) {}
    } else if (sb) {
      try {
        const { data } = await withTimeout(
          sb.auth.updateUser({ data: { active_devices: updated } }),
          4000
        );
        if (data && data.user) currentUser = data.user;
        else currentUser = { ...currentUser, user_metadata: { ...(currentUser.user_metadata || {}), active_devices: updated } };
      } catch (e) {}
    }

    renderProfileView();
    if (typeof showToast === 'function') showToast('Устройство отвязано');
  };

  window.isUserAuthenticated = function () {
    return Boolean(currentUser);
  };

  window.getCurrentUser = function () {
    return currentUser;
  };

  window.openAuthModal = async function (initialMode, reasonText) {
    ensureModal();
    const bodyEl = document.getElementById('authBody');
    if (bodyEl) bodyEl.dataset.reason = reasonText ? String(reasonText) : '';
    document.getElementById('authModal').classList.add('open');
    if (currentUser) {
      renderProfileView();
    } else {
      const mode = initialMode === 'register' ? 'register' : 'login';
      renderAuthForm(mode, reasonText || '', false);
    }
  };

  window.closeAuthModal = function () {
    const m = document.getElementById('authModal');
    if (m) m.classList.remove('open');
  };

  window._authMode = function (mode) {
    renderAuthForm(mode);
  };

  window._authSubmit = async function (mode) {
    const email = (document.getElementById('authEmail').value || '').trim();
    const password = document.getElementById('authPass').value || '';
    const nameEl = document.getElementById('authName');
    const fullName = nameEl ? nameEl.value.trim() : '';

    if (!email || password.length < 6) {
      renderAuthForm(mode, 'Укажите корректную почту и пароль от 6 символов.', true);
      return;
    }

    const btn = document.getElementById('authSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Подождите...';

    try {
      let usedLocal = false;
      try {
        const client = await ensureClient();
        if (!client) throw new Error('NETWORK_OR_OFFLINE');

        if (mode === 'register') {
          const devId = getDeviceId();
          const label = getDeviceLabel();
          const nowIso = new Date().toISOString();
          const { data, error } = await withTimeout(client.auth.signUp({
            email,
            password,
            options: {
              data: {
                full_name: fullName,
                active_devices: [{ id: devId, label, addedAt: nowIso, lastSeen: nowIso }]
              }
            }
          }), 6000, 'NETWORK_OR_OFFLINE');
          if (error) throw error;
          if (data.session) {
            currentUser = await registerCurrentDeviceOnCloud(client, data.user, true);
            await syncAfterLogin();
            renderProfileView();
          } else {
            renderAuthForm('login', 'Аккаунт создан! Проверьте почту для подтверждения (или войдите, если подтверждение отключено).', false);
            updateHeaderButton();
            return;
          }
        } else {
          const { data, error } = await withTimeout(
            client.auth.signInWithPassword({ email, password }),
            6000,
            'NETWORK_OR_OFFLINE'
          );
          if (error) throw error;
          currentUser = await registerCurrentDeviceOnCloud(client, data.user, false);
          await syncAfterLogin();
          renderProfileView();
        }
      } catch (netErr) {
        const msg = String((netErr && netErr.message) || '');
        const isNetworkErr = msg === 'NETWORK_OR_OFFLINE' ||
          /таймаут|ожидания|загрузить|инициализировать|failed to fetch|network|load/i.test(msg);
        if (!isNetworkErr) throw netErr;
        currentUser = localAuthFallback(mode, email, password, fullName);
        usedLocal = true;
        renderProfileView();
      }

      updateHeaderButton();
      if (typeof window.onAuthStateChanged === 'function') {
        window.onAuthStateChanged(currentUser);
      }
      if (usedLocal && typeof showToast === 'function') {
        showToast('Вход выполнен (локальный режим)');
      }
    } catch (e) {
      let errMsg = (e && e.message) ? e.message : 'Ошибка авторизации';
      if (/^DEVICE_LIMIT_REACHED/i.test(errMsg)) {
        errMsg = `Достигнут лимит: в этот аккаунт уже выполнен вход с ${MAX_DEVICES} разных устройств. Выйдите на одном из них или отвяжите лишнее устройство в личном кабинете.`;
      } else if (/invalid login credentials/i.test(errMsg)) {
        errMsg = 'Неверная почта или пароль.';
      } else if (/email not confirmed/i.test(errMsg)) {
        errMsg = 'Почта не подтверждена. Перейдите по ссылке из письма.';
      } else if (/user already registered/i.test(errMsg)) {
        errMsg = 'Пользователь с такой почтой уже зарегистрирован. Перейдите на вкладку «Вход».';
      }
      renderAuthForm(mode, errMsg, true);
    }
  };

  window._authLogout = async function () {
    const devId = getDeviceId();
    if (currentUser && currentUser.isLocal) {
      try {
        const users = JSON.parse(localStorage.getItem(LOCAL_USERS_KEY) || '[]');
        const idx = users.findIndex(u => u.email === currentUser.email);
        if (idx >= 0) {
          const updated = normalizeDevices(users[idx]).filter(d => d.id !== devId);
          users[idx].user_metadata = { ...(users[idx].user_metadata || {}), active_devices: updated };
          localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
        }
      } catch (e) {}
    }
    try { localStorage.removeItem(LOCAL_SESSION_KEY); } catch (e) {}

    try {
      const client = await ensureClient();
      if (client && currentUser && !currentUser.isLocal) {
        const updated = normalizeDevices(currentUser).filter(d => d.id !== devId);
        try {
          await withTimeout(client.auth.updateUser({ data: { active_devices: updated } }), 3000);
        } catch (e) {}
        await withTimeout(client.auth.signOut(), 3000);
      }
    } catch (e) {}

    currentUser = null;
    userEnrollments = [];
    updateHeaderButton();
    closeAuthModal();
    if (typeof showToast === 'function') showToast('Вы вышли из аккаунта');
    if (typeof window.onAuthStateChanged === 'function') {
      window.onAuthStateChanged(null);
    }
  };

  async function syncAfterLogin() {
    if (!sb || !currentUser || currentUser.isLocal) return;
    try {
      await withTimeout((async () => {
        const { data: rows } = await sb
          .from('course_progress')
          .select('lesson_num')
          .eq('user_id', currentUser.id)
          .eq('course_id', 'course-04kv');

        const local = JSON.parse(localStorage.getItem('smirnov_course_04kv_passed_v1') || '[]');
        const merged = new Set(Array.isArray(local) ? local : []);
        if (Array.isArray(rows)) rows.forEach(r => merged.add(r.lesson_num));
        localStorage.setItem('smirnov_course_04kv_passed_v1', JSON.stringify([...merged]));

        const { data: enr } = await sb
          .from('enrollments')
          .select('course_id, status')
          .eq('user_id', currentUser.id)
          .eq('status', 'active');
        userEnrollments = Array.isArray(enr) ? enr : [];
      })(), 4000, 'sync timeout');

      if (typeof renderCourse04List === 'function') renderCourse04List();
      if (typeof renderCourseProgram === 'function') renderCourseProgram();
      if (typeof renderCourses === 'function') renderCourses();
    } catch (e) {}
  }

  window.syncLessonProgressToCloud = async function (lessonNum, courseId) {
    if (!sb || !currentUser) return;
    try {
      await sb.from('course_progress').upsert({
        user_id: currentUser.id,
        course_id: courseId || 'course-04kv',
        lesson_num: lessonNum
      }, { onConflict: 'user_id,course_id,lesson_num' });
    } catch (e) {}
  };

  window.addEventListener('keydown', e => {
    if (e.key === 'Escape') window.closeAuthModal();
  });

  // Автоматическая проверка сессии при открытии любой страницы
  (async function bootAuth() {
    try {
      const localSess = JSON.parse(localStorage.getItem(LOCAL_SESSION_KEY) || 'null');
      if (localSess && localSess.email) {
        currentUser = localSess;
        updateHeaderButton();
        if (typeof window.onAuthStateChanged === 'function') {
          window.onAuthStateChanged(currentUser);
        }
      }
    } catch (e) {}

    try {
      const client = await ensureClient();
      if (!client) return;
      const { data } = await withTimeout(client.auth.getSession(), 5000, 'session timeout');
      if (data && data.session && data.session.user) {
        const user = data.session.user;
        const devId = getDeviceId();
        const devices = normalizeDevices(user);
        if (devices.length > 0 && !devices.some(d => d.id === devId)) {
          if (devices.length >= MAX_DEVICES) {
            try { await client.auth.signOut(); } catch (e) {}
            currentUser = null;
            updateHeaderButton();
            return;
          }
          currentUser = await registerCurrentDeviceOnCloud(client, user, false);
        } else if (devices.length === 0) {
          currentUser = await registerCurrentDeviceOnCloud(client, user, false);
        } else {
          currentUser = user;
        }
        updateHeaderButton();
        await syncAfterLogin();
        if (typeof window.onAuthStateChanged === 'function') {
          window.onAuthStateChanged(currentUser);
        }
      } else if (!currentUser) {
        updateHeaderButton();
      }
    } catch (e) {
      updateHeaderButton();
    }
  })();
})();
