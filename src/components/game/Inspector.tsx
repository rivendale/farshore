import { Button } from "@/components/ui/button";
import { ExpeditionSheet } from "@/components/game/ExpeditionSheet";
import { PacketCard } from "@/components/game/PacketCard";
import { GoodIcon } from "@/components/game/GoodIcon";
import { ART, BUILDING_BY_ID, BUILDINGS, TRIBES, goodName, isUnlocked, stockHas, tileAllows } from "@/game/data/catalog";
import { buildingDiagnostic, chainOfBuilding, CHAIN_BY_ID } from "@/game/data/chains";
import {
  JOB_PROFESSION,
  joblessOn,
  professionName,
  residentsOn,
  workerMult,
  specialistTradeMult,
  workersOn,
  yieldMult,
} from "@/game/data/people";
import { moraleOutput, outputBonus } from "@/game/sim/edicts";
import { ACCORDS, ACCORD_IDS, accordBar } from "@/game/sim/accords";
import { packetPort } from "@/game/sim/supply";
import { adjacentChop } from "@/game/sim/world";
import { enemyPower, hasStockade, houseFaction, isLandingTile, playerPower, warLabel } from "@/game/sim/war";
import { tellWhy, useGame } from "@/game/store";
import { useUiLayout } from "@/game/ui-layout";
import type { BuildingId, GoodId, Stock } from "@/game/types";
import { Hammer, Trash2, X } from "lucide-react";

export function Inspector() {
  const sheet = useGame((s) => s.sheet);
  const close = useGame((s) => s.closeSheet);
  const navHeight = useUiLayout((s) => s.navHeight);
  if (sheet === "none" || sheet === "orders") return null;
  // On a phone held sideways a bottom sheet covered nearly the whole map, so there it
  // becomes a side panel on the right, from below the header to above the bottom bar,
  // clear of a notch on the right. A wide screen gets the same panel, so the map stays in view.
  return (
    <div
      className="pointer-events-none absolute inset-x-0 z-20 px-3 side-panel:inset-x-auto side-panel:top-[calc(var(--hud-bar-h,104px)+0.5rem)] side-panel:right-[var(--side-panel-right)] side-panel:w-[var(--side-panel-w)] side-panel:px-0"
      style={{ bottom: navHeight + 8 }}
    >
      <div className="pointer-events-auto mx-auto max-w-lg overflow-hidden rounded-[var(--radius-xl)] border border-border bg-surface shadow-[var(--shadow-panel)] side-panel:flex side-panel:max-h-full side-panel:flex-col short-landscape:h-full">
        <div className="flex items-center justify-between px-4 pt-3">
          <p className="font-display text-lg leading-none">
            {sheet === "build" ? "Build" : sheet === "native" ? "A people already here" : sheet === "expedition" ? "Expeditions" : "Plot"}
          </p>
          <button
            type="button"
            onClick={close}
            className="flex size-11 items-center justify-center rounded-[var(--radius-sm)] text-muted"
            aria-label="Close"
          >
            <X className="size-5" />
          </button>
        </div>
        <div className="max-h-[42vh] overflow-y-auto px-3 pb-3 pt-2 side-panel:max-h-none side-panel:min-h-0 side-panel:flex-1">
          {sheet === "build" ? <BuildList /> : null}
          {sheet === "tile" ? <TileDetail /> : null}
          {sheet === "native" ? <NativeDetail /> : null}
          {sheet === "expedition" ? <ExpeditionSheet /> : null}
        </div>
      </div>
    </div>
  );
}

function CostRow({ cost }: { cost: Stock }) {
  const entries = Object.entries(cost).filter(([, v]) => v) as [GoodId, number][];
  if (!entries.length) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-2 text-xs text-muted">
      {entries.map(([k, v]) => (
        <span key={k} className="inline-flex items-center gap-1">
          <GoodIcon id={k} className="size-4" />
          {v} {goodName(k)}
        </span>
      ))}
    </span>
  );
}

function BuildList() {
  const state = useGame();
  const island = state.islands.find((i) => i.id === state.selectedIslandId)!;
  const tile = state.selectedTile;
  const place = useGame((s) => s.place);
  if (!tile) return <p className="px-1 text-sm text-muted">Tap a plot.</p>;
  const here = island.tiles.find((t) => t.x === tile.x && t.y === tile.y);
  if (!here || here.terrain === "water") {
    return <p className="px-1 text-sm text-muted">Open water. Build a dock on the beach.</p>;
  }
  const list = BUILDINGS.filter((d) => !d.upgradeFrom).filter((d) => {
    if (!isUnlocked(d, state)) return false;
    return tileAllows(d, island, tile.x, tile.y);
  });
  if (!list.length) {
    return (
      <p className="px-1 text-sm text-muted">
        Nothing fits this ground yet. Farms want grass, camps want forest, mines want hills, docks
        want the coast.
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {list.map((d) => {
        const can = stockHas(island.storage, d.cost);
        return (
          <button
            key={d.id}
            type="button"
            disabled={!can || !island.owned}
            onClick={() => place(d.id)}
            className="flex items-center gap-3 rounded-[var(--radius-md)] border border-border bg-bg-elevated p-2 text-left disabled:opacity-40"
          >
            <img src={ART[d.id]} alt="" className="size-12 object-contain" />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{d.name}</span>
              <span className="block text-xs leading-snug text-muted">{d.blurb}</span>
              <CostRow cost={d.cost} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

function TileDetail() {
  const state = useGame();
  const island = state.islands.find((i) => i.id === state.selectedIslandId)!;
  const tile = state.selectedTile;
  const upgrade = useGame((s) => s.upgrade);
  const demolish = useGame((s) => s.demolish);
  const assignJob = useGame((s) => s.assignJob);
  const unassignJob = useGame((s) => s.unassignJob);
  if (!tile) return null;
  if (isLandingTile(state, island.id, tile.x, tile.y)) return <LandingDetail />;
  const b = island.buildings.find((bb) => bb.x === tile.x && bb.y === tile.y);
  if (!b) return <p className="text-sm text-muted">Empty plot.</p>;
  const def = BUILDING_BY_ID[b.type];
  if (!island.owned) {
    const rivalHere = state.rival?.claimed && state.rival.islandId === island.id;
    const shipHere = state.ships.some(
      (s) => s.location === island.id && s.mission === "idle",
    );
    return (
      <div>
        <div className="flex items-center gap-3">
          <img src={ART[b.type]} alt="" className="size-16 object-contain" />
          <div>
            <p className="font-display text-xl leading-tight">{def.name}</p>
            <p className="text-sm text-muted">Foreign work. Not yours.</p>
          </div>
        </div>
        <p className="mt-2 text-sm leading-relaxed text-muted">{def.blurb}</p>
        {rivalHere ? (
          <div className="mt-3 flex flex-col gap-2">
            <p className="text-sm text-muted">
              {shipHere
                ? "Your ship is here. Send companies ashore."
                : `Sail a ship to ${state.rival?.name} first.`}
            </p>
            <Button
              size="sm"
              onClick={() => {
                const msg = state.raidRival();
                if (msg) {
                  useGame.setState((s) => ({
                    log: [
                      { id: `n-${s.day}`, day: s.day, text: msg, tone: "warn" as const },
                      ...s.log,
                    ].slice(0, 40),
                  }));
                }
              }}
              disabled={!shipHere || state.militia < 1 || Boolean(state.war)}
            >
              Raid this cape
            </Button>
          </div>
        ) : null}
      </div>
    );
  }
  const nexts = (
    {
      hut: ["cottage"],
      cottage: ["townhouse"],
      townhouse: ["manor", "patriot"],
    } as Partial<Record<BuildingId, BuildingId[]>>
  )[b.type];
  const crew = workersOn(state, b.id);
  const residents = residentsOn(state, b.id);
  const want = JOB_PROFESSION[b.type];
  const product = Object.keys(def.produces)[0] as GoodId | undefined;
  const policy = outputBonus(state, b.type);
  const morale = moraleOutput(state);
  const pool = joblessOn(state, island.id);
  const housed = state.colonists.filter((c) => c.islandId === island.id && c.homeId).length;
  const diag = buildingDiagnostic(state, island, b);
  const statusTone =
    diag.status === "storage-full"
      ? "border-bad/55 bg-bad/15 text-fg"
      : diag.status === "missing-input" || diag.status === "unstaffed"
        ? "border-warn/55 bg-warn/15 text-fg"
        : diag.status === "unordered"
          ? "border-border bg-bg-elevated text-muted"
          : "";

  return (
    <div>
      <div className="flex items-center gap-3">
        <img src={ART[b.type]} alt="" className="size-16 object-contain" />
        <div className="min-w-0 flex-1">
          <p className="font-display text-xl leading-tight">{def.name}</p>
          <p className="text-sm text-muted">
            {def.workers > 0
              ? diag.headline
              : def.category === "house"
                ? `${residents.length}/${def.popCap} people${
                    houseFaction(b.type) === "tory"
                      ? " · Loyalist"
                      : houseFaction(b.type) === "patriot"
                        ? " · Patriot"
                        : ""
                  }`
                : "Standing"}
          </p>
        </div>
      </div>
      {diag.detail ? (
        <div className={`mt-2 rounded-[var(--radius-sm)] border px-3 py-2 text-xs ${statusTone}`}>
          <p>{diag.detail}</p>
          {diag.status === "unordered" ? (
            <Button
              size="sm"
              variant="ghost"
              className="mt-2"
              onClick={() => useGame.setState({ sheet: "orders" })}
            >
              Open fortunes
            </Button>
          ) : null}
        </div>
      ) : null}
      <p className="mt-2 text-sm leading-relaxed text-muted">{def.blurb}</p>
      {want && product ? (
        <div className="mt-2 rounded-[var(--radius-sm)] bg-bg-elevated p-2 text-xs leading-relaxed">
          <p className="text-accent">
            Crew ×{workerMult(state, b.id, b.type).toFixed(2)}
            {policy !== 1 && ` · Policy ×${policy}`}
            {morale !== 1 && ` · Morale ×${morale}`} · {goodName(product)} exports ×{specialistTradeMult(state, product).toFixed(2)}
          </p>
          <p className="text-muted">
            A {professionName(want)} works at ×1.5 and earns +15% on all {goodName(product)} sales
            in Europe while assigned. One premium per good across the colony.
          </p>
        </div>
      ) : want ? (
        <p className="mt-1 text-xs text-faint">Preferred worker · {professionName(want)}</p>
      ) : null}
      {chainOfBuilding(b.type) && island.owned ? (
        <p className="mt-1 text-xs text-faint">
          {(island.orders ?? []).includes(chainOfBuilding(b.type)!)
            ? `On your ${CHAIN_BY_ID[chainOfBuilding(b.type)!].name.toLowerCase()} fortune — the island staffs this.`
            : "Not a named fortune yet. Name it and hands will come."}
        </p>
      ) : null}
      {Object.entries(def.produces).some(([, v]) => v) ? (
        <p className="mt-2 text-sm">
          Base output{" "}
          {Object.entries(def.produces)
            .filter(([, v]) => v)
            .map(([k, v]) => `${v} ${goodName(k as GoodId)}`)
            .join(", ")}
          /day
        </p>
      ) : null}
      {Object.keys(def.consumes).length ? (
        <p className="mt-1 text-sm text-muted">
          Needs{" "}
          {Object.entries(def.consumes)
            .filter(([, v]) => v)
            .map(([k, v]) => `${v} ${goodName(k as GoodId)}`)
            .join(", ")}
        </p>
      ) : null}

      {b.type === "dock" && packetPort(state).id === island.id ? <PacketCard className="mt-3" /> : null}

      {def.category === "house" && residents.length ? (
        <ul className="mt-3 flex flex-col gap-1">
          {residents.map((c) => (
            <li key={c.id} className="flex h-10 items-center justify-between text-sm">
              <span>
                {c.name}
                <span className="text-muted"> · {professionName(c.profession)}</span>
              </span>
              <span className="text-xs text-faint">{c.jobId ? "at work" : "idle"}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {def.workers > 0 ? (
        <div className="mt-3">
          <p className="text-xs uppercase tracking-wider text-faint">Hands</p>
          {crew.length ? (
            <ul className="mt-1 flex flex-col gap-1">
              {crew.map((c) => (
                <li key={c.id} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 text-sm">
                    {c.name}
                    <span className="text-muted">
                      {" "}
                      · {professionName(c.profession)}
                      {product && ` ×${yieldMult(c.profession, b.type)}`}
                      {yieldMult(c.profession, b.type) >= 1.5 ? " · master" : ""}
                      {c.profession === "laborer" && c.trainDays > 0
                        ? ` · learning ${c.trainDays}/12`
                        : ""}
                    </span>
                  </span>
                  <Button size="sm" variant="quiet" onClick={() => unassignJob(c.id)}>
                    Pull off
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-1 text-sm text-muted">
              {housed ? "No one on this work." : "Raise a hut first. Your people need a roof."}
            </p>
          )}
          {crew.length < def.workers && pool.length ? (
            <div className="mt-2 flex flex-col gap-1">
              <p className="text-xs text-faint">Idle on this isle</p>
              {pool.slice(0, 6).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => assignJob(c.id)}
                  className="flex min-h-[44px] items-center justify-between rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 text-left text-sm"
                >
                  <span>
                    {c.name}
                    <span className="text-muted"> · {professionName(c.profession)}</span>
                  </span>
                  <span className="text-xs text-accent">Assign</span>
                </button>
              ))}
            </div>
          ) : null}
          {crew.length < def.workers && !pool.length && housed ? (
            <p className="mt-2 text-sm text-muted">
              Every housed soul is already at work. Pull someone off another plot.
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="mt-3 flex flex-col gap-2">
        {(nexts ?? []).map((id) => {
          const nd = BUILDING_BY_ID[id];
          if (!isUnlocked(nd, state)) return null;
          return (
            <div key={id}>
              <Button size="sm" onClick={() => upgrade(id)}>
                <Hammer className="size-4" />
                {nd.name}
              </Button>
              <CostRow cost={nd.cost} />
            </div>
          );
        })}
        <Button size="sm" variant="quiet" onClick={() => demolish()}>
          <Trash2 className="size-4" />
          Tear down
        </Button>
      </div>
    </div>
  );
}

function LandingDetail() {
  const war = useGame((s) => s.war);
  const militia = useGame((s) => s.militia);
  const commitMilitia = useGame((s) => s.commitMilitia);
  const engage = useGame((s) => s.engage);
  const state = useGame();
  if (!war?.landed) return null;
  const title = warLabel(war.kind, true);
  const power = playerPower(state, war.committed);
  const host = enemyPower(state, war);
  const isle = state.islands.find((i) => i.id === war.islandId);
  const fort = hasStockade(isle);
  const storm = war.kind === "campaign";
  return (
    <div>
      <p className="font-display text-xl leading-tight">{title}</p>
      <p className="mt-1 text-sm text-muted">
        Host {host}
        {host !== war.enemy ? ` · listed ${war.enemy}` : ""} · committed {war.committed}/6 · your
        weight {power}
      </p>
      {war.marched ? (
        <p className="mt-1 text-sm text-good">{war.marched} walked from the barracks.</p>
      ) : null}
      {fort ? (
        <p className="mt-1 text-sm text-muted">
          {storm
            ? "Their palisade holds the beach. The defense is thicker."
            : "Your stockade cuts the host."}
        </p>
      ) : null}
      <p className="mt-2 text-sm leading-relaxed text-muted">
        {storm
          ? "Send companies onto their sand. Three is a fight. Six is a crush."
          : "Send companies onto the sand. Three is a fight. Six is a crush."}{" "}
        Time is stopped until you press play — they will not wait forever.
      </p>
      <p className="mt-2 text-sm">Militia in reserve {militia}</p>
      <div className="mt-3 flex flex-col gap-2">
        <Button size="sm" onClick={() => commitMilitia()} disabled={militia <= 0 || war.committed >= 6}>
          Send a company
        </Button>
        <Button
          size="sm"
          variant={war.committed >= 3 ? "primary" : "ghost"}
          onClick={() => engage()}
          disabled={war.committed < 1}
        >
          {storm ? "Storm the palisade" : "Stand and fight"}
        </Button>
      </div>
    </div>
  );
}

function NativeDetail() {
  const state = useGame();
  const island = state.islands.find((i) => i.id === state.selectedIslandId)!;
  const native = island.native;
  const gift = useGame((s) => s.nativeGift);
  const trade = useGame((s) => s.nativeTrade);
  const settle = useGame((s) => s.nativeSettle);
  if (!native) return <p className="text-sm text-muted">No one keeps this plot.</p>;
  const tribe = TRIBES[native.tribeId];
  const rel = Math.round(native.relation);
  const chops = adjacentChop(island, native);
  return (
    <div>
      <div className="flex items-center gap-3">
        <img src={ART.village} alt="" className="size-16 object-contain" />
        <div>
          <p className="font-display text-xl leading-tight">{native.name}</p>
          <p className="text-sm text-muted">Relations {rel}</p>
        </div>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-surface-2">
        <div
          className={`h-full rounded-full ${rel < 25 ? "bg-bad" : rel >= 70 ? "bg-good" : "bg-accent"}`}
          style={{ width: `${rel}%` }}
        />
      </div>
      <p className="mt-2 text-sm leading-relaxed text-muted">{tribe.blurb}</p>
      <p className="mt-2 text-sm">
        They seek {goodName(tribe.wants)} and offer {goodName(tribe.offers)}.
      </p>
      <ul className="mt-2 flex flex-col gap-1 text-sm text-muted">
        {chops ? <li>Axes too close to the village. Trust falls.</li> : null}
        {native.mapGiven ? (
          <li>They showed you a seam in the hills.</li>
        ) : rel >= 50 ? (
          <li>They know a seam. Keep the talks warm.</li>
        ) : (
          <li>Maps come with trust — around fifty.</li>
        )}
        {native.taught ? (
          <li>A teacher lives among you.</li>
        ) : rel >= 70 ? (
          <li>A teacher is ready to walk to your colony.</li>
        ) : (
          <li>At seventy they will send a teacher.</li>
        )}
        {island.owned && rel < 25 ? <li>The treeline is angry. Raids will come.</li> : null}
      </ul>
      <div className="mt-3 flex flex-col gap-2">
        <Button size="sm" variant="ghost" onClick={() => tellWhy(gift())}>
          Gift 25 gold
        </Button>
        <Button size="sm" variant="ghost" onClick={() => tellWhy(trade())}>
          Trade 2 {goodName(tribe.wants)}
        </Button>
        {!island.owned ? (
          <Button size="sm" onClick={() => tellWhy(settle())}>
            Ask settlement rights · 80g
          </Button>
        ) : null}
      </div>
      <p className="mt-4 text-xs uppercase tracking-wider text-faint">Accords</p>
      <ul className="mt-1 flex flex-col gap-2">
        {ACCORD_IDS.map((id) => {
          const def = ACCORDS[id];
          const sworn = native.accords.includes(id);
          const bar = accordBar(state, native, id, chops);
          return (
            <li
              key={id}
              className={`flex items-center gap-3 rounded-[var(--radius-md)] border p-3 ${sworn ? "border-good/70 bg-good/10" : "border-border bg-bg-elevated"}`}
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{def.name}</span>
                <span className="block text-xs leading-snug text-muted">{def.benefit}</span>
                {!sworn && bar ? <span className="mt-1 block text-xs text-warn">{bar}</span> : null}
              </span>
              {sworn ? (
                <span className="text-xs text-good">Sworn</span>
              ) : (
                <Button size="sm" variant="ghost" disabled={Boolean(bar)} onClick={() => tellWhy(state.signAccord(id))}>
                  {def.gold ? `Swear · ${def.gold}g` : "Swear"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      <p className="mt-2 text-xs text-faint">Below 25 trust, every accord is set aside.</p>
    </div>
  );
}
