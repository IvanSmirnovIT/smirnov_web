// Общая навигация, футер, просмотрщик стендов (?stand=...), буфер обмена и визуальные микроэффекты
let activeStandId = null;
let _visualListenersBound = false;
let _revealObserver = null;
let _countObserver = null;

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

function initChrome(activeKey) {
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', '#080A0F');
  }

  const navItems = [
    { key: 'home', label: 'Главная', href: 'index.html' },
    { key: 'practice', label: 'Портфолио', href: 'practice.html' },
    { key: 'education', label: 'Обучение', href: 'education.html' },
    { key: 'research', label: 'Наука', href: 'research.html' },
    { key: 'blog', label: 'Блог', href: 'blog.html' },
    { key: 'contact', label: 'Контакты', href: 'contact.html' }
  ];

  const brandLogo = (typeof CONTACT_CONFIG !== 'undefined' && CONTACT_CONFIG && CONTACT_CONFIG.logo)
    ? String(CONTACT_CONFIG.logo).trim()
    : '';
  const safeLogo = brandLogo && !/^(javascript|data:text)/i.test(brandLogo) ? brandLogo : '';
  const brandMarkHtml = safeLogo
    ? `<span class="brand-monogram brand-monogram-img" aria-hidden="true"><img src="${safeLogo.replace(/"/g, '&quot;')}" alt=""></span>`
    : `<span class="brand-monogram" aria-hidden="true">ИС</span>`;

  const linksHtml = navItems.map(item =>
    `<a class="nav-item ${item.key === activeKey ? 'active' : ''}" href="${item.href}">${item.label}</a>`
  ).join('');

  const readyCount = getReadyStandsCount();

  const ct = (typeof SITE_TEXTS !== 'undefined' && SITE_TEXTS && SITE_TEXTS.common) ? SITE_TEXTS.common : {};
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const brandName = esc(ct.brandName || 'Смирнов И. С.');
  const brandSub = esc(ct.brandSub || 'Инженер-энергетик · BIM MEP · 0,4 кВ');
  const footerSub = esc(ct.footerSub || 'ЭОМ · АСУЗ · СС · АХП · BIM MEP');
  const footerDesc = esc(ct.footerDesc || 'Расчётно обоснованное проектирование систем электроснабжения 0,4 кВ, автоматизации зданий, слаботочных сетей и архитектурной подсветки в Autodesk Revit MEP, AutoCAD и nanoCAD.');
  const footerNotice = esc(ct.footerNotice || 'Учебные материалы, конспекты и справочные таблицы предназначены для образовательных и научно-аналитических целей и не заменяют рабочую документацию конкретного объекта.');
  const footerCopy = esc(ct.footerCopy || '© СМИРНОВ И. С. — ПРОЕКТНАЯ ПРАКТИКА, НАУКА И ОБРАЗОВАНИЕ 0,4 кВ');

  const headerHost = document.getElementById('siteHeader');
  if (headerHost) {
    headerHost.className = 'site-header';
    headerHost.innerHTML = `
      <div class="container header-inner">
        <a class="brand-lockup" href="index.html">
          ${brandMarkHtml}
          <span class="brand-wordmark">
            ${brandName}
            <small>${brandSub}</small>
          </span>
        </a>
        <nav class="nav-menu" aria-label="Основное меню">${linksHtml}</nav>
        <div class="header-right">
          <a class="header-live-pill" href="education.html" title="Раздел обучения и курсы по сетям 0,4 кВ">
            <span class="live-dot" aria-hidden="true"></span>
            <span>Обучение · Курс 0,4 кВ</span>
          </a>
          <button class="header-auth-btn" id="authHeaderBtn" type="button" onclick="if(window.openAuthModal)openAuthModal('register')">Регистрация</button>
          <button class="burger-btn" id="burgerBtn" type="button" aria-expanded="false" aria-controls="mobileDrawer" onclick="toggleMobileNav()">Разделы</button>
        </div>
      </div>
      <div class="mobile-drawer" id="mobileDrawer">
        ${linksHtml}
        <div class="mobile-drawer-auth" id="mobileDrawerAuth">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn sm" type="button" style="flex:1;justify-content:center;" onclick="toggleMobileNav();if(window.openAuthModal)openAuthModal('register')">Регистрация</button>
            <button class="btn outline sm" type="button" style="flex:1;justify-content:center;" onclick="toggleMobileNav();if(window.openAuthModal)openAuthModal('login')">Войти</button>
          </div>
        </div>
      </div>
    `;
  }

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
            <div class="inline-tags" style="margin-top:14px;">
              <span class="inline-tag">230 / 400 В · 50 Гц</span>
              <span class="inline-tag">Revit BIM LOD 350</span>
              <span class="inline-tag">ГОСТ Р 21.101</span>
            </div>
          </div>

          <div>
            <span class="footer-col-title">Разделы портала</span>
            <ul class="footer-links">
              <li><a href="index.html">Главная и симулятор 0,4 кВ</a></li>
              <li><a href="practice.html">Портфолио и проектная практика</a></li>
              <li><a href="education.html">Обучение и курсы 0,4 кВ</a></li>
              <li><a href="research.html">Исследования и методика</a></li>
              <li><a href="blog.html">Блог: новости и статьи</a></li>
              <li><a href="contact.html">Конструктор ТЗ и контакты</a></li>
            </ul>
          </div>

          <div>
            <span class="footer-col-title">Инженерная база</span>
            <ul class="footer-links">
              <li><a href="practice.html#services">Проектирование ЭОМ и АСУЗ</a></li>
              <li><a href="practice.html#portfolio">Портфолио BIM и CAD объектов</a></li>
              <li><a href="education.html">Курс 0,4 кВ: физика и расчёт сетей</a></li>
              <li><a href="research.html">Исследовательские направления и статьи</a></li>
              <li><a href="contact.html">Конструктор ТЗ на проект</a></li>
            </ul>
          </div>

          <div>
            <span class="footer-col-title">Статус материалов</span>
            <div class="footer-notice-box">
              <strong>Учебный материал, не для строительства.</strong> ${footerNotice}
            </div>
            <a class="text-link" href="contact.html">Сформировать ТЗ на проект →</a>
          </div>
        </div>

        <div class="footer-inner">
          <span>${footerCopy}</span>
          <span>ЭОМ · АСУЗ · СС · АХП · Учебный материал, не для строительства</span>
        </div>
      </div>
    `;
  }

  if (!document.getElementById('viewer')) {
    const viewer = document.createElement('div');
    viewer.id = 'viewer';
    viewer.setAttribute('role', 'dialog');
    viewer.setAttribute('aria-modal', 'true');
    viewer.innerHTML = `
      <div class="viewer-bar">
        <div class="viewer-left">
          <button class="viewer-btn" type="button" onclick="closeViewer()">← Закрыть стенд</button>
          <span class="viewer-btn viewer-badge-pill hide-sm" id="viewerBadge">Стенд</span>
          <div class="viewer-title" id="viewerTitle">Загрузка...</div>
        </div>
        <div style="display:flex;gap:8px;flex-shrink:0;">
          <button class="viewer-btn" type="button" onclick="copyActiveStandLink()">Скопировать ссылку</button>
          <a class="viewer-btn hide-sm" id="viewerExternal" href="#" target="_blank" rel="noopener">В новой вкладке ↗</a>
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
    document.body.appendChild(toast);
  }

  applySiteTexts();
  initVisualEffects();
  loadAuthScripts();
}

function loadAuthScripts() {
  if (window._authScriptsLoaded) return;
  window._authScriptsLoaded = true;
  const s1 = document.createElement('script');
  s1.src = 'assets/auth-config.js?v=20261208';
  s1.onload = () => {
    const s2 = document.createElement('script');
    s2.src = 'assets/supabase-auth.js?v=20261208';
    document.head.appendChild(s2);
  };
  document.head.appendChild(s1);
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
    const currentNorm = el.textContent.replace(/\s+/g, ' ').trim();
    if (nextVal !== currentNorm) {
      el.textContent = nextVal;
    }
  });
}

function toggleMobileNav() {
  const dr = document.getElementById('mobileDrawer');
  if (!dr) return;
  const isOpen = dr.classList.toggle('open');
  const btn = document.getElementById('burgerBtn');
  if (btn) {
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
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

  const duration = 820;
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

function initVisualEffects() {
  if (!_visualListenersBound) {
    _visualListenersBound = true;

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

  refreshVisualEffects();
}

function refreshVisualEffects() {
  const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const viewH = window.innerHeight || document.documentElement.clientHeight || 900;

  // 1. Scroll-reveal with immediate above-the-fold visibility & safe fallback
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
        }, { threshold: 0.06, rootMargin: '0px 0px -24px 0px' });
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
      if (rect.top <= viewH * 0.96) {
        el.classList.remove('reveal-pending');
        el.classList.add('is-visible');
      } else {
        el.classList.add('reveal-pending');
        _revealObserver.observe(el);
        pendingBatch.push(el);
      }
    });

    // Safe fallback so nothing stays hidden on file://, slow layout, or full-page capture
    if (pendingBatch.length > 0) {
      setTimeout(() => {
        pendingBatch.forEach(el => {
          if (el.classList.contains('reveal-pending')) {
            el.classList.remove('reveal-pending');
            el.classList.add('is-visible');
            if (_revealObserver) _revealObserver.unobserve(el);
          }
        });
      }, 850);
    }
  }

  // 2. Animated [data-count] numbers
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
  document.body.style.overflow = '';
  activeStandId = null;

  if (!skipHistory) {
    try {
      const u = new URL(window.location.href);
      u.searchParams.delete('stand');
      history.replaceState(null, '', u.toString());
    } catch (e) {}
  }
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

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.remove('show'), 2500);
}

function copyStandLink(standId) {
  copyTextFallback(buildStandShareUrl(standId)).then(() => showToast('Ссылка на стенд скопирована'));
}

function copyActiveStandLink() {
  if (!activeStandId) return;
  copyStandLink(activeStandId);
}

function checkStandQueryOnLoad() {
  // Доступ к стендам разрешён только внутри открытых лекций в разделе «Обучение».
}

// Explicit window exports for dynamic inline scripts
if (typeof window !== 'undefined') {
  window.initVisualEffects = initVisualEffects;
  window.refreshVisualEffects = refreshVisualEffects;
  window.toggleAccordion = toggleAccordion;
  window.isUserAuthenticated = window.isUserAuthenticated || (() => false);
  window.getCurrentUser = window.getCurrentUser || (() => null);
}

window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeViewer();
    if (typeof closeCaseModal === 'function') closeCaseModal();
  }
});

window.addEventListener('popstate', () => {
  closeViewer(true);
});

/* ==================== VIDEO SPLASH PRELOADER (~3s, NO TEXT) ==================== */
(function initVideoSplash() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  if (window.__smirnovSplashStarted) return;
  window.__smirnovSplashStarted = true;

  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (sessionStorage.getItem('smirnov_splash_v4') === '1') return;
    sessionStorage.setItem('smirnov_splash_v4', '1');
  } catch (_) {}

  const DURATION_MS = 3200;
  const MAX_WAIT_MS = 6500;

  function mount() {
    if (!document.body || document.getElementById('siteSplash')) return;

    const splash = document.createElement('div');
    splash.id = 'siteSplash';
    splash.className = 'site-splash';
    splash.setAttribute('role', 'presentation');
    splash.innerHTML = `
      <div class="splash-video-stage">
        <video class="splash-video" src="assets/splash-intro.mp4?v=20261209e" autoplay muted playsinline webkit-playsinline preload="auto"></video>
      </div>
    `;

    document.body.classList.add('splash-active');
    document.body.appendChild(splash);

    const video = splash.querySelector('.splash-video');
    let closing = false;
    let started = false;
    let playTimerId = null;
    let maxTimerId = null;

    function finishSplash() {
      if (closing) return;
      closing = true;
      clearTimeout(playTimerId);
      clearTimeout(maxTimerId);
      splash.classList.add('is-leaving');
      document.body.classList.remove('splash-active');
      setTimeout(() => {
        if (video) {
          try { video.pause(); } catch (_) {}
        }
        if (splash.parentNode) splash.parentNode.removeChild(splash);
      }, 900);
    }

    function revealVideo() {
      if (started || closing) return;
      started = true;
      splash.classList.add('is-playing');
      clearTimeout(playTimerId);
      playTimerId = setTimeout(finishSplash, DURATION_MS);
    }

    splash.addEventListener('click', finishSplash);

    if (video) {
      video.defaultMuted = true;
      video.muted = true;
      video.playsInline = true;
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');

      video.addEventListener('playing', revealVideo, { once: true });
      video.addEventListener('loadeddata', revealVideo, { once: true });
      video.addEventListener('canplay', revealVideo, { once: true });
      video.addEventListener('ended', finishSplash, { once: true });
      video.addEventListener('error', finishSplash, { once: true });

      const playPromise = video.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          // If mobile power-saver blocks autoplay, still show video frame cleanly
          revealVideo();
        });
      }
      requestAnimationFrame(() => {
        if (video.readyState >= 2) revealVideo();
      });
    } else {
      playTimerId = setTimeout(finishSplash, DURATION_MS);
    }

    maxTimerId = setTimeout(finishSplash, MAX_WAIT_MS);
  }

  if (document.body) {
    mount();
  } else {
    document.addEventListener('DOMContentLoaded', mount, { once: true });
  }
})();
