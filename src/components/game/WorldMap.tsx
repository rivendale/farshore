import { LANDMARKS, prestige } from "@/game/sim/expeditions";
import { Button } from "@/components/ui/button";
import { ART, ISLAND_ART } from "@/game/data/catalog";
import { uid } from "@/game/sim/rng";
import { voyageOrigin, voyageProgress } from "@/game/sim/routes";
import { useGame } from "@/game/store";
import { useUiLayout } from "@/game/ui-layout";
import type { IslandId, Ship } from "@/game/types";
import { asset } from "@/lib/asset";
import { ChevronDown, ChevronUp, Compass, Flag, Lock, Anchor } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

type DestId = IslandId | "europe";
type Spot = { id: IslandId; top: number; left: number };

const SPOTS: Spot[] = [
  { id: "haven", top: 62, left: 26 },
  { id: "kaneska", top: 36, left: 60 },
  { id: "iron", top: 24, left: 24 },
  { id: "cinder", top: 72, left: 68 },
];

const EUROPE = { top: 15, left: 82 };

function spotCoords(id: DestId): { top: number; left: number } {
  if (id === "europe") return EUROPE;
  return SPOTS.find((s) => s.id === id) ?? { top: 50, left: 50 };
}

function toPx(p: { top: number; left: number }, w: number, h: number) {
  return { x: (p.left / 100) * w, y: (p.top / 100) * h };
}

/** Deterministic gentle curve control point for a lane between two chart points. */
function laneControl(a: { x: number; y: number }, b: { x: number; y: number }) {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const bend = Math.min(42, len * 0.16);
  // Consistent perpendicular arc curving slightly north/upward on the chart.
  const nx = -dy / len;
  const ny = dx / len;
  const sign = ny <= 0 ? 1 : -1;
  return { x: mx + nx * bend * sign, y: my + ny * bend * sign };
}

function quadPoint(
  a: { x: number; y: number },
  c: { x: number; y: number },
  b: { x: number; y: number },
  t: number,
) {
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
  };
}

function quadTangentDeg(
  a: { x: number; y: number },
  c: { x: number; y: number },
  b: { x: number; y: number },
  t: number,
) {
  const dx = 2 * (1 - t) * (c.x - a.x) + 2 * t * (b.x - c.x);
  const dy = 2 * (1 - t) * (c.y - a.y) + 2 * t * (b.y - c.y);
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

function shipCurvePosition(ship: Ship, w: number, h: number) {
  if (ship.location !== "sea" || !ship.dest) {
    const p = spotCoords(ship.location === "sea" ? "haven" : ship.location);
    return { ...toPx(p, w, h), angle: 0, t: 0 };
  }
  const origin = toPx(spotCoords(voyageOrigin(ship)), w, h);
  const dest = toPx(spotCoords(ship.dest), w, h);
  const ctrl = laneControl(origin, dest);
  const t = voyageProgress(ship);
  const pos = quadPoint(origin, ctrl, dest, t);
  const angle = quadTangentDeg(origin, ctrl, dest, t);
  return { ...pos, angle, t, origin, ctrl, dest };
}

export function WorldMap() {
  const discoveries = useGame((s) => s.discoveries);
  const score = useGame(prestige);
  const islands = useGame((s) => s.islands);
  const selectedIslandId = useGame((s) => s.selectedIslandId);
  const ships = useGame((s) => s.ships);
  const selectedShipId = useGame((s) => s.selectedShipId);
  const selectIsland = useGame((s) => s.selectIsland);
  const selectShip = useGame((s) => s.selectShip);
  const explore = useGame((s) => s.explore);
  const transferTo = useGame((s) => s.transferTo);
  const sailEurope = useGame((s) => s.sailEurope);
  const sailHome = useGame((s) => s.sailHome);
  const rival = useGame((s) => s.rival);
  const militia = useGame((s) => s.militia);
  const war = useGame((s) => s.war);
  const hudHeight = useUiLayout((s) => s.hudHeight);

  const ship = ships.find((s) => s.id === selectedShipId) ?? ships[0];
  const nextUndiscovered = islands.find((i) => !i.discovered);
  const [destId, setDestId] = useState<DestId>(() => nextUndiscovered?.id ?? selectedIslandId);
  const [sheetOpen, setSheetOpen] = useState(false);

  const chartRef = useRef<HTMLDivElement>(null);
  const [chartSize, setChartSize] = useState({ w: 390, h: 520 });

  useLayoutEffect(() => {
    const el = chartRef.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      if (r.width > 32 && r.height > 32) {
        const nw = Math.round(r.width);
        const nh = Math.round(r.height);
        setChartSize((prev) => (prev.w === nw && prev.h === nh ? prev : { w: nw, h: nh }));
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [hudHeight]);

  const activeDestIsle = destId === "europe" ? null : islands.find((i) => i.id === destId) ?? null;

  const { w, h } = chartSize;
  const lanes: { from: DestId; to: DestId; active: boolean }[] = [
    { from: "haven", to: "europe", active: destId === "europe" || ship?.dest === "europe" },
    ...SPOTS.filter((s) => s.id !== "haven").map((s) => ({
      from: "haven" as const,
      to: s.id,
      active: destId === s.id || ship?.dest === s.id,
    })),
  ];

  // Group docked ships by harbor so multiple ships share one selectable fleet marker.
  const harborGroups = new Map<DestId, Ship[]>();
  for (const s of ships) {
    if (s.location === "sea") continue;
    const key = s.location;
    const list = harborGroups.get(key) ?? [];
    list.push(s);
    harborGroups.set(key, list);
  }

  const seaNotes = [
    ...ships
      .filter((s) => s.location === "europe" || s.location === "sea")
      .map((s) =>
        s.location === "europe" ? `${s.name} in Europe` : `${s.name} at sea · ${s.eta}d`,
      ),
    rival?.claimed && rival.shipAt === "europe"
      ? `${rival.shipName} in Europe`
      : rival?.claimed && (rival.shipAt === "sea-out" || rival.shipAt === "sea-home")
        ? `${rival.shipName} at sea · ${rival.shipEta}d`
        : null,
  ].filter(Boolean);

  const pickDestination = (id: DestId) => {
    setDestId(id);
    setSheetOpen(true);
  };

  const selectHarborFleet = (group: Ship[]) => {
    if (!group.length) return;
    if (group.length === 1) {
      const only = group[0];
      if (ship?.id === only.id) {
        selectShip(only.id);
      } else {
        useGame.setState({ selectedShipId: only.id });
        setSheetOpen(true);
      }
      return;
    }
    const idx = group.findIndex((s) => s.id === ship?.id);
    const next = group[(idx + 1) % group.length];
    useGame.setState({ selectedShipId: next.id });
    setSheetOpen(true);
  };

  const destAction = (): {
    label: string;
    disabled: boolean;
    onClick: () => void;
    note: string;
  } => {
    const shipAtSea = !ship || ship.mission !== "idle";
    const shipPortIsle =
      ship && ship.location !== "sea" && ship.location !== "europe"
        ? islands.find((i) => i.id === ship.location) ?? null
        : null;
    const shipPortName =
      ship?.location === "europe" ? "Europe" : shipPortIsle?.name ?? "Haven Isle";
    const shipPortHasDock = ship
      ? ship.location === "europe" ||
        (shipPortIsle?.buildings.some((b) => b.type === "dock") ?? false)
      : false;
    const needsHomeDock = Boolean(shipPortIsle?.owned && !shipPortHasDock);

    if (destId === "europe") {
      if (!ship) return { label: "No ship", disabled: true, onClick: () => {}, note: "No ship available." };
      if (ship.location === "europe") {
        return {
          label: "Open ship hold",
          disabled: false,
          onClick: () => selectShip(ship.id),
          note: `${ship.name} is anchored in Amsterdam.`,
        };
      }
      if (shipAtSea) {
        return {
          label: `${ship.name} at sea`,
          disabled: true,
          onClick: () => {},
          note: `${ship.name} is at sea (${ship.eta}d).`,
        };
      }
      return {
        label: needsHomeDock ? "Need a dock first" : `Sail ${ship.name} to Europe`,
        disabled: needsHomeDock,
        onClick: () => {
          const msg = sailEurope();
          if (msg) notifyWarn(msg);
        },
        note: needsHomeDock
          ? `Build a dock on ${shipPortName} to sail to Europe.`
          : shipPortIsle && !shipPortHasDock
            ? `No dock at ${shipPortName} (cargo stays ashore) · 8-day voyage to Europe.`
            : "8-day voyage to sell cargo & hire hands.",
      };
    }

    const isle = activeDestIsle!;
    const taken = Boolean(rival?.claimed && rival.islandId === isle.id);
    if (!isle.discovered) {
      const canSend = Boolean(ship && !shipAtSea && !needsHomeDock);
      const label = !ship
        ? "No ship"
        : shipAtSea
          ? `${ship.name} at sea`
          : needsHomeDock
            ? "Need a dock first"
            : `Explore (${ship.name})`;
      const note = !ship
        ? "No ship available."
        : shipAtSea
          ? `${ship.name} is at sea (${ship.eta}d). ${isle.blurb}`
          : needsHomeDock
            ? `Build a dock on ${shipPortName} before exploring.`
            : `${isle.blurb} 5-day voyage.`;
      return {
        label,
        disabled: !canSend,
        onClick: () => {
          const msg = explore(isle.id);
          if (msg) notifyWarn(msg);
        },
        note,
      };
    }

    if (taken && rival) {
      const canRaid = Boolean(
        ship && !shipAtSea && ship.location === isle.id && militia >= 1 && !war,
      );
      if (ship?.location === isle.id && !shipAtSea) {
        return {
          label: `Raid ${rival.name}`,
          disabled: !canRaid,
          onClick: () => {
            const msg = useGame.getState().raidRival();
            if (msg) notifyWarn(msg);
          },
          note: militia < 1 ? "Train militia in a barracks before raiding." : `${rival.name} holds this cape.`,
        };
      }
      return {
        label: shipAtSea ? `${ship?.name ?? "Ship"} at sea` : `Sail ${ship?.name ?? "ship"} to ${isle.name}`,
        disabled: shipAtSea,
        onClick: () => {
          const msg = transferTo(isle.id);
          if (msg) notifyWarn(msg);
        },
        note: shipAtSea
          ? `${ship?.name ?? "Ship"} is at sea (${ship?.eta ?? 0}d).`
          : `${rival.name} holds this cape (${rival.shipName} undercuts Europe).`,
      };
    }

    if (ship && ship.location !== isle.id) {
      const atEurope = ship.location === "europe";
      const destHasDock = isle.buildings.some((b) => b.type === "dock");
      const disabled = shipAtSea || (atEurope && !destHasDock);
      const label = shipAtSea
        ? `${ship.name} at sea`
        : atEurope && !destHasDock
          ? `${isle.name} needs a dock`
          : `Sail ${ship.name} to ${isle.name}`;
      const note = shipAtSea
        ? `${ship.name} is at sea (${ship.eta}d).`
        : atEurope && !destHasDock
          ? `Build a dock on ${isle.name} before sailing home from Europe.`
          : shipPortIsle && !shipPortHasDock
            ? `No dock at ${shipPortName} — sailing away with current hold.`
            : isle.owned
              ? `${isle.blurb} (${atEurope ? "8d from Europe" : "4d"})`
              : isle.native
                ? `${isle.native.name} hold this shore. Sail to trade or treat.`
                : isle.blurb;
      return {
        label,
        disabled,
        onClick: () => {
          const msg = atEurope
            ? (() => {
                useGame.setState({ selectedIslandId: isle.id });
                return sailHome();
              })()
            : transferTo(isle.id);
          if (msg) notifyWarn(msg);
        },
        note,
      };
    }

    return {
      label: `Open ${isle.name}`,
      disabled: false,
      onClick: () => selectIsland(isle.id),
      note: isle.owned ? `${isle.blurb}` : isle.native ? `${isle.native.name} live here.` : isle.blurb,
    };
  };

  const primary = destAction();
  const destLabel =
    destId === "europe"
      ? "Europe"
      : activeDestIsle?.discovered
        ? activeDestIsle.name
        : `Uncharted · ${activeDestIsle?.name ?? ""}`;

  return (
    <div
      className="absolute inset-0 flex flex-col overflow-hidden bg-bg"
      style={{ paddingTop: hudHeight }}
    >
      <div
        ref={chartRef}
        data-chart-w={w}
        data-chart-h={h}
        className="relative min-h-0 flex-1 overflow-hidden"
      >
        <img
          src={asset("/game/scenes/chart.jpg")}
          alt="Nautical chart of the archipelago"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-90"
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-bg/25 via-transparent to-bg/65" />

        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          {lanes.map((lane) => {
            const a = toPx(spotCoords(lane.from), w, h);
            const b = toPx(spotCoords(lane.to), w, h);
            const c = laneControl(a, b);
            const d = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${c.x.toFixed(1)} ${c.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
            const mid = quadPoint(a, c, b, 0.52);
            const midDeg = quadTangentDeg(a, c, b, 0.52);
            return (
              <g key={`${lane.from}-${lane.to}`}>
                <path
                  d={d}
                  fill="none"
                  stroke={lane.active ? "#c4a56a" : "rgba(236, 230, 216, 0.34)"}
                  strokeWidth={lane.active ? 2.5 : 1.5}
                  strokeDasharray={lane.active ? "7 5" : "5 6"}
                  strokeLinecap="round"
                />
                {lane.active ? (
                  <path
                    d="M -5 -4 L 4 0 L -5 4"
                    fill="none"
                    stroke="#ece6d8"
                    strokeWidth={2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    transform={`translate(${mid.x.toFixed(1)}, ${mid.y.toFixed(1)}) rotate(${midDeg.toFixed(1)})`}
                  />
                ) : null}
              </g>
            );
          })}

          {ships
            .filter((s) => s.location === "sea" && s.dest)
            .map((s) => {
              const info = shipCurvePosition(s, w, h);
              if (!("origin" in info) || !info.origin || !info.ctrl || !info.dest) return null;
              const steps = [0.04, 0.08, 0.12];
              return (
                <g key={`wake-${s.id}`}>
                  {steps.map((offset, idx) => {
                    const wt = Math.max(0.01, info.t - offset);
                    const wp = quadPoint(info.origin!, info.ctrl!, info.dest!, wt);
                    const wdeg = quadTangentDeg(info.origin!, info.ctrl!, info.dest!, wt);
                    const opacity = 0.65 - idx * 0.18;
                    return (
                      <path
                        key={offset}
                        d="M -4 -5 Q 2 0 -4 5"
                        fill="none"
                        stroke={`rgba(236, 230, 216, ${opacity})`}
                        strokeWidth={1.6}
                        strokeLinecap="round"
                        transform={`translate(${wp.x.toFixed(1)}, ${wp.y.toFixed(1)}) rotate(${wdeg.toFixed(1)})`}
                      />
                    );
                  })}
                </g>
              );
            })}
        </svg>

        {seaNotes.length ? (
          <div className="pointer-events-none absolute inset-x-0 top-2 z-10 flex justify-center px-3">
            <p className="max-w-md truncate rounded-full border border-border/75 bg-bg/88 px-3 py-1 text-center text-xs text-fg shadow-xs backdrop-blur-sm">
              {seaNotes.join(" · ")}
            </p>
          </div>
        ) : null}

        {SPOTS.map((spot) => {
          const isle = islands.find((i) => i.id === spot.id)!;
          const known = isle.discovered;
          const taken = Boolean(rival?.claimed && rival.islandId === isle.id);
          const isDest = destId === isle.id;
          const isCur = selectedIslandId === isle.id;
          const ringClass = isDest || isCur
            ? "border-primary ring-2 ring-primary/45"
            : taken
              ? "border-bad"
              : !known
                ? "border-dashed border-muted/80"
                : isle.owned
                  ? "border-border-strong"
                  : "border-warn/85";
          return (
            <button
              key={isle.id}
              type="button"
              style={{ top: `${spot.top}%`, left: `${spot.left}%` }}
              onClick={() => pickDestination(isle.id)}
              aria-label={known ? isle.name : `Uncharted ${isle.name}`}
              className="absolute -translate-x-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] text-center"
            >
              <span
                className={`relative mx-auto block size-14 sm:size-16 overflow-hidden rounded-full border-2 shadow-[var(--shadow-panel)] ${ringClass}`}
              >
                <img
                  src={ISLAND_ART[isle.id]}
                  alt=""
                  draggable={false}
                  className={`h-full w-full object-cover ${known ? "" : "scale-110 blur-[1px] grayscale opacity-75"}`}
                />
                {!known ? (
                  <span className="absolute inset-0 flex items-center justify-center bg-bg/55 text-fg/85">
                    <Lock className="size-4" />
                  </span>
                ) : null}
                {taken ? (
                  <span
                    className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-bad text-fg shadow-xs"
                    aria-hidden="true"
                  >
                    <Flag className="size-3" />
                  </span>
                ) : known && isle.owned ? (
                  <span
                    className="absolute right-1 top-1 size-3 rounded-full border border-bg bg-primary shadow-xs"
                    aria-hidden="true"
                  />
                ) : known && isle.native ? (
                  <span
                    className="absolute right-1 top-1 size-3 rounded-full border border-bg bg-warn shadow-xs"
                    aria-hidden="true"
                  />
                ) : null}
              </span>
              <span className="mt-1 inline-block max-w-[8.5rem] truncate rounded bg-bg/85 px-1.5 py-0.5 font-display text-xs text-fg shadow-xs">
                {known ? isle.name : "Uncharted"}
                {taken ? ` · ${rival!.name}` : ""}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => pickDestination("europe")}
          className="absolute -translate-x-1/2 -translate-y-1/2 min-h-[44px] min-w-[44px] text-center"
          style={{ top: `${EUROPE.top}%`, left: `${EUROPE.left}%` }}
          aria-label="Europe"
        >
          <span
            className={`relative mx-auto block size-12 overflow-hidden rounded-full border-2 shadow-[var(--shadow-panel)] ${
              destId === "europe" ? "border-primary ring-2 ring-primary/45" : "border-accent"
            }`}
          >
            <img src={ART.dock} alt="" draggable={false} className="h-full w-full object-cover" />
          </span>
          <span className="mt-1 inline-block rounded bg-bg/85 px-1.5 py-0.5 font-display text-xs text-fg">
            Europe
          </span>
        </button>

        {[...harborGroups.entries()].map(([loc, group]) => {
          const base = spotCoords(loc);
          const top = Math.max(8, base.top - 7);
          const left = Math.min(92, base.left + 9);
          const activeHere = group.some((s) => s.id === ship?.id);
          return (
            <button
              key={`harbor-${loc}`}
              type="button"
              onClick={() => selectHarborFleet(group)}
              style={{ top: `${top}%`, left: `${left}%` }}
              className={`absolute z-10 flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-bg/85 shadow-[var(--shadow-panel)] ${
                activeHere ? "border-primary" : "border-border-strong"
              }`}
              aria-label={group.length > 1 ? `${group.length} ships at ${loc}` : group[0].name}
            >
              <img src={ART.sloop} alt="" draggable={false} className="size-8 object-contain" />
              {group.length > 1 ? (
                <span className="absolute -right-1 -top-1 flex size-5 items-center justify-center rounded-full bg-primary text-[11px] font-semibold text-primary-fg tabular">
                  {group.length}
                </span>
              ) : null}
            </button>
          );
        })}

        {ships
          .filter((s) => s.location === "sea")
          .map((s) => {
            const pos = shipCurvePosition(s, w, h);
            const active = s.id === ship?.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => selectShip(s.id)}
                style={{ left: `${pos.x}px`, top: `${pos.y}px` }}
                className={`absolute z-10 flex size-11 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border bg-bg/80 shadow-md ${
                  active ? "border-primary" : "border-border"
                }`}
                aria-label={`${s.name} at sea`}
              >
                <img
                  src={ART.sloop}
                  alt=""
                  draggable={false}
                  className="sloop-bob size-8 object-contain"
                />
              </button>
            );
          })}
      </div>

      <section
        className={`relative z-20 shrink-0 border-t border-border bg-surface/95 backdrop-blur-sm ${
          sheetOpen
            ? "flex max-h-[min(44dvh,calc(100%-5rem))] min-h-0 flex-col short-landscape:fixed short-landscape:inset-x-0 short-landscape:top-[calc(var(--hud-bar-h,104px)+0.5rem)] short-landscape:bottom-[var(--nav-h,64px)] short-landscape:z-40 short-landscape:max-h-none"
            : ""
        }`}
      >
        <div className="mx-auto flex min-h-[3.75rem] w-full max-w-lg shrink-0 items-center gap-2 px-3 py-2">
          <button
            type="button"
            onClick={() => setSheetOpen((v) => !v)}
            className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-sm)] px-1 text-left"
            aria-expanded={sheetOpen}
          >
            <Compass className="size-4 shrink-0 text-accent" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-display text-sm text-fg">{destLabel}</span>
              <span className="block truncate text-xs text-muted">
                {ship
                  ? `${ship.name}${ship.waitReason && ship.mission === "idle" ? ` · ${ship.waitReason}` : ""}`
                  : "Select destination"}
              </span>
            </span>
            {sheetOpen ? (
              <ChevronDown className="size-4 shrink-0 text-muted" />
            ) : (
              <ChevronUp className="size-4 shrink-0 text-muted" />
            )}
          </button>
          <Button size="sm" disabled={primary.disabled} onClick={primary.onClick}>
            {primary.label}
          </Button>
        </div>

        {sheetOpen ? (
          <div className="mx-auto min-h-0 w-full max-w-lg flex-1 overflow-y-auto overscroll-contain border-t border-border/70 px-3 pb-3 pt-2.5">
            {ships.length > 0 ? (
              <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
                {ships.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => useGame.setState({ selectedShipId: s.id })}
                    className={`min-h-[44px] rounded-full px-3.5 text-xs font-medium ${
                      s.id === ship?.id
                        ? "bg-primary text-primary-fg"
                        : "border border-border bg-bg-elevated text-muted"
                    }`}
                  >
                    {s.name}
                    {s.location === "sea" ? ` · ${s.eta}d` : ""}
                  </button>
                ))}
                {ship ? (
                  <button
                    type="button"
                    onClick={() => selectShip(ship.id)}
                    className="ml-auto inline-flex min-h-[44px] items-center gap-1 rounded-full border border-border px-3 text-xs text-accent"
                  >
                    <Anchor className="size-3.5" />
                    Hold
                  </button>
                ) : null}
              </div>
            ) : null}

            <div className="mb-2.5 flex flex-wrap gap-1.5">
              {SPOTS.map((spot) => {
                const isle = islands.find((i) => i.id === spot.id)!;
                const on = destId === isle.id;
                return (
                  <button
                    key={isle.id}
                    type="button"
                    onClick={() => setDestId(isle.id)}
                    className={`min-h-[44px] rounded-[var(--radius-sm)] border px-3 text-xs font-medium ${
                      on
                        ? "border-primary bg-primary/15 text-fg"
                        : "border-border bg-bg-elevated text-muted"
                    }`}
                  >
                    {isle.discovered ? isle.name : `Uncharted (${isle.name})`}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setDestId("europe")}
                className={`min-h-[44px] rounded-[var(--radius-sm)] border px-3 text-xs font-medium ${
                  destId === "europe"
                    ? "border-primary bg-primary/15 text-fg"
                    : "border-border bg-bg-elevated text-muted"
                }`}
              >
                Europe
              </button>
            </div>

            <div className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-3">
              <p className="font-display text-base leading-tight text-fg">{destLabel}</p>
              <p className="mt-1 text-xs leading-relaxed text-muted">{primary.note}</p>
              {ship?.waitReason && ship.mission === "idle" ? (
                <p className="mt-1.5 text-xs text-warn">
                  {ship.name}: {ship.waitReason}
                </p>
              ) : null}
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Button size="sm" disabled={primary.disabled} onClick={primary.onClick}>
                  {primary.label}
                </Button>
                {activeDestIsle?.discovered ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => selectIsland(activeDestIsle.id)}
                  >
                    Open shore
                  </Button>
                ) : null}
              </div>
            </div>
            <details className="mt-2 rounded-[var(--radius-md)] border border-border px-3">
              <summary className="cursor-pointer py-3 text-sm text-accent">
                Chart rumors · {Object.keys(discoveries).length}/4 · {score} prestige
              </summary>
              <p className="pb-2 text-xs text-muted">Reach each port by ship to chart its landmark once.</p>
              {LANDMARKS.map((l) => (
                <div key={l.port} className="border-t border-border py-2 text-xs">
                  <strong className={discoveries[l.port] ? "text-good" : "text-fg"}>{l.name}</strong>
                  <span> · {l.gold}g · {l.prestige} prestige</span>
                  <p className="mt-1 text-muted">{discoveries[l.port] ? `Charted on day ${discoveries[l.port]}` : l.clue}</p>
                </div>
              ))}
            </details>
          </div>
        ) : null}
      </section>
    </div>
  );
}

function notifyWarn(msg: string) {
  useGame.setState((s) => ({
    log: [{ id: uid("ev"), day: s.day, text: msg, tone: "warn" as const }, ...s.log].slice(
      0,
      40,
    ),
  }));
}
