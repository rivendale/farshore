import type { GameState, IslandId } from "@/game/types";
import { HEARTHS } from "@/game/sim/hearths";
import { uid } from "@/game/sim/rng";
import { LAST_DAY, fieldsOf, isWhole } from "@/game/sim/saved";

export const LANDMARKS = [
  {
    port: "kaneska",
    name: "Golden Shoals",
    clue: "Follow the river silt to Kaneska.",
    gold: 65,
    prestige: 10,
  },
  {
    port: "iron",
    name: "Sunken Astrolabe",
    clue: "Search the wrecks off Iron Cape.",
    gold: 90,
    prestige: 15,
  },
  {
    port: "cinder",
    name: "Spice Atoll",
    clue: "Ride the warm current to Cinder Cay.",
    gold: 120,
    prestige: 20,
  },
  {
    port: "europe",
    name: "Old Beacon",
    clue: "Watch for a second light on the crossing to Europe.",
    gold: 40,
    prestige: 5,
  },
] as const;

export type LandmarkPort = (typeof LANDMARKS)[number]["port"];

/** The landmarks a save may keep: real ones, each with the day it was charted. */
export function fillDiscoveries(raw: unknown): GameState["discoveries"] {
  const own = fieldsOf(raw) ?? {};
  const kept: GameState["discoveries"] = {};
  for (const { port } of LANDMARKS) {
    const day = own[port];
    if (isWhole(day, 1, LAST_DAY)) kept[port] = day;
  }
  return kept;
}

/** Standing the whole atlas is worth, on top of its seven pages. */
export const ATLAS_PRESTIGE = 20;

export const RANKS = [
  { at: 0, name: "Landing" },
  { at: 30, name: "Chartered Settlement" },
  { at: 70, name: "Proprietary Colony" },
  { at: 130, name: "Great Charter" },
] as const;

export function prestige(state: GameState) {
  const ports = LANDMARKS.reduce((sum, l) => sum + (state.discoveries[l.port] ? l.prestige : 0), 0);
  const sites = state.islands.flatMap((i) => i.sites);
  // Selling a hearth off still puts it on the map, but nobody admires the seller as much.
  const hearths = sites.reduce((sum, s) => {
    const worth = HEARTHS[s.id].prestige;
    return sum + (s.fate === "honored" ? worth : s.fate === "taken" ? Math.floor(worth / 3) : 0);
  }, 0);
  const atlas = sites.length && sites.every((s) => s.fate) ? ATLAS_PRESTIGE : 0;
  return ports + hearths + atlas + Math.min(20, state.supply.met * 4);
}

/** 0 to 3. Rank fills the supply packet, hastens it, and sweetens barter. */
export function charterRank(state: GameState) {
  const score = prestige(state);
  return RANKS.filter((r) => score >= r.at).length - 1;
}

export function discover(state: GameState, port: IslandId | "europe") {
  const landmark = LANDMARKS.find((l) => l.port === port);
  if (!landmark || state.discoveries[landmark.port]) return;
  state.discoveries = { ...state.discoveries, [landmark.port]: state.day };
  state.gold += landmark.gold;
  state.log.unshift({
    id: uid("ev"),
    day: state.day,
    tone: "good",
    text: `Charted ${landmark.name}! +${landmark.gold}g · +${landmark.prestige} charter prestige.`,
  });
  state.log = state.log.slice(0, 40);
}
