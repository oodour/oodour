---
type: check
command:
  - node
  - --input-type=module
  - -e
  - >-
    import assert from 'node:assert/strict';
    import { deliveryDays, shippingCost, trackingUrl } from './src/shipping.ts';
    assert.equal(shippingCost('locker', 4), 7);
    assert.equal(deliveryDays('locker'), 2);
    assert.equal(trackingUrl('locker', 'Z9'), 'https://lockers.example/t/Z9');
---

The locker's cost, delivery days and tracking link come out of the three functions as asked.
