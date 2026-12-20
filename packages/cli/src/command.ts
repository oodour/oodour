import { statSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { rankHotSpots } from '@oodour/core';
import { localPath } from './below.ts';
import { type Host, nodeHost } from './host.ts';
import {
  type Measured,
  measureTrustedScope,
  measureUntrustedScope,
  renderHotspots,
} from './hotspots.ts';
import {
  type MeasuredScope,
  measureTrustedFiles,
  measureUntrustedFiles,
} from './measure.ts';

type Command =
  | {
      readonly name: 'hotspots';
      readonly scope: string;
      readonly since: string;
      readonly limit: number;
    }
  | { readonly name: 'measure'; readonly scope: string };

export interface CommandResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

const usage =
  'usage: oodour [--trusted-repository] hotspots [--since <date>] [--limit <count>] [-- <folder>]\n' +
  '       oodour [--trusted-repository] measure [-- <folder>]\n';
const trustFlag = '--trusted-repository';
const helpFlags: ReadonlySet<string | undefined> = new Set(['--help', '-h']);

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

function parsedArgs(args: readonly string[]) {
  return parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      since: { type: 'string' },
      limit: { type: 'string' },
      'trusted-repository': { type: 'boolean' },
    },
  });
}

type ParsedArgs = ReturnType<typeof parsedArgs>;

function parseCommand(args: readonly string[]): Command | string {
  let parsed;

  try {
    parsed = parsedArgs(args);
  } catch (error) {
    return messageOf(error);
  }

  // Trust is read from the first argument only, so a flag that ends a longer command line grants nothing.
  if (parsed.values['trusted-repository'] === true) {
    return `${trustFlag} goes first, before the command`;
  }

  const [command, scope = '.', extra] = parsed.positionals;

  if (command === undefined) {
    return 'no command';
  }

  if (command !== 'hotspots' && command !== 'measure') {
    return `unknown command ${command}`;
  }

  if (extra !== undefined) {
    return `one folder at most, not ${extra}`;
  }

  return command === 'measure'
    ? measureCommand(scope, parsed.values)
    : hotspotsCommand(scope, parsed.values);
}

function measureCommand(
  scope: string,
  { since, limit }: ParsedArgs['values'],
): Command | string {
  return since === undefined && limit === undefined
    ? { name: 'measure', scope }
    : '--since and --limit belong to hotspots, not measure';
}

function hotspotsCommand(
  scope: string,
  { since = '12 months ago', limit: written = '30' }: ParsedArgs['values'],
): Command | string {
  const limit = Number(written);

  if (!Number.isInteger(limit) || limit < 1) {
    return `--limit takes a whole number of 1 or more, not ${written}`;
  }

  return { name: 'hotspots', scope, since, limit };
}

// How a folder is measured, by whether the repository is trusted.
interface Measures {
  readonly scope: (folder: string, since: string) => Measured;
  readonly files: (folder: string) => MeasuredScope;
}

const trustedMeasures = (host: Host): Measures => ({
  scope: (folder, since) => measureTrustedScope(folder, since, host),
  files: (folder) => measureTrustedFiles(folder, host),
});

const untrustedMeasures = (host: Host): Measures => ({
  scope: (folder) => measureUntrustedScope(folder, host),
  files: (folder) => measureUntrustedFiles(folder, host),
});

// Two decimals, so a sum of fractions prints as 5.7, not 5.700000000000001.
const rounded = (_key: string, value: unknown): unknown =>
  typeof value === 'number' ? Math.round(value * 100) / 100 : value;

function report(command: Command, folder: string, measures: Measures): string {
  if (command.name === 'measure') {
    return `${JSON.stringify({ scope: command.scope, ...measures.files(folder) }, rounded, 2)}\n`;
  }

  const { scope, since, limit } = command;
  const measured = measures.scope(folder, since);

  return renderHotspots(
    scope,
    since,
    measured,
    rankHotSpots(measured.files, limit),
  );
}

const failure = (status: number, message: string): CommandResult => ({
  status,
  stdout: '',
  stderr: `oodour: ${message}\n`,
});

// Why the folder cannot be audited, or undefined when it can.
function unauditable(
  scope: string,
  folder: string,
  host: Host,
): string | undefined {
  // On Windows, opening \\host\share sends the user's credentials to that host, so the folder's links are read first.
  if (localPath(folder, host) === undefined) {
    return `${scope} is a network or device path, or leads to one; audit a local folder`;
  }

  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    return `no folder ${scope}`;
  }

  return undefined;
}

export function runCommand(
  args: readonly string[],
  host: Host = nodeHost,
): CommandResult {
  if (args.length === 1 && helpFlags.has(args[0])) {
    return { status: 0, stdout: usage, stderr: '' };
  }

  if (args[0] === trustFlag) {
    return runWith(args.slice(1), trustedMeasures(host), host);
  }

  return runWith(args, untrustedMeasures(host), host);
}

function runWith(
  args: readonly string[],
  measures: Measures,
  host: Host,
): CommandResult {
  const command = parseCommand(args);

  if (typeof command === 'string') {
    return failure(2, `${command}\n${usage.trimEnd()}`);
  }

  // Windows and Node.js apply a `..` by text, so the folder is checked and read by the same resolved text.
  const folder = host.resolve(command.scope);
  const unfit = unauditable(command.scope, folder, host);

  if (unfit !== undefined) {
    return failure(1, unfit);
  }

  try {
    return { status: 0, stdout: report(command, folder, measures), stderr: '' };
  } catch (error) {
    return failure(1, messageOf(error));
  }
}
