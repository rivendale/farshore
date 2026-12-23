import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BASE_STORAGE_CAP, totalStock } from "@/game/data/catalog";
import { islandBlocker } from "@/game/data/chains";
import { panStep, voyageIndicator } from "@/game/navigation";
import { createGame } from "@/game/sim/create";
import {
  FOOD_EXPORT_RESERVE,
  depart,
  exportableAmount,
  loadChainCargo,
  tickRoutes,
  voyageOrigin,
  voyageProgress,
} from "@/game/sim/routes";
import { tickDay } from "@/game/sim/tick";
import type { BuildingInst, GameState, Ship } from "@/game/types";

function makeBuilding(id: string, type: BuildingInst["type"], x: number, y: number): BuildingInst {
  return {
    id,
    type,
    x,
    y,
    filled: 0,
    satisfied: true,
    idle: false,
  };
}

describe("Farshore simulation diagnostics & voyages", () => {
  it("starts Haven with usable storage headroom above initial stock", () => {
    const state = createGame("england", 1);
    const haven = state.islands.find((i) => i.id === "haven")!;
    assert.equal(haven.storageCap, BASE_STORAGE_CAP);
    assert.ok(totalStock(haven.storage) < haven.storageCap);
    assert.ok(haven.storageCap - totalStock(haven.storage) >= 20);

    const next = tickDay(state);
    const nextHaven = next.islands.find((i) => i.id === "haven")!;
    assert.equal(nextHaven.storageCap, BASE_STORAGE_CAP);
  });

  it("preserves missing-input prodStatus across refreshPeople on tickDay", () => {
    const state = createGame("england", 1);
    const haven = state.islands.find((i) => i.id === "haven")!;
    haven.orders = ["timber"];
    haven.storage = { food: 50, lumber: 1 };

    const hut = makeBuilding("h1", "hut", 4, 4);
    const sawmill = makeBuilding("s1", "sawmill", 5, 4);
    haven.buildings.push(hut, sawmill);

    state.colonists[0].homeId = hut.id;
    state.colonists[0].jobId = sawmill.id;
    state.colonists[0].locked = true;

    const next = tickDay(state);
    const nextHaven = next.islands.find((i) => i.id === "haven")!;
    const mill = nextHaven.buildings.find((b) => b.id === "s1")!;

    assert.equal(mill.prodStatus, "missing-input");
    assert.equal(mill.missingGood, "lumber");
    assert.equal(mill.missingNeed, 2);
    assert.equal(mill.missingHave, 1);
    assert.equal(mill.idle, true);
    assert.equal(nextHaven.storage.lumber, 1);

    const blocker = islandBlocker(next, nextHaven);
    assert.ok(blocker);
    assert.equal(blocker.kind, "missing-input");
    assert.match(blocker.label, /Sawmill needs 2 lumber/i);
  });

  it("keeps refining across multiple days at near-full storage without stalling or losing inputs", () => {
    // 1) Skilled artisan (2 lumber -> 3 planks) at 120/120 across multiple days clamps bonus output instead of stalling.
    let state = createGame("england", 1);
    const haven = state.islands.find((i) => i.id === "haven")!;
    haven.orders = ["timber"];
    const hut = makeBuilding("h1", "hut", 4, 4);
    const sawmill = makeBuilding("s1", "sawmill", 5, 4);
    const lumberCamp = makeBuilding("l1", "lumber", 3, 4);
    haven.buildings.push(hut, sawmill, lumberCamp);

    state.colonists[0].profession = "artisan";
    state.colonists[0].homeId = hut.id;
    state.colonists[0].jobId = sawmill.id;
    state.colonists[0].locked = true;
    // Keep only 1 colonist so lumberCamp does not refill lumber while we test multi-day clamping.
    state.colonists = state.colonists.slice(0, 1);
    haven.storage = { food: 100, lumber: 20 };
    assert.equal(totalStock(haven.storage), BASE_STORAGE_CAP);

    state = tickDay(state);
    let h1 = state.islands.find((i) => i.id === "haven")!;
    let m1 = h1.buildings.find((b) => b.id === "s1")!;
    // Day 1: refine runs before housing food drain while storage is 120/120, so bonus plank is clamped (2 lumber -> 2 planks), then hut eats 2 food (118/120).
    assert.equal(m1.prodStatus, "working");
    assert.equal(h1.storage.lumber, 18);
    assert.equal(h1.storage.planks, 2);
    assert.equal(totalStock(h1.storage), 118);

    // Day 2: starting at 118/120, sawmill fits all 3 planks (netRoom 4 >= 3) -> 5 planks, then hut eats 2 food (117/120).
    state = tickDay(state);
    h1 = state.islands.find((i) => i.id === "haven")!;
    m1 = h1.buildings.find((b) => b.id === "s1")!;
    assert.equal(m1.prodStatus, "working");
    assert.equal(h1.storage.lumber, 16);
    assert.equal(h1.storage.planks, 5);
    assert.equal(totalStock(h1.storage), 117);

    // 2) Over-cap storage (> 120) blocks refiner cleanly with storage-full and zero input loss.
    h1.storage = { food: 105, lumber: 16, planks: 5 }; // 126 > 120 (netRoom = -4 <= 0)
    state = tickDay(state);
    h1 = state.islands.find((i) => i.id === "haven")!;
    m1 = h1.buildings.find((b) => b.id === "s1")!;
    assert.equal(m1.prodStatus, "storage-full");
    assert.equal(m1.idle, true);
    assert.equal(h1.storage.lumber, 16);
    assert.equal(h1.storage.planks, 5);
  });

  it("refines 2->2 at exact storage cap and preserves partial-crew production", () => {
    const state = createGame("england", 1);
    const haven = state.islands.find((i) => i.id === "haven")!;
    haven.orders = ["timber"];
    const sawmill = makeBuilding("s1", "sawmill", 5, 4);
    const palace = makeBuilding("p1", "palace", 4, 4);
    haven.buildings.push(sawmill, palace);

    // Laborer on 2->2 sawmill + 1/2 partial crew on palace (workers: 2).
    state.colonists = state.colonists.slice(0, 2);
    state.colonists[0].homeId = palace.id;
    state.colonists[0].jobId = sawmill.id;
    state.colonists[0].locked = true;
    state.colonists[1].homeId = palace.id;
    state.colonists[1].jobId = palace.id;
    state.colonists[1].locked = true;
    haven.storage = { food: 110, lumber: 10 }; // exact 120/120 cap
    const libertyBefore = state.liberty;

    const next = tickDay(state);
    const nextHaven = next.islands.find((i) => i.id === "haven")!;
    const mill = nextHaven.buildings.find((b) => b.id === "s1")!;
    const pal = nextHaven.buildings.find((b) => b.id === "p1")!;

    assert.equal(mill.prodStatus, "working");
    assert.equal(nextHaven.storage.lumber, 8);
    assert.equal(nextHaven.storage.planks, 2);
    assert.equal(pal.prodStatus, "working");
    assert.equal(pal.idle, false);
    assert.ok(next.liberty > libertyBefore);
  });

  it("marks wanted buildings without available hands as unstaffed", () => {
    const state = createGame("england", 1);
    const haven = state.islands.find((i) => i.id === "haven")!;
    haven.orders = ["timber"];
    state.colonists = state.colonists.slice(0, 1);

    const hut = makeBuilding("h1", "hut", 4, 4);
    const lumberCamp = makeBuilding("l1", "lumber", 3, 4);
    const sawmill = makeBuilding("s1", "sawmill", 5, 4);
    haven.buildings.push(hut, lumberCamp, sawmill);

    state.colonists[0].homeId = hut.id;
    state.colonists[0].jobId = lumberCamp.id;
    state.colonists[0].locked = true;

    const next = tickDay(state);
    const nextHaven = next.islands.find((i) => i.id === "haven")!;
    const mill = nextHaven.buildings.find((b) => b.id === "s1")!;
    assert.equal(mill.prodStatus, "unstaffed");
    assert.equal(mill.idle, true);
  });

  it("enforces 12-food export reserve, held-at-sea guard, pre-filled holds, and waitReason", () => {
    assert.equal(FOOD_EXPORT_RESERVE, 12);
    const state = createGame("england", 1);
    const haven = state.islands.find((i) => i.id === "haven")!;
    assert.equal(exportableAmount({ storage: { food: 12 } }, "food"), 0);
    assert.equal(exportableAmount({ storage: { food: 20 } }, "food"), 8);
    assert.equal(exportableAmount({ storage: { planks: 5 } }, "planks"), 5);

    const ship = state.ships[0];
    ship.order = { chain: "timber", home: "haven" };
    haven.orders = ["timber"];
    haven.storage = { food: 30, planks: 0 };

    // No dock yet -> waitReason explains missing dock.
    assert.equal(loadChainCargo(state, ship, "haven", "timber"), 0);
    assert.equal(ship.waitReason, "No dock on Haven Isle");

    // Add dock + sawmill, still 0 planks -> waits for exportable planks.
    haven.buildings.push(makeBuilding("d1", "dock", 6, 4), makeBuilding("s1", "sawmill", 5, 4));
    const afterWait = tickDay(state);
    assert.equal(afterWait.ships[0].location, "haven");
    assert.equal(afterWait.ships[0].mission, "idle");
    assert.equal(afterWait.ships[0].waitReason, "Waiting for exportable planks");

    // loadChainCargo directly on a full hold returns 0 and reports "Hold is full".
    const fullProbe: Ship = {
      ...ship,
      cargo: { planks: ship.cargoCap },
      cargoCap: ship.cargoCap,
    };
    assert.equal(loadChainCargo(state, fullProbe, "haven", "timber"), 0);
    assert.equal(fullProbe.waitReason, "Hold is full");

    // Pre-filled full cargo hold with standing order at home dock departs for Europe immediately on tickDay.
    const fullState = createGame("england", 1);
    const fullHaven = fullState.islands.find((i) => i.id === "haven")!;
    fullHaven.orders = ["timber"];
    fullHaven.buildings.push(makeBuilding("d1", "dock", 6, 4));
    fullHaven.storage = { food: 30, planks: 6 };
    fullState.ships[0].order = { chain: "timber", home: "haven" };
    fullState.ships[0].cargo = { planks: fullState.ships[0].cargoCap };
    const afterFull = tickDay(fullState);
    assert.equal(afterFull.ships[0].location, "sea");
    assert.equal(afterFull.ships[0].dest, "europe");
    assert.equal(afterFull.ships[0].fromPort, "haven");
    assert.equal(afterFull.ships[0].voyageDays, 8);
    assert.equal(afterFull.ships[0].waitReason, undefined);

    // Pre-filled ship with space left still tops up and departs in tickRoutes/tickDay.
    fullState.ships[0].cargo = { planks: 2 };
    const afterPartialLoad = tickDay(fullState);
    assert.equal(afterPartialLoad.ships[0].location, "sea");
    assert.equal(afterPartialLoad.ships[0].dest, "europe");
    assert.equal(afterPartialLoad.ships[0].waitReason, undefined);
    assert.ok((afterPartialLoad.ships[0].cargo.planks ?? 0) > 2);

    // Held ship at sea must NOT get "Held in port" waitReason; once idle in port it does.
    const heldAtSea: Ship = {
      ...afterPartialLoad.ships[0],
      held: true,
      waitReason: undefined,
    };
    tickRoutes({ ...afterPartialLoad, ships: [heldAtSea] });
    assert.equal(heldAtSea.waitReason, undefined);

    const heldInPort: Ship = {
      ...ship,
      held: true,
      mission: "idle",
      location: "haven",
      waitReason: undefined,
    };
    tickRoutes({ ...state, ships: [heldInPort] });
    assert.equal(heldInPort.waitReason, "Held in port");
  });

  it("captures departure port and voyageDays and handles legacy Europe-to-island saves", () => {
    const state: GameState = createGame("england", 1);
    const ship = state.ships[0];

    ship.location = "kaneska";
    depart(ship, "iron");
    assert.equal(ship.location, "sea");
    assert.equal(ship.fromPort, "kaneska");
    assert.equal(ship.dest, "iron");
    assert.equal(ship.voyageDays, 4);
    assert.equal(ship.eta, 4);
    assert.equal(voyageProgress(ship), 0);

    ship.eta = 2;
    assert.equal(voyageProgress(ship), 0.5);

    ship.location = "kaneska";
    depart(ship, "europe");
    assert.equal(ship.fromPort, "kaneska");
    assert.equal(ship.dest, "europe");
    assert.equal(ship.voyageDays, 8);
    assert.equal(ship.eta, 8);
    assert.equal(voyageProgress(ship), 0);

    ship.location = "haven";
    depart(ship, "cinder", "explore", "cinder");
    assert.equal(ship.fromPort, "haven");
    assert.equal(ship.dest, "cinder");
    assert.equal(ship.mission, "explore");
    assert.equal(ship.exploreTarget, "cinder");
    assert.equal(ship.voyageDays, 5);
    ship.eta = 1;
    assert.equal(voyageProgress(ship), 0.8);

    // Legacy save: Europe-to-island return (dest: "kaneska", no fromPort/voyageDays, 8d span).
    const legacyReturn: Ship = {
      ...ship,
      fromPort: undefined,
      voyageDays: undefined,
      mission: "transfer",
      dest: "kaneska",
      location: "sea",
      eta: 6,
    };
    assert.equal(voyageOrigin(legacyReturn), "europe");
    assert.equal(voyageProgress(legacyReturn), 0.25);

    // Legacy save: in-flight explore without fromPort infers "haven".
    const legacyExplore: Ship = {
      ...ship,
      fromPort: undefined,
      voyageDays: undefined,
      mission: "explore",
      dest: "cinder",
      exploreTarget: "cinder",
      location: "sea",
      eta: 2,
    };
    assert.equal(voyageOrigin(legacyExplore), "haven");
    assert.equal(voyageProgress(legacyExplore), 0.6);

    // Legacy save: island-to-Europe (dest: "europe", no fromPort/voyageDays).
    const legacyOut: Ship = {
      ...ship,
      fromPort: undefined,
      voyageDays: undefined,
      mission: "europe",
      dest: "europe",
      location: "sea",
      eta: 4,
    };
    assert.equal(voyageOrigin(legacyOut), "haven");
    assert.equal(voyageProgress(legacyOut), 0.5);
  });
});

describe("island navigation", () => {
  it("combines equivalent keys and cancels opposite directions", () => {
    assert.deepEqual(panStep(new Set(["a", "arrowleft"]), 25), { x: 9, y: 0 });
    assert.deepEqual(panStep(new Set(["w", "arrowdown"]), 25), { x: 0, y: 0 });
    assert.deepEqual(panStep(new Set(), 25), { x: 0, y: 0 });
  });

  it("keeps diagonal speed constant and caps time after a stall", () => {
    const { x, y } = panStep(new Set(["arrowup", "d"]), 500);
    assert.ok(x < 0 && y > 0);
    assert.ok(Math.abs(Math.hypot(x, y) - 18) < 1e-9);
    assert.deepEqual(panStep(new Set(["w"]), -1), { x: 0, y: 0 });
  });

  it("reports the selected voyage and hides the indicator while docked", () => {
    const game = createGame("england", 1);
    assert.equal(voyageIndicator(game), null);
    const ship = { ...game.ships[0], id: "second" };
    game.ships.push(ship);
    depart(ship, "europe");
    assert.equal(voyageIndicator(game), null);
    game.selectedShipId = ship.id;
    assert.deepEqual(voyageIndicator(game), { port: "Europe", days: 8 });
  });

  it("keeps an exploration target unnamed until discovery", () => {
    const game = createGame("england", 1);
    const target = game.islands.find((i) => !i.discovered)!;
    depart(game.ships[0], target.id, "explore", target.id);
    assert.deepEqual(voyageIndicator(game), { port: "Uncharted", days: 5 });
    target.discovered = true;
    assert.deepEqual(voyageIndicator(game), { port: target.name, days: 5 });
  });
});
