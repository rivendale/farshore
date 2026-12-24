/** Checks for values read back from a save, where any field may hold any JSON at all. */

/** Longest a colony's day, or a count kept since landfall, can plausibly run. */
export const LAST_DAY = 1_000_000;

/** A whole number from `min` to `max`. Never true of strings, objects, NaN or null. */
export function isWhole(value: unknown, min: number, max: number): value is number {
  return Number.isInteger(value) && (value as number) >= min && (value as number) <= max;
}

export function wholeOr(value: unknown, min: number, max: number, fallback: number) {
  return isWhole(value, min, max) ? value : fallback;
}

/** A string that names an entry of `table`. Objects are refused before they become keys. */
export function isKeyOf<T extends object>(table: T, value: unknown): value is keyof T & string {
  return typeof value === "string" && Object.hasOwn(table, value);
}

export function textOr<T>(value: unknown, fallback: T): string | T {
  return typeof value === "string" && value ? value : fallback;
}

/** The fields of a plain object, or null for anything else. */
export function fieldsOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}
