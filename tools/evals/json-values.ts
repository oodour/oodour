// Reading and writing JSON files and telling a JSON object from the other JSON values, for the eval scripts.
// Repository-only; nothing here ships with the plugin.
import { readFileSync, writeFileSync } from 'node:fs';

export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8'));
}

// Indented by two spaces and ending in a newline, as the eval scripts write every JSON file.
export function writeJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}
