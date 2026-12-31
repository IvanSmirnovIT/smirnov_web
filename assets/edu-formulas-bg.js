/**
 * "Live Glass" 3D Depth-Flight Formulas Backdrop (Canvas 2D)
 * Optimized for zero main-thread stutter on page open, battery/GPU efficiency:
 * - Strict DPR cap (<= 1.5 desktop, <= 1.25 mobile)
 * - Offscreen pre-rendered blueprint grid (no per-frame grid restroking)
 * - No expensive per-particle Canvas shadowBlur software passes
 * - Complete RAF pause when tab is hidden (document.hidden), off-screen (IntersectionObserver),
 *   when #eduMainView is hidden (course/lesson view open), or when prefers-reduced-motion is active.
 */
(function initEduFormulasBg() {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  const FORMULAS = [
    { text: 'u(t) = U₀ · cos(ωt + φ)',            accent: 'ice'  },
    { text: 'Z = R + j(ωL − 1 / ωC)',             accent: 'gold' },
    { text: 'P = √3 · Uл · I · cos φ',            accent: 'gold' },
    { text: 'ΔU% = (P · L) / (γ · S · U²) · 100', accent: 'ice'  },
    { text: 'Iк⁽¹⁾ = Uф / |Zп|',                  accent: 'gold' },
    { text: 'I² · t ≤ k² · S²',                   accent: 'ice'  },
    { text: 'S² = P² + Q²',                       accent: 'ice'  },
    { text: '∑ Iₖ = 0',                           accent: 'gold' },
    { text: '∮ E · dl = −dΦв / dt',               accent: 'ice'  },
    { text: 'Uл = √3 · Uф ≈ 400 В',               accent: 'gold' },
    { text: 'Q = √3 · Uл · I · sin φ',            accent: 'ice'  },
    { text: 'THD = √(∑ Iₙ²) / I₁',                accent: 'gold' },
    { text: 'Rзу · Iа ≤ 50 В',                    accent: 'ice'  },
    { text: 'I∆n ≤ 30 мА · t ≤ 0,4 с',            accent: 'gold' }
  ];

  function smoothstep(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

  function boot() {
    const canvas = document.getElementById('eduFormulasCanvas');
    const host = document.getElementById('eduMainView');
    if (!canvas || !host) return;

    const mql = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    let reducedMotion = Boolean(mql && mql.matches);
    if (reducedMotion) return;

    const ctx = canvas.getContext('2d', { alpha: true, desynchronized: true }) || canvas.getContext('2d');
    if (!ctx) return;

    let w = 1200;
    let h = 560;
    let dpr = 1;
    let particles = [];
    let nextFormulaIdx = 0;
    let gridCache = null;

    let rafId = 0;
    let inView = true;
    let hostVisible = host.style.display !== 'none';
    let lastTs = 0;
    let resizeTimer = 0;

    function spawnParticle(initialZ) {
      const f = FORMULAS[nextFormulaIdx % FORMULAS.length];
      nextFormulaIdx++;
      const angle = (nextFormulaIdx * 2.3999632) + (Math.random() - 0.5) * 0.35;
      const radial = 0.22 + Math.random() * 0.68;
      return {
        text: f.text,
        accent: f.accent,
        nx: Math.cos(angle) * radial,
        ny: Math.sin(angle) * radial * 0.72,
        z: typeof initialZ === 'number' ? initialZ : (0.94 + Math.random() * 0.14),
        speed: 0.038 + Math.random() * 0.024,
        baseFont: 15 + Math.random() * 3.5,
        maxAlpha: 0.30 + Math.random() * 0.15
      };
    }

    function buildParticles() {
      const isMobile = w < 680;
      const count = isMobile ? 9 : 15;
      particles = [];
      for (let i = 0; i < count; i++) {
        const z = 0.14 + (i / count) * 0.86;
        particles.push(spawnParticle(z));
      }
    }

    function buildGridCache() {
      try {
        const off = document.createElement('canvas');
        off.width = Math.max(1, Math.round(w * dpr));
        off.height = Math.max(1, Math.round(h * dpr));
        const gctx = off.getContext('2d');
        if (!gctx) {
          gridCache = null;
          return;
        }
        gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const step = w < 680 ? 48 : 58;
        gctx.strokeStyle = 'rgba(130, 165, 215, 0.038)';
        gctx.lineWidth = 1;
        gctx.beginPath();
        for (let gx = (w % step) * 0.5; gx < w; gx += step) {
          gctx.moveTo(gx, 0);
          gctx.lineTo(gx, h);
        }
        for (let gy = (h % step) * 0.5; gy < h; gy += step) {
          gctx.moveTo(0, gy);
          gctx.lineTo(w, gy);
        }
        gctx.stroke();
        gridCache = off;
      } catch (_) {
        gridCache = null;
      }
    }

    function applyResize() {
      const wrap = canvas.parentElement || host;
      const nextW = wrap.clientWidth || window.innerWidth || 1200;
      const nextH = wrap.clientHeight || 520;
      if (nextW <= 0 || nextH <= 0) return;

      w = nextW;
      h = nextH;
      const isMobile = w < 680;
      // Strict DPR cap to save battery and GPU fill-rate on Retina/4K displays
      dpr = Math.min(window.devicePixelRatio || 1, isMobile ? 1.25 : 1.5);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildGridCache();
      if (!particles.length) buildParticles();
    }

    function scheduleResize() {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(applyResize, 90);
    }

    // Subtle pointer parallax (desktop only)
    let targetPx = 0;
    let targetPy = 0;
    let px = 0;
    let py = 0;
    host.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch' || !rafId) return;
      const r = host.getBoundingClientRect();
      targetPx = ((e.clientX - r.left) / Math.max(r.width, 1) - 0.5) * 2;
      targetPy = ((e.clientY - r.top) / Math.max(r.height, 1) - 0.5) * 2;
    }, { passive: true });

    function shouldAnimate() {
      return !reducedMotion && !document.hidden && inView && hostVisible;
    }

    function stopLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    function startLoop() {
      if (rafId || !shouldAnimate()) return;
      lastTs = performance.now();
      rafId = requestAnimationFrame(drawFrame);
    }

    function syncLoopState() {
      hostVisible = host.style.display !== 'none' && host.offsetParent !== null;
      if (shouldAnimate()) {
        startLoop();
      } else {
        stopLoop();
      }
    }

    function drawFrame(now) {
      rafId = 0;
      if (!shouldAnimate()) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const t = now * 0.001;
      px += (targetPx - px) * 0.04;
      py += (targetPy - py) * 0.04;

      ctx.clearRect(0, 0, w, h);

      if (gridCache) {
        ctx.drawImage(gridCache, 0, 0, w, h);
      }

      const isMobile = w < 680;
      const waveBaseY = h * 0.54;
      const waveStep = isMobile ? 22 : 18;
      for (let ph = 0; ph < 3; ph++) {
        ctx.beginPath();
        ctx.strokeStyle = ph === 0
          ? 'rgba(224, 190, 139, 0.055)'
          : (ph === 1 ? 'rgba(88, 166, 255, 0.055)' : 'rgba(63, 185, 80, 0.042)');
        ctx.lineWidth = 1;
        for (let x = 0; x <= w; x += waveStep) {
          const y = waveBaseY + Math.sin(x * 0.0085 - t * 0.62 + ph * 2.0943951) * (22 + ph * 4);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }

      const cx = w * (isMobile ? 0.5 : 0.58) - px * 16;
      const cy = h * 0.46 - py * 10;
      const spreadX = w * 0.52;
      const spreadY = h * 0.48;

      particles.sort((a, b) => b.z - a.z);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        p.z -= p.speed * dt;
        if (p.z <= 0.06) {
          particles[i] = spawnParticle(1.0);
          continue;
        }

        const persp = 0.42 / (p.z + 0.16);
        const screenX = cx + p.nx * spreadX * persp;
        const screenY = cy + p.ny * spreadY * persp;
        if (screenX < -180 || screenX > w + 180 || screenY < -60 || screenY > h + 60) continue;

        const fadeIn = smoothstep(1.0, 0.72, p.z);
        const fadeOut = 1 - smoothstep(0.36, 0.06, p.z);
        const alpha = p.maxAlpha * fadeIn * fadeOut;
        if (alpha <= 0.01) continue;

        const fontSize = Math.max(9.5, p.baseFont * persp * (isMobile ? 0.82 : 1.0));
        ctx.font = `italic 300 ${fontSize.toFixed(1)}px "Segoe UI Light", "Segoe UI", "Helvetica Neue", Arial, sans-serif`;
        ctx.fillStyle = p.accent === 'gold'
          ? `rgba(224, 190, 139, ${alpha.toFixed(3)})`
          : `rgba(130, 190, 255, ${alpha.toFixed(3)})`;
        ctx.fillText(p.text, screenX, screenY);
      }

      rafId = requestAnimationFrame(drawFrame);
    }

    applyResize();
    buildParticles();

    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(scheduleResize).observe(canvas.parentElement || host);
    } else {
      window.addEventListener('resize', scheduleResize, { passive: true });
    }

    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        inView = entries.some((en) => en.isIntersecting);
        syncLoopState();
      }, { threshold: 0.01 });
      io.observe(host);
    }

    document.addEventListener('visibilitychange', syncLoopState);

    if (typeof MutationObserver !== 'undefined') {
      new MutationObserver(syncLoopState).observe(host, {
        attributes: true,
        attributeFilter: ['style', 'class', 'hidden']
      });
    }

    if (mql) {
      const onMotionChange = (ev) => {
        reducedMotion = Boolean(ev.matches);
        if (reducedMotion) {
          stopLoop();
          canvas.classList.remove('is-ready');
        } else {
          canvas.classList.add('is-ready');
          syncLoopState();
        }
      };
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', onMotionChange);
      } else if (typeof mql.addListener === 'function') {
        mql.addListener(onMotionChange);
      }
    }

    // Defer canvas fade-in & animation start until after initial page paint
    requestAnimationFrame(() => {
      canvas.classList.add('is-ready');
      syncLoopState();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
