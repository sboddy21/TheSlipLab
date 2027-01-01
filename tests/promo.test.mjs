import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PROMO, promoActive } from '../website/assets/tsl/promo.js';

test('New Year promo notice: shows until Sunday midnight ET, list prices untouched', () => {
  assert.equal(promoActive(Date.parse('2027-01-01T02:00:00Z')), true);
  assert.equal(promoActive(Date.parse('2027-01-05T04:59:00Z')), true, 'Sunday 11:59 PM ET');
  assert.equal(promoActive(Date.parse('2027-01-05T05:00:00Z')), false, 'over at midnight ET');
  assert.match(PROMO.text, /\$79 \(normally \$99\) with code NEWYEAR/);
  for (const page of ['website/index.html', 'website/account.html']) {
    const html = fs.readFileSync(page, 'utf8');
    assert.match(html, /data-promo hidden/, page);
    assert.match(html, /\/assets\/tsl\/promo\.js/, page);
    assert.match(html, />\$5</); assert.match(html, />\$15</); assert.match(html, />\$99</); assert.match(html, /Save \$81/);
  }
  assert.match(fs.readFileSync('website/api/create-checkout-session.mjs', 'utf8'), /allow_promotion_codes: "true"/, 'the code box is on at checkout');
});
