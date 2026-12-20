import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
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
  slotMinutes,
  slotPace,
  type PlannedRun,
  type RunStatus,
} from './eval-run.ts';

function temp(): string {
  return mkdtempSync(join(tmpdir(), 'eval-run-')).replaceAll('\\', '/');
}

const iteration: Iteration = {
  configs: { with_plugin: '/repo/plugins/oodour', without_plugin: null },
  models: ['claude-opus-5-5'],
  runs: { 'claude-opus-5-5': 2 },
  cases: ['/repo/evals/oodour/demeter-chain'],
};

const evalCase: EvalCase & { readonly id: number } = {
  id: 1,
  name: 'demeter-chain',
  folder: '/repo/evals/oodour/demeter-chain',
  prompt: 'Review this.',
  allowedTools: ['Read', 'Glob', 'Grep', 'Skill'],
  maxTurns: 6,
  timeoutMinutes: 15,
  scaffold: null,
  assertions: [],
};

test('planRuns gives each case, configuration, model and run its run folder and a working copy whose name hides the configuration', () => {
  const plan = planRuns(
    '/it/iteration-1',
    iteration,
    ['demeter-chain'],
    '/work',
  );

  assert.deepEqual(
    [
      plan.map(({ config, run, plugin }) => [config, run, plugin]),
      plan[0]?.runDir,
      plan.every(({ workCopy }) =>
        /^\/work\/iteration-1\/[0-9a-f]{10}$/.test(workCopy),
      ),
      new Set(plan.map(({ workCopy }) => workCopy)).size,
    ],
    [
      [
        ['with_plugin', 1, '/repo/plugins/oodour'],
        ['with_plugin', 2, '/repo/plugins/oodour'],
        ['without_plugin', 1, null],
        ['without_plugin', 2, null],
      ],
      '/it/iteration-1/eval-demeter-chain-claude-opus-5-5/with_plugin/run-1',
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
    '/it/iteration-1',
    iteration,
    ['demeter-chain'],
    '/work',
  );
  const args = (run: PlannedRun | undefined): string[] =>
    run === undefined
      ? []
      : slimArgs('/it/iteration-1', run, evalCase, ['oodour:oodour']);

  assert.deepEqual(args(withPlugin), [
    '--cwd',
    withPlugin?.workCopy,
    '--prompt-file',
    '/it/iteration-1/eval-demeter-chain-claude-opus-5-5/prompt.md',
    '--out',
    '/it/iteration-1/eval-demeter-chain-claude-opus-5-5/with_plugin/run-1/outputs/result.json',
    '--plugin-dir',
    '/repo/plugins/oodour',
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

// Each path Claude Code reads from the working folder of a session, so a scaffold that unpacked one would steer it,
// with the path setup names when it refuses it.
const sessionPaths = [
  ['.claude/skills/s.md', '.claude'],
  ['.mcp.json', '.mcp.json'],
  ['CLAUDE.md', 'CLAUDE.md'],
  ['CLAUDE.local.md', 'CLAUDE.local.md'],
  ['packages/a/CLAUDE.md', 'packages/a/CLAUDE.md'],
  ['docs/claude.md', 'docs/claude.md'],
  ['packages/b/.claude/settings.json', 'packages/b/.claude'],
] as const;

sessionPaths.forEach(([path, named]) => {
  test(`setup refuses a scaffold that writes ${path} into the working copy`, () => {
    const root = temp();
    const plan = planRuns(
      `${root}/iteration-1`,
      iteration,
      ['demeter-chain'],
      `${root}/work`,
    );

    assert.throws(
      () => {
        setup(
          `${root}/iteration-1`,
          [{ ...evalCase, scaffold: 's.sh' }],
          plan,
          (_script, cwd) => {
            mkdirSync(dirname(`${cwd}/${path}`), { recursive: true });
            writeFileSync(`${cwd}/${path}`, '');
          },
        );
      },
      (error: unknown) =>
        error instanceof Error &&
        error.message.includes(` wrote ${join(named)} into `) &&
        error.message.endsWith('which would apply to the session'),
    );
    assert.equal(existsSync(plan[0]?.workCopy ?? root), false);
  });
});

test('setup names every session path a scaffold wrote', () => {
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
        writeFileSync(`${cwd}/.mcp.json`, '');
        writeFileSync(`${cwd}/CLAUDE.md`, '');
      },
    );
  }, /wrote (\.mcp\.json, CLAUDE\.md|CLAUDE\.md, \.mcp\.json) into /);
});

test('setup keeps a scaffold that writes files Claude Code does not read as instructions', () => {
  const root = temp();
  const plan = planRuns(
    `${root}/iteration-1`,
    iteration,
    ['demeter-chain'],
    `${root}/work`,
  );

  setup(
    `${root}/iteration-1`,
    [{ ...evalCase, scaffold: 's.sh' }],
    plan,
    (_script, cwd) => {
      mkdirSync(`${cwd}/docs/claude`, { recursive: true });
      writeFileSync(`${cwd}/docs/NOT-CLAUDE.md`, '');
      writeFileSync(`${cwd}/mcp.json`, '');
    },
  );

  assert.equal(
    plan.every(({ workCopy }) => existsSync(`${workCopy}/docs/NOT-CLAUDE.md`)),
    true,
  );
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

test('a part books 30 minutes while its runs need more than one wave, the worst case of its waves when they fit in less, and one wave when a wave alone passes 30', () => {
  assert.deepEqual(
    [
      slotMinutes(29, 2, 17),
      slotMinutes(3, 2, 17),
      slotMinutes(2, 2, 17),
      slotMinutes(3, 1, 7),
      slotMinutes(5, 3, 40),
      slotMinutes(31, 1, 1),
    ],
    [30, 30, 17, 21, 40, 30],
  );
});

/** Asks the pace once at each clock reading, in milliseconds, and gives back its answers. */
function askAt(
  readings: readonly number[],
  concurrency: number,
  startMinutes: number,
): boolean[] {
  let clock = 0;
  const { canStart } = slotPace(concurrency, startMinutes, () => clock);

  return readings.map((reading) => {
    clock = reading;

    return canStart();
  });
}

test('a slot starts its first wave whatever the clock, then no run after its start window', () => {
  assert.deepEqual(askAt([0, 1, 1], 2, 0), [true, true, false]);
});

test('a slot starts runs up to the last millisecond of its start window, counted from its first start', () => {
  const minute = 60_000;

  assert.deepEqual(askAt([5 * minute, 18 * minute, 18 * minute + 1], 1, 13), [
    true,
    true,
    false,
  ]);
});

test('runAll starts no run once canStart says no, and gives back the runs it did not start', async () => {
  const plan = planRuns(
    '/it/iteration-1',
    iteration,
    ['demeter-chain'],
    '/work',
  );
  let started = 0;

  const { failed, unstarted } = await runAll(
    plan,
    { concurrency: 1, canStart: () => started < 1 },
    () => {
      started += 1;

      return Promise.resolve(0);
    },
    () => undefined,
  );

  assert.deepEqual(
    [started, failed, unstarted.map(({ runDir }) => runDir)],
    [1, [], plan.slice(1).map(({ runDir }) => runDir)],
  );
});

test('runAll runs at most the concurrency at once, reports a line per run and gives back those that did not exit 0', async () => {
  const plan = planRuns(
    '/it/iteration-1',
    iteration,
    ['demeter-chain'],
    '/work',
  );
  const statuses: readonly RunStatus[] = [0, 'limit', 1, 0];
  const lines: string[] = [];
  let running = 0;
  let most = 0;

  const { failed } = await runAll(
    plan,
    { concurrency: 2, canStart: () => true },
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
    [most, [...lines].sort(), [...failed].sort()],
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
  const unchecked = `${root}/unchecked.json`;
  writeFileSync(limited, result("You've hit your weekly limit"));
  writeFileSync(worked, result('Done.'));
  writeFileSync(
    unchecked,
    result("Not run · auto mode's check had no usable answer"),
  );

  assert.deepEqual(
    [
      runStatus(1, limited),
      runStatus(0, worked),
      runStatus(1, worked),
      runStatus(null, `${root}/none.json`),
      runStatus(1, unchecked),
    ],
    ['limit', 0, 1, 1, 'unchecked'],
  );
});

test('planRuns gives each run a working copy of its own even where the parts run together alike', () => {
  const plan = planRuns(
    '/it/iteration-1',
    {
      ...iteration,
      configs: { c: null, bc: null },
      runs: { 'claude-opus-5-5': 1 },
    },
    ['a', 'ab'],
    '/work',
  );

  assert.equal(new Set(plan.map(({ workCopy }) => workCopy)).size, 4);
});

// A plugin folder with the given manifest and a skills folder holding the given folders, each with a SKILL.md or not.
function pluginFolder(
  manifest: unknown,
  skills: Readonly<Record<string, boolean>>,
): string {
  const plugin = temp();
  mkdirSync(`${plugin}/.claude-plugin`);
  writeFileSync(
    `${plugin}/.claude-plugin/plugin.json`,
    JSON.stringify(manifest),
  );
  Object.entries(skills).forEach(([skill, withSkillFile]) => {
    mkdirSync(`${plugin}/skills/${skill}`, { recursive: true });

    if (withSkillFile) {
      writeFileSync(`${plugin}/skills/${skill}/SKILL.md`, '# Skill\n');
    }
  });

  return plugin;
}

test('pluginSkills names only the folders that hold a SKILL.md, in name order, and none without a skills folder', () => {
  assert.deepEqual(
    [
      pluginSkills(
        pluginFolder(
          { name: 'p' },
          { echo: true, delta: true, notes: false, bravo: true, alpha: true },
        ),
      ),
      pluginSkills(pluginFolder({ name: 'p' }, {})),
    ],
    [['p:alpha', 'p:bravo', 'p:delta', 'p:echo'], []],
  );
});

test('pluginSkills refuses a manifest that names no plugin', () => {
  const plugin = pluginFolder({ version: '1.0.0' }, {});

  assert.throws(() => pluginSkills(plugin), {
    message: `${plugin}/.claude-plugin/plugin.json names no plugin`,
  });
});

test('permissionRules gives a listed PowerShell no rule', () => {
  assert.deepEqual(permissionRules(['PowerShell'], []), {
    allow: [],
    deny: ['Agent', 'WebFetch', 'WebSearch', 'Bash'],
  });
});

// The arguments slimArgs gives after the working copy, prompt and output, for a case allowing the given tools.
function argsAfterOutput(
  run: PlannedRun | undefined,
  allowedTools: readonly string[],
): string[] {
  return run === undefined
    ? []
    : slimArgs('/it/iteration-1', run, { ...evalCase, allowedTools }, [
        'p:a',
        'p:b',
      ]).slice(6);
}

const [planWithPlugin, , planWithoutPlugin] = planRuns(
  '/it/iteration-1',
  iteration,
  ['demeter-chain'],
  '/work',
);
const modelAndRules = [
  ...['--model', 'claude-opus-5-5', '--timeout-min', '15'],
  ...['--rules', 'none', '--offline'],
];
const pluginDir = ['--plugin-dir', '/repo/plugins/oodour'];
const severalAllowed = 'Skill(p:a) Skill(p:b) Agent WebFetch WebSearch';
const listed = ['Skill', 'Agent', 'WebFetch', 'WebSearch', 'Bash'];

test('slimArgs leaves out --plugin-dir and --allow when there is nothing to pass', () => {
  assert.deepEqual(
    argsAfterOutput(planWithoutPlugin, ['Read', 'Bash', 'PowerShell']),
    [...modelAndRules, '--deny', 'Agent WebFetch WebSearch'],
  );
});

test('slimArgs joins several rules, denies a single unlisted tool, and leaves out --deny when every tool is listed', () => {
  assert.deepEqual(
    [
      argsAfterOutput(planWithPlugin, listed),
      argsAfterOutput(planWithPlugin, [...listed, 'PowerShell']),
    ],
    [
      [
        ...[...pluginDir, ...modelAndRules, '--allow', severalAllowed],
        ...['--deny', 'PowerShell'],
      ],
      [...pluginDir, ...modelAndRules, '--allow', severalAllowed],
    ],
  );
});

test('setup writes eval folders only for the models a case runs on, scaffolds each run with its own case script, and refuses a run of no case', () => {
  const root = temp();
  const onModel = (caseName: string, model: string): PlannedRun[] =>
    planRuns(
      `${root}/iteration-1`,
      { ...iteration, models: [model], runs: { [model]: 1 } },
      [caseName],
      `${root}/work`,
    );
  const plan = [...onModel('first', 'opus'), ...onModel('second', 'sonnet')];
  const scaffolded: string[] = [];

  setup(
    `${root}/iteration-1`,
    [
      { ...evalCase, name: 'first', scaffold: 'first.sh' },
      { ...evalCase, name: 'second', scaffold: 'second.sh' },
    ],
    plan,
    (script) => {
      scaffolded.push(script);
    },
  );

  assert.deepEqual(
    [
      existsSync(`${root}/iteration-1/eval-first-sonnet`),
      existsSync(`${root}/iteration-1/eval-second-opus`),
      [...new Set(scaffolded)].sort(),
      scaffolded.length,
    ],
    [false, false, ['first.sh', 'second.sh'], 4],
  );
  assert.throws(() => {
    setup(`${root}/iteration-2`, [evalCase], onModel('third', 'opus'), () => {
      return undefined;
    });
  }, /no case named third in the iteration$/);
});

test('setup takes a settings.json at the top of the working copy, which applies to no session', () => {
  const root = temp();
  const plan = planRuns(
    `${root}/iteration-1`,
    iteration,
    ['demeter-chain'],
    `${root}/work`,
  );

  assert.equal(
    setup(
      `${root}/iteration-1`,
      [{ ...evalCase, scaffold: 's.sh' }],
      plan,
      (_script, cwd) => {
        writeFileSync(`${cwd}/settings.json`, '{}');
      },
    ).length,
    4,
  );
});

// The four runs of demeter-chain on Opus, each with a working copy made.
function setUpPlan(): PlannedRun[] {
  const root = temp();
  const plan = planRuns(
    `${root}/iteration-1`,
    iteration,
    ['demeter-chain'],
    `${root}/work`,
  );
  setup(`${root}/iteration-1`, [evalCase], plan, () => undefined);

  return plan;
}

test('pendingRuns names every run that started without a result', () => {
  const plan = setUpPlan();
  const started = plan.slice(0, 2).map(({ runDir }) => runDir);
  started.forEach((runDir) => {
    mkdirSync(`${runDir}/outputs`, { recursive: true });
  });

  assert.throws(() => pendingRuns(plan), {
    message: `these runs started and left no result; start them over with rerun: ${started.join(', ')}`,
  });
});

test('pendingRuns names every run without a working copy and the copy it looked for, even a single one', () => {
  const plan = setUpPlan();
  const refusal = (unscaffolded: readonly PlannedRun[]): string => {
    unscaffolded.forEach(({ workCopy }) => {
      rmSync(workCopy, { recursive: true, force: true });
    });

    try {
      pendingRuns(plan);

      return 'none';
    } catch (error) {
      return error instanceof Error ? error.message : 'not an Error';
    }
  };
  const named = (runs: readonly PlannedRun[]): string =>
    runs.map(({ runDir, workCopy }) => `${runDir} (${workCopy})`).join(', ');
  const message = 'these runs have no working copy; run setup first: ';

  assert.deepEqual(
    [refusal(plan.slice(3)), refusal(plan.slice(2))],
    [`${message}${named(plan.slice(3))}`, `${message}${named(plan.slice(2))}`],
  );
});

test('setAside starts at set-aside-1 in a root that holds none yet', () => {
  const root = temp();
  mkdirSync(`${root}/eval-x/with_plugin/run-1`, { recursive: true });

  setAside(root, [`${root}/eval-x/with_plugin/run-1`]);

  assert.ok(existsSync(`${root}/set-aside-1/eval-x/with_plugin/run-1`));
});
