/**
 * Cinematic 3D BIM Hero Backdrop (Three.js + GLTFLoader)
 * Pure atmospheric architectural choreography — no UI control chrome.
 *
 * Scenario (56s seamless loop):
 * 0.0 –  5.0 s : Establishing wide orbit with solid walls
 * 5.0 –  9.5 s : Smooth wall dissolve into luminous transparent wireframe skeleton
 * 9.5 – 24.5 s : Zoom-in & 15-second slow orbital sweep around the model,
 *                sequentially highlighting cable routes, devices, and switchboards
 * 24.5 – 45.5 s : Slow walkthrough INSIDE the wireframe house inspecting each real
 *                 switchboard (ВРУ -> 1ЩР -> 2ЩР) with golden 3D highlight beacon
 * 45.5 – 56.0 s : Graceful pull-back to wide orbit & smooth seamless loop
 */

const PANELS = [
  { name: 'ВРУ', pos: [-5.71, 4.24, 7.45],  size: [0.55, 0.85, 0.70] },
  { name: '1ЩР', pos: [-9.15, 4.35, -1.55], size: [0.95, 0.95, 0.75] },
  { name: '2ЩР', pos: [-9.02, 7.79, -1.94], size: [0.75, 0.85, 0.58] }
];

const CYCLE_SEC = 56.0;

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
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

async function loadThreeModules() {
  const sources = [
    {
      three: 'https://esm.sh/three@0.170.0',
      gltf:  'https://esm.sh/three@0.170.0/examples/jsm/loaders/GLTFLoader.js'
    },
    {
      three: 'https://cdn.jsdelivr.net/npm/three@0.170.0/+esm',
      gltf:  'https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/loaders/GLTFLoader.js/+esm'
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
  throw lastErr || new Error('Failed to load Three.js');
}

async function initHeroBim3D(heroSection) {
  if (!heroSection || heroSection.dataset.hero3dInit === '1') return;
  heroSection.dataset.hero3dInit = '1';

  const bgWrap = heroSection.querySelector('.hero3d-bg');
  const modelUrl = heroSection.dataset.model || 'assets/models/novogorsk_exploded.glb';
  if (!bgWrap || window.location.protocol === 'file:') return;

  try {
    const { THREE, GLTFLoader } = await loadThreeModules();

    const scene = new THREE.Scene();
    const width = bgWrap.clientWidth || window.innerWidth;
    const height = bgWrap.clientHeight || 620;

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.15, 400);
    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.16;
    renderer.domElement.className = 'hero3d-canvas';
    bgWrap.appendChild(renderer.domElement);

    // Studio lighting
    const hemi = new THREE.HemisphereLight(0xdbe8ff, 0x101622, 1.05);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.75);
    keyLight.position.set(28, 44, 24);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x58a6ff, 1.15);
    rimLight.position.set(-34, 22, -26);
    scene.add(rimLight);

    const accentLight = new THREE.DirectionalLight(0xc8a26a, 0.65);
    accentLight.position.set(16, -10, -28);
    scene.add(accentLight);

    // Dynamic spotlight/pointlight that travels to each highlighted switchboard
    const panelLight = new THREE.PointLight(0xffcf7a, 0, 9.5, 1.6);
    scene.add(panelLight);

    // Subtle blueprint ground grid
    const grid = new THREE.GridHelper(68, 34, 0x354764, 0x161f2f);
    grid.position.y = -0.06;
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.28;
    });
    scene.add(grid);

    // 3D golden highlight beacon for switchboard close-ups (wireframe box + halo ring)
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

    // Layer material references
    const archFillMats = [];
    const archEdgeMat = new THREE.LineBasicMaterial({
      color: 0x86aedc,
      transparent: true,
      opacity: 0.22
    });
    const conduitMats = [];
    const deviceMats = [];
    const equipMats = [];

    // Subtle mouse parallax
    let targetMouseX = 0;
    let targetMouseY = 0;
    let mouseX = 0;
    let mouseY = 0;

    heroSection.addEventListener('pointermove', (e) => {
      const r = heroSection.getBoundingClientRect();
      targetMouseX = ((e.clientX - r.left) / Math.max(r.width, 1) - 0.5) * 2;
      targetMouseY = ((e.clientY - r.top) / Math.max(r.height, 1) - 0.5) * 2;
    }, { passive: true });

    // Visibility gating for battery/GPU friendliness
    let inView = true;
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        inView = entries.some((en) => en.isIntersecting);
      }, { threshold: 0.01 });
      io.observe(heroSection);
    }

    // Load GLB
    let modelReady = false;
    const loader = new GLTFLoader();
    loader.load(
      modelUrl,
      (gltf) => {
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
        heroSection.classList.add('hero3d-ready');
      },
      undefined,
      (err) => console.error('Hero 3D GLB error:', err)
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
      window.addEventListener('resize', handleResize, { passive: true });
    }

    // Helper: compute orbital camera pos around center
    const camPos = new THREE.Vector3();
    const camLook = new THREE.Vector3();
    const curPos = new THREE.Vector3(28, 19.5, 17);
    const curLook = new THREE.Vector3(-2.5, 4.2, 0);

    function orbitPoint(angle, radius, height, out) {
      out.set(Math.cos(angle) * radius, height, Math.sin(angle) * radius);
      return out;
    }

    // Walkthrough keyframes inside the transparent house (24.5s -> 45.5s)
    const pVru = new THREE.Vector3(...PANELS[0].pos);
    const p1sr = new THREE.Vector3(...PANELS[1].pos);
    const p2sr = new THREE.Vector3(...PANELS[2].pos);

    const vTmpA = new THREE.Vector3();
    const vTmpB = new THREE.Vector3();
    const vLookA = new THREE.Vector3();
    const vLookB = new THREE.Vector3();

    let elapsed = 0;
    let lastTs = performance.now();

    function evaluateScenario(t) {
      const isDesktop = window.innerWidth > 960;
      const frameOffsetX = isDesktop ? -2.8 : 0;

      // 1. Wall opacity & wireframe edge intensity
      let wallOpacity = 0.94;
      let edgeOpacity = 0.22;

      if (t < 5.0) {
        wallOpacity = 0.94;
        edgeOpacity = 0.22;
      } else if (t < 9.5) {
        const k = smootherstep(5.0, 9.5, t);
        wallOpacity = lerp(0.94, 0.045, k);
        edgeOpacity = lerp(0.22, 0.52, k);
      } else if (t < 51.5) {
        wallOpacity = 0.045;
        edgeOpacity = 0.52;
      } else {
        const k = smootherstep(51.5, 56.0, t);
        wallOpacity = lerp(0.045, 0.94, k);
        edgeOpacity = lerp(0.52, 0.22, k);
      }

      const wallsSolid = wallOpacity > 0.55;
      for (let i = 0; i < archFillMats.length; i++) {
        archFillMats[i].opacity = wallOpacity;
        archFillMats[i].depthWrite = wallsSolid;
      }
      archEdgeMat.opacity = edgeOpacity;

      // 2. Subsystem emissive highlights
      const baseGlow = lerp(0.22, 0.62, 1 - clamp01((wallOpacity - 0.045) / 0.895));
      const conduitPulse = pulseBell(t, 10.5, 15.2);
      const devicePulse = pulseBell(t, 15.0, 19.8);
      const equipOrbitPulse = pulseBell(t, 19.5, 24.8);
      const equipWalkthroughBoost = smootherstep(24.5, 26.5, t) * (1 - smootherstep(44.5, 46.5, t));

      const cEm = baseGlow + conduitPulse * 0.95;
      const dEm = baseGlow + devicePulse * 1.05;
      const eEm = baseGlow + 0.15 + equipOrbitPulse * 1.05 + equipWalkthroughBoost * 0.95;

      for (let i = 0; i < conduitMats.length; i++) conduitMats[i].emissiveIntensity = cEm;
      for (let i = 0; i < deviceMats.length; i++) deviceMats[i].emissiveIntensity = dEm;
      for (let i = 0; i < equipMats.length; i++) equipMats[i].emissiveIntensity = eEm;

      // 3. Camera choreography
      let activePanelIdx = -1;
      let panelFocusStrength = 0;

      if (t < 9.5) {
        // Act 1 & 2: Wide establishing orbit + wall dissolve
        const u = t / 9.5;
        const angle = lerp(0.55, 0.95, u);
        const radius = lerp(33.5, 29.5, smoothstep(5.0, 9.5, t));
        const h = lerp(19.5, 17.5, smoothstep(5.0, 9.5, t));
        orbitPoint(angle, radius, h, camPos);
        camLook.set(frameOffsetX, 4.2, 0);
      } else if (t < 24.5) {
        // Act 3: Zoom in & 15-second slow orbital sweep around the model
        const u = (t - 9.5) / 15.0;
        const zoomK = smootherstep(0.0, 0.24, u);
        const angle = lerp(0.95, 4.65, u);
        const radius = lerp(29.5, 21.5, zoomK) + Math.sin(u * Math.PI * 2) * 1.2;
        const h = lerp(17.5, 12.2, zoomK) + Math.sin(u * Math.PI) * 1.5;
        orbitPoint(angle, radius, h, camPos);
        camLook.set(frameOffsetX * 0.7, lerp(4.2, 4.8, zoomK), 0);
      } else if (t < 31.5) {
        // Act 4a: Glide inside toward ВРУ (-5.71, 4.24, 7.45)
        const u = (t - 24.5) / 7.0;
        const k = smootherstep(0, 1, u);
        orbitPoint(4.65, 21.5, 12.2, vTmpA);
        // Approach arc around ВРУ
        const sweep = lerp(-0.35, 0.35, k);
        vTmpB.set(pVru.x + 3.8 + Math.sin(sweep) * 1.1, pVru.y + 0.75, pVru.z + 3.1 * Math.cos(sweep));
        camPos.lerpVectors(vTmpA, vTmpB, smootherstep(0, 0.58, u));
        if (u > 0.58) {
          const s = (u - 0.58) / 0.42;
          camPos.set(
            pVru.x + 3.4 - s * 0.6,
            pVru.y + 0.65 - s * 0.15,
            pVru.z + 2.9 - s * 0.9
          );
        }
        vLookA.set(frameOffsetX * 0.7, 4.8, 0);
        camLook.lerpVectors(vLookA, pVru, smootherstep(0, 0.45, u));
        activePanelIdx = 0;
        panelFocusStrength = pulseBell(t, 26.2, 31.4);
      } else if (t < 38.5) {
        // Act 4b: Slow pass through the interior corridor to 1ЩР (-9.15, 4.35, -1.55)
        const u = (t - 31.5) / 7.0;
        const k = smootherstep(0, 1, u);
        vTmpA.set(pVru.x + 2.8, pVru.y + 0.5, pVru.z + 2.0);
        // Interior pass point -> close-up on 1ЩР
        const midX = -4.2;
        const midY = 4.9;
        const midZ = 2.6;
        vTmpB.set(p1sr.x + 3.6, p1sr.y + 0.55, p1sr.z + 1.45 - k * 0.8);
        // Quadratic Bezier through corridor
        const inv = 1 - k;
        camPos.set(
          inv * inv * vTmpA.x + 2 * inv * k * midX + k * k * vTmpB.x,
          inv * inv * vTmpA.y + 2 * inv * k * midY + k * k * vTmpB.y,
          inv * inv * vTmpA.z + 2 * inv * k * midZ + k * k * vTmpB.z
        );
        camLook.lerpVectors(pVru, p1sr, smootherstep(0.05, 0.62, u));
        activePanelIdx = 1;
        panelFocusStrength = pulseBell(t, 33.2, 38.4);
      } else if (t < 45.5) {
        // Act 4c: Graceful vertical rise to 2nd floor -> 2ЩР (-9.02, 7.79, -1.94)
        const u = (t - 38.5) / 7.0;
        const k = smootherstep(0, 1, u);
        vTmpA.set(p1sr.x + 3.6, p1sr.y + 0.55, p1sr.z + 0.65);
        vTmpB.set(p2sr.x + 3.4 - k * 0.5, p2sr.y + 0.6, p2sr.z + 2.1 - k * 0.6);
        camPos.lerpVectors(vTmpA, vTmpB, k);
        camLook.lerpVectors(p1sr, p2sr, smootherstep(0.05, 0.55, u));
        activePanelIdx = 2;
        panelFocusStrength = pulseBell(t, 40.0, 45.2);
      } else {
        // Act 5: Smooth pull-back out of the house to wide orbital shot (seamless loop to angle=0.55)
        const u = (t - 45.5) / 10.5;
        const k = smootherstep(0, 1, u);
        vTmpA.set(p2sr.x + 2.9, p2sr.y + 0.6, p2sr.z + 1.5);
        const endAngle = 0.55 + Math.PI * 2;
        const startAngle = 5.1;
        const curAngle = lerp(startAngle, endAngle, k);
        orbitPoint(curAngle, lerp(16.0, 33.5, k), lerp(11.0, 19.5, k), vTmpB);
        camPos.lerpVectors(vTmpA, vTmpB, smootherstep(0, 0.72, u));
        vLookB.set(frameOffsetX, 4.2, 0);
        camLook.lerpVectors(p2sr, vLookB, smootherstep(0, 0.65, u));
      }

      // 4. Update golden switchboard highlight beacon
      if (activePanelIdx >= 0 && panelFocusStrength > 0.01) {
        const p = PANELS[activePanelIdx];
        const pulse = 0.85 + 0.15 * Math.sin(t * 5.2);
        beaconGroup.visible = true;
        beaconGroup.position.set(p.pos[0], p.pos[1], p.pos[2]);
        beaconBox.scale.set(p.size[0] * 1.35, p.size[1] * 1.25, p.size[2] * 1.35);
        boxMat.opacity = panelFocusStrength * 0.88 * pulse;
        const rScale = 1.0 + 0.25 * Math.sin(t * 3.4);
        beaconRing.scale.set(rScale, rScale, 1);
        beaconRing.rotation.z = t * 0.9;
        ringMat.opacity = panelFocusStrength * 0.62;
        glowMat.opacity = panelFocusStrength * 0.22 * pulse;
        panelLight.position.set(p.pos[0] + 0.8, p.pos[1] + 0.6, p.pos[2] + 0.8);
        panelLight.intensity = panelFocusStrength * 4.2 * pulse;
      } else {
        beaconGroup.visible = false;
        panelLight.intensity = 0;
      }
    }

    function tick(now) {
      requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0, (now - lastTs) / 1000));
      lastTs = now;

      if (!modelReady || !inView || document.hidden) return;

      elapsed = (elapsed + dt) % CYCLE_SEC;

      // Smooth pointer parallax
      mouseX += (targetMouseX - mouseX) * 0.04;
      mouseY += (targetMouseY - mouseY) * 0.04;

      evaluateScenario(elapsed);

      // Silky camera damping + subtle parallax offset
      curPos.lerp(camPos, 0.08);
      curLook.lerp(camLook, 0.08);

      camera.position.set(
        curPos.x + mouseX * 0.9,
        curPos.y - mouseY * 0.55,
        curPos.z
      );
      camera.lookAt(curLook);

      renderer.render(scene, camera);
    }

    requestAnimationFrame(tick);
  } catch (e) {
    console.error('Hero 3D init error:', e);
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
