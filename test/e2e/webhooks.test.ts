/** Port of test_webhooks.py: outbox, signature, ordering, retries, redelivery, SSRF (spec 3.6). */
import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Dispatcher, MAX_ATTEMPTS, RETRY_MINUTES } from '../../src/infrastructure/dispatcher';
import {
  componentValidator,
  FX,
  newEvent,
  ORG,
  ORG_PATH,
  problem,
  requestHeader,
  SEED,
  useApi,
  validateResponse,
} from '../support/harness';

const HOOK: string = FX.webhooks.northwind;
const SECRET: string = SEED.webhookSubscriptions.find((w: { id: string }) => w.id === HOOK).secret;

const header = (request: { headers: Record<string, string> }, name: string) =>
  requestHeader(request as never, name) as string;

describe('webhooks', () => {
  const suite = useApi();

  it('test_booking_emits_signed_delivery', async () => {
    const { api, hooks } = suite;
    const booked = (await api.book('northwindOpen', 'emma', 1)).json();
    const dispatcher = api.runtime.dispatcher;
    expect(await dispatcher.runOnce()).toBe(1);
    const request = hooks.requests[hooks.requests.length - 1] as (typeof hooks.requests)[number];
    expect(request.url).toBe('http://127.0.0.1:29101/hooks/northwind');
    expect(header(request, 'Aforo-Event-Type')).toBe('booking.confirmed');
    expect(header(request, 'Content-Type')).toBe('application/json');
    const signature = header(request, 'Aforo-Signature');
    const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(signature);
    expect(match).not.toBeNull();
    const expected = createHmac('sha256', SECRET)
      .update(Buffer.concat([Buffer.from(`${match?.[1]}.`), Buffer.from(request.body)]))
      .digest('hex');
    expect(timingSafeEqual(Buffer.from(expected), Buffer.from(match?.[2] as string))).toBe(true);
    const envelope = JSON.parse(Buffer.from(request.body).toString('utf8'));
    expect(envelope.type).toBe('booking.confirmed');
    expect(envelope.orgId).toBe(ORG);
    expect(envelope.data.booking.id).toBe(booked.id);
    expect(componentValidator('BookingWebhookPayload')(envelope)).toEqual([]);
    const deliveries = (await api.get(`${ORG_PATH}/webhooks/${HOOK}/deliveries`, { user: 'ava' })).json()
      .data;
    expect(deliveries[0].status).toBe('succeeded');
    expect(deliveries[0].attempts).toBe(1);
    expect(deliveries[0].id).toBe(header(request, 'Aforo-Delivery-Id'));
    expect(await dispatcher.runOnce()).toBe(0);
  });

  it('test_event_cancel_emits_booking_then_event_messages', async () => {
    const { api, hooks } = suite;
    const event = await newEvent(api, 2);
    await api.book(event, 'emma');
    await api.book(event, 'liam');
    await api.runtime.dispatcher.runOnce();
    hooks.requests.length = 0;
    await api.post(`${ORG_PATH}/events/${event}/cancel`, { user: 'ava' });
    await api.runtime.dispatcher.runOnce();
    const types = hooks.requests.map((r) => header(r, 'Aforo-Event-Type'));
    expect(types.slice(0, 2).sort()).toEqual(['booking.cancelled', 'booking.cancelled']);
    expect(types[2]).toBe('event.cancelled');
    const envelope = JSON.parse(
      Buffer.from((hooks.requests[2] as (typeof hooks.requests)[number]).body).toString('utf8'),
    );
    expect(componentValidator('EventWebhookPayload')(envelope)).toEqual([]);
  });

  it('test_retries_with_backoff_then_failed', async () => {
    const { api, hooks } = suite;
    const clock = [1000.0];
    const dispatcher = new Dispatcher(api.oracle, hooks.handler, {
      now: () => clock[0] as number,
      unix: () => 1_800_000_000,
    });
    hooks.status = 500;
    await api.book('northwindOpen', 'emma', 1);
    const first = api.oracle.store.deliveries.values().next().value;
    if (first) first.due_monotonic = 0;
    expect(await dispatcher.runOnce()).toBe(1);
    for (const minutes of RETRY_MINUTES) {
      expect(await dispatcher.runOnce()).toBe(0); // not yet due
      clock[0] = (clock[0] as number) + minutes * 60;
      expect(await dispatcher.runOnce()).toBe(1);
    }
    const delivery = api.oracle.store.deliveries.values().next().value;
    expect(delivery?.status).toBe('failed');
    expect(delivery?.attempts).toBe(MAX_ATTEMPTS);
    expect(MAX_ATTEMPTS).toBe(7);
    expect(delivery?.response_status).toBe(500);
    expect(delivery?.next_attempt_at).toBeNull();
    expect(
      header(hooks.requests[hooks.requests.length - 1] as never, 'Aforo-Signature').startsWith(
        't=1800000000,v1=',
      ),
    ).toBe(true);
  });

  it('test_transport_error_counts_as_attempt_and_blocks_same_resource', async () => {
    const { api, hooks } = suite;
    const clock = [0.0];
    const dispatcher = new Dispatcher(api.oracle, hooks.handler, { now: () => clock[0] as number });
    hooks.fail = true;
    const booking = (await api.book('northwindOpen', 'emma', 1)).json();
    for (const d of api.oracle.store.deliveries.values()) d.due_monotonic = 0;
    expect(await dispatcher.runOnce()).toBe(1);
    await api.post(`${ORG_PATH}/bookings/${booking.id}/cancel`, { user: 'emma' });
    for (const d of api.oracle.store.deliveries.values()) if (d.attempts === 0) d.due_monotonic = 0;
    expect(await dispatcher.runOnce()).toBe(0); // the cancel waits for the confirmed delivery
    hooks.fail = false;
    clock[0] = (clock[0] as number) + 60;
    expect(await dispatcher.runOnce()).toBe(1);
    expect(await dispatcher.runOnce()).toBe(1);
    const sent = hooks.requests.map((r) => header(r, 'Aforo-Event-Type'));
    expect(sent).toEqual(['booking.confirmed', 'booking.confirmed', 'booking.cancelled']);
  });

  it('test_redeliver_and_delete', async () => {
    const { api, hooks } = suite;
    await api.book('northwindOpen', 'emma', 1);
    await api.runtime.dispatcher.runOnce();
    const deliveries = `${ORG_PATH}/webhooks/${HOOK}/deliveries`;
    const first = (await api.get(deliveries, { user: 'ava' })).json().data[0];
    problem(await api.post(`${deliveries}/${first.id}/redeliver`, { user: 'noah' }), 403, 'forbidden');
    problem(await api.post(`${deliveries}/${randomUUID()}/redeliver`, { user: 'ava' }), 404, 'not-found');
    const again = await api.post(`${deliveries}/${first.id}/redeliver`, { user: 'ava' });
    expect(again.status).toBe(202);
    expect(again.json().payloadId).toBe(first.payloadId);
    expect(again.json().status).toBe('pending');
    expect(again.json().id).toBe(first.id); // spec 3.6: same delivery, no new row
    await api.runtime.dispatcher.runOnce();
    const last = hooks.requests[hooks.requests.length - 1] as (typeof hooks.requests)[number];
    const prev = hooks.requests[hooks.requests.length - 2] as (typeof hooks.requests)[number];
    expect(Buffer.from(last.body).equals(Buffer.from(prev.body))).toBe(true);
    const rows = (await api.get(deliveries, { user: 'ava' })).json().data;
    expect(rows.filter((r: { id: string }) => r.id === first.id)).toHaveLength(1);
    expect(rows.find((r: { id: string }) => r.id === first.id).attempts).toBe(first.attempts + 1);
    const tag = (await api.get(`${ORG_PATH}/webhooks/${HOOK}`, { user: 'ava' })).header('ETag') as string;
    problem(await api.delete(`${ORG_PATH}/webhooks/${HOOK}`, { user: 'ava' }), 428, 'precondition-required');
    expect(
      (await api.delete(`${ORG_PATH}/webhooks/${HOOK}`, { user: 'ava', headers: { 'If-Match': tag } }))
        .status,
    ).toBe(204);
    expect(api.oracle.store.deliveries.size).toBe(0);
    problem(await api.get(deliveries, { user: 'ava' }), 404, 'not-found');
  });

  it('test_create_list_get_webhook', async () => {
    const { api } = suite;
    const path = `${ORG_PATH}/webhooks`;
    const body = { url: 'http://127.0.0.1:29101/x', events: ['booking.promoted'] };
    problem(await api.post(path, { user: 'noah', json: body }), 403, 'forbidden');
    const created = await api.post(path, { user: 'ava', json: body });
    expect(created.status).toBe(201);
    expect(created.json().secret.startsWith('whsec_')).toBe(true);
    expect(created.header('ETag')).toBeTruthy();
    const one = await api.get(`${path}/${created.json().id}`, { user: 'ava' });
    expect(one.json()).not.toHaveProperty('secret');
    expect((await api.get(path, { user: 'ava' })).json().data).toHaveLength(2);
    problem(await api.get(path, { user: 'emma' }), 403, 'forbidden');
    problem(await api.post(path, { user: 'ava', json: { ...body, events: [] } }), 422, 'validation-failed');
    problem(
      await api.post(path, { user: 'ava', json: { ...body, url: 'ftp://x' } }),
      422,
      'validation-failed',
    );
    // `format: uri` is RFC 3986: ASCII only, no spaces (Schemathesis found `https://Ï`).
    for (const url of ['https://Ï', 'http://a b.example/x']) {
      problem(await api.post(path, { user: 'ava', json: { ...body, url } }), 422, 'validation-failed');
    }
  });

  it('test_ssrf_guard_outside_test_mode', async () => {
    const { api } = suite;
    const oracle = api.oracle;
    const original = oracle.resolveHost;
    const resolved: Record<string, string[]> = {
      'internal.example': ['10.0.0.5'],
      'public.example': ['93.184.216.34'],
    };
    oracle.testMode = false;
    oracle.resolveHost = async (host: string) => {
      const found = resolved[host];
      if (!found) throw new Error('unknown host');
      return found;
    };
    try {
      const path = `${ORG_PATH}/webhooks`;
      for (const url of [
        'http://127.0.0.1:9/x',
        'http://169.254.169.254/',
        'http://[::1]/',
        'https://internal.example/h',
        'https://nowhere.example/',
      ]) {
        problem(
          await api.post(path, { user: 'ava', json: { url, events: ['event.updated'] } }),
          422,
          'validation-failed',
        );
      }
      const ok = await api.post(path, {
        user: 'ava',
        json: { url: 'https://public.example/h', events: ['event.updated'] },
      });
      expect(ok.status).toBe(201);
    } finally {
      oracle.testMode = true;
      oracle.resolveHost = original;
    }
  });

  it('test_metrics_counts_deliveries', async () => {
    const { api } = suite;
    await api.book('northwindOpen', 'emma', 1);
    await api.runtime.dispatcher.runOnce();
    const text = (await api.get('/metrics')).text;
    expect(text).toContain('aforo_webhook_attempts_total{outcome="succeeded"}');
    expect(text).toContain('aforo_outbox_pending 0');
    validateResponse('GET', '/metrics', await api.get('/metrics'));
  });
});
