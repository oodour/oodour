import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

// Until the packages are published, the plugin keeps its own copy of the CLI's scripts (AGENTS.md). These files of the
// copy have drifted from the CLI's; every other file both hold must stay the same, so a fix to one reaches the other.
const drifted = [
  'churn.test.ts',
  'churn.ts',
  'command.ts',
  'files.test.ts',
  'files.ts',
  'git.test.ts',
  'history.ts',
  'hotspots.test.ts',
  'hotspots.ts',
  'modules.test.ts',
  'modules.ts',
  'oodour.test.ts',
  'oodour.ts',
];

const root = join(import.meta.dirname, '..');
const plugin = join(root, 'plugins', 'oodour', 'scripts');
const cli = join(root, 'packages', 'cli', 'src');

const shared = readdirSync(plugin)
  .filter((file) => file.endsWith('.ts'))
  .filter((file) => existsSync(join(cli, file)))
  .toSorted();

const sameIn = (file: string): boolean =>
  readFileSync(join(plugin, file), 'utf8') ===
  readFileSync(join(cli, file), 'utf8');

test('every script the plugin and the CLI both hold is the same in both, but for the drifted list', () => {
  assert.deepEqual(
    shared.filter((file) => !sameIn(file)),
    drifted,
  );
});
