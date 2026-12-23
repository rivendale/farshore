import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { specialistTradeMult, workerMult, yieldMult } from "@/game/data/people";
import { createGame } from "@/game/sim/create";
import { happiness } from "@/game/sim/edicts";
import { LANDMARKS, prestige } from "@/game/sim/expeditions";
import { applyStop, depart, emptyStop } from "@/game/sim/routes";
import { tickDay } from "@/game/sim/tick";
import { useGame } from "@/game/store";
import type { BuildingId } from "@/game/types";

function workshop(type: BuildingId = "lumber") {
  const state = createGame("england", 1);
  const haven = state.islands.find((i) => i.id === "haven")!;
  haven.orders = ["timber"];
  haven.storage = { food: 20, lumber: 2 };
  for (const id of ["hut", type] as const) {
    haven.buildings.push({ id, type: id, x: 4, y: 4, filled: 0, idle: false, satisfied: true });
  }
  Object.assign(state.colonists[0], { homeId: "hut", jobId: type, locked: true });
  return state;
}

describe("Charter policies", () => {
  it("toggles without charging until dawn and restores baseline growth", () => {
    const state = createGame("england", 1);
    useGame.setState(state);
    useGame.getState().toggleEdict("festival");
    const active = useGame.getState();
    assert.equal(active.gold, state.gold);
    assert.equal(happiness(active), 70);
    const base = tickDay(state);
    const next = tickDay(active);
    assert.equal(next.gold, base.gold - 4);
    assert.equal(next.growth, base.growth * 1.2);
    active.toggleEdict("festival");
    assert.deepEqual(useGame.getState().edicts, []);
    assert.equal(tickDay(useGame.getState()).growth, base.growth);
  });

  it("collects harbor fees but suspends an unaffordable festival", () => {
    const state = createGame("england", 1);
    state.gold = 0;
    state.edicts = ["port", "festival"];
    const next = tickDay(state);
    assert.equal(next.gold, 3);
    assert.equal(next.favor, 49);
    assert.match(next.log[0].text, /Festival suspended/);
    assert.deepEqual(next.edicts, ["port"]);
    assert.equal(happiness(next), 50);
    assert.deepEqual(state.edicts, ["port", "festival"]);
  });

  it("changes tariff hikes at both favor thresholds and caps favor", () => {
    const state = createGame("england", 1);
    state.nextTaxDay = 2;
    assert.equal(tickDay(state).taxRate, 3);
    assert.equal(tickDay({ ...state, edicts: ["port"], favor: 31 }).taxRate, 4);
    assert.equal(tickDay({ ...state, edicts: ["guild"], favor: 69 }).taxRate, 2);
    assert.equal(tickDay({ ...state, edicts: ["guild"], favor: 100 }).favor, 100);
    assert.equal(tickDay({ ...state, edicts: ["port"], favor: 0 }).favor, 0);
  });

  it("boosts raw timber and refining separately, preserving input costs", () => {
    const camp = workshop();
    const mill = workshop("sawmill");
    camp.edicts = ["timber", "guild"];
    mill.edicts = ["timber", "guild"];
    assert.equal(happiness(camp), 25);
    const stock = tickDay(mill).islands[0].storage;
    assert.equal(stock.planks, 3);
    assert.equal(stock.lumber, undefined);
    assert.equal(tickDay(camp).islands[0].storage.lumber, 8);
  });
});

describe("Expedition log", () => {
  for (const l of LANDMARKS) {
    it(`charts ${l.name} only on first arrival`, () => {
      const state = createGame("england", 1);
      const ship = state.ships[0];
      if (l.port === "europe") {
        ship.route = [emptyStop("europe"), emptyStop("haven")];
        depart(ship, "europe");
      } else depart(ship, l.port, "explore", l.port);
      ship.eta = 2;
      const atSea = tickDay(state);
      const arrived = tickDay(atSea);
      assert.deepEqual(atSea.discoveries, {});
      assert.equal(arrived.discoveries[l.port], arrived.day);
      assert.equal(prestige(arrived), l.prestige);
      assert.equal(arrived.gold, state.gold + l.gold);
      const saved = JSON.parse(JSON.stringify(arrived)) as typeof arrived;
      saved.ships[0].location = "haven";
      depart(saved.ships[0], l.port);
      saved.ships[0].eta = 1;
      const repeat = tickDay(saved);
      assert.equal(repeat.gold, arrived.gold);
      assert.equal(repeat.log.filter((entry) => entry.text.includes(l.name)).length, 1);
      assert.equal(repeat.discoveries[l.port], arrived.day);
    });
  }
  it("requires a voyage even when Iron Cape is already revealed", () => {
    const state = createGame("england", 1);
    state.islands.find((i) => i.id === "iron")!.discovered = true;
    assert.equal(prestige(tickDay(state)), 0);
    depart(state.ships[0], "iron");
    state.ships[0].eta = 1;
    assert.equal(prestige(tickDay(state)), 15);
  });
});

describe("Specialist exports", () => {
  it("rewards matching assignments and removes the premium on reassignment", () => {
    const state = workshop();
    const worker = state.colonists[0];
    assert.equal(workerMult(state, "lumber", "lumber"), 1);
    assert.equal(yieldMult("miner", "lumber"), 0.85);
    worker.profession = "lumberjack";
    assert.equal(workerMult(state, "lumber", "lumber"), 1.5);
    assert.equal(tickDay(state).islands[0].storage.lumber, 8);
    assert.equal(specialistTradeMult(state, "lumber"), 1.15);
    assert.equal(specialistTradeMult(state, "planks"), 1);
    worker.jobId = null;
    assert.equal(specialistTradeMult(state, "lumber"), 1);
  });

  it("stacks policy and craft output but caps the premium at one per good", () => {
    const state = workshop();
    state.edicts = ["timber"];
    state.colonists[0].profession = "lumberjack";
    assert.equal(tickDay(state).islands[0].storage.lumber, 11);
    const camp = state.islands[0].buildings.find((b) => b.type === "lumber")!;
    state.islands[0].buildings.push({ ...camp, id: "second", x: 5 });
    Object.assign(state.colonists[1], { jobId: "second", profession: "lumberjack" });
    assert.equal(specialistTradeMult(state, "lumber"), 1.15);
  });

  it("pays the same taxed premium on manual and automatic sales", () => {
    const state = workshop();
    state.colonists[0].profession = "lumberjack";
    state.taxRate = 10;
    state.ships[0].location = "europe";
    state.ships[0].cargo = { lumber: 20 };
    useGame.setState(state);
    useGame.getState().sell("lumber", 20);
    const expected = state.gold + Math.round(20 * 3 * 1.15 * 0.9);
    assert.equal(useGame.getState().gold, expected);
    applyStop(state, state.ships[0], emptyStop("europe"));
    assert.equal(state.gold, expected);
  });
});
