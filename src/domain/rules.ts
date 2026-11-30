import type { BookingStatus, EventStatus } from './model';
import { notImplemented } from './stub';

/** Oracle `rules.waitlist_capacity`: max waiting seats for a capacity (0 when the waitlist is off). */
export function waitlistCapacity(capacity: number, waitlistEnabled: boolean): number {
  return notImplemented(`waitlistCapacity(${capacity}, ${waitlistEnabled})`);
}

export interface BookingDecisionInput {
  capacity: number;
  waitlistEnabled: boolean;
  seatsTaken: number;
  waitlistTaken: number;
  seats: number;
}

/** Oracle `rules.decide_booking`: `confirmed`, `waitlisted` or `null` (event-full). */
export function decideBooking(input: BookingDecisionInput): 'confirmed' | 'waitlisted' | null {
  return notImplemented(`decideBooking(${JSON.stringify(input)})`);
}

/** Oracle `rules.select_promotions`: ids of waitlisted bookings (id, seats), FIFO, promoted into `free` seats. */
export function selectPromotions(free: number, queue: ReadonlyArray<readonly [string, number]>): string[] {
  return notImplemented(`selectPromotions(${free}, ${queue.length})`);
}

/** Oracle `rules.member_cancellation_open`: members may cancel while `now` is before start minus the window. */
export function memberCancellationOpen(now: Date, start: Date, windowMinutes: number): boolean {
  return notImplemented(
    `memberCancellationOpen(${now.toISOString()}, ${start.toISOString()}, ${windowMinutes})`,
  );
}

/** Oracle `rules.check_in_open`: from 30 minutes before start until the end. */
export function checkInOpen(now: Date, start: Date, end: Date): boolean {
  return notImplemented(`checkInOpen(${now.toISOString()}, ${start.toISOString()}, ${end.toISOString()})`);
}

/** Oracle `rules.wire_event_status`: derives `finished` from a published event whose end is not after now. */
export function wireEventStatus(stored: EventStatus, end: Date, now: Date): EventStatus | 'finished' {
  return notImplemented(`wireEventStatus(${stored}, ${end.toISOString()}, ${now.toISOString()})`);
}

/** Oracle `rules.counters`: `[seatsTaken, waitlistTaken]` over (status, seats) pairs. */
export function counters(rows: Iterable<readonly [BookingStatus, number]>): [number, number] {
  return notImplemented(`counters(${[...rows].length})`);
}
