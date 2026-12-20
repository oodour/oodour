# @oodour/cli

The `oodour` command shows where an object-oriented design audit of a JavaScript or TypeScript project should start,
and prints every OOdour metric of its files. It is the command the OOdour Claude Code plugin's audit and review run, and
it counts with the OOdour metrics core (`@oodour/core`), the same code `@oodour/eslint-plugin` uses.

It needs Node.js 22.18 or later.

```sh
npx @oodour/cli --trusted-repository hotspots
```

Leave out `--trusted-repository` for a repository you do not trust. The command then runs no Git, so the table has no
commit counts (see [Trust](#trust)). For such a repository, also run the command from outside it, with the folder as
the argument (`npx @oodour/cli hotspots -- ../untrusted-repo`), or from a global install: npm reads the `.npmrc` and
`node_modules` of the folder it runs in before the command starts, and a repository's `.npmrc` can make Node.js load
the repository's own code.

## Commands

```text
oodour [--trusted-repository] hotspots [--since <date>] [--limit <count>] [-- <folder>]
oodour [--trusted-repository] measure [-- <folder>]
```

The folder defaults to the current one. Both commands read the production files below it, skip what `.gitignore` files
ignore, and leave out test files.

### `hotspots`

`hotspots` prints a Markdown table of the files to look at first. Each row gives a file's commit count over the history
window, how many production and test files import it, its most complex function, and whether it exports or names
concrete classes. The command sorts the files into quadrants by change frequency and complexity. Before the rest, it
lists every file that is both often changed and complex, or that many production files depend on and is either often
changed or exports a concrete class. It states the thresholds it derived from the project, and what it left out and
why.

- `--since <date>`: the history window, in any form `git log --since` takes. Default: `12 months ago`.
- `--limit <count>`: the most rows in the table. The files of the two quadrants it lists first always appear, even
  when there are more of them than the limit. Default: 30.

### `measure`

`measure` prints every metric of every production file as JSON: per file, each function with its name, line and the value of every
function metric, then the class and file metrics. With types, `acrossFiles` then lists each key of one type that two or more
files give a default, with where the type is declared and every place that gives the default. At the end come the files it left
out, with the reason. Numbers are rounded to two decimals.

## Trust

Running Git in a repository can start programs its configuration names, and loading a project's TypeScript
configuration can read files it points at. So by default the command trusts no repository. It runs no Git, so
`hotspots` has no commit counts, and `measure` uses no type information.

Put `--trusted-repository` first, before the command, for a repository you trust. `hotspots` then counts commits with
Git, and `measure` loads the project's TypeScript program to add the metrics that need types.

## Exit status

The command exits with 0 when it printed its report, or the usage for `--help` or `-h`. It exits with 1 when the folder is missing, is a network or device
path, or the run failed, with the reason on standard error. It exits with 2 for a command line it does not take, with
the usage on standard error.

## License

MIT
