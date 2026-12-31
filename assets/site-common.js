// Общая навигация, футер, доступность (WCAG AA), просмотрщик стендов, быстрая заявка и визуальные микроэффекты
let activeStandId = null;
let _visualListenersBound = false;
let _revealObserver = null;
let _countObserver = null;
let _queuedAuthModalArgs = null;
let _lastModalTrigger = null;
let _lastViewerTrigger = null;

const AUTH_SCRIPT_VERSION = '20261231v2';

function escapeAttrHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getReadyStandsCount() {
  let total = 0;
  if (typeof BLOCK1_STANDS !== 'undefined' && Array.isArray(BLOCK1_STANDS)) {
    total += BLOCK1_STANDS.filter(s => s && s.status === 'ready').length;
  }
  if (typeof BLOCK2_STANDS !== 'undefined' && Array.isArray(BLOCK2_STANDS)) {
    total += BLOCK2_STANDS.filter(s => s && s.status === 'ready').length;
  }
  return total > 0 ? total : 15;
}

/**
 * Читает несекретный локальный кэш сессии для мгновенной спокойной отрисовки
 * слота «Кабинет» в шапке без скачка текста при фоновой инициализации Supabase.
 */
function getInitialAuthHint() {
  const formatShort = raw => String(raw || '').trim().split(/\s+/)[0].split('@')[0].slice(0, 14);
  try {
    const uiHintRaw = localStorage.getItem('smirnov_auth_ui_cache_v1') || localStorage.getItem('smirnov_auth_hint_v1');
    if (uiHintRaw) {
      try {
        const uiObj = JSON.parse(uiHintRaw);
        if (uiObj && typeof uiObj === 'object') {
          if (uiObj.loggedOut === true || uiObj.authenticated === false) {
            return { loggedIn: false, label: 'Кабинет', fullName: '' };
          }
          const lbl = formatShort(uiObj.label || uiObj.name || uiObj.fullName || uiObj.email);
          if (lbl) {
            return { loggedIn: true, label: lbl, fullName: String(uiObj.fullName || uiObj.name || uiObj.email || lbl) };
          }
        }
      } catch (_) {
        const plain = formatShort(uiHintRaw);
        if (plain && plain !== 'guest' && plain !== 'null') {
          return { loggedIn: true, label: plain, fullName: plain };
        }
      }
    }

    const localSess = JSON.parse(localStorage.getItem('smirnov_local_session_v1') || 'null');
    if (localSess && localSess.email) {
      const full = (localSess.user_metadata && localSess.user_metadata.full_name) || localSess.email;
      const lbl = formatShort(full) || 'Кабинет';
      return { loggedIn: true, label: lbl, fullName: String(full) };
    }

    const sbToken = JSON.parse(localStorage.getItem('sb-jpokxqmxkqhkiikwrjgv-auth-token') || 'null');
    const sbUser = sbToken && (sbToken.user || (sbToken.currentSession && sbToken.currentSession.user));
    if (sbUser && sbUser.email) {
      const full = (sbUser.user_metadata && sbUser.user_metadata.full_name) || sbUser.email;
      const lbl = formatShort(full) || 'Кабинет';
      return { loggedIn: true, label: lbl, fullName: String(full) };
    }
  } catch (_) {}

  return { loggedIn: false, label: 'Кабинет', fullName: '' };
}

function requestAuthModal(mode, reason) {
  const targetMode = mode || (getInitialAuthHint().loggedIn ? 'profile' : 'login');
  if (typeof window.openAuthModal === 'function' && !window.openAuthModal._isStub) {
    _lastModalTrigger = document.activeElement;
    window.openAuthModal(targetMode, reason);
    return;
  }
  _lastModalTrigger = document.activeElement;
  _queuedAuthModalArgs = [targetMode, reason];
  const btn = document.getElementById('authHeaderBtn');
  if (btn) btn.setAttribute('aria-busy', 'true');
  loadAuthScripts();
}

if (typeof window !== 'undefined' && typeof window.openAuthModal !== 'function') {
  const stubOpenAuthModal = function (mode, reason) {
    requestAuthModal(mode, reason);
  };
  stubOpenAuthModal._isStub = true;
  window.openAuthModal = stubOpenAuthModal;
}

function ensureSkipLinkAndMainLandmark() {
  const mainEl = document.querySelector('main');
  let targetId = 'mainContent';
  if (mainEl) {
    if (!mainEl.id) {
      mainEl.id = 'mainContent';
    } else {
      targetId = mainEl.id;
    }
  }

  let skipEl = document.querySelector('.skip-link');
  if (!skipEl && document.body) {
    skipEl = document.createElement('a');
    skipEl.className = 'skip-link';
    skipEl.href = '#' + targetId;
    skipEl.textContent = 'Перейти к основному содержимому';
    document.body.insertBefore(skipEl, document.body.firstChild);
  } else if (skipEl && mainEl) {
    const href = skipEl.getAttribute('href') || '';
    if (href.startsWith('#') && href.length > 1) {
      const refId = href.slice(1);
      if (!document.getElementById(refId) && mainEl.id === 'mainContent') {
        mainEl.id = refId;
      }
    }
  }

  if (skipEl && !skipEl.dataset.skipBound) {
    skipEl.dataset.skipBound = '1';
    skipEl.addEventListener('click', e => {
      const href = skipEl.getAttribute('href') || '#mainContent';
      const dest = document.querySelector(href) || document.querySelector('main');
      if (!dest) return;
      e.preventDefault();
      if (!dest.hasAttribute('tabindex')) {
        dest.setAttribute('tabindex', '-1');
      }
      dest.focus({ preventScroll: false });
    });
  }
}

function initChrome(activeKey) {
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', '#080A0F');
  }

  ensureSkipLinkAndMainLandmark();

  const navItems = [
    { key: 'home', label: 'Главная', href: 'index.html' },
    { key: 'practice', label: 'Портфолио', href: 'practice.html' },
    { key: 'education', label: 'База знаний', href: 'education.html' },
    { key: 'research', label: 'Наука', href: 'research.html' },
    { key: 'blog', label: 'Блог', href: 'blog.html' },
    { key: 'contact', label: 'Контакты', href: 'contact.html' }
  ];

  const brandLogo = (typeof CONTACT_CONFIG !== 'undefined' && CONTACT_CONFIG && CONTACT_CONFIG.logo)
    ? String(CONTACT_CONFIG.logo).trim()
    : '';
  const safeLogo = brandLogo && !/^(javascript|data:text)/i.test(brandLogo) ? brandLogo : '';
  const brandMarkHtml = safeLogo
    ? `<span class="brand-monogram brand-monogram-img" aria-hidden="true"><img src="${safeLogo.replace(/"/g, '&quot;')}" alt="" width="32" height="32" decoding="async"></span>`
    : `<span class="brand-monogram" aria-hidden="true">ИС</span>`;

  const linksHtml = navItems.map(item => {
    const isActive = item.key === activeKey;
    return `<a class="nav-item${isActive ? ' active' : ''}" href="${item.href}"${isActive ? ' aria-current="page"' : ''}>${item.label}</a>`;
  }).join('');

  const ct = (typeof SITE_TEXTS !== 'undefined' && SITE_TEXTS && SITE_TEXTS.common) ? SITE_TEXTS.common : {};
  const esc = escapeAttrHtml;
  const brandName = esc(ct.brandName || 'Иван Смирнов');
  const footerSub = esc(ct.footerSub || 'ЭОМ · АСУЗ · СС · АХП · BIM MEP');
  const footerDesc = esc(ct.footerDesc || 'Расчётно обоснованное проектирование систем электроснабжения 0,4 кВ, щитов НКУ, автоматизации зданий, слаботочных сетей и архитектурной подсветки в Autodesk Revit MEP, AutoCAD и nanoCAD.');
  const footerNotice = esc(ct.footerNotice || 'Рабочая документация стадии «Р» и 3D BIM-моделирование ЭОМ, НКУ, АСУЗ, СС и АХП в Autodesk Revit MEP, AutoCAD и nanoCAD.');
  const footerCopy = esc(ct.footerCopy || '© ИВАН СМИРНОВ — ПРОЕКТНАЯ ПРАКТИКА И БАЗА ЗНАНИЙ 0,4 КВ');

  const authHint = getInitialAuthHint();
  const authBtnClass = authHint.loggedIn ? 'header-auth-btn logged-in' : 'header-auth-btn';
  const authBtnTitle = authHint.loggedIn
    ? ('Личный кабинет: ' + authHint.fullName)
    : 'Личный кабинет обучения';
  const authClickMode = authHint.loggedIn ? 'profile' : 'login';

  const mobileAuthInitialHtml = authHint.loggedIn
    ? `
      <div style="font-size:12.5px;color:var(--ink-muted);">Вы вошли как <strong style="color:var(--ink);">${esc(authHint.fullName)}</strong></div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <a class="btn sm" href="education.html" style="flex:1;justify-content:center;">База знаний</a>
        <button class="btn outline sm" type="button" onclick="if(window._authLogout)window._authLogout();else requestAuthModal('profile');">Кабинет</button>
      </div>
    `
    : `
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn outline sm" type="button" style="flex:1;justify-content:center;" onclick="toggleMobileNav();requestAuthModal('login')">Войти в кабинет</button>
        <button class="btn outline sm" type="button" style="flex:1;justify-content:center;" onclick="toggleMobileNav();requestAuthModal('register')">Регистрация</button>
      </div>
    `;

  const headerHost = document.getElementById('siteHeader');
  if (headerHost) {
    headerHost.className = 'site-header';
    headerHost.innerHTML = `
      <div class="container header-inner">
        <a class="brand-lockup" href="index.html" aria-label="${brandName} — на главную">
          ${brandMarkHtml}
        </a>
        <nav class="nav-menu" aria-label="Основная навигация">${linksHtml}</nav>
        <div class="header-right">
          <button class="header-order-btn" type="button" onclick="openQuickLeadModal({ source: 'Шапка сайта' })">Заказать проект</button>
          <div class="header-auth-slot">
            <button class="${authBtnClass}" id="authHeaderBtn" type="button" title="${esc(authBtnTitle)}" onclick="requestAuthModal('${authClickMode}')">${esc(authHint.label)}</button>
          </div>
          <button class="burger-btn" id="burgerBtn" type="button" aria-expanded="false" aria-controls="mobileDrawer" aria-label="Открыть меню разделов" onclick="toggleMobileNav()">Разделы</button>
        </div>
      </div>
      <div class="mobile-drawer" id="mobileDrawer" aria-label="Мобильное меню">
        <button class="btn sm" type="button" style="width:100%;justify-content:center;" onclick="toggleMobileNav();openQuickLeadModal({ source: 'Мобильное меню' })">Заказать проект →</button>
        ${linksHtml}
        <div class="mobile-drawer-auth" id="mobileDrawerAuth">${mobileAuthInitialHtml}</div>
      </div>
    `;
  }

  const cfgContacts = (typeof CONTACT_CONFIG !== 'undefined' && CONTACT_CONFIG) ? CONTACT_CONFIG : {};
  const footerPhone = String(cfgContacts.phone || '+7 (918) 446-83-88').trim();
  const footerPhoneHref = footerPhone ? ('tel:' + footerPhone.replace(/[^\d+]/g, '')) : '';
  const footerTg = String(cfgContacts.telegramUsername || 'Smirnov_officiaI').trim().replace(/^@/, '');
  const footerEmail = String(cfgContacts.email || 'kabinet.smirnov@gmail.com').trim();
  const platformsArr = Array.isArray(cfgContacts.platforms) ? cfgContacts.platforms : [];
  const ytPlat = platformsArr.find(p => p && p.id === 'youtube');
  const rtPlat = platformsArr.find(p => p && p.id === 'rutube');
  const footerYt = String((ytPlat && ytPlat.url) || 'https://www.youtube.com/@smirnovbim').trim();
  const footerRt = String((rtPlat && rtPlat.url) || 'https://rutube.ru/channel/14786868/').trim();

  const footerHost = document.getElementById('siteFooter');
  if (footerHost) {
    footerHost.className = 'site-footer';
    footerHost.innerHTML = `
      <div class="container">
        <div class="footer-grid">
          <div>
            <a class="brand-lockup" href="index.html">
              ${brandMarkHtml}
              <span class="brand-wordmark">
                ${brandName}
                <small>${footerSub}</small>
              </span>
            </a>
            <p class="footer-brand-desc">
              ${footerDesc}
            </p>
            <div class="footer-direct-contacts">
              ${footerPhone ? `<a href="${esc(footerPhoneHref)}">${esc(footerPhone)}</a>` : ''}
              ${footerTg ? `<a href="https://t.me/${encodeURIComponent(footerTg)}" target="_blank" rel="noopener noreferrer">@${esc(footerTg)}</a>` : ''}
              ${footerEmail ? `<a href="mailto:${esc(footerEmail)}">${esc(footerEmail)}</a>` : ''}
              ${footerYt ? `<a href="${esc(footerYt)}" target="_blank" rel="noopener noreferrer">YouTube @smirnovbim ↗</a>` : ''}
              ${footerRt ? `<a href="${esc(footerRt)}" target="_blank" rel="noopener noreferrer">RuTube-канал ↗</a>` : ''}
            </div>
            <div class="inline-tags" style="margin-top:14px;">
              <span class="inline-tag">230 / 400 В · 50 Гц</span>
              <span class="inline-tag">Revit BIM LOD 350</span>
              <span class="inline-tag">ГОСТ Р 21.101</span>
            </div>
          </div>

          <div>
            <span class="footer-col-title">Разделы портала</span>
            <ul class="footer-links">
              <li><a href="index.html">Главная · Услуги и проекты</a></li>
              <li><a href="practice.html">Портфолио и проектная практика</a></li>
              <li><a href="education.html">База знаний и курс 0,4 кВ</a></li>
              <li><a href="research.html">Исследования и методика</a></li>
              <li><a href="blog.html">Блог: рабочие разборы</a></li>
              <li><a href="contact.html">Конструктор ТЗ и контакты</a></li>
            </ul>
          </div>

          <div>
            <span class="footer-col-title">Инженерная база</span>
            <ul class="footer-links">
              <li><a href="practice.html#services">Проектирование ЭОМ, НКУ и АСУЗ</a></li>
              <li><a href="practice.html#portfolio">Паспорта BIM и CAD объектов</a></li>
              <li><a href="education.html">Курс 0,4 кВ: физика и расчёт сетей</a></li>
              <li><a href="research.html">Исследовательские направления и статьи</a></li>
              <li><a href="contact.html">Конструктор ТЗ на проект</a></li>
            </ul>
          </div>

          <div>
            <span class="footer-col-title">Проектирование</span>
            <div class="footer-notice-box">
              ${footerNotice}
            </div>
            <a class="text-link" href="contact.html">Сформировать ТЗ на проект →</a>
          </div>
        </div>

        <div class="footer-inner">
          <span>${footerCopy}</span>
          <span>ЭОМ · НКУ · АСУЗ · СС · АХП · Autodesk Revit MEP</span>
        </div>
      </div>
    `;
  }

  if (!document.getElementById('viewer')) {
    const viewer = document.createElement('div');
    viewer.id = 'viewer';
    viewer.setAttribute('role', 'dialog');
    viewer.setAttribute('aria-modal', 'true');
    viewer.setAttribute('aria-labelledby', 'viewerTitle');
    viewer.innerHTML = `
      <div class="viewer-bar">
        <div class="viewer-left">
          <button class="viewer-btn" id="viewerCloseBtn" type="button" onclick="closeViewer()">← Закрыть стенд</button>
          <span class="viewer-btn viewer-badge-pill hide-sm" id="viewerBadge">Стенд</span>
          <div class="viewer-title" id="viewerTitle">Загрузка...</div>
        </div>
        <div style="display:flex;gap:8px;flex-shrink:0;">
          <button class="viewer-btn" type="button" onclick="copyActiveStandLink()">Скопировать ссылку</button>
          <a class="viewer-btn hide-sm" id="viewerExternal" href="#" target="_blank" rel="noopener noreferrer">В новой вкладке ↗</a>
        </div>
      </div>
      <iframe id="standFrame" src="about:blank" title="Интерактивный учебный стенд"></iframe>
    `;
    document.body.appendChild(viewer);
  }

  if (!document.getElementById('toast')) {
    const toast = document.createElement('div');
    toast.id = 'toast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.setAttribute('aria-atomic', 'true');
    document.body.appendChild(toast);
  }

  applySiteTexts();
  initVisualEffects();
  loadAuthScripts();
  guardExistingSplashFailsafe();
}

let _authConfigPromise = null;

function ensureAuthConfigLoaded() {
  if (typeof window !== 'undefined' && window.SMIRNOV_AUTH_CONFIG && window.SMIRNOV_AUTH_CONFIG.url && window.SMIRNOV_AUTH_CONFIG.key) {
    return Promise.resolve(window.SMIRNOV_AUTH_CONFIG);
  }
  if (_authConfigPromise) return _authConfigPromise;

  _authConfigPromise = new Promise(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve((typeof window !== 'undefined' && window.SMIRNOV_AUTH_CONFIG) || null);
    };
    const timer = setTimeout(finish, 4000);
    const existing = document.querySelector('script[src*="auth-config.js"]');
    if (existing) {
      existing.addEventListener('load', finish, { once: true });
      existing.addEventListener('error', finish, { once: true });
      return;
    }
    const s1 = document.createElement('script');
    s1.src = 'assets/auth-config.js?v=' + AUTH_SCRIPT_VERSION;
    s1.defer = true;
    s1.onload = finish;
    s1.onerror = finish;
    document.head.appendChild(s1);
  });

  return _authConfigPromise;
}

function loadAuthScripts() {
  if (window._authScriptsLoaded) return;
  window._authScriptsLoaded = true;

  const mountSupabaseAuth = () => {
    if (document.querySelector('script[src*="supabase-auth.js"]')) return;
    const s2 = document.createElement('script');
    s2.src = 'assets/supabase-auth.js?v=' + AUTH_SCRIPT_VERSION;
    s2.defer = true;
    s2.onload = () => {
      const btn = document.getElementById('authHeaderBtn');
      if (btn) btn.removeAttribute('aria-busy');
      if (_queuedAuthModalArgs && typeof window.openAuthModal === 'function' && !window.openAuthModal._isStub) {
        const args = _queuedAuthModalArgs;
        _queuedAuthModalArgs = null;
        window.openAuthModal(args[0], args[1]);
      }
    };
    s2.onerror = () => {
      const btn = document.getElementById('authHeaderBtn');
      if (btn) btn.removeAttribute('aria-busy');
      if (_queuedAuthModalArgs) {
        _queuedAuthModalArgs = null;
        showToast('Модуль личного кабинета временно недоступен.', 'err');
      }
    };
    document.head.appendChild(s2);
  };

  ensureAuthConfigLoaded().then(mountSupabaseAuth);
}

function applySiteTexts() {
  if (typeof SITE_TEXTS === 'undefined' || !SITE_TEXTS) return;
  document.querySelectorAll('[data-edit]').forEach(el => {
    const parts = (el.getAttribute('data-edit') || '').split('.');
    if (parts.length !== 2) return;
    const sec = SITE_TEXTS[parts[0]];
    if (!sec || typeof sec[parts[1]] !== 'string') return;
    const nextVal = sec[parts[1]].trim();
    if (!nextVal) return;
    const nextNorm = nextVal.replace(/\s+/g, ' ').trim();
    const currentNorm = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (nextNorm && nextNorm !== currentNorm) {
      el.textContent = nextVal;
    }
  });
}

function closeMobileNav() {
  const dr = document.getElementById('mobileDrawer');
  if (!dr || !dr.classList.contains('open')) return;
  dr.classList.remove('open');
  const btn = document.getElementById('burgerBtn');
  if (btn) {
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', 'Открыть меню разделов');
  }
}

function toggleMobileNav() {
  const dr = document.getElementById('mobileDrawer');
  if (!dr) return;
  const isOpen = dr.classList.toggle('open');
  const btn = document.getElementById('burgerBtn');
  if (btn) {
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    btn.setAttribute('aria-label', isOpen ? 'Закрыть меню разделов' : 'Открыть меню разделов');
  }
}

function toggleAccordion(triggerEl) {
  if (!triggerEl) return;
  const target = typeof triggerEl === 'string'
    ? document.getElementById(triggerEl)
    : (triggerEl.currentTarget || triggerEl.target || triggerEl);
  if (!target || typeof target.closest !== 'function') return;

  const item = target.classList.contains('accordion-item')
    ? target
    : target.closest('.accordion-item');
  if (!item) return;

  const isOpen = item.classList.toggle('open');
  const btn = item.querySelector('.accordion-trigger');
  if (btn) {
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
  }
}

function animateCounterElement(el) {
  if (!el || el.dataset.countAnimated === '1') return;
  el.dataset.countAnimated = '1';

  const rawAttr = String(el.getAttribute('data-count') || '').trim();
  if (!rawAttr) return;

  const match = rawAttr.match(/^([^\d\-+]*)([\-+]?\d+(?:[.,]\d+)?)(.*)$/);
  if (!match) return;

  const numStr = match[2].replace(',', '.');
  const targetVal = parseFloat(numStr);
  if (!Number.isFinite(targetVal)) return;

  const decimals = numStr.includes('.') ? (numStr.split('.')[1] || '').length : 0;
  const useComma = match[2].includes(',');

  const explicitPrefix = el.getAttribute('data-prefix');
  const explicitSuffix = el.getAttribute('data-suffix');
  const prefix = explicitPrefix !== null ? explicitPrefix : (match[1] || '');

  let suffix = explicitSuffix !== null ? explicitSuffix : (match[3] || '');
  if (!suffix && explicitSuffix === null) {
    const initialText = (el.dataset.countInitialText || '').trim();
    const initMatch = initialText.match(/^[^\d\-+]*[\-+]?\d+(?:[.,]\d+)?(.*)$/);
    if (initMatch && initMatch[1]) {
      suffix = initMatch[1];
    }
  }

  const formatVal = val => {
    const fixed = decimals > 0 ? val.toFixed(decimals) : String(Math.round(val));
    return prefix + (useComma ? fixed.replace('.', ',') : fixed) + suffix;
  };

  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion || targetVal === 0) {
    el.textContent = formatVal(targetVal);
    return;
  }

  const duration = 760;
  const startTime = performance.now();

  function tick(now) {
    const elapsed = now - startTime;
    const progress = Math.min(1, elapsed / duration);
    const eased = progress === 1 ? 1 : 1 - Math.pow(2, -10 * progress);
    el.textContent = formatVal(targetVal * eased);
    if (progress < 1) {
      requestAnimationFrame(tick);
    } else {
      el.textContent = formatVal(targetVal);
    }
  }

  requestAnimationFrame(tick);
}

function forceRevealAllPending() {
  document.querySelectorAll('.reveal-pending').forEach(el => {
    el.classList.remove('reveal-pending');
    el.classList.add('is-visible');
    if (_revealObserver) _revealObserver.unobserve(el);
  });
}

function initVisualEffects() {
  if (!_visualListenersBound) {
    _visualListenersBound = true;

    const hasFinePointer = !window.matchMedia || window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (hasFinePointer && !reducedMotion) {
      let rafId = 0;
      let lastEvent = null;

      document.addEventListener('mousemove', e => {
        lastEvent = e;
        if (rafId) return;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          if (!lastEvent || !lastEvent.target || typeof lastEvent.target.closest !== 'function') return;
          const card = lastEvent.target.closest('[data-spotlight], .ledger-cell, .glass-card, .kpi-card, .pillar-cell');
          if (!card) return;
          const rect = card.getBoundingClientRect();
          card.style.setProperty('--mx', Math.round(lastEvent.clientX - rect.left) + 'px');
          card.style.setProperty('--my', Math.round(lastEvent.clientY - rect.top) + 'px');
        });
      }, { passive: true });
    }

    // Гарантированный фолбэк: при любой ошибке скрипта контент никогда не остаётся скрытым
    window.addEventListener('error', forceRevealAllPending);
    window.addEventListener('unhandledrejection', forceRevealAllPending);
  }

  refreshVisualEffects();
}

function refreshVisualEffects() {
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const viewH = window.innerHeight || document.documentElement.clientHeight || 900;

  // 1. Scroll-reveal с мгновенной видимостью первого экрана и гарантированным фолбэком
  const revealNodes = document.querySelectorAll('[data-reveal]:not([data-reveal-bound])');
  if (revealNodes.length > 0) {
    if (!reducedMotion && typeof IntersectionObserver !== 'undefined') {
      document.documentElement.classList.add('js-reveal');
      if (!_revealObserver) {
        _revealObserver = new IntersectionObserver(entries => {
          entries.forEach(entry => {
            if (entry.isIntersecting) {
              entry.target.classList.remove('reveal-pending');
              entry.target.classList.add('is-visible');
              _revealObserver.unobserve(entry.target);
            }
          });
        }, { threshold: 0.05, rootMargin: '0px 0px -20px 0px' });
      }
    }

    const pendingBatch = [];
    revealNodes.forEach(el => {
      el.dataset.revealBound = '1';
      if (reducedMotion || typeof IntersectionObserver === 'undefined') {
        el.classList.remove('reveal-pending');
        el.classList.add('is-visible');
        return;
      }
      const rect = el.getBoundingClientRect();
      if (rect.top <= viewH * 0.98) {
        el.classList.remove('reveal-pending');
        el.classList.add('is-visible');
      } else {
        el.classList.add('reveal-pending');
        _revealObserver.observe(el);
        pendingBatch.push(el);
      }
    });

    if (pendingBatch.length > 0) {
      setTimeout(() => {
        pendingBatch.forEach(el => {
          if (el.classList.contains('reveal-pending')) {
            el.classList.remove('reveal-pending');
            el.classList.add('is-visible');
            if (_revealObserver) _revealObserver.unobserve(el);
          }
        });
      }, 800);
    }
  }

  // 2. Плавный счётчик чисел [data-count]
  const countNodes = document.querySelectorAll('[data-count]:not([data-count-bound])');
  if (countNodes.length > 0) {
    if (!reducedMotion && typeof IntersectionObserver !== 'undefined' && !_countObserver) {
      _countObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            animateCounterElement(entry.target);
            _countObserver.unobserve(entry.target);
          }
        });
      }, { threshold: 0.15 });
    }

    const deferredCounters = [];
    countNodes.forEach(el => {
      el.dataset.countBound = '1';
      el.dataset.countInitialText = el.textContent || '';
      const rect = el.getBoundingClientRect();
      if (reducedMotion || typeof IntersectionObserver === 'undefined' || rect.top <= viewH * 0.98) {
        animateCounterElement(el);
      } else {
        _countObserver.observe(el);
        deferredCounters.push(el);
      }
    });

    if (deferredCounters.length > 0) {
      setTimeout(() => {
        deferredCounters.forEach(el => {
          animateCounterElement(el);
          if (_countObserver) _countObserver.unobserve(el);
        });
      }, 900);
    }
  }
}

function findStandById(standId) {
  if (typeof BLOCK1_STANDS !== 'undefined') {
    const b1 = BLOCK1_STANDS.find(s => s.id === standId && s.status === 'ready');
    if (b1) return { id: b1.id, badge: 'Блок I · Лекция ' + b1.roman, title: b1.title, url: b1.url };
  }
  if (typeof BLOCK2_STANDS !== 'undefined') {
    const b2 = BLOCK2_STANDS.find(s => s.id === standId && s.status === 'ready');
    if (b2) return { id: b2.id, badge: 'Блок II · ' + b2.code, title: b2.title, url: b2.url };
    const b2n = BLOCK2_STANDS.find(s => s.notesId === standId && s.status === 'ready' && s.notesUrl);
    if (b2n) return { id: b2n.notesId, badge: 'Блок II · Конспект', title: b2n.title + ' (конспект)', url: b2n.notesUrl };
  }
  return null;
}

function buildStandShareUrl(standId) {
  try {
    const u = new URL(window.location.href);
    u.searchParams.set('stand', standId);
    return u.toString();
  } catch (e) {
    return window.location.href.split('?')[0].split('#')[0] + '?stand=' + encodeURIComponent(standId);
  }
}

function openStand(standId, skipHistory) {
  const item = findStandById(standId);
  if (!item) return;

  const viewer = document.getElementById('viewer');
  if (!viewer) return;

  _lastViewerTrigger = document.activeElement;
  activeStandId = item.id;
  const badgeEl = document.getElementById('viewerBadge');
  const titleEl = document.getElementById('viewerTitle');
  const extEl = document.getElementById('viewerExternal');
  const frameEl = document.getElementById('standFrame');

  if (badgeEl) badgeEl.textContent = item.badge;
  if (titleEl) titleEl.textContent = item.title;
  if (extEl) extEl.href = item.url;
  if (frameEl) frameEl.src = item.url;

  viewer.classList.add('open');
  document.body.style.overflow = 'hidden';

  setTimeout(() => {
    const closeBtn = document.getElementById('viewerCloseBtn');
    if (closeBtn) closeBtn.focus();
  }, 40);

  if (!skipHistory) {
    try {
      const u = new URL(window.location.href);
      u.searchParams.set('stand', item.id);
      history.pushState({ stand: item.id }, '', u.toString());
    } catch (e) {}
  }
}

function closeViewer(skipHistory) {
  const viewer = document.getElementById('viewer');
  if (!viewer || !viewer.classList.contains('open')) return;

  viewer.classList.remove('open');
  const frameEl = document.getElementById('standFrame');
  if (frameEl) frameEl.src = 'about:blank';
  if (!document.querySelector('.modal-backdrop.open')) {
    document.body.style.overflow = '';
  }
  activeStandId = null;

  if (!skipHistory) {
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('stand');
      history.replaceState(null, '', u.toString());
    } catch (e) {}
  }

  if (_lastViewerTrigger && typeof _lastViewerTrigger.focus === 'function') {
    try { _lastViewerTrigger.focus({ preventScroll: true }); } catch (_) {}
  }
  _lastViewerTrigger = null;
}

function copyTextFallback(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(() => legacyCopy(text));
  }
  return Promise.resolve(legacyCopy(text));
}

function legacyCopy(text) {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try { document.execCommand('copy'); } catch (e) {}
  document.body.removeChild(ta);
}

function showToast(msg, variant) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('ok', 'err');
  if (variant === 'ok' || variant === 'err') {
    el.classList.add(variant);
  }
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2800);
}

function copyStandLink(standId) {
  copyTextFallback(buildStandShareUrl(standId)).then(() => showToast('Ссылка на стенд скопирована', 'ok'));
}

function copyActiveStandLink() {
  if (!activeStandId) return;
  copyStandLink(activeStandId);
}

function checkStandQueryOnLoad() {
  // Доступ к стендам открывается внутри лекций в разделе «База знаний».
}

function getPublicSupabaseConfig() {
  const cfg = (typeof window !== 'undefined' && window.SMIRNOV_AUTH_CONFIG) ? window.SMIRNOV_AUTH_CONFIG : {};
  return {
    url: String(cfg.url || '').replace(/\/+$/, ''),
    key: String(cfg.key || '').trim()
  };
}

async function submitLeadPayload(payload) {
  if (typeof window !== 'undefined' && (!window.SMIRNOV_AUTH_CONFIG || !window.SMIRNOV_AUTH_CONFIG.url || !window.SMIRNOV_AUTH_CONFIG.key)) {
    await ensureAuthConfigLoaded();
  }
  const cfg = getPublicSupabaseConfig();
  if (!cfg.url || !cfg.key) {
    throw new Error('Конфигурация отправки не загружена.');
  }

  // 1. Основной канал: Edge Function submit-lead (сохраняет в БД и отправляет уведомление в Telegram)
  let fnNetworkOr5xx = false;
  try {
    const fnRes = await fetch(cfg.url + '/functions/v1/submit-lead', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': cfg.key,
        'Authorization': 'Bearer ' + cfg.key
      },
      body: JSON.stringify(payload)
    });
    const data = await fnRes.json().catch(() => null);
    if (fnRes.ok && data && data.ok) {
      return { ok: true, id: data.id ? String(data.id).slice(0, 8) : '', telegramSent: Boolean(data.telegram_sent) };
    }
    if (fnRes.status === 400 || fnRes.status === 413 || fnRes.status === 429) {
      throw new Error((data && data.error) || 'Проверьте корректность введённых данных.');
    }
    fnNetworkOr5xx = true;
  } catch (err) {
    if (err && err.message && /Проверьте|Укажите|Слишком много|объём/i.test(err.message)) {
      throw err;
    }
    fnNetworkOr5xx = true;
  }

  // 2. Резервный канал: прямая запись в public.project_leads (если Edge Function временно недоступна)
  if (fnNetworkOr5xx) {
    const restBody = {
      status: 'new',
      client_name: String(payload.client_name || '').trim().slice(0, 180),
      client_contact: String(payload.client_contact || '').trim().slice(0, 200),
      obj_type: String(payload.obj_type || '').trim().slice(0, 180),
      sections: Array.isArray(payload.sections) ? payload.sections.slice(0, 12) : [],
      cad: String(payload.cad || '').trim().slice(0, 180),
      area: String(payload.area || '').trim().slice(0, 90),
      power: String(payload.power || '').trim().slice(0, 90),
      stage: String(payload.stage || '').trim().slice(0, 140),
      note: String(payload.note || '').trim().slice(0, 2200),
      summary: String(payload.summary || '').trim().slice(0, 450),
      message: String(payload.message || '').trim().slice(0, 6000),
      source_url: String(payload.source_url || '').trim().slice(0, 450)
    };
    const dbRes = await fetch(cfg.url + '/rest/v1/project_leads', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': cfg.key,
        'Authorization': 'Bearer ' + cfg.key,
        'Prefer': 'return=minimal'
      },
      body: JSON.stringify(restBody)
    });
    if (!dbRes.ok) {
      throw new Error('Сервер заявок временно недоступен (' + dbRes.status + ')');
    }
    return { ok: true, id: '', telegramSent: false };
  }

  throw new Error('Не удалось отправить заявку.');
}

const _qlState = {
  format: 'Инженер Иван Смирнов',
  objType: 'Квартира / апартаменты',
  source: '',
  contextLabel: ''
};

function updateQuickLeadBriefHref() {
  const link = document.getElementById('qlFullBriefLink');
  const linkOk = document.getElementById('qlFullBriefLinkOk');
  const params = new URLSearchParams();
  if (_qlState.objType) params.set('type', _qlState.objType);
  if (_qlState.contextLabel) params.set('context', _qlState.contextLabel);
  const href = 'contact.html' + (params.toString() ? ('?' + params.toString()) : '');
  if (link) link.setAttribute('href', href);
  if (linkOk) linkOk.setAttribute('href', href);
}

function ensureQuickLeadModal() {
  if (document.getElementById('quickLeadModal')) return;
  const esc = escapeAttrHtml;
  const wrap = document.createElement('div');
  wrap.id = 'quickLeadModal';
  wrap.className = 'modal-backdrop';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  wrap.setAttribute('aria-labelledby', 'qlModalTitle');
  wrap.onclick = e => { if (e.target === wrap) closeQuickLeadModal(); };

  const cfg = (typeof CONTACT_CONFIG !== 'undefined' && CONTACT_CONFIG) ? CONTACT_CONFIG : {};
  const tgUser = (cfg.telegramUsername || 'Smirnov_officiaI').trim().replace(/^@/, '');
  const smUrl = (cfg.smirnovConsultUrl || '').trim() || (tgUser ? ('https://t.me/' + encodeURIComponent(tgUser)) : '');
  const phoneTxt = String(cfg.phone || '+7 (918) 446-83-88').trim();
  const phoneHref = phoneTxt ? ('tel:' + phoneTxt.replace(/[^\d+]/g, '')) : '';
  const emailTxt = String(cfg.email || 'kabinet.smirnov@gmail.com').trim();

  wrap.innerHTML = `
    <div class="modal-sheet" style="max-width:640px;">
      <div class="modal-head">
        <div>
          <span class="eyebrow" style="margin-bottom:6px;">ЗАКАЗ ПРОЕКТА И КОНСУЛЬТАЦИЯ</span>
          <h2 class="editorial-h2" id="qlModalTitle">Заявка на расчёт и проектирование</h2>
        </div>
        <button class="btn outline sm" type="button" onclick="closeQuickLeadModal()">Закрыть ✕</button>
      </div>

      <div id="qlContextPill" class="ql-context-pill" style="display:none;"></div>

      <div id="qlFormView">
        <div class="ql-engineer-bar">
          <div>
            <strong>Иван Смирнов</strong>
            <span>Инженер-проектировщик ЭОМ 0,4 кВ, НКУ, АСУЗ, СС, АХП и BIM MEP</span>
          </div>
          <div class="ql-contact-pills">
            ${smUrl ? `<a class="ql-contact-pill" href="${esc(smUrl)}" target="_blank" rel="noopener noreferrer">Telegram @${esc(tgUser)} ↗</a>` : ''}
            ${phoneTxt ? `<a class="ql-contact-pill" href="${esc(phoneHref)}">${esc(phoneTxt)}</a>` : ''}
            ${emailTxt ? `<a class="ql-contact-pill" href="mailto:${esc(emailTxt)}">${esc(emailTxt)}</a>` : ''}
          </div>
        </div>

        <div class="field-block" style="margin-bottom:14px;">
          <span class="field-label" id="qlObjGroupLabel">Тип объекта</span>
          <div class="chip-row" id="qlObjGroup" role="group" aria-labelledby="qlObjGroupLabel">
            <button class="opt-chip selected" type="button" aria-pressed="true" data-val="Квартира / апартаменты" onclick="selectQuickLeadObj(this)">Квартира / апартаменты</button>
            <button class="opt-chip" type="button" aria-pressed="false" data-val="Загородный дом / коттедж" onclick="selectQuickLeadObj(this)">Загородный дом</button>
            <button class="opt-chip" type="button" aria-pressed="false" data-val="Коммерция / Спецобъект" onclick="selectQuickLeadObj(this)">Коммерция / Спецобъект</button>
            <button class="opt-chip" type="button" aria-pressed="false" data-val="НКУ / Фасад АХП / ЗУ" onclick="selectQuickLeadObj(this)">НКУ / АХП / ЗУ</button>
          </div>
        </div>

        <div class="cnt-two-col" style="margin-bottom:12px;">
          <div>
            <label class="field-label" for="qlName">Имя или проектное бюро</label>
            <input class="input-editorial" id="qlName" type="text" placeholder="Алексей / Бюро АР" autocomplete="name">
          </div>
          <div>
            <label class="field-label" for="qlContact">Телефон, @Telegram или Email *</label>
            <input class="input-editorial" id="qlContact" type="text" placeholder="+7 (999) 000-00-00 или @username" autocomplete="tel" required aria-required="true">
          </div>
        </div>

        <div class="field-block" style="margin-bottom:16px;">
          <label class="field-label" for="qlNote">Исходные данные или ссылка на планировку (необязательно)</label>
          <textarea class="input-editorial" id="qlNote" rows="2" style="min-height:68px;resize:vertical;" placeholder="Площадь м², выделенная мощность кВт, нужные разделы (ЭОМ / НКУ / АСУЗ / СС / АХП) или ссылка на архив..."></textarea>
        </div>

        <input type="text" id="qlWebsiteHp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;opacity:0;width:1px;height:1px;" aria-hidden="true">

        <div id="qlError" class="ql-status-msg err" role="alert" style="display:none;"></div>

        <div class="btn-row" style="justify-content:space-between;align-items:center;">
          <button class="btn" id="qlSubmitBtn" type="button" onclick="submitQuickLeadModal()">Отправить заявку инженеру →</button>
          <a class="text-link" id="qlFullBriefLink" href="contact.html">Подробный конструктор ТЗ (7 параметров) →</a>
        </div>
      </div>

      <div id="qlSuccessView" class="ql-success-box" style="display:none;" role="status" aria-live="polite">
        <div class="ql-success-badge">✓ Заявка принята</div>
        <h3 id="qlSuccessTitle">Заявка сохранена и передана инженеру.</h3>
        <p id="qlSuccessDesc"></p>
        <div class="btn-row" style="margin-top:16px;">
          <button class="btn sm" type="button" onclick="closeQuickLeadModal()">Вернуться на страницу</button>
          <a class="btn outline sm" id="qlFullBriefLinkOk" href="contact.html">Заполнить подробное ТЗ по 7 параметрам →</a>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(wrap);
}

function selectQuickLeadFormat(btn) {
  if (btn && btn.dataset && btn.dataset.fmt) {
    _qlState.format = btn.dataset.fmt;
  }
}
window.selectQuickLeadModalFormat = selectQuickLeadFormat;

function selectQuickLeadObj(btn) {
  if (!btn) return;
  _qlState.objType = btn.dataset.val || _qlState.objType;
  document.querySelectorAll('#qlObjGroup .opt-chip').forEach(b => {
    const isSel = b === btn;
    b.classList.toggle('selected', isSel);
    b.setAttribute('aria-pressed', isSel ? 'true' : 'false');
  });
  updateQuickLeadBriefHref();
}

function openQuickLeadModal(opts) {
  ensureQuickLeadModal();
  _lastModalTrigger = document.activeElement;
  const o = opts || {};
  _qlState.source = o.source || '';
  _qlState.contextLabel = o.presetObj || o.context || o.title || o.service || '';

  const ctxEl = document.getElementById('qlContextPill');
  if (ctxEl) {
    const text = _qlState.contextLabel
      ? ('Объект / раздел: ' + _qlState.contextLabel)
      : (_qlState.source ? ('Источник: ' + _qlState.source) : '');
    if (text) {
      ctxEl.textContent = text;
      ctxEl.style.display = 'inline-flex';
    } else {
      ctxEl.style.display = 'none';
    }
  }

  const formView = document.getElementById('qlFormView');
  const okView = document.getElementById('qlSuccessView');
  const errEl = document.getElementById('qlError');
  const btn = document.getElementById('qlSubmitBtn');
  const contactEl = document.getElementById('qlContact');
  if (formView) formView.style.display = '';
  if (okView) okView.style.display = 'none';
  if (errEl) errEl.style.display = 'none';
  if (contactEl) contactEl.removeAttribute('aria-invalid');
  if (btn) { btn.disabled = false; btn.textContent = 'Отправить заявку инженеру →'; }

  const rawObj = o.objType || o.type || o.section || '';
  if (rawObj) {
    const needle = String(rawObj).toLowerCase();
    document.querySelectorAll('#qlObjGroup .opt-chip').forEach(b => {
      const val = (b.dataset.val || '').toLowerCase();
      const match = val.includes(needle.slice(0, 6)) ||
        (/нку|щит|ахп|фасад|молн|зазем|ahp|nku|ground/i.test(needle) && /нку|ахп/i.test(val)) ||
        (/дом|коттедж|резиденц/i.test(needle) && /загородный/i.test(val)) ||
        (/спец|пром|коммер|жк|мкд|special/i.test(needle) && /коммерция/i.test(val));
      if (match) selectQuickLeadObj(b);
    });
  }
  updateQuickLeadBriefHref();

  const modal = document.getElementById('quickLeadModal');
  if (modal) {
    modal.classList.add('open');
    document.body.classList.add('modal-open');
  }
  setTimeout(() => {
    const c = document.getElementById('qlContact');
    if (c) c.focus();
  }, 50);
}

function closeQuickLeadModal() {
  const modal = document.getElementById('quickLeadModal');
  if (!modal || !modal.classList.contains('open')) return;
  modal.classList.remove('open');
  if (!document.querySelector('.modal-backdrop.open')) {
    document.body.classList.remove('modal-open');
  }
  if (_lastModalTrigger && typeof _lastModalTrigger.focus === 'function') {
    try { _lastModalTrigger.focus({ preventScroll: true }); } catch (_) {}
  }
  _lastModalTrigger = null;
}

async function submitQuickLeadModal() {
  const nameEl = document.getElementById('qlName');
  const contactEl = document.getElementById('qlContact');
  const noteEl = document.getElementById('qlNote');
  const hpEl = document.getElementById('qlWebsiteHp');
  const errEl = document.getElementById('qlError');
  const btn = document.getElementById('qlSubmitBtn');

  const clientName = nameEl ? nameEl.value.trim() : '';
  const clientContact = contactEl ? contactEl.value.trim() : '';
  const note = noteEl ? noteEl.value.trim() : '';

  if (clientContact.length < 3) {
    if (errEl) {
      errEl.textContent = 'Укажите телефон, @Telegram или email для обратной связи.';
      errEl.style.display = 'block';
    }
    if (contactEl) {
      contactEl.setAttribute('aria-invalid', 'true');
      contactEl.focus();
    }
    return;
  }

  if (contactEl) contactEl.removeAttribute('aria-invalid');
  if (errEl) errEl.style.display = 'none';
  if (btn) { btn.disabled = true; btn.textContent = 'Отправка...'; }

  const fullNote = [_qlState.contextLabel ? ('Интерес: ' + _qlState.contextLabel) : '', note].filter(Boolean).join(' · ');
  const message = [
    'Быстрая заявка с сайта smirnovbim.ru',
    '• Формат: ' + _qlState.format,
    '• Тип объекта: ' + _qlState.objType,
    _qlState.source ? ('• Источник: ' + _qlState.source) : '',
    fullNote ? ('• Задача: ' + fullNote) : ''
  ].filter(Boolean).join('\n');

  try {
    const res = await submitLeadPayload({
      client_name: clientName,
      client_contact: clientContact,
      obj_type: _qlState.objType,
      sections: [],
      cad: '',
      area: '',
      power: '',
      stage: _qlState.format,
      note: fullNote,
      summary: _qlState.source || 'Быстрая заявка с сайта',
      message,
      source_url: window.location.href,
      companyWebsiteHp: hpEl ? hpEl.value : ''
    });

    const formView = document.getElementById('qlFormView');
    const okView = document.getElementById('qlSuccessView');
    const okTitle = document.getElementById('qlSuccessTitle');
    const okDesc = document.getElementById('qlSuccessDesc');
    if (formView) formView.style.display = 'none';
    if (okView) okView.style.display = '';
    if (okTitle) okTitle.textContent = 'Заявка' + (res.id ? ' #' + res.id : '') + ' принята';
    if (okDesc) okDesc.textContent = 'Инженер свяжется с вами по контакту: ' + clientContact + '. При наличии планировки или технических условий вы можете дополнительно заполнить подробное ТЗ.';
    showToast('Заявка отправлена инженеру', 'ok');
  } catch (e) {
    if (errEl) {
      errEl.textContent = (e && e.message) ? e.message : 'Не удалось отправить заявку. Проверьте подключение и повторите попытку.';
      errEl.style.display = 'block';
    }
    if (btn) { btn.disabled = false; btn.textContent = 'Отправить заявку инженеру →'; }
  }
}

/* ==================== KEYBOARD ACCESSIBILITY: ESC STACK & MODAL FOCUS TRAP ==================== */
function getTopmostActiveDialog() {
  const lightbox = document.querySelector('.case-lightbox.open, .dossier-lightbox.open');
  if (lightbox) return lightbox;
  const viewer = document.getElementById('viewer');
  if (viewer && viewer.classList.contains('open')) return viewer;
  const openModals = document.querySelectorAll('.modal-backdrop.open');
  if (openModals.length > 0) return openModals[openModals.length - 1];
  return null;
}

function getFocusableElements(container) {
  if (!container) return [];
  const selector = [
    'a[href]',
    'button:not([disabled])',
    'input:not([disabled]):not([type="hidden"])',
    'textarea:not([disabled])',
    'select:not([disabled])',
    'iframe',
    '[tabindex]:not([tabindex="-1"])'
  ].join(',');
  return Array.from(container.querySelectorAll(selector)).filter(el => {
    if (el.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle(el);
    return style.display !== 'none' && style.visibility !== 'hidden' && el.offsetParent !== null;
  });
}

window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    const caseLb = document.getElementById('caseLightbox');
    if (caseLb && caseLb.classList.contains('open') && typeof window.closeCaseLightbox === 'function') {
      e.preventDefault();
      window.closeCaseLightbox();
      return;
    }
    const viewer = document.getElementById('viewer');
    if (viewer && viewer.classList.contains('open')) {
      e.preventDefault();
      closeViewer();
      return;
    }
    const qlModal = document.getElementById('quickLeadModal');
    if (qlModal && qlModal.classList.contains('open')) {
      e.preventDefault();
      closeQuickLeadModal();
      return;
    }
    const authModal = document.getElementById('authModal');
    if (authModal && authModal.classList.contains('open') && typeof window.closeAuthModal === 'function') {
      e.preventDefault();
      window.closeAuthModal();
      return;
    }
    const caseModal = document.getElementById('caseModal');
    if (caseModal && caseModal.classList.contains('open') && typeof window.closeCaseModal === 'function') {
      e.preventDefault();
      window.closeCaseModal();
      return;
    }
    const dr = document.getElementById('mobileDrawer');
    if (dr && dr.classList.contains('open')) {
      e.preventDefault();
      closeMobileNav();
      const burger = document.getElementById('burgerBtn');
      if (burger) burger.focus();
    }
    return;
  }

  if (e.key === 'Tab') {
    const activeDialog = getTopmostActiveDialog();
    if (!activeDialog) return;
    const focusables = getFocusableElements(activeDialog);
    if (focusables.length === 0) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey) {
      if (document.activeElement === first || !activeDialog.contains(document.activeElement)) {
        e.preventDefault();
        last.focus();
      }
    } else if (document.activeElement === last || !activeDialog.contains(document.activeElement)) {
      e.preventDefault();
      first.focus();
    }
  }
});

document.addEventListener('click', e => {
  const dr = document.getElementById('mobileDrawer');
  if (!dr || !dr.classList.contains('open')) return;
  if (!e.target || typeof e.target.closest !== 'function') return;
  if (!e.target.closest('#siteHeader') || e.target.closest('#mobileDrawer a.nav-item')) {
    closeMobileNav();
  }
});

window.addEventListener('popstate', () => {
  closeViewer(true);
});

/**
 * Пост-рендерное создание заставки УДАЛЕНО, чтобы исключить позднее всплытие
 * чёрного экрана поверх уже открытой страницы. Если страница синхронно разместила
 * #siteSplash в <head>/<body>, обеспечиваем только страховочный таймаут разблокировки.
 */
function guardExistingSplashFailsafe() {
  window.__smirnovSplashStarted = true;
  const existingSplash = document.getElementById('siteSplash');
  if (!existingSplash) return;

  setTimeout(() => {
    const sp = document.getElementById('siteSplash');
    if (!sp) return;
    sp.classList.add('is-leaving');
    document.documentElement.classList.remove('splash-active', 'splash-pending');
    if (document.body) document.body.classList.remove('splash-active');
    setTimeout(() => {
      if (sp.parentNode) sp.parentNode.removeChild(sp);
    }, 900);
  }, 6500);
}

// Явные экспорты в window для inline-обработчиков страниц
if (typeof window !== 'undefined') {
  window.initChrome = initChrome;
  window.requestAuthModal = requestAuthModal;
  window.initVisualEffects = initVisualEffects;
  window.refreshVisualEffects = refreshVisualEffects;
  window.toggleAccordion = toggleAccordion;
  window.isUserAuthenticated = window.isUserAuthenticated || (() => getInitialAuthHint().loggedIn);
  window.getCurrentUser = window.getCurrentUser || (() => null);
  window.getPublicSupabaseConfig = getPublicSupabaseConfig;
  window.submitLeadPayload = submitLeadPayload;
  window.openQuickLeadModal = openQuickLeadModal;
  window.closeQuickLeadModal = closeQuickLeadModal;
  window.selectQuickLeadFormat = selectQuickLeadFormat;
  window.selectQuickLeadObj = selectQuickLeadObj;
  window.submitQuickLeadModal = submitQuickLeadModal;
  window.openConsultModal = function (opts) { openQuickLeadModal(opts || { source: 'Кнопка консультации' }); };
  window.closeConsultModal = closeQuickLeadModal;
}
