/** Entities of the Aforo domain (oracle: `aforo_oracle.domain.model`). Plain mutable records. */

export type Role = 'owner' | 'staff' | 'member';
export type EventStatus = 'draft' | 'published' | 'cancelled';
export type BookingStatus = 'confirmed' | 'waitlisted' | 'cancelled' | 'checked_in';
export type DeliveryStatus = 'pending' | 'succeeded' | 'failed';
export type InvitationStatus = 'pending' | 'accepted' | 'revoked';

/** Oracle `User`. */
export interface User {
  id: string;
  email: string;
  display_name: string;
  locale: string;
  password_hash: string;
  seq: number;
}

/** Oracle `Organization`. */
export interface Organization {
  id: string;
  name: string;
  slug: string;
  locale: string;
  created_at: Date;
  seq: number;
}

/** Oracle `Membership`. */
export interface Membership {
  org_id: string;
  user_id: string;
  role: Role;
  version: number;
  created_at: Date;
  seq: number;
}

/** Oracle `Invitation`. */
export interface Invitation {
  id: string;
  org_id: string;
  email: string;
  role: Role;
  status: InvitationStatus;
  created_at: Date;
  expires_at: Date;
  seq: number;
}

/** Oracle `Venue`. */
export interface Venue {
  id: string;
  org_id: string;
  name: string;
  address: string | null;
  timezone: string;
  version: number;
  created_at: Date;
  updated_at: Date;
  seq: number;
}

/** Oracle `Event`. */
export interface Event {
  id: string;
  org_id: string;
  venue_id: string;
  title: string;
  description: string | null;
  start: Date;
  end: Date;
  capacity: number;
  waitlist_enabled: boolean;
  cancellation_window_minutes: number;
  status: EventStatus;
  version: number;
  created_at: Date;
  updated_at: Date;
  seq: number;
}

/** Oracle `Booking`. */
export interface Booking {
  id: string;
  org_id: string;
  event_id: string;
  user_id: string;
  seats: number;
  status: BookingStatus;
  created_at: Date;
  updated_at: Date;
  cancelled_at: Date | null;
  checked_in_at: Date | null;
  seq: number;
}

/** Oracle `WebhookSubscription`. */
export interface WebhookSubscription {
  id: string;
  org_id: string;
  url: string;
  events: string[];
  sealed_secret: Uint8Array;
  description: string | null;
  active: boolean;
  version: number;
  created_at: Date;
  seq: number;
}

/** Oracle `Delivery`. */
export interface Delivery {
  id: string;
  webhook_id: string;
  org_id: string;
  event_type: string;
  payload_id: string;
  resource_id: string;
  body: Uint8Array;
  status: DeliveryStatus;
  attempts: number;
  response_status: number | null;
  last_attempt_at: Date | null;
  next_attempt_at: Date | null;
  created_at: Date;
  seq: number;
  due_monotonic: number;
  in_flight: boolean;
  redeliver_requested: boolean;
}

/** Oracle `AuditEntry`. */
export interface AuditEntry {
  id: string;
  org_id: string;
  at: Date;
  actor_id: string | null;
  action: string;
  resource_type: string;
  resource_id: string;
  patch: Record<string, unknown>[];
  trace_id: string;
  seq: number;
}

/** Oracle `CalendarToken`. */
export interface CalendarToken {
  id: string;
  org_id: string;
  created_at: Date;
  revoked: boolean;
}

/** Oracle `RefreshToken`. */
export interface RefreshToken {
  user_id: string;
  family_id: string;
  expires_at: Date;
  used: boolean;
}

/** Oracle `IdempotencyRecord`. */
export interface IdempotencyRecord {
  body_hash: string;
  status: number;
  body: unknown;
  headers: Record<string, string>;
  expires_at: Date | null;
}

/** Oracle `Membership.resource_id`. */
export function membershipResourceId(m: Pick<Membership, 'org_id' | 'user_id'>): string {
  return `${m.org_id}/${m.user_id}`;
}

/** Oracle `Invitation.wire_status`: `expired` is derived from a pending invitation past `expires_at`. */
export function invitationWireStatus(i: Invitation, now: Date): InvitationStatus | 'expired' {
  return i.status === 'pending' && i.expires_at.getTime() <= now.getTime() ? 'expired' : i.status;
}
