// Runs the cases of a hybrid eval iteration: each case in `claude plugin eval`'s format, each configuration, model and
// run as its own slim `claude -p` session, where a skill's own `allowed-tools` grant its command. Repository-only;
// nothing here ships with the plugin.
//
//   node tools/evals/eval-run.ts setup <iteration dir> [--case <glob>] [--work-root <dir>]
//   node tools/evals/eval-run.ts run <iteration dir> [--case <glob>] [--concurrency 2] [--work-root <dir>]
//     [--run-slim <run-slim.ts>] [--lock <heavy-lock.ts> --lock-owner <name>]
//   node tools/evals/eval-run.ts rerun <iteration dir> <run dir>... [the options of run]
//
// setup writes each case's metadata and prompt into the iteration and makes each run's working copy that is missing,
// running the case's scaffold script there. run starts every run that has no result yet. rerun moves the named runs
// and their working copies into set-aside-<n> folders, makes fresh working copies and runs them again. Each run prints
// one `<run dir> exit <status>` line, `limit` for a run the usage limit stopped; the command exits 1 when any run
// did not exit 0.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import {
  basename,
  dirname,
  join,
  matchesGlob,
  relative,
  resolve,
} from 'node:path';
import { parseArgs } from 'node:util';
import { readCase, type EvalCase } from './eval-cases.ts';
import {
  evalFolder,
  isRecord,
  readIteration,
  readJson,
  runFolder,
  type Iteration,
} from './eval-layout.ts';
import { limitStopped, slimOutput } from './slim-output.ts';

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
    // Stryker disable next-line LzJsNumericLiteral: readIteration gives every model a run count, so the fallback is there only for the type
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

export function promptFile(iterationDir: string, run: PlannedRun): string {
  return `${evalFolder(iterationDir, run.caseName, run.model)}/prompt.md`;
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
    ...['--cwd', run.workCopy, '--prompt-file', promptFile(iterationDir, run)],
    ...['--out', `${run.runDir}/outputs/result.json`],
    ...(run.plugin === null ? [] : ['--plugin-dir', run.plugin]),
    ...['--model', run.model, '--timeout-min', String(evalCase.timeoutMinutes)],
    ...['--rules', 'none', '--offline'],
    ...(allow.length === 0 ? [] : ['--allow', allow.join(' ')]),
    ...(deny.length === 0 ? [] : ['--deny', deny.join(' ')]),
  ];
}

export type Scaffold = (script: string, cwd: string) => void;

// Each model's eval folder gets eval_metadata.json and the prompt without its front matter; each run without a working
// copy gets one, scaffolded when its case has a script. A scaffold must not write a .claude/settings.json, which would
// apply to the session.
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
  const metadata = {
    eval_id: evalCase.id,
    eval_name: evalCase.name,
    prompt: evalCase.prompt,
    allowed_tools: evalCase.allowedTools,
    max_turns: evalCase.maxTurns,
    assertions: evalCase.assertions,
  };
  mkdirSync(folder, { recursive: true });
  writeFileSync(
    `${folder}/eval_metadata.json`,
    `${JSON.stringify(metadata, null, 2)}\n`,
  );
  writeFileSync(`${folder}/prompt.md`, `${evalCase.prompt}\n`);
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

  if (existsSync(join(run.workCopy, '.claude', 'settings.json'))) {
    throw new Error(
      `the scaffold of ${run.caseName} wrote ${run.workCopy}/.claude/settings.json, which would apply to the session`,
    );
  }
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
  const pending = plan.filter(
    (run) => !existsSync(`${run.runDir}/outputs/result.json`),
  );
  const started = pending.filter((run) => existsSync(`${run.runDir}/outputs`));
  const unscaffolded = pending.filter((run) => !existsSync(run.workCopy));

  if (started.length > 0) {
    throw new Error(
      `these runs started and left no result; start them over with rerun: ${started.map((run) => run.runDir).join(', ')}`,
    );
  }

  if (unscaffolded.length > 0) {
    throw new Error(
      `these runs have no working copy; run setup first: ${unscaffolded.map((run) => run.runDir).join(', ')}`,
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

// A heavy-lock part holds the machine for 30 minutes at most, so waiting sessions get a turn between parts.
const partMinutes = 30;

export interface Part<T> {
  readonly runs: readonly T[];
  readonly minutes: number;
}

// Splits the runs into parts of as many whole waves as fit in a part, booked at their worst case; a wave longer than a
// part cannot be split and is a part of its own.
export function partsOf<T>(
  runs: readonly T[],
  concurrency: number,
  minutesPerWave: number,
): Part<T>[] {
  const waves = Math.max(1, Math.floor(partMinutes / minutesPerWave));
  const size = waves * concurrency;

  return Array.from({ length: Math.ceil(runs.length / size) }, (_, index) => {
    const own = runs.slice(index * size, (index + 1) * size);

    return {
      runs: own,
      minutes: Math.ceil(own.length / concurrency) * minutesPerWave,
    };
  });
}

export type RunStatus = number | 'limit';

// Starts the runs, `concurrency` at a time, reports one line per run as it ends, and gives back the run folders that
// did not exit 0.
export async function runAll(
  runs: readonly PlannedRun[],
  concurrency: number,
  start: (run: PlannedRun) => Promise<RunStatus>,
  report: (line: string) => void,
): Promise<string[]> {
  const queue = [...runs];
  const failed: string[] = [];
  const worker = async (): Promise<void> => {
    for (let run = queue.shift(); run !== undefined; run = queue.shift()) {
      const status = await start(run);
      report(`${run.runDir} exit ${String(status)}`);

      if (status !== 0) {
        failed.push(run.runDir);
      }
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(concurrency, runs.length) }, worker),
  );

  return failed;
}

// A usage limit ends a session with exit 1 and nothing on stderr; its output file tells it from a failed run.
export function runStatus(status: number | null, out: string): RunStatus {
  if (existsSync(out) && limitStopped(slimOutput(readJson(out)))) {
    return 'limit';
  }

  return status ?? 1;
}

// Stryker disable all: the heavy lock, the scaffold scripts, the spawned sessions and the command line below start
// real processes, which no unit test does
function slimRun(runSlim: string, args: readonly string[]): Promise<RunStatus> {
  const out = args[args.indexOf('--out') + 1] ?? '';
  mkdirSync(dirname(out), { recursive: true });

  return new Promise((done) => {
    const child = spawn(process.execPath, [runSlim, ...args], {
      stdio: 'inherit',
    });
    child.on('close', (status) => {
      done(runStatus(status, out));
    });
  });
}

function bashScaffold(script: string, cwd: string): void {
  const result = spawnSync('bash', [script], { cwd, encoding: 'utf8' });

  if (result.status !== 0) {
    throw new Error(`bash ${script} failed in ${cwd}: ${result.stderr}`);
  }
}

interface Lock {
  readonly script: string;
  readonly owner: string;
}

function heavyLock(lock: Lock, args: readonly string[]): number {
  return (
    spawnSync(process.execPath, [lock.script, ...args], { stdio: 'inherit' })
      .status ?? 1
  );
}

// Waits for the slot, then retries acquiring it every 30 seconds until it is held.
async function acquireHeavyLock(
  lock: Lock,
  slot: readonly string[],
): Promise<void> {
  const acquire = [...slot, '--pid', String(process.pid)];
  heavyLock(lock, ['wait', ...slot]);

  for (let code = heavyLock(lock, ['acquire', ...acquire]); code !== 0; ) {
    if (code === 4) {
      heavyLock(lock, ['wait', ...slot]);
    } else if (code !== 2) {
      throw new Error(`heavy-lock acquire exited ${String(code)}`);
    }

    await new Promise((done) => setTimeout(done, 30_000));
    code = heavyLock(lock, ['acquire', ...acquire]);
  }
}

async function withHeavyLock<T>(
  lock: Lock | null,
  task: string,
  minutes: number,
  work: () => Promise<T>,
): Promise<T> {
  if (lock === null) {
    return work();
  }

  await acquireHeavyLock(lock, [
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
    heavyLock(lock, ['release', '--owner', lock.owner]);
  }
}

const usage =
  'usage: eval-run.ts setup|run <iteration dir> | rerun <iteration dir> <run dir>... [--case <glob>] [--concurrency n] [--work-root <dir>] [--run-slim <file>] [--lock <heavy-lock.ts> --lock-owner <name>]';

function slash(path: string): string {
  return resolve(path).replaceAll('\\', '/');
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      case: { type: 'string', default: '*' },
      concurrency: { type: 'string', default: '2' },
      'work-root': {
        type: 'string',
        default: 'D:/tmp/slim-claude-p/oodour-evals',
      },
      'run-slim': {
        type: 'string',
        default: join(
          homedir(),
          '.claude',
          'references',
          'slim-claude-p',
          'run-slim.ts',
        ),
      },
      lock: { type: 'string' },
      'lock-owner': { type: 'string' },
    },
  });
  const [command, iterationDir, ...runDirs] = positionals;
  const concurrency = Number(values.concurrency);

  if (
    iterationDir === undefined ||
    !['setup', 'run', 'rerun'].includes(command ?? '') ||
    (command === 'rerun') !== runDirs.length > 0
  ) {
    throw new Error(usage);
  }

  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error(
      `--concurrency must be a whole number of at least 1, not ${values.concurrency}`,
    );
  }

  if ((values.lock === undefined) !== (values['lock-owner'] === undefined)) {
    throw new Error('--lock and --lock-owner go together');
  }

  const iteration = slash(iterationDir);
  const described = readIteration(iteration);
  const cases = described.cases.map((folder, index) => ({
    ...readCase(folder),
    id: index + 1,
  }));
  const chosen = cases.filter(({ name }) => matchesGlob(name, values.case));
  const plan = planRuns(
    iteration,
    described,
    chosen.map(({ name }) => name),
    slash(values['work-root']),
  );

  if (command === 'setup') {
    setup(iteration, chosen, plan, bashScaffold).forEach((workCopy) => {
      console.log(`made ${workCopy}`);
    });
  } else {
    const wanted = runDirs.map(slash);
    const unknown = wanted.filter(
      (runDir) => !plan.some((run) => run.runDir === runDir),
    );

    if (unknown.length > 0) {
      throw new Error(`not run folders of ${iteration}: ${unknown.join(', ')}`);
    }

    const named = plan.filter(({ runDir }) => wanted.includes(runDir));

    if (command === 'rerun') {
      setAside(
        iteration,
        named.map(({ runDir }) => runDir),
      );
      setAside(
        `${slash(values['work-root'])}/${basename(iteration)}`,
        named.map(({ workCopy }) => workCopy),
      );
      setup(iteration, chosen, named, bashScaffold);
    }

    const toRun = command === 'run' ? pendingRuns(plan) : named;
    const skills = new Map(
      Object.values(described.configs).flatMap((plugin) =>
        plugin === null ? [] : [[plugin, pluginSkills(plugin)] as const],
      ),
    );
    const argsOf = (run: PlannedRun): string[] =>
      slimArgs(
        iteration,
        run,
        caseNamed(chosen, run.caseName),
        run.plugin === null ? [] : (skills.get(run.plugin) ?? []),
      );
    const longest = Math.max(
      15,
      ...chosen.map((evalCase) => evalCase.timeoutMinutes),
    );
    const lock =
      values.lock === undefined || values['lock-owner'] === undefined
        ? null
        : { script: values.lock, owner: values['lock-owner'] };
    const parts = partsOf(toRun, concurrency, longest + 2);
    const failed: string[] = [];

    for (const [index, part] of parts.entries()) {
      failed.push(
        ...(await withHeavyLock(
          lock,
          `oodour hybrid eval ${String(command)} ${basename(iteration)}, part ${String(index + 1)} of ${String(parts.length)}: ${String(part.runs.length)} slim claude -p runs, ${String(concurrency)} at a time`,
          part.minutes,
          () =>
            runAll(
              part.runs,
              concurrency,
              (run) => slimRun(values['run-slim'], argsOf(run)),
              (line) => {
                console.log(line);
              },
            ),
        )),
      );
    }

    if (failed.length > 0) {
      console.error(`runs that did not exit 0: ${failed.join(', ')}`);
      process.exitCode = 1;
    }
  }
}
