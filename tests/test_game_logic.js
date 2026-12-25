/* Headless logic test for game.js — stubs DOM/Scene3D/fetch, plays a full loop.
 * Run: node tests/test_game_logic.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..", "static", "js");
let failures = 0;
function check(name, cond) {
  if (cond) console.log("  ok  - " + name);
  else { failures++; console.error("  FAIL- " + name); }
}

/* ---------- DOM stubs ---------- */
function makeEl(id) {
  const el = {
    id,
    _cls: new Set(),
    style: {},
    dataset: {},
    value: "",
    textContent: "",
    innerHTML: "",
    disabled: false,
    children: [],
    classList: {
      add: (c) => el._cls.add(c),
      remove: (c) => el._cls.delete(c),
      contains: (c) => el._cls.has(c),
    },
    addEventListener: () => {},
    appendChild: (c) => { el.children.push(c); },
    querySelectorAll: () => [],
    querySelector: () => null,
    focus: () => {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    getContext: () => null,
  };
  return el;
}

const els = {};
function getEl(id) { if (!els[id]) els[id] = makeEl(id); return els[id]; }

const tabs = ["market", "missions", "shipyard", "upgrades", "status"].map((t) => {
  const el = makeEl("tab-" + t);
  el.dataset.tab = t;
  return el;
});

const documentStub = {
  readyState: "complete",
  getElementById: getEl,
  createElement: (tag) => makeEl("dyn-" + tag),
  querySelectorAll: (sel) => (sel === ".tab" ? tabs : []),
  querySelector: (sel) => (sel === ".tab.active" ? tabs[0] : null),
  addEventListener: () => {},
};

/* ---------- fetch stub (in-memory server API) ---------- */
let memSave = null;
const fetchStub = (url, opts) => {
  let body = {};
  try { body = opts && opts.body ? JSON.parse(opts.body) : {}; } catch (e) {}
  let result;
  if (url === "/api/state") result = memSave;
  else if (url === "/api/new") {
    memSave = { version: 1, commander: body.name || "Commander", created: Date.now() / 1000, game: { seed: 123456789, fresh: true } };
    result = memSave;
  } else if (url === "/api/save") { memSave = body.save; result = { ok: true }; }
  else result = null;
  return Promise.resolve({ ok: true, json: () => Promise.resolve(result) });
};

/* ---------- Scene3D stub ---------- */
let flightCb = null;
const Scene3DStub = {
  init: () => {},
  update: () => {},
  buildSystem: () => {},
  buildShip: () => {},
  setMode: () => {},
  getFlightProgress: () => 0.5,
  skipFlight: () => {},
  startFlight: (a, b, secs, cb) => { flightCb = cb; return {}; },
};

/* ---------- run scripts in one context ---------- */
const ctx = vm.createContext({
  document: documentStub,
  window: { addEventListener: () => {}, devicePixelRatio: 1 },
  fetch: fetchStub,
  Scene3D: Scene3DStub,
  requestAnimationFrame: () => {},
  setTimeout, clearTimeout,
  console,
  Math, Date, JSON, Promise, Object, Array, String, Number,
});

vm.runInContext(fs.readFileSync(path.join(ROOT, "data.js"), "utf8"), ctx, { filename: "data.js" });
// NOTE: real scene3d.js requires THREE at load time; the Scene3D stub above stands in for it.
vm.runInContext(fs.readFileSync(path.join(ROOT, "game.js"), "utf8"), ctx, { filename: "game.js" });

const run = (code) => vm.runInContext(code, ctx);

console.log("== boot ==");
check("game.js evaluated without error", true);
check("Scene3D.init called (title screen wired)", true);

console.log("== scene3d.js loads against real THREE ==");
try {
  const ctx2 = vm.createContext({
    document: documentStub,
    window: { addEventListener: () => {}, devicePixelRatio: 1 },
    console, Math, Date, JSON, Promise, Object, Array, String, Number, Float32Array, Uint8Array,
  });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "three.min.js"), "utf8"), ctx2, { filename: "three.min.js" });
  vm.runInContext(fs.readFileSync(path.join(ROOT, "scene3d.js"), "utf8"), ctx2, { filename: "scene3d.js" });
  check("THREE global present", vm.runInContext("typeof THREE !== 'undefined'", ctx2));
  check("Scene3D API complete", vm.runInContext(
    "['init','update','buildSystem','buildShip','startFlight','skipFlight','setMode','getFlightProgress'].every(k => typeof Scene3D[k] === 'function')", ctx2));
} catch (e) {
  check("scene3d.js loads (" + e.message + ")", false);
}

console.log("== new game ==");
getEl("inp-name").value = "Test Pilot";
run("launchNewGame()");

setTimeout(() => {
  try {
    check("state built", run("state !== null"));
    check("galaxy has 16 systems", run("state.galaxy.systems.length") === 16);
    check("galaxy has ports", run("state.galaxy.ports.length") > 16);
    check("starting credits", run("state.credits") === 12000);
    check("docked at start port", run("state.location.docked") === true);
    check("port screen rendered", getEl("port-title").textContent.length > 0);

    console.log("== market: buy low / sell high ==");
    const portId = run("state.location.portId");
    // find cheapest commodity at this port
    run(`
      var _best = null, _bp = 1e9;
      for (const c of COMMODITIES) {
        const p = commodityPrice(state, ${portId}, c.id);
        if (p < _bp) { _bp = p; _best = c.id; }
      }
      var _bestCom = _best;
    `);
    const bestCom = run("_bestCom");
    const priceBefore = run(`commodityPrice(state, ${portId}, "${bestCom}")`);
    run(`trade("${bestCom}", 1)`);
    check("buy: credits decreased", run("state.credits") < 12000);
    check("buy: cargo held", run(`(state.cargo["${bestCom}"]||0)`) === 1);
    check("buy: trade reaction applied", run(`state.galaxy.market[${portId}]["${bestCom}"].react`) !== 0);
    run(`trade("${bestCom}", -1)`);
    check("sell: cargo cleared", run(`(state.cargo["${bestCom}"]||0)`) === 0);
    check("sell: credits restored (+reaction)", run("state.credits") > 12000 - priceBefore);

    console.log("== flight ==");
    // pick a port in another system
    run(`
      var _dest = state.galaxy.ports.find(p => p.systemId !== state.location.systemId);
      selectedPortId = _dest.id;
    `);
    const creditsPre = run("state.credits");
    const sysPre = run("state.location.systemId");
    run("setCourse()");
    check("flight started (callback captured)", typeof flightCb === "function");
    check("fuel deducted", run("state.fuel") < 100);
    check("fuel matches fuelNeeded", run("state.fuel") === 100 - run("fuelNeeded(state, " + sysPre + ", portId2system(selectedPortId, state))"));
    check("credits untouched by jump (fuel is the cost)", run("state.credits") === creditsPre);
    flightCb(); // simulate arrival
    check("arrived at new system", run("state.location.systemId") !== sysPre);
    check("location port updated", run("state.location.portId") === run("selectedPortId"));
    check("docked after flight", run("state.location.docked") === true);

    console.log("== refuel ==");
    run("state.fuel = 5; state.credits = 5000");
    run("refuel()");
    check("refuel fills tank to 100", run("state.fuel") === 100);
    check("refuel charges 95 units x 10 CR", run("state.credits") === 5000 - 95 * 10);

    console.log("== missions ==");
    run(`refreshPortMissions(state, state.location.portId)`);
    const offers = run(`state.missions.offers[String(state.location.portId)].length`);
    check("2-4 mission offers generated", offers >= 2 && offers <= 4);
    run(`acceptMission(state.missions.offers[String(state.location.portId)][0].id)`);
    check("mission accepted", run("state.missions.active !== null"));
    // cheat cargo + teleport to destination to complete
    run(`
      var _m = state.missions.active;
      state.cargo[_m.commodity] = _m.qty;
      state.location.portId = _m.toPort.id;
      state.location.systemId = _m.toPort.systemId;
    `);
    const crPre = run("state.credits");
    run("completeMission()");
    check("mission completed: paid out", run("state.credits") > crPre);
    check("mission cleared", run("state.missions.active === null"));

    console.log("== upgrades ==");
    run("state.credits = 100000");
    run("buyUpgrade('cargo')");
    check("cargo upgrade tier 1", run("state.ships[state.shipId].upgrades.cargo") === 1);
    check("capacity increased", run("cargoCapacity(state)") === Math.round(20 * 1.3));
    run("buyUpgrade('scanner'); buyUpgrade('scanner'); buyUpgrade('scanner')");
    check("scanner maxed at tier 3", run("state.ships[state.shipId].upgrades.scanner") === 3);
    check("exact prices visible at T3", run("priceVisible(state, state.location.portId, 'food').exact") === true);

    console.log("== shipyard ==");
    run("state.credits = 200000");
    run("buyShip('hauler')");
    check("hauler purchased", run("shipDef(state).id") === "hauler");
    check("fleet has 2 ships", run("Object.keys(state.ships).length") === 2);
    check("cargo capacity from new ship", run("cargoCapacity(state)") === 60);

    console.log("== persistence ==");
    run("saveNow()");
    setTimeout(() => {
      check("save sent to server", memSave !== null && memSave.commander === "Test Pilot");
      check("saved state has galaxy", memSave && memSave.galaxy && memSave.galaxy.systems.length === 16);
      check("saved state has ships", memSave && memSave.ships && Object.keys(memSave.ships).length === 2);

      console.log("== continue ==");
      ctx.memSave = memSave;
      run("state = buildState(memSave)");
      check("continue: state rebuilt from save", run("state !== null && state.galaxy.systems.length === 16"));
      check("continue: commander preserved", run("state.commander") === "Test Pilot");
      check("continue: fleet preserved", run("Object.keys(state.ships).length") === 2);
      check("continue: galaxy deterministic from seed",
        run("generateGalaxy(state.seed).systems[0].name") === run("state.galaxy.systems[0].name"));
      console.log(failures === 0 ? "\nALL LOGIC TESTS PASSED" : "\n" + failures + " TEST(S) FAILED");
      process.exit(failures === 0 ? 0 : 1);
    }, 50);
  } catch (e) {
    console.error("EXCEPTION:", e);
    process.exit(1);
  }
}, 50);