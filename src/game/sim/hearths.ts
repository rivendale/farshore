import { isCoastTile } from "@/game/data/catalog";
import { mulberry32 } from "@/game/sim/rng";
import { LAST_DAY, isWhole } from "@/game/sim/saved";
import type { Island, IslandId, PartyKind, Site, SiteId, Tile } from "@/game/types";

/**
 * The Seven Hearths: what is left of an older island people. Four stand inland and
 * three on the shore. Finding one is the party's work. What becomes of it is yours.
 */
export const HEARTHS: Record<
  SiteId,
  { name: string; isle: IslandId; kind: PartyKind; story: string; gold: number; prestige: number }
> = {
  quiet: {
    name: "The Quiet Hearth",
    isle: "haven",
    kind: "inland",
    story: "A ring of cold hearthstones, swept clean. Someone meant to come back.",
    gold: 50,
    prestige: 8,
  },
  causeway: {
    name: "Shell Causeway",
    isle: "kaneska",
    kind: "coast",
    story: "A white road of shells runs out to sea and stops at the drop.",
    gold: 60,
    prestige: 10,
  },
  terraces: {
    name: "First Planters' Terraces",
    isle: "kaneska",
    kind: "inland",
    story: "Stone steps climb the slope. Beans still seed themselves between them.",
    gold: 80,
    prestige: 12,
  },
  stair: {
    name: "The Drowned Stair",
    isle: "iron",
    kind: "coast",
    story: "At low water forty steps go down. At high water you would never know.",
    gold: 80,
    prestige: 12,
  },
  bellows: {
    name: "Hall of Bellows",
    isle: "iron",
    kind: "inland",
    story: "Clay furnaces line a windy gallery, older than any flag on your chart.",
    gold: 110,
    prestige: 14,
  },
  lamp: {
    name: "Lamp Rock",
    isle: "cinder",
    kind: "coast",
    story: "A basin of old oil on a black stack. Whoever lit it was expecting ships.",
    gold: 100,
    prestige: 14,
  },
  cisterns: {
    name: "Garden of Cisterns",
    isle: "cinder",
    kind: "inland",
    story: "Nine stone tanks, still sweet, feed fig trees nobody planted lately.",
    gold: 120,
    prestige: 16,
  },
};

export const HEARTH_IDS = Object.keys(HEARTHS) as SiteId[];

function byVillage(island: Island, t: Tile) {
  const n = island.native;
  return Boolean(n && Math.max(Math.abs(t.x - n.x), Math.abs(t.y - n.y)) <= 1);
}

/** A lookout at sea charts the shoreline and the village smoke. The rest is guesswork. */
export function layFog(island: Island) {
  for (const t of island.tiles) {
    if (t.terrain === "water" || isCoastTile(island, t.x, t.y) || byVillage(island, t)) continue;
    t.fog = true;
  }
}

/**
 * Place this island's hearths. Its own dice, so the terrain a seed gives never changes.
 * A building only moves a hearth that would lie under it: older saves otherwise get the
 * same plots as a new game, which has no buildings yet.
 */
export function layHearths(island: Island, seed: number) {
  const rng = mulberry32(seed ^ 0x5ea7ed);
  island.sites = [];
  for (const id of HEARTH_IDS) {
    const def = HEARTHS[id];
    if (def.isle !== island.id) continue;
    const free = island.tiles.filter(
      (t) =>
        t.terrain !== "water" &&
        !(island.native?.x === t.x && island.native.y === t.y) &&
        !island.sites.some((s) => s.x === t.x && s.y === t.y),
    );
    const coast = (t: Tile) => isCoastTile(island, t.x, t.y);
    const fits = free.filter((t) => (def.kind === "coast" ? coast(t) : !coast(t)));
    const hidden = fits.filter((t) => t.fog);
    const pool = hidden.length ? hidden : fits.length ? fits : free.length ? free : island.tiles;
    const roll = rng();
    const built = (t: Tile) => island.buildings.some((b) => b.x === t.x && b.y === t.y);
    let spot = pool[Math.floor(roll * pool.length)];
    if (built(spot)) {
      const open = [pool, fits, free].map((p) => p.filter((t) => !built(t))).find((p) => p.length);
      if (open) spot = open[Math.floor(roll * open.length)];
    }
    island.sites.push({ id, x: spot.x, y: spot.y, found: null, fate: null });
  }
}

/**
 * The hearths a saved island should have. They are placed under a new game's fog, whatever
 * is charted by now, and then the save's own record of each is laid over them. Entries that
 * belong to no hearth on this island are dropped.
 */
export function fillHearths(island: Island, raw: unknown, seed: number): Site[] {
  const chart: Island = { ...island, tiles: island.tiles.map((t) => ({ ...t })) };
  if (island.id !== "haven") layFog(chart);
  layHearths(chart, seed);
  const saved: (Partial<Site> | null)[] = Array.isArray(raw) ? raw : [];
  return chart.sites.map((site) => {
    const own = saved.find((s) => s?.id === site.id);
    if (!own) return site;
    const placed = island.tiles.some((t) => t.x === own.x && t.y === own.y);
    return {
      id: site.id,
      x: placed ? own.x! : site.x,
      y: placed ? own.y! : site.y,
      found: isWhole(own.found, 1, LAST_DAY) ? own.found : null,
      fate: own.fate === "honored" || own.fate === "taken" ? own.fate : null,
    };
  });
}
