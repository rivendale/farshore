import { PacketCard } from "@/components/game/PacketCard";
import { ACCORDS } from "@/game/sim/accords";
import { EDICTS, happiness, moraleCauses, moraleOutput, type Edict } from "@/game/sim/edicts";
import { RANKS, charterRank, prestige } from "@/game/sim/expeditions";
import { Button } from "@/components/ui/button";
import { FATHERS, libertyPercent, totalPop } from "@/game/data/catalog";
import { factionPops, warLabel } from "@/game/sim/war";
import { useGame } from "@/game/store";
import { useUiLayout } from "@/game/ui-layout";

export function CrownView() {
  const state = useGame();
  const pct = libertyPercent(state);
  const pop = totalPop(state);
  const factions = factionPops(state);
  const housed = Math.max(1, factions.tory + factions.patriot + factions.unaligned);
  const war = state.war && !state.war.resolved ? state.war : null;
  const landingIsle = war ? state.islands.find((i) => i.id === war.islandId) : null;
  const warTitle = war ? warLabel(war.kind, war.landed) : "";
  const hudHeight = useUiLayout((s) => s.hudHeight);
  const mood = happiness(state);
  const pace = moraleOutput(state);
  const score = prestige(state);
  const rank = charterRank(state);
  const nextRank = RANKS[rank + 1];
  const neighbors = state.islands.filter((i) => i.discovered && i.native);

  return (
    <div
      className="absolute inset-0 overflow-y-auto bg-bg px-4 pb-36"
      style={{ paddingTop: Math.max(96, hudHeight + 12) }}
    >
      <div className="mx-auto flex max-w-2xl flex-col">
      <p className="font-display text-sm tracking-[0.18em] text-accent uppercase">The King</p>
      <h2 className="mt-1 font-display text-3xl">
        {state.independent ? "Your republic" : "Your independence"}
      </h2>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        Get your people to 50%, then declare — and meet the King on the beach. Or stay loyal and
        raise a palace with your name on it.
      </p>

      <div className="mt-5 rounded-[var(--radius-lg)] border border-border bg-surface p-4">
        <div className="flex items-end justify-between">
          <span className="font-display text-4xl tabular">{pct}%</span>
          <span className="text-sm text-muted">tax {state.taxRate}%</span>
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2">
          <div
            className="h-full rounded-full bg-primary"
            style={{ width: `${Math.min(100, pct)}%` }}
          />
        </div>
        <p className="mt-3 text-sm text-muted">
          Pop {pop} · militia {state.militia} · waiting for homes {state.settlers} · idle{" "}
          {state.colonists.filter((c) => c.homeId && !c.jobId).length}
        </p>
        {state.rival?.claimed ? (
          <p className="mt-2 text-sm text-muted">
            {state.rival.name} is at {Math.round(state.rival.liberty)}% independence. The King will
            notice.
          </p>
        ) : null}
      </div>

      <div className="mt-4 rounded-[var(--radius-lg)] border border-border bg-surface p-4">
        <p className="font-display text-lg">Loyalists and patriots</p>
        <p className="mt-1 text-sm leading-relaxed text-muted">
          A townhouse can go two ways. Manors stay loyal to the King and pay more tax. Patriot halls
          raise independence — but loyalists on the roofs turn against you when the army lands.
        </p>
        <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-surface-2">
          <div className="h-full bg-bad" style={{ width: `${(factions.tory / housed) * 100}%` }} />
          <div
            className="h-full bg-muted/40"
            style={{ width: `${(factions.unaligned / housed) * 100}%` }}
          />
          <div
            className="h-full bg-good"
            style={{ width: `${(factions.patriot / housed) * 100}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-muted">
          Loyalists {factions.tory} · unaligned {factions.unaligned} · Patriots {factions.patriot}
        </p>
      </div>

      {war ? (
        <div className="mt-4 rounded-[var(--radius-lg)] border border-bad/50 bg-surface p-4">
          <p className="font-display text-lg">{warTitle}</p>
          {war.landed ? (
            <>
              <p className="mt-1 text-sm text-muted">
                {war.kind === "campaign" ? "Your companies" : "Enemy"} {war.enemy} on the beach at{" "}
                {landingIsle?.name ?? "the island"}. Sent {war.committed}/6
                {war.marched ? ` · ${war.marched} marched` : ""}. Time is stopped; {war.grace} days if
                you press play.
              </p>
              <Button className="mt-3" onClick={() => state.openLanding()}>
                {war.kind === "campaign" ? "Meet them on their beach" : "Meet them on the beach"}
              </Button>
            </>
          ) : (
            <p className="mt-1 text-sm text-muted">
              Enemy {war.enemy} · lands in {war.eta} days. A stockade on the beach cuts the attack.
              Soldiers in a barracks walk onto the sand.
            </p>
          )}
        </div>
      ) : null}

      <div className="mt-5 flex flex-col gap-2">
        <Button
          onClick={() => {
            const msg = state.declare();
            if (msg) {
              useGame.setState((s) => ({
                log: [
                  { id: `n-${s.day}`, day: s.day, text: msg, tone: "warn" as const },
                  ...s.log,
                ].slice(0, 40),
              }));
            }
          }}
          disabled={state.independent || state.declared}
        >
          Declare independence
        </Button>
        <Button variant="quiet" onClick={() => state.refuseTax()} disabled={state.independent}>
          Refuse the next tax
        </Button>
      </div>

      <section className="mt-6 rounded-[var(--radius-lg)] border border-border bg-surface p-4">
        <h3 className="font-display text-xl">{RANKS[rank].name}</h3>
        <p className="mt-1 text-sm text-muted">
          Prestige {score}
          {nextRank ? ` · ${nextRank.name} at ${nextRank.at}` : " · the highest charter there is"}
        </p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-surface-2">
          <div
            className="h-full rounded-full bg-warn"
            style={{ width: `${nextRank ? ((score - RANKS[rank].at) / (nextRank.at - RANKS[rank].at)) * 100 : 100}%` }}
          />
        </div>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Chart landmarks, honor hearths, and fill the supply ship's orders. Each rank adds a
          quarter to her hold, brings her three days sooner, and adds one to every barter.
        </p>
      </section>

      <PacketCard className="mt-4" />

      {neighbors.length ? (
        <section className="mt-4 rounded-[var(--radius-lg)] border border-border bg-surface p-4">
          <h3 className="font-display text-xl">Neighbors</h3>
          {neighbors.map((isle) => (
            <button
              key={isle.id}
              type="button"
              onClick={() => {
                state.selectIsland(isle.id);
                useGame.setState({ sheet: "native" });
              }}
              className="mt-2 flex min-h-[44px] w-full items-center gap-3 rounded-[var(--radius-md)] border border-border p-3 text-left"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">
                  {isle.native!.name} <span className="text-muted">· {isle.name}</span>
                </span>
                <span className="block text-xs text-muted">
                  {isle.native!.accords.map((id) => ACCORDS[id].name).join(", ") || "Nothing sworn yet"}
                </span>
              </span>
              <span className="text-sm tabular">trust {Math.round(isle.native!.relation)}</span>
            </button>
          ))}
        </section>
      ) : null}

      <section className="mt-6 rounded-[var(--radius-lg)] border border-border bg-surface p-4">
        <h3 className="font-display text-xl">Charter policies</h3>
        <p className="mt-2 text-sm text-accent">
          Morale {mood}
          {pace !== 1 && ` · all work ×${pace}`}
          {!state.independent && ` · Crown favor ${state.favor}`}
        </p>
        {moraleCauses(state).length ? (
          <ul className="mt-2 flex flex-wrap gap-1.5 text-xs">
            {moraleCauses(state).map((c) => (
              <li key={c.label} className="rounded-full bg-bg-elevated px-2.5 py-1">
                {c.label}{" "}
                <span className={`tabular ${c.points > 0 ? "text-good" : "text-warn"}`}>
                  {c.points > 0 ? "+" : ""}
                  {c.points}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Each point of morale above or below 50 changes growth by 1%. At 75 hands work a tenth
          faster. Under 25 they drop a quarter of it.
          {!state.independent && " At 70+ favor, tariff hikes shrink by one point. At 30 or less, they grow by one."}
        </p>
        {(Object.keys(EDICTS) as Edict[]).map((id) => {
          const rule = EDICTS[id];
          const active = state.edicts.includes(id);
          const effects = [
            rule.benefit,
            rule.gold && `${rule.gold > 0 ? "+" : ""}${rule.gold}g/day`,
            rule.happiness && `${rule.happiness > 0 ? "+" : ""}${rule.happiness} morale`,
            !state.independent && rule.favor && `${rule.favor > 0 ? "+" : ""}${rule.favor} favor/day`,
          ].filter(Boolean);
          return (
            <button key={id} type="button" aria-pressed={active} onClick={() => state.toggleEdict(id)}
              className="mt-3 block w-full rounded-[var(--radius-md)] border border-border p-3 text-left aria-pressed:border-primary aria-pressed:bg-primary/10">
              <span className="float-right text-xs text-accent">{active ? "On" : "Off"}</span>
              <span className="text-sm font-medium">{rule.name}</span>
              <span className="mt-1 block text-xs text-muted">{effects.join(" · ")}</span>
            </button>
          );
        })}
      </section>

      <h3 className="mt-8 font-display text-xl">Founders</h3>
      <ul className="mt-3 flex flex-col gap-2">
        {FATHERS.map((f) => {
          const have = state.fathers.includes(f.id);
          return (
            <li
              key={f.id}
              className={`rounded-[var(--radius-md)] border border-border p-3 ${have ? "bg-surface" : "bg-transparent opacity-70"}`}
            >
              <p className="text-sm font-medium">
                {f.name}
                <span className="ml-2 text-xs text-muted">{have ? "seated" : `at ${f.at}%`}</span>
              </p>
              <p className="mt-1 text-sm text-muted">{f.blurb}</p>
            </li>
          );
        })}
      </ul>
      <Button variant="quiet" className="mt-8" onClick={() => state.abandon()}>
        Abandon your colony
      </Button>
      </div>
    </div>
  );
}
