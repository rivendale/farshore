#!/usr/bin/env node
/**
 * GitHub Pages is static. TanStack Start + Nitro's github_pages preset does not
 * emit a usable HTML shell (empty `index`, then a rolldown SSR crash). After
 * the client bundle lands, write index.html + 404.html that boot the SPA.
 */
import { cp, mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";

// Served from the root of farshore.icf.games; keep in step with vite.config.ts base.
const BASE = "/";
const SRC_CANDIDATES = ["dist/client", ".output/public"];
const DEST = ".output/public";

function pick(files, prefix, suffix) {
  return files.find((f) => f.startsWith(prefix) && f.endsWith(suffix));
}

async function assetsDir(root) {
  try {
    const files = await readdir(join(root, "assets"));
    const js = pick(files, "index-", ".js");
    if (!js) return null;
    return { root, js, css: pick(files, "styles-", ".css") };
  } catch {
    return null;
  }
}

function shell({ js, css }) {
  const cssLink = css
    ? `  <link rel="stylesheet" href="${BASE}assets/${css}">\n`
    : "";
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#0c1210">
  <meta name="description" content="You found the colony. You build the chains. You win your independence.">
  <title>Farshore</title>
  <meta property="og:type" content="website">
  <meta property="og:title" content="Farshore">
  <meta property="og:description" content="You found the colony. You build the chains. You win your independence.">
  <meta property="og:url" content="https://farshore.icf.games/">
  <meta property="og:image" content="https://farshore.icf.games/og-card.jpg">
  <meta property="og:image:width" content="1200">
  <meta property="og:image:height" content="630">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="Farshore">
  <meta name="twitter:description" content="You found the colony. You build the chains. You win your independence.">
  <meta name="twitter:image" content="https://farshore.icf.games/og-card.jpg">
  <link rel="icon" type="image/svg+xml" href="${BASE}favicon.svg">
  <link rel="manifest" href="${BASE}site.webmanifest">
${cssLink}  <link rel="stylesheet" href="${BASE}fonts/fonts.css">
</head>
<body>
  <footer class="static-legal-shell" style="position:fixed;inset:auto 0 0;padding:8px 16px;font:12px/1.4 system-ui,sans-serif;color:#8a948e;text-align:center;opacity:0.75">
    <a href="https://icf.games/privacy" style="color:inherit">Privacy</a>
    · <a href="https://icf.games/tos" style="color:inherit">Terms</a>
    · <a href="mailto:nick@icf.games" style="color:inherit">Contact</a>
  </footer>
  <script type="module" src="${BASE}assets/${js}"></script>
</body>
</html>
`;
}

const found = [];
for (const dir of SRC_CANDIDATES) {
  const hit = await assetsDir(dir);
  if (hit) found.push(hit);
}
if (!found.length) {
  throw new Error("pages-shell: no client bundle in dist/client or .output/public");
}
const src = found[0];
const html = shell(src);

if (src.root !== DEST) {
  await rm(DEST, { recursive: true, force: true });
  await mkdir(DEST, { recursive: true });
  await cp(src.root, DEST, { recursive: true });
}

await writeFile(join(DEST, "index.html"), html);
await writeFile(join(DEST, "404.html"), html);
await writeFile(join(DEST, ".nojekyll"), "");
console.log(`pages-shell: wrote ${DEST}/index.html → ${BASE}assets/${src.js}`);
