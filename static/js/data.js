/* ============ SPACE QWEN 2027 — data & simulation core ============ */
"use strict";

/* ---------- seeded RNG ---------- */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/* ---------- constants ---------- */
const COMMODITIES = [
  { id: "food",      name: "Food Rations",    base: 42  },
  { id: "ore",       name: "Ore",             base: 65  },
  { id: "textiles",  name: "Textiles",        base: 88  },
  { id: "mparts",    name: "Machine Parts",   base: 120 },
  { id: "fuelcells", name: "Fuel Cells",      base: 150 },
  { id: "electronics", name: "Electronics",   base: 210 },
  { id: "medical",   name: "Medical Supplies",base: 280 },
  { id: "luxury",    name: "Luxury Goods",    base: 420 },
  { id: "robots",    name: "Robots",          base: 640 },
  { id: "artifacts", name: "Artifacts",       base: 1100 },
];

const FACTIONS = [
  { id: "us",    name: "United Stars",   color: "#35e0ff", priceMod: 1.00 },
  { id: "kg",    name: "Kestrel Guild",  color: "#ffb347", priceMod: 1.04 },
  { id: "ft",    name: "Free Traders",   color: "#ff5ad5", priceMod: 0.96 },
];

const SHIPS = [
  { id: "sparrow", name: "Sparrow",           cls: "Light Freighter",   cargo: 20,  speed: 1.00, price: 12000,   desc: "A humble tub of bolts. Everyone starts somewhere." },
  { id: "hauler",  name: "Hauler",            cls: "Bulk Freighter",    cargo: 60,  speed: 0.85, price: 52000,   desc: "Slow, but it eats cargo for breakfast." },
  { id: "courier", name: "Courier",           cls: "Fast Courier",      cargo: 38,  speed: 1.65, price: 110000,  desc: "Runs hot, runs fast, carries light." },
  { id: "corvette",name: "Corvette-class",    cls: "Armed Freighter",   cargo: 150, speed: 1.15, price: 300000,  desc: "Military surplus. Scary good all-rounder." },
  { id: "capital", name: "Merchant Capital",  cls: "Capital Hauler",    cargo: 420, speed: 0.95, price: 950000,  desc: "A floating warehouse with engines. The dream." },
];

const UPGRADES = [
  { id: "cargo",   name: "Cargo Hold", costs: [6000, 22000, 70000],   desc: "+30% cargo capacity per tier" },
  { id: "engine",  name: "Engine",     costs: [8000, 28000, 85000],   desc: "+18% flight speed per tier" },
  { id: "scanner", name: "Scanner",    costs: [4000, 15000, 50000],   desc: "T1: exact prices nearby. T2: exact prices everywhere. T3: market trend arrows." },
  { id: "shield",  name: "Shield",     costs: [10000, 32000, 95000],  desc: "Flavor + unlocks risky high-security routes" },
];

const SYS_A = ["Wolf", "New", "Kestrel", "Vega", "Altair", "Cygnus", "Draco", "Lyra", "Orion", "Pyxis",
  "Taurus", "Umbra", "Nova", "Helios", "Rhea", "Boreas"];
const SYS_B = ["359", "Terra", "'s Reach", "Prime", "IV", "Deep", "Station", "Gate", "Haven", "Falls",
  "Rift", "Crossing", "9", "Minor", "Expanse", "Drift"];
const PORT_A = ["Aurora", "Halo", "Nexus", "Bastion", "Eden", "Vanguard", "Meridian", "Solace", "Tempest",
  "Beacon", "Olympus", "Requiem", "Zephyr", "Aegis", "Cinder", "Frost", "Vertex", "Echo", "Palisade",
  "Sirocco", "Lumen", "Khai", "Tantalus", "Wayfarer"];
const PORT_B = ["Station", "Platform", "Haven", "Depot", "Ring", "Anchor", "Port", "Outpost", "Yard", "Terminal"];

const MISSION_TPL = [
  "URGENT CARGO RUN", "GUILD CONTRACT", "QUIET DELIVERY", "SALVAGE TRANSFER",
  "FAMILY FAVOR", "GUILD AUDIT", "BLACK-BOX COURIER", "RELIEF SUPPLY",
];

/* ---------- galaxy generation ---------- */
function generateGalaxy(seed) {
  const rng = mulberry32(seed);
  const systems = [];
  const ports = [];

  // Poisson-ish placement on a 2D disc
  const R = 100;
  let attempts = 0;
  while (systems.length < 16 && attempts < 4000) {
    attempts++;
    const ang = rng() * Math.PI * 2;
    const rad = Math.sqrt(rng()) * R;
    const x = Math.cos(ang) * rad;
    const y = Math.sin(ang) * rad;
    let ok = true;
    for (const s of systems) {
      const dx = s.x - x, dy = s.y - y;
      if (dx * dx + dy * dy < 34 * 34) { ok = false; break; }
    }
    if (!ok) continue;
    systems.push({
      id: systems.length,
      name: SYS_A[Math.floor(rng() * SYS_A.length)] + " " + SYS_B[Math.floor(rng() * SYS_B.length)],
      x, y,
      security: Math.round((0.15 + rng() * 0.85) * 100) / 100,
      faction: FACTIONS[Math.floor(rng() * FACTIONS.length)].id,
      sunHue: rng(),
      planetCount: 1 + Math.floor(rng() * 3),
      planetSeed: Math.floor(rng() * 1e9),
    });
  }

  // ports
  const usedPortNames = new Set();
  for (const sys of systems) {
    const n = 1 + Math.floor(rng() * 4); // 1-4
    for (let i = 0; i < n; i++) {
      let pname;
      do {
        pname = PORT_A[Math.floor(rng() * PORT_A.length)] + " " +
                PORT_B[Math.floor(rng() * PORT_B.length)];
      } while (usedPortNames.has(pname));
      usedPortNames.add(pname);
      const facRoll = rng();
      const faction = facRoll < 0.55 ? sys.faction : FACTIONS[Math.floor(rng() * FACTIONS.length)].id;
      ports.push({
        id: ports.length,
        systemId: sys.id,
        name: pname,
        faction,
        shipyard: i === 0, // first port of each system has a shipyard
        orbit: 0.5 + rng() * 0.5,
        orbitSpeed: (0.05 + rng() * 0.1) * (rng() < 0.5 ? 1 : -1),
        orbitPhase: rng() * Math.PI * 2,
      });
    }
  }

  // market: per port per commodity supply multiplier in [0.55, 1.6]
  const market = {};
  for (const p of ports) {
    const prng = mulberry32(seed ^ hashStr(p.name));
    const row = {};
    for (const c of COMMODITIES) {
      // some commodities scarce/abundant per port
      const bias = 0.7 + prng() * 0.6;
      const supply = Math.max(0.5, Math.min(1.7, bias + (prng() - 0.5) * 0.5));
      row[c.id] = { supply, react: 0 };
    }
    market[p.id] = row;
  }

  return { systems, ports, market };
}

/* ---------- economy ---------- */
function factionPriceMod(facId) {
  const f = FACTIONS.find(f => f.id === facId);
  return f ? f.priceMod : 1;
}

function commodityPrice(state, portId, comId) {
  const port = state.galaxy.ports[portId];
  const m = state.galaxy.market[portId][comId];
  const base = COMMODITIES.find(c => c.id === comId).base;
  const sys = state.galaxy.systems[port.systemId];
  const secMod = 1 + (1 - sys.security) * 0.12; // lawless = pricier
  const p = base * m.supply * factionPriceMod(port.faction) * secMod * (1 + m.react);
  return Math.max(1, Math.round(p));
}

function approxPrice(state, portId, comId) {
  // scanner-less approximation: +-18% wobble stable per port/commodity
  const exact = commodityPrice(state, portId, comId);
  const w = ((hashStr(portId + ":" + comId) % 37) - 18) / 100;
  return Math.max(1, Math.round(exact * (1 + w)));
}

function scannerTier(state) {
  const ship = state.ships[state.shipId];
  return ship ? ship.upgrades.scanner : 0;
}

function priceVisible(state, portId, comId) {
  const t = scannerTier(state);
  if (t >= 2) return { exact: true, price: commodityPrice(state, portId, comId) };
  if (t === 1) {
    const here = state.location.systemId;
    const a = state.galaxy.systems[here], b = state.galaxy.systems[portId2system(portId, state)];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (d <= 55) return { exact: true, price: commodityPrice(state, portId, comId) };
    return { exact: false, price: approxPrice(state, portId, comId) };
  }
  return { exact: false, price: approxPrice(state, portId, comId) };
}

function portId2system(portId, state) { return state.galaxy.ports[portId].systemId; }

function shipDef(state) { return SHIPS.find(s => s.id === state.ships[state.shipId].shipId); }

function cargoCapacity(state) {
  const ship = state.ships[state.shipId];
  const def = shipDef(state);
  const mult = 1 + 0.30 * ship.upgrades.cargo;
  return Math.round(def.cargo * mult);
}

function engineSpeed(state) {
  const ship = state.ships[state.shipId];
  return shipDef(state).speed * (1 + 0.18 * ship.upgrades.engine);
}

function cargoUsed(state) {
  let n = 0;
  for (const k in state.cargo) n += state.cargo[k];
  return n;
}

function netWorth(state) {
  let v = state.credits;
  for (const k in state.cargo) {
    v += state.cargo[k] * commodityPrice(state, state.location.portId, k);
  }
  for (const sid in state.ships) {
    const s = state.ships[sid];
    const def = SHIPS.find(x => x.id === s.shipId);
    v += Math.round(def.price * 0.6);
    for (const u of UPGRADES) v += s.upgrades[u.id] * u.costs.slice(0, s.upgrades[u.id]).reduce((a, b) => a + b, 0) * 0.5;
  }
  return Math.round(v);
}

function systemDistance(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

function flightCost(state, fromSysId, toSysId) {
  const a = state.galaxy.systems[fromSysId], b = state.galaxy.systems[toSysId];
  const d = systemDistance(a, b);
  return Math.max(10, Math.round(d * 3.2));
}

function flightSeconds(state, fromSysId, toSysId) {
  const a = state.galaxy.systems[fromSysId], b = state.galaxy.systems[toSysId];
  const d = systemDistance(a, b);
  return Math.min(10, Math.max(4, 3 + d * 0.055)) / engineSpeed(state);
}

/* risky route: low security systems; shield tier gates a discount */
function isRisky(sys) { return sys.security < 0.35; }

/* ---------- missions ---------- */
function genMission(state, portId) {
  const rng = mulberry32((state.missionSeed = (state.missionSeed + 7919) >>> 0) ^ (portId * 31 + Math.floor(state.time / 60)));
  const g = state.galaxy;
  const fromPort = g.ports[portId];
  let toPort = g.ports[Math.floor(rng() * g.ports.length)];
  let guard = 0;
  while ((toPort.systemId === fromPort.systemId || toPort.id === fromPort.id) && guard++ < 20) {
    toPort = g.ports[Math.floor(rng() * g.ports.length)];
  }
  const com = COMMODITIES[Math.floor(rng() * COMMODITIES.length)];
  const qty = 3 + Math.floor(rng() * 12);
  const srcPrice = commodityPrice(state, fromPort.id, com.id);
  const dstPrice = commodityPrice(state, toPort.id, com.id);
  const ratio = dstPrice / Math.max(1, srcPrice);
  const payout = Math.round(qty * srcPrice * (1.35 + rng() * 0.5) * Math.min(2.2, Math.max(1.0, ratio)));
  return {
    id: "m" + (state.nextMissionId++),
    title: MISSION_TPL[Math.floor(rng() * MISSION_TPL.length)],
    commodity: com.id,
    qty,
    fromPort, toPort,
    payout,
    expires: state.time + 240 + rng() * 480, // game-hours
  };
}

function refreshPortMissions(state, portId) {
  const key = String(portId);
  const list = state.missions.offers[key] || [];
  const alive = list.filter(m => m.expires > state.time);
  while (alive.length < 2 + (hashStr(key + Math.floor(state.time / 120)) % 3)) {
    alive.push(genMission(state, portId));
  }
  state.missions.offers[key] = alive;
}

/* ---------- market drift & trade reaction ---------- */
function tickMarket(state, dtHours) {
  const g = state.galaxy;
  for (const pid in g.market) {
    const row = g.market[pid];
    for (const cid in row) {
      const m = row[cid];
      // slow mean-reversion of supply toward 1.0
      m.supply += (1.0 - m.supply) * 0.004 * dtHours;
      // random walk
      m.supply += (Math.random() - 0.5) * 0.01 * dtHours;
      m.supply = Math.max(0.5, Math.min(1.7, m.supply));
      // trade reaction decays
      m.react *= Math.pow(0.985, dtHours);
      if (Math.abs(m.react) < 0.001) m.react = 0;
    }
  }
}

function applyTradeReaction(state, portId, comId, units, buying) {
  const m = state.galaxy.market[portId][comId];
  const push = Math.min(0.06, units * 0.004);
  m.react += buying ? push : -push;
  m.react = Math.max(-0.25, Math.min(0.25, m.react));
  m.supply += buying ? -push * 0.8 : push * 0.8;
  m.supply = Math.max(0.5, Math.min(1.7, m.supply));
}

/* ---------- formatting ---------- */
function fmtCR(n) {
  const sign = n < 0 ? "-" : "";
  n = Math.abs(Math.round(n));
  return sign + n.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}
function fmtTime(h) {
  const days = Math.floor(h / 24);
  const hrs = Math.floor(h % 24);
  return (days > 0 ? days + "d " : "") + hrs + "h";
}