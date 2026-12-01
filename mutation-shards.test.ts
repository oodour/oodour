import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, matchesGlob } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { pluginTargets } from './tools/nx/claude-plugin.ts';

// mutation.yml shares some Stryker configurations out between jobs, each with its own --mutate patterns. Nothing but
// this test keeps those patterns a partition of the configuration's own `mutate` list.

interface Shard {
  readonly target: string;
  readonly project: string;
  /** The Stryker configuration that the job's project runs in its `mutate` target. */
  readonly config: string;
  /** Undefined for a job with no --mutate, which mutates everything its configuration lists. */
  readonly patterns: readonly string[] | undefined;
}

const root = dirname(fileURLToPath(import.meta.url));

function field(value: unknown, key: string): unknown {
  return typeof value === 'object' && value !== null && key in value
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(`${root}/${path}`, 'utf8'));
}

// Read from the projects' own files rather than from Nx, which a test in Stryker's sandbox copy cannot start.
function mutateCommands(): ReadonlyMap<unknown, unknown> {
  const declared = [
    'project.json',
    ...readdirSync(`${root}/packages`).map(
      (folder) => `packages/${folder}/project.json`,
    ),
  ]
    .filter((path) => existsSync(`${root}/${path}`))
    .map((path) => {
      const project = readJson(path);

      return [
        field(project, 'name'),
        field(field(field(project, 'targets'), 'mutate'), 'command'),
      ] as const;
    });
  const inferred = readdirSync(`${root}/plugins`).map((folder) => {
    const name = field(
      readJson(`plugins/${folder}/.claude-plugin/plugin.json`),
      'name',
    );
    const targets =
      typeof name === 'string'
        ? pluginTargets(`plugins/${folder}`, name, [], (path) =>
            existsSync(`${root}/${path}`),
          )
        : {};

    return [name, targets['mutate']?.command] as const;
  });

  return new Map([...declared, ...inferred]);
}

const commands = mutateCommands();

function configOf(project: string): string {
  const command = commands.get(project);
  const config =
    typeof command === 'string'
      ? / run (\S+\.config\.ts)$/.exec(command)?.[1]
      : undefined;

  assert.ok(
    config !== undefined,
    `${project} has a mutate target that runs a Stryker configuration`,
  );

  return config;
}

function shardOf(entry: unknown): Shard | undefined {
  const target = field(entry, 'target');
  const project = field(entry, 'project');
  const mutate = field(entry, 'mutate');

  if (typeof target !== 'string' || typeof project !== 'string') {
    return undefined;
  }

  return {
    target,
    project,
    config: configOf(project),
    patterns: typeof mutate === 'string' ? mutate.split(',') : undefined,
  };
}

function shards(): readonly Shard[] {
  const workflow: unknown = parse(
    readFileSync(`${root}/.github/workflows/mutation.yml`, 'utf8'),
  );
  const include = field(
    field(
      field(field(field(workflow, 'jobs'), 'stryker'), 'strategy'),
      'matrix',
    ),
    'include',
  );

  assert.ok(Array.isArray(include), 'mutation.yml has a matrix of jobs');

  return include.map((entry: unknown) => {
    const shard = shardOf(entry);

    assert.ok(shard, 'each job of mutation.yml names its target and project');

    return shard;
  });
}

// Loaded in a child process without LZ_NODE_TEST_RUNNER: with it set, as in the mutation workflow, a configuration loads
// lz-node-test's mutators, which load only under lz-node-test's own export condition.
function ownPatterns(config: string): readonly string[] {
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => name !== 'LZ_NODE_TEST_RUNNER',
    ),
  );
  const script = `const { default: config } = await import(${JSON.stringify(new URL(config, import.meta.url).href)}); console.log(JSON.stringify(config.mutate));`;
  const mutate: unknown = JSON.parse(
    execFileSync(process.execPath, ['--input-type=module', '--eval', script], {
      cwd: root,
      env,
      encoding: 'utf8',
    }),
  );

  assert.ok(
    Array.isArray(mutate) &&
      mutate.every((pattern) => typeof pattern === 'string'),
    `${config} lists the files it mutates`,
  );

  return mutate;
}

function takes(patterns: readonly string[], file: string): boolean {
  return (
    patterns.some(
      (pattern) => !pattern.startsWith('!') && matchesGlob(file, pattern),
    ) &&
    !patterns.some(
      (pattern) =>
        pattern.startsWith('!') && matchesGlob(file, pattern.slice(1)),
    )
  );
}

// Read from the folders, not from Git: Stryker runs this test in a sandbox copy that Git ignores.
// `.claude` itself is left out: it holds the worktrees, each a whole checkout.
const sources = [
  '.claude/hooks',
  '.claude/mods',
  'packages',
  'plugins',
  'tools',
].flatMap((folder) =>
  readdirSync(`${root}/${folder}`, { recursive: true, encoding: 'utf8' })
    .map((file) => `${folder}/${file.replaceAll('\\', '/')}`)
    .filter(
      (file) =>
        file.endsWith('.ts') &&
        !/\/(?:node_modules|dist|coverage)\//.test(file),
    ),
);

// A file added later must land in a shard too: a name for every first letter, in every folder a shard reads and in a
// folder below it.
function withNewNames(files: readonly string[]): readonly string[] {
  const folders = new Set(files.map((file) => dirname(file)));
  const letters = Array.from({ length: 26 }, (_, index) =>
    String.fromCharCode('a'.charCodeAt(0) + index),
  );
  const made = [...folders].flatMap((folder) =>
    letters.flatMap((letter) => [
      `${folder}/${letter}new.ts`,
      `${folder}/${letter}new.test.ts`,
      `${folder}/sub/${letter}new.ts`,
    ]),
  );

  return [...new Set([...files, ...made])];
}

const jobs = shards();
const byConfig = Map.groupBy(jobs, (shard) => shard.config);

test('mutation.yml shares out at least one configuration', () => {
  assert.ok([...byConfig.values()].some((group) => group.length > 1));
});

test('mutation.yml has a job for every project with a mutate target', () => {
  const withoutJob = [...commands]
    .filter(
      ([project, command]) =>
        typeof command === 'string' &&
        !jobs.some((shard) => shard.project === project),
    )
    .map(([project]) => project);

  assert.deepEqual(withoutJob, []);
});

for (const [config, configShards] of byConfig) {
  test(`every file ${config} mutates lands in exactly one of its jobs, and no other file in any`, () => {
    const own = ownPatterns(config);
    const shardTakes = (shard: Shard, file: string): boolean =>
      takes(shard.patterns ?? own, file);
    const candidates = withNewNames(
      sources.filter(
        (file) =>
          takes(own, file) ||
          configShards.some((shard) => shardTakes(shard, file)),
      ),
    );
    const wrong = candidates.flatMap((file) => {
      const hits = configShards
        .filter((shard) => shardTakes(shard, file))
        .map((shard) => shard.target);
      const expected = takes(own, file) ? 1 : 0;

      return hits.length === expected
        ? []
        : [`${file}: ${hits.length === 0 ? 'no shard' : hits.join(', ')}`];
    });

    assert.ok(
      candidates.some((file) => takes(own, file)),
      `${config} mutates a file that exists`,
    );
    assert.deepEqual(wrong, []);
  });
}
