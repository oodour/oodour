// Reads one eval case in `claude plugin eval`'s format (prompt.md and graders/*.md with YAML front matter, and
// case.yaml for a case with a scaffold script), so the hybrid runner and `claude plugin eval` share their cases.
// Repository-only; nothing here ships with the plugin.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parse } from 'yaml';
import {
  type Assertion,
  isCommand,
  type ToolUsedCheck,
} from './eval-layout.ts';
import { isListOf, isRecord, isString } from './json-values.ts';

export interface EvalCase {
  readonly name: string;
  readonly folder: string;
  // The prompt without its front matter, as the session gets it.
  readonly prompt: string;
  readonly allowedTools: readonly string[];
  readonly maxTurns: number | null;
  readonly timeoutMinutes: number;
  // The scaffold script's absolute path, or null for a case that starts in an empty folder.
  readonly scaffold: string | null;
  readonly assertions: readonly Assertion[];
}

export interface FrontMatter {
  readonly data: Readonly<Record<string, unknown>>;
  readonly body: string;
}

export function frontMatter(text: string, file: string): FrontMatter {
  const found = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)/.exec(text);

  if (found === null) {
    throw new Error(`${file} has no YAML front matter`);
  }

  // Stryker disable next-line StringLiteral: both groups always take part in a match, so the fallback never applies
  const data: unknown = parse(found[1] ?? '');

  if (!isRecord(data)) {
    throw new Error(`${file}: the front matter is not a mapping`);
  }

  // Stryker disable next-line StringLiteral: both groups always take part in a match, so the fallback never applies
  return { data, body: (found[2] ?? '').trim() };
}

function optionalCount(
  value: unknown,
  field: string,
  file: string,
): number | null {
  if (value === undefined) {
    return null;
  }

  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
    throw new Error(`${file}: ${field} must be a whole number of at least 0`);
  }

  return value;
}

function withOnly(arm: unknown, tool: unknown, file: string): boolean {
  if (arm === undefined) {
    return tool === 'Skill';
  }

  if (arm !== 'with-only' && arm !== 'both') {
    throw new Error(`${file}: arm must be with-only or both`);
  }

  return arm === 'with-only';
}

// A `tool_used` grader passes when the matching calls number from `min` (default 1) to `max` (default no limit); a
// `tool: Skill` grader without an `arm` counts as with-only, as `claude plugin eval` counts it.
export function parseGrader(file: string, text: string): Assertion {
  const { data, body } = frontMatter(text, file);
  const read = graderReaders.get(data['type']);

  if (read === undefined) {
    throw new Error(`${file}: type must be tool_used, llm or check`);
  }

  return read(basename(file, '.md'), body, data, file);
}

type GraderReader = (
  name: string,
  body: string,
  data: Readonly<Record<string, unknown>>,
  file: string,
) => Assertion;

// Keyed by the front matter's `type`, whatever value it holds, so an unknown type finds no reader.
const graderReaders: ReadonlyMap<unknown, GraderReader> = new Map<
  unknown,
  GraderReader
>([
  [
    'llm',
    (name, body, { arm }, file) => ({
      type: 'llm',
      name,
      text: body,
      withOnly: withOnly(arm, undefined, file),
      toolUsed: null,
    }),
  ],
  ['tool_used', toolUsedGrader],
  ['check', checkGrader],
]);

function toolUsedGrader(
  name: string,
  body: string,
  {
    tool,
    input_match: inputMatch,
    min,
    max,
    arm,
  }: Readonly<Record<string, unknown>>,
  file: string,
): Assertion {
  const call = toolCall(tool, inputMatch, file);

  return {
    type: 'tool_used',
    name,
    text: body,
    withOnly: withOnly(arm, call.tool, file),
    toolUsed: { ...call, ...callCounts(min, max, file) },
  };
}

function checkGrader(
  name: string,
  body: string,
  { arm, command }: Readonly<Record<string, unknown>>,
  file: string,
): Assertion {
  if (!isCommand(command)) {
    throw new Error(
      `${file}: a check grader needs a command, a list of strings`,
    );
  }

  // The suite folder holds the case folder, which holds `graders/`. A test keeps that suite's scaffolds from fetching
  // code, so a check runs only code the scaffold and the session wrote.
  if (basename(dirname(dirname(dirname(file)))) !== 'oodour-change') {
    throw new Error(
      `${file}: a check grader runs on the host, so only a case in evals/oodour-change/ may hold one`,
    );
  }

  return {
    type: 'check',
    name,
    text: body,
    withOnly: withOnly(arm, undefined, file),
    toolUsed: null,
    command: [...command],
  };
}

// How many matching calls a tool_used grader accepts: from min (default 1) to max (default no limit).
function callCounts(
  min: unknown,
  max: unknown,
  file: string,
): Pick<ToolUsedCheck, 'min' | 'max'> {
  return {
    min: optionalCount(min, 'min', file) ?? 1,
    max: optionalCount(max, 'max', file),
  };
}

// The tool a tool_used grader counts calls of, and the pattern their input must match, or null for any input.
function toolCall(
  tool: unknown,
  inputMatch: unknown,
  file: string,
): Pick<ToolUsedCheck, 'tool' | 'inputMatch'> {
  if (typeof tool !== 'string' || tool === '') {
    throw new Error(`${file}: a tool_used grader needs a tool`);
  }

  if (inputMatch !== undefined && typeof inputMatch !== 'string') {
    throw new Error(`${file}: input_match must be a string`);
  }

  return { tool, inputMatch: inputMatch ?? null };
}

function scaffoldScript(folder: string): string | null {
  const file = join(folder, 'case.yaml');

  if (!existsSync(file)) {
    return null;
  }

  const parsed: unknown = parse(readFileSync(file, 'utf8'));
  const context = isRecord(parsed) ? parsed['context'] : undefined;
  const script = isRecord(context) ? context['scaffold_script'] : undefined;

  if (script === undefined) {
    return null;
  }

  if (typeof script !== 'string') {
    throw new Error(`${file}: context.scaffold_script must be a string`);
  }

  return join(folder, script).replaceAll('\\', '/');
}

export const defaultTimeoutMinutes = 15;

export function readCase(folder: string): EvalCase {
  const promptFile = join(folder, 'prompt.md');
  const { data, body } = frontMatter(
    readFileSync(promptFile, 'utf8'),
    promptFile,
  );
  const {
    allowed_tools: allowedTools,
    max_turns: maxTurns,
    timeout_seconds: timeoutSeconds,
  } = data;

  const tools = toolNames(allowedTools, promptFile);
  const minutes = timeoutMinutes(timeoutSeconds, promptFile);
  const assertions = readGraders(join(folder, 'graders'));

  return {
    name: basename(folder),
    folder: folder.replaceAll('\\', '/'),
    prompt: body,
    allowedTools: tools,
    maxTurns: optionalCount(maxTurns, 'max_turns', promptFile),
    timeoutMinutes: minutes,
    scaffold: scaffoldScript(folder),
    assertions,
  };
}

function toolNames(value: unknown, promptFile: string): string[] {
  if (!isListOf(value, isString)) {
    throw new Error(
      `${promptFile}: allowed_tools must be a list of tool names`,
    );
  }

  return [...value];
}

function timeoutMinutes(timeoutSeconds: unknown, promptFile: string): number {
  if (timeoutSeconds === undefined) {
    return defaultTimeoutMinutes;
  }

  if (typeof timeoutSeconds !== 'number' || timeoutSeconds <= 0) {
    throw new Error(`${promptFile}: timeout_seconds must be a positive number`);
  }

  return timeoutSeconds / 60;
}

function readGraders(graders: string): Assertion[] {
  // Stryker disable next-line MethodExpression: the CI runner lists a folder's names already sorted, so no test there can tell; the order test catches it on Windows
  return readdirSync(graders)
    .filter((name) => name.endsWith('.md'))
    .sort()
    .map((name) =>
      parseGrader(
        join(graders, name),
        readFileSync(join(graders, name), 'utf8'),
      ),
    );
}
