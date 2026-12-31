/**
 * 3D BIM Engineering Walkthrough & Proof Viewer (Three.js + GLTFLoader)
 * Supports both ambient hero backdrops (practice.html) and interactive funnel
 * inspection stages (index.html) with:
 *  - Loading skeleton & byte-progress indicator
 *  - Strict render loop pause off-screen (IntersectionObserver + visibilitychange)
 *  - Capped devicePixelRatio (<= 1.75 desktop, <= 1.25 mobile) for GPU efficiency
 *  - Graceful WebGL / network / reduced-motion fallback
 *  - Interactive camera presets (auto walkthrough, BIM wireframe, ВРУ, 1ЩР, 2ЩР)
 */

const PANELS = [
  {
    key: 'vru',
    name: 'ВРУ 0,4 кВ',
    meta: 'Вводно-распределительное устройство · разделение PEN, УЗИП I+II, АВР',
    pos: [-5.71, 4.24, 7.45],
    size: [0.55, 0.85, 0.70]
  },
  {
    key: '1sr',
    name: '1ЩР · 1-й этаж',
    meta: 'Распределительный щит 1-го этажа · баланс фаз, дифзащита тип A, линии СС',
    pos: [-9.15, 4.35, -1.55],
    size: [0.95, 0.95, 0.75]
  },
  {
    key: '2sr',
    name: '2ЩР · 2-й этаж',
    meta: 'Распределительный щит 2-го этажа · климат, свет DALI, неотключаемые группы',
    pos: [-9.02, 7.79, -1.94],
    size: [0.75, 0.85, 0.58]
  }
];

const CYCLE_SEC = 62.0;
const MAX_DPR_DESKTOP = 1.75;
const MAX_DPR_MOBILE = 1.25;
const LOAD_TIMEOUT_MS = 16000;
const ESTIMATED_GLB_BYTES = 1850000;

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function smootherstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function pulseBell(t, start, end) {
  if (t <= start || t >= end) return 0;
  const u = (t - start) / (end - start);
  return Math.sin(u * Math.PI);
}

function checkWebGLSupport() {
  if (typeof window === 'undefined' || !window.WebGLRenderingContext) return false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('experimental-webgl');
    return Boolean(gl);
  } catch (_) {
    return false;
  }
}

async function loadThreeModules() {
  const sources = [
    {
      three: 'https://esm.sh/three@0.170.0',
      gltf: 'https://esm.sh/three@0.170.0/examples/jsm/loaders/GLTFLoader.js'
    },
    {
      three: 'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm',
      gltf: 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/loaders/GLTFLoader.js/+esm'
    }
  ];

  let lastErr = null;
  for (const src of sources) {
    try {
      const [THREE, gltfMod] = await Promise.all([
        import(src.three),
        import(src.gltf)
      ]);
      return { THREE, GLTFLoader: gltfMod.GLTFLoader };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Failed to load Three.js modules');
}

function ensureAmbientSkeleton(heroSection, bgWrap) {
  if (heroSection.querySelector('[data-bim-skeleton]')) {
    return heroSection.querySelector('[data-bim-skeleton]');
  }
  const badge = document.createElement('div');
  badge.setAttribute('data-bim-skeleton', 'ambient');
  badge.setAttribute('aria-hidden', 'true');
  badge.style.cssText = [
    'position:absolute',
    'right:18px',
    'bottom:16px',
    'z-index:2',
    'display:inline-flex',
    'align-items:center',
    'gap:8px',
    'padding:5px 11px',
    'border-radius:999px',
    'background:rgba(8,10,15,0.78)',
    'border:1px solid rgba(200,162,106,0.28)',
    'font-family:Consolas,monospace',
    'font-size:10px',
    'letter-spacing:0.08em',
    'text-transform:uppercase',
    'color:#9BA4B5',
    'pointer-events:none',
    'transition:opacity 0.4s ease'
  ].join(';');
  badge.innerHTML = '<span data-bim-status-text>Загрузка 3D BIM…</span>';
  bgWrap.appendChild(badge);
  return badge;
}

function describePhase(t, presetMode) {
  if (presetMode === 'wireframe') {
    return 'Каркас BIM LOD 350 · Трассы 0,4 кВ, ЭУИ и щитовые узлы без коллизий с ОВ/ВК';
  }
  if (presetMode === 'vru') return PANELS[0].name + ' — ' + PANELS[0].meta;
  if (presetMode === '1sr') return PANELS[1].name + ' — ' + PANELS[1].meta;
  if (presetMode === '2sr') return PANELS[2].name + ' — ' + PANELS[2].meta;

  if (t < 5.0) return 'Общий архитектурный контур объекта (Autodesk Revit MEP)';
  if (t < 9.5) return 'Переход в прозрачный BIM-каркас: проверка внутренних инженерных трасс';
  if (t < 15.2) return 'Слой кабеленесущих систем и линий 0,4 кВ (проверка пересечений с ОВ/ВК)';
  if (t < 19.8) return 'Слой конечных устройств, светильников и привязок ЭУИ';
  if (t < 24.5) return 'Узлы распределения 0,4 кВ: расположение щитовых ниш в 3D-модели';
  if (t < 34.0) return PANELS[0].name + ' — ' + PANELS[0].meta;
  if (t < 43.0) return PANELS[1].name + ' — ' + PANELS[1].meta;
  if (t < 51.5) return PANELS[2].name + ' — ' + PANELS[2].meta;
  return 'Сводная BIM-координация модели · Выгрузка кабельного журнала и СО ГОСТ 21.110';
}

async function initHeroBim3D(heroSection) {
  if (!heroSection || heroSection.dataset.hero3dInit === '1') return;
  heroSection.dataset.hero3dInit = '1';

  const bgWrap = heroSection.querySelector('.hero3d-bg');
  const modelUrl = heroSection.dataset.model || 'assets/models/novogorsk_exploded.glb';
  if (!bgWrap) return;

  const skeletonEl = ensureAmbientSkeleton(heroSection, bgWrap);
  const statusTextEl = heroSection.querySelector('[data-bim-status-text]');
  const progressBarEl = heroSection.querySelector('[data-bim-progress-bar]');
  const telemetryEl = heroSection.querySelector('[data-bim-telemetry]');
  const fallbackEl = heroSection.querySelector('[data-bim-fallback]');
  const pauseBtn = heroSection.querySelector('[data-bim-toggle-pause]');
  const presetBtns = Array.from(heroSection.querySelectorAll('[data-bim-preset]'));
  const isCenteredStage = heroSection.dataset.bimCentered === 'true';
  const reducedMotion = Boolean(
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );

  function setStatus(msg, pct) {
    if (statusTextEl && msg) statusTextEl.textContent = msg;
    if (progressBarEl && typeof pct === 'number') {
      progressBarEl.style.width = Math.max(4, Math.min(100, pct)) + '%';
    }
  }

  function activateFallback(reason) {
    heroSection.classList.remove('hero3d-loading');
    heroSection.classList.add('hero3d-fallback');
    if (skeletonEl) {
      skeletonEl.style.opacity = '0';
      setTimeout(() => {
        if (skeletonEl.getAttribute('data-bim-skeleton') === 'ambient' && skeletonEl.parentNode) {
          skeletonEl.parentNode.removeChild(skeletonEl);
        } else if (skeletonEl) {
          skeletonEl.style.display = 'none';
        }
      }, 360);
    }
    if (fallbackEl) {
      fallbackEl.hidden = false;
      fallbackEl.removeAttribute('aria-hidden');
    }
    if (telemetryEl && reason) {
      telemetryEl.textContent = reason;
    }
    setStatus(reason || 'Схема BIM-модели', 100);
  }

  heroSection.classList.add('hero3d-loading');

  if (window.location.protocol === 'file:' || !checkWebGLSupport()) {
    activateFallback('Статическая схема BIM LOD 350 (WebGL отключён на устройстве)');
    return;
  }

  setStatus('Инициализация 3D-ядра BIM…', 12);

  let renderer = null;
  try {
    const { THREE, GLTFLoader } = await loadThreeModules();
    setStatus('Загрузка BIM-модели (.GLB)…', 24);

    const scene = new THREE.Scene();
    const width = Math.max(1, bgWrap.clientWidth || window.innerWidth);
    const height = Math.max(1, bgWrap.clientHeight || 540);
    const isMobileViewport = window.innerWidth <= 768;

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.15, 400);
    renderer = new THREE.WebGLRenderer({
      antialias: !isMobileViewport,
      alpha: true,
      powerPreference: 'high-performance'
    });

    const initialDpr = Math.min(
      window.devicePixelRatio || 1,
      isMobileViewport ? MAX_DPR_MOBILE : MAX_DPR_DESKTOP
    );
    renderer.setPixelRatio(initialDpr);
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.16;
    renderer.domElement.className = 'hero3d-canvas';
    bgWrap.appendChild(renderer.domElement);

    // Lighting setup
    const hemi = new THREE.HemisphereLight(0xdbe8ff, 0x101622, 1.08);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.72);
    keyLight.position.set(28, 44, 24);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x58a6ff, 1.15);
    rimLight.position.set(-34, 22, -26);
    scene.add(rimLight);

    const accentLight = new THREE.DirectionalLight(0xc8a26a, 0.65);
    accentLight.position.set(16, -10, -28);
    scene.add(accentLight);

    const panelLight = new THREE.PointLight(0xffcf7a, 0, 9.5, 1.6);
    scene.add(panelLight);

    // Blueprint ground grid
    const grid = new THREE.GridHelper(68, 34, 0x354764, 0x161f2f);
    grid.position.y = -0.06;
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.28;
    });
    scene.add(grid);

    // Golden 3D switchboard highlight beacon
    const beaconGroup = new THREE.Group();
    const boxGeo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
    const boxMat = new THREE.LineBasicMaterial({
      color: 0xffd27d,
      transparent: true,
      opacity: 0
    });
    const beaconBox = new THREE.LineSegments(boxGeo, boxMat);
    beaconGroup.add(beaconBox);

    const ringGeo = new THREE.RingGeometry(0.62, 0.72, 48);
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xe0be8b,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const beaconRing = new THREE.Mesh(ringGeo, ringMat);
    beaconRing.rotation.x = Math.PI / 2;
    beaconGroup.add(beaconRing);

    const glowGeo = new THREE.SphereGeometry(0.45, 20, 20);
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffcf7a,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const beaconGlow = new THREE.Mesh(glowGeo, glowMat);
    beaconGroup.add(beaconGlow);
    scene.add(beaconGroup);

    const archFillMats = [];
    const archEdgeMat = new THREE.LineBasicMaterial({
      color: 0x86aedc,
      transparent: true,
      opacity: 0.24
    });
    const conduitMats = [];
    const deviceMats = [];
    const equipMats = [];

    // State & lifecycle flags
    let modelReady = false;
    let inView = true;
    let userPaused = reducedMotion;
    let contextLost = false;
    let presetMode = 'auto';
    let presetOrbitTime = 0;
    let dragAzimuth = 0;
    let isDragging = false;
    let dragStartX = 0;
    let dragBaseAzimuth = 0;
    let rafId = 0;
    let elapsed = isCenteredStage ? 7.2 : 0;
    let lastTs = performance.now();
    let lastTelemetryBucket = '';

    // Subtle mouse parallax + drag-to-orbit on interactive stage
    let targetMouseX = 0;
    let targetMouseY = 0;
    let mouseX = 0;
    let mouseY = 0;

    heroSection.addEventListener('pointermove', (e) => {
      if (isDragging) {
        const dx = e.clientX - dragStartX;
        dragAzimuth = dragBaseAzimuth - dx * 0.0065;
        if (userPaused && modelReady) renderSingleFrame();
        return;
      }
      if (e.pointerType === 'touch') return;
      const r = heroSection.getBoundingClientRect();
      targetMouseX = ((e.clientX - r.left) / Math.max(r.width, 1) - 0.5) * 2;
      targetMouseY = ((e.clientY - r.top) / Math.max(r.height, 1) - 0.5) * 2;
    }, { passive: true });

    const interactiveSurface = heroSection.querySelector('[data-bim-interactive-stage]');
    if (interactiveSurface) {
      interactiveSurface.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 && e.pointerType === 'mouse') return;
        if (e.target && e.target.closest('button, a')) return;
        isDragging = true;
        dragStartX = e.clientX;
        dragBaseAzimuth = dragAzimuth;
        interactiveSurface.classList.add('is-dragging');
      }, { passive: true });

      const endDrag = () => {
        if (!isDragging) return;
        isDragging = false;
        interactiveSurface.classList.remove('is-dragging');
      };
      window.addEventListener('pointerup', endDrag, { passive: true });
      window.addEventListener('pointercancel', endDrag, { passive: true });
    }

    renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      contextLost = true;
      stopLoop();
      activateFallback('Графический контекст WebGL приостановлен — показана схема BIM');
    });

    renderer.domElement.addEventListener('webglcontextrestored', () => {
      contextLost = false;
      heroSection.classList.remove('hero3d-fallback');
      if (fallbackEl) fallbackEl.hidden = true;
      syncLoopState();
    });

    const camPos = new THREE.Vector3();
    const camLook = new THREE.Vector3();
    const curPos = new THREE.Vector3(28.5, 19.5, 17.5);
    const curLook = new THREE.Vector3(isCenteredStage ? -3.5 : -2.5, 4.2, 0);

    function orbitPoint(angle, radius, heightVal, out) {
      const a = angle + dragAzimuth;
      out.set(Math.cos(a) * radius, heightVal, Math.sin(a) * radius);
      return out;
    }

    function panelOrbitPoint(center, angle, radius, dy, out) {
      const a = angle + dragAzimuth;
      out.set(
        center.x + Math.cos(a) * radius,
        center.y + dy,
        center.z + Math.sin(a) * radius
      );
      return out;
    }

    const pVru = new THREE.Vector3(...PANELS[0].pos);
    const p1sr = new THREE.Vector3(...PANELS[1].pos);
    const p2sr = new THREE.Vector3(...PANELS[2].pos);

    const vTmpA = new THREE.Vector3();
    const vTmpB = new THREE.Vector3();
    const vLookA = new THREE.Vector3();
    const vLookB = new THREE.Vector3();

    function evaluateScenario(t) {
      const isDesktop = window.innerWidth > 960;
      const frameOffsetX = isCenteredStage ? -3.2 : (isDesktop ? -2.8 : 0);

      let wallOpacity = 0.94;
      let edgeOpacity = 0.22;
      let activePanelIdx = -1;
      let panelFocusStrength = 0;

      if (presetMode !== 'auto') {
        // Focused engineering inspection mode
        wallOpacity = 0.045;
        edgeOpacity = 0.54;

        for (let i = 0; i < archFillMats.length; i++) {
          archFillMats[i].opacity = wallOpacity;
          archFillMats[i].depthWrite = false;
        }
        archEdgeMat.opacity = edgeOpacity;

        for (let i = 0; i < conduitMats.length; i++) conduitMats[i].emissiveIntensity = 1.05;
        for (let i = 0; i < deviceMats.length; i++) deviceMats[i].emissiveIntensity = 0.95;
        for (let i = 0; i < equipMats.length; i++) equipMats[i].emissiveIntensity = 1.35;

        const slowAngle = presetOrbitTime * 0.24;
        if (presetMode === 'wireframe') {
          orbitPoint(1.25 + slowAngle, 22.0, 12.8, camPos);
          camLook.set(-4.2, 4.8, 0.2);
        } else if (presetMode === 'vru') {
          activePanelIdx = 0;
          panelFocusStrength = 1.0;
          panelOrbitPoint(pVru, 0.95 + slowAngle * 1.1, 3.15, 0.62, camPos);
          camLook.copy(pVru);
        } else if (presetMode === '1sr') {
          activePanelIdx = 1;
          panelFocusStrength = 1.0;
          panelOrbitPoint(p1sr, 0.65 + slowAngle * 1.1, 3.15, 0.58, camPos);
          camLook.copy(p1sr);
        } else if (presetMode === '2sr') {
          activePanelIdx = 2;
          panelFocusStrength = 1.0;
          panelOrbitPoint(p2sr, 0.95 + slowAngle * 1.1, 3.05, 0.58, camPos);
          camLook.copy(p2sr);
        }
      } else {
        // Automatic 62s BIM walkthrough choreography
        if (t < 5.0) {
          wallOpacity = 0.94;
          edgeOpacity = 0.22;
        } else if (t < 9.5) {
          const k = smootherstep(5.0, 9.5, t);
          wallOpacity = lerp(0.94, 0.045, k);
          edgeOpacity = lerp(0.22, 0.52, k);
        } else if (t < 57.0) {
          wallOpacity = 0.045;
          edgeOpacity = 0.52;
        } else {
          const k = smootherstep(57.0, 62.0, t);
          wallOpacity = lerp(0.045, 0.94, k);
          edgeOpacity = lerp(0.52, 0.22, k);
        }

        const wallsSolid = wallOpacity > 0.55;
        for (let i = 0; i < archFillMats.length; i++) {
          archFillMats[i].opacity = wallOpacity;
          archFillMats[i].depthWrite = wallsSolid;
        }
        archEdgeMat.opacity = edgeOpacity;

        const baseGlow = lerp(0.22, 0.62, 1 - clamp01((wallOpacity - 0.045) / 0.895));
        const conduitPulse = pulseBell(t, 10.5, 15.2);
        const devicePulse = pulseBell(t, 15.0, 19.8);
        const equipOrbitPulse = pulseBell(t, 19.5, 24.8);
        const equipWalkthroughBoost = smootherstep(24.5, 26.5, t) * (1 - smootherstep(50.5, 52.5, t));

        const cEm = baseGlow + conduitPulse * 0.95;
        const dEm = baseGlow + devicePulse * 1.05;
        const eEm = baseGlow + 0.15 + equipOrbitPulse * 1.05 + equipWalkthroughBoost * 0.95;

        for (let i = 0; i < conduitMats.length; i++) conduitMats[i].emissiveIntensity = cEm;
        for (let i = 0; i < deviceMats.length; i++) deviceMats[i].emissiveIntensity = dEm;
        for (let i = 0; i < equipMats.length; i++) equipMats[i].emissiveIntensity = eEm;

        if (t < 9.5) {
          const u = t / 9.5;
          const angle = lerp(0.55, 0.95, u);
          const radius = lerp(33.5, 29.5, smootherstep(5.0, 9.5, t));
          const h = lerp(19.5, 17.5, smootherstep(5.0, 9.5, t));
          orbitPoint(angle, radius, h, camPos);
          camLook.set(frameOffsetX, 4.2, 0);
        } else if (t < 24.5) {
          const u = (t - 9.5) / 15.0;
          const zoomK = smootherstep(0.0, 0.28, u);
          const angle = lerp(0.95, 4.65, u);
          const radius = lerp(29.5, 21.5, zoomK) + Math.sin(u * Math.PI * 2) * 1.1;
          const h = lerp(17.5, 12.2, zoomK) + Math.sin(u * Math.PI) * 1.4;
          orbitPoint(angle, radius, h, camPos);
          camLook.set(frameOffsetX * 0.75, lerp(4.2, 4.8, zoomK), 0);
        } else if (t < 34.0) {
          const u = (t - 24.5) / 9.5;
          orbitPoint(4.65, 21.5, 12.2, vTmpA);
          const orbAngle = lerp(0.75, 0.75 + Math.PI * 1.85, smootherstep(0.18, 1.0, u));
          const orbR = lerp(4.2, 3.1, smootherstep(0.0, 0.45, u));
          const orbDy = 0.65 + Math.sin(u * Math.PI) * 0.35;
          panelOrbitPoint(pVru, orbAngle, orbR, orbDy, vTmpB);
          camPos.lerpVectors(vTmpA, vTmpB, smootherstep(0.0, 0.48, u));
          vLookA.set(frameOffsetX * 0.75, 4.8, 0);
          camLook.lerpVectors(vLookA, pVru, smootherstep(0.0, 0.38, u));
          activePanelIdx = 0;
          panelFocusStrength = pulseBell(t, 26.2, 33.8);
        } else if (t < 43.0) {
          const u = (t - 34.0) / 9.0;
          panelOrbitPoint(pVru, 0.75 + Math.PI * 1.85, 3.1, 0.65, vTmpA);
          const orbAngle = lerp(0.45, 0.45 + Math.PI * 1.35, smootherstep(0.25, 1.0, u));
          panelOrbitPoint(p1sr, orbAngle, 3.1, 0.6 + Math.sin(u * Math.PI) * 0.25, vTmpB);
          camPos.lerpVectors(vTmpA, vTmpB, smootherstep(0.0, 0.55, u));
          camLook.lerpVectors(pVru, p1sr, smootherstep(0.05, 0.48, u));
          activePanelIdx = 1;
          panelFocusStrength = pulseBell(t, 35.8, 42.8);
        } else if (t < 51.5) {
          const u = (t - 43.0) / 8.5;
          panelOrbitPoint(p1sr, 0.45 + Math.PI * 1.35, 3.1, 0.6, vTmpA);
          const orbAngle = lerp(0.8, 0.8 + Math.PI * 1.25, smootherstep(0.22, 1.0, u));
          panelOrbitPoint(p2sr, orbAngle, 3.0, 0.6 + Math.sin(u * Math.PI) * 0.2, vTmpB);
          camPos.lerpVectors(vTmpA, vTmpB, smootherstep(0.0, 0.55, u));
          camLook.lerpVectors(p1sr, p2sr, smootherstep(0.05, 0.48, u));
          activePanelIdx = 2;
          panelFocusStrength = pulseBell(t, 44.6, 51.2);
        } else {
          const u = (t - 51.5) / 10.5;
          const k = smootherstep(0, 1, u);
          panelOrbitPoint(p2sr, 0.8 + Math.PI * 1.25, 3.0, 0.6, vTmpA);
          const endAngle = 0.55 + Math.PI * 2;
          const startAngle = 5.1;
          const curAngle = lerp(startAngle, endAngle, k);
          orbitPoint(curAngle, lerp(16.0, 33.5, k), lerp(11.0, 19.5, k), vTmpB);
          camPos.lerpVectors(vTmpA, vTmpB, smootherstep(0, 0.72, u));
          vLookB.set(frameOffsetX, 4.2, 0);
          camLook.lerpVectors(p2sr, vLookB, smootherstep(0, 0.65, u));
        }
      }

      if (activePanelIdx >= 0 && panelFocusStrength > 0.01) {
        const p = PANELS[activePanelIdx];
        const pulse = 0.85 + 0.15 * Math.sin((t + presetOrbitTime) * 5.2);
        beaconGroup.visible = true;
        beaconGroup.position.set(p.pos[0], p.pos[1], p.pos[2]);
        beaconBox.scale.set(p.size[0] * 1.35, p.size[1] * 1.25, p.size[2] * 1.35);
        boxMat.opacity = panelFocusStrength * 0.88 * pulse;
        const rScale = 1.0 + 0.25 * Math.sin((t + presetOrbitTime) * 3.4);
        beaconRing.scale.set(rScale, rScale, 1);
        beaconRing.rotation.z = (t + presetOrbitTime) * 0.9;
        ringMat.opacity = panelFocusStrength * 0.62;
        glowMat.opacity = panelFocusStrength * 0.22 * pulse;
        panelLight.position.set(p.pos[0] + 0.8, p.pos[1] + 0.6, p.pos[2] + 0.8);
        panelLight.intensity = panelFocusStrength * 4.2 * pulse;
      } else {
        beaconGroup.visible = false;
        panelLight.intensity = 0;
      }

      if (telemetryEl) {
        const nextText = describePhase(t, presetMode);
        if (nextText !== lastTelemetryBucket) {
          lastTelemetryBucket = nextText;
          telemetryEl.textContent = nextText;
        }
      }
    }

    function renderSingleFrame() {
      if (!modelReady || contextLost) return;
      evaluateScenario(elapsed);
      curPos.copy(camPos);
      curLook.copy(camLook);
      camera.position.set(curPos.x, curPos.y, curPos.z);
      camera.lookAt(curLook);
      renderer.render(scene, camera);
    }

    function shouldAnimate() {
      return modelReady && inView && !document.hidden && !userPaused && !contextLost;
    }

    function stopLoop() {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
    }

    function syncLoopState() {
      if (shouldAnimate()) {
        if (!rafId) {
          lastTs = performance.now();
          rafId = requestAnimationFrame(tick);
        }
      } else {
        stopLoop();
      }
    }

    function tick(now) {
      rafId = 0;
      if (!shouldAnimate()) return;

      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      if (presetMode === 'auto') {
        elapsed = (elapsed + dt) % CYCLE_SEC;
      } else {
        presetOrbitTime += dt;
      }

      const mouseAlpha = 1 - Math.exp(-2.4 * dt);
      const camAlpha = 1 - Math.exp(-3.2 * dt);

      mouseX += (targetMouseX - mouseX) * mouseAlpha;
      mouseY += (targetMouseY - mouseY) * mouseAlpha;

      evaluateScenario(elapsed);

      curPos.lerp(camPos, camAlpha);
      curLook.lerp(camLook, camAlpha);

      camera.position.set(
        curPos.x + mouseX * 0.75,
        curPos.y - mouseY * 0.45,
        curPos.z
      );
      camera.lookAt(curLook);

      renderer.render(scene, camera);
      rafId = requestAnimationFrame(tick);
    }

    // Bind preset & pause controls if present
    function updateControlButtons() {
      presetBtns.forEach((btn) => {
        const key = btn.getAttribute('data-bim-preset');
        const active = key === presetMode;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      if (pauseBtn) {
        pauseBtn.textContent = userPaused ? '▶ Продолжить обход' : '❚❚ Пауза 3D';
        pauseBtn.setAttribute('aria-pressed', userPaused ? 'true' : 'false');
      }
    }

    presetBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.getAttribute('data-bim-preset') || 'auto';
        presetMode = nextMode;
        presetOrbitTime = 0;
        dragAzimuth = 0;
        if (nextMode === 'auto' && elapsed < 5.5) elapsed = 6.5;
        updateControlButtons();
        if (userPaused) {
          renderSingleFrame();
        } else {
          syncLoopState();
        }
      });
    });

    if (pauseBtn) {
      pauseBtn.addEventListener('click', () => {
        userPaused = !userPaused;
        updateControlButtons();
        if (userPaused) {
          stopLoop();
        } else {
          syncLoopState();
        }
      });
    }

    updateControlButtons();

    // Off-screen & hidden-tab rendering pause
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        inView = entries.some((en) => en.isIntersecting);
        syncLoopState();
      }, { threshold: 0.02 });
      io.observe(heroSection);
    }

    document.addEventListener('visibilitychange', () => {
      syncLoopState();
    });

    // Resize handling with strict DPR cap
    const handleResize = () => {
      const w = Math.max(1, bgWrap.clientWidth || window.innerWidth);
      const h = Math.max(1, bgWrap.clientHeight || 540);
      const mobileNow = window.innerWidth <= 768;
      const dpr = Math.min(
        window.devicePixelRatio || 1,
        mobileNow ? MAX_DPR_MOBILE : MAX_DPR_DESKTOP
      );
      renderer.setPixelRatio(dpr);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      if (modelReady && !rafId) renderSingleFrame();
    };

    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(handleResize).observe(bgWrap);
    } else {
      window.addEventListener('resize', handleResize, { passive: true });
    }

    // Load GLB model with progress & timeout protection
    let settled = false;
    const loadWatchdog = setTimeout(() => {
      if (!settled) {
        settled = true;
        stopLoop();
        activateFallback('Превышено время ожидания 3D-модели — показана инженерная схема BIM');
      }
    }, LOAD_TIMEOUT_MS);

    const loader = new GLTFLoader();
    loader.load(
      modelUrl,
      (gltf) => {
        if (settled) return;
        settled = true;
        clearTimeout(loadWatchdog);

        const model = gltf.scene;
        scene.add(model);

        model.traverse((obj) => {
          if (!obj.isMesh || !obj.geometry) return;
          if (!obj.geometry.attributes.normal) {
            obj.geometry.computeVertexNormals();
          }

          const nodeName = obj.name || (obj.parent ? obj.parent.name : '');
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];

          mats.forEach((m) => {
            if (!m) return;
            m.flatShading = true;
            m.side = THREE.DoubleSide;

            if (nodeName === 'layer_arch_shell') {
              m.transparent = true;
              m.opacity = 0.94;
              m.depthWrite = true;
              m.color.setHex(0x3a4659);
              m.roughness = 0.82;
              m.metalness = 0.12;
              archFillMats.push(m);
            } else if (nodeName === 'layer_conduits') {
              m.color.setHex(0x58a6ff);
              m.emissive = new THREE.Color(0x1f6feb);
              m.emissiveIntensity = 0.35;
              conduitMats.push(m);
            } else if (nodeName === 'layer_devices') {
              m.color.setHex(0x3fb950);
              m.emissive = new THREE.Color(0x1f7a38);
              m.emissiveIntensity = 0.35;
              deviceMats.push(m);
            } else if (nodeName === 'layer_equipment') {
              m.color.setHex(0xe0be8b);
              m.emissive = new THREE.Color(0xc8a26a);
              m.emissiveIntensity = 0.45;
              equipMats.push(m);
            }
            m.needsUpdate = true;
          });

          if (nodeName === 'layer_arch_shell') {
            try {
              const edges = new THREE.EdgesGeometry(obj.geometry, 24);
              const lines = new THREE.LineSegments(edges, archEdgeMat);
              obj.add(lines);
            } catch (_) {}
          }
        });

        modelReady = true;
        setStatus('BIM LOD 350 · Модель активна', 100);
        heroSection.classList.remove('hero3d-loading');
        heroSection.classList.add('hero3d-ready');

        if (skeletonEl) {
          skeletonEl.style.opacity = '0';
          setTimeout(() => {
            if (skeletonEl.getAttribute('data-bim-skeleton') === 'ambient' && skeletonEl.parentNode) {
              skeletonEl.parentNode.removeChild(skeletonEl);
            } else if (skeletonEl) {
              skeletonEl.style.display = 'none';
            }
          }, 420);
        }

        renderSingleFrame();
        syncLoopState();
      },
      (xhr) => {
        if (settled) return;
        let pct = 55;
        if (xhr && xhr.lengthComputable && xhr.total > 0) {
          pct = 24 + Math.round((xhr.loaded / xhr.total) * 74);
        } else if (xhr && xhr.loaded > 0) {
          pct = 24 + Math.min(72, Math.round((xhr.loaded / ESTIMATED_GLB_BYTES) * 72));
        }
        setStatus('Загрузка BIM-модели (.GLB) · ' + Math.min(99, pct) + '%', pct);
      },
      (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(loadWatchdog);
        console.warn('BIM 3D GLB fallback:', err);
        stopLoop();
        activateFallback('Резервная схема BIM-модели (файл .GLB недоступен)');
      }
    );
  } catch (e) {
    console.warn('BIM 3D viewer fallback:', e);
    if (renderer && renderer.domElement && renderer.domElement.parentNode) {
      renderer.domElement.parentNode.removeChild(renderer.domElement);
    }
    activateFallback('Статическая схема BIM LOD 350 (3D-рендеринг недоступен)');
  }
}

function bootHeroBim3D() {
  const targets = Array.from(document.querySelectorAll('[data-hero-bim-3d]'));
  if (!targets.length) return;

  targets.forEach((section) => {
    const lazy = section.dataset.bimLazy === 'true';
    if (!lazy || !('IntersectionObserver' in window)) {
      initHeroBim3D(section);
      return;
    }
    const bootIo = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting)) {
        bootIo.disconnect();
        initHeroBim3D(section);
      }
    }, { rootMargin: '360px 0px' });
    bootIo.observe(section);
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootHeroBim3D);
} else {
  bootHeroBim3D();
}
