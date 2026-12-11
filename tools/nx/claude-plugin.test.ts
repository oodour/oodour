import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { tempDir } from '../temp-dir.ts';
import { test } from 'node:test';
import { muirTestFor } from '@muirjs/madrox-node-test';
import {
  assemble,
  createNodes,
  packedTarballs,
  pluginTargets,
  scriptTargets,
  useCli,
} from './claude-plugin.ts';

function writeTree(
  root: string,
  files: Readonly<Record<string, string>>,
): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}

function readText(root: string, path: string): string {
  return readFileSync(join(root, path), 'utf8');
}

// A plugin, its eval cases with a past result, and an output folder holding a stale file.
function assembleWorkspace(): {
  readonly plugin: string;
  readonly evals: string;
  readonly out: string;
} {
  const workspace = tempDir('assemble-');
  const plugin = join(workspace, 'plugin');
  const evals = join(workspace, 'evals');
  const out = join(workspace, 'out');
  writeTree(plugin, {
    '.claude-plugin/plugin.json': '{}',
    'skills/a/SKILL.md': 'skill',
  });
  writeTree(evals, {
    'case-a/prompt.md': 'prompt',
    'results/run-1/result.json': '{}',
  });
  writeTree(out, { 'stale.md': 'old' });

  return { plugin, evals, out };
}

test('assemble copies the plugin, puts its eval cases under evals/ without past results, and drops stale files', () => {
  const { plugin, evals, out } = assembleWorkspace();

  assemble(plugin, evals, out);

  assert.equal(readText(out, 'skills/a/SKILL.md'), 'skill');
  assert.equal(readText(out, '.claude-plugin/plugin.json'), '{}');
  assert.equal(readText(out, 'evals/case-a/prompt.md'), 'prompt');
  assert.equal(existsSync(join(out, 'evals/results')), false);
  assert.equal(existsSync(join(out, 'stale.md')), false);
});

// An assembled plugin whose scripts still run the command from source, with its own package manifest and lock.
function assembledCopy(): string {
  const out = tempDir('use-cli-');
  writeTree(out, {
    'package.json': '{"dependencies":{"eslint":"10.13.0"}}',
    'package-lock.json': '{}',
    'scripts/trust-gate.ts': 'gate',
    'scripts/command.ts': 'command',
    'scripts/oodour.ts': 'old',
    'scripts/tsconfig.json': '{}',
  });

  return out;
}

test('useCli leaves the trust gate, hands the command to the CLI package and pins the packed tarballs', () => {
  const out = assembledCopy();

  useCli(out, {
    '@oodour/core': 'dist/packages/oodour-core-1.2.3.tgz',
    '@oodour/cli': 'dist/packages/oodour-cli-1.2.3.tgz',
  });

  assert.deepEqual(scriptNames(out), ['oodour.ts', 'trust-gate.ts']);
  assert.equal(readText(out, 'scripts/trust-gate.ts'), 'gate');
  assert.match(
    readText(out, 'scripts/oodour.ts'),
    /await import\('@oodour\/cli'\)/,
  );
  assert.deepEqual(readJsonAt(out, 'package.json'), pinnedManifest('1.2.3'));
  assert.equal(existsSync(join(out, 'package-lock.json')), false);
});

function scriptNames(out: string): string[] {
  return readdirSync(join(out, 'scripts')).sort();
}

function readJsonAt(root: string, path: string): unknown {
  return JSON.parse(readText(root, path));
}

// The package.json useCli writes for tarballs packed at the version.
function pinnedManifest(version: string): unknown {
  return {
    private: true,
    type: 'module',
    dependencies: {
      '@oodour/core': `file:${resolve(`dist/packages/oodour-core-${version}.tgz`)}`,
      '@oodour/cli': `file:${resolve(`dist/packages/oodour-cli-${version}.tgz`)}`,
    },
  };
}

test('packedTarballs names the tarballs npm pack writes for the core and the CLI at their manifest versions', () => {
  const workspace = tempDir('packed-');
  writeTree(workspace, {
    'packages/core/package.json': '{"name":"@oodour/core","version":"0.1.0"}',
    'packages/cli/package.json': '{"name":"@oodour/cli","version":"0.2.0"}',
  });

  assert.deepEqual(packedTarballs(workspace), {
    '@oodour/core': join(workspace, 'dist/packages/oodour-core-0.1.0.tgz'),
    '@oodour/cli': join(workspace, 'dist/packages/oodour-cli-0.2.0.tgz'),
  });
});

test('packedTarballs refuses a manifest without a version', () => {
  const workspace = tempDir('packed-');
  writeTree(workspace, {
    'packages/core/package.json': '{"name":"@oodour/core"}',
    'packages/cli/package.json': '{"name":"@oodour/cli","version":"0.2.0"}',
  });

  assert.throws(
    () => packedTarballs(workspace),
    /names no package and version/,
  );
});

const cli = join(import.meta.dirname, 'claude-plugin.ts');
const noFolders = (): boolean => false;

test('the assemble command assembles the folders it is given', () => {
  const workspace = tempDir('assemble-cli-');
  writeTree(workspace, {
    'plugin/README.md': 'readme',
    'evals/case-a/prompt.md': 'prompt',
  });

  const run = spawnSync(
    process.execPath,
    [cli, 'assemble', 'plugin', 'evals', 'out'],
    { cwd: workspace },
  );

  assert.equal(run.status, 0);
  assert.equal(
    readFileSync(join(workspace, 'out/evals/case-a/prompt.md'), 'utf8'),
    'prompt',
  );
});

test('the use-cli command turns the assembled copy it is given over to the CLI package', () => {
  const workspace = tempDir('use-cli-command-');
  writeTree(workspace, {
    'out/scripts/command.ts': 'command',
    'packages/core/package.json': '{"name":"@oodour/core","version":"0.1.0"}',
    'packages/cli/package.json': '{"name":"@oodour/cli","version":"0.1.0"}',
  });

  const run = spawnSync(process.execPath, [cli, 'use-cli', 'out'], {
    cwd: workspace,
  });

  assert.equal(run.status, 0);
  assert.deepEqual(readdirSync(join(workspace, 'out/scripts')), ['oodour.ts']);
  assert.match(
    readFileSync(join(workspace, 'out/package.json'), 'utf8'),
    /oodour-cli-0\.1\.0\.tgz/,
  );
});

muirTestFor([
  { line: 'assemble plugin' },
  { line: 'assemble plugin evals out extra' },
  { line: 'use-cli' },
  { line: 'use-cli out extra' },
  { line: 'build plugin evals out' },
])(
  'a missing folder, an extra argument or another command ($line) prints the usage and exits 2',
  ({ line }) => {
    const args = line.split(' ');

    const run = spawnSync(process.execPath, [cli, ...args], {
      encoding: 'utf8',
    });

    assert.equal(run.status, 2);
    assert.match(
      run.stderr,
      /usage: node tools\/nx\/claude-plugin\.ts assemble <plugin> <evals> <out>\n {7}node tools\/nx\/claude-plugin\.ts use-cli <assembled plugin>/,
    );
  },
);

test('each plugin manifest becomes a project named after the plugin, with its Markdown files in the overlap check', async () => {
  const workspaceRoot = tempDir('nodes-');
  writeTree(workspaceRoot, {
    'plugins/demo/.claude-plugin/plugin.json': '{ "name": "demo" }',
    'plugins/demo/README.md': 'readme',
    'plugins/demo/skills/a/SKILL.md': 'skill',
    'plugins/demo/z.md': 'last',
    'plugins/demo/LICENSE': 'MIT',
  });
  const [pattern, infer] = createNodes;

  const results = await infer(
    ['plugins/demo/.claude-plugin/plugin.json'],
    undefined,
    {
      workspaceRoot,
      nxJsonConfiguration: {},
    },
  );

  assert.equal(pattern, 'plugins/*/.claude-plugin/plugin.json');
  const project = results[0]?.[1].projects?.['plugins/demo'];
  assert.equal(project?.name, 'demo');
  assert.equal(
    project.targets?.['overlap']?.command,
    'node tools/source-overlap.ts --min-words 6 plugins/demo/README.md plugins/demo/skills/a/SKILL.md plugins/demo/z.md',
  );
});

test("the overlap check also covers each of the plugin's eval case folders that exists", async () => {
  const workspaceRoot = tempDir('nodes-');
  writeTree(workspaceRoot, {
    'plugins/demo/.claude-plugin/plugin.json': '{ "name": "demo" }',
    'plugins/demo/README.md': 'readme',
    'evals/demo/case-a/prompt.md': 'prompt',
    'evals/demo-real/case-b/prompt.md': 'prompt',
  });

  const results = await createNodes[1](
    ['plugins/demo/.claude-plugin/plugin.json'],
    undefined,
    {
      workspaceRoot,
      nxJsonConfiguration: {},
    },
  );

  assert.equal(
    results[0]?.[1].projects?.['plugins/demo']?.targets?.['overlap']?.command,
    'node tools/source-overlap.ts --min-words 6 plugins/demo/README.md evals/demo evals/demo-real',
  );
});

test('an eval case folder that does not exist is left out of the overlap check', () => {
  const { overlap } = pluginTargets(
    'plugins/demo',
    'demo',
    ['plugins/demo/README.md'],
    (folder) => folder === 'evals/demo-real',
  );

  assert.equal(
    overlap?.command,
    'node tools/source-overlap.ts --min-words 6 plugins/demo/README.md evals/demo-real',
  );
});

test("a plugin's scripts are type-checked and linted", () => {
  const targets = scriptTargets('plugins/demo/scripts', []);

  assert.deepEqual(targets['typecheck'], {
    command: 'tsc -p plugins/demo/scripts/tsconfig.json',
  });
  assert.equal(targets['lint']?.command, 'eslint plugins/demo/scripts');
});

test("a plugin's scripts are tested, the tests cached on the scripts, the packages and the Node.js version, after emptying the project's coverage folder", () => {
  const targets = scriptTargets('plugins/demo/scripts', [
    'eslint',
    'typescript',
  ]);

  assert.equal(targets['test']?.executor, 'nx:run-commands');
  assert.deepEqual(targets['test'].options, {
    commands: [
      {
        command: 'node tools/clean-coverage.ts {projectName}',
        forwardAllArgs: false,
      },
      'node --test "plugins/demo/scripts/*.test.ts"',
    ],
    parallel: false,
  });
  assert.equal(targets['test'].cache, true);
  assert.deepEqual(targets['test'].inputs, [
    '{workspaceRoot}/plugins/demo/scripts/**/*',
    '{projectRoot}/package.json',
    'sharedGlobals',
    { externalDependencies: ['eslint', 'typescript'] },
    { runtime: 'node --version' },
  ]);
  assert.equal(targets['test'].outputs, undefined);
});

async function targetsOf(files: Readonly<Record<string, string>>) {
  const workspaceRoot = tempDir('nodes-');
  writeTree(workspaceRoot, {
    'plugins/demo/.claude-plugin/plugin.json': '{ "name": "demo" }',
    ...files,
  });
  const results = await createNodes[1](
    ['plugins/demo/.claude-plugin/plugin.json'],
    undefined,
    {
      workspaceRoot,
      nxJsonConfiguration: {},
    },
  );

  return results[0]?.[1].projects?.['plugins/demo']?.targets ?? {};
}

test("a plugin's scripts are cached on the packages its package.json depends on", async () => {
  const targets = await targetsOf({
    'plugins/demo/package.json':
      '{ "name": "demo", "dependencies": { "left-pad": "1.3.0", "typescript": "6.0.3" } }',
    'plugins/demo/scripts/a.ts': '',
  });

  assert.deepEqual(targets['test']?.inputs?.[3], {
    externalDependencies: ['left-pad', 'typescript'],
  });
});

test("a plugin's scripts are cached on no package when its package.json lists no dependencies", async () => {
  const targets = await targetsOf({
    'plugins/demo/package.json': '{ "name": "demo" }',
    'plugins/demo/scripts/a.ts': '',
  });

  assert.deepEqual(targets['test']?.inputs?.[3], { externalDependencies: [] });
});

test('a plugin without a scripts folder gets no typecheck, lint or test target', async () => {
  const targets = await targetsOf({ 'plugins/demo/README.md': '' });

  assert.deepEqual(
    [targets['typecheck'], targets['lint'], targets['test']],
    [undefined, undefined, undefined],
  );
});

test('a manifest without a name is refused', () => {
  const workspaceRoot = tempDir('nodes-');
  writeTree(workspaceRoot, { 'plugins/demo/.claude-plugin/plugin.json': '{}' });

  assert.throws(
    () =>
      createNodes[1](['plugins/demo/.claude-plugin/plugin.json'], undefined, {
        workspaceRoot,
        nxJsonConfiguration: {},
      }),
    /plugins\/demo\/\.claude-plugin\/plugin\.json names no plugin/,
  );
});

test('a plugin validates strictly with the Claude Code CLI', () => {
  const { validate } = pluginTargets('plugins/demo', 'demo', [], noFolders);

  assert.equal(
    validate?.command,
    'claude plugin validate --strict plugins/demo',
  );
  assert.equal(validate.cache, true);
  assert.deepEqual(validate.inputs, [
    'default',
    { runtime: 'claude --version' },
  ]);
  assert.deepEqual(validate.outputs, []);
});

test("a plugin's scripts are mutated by the workspace's Stryker configuration named after the plugin, never from cache and never beside another run", () => {
  const { mutate } = pluginTargets(
    'plugins/demo',
    'demo',
    [],
    (folder) => folder === 'stryker.demo-scripts.config.ts',
  );

  assert.deepEqual(mutate, {
    command:
      'node --conditions=@oodour/source node_modules/@stryker-mutator/core/bin/stryker.js run stryker.demo-scripts.config.ts',
    cache: false,
    parallelism: false,
  });
});

test('a plugin without a Stryker configuration of its own has no mutate target', () => {
  assert.equal(
    'mutate' in pluginTargets('plugins/demo', 'demo', [], noFolders),
    false,
  );
});

test('every Markdown file of a plugin is checked against the store at the six-word floor, never from cache', () => {
  const { overlap } = pluginTargets(
    'plugins/demo',
    'demo',
    ['plugins/demo/README.md', 'plugins/demo/skills/a/SKILL.md'],
    noFolders,
  );

  assert.equal(
    overlap?.command,
    'node tools/source-overlap.ts --min-words 6 plugins/demo/README.md plugins/demo/skills/a/SKILL.md',
  );
  assert.equal(overlap.cache, false);
});

test('every Markdown file of a plugin is checked for citations, cached on the files and the checker', () => {
  const { citations } = pluginTargets(
    'plugins/demo',
    'demo',
    ['plugins/demo/README.md', 'plugins/demo/z.md'],
    noFolders,
  );

  assert.equal(
    citations?.command,
    'node tools/citations.ts plugins/demo/README.md plugins/demo/z.md',
  );
  assert.equal(citations.cache, true);
  assert.deepEqual(citations.inputs, [
    'default',
    '{workspaceRoot}/tools/citations.ts',
  ]);
  assert.deepEqual(citations.outputs, []);
});

test('pre-eval assembles the plugin and its eval cases outside the distributed plugin, cached on both', () => {
  const preEval = pluginTargets('plugins/demo', 'demo', [], noFolders)[
    'pre-eval'
  ];

  assert.equal(
    preEval?.command,
    'node tools/nx/claude-plugin.ts assemble plugins/demo evals/demo dist/eval/demo',
  );
  assert.equal(preEval.cache, true);
  assert.deepEqual(preEval.inputs, [
    'default',
    '{workspaceRoot}/evals/demo/**/*',
    '!{workspaceRoot}/evals/demo/results/**/*',
    '{workspaceRoot}/tools/nx/claude-plugin.ts',
  ]);
  assert.deepEqual(preEval.outputs, ['{workspaceRoot}/dist/eval/demo']);
});

test('eval runs the assembled copy after pre-eval and is never cached', () => {
  const { eval: evaluate } = pluginTargets(
    'plugins/demo',
    'demo',
    [],
    noFolders,
  );

  assert.equal(
    evaluate?.command,
    'claude plugin eval dist/eval/demo --allow-tools Write Edit',
  );
  assert.deepEqual(evaluate.dependsOn, ['pre-eval']);
  assert.equal(evaluate.cache, false);
});

test('pre-eval-real assembles the plugin with its real-repository cases beside the synthetic suite, cached on both', () => {
  const preEvalReal = pluginTargets('plugins/demo', 'demo', [], noFolders)[
    'pre-eval-real'
  ];

  assert.equal(
    preEvalReal?.command,
    'node tools/nx/claude-plugin.ts assemble plugins/demo evals/demo-real dist/eval/demo-real',
  );
  assert.equal(preEvalReal.cache, true);
  assert.deepEqual(preEvalReal.inputs, [
    'default',
    '{workspaceRoot}/evals/demo-real/**/*',
    '!{workspaceRoot}/evals/demo-real/results/**/*',
    '{workspaceRoot}/tools/nx/claude-plugin.ts',
  ]);
  assert.deepEqual(preEvalReal.outputs, [
    '{workspaceRoot}/dist/eval/demo-real',
  ]);
});

test('eval-real runs the real-repository suite with its scaffold scripts after pre-eval-real, never cached', () => {
  const evalReal = pluginTargets('plugins/demo', 'demo', [], noFolders)[
    'eval-real'
  ];

  assert.equal(
    evalReal?.command,
    'claude plugin eval dist/eval/demo-real --scaffold',
  );
  assert.deepEqual(evalReal.dependsOn, ['pre-eval-real']);
  assert.equal(evalReal.cache, false);
});

test('cli-copy writes a copy of the plugin that calls the packed CLI package, never cached', () => {
  const cliCopy = pluginTargets('plugins/demo', 'demo', [], noFolders)[
    'cli-copy'
  ];
  const options: unknown = cliCopy?.options;

  assert.deepEqual(options, {
    commands: [
      'node tools/nx/claude-plugin.ts assemble plugins/demo evals/demo dist/eval/demo-cli',
      'node tools/nx/claude-plugin.ts use-cli dist/eval/demo-cli',
      'npm install --prefix dist/eval/demo-cli --ignore-scripts --no-audit --no-fund',
    ],
    parallel: false,
  });
  assert.deepEqual(cliCopy?.dependsOn, [
    { projects: ['core', 'cli'], target: 'pack' },
  ]);
  assert.equal(cliCopy.executor, 'nx:run-commands');
  assert.equal(cliCopy.cache, false);
});
