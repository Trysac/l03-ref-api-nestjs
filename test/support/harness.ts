/**
 * Test harness: TypeScript equivalent of the oracle's `tests/oracle/conftest.py`.
 *
 * The app is built in-process and driven through Fastify `inject` (no network). Every response is checked
 * against the OpenAPI document: the status must be documented for the operation and a JSON body must be
 * valid against the documented schema.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import { afterAll, beforeAll, beforeEach, expect } from 'vitest';
import { parse } from 'yaml';
import type { Oracle } from '../../src/application/service';
import { createApp, type Runtime } from '../../src/bootstrap';
import { type Settings, settingsFromEnv } from '../../src/config';
import { FixedClock } from '../../src/infrastructure/clock';
import type { WebhookRequest, WebhookResponse } from '../../src/infrastructure/dispatcher';
import { PasswordHasher } from '../../src/infrastructure/security';

// biome-ignore lint/suspicious/noExplicitAny: parsed JSON of the contract and of responses, indexed freely by tests
export type Json = any;

const CONTRACT_DIR = join(__dirname, '..', '..', 'resources', 'contract');

/** Oracle `contract.OPENAPI_PATH`. */
export const OPENAPI_PATH = join(CONTRACT_DIR, 'openapi.yaml');

let openapiCache: Json;
let problemsCache: Json;
let seedCache: Json;

/** The parsed OpenAPI document (read from the pinned contract, independent of `src/`). */
export function openapi(): Json {
  openapiCache ??= parse(readFileSync(OPENAPI_PATH, 'utf8'));
  return openapiCache;
}

/** The parsed problem catalog. */
export function problems(): Json {
  problemsCache ??= parse(readFileSync(join(CONTRACT_DIR, 'problems.yaml'), 'utf8'));
  return problemsCache;
}

/** The parsed seed fixture. */
export function seed(): Json {
  seedCache ??= JSON.parse(readFileSync(join(CONTRACT_DIR, 'seed-v1.json'), 'utf8'));
  return seedCache;
}

export const NOW = new Date('2027-03-01T12:00:00Z');
export const SEED: Json = seed();
export const FX: Json = SEED.fixtures;
export const ORG: string = FX.orgs.northwind;
export const ATENEO: string = FX.orgs['ateneo-andino'];
export const EV: Json = FX.events;
export const PASSWORD: string = SEED.defaults.password;
export const VENUE: string = FX.venues['nw-hall'];
export const ORG_PATH = `/api/v1/orgs/${ORG}`;

/** Oracle `uid`: the id of a seed user by key. */
export function uid(key: string): string {
  return String(FX.users[key].id);
}

export const uuid4 = (): string => randomUUID();

export const minutes = (n: number): number => n * 60_000;
export const hours = (n: number): number => n * 3_600_000;
export const days = (n: number): number => n * 86_400_000;
/** `base + deltaMs` as a Date. */
export const plus = (base: Date, deltaMs: number): Date => new Date(base.getTime() + deltaMs);

/** Records webhook POSTs made through the mock transport (oracle: `Hooks`). */
export class Hooks {
  status = 204;
  requests: WebhookRequest[] = [];
  fail = false;

  /** The transport handed to the app and to hand-built dispatchers. */
  handler = async (request: WebhookRequest): Promise<WebhookResponse> => {
    this.requests.push(request);
    if (this.fail) throw new Error('refused');
    return { status: this.status };
  };

  reset(): void {
    this.requests.length = 0;
    this.status = 204;
    this.fail = false;
  }
}

/** Case-insensitive lookup of a recorded request header. */
export function requestHeader(request: WebhookRequest, name: string): string | undefined {
  const wanted = name.toLowerCase();
  return Object.entries(request.headers).find(([key]) => key.toLowerCase() === wanted)?.[1];
}

// ------------------------------------------------------------------ OpenAPI response validation

const SPEC = openapi();

function templateRegex(template: string): RegExp {
  const parts = template
    .split('/')
    .map((seg) => (seg.startsWith('{') ? '[^/]+' : seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  return new RegExp(`^${parts.join('/')}$`);
}

const TEMPLATES: Array<[RegExp, string]> = Object.keys(SPEC.paths).map((p) => [templateRegex(p), p]);

function templateFor(path: string): string | null {
  let best: string | null = null;
  for (const [regex, template] of TEMPLATES) {
    const count = (t: string) => t.split('{').length - 1;
    if (regex.test(path) && (best === null || count(template) < count(best))) best = template;
  }
  return best;
}

function schemaFor(template: string, method: string, status: number): Json | null {
  const op = SPEC.paths[template][method.toLowerCase()];
  const responses = op.responses;
  expect(Object.keys(responses), `${method} ${template} answered undocumented ${status}`).toContain(
    String(status),
  );
  let response = responses[String(status)];
  if (response.$ref) response = SPEC.components.responses[String(response.$ref).split('/').pop() as string];
  const content = response.content ?? {};
  for (const media of ['application/json', 'application/problem+json']) {
    if (content[media]) return content[media].schema;
  }
  return null;
}

const ajv = new Ajv2020({ strict: false, allErrors: false, logger: false });
addFormats(ajv);
const compiled = new Map<string, ReturnType<typeof ajv.compile>>();

function validatorFor(key: string, schema: Json) {
  let fn = compiled.get(key);
  if (!fn) {
    fn = ajv.compile({
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      components: SPEC.components,
      ...schema,
    });
    compiled.set(key, fn);
  }
  return fn;
}

/** A compiled validator of one component schema (oracle: `_payload_schema` of the webhook tests). */
export function componentValidator(name: string): (instance: unknown) => string[] {
  const fn = validatorFor(`component:${name}`, { $ref: `#/components/schemas/${name}` });
  return (instance) => {
    fn(instance);
    return (fn.errors ?? []).map((e) => `${e.instancePath} ${e.message}`);
  };
}

/** Oracle `validate_response`: documented status and, for JSON bodies, a valid document. */
export function validateResponse(method: string, path: string, response: ApiResponse): void {
  const template = templateFor(path);
  if (template === null) return;
  const schema = schemaFor(template, method, response.status);
  if (schema === null || response.content.length === 0) return;
  const fn = validatorFor(`${template}|${method.toUpperCase()}|${response.status}`, schema);
  const ok = fn(response.json());
  expect(
    ok,
    `${method} ${path} ${response.status}: ${fn.errors?.[0]?.instancePath} ${fn.errors?.[0]?.message}`,
  ).toBe(true);
}

// ------------------------------------------------------------------ API wrapper

/** What a test sees of a response (oracle: `httpx.Response`). Header names are matched case-insensitively. */
export class ApiResponse {
  constructor(
    readonly status: number,
    private readonly rawHeaders: Record<string, string | string[] | number | undefined>,
    readonly content: Buffer,
  ) {}

  get text(): string {
    return this.content.toString('utf8');
  }

  json(): Json {
    return JSON.parse(this.text);
  }

  /** The header value, or undefined when absent. */
  header(name: string): string | undefined {
    const wanted = name.toLowerCase();
    for (const [key, value] of Object.entries(this.rawHeaders)) {
      if (key.toLowerCase() === wanted && value !== undefined)
        return Array.isArray(value) ? value.join(', ') : String(value);
    }
    return undefined;
  }

  hasHeader(name: string): boolean {
    return this.header(name) !== undefined;
  }

  /** Lower-case names of every header present. */
  headerNames(): Set<string> {
    return new Set(
      Object.entries(this.rawHeaders)
        .filter(([, value]) => value !== undefined)
        .map(([key]) => key.toLowerCase()),
    );
  }
}

export interface RequestOptions {
  /** Seed user key whose access token is sent as the bearer. */
  user?: string | null;
  headers?: Record<string, string>;
  /** JSON body (serialized with `JSON.stringify`). */
  json?: unknown;
  /** Raw body, sent as given. */
  content?: string | Buffer;
  /** Query parameters appended to the path. */
  params?: Record<string, string>;
}

/** Oracle `Api`: the TestClient wrapper plus helpers. */
export class Api {
  readonly runtime: Runtime;
  readonly oracle: Oracle;

  constructor(
    readonly app: CreatedApp['app'],
    runtime: Runtime,
  ) {
    this.runtime = runtime;
    this.oracle = runtime.oracle;
  }

  token(key: string): string {
    return String(this.oracle.issuer.issue(uid(key), this.oracle.now()));
  }

  /** Raw request without OpenAPI validation (oracle: `api.client.request`). */
  async raw(method: string, path: string, options: RequestOptions = {}): Promise<ApiResponse> {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.user) headers.Authorization = `Bearer ${this.token(options.user)}`;
    let payload: string | Buffer | undefined = options.content;
    if (options.json !== undefined) {
      payload = JSON.stringify(options.json);
      if (!Object.keys(headers).some((h) => h.toLowerCase() === 'content-type'))
        headers['Content-Type'] = 'application/json';
    }
    let url = path;
    if (options.params) {
      url += `${path.includes('?') ? '&' : '?'}${new URLSearchParams(options.params).toString()}`;
    }
    const res = await this.app.inject({ method: method as 'GET', url, headers, payload });
    return new ApiResponse(res.statusCode, res.headers, res.rawPayload);
  }

  /** Request plus OpenAPI validation of the answer (oracle: `api.request`). */
  async request(method: string, path: string, options: RequestOptions = {}): Promise<ApiResponse> {
    const response = await this.raw(method, path, options);
    validateResponse(method, path.split('?', 1)[0] as string, response);
    return response;
  }

  get(path: string, options?: RequestOptions) {
    return this.request('GET', path, options);
  }

  post(path: string, options?: RequestOptions) {
    return this.request('POST', path, options);
  }

  patch(path: string, options?: RequestOptions) {
    return this.request('PATCH', path, options);
  }

  delete(path: string, options?: RequestOptions) {
    return this.request('DELETE', path, options);
  }

  /** Oracle `Api.book`: POST a booking with an Idempotency-Key (random unless given). */
  book(eventKey: string, user: string, seats = 1, key?: string, org: string = ORG): Promise<ApiResponse> {
    const eventId = EV[eventKey] ?? eventKey;
    return this.post(`/api/v1/orgs/${org}/events/${eventId}/bookings`, {
      user,
      headers: { 'Idempotency-Key': key ?? uuid4() },
      json: { seats },
    });
  }

  setNow(instant: Date): void {
    this.oracle.clock.instant = instant;
  }
}

type CreatedApp = Awaited<ReturnType<typeof createApp>>;

/** Settings with the environment ignored: only what the test passes. */
export function makeSettings(overrides: Partial<Settings> = {}): Settings {
  return { ...settingsFromEnv({}), ...overrides };
}

let cachedSeedHash: string | undefined;

/** Oracle `seed_hash` fixture: one Argon2id hash shared by every app built in the suite. */
export async function seedHash(): Promise<string> {
  cachedSeedHash ??= await new PasswordHasher().hash(PASSWORD);
  return cachedSeedHash;
}

export interface Suite {
  /** The shared Api, valid inside tests (reset before each one). */
  readonly api: Api;
  readonly hooks: Hooks;
  /** Argon2id hash of the seed password, valid inside tests. */
  readonly seedHash: string;
}

/**
 * Oracle `app` + `api` + `hooks` + `seed_hash` fixtures. Call once at the top of a test file:
 * the app is built once per file, and before each test the clock, the mock transport and the store are reset.
 */
export function useApi(): Suite {
  const hooks = new Hooks();
  const state: { api?: Api; hash?: string } = {};
  let created: CreatedApp | undefined;

  beforeAll(async () => {
    state.hash = await seedHash();
    created = await createApp(makeSettings({ testMode: true, clockFixed: NOW }), {
      clock: new FixedClock(NOW),
      webhookTransport: hooks.handler,
      startDispatcher: false,
      seedPasswordHash: state.hash,
    });
    await created.app.init();
    await created.app.getHttpAdapter().getInstance().ready();
    state.api = new Api(created.app, created.runtime);
  });

  afterAll(async () => {
    await created?.app.close();
  });

  beforeEach(async () => {
    const api = state.api as Api;
    api.setNow(NOW);
    hooks.reset();
    const reset = await api.raw('POST', '/__test__/reset');
    expect(reset.status).toBe(204);
  });

  return {
    get api() {
      return state.api as Api;
    },
    hooks,
    get seedHash() {
      return state.hash as string;
    },
  };
}

/** Oracle `problem`: asserts status, problem media type and code; returns the body. */
export function problem(response: ApiResponse, status: number, code: string): Json {
  expect(response.status, response.text).toBe(status);
  expect(response.header('content-type')).toMatch(/^application\/problem\+json/);
  const body = response.json();
  expect(body.code, JSON.stringify(body)).toBe(code);
  return body;
}

// ------------------------------------------------------------------ shared helpers of test_bookings.py

export interface NewEventOptions {
  startInMs?: number;
  window?: number;
  publish?: boolean;
}

/** Oracle `new_event`: creates (and by default publishes) an event on the northwind hall. Returns its id. */
export async function newEvent(
  api: Api,
  capacity: number,
  waitlist = true,
  options: NewEventOptions = {},
): Promise<string> {
  const { startInMs = days(2), window = 120, publish = true } = options;
  const start = plus(NOW, startInMs);
  const created = await api.post(`${ORG_PATH}/events`, {
    user: 'ava',
    json: {
      venueId: VENUE,
      title: 'Test event',
      start: formatTs(start),
      end: formatTs(plus(start, hours(2))),
      capacity,
      waitlistEnabled: waitlist,
      cancellationWindowMinutes: window,
    },
  });
  expect(created.status, created.text).toBe(201);
  const eventId = String(created.json().id);
  if (publish) {
    expect((await api.post(`${ORG_PATH}/events/${eventId}/publish`, { user: 'ava' })).status).toBe(200);
  }
  return eventId;
}

/** Oracle `booking_id`: the active booking of a seed user on a seed event. */
export function bookingId(api: Api, eventKey: string, user: string): string {
  const eventId = EV[eventKey];
  for (const b of api.oracle.store.eventBookings(eventId)) {
    if (b.user_id === uid(user) && b.status !== 'cancelled') return b.id;
  }
  throw new Error('no booking');
}

/**
 * Oracle `format_timestamp` as the tests use it: UTC with a `Z`, milliseconds only when present.
 * Kept in the harness so tests do not depend on the production stub.
 */
export function formatTs(value: Date): string {
  const iso = value.toISOString();
  return value.getUTCMilliseconds() === 0 ? iso.replace('.000Z', 'Z') : iso;
}
