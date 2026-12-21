import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { blind, blindText, main, unblind } from './eval-blind.ts';
import { isRecord } from './json-values.ts';

test('blindText replaces each plugin path, however a call spelled it, and the configuration names', () => {
  const text = [
    'node "D:/wt-x/plugins/oodour/scripts/oodour.ts"',
    '{"command":"node D:\\\\wt-x\\\\plugins\\\\oodour\\\\x.ts"}',
    'node d:\\wt-x\\plugins\\oodour\\y.ts',
    'cd /d/wt-x/plugins/oodour',
    'the with_plugin and without_plugin text',
  ].join('\n');

  assert.equal(
    blindText(
      text,
      ['D:/wt-x/plugins/oodour'],
      ['with_plugin', 'without_plugin'],
    ),
    [
      'node "<plugin>/scripts/oodour.ts"',
      '{"command":"node <plugin>\\\\x.ts"}',
      'node <plugin>\\y.ts',
      'cd <plugin>',
      'the <config> and <config> text',
    ].join('\n'),
  );
});

test('blindText reads a letter and colon as a drive only at the start of a plugin path', () => {
  assert.equal(
    blindText(
      'cd /srv/x:y/oodour; cd /srv//xy/oodour',
      ['/srv/x:y/oodour'],
      [],
    ),
    'cd <plugin>; cd /srv//xy/oodour',
  );
});

const judgedText = 'Judged.';

// A with-only tool_used grader and one judged grader.
const demeterChainMetadata = {
  eval_id: 1,
  eval_name: 'demeter-chain',
  prompt: 'Review this.',
  allowed_tools: ['Read', 'Skill'],
  max_turns: 6,
  assertions: [
    {
      type: 'tool_used',
      name: 'skill-fired',
      text: 'It fired.',
      withOnly: true,
      toolUsed: { tool: 'Skill', inputMatch: null, min: 1, max: null },
    },
    { type: 'llm', name: 'c1', text: judgedText, withOnly: false },
  ],
};

const evalFolderOf = (iteration: string): string =>
  `${iteration}/eval-demeter-chain-sonnet`;

// A further run folder of demeter-chain on Sonnet, with the files grading writes when it is graded.
function addRun(
  iteration: string,
  config: string,
  run: number,
  graded = true,
): string {
  const runDir = `${evalFolderOf(iteration)}/${config}/run-${String(run)}`;
  mkdirSync(`${runDir}/outputs`, { recursive: true });

  if (graded) {
    writeFileSync(
      `${runDir}/outputs/result.json`,
      JSON.stringify({ cwd: '/work/more', ms: 1 }),
    );
    writeFileSync(`${runDir}/outputs/calls.jsonl`, '{}\n');
    writeFileSync(`${runDir}/outputs/final.md`, 'Done.\n');
  }

  return runDir;
}

// An iteration with one graded run of demeter-chain per configuration on Sonnet: one with a plugin, one without.
function gradedIteration(metadata: unknown = demeterChainMetadata): string {
  const iteration = mkdtempSync(join(tmpdir(), 'eval-blind-')).replaceAll(
    '\\',
    '/',
  );
  const plugin = `${iteration}/wt-1/plugins/oodour`;
  writeFileSync(
    `${iteration}/iteration.json`,
    JSON.stringify({
      configs: { with_plugin: { plugin }, without_plugin: { plugin: null } },
      models: ['sonnet'],
      runs: 1,
      cases: ['evals/oodour/demeter-chain'],
    }),
  );
  const evalFolder = `${iteration}/eval-demeter-chain-sonnet`;
  mkdirSync(evalFolder, { recursive: true });
  writeFileSync(`${evalFolder}/eval_metadata.json`, JSON.stringify(metadata));
  ['with_plugin', 'without_plugin'].forEach((config, index) => {
    const outputs = `${evalFolder}/${config}/run-1/outputs`;
    mkdirSync(outputs, { recursive: true });
    writeFileSync(
      `${outputs}/result.json`,
      JSON.stringify({ cwd: `/work/it-${String(index)}`, ms: 1 }),
    );
    writeFileSync(`${outputs}/calls.jsonl`, `{"input":"${plugin}/x.ts"}\n`);
    writeFileSync(`${outputs}/final.md`, `Done by ${config}.\n`);
  });

  return iteration;
}

// The text of every file blind wrote for each letter.
function blindTexts(judgeFolder: string, letters: readonly string[]): string[] {
  return letters.flatMap((letter) =>
    ['calls.jsonl', 'final.md', 'run.json', 'eval_metadata.json'].map((file) =>
      readFileSync(`${judgeFolder}/${letter}/${file}`, 'utf8'),
    ),
  );
}

function keyEntries(keyFile: string): [string, unknown][] {
  const key: unknown = JSON.parse(readFileSync(keyFile, 'utf8'));

  return isRecord(key) ? Object.entries(key) : [];
}

test('blind gives the judge each run under a letter with its calls, report, metadata and working copy, and no configuration', () => {
  const iteration = gradedIteration();

  blind(iteration, 'demeter-chain', 1, []);

  const judgeFolder = `${iteration}/judge-demeter-chain-1`;
  const letters = readdirSync(judgeFolder).sort();
  const texts = blindTexts(judgeFolder, letters);
  const keyed = keyEntries(`${iteration}/judge-demeter-chain-1.key.json`);
  const runJson = (letter: string): unknown =>
    JSON.parse(readFileSync(`${judgeFolder}/${letter}/run.json`, 'utf8'));
  const workingCopy = (runDir: unknown): string =>
    `/work/it-${String(runDir).includes('without_plugin') ? '1' : '0'}`;

  assert.deepEqual(
    [
      letters,
      texts.filter((text) => /with_plugin|without_plugin|wt-1/.test(text)),
      texts.filter((text) => text.includes('<plugin>/x.ts')).length,
      keyed.map(([letter]) => runJson(letter)),
    ],
    [
      ['a', 'b'],
      [],
      2,
      keyed.map(([, runDir]) => ({
        model: 'sonnet',
        workingCopy: workingCopy(runDir),
      })),
    ],
  );
});

test('blind refuses a judge other than 1, 2 or 3, ungraded runs, a case without runs, and a judge folder made before', () => {
  const iteration = gradedIteration();
  const ungraded = ['run-2', 'run-3'].map(
    (run) => `${iteration}/eval-demeter-chain-sonnet/with_plugin/${run}`,
  );
  ungraded.forEach((runDir) => {
    mkdirSync(`${runDir}/outputs`, { recursive: true });
  });
  blind(iteration, 'demeter-chain', 1, [
    `${iteration}/eval-demeter-chain-sonnet/without_plugin/run-1`,
  ]);

  [0, 1.5, 4].forEach((judge) => {
    assert.throws(
      () => {
        blind(iteration, 'demeter-chain', judge, []);
      },
      new RegExp(`the judge is 1, 2 or 3, not ${String(judge)}`),
    );
  });
  assert.throws(() => {
    blind(iteration, 'demeter-chain', 2, ungraded);
  }, /grade these runs with eval-grade.ts first: \S*run-2, \S*run-3$/);
  assert.throws(() => {
    blind(iteration, 'other-case', 2, []);
  }, /grade these runs with eval-grade.ts first: no runs of other-case$/);
  assert.throws(() => {
    blind(iteration, 'demeter-chain', 1, []);
  }, /judge-demeter-chain-1 exists/);
});

const verdicts = JSON.stringify([
  { text: judgedText, passed: true, evidence: 'call 1' },
]);

test('unblind copies each letter verdicts back to its run as that judge verdict file, and refuses a missing one', () => {
  const iteration = gradedIteration();
  blind(iteration, 'demeter-chain', 2, [
    `${iteration}/eval-demeter-chain-sonnet/without_plugin/run-1`,
  ]);

  assert.throws(() => {
    unblind(iteration, 'demeter-chain', 2);
  }, /no llm-grades.json/);

  writeFileSync(
    `${iteration}/judge-demeter-chain-2/a/llm-grades.json`,
    verdicts,
  );
  unblind(iteration, 'demeter-chain', 2);

  assert.deepEqual(
    [
      readFileSync(
        `${iteration}/eval-demeter-chain-sonnet/without_plugin/run-1/llm-grades-2.json`,
        'utf8',
      ),
      existsSync(
        `${iteration}/eval-demeter-chain-sonnet/with_plugin/run-1/llm-grades-2.json`,
      ),
    ],
    [verdicts, false],
  );
});

test('unblind refuses verdicts whose texts are not exactly the llm graders, so none goes unjudged', () => {
  const iteration = gradedIteration();
  blind(iteration, 'demeter-chain', 1, [
    `${iteration}/eval-demeter-chain-sonnet/with_plugin/run-1`,
  ]);
  writeFileSync(
    `${iteration}/judge-demeter-chain-1/a/llm-grades.json`,
    JSON.stringify([
      { text: 'Judged', passed: true, evidence: 'call 1' },
      { text: 'It fired.', passed: true, evidence: 'call 1' },
    ]),
  );

  assert.throws(() => {
    unblind(iteration, 'demeter-chain', 1);
  }, /a: the verdicts are not the judged assertions/);
});

test('unblind refuses a key that is empty or maps a letter to no run', () => {
  const iteration = gradedIteration();
  const runDir = `${iteration}/eval-demeter-chain-sonnet/with_plugin/run-1`;
  blind(iteration, 'demeter-chain', 1, [runDir]);
  writeFileSync(
    `${iteration}/judge-demeter-chain-1/a/llm-grades.json`,
    verdicts,
  );
  const refusals = [{}, { a: runDir, b: 2 }].filter((key) => {
    writeFileSync(
      `${iteration}/judge-demeter-chain-1.key.json`,
      JSON.stringify(key),
    );

    try {
      unblind(iteration, 'demeter-chain', 1);

      return false;
    } catch (error) {
      return (
        error instanceof Error &&
        error.message.endsWith(
          'judge-demeter-chain-1.key.json is not a letter-to-run key',
        )
      );
    }
  });

  assert.equal(refusals.length, 2);
});

// The iteration's with-plugin run-1 and further graded runs, `count` in all.
function manyRuns(iteration: string, count: number): string[] {
  return Array.from({ length: count }, (_, index) =>
    addRun(iteration, 'with_plugin', index + 1),
  );
}

test('blind letters up to 26 runs in an order of its own, for any of the three judges', () => {
  const iteration = gradedIteration();
  const runDirs = manyRuns(iteration, 26);

  blind(iteration, 'demeter-chain', 3, runDirs);

  const keyed = keyEntries(`${iteration}/judge-demeter-chain-3.key.json`);

  assert.deepEqual(
    [
      keyed.map(([letter]) => letter).join(''),
      keyed.map(([, runDir]) => runDir).sort(),
      keyed.some(([, runDir], index) => runDir !== runDirs[index]),
    ],
    ['abcdefghijklmnopqrstuvwxyz', [...runDirs].sort(), true],
  );
});

test('blind refuses more than 26 runs at once', () => {
  const iteration = gradedIteration();

  assert.throws(() => {
    blind(iteration, 'demeter-chain', 1, manyRuns(iteration, 27));
  }, /blind takes at most 26 runs at once, not 27$/);
});

test('blind refuses a single ungraded run, and lists the ungraded runs of the case in name order', () => {
  const iteration = gradedIteration();
  const ungraded = [2, 3, 4, 5].flatMap((run) =>
    ['without_plugin', 'with_plugin'].map((config) =>
      addRun(iteration, config, run, false),
    ),
  );

  assert.throws(() => {
    blind(iteration, 'demeter-chain', 1, [ungraded[0] ?? '']);
  }, /first: \S*without_plugin\/run-2$/);
  assert.throws(
    () => {
      blind(iteration, 'demeter-chain', 1, []);
    },
    (error) =>
      error instanceof Error &&
      error.message ===
        `grade these runs with eval-grade.ts first: ${[...ungraded].sort().join(', ')}`,
  );
});

// A blinded judge-2 folder for both runs of the case, with the given verdict files written for letters a and b.
function blindedBoth(
  metadata: unknown,
  verdictsOf: Readonly<Record<string, string>>,
): string {
  const iteration = gradedIteration(metadata);
  blind(iteration, 'demeter-chain', 2, []);
  Object.entries(verdictsOf).forEach(([letter, text]) => {
    writeFileSync(
      `${iteration}/judge-demeter-chain-2/${letter}/llm-grades.json`,
      text,
    );
  });

  return iteration;
}

test('unblind names every letter that has no verdicts, and every letter whose verdicts do not match', () => {
  const missing = blindedBoth(demeterChainMetadata, {});
  const unmatched = blindedBoth(demeterChainMetadata, { a: '[]', b: '[]' });

  assert.throws(() => {
    unblind(missing, 'demeter-chain', 2);
  }, /no llm-grades\.json for a, b in \S*judge-demeter-chain-2$/);
  assert.throws(() => {
    unblind(unmatched, 'demeter-chain', 2);
  }, /: a, b: the verdicts are not the judged assertions/);
});

test('unblind takes the verdicts in any order and passes over entries without a text', () => {
  const twoJudged = {
    ...demeterChainMetadata,
    assertions: [
      ...demeterChainMetadata.assertions,
      { type: 'llm', name: 'c2', text: 'Also judged.', withOnly: false },
    ],
  };
  const reversed = JSON.stringify([
    'a remark',
    { text: 'Also judged.', passed: true, evidence: 'call 2' },
    { text: judgedText, passed: true, evidence: 'call 1' },
  ]);
  const iteration = blindedBoth(twoJudged, { a: reversed, b: reversed });

  unblind(iteration, 'demeter-chain', 2);

  assert.equal(
    readFileSync(
      `${evalFolderOf(iteration)}/with_plugin/run-1/llm-grades-2.json`,
      'utf8',
    ),
    reversed,
  );
});

const toBackslashes = (path: string): string => path.replaceAll('/', '\\');

test('main blinds and unblinds with the paths given in backslashes', () => {
  const iteration = gradedIteration();
  const runDir = `${evalFolderOf(iteration)}/with_plugin/run-1`;

  main([
    'blind',
    toBackslashes(iteration),
    'demeter-chain',
    '1',
    toBackslashes(runDir),
  ]);
  writeFileSync(
    `${iteration}/judge-demeter-chain-1/a/llm-grades.json`,
    verdicts,
  );
  main(['unblind', toBackslashes(iteration), 'demeter-chain', '1']);

  assert.deepEqual(
    [
      keyEntries(`${iteration}/judge-demeter-chain-1.key.json`),
      readFileSync(`${runDir}/llm-grades.json`, 'utf8'),
    ],
    [[['a', runDir]], verdicts],
  );
});

test('main refuses a missing case or judge, an unknown command, and run folders for unblind', () => {
  const iteration = gradedIteration();
  const usage =
    /^Error: usage: eval-blind\.ts blind\|unblind <iteration dir> <case> <judge 1\|2\|3> \[run dir\.\.\.\]$/;

  [
    [],
    ['blind', iteration],
    ['blind', iteration, 'demeter-chain'],
    ['judge', iteration, 'demeter-chain', '1'],
    ['unblind', iteration, 'demeter-chain', '1', `${iteration}/x`],
  ].forEach((args) => {
    assert.throws(() => {
      main(args);
    }, usage);
  });
});
