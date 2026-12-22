import { Button } from "@/components/ui/button";
import { useGame } from "@/game/store";
import { useUiLayout } from "@/game/ui-layout";

const STEPS = [
  "Your people need a roof. Tap grass and raise a hut — this shore is yours now.",
  "They'll starve on timber. Put a farm on the grass.",
  "You need wood for everything. Put a lumber camp on the forest.",
  "Sawmill next. Planks unlock your dock and the rest of the chain.",
  "Raise a dock on the coast. That's how you reach Europe.",
  "Name a fortune — timber, cloth, rum. The island staffs it. Then tell your ship to run it to Europe.",
];

export function Tutorial() {
  const done = useGame((s) => s.tutorialDone);
  const step = useGame((s) => s.tutorialStep);
  const skip = useGame((s) => s.skipTutorial);
  const hudHeight = useUiLayout((s) => s.hudHeight);
  if (done || step >= STEPS.length) return null;
  return (
    // On a sideways phone the Build panel takes the right side (Inspector), so the
    // tutorial card keeps to the space left of it rather than running underneath.
    <div
      className="pointer-events-none absolute inset-x-0 z-20 px-3 short-landscape:pr-[calc(var(--side-panel-w)+var(--side-panel-right)+0.5rem)] short-landscape:pl-[max(0.75rem,env(safe-area-inset-left))]"
      style={{ top: hudHeight + 6 }}
    >
      <div className="pointer-events-auto mx-auto flex max-w-lg items-start gap-3 rounded-[var(--radius-md)] border border-border bg-bg/90 p-3 backdrop-blur-sm">
        <p className="min-w-0 flex-1 text-sm leading-relaxed text-fg">{STEPS[step]}</p>
        <Button size="sm" variant="quiet" onClick={skip}>
          Skip
        </Button>
      </div>
    </div>
  );
}
