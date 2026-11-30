/** Port of test_review_fixes.py: clock/test-mode guards, extra rate limits, body limit, headers, SSRF, outbox. */
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { main } from '../../src/cli';
import { settingsFromEnv } from '../../src/config';
import { clientIp } from '../../src/http/adapter';
import { Dispatcher } from '../../src/infrastructure/dispatcher';
import {
  type Api,
  ApiResponse,
  EV,
  hours,
  NOW,
  newEvent,
  ORG_PATH,
  plus,
  problem,
  uid,
  useApi,
} from '../support/harness';

const HOOK_PATH = `${ORG_PATH}/webhooks`;

describe('review fixes', () => {
  const suite = useApi();

  const register = (api: Api, n: number, headers?: Record<string, string>) =>
    api.post('/api/v1/auth/register', {
      headers,
      json: { email: `r${n}@aforo.example`, password: 'long-enough-pass', displayName: 'R' },
    });

  /** Oracle `_outside_test_mode` plus the `restore` fixture: always put the oracle back. */
  async function outsideTestMode(api: Api, table: Record<string, string[]>, body: () => Promise<void>) {
    const original = api.oracle.resolveHost;
    api.oracle.testMode = false;
    api.oracle.resolveHost = async (host: string) => {
      const found = table[host];
      if (!found) throw new Error('unknown host');
      return found;
    };
    try {
      await body();
    } finally {
      api.oracle.testMode = true;
      api.oracle.resolveHost = original;
    }
  }

  // 1 ------------------------------------------------------------------ clock and test mode
  it('test_clock_fixed_is_ignored_without_test_mode', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const settings = settingsFromEnv({ AFORO_CLOCK_FIXED: '2027-03-01T12:00:00Z' });
      expect(settings.clockFixed).toBeNull();
      expect(settings.testMode).toBe(false);
      expect(warn.mock.calls.map((c) => String(c[0])).join('\n')).toContain('AFORO_CLOCK_FIXED');
    } finally {
      warn.mockRestore();
    }
    const honoured = settingsFromEnv({ AFORO_CLOCK_FIXED: '2027-03-01T12:00:00Z', AFORO_TEST_MODE: '1' });
    expect(honoured.clockFixed).not.toBeNull();
    expect(honoured.testMode).toBe(true);
  });

  it('test_test_mode_accepts_only_true_or_1', () => {
    expect(settingsFromEnv({ AFORO_TEST_MODE: 'true' }).testMode).toBe(true);
    expect(settingsFromEnv({ AFORO_TEST_MODE: '1' }).testMode).toBe(true);
    expect(settingsFromEnv({ AFORO_TEST_MODE: 'yes' }).testMode).toBe(false);
    expect(settingsFromEnv({ AFORO_TEST_MODE: 'false' }).testMode).toBe(false);
  });

  // 2 ------------------------------------------------------------------ loopback only
  it.each(['0.0.0.0', '192.168.1.10', 'example.org', '::'])(
    'test_main_refuses_test_mode_on_non_loopback_host[%s]',
    async (host) => {
      const calls: unknown[] = [];
      const errors: string[] = [];
      const code = await main(['--host', host, '--port', '29151'], {
        env: { AFORO_TEST_MODE: 'true' },
        listen: async (options) => {
          calls.push(options);
        },
        stderr: (message) => {
          errors.push(message);
        },
        seedPasswordHash: '$argon2id$stub',
      });
      expect(code).toBe(2);
      expect(calls).toEqual([]);
      expect(errors.join('')).toContain('loopback');
    },
  );

  it.each(['127.0.0.1', 'localhost', '::1', '127.0.0.2'])(
    'test_main_allows_test_mode_on_loopback[%s]',
    async (host) => {
      const calls: Array<{ host: string }> = [];
      const code = await main(['--host', host, '--port', '29152'], {
        env: { AFORO_TEST_MODE: 'true' },
        listen: async (options) => {
          calls.push(options);
        },
        stderr: () => undefined,
        seedPasswordHash: '$argon2id$stub',
      });
      expect(code).toBe(0);
      expect(calls[0]?.host).toBe(host);
    },
  );

  it('test_main_allows_public_host_without_test_mode', async () => {
    const calls: unknown[] = [];
    const code = await main(['--host', '0.0.0.0', '--port', '29153'], {
      env: {},
      listen: async (options) => {
        calls.push(options);
      },
      stderr: () => undefined,
      seedPasswordHash: '$argon2id$stub',
    });
    expect(code).toBe(0);
  });

  // 3 ------------------------------------------------------------------ rate limits
  it('test_register_rate_limit_per_ip_ignores_x_forwarded_for', async () => {
    const { api } = suite;
    for (let n = 0; n < 10; n++) {
      const response = await register(api, n, { 'X-Forwarded-For': `203.0.113.${n}` });
      expect(response.status).toBe(201);
      expect(response.header('RateLimit-Policy')).toBe('"register";q=10;w=60');
      expect(response.header('RateLimit')?.startsWith(`"register";r=${9 - n};t=`)).toBe(true);
    }
    const limited = await register(api, 99, { 'X-Forwarded-For': '198.51.100.7' });
    problem(limited, 429, 'rate-limited');
    expect(Number(limited.header('Retry-After'))).toBeGreaterThanOrEqual(1);
    await api.post('/__test__/reset');
    expect((await register(api, 100)).status).toBe(201);
  });

  it('test_refresh_rate_limit_per_ip', async () => {
    const { api } = suite;
    for (let n = 0; n < 30; n++) {
      const response = await api.post('/api/v1/auth/refresh', { json: { refreshToken: 'x'.repeat(43) } });
      problem(response, 401, 'unauthorized');
      expect(response.header('RateLimit-Policy')).toBe('"refresh";q=30;w=60');
      expect(response.header('RateLimit')?.startsWith(`"refresh";r=${29 - n};t=`)).toBe(true);
    }
    problem(
      await api.post('/api/v1/auth/refresh', { json: { refreshToken: 'x'.repeat(43) } }),
      429,
      'rate-limited',
    );
  });

  // 4 ------------------------------------------------------------------ body size
  it('test_bodies_over_64_kib_are_413', async () => {
    const { api } = suite;
    const big = Buffer.concat([Buffer.from('{"email":"'), Buffer.alloc(64 * 1024, 'a'), Buffer.from('"}')]);
    const response = await api.post('/api/v1/auth/register', {
      content: big,
      headers: { 'Content-Type': 'application/json' },
    });
    problem(response, 413, 'payload-too-large');

    const chunks = Readable.from(Array.from({ length: 70 }, () => Buffer.alloc(1024, 'a')));
    const res = await api.app.inject({
      method: 'POST',
      url: `${ORG_PATH}/venues`,
      headers: { Authorization: `Bearer ${api.token('ava')}` },
      payload: chunks,
    });
    problem(new ApiResponse(res.statusCode, res.headers, res.rawPayload), 413, 'payload-too-large');

    const exact = Buffer.concat([Buffer.from('{"x":"'), Buffer.alloc(64 * 1024 - 8, 'a'), Buffer.from('"}')]);
    expect(exact.length).toBe(64 * 1024);
    problem(await api.post('/api/v1/auth/register', { content: exact }), 422, 'validation-failed');
  });

  // 5 ------------------------------------------------------------------ headers
  it('test_token_responses_are_no_store_and_everything_nosniff', async () => {
    const { api } = suite;
    const login = await api.post('/api/v1/auth/login', {
      json: { email: 'emma@aforo.example', password: 'Aforo-Demo-2027!' },
    });
    expect(login.header('Cache-Control')).toBe('no-store');
    const refreshed = await api.post('/api/v1/auth/refresh', {
      json: { refreshToken: login.json().refreshToken },
    });
    expect(refreshed.header('Cache-Control')).toBe('no-store');
    expect((await register(api, 1)).header('Cache-Control')).toBe('no-store');
    for (const response of [
      login,
      await api.get('/healthz'),
      await api.get('/metrics'),
      await api.get('/openapi.json'),
      await api.raw('GET', '/nope'),
      await api.get(ORG_PATH, { user: 'emma' }),
      await api.post('/__test__/reset'),
    ]) {
      expect(response.header('X-Content-Type-Options')).toBe('nosniff');
    }
  });

  // 6 ------------------------------------------------------------------ SSRF
  it('test_ssrf_requires_https_and_global_addresses', async () => {
    const { api } = suite;
    await outsideTestMode(
      api,
      {
        'public.example': ['93.184.216.34'],
        'cgnat.example': ['100.64.1.1'],
        'mixed.example': ['93.184.216.34', '10.1.2.3'],
      },
      async () => {
        for (const url of [
          'http://public.example/h',
          'https://cgnat.example/h',
          'https://100.64.0.1/h',
          'https://mixed.example/h',
          'https://[fe80::1]/h',
          'https://224.0.0.1/h',
        ]) {
          const body = { url, events: ['event.updated'] };
          problem(await api.post(HOOK_PATH, { user: 'ava', json: body }), 422, 'validation-failed');
        }
        const ok = await api.post(HOOK_PATH, {
          user: 'ava',
          json: { url: 'https://public.example/h', events: ['event.updated'] },
        });
        expect(ok.status).toBe(201);
      },
    );
  });

  it('test_ssrf_check_runs_on_every_attempt', async () => {
    const { api, hooks } = suite;
    const table: Record<string, string[]> = { 'public.example': ['93.184.216.34'] };
    await outsideTestMode(api, table, async () => {
      const created = await api.post(HOOK_PATH, {
        user: 'ava',
        json: { url: 'https://public.example/h', events: ['booking.confirmed'] },
      });
      expect(created.status).toBe(201);
      const hookId = created.json().id;
      table['public.example'] = ['127.0.0.1']; // DNS rebinding after creation
      await api.book('northwindOpen', 'emma', 1);
      for (const d of api.oracle.store.deliveries.values()) d.due_monotonic = 0;
      const sentBefore = hooks.requests.length;
      await api.runtime.dispatcher.runOnce();
      const rebound = [...api.oracle.store.deliveries.values()].find((d) => d.webhook_id === hookId);
      expect(rebound?.attempts).toBe(1);
      expect(rebound?.response_status).toBeNull();
      expect(rebound?.status).toBe('pending');
      expect(rebound?.next_attempt_at).not.toBeNull();
      expect(hooks.requests.slice(sentBefore).every((r) => r.url !== 'https://public.example/h')).toBe(true);
    });
  });

  it('test_redirects_are_never_followed', async () => {
    // The transport answers 302 with a Location; the dispatcher must record the 302 and make no second request.
    const { api } = suite;
    const seen: string[] = [];
    const dispatcher = new Dispatcher(api.oracle, async (request) => {
      seen.push(request.url);
      return { status: 302 };
    });
    await api.book('northwindOpen', 'emma', 1);
    for (const d of api.oracle.store.deliveries.values()) d.due_monotonic = 0;
    await dispatcher.runOnce();
    expect(seen).toEqual(['http://127.0.0.1:29101/hooks/northwind']);
    const delivery = [...api.oracle.store.deliveries.values()][0];
    expect(delivery?.response_status).toBe(302);
    expect(delivery?.status).toBe('pending');
  });

  // 7 ------------------------------------------------------------------ RN-06 on finished events
  it('test_no_promotion_on_finished_event', async () => {
    const { api } = suite;
    const event = await newEvent(api, 1, true, { startInMs: hours(1) });
    const holder = (await api.book(event, 'emma')).json();
    const waiting = (await api.book(event, 'liam')).json();
    expect(waiting.status).toBe('waitlisted');
    api.setNow(plus(NOW, hours(4))); // after end: wire status finished
    expect((await api.post(`${ORG_PATH}/bookings/${holder.id}/cancel`, { user: 'noah' })).status).toBe(200);
    const still = (await api.get(`${ORG_PATH}/bookings/${waiting.id}`, { user: 'noah' })).json();
    expect(still.status).toBe('waitlisted');
    const actions = (await api.get(`${ORG_PATH}/audit`, { user: 'ava' }))
      .json()
      .data.map((e: { action: string }) => e.action);
    expect(actions).not.toContain('booking.promote');
  });

  // 8 ------------------------------------------------------------------ redeliver while in flight
  it('test_redeliver_during_in_flight_attempt_is_not_lost', async () => {
    const { api, hooks } = suite;
    const dispatcher = api.runtime.dispatcher;
    await api.book('northwindOpen', 'emma', 1);
    const jobs = dispatcher.dueJobs(); // attempt starts: the delivery is in flight
    expect(jobs).toHaveLength(1);
    const job = jobs[0] as (typeof jobs)[number];
    expect(dispatcher.dueJobs()).toEqual([]); // an in-flight delivery is never picked twice
    const path = `${HOOK_PATH}/${job.webhookId}/deliveries/${job.deliveryId}/redeliver`;
    expect((await api.post(path, { user: 'ava' })).status).toBe(202);
    dispatcher.record(job, await dispatcher.send(job));
    const delivery = api.oracle.store.deliveries.get(job.deliveryId);
    expect(delivery?.attempts).toBe(1);
    expect(delivery?.status).toBe('pending');
    expect(await dispatcher.runOnce()).toBe(1);
    expect(delivery?.attempts).toBe(2);
    expect(delivery?.status).toBe('succeeded');
    expect(hooks.requests).toHaveLength(2);
  });

  // 9 ------------------------------------------------------------------ injected clock
  it('test_outbox_uses_the_dispatcher_clock', async () => {
    const { api, hooks } = suite;
    const clock = [5000.0];
    const dispatcher = new Dispatcher(api.oracle, hooks.handler, { now: () => clock[0] as number });
    api.oracle.monotonic = () => dispatcher.monotonic();
    try {
      await api.book('northwindOpen', 'emma', 1);
      const delivery = [...api.oracle.store.deliveries.values()][0];
      expect(delivery?.due_monotonic).toBe(5000.0);
      expect(await dispatcher.runOnce()).toBe(1);
    } finally {
      api.oracle.monotonic = () => api.runtime.dispatcher.monotonic();
    }
  });

  // 10 ----------------------------------------------------------------- metrics off the loop
  it('test_metrics_reports_pending_outbox', async () => {
    const { api } = suite;
    await api.book('northwindOpen', 'emma', 1);
    expect((await api.get('/metrics')).text).toContain('aforo_outbox_pending 1');
  });

  // 11 ----------------------------------------------------------------- creation order ties
  it('test_same_instant_records_keep_creation_order', async () => {
    const { api } = suite;
    const event = await newEvent(api, 10);
    const users = ['valentina', 'emma', 'sofia', 'liam', 'isabella'];
    const created: Array<{ id: string; createdAt: string }> = [];
    for (const u of users) created.push((await api.book(event, u)).json());
    expect(new Set(created.map((b) => b.createdAt)).size).toBe(1); // frozen clock
    const listed = (await api.get(`${ORG_PATH}/events/${event}/bookings`, { user: 'noah' })).json().data;
    expect(listed.map((b: { id: string }) => b.id)).toEqual(created.map((b) => b.id));
    expect(listed.map((b: { userId: string }) => b.userId)).toEqual(users.map((u) => uid(u)));
  });

  it('test_seed_waitlist_positions_follow_creation', async () => {
    const { api } = suite;
    const listed = (
      await api.get(`${ORG_PATH}/events/${EV.northwindWaitlist}/bookings?status=waitlisted`, { user: 'noah' })
    ).json().data;
    expect(listed.map((b: { userId: string }) => b.userId)).toEqual([uid('olivia'), uid('santiago')]);
  });

  // §3.3 ----------------------------------------------------------------- key before body
  it('test_idempotency_key_is_checked_before_body', async () => {
    const { api } = suite;
    const path = `${ORG_PATH}/events/${EV.northwindOpen}/bookings`;
    problem(
      await api.post(path, { user: 'emma', content: Buffer.from('{') }),
      400,
      'idempotency-key-required',
    );
    problem(
      await api.post(path, {
        user: 'emma',
        headers: { 'Idempotency-Key': randomUUID() },
        content: Buffer.from('{'),
      }),
      400,
      'malformed-request',
    );
  });
});

describe('review fixes (no app)', () => {
  it('test_client_ip_trusts_forwarded_for_only_from_listed_proxies', () => {
    expect(clientIp('10.0.0.1', '203.0.113.9', [])).toBe('10.0.0.1');
    expect(clientIp('10.0.0.1', '203.0.113.9', ['10.0.0.1'])).toBe('203.0.113.9');
    const chain = '198.51.100.1, 203.0.113.9, 10.0.0.2';
    expect(clientIp('10.0.0.1', chain, ['10.0.0.1', '10.0.0.2'])).toBe('203.0.113.9');
    expect(clientIp('10.0.0.1', null, ['10.0.0.1'])).toBe('10.0.0.1');
    expect(clientIp('10.0.0.1', 'not-an-ip', ['10.0.0.1'])).toBe('10.0.0.1');
    const proxies = settingsFromEnv({ AFORO_TRUSTED_PROXIES: '10.0.0.1, 10.0.0.2' }).trustedProxies;
    expect(proxies).toEqual(['10.0.0.1', '10.0.0.2']);
  });
});
