// Time-boxed offer notice (Dec 31 2026: New Year promo). Any element with
// data-promo shows until PROMO.ends, then stays hidden. The discount itself is
// a Stripe promotion code typed at checkout; list prices never change.
export const PROMO = {
  code: 'NEWYEAR',
  ends: '2027-01-05T05:00:00Z', // Sunday, Jan 4, midnight ET
  text: 'New Year offer: your first year of Annual for $79 (normally $99) with code NEWYEAR at checkout. Ends Sunday, Jan 4 at midnight ET.'
};

export const promoActive = (now = Date.now(), promo = PROMO) => now < Date.parse(promo.ends);

export function showPromo(root = document, now = Date.now()) {
  if (!promoActive(now)) return false;
  for (const el of root.querySelectorAll('[data-promo]')) { el.textContent = PROMO.text; el.hidden = false; }
  return true;
}

if (typeof document !== 'undefined') showPromo();
