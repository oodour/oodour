// Reads the tool calls of a Claude Code session transcript (`<session>.jsonl`, one JSON entry per line) for the eval
// grader. Repository-only; nothing here ships with the plugin.
import { existsSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isRecord, readJson } from './eval-layout.ts';

export interface ToolCall {
  readonly agent: string;
  readonly name: string;
  readonly input: unknown;
  readonly result: string;
  readonly isError: boolean;
  readonly denied: boolean;
}

interface Block {
  readonly block: Readonly<Record<string, unknown>>;
  readonly entry: Readonly<Record<string, unknown>>;
}

// The conversation's own entries; others, such as an api-request-blob, repeat its messages.
const conversation = new Set<unknown>(['assistant', 'user']);

// A session the run's timeout stopped can leave its last line cut short; any other line that is not JSON is an error.
function entries(lines: readonly string[]): unknown[] {
  return lines.flatMap((line, index) => {
    try {
      const entry: unknown = JSON.parse(line);

      return [entry];
    } catch (error) {
      if (index === lines.length - 1) {
        // Stryker disable next-line ArrayDeclaration: an entry that is not a record holds no blocks, so `blocks` drops it either way
        return [];
      }

      throw error;
    }
  });
}

function blocks(lines: readonly string[]): Block[] {
  return entries(lines).flatMap((entry) => {
    const message = isRecord(entry) ? entry['message'] : undefined;
    const content = isRecord(message) ? message['content'] : undefined;

    return isRecord(entry) &&
      conversation.has(entry['type']) &&
      Array.isArray(content)
      ? content
          .filter((block) => isRecord(block))
          .map((block) => ({ block, entry }))
      : [];
  });
}

function text(content: unknown): string {
  if (content === undefined) {
    return '';
  }

  return typeof content === 'string' ? content : JSON.stringify(content);
}

export interface Transcript {
  readonly agent: string;
  readonly file: string;
}

// Claude Code names a project's transcript folder after its working directory, every character other than a letter or
// digit turned into `-`; a subagent's transcript sits in `<session>/subagents/` beside a `.meta.json` naming it.
export function sessionTranscripts(
  projects: string,
  cwd: string,
  session: string,
): Transcript[] {
  const folder = join(projects, cwd.replace(/[^A-Za-z0-9]/g, '-'));
  const subagents = join(folder, session, 'subagents');
  const agents = existsSync(subagents)
    ? readdirSync(subagents).filter((name) => name.endsWith('.jsonl'))
    : [];

  return [
    { agent: 'main', file: join(folder, `${session}.jsonl`) },
    // Stryker disable next-line MethodExpression: the CI runner lists a folder's names already sorted, so no test there can tell; the order test catches it on Windows
    ...agents.sort().map((name) => ({
      agent: agentType(subagents, basename(name, '.jsonl')),
      file: join(subagents, name),
    })),
  ];
}

// The agent type its `.meta.json` names, else the transcript's own name.
function agentType(subagents: string, id: string): string {
  const file = join(subagents, `${id}.meta.json`);
  const meta = existsSync(file) ? readJson(file) : undefined;
  const type = isRecord(meta) ? meta['agentType'] : undefined;

  return typeof type === 'string' ? type : id;
}

export function toolCalls(lines: readonly string[], agent: string): ToolCall[] {
  const all = blocks(lines);
  const results = new Map(
    all
      .filter(({ block }) => block['type'] === 'tool_result')
      .map((found) => [found.block['tool_use_id'], found]),
  );

  return all
    .filter(({ block }) => block['type'] === 'tool_use')
    .map(({ block }) => {
      const found = results.get(block['id']);
      const decision = found?.entry['permissionDecision'];

      return {
        agent,
        name: String(block['name']),
        input: block['input'],
        result: text(found?.block['content']),
        isError: found?.block['is_error'] === true,
        denied: isRecord(decision) && decision['decision'] === 'reject',
      };
    });
}
