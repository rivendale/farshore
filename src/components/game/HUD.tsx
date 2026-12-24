import { GoodIcon } from "@/components/game/GoodIcon";
import { GOODS, libertyPercent, totalPop, totalStock } from "@/game/data/catalog";
import { islandBlocker, type Blocker } from "@/game/data/chains";
import { idleHands } from "@/game/data/people";
import { voyageIndicator } from "@/game/navigation";
import { happiness } from "@/game/sim/edicts";
import { packetPort } from "@/game/sim/supply";
import { sfx } from "@/game/sfx";
import { useGame } from "@/game/store";
import { useUiLayout } from "@/game/ui-layout";
import type { PlayView, WarState } from "@/game/types";
import {
  AlertTriangle,
  Anchor,
  ChevronRight,
  Compass,
  Crown,
  Map,
  Mountain,
  Package,
  Pause,
  Play,
  Ship,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

const NAV: { id: PlayView; label: string; icon: typeof Map }[] = [
  { id: "island", label: "Island", icon: Mountain },
  { id: "world", label: "Map", icon: Map },
  { id: "hold", label: "Ship", icon: Anchor },
  { id: "crown", label: "King", icon: Crown },
];

function fmtCompact(n: number): string {
  const v = Math.floor(n);
  if (Math.abs(v) < 10000) return String(v);
  return `${(v / 1000).toFixed(v >= 100000 ? 0 : 1)}k`;
}

function warBanner(war: WarState) {
  const who =
    war.kind === "native"
      ? "War party"
      : war.kind === "revolution"
        ? "Royal expedition"
        : war.kind === "campaign"
          ? "Cape raid"
          : war.kind === "rival"
            ? "Rival host"
            : "Punitive raid";
  if (war.landed) return `${who} on the beach · tap`;
  return `${who} · ${war.eta}d`;
}

export function HUD() {
  const gold = useGame((s) => s.gold);
  const day = useGame((s) => s.day);
  const speed = useGame((s) => s.speed);
  const setSpeed = useGame((s) => s.setSpeed);
  const view = useGame((s) => s.view);
  const setView = useGame((s) => s.setView);
  const selectTile = useGame((s) => s.selectTile);
  const selectShip = useGame((s) => s.selectShip);
  const island = useGame((s) => s.islands.find((i) => i.id === s.selectedIslandId)!);
  const state = useGame();
  const route = voyageIndicator(state);
  const pop = totalPop(state);
  const pct = libertyPercent(state);
  const idle = idleHands(state, island.id);
  const mood = happiness(state);
  const packet = state.supply.phase === "away" ? null : state.supply;
  const food = island.storage.food ?? 0;
  const lumber = island.storage.lumber ?? 0;
  const planks = island.storage.planks ?? 0;
  const [stores, setStores] = useState(false);
  const war = state.war && !state.war.resolved ? state.war : null;
  const blocker = islandBlocker(state, island);

  const headerRef = useRef<HTMLElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const setHudHeight = useUiLayout((s) => s.setHudHeight);
  const setNavHeight = useUiLayout((s) => s.setNavHeight);

  useEffect(() => {
    const hEl = headerRef.current;
    const bEl = barRef.current;
    const nEl = navRef.current;
    if (!hEl && !bEl && !nEl) return;
    const update = () => {
      if (hEl) {
        const h = Math.ceil(hEl.getBoundingClientRect().height);
        setHudHeight(h);
        document.documentElement.style.setProperty("--hud-h", `${h}px`);
      }
      if (bEl) {
        const b = Math.ceil(bEl.getBoundingClientRect().bottom);
        document.documentElement.style.setProperty("--hud-bar-h", `${b}px`);
      }
      if (nEl) {
        const nh = Math.ceil(nEl.getBoundingClientRect().height);
        setNavHeight(nh);
        document.documentElement.style.setProperty("--nav-h", `${nh}px`);
      }
    };
    update();
    const ro = new ResizeObserver(update);
    if (hEl) ro.observe(hEl);
    if (bEl) ro.observe(bEl);
    if (nEl) ro.observe(nEl);
    return () => ro.disconnect();
  }, [setHudHeight, setNavHeight]);

  const sideClear =
    view === "island" && state.sheet !== "none" && state.sheet !== "orders"
      ? "side-panel:ml-0 side-panel:mr-[calc(var(--side-panel-w)+var(--side-panel-right)+0.5rem)] side-panel:max-w-none"
      : "";

  const handleBlocker = (b: Blocker) => {
    if (b.action.type === "tile") {
      if (useGame.getState().selectedIslandId !== b.action.islandId) {
        useGame.setState({ selectedIslandId: b.action.islandId });
      }
      setView("island");
      selectTile(b.action.x, b.action.y);
      return;
    }
    if (b.action.type === "ship") {
      selectShip(b.action.shipId);
      return;
    }
    if (b.action.type === "orders") {
      if (useGame.getState().selectedIslandId !== b.action.islandId) {
        useGame.setState({ selectedIslandId: b.action.islandId });
      }
      setView("island");
      useGame.setState({ sheet: "orders" });
    }
  };

  /** To the dock she lies at, or to the ledger while there is none. */
  const showPacket = () => {
    const port = packetPort(state);
    const dock = port.buildings.find((b) => b.type === "dock");
    if (!dock) return setView("crown");
    useGame.setState({ selectedIslandId: port.id });
    setView("island");
    selectTile(dock.x, dock.y);
  };

  return (
    <>
      <header ref={headerRef} className="safe-t pointer-events-none absolute inset-x-0 top-0 z-30 px-2.5 pt-2">
        <div
          ref={barRef}
          className="pointer-events-auto mx-auto flex max-w-lg flex-col gap-1.5 rounded-[var(--radius-lg)] side-panel:max-w-4xl side-panel:flex-row-reverse side-panel:items-center side-panel:justify-between lg:gap-4 border border-border bg-bg/90 px-2.5 py-2 backdrop-blur-sm"
        >
          <div className="flex min-w-0 items-center justify-between gap-2 lg:gap-4">
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3 overflow-hidden">
              <Chip icon="gold" value={gold} />
              <Chip icon="food" value={food} />
              <Chip icon="lumber" value={lumber} />
              <Chip icon="planks" value={planks} />
            </div>
            <button
              type="button"
              onClick={() => setStores((v) => !v)}
              aria-expanded={stores}
              aria-label={stores ? "Hide island stores" : "Show island stores"}
              className={`flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[var(--radius-sm)] border px-2.5 text-xs font-medium tabular ${
                stores
                  ? "border-primary bg-primary text-primary-fg"
                  : "border-border bg-surface/85 text-fg"
              }`}
            >
              <Package className="size-4" />
              <span className="hidden xs:inline sm:inline">Stores</span>
            </button>
          </div>

          <div className="flex min-w-0 flex-wrap items-center justify-between gap-1.5 side-panel:flex-1 side-panel:flex-nowrap">
            <div className="min-w-0 flex-[1_1_11rem] rounded-[var(--radius-sm)] border border-border/70 bg-surface/75 px-2.5 py-1.5 text-fg">
              <div className="truncate text-xs font-medium leading-tight tabular">
                Day {day} · {island.name}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] leading-tight text-fg/85 tabular">
                <span className="shrink-0 font-medium text-fg">
                  {totalStock(island.storage)}/{island.storageCap}
                </span>
                <span className="shrink-0">{pop} pop</span>
                <span className="shrink-0">{pct}% free</span>
                {mood !== 50 ? (
                  <span className={`shrink-0 ${mood < 40 ? "text-warn" : ""}`}>morale {mood}</span>
                ) : null}
                {idle ? <span className="shrink-0 text-warn">{idle} idle</span> : null}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <SpeedBtn active={speed === 0} onClick={() => setSpeed(0)} label="Pause">
                <Pause className="size-4" />
              </SpeedBtn>
              <SpeedBtn active={speed === 1} onClick={() => setSpeed(1)} label="Play">
                <Play className="size-4" />
              </SpeedBtn>
              <SpeedBtn active={speed === 2} onClick={() => setSpeed(2)} label="Faster">
                2x
              </SpeedBtn>
              <SoundBtn />
            </div>
          </div>
        </div>

        {stores ? (
          <div className={`pointer-events-auto mx-auto mt-1.5 grid max-h-[38dvh] max-w-lg grid-cols-3 gap-2 overflow-y-auto overscroll-contain rounded-[var(--radius-lg)] border border-border bg-bg/95 p-3 backdrop-blur-sm ${sideClear}`}>
            {GOODS.map((g) => (
              <span key={g.id} className="inline-flex min-w-0 items-center gap-1.5 text-sm tabular">
                <GoodIcon id={g.id} className="size-5 shrink-0" />
                <span className="truncate">{fmtCompact(island.storage[g.id] ?? 0)}</span>
              </span>
            ))}
          </div>
        ) : null}

        {blocker ? (
          <div className={`mx-auto mt-1.5 flex max-w-lg justify-center ${sideClear}`}>
            <button
              type="button"
              onClick={() => handleBlocker(blocker)}
              className="pointer-events-auto flex min-h-[44px] w-full items-center gap-2 rounded-[var(--radius-md)] border border-warn/65 bg-bg/92 px-3 py-1.5 text-left text-xs text-fg shadow-[var(--shadow-panel)] backdrop-blur-sm"
            >
              <AlertTriangle className="size-4 shrink-0 text-warn" />
              <span className="min-w-0 flex-1 truncate font-medium">{blocker.label}</span>
              <ChevronRight className="size-4 shrink-0 text-accent" />
            </button>
          </div>
        ) : null}

        {state.log[0] &&
        (!blocker || state.log[0].tone === "warn" || state.log[0].tone === "bad") ? (
          <div
            className={`mx-auto mt-1.5 max-w-lg rounded-[var(--radius-sm)] border px-3 py-1 text-center text-[11px] leading-snug backdrop-blur-sm ${sideClear} ${
              state.log[0].tone === "bad"
                ? "border-bad/60 bg-bg/92 text-fg"
                : state.log[0].tone === "warn"
                  ? "border-warn/60 bg-bg/92 text-fg"
                  : "border-border/70 bg-bg/88 text-fg/90"
            }`}
          >
            <p className="truncate">{state.log[0].text}</p>
          </div>
        ) : null}

        {packet && !war && (view === "island" || view === "hold") ? (
          <div className={`mx-auto mt-1.5 flex max-w-lg justify-center ${sideClear}`}>
            <button
              type="button"
              className={`pointer-events-auto flex min-h-[44px] items-center gap-2 rounded-full border bg-bg/92 px-4 text-xs font-medium text-fg shadow-[var(--shadow-panel)] backdrop-blur-sm ${packet.phase === "docked" ? "border-good/80" : "border-border-strong"}`}
              onClick={showPacket}
            >
              <Ship className="size-4 text-warn" />
              {packet.phase === "docked"
                ? `Supply ship in port · ${packet.days}d${packet.request ? " · order waiting" : ""}`
                : `Supply ship due in ${packet.days}d`}
            </button>
          </div>
        ) : null}

        {war ? (
          <div className={`mx-auto mt-1.5 flex max-w-lg justify-center ${sideClear}`}>
            <button
              type="button"
              className="pointer-events-auto flex min-h-[44px] items-center justify-center rounded-full border border-bad/70 bg-bg/92 px-4 text-xs font-medium text-fg shadow-[var(--shadow-panel)] backdrop-blur-sm"
              onClick={() => {
                if (war.landed) state.openLanding();
                else setView("crown");
              }}
            >
              {warBanner(war)}
            </button>
          </div>
        ) : null}
      </header>

      <nav
        ref={navRef}
        className="safe-b absolute inset-x-0 bottom-0 z-30 border-t border-border bg-bg/92 px-2 pt-1 backdrop-blur-sm"
      >
        <div className="mx-auto flex max-w-lg">
          {NAV.map((n, i) => {
            const destination = n.id === "hold" ? route : null;
            const Icon = destination ? Compass : n.icon;
            const on = view === n.id;
            return (
              <button
                key={n.id}
                aria-label={destination ? `Ship bound for ${destination.port} in ${destination.days} days` : undefined}
                type="button"
                onClick={() => setView(n.id)}
                aria-keyshortcuts={String(i + 1)}
                className={`flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] ${on ? "text-primary" : "text-muted"}`}
              >
                {destination ? (
                  <>
                    <span className="flex items-center gap-1 text-[#f6d39a] tabular">
                      <Icon className="size-5" strokeWidth={1.7} /> {destination.days}d
                    </span>
                    <span className="max-w-full truncate text-fg">{destination.port}</span>
                  </>
                ) : (
                  <>
                    <Icon className="size-5" strokeWidth={1.7} />
                    {n.label}
                  </>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}

function Chip({ icon, value }: { icon: "gold" | "food" | "lumber" | "planks"; value: number }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-sm tabular">
      <GoodIcon id={icon} className="size-5 shrink-0" />
      <span className="truncate">{fmtCompact(value)}</span>
    </span>
  );
}

function SoundBtn() {
  const [muted, setMuted] = useState(() => sfx.isMuted());
  return (
    <SpeedBtn
      active={false}
      onClick={() => {
        sfx.setMuted(!muted);
        setMuted(!muted);
      }}
      label={muted ? "Sound off. Turn sound on" : "Sound on. Mute"}
    >
      {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
    </SpeedBtn>
  );
}

function SpeedBtn({
  active,
  onClick,
  label,
  children,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={`flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-sm)] text-xs font-medium ${
        active ? "bg-primary text-primary-fg" : "bg-surface/60 text-fg/85 border border-border/60"
      }`}
    >
      {children}
    </button>
  );
}
