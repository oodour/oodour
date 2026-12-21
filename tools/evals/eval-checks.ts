// Running a case's check graders: each one's command, run in the run's working copy right after the session, and
// how it ended, written to the run's `outputs/checks.json` for the grader. Repository-only; nothing here ships with
// the plugin.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import {
  checksFile,
  isCheck,
  outputsFolder,
  type Assertion,
  type CheckResult,
} from './eval-layout.ts';
import { writeJson } from './json-values.ts';

/** Runs a check grader's command (program and arguments, no shell) in the folder, and gives back how it ended. */
export type RunCheck = (
  command: readonly string[],
  cwd: string,
) => Promise<CheckResult>;

/** A run as its checks see it: where the session left its edits, and where its outputs go. */
export interface CheckedRun {
  readonly runDir: string;
  readonly workCopy: string;
}

// How long one check may run before it is stopped; the slot books it for every check of a case.
export const checkMinutes = 2;

// Runs each check grader's command in the run's working copy, where the session left its edits, so grading only reads.
export async function recordChecks(
  run: CheckedRun,
  assertions: readonly Assertion[],
  runCheck: RunCheck,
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

// Stryker disable all: runCheck starts a real process, which no unit test does
// No shell, so a check names a program file such as `node`; on Windows `npm` is `npm.cmd` and would not start. `node`
// runs as this runner's own Node.js, whatever PATH finds first. The output kept is the end, where a test runner prints
// its summary; a check that runs past its limit ends with status null, and one whose program is missing with a
// negative status.
export function runCheck(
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
// Stryker restore all
