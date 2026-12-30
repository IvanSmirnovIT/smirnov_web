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
    ? `<span class="brand-monogram brand-monogram-img" aria-hidden="true"><img src="${safeLogo.replace(/"/g, '&quot;')}" alt=""></span>`
    : `<span class="brand-monogram" aria-hidden="true">ИС</span>`;

  const linksHtml = navItems.map(item =>
    `<a class="nav-item ${item.key === activeKey ? 'active' : ''}" href="${item.href}">${item.label}</a>`
  ).join('');

  const readyCount = getReadyStandsCount();

  const ct = (typeof SITE_TEXTS !== 'undefined' && SITE_TEXTS && SITE_TEXTS.common) ? SITE_TEXTS.common : {};
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const brandName = esc(ct.brandName || 'Иван Смирнов');
  const brandSub = esc(ct.brandSub || 'Инженер-проектировщик · ЭОМ 0,4 кВ · BIM MEP');
  const footerSub = esc(ct.footerSub || 'ЭОМ · АСУЗ · СС · АХП · BIM MEP');
  const footerDesc = esc(ct.footerDesc || 'Расчётно обоснованное проектирование систем электроснабжения 0,4 кВ, автоматизации зданий, слаботочных сетей и архитектурной подсветки в Autodesk Revit MEP, AutoCAD и nanoCAD.');
  const footerNotice = esc(ct.footerNotice || 'Справочные материалы, конспекты и таблицы предназначены для практического ознакомления и не заменяют рабочую документацию конкретного объекта.');
  const footerCopy = esc(ct.footerCopy || '© ИВАН СМИРНОВ — ПРОЕКТНАЯ ПРАКТИКА И БАЗА ЗНАНИЙ 0,4 КВ');

  const headerHost = document.getElementById('siteHeader');
  if (headerHost) {
    headerHost.className = 'site-header';
    headerHost.innerHTML = `
      <div class="container header-inner">
        <a class="brand-lockup" href="index.html" aria-label="${brandName}">
          ${brandMarkHtml}
        </a>
        <nav class="nav-menu" aria-label="Основное меню">${linksHtml}</nav>
        <div class="header-right">
          <button class="header-order-btn" type="button" onclick="openQuickLeadModal({ source: 'Шапка сайта' })">Заказать проект</button>
          <button class="header-auth-btn" id="authHeaderBtn" type="button" onclick="if(window.openAuthModal)openAuthModal('login')">Кабинет</button>
          <button class="burger-btn" id="burgerBtn" type="button" aria-expanded="false" aria-controls="mobileDrawer" onclick="toggleMobileNav()">Разделы</button>
        </div>
      </div>
      <div class="mobile-drawer" id="mobileDrawer">
        <button class="btn sm" type="button" style="width:100%;justify-content:center;" onclick="toggleMobileNav();openQuickLeadModal({ source: 'Мобильное меню' })">Заказать проект →</button>
        ${linksHtml}
        <div class="mobile-drawer-auth" id="mobileDrawerAuth">
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn outline sm" type="button" style="flex:1;justify-content:center;" onclick="toggleMobileNav();if(window.openAuthModal)openAuthModal('login')">Войти в кабинет</button>
            <button class="btn outline sm" type="button" style="flex:1;justify-content:center;" onclick="toggleMobileNav();if(window.openAuthModal)openAuthModal('register')">Регистрация</button>
          </div>
        </div>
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
  s1.src = 'assets/auth-config.js?v=20261229g';
  s1.onload = () => {
    const s2 = document.createElement('script');
    s2.src = 'assets/supabase-auth.js?v=20261229g';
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

function closeMobileNav() {
  const dr = document.getElementById('mobileDrawer');
  if (!dr || !dr.classList.contains('open')) return;
  dr.classList.remove('open');
  const btn = document.getElementById('burgerBtn');
  if (btn) btn.setAttribute('aria-expanded', 'false');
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

function getPublicSupabaseConfig() {
  const cfg = (typeof window !== 'undefined' && window.SMIRNOV_AUTH_CONFIG) ? window.SMIRNOV_AUTH_CONFIG : {};
  return {
    url: String(cfg.url || 'https://jpokxqmxkqhkiikwrjgv.supabase.co').replace(/\/+$/, ''),
    key: String(cfg.key || 'sb_publishable_GRwBsgoxaVyw_ySyunyYGQ_OMMx4dGZ').trim()
  };
}

async function submitLeadPayload(payload) {
  const cfg = getPublicSupabaseConfig();
  if (!cfg.url || !cfg.key) {
    throw new Error('Конфигурация отправки не загружена.');
  }

  // 1. Основной канал: Edge Function submit-lead (сохраняет в БД и шлёт уведомление в Telegram)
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

function ensureQuickLeadModal() {
  if (document.getElementById('quickLeadModal')) return;
  const esc = s => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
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
          <h2 class="editorial-h2" id="qlModalTitle">Заявка инженеру энергетику DOMOTICA</h2>
        </div>
        <button class="btn outline sm" type="button" onclick="closeQuickLeadModal()">Закрыть ✕</button>
      </div>

      <div id="qlContextPill" class="ql-context-pill" style="display:none;"></div>

      <div id="qlFormView">
        <div class="ql-engineer-bar">
          <div>
            <strong>Иван Смирнов</strong>
            <span>Инженер-проектировщик ЭОМ 0,4 кВ, АСУЗ, СС, АХП и BIM MEP</span>
          </div>
          <div class="ql-contact-pills">
            ${smUrl ? `<a class="ql-contact-pill" href="${esc(smUrl)}" target="_blank" rel="noopener noreferrer">Telegram @${esc(tgUser)} ↗</a>` : ''}
            ${phoneTxt ? `<a class="ql-contact-pill" href="${esc(phoneHref)}">${esc(phoneTxt)}</a>` : ''}
            ${emailTxt ? `<a class="ql-contact-pill" href="mailto:${esc(emailTxt)}">${esc(emailTxt)}</a>` : ''}
          </div>
        </div>

        <div class="field-block" style="margin-bottom:14px;">
          <span class="field-label">Тип объекта</span>
          <div class="chip-row" id="qlObjGroup">
            <button class="opt-chip selected" type="button" data-val="Квартира / апартаменты" onclick="selectQuickLeadObj(this)">Квартира / апартаменты</button>
            <button class="opt-chip" type="button" data-val="Загородный дом / коттедж" onclick="selectQuickLeadObj(this)">Загородный дом</button>
            <button class="opt-chip" type="button" data-val="Коммерция / Спецобъект" onclick="selectQuickLeadObj(this)">Коммерция / Спецобъект</button>
            <button class="opt-chip" type="button" data-val="Фасад / АХП" onclick="selectQuickLeadObj(this)">Фасад / АХП</button>
          </div>
        </div>

        <div class="cnt-two-col" style="margin-bottom:12px;">
          <div>
            <label class="field-label" for="qlName">Ваше имя или бюро</label>
            <input class="input-editorial" id="qlName" type="text" placeholder="Алексей / Студия АР" autocomplete="name">
          </div>
          <div>
            <label class="field-label" for="qlContact">Телефон, @Telegram или Email *</label>
            <input class="input-editorial" id="qlContact" type="text" placeholder="+7 (999) 000-00-00 или @username" autocomplete="tel">
          </div>
        </div>

        <div class="field-block" style="margin-bottom:16px;">
          <label class="field-label" for="qlNote">Кратко о задаче или ссылка на планировку (необязательно)</label>
          <textarea class="input-editorial" id="qlNote" rows="2" style="min-height:68px;resize:vertical;" placeholder="Площадь м², город, нужные разделы (ЭОМ / АСУЗ / СС / АХП) или ссылка на Яндекс.Диск..."></textarea>
        </div>

        <input type="text" id="qlWebsiteHp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;opacity:0;width:1px;height:1px;" aria-hidden="true">

        <div id="qlError" class="ql-status-msg err" style="display:none;"></div>

        <div class="btn-row" style="justify-content:space-between;align-items:center;">
          <button class="btn" id="qlSubmitBtn" type="button" onclick="submitQuickLeadModal()">Отправить заявку напрямую →</button>
          <a class="text-link" href="contact.html">Подробный конструктор ТЗ (7 шагов) →</a>
        </div>
      </div>

      <div id="qlSuccessView" class="ql-success-box" style="display:none;">
        <div class="ql-success-badge">✓ Заявка принята</div>
        <h3 id="qlSuccessTitle">Спасибо! Заявка сохранена и передана инженеру.</h3>
        <p id="qlSuccessDesc"></p>
        <div class="btn-row" style="margin-top:16px;">
          <button class="btn sm" type="button" onclick="closeQuickLeadModal()">Вернуться на страницу</button>
          <a class="btn outline sm" href="contact.html">Собрать подробное ТЗ по 7 параметрам →</a>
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
  document.querySelectorAll('#qlObjGroup .opt-chip').forEach(b => b.classList.toggle('selected', b === btn));
}

function openQuickLeadModal(opts) {
  ensureQuickLeadModal();
  const o = opts || {};
  _qlState.source = o.source || '';
  _qlState.contextLabel = o.presetObj || o.context || '';

  const ctxEl = document.getElementById('qlContextPill');
  if (ctxEl) {
    const text = _qlState.contextLabel
      ? ('Объект / тема: ' + _qlState.contextLabel)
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
  if (formView) formView.style.display = '';
  if (okView) okView.style.display = 'none';
  if (errEl) errEl.style.display = 'none';
  if (btn) { btn.disabled = false; btn.textContent = 'Отправить заявку напрямую →'; }

  if (o.objType) {
    document.querySelectorAll('#qlObjGroup .opt-chip').forEach(b => {
      const match = (b.dataset.val || '').toLowerCase().includes(String(o.objType).toLowerCase().slice(0, 6));
      if (match) selectQuickLeadObj(b);
    });
  }

  const modal = document.getElementById('quickLeadModal');
  if (modal) modal.classList.add('open');
  setTimeout(() => {
    const c = document.getElementById('qlContact');
    if (c) c.focus();
  }, 60);
}

function closeQuickLeadModal() {
  const modal = document.getElementById('quickLeadModal');
  if (modal) modal.classList.remove('open');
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
      errEl.textContent = 'Укажите телефон, @Telegram или email, чтобы инженер мог ответить вам.';
      errEl.style.display = 'block';
    }
    if (contactEl) contactEl.focus();
    return;
  }

  if (errEl) errEl.style.display = 'none';
  if (btn) { btn.disabled = true; btn.textContent = 'Отправляю...'; }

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
    if (okTitle) okTitle.textContent = 'Заявка' + (res.id ? ' #' + res.id : '') + ' принята!';
    if (okDesc) okDesc.textContent = 'Инженер свяжется с вами по контакту: ' + clientContact + '. Если уже есть планировка или ТУ — можете дополнительно заполнить 7-шаговое ТЗ.';
    if (typeof showToast === 'function') showToast('Заявка успешно отправлена');
  } catch (e) {
    if (errEl) {
      errEl.textContent = (e && e.message) ? e.message : 'Не удалось отправить заявку. Попробуйте ещё раз.';
      errEl.style.display = 'block';
    }
    if (btn) { btn.disabled = false; btn.textContent = 'Отправить заявку напрямую →'; }
  }
}

// Explicit window exports for dynamic inline scripts
if (typeof window !== 'undefined') {
  window.initVisualEffects = initVisualEffects;
  window.refreshVisualEffects = refreshVisualEffects;
  window.toggleAccordion = toggleAccordion;
  window.isUserAuthenticated = window.isUserAuthenticated || (() => false);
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

window.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    closeMobileNav();
    closeViewer();
    closeQuickLeadModal();
    if (typeof closeCaseModal === 'function') closeCaseModal();
  }
});

document.addEventListener('click', e => {
  const dr = document.getElementById('mobileDrawer');
  if (!dr || !dr.classList.contains('open')) return;
  if (!e.target.closest('#siteHeader') || e.target.closest('#mobileDrawer a.nav-item')) {
    closeMobileNav();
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
