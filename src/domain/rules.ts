/** Pure business rules RN-01, RN-02, RN-03, RN-06, RN-07 and RN-08. */
import type { BookingStatus, EventStatus } from './model';

/** Statuses that block a second booking of the same user and event (RN-02). */
export const ACTIVE_FOR_UNIQUENESS: ReadonlySet<string> = new Set(['confirmed', 'waitlisted', 'checked_in']);
/** Statuses that occupy seats. */
export const SEATED: ReadonlySet<string> = new Set(['confirmed', 'checked_in']);
/** Statuses cancelled together with their event (RN-10). */
export const CANCELLED_WITH_EVENT: ReadonlySet<string> = new Set(['confirmed', 'waitlisted']);

const MINUTE = 60_000;
const CHECK_IN_OPENS_BEFORE = 30 * MINUTE;

export function waitlistCapacity(capacity: number, waitlistEnabled: boolean): number {
  return waitlistEnabled ? Math.floor((capacity + 1) / 2) : 0;
}

export interface BookingDecisionInput {
  capacity: number;
  waitlistEnabled: boolean;
  seatsTaken: number;
  waitlistTaken: number;
  seats: number;
}

export function decideBooking(input: BookingDecisionInput): 'confirmed' | 'waitlisted' | null {
  if (input.seatsTaken + input.seats <= input.capacity) return 'confirmed';
  if (input.waitlistEnabled && input.waitlistTaken + input.seats <= waitlistCapacity(input.capacity, true)) {
    return 'waitlisted';
  }
  return null;
}

export function selectPromotions(free: number, queue: ReadonlyArray<readonly [string, number]>): string[] {
  const promoted: string[] = [];
  let remaining = free;
  for (const [id, seats] of queue) {
    if (remaining <= 0) break;
    if (seats <= remaining) {
      promoted.push(id);
      remaining -= seats;
    }
  }
  return promoted;
}

export function memberCancellationOpen(now: Date, start: Date, windowMinutes: number): boolean {
  return now.getTime() < start.getTime() - windowMinutes * MINUTE;
}

export function checkInOpen(now: Date, start: Date, end: Date): boolean {
  return start.getTime() - CHECK_IN_OPENS_BEFORE <= now.getTime() && now.getTime() <= end.getTime();
}

export function wireEventStatus(stored: EventStatus, end: Date, now: Date): EventStatus | 'finished' {
  return stored === 'published' && end.getTime() <= now.getTime() ? 'finished' : stored;
}

/** RN-01: only published events that have not started accept bookings. */
export function isBookable(stored: EventStatus, start: Date, now: Date): boolean {
  return stored === 'published' && start.getTime() > now.getTime();
}

export function counters(rows: Iterable<readonly [BookingStatus, number]>): [number, number] {
  let seatsTaken = 0;
  let waitlistTaken = 0;
  for (const [status, seats] of rows) {
    if (SEATED.has(status)) seatsTaken += seats;
    else if (status === 'waitlisted') waitlistTaken += seats;
  }
  return [seatsTaken, waitlistTaken];
}
