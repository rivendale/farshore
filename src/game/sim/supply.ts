import { BASE_PRICES, BUILDING_BY_ID, addStock, goodName, payStock } from "@/game/data/catalog";
import { makeColonist, refreshPeople } from "@/game/data/people";
import { addFavor } from "@/game/sim/edicts";
import { charterRank } from "@/game/sim/expeditions";
import { mulberry32, randInt, uid } from "@/game/sim/rng";
import { fieldsOf, isKeyOf, isWhole, wholeOr } from "@/game/sim/saved";
import type { GameState, GoodId, Island, RequisitionId, Stock, SupplyState } from "@/game/types";

/** What you ask the packet to carry out next time. */
export const REQUISITIONS: Record<RequisitionId, { name: string; goods: Stock; hands: number }> = {
  stores: { name: "Grain and planks", goods: { food: 20, planks: 4 }, hands: 0 },
  tools: { name: "Tools and lumber", goods: { tools: 4, lumber: 8 }, hands: 0 },
  hands: { name: "Settlers", goods: {}, hands: 2 },
  powder: { name: "Muskets", goods: { muskets: 3 }, hands: 0 },
};

export const REQUISITION_IDS = Object.keys(REQUISITIONS) as RequisitionId[];

const FIRST_WAIT = 14;
/** The longest wait between visits. Rank shortens it. */
const AWAY_DAYS = 28;
export const INBOUND_DAYS = 6;
export const DOCKED_DAYS = 6;

/** Goods Europe can run short of. Silver and muskets are the Crown's business. */
const FASHIONS: GoodId[] = [
  "cloth",
  "cigars",
  "rum",
  "coats",
  "furs",
  "planks",
  "tobacco",
  "tools",
];

export function newSupply(): SupplyState {
  return {
    phase: "away",
    days: FIRST_WAIT,
    visits: 0,
    met: 0,
    requisition: "stores",
    request: null,
    demand: null,
  };
}

/** Largest order, in goods or gold, a save may hold. Real ones stay in the hundreds. */
const MAX_ORDER = 10_000;
const MAX_VISITS = Number.MAX_SAFE_INTEGER;
const MAX_MET = Number.MAX_SAFE_INTEGER;

/** The longest each phase lasts. Past 2^53 a countdown never moves, and no ship would come. */
const PHASE_DAYS: Record<SupplyState["phase"], number> = {
  away: AWAY_DAYS,
  inbound: INBOUND_DAYS,
  docked: DOCKED_DAYS,
};

/** The ship's order if it can be filled. A negative amount would add goods and pay for them. */
function usableRequest(raw: unknown): SupplyState["request"] {
  const order = fieldsOf(raw);
  if (!order) return null;
  const { good, amount, gold } = order;
  if (!isKeyOf(BASE_PRICES, good)) return null;
  if (!isWhole(amount, 1, MAX_ORDER) || !isWhole(gold, 0, MAX_ORDER)) return null;
  return { good, amount, gold };
}

/** Rebuilt field by field, so nothing unchecked in a save reaches the game. */
export function fillSupply(raw: unknown): SupplyState {
  const base = newSupply();
  const own = fieldsOf(raw);
  if (!own) return base;
  const phase = isKeyOf(PHASE_DAYS, own.phase) ? own.phase : base.phase;
  const longest = PHASE_DAYS[phase];
  return {
    phase,
    days: wholeOr(own.days, 1, longest, Math.min(base.days, longest)),
    visits: wholeOr(own.visits, 0, MAX_VISITS, base.visits),
    met: wholeOr(own.met, 0, MAX_MET, base.met),
    requisition: isKeyOf(REQUISITIONS, own.requisition) ? own.requisition : base.requisition,
    request: usableRequest(own.request),
    demand: FASHIONS.find((good) => good === own.demand) ?? null,
  };
}

function pushLog(state: GameState, text: string, tone: GameState["log"][0]["tone"]) {
  state.log.unshift({ id: uid("ev"), day: state.day, text, tone });
  state.log = state.log.slice(0, 40);
}

function hasDock(isle: Island) {
  return isle.buildings.some((b) => b.type === "dock");
}

/** The packet calls at the first of your docks, and at Haven while you have none. */
export function packetPort(state: GameState): Island {
  const owned = state.islands.filter((i) => i.owned);
  return owned.find(hasDock) ?? owned[0] ?? state.islands[0];
}

/** Higher rank and a warmer Crown fill the hold. No dock means half goes back to sea. */
export function packetShare(state: GameState) {
  const mood = state.independent ? 1 : state.favor >= 70 ? 1.25 : state.favor <= 30 ? 0.5 : 1;
  return mood * (1 + 0.25 * charterRank(state)) * (hasDock(packetPort(state)) ? 1 : 0.5);
}

export function packetManifest(state: GameState): { goods: Stock; hands: number } {
  const { goods, hands } = REQUISITIONS[state.supply.requisition];
  const share = packetShare(state);
  const scaled: Stock = {};
  for (const [k, v] of Object.entries(goods)) {
    scaled[k as GoodId] = Math.max(1, Math.round((v ?? 0) * share));
  }
  return { goods: scaled, hands: hands ? Math.max(1, Math.round(hands * share)) : 0 };
}

export function packetName(state: GameState) {
  return state.independent ? "free traders' ship" : "Crown supply ship";
}

function writeRequest(state: GameState, rng: () => number): SupplyState["request"] {
  const made = new Set<GoodId>();
  for (const isle of state.islands) {
    if (!isle.owned) continue;
    for (const b of isle.buildings) {
      for (const [k, v] of Object.entries(BUILDING_BY_ID[b.type].produces)) {
        if (v && k !== "food") made.add(k as GoodId);
      }
    }
  }
  const options = made.size ? [...made] : (["lumber"] as GoodId[]);
  const good = options[randInt(rng, 0, options.length - 1)];
  const amount = randInt(rng, 6, 9) + (BASE_PRICES[good] < 8 ? 4 : 0);
  return { good, amount, gold: Math.round(amount * BASE_PRICES[good] * 1.4) + 10 };
}

function landPacket(state: GameState) {
  const supply = state.supply;
  const port = packetPort(state);
  const { goods, hands } = packetManifest(state);
  const landed: string[] = [];
  for (const [k, v] of Object.entries(goods)) {
    const good = k as GoodId;
    const before = port.storage[good] ?? 0;
    port.storage = addStock(port.storage, { [good]: v }, port.storageCap);
    const n = Math.round((port.storage[good] ?? 0) - before);
    if (n) landed.push(`${n} ${goodName(good).toLowerCase()}`);
  }
  for (let i = 0; i < hands; i++) state.colonists.push(makeColonist(state, "laborer", port.id));
  if (hands) {
    refreshPeople(state);
    landed.push(`${hands} ${hands === 1 ? "settler" : "settlers"}`);
  }

  supply.visits += 1;
  const rng = mulberry32(state.seed + supply.visits * 7919);
  supply.request = writeRequest(state, rng);
  const wanted = FASHIONS.filter((g) => g !== supply.demand);
  supply.demand = wanted[randInt(rng, 0, wanted.length - 1)];
  pushLog(
    state,
    `The ${packetName(state)} lands ${landed.join(" and ") || "nothing: the stores are full"} at ${port.name}. Europe is short of ${goodName(supply.demand).toLowerCase()}.`,
    landed.length ? "good" : "warn",
  );
}

function sendPacketAway(state: GameState) {
  state.supply.phase = "away";
  state.supply.days = AWAY_DAYS - 3 * charterRank(state);
  state.supply.request = null;
}

/** The King does not provision a colony in open revolt. A ship still at sea turns back. */
export function recallPacket(state: GameState) {
  if (!state.declared || state.independent || state.supply.phase !== "inbound") return;
  sendPacketAway(state);
  pushLog(state, `News of the revolt reaches the ${packetName(state)}. The sail turns back.`, "warn");
}

export function tickSupply(state: GameState) {
  const supply = state.supply;
  recallPacket(state);
  if (state.declared && !state.independent && supply.phase === "away") return;
  supply.days -= 1;
  if (supply.days > 0) return;
  if (supply.phase === "away") {
    supply.phase = "inbound";
    supply.days = INBOUND_DAYS;
    pushLog(
      state,
      `A sail from the east. The ${packetName(state)} makes for ${packetPort(state).name}.`,
      "info",
    );
  } else if (supply.phase === "inbound") {
    supply.phase = "docked";
    supply.days = DOCKED_DAYS;
    landPacket(state);
  } else {
    sendPacketAway(state);
  }
}

/** Fill the packet's order from the port's stores. */
export function fillRequest(state: GameState): string | null {
  const { supply } = state;
  const order = usableRequest(supply.request);
  if (supply.phase !== "docked" || !order) return "No order to fill.";
  const { good, amount, gold } = order;
  const port = packetPort(state);
  if ((port.storage[good] ?? 0) < amount) {
    return `${port.name} needs ${amount} ${goodName(good).toLowerCase()} in store.`;
  }
  port.storage = payStock(port.storage, { [good]: amount });
  state.gold += gold;
  supply.met += 1;
  supply.request = null;
  addFavor(state, 8);
  pushLog(
    state,
    `The supply ship's order is filled. ${gold}g and a good word carried home.`,
    "good",
  );
  return null;
}
