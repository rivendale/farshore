import type { GameState, IslandId } from "@/game/types";
import { uid } from "@/game/sim/rng";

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

export function prestige(state: GameState) {
  return LANDMARKS.reduce((sum, l) => sum + (state.discoveries[l.port] ? l.prestige : 0), 0);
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
