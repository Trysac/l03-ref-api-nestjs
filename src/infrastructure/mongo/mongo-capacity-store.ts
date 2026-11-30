import type { Db, MongoClient } from 'mongodb';
import type { BookingStatus, CancelOutcome, ReserveOutcome, SeedEvent, StoreMetrics } from './types';

/** Atomic capacity gate on MongoDB (ADR 0001): conditional update on the event document, transactional cancel. */
export class MongoCapacityStore {
  constructor(_db: Db, _client: MongoClient) {}

  /** Creates the RN-02 partial unique index and the query indexes. Idempotent. */
  async ensureIndexes(): Promise<void> {
    throw new Error('not implemented');
  }

  /** Test helper: inserts or replaces an event with zero counters. */
  async seedEvent(_event: SeedEvent): Promise<void> {
    throw new Error('not implemented');
  }

  async reserve(_eventId: string, _userId: string, _seats: number): Promise<ReserveOutcome> {
    throw new Error('not implemented');
  }

  async cancelAndPromote(_bookingId: string): Promise<CancelOutcome> {
    throw new Error('not implemented');
  }

  async getEventCounters(
    _eventId: string,
  ): Promise<{ seatsTaken: number; waitlistTaken: number; capacity: number; version: number } | null> {
    throw new Error('not implemented');
  }

  async listBookings(_eventId: string): Promise<{ id: string; status: BookingStatus; seats: number }[]> {
    throw new Error('not implemented');
  }

  metrics(): StoreMetrics {
    throw new Error('not implemented');
  }
}
