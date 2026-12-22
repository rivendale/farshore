import { BUILDING_BY_ID, goodName, tileAllows, totalStock } from "@/game/data/catalog";
import type {
  BuildingId,
  BuildingInst,
  ChainId,
  GameState,
  GoodId,
  Island,
  IslandId,
  ProdStatus,
  Ship,
  ShipOrder,
} from "@/game/types";

export const MAX_ORDERS = 2;

export type ChainDef = {
  id: ChainId;
  name: string;
  blurb: string;
  buildings: BuildingId[];
  exports: GoodId[];
  raws: GoodId[];
  climate?: "tropical";
};

export const CHAINS: ChainDef[] = [
  {
    id: "timber",
    name: "Timber",
    blurb: "Axes and the mill. Planks for every roof — and Europe buys the extra.",
    buildings: ["lumber", "sawmill"],
    exports: ["planks"],
    raws: ["lumber"],
  },
  {
    id: "cloth",
    name: "Cloth",
    blurb: "Cotton in the field, cloth on the loom. Europe pays for finished goods.",
    buildings: ["cotton", "weaver"],
    exports: ["cloth"],
    raws: ["cotton"],
  },
  {
    id: "tobacco",
    name: "Leaf",
    blurb: "Broadleaf into cigars. The manor set pays.",
    buildings: ["tobacco", "cigarmaker"],
    exports: ["cigars"],
    raws: ["tobacco"],
  },
  {
    id: "rum",
    name: "Rum",
    blurb: "Cane on a warm shore. Rum in the hold.",
    buildings: ["sugar", "distillery"],
    exports: ["rum"],
    raws: ["sugar"],
    climate: "tropical",
  },
  {
    id: "furs",
    name: "Fur",
    blurb: "Traplines and a furrier. Coats for the old country.",
    buildings: ["trapper", "furrier"],
    exports: ["coats"],
    raws: ["furs"],
  },
  {
    id: "iron",
    name: "Iron",
    blurb: "Ore, tools, muskets. The beach is won with this.",
    buildings: ["mine", "smithy", "armory"],
    exports: ["tools", "muskets"],
    raws: ["ore"],
  },
  {
    id: "silver",
    name: "Silver",
    blurb: "A thin vein. A fat purse.",
    buildings: ["silver"],
    exports: ["silver"],
    raws: [],
  },
];

export const CHAIN_BY_ID = Object.fromEntries(CHAINS.map((c) => [c.id, c])) as Record<
  ChainId,
  ChainDef
>;

const ALWAYS_STAFF = new Set<BuildingId>([
  "farm",
  "fishery",
  "dock",
  "hall",
  "chapel",
  "school",
  "barracks",
  "market",
  "palace",
]);

export function chainOfBuilding(type: BuildingId): ChainId | null {
  for (const c of CHAINS) {
    if (c.buildings.includes(type)) return c.id;
  }
  return null;
}

export function buildingWanted(type: BuildingId, orders: ChainId[]): boolean {
  if (ALWAYS_STAFF.has(type)) return true;
  const chain = chainOfBuilding(type);
  if (!chain) return false;
  return orders.includes(chain);
}

export function inferOrders(island: Island): ChainId[] {
  const scored = CHAINS.map((c) => {
    const have = c.buildings.filter((id) => island.buildings.some((b) => b.type === id)).length;
    const refine = c.buildings.some((id) => {
      const def = BUILDING_BY_ID[id];
      return def.category === "refine" && island.buildings.some((b) => b.type === id);
    });
    return { id: c.id, have, score: have + (refine ? 2 : 0) };
  })
    .filter((x) => x.have > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, MAX_ORDERS).map((x) => x.id);
}

export type ChainStatus = "running" | "building" | "missing" | "wrong-shore";

export function chainStatus(island: Island, chain: ChainId): ChainStatus {
  const def = CHAIN_BY_ID[chain];
  if (def.climate && island.climate !== def.climate) {
    const has = def.buildings.some((id) => island.buildings.some((b) => b.type === id));
    if (!has) return "wrong-shore";
  }
  const have = def.buildings.filter((id) => island.buildings.some((b) => b.type === id));
  if (!have.length) return "missing";
  if (have.length < def.buildings.length) return "building";
  const idle = island.buildings.some((b) => def.buildings.includes(b.type) && b.idle);
  return idle ? "building" : "running";
}

export function effectiveProdStatus(b: BuildingInst): ProdStatus {
  if (b.prodStatus) return b.prodStatus;
  return b.idle ? "unstaffed" : "working";
}

export function buildingDiagnostic(
  state: GameState,
  island: Island,
  b: BuildingInst,
): { status: ProdStatus; headline: string; detail?: string } {
  const def = BUILDING_BY_ID[b.type];
  const crewCount = state.colonists.filter((c) => c.jobId === b.id).length;
  const status = effectiveProdStatus(b);
  if (def.workers <= 0) {
    return { status: "working", headline: "Standing" };
  }
  if (status === "missing-input") {
    if (b.missingGood) {
      const name = goodName(b.missingGood).toLowerCase();
      return {
        status,
        headline: `Needs ${b.missingNeed ?? 1} ${name} · ${b.missingHave ?? 0} in stores`,
        detail: `Supply ${name} so ${def.name} can run.`,
      };
    }
    return { status, headline: `Waiting on input · ${crewCount}/${def.workers}` };
  }
  if (status === "storage-full") {
    return {
      status,
      headline: `Stores full (${totalStock(island.storage)}/${island.storageCap})`,
      detail: "Build a warehouse or export goods.",
    };
  }
  if (status === "unordered") {
    const chain = chainOfBuilding(b.type);
    return {
      status,
      headline: `Unordered · ${crewCount}/${def.workers} hands`,
      detail: chain
        ? `Name the ${CHAIN_BY_ID[chain].name.toLowerCase()} fortune to staff this.`
        : undefined,
    };
  }
  if (status === "unstaffed") {
    return {
      status,
      headline: `Unstaffed · ${crewCount}/${def.workers} hands`,
    };
  }
  if (status === "working" && crewCount < def.workers) {
    return {
      status: "working",
      headline: `Partial crew · ${crewCount}/${def.workers}`,
    };
  }
  return {
    status: "working",
    headline: `Working · ${crewCount}/${def.workers}`,
  };
}

export type Blocker = {
  kind: "missing-input" | "storage-full" | "unstaffed" | "ship-waiting" | "unordered";
  label: string;
  action:
    | { type: "tile"; islandId: IslandId; x: number; y: number }
    | { type: "ship"; shipId: string }
    | { type: "orders"; islandId: IslandId };
};

export function islandBlocker(state: GameState, island: Island): Blocker | null {
  if (island.owned) {
    const missing = island.buildings.find((b) => effectiveProdStatus(b) === "missing-input");
    if (missing) {
      const def = BUILDING_BY_ID[missing.type];
      const label = missing.missingGood
        ? `${def.name} needs ${missing.missingNeed ?? 1} ${goodName(missing.missingGood).toLowerCase()} · ${missing.missingHave ?? 0} available`
        : `${def.name} waiting on inputs`;
      return {
        kind: "missing-input",
        label,
        action: { type: "tile", islandId: island.id, x: missing.x, y: missing.y },
      };
    }

    const fullBld = island.buildings.find((b) => effectiveProdStatus(b) === "storage-full");
    if (fullBld) {
      const empty = island.tiles.find(
        (t) =>
          tileAllows(BUILDING_BY_ID.warehouse, island, t.x, t.y) &&
          !island.buildings.some((b) => b.x === t.x && b.y === t.y),
      );
      return {
        kind: "storage-full",
        label: `Stores full (${totalStock(island.storage)}/${island.storageCap}) · Build a warehouse`,
        action: empty
          ? { type: "tile", islandId: island.id, x: empty.x, y: empty.y }
          : { type: "tile", islandId: island.id, x: fullBld.x, y: fullBld.y },
      };
    }

    const unstaffed = island.buildings.find(
      (b) => BUILDING_BY_ID[b.type].workers > 0 && effectiveProdStatus(b) === "unstaffed",
    );
    if (unstaffed) {
      const def = BUILDING_BY_ID[unstaffed.type];
      const crew = state.colonists.filter((c) => c.jobId === unstaffed.id).length;
      return {
        kind: "unstaffed",
        label: `${def.name} unstaffed · ${crew}/${def.workers} hands`,
        action: { type: "tile", islandId: island.id, x: unstaffed.x, y: unstaffed.y },
      };
    }
  }

  const waitingShip = state.ships.find(
    (s) => s.mission === "idle" && !s.held && Boolean(s.waitReason),
  );
  if (waitingShip && waitingShip.waitReason) {
    return {
      kind: "ship-waiting",
      label: `${waitingShip.name}: ${waitingShip.waitReason}`,
      action: { type: "ship", shipId: waitingShip.id },
    };
  }

  if (island.owned) {
    const unordered = island.buildings.find(
      (b) => BUILDING_BY_ID[b.type].workers > 0 && effectiveProdStatus(b) === "unordered",
    );
    if (unordered) {
      const def = BUILDING_BY_ID[unordered.type];
      const chain = chainOfBuilding(unordered.type);
      return {
        kind: "unordered",
        label: chain
          ? `${def.name} idle · Name ${CHAIN_BY_ID[chain].name.toLowerCase()} fortune`
          : `${def.name} unordered`,
        action: { type: "orders", islandId: island.id },
      };
    }
  }

  return null;
}

export function chainHint(island: Island, chain: ChainId): string {
  const def = CHAIN_BY_ID[chain];
  const status = chainStatus(island, chain);
  if (status === "wrong-shore") return "Cane wants a warm isle — Cinder Cay.";
  if (status === "missing") {
    if (chain === "silver") return "Need hills, then a silver camp.";
    return `Need: ${BUILDING_BY_ID[def.buildings[0]].name}.`;
  }
  if (status === "building") {
    const missing = def.buildings.filter((id) => !island.buildings.some((b) => b.type === id));
    if (missing.length) return `Still need: ${BUILDING_BY_ID[missing[0]].name}.`;
    const blocked = island.buildings.find((b) => def.buildings.includes(b.type) && b.idle);
    if (blocked) {
      const st = effectiveProdStatus(blocked);
      if (st === "missing-input" && blocked.missingGood) {
        return `${BUILDING_BY_ID[blocked.type].name} needs ${blocked.missingNeed ?? 1} ${goodName(blocked.missingGood).toLowerCase()} (${blocked.missingHave ?? 0} available).`;
      }
      if (st === "storage-full") return "Stores full — build a warehouse or export.";
      if (st === "unordered") return "Name this fortune so the island staffs it.";
    }
    return "Needs hands to staff this work.";
  }
  return "Running. The island staffs this.";
}

export function loadGoodsFor(island: Island, chain: ChainId): GoodId[] {
  const def = CHAIN_BY_ID[chain];
  const goods: GoodId[] = [...def.exports];
  for (const raw of def.raws) {
    const kept = island.buildings.some((b) => (BUILDING_BY_ID[b.type].consumes[raw] ?? 0) > 0);
    if (!kept) goods.push(raw);
  }
  return goods;
}

export function inferOrderFromRoute(ship: Ship): ShipOrder | null {
  if (ship.order) return ship.order;
  const route = ship.route;
  if (!route?.length) return null;
  const homeStop = route.find((s) => s.at !== "europe");
  if (!homeStop || homeStop.at === "europe") return null;
  for (const c of CHAINS) {
    const hits = [...c.exports, ...c.raws].some((g) => (homeStop.load[g] ?? 0) > 0);
    if (hits) return { chain: c.id, home: homeStop.at };
  }
  return null;
}

export function migrateOrders(state: GameState): GameState {
  const from = state.version ?? 1;
  const islands = state.islands.map((isle) => {
    if (from >= 6 && Array.isArray(isle.orders)) return isle;
    return { ...isle, orders: inferOrders(isle) };
  });
  const ships = state.ships.map((s) => ({
    ...s,
    order: s.order ?? inferOrderFromRoute(s) ?? null,
  }));
  return { ...state, islands, ships };
}
