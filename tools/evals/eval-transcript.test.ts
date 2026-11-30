import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { sessionTranscripts, toolCalls } from './eval-transcript.ts';

function projectsWith(
  cwd: string,
  session: string,
  agents: readonly { readonly id: string; readonly agentType: string }[],
): string {
  const projects = mkdtempSync(join(tmpdir(), 'eval-transcript-'));
  const folder = join(projects, cwd.replace(/[^A-Za-z0-9]/g, '-'));
  mkdirSync(join(folder, session, 'subagents'), { recursive: true });
  writeFileSync(join(folder, `${session}.jsonl`), '');
  agents.forEach(({ id, agentType }) => {
    writeFileSync(join(folder, session, 'subagents', `agent-${id}.jsonl`), '');
    writeFileSync(
      join(folder, session, 'subagents', `agent-${id}.meta.json`),
      JSON.stringify({ agentType }),
    );
  });

  return projects;
}

function line(entry: unknown): string {
  return JSON.stringify(entry);
}

function toolUse(id: string, name: string, input: unknown): string {
  return line({
    type: 'assistant',
    message: {
      role: 'assistant',
      content: [{ type: 'tool_use', id, name, input }],
    },
  });
}

function toolResult(id: string, content: string): string {
  return line({
    type: 'user',
    message: {
      role: 'user',
      content: [{ type: 'tool_result', tool_use_id: id, content }],
    },
  });
}

test('a tool call is paired with its result', () => {
  const lines = [
    toolUse('t1', 'Read', { file_path: 'src/a.ts' }),
    toolResult('t1', 'export {}'),
  ];

  assert.deepEqual(toolCalls(lines, 'main'), [
    {
      agent: 'main',
      name: 'Read',
      input: { file_path: 'src/a.ts' },
      result: 'export {}',
      isError: false,
      denied: false,
    },
  ]);
});

test('a call is read once, not again from the request blob that repeats its message', () => {
  const block = { type: 'tool_use', id: 't1', name: 'Read', input: {} };
  const message = { role: 'assistant', content: [block] };
  const lines = [
    line({ type: 'assistant', message }),
    line({ type: 'api-request-blob', message }),
    toolResult('t1', 'text'),
  ];

  assert.deepEqual(
    toolCalls(lines, 'main').map(({ name, result }) => [name, result]),
    [['Read', 'text']],
  );
});

test('a call the permission rules rejected is denied and an error', () => {
  const lines = [
    toolUse('t1', 'Bash', { command: 'node x.ts' }),
    line({
      type: 'user',
      message: {
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 't1',
            content: 'no',
            is_error: true,
          },
        ],
      },
      permissionDecision: { decision: 'reject', source: 'config' },
    }),
  ];

  assert.deepEqual(
    toolCalls(lines, 'main').map(({ isError, denied }) => ({
      isError,
      denied,
    })),
    [{ isError: true, denied: true }],
  );
});

test("a session's transcripts are its own file and each subagent's, named by agent type", () => {
  const cwd = 'D:\\tmp\\slim-claude-p\\oodour-evals\\iteration-1\\0a1b2c3d4e';
  const projects = projectsWith(cwd, 's1', [
    { id: 'a1', agentType: 'oodour:reviewer' },
  ]);
  const folder = join(
    projects,
    'D--tmp-slim-claude-p-oodour-evals-iteration-1-0a1b2c3d4e',
  );

  assert.deepEqual(sessionTranscripts(projects, cwd, 's1'), [
    { agent: 'main', file: join(folder, 's1.jsonl') },
    {
      agent: 'oodour:reviewer',
      file: join(folder, 's1', 'subagents', 'agent-a1.jsonl'),
    },
  ]);
});

test('subagent transcripts come in code-point order of their file names', () => {
  // Six names, written in reverse, so neither the creation order nor a file system's hash order passes by chance.
  const projects = projectsWith('D:\\w', 's1', [
    { id: 'f', agentType: 'sixth' },
    { id: 'E', agentType: 'third' },
    { id: 'd', agentType: 'fifth' },
    { id: 'C', agentType: 'second' },
    { id: 'b', agentType: 'fourth' },
    { id: 'A', agentType: 'first' },
  ]);

  assert.deepEqual(
    sessionTranscripts(projects, 'D:\\w', 's1').map(({ agent }) => agent),
    ['main', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth'],
  );
});

test('only a tool_result block gives a call its result, and blocks that are not objects are skipped', () => {
  const lines = [
    line({
      type: 'assistant',
      message: {
        content: [null, { type: 'tool_use', id: 't1', name: 'Read' }],
      },
    }),
    toolResult('t1', 'text'),
    line({
      type: 'user',
      message: {
        content: [{ type: 'text', tool_use_id: 't1', content: 'other' }],
      },
    }),
  ];

  assert.deepEqual(
    toolCalls(lines, 'main').map(({ result }) => result),
    ['text'],
  );
});

test('a call the permission rules allowed is not denied', () => {
  const lines = [
    toolUse('t1', 'Bash', { command: 'node x.ts' }),
    line({
      type: 'user',
      message: {
        content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }],
      },
      permissionDecision: { decision: 'allow', source: 'config' },
    }),
  ];

  assert.deepEqual(
    toolCalls(lines, 'main').map(({ denied }) => denied),
    [false],
  );
});

test('a tool call the session never got a result for, as when it was stopped, has an empty result', () => {
  const [call] = toolCalls([toolUse('t1', 'Grep', { pattern: 'x' })], 'main');

  assert.deepEqual(call, {
    agent: 'main',
    name: 'Grep',
    input: { pattern: 'x' },
    result: '',
    isError: false,
    denied: false,
  });
});

test('a last line the stopped session left cut short is skipped, and a cut-short line before it is an error', () => {
  const cut = toolResult('t1', 'found').slice(0, 20);

  assert.deepEqual(
    toolCalls([toolUse('t1', 'Grep', { pattern: 'x' }), cut], 'main').map(
      ({ name }) => name,
    ),
    ['Grep'],
  );
  assert.throws(
    () => toolCalls([cut, toolUse('t1', 'Grep', { pattern: 'x' })], 'main'),
    SyntaxError,
  );
});

test('a subagent whose meta file is missing or names no agent type is named after its transcript', () => {
  const projects = projectsWith('D:\\w', 's1', [
    { id: 'a1', agentType: 'oodour:reviewer' },
  ]);
  const subagents = join(projects, 'D--w', 's1', 'subagents');
  writeFileSync(join(subagents, 'agent-a2.jsonl'), '');
  writeFileSync(join(subagents, 'agent-a3.jsonl'), '');
  writeFileSync(join(subagents, 'agent-a3.meta.json'), '{"description":"x"}');

  assert.deepEqual(
    sessionTranscripts(projects, 'D:\\w', 's1').map(({ agent }) => agent),
    ['main', 'oodour:reviewer', 'agent-a2', 'agent-a3'],
  );
});
