import { randomBytes, randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import { ProblemError } from '../application/errors';
import { Body, type Context, type Reply, type Validator } from '../application/ports';
import type { Oracle } from '../application/service';
import type { Settings } from '../config';
import { negotiate } from './i18n';
import type { ProblemCatalog } from './problems';
import type { RateLimiter } from './ratelimit';

export type Handler = (
  oracle: Oracle,
  ctx: Context,
  body: Body,
  path: Record<string, string>,
) => Reply | Promise<Reply>;

/** Oracle `app.Operation`. */
export interface Operation {
  method: string;
  path: string;
  handler: Handler;
  auth: boolean;
  /** Serialized with the other locked operations (oracle: `oracle.lock`); register/login hash outside it. */
  locked: boolean;
  /** Name of the per-IP policy (spec 3.5). */
  ipLimit: string | null;
  /** Name of an extra per-user policy (spec 3.5, `invite`). */
  userLimit: string | null;
  testOnly: boolean;
}

export const MAX_BODY_BYTES = 64 * 1024;
const TRACEPARENT = /^[0-9a-f]{2}-([0-9a-f]{32})-([0-9a-f]{16})-[0-9a-f]{2}$/;

type OracleMethod = (ctx: Context, ...args: unknown[]) => Reply | Promise<Reply>;

/** Oracle `_o`: `(oracle, ctx, body, path)` → `oracle.<name>(ctx, ...pathParams[, body])`. */
export function call(name: keyof Oracle, params: readonly string[] = [], withBody = false): Handler {
  return (oracle, ctx, body, path) => {
    const args: unknown[] = params.map((p) => path[p]);
    if (withBody) args.push(body);
    const method = oracle[name] as unknown as OracleMethod;
    return method.call(oracle, ctx, ...args);
  };
}

export function op(
  method: string,
  path: string,
  handler: Handler,
  options: Partial<Operation> = {},
): Operation {
  return {
    method,
    path,
    handler,
    auth: true,
    locked: true,
    ipLimit: null,
    userLimit: null,
    testOnly: false,
    ...options,
  };
}

const ORG = '/api/v1/orgs/{orgId}';
const EVENT = `${ORG}/events/{eventId}`;
const OPERATIONS: readonly Operation[] = [
  op('POST', '/api/v1/auth/register', call('register', [], true), {
    auth: false,
    locked: false,
    ipLimit: 'register',
  }),
  op('POST', '/api/v1/auth/login', call('login', [], true), { auth: false, locked: false, ipLimit: 'login' }),
  op('POST', '/api/v1/auth/refresh', call('refresh', [], true), { auth: false, ipLimit: 'refresh' }),
  op('POST', '/api/v1/auth/logout', call('logout', [], true)),
  op('GET', '/api/v1/me', call('getMe')),
  op('GET', '/api/v1/me/invitations', call('listMyInvitations')),
  op('POST', '/api/v1/me/invitations/{invitationId}/accept', call('acceptInvitation', ['invitationId'])),
  op('GET', '/api/v1/orgs', call('listOrgs')),
  op('POST', '/api/v1/orgs', call('createOrg', [], true)),
  op('GET', ORG, call('getOrg', ['orgId'])),
  op('GET', `${ORG}/members`, call('listMembers', ['orgId'])),
  op('POST', `${ORG}/members`, call('addMember', ['orgId'], true), { userLimit: 'invite' }),
  op('GET', `${ORG}/invitations`, call('listInvitations', ['orgId'])),
  op('DELETE', `${ORG}/invitations/{invitationId}`, call('revokeInvitation', ['orgId', 'invitationId'])),
  op('GET', `${ORG}/members/{userId}`, call('getMember', ['orgId', 'userId'])),
  op('PATCH', `${ORG}/members/{userId}`, call('updateMember', ['orgId', 'userId'], true)),
  op('DELETE', `${ORG}/members/{userId}`, call('removeMember', ['orgId', 'userId'])),
  op('GET', `${ORG}/venues`, call('listVenues', ['orgId'])),
  op('POST', `${ORG}/venues`, call('createVenue', ['orgId'], true)),
  op('GET', `${ORG}/venues/{venueId}`, call('getVenue', ['orgId', 'venueId'])),
  op('PATCH', `${ORG}/venues/{venueId}`, call('updateVenue', ['orgId', 'venueId'], true)),
  op('GET', `${ORG}/events`, call('listEvents', ['orgId'])),
  op('POST', `${ORG}/events`, call('createEvent', ['orgId'], true)),
  op('GET', EVENT, call('getEvent', ['orgId', 'eventId'])),
  op('PATCH', EVENT, call('updateEvent', ['orgId', 'eventId'], true)),
  op('POST', `${EVENT}/publish`, call('publishEvent', ['orgId', 'eventId'])),
  op('POST', `${EVENT}/cancel`, call('cancelEvent', ['orgId', 'eventId'])),
  op('GET', `${EVENT}/availability`, call('getAvailability', ['orgId', 'eventId'])),
  op('GET', `${EVENT}/bookings`, call('listEventBookings', ['orgId', 'eventId'])),
  op('POST', `${EVENT}/bookings`, call('createBooking', ['orgId', 'eventId'], true)),
  op('GET', `${EVENT}/bookings.csv`, call('exportCsv', ['orgId', 'eventId'])),
  op('GET', `${ORG}/bookings/{bookingId}`, call('getBooking', ['orgId', 'bookingId'])),
  op('POST', `${ORG}/bookings/{bookingId}/cancel`, call('cancelBooking', ['orgId', 'bookingId'])),
  op('POST', `${ORG}/bookings/{bookingId}/check-in`, call('checkIn', ['orgId', 'bookingId'])),
  op('GET', `${ORG}/me/bookings`, call('listMyBookings', ['orgId'])),
  op('POST', `${ORG}/calendar-tokens`, call('createCalendarToken', ['orgId'])),
  op('DELETE', `${ORG}/calendar-tokens/{tokenId}`, call('revokeCalendarToken', ['orgId', 'tokenId'])),
  op('GET', `${ORG}/calendar.ics`, call('calendarFeed', ['orgId']), { auth: false }),
  op('GET', `${ORG}/webhooks`, call('listWebhooks', ['orgId'])),
  op('POST', `${ORG}/webhooks`, call('createWebhook', ['orgId'], true)),
  op('GET', `${ORG}/webhooks/{webhookId}`, call('getWebhook', ['orgId', 'webhookId'])),
  op('DELETE', `${ORG}/webhooks/{webhookId}`, call('deleteWebhook', ['orgId', 'webhookId'])),
  op('GET', `${ORG}/webhooks/{webhookId}/deliveries`, call('listDeliveries', ['orgId', 'webhookId'])),
  op(
    'POST',
    `${ORG}/webhooks/{webhookId}/deliveries/{deliveryId}/redeliver`,
    call('redeliver', ['orgId', 'webhookId', 'deliveryId']),
  ),
  op('GET', `${ORG}/audit`, call('listAudit', ['orgId'])),
];

/** Oracle `app.OPERATIONS`: the 45 operations of `/api/v1`. */
export function operations(): readonly Operation[] {
  return OPERATIONS;
}

/**
 * Oracle `app.client_ip`: the TCP peer; `X-Forwarded-For` only when the peer is a trusted proxy (spec 3.5).
 * The chain is read right to left and the first address that is not itself a trusted proxy is the client.
 */
export function clientIp(peer: string, forwardedFor: string | null, trusted: readonly string[]): string {
  if (!trusted.includes(peer) || !forwardedFor) return peer;
  const hops = forwardedFor.split(',').map((h) => h.trim());
  for (const hop of hops.reverse()) {
    if (isIP(hop) === 0) return peer;
    if (!trusted.includes(hop)) return hop;
  }
  return peer;
}

/** Oracle `_trace_id`: the W3C trace id of a valid `traceparent`, else a fresh one. */
export function traceId(header: string | null | undefined): string {
  const match = header ? TRACEPARENT.exec(header.trim().toLowerCase()) : null;
  if (match?.[1] && match[1] !== '0'.repeat(32)) return match[1];
  return randomBytes(16).toString('hex');
}

/** Oracle `_request_id`: echo a 1..128 character `X-Request-Id`, else a fresh UUID. */
export function requestId(header: string | null | undefined): string {
  return header && header.length >= 1 && header.length <= 128 ? header : randomUUID();
}

/** Oracle `_merge_limits`: two policies on one request are listed together. */
function mergeLimits(first: Record<string, string>, second: Record<string, string>): Record<string, string> {
  const merged = { ...first };
  for (const name of ['RateLimit-Policy', 'RateLimit']) merged[name] = `${first[name]}, ${second[name]}`;
  if (second['Retry-After'] !== undefined) merged['Retry-After'] = second['Retry-After'];
  return merged;
}

/** A FIFO async mutex: the single-threaded counterpart of the oracle's `oracle.lock`. */
class Mutex {
  private tail: Promise<void> = Promise.resolve();

  run<T>(task: () => Promise<T>): Promise<T> {
    const result = this.tail.then(task);
    this.tail = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

export interface AdapterRuntime {
  settings: Settings;
  oracle: Oracle;
  catalog: ProblemCatalog;
  validator: Validator;
  userLimiter: RateLimiter;
  ipLimiters: Record<string, RateLimiter>;
  opLimiters: Record<string, RateLimiter>;
}

export type ErrorLog = (message: string, error: unknown) => void;

/** Oracle `app.HttpAdapter` (the framework-independent part: operation processing and problems). */
export class HttpAdapter {
  private readonly lock = new Mutex();

  constructor(
    private readonly rt: AdapterRuntime,
    private readonly logError: ErrorLog = (message, error) => console.error(message, error),
  ) {}

  /** Oracle `_problem_reply`. */
  problemReply(error: ProblemError, ctx: Context): Reply {
    const body = this.rt.catalog.render(error, ctx);
    const headers: Record<string, string> = { ...error.headers };
    headers['Content-Language'] = negotiate(ctx.header('accept-language'));
    if (body.status === 401) headers['WWW-Authenticate'] = 'Bearer';
    return { status: Number(body.status), body, headers, mediaType: 'application/problem+json' };
  }

  /** Oracle `HttpAdapter._process`: runs one operation (auth, limits) without the HTTP layer; `null` body = too large. */
  async processOperation(
    operation: Operation,
    ctx: Context,
    raw: Uint8Array | null,
    path: Record<string, string>,
  ): Promise<Reply> {
    let rateHeaders: Record<string, string> = {};
    let reply: Reply;
    try {
      if (raw === null) throw new ProblemError('payload-too-large');
      if (operation.testOnly && !this.rt.settings.testMode) throw new ProblemError('not-found');
      if (operation.ipLimit !== null) {
        const decision = this.limiter(this.rt.ipLimiters, operation.ipLimit).hit(ctx.clientIp);
        rateHeaders = decision.headers;
        if (!decision.allowed) throw new ProblemError('rate-limited');
      }
      const body = new Body(raw, this.rt.validator);
      const run = async (): Promise<Reply> => {
        if (operation.auth) {
          const user = this.rt.oracle.authenticate(ctx.header('authorization'));
          ctx.userId = user.id;
          const decision = this.rt.userLimiter.hit(user.id);
          rateHeaders = decision.headers;
          if (!decision.allowed) throw new ProblemError('rate-limited');
          if (operation.userLimit !== null) {
            // Spec 2.0 3.5: counted for every request, whatever its outcome.
            const extra = this.limiter(this.rt.opLimiters, operation.userLimit).hit(user.id);
            rateHeaders = mergeLimits(rateHeaders, extra.headers);
            if (!extra.allowed) throw new ProblemError('rate-limited');
          }
        }
        return await operation.handler(this.rt.oracle, ctx, body, path);
      };
      reply = operation.locked ? await this.lock.run(run) : await run();
    } catch (error) {
      if (error instanceof ProblemError) {
        reply = this.problemReply(error, ctx);
      } else {
        this.logError(`unhandled error on ${operation.method} ${operation.path}`, error);
        reply = this.problemReply(new ProblemError('internal-error'), ctx);
      }
    }
    reply.headers = { ...reply.headers, ...rateHeaders };
    return reply;
  }

  private limiter(limiters: Record<string, RateLimiter>, name: string): RateLimiter {
    const limiter = limiters[name];
    if (!limiter) throw new Error(`no rate limit policy ${name}`);
    return limiter;
  }
}
