import type { IslandId } from "@/game/types";

/**
 * Where things are on the painted chart (public/game/scenes/chart.jpg, 1200x1600), in the
 * painting's own pixels. Every marker, lane and patch of mist is projected from here, so
 * they stay on the painted islands at any size.
 */
const PAINT = { w: 1200, h: 1600 };

export type DestId = IslandId | "europe";

export const CHART: Record<DestId, { x: number; y: number; rx: number; ry: number }> = {
  haven: { x: 335, y: 978, rx: 82, ry: 76 },
  kaneska: { x: 598, y: 716, rx: 186, ry: 112 },
  iron: { x: 325, y: 422, rx: 148, ry: 124 },
  cinder: { x: 772, y: 1190, rx: 256, ry: 216 },
  europe: { x: 965, y: 288, rx: 110, ry: 110 },
};

export const PORTS = Object.keys(CHART) as DestId[];

/** The part of the painting that must stay in view: the ports and their captions. */
const KEEP = { x0: 140, y0: 150, x1: 1110, y1: 1500 };
const KEEP_TURNED = { x0: 130, y0: 140, x1: 1460, y1: 1170 };

export type ChartFrame = {
  turned: boolean;
  scale: number;
  left: number;
  top: number;
  width: number;
  height: number;
};

/** Fit the ports into a w by h view. A wide view turns the chart a quarter, east stays right. */
export function chartFrame(w: number, h: number): ChartFrame {
  const turned = w > h * 1.1;
  const keep = turned ? KEEP_TURNED : KEEP;
  const kw = keep.x1 - keep.x0;
  const kh = keep.y1 - keep.y0;
  const scale = Math.min(w / kw, h / kh);
  return {
    turned,
    scale,
    left: (w - kw * scale) / 2 - keep.x0 * scale,
    top: (h - kh * scale) / 2 - keep.y0 * scale,
    width: PAINT.w * scale,
    height: PAINT.h * scale,
  };
}

/** A port's centre and painted radii, in view pixels. */
export function chartSpot(frame: ChartFrame, id: DestId) {
  const p = CHART[id];
  const { turned, scale, left, top } = frame;
  return {
    x: left + (turned ? PAINT.h - p.y : p.x) * scale,
    y: top + (turned ? p.x : p.y) * scale,
    rx: (turned ? p.ry : p.rx) * scale,
    ry: (turned ? p.rx : p.ry) * scale,
  };
}
