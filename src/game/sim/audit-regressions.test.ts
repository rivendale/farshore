import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { migrate } from "@/game/persist";
import { createGame } from "@/game/sim/create";
import { prestige } from "@/game/sim/expeditions";
import { LANDING_GOLD, planParty, sendParty, settleSite } from "@/game/sim/parties";
import { INBOUND_DAYS, fillRequest, newSupply } from "@/game/sim/supply";
import { tickDay } from "@/game/sim/tick";
import { concludeWar, makeWar } from "@/game/sim/war";
import { useGame } from "@/game/store";
import type { GameState, IslandId } from "@/game/types";

const isle = (s: GameState, id: IslandId = "haven") => s.islands.find((i) => i.id === id)!;
const sites = (s: GameState) => s.islands.map((i) => i.sites);

function run(state: GameState, days: number) {
  let next = state;
  for (let i = 0; i < days; i++) next = tickDay(next);
  return next;
}

/** What a save read back from storage looks like, with whatever the test spoils in it. */
function saved(state: GameState, spoil: (raw: any) => void = () => {}) {
  const raw = JSON.parse(JSON.stringify(state));
  spoil(raw);
  return raw as GameState;
}

describe("Malformed version 7 saves", () => {
  it("drops unknown hearths, keeps the good ones and restores what is missing", () => {
    const state = createGame("england", 9);
    Object.assign(isle(state, "kaneska").sites[0], { found: 4, fate: "honored" });
    const next = migrate(
      saved(state, (raw) => {
        raw.islands[0].sites = [null, 7, { id: "atlantis", x: 1, y: 1, found: 2, fate: "taken" }];
        raw.islands[1].sites.push({ id: "constructor" }, { ...raw.islands[1].sites[0] });
        raw.islands[2].sites = "none";
        Object.assign(raw.islands[3].sites[0], { x: null, found: "soon", fate: "eaten" });
      }),
    );
    assert.deepEqual(sites(next), sites(state));
    assert.ok(Number.isFinite(prestige(next)));
    assert.doesNotThrow(() => run(next, 20));
  });

  it("does not chart explored ground again, or fog it, when it restores a hearth", () => {
    const state = createGame("england", 9);
    const kaneska = isle(state, "kaneska");
    kaneska.discovered = true;
    delete kaneska.tiles.find((t) => t.fog)!.fog;
    const next = migrate(saved(state, (raw) => (raw.islands[1].sites = [{ id: "atlantis" }])));
    assert.deepEqual(isle(next, "kaneska").tiles, kaneska.tiles);
    assert.deepEqual(isle(next, "kaneska").sites, kaneska.sites);
  });

  it("drops expeditions that cannot finish and brings their leaders home", () => {
    const state = createGame("england", 9);
    isle(state).sites[0].found = null;
    const [lost, out] = state.colonists;
    assert.equal(sendParty(state, "haven", "inland", out.id), null);
    lost.away = true;
    lost.locked = true;
    const good = structuredClone(state.parties[0]);
    const next = migrate(
      saved(state, (raw) => {
        const bad = { ...good, leaderId: lost.id };
        raw.parties.unshift(
          null,
          "party",
          { ...bad, islandId: "atlantis" },
          { ...bad, islandId: undefined },
          { ...bad, kind: "toString" },
          { ...bad, days: null },
          { ...bad, total: 0 },
        );
      }),
    );
    assert.deepEqual(next.parties, [good]);
    const person = (id: string) => next.colonists.find((c) => c.id === id)!;
    assert.equal(person(lost.id).away, undefined);
    assert.equal(person(lost.id).locked, false);
    assert.equal(person(out.id).away, true);
    assert.doesNotThrow(() => run(next, 20));
  });

  /** Kinds and lengths that once got past the checks, or threw inside them. */
  const spoiled: [string, object][] = [
    ["a kind that cannot be made a key", { kind: { toString: null } }],
    ["a kind that only looks like a key", { kind: ["inland"] }],
    ["days too large to count down", { days: 1e20 }],
    ["days and total too large to count down", { days: 1e20, total: 1e20 }],
    ["a total past a year", { total: 366 }],
    ["more days than its total", { days: 7, total: 6 }],
    ["part of a day", { days: 1.5 }],
    ["no days left", { days: 0 }],
  ];
  for (const [what, fields] of spoiled) {
    it(`drops a party with ${what} and brings its leader home`, () => {
      const state = createGame("england", 9);
      const leader = state.colonists[0];
      assert.equal(sendParty(state, "haven", "inland", leader.id), null);
      const next = migrate(saved(state, (raw) => Object.assign(raw.parties[0], fields)));
      assert.deepEqual(next.parties, []);
      const home = next.colonists.find((c) => c.id === leader.id)!;
      assert.equal(home.away, undefined);
      assert.equal(home.locked, false);
      assert.doesNotThrow(() => run(next, 20));
    });
  }

  it("falls back to stores when the requisition is not a name", () => {
    for (const requisition of [{ toString: null }, ["tools"], "toString", null]) {
      const next = migrate(
        saved(createGame("england", 9), (raw) => (raw.supply.requisition = requisition)),
      );
      assert.equal(next.supply.requisition, "stores");
    }
  });

  it("gives the supply ship a wait it can finish when the saved one is unusable", () => {
    for (const days of [1e20, 29, 1.5, 0, -3, "6", null, { toString: null }]) {
      const next = migrate(saved(createGame("england", 9), (raw) => (raw.supply.days = days)));
      assert.equal(next.supply.days, 14, `days ${JSON.stringify(days)}`);
      assert.equal(run(next, 14).supply.phase, "inbound");
    }
  });

  it("keeps every wait a real supply ship can have", () => {
    for (const days of [1, 6, 14, 28]) {
      const next = migrate(saved(createGame("england", 9), (raw) => (raw.supply.days = days)));
      assert.equal(next.supply.days, days);
    }
  });

  it("restores opening trust when the saved trust is not a number", () => {
    for (const relation of [{ toString: null }, "60", [60], null]) {
      const state = createGame("england", 9);
      isle(state, "kaneska").native!.accords = ["passage"];
      const next = migrate(saved(state, (raw) => (raw.islands[1].native.relation = relation)));
      assert.equal(isle(next, "kaneska").native!.relation, 48);
      assert.deepEqual(isle(next, "kaneska").native!.accords, ["passage"]);
      assert.doesNotThrow(() => run(next, 20));
    }
  });

  it("keeps saved trust, held between 0 and 100", () => {
    for (const [relation, kept] of [
      [0, 0],
      [37.6, 37.6],
      [100, 100],
      [-5, 0],
      [1e20, 100],
    ]) {
      const next = migrate(
        saved(createGame("england", 9), (raw) => (raw.islands[1].native.relation = relation)),
      );
      assert.equal(isle(next, "kaneska").native!.relation, kept);
    }
  });

  it("drops accords and hearths whose ids are not names", () => {
    const state = createGame("england", 9);
    Object.assign(isle(state, "kaneska").native!, { accords: ["passage"], relation: 60 });
    const next = migrate(
      saved(state, (raw) => {
        raw.islands[1].native.accords.push({ toString: null }, ["barter"]);
        raw.islands[1].sites.unshift({ id: { toString: null } }, { id: ["causeway"], found: 2 });
      }),
    );
    assert.deepEqual(isle(next, "kaneska").native!.accords, ["passage"]);
    assert.deepEqual(sites(next), sites(state));
  });

  it("drops accords nobody has heard of, and any held without trust", () => {
    const state = createGame("england", 9);
    isle(state, "kaneska").native!.accords = ["passage"];
    Object.assign(isle(state, "cinder").native!, { accords: ["barter"], relation: 24 });
    const next = migrate(
      saved(state, (raw) => raw.islands[1].native.accords.push("tribute", null, "passage")),
    );
    assert.deepEqual(isle(next, "kaneska").native!.accords, ["passage"]);
    assert.deepEqual(isle(next, "cinder").native!.accords, []);
  });
});

/** JSON that has crashed the game, or slipped past a check, in one field or another. */
const JUNK = [{ toString: null }, [], ["food"], -1, 0.5, 42, 1e20, "", "toString", true, null];

describe("Supply ship in malformed saves", () => {
  /** A save with the ship in port, wanting 6 lumber for 28 gold. */
  function docked(spoil: (supply: any) => void = () => {}) {
    const state = createGame("england", 9);
    state.supply = {
      phase: "docked",
      days: 3,
      visits: 4,
      met: 2,
      requisition: "tools",
      request: { good: "lumber", amount: 6, gold: 28 },
      demand: "rum",
    };
    return saved(state, (raw) => spoil(raw.supply));
  }

  it("keeps every field of a sound one", () => {
    assert.deepEqual(migrate(docked()).supply, docked().supply);
  });

  it("starts orders met again from none when the count is unusable", () => {
    for (const met of [-1, 1.5, 1001, 1e20, "2", null, { toString: null }]) {
      const next = migrate(docked((s) => (s.met = met)));
      assert.equal(next.supply.met, 0, `met ${JSON.stringify(met)}`);
      assert.equal(prestige(next), 0);
    }
  });

  it("starts visits again from none when the count is unusable, and still lands", () => {
    for (const visits of [{ toString: null }, -1, 1.5, 100_001, 1e20, "4", null]) {
      const next = migrate(docked((s) => Object.assign(s, { visits, phase: "inbound", days: 1 })));
      assert.equal(next.supply.visits, 0, `visits ${JSON.stringify(visits)}`);
      const landed = tickDay(next);
      assert.equal(landed.supply.phase, "docked");
      assert.equal(landed.supply.visits, 1);
    }
  });

  it("forgets a demand Europe cannot have", () => {
    for (const demand of [42, "gold", "toString", ["rum"], { toString: null }, true]) {
      const next = migrate(docked((s) => (s.demand = demand)));
      assert.equal(next.supply.demand, null, `demand ${JSON.stringify(demand)}`);
    }
  });

  it("drops an order that cannot be filled", () => {
    const good = [42, "gold", "toString", ["lumber"], { toString: null }, null];
    const amount = [-6, 0, 1.5, 10_001, 1e20, "6", null, { toString: null }];
    const gold = [-28, 1.5, 10_001, 1e20, "28", null, { toString: null }];
    const spoiled = [
      ...good.map((v) => ({ good: v })),
      ...amount.map((v) => ({ amount: v })),
      ...gold.map((v) => ({ gold: v })),
    ];
    for (const fields of spoiled) {
      const next = migrate(docked((s) => Object.assign(s.request, fields)));
      assert.equal(next.supply.request, null, JSON.stringify(fields));
    }
    for (const request of [7, "lumber", [], true, {}]) {
      assert.equal(migrate(docked((s) => (s.request = request))).supply.request, null);
    }
  });

  it("will not fill a bad order even when one is already in play", () => {
    for (const amount of [-6, 0, NaN, 1e20]) {
      const state = createGame("england", 9);
      state.supply = {
        ...newSupply(),
        phase: "docked",
        request: { good: "food", amount, gold: 500 },
      };
      const before = structuredClone(state);
      assert.equal(fillRequest(state), "No order to fill.");
      assert.deepEqual(state, before);
    }
  });

  it("falls back to a ship at sea when the phase is unknown", () => {
    for (const phase of ["sunk", "toString", 42, ["docked"], { toString: null }, null]) {
      assert.equal(migrate(docked((s) => (s.phase = phase))).supply.phase, "away");
    }
  });

  it("holds each phase to its own length", () => {
    for (const phase of ["inbound", "docked"]) {
      const next = migrate(docked((s) => Object.assign(s, { phase, days: 28 })));
      assert.equal(next.supply.days, INBOUND_DAYS);
    }
  });

  it("starts over when the whole section is not an object", () => {
    for (const supply of [...JUNK, undefined]) {
      const next = migrate(saved(createGame("england", 9), (raw) => (raw.supply = supply)));
      assert.deepEqual(next.supply, newSupply());
    }
  });
});

describe("Every version 7 field", () => {
  /** A colony with something in every section, so that each field is there to spoil. */
  function busy() {
    const state = createGame("england", 9);
    state.day = 30;
    const kaneska = isle(state, "kaneska");
    kaneska.discovered = true;
    Object.assign(kaneska.sites[0], { found: 4, fate: "honored" });
    Object.assign(kaneska.native!, { relation: 60, accords: ["passage", "barter"] });
    assert.equal(sendParty(state, "haven", "inland", state.colonists[0].id), null);
    state.edicts = ["dealing"];
    state.discoveries = { kaneska: 5 };
    state.supply = {
      ...newSupply(),
      phase: "docked",
      days: 3,
      request: { good: "food", amount: 6, gold: 20 },
      demand: "rum",
    };
    Object.assign(state.ships[0], {
      fromPort: "europe",
      voyageDays: 8,
      waitReason: "Held in port",
    });
    const mill = { id: "mill", type: "sawmill" as const, x: 4, y: 4, filled: 0 };
    kaneska.buildings.push({
      ...mill,
      idle: true,
      satisfied: true,
      prodStatus: "missing-input",
      missingGood: "lumber",
      missingNeed: 2,
      missingHave: 0,
    });
    return state;
  }

  const SECTIONS: Record<string, (raw: any) => any> = {
    supply: (raw) => raw.supply,
    "supply.request": (raw) => raw.supply.request,
    native: (raw) => raw.islands[1].native,
    "native.vein": (raw) => raw.islands[1].native.vein,
    "native.accords": (raw) => raw.islands[1].native.accords,
    site: (raw) => raw.islands[1].sites[0],
    party: (raw) => raw.parties[0],
    edicts: (raw) => raw.edicts,
    discoveries: (raw) => raw.discoveries,
  };
  /** Newer fields that sit on older records. */
  const FIELDS: Record<string, [(raw: any) => any, string[]]> = {
    save: [(raw) => raw, ["supply", "parties", "edicts", "discoveries", "favor"]],
    island: [(raw) => raw.islands[1], ["sites"]],
    tile: [(raw) => raw.islands[1].tiles[40], ["fog"]],
    colonist: [(raw) => raw.colonists[0], ["away"]],
    ship: [(raw) => raw.ships[0], ["fromPort", "voyageDays", "waitReason"]],
    building: [
      (raw) => raw.islands[1].buildings[0],
      ["prodStatus", "missingGood", "missingNeed", "missingHave"],
    ],
  };
  for (const [name, at] of Object.entries(SECTIONS)) FIELDS[name] = [at, Object.keys(at(busy()))];

  /** Everything version 7 added, as text: throws on what cannot be shown. */
  function show(state: GameState) {
    const { supply, parties, edicts, discoveries, islands, ships } = state;
    const shown: object[] = [
      supply,
      supply.request ?? {},
      discoveries,
      ...parties,
      edicts,
      ...ships.map(({ fromPort, voyageDays, waitReason }) => ({
        fromPort,
        voyageDays,
        waitReason,
      })),
    ];
    for (const i of islands) {
      shown.push(...i.sites);
      if (i.native) shown.push(i.native, i.native.vein ?? {}, i.native.accords);
      for (const b of i.buildings) shown.push(b);
    }
    for (const part of shown) {
      for (const [key, value] of Object.entries(part)) {
        const text = `${key}: ${value}`;
        assert.ok(typeof value !== "number" || Number.isFinite(value), text);
      }
    }
  }

  for (const [name, [at, keys]] of Object.entries(FIELDS)) {
    it(`survives junk in ${name}`, () => {
      assert.ok(keys.length);
      for (const key of keys) {
        for (const junk of JUNK) {
          const what = `${name}.${key} = ${JSON.stringify(junk)}`;
          const next = migrate(saved(busy(), (raw) => (at(raw)[key] = junk)));
          assert.doesNotThrow(() => {
            show(next);
            fillRequest(next);
            show(run(next, 45));
          }, what);
          assert.deepEqual(migrate(saved(next)), next, `${what} settles in one pass`);
        }
      }
    });
  }

  it("keeps a sound save exactly as it was", () => {
    const state = busy();
    const next = migrate(saved(state));
    for (const key of ["supply", "parties", "edicts", "discoveries", "favor", "ships"] as const) {
      assert.deepEqual(next[key], state[key], key);
    }
    for (const key of ["native", "sites", "tiles", "buildings"] as const) {
      const of = (s: GameState) => s.islands.map((i) => i[key]);
      assert.deepEqual(of(next), of(state), key);
    }
  });

  it("gives a nation back its own name, village and people", () => {
    const state = busy();
    const { tribeId, name, x, y } = isle(state, "kaneska").native!;
    const next = migrate(
      saved(state, (raw) =>
        Object.assign(raw.islands[1].native, { tribeId: "toString", name: {}, x: 1e20, y: null }),
      ),
    );
    const native = isle(next, "kaneska").native!;
    assert.deepEqual([native.tribeId, native.name, native.x, native.y], [tribeId, name, x, y]);
  });

  it("does not hold a nation to a day still to come", () => {
    const days = { lastGiftDay: 1e20, lastBarterDay: 31, lastRaidDay: 1e20 };
    const next = migrate(saved(busy(), (raw) => Object.assign(raw.islands[1].native, days)));
    const native = isle(next, "kaneska").native!;
    assert.deepEqual([native.lastGiftDay, native.lastBarterDay, native.lastRaidDay], [-20, 0, -40]);
  });
});

describe("Hearths in migrated saves", () => {
  /** A version 6 save of `seed` with every island found: no fog, no hearths. */
  function legacy(seed: number) {
    const state = createGame("england", seed);
    state.version = 6;
    return saved(state, (raw) => {
      for (const i of raw.islands) {
        i.discovered = true;
        delete i.sites;
        for (const t of i.tiles) delete t.fog;
      }
    });
  }

  it("lie where a new game with the same seed puts them, on found islands too", () => {
    for (let seed = 1; seed <= 60; seed++) {
      const next = migrate(legacy(seed));
      assert.deepEqual(sites(next), sites(createGame("england", seed)), `seed ${seed}`);
      assert.ok(next.islands.every((i) => i.tiles.every((t) => !t.fog)));
    }
  });

  it("move only when a building stands on the plot", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const fresh = isle(createGame("england", seed), "kaneska").sites;
      const old = legacy(seed);
      const { x, y } = fresh.find((s) => s.id === "terraces")!;
      const hut = {
        id: "hut",
        type: "hut" as const,
        x,
        y,
        filled: 0,
        idle: false,
        satisfied: true,
      };
      isle(old, "kaneska").buildings.push(hut);
      const [causeway, terraces] = isle(migrate(old), "kaneska").sites;
      assert.deepEqual(causeway, fresh[0]);
      assert.notDeepEqual([terraces.x, terraces.y], [x, y]);
    }
  });
});

describe("Supply ship caught at sea by a revolt", () => {
  function inbound() {
    const state = createGame("england", 1);
    state.supply = { ...state.supply, phase: "inbound", days: 1, requisition: "tools" };
    return state;
  }

  it("turns back instead of landing, and stays away while the revolt lasts", () => {
    const state = inbound();
    state.declared = true;
    const next = tickDay(state);
    assert.equal(next.supply.phase, "away");
    assert.equal(next.supply.visits, 0);
    assert.equal(isle(next).storage.tools, undefined);
    assert.equal(next.log.filter((e) => /turns back/.test(e.text)).length, 1);
    const later = run(next, INBOUND_DAYS + 1);
    assert.deepEqual(later.supply, next.supply);
    later.independent = true;
    later.supply.days = 1;
    assert.equal(tickDay(later).supply.phase, "inbound");
  });

  it("turns back the moment independence is declared", () => {
    const state = inbound();
    const hut = { id: "hut", type: "hut" as const, x: 4, y: 4, idle: false, satisfied: true };
    isle(state).buildings.push({ ...hut, filled: 16 });
    state.militia = 6;
    state.liberty = 100_000;
    const before = structuredClone(state);
    useGame.setState(state);
    assert.equal(useGame.getState().declare(), null);
    assert.equal(useGame.getState().supply.phase, "away");
    assert.deepEqual(state.supply, before.supply);
    assert.deepEqual(state.log, before.log);
  });

  it("still lands for a free republic", () => {
    const state = inbound();
    state.declared = true;
    state.independent = true;
    assert.equal(tickDay(state).supply.phase, "docked");
  });
});

describe("Accords once trust is gone", () => {
  function sworn(relation: number) {
    const state = createGame("england", 1);
    const kaneska = isle(state, "kaneska");
    kaneska.discovered = true;
    const native = kaneska.native!;
    Object.assign(native, { relation, accords: ["passage", "barter"], lastBarterDay: -20 });
    state.ships[0].location = "kaneska";
    return { state, native };
  }

  it("end as soon as a hearth is sold, with Safe Passage", () => {
    const { state, native } = sworn(42);
    isle(state, "kaneska").sites[0].found = 1;
    assert.equal(planParty(state, "kaneska", "inland").guided, true);
    settleSite(state, isle(state, "kaneska").sites[0].id, "taken");
    assert.equal(native.relation, 24);
    assert.deepEqual(native.accords, []);
    const plan = planParty(state, "kaneska", "inland");
    assert.equal(plan.guided, false);
    assert.equal(plan.trespass, true);
  });

  it("end with a broken pledge, before the canoes land", () => {
    const { state, native } = sworn(40);
    native.accords.push("grounds");
    const camp = { id: "camp", type: "lumber" as const, filled: 0, idle: true, satisfied: true };
    isle(state, "kaneska").buildings.push({ ...camp, x: native.x + 1, y: native.y });
    const next = tickDay(state);
    assert.equal(isle(next, "kaneska").native!.relation, 24);
    assert.deepEqual(isle(next, "kaneska").native!.accords, []);
    assert.equal(isle(next).storage.furs, undefined);
  });

  it("end when a party trespasses", () => {
    const { state, native } = sworn(30);
    native.accords = ["barter"];
    state.gold = LANDING_GOLD;
    assert.equal(sendParty(state, "kaneska", "inland"), null);
    assert.deepEqual(native.accords, []);
  });

  it("end with a raid that breaks your line", () => {
    const { state, native } = sworn(60);
    state.war = makeWar("native", 10_000, 0, "kaneska");
    concludeWar(state);
    assert.equal(native.relation, 12);
    assert.deepEqual(native.accords, []);
  });

  it("hold at exactly 25", () => {
    const { state, native } = sworn(43);
    isle(state, "kaneska").sites[0].found = 1;
    settleSite(state, isle(state, "kaneska").sites[0].id, "taken");
    assert.equal(native.relation, 25);
    assert.deepEqual(native.accords, ["passage", "barter"]);
  });
});
