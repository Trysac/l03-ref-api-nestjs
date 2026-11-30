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
import { notImplemented } from '../domain/stub';

/** Oracle `store.Store`: in-memory state (ADR 0005). Keys of `memberships` are `${orgId}:${userId}`. */
export interface Store {
  orgs: Map<string, Organization>;
  users: Map<string, User>;
  usersByEmail: Map<string, string>;
  memberships: Map<string, Membership>;
  invitations: Map<string, Invitation>;
  venues: Map<string, Venue>;
  events: Map<string, Event>;
  bookings: Map<string, Booking>;
  webhooks: Map<string, WebhookSubscription>;
  deliveries: Map<string, Delivery>;
  audit: AuditEntry[];
  seedVersion: string;
  /** Oracle `Store.event_bookings`: the bookings of an event in creation order. */
  eventBookings(eventId: string): Booking[];
}

/** Oracle `store.load_seed`: builds a fresh store from the seed; every seed user shares the precomputed hash. */
export function loadSeed(
  seed: Record<string, unknown>,
  passwordHash: string,
  seal: (secret: string) => Uint8Array,
): Store {
  return notImplemented(`loadSeed(${String(seed.version)}, ${passwordHash.length}, ${typeof seal})`);
}
