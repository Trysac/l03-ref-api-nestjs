/** Shared types for the MongoDB capacity slice (ADR 0001, 0003). */

export type BookingStatus = 'confirmed' | 'waitlisted' | 'cancelled';

export interface SeedEvent {
  readonly id: string;
  readonly orgId: string;
  readonly capacity: number;
  readonly startsAt: Date;
  readonly waitlistEnabled: boolean;
  readonly status: 'published' | 'draft' | 'cancelled';
}

export type ReserveOutcome =
  | { readonly kind: 'confirmed'; readonly bookingId: string; readonly seats: number }
  | { readonly kind: 'waitlisted'; readonly bookingId: string; readonly seats: number }
  | { readonly kind: 'sold_out' }
  | { readonly kind: 'not_bookable' }
  | { readonly kind: 'duplicate' };

export type CancelOutcome =
  | { readonly kind: 'cancelled'; readonly promotedBookingIds: readonly string[] }
  | { readonly kind: 'not_found' }
  | { readonly kind: 'not_cancellable'; readonly status: BookingStatus };

export interface OutboxRow {
  readonly _id: string;
  readonly eventType: string;
  readonly aggregateId: string;
  readonly payload: Record<string, unknown>;
  readonly createdAt: Date;
  readonly dispatchedAt: Date | null;
}

export interface StoreMetrics {
  /** Times a transaction callback was re-run after a TransientTransactionError. */
  readonly transactionRetries: number;
}

export type OutboxHandler = (row: OutboxRow) => Promise<void>;
