/**
 * Interactive 3D BIM Exploded-View Viewer (Three.js + GLTFLoader)
 * Renders layered Revit MEP + Architecture GLB model with smooth vertical explosion,
 * layer toggles, X-Ray architecture mode, projection guides, and camera presets.
 */

const LAYER_META = [
  { key: 'layer_arch',      label: 'Архитектура и КР',      color: '#7B8AA0', order: 0, count: '245' },
  { key: 'layer_equipment', label: 'Электрооборудование',   color: '#C8A26A', order: 1, count: '335' },
  { key: 'layer_trays',     label: 'Кабельные лотки',       color: '#58A6FF', order: 2, count: '201' },
  { key: 'layer_conduits',  label: 'Короба и трассы',       color: '#3FB950', order: 3, count: '4 681' },
  { key: 'layer_lighting',  label: 'Освещение и приборы',   color: '#F2C97D', order: 4, count: '40' }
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
  throw lastErr || new Error('Failed to load Three.js modules');
}

function initBimExplodedViewer(root) {
  if (!root || root.dataset.bimInit === '1') return;
  root.dataset.bimInit = '1';

  const modelUrl = root.dataset.model || 'assets/models/r25_822_exploded.glb';
  const stage = root.querySelector('.bim3d-stage');
  const overlay = root.querySelector('.bim3d-loading');
  const progressBar = root.querySelector('.bim3d-progress-fill');
  const progressText = root.querySelector('.bim3d-loading-text');
  const slider = root.querySelector('#bimExplodeSlider');
  const sliderVal = root.querySelector('#bimExplodeVal');
  const layerChipsWrap = root.querySelector('#bimLayerChips');
  const presetBtns = Array.from(root.querySelectorAll('[data-bim-preset]'));
  const xrayBtn = root.querySelector('#bimXrayBtn');
  const fsBtn = root.querySelector('#bimFullscreenBtn');

  if (!stage) return;

  if (window.location.protocol === 'file:') {
    if (progressText) {
      progressText.textContent = '3D-модель загружается по HTTPS (на сайте smirnovbim.ru или через локальный HTTP-сервер).';
    }
    if (progressBar) progressBar.style.width = '100%';
    return;
  }

  let started = false;
  const startViewer = async () => {
    if (started) return;
    started = true;

    try {
      if (progressText) progressText.textContent = 'Инициализация 3D-движка…';
      const { THREE, OrbitControls, GLTFLoader } = await loadThreeModules();

      const scene = new THREE.Scene();

      const width = stage.clientWidth || 960;
      const height = stage.clientHeight || 520;

      const camera = new THREE.PerspectiveCamera(42, width / height, 0.5, 2500);
      camera.position.set(145, 110, 145);

      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance'
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(width, height);
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.12;
      renderer.domElement.className = 'bim3d-canvas';
      stage.appendChild(renderer.domElement);

      const controls = new OrbitControls(camera, renderer.domElement);
      controls.enableDamping = true;
      controls.dampingFactor = 0.065;
      controls.maxPolarAngle = Math.PI * 0.495;
      controls.minDistance = 20;
      controls.maxDistance = 600;
      controls.target.set(0, 12, 0);

      // Studio lighting tailored to obsidian/gold aesthetic
      const hemi = new THREE.HemisphereLight(0xdce8ff, 0x161b26, 1.15);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff3de, 1.85);
      keyLight.position.set(120, 190, 110);
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x58a6ff, 0.95);
      rimLight.position.set(-140, 110, -120);
      scene.add(rimLight);

      const fillLight = new THREE.DirectionalLight(0xc8a26a, 0.5);
      fillLight.position.set(40, -60, -130);
      scene.add(fillLight);

      // Architectural ground grid
      const grid = new THREE.GridHelper(280, 28, 0x3b4860, 0x1d2535);
      grid.position.y = -0.15;
      if (Array.isArray(grid.material)) {
        grid.material.forEach((m) => { m.transparent = true; m.opacity = 0.42; });
      } else {
        grid.material.transparent = true;
        grid.material.opacity = 0.42;
      }
      scene.add(grid);

      // State
      const layerMap = new Map();
      let targetExplode = 0.65; // Start in impressive exploded view!
      let currentExplode = 0.0;
      let stepHeight = 16;
      let archXray = false;
      let defaultCamPos = new THREE.Vector3(155, 118, 155);
      let defaultTarget = new THREE.Vector3(0, 22, 0);
      let camAnim = null;

      // Vertical dashed projection guide lines for exploded view
      const guideGroup = new THREE.Group();
      scene.add(guideGroup);
      const guideMat = new THREE.LineDashedMaterial({
        color: 0xc8a26a,
        dashSize: 2.2,
        gapSize: 1.6,
        transparent: true,
        opacity: 0
      });

      function buildProjectionGuides(box) {
        guideGroup.clear();
        const corners = [
          [box.min.x, box.min.z],
          [box.max.x, box.min.z],
          [box.max.x, box.max.z],
          [box.min.x, box.max.z]
        ];
        const maxH = stepHeight * 4 + (box.max.y - box.min.y);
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
        const archEntry = layerMap.get('layer_arch');
        if (!archEntry) return;
        archEntry.node.traverse((child) => {
          if (child.isMesh && child.material) {
            const mats = Array.isArray(child.material) ? child.material : [child.material];
            mats.forEach((m) => {
              m.transparent = archXray;
              m.opacity = archXray ? 0.22 : 1.0;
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
        presetBtns.forEach((b) => b.classList.toggle('active', b.dataset.bimPreset === name));
      }

      function applyPreset(name) {
        setActivePreset(name);
        if (name === 'assembled') {
          setExplode(0);
          setArchXray(false);
          animateCamera(
            new THREE.Vector3(defaultCamPos.x * 0.88, defaultCamPos.y * 0.72, defaultCamPos.z * 0.88),
            new THREE.Vector3(0, 7, 0)
          );
        } else if (name === 'exploded') {
          setExplode(0.68);
          setArchXray(false);
          animateCamera(defaultCamPos, defaultTarget);
        } else if (name === 'xray') {
          setExplode(0);
          setArchXray(true);
          animateCamera(
            new THREE.Vector3(defaultCamPos.x * 0.78, defaultCamPos.y * 0.62, defaultCamPos.z * 0.78),
            new THREE.Vector3(0, 7, 0)
          );
        } else if (name === 'top') {
          animateCamera(new THREE.Vector3(0.1, 225, 45), new THREE.Vector3(0, targetExplode * stepHeight * 1.5, 0));
        } else if (name === 'reset') {
          animateCamera(defaultCamPos, defaultTarget);
        }
      }

      // Bind UI controls
      if (slider) {
        slider.addEventListener('input', () => {
          const pct = Number(slider.value) || 0;
          targetExplode = pct / 100;
          if (sliderVal) sliderVal.textContent = pct + '%';
          setActivePreset('');
        });
      }

      presetBtns.forEach((btn) => {
        btn.addEventListener('click', () => applyPreset(btn.dataset.bimPreset));
      });

      if (xrayBtn) {
        xrayBtn.addEventListener('click', () => setArchXray(!archXray));
      }

      if (fsBtn) {
        fsBtn.addEventListener('click', () => {
          const isFs = document.fullscreenElement === root;
          if (!isFs && root.requestFullscreen) {
            root.requestFullscreen().catch(() => {});
          } else if (isFs && document.exitFullscreen) {
            document.exitFullscreen().catch(() => {});
          }
        });
      }

      controls.addEventListener('start', () => {
        camAnim = null;
      });

      // Load GLB
      if (progressText) progressText.textContent = 'Загрузка BIM-модели (7,9 МБ)…';
      const loader = new GLTFLoader();
      loader.load(
        modelUrl,
        (gltf) => {
          const model = gltf.scene;
          scene.add(model);

          const fullBox = new THREE.Box3();

          model.traverse((obj) => {
            if (obj.isMesh && obj.geometry) {
              if (!obj.geometry.attributes.normal) {
                obj.geometry.computeVertexNormals();
              }
              if (obj.material) {
                const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
                mats.forEach((m) => {
                  m.flatShading = true;
                  m.side = THREE.DoubleSide;
                  m.needsUpdate = true;
                });
              }
            }
          });

          LAYER_META.forEach((meta) => {
            const node = model.getObjectByName(meta.key);
            if (!node) return;
            const baseY = node.position.y;
            layerMap.set(meta.key, { node, meta, baseY, visible: true });
            fullBox.expandByObject(node);
          });

          const size = new THREE.Vector3();
          fullBox.getSize(size);
          const maxDim = Math.max(size.x, size.z, 80);
          stepHeight = Math.max(size.y * 1.05, 14);

          defaultCamPos.set(maxDim * 0.72, maxDim * 0.56, maxDim * 0.72);
          defaultTarget.set(0, stepHeight * 1.4, 0);
          camera.position.copy(defaultCamPos);
          controls.target.copy(defaultTarget);
          controls.update();

          buildProjectionGuides(fullBox);

          // Render interactive layer chips
          if (layerChipsWrap) {
            layerChipsWrap.innerHTML = LAYER_META.filter((m) => layerMap.has(m.key)).map((m) => `
              <button type="button" class="bim3d-layer-chip active" data-layer-key="${m.key}" title="Скрыть / показать слой">
                <span class="bim3d-layer-dot" style="background:${m.color};box-shadow:0 0 8px ${m.color};"></span>
                <span class="bim3d-layer-name">${m.label}</span>
                <span class="bim3d-layer-cnt">${m.count}</span>
              </button>
            `).join('');

            layerChipsWrap.querySelectorAll('.bim3d-layer-chip').forEach((chip) => {
              chip.addEventListener('click', () => {
                const entry = layerMap.get(chip.dataset.layerKey);
                if (!entry) return;
                entry.visible = !entry.visible;
                entry.node.visible = entry.visible;
                chip.classList.toggle('active', entry.visible);
              });
            });
          }

          setExplode(0.68);
          setActivePreset('exploded');

          if (overlay) {
            overlay.classList.add('hidden');
            setTimeout(() => { overlay.style.display = 'none'; }, 350);
          }
        },
        (xhr) => {
          if (xhr.lengthComputable && xhr.total > 0) {
            const pct = Math.min(99, Math.round((xhr.loaded / xhr.total) * 100));
            if (progressBar) progressBar.style.width = pct + '%';
            if (progressText) progressText.textContent = `Загрузка BIM-модели: ${pct}%`;
          }
        },
        (err) => {
          console.error('BIM GLB load error:', err);
          if (progressText) {
            progressText.textContent = 'Не удалось загрузить 3D-модель. Проверьте подключение или обновите страницу.';
          }
        }
      );

      // Resize observer
      const handleResize = () => {
        const w = stage.clientWidth || 640;
        const h = stage.clientHeight || 420;
        camera.aspect = w / h;
        camera.updateProjectionMatrix();
        renderer.setSize(w, h);
      };
      if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(handleResize).observe(stage);
      } else {
        window.addEventListener('resize', handleResize);
      }

      // Animation loop
      let rafId = 0;
      const tick = () => {
        rafId = requestAnimationFrame(tick);

        // Smooth explode interpolation
        const diff = targetExplode - currentExplode;
        if (Math.abs(diff) > 0.0005) {
          currentExplode += diff * 0.095;
          layerMap.forEach((entry) => {
            entry.node.position.y = entry.baseY + entry.meta.order * stepHeight * currentExplode;
          });
          guideMat.opacity = Math.max(0, Math.min(0.32, (currentExplode - 0.06) * 0.55));
        }

        // Smooth camera preset transition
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

      // Cleanup hook if ever needed
      root._bimDispose = () => {
        cancelAnimationFrame(rafId);
        controls.dispose();
        renderer.dispose();
      };
    } catch (e) {
      console.error('Three.js init error:', e);
      if (progressText) {
        progressText.textContent = 'Не удалось инициализировать 3D-вьюер (WebGL / CDN).';
      }
    }
  };

  // Start loading when viewport nears the 3D showcase
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver((entries) => {
      if (entries.some((en) => en.isIntersecting)) {
        io.disconnect();
        startViewer();
      }
    }, { rootMargin: '240px 0px' });
    io.observe(root);
  } else {
    startViewer();
  }
}

function bootAllBimViewers() {
  document.querySelectorAll('[data-bim-exploded-viewer]').forEach(initBimExplodedViewer);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootAllBimViewers);
} else {
  bootAllBimViewers();
}
