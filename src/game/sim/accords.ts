import { TRIBES, addStock, goodName } from "@/game/data/catalog";
import { charterRank } from "@/game/sim/expeditions";
import { uid } from "@/game/sim/rng";
import { packetPort } from "@/game/sim/supply";
import type { AccordId, GameState, Island, IslandId, NativeState } from "@/game/types";

/** Standing agreements with a neighboring nation. They hold while trust does. */
export const ACCORDS: Record<
  AccordId,
  { name: string; trust: number; gold: number; benefit: string }
> = {
  passage: {
    name: "Safe Passage",
    trust: 35,
    gold: 30,
    benefit: "Guides walk with your parties: a day sooner, and no trespass.",
  },
  barter: {
    name: "Barter Accord",
    trust: 45,
    gold: 40,
    benefit: "Their canoes bring goods every ten days.",
  },
  grounds: {
    name: "Hunting Grounds Pledge",
    trust: 60,
    gold: 0,
    benefit: "Trust stops fading. Axes within two plots of the village break the pledge.",
  },
};

export const ACCORD_IDS = Object.keys(ACCORDS) as AccordId[];
export const BARTER_DAYS = 10;
/** Below this, every agreement is off. */
const BROKEN_TRUST = 25;

function pushLog(state: GameState, text: string, tone: GameState["log"][0]["tone"]) {
  state.log.unshift({ id: uid("ev"), day: state.day, text, tone });
  state.log = state.log.slice(0, 40);
}

/** Set every accord aside once trust is gone. Call it wherever trust can fall. */
export function upholdAccords(state: GameState, native: NativeState) {
  if (!native.accords.length || native.relation >= BROKEN_TRUST) return;
  native.accords = [];
  pushLog(state, `The ${native.name} set your accords aside. Trust is gone.`, "bad");
}

export function shiftTrust(state: GameState, native: NativeState, points: number) {
  native.relation = Math.max(0, Math.min(100, native.relation + points));
  upholdAccords(state, native);
}

/** The accords a save may keep: known ones, once each, and none where trust is gone. */
export function fillAccords(raw: unknown, relation: number): AccordId[] {
  if (!Array.isArray(raw) || relation < BROKEN_TRUST) return [];
  return [...new Set(raw)].filter((id) => ACCORD_IDS.includes(id));
}

/** Why this accord cannot be signed today, or null when it can. */
export function accordBar(state: GameState, native: NativeState, id: AccordId, chops: number) {
  const def = ACCORDS[id];
  if (native.accords.includes(id)) return "Already sworn.";
  if (native.relation < def.trust) return `Needs trust of ${def.trust}.`;
  if (id === "grounds" && chops) return "Pull your axes back from the village first.";
  if (state.gold < def.gold) return `Needs ${def.gold} gold in gifts.`;
  return null;
}

export function signAccord(state: GameState, islandId: IslandId, id: AccordId, chops: number) {
  const native = state.islands.find((i) => i.id === islandId)?.native;
  if (!native) return "No nation here.";
  const bar = accordBar(state, native, id, chops);
  if (bar) return bar;
  state.gold -= ACCORDS[id].gold;
  native.accords.push(id);
  if (id === "barter") native.lastBarterDay = state.day;
  shiftTrust(state, native, 4);
  pushLog(state, `${ACCORDS[id].name} sworn with the ${native.name}.`, "good");
  return null;
}

export function tickAccords(state: GameState, isle: Island, native: NativeState, chops: number) {
  upholdAccords(state, native);
  if (chops && native.accords.includes("grounds")) {
    native.accords = native.accords.filter((id) => id !== "grounds");
    pushLog(state, `Axes by the village. The ${native.name} call your pledge broken.`, "bad");
    shiftTrust(state, native, -15);
  }
  if (native.accords.includes("barter") && state.day - native.lastBarterDay >= BARTER_DAYS) {
    native.lastBarterDay = state.day;
    const good = TRIBES[native.tribeId].offers;
    const dest = isle.owned ? isle : packetPort(state);
    const before = dest.storage[good] ?? 0;
    dest.storage = addStock(dest.storage, { [good]: 4 + charterRank(state) }, dest.storageCap);
    const landed = Math.round((dest.storage[good] ?? 0) - before);
    pushLog(
      state,
      landed
        ? `Canoes of the ${native.name} land ${landed} ${goodName(good).toLowerCase()} on ${dest.name}.`
        : `Canoes of the ${native.name} find no room in the stores on ${dest.name}.`,
      landed ? "good" : "warn",
    );
  }
}
