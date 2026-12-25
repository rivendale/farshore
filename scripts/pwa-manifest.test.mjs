import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = join(root, "public");

describe("PWA web manifest", () => {
  it("parses cleanly, matches pages-shell metadata, and references existing icons", () => {
    const manifestPath = join(publicDir, "site.webmanifest");
    assert.ok(existsSync(manifestPath), "public/site.webmanifest must exist");

    const shellSrc = readFileSync(join(root, "scripts", "pages-shell.mjs"), "utf8");
    assert.match(shellSrc, /const BASE = "\/";/);
    const titleMatch = shellSrc.match(/<title>([^<]+)<\/title>/);
    assert.ok(titleMatch, "pages-shell must declare <title>");
    const themeMatch = shellSrc.match(/<meta name="theme-color" content="([^"]+)">/);
    assert.ok(themeMatch, "pages-shell must declare <meta name=\"theme-color\">");
    assert.match(shellSrc, /<link rel="manifest" href="\$\{BASE\}site\.webmanifest">/);

    const staticPagesSrc = readFileSync(join(root, "scripts", "static-pages.mjs"), "utf8");
    assert.match(staticPagesSrc, /"\.webmanifest":\s*"application\/manifest\+json"/);

    const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
    assert.equal(manifest.name, titleMatch[1]);
    assert.equal(manifest.short_name, titleMatch[1]);
    assert.equal(manifest.theme_color, themeMatch[1]);
    assert.equal(manifest.background_color, themeMatch[1]);
    assert.equal(manifest.display, "standalone");
    assert.equal(manifest.start_url, "/");
    assert.equal(manifest.scope, "/");
    assert.ok(Array.isArray(manifest.icons) && manifest.icons.length > 0, "manifest must list icons");

    for (const icon of manifest.icons) {
      assert.equal(typeof icon.src, "string");
      assert.ok(icon.src.startsWith("/"), `icon src should be root-relative: ${icon.src}`);
      const rel = icon.src.replace(/^\/+/, "");
      assert.ok(existsSync(join(publicDir, rel)), `icon missing in ${publicDir}: ${rel}`);
    }
  });
});
