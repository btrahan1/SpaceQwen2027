/* ============ SPACE QWEN 2027 — 3D scene (Three.js r128, global THREE) ============ */
"use strict";

const Scene3D = (() => {
  let renderer, scene, camera, clock;
  let skyMesh, starLayers = [];
  let systemGroup = null;      // sun, planets, stations for current system
  let shipGroup = null;        // player ship
  let thrusterSprites = [];
  let warpLines = null;        // warp streak particles
  let flight = null;           // active flight state
  let mode = "title";          // title | system | flight
  let mouse = { x: 0, y: 0 };
  let camTarget = new THREE.Vector3();
  let camPos = new THREE.Vector3(0, 8, 26);
  let orbitAngle = 0;
  let stationMeshes = [];      // {mesh, glow, orbitR, speed, phase, portId}
  let planets = [];            // {mesh, atmo, rings, spin}
  let sunLight = null;
  let onFlightDone = null;
  let time = 0;
  // free flight
  let ff = null;                // {throttle, vel, docked}
  let ffKeys = {};
  let onDockNear = null;        // callback(bool nearStation)
  let camDrag = { active: false, lastX: 0, lastY: 0, yaw: 0, pitch: 0 };

  /* ---------- textures ---------- */
  function glowTexture(inner, outer) {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const ctx = c.getContext("2d");
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, inner);
    g.addColorStop(0.25, outer);
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    const t = new THREE.CanvasTexture(c);
    return t;
  }

  function planetTexture(seed, palette) {
    const rng = mulberry32(seed);
    const c = document.createElement("canvas");
    c.width = 256; c.height = 128;
    const ctx = c.getContext("2d");
    const bands = 6 + Math.floor(rng() * 8);
    for (let y = 0; y < 128; y++) {
      const t = y / 128;
      const bi = Math.floor((Math.sin(t * bands * Math.PI + rng() * 0.0) * 0.5 + 0.5) * (palette.length - 1));
      const col = palette[Math.min(palette.length - 1, Math.max(0, bi))];
      ctx.fillStyle = col;
      ctx.fillRect(0, y, 256, 1);
    }
    // noise speckle
    for (let i = 0; i < 900; i++) {
      const x = rng() * 256, y = rng() * 128;
      ctx.fillStyle = "rgba(" + (rng() < 0.5 ? "255,255,255," : "0,0,0,") + (rng() * 0.08) + ")";
      ctx.fillRect(x, y, 1 + rng() * 3, 1);
    }
    const t = new THREE.CanvasTexture(c);
    return t;
  }

  const PLANET_PALETTES = [
    ["#2a1a4a", "#5a3a8a", "#8a5ab0", "#c9a0e8"],
    ["#0a2a3a", "#12506a", "#1e7a8a", "#4ac0c9"],
    ["#3a1a1a", "#7a3020", "#b05a30", "#e8a060"],
    ["#1a3a2a", "#2a6a4a", "#4a9a6a", "#8ad0a0"],
    ["#2a2a3a", "#4a4a6a", "#7a7aa0", "#b0b0d0"],
    ["#3a2a10", "#6a5020", "#a08030", "#d8c060"],
  ];

  // Flux-painted equirectangular textures (art pass), one per palette archetype.
  // Falls back to the procedural canvas texture if a file is missing.
  const PLANET_TEXTURE_FILES = [
    "textures/planet_gas.jpg",     // palette 0: purple bands
    "textures/planet_ocean.jpg",   // palette 1: teal
    "textures/planet_rocky.jpg",   // palette 2: rust desert
    "textures/planet_jungle.jpg",  // palette 3: green
    "textures/planet_ice.jpg",     // palette 4: slate/ice
    "textures/planet_lava.jpg",    // palette 5: gold/lava
  ];
  const planetTexCache = {};
  const planetTexLoader = new THREE.TextureLoader();
  function getPlanetTexture(file) {
    if (planetTexCache[file]) return planetTexCache[file];
    const tex = planetTexLoader.load(file, undefined, undefined, () => {
      planetTexCache[file] = null; // mark failed -> procedural fallback
    });
    tex.encoding = THREE.sRGBEncoding;
    tex.wrapS = THREE.RepeatWrapping;
    planetTexCache[file] = tex;
    return tex;
  }

  /* ---------- shaders ---------- */
  const NEBULA_VERT = `
    varying vec3 vDir;
    void main() {
      vDir = normalize(position);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      gl_Position = projectionMatrix * mv;
      gl_Position.z = gl_Position.w; // push to far plane
    }`;
  const NEBULA_FRAG = `
    precision highp float;
    varying vec3 vDir;
    uniform float uTime;

    float hash(vec3 p) {
      p = fract(p * 0.3183099 + 0.1);
      p *= 17.0;
      return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
    }
    float noise(vec3 x) {
      vec3 i = floor(x); vec3 f = fract(x);
      f = f * f * (3.0 - 2.0 * f);
      return mix(mix(mix(hash(i + vec3(0,0,0)), hash(i + vec3(1,0,0)), f.x),
                     mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
                 mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
                     mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
    }
    float fbm(vec3 p) {
      float v = 0.0, a = 0.5;
      for (int i = 0; i < 5; i++) {
        v += a * noise(p);
        p = p * 2.03 + vec3(1.7, 9.2, 4.1);
        a *= 0.5;
      }
      return v;
    }
    void main() {
      vec3 d = normalize(vDir);
      float t = uTime * 0.008;
      float n1 = fbm(d * 3.0 + vec3(t, 0.0, -t));
      float n2 = fbm(d * 6.0 + vec3(-t * 0.7, t * 0.4, 2.0) + n1);
      float n3 = fbm(d * 1.5 + vec3(4.7 - t * 0.3, 1.3, 8.8));

      vec3 deep   = vec3(0.008, 0.012, 0.030);
      vec3 purple = vec3(0.30, 0.10, 0.45);
      vec3 teal   = vec3(0.05, 0.35, 0.42);
      vec3 mag    = vec3(0.55, 0.12, 0.40);

      vec3 col = deep;
      col += purple * smoothstep(0.45, 0.85, n2) * 0.55;
      col += teal   * smoothstep(0.50, 0.90, n1) * 0.45;
      col += mag    * smoothstep(0.55, 0.95, n3 * n2 * 2.2) * 0.5;
      // faint star dust
      float dust = noise(d * 220.0);
      col += vec3(0.8, 0.9, 1.0) * smoothstep(0.985, 1.0, dust) * 0.6;
      gl_FragColor = vec4(col, 1.0);
    }`;

  const ATMO_VERT = `
    varying vec3 vNormal;
    varying vec3 vView;
    void main() {
      vNormal = normalize(normalMatrix * normal);
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vView = normalize(-mv.xyz);
      gl_Position = projectionMatrix * mv;
    }`;
  const ATMO_FRAG = `
    precision highp float;
    varying vec3 vNormal;
    varying vec3 vView;
    uniform vec3 uColor;
    void main() {
      float fres = pow(1.0 - abs(dot(vNormal, vView)), 2.5);
      gl_FragColor = vec4(uColor, 1.0) * fres * 1.4;
    }`;

  /* ---------- init ---------- */
  function init(canvas) {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(window.innerWidth, window.innerHeight);
    scene = new THREE.Scene();
    camera = new THREE.PerspectiveCamera(60, window.innerWidth / window.innerHeight, 0.1, 6000);
    clock = new THREE.Clock();

    // nebula skybox
    const skyGeo = new THREE.SphereGeometry(3000, 32, 16);
    const skyMat = new THREE.ShaderMaterial({
      vertexShader: NEBULA_VERT,
      fragmentShader: NEBULA_FRAG,
      uniforms: { uTime: { value: 0 } },
      side: THREE.BackSide,
      depthWrite: false,
    });
    skyMesh = new THREE.Mesh(skyGeo, skyMat);
    scene.add(skyMesh);

    // starfield layers (parallax)
    const layerDefs = [
      { count: 3500, radius: [900, 2400], size: 1.6, opacity: 0.9 },
      { count: 2500, radius: [400, 900], size: 2.4, opacity: 0.7 },
      { count: 1200, radius: [150, 400], size: 3.4, opacity: 0.5 },
    ];
    for (const def of layerDefs) {
      const pos = new Float32Array(def.count * 3);
      const col = new Float32Array(def.count * 3);
      const rng = mulberry32(def.count * 77 + 13);
      for (let i = 0; i < def.count; i++) {
        const r = def.radius[0] + rng() * (def.radius[1] - def.radius[0]);
        const th = rng() * Math.PI * 2;
        const ph = Math.acos(2 * rng() - 1);
        pos[i * 3] = r * Math.sin(ph) * Math.cos(th);
        pos[i * 3 + 1] = r * Math.cos(ph);
        pos[i * 3 + 2] = r * Math.sin(ph) * Math.sin(th);
        const tint = rng();
        const c = new THREE.Color().setHSL(tint < 0.7 ? 0.55 + rng() * 0.1 : 0.08 + rng() * 0.05, 0.5, 0.75 + rng() * 0.25);
        col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("color", new THREE.BufferAttribute(col, 3));
      const mat = new THREE.PointsMaterial({
        size: def.size, vertexColors: true, transparent: true, opacity: def.opacity,
        sizeAttenuation: true, depthWrite: false, blending: THREE.AdditiveBlending,
      });
      const pts = new THREE.Points(geo, mat);
      scene.add(pts);
      starLayers.push(pts);
    }

    // lights
    scene.add(new THREE.AmbientLight(0x334455, 0.7));
    sunLight = new THREE.PointLight(0xfff2dd, 1.6, 0, 1.6);
    scene.add(sunLight);
    const fill = new THREE.DirectionalLight(0x8899ff, 0.25);
    fill.position.set(-1, 0.5, -1);
    scene.add(fill);

    // warp streaks pool
    buildWarp();

    window.addEventListener("resize", () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
    window.addEventListener("mousemove", (e) => {
      mouse.x = (e.clientX / window.innerWidth) * 2 - 1;
      mouse.y = (e.clientY / window.innerHeight) * 2 - 1;
    });
    window.addEventListener("keydown", (e) => { ffKeys[e.code] = true; });
    window.addEventListener("keyup", (e) => { ffKeys[e.code] = false; });
    // mouse-drag camera pan (free flight)
    const cv = renderer.domElement;
    cv.addEventListener("mousedown", (e) => {
      if (e.button === 0) { camDrag.active = true; camDrag.lastX = e.clientX; camDrag.lastY = e.clientY; }
    });
    window.addEventListener("mousemove", (e) => {
      if (!camDrag.active) return;
      camDrag.yaw -= (e.clientX - camDrag.lastX) * 0.005;
      camDrag.pitch -= (e.clientY - camDrag.lastY) * 0.005;
      camDrag.pitch = Math.max(-1.2, Math.min(1.2, camDrag.pitch));
      camDrag.lastX = e.clientX; camDrag.lastY = e.clientY;
    });
    window.addEventListener("mouseup", () => { camDrag.active = false; });
  }

  function buildWarp() {
    const N = 220;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(N * 6); // line segments
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.LineBasicMaterial({
      color: 0x66eaff, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
    });
    warpLines = new THREE.LineSegments(geo, mat);
    warpLines.visible = false;
    warpLines.userData.seeds = [];
    const rng = mulberry32(999);
    for (let i = 0; i < N; i++) {
      warpLines.userData.seeds.push({
        x: (rng() - 0.5) * 60, y: (rng() - 0.5) * 40, z: (rng() - 0.5) * 200, len: 2 + rng() * 8,
      });
    }
    scene.add(warpLines);
  }

  /* ---------- system building ---------- */
  function disposeGroup(g) {
    if (!g) return;
    g.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        mats.forEach(m => { if (m.map) m.map.dispose(); m.dispose(); });
      }
    });
    scene.remove(g);
  }

  function buildSystem(sysData, state) {
    disposeGroup(systemGroup);
    systemGroup = new THREE.Group();
    stationMeshes = [];
    planets = [];

    // sun
    const sunHue = sysData.sunHue;
    const sunColor = new THREE.Color().setHSL(sunHue < 0.5 ? 0.08 + sunHue * 0.1 : 0.55 + (sunHue - 0.5) * 0.2, 0.9, 0.65);
    const coreTex = glowTexture("rgba(255,255,255,1)", "rgba(" +
      Math.round(sunColor.r * 255) + "," + Math.round(sunColor.g * 255) + "," + Math.round(sunColor.b * 255) + ",0.55)");
    const core = new THREE.Sprite(new THREE.SpriteMaterial({
      map: coreTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
    }));
    core.scale.setScalar(26);
    systemGroup.add(core);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({
      map: coreTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.35,
    }));
    halo.scale.setScalar(70);
    systemGroup.add(halo);
    // flare spikes
    for (let i = 0; i < 2; i++) {
      const fl = new THREE.Sprite(new THREE.SpriteMaterial({
        map: coreTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.18,
      }));
      fl.scale.set(i === 0 ? 160 : 90, i === 0 ? 8 : 130);
      systemGroup.add(fl);
    }
    sunLight.color.copy(sunColor);
    sunLight.position.set(0, 0, 0);

    // planets
    const prng = mulberry32(sysData.planetSeed);
    for (let i = 0; i < sysData.planetCount; i++) {
      const dist = 55 + i * 55 + prng() * 20;
      const size = 6 + prng() * 10;
      const palIdx = Math.floor(prng() * PLANET_PALETTES.length);
      const palette = PLANET_PALETTES[palIdx];
      const painted = getPlanetTexture(PLANET_TEXTURE_FILES[palIdx]);
      const tex = painted || planetTexture(sysData.planetSeed + i * 131, palette);
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(size, 40, 28),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0.05 })
      );
      const ang = prng() * Math.PI * 2;
      mesh.position.set(Math.cos(ang) * dist, (prng() - 0.5) * 14, Math.sin(ang) * dist);
      systemGroup.add(mesh);

      // atmosphere rim glow
      const atmoColor = new THREE.Color(palette[palette.length - 1]);
      const atmo = new THREE.Mesh(
        new THREE.SphereGeometry(size * 1.09, 40, 28),
        new THREE.ShaderMaterial({
          vertexShader: ATMO_VERT, fragmentShader: ATMO_FRAG,
          uniforms: { uColor: { value: atmoColor } },
          transparent: true, blending: THREE.AdditiveBlending,
          side: THREE.BackSide, depthWrite: false,
        })
      );
      atmo.position.copy(mesh.position);
      systemGroup.add(atmo);

      // rings on some
      let rings = null;
      if (prng() < 0.4) {
        const rc = document.createElement("canvas");
        rc.width = 128; rc.height = 8;
        const rctx = rc.getContext("2d");
        for (let x = 0; x < 128; x++) {
          const a = Math.max(0, Math.sin(x * 0.35) * 0.5 + 0.5 - Math.abs(x - 64) / 90) * 0.7;
          rctx.fillStyle = "rgba(200,190,230," + a + ")";
          rctx.fillRect(x, 0, 1, 8);
        }
        const ringGeo = new THREE.RingGeometry(size * 1.4, size * 2.2, 64);
        // fix ring UVs radially
        const uv = ringGeo.attributes.uv;
        const posAttr = ringGeo.attributes.position;
        for (let v = 0; v < uv.count; v++) {
          const x = posAttr.getX(v), y = posAttr.getY(v);
          const r = Math.sqrt(x * x + y * y);
          uv.setXY(v, (r - size * 1.4) / (size * 0.8), 0.5);
        }
        rings = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
          map: new THREE.CanvasTexture(rc), side: THREE.DoubleSide, transparent: true, depthWrite: false,
        }));
        rings.position.copy(mesh.position);
        rings.rotation.x = Math.PI / 2.4 + prng() * 0.3;
        systemGroup.add(rings);
      }
      planets.push({ mesh, atmo, rings, spin: 0.02 + prng() * 0.05 });
    }

    // stations (ports) — glowing markers near first planet
    const host = planets.length ? planets[0].mesh.position : new THREE.Vector3(50, 0, 0);
    const facColor = { us: 0x35e0ff, kg: 0xffb347, ft: 0xff5ad5 };
    const sysPorts = state.galaxy.ports.filter(p => p.systemId === sysData.id);
    const glowTex = glowTexture("rgba(255,255,255,0.95)", "rgba(120,220,255,0.5)");
    for (const p of sysPorts) {
      const grp = new THREE.Group();
      const col = facColor[p.faction] || 0x35e0ff;
      const body = new THREE.Mesh(
        new THREE.OctahedronGeometry(1.1, 0),
        new THREE.MeshStandardMaterial({ color: 0x223344, emissive: col, emissiveIntensity: 0.9, roughness: 0.4 })
      );
      grp.add(body);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTex, color: col, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.8,
      }));
      glow.scale.setScalar(6);
      grp.add(glow);
      systemGroup.add(grp);
      stationMeshes.push({
        mesh: grp, orbitR: 14 + p.orbit * 10, speed: p.orbitSpeed, phase: p.orbitPhase, portId: p.id,
      });
    }

    scene.add(systemGroup);
  }

  /* ---------- ship building ---------- */
  function clearShip() {
    disposeGroup(shipGroup);
    shipGroup = null;
    thrusterSprites = [];
  }

  function buildShip(shipId) {
    clearShip();
    shipGroup = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: 0x8899aa, roughness: 0.45, metalness: 0.7 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x334455, roughness: 0.6, metalness: 0.6 });
    const glassMat = new THREE.MeshStandardMaterial({ color: 0x113344, emissive: 0x2288aa, emissiveIntensity: 0.7, roughness: 0.2, metalness: 0.3 });
    const engMat = new THREE.MeshStandardMaterial({ color: 0x222222, emissive: 0x33ccff, emissiveIntensity: 1.6 });

    function addEnginePod(x, y, z, r) {
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(r, r * 0.8, r * 3.4, 10), darkMat);
      pod.rotation.x = Math.PI / 2;
      pod.position.set(x, y, z);
      shipGroup.add(pod);
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.65, r * 0.85, r * 0.6, 10), engMat);
      nozzle.rotation.x = Math.PI / 2;
      nozzle.position.set(x, y, z - r * 1.9);
      shipGroup.add(nozzle);
      const spr = new THREE.Sprite(new THREE.SpriteMaterial({
        map: glowTexture("rgba(180,240,255,1)", "rgba(60,180,255,0.6)"),
        blending: THREE.AdditiveBlending, depthWrite: false, transparent: true,
      }));
      spr.position.set(x, y, z - r * 2.4);
      spr.scale.setScalar(r * 2.2);
      shipGroup.add(spr);
      thrusterSprites.push(spr);
    }

    if (shipId === "sparrow") {
      const hull = new THREE.Mesh(new THREE.ConeGeometry(0.7, 3.2, 6), hullMat);
      hull.rotation.x = -Math.PI / 2;
      shipGroup.add(hull);
      const cock = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 8), glassMat);
      cock.position.set(0, 0.35, 0.3);
      shipGroup.add(cock);
      addEnginePod(-0.8, -0.1, -0.9, 0.22);
      addEnginePod(0.8, -0.1, -0.9, 0.22);
      const wing = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.08, 0.7), darkMat);
      wing.position.set(0, -0.1, -0.6);
      shipGroup.add(wing);
    } else if (shipId === "hauler") {
      const hull = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.2, 4.6), hullMat);
      shipGroup.add(hull);
      const nose = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.8, 1.2, 8), hullMat);
      nose.rotation.x = -Math.PI / 2;
      nose.position.z = 2.8;
      shipGroup.add(nose);
      const cock = new THREE.Mesh(new THREE.SphereGeometry(0.4, 12, 8), glassMat);
      cock.position.set(0, 0.55, 1.9);
      shipGroup.add(cock);
      for (const x of [-1.3, 0, 1.3]) addEnginePod(x, -0.2, -2.4, 0.3);
      const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 2.6, 10), darkMat);
      tank.rotation.x = Math.PI / 2;
      tank.position.set(0, 0.85, -0.6);
      shipGroup.add(tank);
    } else if (shipId === "courier") {
      const hull = new THREE.Mesh(new THREE.ConeGeometry(0.55, 4.4, 5), hullMat);
      hull.rotation.x = -Math.PI / 2;
      shipGroup.add(hull);
      const cock = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 8), glassMat);
      cock.position.set(0, 0.3, 0.9);
      shipGroup.add(cock);
      for (const s of [-1, 1]) {
        const wing = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.07, 1.1), darkMat);
        wing.position.set(s * 1.2, 0, -0.7);
        wing.rotation.y = s * 0.35;
        shipGroup.add(wing);
      }
      addEnginePod(0, 0, -2.0, 0.3);
      addEnginePod(-0.7, 0, -1.2, 0.16);
      addEnginePod(0.7, 0, -1.2, 0.16);
    } else if (shipId === "corvette") {
      const hull = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.9, 5.4), hullMat);
      shipGroup.add(hull);
      const prow = new THREE.Mesh(new THREE.ConeGeometry(0.7, 2.0, 4), hullMat);
      prow.rotation.x = -Math.PI / 2;
      prow.rotation.z = Math.PI / 4;
      prow.position.z = 3.6;
      shipGroup.add(prow);
      const tower = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.7, 1.6), darkMat);
      tower.position.set(0, 0.8, -0.5);
      shipGroup.add(tower);
      const cock = new THREE.Mesh(new THREE.SphereGeometry(0.35, 12, 8), glassMat);
      cock.position.set(0, 0.55, 1.6);
      shipGroup.add(cock);
      for (const s of [-1, 1]) {
        const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.22, 0.9, 8), darkMat);
        turret.position.set(s * 0.9, 0.3, 1.0);
        shipGroup.add(turret);
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.1, 1.6), darkMat);
        fin.position.set(s * 1.0, 0, -1.8);
        shipGroup.add(fin);
      }
      for (const x of [-0.7, 0, 0.7]) addEnginePod(x, -0.1, -2.9, 0.28);
    } else { // capital
      const hull = new THREE.Mesh(new THREE.BoxGeometry(2.2, 1.6, 8.5), hullMat);
      shipGroup.add(hull);
      const belly = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.8, 6.5), darkMat);
      belly.position.y = -1.0;
      shipGroup.add(belly);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.8, 1.8), darkMat);
      bridge.position.set(0, 1.1, 2.6);
      shipGroup.add(bridge);
      const cock = new THREE.Mesh(new THREE.SphereGeometry(0.4, 12, 8), glassMat);
      cock.position.set(0, 1.1, 3.6);
      shipGroup.add(cock);
      for (const s of [-1, 1]) {
        const container = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.0, 3.4), darkMat);
        container.position.set(s * 1.7, 0, -1.2);
        shipGroup.add(container);
      }
      for (const x of [-1.2, -0.4, 0.4, 1.2]) addEnginePod(x, -0.2, -4.5, 0.36);
    }

    scene.add(shipGroup);
    return shipGroup;
  }

  /* ---------- flight ---------- */
  function startFlight(fromSys, toSys, seconds, onDone) {
    const a = new THREE.Vector3((fromSys.x % 100) * 0.4, 0, (fromSys.y % 100) * 0.4);
    const b = new THREE.Vector3((toSys.x % 100) * 0.4, ((toSys.id * 37) % 60) - 30, (toSys.y % 100) * 0.4 + 120);
    const mid = a.clone().lerp(b, 0.5);
    mid.y += 30 + Math.random() * 25;
    mid.x += (Math.random() - 0.5) * 40;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    flight = {
      curve, t: 0, seconds, onDone,
      prevPos: curve.getPoint(0),
    };
    mode = "flight";
    warpLines.visible = true;
    if (shipGroup) shipGroup.position.copy(a);
    return flight;
  }

  function skipFlight() {
    if (flight) flight.t = Math.max(flight.t, flight.seconds - 0.05);
  }

  function updateFlight(dt) {
    if (!flight) return;
    flight.t += dt;
    const k = Math.min(1, flight.t / flight.seconds);
    const eased = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2; // easeInOutQuad
    const pos = flight.curve.getPoint(eased);
    const ahead = flight.curve.getPoint(Math.min(1, eased + 0.02));
    if (shipGroup) {
      shipGroup.position.copy(pos);
      shipGroup.lookAt(ahead);
      // bank based on turn
      const dir = ahead.clone().sub(pos);
      const prevDir = pos.clone().sub(flight.prevPos);
      const cross = prevDir.x * dir.z - prevDir.z * dir.x;
      shipGroup.rotation.z += (-cross * 0.02 - shipGroup.rotation.z) * 0.1;
      flight.prevPos.copy(pos);
    }
    // camera chase
    const camOff = new THREE.Vector3(0, 3.2, -9).applyQuaternion(shipGroup ? shipGroup.quaternion : new THREE.Quaternion());
    const camWant = pos.clone().add(camOff);
    camPos.lerp(camWant, 1 - Math.pow(0.001, dt));
    camTarget.lerp(pos, 1 - Math.pow(0.0001, dt));

    // warp streaks around ship
    if (shipGroup) {
      warpLines.position.copy(pos);
      warpLines.quaternion.copy(shipGroup.quaternion);
      const arr = warpLines.geometry.attributes.position.array;
      const seeds = warpLines.userData.seeds;
      const speed = 140 * dt;
      for (let i = 0; i < seeds.length; i++) {
        const s = seeds[i];
        s.z += speed;
        if (s.z > 20) { s.z = -200; s.x = (Math.random() - 0.5) * 60; s.y = (Math.random() - 0.5) * 40; }
        arr[i * 6] = s.x; arr[i * 6 + 1] = s.y; arr[i * 6 + 2] = s.z;
        arr[i * 6 + 3] = s.x; arr[i * 6 + 4] = s.y; arr[i * 6 + 5] = s.z - s.len * (1 + eased * 3);
      }
      warpLines.geometry.attributes.position.needsUpdate = true;
      warpLines.material.opacity = Math.min(0.75, eased * 2.5) * (k < 0.92 ? 1 : (1 - k) / 0.08);
    }

    if (k >= 1) {
      const cb = flight.onDone;
      flight = null;
      warpLines.visible = false;
      warpLines.material.opacity = 0;
      mode = "system";
      if (cb) cb();
    }
  }

  /* ---------- per-frame ---------- */
  function update(dt) {
    time += dt;
    skyMesh.material.uniforms.uTime.value = time;
    skyMesh.position.copy(camera.position);

    // subtle starfield parallax (calmed while docked so the market UI stays readable)
    const par = mode === "system" ? 0.12 : 1;
    for (let i = 0; i < starLayers.length; i++) {
      starLayers[i].rotation.y += dt * 0.002 * (i + 1);
      starLayers[i].position.x += (-mouse.x * (i + 1) * 2 * par - starLayers[i].position.x) * 0.02;
      starLayers[i].position.y += (mouse.y * (i + 1) * 1.5 * par - starLayers[i].position.y) * 0.02;
    }

    // planets spin
    for (const p of planets) {
      p.mesh.rotation.y += p.spin * dt;
      if (p.rings) p.rings.rotation.z += p.spin * 0.3 * dt;
    }

    // stations orbit
    for (const s of stationMeshes) {
      const a = s.phase + time * s.speed;
      const host = planets.length ? planets[0].mesh.position : new THREE.Vector3();
      s.mesh.position.set(
        host.x + Math.cos(a) * s.orbitR,
        host.y + Math.sin(a * 0.7) * 3,
        host.z + Math.sin(a) * s.orbitR
      );
      s.mesh.rotation.y += dt * 0.8;
    }

    // thruster flicker
    for (let i = 0; i < thrusterSprites.length; i++) {
      const f = 0.85 + Math.sin(time * 22 + i * 2.1) * 0.15;
      thrusterSprites[i].scale.setScalar(thrusterSprites[i].userData.baseScale
        ? thrusterSprites[i].userData.baseScale * f
        : (thrusterSprites[i].userData.baseScale = thrusterSprites[i].scale.x) * f);
    }

    if (mode === "flight") {
      updateFlight(dt);
    } else if (mode === "freefly") {
      updateFreeFly(dt);
    } else if (mode === "system") {
      // slow steady orbit around system while docked (no mouse sway — keep the UI calm)
      orbitAngle += dt * 0.03;
      const r = 95;
      const want = new THREE.Vector3(
        Math.cos(orbitAngle) * r,
        22,
        Math.sin(orbitAngle) * r
      );
      camPos.lerp(want, 1 - Math.pow(0.05, dt));
      camTarget.lerp(new THREE.Vector3(0, 0, 0), 1 - Math.pow(0.05, dt));
      if (shipGroup) {
        // idle: ship drifts near camera-left, gently bobbing
        const side = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
        const shipWant = camera.position.clone()
          .add(side.multiplyScalar(-7))
          .add(new THREE.Vector3(0, -2.5 + Math.sin(time * 0.8) * 0.4, 0))
          .add(camera.getWorldDirection(new THREE.Vector3()).multiplyScalar(14));
        shipGroup.position.lerp(shipWant, 1 - Math.pow(0.02, dt));
        shipGroup.lookAt(camera.position.x, shipGroup.position.y, camera.position.z);
        shipGroup.rotation.z = Math.sin(time * 0.5) * 0.06;
      }
    } else { // title
      orbitAngle += dt * 0.02;
      const want = new THREE.Vector3(Math.cos(orbitAngle) * 30, Math.sin(time * 0.1) * 6, Math.sin(orbitAngle) * 30);
      camPos.lerp(want, 1 - Math.pow(0.1, dt));
      camTarget.lerp(new THREE.Vector3(0, 0, 0), 0.05);
    }

    camera.position.copy(camPos);
    camera.lookAt(camTarget);
    renderer.render(scene, camera);
  }

  /* ---------- free flight ---------- */
  function startFreeFly(dockCb) {
    onDockNear = dockCb || null;
    mode = "freefly";
    // spawn near the first station (or system edge), facing the sun
    let spawn = new THREE.Vector3(0, 12, 90);
    if (stationMeshes.length) {
      const s = stationMeshes[0].mesh.position;
      spawn = s.clone().add(new THREE.Vector3(0, 6, 26));
    }
    if (shipGroup) {
      shipGroup.position.copy(spawn);
      const away = spawn.clone().normalize();
      if (away.lengthSq() < 0.001) away.set(0, 0, 1);
      shipGroup.lookAt(spawn.clone().add(away.multiplyScalar(50)));
    }
    ff = { throttle: 0, vel: new THREE.Vector3(), dockNear: false };
    camPos.copy(spawn).add(new THREE.Vector3(0, 4, -14));
    camTarget.copy(spawn);
  }

  function stopFreeFly() {
    mode = "system";
    ff = null;
    onDockNear = null;
  }

  function setDockCallback(cb) { onDockNear = cb; }
  function getFreeFlyThrottle() { return ff ? ff.throttle : 0; }

  // points of interest for the minimap: {sun, planets:[{pos,size,color}], stations:[{pos,portId}]}
  function getFreeFlyPois() {
    const pois = { sun: new THREE.Vector3(0, 0, 0), planets: [], stations: [] };
    for (const p of planets) {
      const c = p.atmo && p.atmo.material.uniforms.uColor
        ? p.atmo.material.uniforms.uColor.value : new THREE.Color(0x66aaff);
      pois.planets.push({ pos: p.mesh.position.clone(), size: p.mesh.geometry.parameters.radius, color: c });
    }
    for (const s of stationMeshes) {
      pois.stations.push({ pos: s.mesh.position.clone(), portId: s.portId });
    }
    return pois;
  }

  function getShipPose() {
    if (!shipGroup) return null;
    return {
      pos: shipGroup.position.clone(),
      fwd: new THREE.Vector3(0, 0, -1).applyQuaternion(shipGroup.quaternion),
    };
  }

  // autopilot: fly to a POI. kind: 'planet' | 'station', index into the pois arrays
  function flyToPoi(kind, index) {
    if (!ff || !shipGroup) return false;
    const pois = getFreeFlyPois();
    let target = null, arrive = 24;
    if (kind === "station" && pois.stations[index]) {
      target = pois.stations[index].pos; arrive = 20;
    } else if (kind === "planet" && pois.planets[index]) {
      const p = pois.planets[index];
      target = p.pos.clone();
      arrive = p.size * 2.6 + 10;
    }
    if (!target) return false;
    ff.auto = { target, arrive, kind, index };
    return true;
  }

  function cancelAuto() { if (ff) ff.auto = null; }
  function getFreeFlyAuto() { return ff && ff.auto ? { kind: ff.auto.kind, index: ff.auto.index } : null; }

  function updateFreeFly(dt) {
    if (!ff || !shipGroup) return;
    const k = ffKeys;
    const boost = k["ShiftLeft"] || k["ShiftRight"];

    // throttle: W/S (also PageUp/PageDown as alternates)
    if (k["KeyW"]) ff.throttle = Math.min(1, ff.throttle + dt * 0.8);
    if (k["KeyS"]) ff.throttle = Math.max(0, ff.throttle - dt * 0.8);

    // autopilot: any manual input cancels it
    if (ff.auto && (k["KeyW"] || k["KeyS"] || k["KeyA"] || k["KeyD"] || k["ArrowUp"] || k["ArrowDown"])) {
      ff.auto = null;
    }
    if (ff.auto) {
      const a = ff.auto;
      const tp = a.kind === "station"
        ? (stationMeshes[a.index] ? stationMeshes[a.index].mesh.position : null)
        : (planets[a.index] ? planets[a.index].mesh.position : null);
      if (!tp) {
        ff.auto = null;
      } else {
        const toT = tp.clone().sub(shipGroup.position);
        const dist = toT.length();
        // steer toward target (smooth slerp), throttle scales with distance
        const m = new THREE.Matrix4().lookAt(shipGroup.position, tp, new THREE.Vector3(0, 1, 0));
        const q = new THREE.Quaternion().setFromRotationMatrix(m);
        shipGroup.quaternion.slerp(q, 1 - Math.pow(0.05, dt));
        ff.throttle = Math.max(0.12, Math.min(1, dist / 140));
        if (dist < a.arrive) {
          ff.auto = null;
          ff.throttle = 0;
          ff.vel.multiplyScalar(0.2);
        }
      }
    }

    // steering: A/D yaw, ArrowUp/ArrowDown pitch (clamped, self-centering pitch)
    const yawRate = 1.4, pitchRate = 1.1;
    if (k["KeyA"]) shipGroup.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), yawRate * dt);
    if (k["KeyD"]) shipGroup.rotateOnWorldAxis(new THREE.Vector3(0, 1, 0), -yawRate * dt);
    if (k["ArrowUp"]) shipGroup.rotateX(-pitchRate * dt);
    if (k["ArrowDown"]) shipGroup.rotateX(pitchRate * dt);
    // gentle auto-level of pitch when no pitch input (and not on autopilot)
    if (!k["ArrowUp"] && !k["ArrowDown"] && !ff.auto) {
      const e = new THREE.Euler().setFromQuaternion(shipGroup.quaternion, "YXZ");
      e.x *= Math.pow(0.35, dt);
      shipGroup.quaternion.setFromEuler(e);
    }

    // movement along ship forward (-Z local), with inertia
    const maxSpeed = boost ? 95 : 42;
    const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(shipGroup.quaternion);
    const want = fwd.multiplyScalar(ff.throttle * maxSpeed);
    ff.vel.lerp(want, 1 - Math.pow(0.12, dt));
    shipGroup.position.addScaledVector(ff.vel, dt);

    // soft system boundary: pull back past radius 420
    const dist = shipGroup.position.length();
    if (dist > 420) {
      const pull = shipGroup.position.clone().normalize().multiplyScalar(-Math.min(60, (dist - 420) * 0.6));
      shipGroup.position.addScaledVector(pull, dt);
      ff.vel.multiplyScalar(Math.pow(0.4, dt));
    }

    // chase camera (mouse-drag orbits/panning around the ship; eases back when released)
    if (!camDrag.active) {
      const decay = Math.pow(0.03, dt);
      camDrag.yaw *= decay;
      camDrag.pitch *= decay;
    }
    const back = new THREE.Vector3(0, 0, 1).applyQuaternion(shipGroup.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(shipGroup.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(shipGroup.quaternion);
    const camOff = back.clone().multiplyScalar(13).addScaledVector(up, 4.5);
    camOff.applyAxisAngle(up, camDrag.yaw);
    camOff.applyAxisAngle(right, camDrag.pitch);
    const camWant = shipGroup.position.clone().add(camOff);
    camPos.lerp(camWant, 1 - Math.pow(0.002, dt));
    camTarget.lerp(shipGroup.position.clone().addScaledVector(fwd.normalize(), 12), 1 - Math.pow(0.002, dt));

    // dock proximity: nearest station within 22 units
    let near = false;
    for (const s of stationMeshes) {
      if (s.mesh.position.distanceTo(shipGroup.position) < 22) { near = true; break; }
    }
    if (near !== ff.dockNear) {
      ff.dockNear = near;
      if (onDockNear) onDockNear(near);
    }
  }

  function setMode(m) { mode = m; }
  function getFlightProgress() { return flight ? Math.min(1, flight.t / flight.seconds) : 1; }

  return {
    init, update, buildSystem, buildShip, startFlight, skipFlight,
    setMode, getFlightProgress,
    startFreeFly, stopFreeFly, setDockCallback, getFreeFlyThrottle,
    getFreeFlyPois, getShipPose, flyToPoi, cancelAuto, getFreeFlyAuto,
    get camera() { return camera; },
  };
})();