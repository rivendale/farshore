import { uid } from "@/game/sim/rng";
import type { BuildingId, GameState } from "@/game/types";
import { BUILDING_BY_ID } from "@/game/data/catalog";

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
};

export type Edict = keyof typeof EDICTS;

export function happiness(state: GameState) {
  return state.edicts.reduce((value, id) => value + EDICTS[id].happiness, 50);
}

export function outputBonus(state: GameState, type: BuildingId) {
  if (type === "lumber" && state.edicts.includes("timber")) return 1.5;
  if (BUILDING_BY_ID[type].category === "refine" && state.edicts.includes("guild")) return 1.5;
  return 1;
}

export function tickEdicts(state: GameState) {
  const income = state.edicts.reduce((sum, id) => sum + EDICTS[id].gold, 0);
  if (state.gold + income < 0 && state.edicts.includes("festival")) {
    state.edicts = state.edicts.filter((id) => id !== "festival");
    state.gold += income - EDICTS.festival.gold;
    state.log.unshift({
      id: uid("ev"),
      day: state.day,
      tone: "warn",
      text: "Harbor Festival suspended. The treasury could not pay the musicians.",
    });
    state.log = state.log.slice(0, 40);
  } else {
    state.gold += income;
  }
  if (!state.independent) {
    const favor = state.edicts.reduce((sum, id) => sum + EDICTS[id].favor, state.favor);
    state.favor = Math.max(0, Math.min(100, favor));
  }
}
