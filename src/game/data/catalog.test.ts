import assert from "node:assert/strict";
import { test } from "node:test";
import { libertyPercent } from "./catalog.ts";
import type { GameState } from "@/game/types";

function state(pop: number, liberty: number): GameState {
  const islands = pop
    ? [{ id: "haven", buildings: [{ type: "hut" as const, filled: pop, x: 0, y: 0 }] }]
    : [];
  return {
    islands,
    liberty,
    nationId: null,
    fathers: [],
  } as unknown as GameState;
}

test("libertyPercent is 0 when nobody is housed, even if liberty has been earned", () => {
  assert.equal(libertyPercent(state(0, 70)), 0);
});

test("libertyPercent still scales with housed people", () => {
  // (7 bells / (4 people * 7)) * 100 = 25
  assert.equal(libertyPercent(state(4, 7)), 25);
});
