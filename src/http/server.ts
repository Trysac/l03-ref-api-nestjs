import { randomBytes } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ProblemError } from '../application/errors';
import { Context, type Reply } from '../application/ports';
import type { Oracle } from '../application/service';
import type { Dispatcher } from '../infrastructure/dispatcher';
import {
  type AdapterRuntime,
  call,
  clientIp,
  type HttpAdapter,
  MAX_BODY_BYTES,
  type Operation,
  op,
  operations,
  requestId,
  traceId,
} from './adapter';

/** What the HTTP layer needs beyond the operation processing. */
export interface ServerRuntime extends AdapterRuntime {
  dispatcher: Dispatcher;
  adapter: HttpAdapter;
  startDispatcher: boolean;
  /** The parsed OpenAPI document served at `/openapi.json`. */
  openapiDocument: Record<string, unknown>;
}

type Endpoint = (request: FastifyRequest, reply: FastifyReply, path: Record<string, string>) => Promise<void>;

interface Route {
  method: string;
  path: string;
  regex: RegExp;
  names: string[];
  endpoint: Endpoint;
}

const escapeRegex = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Starlette's `{name}` path parameter (default `str` convertor: `[^/]+`). */
function compile(path: string): { regex: RegExp; names: string[] } {
  const names: string[] = [];
  const pattern = path.replace(/\{([^}]+)\}|[^{]+/g, (part, name?: string) => {
    if (name === undefined) return escapeRegex(part);
    names.push(name);
    return '([^/]+)';
  });
  return { regex: new RegExp(`^${pattern}$`), names };
}

/** Starlette `Response.init_headers`: `text/*` media types get `; charset=utf-8`. */
function contentType(mediaType: string): string {
  return mediaType.startsWith('text/') && !mediaType.toLowerCase().includes('charset=')
    ? `${mediaType}; charset=utf-8`
    : mediaType;
}

/** Oracle `_read_body`: the body, or null when it exceeds 64 KiB (declared length or bytes actually read). */
async function readBody(request: FastifyRequest): Promise<Uint8Array | null> {
  const declared = request.headers['content-length'];
  if (typeof declared === 'string' && /^\d+$/.test(declared) && Number(declared) > MAX_BODY_BYTES)
    return null;
  const stream = (request.body ?? request.raw) as Readable;
  if (stream.readableEnded) return new Uint8Array();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of stream) {
    const buffer = typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer);
    size += buffer.length;
    if (size > MAX_BODY_BYTES) return null;
    chunks.push(buffer);
  }
  return new Uint8Array(Buffer.concat(chunks));
}

function decodePath(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Oracle `app.HttpAdapter` (the Starlette part): routing, responses and the operational endpoints. */
export class HttpServer {
  private readonly routes: Route[] = [];
  /** Oracle `Runtime.requests`: responses by (method, status). */
  private readonly requests = new Map<string, { method: string; status: number; count: number }>();

  constructor(private readonly rt: ServerRuntime) {
    for (const operation of [...operations(), ...this.testOperations()]) {
      this.add(operation.method, operation.path, (request, reply, path) =>
        this.runOperation(operation, request, reply, path),
      );
    }
    this.add('GET', '/healthz', (_q, reply) => this.json(reply, 200, { status: 'ok' }));
    this.add('GET', '/readyz', (_q, reply) => this.readyz(reply));
    this.add('GET', '/metrics', (_q, reply) => this.metrics(reply));
    this.add('GET', '/openapi.json', (_q, reply) => this.openapi(reply));
    this.add('GET', '/.well-known/jwks.json', (_q, reply) =>
      this.json(reply, 200, this.rt.oracle.issuer.jwks()),
    );
  }

  /** Registers the catch-all route, the raw body parser and the `nosniff` header on a Fastify instance. */
  register(fastify: FastifyInstance): void {
    fastify.removeAllContentTypeParsers();
    fastify.addContentTypeParser('*', (_request, payload, done) => done(null, payload));
    // Fastify 5 answers a QUERY without Content-Type with its own 400 before routing (RFC 10008 §2);
    // the contract declares no QUERY operation, so it must reach the router and get 404/405 like any method.
    fastify.addHook('onRequest', async (request) => {
      if (request.method === 'QUERY' && request.headers['content-type'] === undefined) {
        request.headers['content-type'] = 'application/octet-stream';
      }
    });
    fastify.addHook('onSend', async (_request, reply, payload) => {
      reply.header('X-Content-Type-Options', 'nosniff');
      return payload;
    });
    const handler = (request: FastifyRequest, reply: FastifyReply) => this.dispatch(request, reply);
    fastify.all('/', handler);
    fastify.all('/*', handler);
  }

  private testOperations(): Operation[] {
    const options = { auth: false, testOnly: true };
    return [
      op('POST', '/__test__/reset', (oracle) => this.testReset(oracle), options),
      op('GET', '/__test__/fingerprint', (oracle) => oracle.fingerprint(), options),
      op('POST', '/__test__/users', call('createTestUsers', [], true), options),
    ];
  }

  private testReset(oracle: Oracle): Reply {
    const reply = oracle.reset();
    this.rt.userLimiter.clear();
    for (const limiter of [...Object.values(this.rt.ipLimiters), ...Object.values(this.rt.opLimiters)])
      limiter.clear();
    return reply;
  }

  private add(method: string, path: string, endpoint: Endpoint): void {
    this.routes.push({ method, path, endpoint, ...compile(path) });
  }

  /** Starlette `Router.__call__`: first full match wins; a partial (path-only) match answers 405. */
  private async dispatch(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    const rawPath = request.url.split('?', 1)[0] as string;
    const path = decodePath(rawPath);
    const method = request.method.toUpperCase();
    const allowed = new Set<string>();
    for (const route of this.routes) {
      const match = route.regex.exec(path);
      if (!match) continue;
      if (route.method === method || (method === 'HEAD' && route.method === 'GET')) {
        const params: Record<string, string> = {};
        route.names.forEach((name, i) => {
          params[name] = match[i + 1] as string;
        });
        await route.endpoint(request, reply, params);
        return;
      }
      allowed.add(route.method);
    }
    if (allowed.size === 0 && path !== '/') {
      // Starlette `redirect_slashes`.
      const other = path.endsWith('/') ? path.slice(0, -1) : `${path}/`;
      if (this.routes.some((route) => route.regex.test(other))) {
        const query = request.url.slice(rawPath.length);
        const otherRaw = rawPath.endsWith('/') ? rawPath.slice(0, -1) : `${rawPath}/`;
        const host = request.headers.host ?? 'testserver';
        reply.code(307).header('location', `${request.protocol}://${host}${otherRaw}${query}`).send();
        return;
      }
    }
    const { ctx, id } = this.context(request);
    const error =
      allowed.size === 0
        ? new ProblemError('not-found')
        : new ProblemError('method-not-allowed', null, [], { Allow: [...allowed].sort().join(', ') });
    this.respond(reply, this.rt.adapter.problemReply(error, ctx), ctx, id, method);
  }

  /** Oracle `HttpAdapter._context`. */
  private context(request: FastifyRequest): { ctx: Context; id: string } {
    const headers: Record<string, string> = {};
    for (const [name, value] of Object.entries(request.headers)) {
      if (value === undefined) continue;
      headers[name.toLowerCase()] = Array.isArray(value) ? (value[value.length - 1] as string) : value;
    }
    const query: Record<string, string> = {};
    const search = request.url.includes('?') ? request.url.slice(request.url.indexOf('?') + 1) : '';
    for (const [key, value] of new URLSearchParams(search)) query[key] = value;
    const ctx = new Context({
      traceId: traceId(headers.traceparent),
      query,
      headers,
      clientIp: clientIp(
        request.socket?.remoteAddress ?? 'unknown',
        headers['x-forwarded-for'] ?? null,
        this.rt.settings.trustedProxies,
      ),
      path: decodePath(request.url.split('?', 1)[0] as string),
    });
    return { ctx, id: requestId(headers['x-request-id']) };
  }

  /** Oracle `HttpAdapter.endpoint`. */
  private async runOperation(
    operation: Operation,
    request: FastifyRequest,
    reply: FastifyReply,
    path: Record<string, string>,
  ): Promise<void> {
    const raw = await readBody(request);
    const { ctx, id } = this.context(request);
    const params = Object.fromEntries(Object.entries(path).map(([k, v]) => [k, decodePath(v)]));
    const result = await this.rt.adapter.processOperation(operation, ctx, raw, params);
    this.respond(reply, result, ctx, id, operation.method);
  }

  /** Oracle `HttpAdapter._respond`. */
  private respond(reply: FastifyReply, result: Reply, ctx: Context, id: string, method: string): void {
    const headers: Record<string, string> = { ...result.headers };
    headers['X-Request-Id'] = id;
    headers.traceparent = `00-${ctx.traceId}-${randomBytes(8).toString('hex')}-01`;
    if (result.status === 401 && headers['WWW-Authenticate'] === undefined)
      headers['WWW-Authenticate'] = 'Bearer';
    const key = `${method} ${result.status}`;
    const entry = this.requests.get(key) ?? { method, status: result.status, count: 0 };
    entry.count += 1;
    this.requests.set(key, entry);
    reply.code(result.status).headers(headers);
    if (result.status === 204 || result.status === 304) {
      reply.send();
      return;
    }
    const content =
      result.raw !== undefined && result.raw !== null
        ? Buffer.from(result.raw)
        : Buffer.from(JSON.stringify(result.body ?? null), 'utf8');
    reply.header('content-type', contentType(result.mediaType ?? 'application/json')).send(content);
  }

  private json(reply: FastifyReply, status: number, body: unknown): Promise<void> {
    reply
      .code(status)
      .header('content-type', 'application/json')
      .send(Buffer.from(JSON.stringify(body), 'utf8'));
    return Promise.resolve();
  }

  /** Oracle `HttpAdapter.readyz`: the outbox is down when its worker should run and does not. */
  private readyz(reply: FastifyReply): Promise<void> {
    const { dispatcher } = this.rt;
    const expected = this.rt.startDispatcher || dispatcher.stopped;
    const outbox = expected && !dispatcher.alive ? 'down' : 'ok';
    return this.json(reply, outbox === 'ok' ? 200 : 503, {
      status: outbox,
      checks: { store: 'ok', outbox },
    });
  }

  private openapi(reply: FastifyReply): Promise<void> {
    this.openapiBytes ??= Buffer.from(JSON.stringify(this.rt.openapiDocument), 'utf8');
    reply.code(200).header('content-type', 'application/json').send(this.openapiBytes);
    return Promise.resolve();
  }

  private openapiBytes: Buffer | undefined;

  private metrics(reply: FastifyReply): Promise<void> {
    reply.code(200).header('content-type', contentType('text/plain; version=0.0.4')).send(this.metricsText());
    return Promise.resolve();
  }

  /** Oracle `HttpAdapter._metrics_text`: Prometheus text format 0.0.4. */
  metricsText(): string {
    const lines = [
      '# HELP aforo_http_requests_total HTTP responses by method and status.',
      '# TYPE aforo_http_requests_total counter',
    ];
    const requests = [...this.requests.values()].sort(
      (a, b) => compareText(a.method, b.method) || a.status - b.status,
    );
    for (const { method, status, count } of requests)
      lines.push(`aforo_http_requests_total{method="${method}",status="${status}"} ${count}`);
    const snapshot = this.rt.oracle.metrics
      .snapshot()
      .map((s) => ({ ...s, pairs: Object.entries(s.labels) }));
    snapshot.sort((a, b) => {
      const byName = compareText(a.name, b.name);
      if (byName !== 0) return byName;
      for (let i = 0; i < Math.min(a.pairs.length, b.pairs.length); i++) {
        const [ak, av] = a.pairs[i] as [string, string];
        const [bk, bv] = b.pairs[i] as [string, string];
        const order = compareText(ak, bk) || compareText(av, bv);
        if (order !== 0) return order;
      }
      return a.pairs.length - b.pairs.length;
    });
    for (const name of [...new Set(snapshot.map((s) => s.name))].sort(compareText)) {
      lines.push(`# HELP ${name} Aforo oracle counter.`, `# TYPE ${name} counter`);
      for (const sample of snapshot) {
        if (sample.name !== name) continue;
        const rendered = sample.pairs.map(([k, v]) => `${k}="${v}"`).join(',');
        lines.push(`${name}{${rendered}} ${sample.value}`);
      }
    }
    let pending = 0;
    for (const delivery of this.rt.oracle.store.deliveries.values())
      if (delivery.status === 'pending') pending += 1;
    lines.push(
      '# HELP aforo_outbox_pending Pending webhook deliveries.',
      '# TYPE aforo_outbox_pending gauge',
      `aforo_outbox_pending ${pending}`,
    );
    return `${lines.join('\n')}\n`;
  }
}
