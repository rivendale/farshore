import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { BUILDING_BY_ID, isCoastTile, tileAllows } from "@/game/data/catalog";
import { joblessOn } from "@/game/data/people";
import { migrate } from "@/game/persist";
import { signAccord } from "@/game/sim/accords";
import { createGame } from "@/game/sim/create";
import { addFavor, happiness, moraleCauses, moraleOutput, tickEdicts } from "@/game/sim/edicts";
import { charterRank, prestige } from "@/game/sim/expeditions";
import { HEARTHS, HEARTH_IDS } from "@/game/sim/hearths";
import {
  ATLAS_GOLD,
  LANDING_GOLD,
  MARCH_PLOTS,
  PARTY_FOOD,
  TRESPASS,
  planParty,
  sendParty,
  settleSite,
} from "@/game/sim/parties";
import { recoverPrices, tickRoutes } from "@/game/sim/routes";
import {
  DOCKED_DAYS,
  INBOUND_DAYS,
  fillRequest,
  packetManifest,
  packetPort,
} from "@/game/sim/supply";
import { tickDay } from "@/game/sim/tick";
import { useGame } from "@/game/store";
import type { BuildingId, GameState, IslandId, ProfessionId } from "@/game/types";

const isle = (s: GameState, id: IslandId = "haven") => s.islands.find((i) => i.id === id)!;
const fog = (s: GameState, id: IslandId) => isle(s, id).tiles.filter((t) => t.fog).length;

function run(state: GameState, days: number) {
  let next = state;
  for (let i = 0; i < days; i++) next = tickDay(next);
  return next;
}

function raise(state: GameState, type: BuildingId, x = 4, y = 4) {
  const b = { id: type, type, x, y, filled: 0, idle: false, satisfied: true };
  isle(state).buildings.push(b);
  return b;
}

/** The ship lies off `id`, which is found but not owned. */
function landed(id: IslandId) {
  const state = createGame("england", 1);
  isle(state, id).discovered = true;
  state.ships[0].location = id;
  return state;
}

function led(profession: ProfessionId) {
  const state = createGame("england", 1);
  state.colonists[0].profession = profession;
  return { state, leader: state.colonists[0].id };
}

describe("Fog and hearths", () => {
  it("hides seven hearths, each on its own island and its own kind of ground", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const state = createGame("england", seed);
      const sites = state.islands.flatMap((i) => i.sites);
      assert.deepEqual(sites.map((s) => s.id).sort(), [...HEARTH_IDS].sort());
      for (const island of state.islands) {
        for (const site of island.sites) {
          const def = HEARTHS[site.id];
          const tile = island.tiles.find((t) => t.x === site.x && t.y === site.y)!;
          assert.equal(def.isle, island.id);
          assert.notEqual(tile.terrain, "water");
          assert.equal(isCoastTile(island, site.x, site.y), def.kind === "coast");
          assert.ok(def.kind === "coast" || island.id === "haven" || tile.fog);
        }
      }
    }
  });

  it("leaves Haven charted, and fogs the interior but never the shore elsewhere", () => {
    const state = createGame("england", 1);
    assert.equal(fog(state, "haven"), 0);
    for (const id of ["kaneska", "iron", "cinder"] as const) {
      assert.ok(fog(state, id) > 0);
      for (const t of isle(state, id).tiles.filter((t) => t.fog)) {
        assert.equal(isCoastTile(isle(state, id), t.x, t.y), false);
      }
    }
  });

  it("refuses to build on ground nobody has walked", () => {
    const iron = isle(createGame("england", 1), "iron");
    const tile = iron.tiles.find((t) => t.fog)!;
    assert.equal(tileAllows(BUILDING_BY_ID.hut, iron, tile.x, tile.y), false);
    delete tile.fog;
    assert.equal(tileAllows(BUILDING_BY_ID.hut, iron, tile.x, tile.y), true);
  });
});

describe("Expedition parties", () => {
  it("takes grain and a leader, then returns the leader to the same work", () => {
    const { state, leader } = led("laborer");
    raise(state, "hut");
    raise(state, "farm", 5, 4);
    Object.assign(state.colonists[0], { homeId: "hut", jobId: "farm", locked: true });
    const food = isle(state).storage.food!;
    assert.equal(sendParty(state, "haven", "inland", leader), null);
    assert.equal(isle(state).storage.food, food - PARTY_FOOD);
    assert.equal(state.colonists[0].jobId, null);
    assert.ok(!joblessOn(state, "haven").some((c) => c.id === leader));

    const out = run(state, 5);
    assert.equal(out.parties.length, 1);
    assert.notEqual(out.colonists[0].jobId, "farm");
    assert.equal(isle(out).sites[0].found, null);
    const back = tickDay(out);
    assert.equal(back.parties.length, 0);
    assert.equal(back.colonists[0].jobId, "farm");
    assert.equal(back.colonists[0].locked, true);
    assert.equal(back.colonists[0].away, undefined);
    assert.equal(isle(back).sites[0].found, back.day);
  });

  it("frees a leader whose workshop was filled or torn down meanwhile", () => {
    const { state, leader } = led("laborer");
    state.colonists[0].jobId = "gone";
    sendParty(state, "haven", "inland", leader);
    const back = run(state, 6);
    assert.equal(back.colonists[0].jobId, null);
    assert.equal(back.colonists[0].locked, false);
  });

  it("gives each trade its own use on the march", () => {
    const days = (p: ProfessionId) => {
      const { state, leader } = led(p);
      return planParty(state, "haven", "inland", leader);
    };
    assert.equal(days("laborer").days, 6);
    assert.equal(days("lumberjack").days, 4);
    assert.equal(days("farmer").food, PARTY_FOOD / 2);
    const { state, leader } = led("miner");
    sendParty(state, "haven", "inland", leader);
    assert.equal(isle(run(state, 6)).storage.ore, 4);
    state.edicts = ["survey"];
    state.parties = [];
    delete state.colonists[0].away;
    assert.equal(planParty(state, "haven", "inland", leader).days, 5);
  });

  it("refuses without a leader, grain, a ship, or anything left to find", () => {
    const { state, leader } = led("laborer");
    assert.match(sendParty(state, "haven", "inland")!, /lead/);
    assert.match(sendParty(state, "haven", "coast", leader)!, /walked/);
    assert.match(sendParty(state, "iron", "inland")!, /Sail there/);
    isle(state).storage.food = 3;
    assert.match(sendParty(state, "haven", "inland", leader)!, /grain/);
    isle(state, "kaneska").discovered = true;
    assert.match(sendParty(state, "kaneska", "inland")!, /Dock a ship/);
    assert.equal(state.parties.length, 0);
    assert.equal(state.colonists[0].away, undefined);
  });

  it("charts a march of plots at a time and stops when the interior is done", () => {
    let state = landed("kaneska");
    state.gold = 500;
    const start = fog(state, "kaneska");
    sendParty(state, "kaneska", "inland");
    state = run(state, 6);
    assert.equal(fog(state, "kaneska"), Math.max(0, start - MARCH_PLOTS));
    for (let i = 0; i < 6 && !planParty(state, "kaneska", "inland").error; i++) {
      sendParty(state, "kaneska", "inland");
      state = run(state, 6);
    }
    assert.equal(fog(state, "kaneska"), 0);
    assert.ok(isle(state, "kaneska").sites.find((s) => s.id === "terraces")!.found);
    assert.match(planParty(state, "kaneska", "inland").error!, /charted/);
  });

  it("holds the ship while her crew is ashore, looped order or not", () => {
    const state = landed("kaneska");
    const gold = state.gold;
    sendParty(state, "kaneska", "coast");
    assert.equal(state.gold, gold - LANDING_GOLD);
    state.ships[0].order = { chain: "timber", home: "haven" };
    tickRoutes(state);
    assert.equal(state.ships[0].location, "kaneska");
    useGame.setState({ ...state, selectedShipId: state.ships[0].id });
    for (const sail of ["sailEurope", "transferTo", "explore"] as const) {
      assert.match(useGame.getState()[sail]("iron")!, /shore party/);
    }
    const back = run(state, 4);
    assert.equal(back.ships[0].cargo.planks, 4);
    assert.equal(back.ships[0].location, "sea");
  });

  it("costs trust to march unasked, unless guided or led by an envoy", () => {
    const state = landed("kaneska");
    const native = isle(state, "kaneska").native!;
    const trust = native.relation;
    assert.equal(planParty(state, "kaneska", "coast").trespass, false);
    const guided = structuredClone(state);
    isle(guided, "kaneska").native!.accords = ["passage"];
    assert.equal(planParty(guided, "kaneska", "inland").days, 5);
    sendParty(guided, "kaneska", "inland");
    assert.equal(isle(guided, "kaneska").native!.relation, trust);
    sendParty(state, "kaneska", "inland");
    assert.equal(native.relation, trust - TRESPASS);

    const { state: home, leader } = led("statesman");
    Object.assign(isle(home, "kaneska"), { discovered: true, owned: true, storage: { food: 20 } });
    home.colonists[0].islandId = "kaneska";
    assert.equal(planParty(home, "kaneska", "inland", leader).trespass, false);
    home.colonists[0].profession = "laborer";
    assert.equal(planParty(home, "kaneska", "inland", leader).trespass, true);
  });
});

describe("What becomes of a hearth", () => {
  function found() {
    const state = createGame("england", 1);
    for (const site of state.islands.flatMap((i) => i.sites)) site.found = 2;
    return state;
  }

  it("trades gold against trust and standing, once", () => {
    const honored = found();
    const taken = found();
    const trust = isle(honored, "kaneska").native!.relation;
    const gold = honored.gold;
    assert.equal(settleSite(honored, "terraces", "honored"), null);
    assert.equal(settleSite(taken, "terraces", "taken"), null);
    assert.equal(honored.gold, gold);
    assert.equal(taken.gold, gold + HEARTHS.terraces.gold);
    assert.equal(isle(honored, "kaneska").native!.relation, trust + 10);
    assert.equal(isle(taken, "kaneska").native!.relation, trust - 18);
    assert.ok(prestige(honored) > prestige(taken));
    assert.match(settleSite(taken, "terraces", "taken")!, /already/);
    assert.equal(taken.gold, gold + HEARTHS.terraces.gold);
    assert.match(settleSite(createGame("england", 1), "quiet", "taken")!, /Nobody/);
  });

  it("completes the atlas on the seventh and raises the charter's rank", () => {
    const state = found();
    const gold = state.gold;
    assert.equal(charterRank(state), 0);
    HEARTH_IDS.slice(0, 6).forEach((id) => settleSite(state, id, "honored"));
    assert.equal(state.gold, gold);
    assert.equal(charterRank(state), 2);
    settleSite(state, HEARTH_IDS[6], "honored");
    assert.equal(state.gold, gold + ATLAS_GOLD);
    assert.equal(state.favor, 65);
  });
});

describe("Neighbor accords", () => {
  it("asks for trust and gifts before anything is sworn", () => {
    const state = landed("kaneska");
    const native = isle(state, "kaneska").native!;
    native.relation = 44;
    assert.match(signAccord(state, "kaneska", "barter", 0)!, /trust of 45/);
    native.relation = 60;
    assert.match(signAccord(state, "kaneska", "grounds", 1)!, /axes/);
    state.gold = 39;
    assert.match(signAccord(state, "kaneska", "barter", 0)!, /40 gold/);
    state.gold = 40;
    assert.equal(signAccord(state, "kaneska", "barter", 0), null);
    assert.equal(state.gold, 0);
    assert.match(signAccord(state, "kaneska", "barter", 0)!, /Already/);
    assert.deepEqual(native.accords, ["barter"]);
  });

  it("lands barter goods in your port every ten days", () => {
    const state = landed("kaneska");
    signAccord(state, "kaneska", "barter", 0);
    assert.equal(isle(run(state, 9)).storage.furs, undefined);
    assert.equal(isle(run(state, 10)).storage.furs, 4);
    assert.equal(isle(run(state, 20)).storage.furs, 8);
  });

  it("stops trust fading under a pledge, and breaks it for an axe by the village", () => {
    const state = landed("cinder");
    const cinder = isle(state, "cinder");
    cinder.owned = true;
    const native = cinder.native!;
    native.relation = 65;
    const fading = run(state, 1);
    assert.equal(isle(fading, "cinder").native!.relation, 64.75);
    signAccord(state, "cinder", "grounds", 0);
    const sworn = native.relation;
    assert.equal(isle(run(state, 1), "cinder").native!.relation, sworn);
    const camp = { id: "camp", type: "lumber" as const, filled: 0, idle: true, satisfied: true };
    cinder.buildings.push({ ...camp, x: native.x + 1, y: native.y });
    const broken = isle(run(state, 1), "cinder").native!;
    assert.deepEqual(broken.accords, []);
    assert.equal(broken.relation, sworn - 16);
  });

  it("voids every accord when trust collapses, and pays trust under fair dealing", () => {
    const state = landed("kaneska");
    const native = isle(state, "kaneska").native!;
    native.accords = ["passage", "barter"];
    native.relation = 24;
    assert.deepEqual(isle(tickDay(state), "kaneska").native!.accords, []);
    native.relation = 40;
    state.edicts = ["dealing"];
    assert.equal(isle(tickDay(state), "kaneska").native!.relation, 40.3);
  });
});

describe("Supply packet", () => {
  /** The day the packet ties up. */
  function docked(prep: (s: GameState) => void = () => {}) {
    const state = createGame("england", 1);
    raise(state, "dock", 6, 4);
    prep(state);
    state.supply = { ...state.supply, phase: "inbound", days: 1 };
    return { before: state, after: tickDay(state) };
  }

  it("sails, arrives, waits, and leaves on schedule", () => {
    let state = createGame("england", 1);
    state = run(state, state.supply.days);
    assert.equal(state.supply.phase, "inbound");
    state = run(state, INBOUND_DAYS - 1);
    assert.equal(state.supply.phase, "inbound");
    state = tickDay(state);
    assert.equal(state.supply.phase, "docked");
    assert.ok(state.supply.request);
    state = run(state, DOCKED_DAYS);
    assert.equal(state.supply.phase, "away");
    assert.equal(state.supply.request, null);
    assert.equal(state.supply.days, 28);
  });

  it("lands what was asked for, halved without a dock and by a cold Crown", () => {
    const { before, after } = docked((s) => (s.supply.requisition = "tools"));
    assert.equal((isle(after).storage.tools ?? 0) - (isle(before).storage.tools ?? 0), 4);
    before.favor = 30;
    assert.equal(packetManifest(before).goods.tools, 2);
    before.favor = 70;
    assert.equal(packetManifest(before).goods.tools, 5);
    isle(before).buildings = [];
    assert.equal(packetManifest(before).goods.tools, 3);
    before.independent = true;
    before.favor = 0;
    assert.equal(packetManifest(before).goods.tools, 2);
  });

  it("brings settlers ashore when settlers were asked for", () => {
    const { before, after } = docked((s) => (s.supply.requisition = "hands"));
    assert.equal(after.colonists.length, before.colonists.length + 2);
  });

  it("orders only goods the colony makes, and pays above market for them", () => {
    const { after } = docked((s) => raise(s, "weaver"));
    const { good, amount, gold } = after.supply.request!;
    assert.equal(good, "cloth");
    assert.ok(gold > amount * after.prices.cloth);
    const { favor } = after;
    const purse = after.gold;
    assert.match(fillRequest(after)!, /cloth in store/);
    isle(after).storage.cloth = amount + 1;
    assert.equal(fillRequest(after), null);
    assert.equal(isle(after).storage.cloth, 1);
    assert.equal(after.gold, purse + gold);
    assert.equal(after.favor, favor + 8);
    assert.equal(prestige(after), 4);
    assert.match(fillRequest(after)!, /No order/);
  });

  it("holds up the price of the good Europe is short of until the next news", () => {
    const { after } = docked();
    const good = after.supply.demand!;
    const flat = {
      ...after,
      prices: { ...after.prices },
      supply: { ...after.supply, demand: null },
    };
    const base = { ...after.prices };
    for (let i = 0; i < 40; i++) {
      recoverPrices(after, base);
      recoverPrices(flat, base);
    }
    assert.ok(after.prices[good] > flat.prices[good] * 1.2);
  });

  it("does not provision a revolt, but free traders come after it is won", () => {
    const state = createGame("england", 1);
    state.supply.days = 1;
    state.declared = true;
    assert.equal(tickDay(state).supply.phase, "away");
    state.independent = true;
    assert.equal(tickDay(state).supply.phase, "inbound");
  });

  it("calls at the first dock and falls back to Haven", () => {
    const state = createGame("england", 1);
    assert.equal(packetPort(state).id, "haven");
    const iron = isle(state, "iron");
    iron.owned = true;
    iron.buildings.push({ ...raise(state, "hut"), type: "dock" });
    assert.equal(packetPort(state).id, "iron");
  });
});

describe("Morale", () => {
  it("adds up exactly the causes it lists", () => {
    const state = createGame("england", 1);
    assert.deepEqual(moraleCauses(state), []);
    assert.equal(happiness(state), 50);
    const hut = raise(state, "hut");
    hut.filled = 4;
    hut.satisfied = false;
    isle(state).storage = {};
    isle(state).sites[0].fate = "honored";
    state.taxRate = 20;
    assert.deepEqual(
      moraleCauses(state).map((c) => c.points),
      [-15, -10, 2, -10],
    );
    assert.equal(happiness(state), 17);
    assert.equal(moraleOutput(state), 0.75);
  });

  it("speeds contented hands and slows resentful ones", () => {
    const farmed = (fates: number, edicts: GameState["edicts"]) => {
      const state = createGame("england", 1);
      isle(state).orders = [];
      raise(state, "hut");
      raise(state, "farm", 5, 4);
      Object.assign(state.colonists[0], { homeId: "hut", jobId: "farm", locked: true });
      Object.assign(state.colonists[1], { homeId: "hut", jobId: "farm", locked: true });
      state.edicts = edicts;
      state.islands
        .flatMap((i) => i.sites)
        .slice(0, fates)
        .forEach((s) => (s.fate = "honored"));
      return isle(tickDay(state)).storage.food!;
    };
    assert.ok(farmed(3, ["festival"]) > farmed(0, []));
    const sour = createGame("england", 1);
    sour.edicts = ["guild", "timber"];
    assert.equal(moraleOutput(sour), 1);
    sour.taxRate = 20;
    assert.equal(moraleOutput(sour), 0.75);
  });

  it("drops unpaid edicts one at a time and never overdraws the treasury", () => {
    const state = createGame("england", 1);
    state.gold = 4;
    state.edicts = ["dealing", "festival", "survey"];
    tickEdicts(state);
    assert.deepEqual(state.edicts, ["dealing"]);
    assert.equal(state.gold, 2);
    state.independent = true;
    addFavor(state, 20);
    assert.equal(state.favor, 50);
  });
});

describe("Old saves", () => {
  it("keeps found shores charted, fogs the rest, and fills in the new systems", () => {
    const old = createGame("england", 9);
    const fresh = structuredClone(old);
    isle(old, "kaneska").discovered = true;
    const raw = old as unknown as Record<string, unknown>;
    delete raw.parties;
    delete raw.supply;
    old.version = 6;
    for (const i of old.islands) {
      delete (i as Partial<typeof i>).sites;
      for (const t of i.tiles) delete t.fog;
      if (i.native) delete (i.native as Partial<typeof i.native>).accords;
    }
    const next = migrate(old);
    assert.equal(fog(next, "kaneska"), 0);
    assert.equal(fog(next, "iron"), fog(fresh, "iron"));
    assert.equal(next.islands.flatMap((i) => i.sites).length, 7);
    assert.deepEqual(isle(next, "iron").sites, isle(fresh, "iron").sites);
    assert.deepEqual(isle(next, "kaneska").native!.accords, []);
    assert.deepEqual(next.parties, []);
    assert.equal(next.supply.phase, "away");
    assert.doesNotThrow(() => run(next, 40));
  });

  it("leaves a current save's fog, fates and packet alone", () => {
    const state = createGame("england", 9);
    isle(state).sites[0].fate = "honored";
    state.supply.visits = 3;
    const next = migrate(structuredClone(state));
    assert.deepEqual(
      next.islands.map((i) => i.sites),
      state.islands.map((i) => i.sites),
    );
    assert.equal(fog(next, "iron"), fog(state, "iron"));
    assert.deepEqual(next.supply, state.supply);
  });
});
