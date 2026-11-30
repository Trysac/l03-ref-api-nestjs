import type {
  AuditEntry,
  Booking,
  BookingStatus,
  CalendarToken,
  Delivery,
  Event,
  EventStatus,
  IdempotencyRecord,
  Invitation,
  Membership,
  Organization,
  RefreshToken,
  Role,
  User,
  Venue,
  WebhookSubscription,
} from '../domain/model';
import { parseTimestamp } from '../domain/timeutil';

/** Oracle `store.Store`: in-memory state (ADR 0005). Keys of `memberships` are `${orgId}:${userId}`. */
export interface Store {
  orgs: Map<string, Organization>;
  users: Map<string, User>;
  usersByEmail: Map<string, string>;
  memberships: Map<string, Membership>;
  invitations: Map<string, Invitation>;
  /** Key `${orgId}:${normalizedEmail}` to the id of the latest invitation for that address (RN-15). */
  invitationsByEmail: Map<string, string>;
  venues: Map<string, Venue>;
  events: Map<string, Event>;
  bookings: Map<string, Booking>;
  webhooks: Map<string, WebhookSubscription>;
  deliveries: Map<string, Delivery>;
  audit: AuditEntry[];
  calendarTokens: Map<string, CalendarToken>;
  /** Key: sha256 hex of the refresh token. */
  refreshTokens: Map<string, RefreshToken>;
  revokedFamilies: Set<string>;
  /** Key `${userId}:${lowercasedKey}`. */
  idempotency: Map<string, IdempotencyRecord>;
  seedVersion: string;
  nextSeq(): number;
  addUser(user: User): void;
  addBooking(booking: Booking): void;
  /** Oracle `Store.event_bookings`: the bookings of an event in creation order. */
  eventBookings(eventId: string): Booking[];
}

export const membershipKey = (orgId: string, userId: string): string => `${orgId}:${userId}`;

/** An empty store. */
export function newStore(seedVersion = ''): Store {
  let seq = 0;
  const bookingsByEvent = new Map<string, Booking[]>();
  const store: Store = {
    orgs: new Map(),
    users: new Map(),
    usersByEmail: new Map(),
    memberships: new Map(),
    invitations: new Map(),
    invitationsByEmail: new Map(),
    venues: new Map(),
    events: new Map(),
    bookings: new Map(),
    webhooks: new Map(),
    deliveries: new Map(),
    audit: [],
    calendarTokens: new Map(),
    refreshTokens: new Map(),
    revokedFamilies: new Set(),
    idempotency: new Map(),
    seedVersion,
    nextSeq: () => ++seq,
    addUser(user) {
      store.users.set(user.id, user);
      store.usersByEmail.set(user.email.toLowerCase(), user.id);
    },
    addBooking(booking) {
      store.bookings.set(booking.id, booking);
      const list = bookingsByEvent.get(booking.event_id);
      if (list) list.push(booking);
      else bookingsByEvent.set(booking.event_id, [booking]);
    },
    eventBookings: (eventId) => bookingsByEvent.get(eventId) ?? [],
  };
  return store;
}

type Raw = Record<string, any>;

const maybeTs = (value: unknown): Date | null => (value ? parseTimestamp(String(value)) : null);

/** Oracle `store.load_seed`: builds a fresh store from the seed; every seed user shares the precomputed hash. */
export function loadSeed(
  seed: Record<string, unknown>,
  passwordHash: string,
  seal: (secret: string) => Uint8Array,
): Store {
  const store = newStore(String(seed.version));
  const list = (key: string): Raw[] => (seed[key] as Raw[]) ?? [];
  for (const raw of list('users')) {
    store.addUser({
      id: raw.id,
      email: raw.email,
      display_name: raw.displayName,
      locale: raw.locale,
      password_hash: passwordHash,
      seq: store.nextSeq(),
    });
  }
  for (const raw of list('organizations')) {
    store.orgs.set(raw.id, {
      id: raw.id,
      name: raw.name,
      slug: raw.slug,
      locale: raw.locale,
      created_at: parseTimestamp(raw.createdAt),
      seq: store.nextSeq(),
    });
  }
  for (const raw of list('memberships')) {
    store.memberships.set(membershipKey(raw.orgId, raw.userId), {
      org_id: raw.orgId,
      user_id: raw.userId,
      role: raw.role as Role,
      version: Number(raw.version ?? 1),
      created_at: parseTimestamp(raw.createdAt),
      seq: store.nextSeq(),
    });
  }
  for (const raw of list('venues')) {
    store.venues.set(raw.id, {
      id: raw.id,
      org_id: raw.orgId,
      name: raw.name,
      address: raw.address ?? null,
      timezone: raw.timezone,
      version: Number(raw.version ?? 1),
      created_at: parseTimestamp(raw.createdAt),
      updated_at: parseTimestamp(raw.updatedAt),
      seq: store.nextSeq(),
    });
  }
  for (const raw of list('events')) {
    store.events.set(raw.id, {
      id: raw.id,
      org_id: raw.orgId,
      venue_id: raw.venueId,
      title: raw.title,
      description: raw.description ?? null,
      start: parseTimestamp(raw.start),
      end: parseTimestamp(raw.end),
      capacity: Number(raw.capacity),
      waitlist_enabled: Boolean(raw.waitlistEnabled),
      cancellation_window_minutes: Number(raw.cancellationWindowMinutes ?? 120),
      status: raw.status as EventStatus,
      version: Number(raw.version ?? 1),
      created_at: parseTimestamp(raw.createdAt),
      updated_at: parseTimestamp(raw.updatedAt),
      seq: store.nextSeq(),
    });
  }
  // The seed lists records in creation order; `seq` keeps it for ties (spec 3.3).
  for (const raw of list('bookings')) {
    store.addBooking({
      id: raw.id,
      org_id: raw.orgId,
      event_id: raw.eventId,
      user_id: raw.userId,
      seats: Number(raw.seats),
      status: raw.status as BookingStatus,
      created_at: parseTimestamp(raw.createdAt),
      updated_at: parseTimestamp(raw.updatedAt),
      cancelled_at: maybeTs(raw.cancelledAt),
      checked_in_at: maybeTs(raw.checkedInAt),
      seq: store.nextSeq(),
    });
  }
  for (const raw of list('webhookSubscriptions')) {
    store.webhooks.set(raw.id, {
      id: raw.id,
      org_id: raw.orgId,
      url: raw.url,
      events: [...(raw.events as string[])],
      sealed_secret: seal(raw.secret),
      description: raw.description ?? null,
      active: raw.active === undefined ? true : Boolean(raw.active),
      version: Number(raw.version ?? 1),
      created_at: parseTimestamp(raw.createdAt),
      seq: store.nextSeq(),
    });
  }
  return store;
}
