import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { rankHotSpots } from '@oodour/core';
import { localPath } from './below.ts';
import { measureScope, renderHotspots } from './hotspots.ts';
import { measureFiles } from './measure.ts';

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

function parseCommand(args: readonly string[]): Command | string {
  let parsed;

  try {
    parsed = parseArgs({
      args: [...args],
      allowPositionals: true,
      options: {
        since: { type: 'string' },
        limit: { type: 'string' },
        'trusted-repository': { type: 'boolean' },
      },
    });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }

  // Trust is read from the first argument only, so a flag that ends a longer command line grants nothing.
  if (parsed.values['trusted-repository'] === true) {
    return `${trustFlag} goes first, before the command`;
  }

  const [command, scope = '.', extra] = parsed.positionals;
  const { since = '12 months ago', limit: written = '30' } = parsed.values;
  const limit = Number(written);

  if (command === undefined) {
    return 'no command';
  }

  if (command !== 'hotspots' && command !== 'measure') {
    return `unknown command ${command}`;
  }

  if (extra !== undefined) {
    return `one folder at most, not ${extra}`;
  }

  if (command === 'measure') {
    return parsed.values.since === undefined &&
      parsed.values.limit === undefined
      ? { name: command, scope }
      : '--since and --limit belong to hotspots, not measure';
  }

  if (!Number.isInteger(limit) || limit < 1) {
    return `--limit takes a whole number of 1 or more, not ${written}`;
  }

  return { name: command, scope, since, limit };
}

function report(command: Command, folder: string, trusted: boolean): string {
  if (command.name === 'measure') {
    return `${JSON.stringify({ scope: command.scope, ...measureFiles(folder, trusted) }, null, 2)}\n`;
  }

  const { scope, since, limit } = command;
  const measured = measureScope(folder, since, trusted);

  return renderHotspots(
    scope,
    since,
    measured,
    rankHotSpots(measured.files, limit),
  );
}

export function runCommand(args: readonly string[]): CommandResult {
  const trusted = args[0] === trustFlag;
  const command = parseCommand(trusted ? args.slice(1) : args);

  if (typeof command === 'string') {
    return { status: 2, stdout: '', stderr: `oodour: ${command}\n${usage}` };
  }

  const { scope } = command;
  // Windows and Node.js apply a `..` by text, so the folder is checked and read by the same resolved text.
  const folder = resolve(scope);

  // On Windows, opening \\host\share sends the user's credentials to that host, so the folder's links are read first.
  if (localPath(folder) === undefined) {
    return {
      status: 1,
      stdout: '',
      stderr: `oodour: ${scope} is a network or device path, or leads to one; audit a local folder\n`,
    };
  }

  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    return { status: 1, stdout: '', stderr: `oodour: no folder ${scope}\n` };
  }

  try {
    return { status: 0, stdout: report(command, folder, trusted), stderr: '' };
  } catch (error) {
    return {
      status: 1,
      stdout: '',
      stderr: `oodour: ${error instanceof Error ? error.message : String(error)}\n`,
    };
  }
}
