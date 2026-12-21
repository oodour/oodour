import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';
import { runsAsHook, trustDecision } from './trust-gate.ts';

const root = '/plugins/oodour/1.0.0';
const script = `${root}/scripts/oodour.ts`;
const call = (command: string, mode = 'auto', tool = 'Bash'): string =>
  JSON.stringify({
    permission_mode: mode,
    tool_name: tool,
    tool_input: { command },
  });

test('in auto mode the trusted command asks the developer', () => {
  assert.equal(
    trustDecision(
      call(`node ${script} --trusted-repository hotspots -- /work/repo`),
      root,
    ),
    'ask',
  );
});

test('in auto mode the untrusted command runs without asking', () => {
  assert.equal(
    trustDecision(call(`node ${script} hotspots -- /work/repo`), root),
    undefined,
  );
});

test('in auto mode an untrusted measure runs without asking, and a trusted one asks', () => {
  assert.deepEqual(
    [
      trustDecision(call(`node ${script} measure -- /work/repo`), root),
      trustDecision(
        call(`node ${script} --trusted-repository measure -- /work/repo`),
        root,
      ),
      trustDecision(call(`node ${script} measurements -- /work/repo`), root),
    ],
    [undefined, 'ask', 'ask'],
  );
});

test('in auto mode any other call of an oodour.ts asks, since its words could reach the CLI as the trust flag', () => {
  const commands = [
    `node ${script} hotspots -- /work/repo && node ${script} --trusted-repository hotspots -- /work/repo`,
    `node ${script} hotspots -- /work/repo; node ${script} --trusted-repository hotspots -- /work/repo`,
    `node ${script} hotspots -- $(echo /work/repo)`,
    `node ${script} hotspots -- /work/repo\nnode ${script} --trusted-repository hotspots -- /work/repo`,
    `node ${script} "--trusted"-repository hotspots -- /work/repo`,
    `node /work/repo/evil/scripts/oodour.ts hotspots -- /work/repo`,
    `FLAG=1 node ${script} hotspots -- /work/repo`,
    `xnode ${script} hotspots -- /work/repo`,
  ];

  assert.deepEqual(
    commands.map((command) => trustDecision(call(command), root)),
    commands.map(() => 'ask'),
  );
});

test('in auto mode a call that PowerShell or a line break could split into another command asks', () => {
  const trusted = `node ${script} --trusted-repository hotspots -- /work/repo`;
  const commands = [
    `node ${script} hotspots (${trusted})`,
    `node ${script} hotspots @(${trusted})`,
    `node ${script} hotspots -- /work/repo, (${trusted})`,
    `node ${script} hotspots { ${trusted} }`,
    `node\n${script} hotspots -- /work/repo`,
    `node ${script} hotspots\n${trusted}`,
    `node ${script} hotspots\r${trusted}`,
  ];

  assert.deepEqual(
    commands.map((command) => trustDecision(call(command), root)),
    commands.map(() => 'ask'),
  );
});

test('in auto mode the untrusted command passes with a quoted scope and the plugin path written with backslashes', () => {
  const backslashed = script.replaceAll('/', '\\');
  const calls = [
    call(`node ${script} hotspots --since "2 years ago" -- "/work/my repo"`),
    call(`node "${backslashed}" hotspots -- /work/repo`),
    call(`node ${backslashed} hotspots -- /work/repo`, 'auto', 'PowerShell'),
    call(`node ${script} hotspots --limit 50 -- packages/@org/lib`),
    call(`node ${script} hotspots`),
    call(` node  ${script}  hotspots -- /work/repo`),
  ];

  assert.deepEqual(
    calls.map((input) => trustDecision(input, root)),
    calls.map(() => undefined),
  );
});

test('in auto mode a Bash path whose backslashes Bash would remove or change asks, since Node then opens another file', () => {
  const backslashed = script.replaceAll('/', '\\');
  const commands = [
    `node ${backslashed} hotspots -- /work/repo`,
    `node \\plugins/oodour/1.0.0/scripts/oodour.ts hotspots -- /work/repo`,
    `node "\\\\plugins\\oodour\\1.0.0\\scripts\\oodour.ts" hotspots -- /work/repo`,
  ];

  assert.deepEqual(
    commands.map((command) => trustDecision(call(command), root)),
    commands.map(() => 'ask'),
  );
});

test('in auto mode a Monitor call of the trusted command asks, the untrusted one runs, and its backslashes count as in Bash', () => {
  const backslashed = script.replaceAll('/', '\\');

  assert.deepEqual(
    [
      `node ${script} --trusted-repository hotspots -- /work/repo`,
      `node ${script} hotspots -- /work/repo`,
      `node ${backslashed} hotspots -- /work/repo`,
    ].map((command) => trustDecision(call(command, 'auto', 'Monitor'), root)),
    ['ask', undefined, 'ask'],
  );
});

test('in auto mode a Monitor call that names the script in other letter case asks, since Windows opens it all the same', () => {
  const shouted = `${root}/scripts/OODOUR.TS`;

  assert.equal(
    trustDecision(
      call(
        `node ${shouted} --trusted-repository hotspots -- /work/repo`,
        'auto',
        'Monitor',
      ),
      root,
    ),
    'ask',
  );
});

test('a Monitor call that names no oodour.ts, or watches a socket, is left to the permission settings; a Bash one asks', () => {
  assert.equal(trustDecision(call('gh run watch 123'), root), 'ask');
  assert.deepEqual(
    [
      call('gh run watch 123', 'auto', 'Monitor'),
      JSON.stringify({
        permission_mode: 'auto',
        tool_name: 'Monitor',
        tool_input: { ws: { url: 'wss://example.com' } },
      }),
    ].map((input) => trustDecision(input, root)),
    [undefined, undefined],
  );
});

test("without a plugin folder every call asks, since no script is then the plugin's own", () => {
  assert.equal(
    trustDecision(call('node /scripts/oodour.ts hotspots -- /work/repo'), ''),
    'ask',
  );
  assert.equal(
    trustDecision(
      call('node undefined/scripts/oodour.ts hotspots -- /work/repo'),
      undefined,
    ),
    'ask',
  );
});

test('input the hook cannot read asks, since the hook cannot tell which call it is', () => {
  assert.deepEqual(
    [
      trustDecision(
        `{"tool_input": "node ${script} --trusted-repository hotspots`,
        root,
      ),
      trustDecision('not json', root),
    ],
    ['ask', 'ask'],
  );
});

test('run as a hook, it prints an ask with its reason for the trusted command and nothing for the untrusted one', () => {
  const run = (command: string) =>
    spawnSync(process.execPath, [join(import.meta.dirname, 'trust-gate.ts')], {
      input: call(command),
      encoding: 'utf8',
      env: { ...process.env, CLAUDE_PLUGIN_ROOT: root },
    });
  const trusted = run(
    `node ${script} --trusted-repository hotspots -- /work/repo`,
  );
  const untrusted = run(`node ${script} hotspots -- /work/repo`);

  assert.deepEqual(
    [trusted.status, untrusted.status, untrusted.stdout],
    [0, 0, ''],
  );
  assert.deepEqual(JSON.parse(trusted.stdout), {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'ask',
      permissionDecisionReason:
        'oodour: a trusted audit lets Git, tests and linters start programs this repository names; allow it only if you trust the repository.',
    },
  });
});

test('the gate runs unless Node.js says another module imported it, also where Node.js leaves import.meta.main unset', () => {
  assert.deepEqual(
    [runsAsHook(true), runsAsHook(undefined), runsAsHook(false)],
    [true, true, false],
  );
});

test('outside auto mode the hook leaves the decision to the permission settings', () => {
  assert.equal(
    trustDecision(
      call(
        `node ${script} --trusted-repository hotspots -- /work/repo`,
        'default',
      ),
      root,
    ),
    undefined,
  );
});
