import type { MongoClient } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MongoCapacityStore } from '../../src/infrastructure/mongo/mongo-capacity-store';
import { OutboxRelay } from '../../src/infrastructure/mongo/outbox-relay';
import type { OutboxRow } from '../../src/infrastructure/mongo/types';
import { connect, type ReplSetHandle, type ReplSetStart, startReplSet } from './helpers';

const waitFor = async (predicate: () => boolean, timeoutMs = 10_000): Promise<void> => {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
};

const neverSweeps = {
  setInterval: () => undefined,
  clearInterval: () => undefined,
};

describe('OutboxRelay change stream on a real mongod (ADR 0003)', () => {
  let started: ReplSetStart | null = null;
  let repl: ReplSetHandle;
  let client: MongoClient;
  let store: MongoCapacityStore;
  const delivered: OutboxRow[] = [];
  const record = async (row: OutboxRow) => {
    delivered.push(row);
  };

  beforeAll(async () => {
    started = await startReplSet();
    if (!started.ok) return;
    repl = started.handle;
    client = await connect(repl.uri);
    store = new MongoCapacityStore(client.db('aforo_outbox'), client);
    await store.ensureIndexes();
  }, 120_000);

  afterAll(async () => {
    await client?.close();
    await repl?.stop();
  });

  beforeEach(async (ctx) => {
    if (!started?.ok) ctx.skip();
    delivered.length = 0;
    await client.db('aforo_outbox').collection('outbox').deleteMany({});
    await client.db('aforo_outbox').collection('relayState').deleteMany({});
    await client.db('aforo_outbox').collection('events').deleteMany({});
    await client.db('aforo_outbox').collection('bookings').deleteMany({});
  });

  it('delivers an outbox row written by a reservation through the change stream', async () => {
    const db = client.db('aforo_outbox');
    const relay = new OutboxRelay({ db, onEvent: record, timers: neverSweeps, sweepIntervalMs: 30_000 });
    await relay.start();
    try {
      await store.seedEvent({
        id: 'evt-stream',
        orgId: 'org-1',
        capacity: 5,
        startsAt: new Date('2030-01-01T00:00:00Z'),
        waitlistEnabled: false,
        status: 'published',
      });
      const outcome = await store.reserve('evt-stream', 'user-stream', 2);
      expect(outcome.kind).toBe('confirmed');

      await waitFor(() => delivered.length === 1);
      expect(delivered[0]?.eventType).toBe('booking.confirmed');
      expect(delivered[0]?.aggregateId).toBe(outcome.kind === 'confirmed' ? outcome.bookingId : '');

      const row = await db.collection('outbox').findOne({ _id: delivered[0]?._id as never });
      expect(row?.dispatchedAt).toBeInstanceOf(Date);
    } finally {
      await relay.stop();
    }
  }, 60_000);

  it('resumes from the stored resume token after a restart, delivering rows written while stopped', async () => {
    const db = client.db('aforo_outbox');
    const first = new OutboxRelay({ db, onEvent: record, timers: neverSweeps, sweepIntervalMs: 30_000 });
    await first.start();
    await db.collection('outbox').insertOne({
      _id: 'row-1' as never,
      eventType: 'booking.confirmed',
      aggregateId: 'b-1',
      payload: {},
      createdAt: new Date(),
      dispatchedAt: null,
    } as never);
    await waitFor(() => delivered.some((r) => r._id === 'row-1'));
    await first.stop();

    await db.collection('outbox').insertOne({
      _id: 'row-2' as never,
      eventType: 'booking.waitlisted',
      aggregateId: 'b-2',
      payload: {},
      createdAt: new Date(),
      dispatchedAt: null,
    } as never);

    const second = new OutboxRelay({ db, onEvent: record, timers: neverSweeps, sweepIntervalMs: 30_000 });
    await second.start();
    try {
      await waitFor(() => delivered.some((r) => r._id === 'row-2'));
      expect(delivered.filter((r) => r._id === 'row-1')).toHaveLength(1);
    } finally {
      await second.stop();
    }
  }, 60_000);

  it('sweep fallback delivers undispatched rows and marks them dispatched', async () => {
    const db = client.db('aforo_outbox');
    await db.collection('outbox').insertMany([
      {
        _id: 'sweep-1' as never,
        eventType: 'booking.confirmed',
        aggregateId: 'a',
        payload: {},
        createdAt: new Date(),
        dispatchedAt: null,
      },
      {
        _id: 'sweep-2' as never,
        eventType: 'booking.confirmed',
        aggregateId: 'b',
        payload: {},
        createdAt: new Date(),
        dispatchedAt: null,
      },
    ] as never[]);
    const relay = new OutboxRelay({ db, onEvent: record, timers: neverSweeps });
    expect(await relay.sweep()).toBe(2);
    expect(await relay.sweep()).toBe(0);
    expect(delivered.map((r) => r._id).sort()).toEqual(['sweep-1', 'sweep-2']);
  }, 60_000);

  it('schedules the sweep at the injected interval (30 s by default)', async () => {
    const db = client.db('aforo_outbox');
    const intervals: number[] = [];
    const relay = new OutboxRelay({
      db,
      onEvent: record,
      timers: {
        setInterval: (_fn, ms) => {
          intervals.push(ms);
          return 0;
        },
        clearInterval: () => undefined,
      },
    });
    await relay.start();
    await relay.stop();
    expect(intervals).toEqual([30_000]);
  }, 60_000);
});
