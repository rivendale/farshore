import { BUILDING_BY_ID, addStock, goodName, isCoastTile, payStock } from "@/game/data/catalog";
import { workersOn } from "@/game/data/people";
import { shiftTrust } from "@/game/sim/accords";
import { addFavor } from "@/game/sim/edicts";
import { HEARTHS } from "@/game/sim/hearths";
import { uid } from "@/game/sim/rng";
import { fieldsOf, isKeyOf, isWhole, textOr } from "@/game/sim/saved";
import type {
  Colonist,
  GameState,
  GoodId,
  Island,
  IslandId,
  Party,
  PartyKind,
  ProfessionId,
  SiteId,
  Stock,
} from "@/game/types";

export const PARTY_DAYS: Record<PartyKind, number> = { coast: 4, inland: 6 };
/** Fogged plots one inland march walks. */
export const MARCH_PLOTS = 6;
export const PARTY_FOOD = 10;
/** Biscuit and boats for a crew landing on a shore that is not yours. */
export const LANDING_GOLD = 20;
export const TRESPASS = 6;
export const ATLAS_GOLD = 150;

/** What a trade is worth on the march. */
export const LEADER_CRAFT: Partial<Record<ProfessionId, string>> = {
  lumberjack: "Pathfinder: two days sooner",
  farmer: "Forager: half the grain",
  miner: "Prospector: 4 ore from inland",
  statesman: "Envoy: gives no offense",
};

export function partyOn(state: GameState, islandId: IslandId) {
  return state.parties.find((p) => p.islandId === islandId) ?? null;
}

export function partyOfShip(state: GameState, shipId: string) {
  return state.parties.find((p) => p.shipId === shipId) ?? null;
}

/** Is there anything left for this kind of party to find? */
export function unwalked(isle: Island, kind: PartyKind) {
  if (kind === "inland" && isle.tiles.some((t) => t.fog)) return true;
  return isle.sites.some((s) => !s.found && HEARTHS[s.id].kind === kind);
}

export type PartyPlan = {
  days: number;
  food: number;
  gold: number;
  guided: boolean;
  trespass: boolean;
  leader: Colonist | null;
  shipId: string | null;
  error: string | null;
};

/** The one source for a party's price, length and risks. The sheet shows it; launching obeys it. */
export function planParty(
  state: GameState,
  islandId: IslandId,
  kind: PartyKind,
  leaderId: string | null = null,
): PartyPlan {
  const isle = state.islands.find((i) => i.id === islandId)!;
  const leader = isle.owned
    ? (state.colonists.find((c) => c.id === leaderId && c.islandId === islandId && !c.away) ?? null)
    : null;
  const idleShips = isle.owned
    ? []
    : state.ships.filter(
        (s) => s.location === islandId && s.mission === "idle" && !partyOfShip(state, s.id),
      );
  const ship = idleShips.find((s) => s.id === state.selectedShipId) ?? idleShips[0];
  const guided = isle.native?.accords.includes("passage") ?? false;
  const rivalHere = Boolean(
    state.rival?.claimed && state.rival.islandId === islandId && !isle.owned,
  );

  let days = PARTY_DAYS[kind];
  if (leader?.profession === "lumberjack") days -= 2;
  if (guided) days -= 1;
  if (state.edicts.includes("survey")) days -= 1;
  if (rivalHere) days += 2;

  const food = isle.owned ? (leader?.profession === "farmer" ? PARTY_FOOD / 2 : PARTY_FOOD) : 0;
  const gold = isle.owned ? 0 : LANDING_GOLD;

  let error: string | null = null;
  if (!isle.discovered) error = "Sail there first.";
  else if (partyOn(state, islandId)) error = "A party is already out on this isle.";
  else if (!unwalked(isle, kind)) {
    error = kind === "coast" ? "This whole shore is walked." : "The interior is charted.";
  } else if (isle.owned && !leader) error = "Choose someone to lead.";
  else if (!isle.owned && !ship) error = `Dock a ship at ${isle.name} to land a crew.`;
  else if ((isle.storage.food ?? 0) < food) error = `Needs ${food} grain for the march.`;
  else if (state.gold < gold) error = `Needs ${gold} gold to outfit the crew.`;

  return {
    days: Math.max(2, days),
    food,
    gold,
    guided,
    trespass: Boolean(
      kind === "inland" && isle.native && !guided && leader?.profession !== "statesman",
    ),
    leader,
    shipId: ship?.id ?? null,
    error,
  };
}

function pushLog(state: GameState, text: string, tone: GameState["log"][0]["tone"]) {
  state.log.unshift({ id: uid("ev"), day: state.day, text, tone });
  state.log = state.log.slice(0, 40);
}

export function sendParty(
  state: GameState,
  islandId: IslandId,
  kind: PartyKind,
  leaderId: string | null = null,
): string | null {
  const plan = planParty(state, islandId, kind, leaderId);
  if (plan.error) return plan.error;
  const isle = state.islands.find((i) => i.id === islandId)!;
  const { leader } = plan;
  isle.storage = payStock(isle.storage, { food: plan.food });
  state.gold -= plan.gold;
  state.parties.push({
    id: uid("p"),
    islandId,
    kind,
    days: plan.days,
    total: plan.days,
    leaderId: leader?.id ?? null,
    shipId: plan.shipId,
    jobId: leader?.jobId ?? null,
    locked: leader?.locked ?? false,
  });
  if (leader) Object.assign(leader, { away: true, jobId: null, locked: true });
  if (plan.trespass && isle.native) {
    pushLog(state, `Your party marches unasked. The ${isle.native.name} take note.`, "warn");
    shiftTrust(state, isle.native, -TRESPASS);
  } else {
    const who = leader?.name ?? state.ships.find((s) => s.id === plan.shipId)?.name ?? "A crew";
    pushLog(
      state,
      `${who} ${leader ? "leads" : "lands"} a party ${kind === "coast" ? "along the shore" : "inland"} on ${isle.name}.`,
      "info",
    );
  }
  return null;
}

/** The fogged plot with the most known ground around it: where a march goes next. */
function nextPlot(isle: Island) {
  const known = isle.tiles.filter((t) => t.terrain !== "water" && !t.fog);
  const touching = (x: number, y: number) =>
    known.filter((k) => Math.max(Math.abs(k.x - x), Math.abs(k.y - y)) === 1).length;
  return isle.tiles
    .filter((t) => t.fog)
    .map((t) => ({ t, n: touching(t.x, t.y) }))
    .sort((a, b) => b.n - a.n)[0]?.t;
}

/** Walk `count` fogged plots outward from known ground. */
export function liftFog(isle: Island, count: number) {
  let walked = 0;
  while (walked < count) {
    const next = nextPlot(isle);
    if (!next) break;
    delete next.fog;
    walked += 1;
  }
  return walked;
}

/** The plot a party is on today: it rounds the shore, or stands at the edge of the fog. */
export function partyCamp(isle: Island, party: Party): { x: number; y: number } {
  const cx = (isle.width - 1) / 2;
  const cy = (isle.height - 1) / 2;
  const land = isle.tiles.filter((t) => t.terrain !== "water");
  if (party.kind === "coast") {
    const shore = land
      .filter((t) => isCoastTile(isle, t.x, t.y))
      .sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
    const gone = (party.total - party.days) / party.total;
    return shore[Math.floor(gone * shore.length)] ?? { x: cx, y: cy };
  }
  const middle = [...land].sort(
    (a, b) => Math.hypot(a.x - cx, a.y - cy) - Math.hypot(b.x - cx, b.y - cy),
  );
  return nextPlot(isle) ?? middle[0] ?? { x: cx, y: cy };
}

function comeHome(state: GameState, party: Party) {
  const leader = state.colonists.find((c) => c.id === party.leaderId);
  if (!leader) return null;
  delete leader.away;
  const job = state.islands.flatMap((i) => i.buildings).find((b) => b.id === party.jobId);
  const crew = job ? workersOn(state, job.id) : [];
  // Work you assigned by hand is kept for them: whoever the island sent to fill in steps aside.
  const standIn = crew.find((c) => !c.locked);
  const full = Boolean(job && crew.length >= BUILDING_BY_ID[job.type].workers);
  if (full && party.locked && standIn) standIn.jobId = null;
  const room = job && (!full || (party.locked && standIn));
  leader.jobId = room ? job.id : null;
  leader.locked = room ? party.locked : false;
  return leader;
}

/** Longest march a save may hold. Real ones take days; past 2^53 a countdown never moves. */
const MAX_PARTY_DAYS = 365;

/** A saved party rebuilt field by field, or null when no island can finish it. */
function fillParty(state: GameState, raw: unknown): Party | null {
  const own = fieldsOf(raw);
  const isle = state.islands.find((i) => i.id === own?.islandId);
  if (!own || !isle || !isKeyOf(PARTY_DAYS, own.kind)) return null;
  if (!isWhole(own.total, 1, MAX_PARTY_DAYS) || !isWhole(own.days, 1, own.total)) return null;
  return {
    id: textOr(own.id, uid("p")),
    islandId: isle.id,
    kind: own.kind,
    days: own.days,
    total: own.total,
    leaderId: textOr(own.leaderId, null),
    shipId: textOr(own.shipId, null),
    jobId: textOr(own.jobId, null),
    locked: own.locked === true,
  };
}

/** Drop saved parties no island can finish, and bring home any leader left without one. */
export function fillParties(state: GameState) {
  const raw: unknown[] = Array.isArray(state.parties) ? state.parties : [];
  state.parties = raw.map((p) => fillParty(state, p)).filter((p) => p !== null);
  for (const c of state.colonists) {
    if (!c.away) {
      delete c.away;
    } else if (state.parties.some((p) => p.leaderId === c.id)) {
      c.away = true;
    } else {
      delete c.away;
      c.locked = false;
    }
  }
}

function finishParty(state: GameState, party: Party) {
  const isle = state.islands.find((i) => i.id === party.islandId)!;
  const leader = comeHome(state, party);
  const walked = party.kind === "inland" ? liftFog(isle, MARCH_PLOTS) : 0;
  const foggy = (x: number, y: number) => isle.tiles.some((t) => t.x === x && t.y === y && t.fog);
  const site = isle.sites.find(
    (s) => !s.found && HEARTHS[s.id].kind === party.kind && !foggy(s.x, s.y),
  );

  const haul: Stock = party.kind === "coast" ? { planks: 4 } : {};
  if (party.kind === "inland" && leader?.profession === "miner") haul.ore = 4;
  const ship = state.ships.find((s) => s.id === party.shipId);
  if (ship) ship.cargo = addStock(ship.cargo, haul, ship.cargoCap);
  else isle.storage = addStock(isle.storage, haul, isle.storageCap);

  const news = [
    walked ? `charts ${walked} plots` : null,
    ...Object.entries(haul).map(([k, v]) => `brings ${v} ${goodName(k as GoodId).toLowerCase()}`),
  ].filter(Boolean);
  if (site) {
    site.found = state.day;
    pushLog(
      state,
      `Your party finds ${HEARTHS[site.id].name} on ${isle.name}. What becomes of it?`,
      "good",
    );
  } else {
    pushLog(
      state,
      `The party on ${isle.name} returns and ${news.join(" and ") || "has little to tell"}.`,
      "good",
    );
  }
}

export function tickParties(state: GameState) {
  for (const party of state.parties) party.days -= 1;
  const home = state.parties.filter((p) => p.days <= 0);
  state.parties = state.parties.filter((p) => p.days > 0);
  for (const party of home) finishParty(state, party);
}

/** Leave a found hearth as it stands, or ship what it holds. There is no taking it back. */
export function settleSite(state: GameState, siteId: SiteId, fate: "honored" | "taken") {
  const isle = state.islands.find((i) => i.sites.some((s) => s.id === siteId));
  const site = isle?.sites.find((s) => s.id === siteId);
  if (!isle || !site?.found) return "Nobody has found that yet.";
  if (site.fate) return "That is already decided.";
  const def = HEARTHS[siteId];
  site.fate = fate;
  if (fate === "taken") {
    state.gold += def.gold;
    pushLog(state, `The relics of ${def.name} are crated and sold. +${def.gold}g.`, "warn");
  } else {
    pushLog(state, `${def.name} is drawn, described, and left standing.`, "good");
  }
  for (const other of state.islands) {
    if (!other.native) continue;
    const near = other.id === isle.id;
    shiftTrust(state, other.native, fate === "honored" ? (near ? 10 : 3) : near ? -18 : -4);
  }
  if (state.islands.every((i) => i.sites.every((s) => s.fate))) {
    state.gold += ATLAS_GOLD;
    addFavor(state, 15);
    pushLog(
      state,
      `The Atlas of the Seven Hearths is complete. +${ATLAS_GOLD}g from its printers.`,
      "good",
    );
  }
  return null;
}
