import type { GameState, PlayView } from "./types";

const VIEW_KEYS: PlayView[] = ["island", "world", "hold", "crown"];

export const panKeys = new Set([
  "arrowleft",
  "arrowright",
  "arrowup",
  "arrowdown",
  "a",
  "d",
  "w",
  "s",
]);

/** Camera moves opposite the viewport. Cap the step after a delayed frame. */
export function panStep(keys: ReadonlySet<string>, elapsedMs: number) {
  const left = keys.has("arrowleft") || keys.has("a");
  const right = keys.has("arrowright") || keys.has("d");
  const up = keys.has("arrowup") || keys.has("w");
  const down = keys.has("arrowdown") || keys.has("s");
  const x = Number(left) - Number(right);
  const y = Number(up) - Number(down);
  const step = (0.36 * Math.min(50, Math.max(0, elapsedMs))) / (Math.hypot(x, y) || 1);
  return { x: x * step, y: y * step };
}

export function voyageIndicator({
  ships,
  selectedShipId,
  islands,
}: Pick<GameState, "ships" | "selectedShipId" | "islands">) {
  const ship = ships.find((s) => s.id === selectedShipId) ?? ships[0];
  if (!ship || ship.location !== "sea" || !ship.dest) return null;
  const island = islands.find((i) => i.id === ship.dest);
  const port = ship.dest === "europe" ? "Europe" : island?.discovered ? island.name : "Uncharted";
  return { port, days: ship.eta };
}

type KeyPress = Pick<
  KeyboardEvent,
  "key" | "altKey" | "ctrlKey" | "metaKey" | "repeat" | "defaultPrevented"
> & { target: unknown };

/** Desktop keys that work in every view. True when the key was used. */
export function playKey(
  e: KeyPress,
  game: Pick<GameState, "view" | "speed" | "sheet"> & {
    setView: (view: PlayView) => void;
    setSpeed: (speed: GameState["speed"]) => void;
    closeSheet: () => void;
    openExpedition: () => void;
  },
): boolean {
  if (e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.defaultPrevented) return false;
  const typing = e.target as { closest?: (selector: string) => unknown } | null;
  if (typing?.closest?.("input, textarea, select, [contenteditable]")) return false;
  const view = VIEW_KEYS[Number(e.key) - 1];
  if (view) {
    game.setView(view);
    return true;
  }
  const key = e.key.toLowerCase();
  if (key === "e") {
    game.openExpedition();
    return true;
  }
  if (key === "escape" && game.sheet !== "none") {
    game.closeSheet();
    return true;
  }
  // The island view has its own pause key, tied to stopping a held camera key.
  if (key === "p" && (game.view !== "island" || game.sheet !== "none")) {
    game.setSpeed(game.speed ? 0 : 1);
    return true;
  }
  return false;
}
