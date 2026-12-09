/**
 * "Live Glass" 3D Depth-Flight Formulas Backdrop (Canvas 2D)
 * Formulas emerge from deep space, slowly approach in 3D perspective,
 * and dissolve into translucent mist using a thin, graceful font.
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

  function smoothstep(e0, e1, x) {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  }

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
    let nextFormulaIdx = 0;

    function spawnParticle(initialZ) {
      const f = FORMULAS[nextFormulaIdx % FORMULAS.length];
      nextFormulaIdx++;

      // Normalized direction away from vanishing center, avoiding dead center overlap
      const angle = (nextFormulaIdx * 2.3999632) + (Math.random() - 0.5) * 0.35;
      const radial = 0.22 + Math.random() * 0.68;
      return {
        text: f.text,
        accent: f.accent,
        nx: Math.cos(angle) * radial,
        ny: Math.sin(angle) * radial * 0.72,
        z: typeof initialZ === 'number' ? initialZ : (0.94 + Math.random() * 0.14),
        speed: 0.042 + Math.random() * 0.026, // Slow, calm approach
        baseFont: 15 + Math.random() * 4,
        maxAlpha: 0.32 + Math.random() * 0.16
      };
    }

    function buildParticles() {
      const isMobile = w < 680;
      const count = isMobile ? 11 : 18;
      particles = [];
      for (let i = 0; i < count; i++) {
        // Stagger initial depths evenly from far (1.0) to near (0.14)
        const z = 0.14 + (i / count) * 0.86;
        particles.push(spawnParticle(z));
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

    // Subtle pointer parallax (desktop)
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
      px += (targetPx - px) * 0.04;
      py += (targetPy - py) * 0.04;

      ctx.clearRect(0, 0, w, h);

      // Subtle architectural blueprint grid
      const isMobile = w < 680;
      const step = isMobile ? 44 : 56;
      ctx.save();
      ctx.strokeStyle = 'rgba(130, 165, 215, 0.04)';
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

      // Subtle drifting 3-phase sine wave
      ctx.save();
      const waveBaseY = h * 0.54;
      for (let ph = 0; ph < 3; ph++) {
        ctx.beginPath();
        ctx.strokeStyle = ph === 0
          ? 'rgba(224, 190, 139, 0.06)'
          : (ph === 1 ? 'rgba(88, 166, 255, 0.06)' : 'rgba(63, 185, 80, 0.045)');
        ctx.lineWidth = 1;
        for (let x = 0; x <= w; x += 14) {
          const y = waveBaseY + Math.sin(x * 0.0085 - t * 0.65 + ph * (Math.PI * 2 / 3)) * (24 + ph * 4);
          if (x === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      }
      ctx.restore();

      // Vanishing center slightly right on desktop to frame hero cleanly
      const cx = w * (isMobile ? 0.5 : 0.58) - px * 18;
      const cy = h * 0.46 - py * 12;
      const spreadX = w * 0.52;
      const spreadY = h * 0.48;

      // Sort far-to-near for clean translucency layering
      particles.sort((a, b) => b.z - a.z);

      for (let i = 0; i < particles.length; i++) {
        const p = particles[i];
        if (!reducedMotion) {
          p.z -= p.speed * dt;
          if (p.z <= 0.06) {
            particles[i] = spawnParticle(1.0);
            continue;
          }
        }

        // Perspective projection: grows smoothly as z -> 0
        const persp = 0.42 / (p.z + 0.16);
        const screenX = cx + p.nx * spreadX * persp;
        const screenY = cy + p.ny * spreadY * persp;
        const fontSize = Math.max(9, p.baseFont * persp * (isMobile ? 0.82 : 1.0));

        // Slow emergence from deep mist (z: 1.0 -> 0.72) and slow dissolve near viewer (z: 0.36 -> 0.06)
        const fadeIn = smoothstep(1.0, 0.72, p.z);
        const fadeOut = 1 - smoothstep(0.36, 0.06, p.z);
        const alpha = p.maxAlpha * fadeIn * fadeOut;

        if (alpha <= 0.008) continue;

        ctx.save();
        // Thin, graceful font for numerals and math symbols
        ctx.font = `italic 300 ${fontSize.toFixed(1)}px "Segoe UI Light", "Helvetica Neue", "Roboto", "Arial", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        const isGold = p.accent === 'gold';
        ctx.fillStyle = isGold
          ? `rgba(224, 190, 139, ${alpha})`
          : `rgba(130, 190, 255, ${alpha})`;

        if (p.z < 0.65) {
          ctx.shadowColor = isGold
            ? `rgba(200, 162, 106, ${alpha * 0.7})`
            : `rgba(88, 166, 255, ${alpha * 0.7})`;
          ctx.shadowBlur = 12 * (1 - p.z);
        }

        ctx.fillText(p.text, screenX, screenY);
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
