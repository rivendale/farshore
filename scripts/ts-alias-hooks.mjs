import { existsSync, statSync } from "node:fs";
import { dirname, resolve as pathResolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const rootDir = pathResolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = pathResolve(rootDir, "src");

function tryFile(candidate) {
  if (existsSync(candidate) && statSync(candidate).isFile()) {
    return pathToFileURL(candidate).href;
  }
  for (const ext of [".ts", ".tsx", ".mts", ".js", ".mjs"]) {
    const withExt = candidate + ext;
    if (existsSync(withExt) && statSync(withExt).isFile()) {
      return pathToFileURL(withExt).href;
    }
  }
  const indexTs = pathResolve(candidate, "index.ts");
  if (existsSync(indexTs) && statSync(indexTs).isFile()) {
    return pathToFileURL(indexTs).href;
  }
  return null;
}

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const hit = tryFile(pathResolve(srcDir, specifier.slice(2)));
    if (hit) return { url: hit, shortCircuit: true };
  }
  if (
    (specifier.startsWith("./") || specifier.startsWith("../")) &&
    context.parentURL?.startsWith("file://")
  ) {
    const parentDir = dirname(fileURLToPath(context.parentURL));
    if (parentDir === srcDir || parentDir.startsWith(srcDir + sep)) {
      const hit = tryFile(pathResolve(parentDir, specifier));
      if (hit) return { url: hit, shortCircuit: true };
    }
  }
  return nextResolve(specifier, context);
}
