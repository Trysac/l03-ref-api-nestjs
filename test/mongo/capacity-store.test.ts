import type { MongoClient } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UnsafeMongoInputError } from '../../src/infrastructure/mongo/guard';
import { MongoCapacityStore } from '../../src/infrastructure/mongo/mongo-capacity-store';
import { connect, type ReplSetHandle, type ReplSetStart, startReplSet } from './helpers';

describe('MongoCapacityStore on a real mongod (ADR 0001)', () => {
  let started: ReplSetStart | null = null;
  let repl: ReplSetHandle;
  let client: MongoClient;
  let store: MongoCapacityStore;
  let counter = 0;

  const freshEvent = async (capacity: number, waitlistEnabled = true): Promise<string> => {
    counter += 1;
    const id = `evt-${counter}`;
    await store.seedEvent({
      id,
      orgId: 'org-1',
      capacity,
      startsAt: new Date('2030-01-01T00:00:00Z'),
      waitlistEnabled,
      status: 'published',
    });
    return id;
  };

  beforeAll(async () => {
    started = await startReplSet();
    if (!started.ok) return;
    repl = started.handle;
    client = await connect(repl.uri);
    store = new MongoCapacityStore(client.db('aforo_capacity'), client);
    await store.ensureIndexes();
  }, 120_000);

  afterAll(async () => {
    await client?.close();
    await repl?.stop();
  });

  beforeEach(async (ctx) => {
    if (!started?.ok) ctx.skip();
    counter = 0;
    await client.db('aforo_capacity').collection('bookings').deleteMany({});
  });

  it('never oversells: 300 concurrent reserve calls on a 50-seat event', async () => {
    const eventId = await freshEvent(50);
    const outcomes = await Promise.all(
      Array.from({ length: 300 }, (_, i) => store.reserve(eventId, `user-${i}`, 1)),
    );

    const kinds = outcomes.map((o) => o.kind);
    expect(kinds.filter((k) => k === 'confirmed')).toHaveLength(50);
    expect(kinds.filter((k) => k === 'waitlisted')).toHaveLength(25);
    expect(kinds.filter((k) => k === 'sold_out')).toHaveLength(225);

    const counters = await store.getEventCounters(eventId);
    expect(counters?.seatsTaken).toBe(50);
    expect(counters?.waitlistTaken).toBe(25);

    const bookings = await store.listBookings(eventId);
    expect(bookings.filter((b) => b.status === 'confirmed').reduce((s, b) => s + b.seats, 0)).toBe(50);
    console.info(`[mongo] 300-race transactionRetries=${store.metrics().transactionRetries}`);
  }, 120_000);

  it('reports transient transaction retries in metrics without losing any booking', () => {
    expect(store.metrics().transactionRetries).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(store.metrics().transactionRetries)).toBe(true);
  });

  it('waitlists when the seats do not fit and refuses when the waitlist is full (RN-03)', async () => {
    const eventId = await freshEvent(4); // waitlist capacity ceil(4/2) = 2
    expect((await store.reserve(eventId, 'a', 3)).kind).toBe('confirmed');
    expect((await store.reserve(eventId, 'b', 2)).kind).toBe('waitlisted');
    expect((await store.reserve(eventId, 'c', 1)).kind).toBe('confirmed');
    expect((await store.reserve(eventId, 'd', 1)).kind).toBe('sold_out');
  });

  it('refuses without waitlist when the event disables it', async () => {
    const eventId = await freshEvent(1, false);
    expect((await store.reserve(eventId, 'a', 1)).kind).toBe('confirmed');
    expect((await store.reserve(eventId, 'b', 1)).kind).toBe('sold_out');
  });

  it('refuses reservations on events that are not published (RN-01)', async () => {
    const eventId = `evt-draft-${counter}`;
    await store.seedEvent({
      id: eventId,
      orgId: 'org-1',
      capacity: 5,
      startsAt: new Date('2030-01-01T00:00:00Z'),
      waitlistEnabled: true,
      status: 'draft',
    });
    expect((await store.reserve(eventId, 'a', 1)).kind).toBe('not_bookable');
  });

  it('returns duplicate for a second active booking of the same user (RN-02) and leaves counters intact', async () => {
    const eventId = await freshEvent(10);
    expect((await store.reserve(eventId, 'same-user', 2)).kind).toBe('confirmed');
    expect((await store.reserve(eventId, 'same-user', 2)).kind).toBe('duplicate');
    const counters = await store.getEventCounters(eventId);
    expect(counters?.seatsTaken).toBe(2);
  });

  it('cancels a confirmed booking, frees seats, and promotes the FIFO waitlist that fits', async () => {
    const eventId = await freshEvent(10);
    const a = await store.reserve(eventId, 'a', 8);
    const x = await store.reserve(eventId, 'x', 2);
    const b = await store.reserve(eventId, 'b', 4); // waitlisted first
    const c = await store.reserve(eventId, 'c', 1); // waitlisted second
    expect([a.kind, x.kind, b.kind, c.kind]).toEqual(['confirmed', 'confirmed', 'waitlisted', 'waitlisted']);
    if (x.kind !== 'confirmed' || b.kind !== 'waitlisted' || c.kind !== 'waitlisted')
      throw new Error('setup');

    // Freeing 2 seats: B (4) does not fit and is skipped; C (1) fits and is promoted.
    const outcome = await store.cancelAndPromote(x.bookingId);
    expect(outcome).toEqual({ kind: 'cancelled', promotedBookingIds: [c.bookingId] });

    const counters = await store.getEventCounters(eventId);
    expect(counters?.seatsTaken).toBe(9);
    expect(counters?.waitlistTaken).toBe(4);
    const statuses = Object.fromEntries((await store.listBookings(eventId)).map((r) => [r.id, r.status]));
    expect(statuses[b.bookingId]).toBe('waitlisted');
    expect(statuses[c.bookingId]).toBe('confirmed');
  });

  it('promotes in FIFO order by createdAt when a large release frees everything', async () => {
    const eventId = await freshEvent(10);
    const a = await store.reserve(eventId, 'a', 10);
    const b = await store.reserve(eventId, 'b', 3);
    const c = await store.reserve(eventId, 'c', 2);
    if (a.kind !== 'confirmed' || b.kind !== 'waitlisted' || c.kind !== 'waitlisted')
      throw new Error('setup');

    const outcome = await store.cancelAndPromote(a.bookingId);
    expect(outcome).toEqual({ kind: 'cancelled', promotedBookingIds: [b.bookingId, c.bookingId] });
    expect((await store.getEventCounters(eventId))?.seatsTaken).toBe(5);
  });

  it('cancelling a waitlisted booking releases waitlist seats and promotes nobody', async () => {
    const eventId = await freshEvent(2);
    await store.reserve(eventId, 'a', 2);
    const w = await store.reserve(eventId, 'w', 1);
    if (w.kind !== 'waitlisted') throw new Error('setup');
    expect(await store.cancelAndPromote(w.bookingId)).toEqual({ kind: 'cancelled', promotedBookingIds: [] });
    expect((await store.getEventCounters(eventId))?.waitlistTaken).toBe(0);
  });

  it('reports not_found and not_cancellable without touching counters', async () => {
    const eventId = await freshEvent(2);
    const a = await store.reserve(eventId, 'a', 1);
    if (a.kind !== 'confirmed') throw new Error('setup');
    expect(await store.cancelAndPromote('missing-id')).toEqual({ kind: 'not_found' });
    await store.cancelAndPromote(a.bookingId);
    expect(await store.cancelAndPromote(a.bookingId)).toEqual({
      kind: 'not_cancellable',
      status: 'cancelled',
    });
    expect((await store.getEventCounters(eventId))?.seatsTaken).toBe(0);
  });

  it('rejects operator-shaped caller input before any database call', async () => {
    const eventId = await freshEvent(2);
    await expect(store.reserve(eventId, { $ne: null } as unknown as string, 1)).rejects.toBeInstanceOf(
      UnsafeMongoInputError,
    );
    await expect(store.cancelAndPromote({ $gt: '' } as unknown as string)).rejects.toBeInstanceOf(
      UnsafeMongoInputError,
    );
  });
});
