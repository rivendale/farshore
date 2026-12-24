import { uid } from "@/game/sim/rng";
import type { BuildingId, GameState } from "@/game/types";
import { BUILDING_BY_ID, islandPop } from "@/game/data/catalog";

export const EDICTS = {
  port: {
    name: "Free Port Charter",
    gold: 3,
    happiness: 0,
    favor: -1,
    benefit: "Collect harbor fees",
  },
  timber: {
    name: "Master Timber Bounty",
    gold: 0,
    happiness: -10,
    favor: 0,
    benefit: "+50% lumber output",
  },
  festival: {
    name: "Harbor Festival",
    gold: -4,
    happiness: 20,
    favor: 0,
    benefit: "Suspends if funds run short",
  },
  guild: {
    name: "Guild Monopoly",
    gold: 0,
    happiness: -15,
    favor: 1,
    benefit: "+50% refining output",
  },
  dealing: {
    name: "Fair Dealing Ordinance",
    gold: -2,
    happiness: 0,
    favor: 0,
    benefit: "+0.3 trust a day with every neighbor",
  },
  survey: {
    name: "Surveyors' Purse",
    gold: -3,
    happiness: 0,
    favor: 0,
    benefit: "Expeditions return a day sooner",
  },
};

export type Edict = keyof typeof EDICTS;

export type MoraleCause = { label: string; points: number };

/** Every reason the colony is above or below an even 50, for the ledger and the sum. */
export function moraleCauses(state: GameState): MoraleCause[] {
  const causes: MoraleCause[] = state.edicts
    .filter((id) => EDICTS[id].happiness)
    .map((id) => ({ label: EDICTS[id].name, points: EDICTS[id].happiness }));
  const owned = state.islands.filter((i) => i.owned);

  if (owned.some((i) => islandPop(i) > 0 && (i.storage.food ?? 0) < 1)) {
    causes.push({ label: "Empty granary", points: -15 });
  }
  const houses = owned
    .flatMap((i) => i.buildings)
    .filter((b) => BUILDING_BY_ID[b.type].category === "house" && b.filled > 0);
  const wanting = houses.filter((b) => !b.satisfied).length;
  if (wanting) {
    causes.push({ label: "Homes going without", points: -Math.ceil((10 * wanting) / houses.length) });
  } else if (houses.some((b) => b.type !== "hut")) {
    causes.push({ label: "Comfortable homes", points: 10 });
  }
  const honored = state.islands.flatMap((i) => i.sites).filter((s) => s.fate === "honored").length;
  if (honored) causes.push({ label: "Hearths honored", points: honored * 2 });
  if (!state.independent && state.taxRate >= 20) causes.push({ label: "Heavy tariffs", points: -10 });
  if (state.war?.landed && !state.war.resolved) causes.push({ label: "Enemy ashore", points: -10 });
  return causes;
}

export function happiness(state: GameState) {
  const sum = moraleCauses(state).reduce((value, c) => value + c.points, 50);
  return Math.max(0, Math.min(100, sum));
}

/** Contented hands work faster. Resentful ones drag their feet. */
export function moraleOutput(state: GameState) {
  const mood = happiness(state);
  return mood >= 75 ? 1.1 : mood < 25 ? 0.75 : 1;
}

export function outputBonus(state: GameState, type: BuildingId) {
  if (type === "lumber" && state.edicts.includes("timber")) return 1.5;
  if (BUILDING_BY_ID[type].category === "refine" && state.edicts.includes("guild")) return 1.5;
  return 1;
}

export function addFavor(state: GameState, points: number) {
  if (state.independent) return;
  state.favor = Math.max(0, Math.min(100, state.favor + points));
}

export function tickEdicts(state: GameState) {
  const income = () => state.edicts.reduce((sum, id) => sum + EDICTS[id].gold, 0);
  while (state.gold + income() < 0) {
    const unpaid = state.edicts.filter((id) => EDICTS[id].gold < 0).at(-1);
    if (!unpaid) break;
    state.edicts = state.edicts.filter((id) => id !== unpaid);
    state.log.unshift({
      id: uid("ev"),
      day: state.day,
      tone: "warn",
      text: `${EDICTS[unpaid].name} suspended. The treasury could not pay for it.`,
    });
  }
  state.log = state.log.slice(0, 40);
  state.gold += income();
  addFavor(state, state.edicts.reduce((sum, id) => sum + EDICTS[id].favor, 0));
}
