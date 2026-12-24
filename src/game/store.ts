import { create } from "zustand";
import {
  BUILDING_BY_ID,
  NATIONS,
  TRIBES,
  addStock,
  isUnlocked,
  libertyPercent,
  payStock,
  stockHas,
  tileAllows,
  totalPop,
  totalStock,
} from "@/game/data/catalog";
import { CHAIN_BY_ID, MAX_ORDERS } from "@/game/data/chains";
import {
  PROFESSIONS,
  SHIP_NAMES,
  makeColonist,
  refreshPeople,
  workersOn,
} from "@/game/data/people";
import { createGame } from "@/game/sim/create";
import { royalHost, rivalHost } from "@/game/sim/combat";
import type { Edict } from "@/game/sim/edicts";
import { exportGold, depart, emptyStop, loadChainCargo } from "@/game/sim/routes";
import { concludeWar, landHost, makeWar } from "@/game/sim/war";
import { clearSave, loadSave, setSavePersistence, writeSave } from "@/game/persist";
import { signAccord } from "@/game/sim/accords";
import { partyOfShip, sendParty, settleSite } from "@/game/sim/parties";
import { uid } from "@/game/sim/rng";
import { fillRequest, recallPacket } from "@/game/sim/supply";
import { catchUp, cloneState, tickDay } from "@/game/sim/tick";
import { adjacentChop } from "@/game/sim/world";
import type {
  AccordId,
  BuildingId,
  ChainId,
  GameState,
  GoodId,
  IslandId,
  NationId,
  PartyKind,
  PlayView,
  ProfessionId,
  RequisitionId,
  RouteStop,
  SiteId,
  Stock,
} from "@/game/types";

type Actions = {
  toggleEdict: (id: Edict) => void;
  hydrate: () => void;
  newGame: (nation: NationId) => void;
  abandon: () => void;
  setScreen: (screen: GameState["screen"]) => void;
  setView: (view: PlayView) => void;
  setSpeed: (speed: GameState["speed"]) => void;
  selectIsland: (id: IslandId) => void;
  selectTile: (x: number, y: number) => void;
  selectShip: (id: string) => void;
  closeSheet: () => void;
  tickDay: () => void;
  catchUp: () => void;
  place: (type: BuildingId) => string | null;
  upgrade: (want?: BuildingId) => string | null;
  demolish: () => void;
  assignJob: (colonistId: string) => string | null;
  unassignJob: (colonistId: string) => void;
  loadShip: (good: GoodId, amount: number) => void;
  unloadShip: (good: GoodId, amount: number) => void;
  sailEurope: () => string | null;
  sailHome: () => string | null;
  explore: (id: IslandId) => string | null;
  transferTo: (id: IslandId) => string | null;
  sell: (good: GoodId, amount: number) => void;
  buy: (good: GoodId, amount: number) => void;
  recruit: () => string | null;
  recruitProfession: (id: ProfessionId) => string | null;
  buyMuskets: () => string | null;
  buyShip: () => string | null;
  holdShip: (held: boolean) => void;
  openOrders: () => void;
  toggleOrder: (chain: ChainId) => string | null;
  setShipOrder: (chain: ChainId, home?: IslandId) => string | null;
  clearShipOrder: () => void;
  addRouteStop: (at: IslandId | "europe") => void;
  updateRouteStop: (index: number, patch: Partial<RouteStop>) => void;
  removeRouteStop: (index: number) => void;
  clearRoute: () => void;
  nativeGift: () => string | null;
  nativeTrade: () => string | null;
  nativeSettle: () => string | null;
  skipTutorial: () => void;
  advanceTutorial: () => void;
  refuseTax: () => void;
  declare: () => string | null;
  commitMilitia: () => string | null;
  engage: () => string | null;
  openLanding: () => void;
  raidRival: () => string | null;
  openExpedition: () => void;
  sendParty: (kind: PartyKind, leaderId?: string | null) => string | null;
  settleSite: (id: SiteId, fate: "honored" | "taken") => string | null;
  signAccord: (id: AccordId) => string | null;
  setRequisition: (id: RequisitionId) => void;
  fillRequest: () => string | null;
};

let saveTimer: number | null = null;
function cancelPendingSave() {
  if (typeof window !== "undefined" && saveTimer) {
    window.clearTimeout(saveTimer);
    saveTimer = null;
  }
}

function scheduleSave(state: GameState) {
  if (typeof window === "undefined") return;
  cancelPendingSave();
  saveTimer = window.setTimeout(() => writeSave(state), 400);
}

function currentIsland(state: GameState) {
  return state.islands.find((i) => i.id === state.selectedIslandId)!;
}

function selectedShip(state: GameState) {
  return state.ships.find((s) => s.id === state.selectedShipId) ?? state.ships[0];
}

function notify(state: GameState, text: string, tone: GameState["log"][0]["tone"] = "info") {
  state.log = [{ id: uid("ev"), day: state.day, text, tone }, ...state.log].slice(0, 40);
}

function dockedHere(state: GameState) {
  const ship = selectedShip(state);
  return ship && ship.location === state.selectedIslandId && ship.mission === "idle";
}

function hasDock(state: GameState, islandId: IslandId) {
  const isle = state.islands.find((i) => i.id === islandId);
  return isle?.buildings.some((b) => b.type === "dock") ?? false;
}

/** Why this ship cannot put to sea, or null when she can. */
function shipBusy(state: GameState, ship: GameState["ships"][0] | undefined) {
  if (!ship || ship.mission !== "idle") return "The ship is at sea.";
  if (partyOfShip(state, ship.id)) return `${ship.name} is waiting on her shore party.`;
  return null;
}

function commit(state: GameState) {
  refreshPeople(state);
  return state;
}

const empty: GameState = {
  ...createGame("england", 1),
  screen: "title",
  nationId: null,
  tutorialStep: 0,
};

/** Run a sim rule on a copy, and keep the copy only if the rule allowed it. */
function act(rule: (state: GameState) => string | null) {
  const next = cloneState(useGame.getState());
  const refused = rule(next);
  if (refused) return refused;
  commit(next);
  useGame.setState(next);
  scheduleSave(next);
  return null;
}

export const useGame = create<GameState & Actions>()((set, get) => ({
  ...empty,

  toggleEdict: (id) => {
    const state = get();
    const edicts = state.edicts.includes(id)
      ? state.edicts.filter((active) => active !== id)
      : [...state.edicts, id];
    set({ edicts });
    scheduleSave(get());
  },

  hydrate: () => {
    const saved = typeof window !== "undefined" ? loadSave() : null;
    if (saved && saved.nationId) {
      set({ ...saved, screen: saved.ending !== "none" ? "victory" : "title" });
    }
  },

  newGame: (nation) => {
    cancelPendingSave();
    setSavePersistence(true);
    const g = createGame(nation);
    writeSave(g);
    set(g);
  },

  abandon: () => {
    cancelPendingSave();
    clearSave();
    set({ ...createGame("england", 1), screen: "title", nationId: null });
  },

  setScreen: (screen) => set({ screen }),
  setView: (view) => set({ view, sheet: view === "island" ? get().sheet : "none" }),
  setSpeed: (speed) => set({ speed }),

  selectIsland: (id) => {
    const isle = get().islands.find((i) => i.id === id);
    if (!isle?.discovered) return;
    set({
      selectedIslandId: id,
      view: "island",
      selectedTile: null,
      sheet: isle.native && !isle.owned ? "native" : "none",
    });
  },

  selectTile: (x, y) => {
    const state = get();
    const isle = currentIsland(state);
    const native = isle.native && isle.native.x === x && isle.native.y === y;
    const b = isle.buildings.find((b) => b.x === x && b.y === y);
    const tile = isle.tiles.find((t) => t.x === x && t.y === y);
    const site = isle.sites.find((s) => s.x === x && s.y === y && s.found && !s.fate);
    const landing = state.war?.landed && state.war.islandId === isle.id && state.war.x === x && state.war.y === y;
    if (landing) {
      set({ selectedTile: { x, y }, sheet: "tile" });
      return;
    }
    if (!tile || tile.terrain === "water") {
      set({ selectedTile: { x, y }, sheet: "none" });
      return;
    }
    set({
      selectedTile: { x, y },
      sheet: native ? "native" : site || tile.fog ? "expedition" : b ? "tile" : "build",
    });
  },

  selectShip: (id) => set({ selectedShipId: id, view: "hold" }),
  closeSheet: () => set({ sheet: "none" }),

  tickDay: () => {
    const next = tickDay(get());
    set(next);
    scheduleSave(next);
  },

  catchUp: () => {
    const next = catchUp(get());
    set(next);
  },

  place: (type) => {
    const state = get();
    const tile = state.selectedTile;
    if (!tile) return "Select a plot first.";
    const isle = currentIsland(state);
    if (!isle.owned) return "This shore is not yours.";
    const def = BUILDING_BY_ID[type];
    if (!isUnlocked(def, state)) return "Not yet unlocked.";
    if (isle.buildings.some((b) => b.x === tile.x && b.y === tile.y)) return "That plot is taken.";
    if (!tileAllows(def, isle, tile.x, tile.y)) return "Wrong ground for that work.";
    if (def.unique && isle.buildings.some((b) => b.type === type)) return "One per isle.";
    const cost = { ...def.cost };
    const fromStore = { ...isle.storage };
    if (!stockHas(fromStore, cost)) return "Need more stores.";
    const storage = payStock(fromStore, cost);
    const inst = {
      id: uid("b"),
      type,
      x: tile.x,
      y: tile.y,
      filled: 0,
      satisfied: true,
      idle: def.workers > 0,
    };
    const islands = state.islands.map((i) =>
      i.id === isle.id ? { ...i, storage, buildings: [...i.buildings, inst] } : i,
    );
    let tutorialStep = state.tutorialStep;
    if (!state.tutorialDone) {
      if (type === "hut" && tutorialStep === 0) tutorialStep = 1;
      else if (type === "farm" && tutorialStep === 1) tutorialStep = 2;
      else if (type === "lumber" && tutorialStep === 2) tutorialStep = 3;
      else if (type === "sawmill" && tutorialStep === 3) tutorialStep = 4;
      else if (type === "dock" && tutorialStep >= 4) tutorialStep = 5;
    }
    const next = commit({
      ...state,
      islands,
      colonists: state.colonists.map((c) => ({ ...c })),
      tutorialStep,
      tutorialDone: tutorialStep >= 6 ? true : state.tutorialDone,
      sheet: "tile" as const,
    });
    set(next);
    scheduleSave(next);
    return null;
  },

  upgrade: (want) => {
    const state = get();
    const tile = state.selectedTile;
    if (!tile) return "Select a house.";
    const isle = currentIsland(state);
    const b = isle.buildings.find((b) => b.x === tile.x && b.y === tile.y);
    if (!b) return "Nothing to raise.";
    const opts = (
      {
        hut: ["cottage"],
        cottage: ["townhouse"],
        townhouse: ["manor", "patriot"],
      } as Partial<Record<BuildingId, BuildingId[]>>
    )[b.type];
    if (!opts?.length) return "This house is finished.";
    const nextType = want && opts.includes(want) ? want : opts.length === 1 ? opts[0] : null;
    if (!nextType) return "Choose the manor or the patriot hall.";
    const def = BUILDING_BY_ID[nextType];
    if (!isUnlocked(def, state)) return "The colony is not ready for that life.";
    if (!stockHas(isle.storage, def.cost)) return "Need more stores.";
    const islands = state.islands.map((i) => {
      if (i.id !== isle.id) return i;
      return {
        ...i,
        storage: payStock(i.storage, def.cost),
        buildings: i.buildings.map((bb) =>
          bb.id === b.id ? { ...bb, type: nextType, satisfied: false } : bb,
        ),
      };
    });
    const next = commit({ ...state, islands, colonists: state.colonists.map((c) => ({ ...c })) });
    set(next);
    scheduleSave(next);
    return null;
  },

  demolish: () => {
    const state = get();
    const tile = state.selectedTile;
    if (!tile) return;
    const isle = currentIsland(state);
    if (!isle.owned) return;
    const b = isle.buildings.find((b) => b.x === tile.x && b.y === tile.y);
    if (!b) return;
    const def = BUILDING_BY_ID[b.type];
    const refund: Stock = {};
    for (const [k, v] of Object.entries(def.cost)) {
      refund[k as GoodId] = Math.floor((v ?? 0) / 2);
    }
    const colonists = state.colonists.map((c) => {
      if (c.homeId === b.id) return { ...c, homeId: null };
      if (c.jobId === b.id) return { ...c, jobId: null, locked: true, trainDays: 0 };
      return { ...c };
    });
    const islands = state.islands.map((i) =>
      i.id === isle.id
        ? {
            ...i,
            storage: addStock(i.storage, refund, i.storageCap),
            buildings: i.buildings.filter((bb) => bb.id !== b.id),
          }
        : i,
    );
    const next = commit({
      ...state,
      islands,
      colonists,
      sheet: "build" as const,
    });
    set(next);
    scheduleSave(next);
  },

  assignJob: (colonistId) => {
    const state = get();
    const tile = state.selectedTile;
    if (!tile) return "Select a work.";
    const isle = currentIsland(state);
    const b = isle.buildings.find((bb) => bb.x === tile.x && bb.y === tile.y);
    if (!b) return "Nothing to staff.";
    const def = BUILDING_BY_ID[b.type];
    if (def.workers <= 0) return "This plot does not take a hand.";
    const person = state.colonists.find((c) => c.id === colonistId);
    if (!person || person.islandId !== isle.id) return "They are not on this shore.";
    if (person.away) return `${person.name} is out with an expedition.`;
    if (!person.homeId) return "House them first.";
    if (workersOn(state, b.id).length >= def.workers && person.jobId !== b.id) {
      return "Full. Pull someone off first.";
    }
    const colonists = state.colonists.map((c) =>
      c.id === colonistId ? { ...c, jobId: b.id, locked: true, trainDays: c.jobId === b.id ? c.trainDays : 0 } : c,
    );
    const next = commit({ ...state, colonists });
    set(next);
    scheduleSave(next);
    return null;
  },

  unassignJob: (colonistId) => {
    const state = get();
    const colonists = state.colonists.map((c) =>
      c.id === colonistId ? { ...c, jobId: null, locked: true, trainDays: 0 } : { ...c },
    );
    const next = commit({ ...state, colonists });
    set(next);
    scheduleSave(next);
  },

  loadShip: (good, amount) => {
    const state = get();
    const ship = selectedShip(state);
    const isle = currentIsland(state);
    if (!ship || !dockedHere(state) || !hasDock(state, isle.id)) return;
    const have = isle.storage[good] ?? 0;
    const space = ship.cargoCap - totalStock(ship.cargo);
    const n = Math.min(amount, have, space);
    if (n <= 0) return;
    const islands = state.islands.map((i) =>
      i.id === isle.id ? { ...i, storage: payStock(i.storage, { [good]: n }) } : i,
    );
    const next = {
      ...state,
      islands,
      ships: state.ships.map((s) =>
        s.id === ship.id ? { ...s, cargo: addStock(s.cargo, { [good]: n }) } : s,
      ),
    };
    set(next);
    scheduleSave(next);
  },

  unloadShip: (good, amount) => {
    const state = get();
    const ship = selectedShip(state);
    const isle = currentIsland(state);
    if (!ship || ship.location !== isle.id || ship.mission !== "idle") return;
    const have = ship.cargo[good] ?? 0;
    const n = Math.min(amount, have);
    if (n <= 0) return;
    const islands = state.islands.map((i) =>
      i.id === isle.id ? { ...i, storage: addStock(i.storage, { [good]: n }, i.storageCap) } : i,
    );
    const next = {
      ...state,
      islands,
      ships: state.ships.map((s) =>
        s.id === ship.id ? { ...s, cargo: payStock(s.cargo, { [good]: n }) } : s,
      ),
    };
    set(next);
    scheduleSave(next);
  },

  sailEurope: () => {
    const state = get();
    const ship = selectedShip(state);
    const busy = shipBusy(state, ship);
    if (busy) return busy;
    if (ship.location === "europe") return "Already in Europe.";
    const locIsle = ship.location === "sea" ? null : state.islands.find((i) => i.id === ship.location);
    if (locIsle?.owned && !hasDock(state, locIsle.id)) {
      return "Need a dock to sail to Europe.";
    }
    const next = {
      ...state,
      ships: state.ships.map((s) => {
        if (s.id !== ship.id) return s;
        const moved = { ...s, cargo: { ...s.cargo } };
        depart(moved, "europe", "europe");
        return moved;
      }),
    };
    notify(next, `${ship.name} takes the sea road to Europe.`, "info");
    set(next);
    scheduleSave(next);
    return null;
  },

  sailHome: () => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship || ship.location !== "europe") return "Not in Europe.";
    const home = state.selectedIslandId;
    if (!hasDock(state, home)) return "That island has no dock.";
    const next = {
      ...state,
      ships: state.ships.map((s) => {
        if (s.id !== ship.id) return s;
        const moved = { ...s, cargo: { ...s.cargo } };
        depart(moved, home, "transfer");
        return moved;
      }),
    };
    notify(next, `${ship.name} sails for ${currentIsland(state).name}.`, "info");
    set(next);
    scheduleSave(next);
    return null;
  },

  explore: (id) => {
    const state = get();
    const ship = selectedShip(state);
    const target = state.islands.find((i) => i.id === id);
    const busy = shipBusy(state, ship);
    if (busy) return busy;
    if (!target) return "No such shore.";
    if (target.discovered) return "Already found.";
    const locIsle =
      ship.location === "sea" || ship.location === "europe"
        ? null
        : state.islands.find((i) => i.id === ship.location);
    if (locIsle?.owned && !hasDock(state, locIsle.id)) {
      return "Need a dock to leave.";
    }
    const next = {
      ...state,
      ships: state.ships.map((s) => {
        if (s.id !== ship.id) return s;
        const moved = { ...s, cargo: { ...s.cargo } };
        depart(moved, id, "explore", id);
        return moved;
      }),
    };
    notify(next, `${ship.name} hunts the horizon for ${target.name}.`, "info");
    set(next);
    scheduleSave(next);
    return null;
  },

  transferTo: (id) => {
    const state = get();
    const ship = selectedShip(state);
    const target = state.islands.find((i) => i.id === id);
    const busy = shipBusy(state, ship);
    if (busy) return busy;
    if (!target?.discovered) return "Unknown waters.";
    if (ship.location === id) return "Already there.";
    const next = {
      ...state,
      ships: state.ships.map((s) => {
        if (s.id !== ship.id) return s;
        const moved = { ...s, cargo: { ...s.cargo } };
        depart(moved, id, "transfer");
        return moved;
      }),
    };
    set(next);
    scheduleSave(next);
    return null;
  },

  sell: (good, amount) => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship || ship.location !== "europe") return;
    const have = ship.cargo[good] ?? 0;
    const n = Math.min(amount, have);
    if (n <= 0) return;
    const tax = state.independent ? 0 : state.taxRate / 100;
    const gold = exportGold(state, good, n);
    const prices = { ...state.prices };
    prices[good] = Math.max(1, Math.round((prices[good] - n * 0.15) * 10) / 10);
    const next = {
      ...state,
      gold: state.gold + gold,
      prices,
      liberty: state.liberty + (tax > 0.08 ? n * 0.05 : 0),
      ships: state.ships.map((s) =>
        s.id === ship.id ? { ...s, cargo: payStock(s.cargo, { [good]: n }) } : s,
      ),
    };
    set(next);
    scheduleSave(next);
  },

  buy: (good, amount) => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship || ship.location !== "europe") return;
    const price = Math.round(state.prices[good] * 1.35);
    const space = ship.cargoCap - totalStock(ship.cargo);
    const n = Math.min(amount, space, Math.floor(state.gold / price));
    if (n <= 0) return;
    const next = {
      ...state,
      gold: state.gold - n * price,
      ships: state.ships.map((s) =>
        s.id === ship.id ? { ...s, cargo: addStock(s.cargo, { [good]: n }) } : s,
      ),
    };
    set(next);
    scheduleSave(next);
  },

  recruit: () => get().recruitProfession("laborer"),

  recruitProfession: (id) => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship || ship.location !== "europe") return "The docks of Europe are far.";
    const def = PROFESSIONS.find((p) => p.id === id);
    if (!def) return "No such hands.";
    if (state.gold < def.cost) return `Need ${def.cost} gold.`;
    const home = state.islands.find((i) => i.id === state.selectedIslandId && i.owned)
      ? state.selectedIslandId
      : "haven";
    const colonists = [...state.colonists.map((c) => ({ ...c })), makeColonist(state, id, home)];
    const next = commit({
      ...state,
      gold: state.gold - def.cost,
      colonists,
    });
    notify(next, `${def.name} ${colonists[colonists.length - 1].name} takes a berth for home.`, "good");
    set(next);
    scheduleSave(next);
    return null;
  },

  buyMuskets: () => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship || ship.location !== "europe") return "Not in Europe.";
    const price = 28;
    if (state.gold < price) return "Need more gold.";
    if (totalStock(ship.cargo) >= ship.cargoCap) return "The ship is full.";
    const next = {
      ...state,
      gold: state.gold - price,
      ships: state.ships.map((s) =>
        s.id === ship.id ? { ...s, cargo: addStock(s.cargo, { muskets: 1 }) } : s,
      ),
    };
    set(next);
    scheduleSave(next);
    return null;
  },

  buyShip: () => {
    const state = get();
    if (!state.europeVisited) return "Sail to Europe once before you buy another ship.";
    if (state.ships.length >= 3) return "Three ships is the limit.";
    if (state.gold < 200) return "Need 200 gold.";
    const nation = state.nationId ? NATIONS[state.nationId] : NATIONS.england;
    const name = SHIP_NAMES[state.ships.length] ?? `Ship ${state.ships.length + 1}`;
    const loc = hasDock(state, state.selectedIslandId) ? state.selectedIslandId : "haven";
    const ship = {
      id: uid("ship"),
      name,
      cargoCap: nation.cargo,
      cargo: {},
      location: loc as IslandId,
      dest: null,
      eta: 0,
      mission: "idle" as const,
      exploreTarget: null,
      held: false,
      route: null,
      routeIndex: 0,
      order: null,
    };
    const next = {
      ...state,
      gold: state.gold - 200,
      ships: [...state.ships, ship],
      selectedShipId: ship.id,
    };
    notify(next, `${name} is yours. A second hold changes the map.`, "good");
    set(next);
    scheduleSave(next);
    return null;
  },

  holdShip: (held) => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship) return;
    const next = {
      ...state,
      ships: state.ships.map((s) =>
        s.id === ship.id
          ? { ...s, held, waitReason: held && s.mission === "idle" ? "Held in port" : undefined }
          : s,
      ),
    };
    set(next);
    scheduleSave(next);
  },

  openOrders: () =>
    set({ sheet: get().sheet === "orders" ? "none" : "orders", selectedTile: get().selectedTile }),

  toggleOrder: (chain) => {
    const state = get();
    const isle = currentIsland(state);
    if (!isle.owned) return "This shore is not yours.";
    let orders = [...(isle.orders ?? [])];
    const on = orders.includes(chain);
    if (on) orders = orders.filter((id) => id !== chain);
    else {
      if (orders.length >= MAX_ORDERS) return "Drop a fortune first. Two is the stretch.";
      orders = [...orders, chain];
    }
    const islands = state.islands.map((i) => (i.id === isle.id ? { ...i, orders } : i));
    let tutorialStep = state.tutorialStep;
    let tutorialDone = state.tutorialDone;
    if (!tutorialDone && tutorialStep >= 5) {
      tutorialStep = 6;
      tutorialDone = true;
    }
    const next = commit({
      ...state,
      islands,
      colonists: state.colonists.map((c) => ({ ...c })),
      tutorialStep,
      tutorialDone,
    });
    const label = CHAIN_BY_ID[chain].name.toLowerCase();
    notify(
      next,
      on ? `You pull ${isle.name} off ${label}.` : `You put ${isle.name} on ${label}. The island staffs it.`,
      on ? "info" : "good",
    );
    set(next);
    scheduleSave(next);
    return null;
  },

  setShipOrder: (chain, home) => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship) return "No ship.";
    const busy = shipBusy(state, ship);
    if (busy) return busy;
    const islandId = home ?? state.selectedIslandId;
    const isle = state.islands.find((i) => i.id === islandId);
    if (!isle?.owned) return "That shore is not yours.";
    if (!hasDock(state, islandId)) return "Need a dock first.";
    const current = [...(isle.orders ?? [])];
    let islands = state.islands.map((i) => ({
      ...i,
      storage: { ...i.storage },
      orders: [...(i.orders ?? [])],
      buildings: i.buildings.map((b) => ({ ...b })),
    }));
    if (!current.includes(chain)) {
      if (current.length >= MAX_ORDERS) {
        return `Name ${CHAIN_BY_ID[chain].name.toLowerCase()} on ${isle.name} first.`;
      }
      islands = islands.map((i) =>
        i.id === isle.id ? { ...i, orders: [...i.orders, chain] } : i,
      );
    }
    const ships = state.ships.map((s) =>
      s.id === ship.id
        ? {
            ...s,
            cargo: { ...s.cargo },
            order: { chain, home: islandId },
            route: null,
            routeIndex: 0,
            held: false,
          }
        : { ...s, cargo: { ...s.cargo } },
    );
    let tutorialStep = state.tutorialStep;
    let tutorialDone = state.tutorialDone;
    if (!tutorialDone && tutorialStep >= 5) {
      tutorialStep = 6;
      tutorialDone = true;
    }
    const next = commit({
      ...state,
      islands,
      ships,
      colonists: state.colonists.map((c) => ({ ...c })),
      tutorialStep,
      tutorialDone,
    });
    const live = next.ships.find((s) => s.id === ship.id);
    if (live && live.location === islandId && live.mission === "idle") {
      const n = loadChainCargo(next, live, islandId, chain);
      if (n > 0) depart(live, "europe");
    }
    notify(
      next,
      `${ship.name} runs ${CHAIN_BY_ID[chain].name.toLowerCase()} to Europe. You named it; she works the sea.`,
      "good",
    );
    set(next);
    scheduleSave(next);
    return null;
  },

  clearShipOrder: () => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship) return;
    const next = {
      ...state,
      ships: state.ships.map((s) =>
        s.id === ship.id ? { ...s, order: null, held: false, waitReason: undefined } : s,
      ),
    };
    notify(next, `${ship.name} is yours again. No loop.`, "info");
    set(next);
    scheduleSave(next);
  },

  addRouteStop: (at) => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship) return;
    const route = [...(ship.route ?? []), emptyStop(at)];
    const next = {
      ...state,
      ships: state.ships.map((s) =>
        s.id === ship.id ? { ...s, route, routeIndex: ship.routeIndex, held: false } : s,
      ),
    };
    set(next);
    scheduleSave(next);
  },

  updateRouteStop: (index, patch) => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship?.route || !ship.route[index]) return;
    const route = ship.route.map((st, i) =>
      i === index
        ? {
            ...st,
            ...patch,
            load: patch.load ?? st.load,
            unload: patch.unload ?? st.unload,
          }
        : st,
    );
    const next = {
      ...state,
      ships: state.ships.map((s) => (s.id === ship.id ? { ...s, route } : s)),
    };
    set(next);
    scheduleSave(next);
  },

  removeRouteStop: (index) => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship?.route) return;
    const route = ship.route.filter((_, i) => i !== index);
    const next = {
      ...state,
      ships: state.ships.map((s) =>
        s.id === ship.id
          ? { ...s, route: route.length ? route : null, routeIndex: 0 }
          : s,
      ),
    };
    set(next);
    scheduleSave(next);
  },

  clearRoute: () => {
    const state = get();
    const ship = selectedShip(state);
    if (!ship) return;
    const next = {
      ...state,
      ships: state.ships.map((s) =>
        s.id === ship.id ? { ...s, route: null, routeIndex: 0, held: false } : s,
      ),
    };
    set(next);
    scheduleSave(next);
  },

  nativeGift: () => {
    const state = get();
    const isle = currentIsland(state);
    if (!isle.native) return "No nation here.";
    if (state.gold < 25) return "Need 25 gold.";
    if (state.day - isle.native.lastGiftDay < 8) return "Wait a few days.";
    const islands = state.islands.map((i) =>
      i.id === isle.id && i.native
        ? { ...i, native: { ...i.native, relation: Math.min(100, i.native.relation + 12), lastGiftDay: state.day } }
        : i,
    );
    const next = { ...state, gold: state.gold - 25, islands };
    notify(next, `Gifts for the ${isle.native.name}. The talks soften.`, "good");
    set(next);
    scheduleSave(next);
    return null;
  },

  nativeTrade: () => {
    const state = get();
    const isle = currentIsland(state);
    const native = isle.native;
    if (!native) return "No nation here.";
    if (native.relation < 20) return "They will not trade.";
    const tribe = TRIBES[native.tribeId];
    const ship = selectedShip(state);
    const want = tribe.wants;
    const offer = tribe.offers;
    const source = ship && ship.location === isle.id ? ship.cargo : isle.storage;
    if ((source[want] ?? 0) < 2) return `They want ${want}.`;
    const usingShip = !!(ship && ship.location === isle.id && (ship.cargo[want] ?? 0) >= 2);
    let ships = state.ships;
    let islands = state.islands;
    if (usingShip && ship) {
      ships = state.ships.map((s) =>
        s.id === ship.id
          ? { ...s, cargo: addStock(payStock(s.cargo, { [want]: 2 }), { [offer]: 3 }) }
          : s,
      );
    } else {
      islands = state.islands.map((i) =>
        i.id === isle.id
          ? { ...i, storage: addStock(payStock(i.storage, { [want]: 2 }), { [offer]: 3 }, i.storageCap) }
          : i,
      );
    }
    islands = islands.map((i) =>
      i.id === isle.id && i.native
        ? { ...i, native: { ...i.native, relation: Math.min(100, i.native.relation + 4) } }
        : i,
    );
    const next = { ...state, ships, islands };
    notify(next, `Trade with the ${native.name}: ${want} for ${offer}.`, "good");
    set(next);
    scheduleSave(next);
    return null;
  },

  nativeSettle: () => {
    const state = get();
    const isle = currentIsland(state);
    const native = isle.native;
    if (!native) return "No nation here.";
    if (isle.owned) return "You already keep this shore.";
    if (state.rival?.claimed && state.rival.islandId === isle.id) {
      return `${state.rival.name} already flies here.`;
    }
    if (native.relation < 55) return "They have not granted settlement rights.";
    if (state.gold < 80) return "The gift-price is 80 gold.";
    const islands = state.islands.map((i) =>
      i.id === isle.id
        ? { ...i, owned: true, native: { ...i.native!, relation: Math.min(100, i.native!.relation + 6) } }
        : i,
    );
    const next = { ...state, gold: state.gold - 80, islands, sheet: "build" as const };
    notify(next, `The ${native.name} grant a plot on ${isle.name}.`, "good");
    set(next);
    scheduleSave(next);
    return null;
  },

  skipTutorial: () => set({ tutorialDone: true, tutorialStep: 6 }),
  advanceTutorial: () =>
    set((s) => ({ tutorialStep: s.tutorialStep + 1, tutorialDone: s.tutorialStep + 1 >= 6 })),

  refuseTax: () => {
    const state = get();
    if (state.independent || state.war) return;
    const colonies = state.islands.filter((i) => i.owned).length;
    const next: GameState = {
      ...state,
      liberty: state.liberty + 10,
      war: makeWar("raid", royalHost(state.day, colonies, "raid", state.rival?.liberty ?? 0), 7, "haven"),
    };
    notify(next, "You refuse the tax. A punitive squadron is rumored.", "bad");
    set(next);
    scheduleSave(next);
  },

  declare: () => {
    const state = get();
    if (state.independent) return "Already free.";
    if (libertyPercent(state) < 50) return "The people are not ready. Raise independence first.";
    if (totalPop(state) < 16) return "Too few people to hold a republic.";
    if (state.militia < 6) return "Raise a militia before you defy the King.";
    const colonies = state.islands.filter((i) => i.owned).length;
    const next: GameState = {
      ...cloneState(state),
      declared: true,
      war: makeWar(
        "revolution",
        royalHost(state.day, colonies, "revolution", state.rival?.liberty ?? 0),
        10,
        "haven",
      ),
    };
    recallPacket(next);
    notify(next, "Independence is declared. The royal expedition is coming.", "warn");
    set(next);
    scheduleSave(next);
    return null;
  },

  commitMilitia: () => {
    const state = get();
    const war = state.war;
    if (!war || !war.landed || war.resolved) return "No landing to meet.";
    if (state.militia <= 0) return "No militia left. Train them in the barracks.";
    if (war.committed >= 6) return "The beach is full.";
    const next = {
      ...state,
      militia: state.militia - 1,
      war: { ...war, committed: war.committed + 1 },
    };
    set(next);
    scheduleSave(next);
    return null;
  },

  engage: () => {
    const state = get();
    const war = state.war;
    if (!war || !war.landed || war.resolved) return "No one on the sand.";
    if (war.committed < 1) return "Commit at least one company.";
    const next: GameState = {
      ...state,
      islands: state.islands.map((i) => ({
        ...i,
        native: i.native ? { ...i.native } : null,
        storage: { ...i.storage },
        buildings: i.buildings.map((b) => ({ ...b })),
      })),
      colonists: state.colonists.map((c) => ({ ...c })),
      war: { ...war },
    };
    concludeWar(next);
    set(next);
    scheduleSave(next);
    return null;
  },

  openLanding: () => {
    const war = get().war;
    if (!war?.landed) return;
    set({
      view: "island",
      selectedIslandId: war.islandId,
      selectedTile: { x: war.x, y: war.y },
      sheet: "tile",
    });
  },

  raidRival: () => {
    const state = get();
    const rival = state.rival;
    if (state.war) return "A fight is already underway.";
    if (!rival?.claimed) return "No foreign flag on the map.";
    const ship = selectedShip(state);
    if (!ship || ship.mission !== "idle" || ship.location !== rival.islandId) {
      return `Sail a ship to ${rival.name} first.`;
    }
    if (state.militia < 1) return "No militia to row ashore.";
    const next: GameState = {
      ...state,
      islands: state.islands.map((i) => ({
        ...i,
        native: i.native ? { ...i.native } : null,
        storage: { ...i.storage },
        buildings: i.buildings.map((b) => ({ ...b })),
      })),
      colonists: state.colonists.map((c) => ({ ...c })),
      ships: state.ships.map((s) => ({ ...s, cargo: { ...s.cargo } })),
      rival: { ...rival, cargo: { ...rival.cargo } },
      war: makeWar("campaign", rivalHost(rival.stage, rival.liberty), 0, rival.islandId),
    };
    landHost(next);
    set(next);
    scheduleSave(next);
    return null;
  },

  openExpedition: () =>
    set((s) => ({ view: "island", sheet: s.sheet === "expedition" ? "none" : "expedition" })),

  sendParty: (kind, leaderId = null) =>
    act((s) => sendParty(s, s.selectedIslandId, kind, leaderId)),

  settleSite: (id, fate) => act((s) => settleSite(s, id, fate)),

  signAccord: (id) =>
    act((s) => {
      const isle = currentIsland(s);
      return signAccord(s, isle.id, id, isle.native ? adjacentChop(isle, isle.native) : 0);
    }),

  setRequisition: (id) => {
    set((s) => ({ supply: { ...s.supply, requisition: id } }));
    scheduleSave(get());
  },

  fillRequest: () => act(fillRequest),
}));

/** Put a refused action's reason in the log, where every view shows it. */
export function tellWhy(msg: string | null) {
  if (!msg) return;
  const next = { ...useGame.getState() };
  notify(next, msg, "warn");
  useGame.setState({ log: next.log });
}

export function useIsland() {
  return useGame((s) => s.islands.find((i) => i.id === s.selectedIslandId)!);
}

export { currentIsland, selectedShip, dockedHere, hasDock };
