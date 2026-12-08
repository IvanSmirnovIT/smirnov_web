/**
 * Interactive 3D BIM Exploded-View Hero Background (Three.js + GLTFLoader)
 * Renders the layered Revit MEP + Architecture GLB model (Новогорск)
 * as a full-bleed interactive architectural hero backdrop with:
 * - Cinematic opening explode animation (0% -> 58%)
 * - Smooth vertical layer explosion + corner dashed projection guides
 * - Subtle architectural wireframe edges on walls/floors + X-Ray mode
 * - Gentle auto-orbit + pointer parallax in ambient mode
 * - One-click "Вращать 3D" interactive inspect mode (dims hero overlay, unlocks full OrbitControls)
 * - Layer toggles, presets, and fullscreen support
 */

const HERO_LAYERS = [
  { key: 'layer_arch_shell', label: 'Архитектура дома',        color: '#8EA2C0', order: 0, count: '76' },
  { key: 'layer_equipment',  label: 'Щиты и автоматика',       color: '#E0BE8B', order: 1, count: '5' },
  { key: 'layer_conduits',   label: 'Кабельные трассы',        color: '#58A6FF', order: 2, count: '2 737' },
  { key: 'layer_devices',    label: 'Розетки, выключатели, свет', color: '#3FB950', order: 3, count: '342' }
];

async function loadThreeModules() {
  const sources = [
    {
      three: 'https://esm.sh/three@0.170.0',
      orbit: 'https://esm.sh/three@0.170.0/examples/jsm/controls/OrbitControls.js',
      gltf:  'https://esm.sh/three@0.170.0/examples/jsm/loaders/GLTFLoader.js'
    },
    {
      three: 'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm',
      orbit: 'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/controls/OrbitControls.js/+esm',
      gltf:  'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/loaders/GLTFLoader.js/+esm'
    }
  ];

  let lastErr = null;
  for (const src of sources) {
    try {
      const [THREE, orbitMod, gltfMod] = await Promise.all([
        import(src.three),
        import(src.orbit),
        import(src.gltf)
      ]);
      return {
        THREE,
        OrbitControls: orbitMod.OrbitControls,
        GLTFLoader: gltfMod.GLTFLoader
      };
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('Failed to load Three.js');
}

async function initHeroBim3D(heroSection) {
  if (!heroSection || heroSection.dataset.hero3dInit === '1') return;
  heroSection.dataset.hero3dInit = '1';

  const bgWrap = heroSection.querySelector('.hero3d-bg');
  const statusEl = heroSection.querySelector('#hero3dStatus');
  const slider = heroSection.querySelector('#hero3dExplodeSlider');
  const sliderVal = heroSection.querySelector('#hero3dExplodeVal');
  const layerChipsWrap = heroSection.querySelector('#hero3dLayerChips');
  const presetBtns = Array.from(heroSection.querySelectorAll('[data-hero3d-preset]'));
  const interactBtn = heroSection.querySelector('#hero3dInteractBtn');
  const xrayBtn = heroSection.querySelector('#hero3dXrayBtn');
  const fsBtn = heroSection.querySelector('#hero3dFullscreenBtn');
  const modelUrl = heroSection.dataset.model || 'assets/models/novogorsk_exploded.glb';

  if (!bgWrap) return;

  if (window.location.protocol === 'file:') {
    if (statusEl) statusEl.textContent = '3D доступно по HTTPS (smirnovbim.ru)';
    return;
  }

  try {
    if (statusEl) statusEl.textContent = 'Загрузка 3D-сцены…';
    const { THREE, OrbitControls, GLTFLoader } = await loadThreeModules();

    const scene = new THREE.Scene();

    const width = bgWrap.clientWidth || window.innerWidth;
    const height = bgWrap.clientHeight || 620;

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.2, 600);
    camera.position.set(30, 22, 32);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.domElement.className = 'hero3d-canvas';
    bgWrap.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.autoRotate = true;
    controls.autoRotateSpeed = 0.45;
    controls.maxPolarAngle = Math.PI * 0.49;
    controls.minDistance = 12;
    controls.maxDistance = 120;
    controls.enabled = false; // Enabled in interactive inspect mode

    // Luxury architectural dark-studio lighting
    const hemi = new THREE.HemisphereLight(0xdbe8ff, 0x121824, 1.15);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.9);
    keyLight.position.set(28, 45, 24);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x58a6ff, 1.25);
    rimLight.position.set(-34, 24, -28);
    scene.add(rimLight);

    const accentLight = new THREE.DirectionalLight(0xc8a26a, 0.75);
    accentLight.position.set(16, -12, -30);
    scene.add(accentLight);

    // Subtle blueprint ground grid
    const grid = new THREE.GridHelper(64, 32, 0x3a4a66, 0x1a2233);
    grid.position.y = -0.08;
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.34;
    });
    scene.add(grid);

    // State
    const layerMap = new Map();
    let targetExplode = 0.58;
    let currentExplode = 0.0;
    let stepHeight = 6.2;
    let archXray = true; // Start with sleek translucent architectural shell so MEP glows inside!
    let interactiveMode = false;
    let defaultCamPos = new THREE.Vector3(28, 22, 30);
    let defaultTarget = new THREE.Vector3(-4, 7.5, 0);
    let inspectTarget = new THREE.Vector3(0, 7.5, 0);
    let camAnim = null;
    let pointerX = 0;
    let pointerY = 0;
    let modelGroup = null;

    // Vertical corner projection guides
    const guideGroup = new THREE.Group();
    scene.add(guideGroup);
    const guideMat = new THREE.LineDashedMaterial({
      color: 0xc8a26a,
      dashSize: 0.65,
      gapSize: 0.45,
      transparent: true,
      opacity: 0
    });

    function buildGuides(box) {
      guideGroup.clear();
      const corners = [
        [box.min.x, box.min.z],
        [box.max.x, box.min.z],
        [box.max.x, box.max.z],
        [box.min.x, box.max.z]
      ];
      const maxH = stepHeight * 3 + (box.max.y - box.min.y);
      corners.forEach(([x, z]) => {
        const pts = [new THREE.Vector3(x, 0, z), new THREE.Vector3(x, maxH, z)];
        const geo = new THREE.BufferGeometry().setFromPoints(pts);
        const line = new THREE.Line(geo, guideMat);
        line.computeLineDistances();
        guideGroup.add(line);
      });
    }

    function animateCamera(toPos, toTarget) {
      camAnim = {
        startPos: camera.position.clone(),
        endPos: toPos.clone(),
        startTarget: controls.target.clone(),
        endTarget: toTarget.clone(),
        t: 0
      };
    }

    function setArchXray(enabled) {
      archXray = !!enabled;
      if (xrayBtn) xrayBtn.classList.toggle('active', archXray);
      const archEntry = layerMap.get('layer_arch_shell');
      if (!archEntry) return;
      archEntry.node.traverse((child) => {
        if (child.isMesh && child.material) {
          const mats = Array.isArray(child.material) ? child.material : [child.material];
          mats.forEach((m) => {
            m.transparent = archXray;
            m.opacity = archXray ? 0.24 : 0.92;
            m.depthWrite = !archXray;
            m.needsUpdate = true;
          });
        }
      });
    }

    function setExplode(val01) {
      targetExplode = Math.max(0, Math.min(1, val01));
      const pct = Math.round(targetExplode * 100);
      if (slider) slider.value = String(pct);
      if (sliderVal) sliderVal.textContent = pct + '%';
    }

    function setActivePreset(name) {
      presetBtns.forEach((b) => b.classList.toggle('active', b.dataset.hero3dPreset === name));
    }

    function setInteractiveMode(enabled) {
      interactiveMode = !!enabled;
      heroSection.classList.toggle('hero3d-interactive', interactiveMode);
      controls.enabled = interactiveMode;
      controls.autoRotate = !interactiveMode;
      if (interactBtn) {
        interactBtn.classList.toggle('active', interactiveMode);
        interactBtn.textContent = interactiveMode ? 'Вернуть текст' : 'Вращать 3D';
      }
      if (interactiveMode) {
        animateCamera(
          new THREE.Vector3(defaultCamPos.x * 0.92, defaultCamPos.y * 0.96, defaultCamPos.z * 0.92),
          inspectTarget
        );
      } else {
        const isDesktop = window.innerWidth > 960;
        animateCamera(defaultCamPos, isDesktop ? defaultTarget : inspectTarget);
      }
    }

    function applyPreset(name) {
      setActivePreset(name);
      const tgt = interactiveMode || window.innerWidth <= 960 ? inspectTarget : defaultTarget;
      if (name === 'assembled') {
        setExplode(0);
        setArchXray(false);
        animateCamera(new THREE.Vector3(defaultCamPos.x * 0.88, defaultCamPos.y * 0.72, defaultCamPos.z * 0.88), new THREE.Vector3(tgt.x, 4.5, 0));
      } else if (name === 'exploded') {
        setExplode(0.62);
        setArchXray(true);
        animateCamera(defaultCamPos, tgt);
      } else if (name === 'xray') {
        setExplode(0.08);
        setArchXray(true);
        animateCamera(new THREE.Vector3(defaultCamPos.x * 0.82, defaultCamPos.y * 0.68, defaultCamPos.z * 0.82), new THREE.Vector3(tgt.x, 5.0, 0));
      }
    }

    // Bind controls
    if (slider) {
      slider.addEventListener('input', () => {
        const pct = Number(slider.value) || 0;
        targetExplode = pct / 100;
        if (sliderVal) sliderVal.textContent = pct + '%';
        setActivePreset('');
      });
    }

    presetBtns.forEach((btn) => {
      btn.addEventListener('click', () => applyPreset(btn.dataset.hero3dPreset));
    });

    if (xrayBtn) {
      xrayBtn.addEventListener('click', () => setArchXray(!archXray));
    }

    if (interactBtn) {
      interactBtn.addEventListener('click', () => setInteractiveMode(!interactiveMode));
    }

    if (fsBtn) {
      fsBtn.addEventListener('click', () => {
        const isFs = document.fullscreenElement === heroSection;
        if (!isFs && heroSection.requestFullscreen) {
          heroSection.requestFullscreen().then(() => setInteractiveMode(true)).catch(() => {});
        } else if (isFs && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
      });
    }

    document.addEventListener('fullscreenchange', () => {
      if (document.fullscreenElement !== heroSection && interactiveMode) {
        setInteractiveMode(false);
      }
    });

    // Subtle mouse parallax in ambient mode
    heroSection.addEventListener('pointermove', (e) => {
      if (interactiveMode) return;
      const rect = heroSection.getBoundingClientRect();
      pointerX = ((e.clientX - rect.left) / Math.max(rect.width, 1) - 0.5) * 2;
      pointerY = ((e.clientY - rect.top) / Math.max(rect.height, 1) - 0.5) * 2;
    });

    controls.addEventListener('start', () => {
      camAnim = null;
    });

    // Load Novogorsk GLB
    const loader = new GLTFLoader();
    loader.load(
      modelUrl,
      (gltf) => {
        modelGroup = gltf.scene;
        scene.add(modelGroup);

        const fullBox = new THREE.Box3();
        const edgeMat = new THREE.LineBasicMaterial({
          color: 0x8fa8cc,
          transparent: true,
          opacity: 0.28
        });

        modelGroup.traverse((obj) => {
          if (obj.isMesh && obj.geometry) {
            if (!obj.geometry.attributes.normal) {
              obj.geometry.computeVertexNormals();
            }
            if (obj.material) {
              const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
              mats.forEach((m) => {
                m.flatShading = true;
                m.side = THREE.DoubleSide;
                // Subtle emissive lift on MEP layers so they pop against dark obsidian
                if (obj.name === 'layer_conduits' || (obj.parent && obj.parent.name === 'layer_conduits')) {
                  m.emissive = new THREE.Color(0x143866);
                  m.emissiveIntensity = 0.55;
                } else if (obj.name === 'layer_equipment' || (obj.parent && obj.parent.name === 'layer_equipment')) {
                  m.emissive = new THREE.Color(0x523c1b);
                  m.emissiveIntensity = 0.6;
                } else if (obj.name === 'layer_devices' || (obj.parent && obj.parent.name === 'layer_devices')) {
                  m.emissive = new THREE.Color(0x114521);
                  m.emissiveIntensity = 0.55;
                }
                m.needsUpdate = true;
              });
            }
            // Add crisp blueprint wireframe edges to architectural shell
            if (obj.name === 'layer_arch_shell' || (obj.parent && obj.parent.name === 'layer_arch_shell')) {
              try {
                const edges = new THREE.EdgesGeometry(obj.geometry, 26);
                const lines = new THREE.LineSegments(edges, edgeMat);
                obj.add(lines);
              } catch (_) {}
            }
          }
        });

        HERO_LAYERS.forEach((meta) => {
          const node = modelGroup.getObjectByName(meta.key);
          if (!node) return;
          layerMap.set(meta.key, { node, meta, baseY: node.position.y, visible: true });
          fullBox.expandByObject(node);
        });

        const size = new THREE.Vector3();
        fullBox.getSize(size);
        const maxDim = Math.max(size.x, size.z, 22);
        stepHeight = Math.max(size.y * 0.62, 5.2);

        defaultCamPos.set(maxDim * 1.15, maxDim * 0.82, maxDim * 1.18);
        inspectTarget.set(0, stepHeight * 1.25, 0);
        // Shift target slightly left on desktop so house frames beautifully to the right of the headline
        defaultTarget.set(-maxDim * 0.22, stepHeight * 1.2, 0);

        const isDesktop = window.innerWidth > 960;
        camera.position.copy(defaultCamPos);
        controls.target.copy(isDesktop ? defaultTarget : inspectTarget);
        controls.update();

        buildGuides(fullBox);
        setArchXray(true);

        // Render interactive layer chips
        if (layerChipsWrap) {
          layerChipsWrap.innerHTML = HERO_LAYERS.filter((m) => layerMap.has(m.key)).map((m) => `
            <button type="button" class="hero3d-chip active" data-layer-key="${m.key}" title="Скрыть / показать слой">
              <span class="hero3d-dot" style="background:${m.color};box-shadow:0 0 8px ${m.color};"></span>
              <span>${m.label}</span>
              <span class="hero3d-cnt">${m.count}</span>
            </button>
          `).join('');

          layerChipsWrap.querySelectorAll('.hero3d-chip').forEach((chip) => {
            chip.addEventListener('click', () => {
              const entry = layerMap.get(chip.dataset.layerKey);
              if (!entry) return;
              entry.visible = !entry.visible;
              entry.node.visible = entry.visible;
              chip.classList.toggle('active', entry.visible);
            });
          });
        }

        setExplode(0.62);
        setActivePreset('exploded');
        if (statusEl) statusEl.textContent = 'BIM 3D · НОВОГОРСК · 3 160 ЭЛ.';
        heroSection.classList.add('hero3d-ready');
      },
      (xhr) => {
        if (xhr.lengthComputable && xhr.total > 0 && statusEl) {
          const pct = Math.min(99, Math.round((xhr.loaded / xhr.total) * 100));
          statusEl.textContent = `Загрузка 3D: ${pct}%`;
        }
      },
      (err) => {
        console.error('Hero BIM GLB load error:', err);
        if (statusEl) statusEl.textContent = '3D-модель недоступна';
      }
    );

    // Resize observer
    const handleResize = () => {
      const w = bgWrap.clientWidth || window.innerWidth;
      const h = bgWrap.clientHeight || 620;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(handleResize).observe(bgWrap);
    } else {
      window.addEventListener('resize', handleResize);
    }

    // Animation loop
    let rafId = 0;
    const tick = () => {
      rafId = requestAnimationFrame(tick);

      // Smooth explode interpolation
      const diff = targetExplode - currentExplode;
      if (Math.abs(diff) > 0.0004) {
        currentExplode += diff * 0.065;
        layerMap.forEach((entry) => {
          entry.node.position.y = entry.baseY + entry.meta.order * stepHeight * currentExplode;
        });
        guideMat.opacity = Math.max(0, Math.min(0.32, (currentExplode - 0.05) * 0.55));
      }

      // Subtle mouse parallax tilt in ambient mode
      if (modelGroup && !interactiveMode) {
        const targetRx = pointerY * 0.045;
        const targetRz = -pointerX * 0.045;
        modelGroup.rotation.x += (targetRx - modelGroup.rotation.x) * 0.04;
        modelGroup.rotation.z += (targetRz - modelGroup.rotation.z) * 0.04;
      } else if (modelGroup && interactiveMode) {
        modelGroup.rotation.x += (0 - modelGroup.rotation.x) * 0.08;
        modelGroup.rotation.z += (0 - modelGroup.rotation.z) * 0.08;
      }

      // Smooth camera transition
      if (camAnim) {
        camAnim.t = Math.min(1, camAnim.t + 0.045);
        const ease = 1 - Math.pow(1 - camAnim.t, 3);
        camera.position.lerpVectors(camAnim.startPos, camAnim.endPos, ease);
        controls.target.lerpVectors(camAnim.startTarget, camAnim.endTarget, ease);
        if (camAnim.t >= 1) camAnim = null;
      }

      controls.update();
      renderer.render(scene, camera);
    };
    tick();

    heroSection._hero3dDispose = () => {
      cancelAnimationFrame(rafId);
      controls.dispose();
      renderer.dispose();
    };
  } catch (e) {
    console.error('Hero 3D init error:', e);
    if (statusEl) statusEl.textContent = 'WebGL 3D недоступен';
  }
}

function bootHeroBim3D() {
  document.querySelectorAll('[data-hero-bim-3d]').forEach(initHeroBim3D);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootHeroBim3D);
} else {
  bootHeroBim3D();
}
