import { readFileSync } from 'node:fs';

export type TrustDecision = 'ask' | undefined;

function fieldOf(value: unknown, name: string): unknown {
  return typeof value === 'object' && value !== null
    ? Object.entries(value).find(([key]) => key === name)?.[1]
    : undefined;
}

// The plugin's own script, then the command name as the first argument: the CLI reads trust only from the first one.
// Only plain argument characters may follow: Bash and PowerShell each have characters that start a second command.
const untrustedForm =
  /^[ \t]*node[ \t]+(?:"(?<quoted>[^"]+)"|(?<bare>[^\s"]+))[ \t]+(?:hotspots|measure)(?:[ \t][\p{L}\p{N} \t"'/\\:._~=+@-]*)?$/u;

const withSlashes = (path: string): string => path.replaceAll('\\', '/');

// Monitor runs its command in the same shell as Bash.
const bashShellTools: ReadonlySet<unknown> = new Set(['Bash', 'Monitor']);

// Bash removes a backslash outside quotes, so there the path Node opens is not the one written.
function writtenScriptPath(command: string, tool: unknown): string | undefined {
  const script = untrustedForm.exec(command)?.groups;
  const bare = script?.['bare'];

  if (bashShellTools.has(tool) && bare?.includes('\\') === true) {
    return undefined;
  }

  return script?.['quoted'] ?? bare;
}

function isUntrustedForm(
  command: string,
  pluginRoot: string | undefined,
  tool: unknown,
): boolean {
  const path = writtenScriptPath(command, tool);

  return (
    path !== undefined &&
    pluginRoot !== undefined &&
    pluginRoot !== '' &&
    withSlashes(path) === `${withSlashes(pluginRoot)}/scripts/oodour.ts`
  );
}

function parsedOrUndefined(input: string): unknown {
  try {
    return JSON.parse(input);
  } catch {
    return undefined;
  }
}

export function trustDecision(
  input: string,
  pluginRoot: string | undefined,
): TrustDecision {
  const parsed = parsedOrUndefined(input);

  if (parsed === undefined) {
    return 'ask';
  }

  const command = fieldOf(fieldOf(parsed, 'tool_input'), 'command');
  const tool = fieldOf(parsed, 'tool_name');

  // hooks.json filters Bash and PowerShell calls to those naming oodour.ts; for Monitor the gate filters them itself, in
  // any letter case, as Windows opens the script by any.
  if (
    tool === 'Monitor' &&
    !(
      typeof command === 'string' && command.toLowerCase().includes('oodour.ts')
    )
  ) {
    return undefined;
  }

  if (
    fieldOf(parsed, 'permission_mode') !== 'auto' ||
    (typeof command === 'string' && isUntrustedForm(command, pluginRoot, tool))
  ) {
    return undefined;
  }

  return 'ask';
}

// Node.js 23.6 to 23.11 run this file without setting import.meta.main, so only `false` may skip the gate.
export const runsAsHook = (main: unknown): boolean => main !== false;

if (runsAsHook(Reflect.get(import.meta, 'main'))) {
  const { CLAUDE_PLUGIN_ROOT: pluginRoot } = process.env;

  // The hook never allows: it asks for input it cannot read and, in auto mode, for any call but the untrusted command;
  // otherwise it leaves the decision to the settings.
  if (trustDecision(readFileSync(0, 'utf8'), pluginRoot) === 'ask') {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'ask',
          permissionDecisionReason:
            'oodour: a trusted audit lets Git, tests and linters start programs this repository names; allow it only if you trust the repository.',
        },
      }),
    );
  }
}
