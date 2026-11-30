/** Port of test_auth.py: register, login, refresh rotation and reuse, logout, JWT checks, rate limits. */
import { createHmac } from 'node:crypto';
import { decodeJwt, decodeProtectedHeader, importJWK, jwtVerify, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { RateLimiter } from '../../src/http/ratelimit';
import { days, minutes, NOW, ORG, PASSWORD, plus, problem, uid, useApi } from '../support/harness';

const b64 = (data: object): string => Buffer.from(JSON.stringify(data)).toString('base64url');

describe('auth', () => {
  const suite = useApi();

  const login = (email = 'emma@aforo.example', password = PASSWORD) =>
    suite.api.post('/api/v1/auth/login', { json: { email, password } });

  it('test_register_creates_user_and_token_pair', async () => {
    const { api } = suite;
    const body = { email: 'New.Person@Example.org', password: 'long-enough-pass', displayName: 'N' };
    const response = await api.post('/api/v1/auth/register', { json: body });
    expect(response.status).toBe(201);
    const pair = response.json();
    expect(pair.tokenType).toBe('Bearer');
    expect(pair.expiresIn).toBe(900);
    expect(pair.user.locale).toBe('en');
    const me = await api.get('/api/v1/me', { headers: { Authorization: `Bearer ${pair.accessToken}` } });
    expect(me.status).toBe(200);
    expect(me.json().memberships).toEqual([]);
    const again = await api.post('/api/v1/auth/register', {
      json: { ...body, email: 'new.person@example.org' },
    });
    problem(again, 409, 'email-taken');
  });

  it('test_register_validation', async () => {
    const { api } = suite;
    const short = await api.post('/api/v1/auth/register', {
      json: { email: 'a@b.co', password: 'short', displayName: 'x' },
    });
    const body = problem(short, 422, 'validation-failed');
    expect(body.errors[0].field).toBe('/password');
    const extra = await api.post('/api/v1/auth/register', {
      json: { email: 'a@b.co', password: 'long-enough-pass', displayName: 'x', admin: true },
    });
    expect(problem(extra, 422, 'validation-failed').errors).toEqual([
      { field: '/admin', message: 'Unknown property' },
    ]);
    const missing = await api.post('/api/v1/auth/register', { json: {} });
    const fields = new Set(
      problem(missing, 422, 'validation-failed').errors.map((e: { field: string }) => e.field),
    );
    expect(fields).toEqual(new Set(['/email', '/password', '/displayName']));
    const malformed = await api.post('/api/v1/auth/register', {
      content: Buffer.from('{not json'),
      headers: { 'Content-Type': 'application/json' },
    });
    problem(malformed, 400, 'malformed-request');
  });

  it('test_login_and_invalid_credentials_are_indistinguishable', async () => {
    const ok = await login('EMMA@aforo.example');
    expect(ok.status).toBe(200);
    expect(ok.header('RateLimit-Policy')).toBe('"login";q=10;w=60');
    expect(ok.json().user.id).toBe(uid('emma'));
    const wrong = await login(undefined, 'wrong-password!');
    const nobody = await login('nobody@aforo.example');
    const a = problem(wrong, 401, 'invalid-credentials');
    const b = problem(nobody, 401, 'invalid-credentials');
    expect(a.title).toBe(b.title);
    expect(wrong.header('WWW-Authenticate')).toBe('Bearer');
  });

  it('test_refresh_rotation_and_reuse_revokes_family', async () => {
    const { api } = suite;
    const first = (await login()).json().refreshToken;
    const second = await api.post('/api/v1/auth/refresh', { json: { refreshToken: first } });
    expect(second.status).toBe(200);
    const newest = second.json().refreshToken;
    expect(newest).not.toBe(first);
    const reused = await api.post('/api/v1/auth/refresh', { json: { refreshToken: first } });
    problem(reused, 401, 'refresh-reused');
    const revoked = await api.post('/api/v1/auth/refresh', { json: { refreshToken: newest } });
    problem(revoked, 401, 'unauthorized');
    const unknown = await api.post('/api/v1/auth/refresh', { json: { refreshToken: 'x'.repeat(43) } });
    problem(unknown, 401, 'unauthorized');
  });

  it('test_refresh_token_expires_after_14_days', async () => {
    const { api } = suite;
    const token = (await login()).json().refreshToken;
    api.setNow(plus(NOW, days(14)));
    problem(await api.post('/api/v1/auth/refresh', { json: { refreshToken: token } }), 401, 'unauthorized');
  });

  it('test_logout_revokes_family', async () => {
    const { api } = suite;
    const pair = (await login()).json();
    const auth = { Authorization: `Bearer ${pair.accessToken}` };
    const out = await api.post('/api/v1/auth/logout', {
      headers: auth,
      json: { refreshToken: pair.refreshToken },
    });
    expect(out.status).toBe(204);
    const again = await api.post('/api/v1/auth/logout', {
      headers: auth,
      json: { refreshToken: pair.refreshToken },
    });
    expect(again.status).toBe(204);
    const after = await api.post('/api/v1/auth/refresh', { json: { refreshToken: pair.refreshToken } });
    problem(after, 401, 'unauthorized');
  });

  it('test_logout_of_someone_elses_token_does_nothing', async () => {
    const { api } = suite;
    const pair = (await login()).json();
    const out = await api.post('/api/v1/auth/logout', {
      user: 'liam',
      json: { refreshToken: pair.refreshToken },
    });
    expect(out.status).toBe(204);
    const still = await api.post('/api/v1/auth/refresh', { json: { refreshToken: pair.refreshToken } });
    expect(still.status).toBe(200);
  });

  it('test_alg_confusion_and_bad_tokens_are_rejected', async () => {
    const { api } = suite;
    const good = api.token('emma');
    const [header, payload, signature] = good.split('.') as [string, string, string];
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
    const kid = api.oracle.issuer.kid;
    const noneToken = `${b64({ alg: 'none', typ: 'JWT', kid })}.${payload}.`;
    const hsHead = b64({ alg: 'HS256', typ: 'JWT', kid });
    const secret = Buffer.from(String(api.oracle.issuer.jwks().keys[0]?.x));
    const mac = createHmac('sha256', secret).update(`${hsHead}.${payload}`).digest('base64url');
    const hsToken = `${hsHead}.${payload}.${mac}`;
    const tampered = `${header}.${b64({ ...claims, sub: uid('ava') })}.${signature}`;
    const otherKid = await new SignJWT(claims)
      .setProtectedHeader({ alg: 'HS256', kid: 'other' })
      .sign(Buffer.alloc(32, 'k'));
    for (const token of [noneToken, hsToken, tampered, otherKid, 'garbage', '']) {
      const response = await api.get('/api/v1/me', { headers: { Authorization: `Bearer ${token}` } });
      problem(response, 401, 'unauthorized');
      expect(response.header('WWW-Authenticate')).toBe('Bearer');
    }
    problem(await api.get('/api/v1/me'), 401, 'unauthorized');
    problem(
      await api.get('/api/v1/me', { headers: { Authorization: `Basic ${good}` } }),
      401,
      'unauthorized',
    );
  });

  it('test_token_claims_and_expiry', async () => {
    const { api } = suite;
    const token = api.token('emma');
    const header = decodeProtectedHeader(token);
    expect(header.alg).toBe('ES256');
    expect(header.kid).toBe(api.oracle.issuer.kid);
    const claims = decodeJwt(token);
    expect((claims.exp as number) - (claims.iat as number)).toBe(900);
    expect(claims.sub).toBe(uid('emma'));
    expect(claims.jti).toBeTruthy();
    api.setNow(plus(NOW, minutes(15)));
    const response = await api.get('/api/v1/me', { headers: { Authorization: `Bearer ${token}` } });
    problem(response, 401, 'unauthorized');
  });

  it('test_token_of_deleted_user_is_rejected', async () => {
    const { api } = suite;
    const created = await api.post('/api/v1/auth/register', {
      json: { email: 'temp@aforo.example', password: 'long-enough-pass', displayName: 'T' },
    });
    const token = created.json().accessToken;
    await api.post('/__test__/reset');
    problem(
      await api.get('/api/v1/me', { headers: { Authorization: `Bearer ${token}` } }),
      401,
      'unauthorized',
    );
  });

  it('test_jwks_matches_kid', async () => {
    const { api } = suite;
    const keys = (await api.get('/.well-known/jwks.json')).json().keys;
    expect(keys[0].kid).toBe(api.oracle.issuer.kid);
    const key = await importJWK(keys[0], 'ES256');
    const { payload } = await jwtVerify(api.token('emma'), key, { algorithms: ['ES256'], currentDate: NOW });
    expect(payload.sub).toBe(uid('emma'));
  });

  it('test_login_rate_limit_per_ip', async () => {
    const { api } = suite;
    for (let remaining = 9; remaining >= 0; remaining--) {
      const response = await login(undefined, 'wrong-password!');
      expect(response.header('RateLimit')?.startsWith(`"login";r=${remaining};t=`)).toBe(true);
    }
    const limited = await login();
    problem(limited, 429, 'rate-limited');
    expect(Number(limited.header('Retry-After'))).toBeGreaterThanOrEqual(1);
    await api.post('/__test__/reset');
    expect((await login()).status).toBe(200);
  });

  it('test_user_rate_limit', async () => {
    const { api } = suite;
    const limiter = api.runtime.userLimiter;
    limiter.quota = 3;
    try {
      const statuses = [];
      for (let i = 0; i < 4; i++) statuses.push(await api.get(`/api/v1/orgs/${ORG}`, { user: 'emma' }));
      expect(statuses.map((r) => r.status)).toEqual([200, 200, 200, 429]);
      expect(statuses[0]?.header('RateLimit-Policy')).toBe('"user";q=3;w=60');
      expect(statuses[2]?.header('RateLimit')?.startsWith('"user";r=0;')).toBe(true);
      expect(statuses[3]?.hasHeader('Retry-After')).toBe(true);
      expect((await api.get(`/api/v1/orgs/${ORG}`, { user: 'liam' })).status).toBe(200);
    } finally {
      limiter.quota = 120;
    }
  });
});

describe('rate limiter', () => {
  it('test_rate_limit_window_uses_real_elapsed_time', () => {
    let clock = 0.0;
    const limiter = new RateLimiter('t', 1, 60, () => clock);
    expect(limiter.hit('k').allowed).toBe(true);
    expect(limiter.hit('k').allowed).toBe(false);
    clock = 60.0;
    expect(limiter.hit('k').allowed).toBe(true);
  });
});
