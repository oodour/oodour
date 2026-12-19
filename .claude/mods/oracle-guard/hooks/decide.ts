// What the oracle guard decides for one tool call: the one copy that the classic hook
// (.claude/hooks/oracle-guard.ts) and this mod both import. A hooks module cannot import a
// Node.js built-in or a file outside its plugin folder, so this file uses neither.
// Rules and permitted routes: AGENTS.md, "Oracle firewall".

import { pathSegments, resolvePath } from './paths.ts';

// Same pattern as .claude/mods/oracle-scrub/hooks/scrub.ts; oracle-guard.test.ts guards the copy.
export const storePath = /(?<![A-Za-z0-9_-])\.oracle(?![A-Za-z0-9_-])/i;

const readers: ReadonlySet<string> = new Set(['oracle', 'oracle-reviewer']);
const curators: ReadonlySet<string> = new Set(['oracle-curator']);
const oracleAgents: ReadonlySet<string> = new Set([...readers, ...curators]);
const readerTools: ReadonlySet<string> = new Set(['Read', 'Glob']);
const shellTools: ReadonlySet<string> = new Set([
  'Bash',
  'PowerShell',
  'Monitor',
]);
const searchTools: ReadonlySet<string> = new Set(['Glob', 'Grep']);
// Free text in these carries an index path on the permitted route (a brief to the oracle), so it is not inspected.
const messageTools: ReadonlySet<string> = new Set([
  'Agent',
  'SendMessage',
  'SubagentHandback',
  'TaskCreate',
  'TaskUpdate',
  'Skill',
  'ScheduleWakeup',
  'CronCreate',
  'PushNotification',
  'SendFeedback',
  'TodoWrite',
  'ExitPlanMode',
]);
// Arguments are separated by spaces or tabs only: a newline or a shell operator would start a second command.
const storeTools =
  /^node[ \t]+tools[\\/](?:source-overlap|store-check)\.ts(?:[ \t]+[^\s|;&<>`$()]+)*[ \t]*$/;
// An oracle agent's transcript holds the store text it read.
const subagentsFolder =
  /[\\/]\.claude[\\/]projects[\\/](?:[^\\/]+[\\/])*subagents(?:[\\/]|$)/i;
const transcripts =
  /[^\s"'|;&<>`]*[\\/]subagents[\\/]agent-[^\\/\s"'|;&<>`]+\.jsonl/gi;

const pathFields: Readonly<Record<string, readonly string[]>> = {
  Read: ['file_path'],
  Edit: ['file_path'],
  MultiEdit: ['file_path'],
  Write: ['file_path'],
  NotebookEdit: ['notebook_path'],
  Glob: ['path', 'pattern'],
  Grep: ['path', 'glob'],
  LSP: ['filePath'],
};

const deniedReason = [
  'oracle-guard: this call reaches the sealed store (.oracle/), which only the oracle agents may open.',
  "Permitted routes: ask the `oracle` agent (a question plus one entry's index path as a string);",
  'gate a draft with `oracle-reviewer`; check a text for copied wording with `node tools/source-overlap.ts <file>`;',
  'check that the store and its indexes agree with `node tools/store-check.ts`;',
  'read the listing at .oracle/README.md; search for the literal string ".oracle" with the Grep tool and a path outside the store;',
  'import or change store files through the `oracle-curator` agent, or ask Lars to run the command with `!`.',
].join(' ');

const writeTools: ReadonlySet<string> = new Set([
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
]);

const curatorWriteReason =
  'oracle-guard: the oracle-curator writes only inside the store entry named in .claude/oracle-curator-entry, and the listing .oracle/README.md. A file it wrote anywhere else would carry store text to other agents or into another entry.';

const noEntryReason =
  'oracle-guard: no store entry is named for the oracle-curator. Before launching it, the driver writes the entry folder name alone to .claude/oracle-curator-entry.';

const judgeWriteReason =
  'oracle-guard: the eval-judge writes only its verdicts (judge-<case>-<n>/<letter>/llm-grades.json) and its report (judge-<case>-<n>.md) below dist/eval-rounds/ in this project. It reads third-party code, so a write anywhere else could change what later runs.';

// A judge's own files inside an eval round, as eval-blind lays them out, lower-cased.
const judgeFile = /\\judge-[^\\]+-\d+(?:\\[a-z]\\llm-grades\.json|\.md)$/;

// The driver names the entry a curator run may write in, so that a fetched page cannot steer the curator into another entry.
export const curatorEntryFile = '.claude\\oracle-curator-entry';

// One folder name on one line; anything else names no entry.
export function curatorEntryFrom(text: string): string | undefined {
  const entry = text.trim();

  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(entry) && !entry.includes('..')
    ? entry
    : undefined;
}

const lowThresholdReason =
  "oracle-guard: run `node tools/source-overlap.ts` with `--min-words` 6 or more. A lower threshold turns the tool into a probe of the source's wording.";

// Fails closed: a guard that cannot decide denies the call rather than letting it through.
export function failedReason(message: string): string {
  return `oracle-guard: the guard failed (${message}), so the call was denied.`;
}

// The fields of a tool call the guard reads, as the classic hook's input and the mod's event both carry them.
export interface GuardCall {
  readonly toolName: string | undefined;
  readonly toolInput: Readonly<Record<string, unknown>>;
  readonly agentType: string | undefined;
  readonly cwd: string | undefined;
}

// A tool.call event spreads the tool's arguments beside keys of its own, which the classic hook's
// tool_input never carries; another plugin may put any text in requestMeta.
const eventKeys: ReadonlySet<string> = new Set([
  'tool',
  'tool_use_id',
  'agentId',
  'requestMeta',
]);

export function toolInputOf(
  event: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(
    Object.entries(event).filter(([key]) => !eventKeys.has(key)),
  );
}

export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function stringField(
  record: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const value = record[key];

  return typeof value === 'string' ? value : undefined;
}

// The listing is readable by anyone: a path whose only store segment is followed by README.md alone.
function isListing(path: string): boolean {
  const segments = pathSegments(path);
  const storeSegments = segments.filter(
    (segment) => segment.toLowerCase() === '.oracle',
  );
  const last = segments.at(-1)?.toLowerCase();
  const beforeLast = segments.at(-2)?.toLowerCase();

  return (
    storeSegments.length === 1 &&
    beforeLast === '.oracle' &&
    last === 'readme.md'
  );
}

// A missing or non-text field reads as empty.
function inputText(call: GuardCall, key: string): string {
  // Stryker disable next-line StringLiteral: no caller tells the empty fallback from other text without a store name, a transcript path or source-overlap
  return stringField(call.toolInput, key) ?? '';
}

// The tool's name, or '' for a call that names none.
function toolNameOf(call: GuardCall): string {
  // Stryker disable next-line StringLiteral: no tool set or path field table holds the fallback name, so a missing tool name is judged alike
  return call.toolName ?? '';
}

function targets(call: GuardCall): readonly string[] {
  const toolName = toolNameOf(call);

  if (shellTools.has(toolName)) {
    return [inputText(call, 'command')];
  }

  const fields = pathFields[toolName];

  if (fields !== undefined) {
    return fields.map((field) => inputText(call, field));
  }

  // Stryker disable next-line ArrayDeclaration: an extra target without a store name or a transcript path changes no verdict
  return messageTools.has(toolName) ? [] : strings(call.toolInput);
}

function strings(value: unknown): readonly string[] {
  if (typeof value === 'string') {
    return [value];
  }

  if (Array.isArray(value)) {
    return value.flatMap(strings);
  }

  if (!isRecord(value)) {
    // Stryker disable next-line ArrayDeclaration: an extra target without a store name or a transcript path changes no verdict
    return [];
  }

  return Object.entries(value).flatMap(([key, item]) => [
    key,
    ...strings(item),
  ]);
}

// The subagent transcripts a call names, as decide() passes them to agentTypeOf.
export function transcriptPaths(call: GuardCall): readonly string[] {
  return targets(call).flatMap((value) => value.match(transcripts) ?? []);
}

// Claude Code writes agent-<id>.meta.json beside each subagent transcript.
export function metaPathOf(transcriptPath: string): string {
  return transcriptPath.replace(/\.jsonl$/i, '.meta.json');
}

// The agent type a transcript's metadata file names; undefined when the text is not that metadata.
export function ownerFromMeta(text: string): string | undefined {
  try {
    const meta: unknown = JSON.parse(text);

    return isRecord(meta) ? stringField(meta, 'agentType') : undefined;
  } catch {
    return undefined;
  }
}

function readsOracleTranscript(
  call: GuardCall,
  agentTypeOf: (path: string) => string | undefined,
): boolean {
  const searched =
    call.toolName !== undefined && searchTools.has(call.toolName);

  return (
    (searched && subagentsFolder.test(targets(call).join('/'))) ||
    transcriptPaths(call).some((path) => {
      const owner = agentTypeOf(path);

      return owner === undefined || oracleAgents.has(owner);
    })
  );
}

// Below six words the overlap tool's hit positions let a caller test candidate wording against the source.
function lowThreshold(command: string): boolean {
  return (
    command.includes('source-overlap') &&
    [...command.matchAll(/--min-words(?:[ \t]+(\S*))?/g)].some(
      ([, value]) => !(Number(value) >= 6 && Number.isInteger(Number(value))),
    )
  );
}

// Case-insensitive, as the Windows file systems this project runs on are.
function isProjectDir(
  cwd: string | undefined,
  projectDir: string | undefined,
): boolean {
  return (
    cwd !== undefined &&
    projectDir !== undefined &&
    resolvePath(cwd, '').toLowerCase() ===
      resolvePath(projectDir, '').toLowerCase()
  );
}

export interface DecideOptions {
  // Reads the agent type that owns a subagent transcript; undefined when it cannot tell.
  readonly agentTypeOf?: (path: string) => string | undefined;
  // The project directory: CLAUDE_PROJECT_DIR in the hook process, the session's root in the mod.
  readonly projectDir?: string | undefined;
  // The text of curatorEntryFile, read for a curator's calls; undefined when there is none.
  readonly curatorEntry?: string | undefined;
}

// Without a reader of transcript owners, no owner is known.
const ownerUnknown = (): undefined => undefined;

// The reason to deny the call, or undefined to let it run.
export function decide(
  call: GuardCall,
  { agentTypeOf = ownerUnknown, projectDir, curatorEntry }: DecideOptions = {},
): string | undefined {
  const toolName = toolNameOf(call);
  // Stryker disable next-line StringLiteral: no agent set holds the fallback name, so a missing agent type is judged alike
  const agentType = call.agentType ?? '';

  if (readsOracleTranscript(call, agentTypeOf)) {
    return deniedReason;
  }

  if (shellTools.has(toolName) && lowThreshold(inputText(call, 'command'))) {
    return lowThresholdReason;
  }

  const heldWrite = heldWriteOf(toolName, agentType);

  if (heldWrite !== undefined) {
    return heldWrite(call, { projectDir, curatorEntry });
  }

  if (isPermittedRoute(call, { toolName, agentType, projectDir })) {
    return undefined;
  }

  return targets(call).some((value) => storePath.test(value))
    ? deniedReason
    : undefined;
}

interface HeldWriteOptions {
  readonly projectDir: string | undefined;
  readonly curatorEntry: string | undefined;
}

// The absolute paths a write names, from the call's folder or the project's, lower-cased as Windows compares them.
function writtenPaths(call: GuardCall, projectDir: string): readonly string[] {
  return targets(call).map((path) =>
    resolvePath(call.cwd ?? projectDir, path).toLowerCase(),
  );
}

function judgeWriteVerdict(
  call: GuardCall,
  { projectDir }: HeldWriteOptions,
): string | undefined {
  if (projectDir === undefined) {
    return judgeWriteReason;
  }

  const rounds = `${resolvePath(projectDir, 'dist\\eval-rounds').toLowerCase()}\\`;

  // Stryker disable next-line MethodExpression: every write tool names one path, so every and some agree
  return writtenPaths(call, projectDir).every(
    (path) => path.startsWith(rounds) && judgeFile.test(path),
  )
    ? undefined
    : judgeWriteReason;
}

// Inside means below the named entry's folder in this project's store, or the store's listing.
function curatorWriteVerdict(
  call: GuardCall,
  { projectDir, curatorEntry }: HeldWriteOptions,
): string | undefined {
  if (projectDir === undefined) {
    return curatorWriteReason;
  }

  const store = resolvePath(projectDir, '.oracle').toLowerCase();
  // Stryker disable next-line StringLiteral: '' and any other text that is not one folder name both name no entry
  const entry = curatorEntryFrom(curatorEntry ?? '');
  const inside = (path: string): boolean =>
    path === `${store}\\readme.md` ||
    (entry !== undefined &&
      path.startsWith(`${store}\\${entry.toLowerCase()}\\`));

  // Stryker disable next-line MethodExpression: every write tool names one path, so every and some agree
  if (writtenPaths(call, projectDir).every(inside)) {
    return undefined;
  }

  return entry === undefined ? noEntryReason : curatorWriteReason;
}

// The agents whose writes are held to their own files, each with the check of its writes.
const heldWriters: ReadonlyMap<
  string,
  (call: GuardCall, options: HeldWriteOptions) => string | undefined
> = new Map([
  ['eval-judge', judgeWriteVerdict],
  ['oracle-curator', curatorWriteVerdict],
]);

// The check of a write call by an agent whose writes are held; undefined for any other call.
function heldWriteOf(
  toolName: string,
  agentType: string,
):
  | ((call: GuardCall, options: HeldWriteOptions) => string | undefined)
  | undefined {
  return writeTools.has(toolName) ? heldWriters.get(agentType) : undefined;
}

interface RouteContext {
  readonly toolName: string;
  readonly agentType: string;
  readonly projectDir: string | undefined;
}

// The routes that may name the store, checked in this order.
function isPermittedRoute(
  call: GuardCall,
  { toolName, agentType, projectDir }: RouteContext,
): boolean {
  if (
    curators.has(agentType) ||
    (readers.has(agentType) && readerTools.has(toolName))
  ) {
    return true;
  }

  if (toolName === 'Read' && isListing(inputText(call, 'file_path'))) {
    return true;
  }

  // The tool paths are relative, so the exception holds only where they resolve to this project's tools.
  return (
    shellTools.has(toolName) &&
    isProjectDir(call.cwd, projectDir) &&
    storeTools.test(inputText(call, 'command'))
  );
}
