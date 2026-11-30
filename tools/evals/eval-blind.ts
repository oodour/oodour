// Blind copies of an eval case's runs for an LLM judge, and the judge's verdicts copied back. Repository-only; nothing
// here ships with the plugin.
//
//   node tools/evals/eval-blind.ts blind <iteration dir> <case> <judge 1|2|3> [run dir...]
//   node tools/evals/eval-blind.ts unblind <iteration dir> <case> <judge 1|2|3>
//
// blind writes <iteration dir>/judge-<case>-<judge>/<letter>/ per run (calls.jsonl, final.md, eval_metadata.json and
// run.json with the model and working copy), in a random order, with the plugin paths and configuration names
// replaced; the letter key goes beside the folder, where the judge's brief keeps it out of reach. unblind copies each
// letter's llm-grades.json back to its run as that judge's verdict file.
import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { basename, sep } from 'node:path';
import { judgeFiles } from './eval-grade.ts';
import {
  evalFolder,
  evalFolderOf,
  isRecord,
  readIteration,
  readJson,
} from './eval-layout.ts';
import { slimOutput } from './slim-output.ts';

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Every spelling of a plugin path a session's calls use: forward slashes, backslashes, JSON-escaped backslashes and
// Git Bash's /d/ form, in any letter case.
export function blindText(
  text: string,
  plugins: readonly string[],
  configs: readonly string[],
): string {
  const spellings = plugins.flatMap((plugin) => [
    plugin.replaceAll('/', '\\\\'),
    plugin.replaceAll('/', '\\'),
    plugin,
    plugin.replace(/^(\w):/, '/$1'),
  ]);
  const withoutPlugins = spellings.reduce(
    (blinded, spelling) =>
      blinded.replace(new RegExp(escaped(spelling), 'gi'), '<plugin>'),
    text,
  );

  return configs.reduce(
    (blinded, config) => blinded.replaceAll(config, '<config>'),
    withoutPlugins,
  );
}

const letters = 'abcdefghijklmnopqrstuvwxyz';

// The runs in a random order, each under its letter.
function lettered(runDirs: readonly string[]): (readonly [string, string])[] {
  if (runDirs.length > letters.length) {
    throw new Error(
      `blind takes at most ${String(letters.length)} runs at once, not ${String(runDirs.length)}`,
    );
  }

  return runDirs
    .map((runDir) => ({ runDir, order: randomUUID() }))
    .sort((left, right) => left.order.localeCompare(right.order))
    .map(({ runDir }, index) => [letters.charAt(index), runDir] as const);
}

function judgeName(
  iterationDir: string,
  evalCase: string,
  judge: number,
): string {
  if (!Number.isInteger(judge) || judge < 1 || judge > judgeFiles.length) {
    throw new Error(`the judge is 1, 2 or 3, not ${String(judge)}`);
  }

  return `${iterationDir}/judge-${evalCase}-${String(judge)}`;
}

// Blinds the named run folders, or every run of the case when none are named.
export function blind(
  iterationDir: string,
  evalCase: string,
  judge: number,
  runDirs: readonly string[],
): void {
  const folder = judgeName(iterationDir, evalCase, judge);
  const { configs, models } = readIteration(iterationDir);
  const runs =
    runDirs.length > 0
      ? runDirs
      : models.flatMap((model) =>
          modelRuns(evalFolder(iterationDir, evalCase, model)),
        );

  if (existsSync(folder)) {
    throw new Error(
      `${folder} exists; judge ${String(judge)} of ${evalCase} was blinded before`,
    );
  }

  assertGraded(runs, evalCase);

  const hide = hider(configs);
  const key = lettered(runs);

  key.forEach(([name, runDir]) => {
    writeBlindRun(`${folder}/${name}`, runDir, evalCase, hide);
  });
  writeFileSync(
    `${folder}.key.json`,
    `${JSON.stringify(Object.fromEntries(key), null, 2)}\n`,
  );
}

// Hides the iteration's plugin paths and configuration names in a text.
function hider(
  configs: Readonly<Record<string, string | null>>,
): (text: string) => string {
  const plugins = Object.values(configs).filter((plugin) => plugin !== null);

  return (text) => blindText(text, plugins, Object.keys(configs));
}

// Every run folder of an eval folder, across its configurations, in name order.
function modelRuns(evalDir: string): string[] {
  return globSync('*/run-*', { cwd: evalDir })
    .sort()
    .map((run) => `${evalDir}/${run.split(sep).join('/')}`);
}

function assertGraded(runs: readonly string[], evalCase: string): void {
  const ungraded = runs.filter(
    (runDir) => !existsSync(`${runDir}/outputs/calls.jsonl`),
  );

  if (runs.length === 0 || ungraded.length > 0) {
    throw new Error(
      `grade these runs with eval-grade.ts first: ${ungraded.join(', ') || `no runs of ${evalCase}`}`,
    );
  }
}

// One letter's folder: the run's calls and final report with the plugin hidden, its case metadata, model and working
// copy.
function writeBlindRun(
  target: string,
  runDir: string,
  evalCase: string,
  hide: (text: string) => string,
): void {
  const { cwd } = slimOutput(readJson(`${runDir}/outputs/result.json`));
  const model = basename(evalFolderOf(runDir)).slice(
    `eval-${evalCase}-`.length,
  );
  mkdirSync(target, { recursive: true });
  ['calls.jsonl', 'final.md'].forEach((file) => {
    writeFileSync(
      `${target}/${file}`,
      hide(readFileSync(`${runDir}/outputs/${file}`, 'utf8')),
    );
  });
  copyFileSync(
    `${evalFolderOf(runDir)}/eval_metadata.json`,
    `${target}/eval_metadata.json`,
  );
  writeFileSync(
    `${target}/run.json`,
    `${JSON.stringify({ model, workingCopy: cwd }, null, 2)}\n`,
  );
}

function texts(value: unknown): string[] {
  // Stryker disable next-line ArrayDeclaration: the replacement holds only a string, which is no record with a text, so it gives no text either
  const items: unknown[] = Array.isArray(value) ? value : [];

  return items
    .flatMap((item) =>
      isRecord(item) && typeof item['text'] === 'string' ? [item['text']] : [],
    )
    .sort();
}

// A judge's verdict file holds one verdict per judged assertion (an `llm` grader, which has no `toolUsed` check), with
// its exact text.
function judgedInFull(letterFolder: string): boolean {
  const metadata = readJson(`${letterFolder}/eval_metadata.json`);
  // Stryker disable ArrayDeclaration: the replacement holds only a string, which the record filter below drops
  const assertions: unknown[] =
    isRecord(metadata) && Array.isArray(metadata['assertions'])
      ? metadata['assertions']
      : [];
  // Stryker restore ArrayDeclaration
  const judged = texts(
    assertions.filter(
      (assertion) => isRecord(assertion) && assertion['toolUsed'] === null,
    ),
  );

  return (
    JSON.stringify(texts(readJson(`${letterFolder}/llm-grades.json`))) ===
    JSON.stringify(judged)
  );
}

// The letter-to-run key that blind wrote beside the judge's folder.
function readKey(folder: string): (readonly [string, string])[] {
  const key = readJson(`${folder}.key.json`);
  const entries = isRecord(key) ? Object.entries(key) : [];
  const runs = entries.flatMap(([name, runDir]) =>
    typeof runDir === 'string' ? [[name, runDir] as const] : [],
  );

  if (runs.length === 0 || runs.length !== entries.length) {
    throw new Error(`${folder}.key.json is not a letter-to-run key`);
  }

  return runs;
}

// Every letter has a verdict file with one verdict for each judged assertion.
function assertJudged(
  folder: string,
  runs: readonly (readonly [string, string])[],
): void {
  const missing = runs.filter(
    ([name]) => !existsSync(`${folder}/${name}/llm-grades.json`),
  );

  if (missing.length > 0) {
    throw new Error(
      `no llm-grades.json for ${missing.map(([name]) => name).join(', ')} in ${folder}`,
    );
  }

  const unmatched = runs.filter(([name]) => !judgedInFull(`${folder}/${name}`));

  if (unmatched.length > 0) {
    throw new Error(
      `${unmatched.map(([name]) => name).join(', ')}: the verdicts are not the judged assertions of eval_metadata.json, one each with its exact text`,
    );
  }
}

export function unblind(
  iterationDir: string,
  evalCase: string,
  judge: number,
): void {
  const folder = judgeName(iterationDir, evalCase, judge);
  const runs = readKey(folder);
  // Stryker disable next-line StringLiteral: judgeName has checked that the judge is 1, 2 or 3, so the file name is always there
  const verdictFile = judgeFiles[judge - 1] ?? '';

  assertJudged(folder, runs);

  runs.forEach(([name, runDir]) => {
    copyFileSync(
      `${folder}/${name}/llm-grades.json`,
      `${runDir}/${verdictFile}`,
    );
  });
}

const usage =
  'usage: eval-blind.ts blind|unblind <iteration dir> <case> <judge 1|2|3> [run dir...]';

// The command line, with backslashes in the paths turned to forward slashes.
export function main(args: readonly string[]): void {
  const [command, iterationDir, evalCase, judge, ...runDirs] = args;

  if (
    iterationDir === undefined ||
    evalCase === undefined ||
    judge === undefined
  ) {
    throw new Error(usage);
  }

  runCommand(
    command,
    {
      iteration: forwardSlashes(iterationDir),
      evalCase,
      judge: Number(judge),
    },
    runDirs.map(forwardSlashes),
  );
}

interface JudgeTarget {
  readonly iteration: string;
  readonly evalCase: string;
  readonly judge: number;
}

function runCommand(
  command: string | undefined,
  target: JudgeTarget,
  runDirs: readonly string[],
): void {
  if (command === 'blind') {
    blind(target.iteration, target.evalCase, target.judge, runDirs);

    return;
  }

  if (command === 'unblind' && runDirs.length === 0) {
    unblind(target.iteration, target.evalCase, target.judge);

    return;
  }

  throw new Error(usage);
}

const forwardSlashes = (path: string): string => path.replaceAll('\\', '/');

// Stryker disable all: only a command-line run of this file reaches these lines, and no unit test runs it as a script
if (import.meta.main) {
  main(process.argv.slice(2));
}
// Stryker restore all
