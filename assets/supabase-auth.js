// Регистрация, вход, личный кабинет и облачная синхронизация прогресса через Supabase
(function () {
  let sb = null;
  let _sdkPromise = null;
  let currentUser = null;
  let userEnrollments = [];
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
          6000
        ).catch(() => loadScriptWithTimeout(
          'https://unpkg.com/@supabase/supabase-js@2/dist/umd/supabase.min.js',
          6000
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
        user_metadata: { full_name: fullName || normEmail.split('@')[0] },
        isLocal: true
      };
      users.push(u);
      localStorage.setItem(LOCAL_USERS_KEY, JSON.stringify(users));
      localStorage.setItem(LOCAL_SESSION_KEY, JSON.stringify(u));
      return u;
    } else {
      const found = users.find(u => u.email === normEmail && u.passwordHash === hashPass(password));
      if (!found) {
        throw new Error('Неверная почта или пароль.');
      }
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
            <span class="eyebrow" style="margin-bottom:4px;" id="authEyebrow">ЛИЧНЫЙ КАБИНЕТ УЧЕНИКА</span>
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
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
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
        btn.textContent = 'Регистрация';
        btn.classList.remove('logged-in');
        btn.onclick = () => window.openAuthModal('register');
        btn.title = 'Войти или зарегистрироваться';
      }
    }
    if (mob) {
      if (currentUser) {
        const name = (currentUser.user_metadata && currentUser.user_metadata.full_name) || currentUser.email || 'Ученик';
        mob.innerHTML = `
          <div style="font-size:12.5px;color:var(--ink-muted);">Вы вошли как <strong style="color:var(--ink);">${esc(name)}</strong></div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <a class="btn sm" href="education.html" style="flex:1;justify-content:center;">Мои курсы</a>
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
    document.getElementById('authEyebrow').textContent = 'ЛИЧНЫЙ КАБИНЕТ УЧЕНИКА';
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
      ${msg ? `<p style="font-size:13px;margin-bottom:14px;color:${isErr ? '#ff7b72' : 'var(--ok)'};">${esc(msg)}</p>` : ''}
      <button class="btn" type="button" id="authSubmitBtn" style="width:100%;" onclick="window._authSubmit('${mode}')">
        ${isReg ? 'Создать аккаунт' : 'Войти'}
      </button>
    `;
  }

  function renderProfileView() {
    ensureModal();
    const name = (currentUser.user_metadata && currentUser.user_metadata.full_name) || 'Ученик';
    let passedCount = 0;
    try {
      const local = JSON.parse(localStorage.getItem('smirnov_course_04kv_passed_v1') || '[]');
      if (Array.isArray(local)) passedCount = local.length;
    } catch (e) {}

    document.getElementById('authEyebrow').textContent = 'ВЫ АВТОРИЗОВАНЫ';
    document.getElementById('authTitle').textContent = name;
    document.getElementById('authBody').innerHTML = `
      <div style="padding:14px 16px;border-radius:10px;border:1px solid var(--rule);background:rgba(14,18,27,0.72);margin-bottom:16px;">
        <div style="font-size:12.5px;color:var(--ink-muted);margin-bottom:4px;">Почта: <strong style="color:var(--ink);">${esc(currentUser.email)}</strong></div>
        <div style="font-size:12.5px;color:var(--ink-muted);">Курс 0,4 кВ: <strong style="color:var(--ok);">пройдено ${passedCount} из 77 тем</strong> (синхронизируется в облаке)</div>
      </div>
      ${userEnrollments.length ? `
        <div style="margin-bottom:16px;">
          <span class="field-label">Доступные программы</span>
          <div class="inline-tags">${userEnrollments.map(e => `<span class="inline-tag">${esc(e.course_id)}</span>`).join('')}</div>
        </div>` : ''}
      <div class="btn-row" style="justify-content:space-between;">
        <a class="btn outline sm" href="education.html">Перейти к обучению →</a>
        <button class="btn sm" type="button" onclick="window._authLogout()" style="background:rgba(255,123,114,0.16);border-color:rgba(255,123,114,0.45);color:#ff7b72;">Выйти</button>
      </div>
    `;
  }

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
          const { data, error } = await withTimeout(client.auth.signUp({
            email,
            password,
            options: { data: { full_name: fullName } }
          }), 10000, 'NETWORK_OR_OFFLINE');
          if (error) throw error;
          if (data.session) {
            currentUser = data.user;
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
            10000,
            'NETWORK_OR_OFFLINE'
          );
          if (error) throw error;
          currentUser = data.user;
          await syncAfterLogin();
          renderProfileView();
        }
      } catch (netErr) {
        const msg = String((netErr && netErr.message) || '');
        const isNetworkErr = msg === 'NETWORK_OR_OFFLINE' ||
          /таймаут|ожидания|загрузить|инициализировать|failed to fetch|network|load/i.test(msg);
        if (!isNetworkErr) throw netErr;
        // Если облачный сервер недоступен / заблокирован — входим локально через localStorage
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
      if (/invalid login credentials/i.test(errMsg)) {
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
    try { localStorage.removeItem(LOCAL_SESSION_KEY); } catch (e) {}
    try {
      const client = await ensureClient();
      if (client) await withTimeout(client.auth.signOut(), 4000);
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
        currentUser = data.session.user;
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
