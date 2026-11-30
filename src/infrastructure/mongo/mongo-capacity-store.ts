import {
  type ClientSession,
  type Collection,
  type Db,
  type MongoClient,
  MongoServerError,
  type TransactionOptions,
} from 'mongodb';
import { assertSafeMongoInput } from './guard';
import { uuidV7 } from './ids';
import type {
  BookingStatus,
  CancelOutcome,
  OutboxRow,
  ReserveOutcome,
  SeedEvent,
  StoreMetrics,
} from './types';

/** Statuses that block a second booking of the same user and event (RN-02). */
const ACTIVE_STATUSES: readonly BookingStatus[] = ['confirmed', 'waitlisted'];

const TX_OPTIONS: TransactionOptions = {
  readConcern: { level: 'snapshot' },
  writeConcern: { w: 'majority' },
};

interface EventDoc {
  readonly _id: string;
  readonly orgId: string;
  readonly status: SeedEvent['status'];
  readonly capacity: number;
  readonly startsAt: Date;
  readonly waitlistEnabled: boolean;
  seatsTaken: number;
  waitlistTaken: number;
  version: number;
}

interface BookingDoc {
  readonly _id: string;
  readonly eventId: string;
  readonly orgId: string;
  readonly userId: string;
  readonly seats: number;
  status: BookingStatus;
  readonly createdAt: Date;
  updatedAt: Date;
}

/** RN-06: scan the FIFO waitlist and promote every booking that fits; a non-fitting one is skipped. */
export function selectPromotions(
  freeSeats: number,
  waitlist: readonly { id: string; seats: number }[],
): string[] {
  const promoted: string[] = [];
  let remaining = freeSeats;
  for (const booking of waitlist) {
    if (remaining <= 0) break;
    if (booking.seats <= remaining) {
      promoted.push(booking.id);
      remaining -= booking.seats;
    }
  }
  return promoted;
}

/** Atomic capacity gate on MongoDB (ADR 0001): conditional update on the event document, transactional cancel. */
export class MongoCapacityStore {
  private readonly events: Collection<EventDoc>;
  private readonly bookings: Collection<BookingDoc>;
  private readonly outbox: Collection<OutboxRow>;
  private retries = 0;

  constructor(
    db: Db,
    private readonly client: MongoClient,
  ) {
    this.events = db.collection<EventDoc>('events');
    this.bookings = db.collection<BookingDoc>('bookings');
    this.outbox = db.collection<OutboxRow>('outbox');
  }

  /** Creates the RN-02 partial unique index and the query indexes. Idempotent. */
  async ensureIndexes(): Promise<void> {
    await this.bookings.createIndex(
      { eventId: 1, userId: 1 },
      {
        name: 'rn02_active_booking',
        unique: true,
        partialFilterExpression: { status: { $in: [...ACTIVE_STATUSES] } },
      },
    );
    await this.events.createIndex({ orgId: 1, startsAt: 1 }, { name: 'org_starts_at' });
    await this.bookings.createIndex({ eventId: 1, status: 1, createdAt: 1 }, { name: 'fifo_waitlist' });
    await this.outbox.createIndex({ dispatchedAt: 1, createdAt: 1 }, { name: 'sweep_pending' });
  }

  /** Test helper: inserts or replaces an event with zero counters. */
  async seedEvent(event: SeedEvent): Promise<void> {
    await this.events.replaceOne(
      { _id: event.id },
      {
        orgId: event.orgId,
        status: event.status,
        capacity: event.capacity,
        startsAt: event.startsAt,
        waitlistEnabled: event.waitlistEnabled,
        seatsTaken: 0,
        waitlistTaken: 0,
        version: 0,
      },
      { upsert: true },
    );
  }

  /** RN-03 on the event document: confirm if it fits, else waitlist if the waitlist has room, else sold out. */
  async reserve(eventId: string, userId: string, seats: number): Promise<ReserveOutcome> {
    assertSafeMongoInput(eventId);
    assertSafeMongoInput(userId);
    if (!Number.isInteger(seats) || seats < 1) throw new RangeError('seats must be a positive integer');

    try {
      return await this.runTransaction((session) =>
        this.reserveInTransaction(session, eventId, userId, seats),
      );
    } catch (error) {
      if (error instanceof MongoServerError && error.code === 11000) return { kind: 'duplicate' };
      throw error;
    }
  }

  /** Cancels a booking, frees its seats and promotes the FIFO waitlist that fits, in one transaction. */
  async cancelAndPromote(bookingId: string): Promise<CancelOutcome> {
    assertSafeMongoInput(bookingId);
    return this.runTransaction((session) => this.cancelInTransaction(session, bookingId));
  }

  async getEventCounters(
    eventId: string,
  ): Promise<{ seatsTaken: number; waitlistTaken: number; capacity: number; version: number } | null> {
    const event = await this.events.findOne({ _id: eventId });
    if (!event) return null;
    return {
      seatsTaken: event.seatsTaken,
      waitlistTaken: event.waitlistTaken,
      capacity: event.capacity,
      version: event.version,
    };
  }

  async listBookings(eventId: string): Promise<{ id: string; status: BookingStatus; seats: number }[]> {
    const rows = await this.bookings.find({ eventId }).sort({ createdAt: 1, _id: 1 }).toArray();
    return rows.map((row) => ({ id: row._id, status: row.status, seats: row.seats }));
  }

  metrics(): StoreMetrics {
    return { transactionRetries: this.retries };
  }

  private async reserveInTransaction(
    session: ClientSession,
    eventId: string,
    userId: string,
    seats: number,
  ): Promise<ReserveOutcome> {
    const now = new Date();
    const existing = await this.bookings.findOne(
      { eventId, userId, status: { $in: [...ACTIVE_STATUSES] } },
      { session },
    );
    if (existing) return { kind: 'duplicate' };

    const seated = await this.events.findOneAndUpdate(
      {
        _id: eventId,
        status: 'published',
        startsAt: { $gt: now },
        $expr: { $lte: [{ $add: ['$seatsTaken', seats] }, '$capacity'] },
      },
      { $inc: { seatsTaken: seats, version: 1 } },
      { session, returnDocument: 'after' },
    );
    if (seated) {
      const bookingId = uuidV7(now.getTime());
      await this.insertBooking(session, bookingId, seated, userId, seats, 'confirmed', now);
      await this.appendOutbox(session, 'booking.confirmed', bookingId, now);
      return { kind: 'confirmed', bookingId, seats };
    }

    const waitlisted = await this.events.findOneAndUpdate(
      {
        _id: eventId,
        status: 'published',
        startsAt: { $gt: now },
        waitlistEnabled: true,
        $expr: { $lte: [{ $add: ['$waitlistTaken', seats] }, { $ceil: { $divide: ['$capacity', 2] } }] },
      },
      { $inc: { waitlistTaken: seats, version: 1 } },
      { session, returnDocument: 'after' },
    );
    if (waitlisted) {
      const bookingId = uuidV7(now.getTime());
      await this.insertBooking(session, bookingId, waitlisted, userId, seats, 'waitlisted', now);
      await this.appendOutbox(session, 'booking.waitlisted', bookingId, now);
      return { kind: 'waitlisted', bookingId, seats };
    }

    const event = await this.events.findOne({ _id: eventId }, { session });
    if (event?.status !== 'published' || event.startsAt <= now) return { kind: 'not_bookable' };
    return { kind: 'sold_out' };
  }

  private async insertBooking(
    session: ClientSession,
    bookingId: string,
    event: EventDoc,
    userId: string,
    seats: number,
    status: 'confirmed' | 'waitlisted',
    now: Date,
  ): Promise<void> {
    // A duplicate key here aborts the transaction, so the seat counter increment is rolled back with it.
    await this.bookings.insertOne(
      {
        _id: bookingId,
        eventId: event._id,
        orgId: event.orgId,
        userId,
        seats,
        status,
        createdAt: now,
        updatedAt: now,
      },
      { session },
    );
  }

  private async cancelInTransaction(session: ClientSession, bookingId: string): Promise<CancelOutcome> {
    const booking = await this.bookings.findOne({ _id: bookingId }, { session });
    if (!booking) return { kind: 'not_found' };
    if (booking.status === 'cancelled') return { kind: 'not_cancellable', status: booking.status };

    const now = new Date();
    const wasSeated = booking.status === 'confirmed';
    await this.bookings.updateOne(
      { _id: bookingId, status: booking.status },
      { $set: { status: 'cancelled', updatedAt: now } },
      { session },
    );
    if (wasSeated) {
      await this.events.updateOne(
        { _id: booking.eventId },
        { $inc: { seatsTaken: -booking.seats, version: 1 } },
        { session },
      );
    } else {
      await this.events.updateOne(
        { _id: booking.eventId },
        { $inc: { waitlistTaken: -booking.seats, version: 1 } },
        { session },
      );
    }
    await this.appendOutbox(session, 'booking.cancelled', bookingId, now);

    const event = await this.events.findOne({ _id: booking.eventId }, { session });
    if (event?.status !== 'published' || event.startsAt <= now) {
      return { kind: 'cancelled', promotedBookingIds: [] };
    }

    const waitlist = await this.bookings
      .find({ eventId: event._id, status: 'waitlisted' }, { session })
      .sort({ createdAt: 1, _id: 1 })
      .toArray();
    const promotedIds = selectPromotions(
      event.capacity - event.seatsTaken,
      waitlist.map((row) => ({ id: row._id, seats: row.seats })),
    );
    if (promotedIds.length > 0) {
      const promoted = waitlist.filter((row) => promotedIds.includes(row._id));
      const promotedSeats = promoted.reduce((sum, row) => sum + row.seats, 0);
      await this.bookings.updateMany(
        { _id: { $in: promotedIds }, status: 'waitlisted' },
        { $set: { status: 'confirmed', updatedAt: now } },
        { session },
      );
      await this.events.updateOne(
        { _id: event._id },
        { $inc: { seatsTaken: promotedSeats, waitlistTaken: -promotedSeats, version: 1 } },
        { session },
      );
      for (const row of promoted) {
        await this.appendOutbox(session, 'booking.promoted', row._id, now);
      }
    }
    return { kind: 'cancelled', promotedBookingIds: promotedIds };
  }

  private async appendOutbox(
    session: ClientSession,
    eventType: string,
    aggregateId: string,
    now: Date,
  ): Promise<void> {
    await this.outbox.insertOne(
      {
        _id: uuidV7(now.getTime()),
        eventType,
        aggregateId,
        payload: {},
        createdAt: now,
        dispatchedAt: null,
      },
      { session },
    );
  }

  private async runTransaction<T>(work: (session: ClientSession) => Promise<T>): Promise<T> {
    const session = this.client.startSession();
    let attempts = 0;
    let result: T | undefined;
    try {
      await session.withTransaction(async (txSession) => {
        attempts += 1;
        // The driver re-runs the callback only after a TransientTransactionError: count those re-runs.
        if (attempts > 1) this.retries += 1;
        result = await work(txSession);
      }, TX_OPTIONS);
    } finally {
      await session.endSession();
    }
    return result as T;
  }
}
