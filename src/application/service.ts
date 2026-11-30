/**
 * Use cases of the Aforo API (oracle: `application.service`).
 *
 * Concurrency (ADR-0002 in the oracle: one global lock): here every use case is synchronous, so the
 * single-threaded event loop gives the same atomicity. Only hashing, the DNS resolution of the SSRF
 * guard and the webhook send are asynchronous, and none of them interleaves with a state change.
 */
import { createHash, randomBytes } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import * as csvexport from '../domain/csvexport';
import * as ical from '../domain/ical';
import * as jsonpatch from '../domain/jsonpatch';
import type {
  AuditEntry,
  Booking,
  Delivery,
  Event,
  Invitation,
  Membership,
  Organization,
  Role,
  User,
  Venue,
  WebhookSubscription,
} from '../domain/model';
import { invitationWireStatus, membershipResourceId } from '../domain/model';
import * as rules from '../domain/rules';
import { formatTimestamp, parseTimestamp } from '../domain/timeutil';
import { isValidTimezone } from '../domain/timezones';
import { FieldError, forbidden, invalid, malformed, notFound, ProblemError } from './errors';
import { newId } from './ids';
import { isGlobalAddress, isIpLiteral } from './netaddr';
import {
  type Body,
  type Clock,
  type Context,
  type HostResolver,
  type Notifier,
  NullNotifier,
  type PasswordHasher,
  type ProblemRenderer,
  type Reply,
  type SecretBox,
  type Signer,
  type TokenIssuer,
} from './ports';
import { loadSeed, membershipKey, type Store } from './store';
import * as views from './views';

type Data = Record<string, any>;

const DAY = 86_400_000;
const REFRESH_TTL = 14 * DAY;
const NO_STORE = { 'Cache-Control': 'no-store' };
const IDEMPOTENCY_TTL = 24 * 3_600_000;
const INVITATION_TTL = 7 * DAY;
export const API = '/api/v1';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOOKING_STATUSES = ['confirmed', 'waitlisted', 'cancelled', 'checked_in'];
const EVENT_STATUSES = ['draft', 'published', 'cancelled', 'finished'];
const INVITATION_STATUSES = ['pending', 'accepted', 'revoked', 'expired'];
const AUDIT_TYPES = [
  'organization',
  'membership',
  'invitation',
  'venue',
  'event',
  'booking',
  'webhook',
  'calendar_token',
];
const STAFF = ['staff', 'owner'];
const OWNER = ['owner'];
const MAX_ETAG_HEADER = 128;

/** Oracle `service._resolve_host`: the default resolver (system DNS). */
export const resolveHost: HostResolver = async (host) =>
  (await lookup(host, { all: true })).map((info) => info.address);

const reply = (status: number, body?: unknown, headers: Record<string, string> = {}): Reply => ({
  status,
  body: body ?? null,
  headers,
});

const pick = (data: Data, key: string, fallback: unknown): any => (key in data ? data[key] : fallback);

/** `json.dumps` of a string with `ensure_ascii` (Python default). */
const pyString = (value: string): string =>
  JSON.stringify(value).replace(/[\u0080-￿]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

/** Canonical JSON (sorted keys, compact) used to compare idempotent request bodies. */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(obj[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

const hashRefresh = (token: string): string => createHash('sha256').update(token, 'utf8').digest('hex');
const encodeRefresh = (raw: Buffer): string => raw.toString('base64url');
const byCreated = <T extends { created_at: Date; seq: number }>(a: T, b: T): number =>
  a.created_at.getTime() - b.created_at.getTime() || a.seq - b.seq;
const byStart = (a: Event, b: Event): number => a.start.getTime() - b.start.getTime() || a.seq - b.seq;

export interface MetricSample {
  name: string;
  labels: Record<string, string>;
  value: number;
}

/** A few Prometheus counters (rendered by the HTTP adapter). */
export class Metrics {
  private readonly counters = new Map<string, MetricSample>();

  inc(name: string, labels: Record<string, string> = {}): void {
    const sorted = Object.entries(labels).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    const key = JSON.stringify([name, sorted]);
    const sample = this.counters.get(key);
    if (sample) sample.value += 1;
    else this.counters.set(key, { name, labels: Object.fromEntries(sorted), value: 1 });
  }

  snapshot(): MetricSample[] {
    return [...this.counters.values()].map((s) => ({ ...s, labels: { ...s.labels } }));
  }
}

export interface OracleDeps {
  clock: Clock;
  issuer: TokenIssuer;
  hasher: PasswordHasher;
  signer: Signer;
  box: SecretBox;
  seed: Record<string, unknown>;
  seedPasswordHash: string;
  renderProblem: ProblemRenderer;
  testMode: boolean;
  problemLanguage?: (ctx: Context) => string;
  notifier?: Notifier;
  resolveHost?: HostResolver;
}

/** Oracle `service.Oracle`: the whole application, state plus one method per operation. */
export class Oracle {
  /** Mutable clock (the tests move `clock.instant`). */
  clock: Clock & { instant: Date };
  issuer: TokenIssuer;
  hasher: PasswordHasher;
  signer: Signer;
  box: SecretBox;
  seedData: Record<string, unknown>;
  seedPasswordHash: string;
  renderProblem: ProblemRenderer;
  problemLanguage: (ctx: Context) => string;
  store: Store;
  /** Test mode switches off the SSRF guard (RN-12 / spec 3.6). Mutable for tests. */
  testMode: boolean;
  notifier: Notifier;
  /** Resolver used by the SSRF guard. Mutable for tests. */
  resolveHost: HostResolver;
  readonly metrics = new Metrics();
  /** Real elapsed seconds used for outbox due times (create_app injects the dispatcher's). Mutable for tests. */
  monotonic: () => number = () => performance.now() / 1000;

  constructor(deps: OracleDeps) {
    this.clock = deps.clock as Clock & { instant: Date };
    this.issuer = deps.issuer;
    this.hasher = deps.hasher;
    this.signer = deps.signer;
    this.box = deps.box;
    this.seedData = deps.seed;
    this.seedPasswordHash = deps.seedPasswordHash;
    this.renderProblem = deps.renderProblem;
    this.problemLanguage = deps.problemLanguage ?? (() => 'en');
    this.testMode = deps.testMode;
    this.notifier = deps.notifier ?? new NullNotifier();
    this.resolveHost = deps.resolveHost ?? resolveHost;
    this.store = this.freshStore();
  }

  // ------------------------------------------------------------------ infrastructure
  private freshStore(): Store {
    return loadSeed(this.seedData, this.seedPasswordHash, (s) => this.box.seal(s));
  }

  /** Oracle `Oracle.now`: the business clock. */
  now(): Date {
    return this.clock.now();
  }

  /** Spec 3.1 step 1: a valid ES256 bearer token of an existing user, else 401. */
  authenticate(authorization: string | null): User {
    if (!authorization || !authorization.startsWith('Bearer ')) throw new ProblemError('unauthorized');
    const token = authorization.slice('Bearer '.length).trim();
    const userId = this.issuer.verify(token, this.now());
    const user = userId ? this.store.users.get(userId) : undefined;
    if (!user) throw new ProblemError('unauthorized');
    return user;
  }

  private member(ctx: Context, orgId: string): [Organization, Membership] {
    const org = this.store.orgs.get(orgId);
    const membership = this.store.memberships.get(membershipKey(orgId, ctx.userId ?? ''));
    if (!org || !membership) throw notFound();
    return [org, membership];
  }

  private require(membership: Membership, roles: readonly string[]): void {
    if (!roles.includes(membership.role)) throw forbidden();
  }

  private visibleEvent(membership: Membership, eventId: string): Event {
    const event = this.store.events.get(eventId);
    if (!event || event.org_id !== membership.org_id) throw notFound();
    if (event.status === 'draft' && membership.role === 'member') throw notFound();
    return event;
  }

  private visibleBooking(ctx: Context, membership: Membership, bookingId: string): Booking {
    const booking = this.store.bookings.get(bookingId);
    if (!booking || booking.org_id !== membership.org_id) throw notFound();
    if (membership.role === 'member' && booking.user_id !== ctx.userId) throw notFound();
    return booking;
  }

  /** Spec 3.4 / RN-09: missing `If-Match` is 428, stale is 412. */
  private ifMatch(ctx: Context, current: string): void {
    const header = ctx.header('if-match');
    if (header !== null && (header.length < 1 || header.length > MAX_ETAG_HEADER))
      throw malformed('If-Match', 'length');
    if (header === null || !header.trim()) throw new ProblemError('precondition-required');
    const tags = header.split(',').map((t) => {
      const s = t.trim();
      return s.startsWith('W/') ? s.slice(2) : s;
    });
    if (!tags.includes('*') && !tags.includes(current)) throw new ProblemError('precondition-failed');
  }

  private audit(
    ctx: Context,
    orgId: string,
    action: string,
    resourceType: string,
    resourceId: string,
    patch: unknown[],
    system = false,
  ): void {
    const entry: AuditEntry = {
      id: newId(),
      org_id: orgId,
      at: this.now(),
      actor_id: system ? null : ctx.userId,
      action,
      resource_type: resourceType,
      resource_id: resourceId,
      patch: patch as AuditEntry['patch'],
      trace_id: ctx.traceId,
      seq: this.store.nextSeq(),
    };
    this.store.audit.push(entry);
  }

  /** Transactional outbox (spec 3.6): deliveries are created with the change. */
  private emit(orgId: string, eventType: string, resourceId: string, data: Data): void {
    const subscriptions = [...this.store.webhooks.values()]
      .filter((w) => w.org_id === orgId && w.active && w.events.includes(eventType))
      .sort((a, b) => a.seq - b.seq);
    if (subscriptions.length === 0) return;
    const now = this.now();
    const payloadId = newId();
    const envelope = { id: payloadId, type: eventType, occurredAt: formatTimestamp(now), orgId, data };
    const body = new TextEncoder().encode(JSON.stringify(envelope));
    for (const subscription of subscriptions) {
      const delivery: Delivery = {
        id: newId(),
        webhook_id: subscription.id,
        org_id: orgId,
        event_type: eventType,
        payload_id: payloadId,
        resource_id: resourceId,
        body,
        status: 'pending',
        attempts: 0,
        response_status: null,
        last_attempt_at: null,
        next_attempt_at: now,
        created_at: now,
        seq: this.store.nextSeq(),
        due_monotonic: this.monotonic(),
        in_flight: false,
        redeliver_requested: false,
      };
      this.store.deliveries.set(delivery.id, delivery);
    }
    this.notifier.wake();
  }

  // ------------------------------------------------------------------ pagination
  private limit(ctx: Context): number {
    const raw = ctx.query.limit;
    if (raw === undefined) return 20;
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 100) throw malformed('limit', 'range');
    return Number(raw);
  }

  /** Offset pagination behind an HMAC-signed opaque cursor bound to the query. */
  private page<T>(ctx: Context, scope: string, items: T[], render: (chunk: T[]) => unknown[]): Data {
    const limit = this.limit(ctx);
    const filters = Object.entries(ctx.query)
      .filter(([k]) => k !== 'limit' && k !== 'cursor')
      .sort(([ak, av], [bk, bv]) => (ak < bk ? -1 : ak > bk ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
    const boundScope = `${scope}?[${filters.map(([k, v]) => `[${pyString(k)}, ${pyString(v)}]`).join(', ')}]`;
    let offset = 0;
    const raw = ctx.query.cursor;
    if (raw !== undefined) {
      const payload = this.signer.verify(raw);
      let decoded: any = null;
      if (payload) {
        try {
          decoded = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload));
        } catch {
          decoded = null;
        }
      }
      if (
        decoded === null ||
        typeof decoded !== 'object' ||
        Array.isArray(decoded) ||
        decoded.s !== boundScope ||
        !Number.isInteger(decoded.o) ||
        decoded.o < 0
      ) {
        throw new ProblemError('invalid-cursor');
      }
      offset = decoded.o;
    }
    const chunk = items.slice(offset, offset + limit);
    let nextCursor: string | null = null;
    if (offset + limit < items.length) {
      const token = `{"s": ${pyString(boundScope)}, "o": ${offset + limit}}`;
      nextCursor = this.signer.sign(new TextEncoder().encode(token));
    }
    return { data: render(chunk), nextCursor };
  }

  private enumParam(ctx: Context, name: string, allowed: readonly string[]): string | null {
    const value = ctx.query[name];
    if (value !== undefined && !allowed.includes(value)) throw malformed(name, 'enum');
    return value ?? null;
  }

  private uuidParam(ctx: Context, name: string): string | null {
    const value = ctx.query[name];
    if (value !== undefined && !UUID.test(value)) throw malformed(name, 'format');
    return value === undefined ? null : value.toLowerCase();
  }

  private timeParam(ctx: Context, name: string): Date | null {
    const value = ctx.query[name];
    if (value === undefined) return null;
    try {
      return parseTimestamp(value);
    } catch {
      throw malformed(name, 'format');
    }
  }

  // ------------------------------------------------------------------ auth
  private tokenPair(user: User, familyId?: string): Data {
    const now = this.now();
    const token = encodeRefresh(randomBytes(32));
    this.store.refreshTokens.set(hashRefresh(token), {
      user_id: user.id,
      family_id: familyId || newId(),
      expires_at: new Date(now.getTime() + REFRESH_TTL),
      used: false,
    });
    return {
      accessToken: this.issuer.issue(user.id, now),
      refreshToken: token,
      tokenType: 'Bearer',
      expiresIn: 900,
      user: views.user(user),
    };
  }

  async register(_ctx: Context, body: Body): Promise<Reply> {
    const data = body.validated('RegisterRequest') as Data;
    const passwordHash = await this.hasher.hash(data.password as string);
    const email = data.email as string;
    if (this.store.usersByEmail.has(email.toLowerCase())) throw new ProblemError('email-taken');
    const user: User = {
      id: newId(),
      email,
      display_name: data.displayName as string,
      locale: (data.locale as string | undefined) ?? 'en',
      password_hash: passwordHash,
      seq: this.store.nextSeq(),
    };
    this.store.addUser(user);
    return reply(201, this.tokenPair(user), { ...NO_STORE });
  }

  async login(_ctx: Context, body: Body): Promise<Reply> {
    const data = body.validated('LoginRequest') as Data;
    const userId = this.store.usersByEmail.get((data.email as string).toLowerCase());
    const user = userId ? this.store.users.get(userId) : undefined;
    const stored = user ? user.password_hash : this.seedPasswordHash;
    const ok = await this.hasher.verify(stored, data.password as string);
    if (!user || !ok) throw new ProblemError('invalid-credentials');
    if (!this.store.users.has(user.id)) throw new ProblemError('invalid-credentials');
    return reply(200, this.tokenPair(user), { ...NO_STORE });
  }

  refresh(_ctx: Context, body: Body): Reply {
    const data = body.validated('RefreshRequest') as Data;
    const record = this.store.refreshTokens.get(hashRefresh(data.refreshToken as string));
    if (
      !record ||
      this.store.revokedFamilies.has(record.family_id) ||
      record.expires_at.getTime() <= this.now().getTime() ||
      !this.store.users.has(record.user_id)
    ) {
      throw new ProblemError('unauthorized');
    }
    if (record.used) {
      this.store.revokedFamilies.add(record.family_id);
      throw new ProblemError('refresh-reused');
    }
    record.used = true;
    const pair = this.tokenPair(this.store.users.get(record.user_id) as User, record.family_id);
    return reply(200, pair, { ...NO_STORE });
  }

  logout(ctx: Context, body: Body): Reply {
    const data = body.validated('RefreshRequest') as Data;
    const record = this.store.refreshTokens.get(hashRefresh(data.refreshToken as string));
    if (record && record.user_id === ctx.userId) this.store.revokedFamilies.add(record.family_id);
    return reply(204);
  }

  /** Oracle `Oracle.get_me`. */
  getMe(ctx: Context): Reply {
    const user = this.store.users.get(ctx.userId ?? '') as User;
    const memberships = [...this.store.memberships.values()]
      .filter((m) => m.user_id === user.id)
      .sort((a, b) => (this.store.orgs.get(a.org_id)?.seq ?? 0) - (this.store.orgs.get(b.org_id)?.seq ?? 0));
    return reply(200, {
      ...views.user(user),
      memberships: memberships.map((m) => ({ orgId: m.org_id, role: m.role })),
    });
  }

  // ------------------------------------------------------------------ organizations
  listOrgs(ctx: Context): Reply {
    const orgs = [...this.store.orgs.values()]
      .filter((o) => this.store.memberships.has(membershipKey(o.id, ctx.userId ?? '')))
      .sort(byCreated);
    return reply(
      200,
      this.page(ctx, 'orgs', orgs, (xs) => xs.map((o) => views.organization(o))),
    );
  }

  createOrg(ctx: Context, body: Body): Reply {
    const data = body.validated('OrganizationCreate') as Data;
    if ([...this.store.orgs.values()].some((o) => o.slug === data.slug)) throw new ProblemError('slug-taken');
    const now = this.now();
    const org: Organization = {
      id: newId(),
      name: data.name as string,
      slug: data.slug as string,
      locale: (data.locale as string | undefined) ?? 'en',
      created_at: now,
      seq: this.store.nextSeq(),
    };
    this.store.orgs.set(org.id, org);
    const membership: Membership = {
      org_id: org.id,
      user_id: ctx.userId ?? '',
      role: 'owner',
      version: 1,
      created_at: now,
      seq: this.store.nextSeq(),
    };
    this.store.memberships.set(membershipKey(org.id, membership.user_id), membership);
    const wire = views.organization(org);
    this.audit(ctx, org.id, 'organization.create', 'organization', org.id, jsonpatch.creationPatch(wire));
    this.audit(
      ctx,
      org.id,
      'membership.create',
      'membership',
      membership.user_id,
      jsonpatch.creationPatch(views.membership(this.store, membership)),
    );
    return reply(201, wire, { Location: `${API}/orgs/${org.id}` });
  }

  getOrg(ctx: Context, orgId: string): Reply {
    const [org] = this.member(ctx, orgId);
    return reply(200, views.organization(org));
  }

  // ------------------------------------------------------------------ members
  private membershipReply(status: number, m: Membership, headers: Record<string, string> = {}): Reply {
    return reply(status, views.membership(this.store, m), {
      ETag: views.etag(membershipResourceId(m), m.version),
      ...headers,
    });
  }

  listMembers(ctx: Context, orgId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    this.require(me, STAFF);
    const members = [...this.store.memberships.values()].filter((m) => m.org_id === orgId).sort(byCreated);
    return reply(
      200,
      this.page(ctx, `members:${orgId}`, members, (xs) => xs.map((m) => views.membership(this.store, m))),
    );
  }

  /** Spec 2.0 (RN-15): a uniform invitation, `202` whatever the email. */
  addMember(ctx: Context, orgId: string, body: Body): Reply {
    const [, me] = this.member(ctx, orgId);
    this.require(me, OWNER);
    const data = body.validated('MembershipCreate') as Data;
    const email = (data.email as string).toLowerCase();
    const now = this.now();
    const currentId = this.store.invitationsByEmail.get(`${orgId}:${email}`);
    const current = currentId ? this.store.invitations.get(currentId) : undefined;
    if (current && invitationWireStatus(current, now) === 'pending') return this.invitationReply(current);
    const invitation: Invitation = {
      id: newId(),
      org_id: orgId,
      email,
      role: data.role as Role,
      status: 'pending',
      created_at: now,
      expires_at: new Date(now.getTime() + INVITATION_TTL),
      seq: this.store.nextSeq(),
    };
    this.store.invitations.set(invitation.id, invitation);
    this.store.invitationsByEmail.set(`${orgId}:${email}`, invitation.id);
    this.audit(
      ctx,
      orgId,
      'invitation.create',
      'invitation',
      invitation.id,
      jsonpatch.creationPatch(views.invitation(invitation, now)),
    );
    return this.invitationReply(invitation);
  }

  private invitationReply(invitation: Invitation): Reply {
    const location = `${API}/orgs/${invitation.org_id}/invitations/${invitation.id}`;
    return reply(202, views.invitation(invitation, this.now()), { Location: location });
  }

  listInvitations(ctx: Context, orgId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    this.require(me, OWNER);
    const status = this.enumParam(ctx, 'status', INVITATION_STATUSES);
    const now = this.now();
    const items = [...this.store.invitations.values()]
      .filter((i) => i.org_id === orgId && (status === null || status === invitationWireStatus(i, now)))
      .sort(byCreated)
      .reverse();
    return reply(
      200,
      this.page(ctx, `invitations:${orgId}`, items, (xs) => xs.map((i) => views.invitation(i, now))),
    );
  }

  revokeInvitation(ctx: Context, orgId: string, invitationId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const invitation = this.store.invitations.get(invitationId);
    if (!invitation || invitation.org_id !== orgId) throw notFound();
    this.require(me, OWNER);
    const wire = invitationWireStatus(invitation, this.now());
    if (wire === 'accepted') throw new ProblemError('invalid-transition');
    if (wire === 'pending') {
      invitation.status = 'revoked';
      this.audit(ctx, orgId, 'invitation.revoke', 'invitation', invitation.id, [
        { op: 'replace', path: '/status', value: 'revoked' },
      ]);
    }
    return reply(204); // revoked or expired: idempotent, nothing to audit
  }

  private myPending(ctx: Context): Invitation[] {
    const email = (this.store.users.get(ctx.userId ?? '') as User).email.toLowerCase();
    const now = this.now();
    return [...this.store.invitations.values()].filter(
      (i) => i.email === email && invitationWireStatus(i, now) === 'pending',
    );
  }

  listMyInvitations(ctx: Context): Reply {
    const now = this.now();
    const items = this.myPending(ctx).sort(byCreated).reverse();
    return reply(
      200,
      this.page(ctx, `myinvitations:${ctx.userId}`, items, (xs) =>
        xs.map((i) => views.myInvitation(this.store, i, now)),
      ),
    );
  }

  /** RN-15: only a pending, unexpired invitation addressed to the caller; else `404`. */
  acceptInvitation(ctx: Context, invitationId: string): Reply {
    const invitation = this.myPending(ctx).find((i) => i.id === invitationId);
    if (!invitation) throw notFound();
    const userId = ctx.userId ?? '';
    const orgId = invitation.org_id;
    if (this.store.memberships.has(membershipKey(orgId, userId))) throw new ProblemError('member-exists');
    invitation.status = 'accepted';
    const membership: Membership = {
      org_id: orgId,
      user_id: userId,
      role: invitation.role,
      version: 1,
      created_at: this.now(),
      seq: this.store.nextSeq(),
    };
    this.store.memberships.set(membershipKey(orgId, userId), membership);
    this.audit(ctx, orgId, 'invitation.accept', 'invitation', invitation.id, [
      { op: 'replace', path: '/status', value: 'accepted' },
    ]);
    this.audit(
      ctx,
      orgId,
      'membership.create',
      'membership',
      userId,
      jsonpatch.creationPatch(views.membership(this.store, membership)),
    );
    return this.membershipReply(201, membership, { Location: `${API}/orgs/${orgId}/members/${userId}` });
  }

  private targetMember(orgId: string, userId: string): Membership {
    const target = this.store.memberships.get(membershipKey(orgId, userId));
    if (!target) throw notFound();
    return target;
  }

  getMember(ctx: Context, orgId: string, userId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const target = this.targetMember(orgId, userId);
    if (me.role === 'member' && target.user_id !== me.user_id) throw forbidden();
    return this.membershipReply(200, target);
  }

  private owners(orgId: string): number {
    return [...this.store.memberships.values()].filter((m) => m.org_id === orgId && m.role === 'owner')
      .length;
  }

  updateMember(ctx: Context, orgId: string, userId: string, body: Body): Reply {
    const [, me] = this.member(ctx, orgId);
    const target = this.targetMember(orgId, userId);
    this.require(me, OWNER);
    body.json();
    const data = body.validated('MembershipUpdate') as Data;
    this.ifMatch(ctx, views.etag(membershipResourceId(target), target.version)); // spec 3.1: after 422
    const role = data.role as Role;
    if (target.role === 'owner' && role !== 'owner' && this.owners(orgId) <= 1)
      throw new ProblemError('last-owner');
    const before = views.membership(this.store, target);
    if (role === target.role) return this.membershipReply(200, target); // spec 1.1 (#7): no-op PATCH
    target.role = role;
    target.version += 1;
    const after = views.membership(this.store, target);
    this.audit(ctx, orgId, 'membership.update', 'membership', userId, jsonpatch.diff(before, after));
    return this.membershipReply(200, target);
  }

  removeMember(ctx: Context, orgId: string, userId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const target = this.targetMember(orgId, userId);
    this.require(me, OWNER);
    this.ifMatch(ctx, views.etag(membershipResourceId(target), target.version));
    if (target.role === 'owner' && this.owners(orgId) <= 1) throw new ProblemError('last-owner');
    this.store.memberships.delete(membershipKey(orgId, userId));
    this.audit(ctx, orgId, 'membership.delete', 'membership', userId, jsonpatch.removalPatch());
    return reply(204);
  }

  // ------------------------------------------------------------------ venues
  private venueReply(status: number, v: Venue, headers: Record<string, string> = {}): Reply {
    return reply(status, views.venue(v), { ETag: views.etag(v.id, v.version), ...headers });
  }

  private venueOf(orgId: string, venueId: string): Venue {
    const venue = this.store.venues.get(venueId);
    if (!venue || venue.org_id !== orgId) throw notFound();
    return venue;
  }

  listVenues(ctx: Context, orgId: string): Reply {
    this.member(ctx, orgId);
    const venues = [...this.store.venues.values()].filter((v) => v.org_id === orgId).sort(byCreated);
    return reply(
      200,
      this.page(ctx, `venues:${orgId}`, venues, (xs) => xs.map((v) => views.venue(v))),
    );
  }

  createVenue(ctx: Context, orgId: string, body: Body): Reply {
    const [, me] = this.member(ctx, orgId);
    this.require(me, OWNER);
    const data = body.validated('VenueCreate') as Data;
    if (!isValidTimezone(data.timezone as string)) throw invalid('/timezone', 'timezone');
    const now = this.now();
    const venue: Venue = {
      id: newId(),
      org_id: orgId,
      name: data.name as string,
      address: (data.address as string | null | undefined) ?? null,
      timezone: data.timezone as string,
      version: 1,
      created_at: now,
      updated_at: now,
      seq: this.store.nextSeq(),
    };
    this.store.venues.set(venue.id, venue);
    this.audit(ctx, orgId, 'venue.create', 'venue', venue.id, jsonpatch.creationPatch(views.venue(venue)));
    return this.venueReply(201, venue, { Location: `${API}/orgs/${orgId}/venues/${venue.id}` });
  }

  getVenue(ctx: Context, orgId: string, venueId: string): Reply {
    this.member(ctx, orgId);
    return this.venueReply(200, this.venueOf(orgId, venueId));
  }

  updateVenue(ctx: Context, orgId: string, venueId: string, body: Body): Reply {
    const [, me] = this.member(ctx, orgId);
    const venue = this.venueOf(orgId, venueId);
    this.require(me, OWNER);
    body.json();
    const data = body.validated('VenueUpdate') as Data;
    if ('timezone' in data && !isValidTimezone(data.timezone)) throw invalid('/timezone', 'timezone');
    this.ifMatch(ctx, views.etag(venue.id, venue.version)); // spec 3.1: after 422
    const before = views.venue(venue);
    venue.name = pick(data, 'name', venue.name);
    venue.address = pick(data, 'address', venue.address);
    venue.timezone = pick(data, 'timezone', venue.timezone);
    if (jsonpatch.diff(before, views.venue(venue)).length === 0) return this.venueReply(200, venue); // no-op PATCH
    venue.version += 1;
    venue.updated_at = this.now();
    this.audit(ctx, orgId, 'venue.update', 'venue', venue.id, jsonpatch.diff(before, views.venue(venue)));
    return this.venueReply(200, venue);
  }

  // ------------------------------------------------------------------ events
  private eventWire(e: Event): Data {
    return views.event(this.store, e, this.now());
  }

  private eventReply(status: number, e: Event, headers: Record<string, string> = {}): Reply {
    return reply(status, this.eventWire(e), { ETag: views.etag(e.id, e.version), ...headers });
  }

  listEvents(ctx: Context, orgId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const startFrom = this.timeParam(ctx, 'from');
    const startTo = this.timeParam(ctx, 'to');
    const venueId = this.uuidParam(ctx, 'venueId');
    const text = ctx.query.q;
    if (text !== undefined && (text.length < 1 || [...text].length > 100)) throw malformed('q', 'length');
    const status = this.enumParam(ctx, 'status', EVENT_STATUSES);
    const now = this.now();
    const needle = text?.toLowerCase();
    const selected: Event[] = [];
    for (const e of this.store.events.values()) {
      if (e.org_id !== orgId || (e.status === 'draft' && me.role === 'member')) continue;
      if (startFrom && e.start.getTime() < startFrom.getTime()) continue;
      if (startTo && e.start.getTime() >= startTo.getTime()) continue;
      if (venueId !== null && e.venue_id !== venueId) continue;
      if (needle !== undefined && !e.title.toLowerCase().includes(needle)) continue;
      if (status !== null && rules.wireEventStatus(e.status, e.end, now) !== status) continue;
      selected.push(e);
    }
    selected.sort(byStart);
    const isMember = me.role === 'member' ? 'True' : 'False';
    return reply(
      200,
      this.page(ctx, `events:${orgId}:${isMember}`, selected, (xs) => xs.map((e) => this.eventWire(e))),
    );
  }

  createEvent(ctx: Context, orgId: string, body: Body): Reply {
    const [, me] = this.member(ctx, orgId);
    this.require(me, OWNER);
    const data = body.validated('EventCreate') as Data;
    const venue = this.store.venues.get((data.venueId as string).toLowerCase());
    if (!venue || venue.org_id !== orgId) throw invalid('/venueId', 'venue_unknown');
    const start = parseTimestamp(data.start);
    const end = parseTimestamp(data.end);
    const now = this.now();
    const errors: FieldError[] = [];
    if (start.getTime() <= now.getTime()) errors.push({ field: '/start', key: 'start_future' });
    if (start.getTime() >= end.getTime()) errors.push({ field: '/end', key: 'start_before_end' });
    if (errors.length > 0) throw new ProblemError('validation-failed', null, errors);
    const event: Event = {
      id: newId(),
      org_id: orgId,
      venue_id: venue.id,
      title: data.title,
      description: data.description ?? null,
      start,
      end,
      capacity: Number(data.capacity),
      waitlist_enabled: Boolean(data.waitlistEnabled ?? false),
      cancellation_window_minutes: Number(data.cancellationWindowMinutes ?? 120),
      status: 'draft',
      version: 1,
      created_at: now,
      updated_at: now,
      seq: this.store.nextSeq(),
    };
    this.store.events.set(event.id, event);
    this.audit(ctx, orgId, 'event.create', 'event', event.id, jsonpatch.creationPatch(this.eventWire(event)));
    return this.eventReply(201, event, { Location: `${API}/orgs/${orgId}/events/${event.id}` });
  }

  getEvent(ctx: Context, orgId: string, eventId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    return this.eventReply(200, this.visibleEvent(me, eventId));
  }

  private editable(event: Event): boolean {
    const status = rules.wireEventStatus(event.status, event.end, this.now());
    return status === 'draft' || status === 'published';
  }

  updateEvent(ctx: Context, orgId: string, eventId: string, body: Body): Reply {
    const [, me] = this.member(ctx, orgId);
    const event = this.visibleEvent(me, eventId);
    this.require(me, OWNER);
    body.json();
    const data = body.validated('EventUpdate') as Data;
    const start = 'start' in data ? parseTimestamp(data.start) : event.start;
    const end = 'end' in data ? parseTimestamp(data.end) : event.end;
    if (start.getTime() >= end.getTime())
      throw invalid('end' in data ? '/end' : '/start', 'start_before_end');
    this.ifMatch(ctx, views.etag(event.id, event.version)); // spec 3.1: after 422
    if (!this.editable(event)) throw new ProblemError('event-not-editable');
    const [seatsTaken] = views.eventCounters(this.store, event.id);
    const capacity = Number(pick(data, 'capacity', event.capacity));
    if (capacity < seatsTaken) throw new ProblemError('capacity-below-taken');
    const before = this.eventWire(event);
    event.title = pick(data, 'title', event.title);
    event.description = pick(data, 'description', event.description);
    event.start = start;
    event.end = end;
    event.capacity = capacity;
    event.waitlist_enabled = Boolean(pick(data, 'waitlistEnabled', event.waitlist_enabled));
    event.cancellation_window_minutes = Number(
      pick(data, 'cancellationWindowMinutes', event.cancellation_window_minutes),
    );
    if (jsonpatch.diff(before, this.eventWire(event)).length === 0) {
      // Spec 1.1 (#7): a PATCH that changes nothing keeps version and ETag, and is neither audited nor emitted.
      return this.eventReply(200, event);
    }
    event.version += 1;
    event.updated_at = this.now();
    const after = this.eventWire(event);
    this.audit(ctx, orgId, 'event.update', 'event', event.id, jsonpatch.diff(before, after));
    this.emit(orgId, 'event.updated', event.id, { event: after });
    this.promote(ctx, event);
    return this.eventReply(200, event);
  }

  publishEvent(ctx: Context, orgId: string, eventId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const event = this.visibleEvent(me, eventId);
    this.require(me, OWNER);
    if (event.status !== 'draft' || event.start.getTime() <= this.now().getTime()) {
      throw new ProblemError('invalid-transition');
    }
    const before = this.eventWire(event);
    event.status = 'published';
    event.version += 1;
    event.updated_at = this.now();
    const after = this.eventWire(event);
    this.audit(ctx, orgId, 'event.publish', 'event', event.id, jsonpatch.diff(before, after));
    this.emit(orgId, 'event.updated', event.id, { event: after });
    return this.eventReply(200, event);
  }

  /** RN-10: cancel the event and all its active bookings in one transaction. */
  cancelEvent(ctx: Context, orgId: string, eventId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const event = this.visibleEvent(me, eventId);
    this.require(me, OWNER);
    if (!this.editable(event)) throw new ProblemError('invalid-transition');
    const now = this.now();
    const before = this.eventWire(event);
    for (const booking of [...this.store.eventBookings(event.id)].sort((a, b) => a.seq - b.seq)) {
      if (rules.CANCELLED_WITH_EVENT.has(booking.status)) this.cancelOne(ctx, booking, now);
    }
    event.status = 'cancelled';
    event.version += 1;
    event.updated_at = now;
    const after = this.eventWire(event);
    this.audit(ctx, orgId, 'event.cancel', 'event', event.id, jsonpatch.diff(before, after));
    this.emit(orgId, 'event.cancelled', event.id, { event: after });
    return this.eventReply(200, event);
  }

  getAvailability(ctx: Context, orgId: string, eventId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const event = this.visibleEvent(me, eventId);
    const data = views.availability(this.store, event, this.now());
    const tag = views.availabilityEtag(data);
    const headers = { ETag: tag, 'Cache-Control': 'no-cache' };
    const presented = ctx.header('if-none-match');
    if (presented !== null && (presented.length < 1 || presented.length > MAX_ETAG_HEADER)) {
      throw malformed('If-None-Match', 'length');
    }
    if (presented !== null) {
      const tags = presented.split(',').map((t) => {
        const s = t.trim();
        return s.startsWith('W/') ? s.slice(2) : s;
      });
      if (tags.includes(tag) || tags.includes('*')) return reply(304, null, headers);
    }
    return reply(200, data, headers);
  }

  // ------------------------------------------------------------------ bookings
  private bookingWire(b: Booking): Data {
    return views.booking(this.store, b);
  }

  listEventBookings(ctx: Context, orgId: string, eventId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const event = this.visibleEvent(me, eventId);
    this.require(me, STAFF);
    const status = this.enumParam(ctx, 'status', BOOKING_STATUSES);
    const items = this.store
      .eventBookings(event.id)
      .filter((b) => status === null || status === b.status)
      .sort(byCreated);
    return reply(
      200,
      this.page(ctx, `bookings:${event.id}`, items, (xs) => views.bookings(this.store, xs)),
    );
  }

  /** Oracle `Oracle.create_booking` (RN-01..RN-06, RN-13). */
  createBooking(ctx: Context, orgId: string, eventId: string, body: Body): Reply {
    const [, me] = this.member(ctx, orgId);
    const event = this.visibleEvent(me, eventId);
    // Spec 3.3: `Idempotency-Key` is checked before the body.
    const key = ctx.header('idempotency-key');
    if (key === null || !UUID.test(key.trim())) throw new ProblemError('idempotency-key-required');
    body.json();
    const data = body.validated('BookingCreate') as Data;
    const canonical = canonicalJson(data);
    const recordKey = `${me.user_id}:${key.trim().toLowerCase()}`;
    const now = this.now();
    let record = this.store.idempotency.get(recordKey);
    if (record && record.expires_at !== null && record.expires_at.getTime() <= now.getTime()) {
      this.store.idempotency.delete(recordKey);
      record = undefined;
    }
    if (record) {
      if (record.body_hash !== canonical) throw new ProblemError('idempotency-mismatch');
      const headers = { ...record.headers, 'Idempotency-Replayed': 'true' };
      const mediaType = record.status >= 400 ? 'application/problem+json' : 'application/json';
      return { status: record.status, body: record.body, headers, mediaType };
    }
    let result: Reply;
    try {
      result = this.book(ctx, event, me.user_id, Number(data.seats));
    } catch (error) {
      if (
        !(error instanceof ProblemError) ||
        !['event-not-bookable', 'booking-exists', 'event-full'].includes(error.code)
      ) {
        throw error;
      }
      // Recorded for idempotent replays, so the language header travels with the body.
      result = {
        status: 409,
        body: this.renderProblem(error, ctx),
        headers: { 'Content-Language': this.problemLanguage(ctx) },
        mediaType: 'application/problem+json',
      };
    }
    this.store.idempotency.set(recordKey, {
      body_hash: canonical,
      status: result.status,
      body: result.body,
      headers: { ...result.headers },
      expires_at: new Date(now.getTime() + IDEMPOTENCY_TTL),
    });
    return result;
  }

  private book(ctx: Context, event: Event, userId: string, seats: number): Reply {
    const now = this.now();
    if (!rules.isBookable(event.status, event.start, now)) throw new ProblemError('event-not-bookable');
    const existing = this.store.eventBookings(event.id);
    if (existing.some((b) => b.user_id === userId && rules.ACTIVE_FOR_UNIQUENESS.has(b.status))) {
      throw new ProblemError('booking-exists');
    }
    const [seatsTaken, waitlistTaken] = views.eventCounters(this.store, event.id);
    const decision = rules.decideBooking({
      capacity: event.capacity,
      waitlistEnabled: event.waitlist_enabled,
      seatsTaken,
      waitlistTaken,
      seats,
    });
    if (decision === null) {
      this.metrics.inc('aforo_bookings_total', { outcome: 'full' });
      throw new ProblemError('event-full');
    }
    const booking: Booking = {
      id: newId(),
      org_id: event.org_id,
      event_id: event.id,
      user_id: userId,
      seats,
      status: decision,
      created_at: now,
      updated_at: now,
      cancelled_at: null,
      checked_in_at: null,
      seq: this.store.nextSeq(),
    };
    this.store.addBooking(booking);
    this.metrics.inc('aforo_bookings_total', { outcome: decision });
    const wire = this.bookingWire(booking);
    this.audit(ctx, event.org_id, 'booking.create', 'booking', booking.id, jsonpatch.creationPatch(wire));
    this.emit(event.org_id, `booking.${decision}`, booking.id, { booking: wire });
    return reply(201, wire, { Location: `${API}/orgs/${event.org_id}/bookings/${booking.id}` });
  }

  private cancelOne(ctx: Context, booking: Booking, now: Date): void {
    const before = this.bookingWire(booking);
    booking.status = 'cancelled';
    booking.cancelled_at = now;
    booking.updated_at = now;
    const after = this.bookingWire(booking);
    this.audit(ctx, booking.org_id, 'booking.cancel', 'booking', booking.id, jsonpatch.diff(before, after));
    this.emit(booking.org_id, 'booking.cancelled', booking.id, { booking: after });
  }

  /** RN-06: promote every waitlisted booking that fits, in FIFO order. */
  private promote(ctx: Context, event: Event): void {
    if (rules.wireEventStatus(event.status, event.end, this.now()) !== 'published') return;
    const [seatsTaken] = views.eventCounters(this.store, event.id);
    const waitlist = views.fifoWaitlist(this.store, event.id);
    const chosen = new Set(
      rules.selectPromotions(
        event.capacity - seatsTaken,
        waitlist.map((b) => [b.id, b.seats] as const),
      ),
    );
    const now = this.now();
    for (const booking of waitlist) {
      if (!chosen.has(booking.id)) continue;
      const before = this.bookingWire(booking);
      booking.status = 'confirmed';
      booking.updated_at = now;
      const after = this.bookingWire(booking);
      this.audit(
        ctx,
        event.org_id,
        'booking.promote',
        'booking',
        booking.id,
        jsonpatch.diff(before, after),
        true,
      );
      this.emit(event.org_id, 'booking.promoted', booking.id, { booking: after });
      this.metrics.inc('aforo_bookings_total', { outcome: 'promoted' });
    }
  }

  exportCsv(ctx: Context, orgId: string, eventId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const event = this.visibleEvent(me, eventId);
    this.require(me, STAFF);
    const rows: string[][] = [];
    for (const b of [...this.store.eventBookings(event.id)].sort(byCreated)) {
      if (!rules.SEATED.has(b.status)) continue;
      const user = this.store.users.get(b.user_id) as User;
      rows.push([
        b.id,
        user.display_name,
        user.email,
        String(b.seats),
        b.status,
        formatTimestamp(b.created_at),
        b.checked_in_at ? formatTimestamp(b.checked_in_at) : '',
      ]);
    }
    const text = csvexport.renderCsv(rows);
    return {
      status: 200,
      body: null,
      headers: { 'Content-Disposition': `attachment; filename="attendees-${event.id}.csv"` },
      raw: new TextEncoder().encode(text),
      mediaType: 'text/csv; charset=utf-8',
    };
  }

  getBooking(ctx: Context, orgId: string, bookingId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    return reply(200, this.bookingWire(this.visibleBooking(ctx, me, bookingId)));
  }

  /** Oracle `Oracle.cancel_booking` (RN-06, RN-07). */
  cancelBooking(ctx: Context, orgId: string, bookingId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const booking = this.visibleBooking(ctx, me, bookingId);
    const event = this.store.events.get(booking.event_id) as Event;
    if (booking.status === 'cancelled' || booking.status === 'checked_in')
      throw new ProblemError('invalid-transition');
    const now = this.now();
    if (
      me.role === 'member' &&
      !rules.memberCancellationOpen(now, event.start, event.cancellation_window_minutes)
    ) {
      throw new ProblemError('cancellation-window-closed');
    }
    const freedSeats = booking.status === 'confirmed';
    this.cancelOne(ctx, booking, now);
    if (freedSeats) this.promote(ctx, event);
    return reply(200, this.bookingWire(booking));
  }

  checkIn(ctx: Context, orgId: string, bookingId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const booking = this.visibleBooking(ctx, me, bookingId);
    this.require(me, STAFF);
    const event = this.store.events.get(booking.event_id) as Event;
    if (booking.status !== 'confirmed') throw new ProblemError('invalid-transition');
    const now = this.now();
    if (!rules.checkInOpen(now, event.start, event.end)) throw new ProblemError('check-in-window-closed');
    const before = this.bookingWire(booking);
    booking.status = 'checked_in';
    booking.checked_in_at = now;
    booking.updated_at = now;
    const after = this.bookingWire(booking);
    this.audit(ctx, orgId, 'booking.check_in', 'booking', booking.id, jsonpatch.diff(before, after));
    this.emit(orgId, 'booking.checked_in', booking.id, { booking: after });
    return reply(200, after);
  }

  listMyBookings(ctx: Context, orgId: string): Reply {
    this.member(ctx, orgId);
    const status = this.enumParam(ctx, 'status', BOOKING_STATUSES);
    const items = [...this.store.bookings.values()]
      .filter(
        (b) => b.org_id === orgId && b.user_id === ctx.userId && (status === null || status === b.status),
      )
      .sort(byCreated)
      .reverse();
    return reply(
      200,
      this.page(ctx, `mybookings:${orgId}:${ctx.userId}`, items, (xs) => views.bookings(this.store, xs)),
    );
  }

  // ------------------------------------------------------------------ calendar
  createCalendarToken(ctx: Context, orgId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    this.require(me, OWNER);
    const tokenId = newId();
    const now = this.now();
    this.store.calendarTokens.set(tokenId, { id: tokenId, org_id: orgId, created_at: now, revoked: false });
    const token = this.signer.sign(
      new TextEncoder().encode(`{"o": ${pyString(orgId)}, "t": ${pyString(tokenId)}}`),
    );
    const representation = { id: tokenId, orgId, createdAt: formatTimestamp(now) };
    this.audit(
      ctx,
      orgId,
      'calendar_token.create',
      'calendar_token',
      tokenId,
      jsonpatch.creationPatch(representation),
    );
    return reply(201, {
      id: tokenId,
      token,
      url: `${API}/orgs/${orgId}/calendar.ics?token=${token}`,
      createdAt: formatTimestamp(now),
    });
  }

  revokeCalendarToken(ctx: Context, orgId: string, tokenId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const record = this.store.calendarTokens.get(tokenId);
    if (!record || record.org_id !== orgId) throw notFound();
    this.require(me, OWNER);
    if (!record.revoked) {
      record.revoked = true;
      this.audit(ctx, orgId, 'calendar_token.revoke', 'calendar_token', tokenId, [
        { op: 'add', path: '/revoked', value: true },
      ]);
    }
    return reply(204);
  }

  calendarFeed(ctx: Context, orgId: string): Reply {
    const org = this.store.orgs.get(orgId);
    const token = ctx.query.token;
    const payload = token ? this.signer.verify(token) : null;
    let claims: any = null;
    if (payload) {
      try {
        claims = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload));
      } catch {
        claims = null;
      }
    }
    if (
      !org ||
      claims === null ||
      typeof claims !== 'object' ||
      Array.isArray(claims) ||
      claims.o !== orgId
    ) {
      throw notFound();
    }
    const record = this.store.calendarTokens.get(String(claims.t));
    if (!record || record.revoked || record.org_id !== orgId) throw notFound();
    const events = [...this.store.events.values()]
      .filter((e) => e.org_id === orgId && e.status === 'published')
      .sort(byStart);
    const feed: ical.FeedEvent[] = events.map((e) => {
      const venue = this.store.venues.get(e.venue_id) as Venue;
      return {
        id: e.id,
        title: e.title,
        description: e.description,
        start: e.start,
        end: e.end,
        timezone: venue.timezone,
        venueName: venue.name,
        updatedAt: e.updated_at,
      };
    });
    const text = ical.renderCalendar(org.name, feed, this.now());
    return {
      status: 200,
      body: null,
      headers: {},
      raw: new TextEncoder().encode(text),
      mediaType: 'text/calendar; charset=utf-8',
    };
  }

  // ------------------------------------------------------------------ webhooks
  private webhookOf(orgId: string, webhookId: string): WebhookSubscription {
    const webhook = this.store.webhooks.get(webhookId);
    if (!webhook || webhook.org_id !== orgId) throw notFound();
    return webhook;
  }

  listWebhooks(ctx: Context, orgId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    this.require(me, OWNER);
    const items = [...this.store.webhooks.values()].filter((w) => w.org_id === orgId).sort(byCreated);
    return reply(
      200,
      this.page(ctx, `webhooks:${orgId}`, items, (xs) => xs.map((w) => views.webhook(w))),
    );
  }

  /**
   * Spec 3.6 SSRF guard, run at creation and before every attempt. Test mode allows loopback;
   * otherwise only `https` URLs whose every resolved address is globally routable.
   */
  async webhookUrlAllowed(url: string): Promise<boolean> {
    return this.testMode || (await this.urlIsPublic(url));
  }

  private async urlIsPublic(url: string): Promise<boolean> {
    let parts: URL;
    try {
      parts = new URL(url);
    } catch {
      return false;
    }
    if (parts.protocol !== 'https:') return false;
    const host = parts.hostname.replace(/^\[|\]$/g, '');
    let addresses: string[];
    try {
      addresses = isIpLiteral(host) ? [host] : await this.resolveHost(host);
    } catch {
      return false;
    }
    if (addresses.length === 0) return false;
    return addresses.every(isGlobalAddress);
  }

  async createWebhook(ctx: Context, orgId: string, body: Body): Promise<Reply> {
    const [, me] = this.member(ctx, orgId);
    this.require(me, OWNER);
    const data = body.validated('WebhookSubscriptionCreate') as Data;
    if (!(await this.webhookUrlAllowed(data.url as string))) throw invalid('/url', 'url_private');
    const secret = `whsec_${randomBytes(20).toString('hex')}`;
    const webhook: WebhookSubscription = {
      id: newId(),
      org_id: orgId,
      url: data.url as string,
      events: [...(data.events as string[])],
      sealed_secret: this.box.seal(secret),
      description: (data.description as string | null | undefined) ?? null,
      active: true,
      version: 1,
      created_at: this.now(),
      seq: this.store.nextSeq(),
    };
    this.store.webhooks.set(webhook.id, webhook);
    const wire = views.webhook(webhook);
    this.audit(ctx, orgId, 'webhook.create', 'webhook', webhook.id, jsonpatch.creationPatch(wire));
    return reply(
      201,
      { ...wire, secret },
      {
        ETag: views.etag(webhook.id, webhook.version),
        Location: `${API}/orgs/${orgId}/webhooks/${webhook.id}`,
      },
    );
  }

  getWebhook(ctx: Context, orgId: string, webhookId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const webhook = this.webhookOf(orgId, webhookId);
    this.require(me, OWNER);
    return reply(200, views.webhook(webhook), { ETag: views.etag(webhook.id, webhook.version) });
  }

  deleteWebhook(ctx: Context, orgId: string, webhookId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const webhook = this.webhookOf(orgId, webhookId);
    this.require(me, OWNER);
    this.ifMatch(ctx, views.etag(webhook.id, webhook.version));
    this.store.webhooks.delete(webhook.id);
    for (const d of [...this.store.deliveries.values()]) {
      if (d.webhook_id === webhook.id) this.store.deliveries.delete(d.id);
    }
    this.audit(ctx, orgId, 'webhook.delete', 'webhook', webhook.id, jsonpatch.removalPatch());
    return reply(204);
  }

  listDeliveries(ctx: Context, orgId: string, webhookId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const webhook = this.webhookOf(orgId, webhookId);
    this.require(me, OWNER);
    const items = [...this.store.deliveries.values()]
      .filter((d) => d.webhook_id === webhook.id)
      .sort((a, b) => b.seq - a.seq);
    return reply(
      200,
      this.page(ctx, `deliveries:${webhook.id}`, items, (xs) => xs.map((d) => views.delivery(d))),
    );
  }

  redeliver(ctx: Context, orgId: string, webhookId: string, deliveryId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    const webhook = this.webhookOf(orgId, webhookId);
    const original = this.store.deliveries.get(deliveryId);
    if (!original || original.webhook_id !== webhook.id) throw notFound();
    this.require(me, OWNER);
    // Spec 3.6: redelivery schedules one immediate attempt on the same delivery; it keeps its position
    // in the per-resource order, so it is never queued behind itself.
    if (original.in_flight) {
      // An attempt is running: the dispatcher schedules one more right after it.
      original.redeliver_requested = true;
    } else {
      original.status = 'pending';
      original.next_attempt_at = this.now();
      original.due_monotonic = this.monotonic();
    }
    this.notifier.wake();
    return reply(202, views.delivery(original));
  }

  // ------------------------------------------------------------------ audit
  listAudit(ctx: Context, orgId: string): Reply {
    const [, me] = this.member(ctx, orgId);
    this.require(me, OWNER);
    const resourceType = this.enumParam(ctx, 'resourceType', AUDIT_TYPES);
    const resourceId = this.uuidParam(ctx, 'resourceId');
    const items = [...this.store.audit]
      .reverse()
      .filter(
        (a) =>
          a.org_id === orgId &&
          (resourceType === null || a.resource_type === resourceType) &&
          (resourceId === null || a.resource_id === resourceId),
      );
    return reply(
      200,
      this.page(ctx, `audit:${orgId}`, items, (xs) => xs.map((a) => views.auditEntry(a))),
    );
  }

  // ------------------------------------------------------------------ test mode
  reset(): Reply {
    this.store = this.freshStore();
    return reply(204);
  }

  fingerprint(): Reply {
    const now = this.now();
    const store = this.store;
    let seats = 0;
    let waitlist = 0;
    const eventsByStatus: Record<string, number> = {};
    for (const e of store.events.values()) {
      const [taken, waiting] = views.eventCounters(store, e.id);
      seats += taken;
      waitlist += waiting;
      const status = rules.wireEventStatus(e.status, e.end, now);
      eventsByStatus[status] = (eventsByStatus[status] ?? 0) + 1;
    }
    const bookingsByStatus: Record<string, number> = {};
    for (const b of store.bookings.values())
      bookingsByStatus[b.status] = (bookingsByStatus[b.status] ?? 0) + 1;
    const sorted = (o: Record<string, number>): Record<string, number> =>
      Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
    return reply(200, {
      seedVersion: store.seedVersion,
      counts: {
        organizations: store.orgs.size,
        users: store.users.size,
        memberships: store.memberships.size,
        venues: store.venues.size,
        events: store.events.size,
        bookings: store.bookings.size,
        webhookSubscriptions: store.webhooks.size,
      },
      checksums: {
        seatsTaken: seats,
        waitlistTaken: waitlist,
        eventsByStatus: sorted(eventsByStatus),
        bookingsByStatus: sorted(bookingsByStatus),
      },
    });
  }

  /** `POST /__test__/users`: bulk members with the seed password; not audited. */
  createTestUsers(_ctx: Context, body: Body): Reply {
    const data = body.validated('TestUsersRequest') as Data;
    const orgId = (data.orgId as string).toLowerCase();
    if (!this.store.orgs.has(orgId)) throw notFound();
    const role = ((data.role as string | undefined) ?? 'member') as Role;
    const emails: string[] = [];
    for (let n = 1; n <= Number(data.count); n++) {
      emails.push(`${data.emailPrefix}-${String(n).padStart(3, '0')}@aforo.example`);
    }
    if (emails.some((email) => this.store.usersByEmail.has(email))) throw new ProblemError('email-taken');
    const now = this.now();
    const out: Data[] = [];
    for (const email of emails) {
      const user: User = {
        id: newId(),
        email,
        display_name: email.split('@')[0] as string,
        locale: 'en',
        password_hash: this.seedPasswordHash,
        seq: this.store.nextSeq(),
      };
      this.store.addUser(user);
      this.store.memberships.set(membershipKey(orgId, user.id), {
        org_id: orgId,
        user_id: user.id,
        role,
        version: 1,
        created_at: now,
        seq: this.store.nextSeq(),
      });
      out.push({ id: user.id, email, accessToken: this.issuer.issue(user.id, now) });
    }
    return reply(201, { users: out });
  }
}
