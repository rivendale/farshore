import { Button } from "@/components/ui/button";
import { professionName } from "@/game/data/people";
import { HEARTHS } from "@/game/sim/hearths";
import {
  LEADER_CRAFT,
  MARCH_PLOTS,
  partyOn,
  planParty,
  TRESPASS,
  unwalked,
} from "@/game/sim/parties";
import { tellWhy, useGame } from "@/game/store";
import type { PartyKind, Site } from "@/game/types";
import { Footprints, Trees } from "lucide-react";
import { useState } from "react";

const KINDS: { id: PartyKind; name: string; icon: typeof Trees }[] = [
  { id: "inland", name: "March inland", icon: Trees },
  { id: "coast", name: "Walk the shore", icon: Footprints },
];

export function ExpeditionSheet() {
  const state = useGame();
  const isle = state.islands.find((i) => i.id === state.selectedIslandId)!;
  const [picked, setPicked] = useState<PartyKind | null>(null);
  const [leaderId, setLeaderId] = useState<string | null>(null);

  const party = partyOn(state, isle.id);
  const pending = isle.sites.filter((s) => s.found && !s.fate);
  const known = state.islands.flatMap((i) => i.sites).filter((s) => s.found);
  const open = KINDS.filter((k) => unwalked(isle, k.id));
  const kind = open.find((k) => k.id === picked)?.id ?? open[0]?.id ?? "inland";
  // Idle hands first, then those whose trade helps on the march.
  const people = state.colonists
    .filter((c) => isle.owned && c.islandId === isle.id && !c.away)
    .sort(
      (a, b) =>
        Number(Boolean(LEADER_CRAFT[b.profession])) - Number(Boolean(LEADER_CRAFT[a.profession])) ||
        Number(Boolean(a.jobId)) - Number(Boolean(b.jobId)),
    );
  const leader = people.find((c) => c.id === leaderId) ?? people[0] ?? null;
  const plan = planParty(state, isle.id, kind, leader?.id);
  const fogged = isle.tiles.filter((t) => t.fog).length;

  return (
    <div className="flex flex-col gap-3">
      {pending.map((site) => (
        <Decision key={site.id} site={site} />
      ))}

      {party ? (
        <div className="rounded-[var(--radius-md)] border border-border bg-bg-elevated p-3">
          <p className="text-sm font-medium">
            {state.colonists.find((c) => c.id === party.leaderId)?.name ??
              `The crew of ${state.ships.find((s) => s.id === party.shipId)?.name ?? "your ship"}`}{" "}
            {party.kind === "coast" ? "walks the shore" : "marches inland"}
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2">
            <div
              className="h-full rounded-full bg-warn"
              style={{ width: `${((party.total - party.days) / party.total) * 100}%` }}
            />
          </div>
          <p className="mt-1.5 text-xs text-muted">
            Back in {party.days} {party.days === 1 ? "day" : "days"}.
          </p>
        </div>
      ) : !open.length ? (
        <p className="text-sm text-muted">Every plot and beach on {isle.name} has been walked.</p>
      ) : (
        <div>
          <p className="text-sm text-muted">
            {fogged
              ? `${fogged} plots of ${isle.name} are still a guess. A march charts ${MARCH_PLOTS}.`
              : `Old stories put a cold hearth somewhere on ${isle.name}.`}
          </p>
          <div className="mt-2 flex gap-2">
            {open.map((k) => (
              <button
                key={k.id}
                type="button"
                aria-pressed={kind === k.id}
                onClick={() => setPicked(k.id)}
                className="flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[var(--radius-sm)] border border-border text-sm text-muted aria-pressed:border-primary aria-pressed:bg-primary/15 aria-pressed:text-fg"
              >
                <k.icon className="size-4" />
                {k.name}
              </button>
            ))}
          </div>

          {isle.owned ? (
            <>
              <p className="mt-3 text-xs uppercase tracking-wider text-faint">Who leads</p>
              <div className="mt-1 flex max-h-[8.6rem] flex-col gap-1 overflow-y-auto overscroll-contain">
                {people.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={leader?.id === c.id}
                    onClick={() => setLeaderId(c.id)}
                    className="flex min-h-[44px] shrink-0 items-center justify-between gap-3 rounded-[var(--radius-sm)] border border-border bg-bg-elevated px-3 text-left text-sm aria-pressed:border-primary aria-pressed:bg-primary/15"
                  >
                    <span>
                      {c.name} <span className="text-muted">· {professionName(c.profession)}</span>
                    </span>
                    <span className="text-right text-xs text-muted">
                      {LEADER_CRAFT[c.profession] ?? (c.jobId ? "Leaves their work" : "Idle")}
                    </span>
                  </button>
                ))}
              </div>
            </>
          ) : null}

          <p className="mt-3 text-sm tabular">
            {plan.days} days · {isle.owned ? `${plan.food} grain` : `${plan.gold} gold`}
            {plan.guided ? <span className="text-good"> · guided</span> : null}
          </p>
          {plan.trespass ? (
            <p className="mt-1 text-xs text-warn">
              The {isle.native!.name} have not agreed to this. It costs {TRESPASS} trust. Swear Safe
              Passage, or send a statesman.
            </p>
          ) : null}
          {plan.error ? <p className="mt-1 text-xs text-warn">{plan.error}</p> : null}
          <Button
            className="sticky bottom-0 mt-2 w-full"
            disabled={Boolean(plan.error)}
            onClick={() => tellWhy(state.sendParty(kind, leader?.id))}
          >
            Send the party
          </Button>
        </div>
      )}

      <div>
        <p className="text-xs uppercase tracking-wider text-faint">
          The Seven Hearths · {known.length} of 7
        </p>
        <ul className="mt-1 text-sm">
          {known.map((s) => (
            <li key={s.id} className="flex justify-between gap-3 border-t border-border py-1.5">
              <span>{HEARTHS[s.id].name}</span>
              <span className="text-xs text-muted">
                {s.fate === "honored"
                  ? "left standing"
                  : s.fate === "taken"
                    ? "relics sold"
                    : "undecided"}
              </span>
            </li>
          ))}
        </ul>
        {!known.length ? (
          <p className="mt-1 text-xs text-muted">
            An older people kept seven fires across these islands. Find all seven and the atlas pays
            for itself.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Decision({ site }: { site: Site }) {
  const settle = useGame((s) => s.settleSite);
  const def = HEARTHS[site.id];
  return (
    <div className="rounded-[var(--radius-md)] border border-warn/60 bg-bg-elevated p-3">
      <p className="font-display text-lg leading-tight">{def.name}</p>
      <p className="mt-1 text-sm leading-relaxed text-muted">{def.story}</p>
      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button
          size="sm"
          className="h-auto min-h-[44px] flex-col gap-0 py-2"
          onClick={() => tellWhy(settle(site.id, "honored"))}
        >
          Leave it standing
          <span className="text-xs opacity-80">+{def.prestige} prestige, trust, morale</span>
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-auto min-h-[44px] flex-col gap-0 py-2"
          onClick={() => tellWhy(settle(site.id, "taken"))}
        >
          Sell the relics
          <span className="text-xs opacity-80">+{def.gold}g, neighbors lose trust</span>
        </Button>
      </div>
    </div>
  );
}
