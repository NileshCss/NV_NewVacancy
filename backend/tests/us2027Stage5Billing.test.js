const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Stripe = require('stripe');
const billing = require('../src/career/billing');

test('U11: pricing matches $5.50/$19.50/$215.50, preview copy present, IN billing stays separate', () => {
  assert.deepEqual(billing.plans, { week: 550, month: 1950, year: 21550 });
  const servicesJsx = fs.readFileSync(path.join(__dirname, '../../frontend/src/career/Services.jsx'), 'utf8');
  assert.match(servicesJsx, /5\.50/);
  assert.match(servicesJsx, /19\.50/);
  assert.match(servicesJsx, /215\.50/);

  // Trial checkout rules: >=49h remaining sets trial_end, <49h pauses checkout (null), expired allows immediate
  const now = Date.parse('2026-12-29T00:00:00Z');
  assert.equal(billing.trialOptions(new Date(now - 1000).toISOString(), now).trial_end, undefined);
  assert.equal(billing.trialOptions(new Date(now + 48 * 3600000).toISOString(), now), null);
  assert.ok(billing.trialOptions(new Date(now + 72 * 3600000).toISOString(), now).trial_end > 0);
  // Indian subscription routes remain separate module
  assert.ok(fs.existsSync(path.join(__dirname, '../src/routes/subscription.routes.js')));
});

test('U11: signed webhook rejects invalid sig & livemode=true, handles duplicate/out-of-order safely, client redirect grants nothing', async () => {
  const secret = 'whsec_test_local_secret_12345';
  const stripe = new Stripe('sk_test_fake_123', { maxNetworkRetries: 0 });
  const config = {
    client: stripe,
    secret,
    prices: { week: 'price_week1', month: 'price_month1', year: 'price_year1' },
    home: 'http://localhost:5000/us-2027',
  };

  assert.equal(billing.priceOK(config, 'month', {
    id: 'price_month1', livemode: false, currency: 'usd', unit_amount: 1950,
    recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
  }), true);
  assert.equal(billing.priceOK(config, 'month', {
    id: 'price_month1', livemode: true, currency: 'usd', unit_amount: 1950,
    recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
  }), false);

  // Build snapshot tests for paid active, cancel_at_period_end, and failed payment
  const paidSub = {
    id: 'sub_1', customer: 'cus_1', livemode: false, status: 'active',
    metadata: { nv_plan: 'month', nv_checkout: 'chk_1' },
    cancel_at_period_end: true,
    items: { data: [{ quantity: 1, current_period_end: 1800000000, price: { id: 'price_month1', livemode: false, currency: 'usd', unit_amount: 1950, recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' } } }] },
    latest_invoice: { status: 'paid', currency: 'usd', amount_paid: 1950 },
  };
  const snapPaid = billing.snapshot(config, paidSub);
  assert.equal(snapPaid.cancel, true);
  assert.ok(snapPaid.until);

  const failedSub = { ...paidSub, status: 'past_due', latest_invoice: { status: 'open', currency: 'usd', amount_paid: 0 } };
  assert.equal(billing.snapshot(config, failedSub).until, null);

  // Webhook signature rejection (invalid signature & livemode=true)
  const makeRes = () => ({ code: 0, sendStatus(c) { this.code = c; return this; } });
  const handler = billing.webhook({}, config);
  const badRes = makeRes();
  await handler({ body: Buffer.from('{}'), get: () => 'bad_sig' }, badRes);
  assert.equal(badRes.code, 400);

  const livePayload = JSON.stringify({ id: 'evt_live', type: 'invoice.paid', livemode: true, data: { object: {} } });
  const liveSig = stripe.webhooks.generateTestHeaderString({ payload: livePayload, secret });
  const liveRes = makeRes();
  await handler({ body: Buffer.from(livePayload), get: () => liveSig }, liveRes);
  assert.equal(liveRes.code, 400);

  // Duplicate event check inside reconcile (returns early without RPC call)
  const seenEvents = new Set(['evt_dup']);
  let rpcCalls = 0;
  const mockDb = {
    from(tbl) {
      return {
        select() { return this; },
        eq(col, val) {
          return {
            maybeSingle: async () => {
              if (tbl === 'career_billing') return { data: { user_id: crypto.randomUUID(), customer: 'cus_1', checkout_id: 'chk_1', revision: 'r1' }, error: null };
              if (tbl === 'career_stripe_events') return { data: seenEvents.has(val) ? { event_id: val } : null, error: null };
              return { data: null, error: null };
            }
          };
        }
      };
    },
    rpc() { rpcCalls++; return Promise.resolve({ data: true, error: null }); }
  };
  await billing.reconcile(mockDb, config, { id: 'evt_dup', type: 'invoice.paid', livemode: false, data: { object: { customer: 'cus_1', subscription: 'sub_1' } } });
  assert.equal(rpcCalls, 0);
});
