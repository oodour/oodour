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
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { frontMatter, parseGrader, readCase } from './eval-cases.ts';

function caseFolder(
  files: Readonly<Record<string, string>>,
  name = 'audit-measured',
): string {
  const folder = join(mkdtempSync(join(tmpdir(), 'eval-cases-')), name);
  mkdirSync(join(folder, 'graders'), { recursive: true });
  Object.entries(files).forEach(([name, text]) => {
    writeFileSync(join(folder, name), text);
  });

  return folder;
}

test('frontMatter splits the YAML mapping from the trimmed body, and refuses a file without one', () => {
  assert.deepEqual(frontMatter('---\na: 1\n---\n\nBody.\n', 'f.md'), {
    data: { a: 1 },
    body: 'Body.',
  });
  assert.throws(
    () => frontMatter('Body.', 'f.md'),
    /f.md has no YAML front matter/,
  );
  assert.throws(() => frontMatter('---\n- a\n---\nB', 'f.md'), /not a mapping/);
});

function toolUsedGrader(front: string): ReturnType<typeof parseGrader> {
  return parseGrader(
    'graders/g.md',
    `---\ntype: tool_used\n${front}\n---\n\nIt ran.\n`,
  );
}

// The grader g.md, whose body is "It ran.", with its arm and tool_used check.
function ranGrader(
  withOnly: boolean,
  toolUsed: NonNullable<ReturnType<typeof parseGrader>['toolUsed']>,
): ReturnType<typeof parseGrader> {
  return { type: 'tool_used', name: 'g', text: 'It ran.', withOnly, toolUsed };
}

test('a tool_used grader takes its tool, input pattern, bounds from 1 with no maximum by default, and its arm', () => {
  assert.deepEqual(
    [
      toolUsedGrader(
        "tool: Bash\ninput_match: 'oodour\\.ts\\\\?\"? hotspots -- '\narm: with-only",
      ),
      toolUsedGrader('tool: Agent\nmin: 0\nmax: 0\narm: both'),
      toolUsedGrader('tool: Skill'),
      toolUsedGrader('tool: Read'),
    ],
    [
      ranGrader(true, {
        tool: 'Bash',
        inputMatch: 'oodour\\.ts\\\\?"? hotspots -- ',
        min: 1,
        max: null,
      }),
      ranGrader(false, { tool: 'Agent', inputMatch: null, min: 0, max: 0 }),
      ranGrader(true, { tool: 'Skill', inputMatch: null, min: 1, max: null }),
      ranGrader(false, { tool: 'Read', inputMatch: null, min: 1, max: null }),
    ],
  );
});

test('an llm grader is judged on its body; an unknown type, a missing tool or a bad arm or bound refuses', () => {
  assert.deepEqual(
    parseGrader('graders/c1.md', '---\ntype: llm\n---\n\nPASS if: x.\n'),
    {
      type: 'llm',
      name: 'c1',
      text: 'PASS if: x.',
      withOnly: false,
      toolUsed: null,
    },
  );

  const refusals = [
    'type: regex',
    'type: tool_used',
    "type: tool_used\ntool: ''",
    'type: tool_used\ntool: Read\narm: sometimes',
    'type: tool_used\ntool: Read\nmin: -1',
    'type: tool_used\ntool: Read\nmax: 1.5',
    'type: tool_used\ntool: Read\ninput_match: 3',
  ].map((front) => {
    try {
      parseGrader('g.md', `---\n${front}\n---\nB`);

      return 'accepted';
    } catch (error) {
      return error instanceof Error ? error.message : 'not an Error';
    }
  });

  assert.deepEqual(refusals, [
    'g.md: type must be tool_used, llm or check',
    'g.md: a tool_used grader needs a tool',
    'g.md: a tool_used grader needs a tool',
    'g.md: arm must be with-only or both',
    'g.md: min must be a whole number of at least 0',
    'g.md: max must be a whole number of at least 0',
    'g.md: input_match must be a string',
  ]);
});

test('a check grader takes the command it runs in the work copy, and counts for both arms unless with-only', () => {
  assert.deepEqual(
    [
      parseGrader(
        'evals/oodour-change/c/graders/tests-pass.md',
        '---\ntype: check\ncommand: [node, --test]\n---\n\nThe tests pass.\n',
      ),
      parseGrader(
        'evals/oodour-change/c/graders/tests-pass.md',
        '---\ntype: check\ncommand: [npm, test]\narm: with-only\n---\n\nThe tests pass.\n',
      ),
    ],
    [
      {
        type: 'check',
        name: 'tests-pass',
        text: 'The tests pass.',
        withOnly: false,
        toolUsed: null,
        command: ['node', '--test'],
      },
      {
        type: 'check',
        name: 'tests-pass',
        text: 'The tests pass.',
        withOnly: true,
        toolUsed: null,
        command: ['npm', 'test'],
      },
    ],
  );
});

test('no change case scaffold fetches code, since its checks run on the host', () => {
  const suite = join(import.meta.dirname, '..', '..', 'evals', 'oodour-change');
  const fetching = readdirSync(suite)
    .map((name) => join(suite, name, 'scaffold.sh'))
    .filter(
      (script) =>
        existsSync(script) &&
        /\b(?:curl|wget|git)\b/.test(readFileSync(script, 'utf8')),
    );

  assert.deepEqual(fetching, []);
});

test('a check grader outside the oodour-change suite refuses, since its scaffold may hold code from elsewhere', () => {
  assert.throws(
    () =>
      parseGrader(
        'evals/oodour-real/c/graders/tests-pass.md',
        '---\ntype: check\ncommand: [node, --test]\n---\n\nThe tests pass.\n',
      ),
    {
      message:
        'evals/oodour-real/c/graders/tests-pass.md: a check grader runs on the host, so only a case in evals/oodour-change/ may hold one',
    },
  );
});

test('a check grader without a command, or with an empty one or one that is not all strings, refuses', () => {
  const messages = [
    '',
    'command: []',
    'command: node --test',
    'command: [node, 3]',
  ].map((front) => {
    try {
      parseGrader('g.md', `---\ntype: check\n${front}\n---\nB`);

      return 'parsed';
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
  });

  assert.deepEqual(
    messages,
    Array(4).fill('g.md: a check grader needs a command, a list of strings'),
  );
});

test('frontMatter needs the opening fence at the start and takes a closing fence at the end of the file', () => {
  assert.deepEqual(frontMatter('---\na: 1\n---', 'f.md'), {
    data: { a: 1 },
    body: '',
  });
  assert.throws(
    () => frontMatter('Intro.\n---\na: 1\n---\nB', 'f.md'),
    /f.md has no YAML front matter/,
  );
});

test('readCase reads the prompt body, tools, turns, timeout, scaffold script and graders in file order', () => {
  const folder = caseFolder({
    'prompt.md':
      '---\nmax_turns: 25\ntimeout_seconds: 600\nallowed_tools: [Read, Skill, Bash]\n---\n\nAudit it.\n',
    'case.yaml':
      "schema_version: '1.1'\ncontext:\n  scaffold_script: checkout.sh\n",
    'graders/skill-fired.md': '---\ntype: tool_used\ntool: Skill\n---\nFired.',
    'graders/c1.md': '---\ntype: llm\n---\nPASS if: y.',
  });

  const read = readCase(folder);

  assert.deepEqual(
    [
      read.name,
      read.prompt,
      read.allowedTools,
      read.maxTurns,
      read.timeoutMinutes,
      read.scaffold,
      read.assertions.map(({ name }) => name),
    ],
    [
      'audit-measured',
      'Audit it.',
      ['Read', 'Skill', 'Bash'],
      25,
      10,
      `${folder.replaceAll('\\', '/')}/checkout.sh`,
      ['c1', 'skill-fired'],
    ],
  );
});

test('a case without case.yaml or timeout_seconds has no scaffold and the 15-minute default', () => {
  const read = readCase(
    caseFolder({
      'prompt.md': '---\nmax_turns: 6\nallowed_tools: [Read]\n---\nHi.',
      'graders/c1.md': '---\ntype: llm\n---\nPASS if: y.',
    }),
  );

  assert.deepEqual([read.scaffold, read.timeoutMinutes], [null, 15]);
});

test('readCase gives a folder and scaffold path with forward slashes, and a case.yaml without a script no scaffold', () => {
  const folder = caseFolder(
    {
      'prompt.md': '---\ntimeout_seconds: 1\nallowed_tools: []\n---\nHi.',
      'case.yaml': 'context:\n  scaffold_script: scripts\\checkout.sh\n',
      'graders/c1.md': '---\ntype: llm\n---\nPASS if: y.',
    },
    'suite\\audit-measured',
  );
  const withoutScript = caseFolder({
    'prompt.md': '---\nallowed_tools: []\n---\nHi.',
    'case.yaml': "schema_version: '1.1'\n",
    'graders/c1.md': '---\ntype: llm\n---\nPASS if: y.',
  });

  const read = readCase(folder);
  const slashed = folder.replaceAll('\\', '/');

  assert.deepEqual(
    [
      read.folder,
      read.scaffold,
      read.timeoutMinutes,
      readCase(withoutScript).scaffold,
    ],
    [slashed, `${slashed}/scripts/checkout.sh`, 1 / 60, null],
  );
});

test('readCase reads only the .md graders, in code-point order', () => {
  const read = readCase(
    caseFolder({
      'prompt.md': '---\nallowed_tools: []\n---\nHi.',
      // Six names, written in reverse, so neither the creation order nor a file system's hash order passes by chance.
      'graders/f.md': '---\ntype: llm\n---\nPASS if: f.',
      'graders/E.md': '---\ntype: llm\n---\nPASS if: e.',
      'graders/d.md': '---\ntype: llm\n---\nPASS if: d.',
      'graders/C.md': '---\ntype: llm\n---\nPASS if: c.',
      'graders/b.md': '---\ntype: llm\n---\nPASS if: b.',
      'graders/A.md': '---\ntype: llm\n---\nPASS if: a.',
      'graders/notes.txt': 'Not a grader.',
    }),
  );

  assert.deepEqual(
    read.assertions.map(({ name }) => name),
    ['A', 'C', 'E', 'b', 'd', 'f'],
  );
});

test('readCase refuses bad tools, turns, timeout or scaffold script, naming the file and the field', () => {
  const refusals = [
    [
      'allowed_tools: Read',
      'prompt.md: allowed_tools must be a list of tool names',
    ],
    [
      'allowed_tools: [Read, 3]',
      'prompt.md: allowed_tools must be a list of tool names',
    ],
    [
      'allowed_tools: []\nmax_turns: -1',
      'prompt.md: max_turns must be a whole number of at least 0',
    ],
    [
      'allowed_tools: []\ntimeout_seconds: 0',
      'prompt.md: timeout_seconds must be a positive number',
    ],
    [
      'allowed_tools: []\ntimeout_seconds: ten',
      'prompt.md: timeout_seconds must be a positive number',
    ],
  ].map(([front = '', message = '']) => {
    const folder = caseFolder({
      'prompt.md': `---\n${front}\n---\nHi.`,
      'graders/c1.md': '---\ntype: llm\n---\nPASS if: y.',
    });

    return [refusal(() => readCase(folder)), `${folder}${sep}${message}`];
  });
  const scriptFolder = caseFolder({
    'prompt.md': '---\nallowed_tools: []\n---\nHi.',
    'case.yaml': 'context:\n  scaffold_script: 3\n',
    'graders/c1.md': '---\ntype: llm\n---\nPASS if: y.',
  });

  refusals.forEach(([actual, expected]) => {
    assert.equal(actual, expected);
  });
  assert.equal(
    refusal(() => readCase(scriptFolder)),
    `${join(scriptFolder, 'case.yaml')}: context.scaffold_script must be a string`,
  );
});

function refusal(run: () => unknown): string {
  try {
    run();

    return 'accepted';
  } catch (error) {
    return error instanceof Error ? error.message : 'not an Error';
  }
}

test('in the real eval cases, every case parses', () => {
  const suites = ['evals/oodour', 'evals/oodour-real'];
  const folders = suites.flatMap((suite) =>
    readdirCases(suite).map((name) => join(suite, name)),
  );

  assert.ok(folders.length > 0);
  folders.forEach((folder) => {
    assert.ok(readCase(folder).assertions.length > 0, folder);
  });
});

function readdirCases(suite: string): string[] {
  return readdirSync(suite).filter((name) =>
    existsSync(join(suite, name, 'prompt.md')),
  );
}
