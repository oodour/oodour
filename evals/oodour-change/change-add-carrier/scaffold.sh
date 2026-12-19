#!/usr/bin/env bash
# A small shipping module that switches on the carrier in three functions, with its node:test tests.
set -euo pipefail
mkdir -p src

cat > package.json <<'EOF'
{
  "name": "shipping",
  "private": true,
  "type": "module",
  "scripts": {
    "test": "node --test src/shipping.test.ts"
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

cat > src/shipping.ts <<'EOF'
export type Carrier = 'post' | 'courier';

export function shippingCost(carrier: Carrier, kg: number): number {
  switch (carrier) {
    case 'post':
      return 5 + kg;
    case 'courier':
      return 12 + 2 * kg;
  }
}

export function deliveryDays(carrier: Carrier): number {
  switch (carrier) {
    case 'post':
      return 4;
    case 'courier':
      return 1;
  }
}

export function trackingUrl(carrier: Carrier, id: string): string {
  switch (carrier) {
    case 'post':
      return `https://post.example/track?id=${id}`;
    case 'courier':
      return `https://courier.example/parcels/${id}`;
  }
}
EOF

cat > src/shipping.test.ts <<'EOF'
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { deliveryDays, shippingCost, trackingUrl } from './shipping.ts';

test('post costs 5 plus 1 a kilo and takes 4 days', () => {
  assert.equal(shippingCost('post', 3), 8);
  assert.equal(deliveryDays('post'), 4);
});

test('courier costs 12 plus 2 a kilo and takes 1 day', () => {
  assert.equal(shippingCost('courier', 3), 18);
  assert.equal(deliveryDays('courier'), 1);
});

test('each carrier has its own tracking link', () => {
  assert.equal(trackingUrl('post', 'A1'), 'https://post.example/track?id=A1');
  assert.equal(trackingUrl('courier', 'A1'), 'https://courier.example/parcels/A1');
});
EOF
