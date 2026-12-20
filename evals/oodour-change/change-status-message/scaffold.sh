#!/usr/bin/env bash
# A small module that reads HTTP status codes in two functions, with its node:test tests.
set -euo pipefail
mkdir -p src

cat > package.json <<'EOF'
{
  "name": "http-status",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test src/http-status.test.ts"
  }
}
EOF

cat > tsconfig.json <<'EOF'
{
  "compilerOptions": {
    "target": "es2024",
    "module": "nodenext",
    "strict": true,
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "erasableSyntaxOnly": true,
    "verbatimModuleSyntax": true
  }
}
EOF

cat > src/http-status.ts <<'EOF'
export type LogLevel = 'info' | 'warn' | 'error';

export function isRetryable(status: number): boolean {
  if (status === 429) {
    return true;
  }

  return status >= 500 && status <= 599;
}

export function logLevel(status: number): LogLevel {
  if (status >= 500) {
    return 'error';
  }

  if (status >= 400) {
    return 'warn';
  }

  return 'info';
}
EOF

cat > src/http-status.test.ts <<'EOF'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRetryable, logLevel } from './http-status.ts';

test('too many requests and server errors are retried', () => {
  assert.equal(isRetryable(429), true);
  assert.equal(isRetryable(503), true);
  assert.equal(isRetryable(404), false);
  assert.equal(isRetryable(200), false);
});

test('client errors warn and server errors are errors', () => {
  assert.equal(logLevel(200), 'info');
  assert.equal(logLevel(302), 'info');
  assert.equal(logLevel(404), 'warn');
  assert.equal(logLevel(500), 'error');
});
EOF
