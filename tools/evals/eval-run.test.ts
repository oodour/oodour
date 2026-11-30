import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { EvalCase } from './eval-cases.ts';
import type { Iteration } from './eval-layout.ts';
import {
  pendingRuns,
  permissionRules,
  planRuns,
  pluginSkills,
  runAll,
  runStatus,
  setAside,
  setup,
  slimArgs,
  type PlannedRun,
  type RunStatus,
} from './eval-run.ts';

function temp(): string {
  return mkdtempSync(join(tmpdir(), 'eval-run-')).replaceAll('\\', '/');
}

const iteration: Iteration = {
  configs: { with_plugin: 'D:/repo/plugins/oodour', without_plugin: null },
  models: ['claude-opus-5-5'],
  runs: { 'claude-opus-5-5': 2 },
  cases: ['D:/repo/evals/oodour/demeter-chain'],
};

const evalCase: EvalCase & { readonly id: number } = {
  id: 1,
  name: 'demeter-chain',
  folder: 'D:/repo/evals/oodour/demeter-chain',
  prompt: 'Review this.',
  allowedTools: ['Read', 'Glob', 'Grep', 'Skill'],
  maxTurns: 6,
  timeoutMinutes: 15,
  scaffold: null,
  assertions: [],
};

test('planRuns gives each case, configuration, model and run its run folder and a working copy whose name hides the configuration', () => {
  const plan = planRuns(
    'D:/it/iteration-1',
    iteration,
    ['demeter-chain'],
    'D:/work',
  );

  assert.deepEqual(
    [
      plan.map(({ config, run, plugin }) => [config, run, plugin]),
      plan[0]?.runDir,
      plan.every(({ workCopy }) =>
        /^D:\/work\/iteration-1\/[0-9a-f]{10}$/.test(workCopy),
      ),
      new Set(plan.map(({ workCopy }) => workCopy)).size,
    ],
    [
      [
        ['with_plugin', 1, 'D:/repo/plugins/oodour'],
        ['with_plugin', 2, 'D:/repo/plugins/oodour'],
        ['without_plugin', 1, null],
        ['without_plugin', 2, null],
      ],
      'D:/it/iteration-1/eval-demeter-chain-claude-opus-5-5/with_plugin/run-1',
      true,
      4,
    ],
  );
});

test('pluginSkills names each skill of the plugin with the plugin name from its manifest', () => {
  assert.deepEqual(pluginSkills('plugins/oodour'), [
    'oodour:oodour',
    'oodour:oodour-audit',
    'oodour:oodour-review',
  ]);
});

test('permissionRules turns Skill into a rule per skill, gives Bash no rule, passes Write on and denies unlisted tools', () => {
  const skills = ['oodour:oodour', 'oodour:oodour-audit'];

  assert.deepEqual(
    [
      permissionRules(['Read', 'Glob', 'Grep', 'Skill'], skills),
      permissionRules(['Read', 'Skill', 'Bash'], skills),
      permissionRules(['Read', 'Skill', 'Agent', 'Write', 'Edit'], []),
    ],
    [
      {
        allow: ['Skill(oodour:oodour)', 'Skill(oodour:oodour-audit)'],
        deny: ['Agent', 'WebFetch', 'WebSearch', 'Bash', 'PowerShell'],
      },
      {
        allow: ['Skill(oodour:oodour)', 'Skill(oodour:oodour-audit)'],
        deny: ['Agent', 'WebFetch', 'WebSearch', 'PowerShell'],
      },
      {
        allow: ['Agent', 'Write', 'Edit'],
        deny: ['WebFetch', 'WebSearch', 'Bash', 'PowerShell'],
      },
    ],
  );
});

test('slimArgs gives run-slim the working copy, prompt, output, plugin, model, timeout and rules, and no plugin for a null config', () => {
  const [withPlugin, , withoutPlugin] = planRuns(
    'D:/it/iteration-1',
    iteration,
    ['demeter-chain'],
    'D:/work',
  );
  const args = (run: PlannedRun | undefined): string[] =>
    run === undefined
      ? []
      : slimArgs('D:/it/iteration-1', run, evalCase, ['oodour:oodour']);

  assert.deepEqual(args(withPlugin), [
    '--cwd',
    withPlugin?.workCopy,
    '--prompt-file',
    'D:/it/iteration-1/eval-demeter-chain-claude-opus-5-5/prompt.md',
    '--out',
    'D:/it/iteration-1/eval-demeter-chain-claude-opus-5-5/with_plugin/run-1/outputs/result.json',
    '--plugin-dir',
    'D:/repo/plugins/oodour',
    '--model',
    'claude-opus-5-5',
    '--timeout-min',
    '15',
    '--rules',
    'none',
    '--offline',
    '--allow',
    'Skill(oodour:oodour)',
    '--deny',
    'Agent WebFetch WebSearch Bash PowerShell',
  ]);
  assert.ok(!args(withoutPlugin).includes('--plugin-dir'));
});

test('setup writes the metadata and prompt, scaffolds each missing working copy once, and keeps those that exist', () => {
  const root = temp();
  const plan = planRuns(
    `${root}/iteration-1`,
    iteration,
    ['demeter-chain'],
    `${root}/work`,
  );
  const scaffolded: string[] = [];
  const withScript = { ...evalCase, scaffold: 'checkout.sh' };
  const record = (script: string, cwd: string): void => {
    scaffolded.push(`${script} ${cwd}`);
  };

  const first = setup(`${root}/iteration-1`, [withScript], plan, record);
  const second = setup(`${root}/iteration-1`, [withScript], plan, record);
  const folder = `${root}/iteration-1/eval-demeter-chain-claude-opus-5-5`;

  assert.deepEqual(
    [first.length, second, scaffolded.length, ...evalFolderFiles(folder)],
    [4, [], 4, 'Review this.\n', demeterChainMetadata],
  );
});

// The prompt and the parsed metadata that setup wrote to an eval folder.
function evalFolderFiles(folder: string): [string, unknown] {
  const metadata: unknown = JSON.parse(
    readFileSync(`${folder}/eval_metadata.json`, 'utf8'),
  );

  return [readFileSync(`${folder}/prompt.md`, 'utf8'), metadata];
}

const demeterChainMetadata = {
  eval_id: 1,
  eval_name: 'demeter-chain',
  prompt: 'Review this.',
  allowed_tools: ['Read', 'Glob', 'Grep', 'Skill'],
  max_turns: 6,
  assertions: [],
};

test('setup refuses a scaffold that writes .claude/settings.json into the working copy', () => {
  const root = temp();
  const plan = planRuns(
    `${root}/iteration-1`,
    iteration,
    ['demeter-chain'],
    `${root}/work`,
  );

  assert.throws(() => {
    setup(
      `${root}/iteration-1`,
      [{ ...evalCase, scaffold: 's.sh' }],
      plan,
      (_script, cwd) => {
        mkdirSync(`${cwd}/.claude`, { recursive: true });
        writeFileSync(`${cwd}/.claude/settings.json`, '{}');
      },
    );
  }, /wrote .*\.claude\/settings\.json/);
});

test('pendingRuns gives the runs without a result, and refuses one that started without a result or has no working copy', () => {
  const root = temp();
  const plan = planRuns(
    `${root}/iteration-1`,
    iteration,
    ['demeter-chain'],
    `${root}/work`,
  );
  const [done, started] = plan;
  setup(`${root}/iteration-1`, [evalCase], plan, () => undefined);

  if (done === undefined || started === undefined) {
    throw new Error('the plan has four runs');
  }

  mkdirSync(`${done.runDir}/outputs`, { recursive: true });
  writeFileSync(`${done.runDir}/outputs/result.json`, '{}');

  assert.deepEqual(pendingRuns(plan).length, 3);

  mkdirSync(`${started.runDir}/outputs`, { recursive: true });

  assert.throws(
    () => pendingRuns(plan),
    /started and left no result; start them over with rerun/,
  );
  assert.throws(
    () =>
      pendingRuns(
        planRuns(
          `${root}/iteration-2`,
          iteration,
          ['demeter-chain'],
          `${root}/elsewhere`,
        ),
      ),
    /no working copy; run setup first/,
  );
});

test('setAside moves the paths into the first free set-aside folder, keeping their place below the root', () => {
  const root = temp();
  mkdirSync(`${root}/set-aside-1`);
  mkdirSync(`${root}/eval-x/with_plugin/run-1`, { recursive: true });

  setAside(root, [`${root}/eval-x/with_plugin/run-1`, `${root}/missing`]);

  assert.deepEqual(
    [
      existsSync(`${root}/eval-x/with_plugin/run-1`),
      existsSync(`${root}/set-aside-2/eval-x/with_plugin/run-1`),
    ],
    [false, true],
  );
});

test('runAll runs at most the concurrency at once, reports a line per run and gives back those that did not exit 0', async () => {
  const plan = planRuns(
    'D:/it/iteration-1',
    iteration,
    ['demeter-chain'],
    'D:/work',
  );
  const statuses: readonly RunStatus[] = [0, 'limit', 1, 0];
  const lines: string[] = [];
  let running = 0;
  let most = 0;

  const failed = await runAll(
    plan,
    2,
    async (run) => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((done) => setTimeout(done, 5));
      running -= 1;

      return statuses[plan.indexOf(run)] ?? 1;
    },
    (line) => {
      lines.push(line);
    },
  );

  assert.deepEqual(
    [most, [...lines].sort(), failed.sort()],
    [
      2,
      plan
        .map((run, index) => `${run.runDir} exit ${String(statuses[index])}`)
        .sort(),
      [plan[1]?.runDir, plan[2]?.runDir].sort(),
    ],
  );
});

test('runStatus reads a usage-limit stop from the output file whatever the exit code, and a missing exit as 1', () => {
  const root = temp();
  const limited = `${root}/limited.json`;
  const worked = `${root}/worked.json`;
  const result = (text: string): string =>
    JSON.stringify({
      stdout: JSON.stringify({ type: 'result', is_error: true, result: text }),
    });
  writeFileSync(limited, result("You've hit your weekly limit"));
  writeFileSync(worked, result('Done.'));

  assert.deepEqual(
    [
      runStatus(1, limited),
      runStatus(0, worked),
      runStatus(1, worked),
      runStatus(null, `${root}/none.json`),
    ],
    ['limit', 0, 1, 1],
  );
});
