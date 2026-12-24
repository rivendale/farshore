import { LANDMARKS, prestige } from "@/game/sim/expeditions";
import { Button } from "@/components/ui/button";
import { ART, islandPop, totalStock } from "@/game/data/catalog";
import { islandBlocker } from "@/game/data/chains";
import { partyOfShip, partyOn, unwalked } from "@/game/sim/parties";
import { INBOUND_DAYS, packetPort } from "@/game/sim/supply";
import { PORTS, chartFrame, chartSpot, type ChartFrame, type DestId } from "@/game/chart";
import { voyageOrigin, voyageProgress } from "@/game/sim/routes";
import { tellWhy, useGame } from "@/game/store";
import { useUiLayout } from "@/game/ui-layout";
import type { GameState, Island, IslandId, Ship } from "@/game/types";
import { asset } from "@/lib/asset";
import { Anchor, ChevronDown, ChevronUp, Compass } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

const ISLES: IslandId[] = ["haven", "kaneska", "iron", "cinder"];

const ISLE_KINDS = ["inland", "coast"] as const;

type Point = { x: number; y: number };

/** Deterministic gentle curve control point for a lane between two chart points. */
function laneControl(a: Point, b: Point, south = false) {
  const mx = (a.x + b.x) / 2;
  const my = (a.y + b.y) / 2;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const bend = south ? Math.min(100, len * 0.34) : Math.min(42, len * 0.16);
  // Consistent perpendicular arc curving slightly north/upward on the chart.
  const nx = -dy / len;
  const ny = dx / len;
  const sign = ny <= 0 !== south ? 1 : -1;
  return { x: mx + nx * bend * sign, y: my + ny * bend * sign };
}

function quadPoint(
  a: Point,
  c: Point,
  b: Point,
  t: number,
) {
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
  };
}

function quadTangentDeg(
  a: Point,
  c: Point,
  b: Point,
  t: number,
) {
  const dx = 2 * (1 - t) * (c.x - a.x) + 2 * t * (b.x - c.x);
  const dy = 2 * (1 - t) * (c.y - a.y) + 2 * t * (b.y - c.y);
  return (Math.atan2(dy, dx) * 180) / Math.PI;
}

/** A vessel under way: its lane, how far along it is, and which way its bow points. */
type Passage = { from: DestId; to: DestId; t: number; south?: boolean };

function onPassage(frame: ChartFrame, { from, to, t, south }: Passage) {
  const a = chartSpot(frame, from);
  const b = chartSpot(frame, to);
  const c = laneControl(a, b, south);
  const at = quadPoint(a, c, b, t);
  // The first part of the curve, split at t: the water already behind her.
  const mid = { x: a.x + (c.x - a.x) * t, y: a.y + (c.y - a.y) * t };
  const wake = `M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${mid.x.toFixed(1)} ${mid.y.toFixed(1)} ${at.x.toFixed(1)} ${at.y.toFixed(1)}`;
  return { at, wake, a, b, c, east: b.x > a.x };
}

function shipPassage(ship: Ship): Passage | null {
  if (ship.location !== "sea" || !ship.dest) return null;
  return { from: voyageOrigin(ship), to: ship.dest, t: voyageProgress(ship) };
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
  const supply = useGame((s) => s.supply);
  const portId = useGame((s) => packetPort(s).id);
  const state = useGame();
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
  const frame = chartFrame(w, h);
  const spot = (id: DestId) => chartSpot(frame, id);
  const lanes = PORTS.filter((to) => to !== "haven").map((to) => ({
    from: "haven" as DestId,
    to,
    active: destId === to || ship?.dest === to,
  }));
  const rivalPassage: Passage | null =
    rival?.claimed && rival.shipAt === "sea-out"
      ? { from: rival.islandId, to: "europe", t: 1 - rival.shipEta / 8 }
      : rival?.claimed && rival.shipAt === "sea-home"
        ? { from: "europe", to: rival.islandId, t: 1 - rival.shipEta / 8 }
        : null;
  // One day short of each end, so she never sits on top of the port she left or makes, and on
  // the southern side of the lane, so she never hides a ship of yours on the northern one.
  const packetPassage: Passage | null =
    supply.phase === "inbound"
      ? { from: "europe", to: portId, t: (INBOUND_DAYS - supply.days + 1) / (INBOUND_DAYS + 2), south: true }
      : null;

  // Left and right walk the ports; the action itself stays on its button.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!step) return;
      e.preventDefault();
      setDestId((id) => PORTS[(PORTS.indexOf(id) + step + PORTS.length) % PORTS.length]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Group docked ships by harbor so multiple ships share one selectable fleet marker.
  const harborGroups = new Map<DestId, Ship[]>();
  for (const s of ships) {
    if (s.location === "sea") continue;
    const key = s.location;
    const list = harborGroups.get(key) ?? [];
    list.push(s);
    harborGroups.set(key, list);
  }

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
    const ashore = ship ? partyOfShip(state, ship.id) : null;
    if (ashore && ship && ship.location !== destId) {
      return {
        label: "Crew ashore",
        disabled: true,
        onClick: () => {},
        note: `${ship.name} waits ${ashore.days} more ${ashore.days === 1 ? "day" : "days"} for her shore party.`,
      };
    }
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
          tellWhy(msg);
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
          tellWhy(msg);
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
            tellWhy(msg);
          },
          note: militia < 1 ? "Train militia in a barracks before raiding." : `${rival.name} holds this cape.`,
        };
      }
      return {
        label: shipAtSea ? `${ship?.name ?? "Ship"} at sea` : `Sail ${ship?.name ?? "ship"} to ${isle.name}`,
        disabled: shipAtSea,
        onClick: () => {
          const msg = transferTo(isle.id);
          tellWhy(msg);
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
          tellWhy(msg);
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
      className="absolute inset-0 flex flex-col overflow-hidden bg-bg side-panel:flex-row"
      style={{ paddingTop: hudHeight }}
    >
      <div
        ref={chartRef}
        data-chart-w={w}
        data-chart-h={h}
        className="relative min-h-0 flex-1 overflow-hidden"
      >
        {/* The table the chart lies on, then the chart itself, fitted so every port is in view. */}
        <div
          className="pointer-events-none absolute inset-0 scale-110 bg-cover bg-center opacity-60 blur-xl"
          style={{ backgroundImage: `url(${asset("/game/scenes/chart.jpg")})` }}
        />
        <img
          src={asset("/game/scenes/chart.jpg")}
          alt="Nautical chart of the archipelago"
          className="pointer-events-none absolute max-w-none origin-top-left shadow-[0_10px_40px_#000a]"
          style={{
            left: frame.left + (frame.turned ? frame.height : 0),
            top: frame.top,
            width: frame.width,
            height: frame.height,
            transform: frame.turned ? "rotate(90deg)" : undefined,
          }}
        />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-bg/25 via-transparent to-bg/45" />

        {ISLES.filter((id) => !islands.find((i) => i.id === id)!.discovered).map((id) => {
          const p = spot(id);
          return (
            <div
              key={`mist-${id}`}
              className="chart-mist pointer-events-none absolute"
              style={{ left: p.x - p.rx * 1.5, top: p.y - p.ry * 1.5, width: p.rx * 3, height: p.ry * 3 }}
            />
          );
        })}

        <svg
          className="pointer-events-none absolute inset-0 h-full w-full"
          viewBox={`0 0 ${w} ${h}`}
          aria-hidden="true"
        >
          {lanes.map((lane) => {
            const a = spot(lane.from);
            const b = spot(lane.to);
            const c = laneControl(a, b);
            const mid = quadPoint(a, c, b, 0.55);
            return (
              <g key={lane.to}>
                <path
                  d={`M ${a.x.toFixed(1)} ${a.y.toFixed(1)} Q ${c.x.toFixed(1)} ${c.y.toFixed(1)} ${b.x.toFixed(1)} ${b.y.toFixed(1)}`}
                  fill="none"
                  stroke={lane.active ? "#7a2f22" : "rgba(58, 42, 24, 0.42)"}
                  strokeWidth={lane.active ? 2.5 : 1.5}
                  strokeDasharray={lane.active ? "8 5" : "3 7"}
                  strokeLinecap="round"
                />
                {lane.active ? (
                  <path
                    d="M -5 -5 L 5 0 L -5 5"
                    fill="none"
                    stroke="#7a2f22"
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    transform={`translate(${mid.x.toFixed(1)}, ${mid.y.toFixed(1)}) rotate(${quadTangentDeg(a, c, b, 0.55).toFixed(1)})`}
                  />
                ) : null}
              </g>
            );
          })}
          {[
            ...ships.map((s) => ({ key: s.id, passage: shipPassage(s), color: "#f7edd6" })),
            { key: "packet", passage: packetPassage, color: "#f2c66d" },
            { key: "rival", passage: rivalPassage, color: "#d0604d" },
          ].map(({ key, passage, color }) =>
            passage ? (
              <g key={key} fill="none" strokeLinecap="round">
                <path d={onPassage(frame, passage).wake} stroke="#2a2016" strokeWidth={6} opacity={0.55} />
                <path d={onPassage(frame, passage).wake} stroke={color} strokeWidth={3} />
              </g>
            ) : null,
          )}
        </svg>

        {PORTS.map((id) => {
          const isle = islands.find((i) => i.id === id) ?? null;
          const p = spot(id);
          const on = destId === id;
          const known = !isle || isle.discovered;
          const name = isle ? isle.name : "Europe";
          const status = isle ? isleStatus(state, isle) : null;
          const rx = Math.max(30, p.rx);
          const ry = Math.max(30, p.ry);
          return (
            <button
              key={id}
              type="button"
              onClick={() => pickDestination(id)}
              aria-label={known ? name : `Uncharted ${name}`}
              aria-pressed={on}
              className="group absolute flex flex-col items-center"
              style={{ left: p.x - rx, top: p.y - ry, width: rx * 2 }}
            >
              <span
                className={`flex w-full items-center justify-center rounded-[50%] border-2 ${
                  on
                    ? "border-[#7a2f22] bg-[#7a2f22]/10"
                    : "border-transparent group-hover:border-[#7a2f22]/50 group-focus-visible:border-[#7a2f22]"
                }`}
                style={{ height: ry * 2 }}
              >
                {!isle ? (
                  <img src={ART.dock} alt="" draggable={false} className="size-14 object-contain drop-shadow-md" />
                ) : !known ? (
                  <span className="font-display text-3xl text-[#5a4630]">?</span>
                ) : null}
              </span>
              <span className="-mt-3 flex flex-col items-center rounded-[var(--radius-xs)] border border-border bg-bg/90 px-2 py-1 leading-tight whitespace-nowrap shadow-xs">
                <span className="font-display text-sm text-fg short-landscape:text-[11px]">{known ? name : "Uncharted"}</span>
                {status ? <span className={`text-[11px] tabular short-landscape:hidden ${status.tone}`}>{status.text}</span> : null}
                {status?.fill != null ? (
                  <span className="mt-1 h-1 w-full overflow-hidden rounded-full bg-surface-2 short-landscape:hidden">
                    <span
                      className={`block h-full ${status.fill >= 0.95 ? "bg-bad" : "bg-warn"}`}
                      style={{ width: `${Math.min(100, status.fill * 100)}%` }}
                    />
                  </span>
                ) : null}
              </span>
            </button>
          );
        })}

        {[...harborGroups.entries()].map(([loc, group]) => {
          const p = spot(loc);
          const left = Math.min(w - 24, p.x + Math.max(38, p.rx * 0.8));
          const top = Math.max(24, p.y - Math.max(30, p.ry * 0.6));
          const activeHere = group.some((s) => s.id === ship?.id);
          return (
            <button
              key={`harbor-${loc}`}
              type="button"
              onClick={() => selectHarborFleet(group)}
              style={{ top, left }}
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

        {ships.map((s) => {
          const passage = shipPassage(s);
          if (!passage) return null;
          const { at, east } = onPassage(frame, passage);
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => selectShip(s.id)}
              style={{ left: at.x, top: at.y }}
              className="absolute z-10 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
              aria-label={`${s.name} at sea, ${s.eta} days out`}
            >
              <Vessel art={ART.sloop} east={east} />
              <DayTag days={s.eta} label={s.name} active={s.id === ship?.id} />
            </button>
          );
        })}
        {[
          { key: "packet", passage: packetPassage, art: ART.ship, days: supply.days, label: "Supply ship" },
          { key: "rival", passage: rivalPassage, art: ART.ship, days: rival?.shipEta ?? 0, label: rival?.shipName ?? "" },
        ].map(({ key, passage, art, days, label }) => {
          if (!passage) return null;
          const { at, east } = onPassage(frame, passage);
          return (
            <span
              key={key}
              className="pointer-events-none absolute z-10 flex size-14 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
              style={{ left: at.x, top: at.y }}
            >
              <Vessel art={art} east={east} />
              <DayTag days={days} label={label} foe={key === "rival"} />
            </span>
          );
        })}
        {supply.phase === "docked" ? (
          <img
            src={ART.ship}
            alt="Supply ship in port"
            draggable={false}
            className="sloop-bob pointer-events-none absolute z-10 size-12 object-contain drop-shadow-md"
            style={{ left: spot(portId).x - Math.max(38, spot(portId).rx * 0.8) - 24, top: spot(portId).y - 44 }}
          />
        ) : null}
      </div>

      <section
        className={`relative z-20 shrink-0 border-t border-border bg-surface/95 backdrop-blur-sm side-panel:flex side-panel:max-h-none side-panel:min-h-0 side-panel:w-[var(--side-panel-w)] side-panel:flex-col side-panel:border-t-0 side-panel:border-l ${
          sheetOpen
            ? "flex max-h-[min(44dvh,calc(100%-5rem))] min-h-0 flex-col"
            : ""
        }`}
      >
        <div className="mx-auto flex min-h-[3.75rem] w-full max-w-lg shrink-0 items-center gap-2 px-3 py-2">
          <button
            type="button"
            onClick={() => setSheetOpen((v) => !v)}
            className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-[var(--radius-sm)] px-1 text-left side-panel:pointer-events-none"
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
              <ChevronDown className="size-4 shrink-0 text-muted side-panel:hidden" />
            ) : (
              <ChevronUp className="size-4 shrink-0 text-muted side-panel:hidden" />
            )}
          </button>
          <Button size="sm" className="side-panel:hidden" disabled={primary.disabled} onClick={primary.onClick}>
            {primary.label}
          </Button>
        </div>

        {/* A wide screen, or a sideways phone, keeps this open as a rail beside the chart. */}
        <div className={sheetOpen ? "contents" : "hidden side-panel:contents"}>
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
              {PORTS.map((id) => {
                const isle = islands.find((i) => i.id === id);
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={destId === id}
                    onClick={() => setDestId(id)}
                    className="min-h-[44px] rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 text-xs font-medium text-muted aria-pressed:border-primary aria-pressed:bg-primary/15 aria-pressed:text-fg"
                  >
                    {!isle ? "Europe" : isle.discovered ? isle.name : `Uncharted (${isle.name})`}
                  </button>
                );
              })}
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
                {activeDestIsle?.discovered && ISLE_KINDS.some((k) => unwalked(activeDestIsle, k)) ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      selectIsland(activeDestIsle.id);
                      useGame.setState({ sheet: "expedition" });
                    }}
                  >
                    Plan an expedition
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
        </div>
      </section>
    </div>
  );
}

/** One line under an island's name: what a captain would ask about it first. */
function isleStatus(state: GameState, isle: Island): { text: string; tone: string; fill?: number } | null {
  if (!isle.discovered) return null;
  if (isle.sites.some((s) => s.found && !s.fate)) return { text: "Hearth found", tone: "text-warn" };
  const party = partyOn(state, isle.id);
  if (party) return { text: `Party back in ${party.days}d`, tone: "text-fg" };
  if (isle.owned) {
    const blocker = islandBlocker(state, isle);
    const trouble =
      blocker?.kind === "missing-input" ? "Work stalled"
      : blocker?.kind === "storage-full" ? "Stores full"
      : blocker?.kind === "unstaffed" ? "Needs hands"
      : null;
    return {
      text: trouble ?? `${islandPop(isle)} pop`,
      tone: trouble ? "text-warn" : "text-muted",
      fill: totalStock(isle.storage) / isle.storageCap,
    };
  }
  if (state.rival?.claimed && state.rival.islandId === isle.id) {
    return { text: state.rival.name, tone: "text-bad" };
  }
  if (isle.native) {
    const trust = Math.round(isle.native.relation);
    return { text: `Trust ${trust}`, tone: trust < 25 ? "text-bad" : trust >= 55 ? "text-good" : "text-muted" };
  }
  return { text: "Unclaimed", tone: "text-muted" };
}

/** The art sails left, so an eastbound vessel is mirrored. */
function Vessel({ art, east }: { art: string; east: boolean }) {
  return (
    <span className={`block size-12 ${east ? "-scale-x-100" : ""}`}>
      <img src={art} alt="" draggable={false} className="sloop-bob size-full object-contain drop-shadow-md" />
    </span>
  );
}

function DayTag({ days, label, active, foe }: { days: number; label: string; active?: boolean; foe?: boolean }) {
  return (
    <span
      className={`absolute top-full -mt-1.5 rounded-full border bg-bg/90 px-2 py-0.5 text-[11px] whitespace-nowrap tabular ${
        active ? "border-warn text-fg" : foe ? "border-bad text-fg" : "border-border text-fg/85"
      }`}
    >
      <span className="short-landscape:hidden">{label} · </span>
      {days}d
    </span>
  );
}
