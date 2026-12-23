import type { GameState } from "./types";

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
