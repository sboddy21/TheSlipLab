// Referral rewards: when someone who joined with a member's link pays for the
// first time, the member who shared the link gets REWARD_CENTS ($5, one week
// of the Weekly plan) as credit on their next bill.
//
// The credit lives in Stripe as a customer balance, so Stripe takes it off the
// next invoice by itself. A member with no Stripe customer yet (never paid)
// gets the credit held in their app_metadata (which only the server can write)
// and it moves onto the Stripe customer made at their first checkout.
// Every step is keyed on the referred person's id, so a webhook retry never
// pays the same reward twice.
export const REWARD_CENTS = 500;
const base = url => url.replace(/\/+$/, '');

// Same code the database makes for every account (handle_new_user).
export const referralCode = userId => String(userId || '').replace(/-/g, '').slice(0, 16).toUpperCase();

function sb({ url, serviceKey }, fetcher) {
  return async (path, { method = 'GET', body, prefer } = {}) => {
    const response = await fetcher(`${base(url)}${path}`, {
      method,
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, Accept: 'application/json', 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    if (!response.ok) throw new Error(`Supabase ${method} ${path.split('?')[0]} answered ${response.status}`);
    const text = await response.text();
    return text ? JSON.parse(text) : null;
  };
}

function stripe(secretKey, fetcher) {
  return async (path, params, idempotencyKey) => {
    const response = await fetcher(`https://api.stripe.com/v1/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${secretKey}`, 'Content-Type': 'application/x-www-form-urlencoded', ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}) },
      body: new URLSearchParams(params)
    });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload?.error?.message || `Stripe ${path} answered ${response.status}`);
    return payload;
  };
}

// Credits still waiting for a Stripe customer: referred ids not yet applied.
export function pendingCredits(appMetadata = {}) {
  const earned = Array.isArray(appMetadata.referral_credits) ? appMetadata.referral_credits : [];
  const applied = new Set(Array.isArray(appMetadata.referral_credits_applied) ? appMetadata.referral_credits_applied : []);
  return [...new Set(earned)].filter(id => !applied.has(id));
}

async function stripeCustomerOf(userId, db) {
  const [sub] = await db(`/rest/v1/user_subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=stripe_customer_id`) || [];
  return sub?.stripe_customer_id || null;
}

const credit = (pay, customerId, cents, referredIds) => pay(`customers/${encodeURIComponent(customerId)}/balance_transactions`,
  { amount: String(-cents), currency: 'usd', description: 'Referral reward: a free week', 'metadata[referred_user_ids]': referredIds.join(',').slice(0, 480) },
  `tsl-referral-reward-${referredIds.join('.')}`.slice(0, 255));

// Called by the Stripe webhook when a subscription is active. Returns what it
// did, or null when this person wasn't referred or was already counted.
export async function rewardReferral(referredUserId, { config, stripeKey, fetcher = fetch }) {
  if (!referredUserId || !config?.url || !config?.serviceKey) return null;
  const db = sb(config, fetcher);
  const [referral] = await db(`/rest/v1/referrals?referred_user_id=eq.${encodeURIComponent(referredUserId)}&status=eq.joined&select=referrer_user_id`) || [];
  if (!referral) return null;
  const referrerId = referral.referrer_user_id;
  const user = await db(`/auth/v1/admin/users/${encodeURIComponent(referrerId)}`);
  const meta = user?.app_metadata || {};
  const customerId = (await stripeCustomerOf(referrerId, db)) || meta.referral_customer_id || null;
  let credited;
  if (customerId && stripeKey) {
    await credit(stripe(stripeKey, fetcher), customerId, REWARD_CENTS, [referredUserId]);
    credited = 'stripe';
  } else {
    const earned = Array.isArray(meta.referral_credits) ? meta.referral_credits : [];
    if (!earned.includes(referredUserId)) {
      await db(`/auth/v1/admin/users/${encodeURIComponent(referrerId)}`, { method: 'PUT', body: { app_metadata: { ...meta, referral_credits: [...earned, referredUserId] } } });
    }
    credited = 'held';
  }
  // Marked last: if anything above fails, Stripe retries the event and the
  // reward is tried again (the keys above stop a double payment).
  await db(`/rest/v1/referrals?referred_user_id=eq.${encodeURIComponent(referredUserId)}&status=eq.joined`,
    { method: 'PATCH', body: { status: 'subscribed', converted_at: new Date().toISOString() }, prefer: 'return=minimal' });
  return { referrerId, credited };
}

// Any other $5 credit (the Beat the Model weekly prize): same two paths as a
// referral reward. creditId must be unique per award (it stops double credit).
export async function grantCredit(userId, creditId, { config, stripeKey, fetcher = fetch, description = 'The Slip Lab credit' }) {
  if (!userId || !creditId || !config?.url || !config?.serviceKey) return null;
  const db = sb(config, fetcher);
  const user = await db(`/auth/v1/admin/users/${encodeURIComponent(userId)}`);
  const meta = user?.app_metadata || {};
  const customerId = (await stripeCustomerOf(userId, db)) || meta.referral_customer_id || null;
  if (customerId && stripeKey) {
    await stripe(stripeKey, fetcher)(`customers/${encodeURIComponent(customerId)}/balance_transactions`,
      { amount: String(-REWARD_CENTS), currency: 'usd', description, 'metadata[credit_id]': creditId }, `tsl-credit-${creditId}`.slice(0, 255));
    return { credited: 'stripe' };
  }
  const earned = Array.isArray(meta.referral_credits) ? meta.referral_credits : [];
  if (!earned.includes(creditId)) {
    await db(`/auth/v1/admin/users/${encodeURIComponent(userId)}`, { method: 'PUT', body: { app_metadata: { ...meta, referral_credits: [...earned, creditId] } } });
  }
  return { credited: 'held' };
}

// Called at checkout. Returns the Stripe customer to check out with, so credit
// on it is used: the member's existing customer if they've paid before, or one
// made now carrying any held referral credit. Null means none (checkout then
// uses their email, as before).
export async function customerForCheckout(user, { config, stripeKey, fetcher = fetch }) {
  if (!user?.id || !config?.url || !config?.serviceKey || !stripeKey) return null;
  const db = sb(config, fetcher);
  const meta = user.app_metadata || {};
  const pending = pendingCredits(meta);
  let customerId = (await stripeCustomerOf(user.id, db)) || meta.referral_customer_id || null;
  if (!pending.length) return customerId;
  const pay = stripe(stripeKey, fetcher);
  if (customerId) {
    await credit(pay, customerId, REWARD_CENTS * pending.length, pending);
  } else {
    const customer = await pay('customers', {
      email: user.email || '', balance: String(-REWARD_CENTS * pending.length), 'metadata[user_id]': user.id
    }, `tsl-referral-customer-${user.id}-${pending.join('.')}`.slice(0, 255));
    customerId = customer.id;
  }
  const applied = Array.isArray(meta.referral_credits_applied) ? meta.referral_credits_applied : [];
  await db(`/auth/v1/admin/users/${encodeURIComponent(user.id)}`, { method: 'PUT', body: { app_metadata: {
    ...meta, referral_customer_id: customerId, referral_credits_applied: [...new Set([...applied, ...pending])] } } });
  return customerId;
}
