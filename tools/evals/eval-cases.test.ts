import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { frontMatter, parseGrader, readCase } from './eval-cases.ts';

function caseFolder(files: Readonly<Record<string, string>>): string {
  const folder = join(
    mkdtempSync(join(tmpdir(), 'eval-cases-')),
    'audit-measured',
  );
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

test('a tool_used grader takes its tool, input pattern, bounds from 1 with no maximum by default, and its arm', () => {
  const grader = (front: string): ReturnType<typeof parseGrader> =>
    parseGrader(
      'graders/g.md',
      `---\ntype: tool_used\n${front}\n---\n\nIt ran.\n`,
    );

  assert.deepEqual(
    [
      grader(
        "tool: Bash\ninput_match: 'oodour\\.ts\\\\?\"? hotspots -- '\narm: with-only",
      ),
      grader('tool: Agent\nmin: 0\nmax: 0\narm: both'),
      grader('tool: Skill'),
      grader('tool: Read'),
    ],
    [
      {
        name: 'g',
        text: 'It ran.',
        withOnly: true,
        toolUsed: {
          tool: 'Bash',
          inputMatch: 'oodour\\.ts\\\\?"? hotspots -- ',
          min: 1,
          max: null,
        },
      },
      {
        name: 'g',
        text: 'It ran.',
        withOnly: false,
        toolUsed: { tool: 'Agent', inputMatch: null, min: 0, max: 0 },
      },
      {
        name: 'g',
        text: 'It ran.',
        withOnly: true,
        toolUsed: { tool: 'Skill', inputMatch: null, min: 1, max: null },
      },
      {
        name: 'g',
        text: 'It ran.',
        withOnly: false,
        toolUsed: { tool: 'Read', inputMatch: null, min: 1, max: null },
      },
    ],
  );
});

test('an llm grader is judged on its body; an unknown type, a missing tool or a bad arm or bound refuses', () => {
  assert.deepEqual(
    parseGrader('graders/c1.md', '---\ntype: llm\n---\n\nPASS if: x.\n'),
    {
      name: 'c1',
      text: 'PASS if: x.',
      withOnly: false,
      toolUsed: null,
    },
  );

  const refused = [
    'type: regex',
    'type: tool_used',
    'type: tool_used\ntool: Read\narm: sometimes',
    'type: tool_used\ntool: Read\nmin: -1',
    'type: tool_used\ntool: Read\ninput_match: 3',
  ].filter((front) => {
    try {
      parseGrader('g.md', `---\n${front}\n---\nB`);

      return false;
    } catch {
      return true;
    }
  });

  assert.equal(refused.length, 5);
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
