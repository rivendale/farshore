import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

test("libertyPercent returns 0 when nobody is housed", () => {
  const src = readFileSync(join(root, "src/game/data/catalog.ts"), "utf8");
  const start = src.indexOf("export function libertyPercent");
  assert.ok(start >= 0, "libertyPercent missing");
  const body = src.slice(start, src.indexOf("export function", start + 10));
  assert.match(body, /const pop = totalPop\(state\);/);
  assert.match(body, /if \(pop <= 0\) return 0;/);
  assert.doesNotMatch(body, /Math\.max\(1,\s*totalPop\(state\)\)/);
});
