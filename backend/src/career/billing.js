'use strict';
const Stripe = require('stripe');
const { read, own } = require('./storage');
const plans = Object.freeze({ week: 550, month: 1950, year: 21550 });

function settings(env = process.env) {
  const key = env.CAREER_STRIPE_KEY;
  if (!key?.startsWith('sk_test_') || !env.CAREER_STRIPE_WEBHOOK?.startsWith('whsec_')) return null;
  const prices = Object.fromEntries(Object.keys(plans).map(p => [p, env['CAREER_PRICE_' + p.toUpperCase()]]));
  if (Object.values(prices).some(p => !/^price_[A-Za-z0-9]+$/.test(p)) || new Set(Object.values(prices)).size !== 3) return null;
  if (!/^https:\/\/[^/]+\/?$|^http:\/\/localhost:\d+\/?$/.test(env.FRONTEND_URL || '')) return null;
  return { client: new Stripe(key, { timeout: 12000, maxNetworkRetries: 1 }), prices,
    secret: env.CAREER_STRIPE_WEBHOOK, home: new URL('/us-2027', env.FRONTEND_URL).href };
}

function priceOK(config, plan, price) {
  return Object.hasOwn(plans,plan) && price?.id === config.prices[plan] && price.livemode === false &&
    price.currency === 'usd' && price.unit_amount === plans[plan] &&
    price.recurring?.interval === plan && price.recurring.interval_count === 1 && price.recurring.usage_type === 'licensed';
}

function trialOptions(ends, now = Date.now()) {
  const time = Date.parse(ends);
  if (!Number.isFinite(time)) throw new Error('Missing trial');
  if (time <= now) return {};
  // Checkout requires at least 48 hours. Never shorten a student's remaining trial.
  if (time - now < 49*3600000) return null;
  return { trial_end: Math.ceil(time/1000) };
}

async function checkout(db, config, user, plan, ends) {
  const options = trialOptions(ends);
  if (!options || !Object.hasOwn(plans,plan)) return null;
  const stripe = config.client;
  const price = await stripe.prices.retrieve(config.prices[plan]);
  if (!price.active || !priceOK(config, plan, price)) throw new Error('Price configuration mismatch');
  const bill = await own(db,'career_billing',user.id);
  const customer = bill?.customer || (await stripe.customers.create({ email: user.email },
    { idempotencyKey: 'career-customer-' + user.id })).id;
  // Recover delayed webhooks before allowing any further checkout.
  const subscriptions = await stripe.subscriptions.list({ customer, status: 'all', limit: 100 });
  if (subscriptions.has_more || subscriptions.data.some(s => !['canceled','incomplete_expired'].includes(s.status))) return null;
  const checkoutId = await read(db.rpc('career_checkout', { candidate: user.id, chosen: plan, customer_id: customer }));
  if (!checkoutId) return null;
  const current = await own(db,'career_billing',user.id);
  const expires = Math.floor(Date.parse(current.checkout_until)/1000)-300;
  if (current.checkout_id !== checkoutId || expires < Date.now()/1000+1810) return null;
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription', customer, line_items: [{ price: price.id, quantity: 1 }],
    subscription_data: { ...options, metadata: { nv_checkout: checkoutId, nv_plan: plan } },
    expires_at: expires, success_url: config.home + '?billing=return', cancel_url: config.home + '?billing=cancel'
  }, { idempotencyKey: 'career-' + checkoutId });
  return session.url;
}

function snapshot(config, sub) {
  const item = sub.items?.data?.[0];
  const plan = sub.metadata?.nv_plan;
  if (sub.livemode !== false || sub.items.data.length !== 1 || item?.quantity !== 1 ||
      !priceOK(config,plan,item.price) || !sub.metadata.nv_checkout) throw new Error('Unexpected subscription');
  const invoice = sub.latest_invoice;
  const paid = sub.status === 'active' && invoice?.status === 'paid' &&
    invoice.currency === 'usd' && invoice.amount_paid >= plans[plan] && !sub.pause_collection;
  return {
    customer: sub.customer, subscription: sub.id, checkout: sub.metadata.nv_checkout, plan,
    status: sub.status, until: paid ? new Date(item.current_period_end*1000).toISOString() : null,
    cancel: !!(sub.cancel_at_period_end || sub.cancel_at)
  };
}

async function reconcile(db, config, event) {
  if (event.livemode !== false) throw new Error('Test events only');
  if (!['customer.subscription.created','customer.subscription.updated','customer.subscription.deleted',
    'invoice.paid','invoice.payment_failed','checkout.session.completed'].includes(event.type)) return;
  const obj = event.data.object;
  const id = obj.object === 'subscription' ? obj.id : obj.subscription || obj.parent?.subscription_details?.subscription;
  if (!id || !obj.customer) return;
  const bill = await read(db.from('career_billing').select('*').eq('customer',obj.customer).maybeSingle());
  if (!bill || await read(db.from('career_stripe_events').select('event_id').eq('event_id',event.id).maybeSingle())) return;
  // Retrieve current state instead of trusting delivery order or the browser redirect.
  const sub = await config.client.subscriptions.retrieve(id,{ expand: ['latest_invoice'] });
  if (sub.customer !== bill.customer || sub.metadata?.nv_checkout !== bill.checkout_id) return;
  if (!await read(db.rpc('career_reconcile',{ candidate: bill.user_id, expected: bill.revision,
    event_key: event.id, snapshot: snapshot(config,sub) }))) throw new Error('Concurrent event, retry');
}

function webhook(db, config) {
  return async (req,res) => {
    if (!config) return res.sendStatus(404);
    let event;
    try {
      event = config.client.webhooks.constructEvent(req.body,req.get('stripe-signature'),config.secret);
      if (event.livemode !== false) return res.sendStatus(400);
    } catch { return res.sendStatus(400); }
    try {
      await reconcile(db,config,event);
      res.sendStatus(200);
    } catch { res.sendStatus(503); }
  };
}
module.exports = { plans, settings, priceOK, checkout, snapshot, reconcile, webhook, trialOptions };
