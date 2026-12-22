/** Root-relative asset URL. Honors Vite `base` so GitHub Pages (`/farshore/`) still loads art. */
export function asset(path: string) {
  const base = (typeof import.meta.env !== "undefined" ? import.meta.env.BASE_URL : "/") || "/";
  const rel = path.replace(/^\//, "");
  return `${base}${rel}`;
}
