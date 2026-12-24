import { ART, BUILDING_BY_ID, PERSON_ART, SMOKE_BUILDINGS, TILE_ART } from "@/game/data/catalog";
import { effectiveProdStatus } from "@/game/data/chains";
import { GoodIcon } from "@/components/game/GoodIcon";
import { panKeys, panStep } from "@/game/navigation";
import { useGame } from "@/game/store";
import { useUiLayout } from "@/game/ui-layout";
import type { BuildingId, GoodId, ProdStatus, ProfessionId, Site } from "@/game/types";
import { partyCamp, partyOn } from "@/game/sim/parties";
import { packetPort } from "@/game/sim/supply";
import { AlertTriangle, LocateFixed, Minus, PackageX, Pause, Plus, Users } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";


function primaryGood(type: BuildingId): GoodId | null {
  const out = BUILDING_BY_ID[type]?.produces ?? {};
  const hit = (Object.entries(out) as [GoodId, number][]).find(([, v]) => v);
  return hit ? hit[0] : null;
}

/**
 * The island, drawn as a painted isometric diorama (Nick's pick, look A, 2026-10-11).
 *
 * The game grid is unchanged: tile (x, y) is drawn as a 2:1 diamond whose centre is
 * `iso(x, y)`. The ground (terrain textures, sand under the beaches, a shallow-water glow
 * and the surf line) is painted once per island onto one canvas; everything that stands
 * on a tile (trees, buildings, colonists, the ship, markers) is a sprite above it, ordered
 * front to back by x + y. A tap is turned back into a tile by inverting the projection.
 */
const TW = 128;
const TH = 64;
/** Room above the top row for the tallest sprites, and around the island for the surf. */
const PAD_TOP = 96;
const PAD = 48;
/** A tile must stay at least this wide on screen to tap; below it, the map pans instead. */
const MIN_TILE_PX = 56;
/** A building's sprite box, world px (it stands on its tile and rises above it). */
const SPRITE = TW * 0.94;
/** Screen space the fortune bar covers at the foot of this view, px. */
const OVERLAY_BOTTOM = 68;
/** The right-hand sheet and the left-hand zoom buttons on a wide screen, px. */
const SIDE_PANEL = 368;
const ZOOM_RAIL = 60;

function iso(x: number, y: number, n: number) {
  return { cx: PAD + ((x - y + (n - 1)) * TW) / 2 + TW / 2, cy: PAD_TOP + ((x + y) * TH) / 2 + TH / 2 };
}

function worldSize(w: number, h: number) {
  const n = Math.max(w, h);
  return { n, width: n * TW + PAD * 2, height: n * TH + PAD_TOP + PAD };
}

function diamond(ctx: CanvasRenderingContext2D, cx: number, cy: number, scale = 1) {
  const hw = (TW / 2) * scale;
  const hh = (TH / 2) * scale;
  ctx.beginPath();
  ctx.moveTo(cx, cy - hh);
  ctx.lineTo(cx + hw, cy);
  ctx.lineTo(cx, cy + hh);
  ctx.lineTo(cx - hw, cy);
  ctx.closePath();
}

/** A sprite standing on a tile: its image and its square box in world px. */
type Prop = { src: string; left: number; top: number; size: number };

/** A sprite box whose bottom centre stands a little below the tile's centre. */
function standing(src: string, cx: number, cy: number, size: number, lift = 0.18, left?: number): Prop {
  return { src, left: left ?? cx - size / 2, top: cy + TH * lift - size, size };
}

/**
 * The terrain props a tile draws (trees on forest, a rock outcrop on hills). One
 * definition for drawing them and for hit-testing taps on them, so the two cannot drift.
 */
function terrainProps(t: { x: number; y: number; terrain: string }, cx: number, cy: number): Prop[] {
  if (t.terrain === "forest") {
    // Two trees per forest tile, the mix varying by tile so the wood is not a grid of clones.
    return [
      standing((t.x + t.y) % 3 === 0 ? ART.treeBroadleaf : ART.treePine, cx, cy, TW * 0.62, -0.05, cx - TW * 0.42),
      standing((t.x * 2 + t.y) % 3 === 1 ? ART.tree : (t.x + t.y) % 2 ? ART.treePine : ART.treeBroadleaf, cx, cy, TW * 0.7, 0.22, cx - TW * 0.05),
    ];
  }
  if (t.terrain === "hills") return [standing(ART.rockOutcrop, cx, cy, TW * 0.62, 0.05)];
  return [];
}

/** Alpha masks of building sprites, 48x48, for tap hit-testing on painted pixels. */
const MASK = 48;
const masks = new Map<string, Uint8ClampedArray | "loading">();

function spriteOpaqueAt(src: string, u: number, v: number): boolean {
  const m = masks.get(src);
  if (m === undefined) {
    masks.set(src, "loading");
    loadImage(src)
      .then((img) => {
        const c = document.createElement("canvas");
        c.width = c.height = MASK;
        const g = c.getContext("2d", { willReadFrequently: true });
        if (!g) return;
        // object-contain in a square box: fit the image the same way.
        const k = Math.min(MASK / img.width, MASK / img.height);
        const w = img.width * k, h = img.height * k;
        g.drawImage(img, (MASK - w) / 2, (MASK - h) / 2, w, h);
        masks.set(src, g.getImageData(0, 0, MASK, MASK).data);
      })
      .catch(() => masks.delete(src));
  }
  if (!(m instanceof Uint8ClampedArray)) {
    // Not loaded yet: count only the middle of the sprite's lower half, where every
    // building has walls, so the first tap still works and margins stay the ground's.
    return u > 0.3 && u < 0.7 && v > 0.35 && v < 0.9;
  }
  const px = Math.min(MASK - 1, Math.max(0, Math.floor(u * MASK)));
  const py = Math.min(MASK - 1, Math.max(0, Math.floor(v * MASK)));
  return m[(py * MASK + px) * 4 + 3] > 128;
}

function loadImage(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = src;
  });
}

/** Paint the island's ground onto `canvas`, at most 1.5x density to stay light on a phone. */
async function paintGround(
  canvas: HTMLCanvasElement,
  island: { width: number; height: number; tiles: { x: number; y: number; terrain: string }[] },
  isCurrent: () => boolean,
) {
  const { n, width, height } = worldSize(island.width, island.height);
  const dpr = Math.min(1.5, window.devicePixelRatio || 1);
  const kinds = ["sand", "grass", "forest", "hills"] as const;
  const imgs = await Promise.all(kinds.map((k) => loadImage(TILE_ART[k]).catch(() => null)));
  // A newer paint (another island, changed terrain) may have started while the textures
  // loaded: only the latest may touch the canvas, or two paints stack their translucent
  // layers or one leaves the other island's ground behind.
  if (!isCurrent()) return;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  const pattern: Record<string, CanvasPattern | string> = {};
  kinds.forEach((k, i) => {
    const img = imgs[i];
    pattern[k] = (img && ctx.createPattern(img, "repeat")) || "#7a9a5a";
  });

  const land = island.tiles.filter((t) => t.terrain !== "water");
  const at = new Map(island.tiles.map((t) => [`${t.x},${t.y}`, t.terrain]));
  const coastal = (x: number, y: number) =>
    [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([dx, dy]) => (at.get(`${x + dx},${y + dy}`) ?? "water") === "water");

  const jitter = (x: number, y: number) => {
    const h = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    const r = h - Math.floor(h);
    const r2 = (r * 7.31) % 1;
    return { s: (r - 0.5) * 0.36, dx: (r2 - 0.5) * 22, dy: (r - 0.5) * 9 };
  };

  // A reusable layer: a soft-edged mask of some tiles, filled with a colour or texture.
  const layer = document.createElement("canvas");
  layer.width = canvas.width;
  layer.height = canvas.height;
  const lc = layer.getContext("2d");
  if (!lc) return;
  const soft = (
    tiles: { x: number; y: number }[],
    scale: number,
    blur: number,
    fill: CanvasPattern | string,
    cut?: { scale: number; blur: number },
    offsetX = 0,
    offsetY = 0,
  ) => {
    lc.setTransform(1, 0, 0, 1, 0, 0);
    lc.clearRect(0, 0, layer.width, layer.height);
    lc.setTransform(dpr, 0, 0, dpr, 0, 0);
    lc.globalCompositeOperation = "source-over";
    lc.filter = `blur(${blur}px)`;
    lc.fillStyle = "#fff";
    for (const t of tiles) {
      const { cx, cy } = iso(t.x, t.y, n);
      // Coastal tiles get a per-tile wobble in size and position, so the outline reads
      // as a natural coast rather than the grid's diamond. Deterministic per tile.
      const j = coastal(t.x, t.y) ? jitter(t.x, t.y) : { s: 0, dx: 0, dy: 0 };
      diamond(lc, cx + j.dx + offsetX, cy + j.dy + offsetY, scale + j.s);
      lc.fill();
    }
    if (cut) {
      // Punch out the inside, leaving a ring (the surf line).
      lc.globalCompositeOperation = "destination-out";
      lc.filter = `blur(${cut.blur}px)`;
      for (const t of tiles) {
        // The same per-tile wobble as the outer edge, so the ring keeps its width.
        const { cx, cy } = iso(t.x, t.y, n);
        const j = coastal(t.x, t.y) ? jitter(t.x, t.y) : { s: 0, dx: 0, dy: 0 };
        diamond(lc, cx + j.dx + offsetX, cy + j.dy + offsetY, cut.scale + j.s);
        lc.fill();
      }
    }
    lc.filter = "none";
    lc.globalCompositeOperation = "source-in";
    lc.fillStyle = fill;
    lc.fillRect(0, 0, width, height);
    lc.globalCompositeOperation = "source-over";
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer, 0, 0);
    ctx.restore();
  };

  // 1. Shallows: a wide turquoise band that fades into the deep sea.
  soft(land, 1.9, 22, "rgba(110, 214, 206, 0.55)");
  soft(land, 1.5, 12, "rgba(150, 230, 214, 0.45)");
  // 2. Surf: a soft white ring just off the beach.
  soft(land, 1.42, 4, "rgba(250, 252, 248, 0.85)", { scale: 1.3, blur: 4 });
  // 2b. Coastal shelf / cliff shadow beneath the sand layer for perceived elevation.
  soft(land, 1.27, 4, "rgba(26, 20, 14, 0.58)", undefined, 1, 9);
  soft(land, 1.25, 2.5, "rgba(88, 69, 48, 0.52)", undefined, 0, 5);
  // 3. Beach: sand under every land tile, feathered, so the shoreline is a curve of
  //    sand rather than the grid's staircase.
  soft(land, 1.26, 9, pattern.sand);

  // 4. The ground itself, one layer per terrain, each a soft-edged mask of its tiles
  //    filled with its texture plus subtle directional shading from an upper-left sun.
  const grassTiles = land.filter((t) => t.terrain === "grass");
  if (grassTiles.length) soft(grassTiles, 1.12, 7, pattern.grass);

  const forestTiles = land.filter((t) => t.terrain === "forest");
  if (forestTiles.length) {
    soft(forestTiles, 1.12, 8, "rgba(10, 22, 12, 0.24)", undefined, 5, 6);
    soft(forestTiles, 1.12, 7, pattern.forest);
  }

  const hillTiles = land.filter((t) => t.terrain === "hills");
  if (hillTiles.length) {
    soft(hillTiles, 1.13, 8, "rgba(18, 20, 16, 0.30)", undefined, 6, 7);
    soft(hillTiles, 1.12, 7, pattern.hills);
    soft(hillTiles, 1.0, 6, "rgba(255, 246, 220, 0.14)", undefined, -4, -4);
  }

  // Sand tiles inland of the beach (the beach itself is painted above).
  soft(land.filter((t) => t.terrain === "sand" && !coastal(t.x, t.y)), 1.1, 6, pattern.sand);
}

export function IslandView() {
  const island = useGame((s) => s.islands.find((i) => i.id === s.selectedIslandId)!);
  const selected = useGame((s) => s.selectedTile);
  const selectTile = useGame((s) => s.selectTile);
  const rival = useGame((s) => s.rival);
  const war = useGame((s) => s.war);
  const colonists = useGame((s) => s.colonists);
  const ships = useGame((s) => s.ships);
  const speed = useGame((s) => s.speed);
  const party = useGame((s) => partyOn(s, s.selectedIslandId));
  const packetHere = useGame(
    (s) => s.supply.phase === "docked" && packetPort(s).id === s.selectedIslandId,
  );
  const hudHeight = useUiLayout((s) => s.hudHeight);
  const hudHeightRef = useRef(hudHeight);
  hudHeightRef.current = hudHeight;
  const userMovedRef = useRef(false);
  const lastSizeRef = useRef({ w: 0, h: 0 });
  const live = speed > 0;
  const wrapRef = useRef<HTMLDivElement>(null);
  const groundRef = useRef<HTMLCanvasElement>(null);
  const [cam, setCam] = useState({ x: 0, y: 0, z: 1 });
  const world = worldSize(island.width, island.height);
  const drag = useRef({
    pointer: null as number | null,
    moved: false,
    x: 0,
    y: 0,
    cx: 0,
    cy: 0,
    pinching: false,
    dist: 0,
    z: 1,
  });

  // Load the tap masks of the sprites on this island up front, so the first tap on a
  // building already tests its painted pixels.
  const spriteKey = island.buildings.map((bb) => bb.type).sort().join(",") + (island.native ? ",village" : "");
  useEffect(() => {
    for (const bb of island.buildings) spriteOpaqueAt(ART[bb.type], 0.5, 0.5);
    if (island.native) spriteOpaqueAt(ART.village, 0.5, 0.5);
    for (const src of [ART.tree, ART.treePine, ART.treeBroadleaf, ART.rockOutcrop]) spriteOpaqueAt(src, 0.5, 0.5);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spriteKey]);

  // Repaint the ground when the island or its terrain changes (not on every tick).
  const terrainKey = island.tiles.map((t) => t.terrain[0]).join("");
  useEffect(() => {
    const c = groundRef.current;
    let current = true;
    if (c) {
      delete c.dataset.ground;
      void paintGround(c, island, () => current).then(() => {
        if (current) c.dataset.ground = "ready";
      });
    }
    return () => {
      current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [island.id, terrainKey]);

  // The land's own bounds in world pixels (water tiles are just ocean), so the camera
  // frames the island rather than the whole grid.
  const landBox = (() => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const tt of island.tiles) {
      if (tt.terrain === "water") continue;
      const { cx, cy } = iso(tt.x, tt.y, world.n);
      x0 = Math.min(x0, cx - TW / 2); x1 = Math.max(x1, cx + TW / 2);
      y0 = Math.min(y0, cy - TH / 2 - TW * 0.7); y1 = Math.max(y1, cy + TH / 2);
    }
    return Number.isFinite(x0) ? { x0: x0 - 24, y0: y0 - 8, x1: x1 + 24, y1: y1 + 24 } : { x0: 0, y0: 0, x1: world.width, y1: world.height };
  })();
  const fit = useCallback(() => {
    const el = wrapRef.current;
    if (!el) return;
    const w = el.clientWidth;
    // The HUD bar sits over the top of this view and the fortune bar over its foot:
    // frame the island in the space between them.
    const top = Math.max(88, hudHeightRef.current);
    const h = Math.max(120, el.clientHeight - top - OVERLAY_BOTTOM);
    const bw = landBox.x1 - landBox.x0;
    const bh = landBox.y1 - landBox.y0;
    const fitZ = Math.min(w / bw, h / bh, 1.6);
    // Never shrink a tile below a tappable size: a narrow phone pans the island instead.
    const z = Math.max(fitZ, MIN_TILE_PX / TW);
    lastSizeRef.current = { w, h: el.clientHeight };
    // A wide screen opens its sheets on the right: lean the island clear of that panel.
    const panel = window.matchMedia("(min-width: 1024px)").matches ? SIDE_PANEL : 0;
    const left = Math.min((w - bw * z) / 2, Math.max(ZOOM_RAIL, w - panel - bw * z));
    setCam({ x: (panel ? left : (w - bw * z) / 2) - landBox.x0 * z, y: top + (h - bh * z) / 2 - landBox.y0 * z, z });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [world.width, world.height, landBox.x0, landBox.y0, landBox.x1, landBox.y1]);

  useEffect(() => {
    userMovedRef.current = false;
    fit();
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w !== lastSizeRef.current.w || h !== lastSizeRef.current.h || !userMovedRef.current) {
        fit();
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit, island.id]);

  useEffect(() => {
    if (!userMovedRef.current) fit();
  }, [fit, hudHeight]);

  /** Zoom about a point of the view, its middle unless told otherwise. */
  const zoomBy = useCallback((factor: number, mx?: number, my?: number) => {
    const el = wrapRef.current;
    if (!el) return;
    userMovedRef.current = true;
    const px = mx ?? el.clientWidth / 2;
    const py = my ?? el.clientHeight / 2;
    setCam((c) => {
      const z = Math.min(1.8, Math.max((MIN_TILE_PX / TW) * 0.8, c.z * factor));
      const k = z / c.z;
      return { x: px - (px - c.x) * k, y: py - (py - c.y) * k, z };
    });
  }, []);

  useEffect(() => {
    const held = new Set<string>();
    let frame = 0;
    let last = 0;
    const reset = () => {
      held.clear();
      cancelAnimationFrame(frame);
      frame = 0;
      drag.current.pointer = null;
      drag.current.pinching = false;
    };
    const pan = (now: number) => {
      frame = 0;
      if (!held.size || drag.current.pointer !== null || drag.current.pinching) {
        held.clear();
        return;
      }
      const { x, y } = panStep(held, now - last);
      last = now;
      if (x || y) {
        userMovedRef.current = true;
        setCam((c) => ({ ...c, x: c.x + x, y: c.y + y }));
      }
      frame = requestAnimationFrame(pan);
    };
    const down = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey || event.defaultPrevented ||
          (event.target instanceof HTMLElement &&
           event.target.closest("input, textarea, select, [contenteditable], [role=dialog]"))) return;
      const state = useGame.getState();
      if (state.sheet !== "none") return;
      const key = event.key.toLowerCase();
      if (key === "home") {
        event.preventDefault();
        reset();
        userMovedRef.current = false;
        fit();
        return;
      }
      if (key === "+" || key === "=" || key === "-") {
        event.preventDefault();
        zoomBy(key === "-" ? 0.86 : 1.16);
        return;
      }
      if (key === "p") {
        if (!event.repeat) state.setSpeed(state.speed ? 0 : 1);
        return;
      }
      if (!panKeys.has(key)) return;
      event.preventDefault();
      if (event.repeat || drag.current.pointer !== null || drag.current.pinching) return;
      held.add(key);
      if (!frame) {
        last = performance.now();
        frame = requestAnimationFrame(pan);
      }
    };
    const up = (event: KeyboardEvent) => {
      held.delete(event.key.toLowerCase());
    };
    const unsubscribe = useGame.subscribe((next, prev) => {
      if ((!next.speed && prev.speed) || next.sheet !== prev.sheet) reset();
    });
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", reset);
    document.addEventListener("visibilitychange", reset);
    return () => {
      reset();
      unsubscribe();
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", reset);
      document.removeEventListener("visibilitychange", reset);
    };
  }, [fit, zoomBy, island.id]);

  const recenter = () => {
    userMovedRef.current = false;
    fit();
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current.pointer = e.pointerId;
    drag.current.moved = false;
    drag.current.x = e.clientX;
    drag.current.y = e.clientY;
    drag.current.cx = cam.x;
    drag.current.cy = cam.y;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    if (drag.current.pointer !== e.pointerId || drag.current.pinching) return;
    const dx = e.clientX - drag.current.x;
    const dy = e.clientY - drag.current.y;
    if (!drag.current.moved && Math.hypot(dx, dy) <= 8) return;
    if (!drag.current.moved) {
      drag.current.moved = true;
      userMovedRef.current = true;
    }
    const nextX = drag.current.cx + dx;
    const nextY = drag.current.cy + dy;
    setCam((c) => ({ ...c, x: nextX, y: nextY }));
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (drag.current.pointer !== e.pointerId) return;
    drag.current.pointer = null;
    if (drag.current.moved) return;
    const el = wrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const wx = (e.clientX - rect.left - cam.x) / cam.z;
    const wy = (e.clientY - rect.top - cam.y) / cam.z;
    const hit = tileAt(wx, wy);
    if (hit) selectTile(hit.x, hit.y);
  };

  /**
   * The tile a tap at world point (wx, wy) means.
   * 1. A building or village is drawn as a tall sprite rising above its diamond, so a tap
   *    on its painted body (which overlaps the tiles behind) means that building: the
   *    sprites are tested front to back, on their opaque pixels only.
   * 2. Otherwise the ground diamond under the point, by inverting iso().
   * 3. The beach is painted a little beyond the coastal diamonds; a tap there resolves to
   *    water, so it snaps to the nearest land tile within that margin.
   */
  const tileAt = (wx: number, wy: number) => {
    // Everything standing on a tile, front to back: buildings, villages, trees, rocks.
    const stands: { x: number; y: number; props: Prop[] }[] = [];
    for (const tt of island.tiles) {
      if (tt.terrain === "water") continue;
      const { cx, cy } = iso(tt.x, tt.y, world.n);
      const bb = island.buildings.find((q) => q.x === tt.x && q.y === tt.y);
      const village = island.native && island.native.x === tt.x && island.native.y === tt.y;
      const props = bb ? [standing(ART[bb.type], cx, cy, SPRITE)]
        : village ? [standing(ART.village, cx, cy, SPRITE)]
        : tt.fog ? [] : terrainProps(tt, cx, cy);
      if (props.length) stands.push({ x: tt.x, y: tt.y, props });
    }
    stands.sort((p, q) => q.x + q.y - (p.x + p.y));
    // The landing marker is solid and rises above its tile; it is drawn on its tile's
    // layer, so it takes the tap ahead of every sprite on a tile behind it.
    let marker: { x: number; y: number } | null = null;
    if (war?.landed && !war.resolved && war.islandId === island.id) {
      const { cx, cy } = iso(war.x, war.y, world.n);
      if (Math.abs(wx - cx) <= 30 && wy >= cy - 52 && wy <= cy + 8) marker = { x: war.x, y: war.y };
    }
    for (const s of stands) {
      if (marker && marker.x + marker.y >= s.x + s.y) return marker;
      for (const pr of s.props) {
        if (wx < pr.left || wx > pr.left + pr.size || wy < pr.top || wy > pr.top + pr.size) continue;
        // Only where the sprite is actually painted: its transparent margins (and the
        // ground behind showing through them) stay the ground's.
        if (spriteOpaqueAt(pr.src, (wx - pr.left) / pr.size, (wy - pr.top) / pr.size)) return { x: s.x, y: s.y };
      }
    }
    if (marker) return marker;
    const a = (wx - PAD - TW / 2) / (TW / 2) - (world.n - 1);
    const b = (wy - PAD_TOP - TH / 2) / (TH / 2);
    const fx = (a + b) / 2;
    const fy = (b - a) / 2;
    const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < island.width && y < island.height;
    const terrain = (x: number, y: number) => island.tiles.find((tt) => tt.x === x && tt.y === y)?.terrain ?? "water";
    const x = Math.round(fx);
    const y = Math.round(fy);
    if (inside(x, y) && terrain(x, y) !== "water") return { x, y };
    // Beach margin: the painted beach reaches up to ~0.4 tile beyond a coastal diamond.
    let best: { x: number; y: number } | null = null;
    let bestD = 0.9;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (!inside(nx, ny) || terrain(nx, ny) === "water") continue;
        const d = Math.abs(fx - nx) + Math.abs(fy - ny);
        if (d < bestD) { bestD = d; best = { x: nx, y: ny }; }
      }
    }
    if (best) return best;
    return inside(x, y) ? { x, y } : null;
  };

  const onWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    zoomBy(e.deltaY > 0 ? 0.92 : 1.08, e.clientX - rect.left, e.clientY - rect.top);
  };

  const camp = party ? partyCamp(island, party) : null;
  // The packet lies on the water beside the dock, or off the beach while there is none.
  const packetTile = (() => {
    if (!packetHere) return null;
    const isWater = (x: number, y: number) =>
      (island.tiles.find((t) => t.x === x && t.y === y)?.terrain ?? "water") === "water";
    const dock = island.buildings.find((b) => b.type === "dock");
    const shore = dock ?? island.tiles.filter((t) => t.terrain === "sand").at(-1);
    if (!shore) return null;
    const [dx, dy] = [[1, 0], [0, 1], [0, -1], [-1, 0]].find(([ax, ay]) => isWater(shore.x + ax, shore.y + ay)) ?? [1, 0];
    return { x: shore.x + dx, y: shore.y + dy };
  })();

  const onTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      drag.current.pinching = true;
      drag.current.pointer = null;
      const [a, b] = [e.touches[0], e.touches[1]];
      drag.current.dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
      drag.current.z = cam.z;
    }
  };
  const onTouchMove = (e: React.TouchEvent) => {
    if (!drag.current.pinching || e.touches.length < 2) return;
    userMovedRef.current = true;
    const [a, b] = [e.touches[0], e.touches[1]];
    const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const nextZ = Math.min(1.8, Math.max(MIN_TILE_PX / TW * 0.8, drag.current.z * (dist / Math.max(1, drag.current.dist))));
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = (a.clientX + b.clientX) / 2 - rect.left;
    const my = (a.clientY + b.clientY) / 2 - rect.top;
    setCam((c) => ({
      x: mx - (mx - c.x) * nextZ / c.z,
      y: my - (my - c.y) * nextZ / c.z,
      z: nextZ,
    }));
  };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (e.touches.length < 2) drag.current.pinching = false;
  };

  return (
    <div
      ref={wrapRef}
      className="relative h-full w-full touch-none overflow-hidden bg-water"
      // The open sea: the painted ocean texture, moving with the island as it pans.
      style={{ backgroundImage: `url(${TILE_ART.water})`, backgroundSize: `${256 * cam.z}px`, backgroundPosition: `${cam.x}px ${cam.y}px` }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={(e) => {
        if (drag.current.pointer === e.pointerId) drag.current.pointer = null;
      }}
      onLostPointerCapture={(e) => {
        if (drag.current.pointer === e.pointerId) drag.current.pointer = null;
      }}
      onWheel={onWheel}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
      onTouchCancel={onTouchEnd}
    >
      {live ? <div className="water-gleam" /> : null}
      <div
        className="absolute origin-top-left will-change-transform"
        style={{
          width: world.width,
          height: world.height,
          transform: `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`,
        }}
      >
        <canvas ref={groundRef} className="pointer-events-none absolute left-0 top-0" style={{ width: world.width, height: world.height }} />
        {island.tiles.map((t) => {
          if (t.terrain === "water") return null;
          const { cx, cy } = iso(t.x, t.y, world.n);
          const b = island.buildings.find((bb) => bb.x === t.x && bb.y === t.y);
          const native = island.native && island.native.x === t.x && island.native.y === t.y;
          const sel = selected?.x === t.x && selected?.y === t.y;
          const landing =
            war?.landed &&
            !war.resolved &&
            war.islandId === island.id &&
            war.x === t.x &&
            war.y === t.y;
          const faction = b ? (b.type === "townhouse" || b.type === "manor" ? "tory" : b.type === "patriot" ? "patriot" : null) : null;
          const worker =
            b && BUILDING_BY_ID[b.type].workers > 0
              ? colonists.find((c) => c.jobId === b.id && c.islandId === island.id)
              : null;
          const bStatus: ProdStatus | null = b ? effectiveProdStatus(b) : null;
          const prodOk = bStatus === "working";
          const made = b && prodOk ? primaryGood(b.type) : null;
          const wants = b && !b.satisfied && b.filled > 0 ? unmetNeed(b.type, island.storage) : null;
          const site = t.fog ? null : island.sites.find((s) => s.found && s.x === t.x && s.y === t.y);
          const docked =
            b?.type === "dock" &&
            ships.some((s) => s.location === island.id && s.mission === "idle");
          const delay = `${((t.x * 7 + t.y * 13) % 10) * 0.22}s`;
          // A sprite box whose bottom centre stands a little below the tile's centre.
          const box = (w: number, lift = 0.18): React.CSSProperties => ({
            left: cx - w / 2,
            top: cy + TH * lift - w,
            width: w,
            height: w,
          });
          const shadowAt = (sx: number, sy: number, sw: number, sh: number): React.CSSProperties => ({
            left: sx - sw / 2 + 4,
            top: sy - sh / 2 + 2,
            width: sw,
            height: sh,
            background: "radial-gradient(ellipse at center, rgba(8, 12, 10, 0.44) 0%, rgba(8, 12, 10, 0) 72%)",
          });
          return (
            <div key={`${t.x}-${t.y}`} className="pointer-events-none absolute left-0 top-0" style={{ zIndex: 10 + t.x + t.y }}>
              {sel ? (
                <svg className="absolute" style={{ left: cx - TW / 2, top: cy - TH / 2, width: TW, height: TH }} viewBox={`0 0 ${TW} ${TH}`}>
                  <polygon points={`${TW / 2},3 ${TW - 4},${TH / 2} ${TW / 2},${TH - 3} 4,${TH / 2}`} fill="color-mix(in oklab, var(--color-primary) 18%, transparent)" stroke="var(--color-primary)" strokeWidth="3" />
                </svg>
              ) : null}
              {!b && !native && !t.fog
                ? terrainProps(t, cx, cy).map((pr, i) => (
                    <span key={i}>
                      <span
                        className="pointer-events-none absolute rounded-full"
                        style={shadowAt(pr.left + pr.size * 0.5, pr.top + pr.size * 0.88, pr.size * 0.62, pr.size * 0.24)}
                      />
                      <img src={pr.src} alt="" draggable={false} className="absolute max-w-none object-contain" style={{ left: pr.left, top: pr.top, width: pr.size, height: pr.size }} />
                    </span>
                  ))
                : null}
              {native ? (
                <>
                  <span
                    className="pointer-events-none absolute rounded-full"
                    style={shadowAt(cx, cy + TH * 0.14, TW * 0.78, TH * 0.46)}
                  />
                  <img src={ART.village} alt="" draggable={false} className="absolute max-w-none object-contain drop-shadow-sm" style={box(SPRITE)} />
                </>
              ) : null}
              {t.fog ? (
                <span
                  className="fog-bank"
                  style={{ left: cx - TW * 0.98, top: cy - TH * 1.12, width: TW * 1.96, height: TH * 2, animationDelay: `-${delay}` }}
                />
              ) : null}
              {b ? (
                <>
                  <span
                    className="pointer-events-none absolute rounded-full"
                    style={shadowAt(cx, cy + TH * 0.14, TW * 0.82, TH * 0.48)}
                  />
                  <img
                    src={ART[b.type]}
                    alt=""
                    draggable={false}
                    className={`absolute max-w-none object-contain drop-shadow-sm ${b.idle ? "opacity-75" : ""}`}
                    style={box(SPRITE)}
                  />
                  {bStatus && bStatus !== "working" ? (
                    <StatusBadge status={bStatus} left={cx + TW * 0.22} top={cy - SPRITE * 0.74} />
                  ) : wants ? (
                    <WantBubble good={wants} left={cx + TW * 0.2} top={cy - SPRITE * 0.8} />
                  ) : faction === "tory" ? (
                    <span className="absolute size-3 rounded-full bg-bad ring-2 ring-bg/60" style={{ left: cx + TW * 0.28, top: cy - SPRITE * 0.7 }} />
                  ) : faction === "patriot" ? (
                    <span className="absolute size-3 rounded-full bg-good ring-2 ring-bg/60" style={{ left: cx + TW * 0.28, top: cy - SPRITE * 0.7 }} />
                  ) : null}
                  {live && (BUILDING_BY_ID[b.type].category === "house" || prodOk) && SMOKE_BUILDINGS.has(b.type) ? (
                    <span className="absolute" style={{ ...box(SPRITE) }}>
                      <span className="smoke-puff" style={{ animationDelay: delay }} />
                    </span>
                  ) : null}
                  {live && made ? (
                    <span className="absolute" style={{ ...box(SPRITE) }}>
                      <span className="goods-float" style={{ animationDelay: delay }}>
                        <GoodIcon id={made} className="size-4" />
                      </span>
                    </span>
                  ) : null}
                  {worker ? (
                    <img
                      src={PERSON_ART[worker.profession as ProfessionId] ?? ART.laborer}
                      alt=""
                      draggable={false}
                      className="absolute max-w-none object-contain drop-shadow-sm"
                      style={{ ...box(TW * 0.4, 0.42), left: cx + TW * 0.12 }}
                    />
                  ) : null}
                  {docked ? (
                    <>
                      <span
                        className="pointer-events-none absolute rounded-full"
                        style={shadowAt(cx + TW * 0.4, cy + TH * 0.85, TW * 0.56, TH * 0.34)}
                      />
                      {live ? (
                        <span
                          className="pointer-events-none absolute rounded-full border border-fg/30"
                          style={{
                            left: cx + TW * 0.14,
                            top: cy + TH * 0.74,
                            width: TW * 0.52,
                            height: TH * 0.28,
                          }}
                        />
                      ) : null}
                      <img
                        src={ART.sloop}
                        alt=""
                        draggable={false}
                        className={`absolute max-w-none object-contain drop-shadow-sm ${live ? "sloop-bob" : ""}`}
                        style={{ ...box(TW * 0.7, 0.9), left: cx + TW * 0.05 }}
                      />
                    </>
                  ) : null}
                </>
              ) : null}
              {site ? <HearthMark fate={site.fate} left={cx - 22} top={cy - (b ? SPRITE * 0.95 : 38)} /> : null}
              {party && camp?.x === t.x && camp.y === t.y ? (
                <PartyMark days={party.days} done={(party.total - party.days) / party.total} left={cx - 26} top={cy - 58} />
              ) : null}
              {landing ? (
                <div
                  className="absolute flex flex-col items-center justify-center rounded-full bg-bad/90 text-fg shadow-[var(--shadow-panel)]"
                  style={{ left: cx - 30, top: cy - 52, width: 60, height: 60 }}
                >
                  <span className="font-display text-lg leading-none tabular">{war.enemy}</span>
                  <span className="text-[9px] uppercase tracking-wider">host</span>
                </div>
              ) : null}
            </div>
          );
        })}
        {packetTile ? <PacketShip {...iso(packetTile.x, packetTile.y, world.n)} layer={10 + packetTile.x + packetTile.y} live={live} /> : null}
      </div>
      <div className="island-vignette" />
      <div
        className="absolute left-3 top-1/2 z-10 hidden -translate-y-1/2 flex-col gap-1.5 md:flex short-landscape:hidden"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <MapButton label="Zoom in" onClick={() => zoomBy(1.16)}><Plus className="size-5" /></MapButton>
        <MapButton label="Zoom out" onClick={() => zoomBy(0.86)}><Minus className="size-5" /></MapButton>
        <MapButton label="Center the island" onClick={recenter}><LocateFixed className="size-5" /></MapButton>
      </div>
      {!island.owned ? (
        <div className="pointer-events-none absolute left-1/2 top-4 z-10 w-[min(90%,20rem)] -translate-x-1/2 rounded-[var(--radius-md)] border border-border bg-bg/80 px-3 py-2 text-center text-sm text-fg backdrop-blur-sm">
          {rival?.claimed && rival.islandId === island.id
            ? war?.landed && war.islandId === island.id
              ? `${rival.name} — enemy on their beach. Send militia.`
              : `${rival.name} flies here. Sail a ship, then raid from a plot or the map.`
            : island.native
              ? `${island.native.name} keep this shore. Trade or seek settlement rights.`
              : "Unclaimed land. Land a ship to settle."}
        </div>
      ) : null}
    </div>
  );
}

export function BuildingCaption({ type }: { type: keyof typeof BUILDING_BY_ID }) {
  return BUILDING_BY_ID[type].name;
}

/** The first comfort a household is going without. */
function unmetNeed(type: BuildingId, stores: Partial<Record<GoodId, number>>): GoodId | null {
  const { needs } = BUILDING_BY_ID[type];
  return (needs.find((n) => (stores[n.good] ?? 0) < n.amount) ?? needs[0])?.good ?? null;
}

/** What a household is calling for, over its roof. */
function WantBubble({ good, left, top }: { good: GoodId; left: number; top: number }) {
  return (
    <span
      className="absolute flex size-8 items-center justify-center rounded-full rounded-bl-none border-2 border-warn bg-fg shadow-sm"
      style={{ left, top }}
    >
      <GoodIcon id={good} className="size-5" />
    </span>
  );
}

/** A ring of stones: lit when left standing, bare once sold, calling while undecided. */
function HearthMark({ fate, left, top }: { fate: Site["fate"]; left: number; top: number }) {
  return (
    <svg className={`absolute ${fate ? "" : "beckon"}`} style={{ left, top }} width="44" height="52" viewBox="0 0 44 52" aria-hidden="true">
      {fate === "taken" ? null : (
        <>
          <ellipse cx="22" cy="34" rx="20" ry="16" fill="#ffcf7a" opacity="0.35" />
          <path d="M22 8c7 9 9 13 9 19a9 9 0 0 1-18 0c0-4 2-6 4-9 1 3 2 4 3 4 2-4 1-9 2-14Z" fill="#f08a34" stroke="#3a2413" strokeWidth="2" />
          <path d="M22 21c3 4 4 6 4 8a4 4 0 0 1-8 0c0-3 3-4 4-8Z" fill="#ffe39a" />
        </>
      )}
      {[[7, 38], [14, 43], [22, 45], [30, 43], [37, 38]].map(([x, y]) => (
        <ellipse key={x} cx={x} cy={y} rx="5.5" ry="4.5" fill="#8d887c" stroke="#2c2a25" strokeWidth="1.6" />
      ))}
    </svg>
  );
}

/** The party's tent and pennant on the plot they reached today. */
function PartyMark({ days, done, left, top }: { days: number; done: number; left: number; top: number }) {
  return (
    <svg className="absolute" style={{ left, top }} width="60" height="66" viewBox="0 0 60 66" aria-hidden="true">
      <ellipse cx="26" cy="58" rx="24" ry="6" fill="#08100c" opacity="0.4" />
      <path d="M26 24 48 58H4Z" fill="#e8dcc0" stroke="#3a2d1c" strokeWidth="2" strokeLinejoin="round" />
      <path d="M26 24 33 58H19Z" fill="#6e5638" />
      <path d="M26 26V3" stroke="#3a2d1c" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M27 2h30l-5 9 5 9H27Z" fill="#b45c4e" stroke="#3a1d17" strokeWidth="1.5" />
      <text x="39" y="16" textAnchor="middle" fontSize="13" fontWeight="700" fill="#fff6e4">{days}d</text>
      <rect x="4" y="61" width="44" height="4" rx="2" fill="#0c1210" />
      <rect x="4" y="61" width={44 * done} height="4" rx="2" fill="#c4a56a" />
    </svg>
  );
}

function PacketShip({ cx, cy, layer, live }: { cx: number; cy: number; layer: number; live: boolean }) {
  const size = TW * 1.15;
  return (
    <img
      src={ART.ship}
      alt=""
      draggable={false}
      className={`pointer-events-none absolute max-w-none object-contain drop-shadow-sm ${live ? "sloop-bob" : ""}`}
      style={{ left: cx - size / 2, top: cy + TH * 0.45 - size, width: size, height: size, zIndex: layer }}
    />
  );
}

function MapButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className="flex size-11 items-center justify-center rounded-[var(--radius-sm)] border border-border bg-bg/88 text-fg"
    >
      {children}
    </button>
  );
}

function StatusBadge({ status, left, top }: { status: ProdStatus; left: number; top: number }) {
  const cls =
    status === "storage-full"
      ? "bg-bad text-fg border-bg/80"
      : status === "missing-input"
        ? "bg-warn text-bg border-bg/80"
        : status === "unstaffed"
          ? "bg-surface text-warn border-warn/80"
          : "bg-surface-2 text-muted border-border-strong";
  return (
    <span
      className={`pointer-events-none absolute flex size-5 items-center justify-center rounded-full border shadow-sm ${cls}`}
      style={{ left, top }}
    >
      {status === "storage-full" ? (
        <PackageX className="size-3" strokeWidth={2.2} />
      ) : status === "missing-input" ? (
        <AlertTriangle className="size-3" strokeWidth={2.2} />
      ) : status === "unstaffed" ? (
        <Users className="size-3" strokeWidth={2.2} />
      ) : (
        <Pause className="size-3" strokeWidth={2.2} />
      )}
    </span>
  );
}
