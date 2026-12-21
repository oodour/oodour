import { parseArgs } from 'node:util';
import { localPath } from './below.ts';
import { type Host, nodeHost } from './host.ts';
import {
  type Measured,
  measureTrustedScope,
  measureUntrustedScope,
} from './hotspots.ts';
import { rankHotSpots } from './hotspots-ranking.ts';
import { renderHotspots } from './hotspots-report.ts';

interface HotspotsCommand {
  readonly scope: string;
  readonly since: string;
  readonly limit: number;
}

export interface CommandResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

const usage =
  'usage: node oodour.ts [--trusted-repository] hotspots [--since <date>] [--limit <count>] [-- <folder>]\n';
const trustFlag = '--trusted-repository';
const helpFlags: ReadonlySet<string | undefined> = new Set(['--help', '-h']);

interface Arguments {
  readonly positionals: readonly string[];
  readonly since: string;
  readonly limit: string;
  readonly trusted: boolean;
}

type Measure = (folder: string, since: string) => Measured;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function failure(status: number, stderr: string): CommandResult {
  return { status, stdout: '', stderr };
}

function readArguments(args: readonly string[]): Arguments | string {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        since: { type: 'string', default: '12 months ago' },
        limit: { type: 'string', default: '30' },
        'trusted-repository': { type: 'boolean' },
      },
    });

    return {
      positionals,
      since: values.since,
      limit: values.limit,
      trusted: values['trusted-repository'] === true,
    };
  } catch (error) {
    return messageOf(error);
  }
}

function parseCommand(args: readonly string[]): HotspotsCommand | string {
  const read = readArguments(args);

  if (typeof read === 'string') {
    return read;
  }

  // Trust is read from the first argument only, so a flag that ends a longer command line grants nothing.
  if (read.trusted) {
    return `${trustFlag} goes first, before the command`;
  }

  const [command, scope = '.', extra] = read.positionals;
  const limit = Number(read.limit);

  if (command === undefined) {
    return 'no command';
  }

  if (command !== 'hotspots') {
    return `unknown command ${command}`;
  }

  if (extra !== undefined) {
    return `one folder at most, not ${extra}`;
  }

  if (!Number.isInteger(limit) || limit < 1) {
    return `--limit takes a whole number of 1 or more, not ${read.limit}`;
  }

  return { scope, since: read.since, limit };
}

function hotspotsReport(
  command: HotspotsCommand,
  folder: string,
  measure: Measure,
): CommandResult {
  try {
    const measured = measure(folder, command.since);

    return {
      status: 0,
      stdout: renderHotspots(
        command.scope,
        command.since,
        measured,
        rankHotSpots(measured.files, command.limit),
      ),
      stderr: '',
    };
  } catch (error) {
    return failure(1, `oodour: ${messageOf(error)}\n`);
  }
}

function runWith(
  args: readonly string[],
  measure: Measure,
  host: Host,
): CommandResult {
  const command = parseCommand(args);

  if (typeof command === 'string') {
    return failure(2, `oodour: ${command}\n${usage}`);
  }

  const { scope } = command;
  // Windows and Node.js apply a `..` by text, so the folder is checked and read by the same resolved text.
  const folder = host.resolve(scope);

  // On Windows, opening \\host\share sends the user's credentials to that host, so the folder's links are read first.
  if (localPath(folder, host) === undefined) {
    return failure(
      1,
      `oodour: ${scope} is a network or device path, or leads to one; audit a local folder\n`,
    );
  }

  if (!host.stat(folder)?.isDirectory()) {
    return failure(1, `oodour: no folder ${scope}\n`);
  }

  return hotspotsReport(command, folder, measure);
}

export function runCommand(
  args: readonly string[],
  host: Host = nodeHost,
): CommandResult {
  if (args.length === 1 && helpFlags.has(args[0])) {
    return { status: 0, stdout: usage, stderr: '' };
  }

  if (args[0] === trustFlag) {
    return runWith(
      args.slice(1),
      (folder, since) => measureTrustedScope(folder, since, host),
      host,
    );
  }

  return runWith(args, (folder) => measureUntrustedScope(folder, host), host);
}
