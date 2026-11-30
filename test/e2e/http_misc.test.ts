/** Port of test_http_misc.py: i18n (RN-14), correlation, operational and test-mode routes. */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { createApp } from '../../src/bootstrap';
import { main } from '../../src/cli';
import { settingsFromEnv } from '../../src/config';
import { operations } from '../../src/http/adapter';
import { fieldMessage, negotiate } from '../../src/http/i18n';
import {
  Api,
  FX,
  makeSettings,
  OPENAPI_PATH,
  ORG,
  openapi,
  problem,
  problems,
  uid,
  useApi,
} from '../support/harness';

describe('http misc', () => {
  const suite = useApi();

  it('test_problem_titles_follow_accept_language', async () => {
    const { api } = suite;
    const path = `/api/v1/orgs/${randomUUID()}`;
    const en = problem(await api.get(path, { user: 'emma' }), 404, 'not-found');
    const esResponse = await api.get(path, {
      user: 'emma',
      headers: { 'Accept-Language': 'es-PE,en;q=0.5' },
    });
    const es = problem(esResponse, 404, 'not-found');
    expect(en.title).toBe('Resource not found');
    expect(es.title).toBe('Recurso no encontrado');
    expect(en.type).toBe(es.type);
    expect(en.type.endsWith('#not-found')).toBe(true);
    expect(esResponse.header('Content-Language')).toBe('es');
    const fr = await api.get(path, {
      user: 'emma',
      headers: { 'Accept-Language': 'fr-FR, es;q=0.4, en;q=0.9' },
    });
    expect(fr.header('Content-Language')).toBe('en');
    const invalid = await api.post('/api/v1/auth/register', {
      headers: { 'Accept-Language': 'es' },
      json: { email: 'x@y.zz', password: 'short', displayName: 'x' },
    });
    expect(problem(invalid, 422, 'validation-failed').errors[0].message).toBe('Longitud no válida');
    expect(en.instance).toBe(path);
  });

  it('test_booking_conflicts_carry_content_language_and_replay_it', async () => {
    // Regression: recorded 409s of createBooking lacked Content-Language (found by Hurl 120).
    const { api } = suite;
    const full = FX.events.northwindFull;
    const path = `/api/v1/orgs/${ORG}/events/${full}/bookings`;
    const headers = { 'Idempotency-Key': randomUUID(), 'Accept-Language': 'es' };
    const first = await api.post(path, { user: 'emma', headers, json: { seats: 1 } });
    expect(problem(first, 409, 'event-full').title).toBe('El evento está lleno');
    expect(first.header('Content-Language')).toBe('es');
    const replay = await api.post(path, { user: 'emma', headers, json: { seats: 1 } });
    expect(replay.header('Content-Language')).toBe('es');
    expect(replay.header('Idempotency-Replayed')).toBe('true');
  });

  it('test_request_id_and_trace_id', async () => {
    const { api } = suite;
    const echoed = await api.get('/api/v1/me', { user: 'emma', headers: { 'X-Request-Id': 'abc-123' } });
    expect(echoed.header('X-Request-Id')).toBe('abc-123');
    const generated = await api.get('/api/v1/me', { user: 'emma' });
    expect((generated.header('X-Request-Id') as string).length).toBe(36);
    const trace = '0af7651916cd43dd8448eb211c80319c';
    const body = problem(
      await api.get('/api/v1/me', { headers: { traceparent: `00-${trace}-b7ad6b7169203331-01` } }),
      401,
      'unauthorized',
    );
    expect(body.traceId).toBe(trace);
    const fresh = problem(
      await api.get('/api/v1/me', { headers: { traceparent: 'garbage' } }),
      401,
      'unauthorized',
    );
    expect(fresh.traceId).toHaveLength(32);
    expect(fresh.traceId).not.toBe(trace);
    expect((echoed.header('traceparent') as string).startsWith('00-')).toBe(true);
  });

  it('test_unknown_route_and_method_are_problems', async () => {
    const { api } = suite;
    problem(await api.raw('GET', '/api/v1/nope'), 404, 'not-found');
    problem(await api.raw('PUT', `/api/v1/orgs/${ORG}`), 405, 'method-not-allowed'); // spec 3.1
  });

  it('test_operational_endpoints', async () => {
    const { api } = suite;
    expect((await api.get('/healthz')).json()).toEqual({ status: 'ok' });
    const ready = await api.get('/readyz');
    expect(ready.status).toBe(200);
    expect(ready.json().checks.store).toBe('ok');
    const document = (await api.get('/openapi.json')).json();
    expect(document).toEqual(parse(readFileSync(OPENAPI_PATH, 'utf8')));
    await api.get(`/api/v1/orgs/${ORG}`, { user: 'emma' });
    const metrics = await api.get('/metrics');
    expect(metrics.header('content-type')).toMatch(/^text\/plain/);
    expect(metrics.text).toContain('aforo_http_requests_total{method="GET",status="200"}');
  });

  it('test_internal_errors_are_problems', async () => {
    const { api } = suite;
    const spy = vi.spyOn(api.oracle, 'getMe').mockImplementation(() => {
      throw new Error('boom');
    });
    try {
      const auth = { Authorization: `Bearer ${api.token('emma')}` };
      problem(await api.raw('GET', '/api/v1/me', { headers: auth }), 500, 'internal-error');
    } finally {
      spy.mockRestore();
    }
  });

  it('test_test_users_endpoint', async () => {
    const { api } = suite;
    const started = performance.now();
    const created = await api.post('/__test__/users', {
      json: { orgId: ORG, count: 300, emailPrefix: 'load' },
    });
    const elapsed = (performance.now() - started) / 1000;
    expect(created.status).toBe(201);
    expect(elapsed).toBeLessThan(2.0);
    const users = created.json().users;
    expect(users[0].email).toBe('load-001@aforo.example');
    expect(users[users.length - 1].email).toBe('load-300@aforo.example');
    const me = await api.get('/api/v1/me', { headers: { Authorization: `Bearer ${users[0].accessToken}` } });
    expect(me.json().memberships).toEqual([{ orgId: ORG, role: 'member' }]);
    problem(
      await api.post('/__test__/users', { json: { orgId: ORG, count: 1, emailPrefix: 'load' } }),
      409,
      'email-taken',
    );
    problem(
      await api.post('/__test__/users', { json: { orgId: randomUUID(), count: 1, emailPrefix: 'x' } }),
      404,
      'not-found',
    );
    problem(
      await api.post('/__test__/users', { json: { orgId: ORG, count: 0, emailPrefix: 'x' } }),
      422,
      'validation-failed',
    );
    const staff = await api.post('/__test__/users', {
      json: { orgId: ORG, count: 1, emailPrefix: 'boss', role: 'staff' },
    });
    expect(
      (
        await api.get(`/api/v1/orgs/${ORG}/members`, {
          headers: { Authorization: `Bearer ${staff.json().users[0].accessToken}` },
        })
      ).status,
    ).toBe(200);
    expect((await api.get('/__test__/fingerprint')).json().counts.users).toBe(14 + 301);
    expect((await api.get(`/api/v1/orgs/${ORG}/audit`, { user: 'ava' })).json().data).toHaveLength(0);
  });

  it('test_test_users_can_log_in_with_seed_password', async () => {
    const { api } = suite;
    const users = (
      await api.post('/__test__/users', { json: { orgId: ORG, count: 1, emailPrefix: 'login' } })
    ).json().users;
    const ok = await api.post('/api/v1/auth/login', {
      json: { email: users[0].email, password: 'Aforo-Demo-2027!' },
    });
    expect(ok.status).toBe(200);
    expect(ok.json().user.id).toBe(users[0].id);
  });

  it('test_test_mode_routes_are_404_without_test_mode', async () => {
    const created = await createApp(makeSettings({ testMode: false }), {
      startDispatcher: false,
      seedPasswordHash: suite.seedHash,
    });
    try {
      await created.app.init();
      await created.app.getHttpAdapter().getInstance().ready();
      const client = new Api(created.app, created.runtime);
      problem(await client.raw('POST', '/__test__/reset'), 404, 'not-found');
      problem(await client.raw('GET', '/__test__/fingerprint'), 404, 'not-found');
      problem(await client.raw('POST', '/__test__/users', { json: {} }), 404, 'not-found');
      expect((await client.raw('GET', '/healthz')).status).toBe(200);
    } finally {
      await created.app.close();
    }
  });

  it('test_lifespan_starts_and_stops_dispatcher', async () => {
    // Deviation: after `app.close()` Fastify rejects `inject`, so the 503 "down" answer is checked
    // on a second app whose dispatcher is stopped while the app is still serving.
    const created = await createApp(makeSettings({ testMode: true }), { seedPasswordHash: suite.seedHash });
    await created.app.init();
    await created.app.getHttpAdapter().getInstance().ready();
    const client = new Api(created.app, created.runtime);
    expect(created.runtime.dispatcher.alive).toBe(true);
    expect((await client.raw('GET', '/readyz')).json().checks.outbox).toBe('ok');
    await created.app.close();
    expect(created.runtime.dispatcher.alive).toBe(false);

    const second = await createApp(makeSettings({ testMode: true }), {
      startDispatcher: false,
      seedPasswordHash: suite.seedHash,
    });
    try {
      await second.app.init();
      await second.app.getHttpAdapter().getInstance().ready();
      second.runtime.dispatcher.stop();
      const down = await new Api(second.app, second.runtime).raw('GET', '/readyz');
      expect(down.status).toBe(503);
      expect(down.json().status).toBe('down');
    } finally {
      await second.app.close();
    }
  });

  it('test_member_id_is_stable', () => {
    const { api } = suite;
    const members = new Set([...api.oracle.store.memberships.values()].map((m) => m.user_id));
    expect(members.has(uid('emma'))).toBe(true);
  });

  it('test_undeclared_method_on_known_path_is_405_with_allow', async () => {
    // Spec 3.1: 405 method-not-allowed (found by Schemathesis unsupported_method).
    const { api } = suite;
    const response = await api.raw('TRACE', '/api/v1/me');
    expect(problem(response, 405, 'method-not-allowed').status).toBe(405);
    expect(response.header('Allow')).toContain('GET');
    expect(problem(await api.raw('GET', '/api/v1/nope'), 404, 'not-found')).toBeTruthy();
  });

  it('test_allow_lists_every_declared_method_and_long_etags_are_400', async () => {
    // Regressions found by Schemathesis: Allow mismatch and maxLength on ETag headers.
    const { api } = suite;
    const response = await api.raw('OPTIONS', `/api/v1/orgs/${ORG}/venues`);
    expect(problem(response, 405, 'method-not-allowed')).toBeTruthy();
    expect(response.header('Allow')).toBe('GET, POST');
    const event = FX.events.northwindOpen;
    const longTag = `"${'a'.repeat(200)}"`;
    problem(
      await api.get(`/api/v1/orgs/${ORG}/events/${event}/availability`, {
        user: 'emma',
        headers: { 'If-None-Match': longTag },
      }),
      400,
      'malformed-request',
    );
    problem(
      await api.patch(`/api/v1/orgs/${ORG}/events/${event}`, {
        user: 'ava',
        headers: { 'If-Match': longTag },
        json: { title: 'x' },
      }),
      400,
      'malformed-request',
    );
  });
});

describe('http misc (no app)', () => {
  it('test_negotiate_edge_cases', () => {
    expect(negotiate(null)).toBe('en');
    expect(negotiate('es;q=0, en')).toBe('en');
    expect(negotiate('es;q=bad, en;q=0.1')).toBe('en');
    expect(negotiate('ES')).toBe('es');
    expect(negotiate('*')).toBe('en');
    expect(fieldMessage('nonexistent', 'es')).toBe('Valor no válido');
    expect(fieldMessage('required', 'fr')).toBe('This field is required');
  });

  it('test_every_problem_code_has_both_titles', () => {
    for (const entry of problems().problems) {
      expect(new Set(Object.keys(entry.title))).toEqual(new Set(['es', 'en']));
    }
  });

  it('test_operation_count_matches_contract', () => {
    const documented = new Set<string>();
    for (const [path, item] of Object.entries(openapi().paths as Record<string, Record<string, unknown>>)) {
      if (!path.startsWith('/api/v1')) continue;
      for (const method of Object.keys(item)) {
        if (['get', 'post', 'patch', 'delete', 'put'].includes(method)) {
          documented.add(`${method.toUpperCase()} ${path}`);
        }
      }
    }
    const implemented = new Set(operations().map((op) => `${op.method} ${op.path}`));
    expect(implemented).toEqual(documented);
    expect(implemented.size).toBe(45);
  });

  it('test_settings_from_env', () => {
    const settings = settingsFromEnv({
      AFORO_TEST_MODE: 'true',
      AFORO_CLOCK_FIXED: '2027-03-01T12:00:00Z',
      AFORO_WEBHOOK_SECRET_KEY: 'k',
    });
    expect(settings.testMode).toBe(true);
    expect(settings.clockFixed).not.toBeNull();
    expect(settings.webhookSecretKey).toEqual(Buffer.from('k'));
    expect(settingsFromEnv({}).testMode).toBe(false);
  });

  it('test_main_parses_arguments', async () => {
    const calls: unknown[] = [];
    const code = await main(['--port', '29155'], {
      env: { AFORO_TEST_MODE: 'true' },
      listen: async (options) => {
        calls.push(options);
      },
      stderr: () => undefined,
      seedPasswordHash: '$argon2id$stub',
    });
    expect(code).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ host: '127.0.0.1', port: 29155, logLevel: 'warning' });
  });
});
