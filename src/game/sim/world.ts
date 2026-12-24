import { BASE_PRICES, NATIONS, TRIBES, addStock, payStock } from "@/game/data/catalog";
import { makeColonist, refreshPeople } from "@/game/data/people";
import { uid } from "@/game/sim/rng";
import { fillHearths, layFog } from "@/game/sim/hearths";
import { OPENING_TRUST, generateIsland } from "@/game/sim/mapgen";
import { LAST_DAY, fieldsOf, isKeyOf, isWhole, textOr, wholeOr } from "@/game/sim/saved";
import { fillAccords, tickAccords } from "@/game/sim/accords";
import { fillWar, landHost, makeWar } from "@/game/sim/war";
import { rivalHost } from "@/game/sim/combat";
import type {
  BuildingInst,
  GameState,
  Island,
  IslandId,
  NationId,
  NativeState,
  ProdStatus,
  ProfessionId,
  RivalState,
  Ship,
  Stock,
  Tile,
} from "@/game/types";

/** Longest passage a save may hold. Real ones take days. */
const MAX_VOYAGE = 365;

export const RIVAL_POSTS: Record<NationId, { name: string; ship: string }> = {
  spain: { name: "San Isidro", ship: "Concepción" },
  netherlands: { name: "Fort Orange", ship: "Halve Maen" },
  france: { name: "Saint-Marc", ship: "Étoile" },
  england: { name: "Fort Crown", ship: "Redoubt" },
};

function pushLog(state: GameState, text: string, tone: GameState["log"][0]["tone"]) {
  state.log.unshift({ id: uid("ev"), day: state.day, text, tone });
  state.log = state.log.slice(0, 40);
}

export function pickRivalNation(player: NationId | null): NationId {
  if (player === "spain") return "netherlands";
  if (player === "netherlands") return "france";
  return "spain";
}

export function makeRival(player: NationId | null): RivalState {
  const nationId = pickRivalNation(player);
  const post = RIVAL_POSTS[nationId];
  return {
    nationId,
    name: post.name,
    shipName: post.ship,
    islandId: "iron",
    claimed: false,
    claimDay: player === "spain" ? 34 : 24,
    stage: 0,
    shipEta: 0,
    shipAt: "isle",
    cargo: {},
    liberty: 0,
    lastRaidDay: -80,
  };
}

export function rivalOwns(state: GameState, islandId: IslandId) {
  return Boolean(state.rival?.claimed && state.rival.islandId === islandId);
}

export function adjacentChop(island: Island, native: NativeState) {
  return island.buildings.filter((b) => {
    if (b.type !== "lumber" && b.type !== "trapper") return false;
    return Math.max(Math.abs(b.x - native.x), Math.abs(b.y - native.y)) <= 2;
  }).length;
}

export function chapelNear(island: Island, native: NativeState) {
  return island.buildings.some(
    (b) =>
      b.type === "chapel" &&
      !b.idle &&
      Math.max(Math.abs(b.x - native.x), Math.abs(b.y - native.y)) <= 3,
  );
}

/**
 * A saved nation rebuilt field by field. What the save cannot answer for comes from the
 * nation a new game with this seed would put here. Null where no nation ever lived.
 */
function fillNative(raw: unknown, island: Island, seed: number, today: number): NativeState | null {
  const base = generateIsland(island.id, seed, 0).native;
  if (!base) return null;
  const own = fieldsOf(raw) ?? {};
  const plot = (value: unknown) => {
    const at = fieldsOf(value);
    const tile = at && island.tiles.find((t) => t.x === at.x && t.y === at.y);
    return tile ? { x: tile.x, y: tile.y } : null;
  };
  // A day still to come would hold off gifts, barter or raids until it arrives.
  const past = (value: unknown, fallback: number) => wholeOr(value, -LAST_DAY, today, fallback);
  const { x, y } = plot(own) ?? base;
  // Checked before the accords, which compare it: an object there can throw.
  const relation = Number.isFinite(own.relation)
    ? Math.max(0, Math.min(100, own.relation as number))
    : OPENING_TRUST;
  const cand = island.tiles.filter(
    (t) => (t.terrain === "grass" || t.terrain === "forest") && !(t.x === x && t.y === y),
  );
  return {
    tribeId: isKeyOf(TRIBES, own.tribeId) ? own.tribeId : base.tribeId,
    name: textOr(own.name, base.name),
    relation,
    x,
    y,
    lastGiftDay: past(own.lastGiftDay, base.lastGiftDay),
    taught: own.taught === true,
    mapGiven: own.mapGiven === true,
    lastRaidDay: past(own.lastRaidDay, base.lastRaidDay),
    vein: own.vein === null ? null : (plot(own.vein) ?? plot(cand[Math.floor(cand.length / 2)])),
    accords: fillAccords(own.accords, relation),
    lastBarterDay: past(own.lastBarterDay, base.lastBarterDay),
  };
}

const PROD_STATUS: Record<ProdStatus, true> = {
  working: true,
  unstaffed: true,
  "missing-input": true,
  "storage-full": true,
  unordered: true,
};

/** The bottleneck a workshop last reported. It is worked out again daily, so bad parts just go. */
function fillReport(raw: BuildingInst): BuildingInst {
  const b = { ...raw };
  const amount = (n: unknown) => Number.isFinite(n) && (n as number) >= 0;
  if (!isKeyOf(PROD_STATUS, b.prodStatus)) delete b.prodStatus;
  if (!isKeyOf(BASE_PRICES, b.missingGood)) delete b.missingGood;
  if (!amount(b.missingNeed)) delete b.missingNeed;
  if (!amount(b.missingHave)) delete b.missingHave;
  return b;
}

/** What a ship remembers of its passage. Without it the chart falls back to its route. */
function fillPassage(raw: Ship, islands: Island[]): Ship {
  const s = { ...raw };
  if (s.fromPort !== "europe" && !islands.some((i) => i.id === s.fromPort)) delete s.fromPort;
  if (!isWhole(s.voyageDays, 1, MAX_VOYAGE)) delete s.voyageDays;
  if (typeof s.waitReason !== "string") delete s.waitReason;
  return s;
}

function fillTile(raw: Tile): Tile {
  const t = { ...raw };
  if (t.fog !== true) delete t.fog;
  return t;
}

function placeOn(island: Island, type: BuildingInst["type"], prefer: Island["tiles"][0]["terrain"][]) {
  const taken = new Set(island.buildings.map((b) => `${b.x},${b.y}`));
  const tile =
    island.tiles.find((t) => prefer.includes(t.terrain) && !taken.has(`${t.x},${t.y}`)) ??
    island.tiles.find((t) => t.terrain !== "water" && !taken.has(`${t.x},${t.y}`));
  if (!tile) return;
  delete tile.fog;
  island.buildings.push({
    id: uid("rb"),
    type,
    x: tile.x,
    y: tile.y,
    filled: 0,
    satisfied: true,
    idle: true,
  });
}

export function tickNatives(state: GameState) {
  for (const isle of state.islands) {
    if (!isle.native) continue;
    const n = isle.native;
    const chops = adjacentChop(isle, n);
    if (chops) n.relation -= chops;
    if (chapelNear(isle, n)) {
      if (n.relation >= 30) n.relation += 0.6;
      else if (n.relation < 25 && state.day % 11 === 0) {
        n.relation -= 8;
        pushLog(
          state,
          `The ${n.name} refuse the chapel on ${isle.name}. The talks go cold.`,
          "bad",
        );
      }
    }
    const pledged = n.accords.includes("grounds");
    if (isle.owned && !pledged && state.day - n.lastGiftDay > 16) n.relation -= 0.25;
    if (state.edicts.includes("dealing")) n.relation += 0.3;
    n.relation = Math.max(0, Math.min(100, n.relation));
    tickAccords(state, isle, n, chops);

    if (isle.discovered && n.relation >= 50 && !n.mapGiven && n.vein) {
      n.mapGiven = true;
      isle.tiles = isle.tiles.map((t) =>
        t.x === n.vein!.x && t.y === n.vein!.y ? { ...t, terrain: "hills" as const, fog: undefined } : t,
      );
      pushLog(
        state,
        `The ${n.name} walk you to a seam in the hills of ${isle.name}.`,
        "good",
      );
    }

    if (isle.discovered && n.relation >= 70 && !n.taught) {
      n.taught = true;
      const profession: ProfessionId = n.tribeId === "cane" ? "farmer" : "lumberjack";
      const home = isle.owned ? isle.id : "haven";
      const c = makeColonist(state, profession, home);
      state.colonists.push(c);
      refreshPeople(state);
      pushLog(
        state,
        `${c.name} of the ${n.name} comes to teach — a ${profession} among you.`,
        "good",
      );
    }

    if (isle.owned && n.relation < 25 && state.day - n.lastRaidDay >= 18) {
      n.lastRaidDay = state.day;
      const steal: Stock = {};
      if ((isle.storage.food ?? 0) > 4) steal.food = Math.min(8, isle.storage.food ?? 0);
      if ((isle.storage.lumber ?? 0) > 2) steal.lumber = Math.min(4, isle.storage.lumber ?? 0);
      if ((isle.storage.tools ?? 0) > 0) steal.tools = 1;
      isle.storage = payStock(isle.storage, steal);
      n.relation = Math.min(n.relation, 18);
      if (!state.war) {
        state.war = makeWar("native", 5 + chops, 0, isle.id);
        landHost(state);
        pushLog(
          state,
          `The ${n.name} come out of the trees on ${isle.name}. Meet them on the beach.`,
          "bad",
        );
      } else {
        pushLog(state, `The ${n.name} raid ${isle.name}. Stores vanish into the trees.`, "bad");
      }
    }
  }
}

function sellRivalHold(state: GameState, rival: RivalState) {
  let dumped = 0;
  for (const [k, v] of Object.entries(rival.cargo)) {
    if (!v) continue;
    dumped += v;
    const id = k as keyof GameState["prices"];
    state.prices[id] = Math.max(1, Math.round((state.prices[id] - v * 0.18) * 10) / 10);
  }
  rival.cargo = {};
  rival.liberty += 1.2;
  if (dumped > 0) {
    const nation = NATIONS[rival.nationId].name;
    pushLog(
      state,
      `${rival.shipName} dumps ${dumped} casks of ${nation} ore on the Amsterdam quay. Prices sag.`,
      "warn",
    );
  }
}

export function tickRival(state: GameState) {
  if (!state.rival) state.rival = makeRival(state.nationId);
  const rival = state.rival;
  if (!rival.claimed) {
    if (state.day < rival.claimDay) return;
    const iron = state.islands.find((i) => i.id === "iron");
    if (iron && !iron.owned) {
      rival.islandId = "iron";
      rival.claimed = true;
      rival.stage = 1;
      iron.discovered = true;
      placeOn(iron, "hut", ["grass", "sand"]);
      const nation = NATIONS[rival.nationId].name;
      pushLog(
        state,
        `${nation} plants ${rival.name} on Iron Cape. Another flag on the chart.`,
        "warn",
      );
    } else {
      rival.claimed = true;
      rival.stage = 3;
      rival.shipAt = "europe";
      rival.cargo = { ore: 5, silver: 1 };
      const nation = NATIONS[rival.nationId].name;
      pushLog(
        state,
        `${nation} merchants flood Amsterdam with ore from a cape you do not hold.`,
        "warn",
      );
    }
    return;
  }

  rival.liberty += 0.35;
  const isle = state.islands.find((i) => i.id === rival.islandId && !i.owned);

  if (isle && state.day % 7 === 0 && rival.stage < 4) {
    rival.stage += 1;
    if (rival.stage === 2) {
      placeOn(isle, "dock", ["sand"]);
      placeOn(isle, "stockade", ["sand"]);
      pushLog(state, `A dock and a palisade rise under ${rival.name}.`, "info");
    }
    if (rival.stage === 3) {
      placeOn(isle, "mine", ["hills"]);
      pushLog(state, `${rival.name} opens a pit in the hills.`, "warn");
    }
    if (rival.stage === 4) {
      placeOn(isle, "silver", ["hills"]);
      pushLog(state, `Silver comes up at ${rival.name}. Amsterdam will hear of it.`, "warn");
    }
  }

  if (rival.stage >= 3) {
    rival.cargo = addStock(rival.cargo, { ore: 2, silver: rival.stage >= 4 ? 1 : 0 }, 12);
  }

  if (rival.shipAt === "sea-out" || rival.shipAt === "sea-home") {
    rival.shipEta -= 1;
    if (rival.shipEta > 0) return;
    if (rival.shipAt === "sea-out") {
      rival.shipAt = "europe";
      sellRivalHold(state, rival);
      rival.shipAt = "sea-home";
      rival.shipEta = 8;
    } else {
      rival.shipAt = "isle";
      rival.shipEta = 0;
    }
    return;
  }

  if (rival.shipAt === "europe") {
    sellRivalHold(state, rival);
    rival.shipAt = "sea-home";
    rival.shipEta = 8;
    return;
  }

  if ((rival.cargo.ore ?? 0) + (rival.cargo.silver ?? 0) >= 5) {
    rival.shipAt = "sea-out";
    rival.shipEta = 8;
  }

  const oreCheap = state.prices.ore < BASE_PRICES.ore * 0.85;
  const gap = oreCheap ? 14 : 22;
  if (
    !state.war &&
    rival.claimed &&
    rival.stage >= 3 &&
    state.europeVisited &&
    state.day - (rival.lastRaidDay ?? -80) >= gap &&
    rival.liberty >= 14
  ) {
    rival.lastRaidDay = state.day;
    const home = state.islands.find((i) => i.owned)?.id ?? "haven";
    state.war = makeWar("rival", rivalHost(rival.stage, rival.liberty), 5, home);
    pushLog(state, `${rival.name} rows a company toward your shore.`, "bad");
  }
}

export function migrateWorld(state: GameState): GameState {
  const next: GameState = {
    ...state,
    ships: state.ships.map((s) => fillPassage(s, state.islands)),
    islands: state.islands.map((i, index) => {
      const seed = state.seed + index * 131;
      const isle: Island = {
        ...i,
        native: i.native ? fillNative(i.native, i, seed, state.day) : null,
        buildings: i.buildings.map(fillReport),
        tiles: i.tiles.map(fillTile),
        orders: Array.isArray(i.orders) ? i.orders : [],
      };
      // Saves from before the expeditions: shores already found stay charted, the rest
      // get their fog, and every island gets the hearths a new game would have.
      if (!isle.discovered) layFog(isle);
      isle.sites = fillHearths(isle, i.sites, seed);
      return isle;
    }),
    rival: state.rival
      ? {
          ...state.rival,
          cargo: { ...state.rival.cargo },
          shipName: state.rival.shipName ?? RIVAL_POSTS[state.rival.nationId]?.ship ?? "Packet",
          lastRaidDay: state.rival.lastRaidDay ?? -80,
        }
      : makeRival(state.nationId),
    war: fillWar(state.war),
  };
  const rival = next.rival;
  if (rival?.claimed && rival.stage >= 2) {
    const iron = next.islands.find((i) => i.id === rival.islandId);
    if (iron && !iron.buildings.some((b) => b.type === "stockade")) {
      placeOn(iron, "stockade", ["sand"]);
    }
  }
  return next;
}
