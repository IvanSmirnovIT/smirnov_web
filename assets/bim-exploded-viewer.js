/**
 * Cinematic 3D BIM Hero Backdrop (Three.js + GLTFLoader)
 * Optimized for fast first-paint on both mobile & desktop with parallel GLB prefetch,
 * centripetal Catmull-Rom cinema splines, and framerate-independent exponential damping.
 *
 * Scenario (56s seamless loop):
 *  0.0 –  5.0 s : Establishing wide orbit with solid walls
 *  5.0 –  9.5 s : Smooth wall dissolve into luminous transparent architectural wireframe
 *  9.5 – 24.5 s : Confident zoom-in & 15-second slow orbital sweep around the model,
 *                 highlighting conduits, devices, and switchboards in sequence
 * 24.5 – 46.0 s : Silky spline walkthrough INSIDE the house inspecting each real
 *                 switchboard (ВРУ -> 1ЩР -> 2ЩР) with warm golden 3D highlight beacon
 * 46.0 – 56.0 s : Smooth pull-back to wide orbit & seamless loop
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

function smootherstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0));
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

// Kick off Three.js module loading once globally
let threePromise = null;
function loadThreeModules() {
  if (threePromise) return threePromise;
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

  threePromise = (async () => {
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
  })();
  return threePromise;
}

async function initHeroBim3D(heroSection) {
  if (!heroSection || heroSection.dataset.hero3dInit === '1') return;
  heroSection.dataset.hero3dInit = '1';

  const bgWrap = heroSection.querySelector('.hero3d-bg');
  const modelUrl = heroSection.dataset.model || 'assets/models/novogorsk_exploded.glb';
  if (!bgWrap || window.location.protocol === 'file:') return;

  try {
    // Download GLB binary IN PARALLEL with Three.js modules for fastest time-to-first-frame
    const [{ THREE, GLTFLoader }, glbBuffer] = await Promise.all([
      loadThreeModules(),
      fetch(modelUrl).then((res) => {
        if (!res.ok) throw new Error('GLB HTTP ' + res.status);
        return res.arrayBuffer();
      })
    ]);

    const scene = new THREE.Scene();

    const getViewportMeta = () => {
      const w = bgWrap.clientWidth || window.innerWidth;
      const h = bgWrap.clientHeight || 560;
      const isPortrait = w < 768;
      const isDesktop = w > 960;
      return { w, h, isPortrait, isDesktop };
    };

    let vp = getViewportMeta();
    const camera = new THREE.PerspectiveCamera(vp.isPortrait ? 48 : 39, vp.w / vp.h, 0.15, 360);

    const renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance'
    });
    const maxDpr = vp.isPortrait ? 1.5 : 2;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, maxDpr));
    renderer.setSize(vp.w, vp.h);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.domElement.className = 'hero3d-canvas';
    bgWrap.appendChild(renderer.domElement);

    // Studio lighting
    const hemi = new THREE.HemisphereLight(0xdbe8ff, 0x101622, 1.08);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1d6, 1.8);
    keyLight.position.set(28, 44, 24);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x58a6ff, 1.2);
    rimLight.position.set(-34, 22, -26);
    scene.add(rimLight);

    const accentLight = new THREE.DirectionalLight(0xc8a26a, 0.65);
    accentLight.position.set(16, -10, -28);
    scene.add(accentLight);

    const panelLight = new THREE.PointLight(0xffcf7a, 0, 9.5, 1.5);
    scene.add(panelLight);

    // Subtle blueprint ground grid
    const grid = new THREE.GridHelper(64, 32, 0x354764, 0x161f2f);
    grid.position.y = -0.06;
    const gridMats = Array.isArray(grid.material) ? grid.material : [grid.material];
    gridMats.forEach((m) => {
      m.transparent = true;
      m.opacity = 0.26;
    });
    scene.add(grid);

    // 3D golden highlight beacon for switchboard inspection
    const beaconGroup = new THREE.Group();
    const boxMat = new THREE.LineBasicMaterial({ color: 0xffd27d, transparent: true, opacity: 0 });
    const beaconBox = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1)), boxMat);
    beaconGroup.add(beaconBox);

    const ringMat = new THREE.MeshBasicMaterial({
      color: 0xe0be8b,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const beaconRing = new THREE.Mesh(new THREE.RingGeometry(0.62, 0.72, 40), ringMat);
    beaconRing.rotation.x = Math.PI / 2;
    beaconGroup.add(beaconRing);

    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffcf7a,
      transparent: true,
      opacity: 0,
      depthWrite: false
    });
    const beaconGlow = new THREE.Mesh(new THREE.SphereGeometry(0.45, 16, 16), glowMat);
    beaconGroup.add(beaconGlow);
    beaconGroup.visible = false;
    scene.add(beaconGroup);

    // Material references
    const archFillMats = [];
    const archEdgeMat = new THREE.LineBasicMaterial({
      color: 0x86aedc,
      transparent: true,
      opacity: 0.22
    });
    const conduitMats = [];
    const deviceMats = [];
    const equipMats = [];

    // Subtle pointer parallax (desktop only)
    let targetMouseX = 0;
    let targetMouseY = 0;
    let mouseX = 0;
    let mouseY = 0;
    heroSection.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const r = heroSection.getBoundingClientRect();
      targetMouseX = ((e.clientX - r.left) / Math.max(r.width, 1) - 0.5) * 2;
      targetMouseY = ((e.clientY - r.top) / Math.max(r.height, 1) - 0.5) * 2;
    }, { passive: true });

    // Visibility gating
    let inView = true;
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((entries) => {
        inView = entries.some((en) => en.isIntersecting);
      }, { threshold: 0.01 });
      io.observe(heroSection);
    }

    // Build continuous centripetal Catmull-Rom cinema splines for the interior walkthrough (24.5s -> 51.0s)
    const pVru = new THREE.Vector3(...PANELS[0].pos);
    const p1sr = new THREE.Vector3(...PANELS[1].pos);
    const p2sr = new THREE.Vector3(...PANELS[2].pos);

    const orbitEndPos = (mult) => new THREE.Vector3(
      Math.cos(4.65) * 21.5 * mult,
      12.4,
      Math.sin(4.65) * 21.5 * mult
    );
    const orbitStartPos = (mult) => new THREE.Vector3(
      Math.cos(0.55) * 33.0 * mult,
      19.2,
      Math.sin(0.55) * 33.0 * mult
    );

    let walkPosCurve = null;
    let walkLookCurve = null;

    function rebuildWalkCurves() {
      const mult = vp.isPortrait ? 1.24 : 1.0;
      const frameX = vp.isDesktop ? -2.6 : 0;

      // Single silky spline: orbit exit -> ВРУ -> interior corridor -> 1ЩР -> rise to 2ЩР -> exit to wide orbit
      walkPosCurve = new THREE.CatmullRomCurve3([
        orbitEndPos(mult),
        new THREE.Vector3(-0.6, 8.2, 13.8),
        new THREE.Vector3(pVru.x + 3.4, pVru.y + 0.85, pVru.z + 3.0),
        new THREE.Vector3(pVru.x + 2.7, pVru.y + 0.55, pVru.z + 1.8),
        new THREE.Vector3(-4.0, 4.9, 2.8),
        new THREE.Vector3(p1sr.x + 3.5, p1sr.y + 0.65, p1sr.z + 1.6),
        new THREE.Vector3(p1sr.x + 3.1, p1sr.y + 0.55, p1sr.z + 0.4),
        new THREE.Vector3(p2sr.x + 3.6, p2sr.y + 0.55, p2sr.z + 1.8),
        new THREE.Vector3(p2sr.x + 2.8, p2sr.y + 0.70, p2sr.z + 0.7),
        new THREE.Vector3(-1.5, 13.2, 14.5),
        new THREE.Vector3(16.5 * mult, 17.4, 21.5 * mult),
        orbitStartPos(mult)
      ], false, 'centripetal', 0.5);

      walkLookCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(frameX * 0.6, 4.7, 0),
        new THREE.Vector3(-3.2, 4.4, 4.8),
        pVru.clone(),
        pVru.clone(),
        new THREE.Vector3(-7.4, 4.3, 2.8),
        p1sr.clone(),
        p1sr.clone(),
        p2sr.clone(),
        p2sr.clone(),
        new THREE.Vector3(-4.2, 6.2, -0.8),
        new THREE.Vector3(frameX, 4.4, 0),
        new THREE.Vector3(frameX, 4.2, 0)
      ], false, 'centripetal', 0.5);
    }
    rebuildWalkCurves();

    // Parse already-downloaded GLB immediately
    const loader = new GLTFLoader();
    await new Promise((resolve, reject) => {
      loader.parse(
        glbBuffer,
        '',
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
                obj.add(new THREE.LineSegments(edges, archEdgeMat));
              } catch (_) {}
            }
          });
          resolve();
        },
        reject
      );
    });

    // Resize handling
    const handleResize = () => {
      vp = getViewportMeta();
      camera.fov = vp.isPortrait ? 48 : 39;
      camera.aspect = vp.w / vp.h;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, vp.isPortrait ? 1.5 : 2));
      renderer.setSize(vp.w, vp.h);
      rebuildWalkCurves();
    };
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(handleResize).observe(bgWrap);
    } else {
      window.addEventListener('resize', handleResize, { passive: true });
    }

    const targetPos = new THREE.Vector3();
    const targetLook = new THREE.Vector3();
    const curPos = new THREE.Vector3();
    const curLook = new THREE.Vector3();

    function evaluateScenario(t) {
      const mult = vp.isPortrait ? 1.24 : 1.0;
      const frameX = vp.isDesktop ? -2.6 : 0;

      // 1. Wall dissolve & wireframe glow
      let wallOpacity = 0.94;
      let edgeOpacity = 0.22;
      if (t < 5.0) {
        wallOpacity = 0.94;
        edgeOpacity = 0.22;
      } else if (t < 9.5) {
        const k = smootherstep(5.0, 9.5, t);
        wallOpacity = lerp(0.94, 0.045, k);
        edgeOpacity = lerp(0.22, 0.54, k);
      } else if (t < 51.5) {
        wallOpacity = 0.045;
        edgeOpacity = 0.54;
      } else {
        const k = smootherstep(51.5, 56.0, t);
        wallOpacity = lerp(0.045, 0.94, k);
        edgeOpacity = lerp(0.54, 0.22, k);
      }

      const wallsSolid = wallOpacity > 0.55;
      for (let i = 0; i < archFillMats.length; i++) {
        archFillMats[i].opacity = wallOpacity;
        archFillMats[i].depthWrite = wallsSolid;
      }
      archEdgeMat.opacity = edgeOpacity;

      // 2. Subsystem highlights
      const baseGlow = lerp(0.22, 0.62, 1 - clamp01((wallOpacity - 0.045) / 0.895));
      const conduitPulse = pulseBell(t, 10.5, 15.2);
      const devicePulse = pulseBell(t, 15.0, 19.8);
      const equipOrbitPulse = pulseBell(t, 19.5, 24.8);
      const equipWalkBoost = smootherstep(24.5, 26.5, t) * (1 - smootherstep(45.5, 48.0, t));

      const cEm = baseGlow + conduitPulse * 0.95;
      const dEm = baseGlow + devicePulse * 1.05;
      const eEm = baseGlow + 0.15 + equipOrbitPulse * 1.05 + equipWalkBoost * 0.95;

      for (let i = 0; i < conduitMats.length; i++) conduitMats[i].emissiveIntensity = cEm;
      for (let i = 0; i < deviceMats.length; i++) deviceMats[i].emissiveIntensity = dEm;
      for (let i = 0; i < equipMats.length; i++) equipMats[i].emissiveIntensity = eEm;

      // 3. Confident continuous camera motion
      if (t < 24.5) {
        // Acts 1–3: Smooth continuous orbital sweep (solid -> dissolve -> 15s close orbit)
        const angle = t < 9.5
          ? lerp(0.55, 0.95, t / 9.5)
          : lerp(0.95, 4.65, (t - 9.5) / 15.0);
        const zoomK = smootherstep(5.0, 13.0, t);
        const radius = lerp(33.0, 21.5, zoomK) * mult;
        const h = lerp(19.2, 12.4, zoomK);
        targetPos.set(Math.cos(angle) * radius, h, Math.sin(angle) * radius);
        targetLook.set(lerp(frameX, frameX * 0.6, zoomK), lerp(4.2, 4.7, zoomK), 0);
      } else {
        // Acts 4–5: Single C1-smooth Catmull-Rom spline walkthrough + pull-back to start
        const u = clamp01((t - 24.5) / (CYCLE_SEC - 24.5));
        // Gentle easing at start & end of spline so entry/exit velocity matches orbit smoothly
        const uSmooth = lerp(u, smootherstep(0, 1, u), 0.35);
        walkPosCurve.getPoint(uSmooth, targetPos);
        walkLookCurve.getPoint(uSmooth, targetLook);
      }

      // 4. Switchboard golden highlight beacon synced to spline passage
      let activeIdx = -1;
      let focus = 0;
      if (t >= 27.5 && t <= 33.5) {
        activeIdx = 0;
        focus = pulseBell(t, 27.5, 33.5);
      } else if (t >= 34.5 && t <= 40.5) {
        activeIdx = 1;
        focus = pulseBell(t, 34.5, 40.5);
      } else if (t >= 40.8 && t <= 46.8) {
        activeIdx = 2;
        focus = pulseBell(t, 40.8, 46.8);
      }

      if (activeIdx >= 0 && focus > 0.01) {
        const p = PANELS[activeIdx];
        const pulse = 0.86 + 0.14 * Math.sin(t * 4.8);
        beaconGroup.visible = true;
        beaconGroup.position.set(p.pos[0], p.pos[1], p.pos[2]);
        beaconBox.scale.set(p.size[0] * 1.35, p.size[1] * 1.25, p.size[2] * 1.35);
        boxMat.opacity = focus * 0.9 * pulse;
        const rScale = 1.0 + 0.22 * Math.sin(t * 3.2);
        beaconRing.scale.set(rScale, rScale, 1);
        beaconRing.rotation.z = t * 0.85;
        ringMat.opacity = focus * 0.62;
        glowMat.opacity = focus * 0.22 * pulse;
        panelLight.position.set(p.pos[0] + 0.8, p.pos[1] + 0.6, p.pos[2] + 0.8);
        panelLight.intensity = focus * 4.2 * pulse;
      } else {
        beaconGroup.visible = false;
        panelLight.intensity = 0;
      }
    }

    // Snap camera cleanly on frame 0 so there is zero initial jump
    evaluateScenario(0);
    curPos.copy(targetPos);
    curLook.copy(targetLook);
    camera.position.copy(curPos);
    camera.lookAt(curLook);
    renderer.render(scene, camera);
    heroSection.classList.add('hero3d-ready');

    let elapsed = 0;
    let lastTs = performance.now();

    function tick(now) {
      requestAnimationFrame(tick);
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      if (!inView || document.hidden) return;

      elapsed = (elapsed + dt) % CYCLE_SEC;

      // Framerate-independent exponential damping (silky & confident on 30Hz, 60Hz, 120Hz)
      const camAlpha = 1 - Math.exp(-3.6 * dt);
      const mouseAlpha = 1 - Math.exp(-2.8 * dt);

      mouseX += (targetMouseX - mouseX) * mouseAlpha;
      mouseY += (targetMouseY - mouseY) * mouseAlpha;

      evaluateScenario(elapsed);

      curPos.lerp(targetPos, camAlpha);
      curLook.lerp(targetLook, camAlpha);

      const pScale = vp.isPortrait ? 0 : 1;
      camera.position.set(
        curPos.x + mouseX * 0.75 * pScale,
        curPos.y - mouseY * 0.45 * pScale,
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
