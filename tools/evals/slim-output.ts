// The `--out` file of the slim `claude -p` runner: `{cwd, status, ms, stdout}`, with the session's JSON output in
// `stdout`. Repository-only; nothing here ships with the plugin.
import { isRecord } from './eval-layout.ts';

export interface SlimOutput {
  readonly cwd: string | null;
  readonly ms: number;
  // The session's last `result` line, or an empty record when the session printed none (it timed out or crashed).
  readonly result: Readonly<Record<string, unknown>>;
  // The session id its last line carried, which a session stopped before its result line printed too.
  readonly session: string | null;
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
  const last: unknown = lines
    .filter((entry) => isRecord(entry) && entry['type'] === 'result')
    .at(-1);
  const sessions = lines.flatMap((entry) =>
    isRecord(entry) && typeof entry['session_id'] === 'string'
      ? [entry['session_id']]
      : [],
  );

  return {
    cwd: typeof cwd === 'string' ? cwd : null,
    ms: typeof ms === 'number' ? ms : 0,
    result: isRecord(last) ? last : {},
    session: sessions.at(-1) ?? null,
  };
}

// A usage limit ends the session at once; only its result text says so, and the exit code does not tell it from a
// failure of the plugin.
export function limitStopped(output: SlimOutput): boolean {
  const text = output.result['result'];

  return typeof text === 'string' && text.startsWith("You've hit your ");
}
