import { happiness, moraleOutput, outputBonus, tickEdicts } from "@/game/sim/edicts";
import { discover } from "@/game/sim/expeditions";
import {
  BASE_PRICES,
  BASE_STORAGE_CAP,
  BUILDING_BY_ID,
  FATHERS,
  addStock,
  countBuilding,
  hasBuilding,
  houseGold,
  islandPop,
  libertyPercent,
  totalStock,
} from "@/game/data/catalog";
import { buildingWanted } from "@/game/data/chains";
import { JOB_PROFESSION, professionName, refreshPeople, workerMult, workersOn } from "@/game/data/people";
import { tickParties } from "@/game/sim/parties";
import { tickSupply } from "@/game/sim/supply";
import { recoverPrices, tickRoutes } from "@/game/sim/routes";
import { uid } from "@/game/sim/rng";
import { makeColonist } from "@/game/data/people";
import type {
  GameEvent,
  GameState,
  GoodId,
  Island,
  IslandId,
  Stock,
} from "@/game/types";
import { tickNatives, tickRival } from "@/game/sim/world";
import { concludeWar, landHost } from "@/game/sim/war";

function pushLog(state: GameState, text: string, tone: GameEvent["tone"]) {
  state.log.unshift({ id: uid("ev"), day: state.day, text, tone });
  state.log = state.log.slice(0, 40);
}

function get(stock: Stock, id: GoodId) {
  return stock[id] ?? 0;
}

function take(stock: Stock, id: GoodId, n: number) {
  const have = get(stock, id);
  const used = Math.min(have, n);
  stock[id] = have - used;
  if ((stock[id] ?? 0) <= 0) delete stock[id];
  return used === n;
}

function islandSchool(state: GameState, island: Island) {
  return island.buildings.some((b) => b.type === "school" && workersOn(state, b.id).length > 0)
    ? 1.15
    : 1;
}

function refreshStorageCap(island: Island) {
  island.storageCap =
    BASE_STORAGE_CAP + island.buildings.reduce((n, b) => n + BUILDING_BY_ID[b.type].storageBonus, 0);
}

function clearMissing(b: Island["buildings"][number]) {
  delete b.missingGood;
  delete b.missingNeed;
  delete b.missingHave;
}

function tickIsland(state: GameState, island: Island) {
  if (!island.owned) return;
  refreshStorageCap(island);
  const nation = state.nationId;
  const foodMult = nation === "france" ? 1.22 : 1;
  const school = islandSchool(state, island);
  const stock = { ...island.storage };
  const orders = island.orders ?? [];
  const morale = moraleOutput(state);

  for (const b of island.buildings) {
    const def = BUILDING_BY_ID[b.type];
    clearMissing(b);
    if (def.workers <= 0) {
      b.idle = false;
      b.prodStatus = "working";
      continue;
    }
    const crewCount = workersOn(state, b.id).length;
    if (crewCount === 0) {
      b.idle = true;
      b.prodStatus = !buildingWanted(b.type, orders) ? "unordered" : "unstaffed";
    } else {
      b.idle = false;
      b.prodStatus = "working";
    }
  }

  const staffed = island.buildings
    .map((b) => ({
      b,
      def: BUILDING_BY_ID[b.type],
      mult: workerMult(state, b.id, b.type) * outputBonus(state, b.type) * morale,
    }))
    .filter((x) => x.def.workers === 0 || x.mult > 0)
    .sort((a, b) => a.def.priority - b.def.priority);

  for (const { b, def, mult } of staffed) {
    if (def.category !== "extract") continue;
    const out: Stock = {};
    for (const [k, v] of Object.entries(def.produces)) {
      if (!v) continue;
      const extra = k === "food" ? foodMult : 1;
      out[k as GoodId] = Math.max(1, Math.round(v * extra * school * mult));
    }
    const outTotal = totalStock(out);
    const room = Math.max(0, island.storageCap - totalStock(stock));
    if (outTotal > 0 && room <= 0) {
      b.prodStatus = "storage-full";
      b.idle = true;
      continue;
    }
    Object.assign(stock, addStock(stock, out, island.storageCap));
    b.prodStatus = "working";
    b.idle = false;
  }

  for (const { b, def, mult } of staffed) {
    if (def.category !== "refine") continue;
    const missing = Object.entries(def.consumes).find(
      ([k, v]) => get(stock, k as GoodId) < (v ?? 0),
    );
    if (missing) {
      const [k, v] = missing;
      b.prodStatus = "missing-input";
      b.missingGood = k as GoodId;
      b.missingNeed = v ?? 0;
      b.missingHave = Math.floor(get(stock, k as GoodId));
      b.idle = true;
      continue;
    }
    const out: Stock = {};
    for (const [k, v] of Object.entries(def.produces)) {
      if (v) out[k as GoodId] = Math.max(1, Math.round(v * school * mult));
    }
    const consumedTotal = Object.values(def.consumes).reduce((a, v) => a + (v ?? 0), 0);
    const producedTotal = totalStock(out);
    const netRoom = island.storageCap - (totalStock(stock) - consumedTotal);
    const minNeeded = Math.min(producedTotal, consumedTotal);
    if (producedTotal > 0 && (netRoom <= 0 || netRoom < minNeeded)) {
      b.prodStatus = "storage-full";
      b.idle = true;
      continue;
    }
    for (const [k, v] of Object.entries(def.consumes)) take(stock, k as GoodId, v ?? 0);
    Object.assign(stock, addStock(stock, out, island.storageCap));
    b.prodStatus = "working";
    b.idle = false;
  }

  for (const { b, def } of staffed) {
    if (def.id !== "barracks") continue;
    if (get(stock, "muskets") < 1) {
      b.prodStatus = "missing-input";
      b.missingGood = "muskets";
      b.missingNeed = 1;
      b.missingHave = Math.floor(get(stock, "muskets"));
      b.idle = true;
      continue;
    }
    if (get(stock, "food") < 1) {
      b.prodStatus = "missing-input";
      b.missingGood = "food";
      b.missingNeed = 1;
      b.missingHave = Math.floor(get(stock, "food"));
      b.idle = true;
      continue;
    }
    take(stock, "muskets", 1);
    take(stock, "food", 1);
    const crew = workersOn(state, b.id);
    const bonus = crew.some((c) => c.profession === "soldier") ? 2 : 1;
    state.militia += bonus;
    b.prodStatus = "working";
    b.idle = false;
  }

  for (const { def } of staffed) {
    if (def.id !== "market") continue;
    if (get(stock, "food") > 18) {
      take(stock, "food", 4);
      state.gold += 5;
    }
  }

  const houses = island.buildings.filter((b) => BUILDING_BY_ID[b.type].category === "house");
  for (const h of houses) {
    const def = BUILDING_BY_ID[h.type];
    const foodNeed = def.needs.find((n) => n.good === "food");
    if (foodNeed && get(stock, "food") >= foodNeed.amount) {
      take(stock, "food", foodNeed.amount);
    } else {
      h.satisfied = false;
      continue;
    }
    let lux = true;
    for (const need of def.needs) {
      if (need.good === "food") continue;
      if (get(stock, need.good) >= need.amount) take(stock, need.good, need.amount);
      else lux = false;
    }
    h.satisfied = lux;
    state.gold += houseGold(def, h.satisfied, state);
  }

  const surplusFood = Math.max(0, get(stock, "food") - islandPop(island) * 0.4);
  state.growth += (1 + surplusFood * 0.15) * (0.5 + happiness(state) / 100);

  for (const { b, def } of island.buildings.map((b) => ({ b, def: BUILDING_BY_ID[b.type] }))) {
    if (b.idle && def.workers > 0) continue;
    let bells = def.liberty;
    if (def.id === "hall" || def.id === "chapel" || def.id === "palace") {
      if (workersOn(state, b.id).some((c) => c.profession === "statesman")) bells += 1;
    }
    state.liberty += bells;
    state.crosses += def.crosses;
  }

  for (const c of state.colonists) {
    if (c.islandId !== island.id) continue;
    if (c.profession === "criminal") state.liberty -= 0.25;
  }

  trainOnIsland(state, island);
  island.storage = stock;
}

function trainOnIsland(state: GameState, island: Island) {
  const schoolStaffed = island.buildings.some(
    (b) => b.type === "school" && workersOn(state, b.id).length > 0,
  );
  for (const c of state.colonists) {
    if (c.islandId !== island.id || c.profession !== "laborer" || !c.jobId) continue;
    const b = island.buildings.find((bb) => bb.id === c.jobId);
    if (!b) continue;
    const want = JOB_PROFESSION[b.type];
    if (!want || want === "laborer") continue;
    c.trainDays += schoolStaffed ? 2 : 1;
    if (c.trainDays >= 12) {
      c.profession = want;
      c.trainDays = 0;
      pushLog(state, `${c.name} is now a ${professionName(want).toLowerCase()}.`, "good");
    }
  }
}

function tickShips(state: GameState) {
  for (const ship of state.ships) {
    if (ship.mission === "idle" || ship.eta <= 0) continue;
    ship.eta -= 1;
    if (ship.eta > 0) continue;
    const arrival = ship.mission === "explore" ? ship.exploreTarget : ship.dest;
    if (arrival) discover(state, arrival);
    ship.fromPort = undefined;
    ship.voyageDays = undefined;
    ship.waitReason = undefined;
    if (ship.mission === "europe") {
      ship.location = "europe";
      ship.mission = "idle";
      ship.dest = null;
      state.europeVisited = true;
      pushLog(state, `${ship.name} makes Amsterdam roads. The docks are open.`, "info");
    } else if (ship.mission === "explore" && ship.exploreTarget) {
      const isle = state.islands.find((i) => i.id === ship.exploreTarget);
      if (isle) {
        isle.discovered = true;
        ship.location = isle.id;
        if (isle.native) {
          pushLog(
            state,
            `${ship.name} raises ${isle.name}. ${isle.native.name} watch from the treeline.`,
            "warn",
          );
        } else if (state.rival?.claimed && state.rival.islandId === isle.id) {
          pushLog(
            state,
            `${ship.name} raises ${isle.name}. ${state.rival.name} already flies here.`,
            "warn",
          );
        } else {
          isle.owned = true;
          pushLog(state, `${ship.name} claims ${isle.name} for the colony.`, "good");
        }
      }
      ship.mission = "idle";
      ship.dest = null;
      ship.exploreTarget = null;
    } else if (ship.mission === "transfer" && ship.dest && ship.dest !== "europe") {
      ship.location = ship.dest;
      ship.mission = "idle";
      const destIsle = state.islands.find((i) => i.id === ship.dest);
      if (destIsle) {
        pushLog(state, `${ship.name} makes ${destIsle.name}.`, "info");
      }
      ship.dest = null;
    } else if (ship.mission === "diplomacy" && ship.dest && ship.dest !== "europe") {
      ship.location = ship.dest;
      ship.mission = "idle";
      ship.dest = null;
    }
  }
}

function spawnOnBestIsland(state: GameState, kind: "child" | "immigrant") {
  const owned = state.islands.filter((i) => i.owned);
  const ranked = [...owned].sort((a, b) => {
    const slack = (isle: Island) =>
      isle.buildings.reduce((n, b) => n + BUILDING_BY_ID[b.type].popCap, 0) - islandPop(isle);
    return slack(b) - slack(a);
  });
  const home = ranked[0] ?? state.islands.find((i) => i.id === "haven")!;
  state.colonists.push(makeColonist(state, "laborer", home.id as IslandId));
  pushLog(
    state,
    kind === "child"
      ? `A child of the colony comes of age on ${home.name}.`
      : `Immigrants step off a packet at ${home.name}.`,
    "good",
  );
}

function tickGrowth(state: GameState) {
  while (state.growth >= 36) {
    state.growth -= 36;
    spawnOnBestIsland(state, "child");
  }
  while (state.crosses >= 22) {
    state.crosses -= 22;
    spawnOnBestIsland(state, "immigrant");
  }
}

function tickFathers(state: GameState) {
  const pct = libertyPercent(state);
  for (const f of FATHERS) {
    if (pct >= f.at && !state.fathers.includes(f.id)) {
      state.fathers.push(f.id);
      if (f.id === "penn") {
        for (const isle of state.islands) {
          if (isle.native) isle.native.relation = Math.min(100, isle.native.relation + 16);
        }
      }
      pushLog(state, `${f.name} joins the cause. ${f.blurb}`, "good");
    }
  }
}

function tickCrown(state: GameState) {
  if (state.independent) return;
  if (state.day >= state.nextTaxDay) {
    const bump = state.taxRate >= 12 ? 2 : 3;
    const adjustment = state.favor <= 30 ? 1 : state.favor >= 70 ? -1 : 0;
    state.taxRate = Math.min(100, state.taxRate + bump + adjustment);
    state.nextTaxDay = state.day + 26 + (state.taxRate % 7);
    state.liberty += 6;
    pushLog(
      state,
      `A royal proclamation: tariffs rise to ${state.taxRate}%. The coffeehouses mutter.`,
      "warn",
    );
    if (state.taxRate >= 20 && libertyPercent(state) >= 30 && !state.war) {
      pushLog(state, "Redcoats drill in the harbors of the old country.", "bad");
    }
  }
}

function tickWar(state: GameState) {
  if (!state.war || state.war.resolved) return;
  if (!state.war.landed) {
    state.war.eta -= 1;
    if (state.war.eta > 0) return;
    landHost(state);
    return;
  }
  if (state.speed === 0) return;
  state.war.grace -= 1;
  if (state.war.grace === 3) {
    state.log.unshift({
      id: `w-${state.day}`,
      day: state.day,
      text: "The landing will not wait. Three days.",
      tone: "warn",
    });
    state.log = state.log.slice(0, 40);
  }
  if (state.war.grace <= 0) concludeWar(state);
}

function checkCharterVictory(state: GameState) {
  if (state.ending !== "none") return;
  if (
    hasBuilding(state, "palace") &&
    countBuilding(state, "manor") + countBuilding(state, "patriot") >= 3
  ) {
    state.ending = "charter";
    state.screen = "victory";
    pushLog(state, "The palace rises. The colony stays loyal.", "good");
  }
}

export function cloneState(state: GameState): GameState {
  return {
    ...state,
    islands: state.islands.map((i) => ({
      ...i,
      buildings: i.buildings.map((b) => ({ ...b })),
      storage: { ...i.storage },
      native: i.native
        ? {
            ...i.native,
            vein: i.native.vein ? { ...i.native.vein } : null,
            accords: [...i.native.accords],
          }
        : null,
      tiles: i.tiles.map((t) => ({ ...t })),
      sites: i.sites.map((s) => ({ ...s })),
    })),
    ships: state.ships.map((s) => ({
      ...s,
      cargo: { ...s.cargo },
      route: s.route
        ? s.route.map((st) => ({ ...st, load: { ...st.load }, unload: { ...st.unload } }))
        : null,
    })),
    colonists: (state.colonists ?? []).map((c) => ({ ...c })),
    parties: state.parties.map((p) => ({ ...p })),
    supply: { ...state.supply },
    prices: { ...state.prices },
    fathers: [...state.fathers],
    log: [...state.log],
    war: state.war ? { ...state.war } : null,
    rival: state.rival
      ? { ...state.rival, cargo: { ...state.rival.cargo } }
      : null,
  };
}

export function tickDay(state: GameState): GameState {
  if (state.screen !== "play") return state;
  const next = cloneState(state);
  next.day += 1;
  next.lastRealAt = Date.now();
  tickEdicts(next);
  refreshPeople(next);
  for (const isle of next.islands) tickIsland(next, isle);
  tickParties(next);
  tickShips(next);
  tickRoutes(next);
  tickSupply(next);
  recoverPrices(next, BASE_PRICES);
  tickGrowth(next);
  refreshPeople(next);
  tickNatives(next);
  tickRival(next);
  tickFathers(next);
  tickCrown(next);
  tickWar(next);
  checkCharterVictory(next);
  return next;
}

export function catchUp(state: GameState, now = Date.now()): GameState {
  if (state.screen !== "play") return { ...state, lastRealAt: now };
  const elapsed = Math.max(0, now - state.lastRealAt) / 1000;
  const days = Math.min(220, Math.floor(elapsed / 1.15));
  let cur = state;
  for (let i = 0; i < days; i++) cur = tickDay(cur);
  return { ...cur, lastRealAt: now };
}
