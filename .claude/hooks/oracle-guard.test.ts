import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from '../../tools/temp-dir.ts';
import { test } from 'node:test';
import { storePath as scrubStorePath } from '../mods/oracle-scrub/hooks/scrub.ts';
import { curatorEntryFile } from '../mods/oracle-guard/hooks/decide.ts';
import { parseHookInput } from './hook-input.ts';
import { curatorEntryFrom, decide, run, storePath } from './oracle-guard.ts';

const projectDir = 'D:\\repo';

// A call made from the project directory, as the driver's are.
const call = (
  toolName: string,
  toolInput: Record<string, unknown>,
  agentType?: string,
): string | undefined =>
  decide(
    parseHookInput({
      tool_name: toolName,
      tool_input: toolInput,
      agent_type: agentType,
      cwd: projectDir,
    }),
    { projectDir },
  );

const absoluteIndexRead = {
  file_path: 'D:\\repo\\.oracle\\metz-talks\\index.md',
};
const storeGlob = { pattern: '.oracle/**/*.md' };
const storeGrep = { pattern: 'x', path: '.oracle' };
const storeCat = { command: 'cat .oracle/99-bottles-2e-js/index.md' };
const upperCaseGetContent = { command: 'Get-Content .ORACLE\\x.md' };
const storeWrite = { file_path: '.oracle/new.md', content: 'x' };
const storeNotebook = { notebook_path: '.oracle/n.ipynb' };
const indexRead = { file_path: '.oracle/99-bottles-2e-js/index.md' };
const mcpStoreRead = { path: '/repo/.oracle/a.md' };

// eslint-disable-next-line @oodour/abc-size -- one assertion per pinned guard decision; shrinking it would mean changing the guard's assertions, which must stay as they are
test('the guard denies the driver and other agents every route into the store', () => {
  assert.match(call('Read', absoluteIndexRead) ?? '', /oracle-guard/);
  assert.match(call('Glob', storeGlob) ?? '', /oracle-guard/);
  assert.match(call('Grep', storeGrep) ?? '', /oracle-guard/);
  assert.match(call('Bash', storeCat) ?? '', /oracle-guard/);
  assert.match(call('PowerShell', upperCaseGetContent) ?? '', /oracle-guard/);
  assert.match(call('Write', storeWrite) ?? '', /oracle-guard/);
  assert.match(call('NotebookEdit', storeNotebook) ?? '', /oracle-guard/);
  assert.match(
    call('Read', indexRead, 'general-purpose') ?? '',
    /oracle-guard/,
  );
  assert.match(call('mcp__fs__read_file', mcpStoreRead) ?? '', /oracle-guard/);
});

test('a store name right after a shell redirection is denied', () => {
  assert.match(
    call('Bash', { command: 'cat<.oracle/x/index.md' }) ?? '',
    /oracle-guard/,
  );
});

// eslint-disable-next-line @oodour/abc-size -- one assertion per pinned guard decision; shrinking it would mean changing the guard's assertions, which must stay as they are
test('a store name next to a separator, a brace, a comma or a stream suffix is denied', () => {
  assert.match(
    call('Bash', { command: 'cd .oracle;cat */*.md' }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Bash', { command: 'cd .oracle&&cat */*.md' }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Bash', { command: 'ls .oracle|head' }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Bash', { command: 'cat {.oracle,x}/x/index.md' }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('PowerShell', { command: 'Get-Content .oracle,x' }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Glob', { pattern: '{.oracle,src}/**/*.md' }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Read', {
      file_path: 'D:\\repo\\.oracle::$INDEX_ALLOCATION\\x\\index.md',
    }) ?? '',
    /oracle-guard/,
  );
});

test('a Monitor command naming the store is denied', () => {
  assert.match(
    call('Monitor', {
      command: 'cat .oracle/x/index.md',
      description: 'd',
      timeout_ms: 1000,
    }) ?? '',
    /oracle-guard/,
  );
});

test("a Monitor command naming an oracle agent's transcript is denied", () => {
  const command =
    'tail -f C:/Users/u/.claude/projects/D--repo/s1/subagents/agent-a1.jsonl';

  assert.match(
    decide(parseHookInput({ tool_name: 'Monitor', tool_input: { command } }), {
      agentTypeOf: () => 'oracle',
    }) ?? '',
    /oracle-guard/,
  );
});

test('a name that only contains the store name is not the store', () => {
  assert.equal(call('Read', { file_path: 'my.oracle/x.md' }), undefined);
  assert.equal(call('Read', { file_path: 'src/oracle/x.md' }), undefined);
  assert.equal(call('Read', { file_path: '.oracle-notes.md' }), undefined);
});

const subagents = 'C:\\Users\\u\\.claude\\projects\\D--repo\\s1\\subagents';

test("a Read of an oracle agent's transcript is denied", () => {
  const verdict = decide(
    parseHookInput({
      tool_name: 'Read',
      tool_input: { file_path: `${subagents}\\agent-a1.jsonl` },
    }),
    { agentTypeOf: () => 'oracle' },
  );

  assert.match(verdict ?? '', /oracle-guard/);
});

test("a Read of another agent's transcript is allowed", () => {
  const verdict = decide(
    parseHookInput({
      tool_name: 'Read',
      tool_input: { file_path: `${subagents}\\agent-b2.jsonl` },
    }),
    { agentTypeOf: () => 'general-purpose' },
  );

  assert.equal(verdict, undefined);
});

test("reviewer and curator transcripts are denied like the oracle's", () => {
  for (const agentType of ['oracle-reviewer', 'oracle-curator']) {
    const verdict = decide(
      parseHookInput({
        tool_name: 'Read',
        tool_input: { file_path: `${subagents}\\agent-c3.jsonl` },
      }),
      { agentTypeOf: () => agentType },
    );

    assert.match(verdict ?? '', /oracle-guard/, agentType);
  }
});

test("a shell command naming an oracle agent's transcript is denied", () => {
  const path =
    'C:/Users/u/.claude/projects/D--repo/s1/subagents/agent-a1.jsonl';
  const agentTypeOf = (candidate: string): string | undefined =>
    candidate === path ? 'oracle' : undefined;

  assert.match(
    decide(
      parseHookInput({
        tool_name: 'Bash',
        tool_input: { command: `tail -n 5 ${path} | head` },
      }),
      { agentTypeOf },
    ) ?? '',
    /oracle-guard/,
  );
  assert.match(
    decide(
      parseHookInput({
        tool_name: 'PowerShell',
        tool_input: { command: `Get-Content '${path}'` },
      }),
      { agentTypeOf },
    ) ?? '',
    /oracle-guard/,
  );
});

test('a transcript whose agent type cannot be resolved is denied', () => {
  const unresolved = (): string | undefined => undefined;

  assert.match(
    decide(
      parseHookInput({
        tool_name: 'Bash',
        tool_input: {
          command: 'cat ~/.claude/projects/D--repo/s1/subagents/agent-*.jsonl',
        },
      }),
      { agentTypeOf: unresolved },
    ) ?? '',
    /oracle-guard/,
  );
  assert.match(
    decide(
      parseHookInput({
        tool_name: 'Read',
        tool_input: { file_path: `${subagents}\\agent-a1.jsonl` },
      }),
    ) ?? '',
    /oracle-guard/,
  );
});

test('a Glob or Grep aimed at a subagents folder is denied', () => {
  const session = 'C:\\Users\\u\\.claude\\projects\\D--repo\\s1';

  assert.match(
    decide(
      parseHookInput({
        tool_name: 'Grep',
        tool_input: { pattern: 'x', path: subagents },
      }),
    ) ?? '',
    /oracle-guard/,
  );
  assert.match(
    decide(
      parseHookInput({
        tool_name: 'Glob',
        tool_input: { pattern: 'subagents/*.jsonl', path: session },
      }),
    ) ?? '',
    /oracle-guard/,
  );
  assert.equal(
    decide(
      parseHookInput({
        tool_name: 'Grep',
        tool_input: {
          pattern: 'x',
          path: 'C:\\Users\\u\\.claude\\projects\\D--repo\\memory',
        },
      }),
    ),
    undefined,
  );
});

test('the overlap tool exception admits no second command', () => {
  assert.match(
    call('Bash', {
      command: 'node tools/source-overlap.ts x.md | cat .oracle/a.md',
    }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Bash', {
      command: 'node tools/source-overlap.ts x.md\ncat .oracle/a.md',
    }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Bash', {
      command: 'node tools/source-overlap.ts x.md\r\ncat .oracle/a.md',
    }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Bash', {
      command: 'node tools/source-overlap.ts x.md; cat .oracle/a.md',
    }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Bash', {
      command: 'node tools/source-overlap.ts $(cat .oracle/a.md)',
    }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Bash', { command: 'node tools/source-overlap.mjs .oracle/a.md' }) ??
      '',
    /oracle-guard/,
  );
});

test('the store tools exception holds only in the project directory', () => {
  const from = (cwd: string): string | undefined =>
    decide(
      parseHookInput({
        tool_name: 'Bash',
        tool_input: { command: 'node tools/source-overlap.ts .oracle/a.md' },
        cwd,
      }),
      { projectDir },
    );

  assert.match(from('D:\\elsewhere') ?? '', /oracle-guard/);
});

test('the project directory matches with a trailing separator or forward slashes', () => {
  const from = (cwd: string): string | undefined =>
    decide(
      parseHookInput({
        tool_name: 'Bash',
        tool_input: { command: 'node tools/source-overlap.ts .oracle/a.md' },
        cwd,
      }),
      { projectDir },
    );

  assert.equal(from('D:\\repo\\'), undefined);
  assert.equal(from('D:/repo'), undefined);
});

test('the project directory matches whatever the case of its letters', () => {
  const command = 'node tools/source-overlap.ts .oracle/a.md';

  assert.equal(
    decide(
      parseHookInput({
        tool_name: 'Bash',
        tool_input: { command },
        cwd: 'd:\\REPO',
      }),
      { projectDir },
    ),
    undefined,
  );
});

test('without a working directory or a project directory the store tools exception is off', () => {
  const command = 'node tools/source-overlap.ts .oracle/a.md';

  assert.match(
    decide(parseHookInput({ tool_name: 'Bash', tool_input: { command } }), {
      projectDir,
    }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    decide(
      parseHookInput({
        tool_name: 'Bash',
        tool_input: { command },
        cwd: projectDir,
      }),
    ) ?? '',
    /oracle-guard/,
  );
});

test('the hook takes the project directory from CLAUDE_PROJECT_DIR', () => {
  const saved = process.env['CLAUDE_PROJECT_DIR'];
  const written: string[] = [];
  const input = parseHookInput({
    tool_name: 'Bash',
    tool_input: { command: 'node tools/store-check.ts .oracle' },
    cwd: projectDir,
  });

  process.env['CLAUDE_PROJECT_DIR'] = projectDir;

  try {
    run(
      () => input,
      (output) => written.push(output),
    );
  } finally {
    if (saved === undefined) {
      delete process.env['CLAUDE_PROJECT_DIR'];
    } else {
      process.env['CLAUDE_PROJECT_DIR'] = saved;
    }
  }

  assert.deepEqual(written, []);
});

test('the overlap tool is denied a threshold under six words', () => {
  assert.match(
    call('Bash', {
      command: 'node tools/source-overlap.ts --min-words 4 draft.md',
    }) ?? '',
    /oracle-guard/,
  );
});

test('every threshold the overlap tool gets must be a whole number of six or more', () => {
  for (const args of [
    '--min-words 5 d.md',
    '--min-words 4.5 d.md',
    '--min-words',
    '--min-words 6 --min-words 4 d.md',
    '--min-words six d.md',
  ]) {
    assert.match(
      call('Bash', { command: `node tools/source-overlap.ts ${args}` }) ?? '',
      /min-words/,
      args,
    );
  }

  assert.equal(
    call('Bash', {
      command: 'node tools/source-overlap.ts --min-words 6 d.md',
    }),
    undefined,
  );
  assert.equal(
    call('Bash', {
      command: 'node tools/source-overlap.ts --min-words 12 .oracle/a.md',
    }),
    undefined,
  );
  assert.equal(
    call('PowerShell', {
      command: 'node tools\\source-overlap.ts --min-words 8 d.md',
    }),
    undefined,
  );
});

test('the listing exception covers the listing alone', () => {
  assert.equal(call('Read', { file_path: '.oracle/README.md' }), undefined);
  assert.equal(
    call('Read', { file_path: 'D:\\repo\\.oracle\\README.md' }),
    undefined,
  );
  assert.match(
    call('Read', { file_path: '.oracle/99-bottles-2e-js/README.md' }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Read', { file_path: '.oracle/x/.oracle/README.md' }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Glob', { pattern: 'README.md', path: '.oracle' }) ?? '',
    /oracle-guard/,
  );
});

const reviewerGlob = { pattern: '*.md', path: '.oracle/metz-talks' };
const curatorCopy = { command: 'cp a.md .oracle/metz-written/a.md' };
const overlapAtSix = {
  command: 'node tools/source-overlap.ts --min-words 6 draft.md',
};
const overlapOnStore = {
  command: 'node tools\\source-overlap.ts .oracle/a.md',
};
const storeCheck = { command: 'node tools/store-check.ts' };
const storeCheckThenCat = {
  command: 'node tools/store-check.ts\ncat .oracle/a.md',
};
const agentsWrite = { file_path: 'AGENTS.md', content: 'keep out of .oracle/' };
const literalGrep = { pattern: '\\.oracle', path: 'AGENTS.md' };
const overlapTestRead = { file_path: 'tools/source-overlap.test.ts' };

// eslint-disable-next-line @oodour/abc-size -- one assertion per pinned guard decision; shrinking it would mean changing the guard's assertions, which must stay as they are
test('the guard lets the permitted routes through', () => {
  assert.equal(call('Read', indexRead, 'oracle'), undefined);
  assert.equal(call('Glob', reviewerGlob, 'oracle-reviewer'), undefined);
  assert.equal(call('Bash', curatorCopy, 'oracle-curator'), undefined);
  assert.equal(call('Bash', overlapAtSix), undefined);
  assert.equal(call('Bash', overlapOnStore), undefined);
  assert.equal(call('Bash', storeCheck), undefined);
  assert.match(call('Bash', storeCheckThenCat) ?? '', /oracle-guard/);
  assert.equal(call('Write', agentsWrite), undefined);
  assert.equal(call('Grep', literalGrep), undefined);
  assert.equal(call('Read', overlapTestRead), undefined);
});

test('a browser url naming the store is denied', () => {
  const url =
    'file:///D:/projects/github/LayZeeDK-Premium/lz-oop/.oracle/x/index.md';

  assert.match(
    call('mcp__claude-in-chrome__navigate', { url }) ?? '',
    /oracle-guard/,
  );
});

test('a store path nested in an object map is denied', () => {
  assert.match(
    call('Artifact', {
      file_path: 'C:/s/page.html',
      files: { 'a.md': 'D:\\repo\\.oracle\\x\\index.md' },
    }) ?? '',
    /oracle-guard/,
  );
});

test('a store path in an array is denied', () => {
  assert.match(
    call('Artifact', {
      url: 'u',
      asset: true,
      file_paths: ['D:\\repo\\.oracle\\x\\a.pdf'],
    }) ?? '',
    /oracle-guard/,
  );
});

test('a store path used as an object key is denied', () => {
  assert.match(
    call('mcp__fs__copy', { map: { '.oracle/x/index.md': 'out.md' } }) ?? '',
    /oracle-guard/,
  );
});

test('an Agent prompt carrying an index path, the permitted route, is allowed', () => {
  assert.equal(
    call('Agent', {
      subagent_type: 'oracle',
      prompt: 'Question: x. Index: .oracle/metz-talks/index.md',
    }),
    undefined,
  );
});

const messageTools = [
  'SendMessage',
  'SubagentHandback',
  'TaskCreate',
  'TaskUpdate',
  'Skill',
  'ScheduleWakeup',
  'CronCreate',
  'PushNotification',
  'SendFeedback',
] as const;

test('only the message tools carry free text past the guard', () => {
  const text = 'ask the oracle with .oracle/metz-talks/index.md';

  for (const tool of messageTools) {
    assert.equal(
      call(tool, { message: text, prompt: text, args: text }),
      undefined,
      tool,
    );
  }

  assert.equal(call('TodoWrite', { todos: [{ content: text }] }), undefined);
  assert.equal(call('ExitPlanMode', { plan: text }), undefined);
  assert.match(
    call('WebFetch', { url: 'https://example.com/.oracle/x', prompt: 'p' }) ??
      '',
    /oracle-guard/,
  );
  assert.match(
    call('Artifact', { files: { 'a.md': '.oracle/x.md' } }) ?? '',
    /oracle-guard/,
  );
});

test('a reader agent gets no tool but Read and Glob on the store', () => {
  assert.match(
    call('Bash', { command: 'cat .oracle/a.md' }, 'oracle') ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Write', { file_path: '.oracle/a.md' }, 'oracle-reviewer') ?? '',
    /oracle-guard/,
  );
});

test('the curator may not write outside the store', () => {
  assert.match(
    call(
      'Write',
      { file_path: 'D:\\repo\\draft.md', content: 'x' },
      'oracle-curator',
    ) ?? '',
    /oracle-guard/,
  );
});

test("a curator write counts as inside the store only below this project's store folder", () => {
  assert.match(
    call(
      'Write',
      { file_path: 'D:\\repo\\.oracle.md', content: 'x' },
      'oracle-curator',
    ) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call(
      'Write',
      { file_path: 'C:/tmp/.oracle/copy.md', content: 'x' },
      'oracle-curator',
    ) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call(
      'Write',
      { file_path: 'D:\\repo\\sub\\.oracle\\a.md', content: 'x' },
      'oracle-curator',
    ) ?? '',
    /oracle-guard/,
  );
  assert.equal(
    curator(
      'Write',
      { file_path: 'd:/REPO/.oracle/x/a.md', content: 'x' },
      'X',
    ),
    undefined,
  );
  assert.match(
    decide(
      parseHookInput({
        tool_name: 'Write',
        tool_input: { file_path: 'D:\\repo\\.oracle\\x\\a.md' },
        agent_type: 'oracle-curator',
      }),
    ) ?? '',
    /oracle-guard/,
  );
});

test('a curator write that climbs out of the store is denied', () => {
  assert.match(
    call(
      'Edit',
      {
        file_path: 'D:\\repo\\.oracle\\..\\draft.md',
        old_string: 'a',
        new_string: 'b',
      },
      'oracle-curator',
    ) ?? '',
    /oracle-guard/,
  );
});

// A curator call while the driver has named the entry metz-written for this run, or the entry file holds curatorEntry.
const curator = (
  toolName: string,
  toolInput: Record<string, unknown>,
  curatorEntry: string | undefined = 'metz-written',
): string | undefined => entryCall(toolName, toolInput, curatorEntry);

const entryCall = (
  toolName: string,
  toolInput: Record<string, unknown>,
  curatorEntry: string | undefined,
): string | undefined =>
  decide(
    parseHookInput({
      tool_name: toolName,
      tool_input: toolInput,
      agent_type: 'oracle-curator',
      cwd: projectDir,
    }),
    { projectDir, curatorEntry },
  );
const storeWriteInside = {
  file_path: 'D:\\repo\\.oracle\\metz-written\\a.md',
  content: 'x',
};
const storeEditInside = {
  file_path: '.oracle/metz-written/index.md',
  old_string: 'a',
  new_string: 'b',
};
const storeMultiEditInside = {
  file_path: '.oracle/metz-written/index.md',
  edits: [],
};
const storeNotebookInside = {
  notebook_path: '.oracle/metz-written/n.ipynb',
  new_source: 'x',
};
const notebookOutside = { notebook_path: 'n.ipynb', new_source: 'x' };
const multiEditOutside = { file_path: 'AGENTS.md', edits: [] };
const referenceRead = { file_path: 'references/oracle-store.md' };
const copyOutOfStore = { command: 'cp .oracle/x/a.md D:/tmp/a.md' };

// eslint-disable-next-line @oodour/abc-size -- one assertion per pinned guard decision; shrinking it would mean changing the guard's assertions, which must stay as they are
test('the curator writes inside the store and keeps its other tools everywhere', () => {
  assert.equal(curator('Write', storeWriteInside), undefined);
  assert.equal(curator('Edit', storeEditInside), undefined);
  assert.equal(curator('MultiEdit', storeMultiEditInside), undefined);
  assert.equal(curator('NotebookEdit', storeNotebookInside), undefined);
  assert.match(curator('NotebookEdit', notebookOutside) ?? '', /oracle-guard/);
  assert.match(curator('MultiEdit', multiEditOutside) ?? '', /oracle-guard/);
  assert.equal(curator('Read', referenceRead), undefined);
  assert.equal(curator('Bash', copyOutOfStore), undefined);
});

const otherEntryWrite = {
  file_path: 'D:\\repo\\.oracle\\metz-talks\\a.md',
  content: 'x',
};
const listingEdit = {
  file_path: '.oracle/README.md',
  old_string: 'a',
  new_string: 'b',
};
const storeRootWrite = { file_path: '.oracle/stray.md', content: 'x' };
const prefixEntryWrite = {
  file_path: '.oracle/metz-written-copy/a.md',
  content: 'x',
};

test('the curator writes only in the entry the driver named, and the listing', () => {
  for (const write of [otherEntryWrite, storeRootWrite, prefixEntryWrite]) {
    assert.match(
      curator('Write', write) ?? '',
      /writes only inside the store entry/,
      write.file_path,
    );
  }

  assert.equal(curator('Edit', listingEdit), undefined);
  assert.equal(curator('Write', otherEntryWrite, 'metz-talks'), undefined);
});

test('a curator with no entry named, or an entry that is not one folder name, writes nothing', () => {
  for (const entry of [undefined, '', '..', 'a/b', 'a\\b', '.', ' ']) {
    assert.match(
      entryCall('Write', storeWriteInside, entry) ?? '',
      /no store entry is named/,
      String(entry),
    );
  }

  assert.equal(entryCall('Edit', listingEdit, undefined), undefined);
});

test('the hook reads the curator entry from the entry file in the project directory', () => {
  const saved = process.env['CLAUDE_PROJECT_DIR'];
  const project = tempDir('oracle-guard-entry-');
  const written: string[] = [];

  mkdirSync(join(project, '.claude'));
  writeFileSync(join(project, curatorEntryFile), 'metz-talks\n');
  process.env['CLAUDE_PROJECT_DIR'] = project;

  try {
    run(
      () =>
        parseHookInput({
          tool_name: 'Write',
          tool_input: { file_path: '.oracle/metz-talks/a.md', content: 'x' },
          agent_type: 'oracle-curator',
          cwd: project,
        }),
      (output) => written.push(output),
    );
  } finally {
    if (saved === undefined) {
      delete process.env['CLAUDE_PROJECT_DIR'];
    } else {
      process.env['CLAUDE_PROJECT_DIR'] = saved;
    }
  }

  assert.deepEqual(written, []);
});

test('the entry file names its entry on one line, and nothing else counts as one', () => {
  assert.equal(curatorEntryFrom('metz-written\n'), 'metz-written');
  assert.equal(curatorEntryFrom('  99-bottles-2e-js \r\n'), '99-bottles-2e-js');
  assert.equal(curatorEntryFrom('a\nb'), undefined);
  assert.equal(curatorEntryFrom('../x'), undefined);
  assert.equal(curatorEntryFrom(''), undefined);
});

const judge = (
  toolName: string,
  toolInput: Record<string, unknown>,
): string | undefined => call(toolName, toolInput, 'eval-judge');
const rounds = 'D:\\repo\\dist\\eval-rounds\\iteration-15';

test('an eval judge writes its verdicts and its report in an eval round', () => {
  assert.equal(
    judge('Write', {
      file_path: `${rounds}\\judge-real-yeti-styles-config-12\\c\\llm-grades.json`,
      content: '[]',
    }),
    undefined,
  );
  assert.equal(
    judge('Write', {
      file_path: 'dist/eval-rounds/iteration-15/judge-audit-hot-spots-1.md',
      content: 'x',
    }),
    undefined,
  );
  assert.equal(
    judge('Edit', {
      file_path: `${rounds}\\judge-a-1\\b\\llm-grades.json`,
      old_string: 'a',
      new_string: 'b',
    }),
    undefined,
  );
});

test('an eval judge writes nothing else', () => {
  for (const file_path of [
    'D:\\repo\\.claude\\hooks\\oracle-hand-back.ts',
    'D:\\repo\\tools\\evals\\eval-grade.ts',
    `${rounds}\\judge-a-1.key.json`,
    `${rounds}\\judge-a-1\\b\\final.md`,
    `${rounds}\\eval-a-opus\\with_plugin\\run-1\\grading.json`,
    `${rounds}\\judge-a-1\\bc\\llm-grades.json`,
    'D:\\elsewhere\\dist\\eval-rounds\\judge-a-1.md',
    'D:\\repo\\judge-a-1.md',
    `${rounds}\\judge-a-1.md.ts`,
    `${rounds}\\judge-a-1\\b\\..\\..\\..\\..\\..\\settings.md`,
  ]) {
    assert.match(
      judge('Write', { file_path, content: 'x' }) ?? '',
      /eval-judge/,
      file_path,
    );
  }

  assert.equal(judge('Read', { file_path: 'D:\\repo\\AGENTS.md' }), undefined);
});

test('a guard that cannot read its input denies the call', () => {
  const written: string[] = [];

  run(
    () => {
      throw new Error('bad stdin');
    },
    (output) => written.push(output),
  );

  assert.equal(written.length, 1);
  assert.match(
    written[0] ?? '',
    /"permissionDecision":"deny".*the guard failed \(bad stdin\)/,
  );
});

// A subagents folder with a general-purpose, an oracle and an unreadable metadata file.
function subagentsFolder(): string {
  const folder = join(tempDir('oracle-guard-'), 'subagents');

  mkdirSync(folder);
  writeFileSync(
    join(folder, 'agent-g1.meta.json'),
    JSON.stringify({ agentType: 'general-purpose' }),
  );
  writeFileSync(
    join(folder, 'agent-o1.meta.json'),
    JSON.stringify({ agentType: 'oracle' }),
  );
  writeFileSync(join(folder, 'agent-x1.meta.json'), '{not json');

  return folder;
}

function transcriptVerdict(folder: string, id: string): string[] {
  const written: string[] = [];

  run(
    () =>
      parseHookInput({
        tool_name: 'Read',
        tool_input: { file_path: join(folder, `agent-${id}.jsonl`) },
      }),
    (output) => written.push(output),
  );

  return written;
}

test("the guard reads a transcript's owner from the metadata file beside it", () => {
  const folder = subagentsFolder();
  const verdictFor = (id: string): string[] => transcriptVerdict(folder, id);

  assert.deepEqual(verdictFor('g1'), []);
  assert.match(verdictFor('o1')[0] ?? '', /"permissionDecision":"deny"/);
  assert.match(verdictFor('x1')[0] ?? '', /"permissionDecision":"deny"/);
  assert.match(verdictFor('missing')[0] ?? '', /"permissionDecision":"deny"/);
});

test('an allowed call writes nothing', () => {
  const written: string[] = [];

  run(
    () =>
      parseHookInput({
        tool_name: 'Read',
        tool_input: { file_path: 'AGENTS.md' },
      }),
    (output) => written.push(output),
  );

  assert.deepEqual(written, []);
});

test('the mod scrubs with the same store pattern the guard denies on', () => {
  assert.equal(
    String(scrubStorePath),
    String(storePath),
    'pattern copies agree',
  );
});

test('the denial names every permitted route in one readable sentence run', () => {
  const reason = call('Read', { file_path: '.oracle/a.md' }) ?? '';

  assert.match(
    reason,
    /may open\. Permitted routes: ask the `oracle` agent \(a question plus one entry's index path as a string\); gate a draft/,
  );
  assert.match(
    reason,
    /store-check\.ts`; read the listing at \.oracle\/README\.md; search for the literal string "\.oracle" with the Grep tool/,
  );
  assert.match(
    reason,
    /outside the store; import or change store files through the `oracle-curator` agent, or ask Lars to run the command with `!`\.$/,
  );
});

test('Monitor and PowerShell commands get the same threshold check as Bash', () => {
  assert.match(
    call('Monitor', {
      command: 'node tools/source-overlap.ts --min-words 4 d.md',
    }) ?? '',
    /min-words/,
  );
  assert.match(
    call('PowerShell', {
      command: 'node tools\\source-overlap.ts --min-words 4 d.md',
    }) ?? '',
    /min-words/,
  );
});

test('the threshold check applies to the overlap tool only, and reads the value after any run of blanks', () => {
  assert.equal(call('Bash', { command: 'echo --min-words 2' }), undefined);
  assert.equal(
    call('Bash', {
      command: 'node tools/source-overlap.ts --min-words  8 d.md',
    }),
    undefined,
  );
});

test('the store tools exception must start the command and allows trailing blanks', () => {
  assert.match(
    call('Bash', { command: 'cat .oracle/a.md; node tools/store-check.ts' }) ??
      '',
    /oracle-guard/,
  );
  assert.equal(
    call('Bash', { command: 'node tools/source-overlap.ts .oracle/a.md ' }),
    undefined,
  );
});

test('the store tools exception takes any run of blanks between its words', () => {
  assert.equal(
    call('Bash', { command: 'node  tools/source-overlap.ts .oracle/a.md' }),
    undefined,
  );
  assert.equal(
    call('Bash', { command: 'node tools/source-overlap.ts  .oracle/a.md' }),
    undefined,
  );
});

test('a Glob whose pattern ends at a subagents folder is denied', () => {
  assert.match(
    decide(
      parseHookInput({
        tool_name: 'Glob',
        tool_input: {
          path: 'C:\\Users\\u',
          pattern: '.claude/projects/p/subagents',
        },
      }),
    ) ?? '',
    /oracle-guard/,
  );
});

test("the owner's metadata sits beside the transcript even when a folder name holds .jsonl", () => {
  const folder = join(tempDir('oracle-guard-'), 'runs.jsonl.d', 'subagents');
  const written: string[] = [];
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    join(folder, 'agent-g1.meta.json'),
    JSON.stringify({ agentType: 'general-purpose' }),
  );

  run(
    () =>
      parseHookInput({
        tool_name: 'Read',
        tool_input: { file_path: join(folder, 'agent-g1.jsonl') },
      }),
    (output) => written.push(output),
  );

  assert.deepEqual(written, []);
});

test('a Grep whose glob names the store, and an LSP call on a store file, are denied', () => {
  assert.match(
    call('Grep', { pattern: 'x', path: 'src', glob: '.oracle/**/*.md' }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('LSP', {
      operation: 'hover',
      filePath: '.oracle/x/a.md',
      line: 1,
      character: 1,
    }) ?? '',
    /oracle-guard/,
  );
});

test('null, number and boolean fields of an unknown tool add no target', () => {
  assert.equal(
    call('mcp__fs__stat', {
      path: 'AGENTS.md',
      depth: null,
      size: 1,
      follow: true,
    }),
    undefined,
  );
});

test('a shell call is judged by its command alone', () => {
  assert.equal(
    call('Bash', { command: 'ls', description: 'list .oracle' }),
    undefined,
  );
});

test('the listing exception ignores a trailing separator and holds for Read only', () => {
  assert.equal(call('Read', { file_path: '.oracle/README.md/' }), undefined);
  assert.match(
    call('Write', { file_path: '.oracle/README.md', content: 'x' }) ?? '',
    /oracle-guard/,
  );
  assert.match(
    call('Edit', {
      file_path: '.oracle/README.md',
      old_string: 'a',
      new_string: 'b',
    }) ?? '',
    /oracle-guard/,
  );
});

test('run as a command, the hook prints its denial on stdout', () => {
  const result = spawnSync(
    process.execPath,
    [join(import.meta.dirname, 'oracle-guard.ts')],
    {
      input: JSON.stringify({
        tool_name: 'Read',
        tool_input: { file_path: '.oracle/a.md' },
      }),
      encoding: 'utf8',
    },
  );

  assert.equal(result.status, 0);
  assert.match(
    result.stdout,
    /^\{"hookSpecificOutput":\{.*"permissionDecision":"deny"/,
  );
});
