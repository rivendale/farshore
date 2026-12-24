import { Button } from "@/components/ui/button";
import { GoodIcon } from "@/components/game/GoodIcon";
import { goodName } from "@/game/data/catalog";
import {
  REQUISITIONS,
  REQUISITION_IDS,
  packetManifest,
  packetName,
  packetPort,
} from "@/game/sim/supply";
import { tellWhy, useGame } from "@/game/store";
import type { GoodId } from "@/game/types";

/** The supply ship: when she comes, what she carries, and what she wants. */
export function PacketCard({ className = "" }: { className?: string }) {
  const state = useGame();
  const { supply } = state;
  const port = packetPort(state);
  const dock = port.buildings.some((b) => b.type === "dock");
  const { goods, hands } = packetManifest(state);
  const manifest = [
    ...Object.entries(goods).map(([k, v]) => `${v} ${goodName(k as GoodId).toLowerCase()}`),
    ...(hands ? [`${hands} ${hands === 1 ? "settler" : "settlers"}`] : []),
  ].join(", ");
  const order = supply.request;
  const have = order ? Math.floor(port.storage[order.good] ?? 0) : 0;
  const revolt = state.declared && !state.independent && supply.phase === "away";
  const name = packetName(state);

  return (
    <section
      className={`rounded-[var(--radius-lg)] border bg-surface p-4 ${supply.phase === "docked" ? "border-good/60" : "border-border"} ${className}`}
    >
      <h3 className="font-display text-xl">The {name}</h3>
      <p className="mt-1 text-sm text-muted">
        {revolt
          ? "No King's ship provisions a revolt."
          : supply.phase === "docked"
            ? `In port at ${port.name} for ${supply.days} more ${supply.days === 1 ? "day" : "days"}.`
            : supply.phase === "inbound"
              ? `Sighted. Makes ${port.name} in ${supply.days} ${supply.days === 1 ? "day" : "days"}.`
              : `Next sail in about ${supply.days} days.`}
        {!dock ? " Without a dock, half her cargo goes back to sea." : ""}
      </p>
      {supply.demand ? (
        <p className="mt-2 flex items-center gap-1.5 text-sm">
          <GoodIcon id={supply.demand} className="size-5" />
          Europe is short of {goodName(supply.demand).toLowerCase()}, and pays about a third more.
        </p>
      ) : null}

      {order ? (
        <div className="mt-3 rounded-[var(--radius-md)] border border-warn/50 bg-bg-elevated p-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            <GoodIcon id={order.good} className="size-6" />
            She wants {order.amount} {goodName(order.good).toLowerCase()}
          </p>
          <p className="mt-1 text-xs text-muted">
            {have} in store. Pays {order.gold}g{state.independent ? "" : " and 8 favor"}. Your first
            five orders each add 4 prestige.
          </p>
          <Button
            size="sm"
            className="mt-2"
            disabled={have < order.amount}
            onClick={() => tellWhy(state.fillRequest())}
          >
            Fill the order
          </Button>
        </div>
      ) : null}

      <p className="mt-3 text-xs uppercase tracking-wider text-faint">
        {supply.phase === "docked" ? "Ask for next time" : "She carries"}
      </p>
      <div className="mt-1.5 flex flex-wrap gap-2">
        {REQUISITION_IDS.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={supply.requisition === id}
            onClick={() => state.setRequisition(id)}
            className="min-h-[44px] rounded-full border border-border px-3.5 text-sm text-muted aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-primary-fg"
          >
            {REQUISITIONS[id].name}
          </button>
        ))}
      </div>
      <p className="mt-2 text-xs text-muted">As things stand: {manifest}.</p>
    </section>
  );
}
