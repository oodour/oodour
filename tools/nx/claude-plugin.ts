import {
  cpSync,
  existsSync,
  globSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, posix, sep } from 'node:path';
import type { CreateNodes, TargetConfiguration } from '@nx/devkit';

function jsonField(path: string, field: string): unknown {
  const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));

  return typeof parsed === 'object' && parsed !== null
    ? Object.entries(parsed).find(([key]) => key === field)?.[1]
    : undefined;
}

function manifestName(workspaceRoot: string, manifest: string): string {
  const name = jsonField(join(workspaceRoot, manifest), 'name');

  if (typeof name !== 'string') {
    throw new Error(`${manifest} names no plugin`);
  }

  return name;
}

function dependencyNames(workspaceRoot: string, root: string): string[] {
  const manifest = join(workspaceRoot, root, 'package.json');
  const dependencies = existsSync(manifest)
    ? jsonField(manifest, 'dependencies')
    : undefined;

  return typeof dependencies === 'object' && dependencies !== null
    ? Object.keys(dependencies)
    : [];
}

export const createNodes: CreateNodes = [
  'plugins/*/.claude-plugin/plugin.json',
  (manifests, _options, { workspaceRoot }) =>
    manifests.map((manifest) => {
      const root = dirname(dirname(manifest));
      const name = manifestName(workspaceRoot, manifest);
      const markdown = globSync('**/*.md', { cwd: join(workspaceRoot, root) })
        .map((file) => posix.join(root, file.replaceAll(sep, '/')))
        .sort();
      const exists = (folder: string): boolean =>
        existsSync(join(workspaceRoot, folder));

      const scripts = `${root}/scripts`;
      const targets = {
        ...(exists(scripts)
          ? scriptTargets(scripts, dependencyNames(workspaceRoot, root))
          : {}),
        ...pluginTargets(root, name, markdown, exists),
      };

      return [manifest, { projects: { [root]: { name, targets } } }] as const;
    }),
];

export function assemble(plugin: string, evals: string, out: string): void {
  const results = join(evals, 'results');

  rmSync(out, { recursive: true, force: true });
  cpSync(plugin, out, { recursive: true });
  cpSync(evals, join(out, 'evals'), {
    recursive: true,
    // A folder the filter refuses is not entered, so its files need no check of their own.
    filter: (source) => source !== results,
  });
}

// The command line the skills pre-approve and the trust gate reads stays; the work moves to the CLI package.
const thinScript = `import { enableCompileCache } from 'node:module';

enableCompileCache();
const { runCommand } = await import('@oodour/cli');
const { status, stdout, stderr } = runCommand(process.argv.slice(2));

process.stdout.write(stdout);
process.stderr.write(stderr);
process.exitCode = status;
`;

/** Turns an assembled copy into the plugin as it will be once the CLI package is published: the CLI is its one dependency. */
export function useCli(out: string): void {
  const scripts = join(out, 'scripts');

  for (const file of readdirSync(scripts)) {
    if (file !== 'trust-gate.ts') {
      rmSync(join(scripts, file), { recursive: true });
    }
  }

  writeFileSync(join(scripts, 'oodour.ts'), thinScript);
  writeFileSync(
    join(out, 'package.json'),
    `${JSON.stringify({ private: true, type: 'module' }, null, 2)}\n`,
  );
  rmSync(join(out, 'package-lock.json'), { force: true });
}

// `claude plugin eval` reads cases only below the plugin root, and the cases stay out of the distributed plugin.
function assembleTarget(
  root: string,
  evals: string,
  assembled: string,
): TargetConfiguration {
  return {
    command: `node tools/nx/claude-plugin.ts assemble ${root} ${evals} ${assembled}`,
    cache: true,
    inputs: [
      'default',
      `{workspaceRoot}/${evals}/**/*`,
      `!{workspaceRoot}/${evals}/results/**/*`,
      '{workspaceRoot}/tools/nx/claude-plugin.ts',
    ],
    outputs: [`{workspaceRoot}/${assembled}`],
  };
}

export function scriptTargets(
  scripts: string,
  dependencies: readonly string[],
): Record<string, TargetConfiguration> {
  const files = [
    `{workspaceRoot}/${scripts}/**/*`,
    '{projectRoot}/package.json',
    'sharedGlobals',
  ];

  return {
    typecheck: { command: `tsc -p ${scripts}/tsconfig.json` },
    lint: { command: `eslint ${scripts}` },
    test: {
      command: `node --test "${scripts}/*.test.ts"`,
      cache: true,
      inputs: [
        ...files,
        { externalDependencies: [...dependencies] },
        { runtime: 'node --version' },
      ],
      outputs: [],
    },
  };
}

// The skill's untrusted command is `node "<plugin>/scripts/oodour.ts" hotspots -- <scope>`. The trusted form matches
// too, but the plugin's trust gate asks before it runs, and an eval run has no one to answer.
const hotSpotsCommand = 'Bash(node *oodour.ts* hotspots -- *)';

export function pluginTargets(
  root: string,
  name: string,
  markdown: readonly string[],
  exists: (folder: string) => boolean,
): Record<string, TargetConfiguration> {
  const evals = `evals/${name}`;
  const assembled = `dist/eval/${name}`;
  const evalFolders = [evals, `${evals}-real`].filter(exists);

  return {
    'pre-eval': assembleTarget(root, evals, assembled),
    'pre-eval-real': assembleTarget(root, `${evals}-real`, `${assembled}-real`),
    // Write and Edit reach a case only when the run grants them; a case still gets only the tools it lists.
    eval: {
      command: `claude plugin eval ${assembled} --allow-tools Write Edit`,
      dependsOn: ['pre-eval'],
      cache: false,
    },
    // Real-repository cases unpack a pinned commit with a scaffold script, which runs only under --scaffold. A case
    // that lists Bash may run the plugin's hot-spot command and no other.
    'eval-real': {
      command: `claude plugin eval ${assembled}-real --scaffold --allow-tools "${hotSpotsCommand}"`,
      dependsOn: ['pre-eval-real'],
      cache: false,
    },
    // Until the packages are published: the real-repository cases against the plugin as it will call the CLI package,
    // installed from the packed tarballs. A plugin loaded from a folder gets no automatic install of its dependencies.
    'pre-eval-real-cli': {
      executor: 'nx:run-commands',
      options: {
        commands: [
          `node tools/nx/claude-plugin.ts assemble ${root} ${evals}-real ${assembled}-real-cli`,
          `node tools/nx/claude-plugin.ts use-cli ${assembled}-real-cli`,
          `npm install --prefix ${assembled}-real-cli --ignore-scripts --no-audit --no-fund ./dist/packages/oodour-core-0.0.0.tgz ./dist/packages/oodour-cli-0.0.0.tgz`,
        ],
        parallel: false,
      },
      dependsOn: [{ projects: ['core', 'cli'], target: 'pack' }],
      cache: false,
    },
    'eval-real-cli': {
      command: `claude plugin eval ${assembled}-real-cli --scaffold --allow-tools "${hotSpotsCommand}"`,
      dependsOn: ['pre-eval-real-cli'],
      cache: false,
    },
    validate: {
      command: `claude plugin validate --strict ${root}`,
      cache: true,
      inputs: ['default', { runtime: 'claude --version' }],
      outputs: [],
    },
    // The store is git-ignored, so Nx cannot hash it: a cached pass could hide a source added since.
    // Each eval folder that exists goes in whole: listing its files would pass the Windows command-line limit.
    overlap: {
      command: [
        'node tools/source-overlap.ts --min-words 6',
        ...markdown,
        ...evalFolders,
      ].join(' '),
      cache: false,
    },
    citations: {
      command: ['node tools/citations.ts', ...markdown].join(' '),
      cache: true,
      inputs: ['default', '{workspaceRoot}/tools/citations.ts'],
      outputs: [],
    },
  };
}

if (import.meta.main) {
  const [command, ...rest] = process.argv.slice(2);
  const [plugin, evals, out] = rest;

  if (
    command === 'assemble' &&
    plugin !== undefined &&
    evals !== undefined &&
    out !== undefined &&
    rest.length === 3
  ) {
    assemble(plugin, evals, out);
  } else if (
    command === 'use-cli' &&
    plugin !== undefined &&
    rest.length === 1
  ) {
    useCli(plugin);
  } else {
    console.error(
      'usage: node tools/nx/claude-plugin.ts assemble <plugin> <evals> <out>\n       node tools/nx/claude-plugin.ts use-cli <assembled plugin>',
    );
    process.exitCode = 2;
  }
}
