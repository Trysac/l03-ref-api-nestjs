/** Wire representations (OpenAPI component schemas) of the entities (oracle: `application.views`). */
import { createHash } from 'node:crypto';
import type {
  AuditEntry,
  Booking,
  Delivery,
  Event,
  Invitation,
  Membership,
  Organization,
  User,
  Venue,
  WebhookSubscription,
} from '../domain/model';
import { invitationWireStatus } from '../domain/model';
import { counters, waitlistCapacity, wireEventStatus } from '../domain/rules';
import { formatTimestamp } from '../domain/timeutil';
import type { Store } from './store';

export type Wire = Record<string, unknown>;

export const ts = (value: Date | null): string | null => (value === null ? null : formatTimestamp(value));

const sha16 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 16);

/** Strong ETag derived only from resource id and version (spec 3.4). */
export function etag(resourceId: string, version: number): string {
  return `"${sha16(`${resourceId}:${version}`)}"`;
}

export function user(u: User): Wire {
  return { id: u.id, email: u.email, displayName: u.display_name, locale: u.locale };
}

export function organization(o: Organization): Wire {
  return { id: o.id, name: o.name, slug: o.slug, locale: o.locale, createdAt: ts(o.created_at) };
}

export function membership(store: Store, m: Membership): Wire {
  const u = store.users.get(m.user_id) as User;
  return {
    orgId: m.org_id,
    userId: m.user_id,
    role: m.role,
    displayName: u.display_name,
    email: u.email,
    version: m.version,
    createdAt: ts(m.created_at),
  };
}

export function invitation(i: Invitation, now: Date): Wire {
  return {
    id: i.id,
    orgId: i.org_id,
    email: i.email,
    role: i.role,
    status: invitationWireStatus(i, now),
    createdAt: ts(i.created_at),
    expiresAt: ts(i.expires_at),
  };
}

export function myInvitation(store: Store, i: Invitation, now: Date): Wire {
  return { ...invitation(i, now), orgName: (store.orgs.get(i.org_id) as Organization).name };
}

export function venue(v: Venue): Wire {
  return {
    id: v.id,
    orgId: v.org_id,
    name: v.name,
    address: v.address,
    timezone: v.timezone,
    version: v.version,
    createdAt: ts(v.created_at),
    updatedAt: ts(v.updated_at),
  };
}

export function eventCounters(store: Store, eventId: string): [number, number] {
  return counters(store.eventBookings(eventId).map((b) => [b.status, b.seats] as const));
}

export function event(store: Store, e: Event, now: Date): Wire {
  const [seatsTaken, waitlistTaken] = eventCounters(store, e.id);
  return {
    id: e.id,
    orgId: e.org_id,
    venueId: e.venue_id,
    title: e.title,
    description: e.description,
    start: ts(e.start),
    end: ts(e.end),
    capacity: e.capacity,
    waitlistEnabled: e.waitlist_enabled,
    cancellationWindowMinutes: e.cancellation_window_minutes,
    status: wireEventStatus(e.status, e.end, now),
    seatsTaken,
    waitlistTaken,
    version: e.version,
    createdAt: ts(e.created_at),
    updatedAt: ts(e.updated_at),
  };
}

export function availability(store: Store, e: Event, now: Date): Wire {
  const [seatsTaken, waitlistTaken] = eventCounters(store, e.id);
  return {
    eventId: e.id,
    status: wireEventStatus(e.status, e.end, now),
    capacity: e.capacity,
    seatsTaken,
    seatsAvailable: Math.max(0, e.capacity - seatsTaken),
    waitlistEnabled: e.waitlist_enabled,
    waitlistCapacity: waitlistCapacity(e.capacity, e.waitlist_enabled),
    waitlistTaken,
    version: e.version,
  };
}

export function availabilityEtag(data: Wire): string {
  return `"${sha16(`${data.eventId}:${data.version}:${data.seatsTaken}:${data.waitlistTaken}:${data.status}`)}"`;
}

/** Order of creation: `createdAt`, then creation sequence. */
export const byCreation = (
  a: { created_at: Date; seq: number },
  b: { created_at: Date; seq: number },
): number => a.created_at.getTime() - b.created_at.getTime() || a.seq - b.seq;

/** Waitlisted bookings in FIFO order (createdAt, then creation sequence). */
export function fifoWaitlist(store: Store, eventId: string): Booking[] {
  return store
    .eventBookings(eventId)
    .filter((b) => b.status === 'waitlisted')
    .sort(byCreation);
}

export function waitlistPosition(store: Store, b: Booking): number | null {
  if (b.status !== 'waitlisted') return null;
  const index = fifoWaitlist(store, b.event_id).findIndex((o) => o.id === b.id);
  return index >= 0 ? index + 1 : null;
}

export function booking(store: Store, b: Booking, position?: number | null): Wire {
  const pos = position === undefined ? waitlistPosition(store, b) : position;
  return {
    id: b.id,
    orgId: b.org_id,
    eventId: b.event_id,
    userId: b.user_id,
    seats: b.seats,
    status: b.status,
    waitlistPosition: pos,
    createdAt: ts(b.created_at),
    updatedAt: ts(b.updated_at),
    cancelledAt: ts(b.cancelled_at),
    checkedInAt: ts(b.checked_in_at),
  };
}

/** Several bookings, computing each event's waitlist only once. */
export function bookings(store: Store, items: Booking[]): Wire[] {
  const positions = new Map<string, Map<string, number>>();
  return items.map((b) => {
    let table = positions.get(b.event_id);
    if (!table) {
      table = new Map(fifoWaitlist(store, b.event_id).map((w, i) => [w.id, i + 1] as const));
      positions.set(b.event_id, table);
    }
    return booking(store, b, table.get(b.id) ?? null);
  });
}

export function webhook(w: WebhookSubscription): Wire {
  return {
    id: w.id,
    orgId: w.org_id,
    url: w.url,
    events: [...w.events],
    description: w.description,
    active: w.active,
    version: w.version,
    createdAt: ts(w.created_at),
  };
}

export function delivery(d: Delivery): Wire {
  return {
    id: d.id,
    webhookId: d.webhook_id,
    eventType: d.event_type,
    payloadId: d.payload_id,
    status: d.status,
    attempts: d.attempts,
    responseStatus: d.response_status,
    lastAttemptAt: ts(d.last_attempt_at),
    nextAttemptAt: ts(d.next_attempt_at),
    createdAt: ts(d.created_at),
  };
}

export function auditEntry(a: AuditEntry): Wire {
  return {
    id: a.id,
    at: ts(a.at),
    actorId: a.actor_id,
    action: a.action,
    resourceType: a.resource_type,
    resourceId: a.resource_id,
    patch: a.patch,
    traceId: a.trace_id,
  };
}
