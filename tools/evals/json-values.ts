// Reading and writing JSON files and telling a JSON object from the other JSON values, for the eval scripts.
// Repository-only; nothing here ships with the plugin.
import { readFileSync, writeFileSync } from 'node:fs';

export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isString(value: unknown): value is string {
  return typeof value === 'string';
}

// A JSON list whose every item passes the guard; an empty list passes.
export function isListOf<T>(
  value: unknown,
  guard: (item: unknown) => item is T,
): value is readonly T[] {
  return Array.isArray(value) && value.every(guard);
}

// A JSON list with at least one item, whose every item passes the guard.
export function isNonEmptyListOf<T>(
  value: unknown,
  guard: (item: unknown) => item is T,
): value is readonly T[] {
  return isListOf(value, guard) && value.length > 0;
}

export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

// Indented by two spaces and ending in a newline, as the eval scripts write every JSON file.
export function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}
