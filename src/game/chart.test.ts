import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CHART, PORTS, chartFrame, chartSpot } from "@/game/chart";
import { playKey } from "@/game/navigation";

describe("Chart projection", () => {
  const views = [
    [390, 506],
    [928, 573],
    [492, 214],
    [820, 842],
    [1568, 850],
  ];
  for (const [w, h] of views) {
    it(`keeps every painted island inside a ${w}x${h} view`, () => {
      const frame = chartFrame(w, h);
      for (const id of PORTS) {
        const p = chartSpot(frame, id);
        assert.ok(p.x - p.rx >= 0 && p.x + p.rx <= w, `${id} x`);
        assert.ok(p.y - p.ry >= 0 && p.y + p.ry <= h, `${id} y`);
      }
    });
  }

  it("turns for a wide view with Europe still to the east, and never distorts", () => {
    const tall = chartFrame(400, 500);
    const wide = chartFrame(900, 500);
    assert.equal(tall.turned, false);
    assert.equal(wide.turned, true);
    for (const f of [tall, wide]) {
      for (const id of PORTS.filter((p) => p !== "europe")) {
        assert.ok(chartSpot(f, "europe").x > chartSpot(f, id).x);
      }
      const a = chartSpot(f, "haven");
      const b = chartSpot(f, "cinder");
      const painted = Math.hypot(CHART.haven.x - CHART.cinder.x, CHART.haven.y - CHART.cinder.y);
      assert.ok(Math.abs(Math.hypot(a.x - b.x, a.y - b.y) - painted * f.scale) < 1e-6);
    }
  });
});

describe("Desktop keys", () => {
  function press(
    key: string,
    over: Record<string, unknown> = {},
    game: Record<string, unknown> = {},
  ) {
    const calls: unknown[] = [];
    const used = playKey(
      {
        key,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        repeat: false,
        defaultPrevented: false,
        target: null,
        ...over,
      },
      {
        view: "world",
        speed: 1,
        sheet: "none",
        setView: (v) => calls.push(v),
        setSpeed: (s) => calls.push(s),
        closeSheet: () => calls.push("close"),
        openExpedition: () => calls.push("expedition"),
        ...game,
      },
    );
    return { used, calls };
  }

  it("switches views, opens expeditions, closes sheets and pauses", () => {
    assert.deepEqual(press("1").calls, ["island"]);
    assert.deepEqual(press("4").calls, ["crown"]);
    assert.deepEqual(press("E").calls, ["expedition"]);
    assert.deepEqual(press("Escape", {}, { sheet: "build" }).calls, ["close"]);
    assert.deepEqual(press("p").calls, [0]);
  });

  it("leaves browser shortcuts, typing, repeats and the island's own pause key alone", () => {
    for (const over of [
      { ctrlKey: true },
      { repeat: true },
      { defaultPrevented: true },
      { target: { closest: () => ({}) } },
    ]) {
      assert.deepEqual(press("1", over), { used: false, calls: [] });
    }
    assert.equal(press("p", {}, { view: "island" }).used, false);
    assert.equal(press("5").used, false);
    assert.equal(press("0").used, false);
    assert.equal(press("Escape").used, false);
  });
});
