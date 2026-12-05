// The `--out` file of the slim `claude -p` runner: `{cwd, status, ms, stdout}`, with the session's JSON output in
// `stdout`. Repository-only; nothing here ships with the plugin.
import { isRecord } from './json-values.ts';

export interface SlimOutput {
  readonly cwd: string | null;
  readonly ms: number;
  // The session's last `result` line, or null when the session printed none (it timed out or crashed).
  readonly result: SessionResult | null;
  // The session id its last line carried, which a session stopped before its result line printed too.
  readonly session: string | null;
}

// The fields of a `result` line of `claude -p --output-format stream-json` that the eval scripts read. The format is
// Claude Code's, so this is the one place that knows its keys.
export interface SessionResult {
  // The session's final text, or null when the line carried none.
  readonly text: string | null;
  // Every token the session's models processed: input, output and both cache kinds, summed over the models it used.
  readonly tokens: number;
  readonly costUsd: number;
  readonly turns: number;
  // True when the line carried `is_error: true`.
  readonly isError: boolean;
}

// What a session that printed no `result` line counts as: no text, no tokens, no cost and no turns.
export const noSessionResult: Omit<SessionResult, 'isError'> = {
  text: null,
  tokens: 0,
  costUsd: 0,
  turns: 0,
};

function numberAt(
  record: Readonly<Record<string, unknown>>,
  key: string,
): number {
  const value = record[key];

  return typeof value === 'number' ? value : 0;
}

function tokens(line: Readonly<Record<string, unknown>>): number {
  const usage = line['modelUsage'];

  return Object.values(isRecord(usage) ? usage : {})
    .filter((model) => isRecord(model))
    .flatMap((model) =>
      [
        'inputTokens',
        'outputTokens',
        'cacheReadInputTokens',
        'cacheCreationInputTokens',
      ].map((key) => numberAt(model, key)),
    )
    .reduce((sum, count) => sum + count, 0);
}

function sessionResult(line: Readonly<Record<string, unknown>>): SessionResult {
  const text = line['result'];

  return {
    text: typeof text === 'string' ? text : null,
    tokens: tokens(line),
    costUsd: numberAt(line, 'total_cost_usd'),
    turns: numberAt(line, 'num_turns'),
    isError: line['is_error'] === true,
  };
}

function lastResult(lines: readonly unknown[]): SessionResult | null {
  const last: unknown = lines
    .filter((entry) => isRecord(entry) && entry['type'] === 'result')
    .at(-1);

  return isRecord(last) ? sessionResult(last) : null;
}

export function slimOutput(value: unknown): SlimOutput {
  const output = isRecord(value) ? value : {};
  const { cwd, ms, stdout } = output;
  // Stryker disable next-line ArrayDeclaration: only records count below, and a text that is not JSON gives none
  const texts = typeof stdout === 'string' ? stdout.split('\n') : [];
  const lines = texts.flatMap((line): unknown[] => {
    try {
      return [JSON.parse(line)];
    } catch {
      // Stryker disable next-line ArrayDeclaration: only records count below, and keeping the unparsed text adds none
      return [];
    }
  });
  const sessions = lines.flatMap((entry) =>
    isRecord(entry) && typeof entry['session_id'] === 'string'
      ? [entry['session_id']]
      : [],
  );

  return {
    cwd: typeof cwd === 'string' ? cwd : null,
    ms: typeof ms === 'number' ? ms : 0,
    result: lastResult(lines),
    session: sessions.at(-1) ?? null,
  };
}

// A usage limit ends the session at once; only its result text says so, and the exit code does not tell it from a
// failure of the plugin.
export function limitStopped(output: SlimOutput): boolean {
  return output.result?.text?.startsWith("You've hit your ") ?? false;
}

// Since Claude Code 2.1.337 a session ends in an error when auto mode could not check an action. No result field marks
// that case, but every such message Claude Code documents names auto mode; a reply that only mentions it is no error.
export function uncheckedStopped(output: SlimOutput): boolean {
  const result = output.result;

  return (
    result !== null && result.isError && /auto mode/i.test(String(result.text))
  );
}

export type StopReason = 'limit' | 'unchecked';

// Why the session stopped before it could report its work, or null when nothing outside the plugin stopped it.
export function stopReason(output: SlimOutput): StopReason | null {
  if (limitStopped(output)) {
    return 'limit';
  }

  return uncheckedStopped(output) ? 'unchecked' : null;
}
