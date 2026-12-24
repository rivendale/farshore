import { specialistTradeMult } from "@/game/data/people";
import { NATIONS, goodName, totalStock } from "@/game/data/catalog";
import { loadGoodsFor } from "@/game/data/chains";
import { partyOfShip } from "@/game/sim/parties";
import { uid } from "@/game/sim/rng";
import type { ChainId, GameState, GoodId, IslandId, RouteStop, Ship, Stock } from "@/game/types";

function pushLog(state: GameState, text: string, tone: GameState["log"][0]["tone"]) {
  state.log.unshift({ id: uid("ev"), day: state.day, text, tone });
  state.log = state.log.slice(0, 40);
}

export function emptyStop(at: IslandId | "europe"): RouteStop {
  return { at, load: {}, unload: {}, sell: at === "europe" };
}

export function etaFor(from: Ship["location"], to: IslandId | "europe") {
  if (from === to) return 0;
  if (from === "europe" || to === "europe") return 8;
  return 4;
}

/** What Europe pays over the usual for a good the packet says is scarce. */
export const DEMAND_PRICE = 1.35;

export const FOOD_EXPORT_RESERVE = 12;

export function voyageOrigin(ship: Ship): IslandId | "europe" {
  if (ship.fromPort) return ship.fromPort;
  if (ship.mission === "explore") return "haven";
  return ship.dest === "europe" ? "haven" : "europe";
}

export function voyageProgress(ship: Ship): number {
  if (ship.location !== "sea") return ship.location === ship.dest ? 1 : 0;
  const origin = voyageOrigin(ship);
  const fallback =
    ship.mission === "explore"
      ? 5
      : ship.dest === "europe" || origin === "europe"
        ? 8
        : 4;
  const total = Math.max(1, ship.voyageDays ?? Math.max(fallback, ship.eta));
  return Math.max(0, Math.min(1, 1 - ship.eta / total));
}

export function depart(
  ship: Ship,
  dest: IslandId | "europe",
  mission?: Ship["mission"],
  exploreTarget: IslandId | null = null,
) {
  const origin: IslandId | "europe" =
    ship.location === "sea" ? (ship.fromPort ?? "haven") : ship.location;
  const resolvedMission = mission ?? (dest === "europe" ? "europe" : "transfer");
  const days =
    resolvedMission === "explore" ? 5 : etaFor(origin, dest) || (dest === "europe" ? 8 : 4);
  ship.fromPort = origin;
  ship.voyageDays = days;
  ship.waitReason = undefined;
  ship.mission = resolvedMission;
  ship.dest = dest;
  ship.exploreTarget = resolvedMission === "explore" ? exploreTarget : null;
  ship.location = "sea";
  ship.eta = days;
}

function moveCargo(from: Stock, to: Stock, good: GoodId, want: number, cap: number) {
  const have = from[good] ?? 0;
  const space = Math.max(0, cap - totalStock(to));
  const n = Math.min(want, have, space);
  if (n <= 0) return 0;
  from[good] = have - n;
  if ((from[good] ?? 0) <= 0) delete from[good];
  to[good] = (to[good] ?? 0) + n;
  return n;
}

export function exportGold(state: GameState, good: GoodId, units: number) {
  const nation = NATIONS[state.nationId ?? "england"];
  const trade = nation.tradeMult * (state.fathers.includes("franklin") ? 1.12 : 1);
  const gross = units * state.prices[good] * trade * specialistTradeMult(state, good);
  return Math.round(gross * (state.independent ? 1 : Math.max(0, 1 - state.taxRate / 100)));
}

export function applyStop(state: GameState, ship: Ship, stop: RouteStop) {
  if (stop.at === "europe") {
    if (stop.sell) {
      const tax = state.independent ? 0 : state.taxRate / 100;
      let gold = 0;
      for (const [k, v] of Object.entries(ship.cargo)) {
        if (!v) continue;
        const good = k as GoodId;
        gold += exportGold(state, good, v);
        state.prices[good] = Math.max(1, Math.round((state.prices[good] - v * 0.15) * 10) / 10);
        if (tax > 0.08) state.liberty += v * 0.05;
      }
      ship.cargo = {};
      ship.waitReason = undefined;
      state.gold += gold;
      if (gold > 0) pushLog(state, `${ship.name} sells the hold in Europe for ${gold}g.`, "good");
    }
    return;
  }

  const isle = state.islands.find((i) => i.id === stop.at);
  if (!isle) return;
  const hasDock = isle.buildings.some((b) => b.type === "dock");
  if (!hasDock) {
    ship.waitReason = `No dock on ${isle.name}`;
    pushLog(state, `${ship.name} finds no dock at ${isle.name}.`, "warn");
    return;
  }
  ship.waitReason = undefined;

  for (const [k, v] of Object.entries(stop.unload)) {
    if (!v) continue;
    moveCargo(ship.cargo, isle.storage, k as GoodId, v >= 99 ? 999 : v, isle.storageCap);
  }
  for (const [k, v] of Object.entries(stop.load)) {
    if (!v) continue;
    moveCargo(isle.storage, ship.cargo, k as GoodId, v >= 99 ? 999 : v, ship.cargoCap);
  }
}

export function exportableAmount(island: { storage: Stock }, good: GoodId): number {
  const keep = good === "food" ? FOOD_EXPORT_RESERVE : 0;
  return Math.max(0, (island.storage[good] ?? 0) - keep);
}

export function loadChainCargo(state: GameState, ship: Ship, islandId: IslandId, chain: ChainId) {
  const isle = state.islands.find((i) => i.id === islandId);
  if (!isle) {
    ship.waitReason = "Destination island missing";
    return 0;
  }
  const hasDock = isle.buildings.some((b) => b.type === "dock");
  if (!hasDock) {
    ship.waitReason = `No dock on ${isle.name}`;
    return 0;
  }
  if (totalStock(ship.cargo) >= ship.cargoCap) {
    ship.waitReason = "Hold is full";
    return 0;
  }
  const goods = loadGoodsFor(isle, chain);
  let moved = 0;
  let heldByReserve = false;
  for (const good of goods) {
    const keep = good === "food" ? FOOD_EXPORT_RESERVE : 0;
    const raw = isle.storage[good] ?? 0;
    if (good === "food" && raw > 0 && raw <= keep) heldByReserve = true;
    const have = exportableAmount(isle, good);
    if (have <= 0) continue;
    moved += moveCargo(isle.storage, ship.cargo, good, have, ship.cargoCap);
  }
  if (moved > 0) {
    ship.waitReason = undefined;
  } else if (heldByReserve) {
    ship.waitReason = "Keeping 12-grain reserve";
  } else {
    const primary = goods[0];
    ship.waitReason = primary
      ? `Waiting for exportable ${goodName(primary).toLowerCase()}`
      : "Waiting for cargo";
  }
  return moved;
}

function tickShipOrder(state: GameState, ship: Ship) {
  if (!ship.order || ship.held || ship.mission !== "idle") return;
  const { chain, home } = ship.order;
  if (ship.location === "europe") {
    applyStop(state, ship, { at: "europe", load: {}, unload: {}, sell: true });
    depart(ship, home);
    return;
  }
  if (ship.location === home) {
    const isle = state.islands.find((i) => i.id === home);
    const hasDock = isle?.buildings.some((b) => b.type === "dock") ?? false;
    const n = loadChainCargo(state, ship, home, chain);
    if (n > 0 || (hasDock && totalStock(ship.cargo) >= ship.cargoCap)) {
      depart(ship, "europe");
      return;
    }
    return;
  }
  if (ship.location !== "sea") depart(ship, home);
}

export function tickRoutes(state: GameState) {
  for (const ship of state.ships) {
    if (partyOfShip(state, ship.id)) {
      ship.waitReason = undefined;
      continue;
    }
    if (ship.held) {
      if (ship.mission === "idle") ship.waitReason = "Held in port";
      continue;
    }
    if (ship.order) {
      tickShipOrder(state, ship);
      continue;
    }
    if (!ship.route?.length) {
      if (ship.mission === "idle") ship.waitReason = undefined;
      continue;
    }
    if (ship.mission !== "idle") continue;
    const stop = ship.route[ship.routeIndex] ?? ship.route[0];
    if (!stop) continue;
    if (ship.location !== stop.at) {
      depart(ship, stop.at);
      continue;
    }
    applyStop(state, ship, stop);
    ship.routeIndex = (ship.routeIndex + 1) % ship.route.length;
    const next = ship.route[ship.routeIndex];
    if (next && next.at !== ship.location) depart(ship, next.at);
  }
}

export function recoverPrices(state: GameState, base: Record<GoodId, number>) {
  for (const k of Object.keys(base) as GoodId[]) {
    const cur = state.prices[k];
    const target = base[k] * (state.supply.demand === k ? DEMAND_PRICE : 1);
    const next = cur + (target - cur) * 0.08;
    state.prices[k] = Math.max(1, Math.round(next * 10) / 10);
  }
}
