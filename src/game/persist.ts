import { SAVE_KEY, SAVE_VERSION } from "@/game/data/catalog";
import { migrateOrders } from "@/game/data/chains";
import { migratePeople } from "@/game/data/people";
import { EDICTS, type Edict } from "@/game/sim/edicts";
import { fillParties } from "@/game/sim/parties";
import { fillSupply } from "@/game/sim/supply";
import { catchUp } from "@/game/sim/tick";
import { migrateWorld } from "@/game/sim/world";
import type { GameState } from "@/game/types";

export function migrate(raw: GameState): GameState {
  let s = { ...raw };
  if (!s.version) s.version = 1;
  s = migratePeople(s);
  s = migrateWorld(s);
  s = migrateOrders(s);
  s.edicts = Array.isArray(s.edicts)
    ? [...new Set(s.edicts.filter((id): id is Edict => typeof id === "string" && Object.hasOwn(EDICTS, id)))]
    : [];
  s.favor = typeof s.favor === "number" && Number.isFinite(s.favor) ? Math.max(0, Math.min(100, s.favor)) : 50;
  s.discoveries = s.discoveries && typeof s.discoveries === "object" && !Array.isArray(s.discoveries) ? s.discoveries : {};
  fillParties(s);
  s.supply = fillSupply(s.supply);
  s.version = SAVE_VERSION;
  return s;
}

let savePersistence = true;

/**
 * Screenshot URLs (`?shot=`) replace the in-memory game with a still frame.
 * Persistence has to be off for that visit, or a tick would write the frame
 * over the player's save and "Abandon your colony" would delete it.
 */
export function setSavePersistence(enabled: boolean) {
  savePersistence = enabled;
}

export function isSavePersistenceEnabled(): boolean {
  return savePersistence;
}

export function loadSave(): GameState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as GameState;
    if (!parsed || typeof parsed !== "object") return null;
    return catchUp(migrate(parsed));
  } catch {
    return null;
  }
}

export function writeSave(state: GameState) {
  if (!savePersistence) return;
  try {
    const blob = JSON.stringify({ ...state, lastRealAt: Date.now() });
    localStorage.setItem(SAVE_KEY + ".bak", localStorage.getItem(SAVE_KEY) ?? "");
    localStorage.setItem(SAVE_KEY, blob);
  } catch {
    /* private mode / quota */
  }
}

export function clearSave() {
  if (!savePersistence) return;
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    /* ignore */
  }
}
