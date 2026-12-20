// Runs the cases of a hybrid eval iteration: each case in `claude plugin eval`'s format, each configuration, model and
// run as its own slim `claude -p` session, where a skill's own `allowed-tools` grant its command. Repository-only;
// nothing here ships with the plugin.
//
//   node tools/evals/eval-run.ts setup <iteration dir> --work-root <dir> [--case <glob>]
//   node tools/evals/eval-run.ts run <iteration dir> --work-root <dir> [--case <glob>] [--concurrency 2]
//     [--run-slim <run-slim.ts>] [--lock <heavy-lock.ts> --lock-owner <name>]
//   node tools/evals/eval-run.ts rerun <iteration dir> <run dir>... [the options of run]
//
// setup writes each case's metadata and prompt into the iteration and makes each run's working copy that is missing,
// running the case's scaffold script there. run starts every run that has no result yet. rerun moves the named runs
// and their working copies into set-aside-<n> folders, makes fresh working copies and runs them again. Each run prints
// one `<run dir> exit <status>` line, `limit` for a run the usage limit stopped and `unchecked` for one that ended
// because auto mode could not check an action; the command exits 1 when any run did not exit 0.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, matchesGlob, relative } from 'node:path';
import { parseArgs } from 'node:util';
import {
  defaultTimeoutMinutes,
  readCase,
  type EvalCase,
} from './eval-cases.ts';
import {
  absolute,
  checksFile,
  evalFolder,
  isCheck,
  outputsFolder,
  promptFile,
  readIteration,
  resultFile,
  runFolder,
  writeEvalMetadata,
  type Assertion,
  type CheckResult,
  type Iteration,
} from './eval-layout.ts';
import { isRecord, readJson, writeJson } from './json-values.ts';
import { slimOutput, stopReason, type StopReason } from './slim-output.ts';

export interface PlannedRun {
  readonly caseName: string;
  readonly config: string;
  readonly plugin: string | null;
  readonly model: string;
  readonly run: number;
  readonly runDir: string;
  readonly workCopy: string;
}

// A working copy's name must not tell a judge its configuration: the sessions' calls and reports are full of its path.
function opaque(...parts: readonly (string | number)[]): string {
  return createHash('sha256')
    .update(parts.join('\0'))
    .digest('hex')
    .slice(0, 10);
}

// One working copy per case, configuration, model and run, under <work root>/<iteration name>/.
export function planRuns(
  iterationDir: string,
  iteration: Iteration,
  caseNames: readonly string[],
  workRoot: string,
): PlannedRun[] {
  const label = basename(iterationDir);
  const runs = (model: string): number[] => {
    // Stryker disable next-line MuirProteusJsNumericLiteral: readIteration gives every model a run count, so the fallback is there only for the type
    const count = iteration.runs[model] ?? 0;

    return Array.from({ length: count }, (_, index) => index + 1);
  };

  return caseNames.flatMap((caseName) =>
    Object.entries(iteration.configs).flatMap(([config, plugin]) =>
      iteration.models.flatMap((model) =>
        runs(model).map((run) => ({
          caseName,
          config,
          plugin,
          model,
          run,
          runDir: runFolder(
            evalFolder(iterationDir, caseName, model),
            config,
            run,
          ),
          workCopy: `${workRoot}/${label}/${opaque(iterationDir, caseName, config, model, run)}`,
        })),
      ),
    ),
  );
}

// The plugin's skills as `<plugin name>:<skill>`: the name from its manifest, a skill per folder with a SKILL.md.
export function pluginSkills(plugin: string): string[] {
  const manifest = readJson(join(plugin, '.claude-plugin', 'plugin.json'));
  const name = isRecord(manifest) ? manifest['name'] : undefined;

  if (typeof name !== 'string') {
    throw new Error(`${plugin}/.claude-plugin/plugin.json names no plugin`);
  }

  const skills = join(plugin, 'skills');

  return existsSync(skills)
    ? // Stryker disable next-line MethodExpression: the CI runner lists a folder's names already sorted, so no test there can tell
      readdirSync(skills)
        .filter((skill) => existsSync(join(skills, skill, 'SKILL.md')))
        .sort()
        .map((skill) => `${name}:${skill}`)
    : [];
}

export interface Rules {
  readonly allow: readonly string[];
  readonly deny: readonly string[];
}

// Read, Glob and Grep need no rule. `-p` mode refuses a Skill call without a rule, so Skill becomes one rule per
// skill. A listed Bash or PowerShell gets no rule, so only a skill's own pre-approved command runs; an unlisted one is
// denied, as are Agent, WebFetch and WebSearch, because `claude plugin eval` does not offer a tool the case does not
// list. Any other listed tool passes through as a rule.
export function permissionRules(
  allowedTools: readonly string[],
  skills: readonly string[],
): Rules {
  const noRule = ['Read', 'Glob', 'Grep', 'Bash', 'PowerShell'];
  const denyUnlisted = ['Agent', 'WebFetch', 'WebSearch', 'Bash', 'PowerShell'];

  return {
    allow: allowedTools.flatMap((tool) => {
      if (tool === 'Skill') {
        return skills.map((skill) => `Skill(${skill})`);
      }

      return noRule.includes(tool) ? [] : [tool];
    }),
    deny: denyUnlisted.filter((tool) => !allowedTools.includes(tool)),
  };
}

// Where the session works, what it reads as its prompt and where it writes its output.
function sessionFiles(iterationDir: string, run: PlannedRun): string[] {
  return [
    ...['--cwd', run.workCopy],
    ...[
      '--prompt-file',
      promptFile(evalFolder(iterationDir, run.caseName, run.model)),
    ],
    ...['--out', resultFile(run.runDir)],
  ];
}

// `--offline` gives the session a read-only allow list instead of Lars's own, which allows `node *` and would let any
// command run; `--rules none` leaves out the curated rules, as a `claude plugin eval` run has none.
export function slimArgs(
  iterationDir: string,
  run: PlannedRun,
  evalCase: Pick<EvalCase, 'allowedTools' | 'timeoutMinutes'>,
  skills: readonly string[],
): string[] {
  const { allow, deny } = permissionRules(evalCase.allowedTools, skills);

  return [
    ...sessionFiles(iterationDir, run),
    ...(run.plugin === null ? [] : ['--plugin-dir', run.plugin]),
    ...['--model', run.model, '--timeout-min', String(evalCase.timeoutMinutes)],
    ...['--rules', 'none', '--offline'],
    ...(allow.length === 0 ? [] : ['--allow', allow.join(' ')]),
    ...(deny.length === 0 ? [] : ['--deny', deny.join(' ')]),
  ];
}

export type Scaffold = (script: string, cwd: string) => void;

// Each model's eval folder gets eval_metadata.json and the prompt without its front matter; each run without a working
// copy gets one, scaffolded when its case has a script. A scaffold must not write what Claude Code reads as settings or
// instructions for the session.
export function setup(
  iterationDir: string,
  cases: readonly (EvalCase & { readonly id: number })[],
  plan: readonly PlannedRun[],
  scaffold: Scaffold,
): string[] {
  cases.forEach((evalCase) => {
    new Set(
      plan
        .filter((run) => run.caseName === evalCase.name)
        .map((run) => run.model),
    ).forEach((model) => {
      writeEvalFolder(evalFolder(iterationDir, evalCase.name, model), evalCase);
    });
  });

  const made = plan.filter((run) => !existsSync(run.workCopy));

  made.forEach((run) => {
    makeWorkCopy(run, caseNamed(cases, run.caseName).scaffold, scaffold);
  });

  return made.map((run) => run.workCopy);
}

function writeEvalFolder(
  folder: string,
  evalCase: EvalCase & { readonly id: number },
): void {
  writeEvalMetadata(folder, {
    eval_id: evalCase.id,
    eval_name: evalCase.name,
    prompt: evalCase.prompt,
    allowed_tools: evalCase.allowedTools,
    max_turns: evalCase.maxTurns,
    assertions: evalCase.assertions,
  });
  writeFileSync(promptFile(folder), `${evalCase.prompt}\n`);
}

function makeWorkCopy(
  run: PlannedRun,
  script: string | null,
  scaffold: Scaffold,
): void {
  mkdirSync(run.workCopy, { recursive: true });

  if (script !== null) {
    scaffold(script, run.workCopy);
  }

  const steering = sessionPathsIn(run.workCopy);

  if (steering.length > 0) {
    // A copy left behind would count as made, and a later setup would skip it unchecked.
    rmSync(run.workCopy, { recursive: true, force: true });
    throw new Error(
      `the scaffold of ${run.caseName} wrote ${steering.join(', ')} into ${run.workCopy}, which would apply to the session`,
    );
  }
}

// The paths in a working copy that Claude Code reads as settings or instructions for a session started there, at any
// depth: a CLAUDE.md or .claude folder below the top loads once the session works in that folder. Names match in any
// case, as the file systems of Windows and macOS do.
function sessionPathsIn(workCopy: string): string[] {
  const sessionNames = new Set([
    '.claude',
    '.mcp.json',
    'claude.md',
    'claude.local.md',
  ]);

  return readdirSync(workCopy, { recursive: true, encoding: 'utf8' })
    .filter((path) => sessionNames.has(basename(path).toLowerCase()))
    .map((path) => path.replaceAll('\\', '/'));
}

function caseNamed<T extends Pick<EvalCase, 'name'>>(
  cases: readonly T[],
  name: string,
): T {
  const found = cases.find((evalCase) => evalCase.name === name);

  if (found === undefined) {
    throw new Error(`no case named ${name} in the iteration`);
  }

  return found;
}

// The runs `run` starts: those without a result. A run that started and left none, or has no working copy, refuses.
export function pendingRuns(plan: readonly PlannedRun[]): PlannedRun[] {
  const pending = plan.filter((run) => !existsSync(resultFile(run.runDir)));
  const started = pending.filter((run) =>
    existsSync(outputsFolder(run.runDir)),
  );
  const unscaffolded = pending.filter((run) => !existsSync(run.workCopy));

  if (started.length > 0) {
    throw new Error(
      `these runs started and left no result; start them over with rerun: ${started.map((run) => run.runDir).join(', ')}`,
    );
  }

  if (unscaffolded.length > 0) {
    throw new Error(
      `these runs have no working copy; run setup first: ${unscaffolded.map((run) => `${run.runDir} (${run.workCopy})`).join(', ')}`,
    );
  }

  return pending;
}

// Moves what a rerun replaces out of the globs the grading scripts read, keeping it for a look later.
export function setAside(root: string, paths: readonly string[]): void {
  // Stryker disable next-line ArrayDeclaration: a root that does not exist holds no set-aside folder, and no path below it to move
  const taken = new Set(existsSync(root) ? readdirSync(root) : []);
  const number = firstFree(taken);

  paths
    .filter((path) => existsSync(path))
    .forEach((path) => {
      const aside = `${root}/set-aside-${String(number)}/${relative(root, path)}`;
      mkdirSync(dirname(aside), { recursive: true });
      renameSync(path, aside);
    });
}

// The number of the first set-aside-<n> folder that the root does not hold.
function firstFree(taken: ReadonlySet<string>, candidate = 1): number {
  return taken.has(`set-aside-${String(candidate)}`)
    ? firstFree(taken, candidate + 1)
    : candidate;
}

// A heavy-lock part holds the machine for 30 minutes at most, so waiting sessions get a turn between parts; a wave
// whose worst case is longer is booked whole, as slotMinutes says.
const partMinutes = 30;

// The minutes a part books for the runs still to start: 30 while their waves at their worst case need more, less when
// they fit in less, and one whole wave when a wave alone passes 30.
export function slotMinutes(
  pending: number,
  concurrency: number,
  worstMinutes: number,
): number {
  return Math.max(
    worstMinutes,
    Math.min(partMinutes, Math.ceil(pending / concurrency) * worstMinutes),
  );
}

export type RunStatus = number | StopReason;

export interface Ran {
  readonly failed: readonly string[];
  readonly unstarted: readonly PlannedRun[];
}

/** How many runs go at once, and whether one more may start now. */
export interface Pace {
  readonly concurrency: number;
  readonly canStart: () => boolean;
}

// Starts the runs at the pace, reports one line per run as it ends, and gives back the run folders that did not exit 0
// and the runs it did not start. A session that throws fails the whole only once every other session has ended, so a
// caller's lock outlives them all.
export async function runAll(
  runs: readonly PlannedRun[],
  { concurrency, canStart }: Pace,
  start: (run: PlannedRun) => Promise<RunStatus>,
  report: (line: string) => void,
): Promise<Ran> {
  const queue = [...runs];
  const failed: string[] = [];
  const next = (): PlannedRun | undefined =>
    canStart() ? queue.shift() : undefined;
  const worker = async (): Promise<void> => {
    for (let run = next(); run !== undefined; run = next()) {
      const status = await start(run);
      report(`${run.runDir} exit ${String(status)}`);

      if (status !== 0) {
        failed.push(run.runDir);
      }
    }
  };
  const settled = await Promise.allSettled(
    Array.from({ length: Math.min(concurrency, runs.length) }, worker),
  );
  const thrown = settled.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected',
  );

  if (thrown !== undefined) {
    throw thrown.reason;
  }

  return { failed, unstarted: queue };
}

// A usage limit, or auto mode failing to check an action, ends a session with exit 1; its output file tells either
// from a failed run.
export function runStatus(status: number | null, out: string): RunStatus {
  const reason = existsSync(out) ? stopReason(slimOutput(readJson(out))) : null;

  return reason ?? status ?? 1;
}

/** What the command needs from outside: sessions, scaffold scripts, the heavy lock, the clock and the console. */
export interface RunDeps {
  /** Starts run-slim with the arguments, writing to `out`, and gives back its exit code. */
  readonly slimRun: (
    runSlim: string,
    args: readonly string[],
    out: string,
  ) => Promise<number | null>;
  readonly scaffold: (script: string, cwd: string) => void;
  /** Runs the heavy-lock script with the arguments and gives back its exit code. */
  readonly heavyLock: (script: string, args: readonly string[]) => number;
  readonly wait: (milliseconds: number) => Promise<void>;
  readonly log: (line: string) => void;
  readonly warn: (line: string) => void;
  /** The process that holds the slot, so the lock can tell when it ends. */
  readonly pid: number;
  /** The clock, in milliseconds, that decides whether a run still fits in its slot. */
  readonly now: () => number;
  /** Runs a check grader's command (program and arguments, no shell) in the folder, and gives back how it ended. */
  readonly runCheck: (
    command: readonly string[],
    cwd: string,
  ) => Promise<CheckResult>;
}

interface Lock {
  readonly script: string;
  readonly owner: string;
}

interface Slot {
  readonly task: string;
  readonly minutes: number;
}

/** Runs work inside a slot of the heavy lock, or straight away when the round takes no lock. */
interface SlotHolder {
  hold<T>(slot: Slot, work: () => Promise<T>): Promise<T>;
}

const noLock: SlotHolder = { hold: (_slot, work) => work() };

// The heavy-lock acquire codes that mean "not yet": another holder has the slot, or this one fell off the waiting list.
const slotHeld = 2;
const droppedFromWaitingList = 4;

function heavyLock(lock: Lock, deps: RunDeps): SlotHolder {
  const call = (args: readonly string[]): number =>
    deps.heavyLock(lock.script, args);

  // Waits for the slot, then retries acquiring it every 30 seconds until it is held.
  const acquire = async (slot: readonly string[]): Promise<void> => {
    const acquiring = ['acquire', ...slot, '--pid', String(deps.pid)];
    call(['wait', ...slot]);

    for (let code = call(acquiring); code !== 0; code = call(acquiring)) {
      if (code === droppedFromWaitingList) {
        call(['wait', ...slot]);
      } else if (code !== slotHeld) {
        throw new Error(`heavy-lock acquire exited ${String(code)}`);
      }

      await deps.wait(30_000);
    }
  };

  return {
    async hold({ task, minutes }, work) {
      await acquire([
        '--owner',
        lock.owner,
        '--task',
        task,
        '--minutes',
        String(minutes),
      ]);

      try {
        return await work();
      } finally {
        call(['release', '--owner', lock.owner]);
      }
    },
  };
}

const usage =
  'usage: eval-run.ts setup|run <iteration dir> | rerun <iteration dir> <run dir>... --work-root <dir> [--case <glob>] [--concurrency n] [--run-slim <file>] [--lock <heavy-lock.ts> --lock-owner <name>]';

const commands = ['setup', 'run', 'rerun'] as const;

type Command = (typeof commands)[number];

const isCommand = (value: string | undefined): value is Command =>
  commands.some((command) => command === value);

interface Options {
  readonly command: Command;
  readonly iteration: string;
  readonly runDirs: readonly string[];
  readonly caseGlob: string;
  readonly concurrency: number;
  readonly workRoot: string;
  readonly runSlim: string;
  readonly lock: Lock | null;
}

const defaultRunSlim = join(
  homedir(),
  '.claude',
  'references',
  'slim-claude-p',
  'run-slim.ts',
);

function parsed(args: readonly string[]) {
  return parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      case: { type: 'string', default: '*' },
      concurrency: { type: 'string', default: '2' },
      'work-root': { type: 'string' },
      'run-slim': { type: 'string', default: defaultRunSlim },
      lock: { type: 'string' },
      'lock-owner': { type: 'string' },
    },
  });
}

type Invocation = Pick<Options, 'command' | 'iteration' | 'runDirs'>;

// `rerun` needs run folders and the other commands take none.
function invocationOf(positionals: readonly string[]): Invocation {
  const [command, iterationDir, ...runDirs] = positionals;

  if (
    iterationDir === undefined ||
    !isCommand(command) ||
    (command === 'rerun') !== runDirs.length > 0
  ) {
    throw new Error(usage);
  }

  return {
    command,
    iteration: absolute(iterationDir),
    runDirs: runDirs.map(absolute),
  };
}

function concurrencyOf(text: string): number {
  const concurrency = Number(text);

  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(
      `--concurrency must be a whole number of at least 1, not ${text}`,
    );
  }

  return concurrency;
}

function lockOf(
  script: string | undefined,
  owner: string | undefined,
): Lock | null {
  if ((script === undefined) !== (owner === undefined)) {
    throw new Error('--lock and --lock-owner go together');
  }

  return script === undefined || owner === undefined ? null : { script, owner };
}

// No default: the OS temporary folder lies under the home folder on Windows, where run-slim refuses to run.
function workRootOf(dir: string | undefined): string {
  if (dir === undefined) {
    throw new Error(
      '--work-root is required: a folder outside the home folder for the working copies of the runs',
    );
  }

  return absolute(dir);
}

function optionsOf(args: readonly string[]): Options {
  const { values, positionals } = parsed(args);

  return {
    ...invocationOf(positionals),
    caseGlob: values.case,
    concurrency: concurrencyOf(values.concurrency),
    runSlim: values['run-slim'],
    lock: lockOf(values.lock, values['lock-owner']),
    workRoot: workRootOf(values['work-root']),
  };
}

/** One invocation: its options, the iteration it reads, the cases it chose and their runs. */
interface Round {
  readonly options: Options;
  readonly described: Iteration;
  readonly chosen: readonly (EvalCase & { readonly id: number })[];
  readonly plan: readonly PlannedRun[];
}

function roundOf(options: Options): Round {
  const described = readIteration(options.iteration);
  const chosen = described.cases
    .map((folder, index) => ({ ...readCase(folder), id: index + 1 }))
    .filter(({ name }) => matchesGlob(name, options.caseGlob));
  const plan = planRuns(
    options.iteration,
    described,
    chosen.map(({ name }) => name),
    options.workRoot,
  );

  return { options, described, chosen, plan };
}

function makeWorkCopies({ options, chosen, plan }: Round, deps: RunDeps): void {
  for (const workCopy of setup(
    options.iteration,
    chosen,
    plan,
    deps.scaffold,
  )) {
    deps.log(`made ${workCopy}`);
  }
}

/** Runs the command line and gives back its exit code; a usage error throws. */
export async function main(
  args: readonly string[],
  deps: RunDeps,
): Promise<number> {
  const round = roundOf(optionsOf(args));
  const { command } = round.options;

  if (command === 'setup') {
    makeWorkCopies(round, deps);

    return 0;
  }

  // Built first, so a broken plugin manifest stops a rerun before it sets anything aside.
  const start = sessionStarter(round, deps);
  const toRun =
    command === 'run' ? pendingRuns(round.plan) : prepareRerun(round, deps);
  const failed = await runInParts(round, toRun, start, deps);

  if (failed.length > 0) {
    deps.warn(`runs that did not exit 0: ${failed.join(', ')}`);

    return 1;
  }

  return 0;
}

/**
 * `rerun`: refuses folders that are not runs of the iteration, sets the named runs and their working copies aside,
 * makes fresh working copies (outside any heavy-lock slot, as setup does) and gives back the runs to start.
 */
function prepareRerun(
  { options, chosen, plan }: Round,
  deps: RunDeps,
): readonly PlannedRun[] {
  const unknown = options.runDirs.filter(
    (runDir) => !plan.some((run) => run.runDir === runDir),
  );

  if (unknown.length > 0) {
    throw new Error(
      `not run folders of ${options.iteration}: ${unknown.join(', ')}`,
    );
  }

  const named = plan.filter(({ runDir }) => options.runDirs.includes(runDir));

  setAside(
    options.iteration,
    named.map(({ runDir }) => runDir),
  );
  setAside(
    `${options.workRoot}/${basename(options.iteration)}`,
    named.map(({ workCopy }) => workCopy),
  );
  setup(options.iteration, chosen, named, deps.scaffold);

  return named;
}

type StartSession = (run: PlannedRun) => Promise<RunStatus>;

/** Starts a run's session with its case's arguments and its plugin's skills, and reads how it ended. */
function sessionStarter(
  { options, described, chosen }: Round,
  deps: RunDeps,
): StartSession {
  const skillsOf = (plugin: string | null): string[] =>
    plugin === null ? [] : pluginSkills(plugin);

  // Reads every plugin's manifest now, so a broken one stops the round before any session starts.
  Object.values(described.configs).forEach(skillsOf);

  return async (run) => {
    const out = resultFile(run.runDir);
    const args = slimArgs(
      options.iteration,
      run,
      caseNamed(chosen, run.caseName),
      skillsOf(run.plugin),
    );

    const status = await deps.slimRun(options.runSlim, args, out);
    await recordChecks(
      run,
      caseNamed(chosen, run.caseName).assertions,
      deps.runCheck,
    );

    return runStatus(status, out);
  };
}

// Runs each check grader's command in the run's working copy, where the session left its edits, so grading only reads.
async function recordChecks(
  run: PlannedRun,
  assertions: readonly Assertion[],
  runCheck: RunDeps['runCheck'],
): Promise<void> {
  const checks: (readonly [string, CheckResult])[] = [];

  for (const check of assertions.filter(isCheck)) {
    checks.push([check.name, await runCheck(check.command, run.workCopy)]);
  }

  if (checks.length > 0) {
    mkdirSync(outputsFolder(run.runDir), { recursive: true });
    writeJson(checksFile(run.runDir), Object.fromEntries(checks));
  }
}

// How long one check may run before it is stopped; the slot books it for every check of a case.
const checkMinutes = 2;

// The worst case of one run: the longest a chosen case's session and its checks may take, with two minutes' margin.
function worstMinutes({ chosen }: Round): number {
  return (
    Math.max(
      defaultTimeoutMinutes,
      ...chosen.map(
        (evalCase) =>
          evalCase.timeoutMinutes +
          evalCase.assertions.filter(isCheck).length * checkMinutes,
      ),
    ) + 2
  );
}

/**
 * Runs the sessions in parts, each in its own slot of the heavy lock, and gives back those that failed. A part starts
 * its first wave whatever its length, then starts a run only while one at its worst case still ends inside the slot;
 * the runs it did not start go to the next part.
 */
async function runInParts(
  round: Round,
  toRun: readonly PlannedRun[],
  start: StartSession,
  deps: RunDeps,
): Promise<string[]> {
  const runPart = partRunner(round, start, deps);
  const failed: string[] = [];
  let pending = toRun;

  for (let part = 1; pending.length > 0; part += 1) {
    const ran = await runPart(part, pending);

    failed.push(...ran.failed);
    pending = ran.unstarted;
  }

  return failed;
}

/** Books a slot for the runs still to start, and starts as many of them as fit in it. */
function partRunner(
  round: Round,
  start: StartSession,
  deps: RunDeps,
): (part: number, runs: readonly PlannedRun[]) => Promise<Ran> {
  const { options } = round;
  const holder = options.lock === null ? noLock : heavyLock(options.lock, deps);
  const worst = worstMinutes(round);

  return (part, runs) => {
    const minutes = slotMinutes(runs.length, options.concurrency, worst);
    const pace = slotPace(options.concurrency, minutes - worst, deps.now);

    return holder.hold(
      { task: partTask(options, part, runs.length), minutes },
      () => runAll(runs, pace, start, deps.log),
    );
  };
}

// The first wave starts whatever its length; after it, a run starts only within `startMinutes` of the first start, which
// comes as the slot is held, so one at its worst case still ends inside the slot.
export function slotPace(
  concurrency: number,
  startMinutes: number,
  now: () => number,
): Pace {
  let lastStart: number | undefined;
  let asked = 0;

  return {
    concurrency,
    canStart: () => {
      lastStart ??= now() + startMinutes * 60_000;
      asked += 1;

      return asked <= concurrency || now() <= lastStart;
    },
  };
}

function partTask(options: Options, part: number, pending: number): string {
  return `oodour hybrid eval ${options.command} ${basename(options.iteration)}, part ${String(part)}: ${String(pending)} slim claude -p runs left, ${String(options.concurrency)} at a time`;
}

// Stryker disable all: the dependencies below start real sessions, scripts and the heavy lock, which no unit test does
function slimRun(
  runSlim: string,
  args: readonly string[],
  out: string,
): Promise<number | null> {
  mkdirSync(dirname(out), { recursive: true });

  return new Promise((done) => {
    const child = spawn(process.execPath, [runSlim, ...args], {
      stdio: 'inherit',
    });
    child.on('close', done);
  });
}

function bashScaffold(script: string, cwd: string): void {
  const result = spawnSync('bash', [script], { cwd, encoding: 'utf8' });

  if (result.status !== 0) {
    throw new Error(`bash ${script} failed in ${cwd}: ${result.stderr}`);
  }
}

// The variables a check may see: enough for a program to start and find a temporary folder. A check runs code the
// session wrote, so the runner's tokens and keys stay out.
const checkVariables = new Set([
  'path',
  'pathext',
  'systemroot',
  'windir',
  'comspec',
  'temp',
  'tmp',
  'tmpdir',
  'home',
  'userprofile',
  'lang',
]);

export function checkEnvironment(
  environment: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(environment).filter(([name]) =>
      checkVariables.has(name.toLowerCase()),
    ),
  );
}

// No shell, so a check names a program file such as `node`; on Windows `npm` is `npm.cmd` and would not start. `node`
// runs as this runner's own Node.js, whatever PATH finds first. The output kept is the end, where a test runner prints
// its summary; a check that runs past its limit ends with status null, and one whose program is missing with a
// negative status.
function runCheck(
  command: readonly string[],
  cwd: string,
): Promise<CheckResult> {
  const [program = '', ...args] = command;
  const child = spawn(program === 'node' ? process.execPath : program, args, {
    cwd,
    env: checkEnvironment(process.env),
    timeout: checkMinutes * 60_000,
  });
  let output = '';
  const keep = (chunk: Buffer | string): void => {
    output = `${output}${String(chunk)}`.slice(-4000);
  };

  child.stdout.on('data', keep);
  child.stderr.on('data', keep);
  child.on('error', (error) => {
    keep(error.message);
  });

  return new Promise((done) => {
    child.on('close', (status) => {
      done({ status, output });
    });
  });
}

const realDeps: RunDeps = {
  slimRun,
  scaffold: bashScaffold,
  runCheck,
  heavyLock: (script, args) =>
    spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' })
      .status ?? 1,
  wait: (milliseconds) =>
    new Promise((done) => {
      setTimeout(done, milliseconds);
    }),
  log: (line) => {
    console.log(line);
  },
  warn: (line) => {
    console.error(line);
  },
  pid: process.pid,
  now: () => Date.now(),
};

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), realDeps);
}
