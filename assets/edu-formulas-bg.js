/**
 * "Live Glass" Vector Formulas Backdrop (Canvas 2D)
 * Razor-sharp, Retina-ready electrical engineering formulas drifting in 3 depth planes
 * with soft gold/ice-blue luminance, gentle fade-in/out cycles, and pointer parallax.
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
    { text: 'W = ½ · L · I²',                     accent: 'ice'  },
    { text: 'I∆n ≤ 30 мА · t ≤ 0,4 с',            accent: 'gold' }
  ];

  function boot() {
    const canvas = document.getElementById('eduFormulasCanvas');
    const host = document.getElementById('eduMainView');
    if (!canvas || !host) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const reducedMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let w = 1200;
    let h = 600;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);
    let particles = [];

    function buildParticles() {
      const isMobile = w < 680;
      const count = isMobile ? 10 : 18;
      particles = [];

      for (let i = 0; i < count; i++) {
        const f = FORMULAS[i % FORMULAS.length];
        const depth = (i % 3) / 2;
        const baseSize = isMobile ? (12 + depth * 5) : (14 + depth * 8);
        particles.push({
          text: f.text,
          accent: f.accent,
          depth,
          size: baseSize,
          x: (0.08 + ((i * 0.6180339) % 0.84)) * w,
          y: (0.10 + (((i * 0.381966) + 0.17) % 0.76)) * h,
          vx: (0.15 + depth * 0.22) * (i % 2 === 0 ? 1 : -1) * (isMobile ? 0.65 : 1),
          vy: -(0.08 + depth * 0.14),
          phase: i * 0.95,
          freq: 0.36 + (i % 4) * 0.11
        });
      }
    }

    function resize() {
      const wrap = canvas.parentElement || host;
      w = wrap.clientWidth || window.innerWidth;
      h = wrap.clientHeight || 560;
      dpr = Math.min(window.devicePixelRatio || 1, w < 680 ? 1.5 : 2);
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      buildParticles();
    }

    resize();
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(resize).observe(canvas.parentElement || host);
    } else {
      window.addEventListener('resize', resize, { passive: true });
    }

    let targetPx = 0;
    let targetPy = 0;
    let px = 0;
    let py = 0;
    host.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const r = host.getBoundingClientRect();
      targetPx = ((e.clientX - r.left) / Math.max(r.width, 1) - 0.5) * 2;
      targetPy = ((e.clientY - r.top) / Math.max(r.height, 1) - 0.5) * 2;
    }, { passive: true });

    let inView = true;
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        inView = entries.some((en) => en.isIntersecting);
      }, { threshold: 0.01 });
      io.observe(host);
    }

    let lastTs = performance.now();

    function drawFrame(now) {
      if (!reducedMotion) requestAnimationFrame(drawFrame);

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      if (!inView || document.hidden) return;

      const t = now * 0.001;
      px += (targetPx - px) * 0.05;
      py += (targetPy - py) * 0.05;

      ctx.clearRect(0, 0, w, h);

      // Subtle architectural blueprint grid
      const step = w < 680 ? 44 : 56;
      ctx.save();
      ctx.strokeStyle = 'rgba(130, 165, 215, 0.045)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let gx = (w % step) * 0.5; gx < w; gx += step) {
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, h);
      }
      for (let gy = (h % step) * 0.5; gy < h; gy += step) {
        ctx.moveTo(0, gy);
        ctx.lineTo(w, gy);
      }
      ctx.stroke();
      ctx.restore();

      // Subtle drifting 3-phase sine wave across upper background
      ctx.save();
      const baseY = h * 0.52;
      for (let ph = 0; ph < 3; ph++) {
        ctx.beginPath();
        ctx.strokeStyle = ph === 0
          ? 'rgba(224, 190, 139, 0.075)'
          : (ph === 1 ? 'rgba(88, 166, 255, 0.075)' : 'rgba(63, 185, 80, 0.055)');
        ctx.lineWidth = 1.25;
        for (let x = 0; x <= w; x += 12) {
          const y = baseY + Math.sin(x * 0.0085 - t * 0.75 + ph * (Math.PI * 2 / 3)) * (26 + ph * 4);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();

      // Render drifting glass-etched formulas
      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!reducedMotion) {
          p.x += p.vx * dt * 18;
          p.y += p.vy * dt * 14;
          if (p.x < -160) p.x = w + 120;
          if (p.x > w + 160) p.x = -120;
          if (p.y < -40) p.y = h + 30;
          if (p.y > h + 40) p.y = -30;
        }

        const wave = 0.5 + 0.5 * Math.sin(t * p.freq + p.phase);
        const alpha = (0.18 + p.depth * 0.26) * (0.5 + 0.5 * wave);

        const drawX = p.x - px * (8 + p.depth * 18);
        const drawY = p.y - py * (5 + p.depth * 12);

        ctx.save();
        ctx.font = `italic 500 ${p.size}px Georgia, "Times New Roman", serif`;
        ctx.textBaseline = 'middle';

        const isGold = p.accent === 'gold';
        ctx.fillStyle = isGold
          ? `rgba(224, 190, 139, ${alpha})`
          : `rgba(120, 184, 255, ${alpha})`;

        if (p.depth >= 0.5) {
          ctx.shadowColor = isGold
            ? `rgba(200, 162, 106, ${alpha * 0.78})`
            : `rgba(88, 166, 255, ${alpha * 0.78})`;
          ctx.shadowBlur = 14;
        }

        ctx.fillText(p.text, drawX, drawY);
        ctx.restore();
      }
    }

    canvas.classList.add('is-ready');
    requestAnimationFrame(drawFrame);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
