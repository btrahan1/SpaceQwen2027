/* ============ SPACE QWEN 2027 — main game controller / UI ============ */
"use strict";

/* ---------- tiny helpers ---------- */
const $ = (id) => document.getElementById(id);
function show(el) { el.classList.remove("hidden"); }
function hide(el) { el.classList.add("hidden"); }
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}
function fatal(msg) {
  const el = $("fatal");
  if (!el) return;
  el.textContent = "FATAL: " + msg;
  show(el);
}
window.addEventListener("error", (e) => {
  try { fatal(e.message + (e.filename ? " @" + e.filename + ":" + e.lineno : "")); } catch (_) {}
});

/* ---------- constants ---------- */
const START_CREDITS = 12000;
const START_FUEL = 100;
const FUEL_PRICE = 10;         // 1 fuel unit = 10 CR at port refuel
const FUEL_PER_CR = 0.1;       // fuel units burned per jump = flightCost * 0.1
const TIME_SCALE = 0.02;       // game-hours per real second while docked
const MAP_PAD = 34;

function fuelNeeded(state, fromSysId, toSysId) {
  return Math.max(1, Math.ceil(flightCost(state, fromSysId, toSysId) * FUEL_PER_CR));
}

/* ---------- runtime ---------- */
let state = null;              // full game state (persisted)
let screen = "title";          // title | map | flight | port
let selectedPortId = null;
let activeMissionId = null;
let saveTimer = null;
let lastTs = 0;
let mapDirty = true;
let mapHits = [];              // {x,y,sys} in CSS pixels
let mapW = 0, mapH = 0;
let msgTimer = null;

/* ---------- messaging ---------- */
function toast(msg, ms) {
  const el = $("hud-msg");
  el.textContent = msg;
  el.classList.add("show");
  if (msgTimer) clearTimeout(msgTimer);
  msgTimer = setTimeout(() => el.classList.remove("show"), ms || 2600);
}

/* ---------- persistence ---------- */
function api(path, opts) {
  return fetch(path, opts).then((r) => {
    if (!r.ok) return r.text().then((t) => { throw new Error("HTTP " + r.status + ": " + t.slice(0, 120)); });
    return r.json();
  });
}
function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveTimer = null;
    if (!state) return;
    api("/api/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ save: state }),
    }).catch(() => {});
  }, 1200);
}
function saveNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!state) return Promise.resolve();
  return api("/api/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ save: state }),
  }).catch(() => {});
}

/* ---------- state construction ---------- */
function buildState(saved) {
  const seed = (saved && saved.seed) || (saved && saved.game && saved.game.seed) ||
    ((Date.now() ^ Math.floor(Math.random() * 1e9)) >>> 0);
  const galaxy = generateGalaxy(seed >>> 0);
  const startPort = galaxy.ports[0];
  const st = {
    version: 1,
    commander: (saved && saved.commander) || "Commander",
    created: (saved && saved.created) || Date.now() / 1000,
    seed: seed >>> 0,
    galaxy,
    time: 0,
    credits: START_CREDITS,
    fuel: START_FUEL,
    shipId: "s0",
    ships: {
      s0: { shipId: "sparrow", upgrades: { cargo: 0, engine: 0, scanner: 0, shield: 0 } },
    },
    cargo: {},
    location: { systemId: startPort.systemId, portId: startPort.id, docked: true },
    missions: { offers: {}, active: null },
    activeMissionId: null,
    nextMissionId: 1,
    missionSeed: (hashStr(String(seed)) ^ 0x5bd1e995) >>> 0,
  };
  // migrate a previously saved full state
  if (saved && saved.ships && saved.galaxy && saved.location) {
    st.time = saved.time || 0;
    st.credits = saved.credits != null ? saved.credits : START_CREDITS;
    st.fuel = saved.fuel != null ? saved.fuel : START_FUEL;
    st.shipId = saved.shipId || "s0";
    st.ships = saved.ships;
    st.cargo = saved.cargo || {};
    st.location = saved.location;
    st.missions = saved.missions || { offers: {}, active: null };
    st.activeMissionId = saved.activeMissionId || null;
    st.nextMissionId = saved.nextMissionId || 1;
    st.missionSeed = saved.missionSeed || st.missionSeed;
    st.created = saved.created || st.created;
  }
  return st;
}

/* ---------- screens ---------- */
function setScreen(name) {
  screen = name;
  hide($("title-screen"));
  hide($("map-screen"));
  hide($("port-screen"));
  hide($("flight-overlay"));
  hide($("hud"));
  hide($("freefly-hud"));
  if (name === "title") {
    Scene3D.setMode("title");
    show($("title-screen"));
  } else if (name === "map") {
    Scene3D.setMode("system");
    show($("hud"));
    show($("map-screen"));
    mapDirty = true;
  } else if (name === "flight") {
    show($("flight-overlay"));
  } else if (name === "port") {
    Scene3D.setMode("system");
    show($("hud"));
    show($("port-screen"));
  }
  updateHUD();
}

function updateHUD() {
  if (!state) return;
  const port = state.galaxy.ports[state.location.portId];
  const sys = state.galaxy.systems[state.location.systemId];
  $("hud-name").textContent = state.commander;
  $("hud-credits").textContent = fmtCR(state.credits);
  $("hud-networth").textContent = fmtCR(netWorth(state));
  $("hud-ship").textContent = shipDef(state).name;
  $("hud-cargo").textContent = cargoUsed(state) + "/" + cargoCapacity(state);
  $("hud-fuel").textContent = Math.floor(state.fuel);
  $("hud-loc").textContent = port.name + " / " + sys.name;
  const sec = Math.round(sys.security * 100) + "%";
  $("hud-sec").textContent = sec + (isRisky(sys) ? " !" : "");
}

/* ---------- title screen ---------- */
function initTitle() {
  api("/api/state").then((saved) => {
    if (saved) show($("btn-continue"));
    else maybeAutoIntro();
  }).catch(() => {});

  $("btn-newgame").addEventListener("click", () => {
    const p = $("newgame-panel");
    if (p.classList.contains("hidden")) { show(p); $("inp-name").focus(); }
    else hide(p);
  });
  $("btn-launch").addEventListener("click", launchNewGame);
  $("inp-name").addEventListener("keydown", (e) => { if (e.key === "Enter") launchNewGame(); });
  $("btn-continue").addEventListener("click", continueGame);
  $("btn-intro").addEventListener("click", playIntro);
  $("btn-intro-skip").addEventListener("click", stopIntro);
  $("intro-video").addEventListener("ended", stopIntro);
}

function playIntro() {
  const v = $("intro-video");
  v.src = "textures/intro.mp4";
  show($("intro-overlay"));
  v.currentTime = 0;
  const p = v.play();
  if (p && p.catch) p.catch(() => {});
}
function maybeAutoIntro() {
  // first launch (no save): auto-play the intro if the video exists
  fetch("textures/intro.mp4", { method: "HEAD" }).then((r) => {
    if (r.ok) playIntro();
  }).catch(() => {});
}
function stopIntro() {
  const v = $("intro-video");
  v.pause();
  hide($("intro-overlay"));
}

function launchNewGame() {
  const name = $("inp-name").value.trim() || "Commander";
  $("btn-launch").disabled = true;
  api("/api/new", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
  }).then((saved) => {
    state = buildState(saved);
    enterGame();
  }).catch((e) => {
    $("btn-launch").disabled = false;
    const err = $("newgame-err");
    err.textContent = "SERVER UNREACHABLE: " + e.message;
    show(err);
  });
}

function continueGame() {
  api("/api/state").then((saved) => {
    if (!saved) { toast("NO SAVE FOUND"); return; }
    state = buildState(saved);
    enterGame();
  }).catch((e) => toast("LOAD FAILED: " + e.message));
}

function enterGame() {
  hide($("title-screen"));
  show($("hud"));
  Scene3D.buildShip(state.ships[state.shipId].shipId);
  Scene3D.buildSystem(state.galaxy.systems[state.location.systemId], state);
  refreshPortMissions(state, state.location.portId);
  setScreen("port");
  renderPort();
  toast("WELCOME ABOARD, " + state.commander.toUpperCase(), 3500);
  scheduleSave();
}

/* ---------- star map ---------- */
function mapScale() {
  return Math.min((mapW - MAP_PAD * 2) / 200, (mapH - MAP_PAD * 2) / 200);
}
function sysToMap(s) {
  const sc = mapScale();
  return { x: mapW / 2 + s.x * sc, y: mapH / 2 + s.y * sc };
}

function drawMap() {
  const cv = $("starmap");
  const wrap = $("map-canvas-wrap");
  mapW = wrap.clientWidth; mapH = wrap.clientHeight;
  if (mapW < 10 || mapH < 10) return;
  const dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(mapW * dpr) || cv.height !== Math.round(mapH * dpr)) {
    cv.width = Math.round(mapW * dpr);
    cv.height = Math.round(mapH * dpr);
  }
  const ctx = cv.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, mapW, mapH);

  const g = state.galaxy;
  const curSys = state.location.systemId;
  mapHits = [];

  // faint grid
  ctx.strokeStyle = "rgba(53,224,255,0.06)";
  ctx.lineWidth = 1;
  for (let gx = MAP_PAD; gx < mapW; gx += 48) {
    ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, mapH); ctx.stroke();
  }
  for (let gy = MAP_PAD; gy < mapH; gy += 48) {
    ctx.beginPath(); ctx.moveTo(0, gy); ctx.lineTo(mapW, gy); ctx.stroke();
  }

  // routes between nearby systems
  ctx.strokeStyle = "rgba(53,224,255,0.10)";
  for (let i = 0; i < g.systems.length; i++) {
    for (let j = i + 1; j < g.systems.length; j++) {
      const a = g.systems[i], b = g.systems[j];
      if (systemDistance(a, b) < 70) {
        const pa = sysToMap(a), pb = sysToMap(b);
        ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke();
      }
    }
  }

  // systems
  const facCol = { us: "#35e0ff", kg: "#ffb347", ft: "#ff5ad5" };
  for (const s of g.systems) {
    const p = sysToMap(s);
    const isCur = s.id === curSys;
    const col = facCol[s.faction] || "#35e0ff";
    // glow
    const grad = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, isCur ? 22 : 14);
    grad.addColorStop(0, col);
    grad.addColorStop(1, "rgba(0,0,0,0)");
    ctx.globalAlpha = isCur ? 0.55 : 0.35;
    ctx.fillStyle = grad;
    ctx.beginPath(); ctx.arc(p.x, p.y, isCur ? 22 : 14, 0, Math.PI * 2); ctx.fill();
    ctx.globalAlpha = 1;
    // core
    ctx.fillStyle = isCur ? "#ffffff" : col;
    ctx.beginPath(); ctx.arc(p.x, p.y, isCur ? 5 : 3.5, 0, Math.PI * 2); ctx.fill();
    if (isCur) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(p.x, p.y, 9, 0, Math.PI * 2); ctx.stroke();
    }
    // label
    ctx.font = "11px Consolas, monospace";
    ctx.fillStyle = isCur ? "#eafcff" : "rgba(207,238,247,0.75)";
    ctx.fillText(s.name, p.x + 10, p.y - 8);
    ctx.font = "9px Consolas, monospace";
    ctx.fillStyle = isRisky(s) ? "#ff6d7a" : "rgba(109,147,163,0.8)";
    ctx.fillText("SEC " + Math.round(s.security * 100) + "%" + (isRisky(s) ? " ⚠" : ""), p.x + 10, p.y + 4);
    mapHits.push({ x: p.x, y: p.y, sys: s });
  }
}

function initMap() {
  const cv = $("starmap");
  cv.addEventListener("mousemove", (e) => {
    const r = cv.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    let best = null, bd = 22;
    for (const h of mapHits) {
      const d = Math.hypot(h.x - mx, h.y - my);
      if (d < bd) { bd = d; best = h; }
    }
    const tip = $("map-tooltip");
    if (best) {
      const s = best.sys;
      const nPorts = state.galaxy.ports.filter((p) => p.systemId === s.id).length;
      tip.innerHTML =
        "<div style='color:var(--cyan);letter-spacing:2px'>" + esc(s.name) + "</div>" +
        "<div class='dim'>FACTION: " + esc(s.faction.toUpperCase()) + " &middot; SEC " + Math.round(s.security * 100) + "%</div>" +
        "<div class='dim'>PORTS: " + nPorts + (isRisky(s) ? " &middot; <span style='color:var(--bad)'>LAWLESS</span>" : "") + "</div>";
      tip.style.left = Math.min(mapW - 270, mx + 16) + "px";
      tip.style.top = Math.max(0, my - 10) + "px";
      show(tip);
    } else hide(tip);
  });
  cv.addEventListener("mouseleave", () => hide($("map-tooltip")));
  cv.addEventListener("click", (e) => {
    const r = cv.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    let best = null, bd = 26;
    for (const h of mapHits) {
      const d = Math.hypot(h.x - mx, h.y - my);
      if (d < bd) { bd = d; best = h; }
    }
    if (best) openPortPanel(best.sys);
  });
  $("pp-close").addEventListener("click", () => hide($("port-panel")));
  $("pp-course").addEventListener("click", setCourse);
  window.addEventListener("resize", () => { mapDirty = true; });
}

function openPortPanel(sys) {
  selectedPortId = null;
  $("pp-system").textContent = sys.name;
  $("pp-port").textContent = "SELECT DESTINATION PORT";
  $("pp-dist").textContent = "—";
  $("pp-time").textContent = "—";
  $("pp-fuel").textContent = "—";
  $("pp-course").disabled = true;
  const list = $("pp-ports");
  list.innerHTML = "";
  const facName = { us: "UNITED STARS", kg: "KESTREL GUILD", ft: "FREE TRADERS" };
  for (const p of state.galaxy.ports.filter((p) => p.systemId === sys.id)) {
    const b = document.createElement("button");
    b.className = "pp-port-btn";
    b.innerHTML = esc(p.name) + (p.shipyard ? " <span class='dim'>[YARD]</span>" : "") +
      " <span class='fac'>" + esc(facName[p.faction] || p.faction) + "</span>";
    b.addEventListener("click", () => {
      selectedPortId = p.id;
      list.querySelectorAll(".pp-port-btn").forEach((x) => x.classList.remove("selected"));
      b.classList.add("selected");
      $("pp-port").textContent = p.name;
      updateCourseInfo();
    });
    list.appendChild(b);
  }
  show($("port-panel"));
  hide($("map-tooltip"));
}

function updateCourseInfo() {
  if (selectedPortId == null) return;
  const from = state.location.systemId;
  const to = portId2system(selectedPortId, state);
  const need = fuelNeeded(state, from, to);
  const secs = flightSeconds(state, from, to);
  $("pp-dist").textContent = Math.round(systemDistance(state.galaxy.systems[from], state.galaxy.systems[to]));
  $("pp-time").textContent = secs.toFixed(1) + " s";
  $("pp-fuel").textContent = need;
  $("pp-course").disabled = state.fuel < need;
  $("pp-course").textContent = state.fuel < need ? "INSUFFICIENT FUEL" : "▸ SET COURSE";
}

function setCourse() {
  if (selectedPortId == null) return;
  const from = state.location.systemId;
  const to = portId2system(selectedPortId, state);
  if (from === to) { toast("ALREADY IN THIS SYSTEM"); return; }
  const need = fuelNeeded(state, from, to);
  if (state.fuel < need) { toast("INSUFFICIENT FUEL — REFUEL AT A PORT"); return; }

  state.fuel -= need;
  const destPortId = selectedPortId;
  const destSys = state.galaxy.systems[to];
  const fromSys = state.galaxy.systems[from];
  const secs = flightSeconds(state, from, to);

  hide($("port-panel"));
  hide($("map-screen"));
  setScreen("flight");
  $("flight-route").textContent = fromSys.name + "  ▸  " + destSys.name + "   //  FUEL -" + need + " UNITS";
  $("flight-bar").style.width = "0%";

  Scene3D.startFlight(fromSys, destSys, secs, () => {
    state.location = { systemId: to, portId: destPortId, docked: true };
    state.time += secs / 3600;
    tickMarket(state, secs / 3600);
    refreshPortMissions(state, destPortId);
    Scene3D.buildSystem(destSys, state);
    setScreen("port");
    renderPort();
    updateHUD();
    scheduleSave();
    const sys = destSys;
    toast("DOCKED AT " + state.galaxy.ports[destPortId].name.toUpperCase() +
      (isRisky(sys) ? " — LAWLESS SYSTEM, MIND THE PIRATES" : ""), 3200);
  });
}

/* ---------- port view ---------- */
function initPort() {
  document.querySelectorAll(".tab").forEach((t) => {
    t.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
      t.classList.add("active");
      document.querySelectorAll(".tab-body").forEach((b) => hide(b));
      show($("tab-" + t.dataset.tab));
      renderTab(t.dataset.tab);
    });
  });
  $("btn-map").addEventListener("click", () => { setScreen("map"); mapDirty = true; });
  $("btn-backport").addEventListener("click", () => setScreen("port"));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && screen === "map") setScreen("port");
  });
  $("btn-refuel").addEventListener("click", refuel);
  $("btn-savequit").addEventListener("click", () => {
    saveNow().then(() => { location.reload(); });
  });
  $("btn-skip").addEventListener("click", () => Scene3D.skipFlight());
}

/* ---------- free flight ---------- */
let ffDockNear = false;
let ffAutoLabel = null;         // {kind, index, name} while autopilot is engaged
const MM = 190, MMC = MM / 2, MMR = 86;   // minimap size / center / radius
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];

function planetName(i) { return "Planet " + (ROMAN[i] || (i + 1)); }

function poiName(kind, index) {
  if (kind === "station") {
    const p = state && state.galaxy.ports[Scene3D._lastPois.stations[index].portId];
    return p ? p.name : "Station";
  }
  return planetName(index);
}

function initFreeFly() {
  $("btn-freefly").addEventListener("click", enterFreeFly);
  $("btn-dock").addEventListener("click", () => exitFreeFly(true));
  $("btn-freefly-exit").addEventListener("click", () => exitFreeFly(false));
  document.addEventListener("keydown", (e) => {
    if (screen !== "freefly") return;
    if (e.key === "Escape") exitFreeFly(false);
    if (e.code === "KeyE" && ffDockNear) exitFreeFly(true);
  });
  const mm = $("ff-minimap");
  mm.addEventListener("click", (e) => {
    const r = mm.getBoundingClientRect();
    const mx = (e.clientX - r.left) * (MM / r.width);
    const my = (e.clientY - r.top) * (MM / r.height);
    const hit = pickMinimapPoi(mx, my);
    if (hit) {
      if (Scene3D.flyToPoi(hit.kind, hit.index)) {
        ffAutoLabel = { kind: hit.kind, index: hit.index, name: poiName(hit.kind, hit.index) };
        toast("AUTOPILOT ENGAGED — FLYING TO " + ffAutoLabel.name.toUpperCase());
      }
    }
  });
}

function pickMinimapPoi(mx, my) {
  const pois = Scene3D.getFreeFlyPois();
  Scene3D._lastPois = pois;
  let best = null, bestD = 16;
  pois.stations.forEach((s, i) => {
    const p = worldToMinimap(s.pos);
    const d = Math.hypot(p.x - mx, p.y - my);
    if (d < bestD) { bestD = d; best = { kind: "station", index: i }; }
  });
  pois.planets.forEach((pl, i) => {
    const p = worldToMinimap(pl.pos);
    const d = Math.hypot(p.x - mx, p.y - my);
    if (d < bestD) { bestD = d; best = { kind: "planet", index: i }; }
  });
  return best;
}

function worldToMinimap(v) {
  return { x: MMC + (v.x / 420) * MMR, y: MMC + (v.z / 420) * MMR };
}

function drawMinimap() {
  const mm = $("ff-minimap");
  const ctx = mm.getContext("2d");
  ctx.clearRect(0, 0, MM, MM);
  const pose = Scene3D.getShipPose();
  const pois = Scene3D.getFreeFlyPois();
  Scene3D._lastPois = pois;

  // boundary ring
  ctx.strokeStyle = "rgba(53,224,255,0.25)";
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.arc(MMC, MMC, MMR, 0, Math.PI * 2); ctx.stroke();

  // sun
  const sg = ctx.createRadialGradient(MMC, MMC, 0, MMC, MMC, 10);
  sg.addColorStop(0, "rgba(255,220,140,1)");
  sg.addColorStop(1, "rgba(255,160,40,0)");
  ctx.fillStyle = sg;
  ctx.beginPath(); ctx.arc(MMC, MMC, 10, 0, Math.PI * 2); ctx.fill();

  // planets
  for (const pl of pois.planets) {
    const p = worldToMinimap(pl.pos);
    const rad = Math.max(2.5, Math.min(7, pl.size * 0.35));
    ctx.fillStyle = "rgba(" + Math.round(pl.color.r * 255) + "," + Math.round(pl.color.g * 255) + "," + Math.round(pl.color.b * 255) + ",0.95)";
    ctx.beginPath(); ctx.arc(p.x, p.y, rad, 0, Math.PI * 2); ctx.fill();
  }

  // stations (cyan diamonds)
  for (const s of pois.stations) {
    const p = worldToMinimap(s.pos);
    ctx.fillStyle = "#35e0ff";
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-2.5, -2.5, 5, 5);
    ctx.restore();
  }

  // ship (triangle pointing along heading)
  if (pose) {
    const p = worldToMinimap(pose.pos);
    const ang = Math.atan2(pose.fwd.x, -pose.fwd.z);
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(ang);
    ctx.fillStyle = "#ffb02e";
    ctx.beginPath();
    ctx.moveTo(0, -6); ctx.lineTo(4, 5); ctx.lineTo(-4, 5);
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // autopilot target marker
  if (ffAutoLabel) {
    const arr = ffAutoLabel.kind === "station" ? pois.stations : pois.planets;
    const t = arr[ffAutoLabel.index];
    if (t) {
      const p = worldToMinimap(t.pos);
      ctx.strokeStyle = "#ffb02e";
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p.x, p.y, 9 + Math.sin(Date.now() / 180) * 2, 0, Math.PI * 2); ctx.stroke();
    }
  }
}

function enterFreeFly() {
  if (!state) return;
  screen = "freefly";
  ffAutoLabel = null;
  hide($("port-screen"));
  hide($("map-screen"));
  hide($("flight-overlay"));
  show($("hud"));
  show($("freefly-hud"));
  $("btn-dock").classList.add("hidden");
  ffDockNear = false;
  Scene3D.startFreeFly((near) => {
    ffDockNear = near;
    $("btn-dock").classList.toggle("hidden", !near);
  });
}
function exitFreeFly(docked) {
  Scene3D.stopFreeFly();
  Scene3D.cancelAuto();
  ffAutoLabel = null;
  hide($("freefly-hud"));
  setScreen("port");
  if (docked) toast("DOCKED — WELCOME BACK, COMMANDER");
}

function refuel() {
  const missing = START_FUEL - state.fuel;
  if (missing <= 0) { toast("TANKS ALREADY FULL"); return; }
  const cost = Math.ceil(missing) * FUEL_PRICE;
  if (state.credits < cost) { toast("INSUFFICIENT CREDITS — REFUEL COSTS " + fmtCR(cost)); return; }
  state.credits -= cost;
  state.fuel = START_FUEL;
  toast("TANKS FULL — -" + fmtCR(cost) + " CR");
  updateHUD();
  scheduleSave();
}

function renderPort() {
  const port = state.galaxy.ports[state.location.portId];
  const sys = state.galaxy.systems[port.systemId];
  const facName = { us: "UNITED STARS", kg: "KESTREL GUILD", ft: "FREE TRADERS" };
  $("port-title").textContent = port.name.toUpperCase();
  $("port-sub").textContent = sys.name + " SYSTEM // " + (facName[port.faction] || port.faction) +
    " // SECURITY " + Math.round(sys.security * 100) + "%" + (isRisky(sys) ? " // ⚠ LAWLESS" : "");
  // faction station backdrop
  const ps = $("port-screen");
  ps.classList.remove("fac-us", "fac-kg", "fac-ft");
  ps.classList.add("fac-" + port.faction);
  renderTab(activeTab());
}

function activeTab() {
  const t = document.querySelector(".tab.active");
  return t ? t.dataset.tab : "market";
}

function renderTab(name) {
  if (name === "market") renderMarket();
  else if (name === "missions") renderMissions();
  else if (name === "shipyard") renderShipyard();
  else if (name === "upgrades") renderUpgrades();
  else if (name === "status") renderStatus();
  updateHUD();
}

/* ----- market ----- */
let tradeQtySel = 1;   // 1 | 5 | 10 | 25 | "max"

function resolveTradeQty(comId, dir) {
  const price = commodityPrice(state, state.location.portId, comId);
  const free = cargoCapacity(state) - cargoUsed(state);
  const held = state.cargo[comId] || 0;
  let max;
  if (dir > 0) {
    max = Math.min(free, Math.floor(state.credits / Math.max(1, price)));
  } else {
    max = held;
  }
  if (tradeQtySel === "max") return max;
  return Math.min(tradeQtySel, max);
}

function renderMarket() {
  const portId = state.location.portId;
  const cap = cargoCapacity(state);
  const used = cargoUsed(state);
  const free = cap - used;
  const scan = scannerTier(state);

  // quantity selector bar
  const qtys = [1, 5, 10, 25, "max"];
  let qtyBar = "<div class='qty-bar'><span class='dim'>TRADE QTY</span>";
  for (const q of qtys) {
    const label = q === "max" ? "MAX" : "x" + q;
    const active = tradeQtySel === q ? " active" : "";
    qtyBar += "<button class='btn btn-sm qty-btn" + active + "' data-qty='" + q + "'>" + label + "</button>";
  }
  qtyBar += "</div>";

  let html = qtyBar +
    "<table class='data'><thead><tr>" +
    "<th>COMMODITY</th><th class='num'>PRICE</th><th class='num'>HELD</th>" +
    "<th class='num'>BUY</th><th class='num'>SELL</th></tr></thead><tbody>";
  for (const c of COMMODITIES) {
    const vis = priceVisible(state, portId, c.id);
    const price = vis.price;
    const held = state.cargo[c.id] || 0;
    const diff = price - c.base;
    const cls = !vis.exact ? "???" : diff > c.base * 0.06 ? "price-up" : diff < -c.base * 0.06 ? "price-down" : "price-base";
    const priceTxt = vis.exact ? fmtCR(price) + " cr" : "~" + fmtCR(price) + " cr";
    const buyQty = resolveTradeQty(c.id, 1);
    const sellQty = resolveTradeQty(c.id, -1);
    const canBuy = buyQty > 0;
    const canSell = sellQty > 0;
    const buyLabel = tradeQtySel === "max" ? "BUY MAX" : "BUY " + tradeQtySel;
    const sellLabel = tradeQtySel === "max" ? "SELL MAX" : "SELL " + tradeQtySel;
    html += "<tr>" +
      "<td>" + esc(c.name) + "</td>" +
      "<td class='num " + cls + "'>" + priceTxt + "</td>" +
      "<td class='num'>" + held + "</td>" +
      "<td class='num'><button class='btn btn-sm btn-buy' data-buy='" + c.id + "'" + (canBuy ? "" : " disabled") + ">" + buyLabel + "</button></td>" +
      "<td class='num'><button class='btn btn-sm btn-sell' data-sell='" + c.id + "'" + (canSell ? "" : " disabled") + ">" + sellLabel + "</button></td>" +
      "</tr>";
  }
  html += "</tbody></table>";
  html += "<div class='dim' style='margin-top:10px;font-size:11px'>CARGO " + used + "/" + cap +
    " &middot; FREE " + free + " &middot; SCANNER T" + scan +
    (scan < 2 ? " <span class='amber'>(approximate prices — upgrade scanner for exact)</span>" : "") + "</div>";
  const el = $("tab-market");
  el.innerHTML = html;
  el.querySelectorAll(".qty-btn").forEach((b) => b.addEventListener("click", () => {
    const q = b.dataset.qty;
    tradeQtySel = q === "max" ? "max" : parseInt(q, 10);
    renderMarket();
  }));
  el.querySelectorAll("[data-buy]").forEach((b) => b.addEventListener("click", () => trade(b.dataset.buy, 1)));
  el.querySelectorAll("[data-sell]").forEach((b) => b.addEventListener("click", () => trade(b.dataset.sell, -1)));
}

function trade(comId, dir) {
  const portId = state.location.portId;
  const price = commodityPrice(state, portId, comId);
  const qty = resolveTradeQty(comId, dir);
  if (qty <= 0) {
    toast(dir > 0 ? "CANNOT BUY — CHECK CREDITS / CARGO" : "NOTHING TO SELL");
    return;
  }
  if (dir > 0) {
    const cost = price * qty;
    if (state.credits < cost) { toast("INSUFFICIENT CREDITS"); return; }
    state.credits -= cost;
    state.cargo[comId] = (state.cargo[comId] || 0) + qty;
    applyTradeReaction(state, portId, comId, qty, true);
    toast("BOUGHT " + qty + " x " + COMMODITIES.find((c) => c.id === comId).name + " FOR " + fmtCR(cost) + " CR");
  } else {
    state.cargo[comId] -= qty;
    if (state.cargo[comId] === 0) delete state.cargo[comId];
    state.credits += price * qty;
    applyTradeReaction(state, portId, comId, qty, false);
    toast("SOLD " + qty + " x " + COMMODITIES.find((c) => c.id === comId).name + " FOR " + fmtCR(price * qty) + " CR");
  }
  state.time += 0.1;
  renderMarket();
  scheduleSave();
}

/* ----- missions ----- */
function renderMissions() {
  const portId = state.location.portId;
  refreshPortMissions(state, portId);
  const el = $("tab-missions");
  let html = "";

  if (state.missions.active) {
    const m = state.missions.active;
    const com = COMMODITIES.find((c) => c.id === m.commodity);
    const held = state.cargo[m.commodity] || 0;
    const done = held >= m.qty;
    html += "<div class='card owned'><h3>▸ ACTIVE CONTRACT — " + esc(m.title) + "</h3>" +
      "<div class='meta'>DELIVER " + m.qty + "× " + esc(com.name) + " TO " + esc(m.toPort.name) +
      " (" + esc(state.galaxy.systems[m.toPort.systemId].name) + ") &middot; PAYOUT " + fmtCR(m.payout) + " CR</div>" +
      "<div class='row'><span>HELD: " + held + "/" + m.qty + "</span>" +
      (done ? "<button class='btn btn-sm btn-buy' id='btn-complete'>COMPLETE ▸</button>"
            : "<span class='dim'>CARRY " + (m.qty - held) + " MORE UNIT(S)</span>") +
      "</div></div>";
  }

  const offers = state.missions.offers[String(portId)] || [];
  if (!offers.length) html += "<div class='dim'>NO CONTRACTS POSTED HERE. CHECK BACK LATER.</div>";
  for (const m of offers) {
    const com = COMMODITIES.find((c) => c.id === m.commodity);
    const hrs = Math.max(0, (m.expires - state.time));
    html += "<div class='card'><h3>" + esc(m.title) + "</h3>" +
      "<div class='meta'>" + m.qty + "× " + esc(com.name) + " &middot; FROM " + esc(m.fromPort.name) +
      " → " + esc(m.toPort.name) + " (" + esc(state.galaxy.systems[m.toPort.systemId].name) + ")</div>" +
      "<div class='row'><span>PAYOUT <span class='amber'>" + fmtCR(m.payout) + " CR</span> &middot; EXPIRES IN " + fmtTime(hrs) + "</span>" +
      (state.missions.active
        ? "<span class='dim'>BUSY</span>"
        : "<button class='btn btn-sm' data-accept='" + m.id + "'>ACCEPT</button>") +
      "</div></div>";
  }
  el.innerHTML = html;
  el.querySelectorAll("[data-accept]").forEach((b) => b.addEventListener("click", () => acceptMission(b.dataset.accept)));
  const cb = $("btn-complete");
  if (cb) cb.addEventListener("click", completeMission);
}

function acceptMission(id) {
  if (state.missions.active) { toast("FINISH YOUR CURRENT CONTRACT FIRST"); return; }
  const portId = state.location.portId;
  const list = state.missions.offers[String(portId)] || [];
  const m = list.find((x) => x.id === id);
  if (!m) return;
  state.missions.offers[String(portId)] = list.filter((x) => x.id !== id);
  state.missions.active = m;
  state.activeMissionId = m.id;
  toast("CONTRACT ACCEPTED — DELIVER TO " + m.toPort.name.toUpperCase());
  renderMissions();
  scheduleSave();
}

function completeMission() {
  const m = state.missions.active;
  if (!m) return;
  if ((state.cargo[m.commodity] || 0) < m.qty) { toast("INSUFFICIENT CARGO"); return; }
  state.cargo[m.commodity] -= m.qty;
  if (state.cargo[m.commodity] === 0) delete state.cargo[m.commodity];
  state.credits += m.payout;
  state.missions.active = null;
  state.activeMissionId = null;
  toast("CONTRACT COMPLETE — +" + fmtCR(m.payout) + " CR", 3500);
  renderMissions();
  scheduleSave();
}

/* ----- shipyard ----- */
function renderShipyard() {
  const port = state.galaxy.ports[state.location.portId];
  const el = $("tab-shipyard");
  if (!port.shipyard) {
    el.innerHTML = "<div class='card'><h3>NO SHIPYARD</h3><div class='meta'>THIS PORT HAS NO SHIPYARD. " +
      "LOOK FOR A SYSTEM WITH A [YARD] PORT ON THE STAR MAP.</div></div>";
    return;
  }
  let html = "";
  for (const s of SHIPS) {
    const owned = Object.values(state.ships).some((x) => x.shipId === s.id);
    const isCurrent = shipDef(state).id === s.id;
    const canBuy = !owned && state.credits >= s.price;
    html += "<div class='card" + (owned ? " owned" : "") + (isCurrent ? " current" : "") + "'>" +
      "<div class='row'><div><h3>" + esc(s.name) + " <span class='dim'>// " + esc(s.cls) + "</span></h3>" +
      "<div class='meta'>CARGO " + s.cargo + " &middot; SPEED ×" + s.speed.toFixed(2) + " &middot; " + fmtCR(s.price) + " CR</div>" +
      "<div class='dim' style='font-size:12px'>" + esc(s.desc) + "</div></div>" +
      "<div>" + (isCurrent ? "<span class='amber'>ACTIVE SHIP</span>"
        : owned ? "<button class='btn btn-sm' data-switch='" + s.id + "'>SET ACTIVE</button>"
        : "<button class='btn btn-sm btn-amber' data-ship='" + s.id + "'" + (canBuy ? "" : " disabled") + ">BUY</button>") +
      "</div></div></div>";
  }
  el.innerHTML = html;
  el.querySelectorAll("[data-ship]").forEach((b) => b.addEventListener("click", () => buyShip(b.dataset.ship)));
  el.querySelectorAll("[data-switch]").forEach((b) => b.addEventListener("click", () => switchShip(b.dataset.switch)));
}

function buyShip(shipId) {
  const def = SHIPS.find((s) => s.id === shipId);
  if (!def || state.credits < def.price) { toast("INSUFFICIENT CREDITS"); return; }
  state.credits -= def.price;
  const id = "s" + (Object.keys(state.ships).length);
  state.ships[id] = { shipId, upgrades: { cargo: 0, engine: 0, scanner: 0, shield: 0 } };
  state.shipId = id;
  Scene3D.buildShip(shipId);
  toast("NEW SHIP DELIVERED: " + def.name.toUpperCase());
  renderShipyard();
  scheduleSave();
}

function switchShip(shipId) {
  const entry = Object.entries(state.ships).find(([, x]) => x.shipId === shipId);
  if (!entry) return;
  state.shipId = entry[0];
  Scene3D.buildShip(shipId);
  toast("ACTIVE SHIP: " + SHIPS.find((s) => s.id === shipId).name.toUpperCase());
  renderShipyard();
  scheduleSave();
}

/* ----- upgrades ----- */
function renderUpgrades() {
  const ship = state.ships[state.shipId];
  const el = $("tab-upgrades");
  let html = "<div class='dim' style='margin-bottom:10px;font-size:11px'>UPGRADES APPLY TO THE ACTIVE SHIP (" +
    esc(shipDef(state).name) + ") AND CARRY OVER IF YOU SWITCH.</div>";
  for (const u of UPGRADES) {
    const tier = ship.upgrades[u.id];
    const maxed = tier >= 3;
    const cost = maxed ? 0 : u.costs[tier];
    const canBuy = !maxed && state.credits >= cost;
    let pips = "";
    for (let i = 0; i < 3; i++) pips += i < tier ? "◆" : "<span class='off'>◇</span>";
    html += "<div class='card'><div class='row'><div>" +
      "<h3>" + esc(u.name) + " <span class='tier-pips'>" + pips + "</span></h3>" +
      "<div class='meta'>" + esc(u.desc) + "</div></div>" +
      "<div>" + (maxed ? "<span class='amber'>MAX TIER</span>"
        : "<button class='btn btn-sm btn-amber' data-up='" + u.id + "'" + (canBuy ? "" : " disabled") +
        ">T" + (tier + 1) + " — " + fmtCR(cost) + " CR</button>") +
      "</div></div></div>";
  }
  el.innerHTML = html;
  el.querySelectorAll("[data-up]").forEach((b) => b.addEventListener("click", () => buyUpgrade(b.dataset.up)));
}

function buyUpgrade(upId) {
  const u = UPGRADES.find((x) => x.id === upId);
  const ship = state.ships[state.shipId];
  const tier = ship.upgrades[upId];
  if (tier >= 3) return;
  const cost = u.costs[tier];
  if (state.credits < cost) { toast("INSUFFICIENT CREDITS"); return; }
  state.credits -= cost;
  ship.upgrades[upId] = tier + 1;
  toast(u.name.toUpperCase() + " UPGRADED TO TIER " + (tier + 1));
  renderUpgrades();
  scheduleSave();
}

/* ----- status ----- */
function renderStatus() {
  const ship = state.ships[state.shipId];
  const def = shipDef(state);
  const port = state.galaxy.ports[state.location.portId];
  const sys = state.galaxy.systems[port.systemId];
  const el = $("tab-status");
  let cargoRows = "";
  for (const k in state.cargo) {
    const c = COMMODITIES.find((x) => x.id === k);
    cargoRows += "<div class='stat-cell'><span class='hud-k'>" + esc(c.name) + "</span>" + state.cargo[k] + " unit(s)</div>";
  }
  if (!cargoRows) cargoRows = "<div class='stat-cell'><span class='hud-k'>CARGO</span>EMPTY</div>";
  el.innerHTML =
    "<div class='stat-grid'>" +
    "<div class='stat-cell'><span class='hud-k'>COMMANDER</span>" + esc(state.commander) + "</div>" +
    "<div class='stat-cell'><span class='hud-k'>CREDITS</span>" + fmtCR(state.credits) + " CR</div>" +
    "<div class='stat-cell'><span class='hud-k'>NET WORTH</span>" + fmtCR(netWorth(state)) + " CR</div>" +
    "<div class='stat-cell'><span class='hud-k'>SHIP</span>" + esc(def.name) + " (" + esc(def.cls) + ")</div>" +
    "<div class='stat-cell'><span class='hud-k'>CARGO HOLD</span>" + cargoUsed(state) + " / " + cargoCapacity(state) + "</div>" +
    "<div class='stat-cell'><span class='hud-k'>SPEED</span>×" + engineSpeed(state).toFixed(2) + "</div>" +
    "<div class='stat-cell'><span class='hud-k'>FUEL</span>" + Math.floor(state.fuel) + " / " + START_FUEL + " units</div>" +
    "<div class='stat-cell'><span class='hud-k'>SHIP TIME</span>" + fmtTime(state.time) + "</div>" +
    "<div class='stat-cell'><span class='hud-k'>LOCATION</span>" + esc(port.name) + " — " + esc(sys.name) + "</div>" +
    "<div class='stat-cell'><span class='hud-k'>SECURITY</span>" + Math.round(sys.security * 100) + "%" +
    (isRisky(sys) ? " <span style='color:var(--bad)'>LAWLESS</span>" : "") + "</div>" +
    "</div>" +
    "<h3 style='margin:16px 0 8px;color:var(--cyan);letter-spacing:2px;font-size:13px'>UPGRADE TIERS</h3>" +
    "<div class='stat-grid'>" + UPGRADES.map((u) =>
      "<div class='stat-cell'><span class='hud-k'>" + esc(u.name) + "</span>TIER " + ship.upgrades[u.id] + " / 3</div>"
    ).join("") + "</div>" +
    "<h3 style='margin:16px 0 8px;color:var(--cyan);letter-spacing:2px;font-size:13px'>CARGO MANIFEST</h3>" +
    "<div class='stat-grid'>" + cargoRows + "</div>" +
    "<h3 style='margin:16px 0 8px;color:var(--cyan);letter-spacing:2px;font-size:13px'>FLEET</h3>" +
    "<div class='stat-grid'>" + Object.entries(state.ships).map(([id, s]) =>
      "<div class='stat-cell'><span class='hud-k'>" + (id === state.shipId ? "▸ ACTIVE" : "HANGAR") + "</span>" +
      esc(SHIPS.find((x) => x.id === s.shipId).name) + "</div>"
    ).join("") + "</div>";
}

/* ---------- main loop ---------- */
function frame(ts) {
  const dt = Math.min(0.1, (ts - lastTs) / 1000 || 0);
  lastTs = ts;

  if (state && screen !== "title") {
    if (screen === "port") {
      // docked: time flows, markets drift
      state.time += dt * TIME_SCALE;
      tickMarket(state, dt * TIME_SCALE);
      if (Math.floor(state.time * 60) % 30 === 0) scheduleSave();
    } else if (screen === "map") {
      if (mapDirty) { drawMap(); mapDirty = false; }
    } else if (screen === "flight") {
      $("flight-bar").style.width = Math.round(Scene3D.getFlightProgress() * 100) + "%";
    } else if (screen === "freefly") {
      state.time += dt * TIME_SCALE;
      tickMarket(state, dt * TIME_SCALE);
      $("ff-throttle-fill").style.width = Math.round(Scene3D.getFreeFlyThrottle() * 100) + "%";
      drawMinimap();
      if (ffAutoLabel && !Scene3D.getFreeFlyAuto()) {
        toast("AUTOPILOT COMPLETE — " + ffAutoLabel.name.toUpperCase());
        ffAutoLabel = null;
      }
    }
    updateHUD();
  }

  Scene3D.update(dt);
  requestAnimationFrame(frame);
}

/* ---------- boot ---------- */
function boot() {
  try {
    Scene3D.init($("gl"));
  } catch (e) {
    fatal("WEBGL INIT FAILED: " + e.message);
    return;
  }
  initTitle();
  initMap();
  initPort();
  initFreeFly();
  requestAnimationFrame(frame);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}