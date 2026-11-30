import type { Register } from 'claude-code';
import {
  aimedAtStore,
  failClosed,
  keep,
  listsStore,
  shellOutput,
  withheld,
} from './scrub.ts';

interface Listing {
  readonly filenames: readonly string[];
}

interface Matches extends Listing {
  readonly content?: string | undefined;
}

// The Glob result without its store paths, or undefined when it names none.
function scrubGlob<R extends Listing>(
  result: R,
): (R & { filenames: string[]; numFiles: number }) | undefined {
  const filenames = result.filenames.filter(keep);

  return filenames.length === result.filenames.length
    ? undefined
    : { ...result, filenames, numFiles: filenames.length };
}

// The Grep result without its store paths and lines, or undefined when it names none.
function scrubGrep<R extends Matches>(
  result: R,
):
  | (R & { filenames: string[]; numFiles: number; content: string | undefined })
  | undefined {
  const filenames = result.filenames.filter(keep);
  const content = result.content?.split('\n').filter(keep).join('\n');

  return filenames.length === result.filenames.length &&
    content === result.content
    ? undefined
    : { ...result, filenames, numFiles: filenames.length, content };
}

type On = Parameters<Register>[0];

function scrubGlobCalls(on: On): void {
  on('tool.call', { tool: 'Glob' }, async (_, e, next) => {
    const ran = await next(e);

    if (
      aimedAtStore([e.path, e.pattern]) ||
      ran.deny !== undefined ||
      ran.isError === true
    ) {
      return ran;
    }

    const result = scrubGlob(ran.result);

    return result === undefined ? ran : { result };
  }).catch((_, e, next) => (next.called ? failClosed : next(e)));
}

function scrubGrepCalls(on: On): void {
  on('tool.call', { tool: 'Grep' }, async (_, e, next) => {
    const ran = await next(e);

    if (
      aimedAtStore([e.path, e.glob]) ||
      ran.deny !== undefined ||
      ran.isError === true
    ) {
      return ran;
    }

    const result = scrubGrep(ran.result);

    return result === undefined ? ran : { result };
  }).catch((_, e, next) => (next.called ? failClosed : next(e)));
}

function withholdShellListings(on: On): void {
  on(
    'tool.call',
    { tool: ['Bash', 'PowerShell', 'Monitor'] },
    async (_, e, next) => {
      const ran = await next(e);

      return aimedAtStore([e.command]) ||
        !listsStore(shellOutput(ran.text, ran.result))
        ? ran
        : { deny: withheld };
    },
  ).catch((_, e, next) => (next.called ? failClosed : next(e)));
}

// Registers the three hooks in the order Glob, Grep, then the shell tools.
export const register: Register = (on) => {
  scrubGlobCalls(on);
  scrubGrepCalls(on);
  withholdShellListings(on);
};
