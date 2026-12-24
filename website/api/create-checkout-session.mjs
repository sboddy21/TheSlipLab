import { customerForCheckout } from "../lib/referrals.mjs";

function firstAvailable(names) {
  return names.map(name => process.env[name]).find(Boolean) || "";
}

const PLAN_ENV_KEYS = {
  weekly: ["STRIPE_PRICE_ID_WEEKLY_CURRENT", "TSL_STRIPE_PRICE_ID_WEEKLY_CURRENT"],
  monthly: ["STRIPE_PRICE_ID_MONTHLY_CURRENT", "TSL_STRIPE_PRICE_ID_MONTHLY_CURRENT"],
  annual: ["STRIPE_PRICE_ID_ANNUAL_CURRENT", "TSL_STRIPE_PRICE_ID_ANNUAL_CURRENT"]
};

function normalizePlan(value) {
  const plan = String(value || "monthly").trim().toLowerCase();
  if (plan === "yearly") return "annual";
  return Object.hasOwn(PLAN_ENV_KEYS, plan) ? plan : "monthly";
}

function priceIdForPlan(plan) {
  // Checkout must never fall back to a legacy price. Existing subscriptions keep
  // renewing against their original Stripe Price ID, while only these explicit
  // CURRENT variables may be sold to a new subscriber.
  return firstAvailable(PLAN_ENV_KEYS[plan] || []);
}

function supabaseConfig() {
  return {
    url: firstAvailable(["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"]),
    serviceKey: firstAvailable(["SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SERVICE_KEY"])
  };
}

function bearerToken(request) {
  const header = request.headers.authorization || request.headers.Authorization || "";
  const match = String(header).match(/^Bearer\s+(.+)$/i);
  return match ? match[1] : "";
}

function siteOrigin(request) {
  const configured = firstAvailable(["SITE_URL", "NEXT_PUBLIC_SITE_URL", "VERCEL_PROJECT_PRODUCTION_URL"]);
  if (configured) return configured.startsWith("http") ? configured.replace(/\/+$/, "") : `https://${configured.replace(/\/+$/, "")}`;
  const proto = request.headers["x-forwarded-proto"] || "https";
  const host = request.headers["x-forwarded-host"] || request.headers.host;
  return `${proto}://${host}`;
}

function safeReturnTo(value) {
  const target = String(value || "");
  if (!target.startsWith("/") || target.startsWith("//") || target.includes("://")) return "/account.html";
  return target;
}

function json(response, status, payload) {
  response.setHeader("Cache-Control", "private, no-store, max-age=0");
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  return response.status(status).json(payload);
}

async function readJson(request) {
  if (request.body && typeof request.body === "object") return request.body;
  const chunks = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function authenticatedUser(request) {
  const token = bearerToken(request);
  if (!token) return null;

  const { url, serviceKey } = supabaseConfig();
  if (!url || !serviceKey) throw new Error("Subscription service is not configured");

  const userResponse = await fetch(`${url.replace(/\/+$/, "")}/auth/v1/user`, {
    headers: {
      apikey: serviceKey,
      authorization: `Bearer ${token}`,
      Accept: "application/json"
    }
  });

  if (!userResponse.ok) return null;
  return userResponse.json();
}

async function createStripeCheckoutSession({ user, request, returnTo, plan }) {
  const secretKey = firstAvailable(["STRIPE_SECRET_KEY"]);
  const priceId = priceIdForPlan(plan);
  if (!secretKey || !priceId) throw new Error("Stripe checkout is not configured yet");

  const origin = siteOrigin(request);
  const successReturn = encodeURIComponent(safeReturnTo(returnTo));
  const body = new URLSearchParams({
    mode: "subscription",
    client_reference_id: user.id,
    success_url: `${origin}/account.html?checkout=success&redirect=${successReturn}`,
    cancel_url: `${origin}/account.html?checkout=cancelled&plan=${encodeURIComponent(plan)}&redirect=${successReturn}`,
    "line_items[0][price]": priceId,
    "line_items[0][quantity]": "1",
    "metadata[user_id]": user.id,
    "metadata[plan]": plan,
    "subscription_data[metadata][user_id]": user.id,
    "subscription_data[metadata][plan]": plan,
    // Lets Stripe show its native "Add promotion code" control. The code is
    // validated and applied by Stripe, so discount rules never live in the browser.
    allow_promotion_codes: "true",
    expires_at: String(Math.floor(Date.now() / 1000) + 60 * 60),
    "after_expiration[recovery][enabled]": "true"
  });
  // Check out as their existing Stripe customer when they have one (or one
  // made now with referral credit), so credit comes off the bill; otherwise
  // by email as before. A lookup failure never blocks checkout.
  const customer = await customerForCheckout(user, { config: supabaseConfig(), stripeKey: secretKey }).catch(() => null);
  if (customer) body.set("customer", customer);
  else body.set("customer_email", user.email || "");

  const stripeResponse = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${secretKey}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body
  });

  const payload = await stripeResponse.json();
  if (!stripeResponse.ok) {
    throw new Error(payload?.error?.message || "Stripe checkout failed");
  }
  return payload;
}

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    return json(response, 405, { error: "Method not allowed" });
  }

  try {
    const user = await authenticatedUser(request);
    if (!user?.id) return json(response, 401, { error: "Sign in before subscribing" });
    const payload = await readJson(request).catch(() => ({}));
    const plan = normalizePlan(payload.plan);
    const checkout = await createStripeCheckoutSession({
      user,
      request,
      returnTo: payload.returnTo,
      plan
    });

    return json(response, 200, {
      id: checkout.id,
      url: checkout.url,
      plan
    });
  } catch (error) {
    return json(response, 503, { error: error.message || "Checkout unavailable" });
  }
}
