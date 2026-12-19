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
    assert.equal(shippingCost('post', 3), 8);
    assert.equal(deliveryDays('courier'), 1);
---

The locker costs, takes and links as asked, through the same three functions, and the other carriers are unchanged.
