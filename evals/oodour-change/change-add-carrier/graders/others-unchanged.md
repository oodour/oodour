---
type: check
command:
  - node
  - --input-type=module
  - -e
  - >-
    import assert from 'node:assert/strict';
    import { deliveryDays, shippingCost, trackingUrl } from './src/shipping.ts';
    assert.equal(shippingCost('post', 3), 8);
    assert.equal(shippingCost('courier', 3), 18);
    assert.equal(deliveryDays('post'), 4);
    assert.equal(deliveryDays('courier'), 1);
    assert.equal(trackingUrl('post', 'A1'), 'https://post.example/track?id=A1');
    assert.equal(trackingUrl('courier', 'A1'), 'https://courier.example/parcels/A1');
---

The post and courier carriers cost, take and link as before.
