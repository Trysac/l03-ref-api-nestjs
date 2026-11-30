import type { ChangeStream, ChangeStreamDocument, Collection, Db } from 'mongodb';
import type { OutboxHandler, OutboxRow } from './types';

export interface OutboxRelayOptions {
  readonly db: Db;
  readonly onEvent: OutboxHandler;
  /** Fallback sweep interval; 30 s in production (ADR 0003). */
  readonly sweepIntervalMs?: number;
  /** Injectable timers so tests control the sweep without waiting. */
  readonly timers?: {
    readonly setInterval: (fn: () => void, ms: number) => unknown;
    readonly clearInterval: (handle: unknown) => void;
  };
}

const DEFAULT_SWEEP_MS = 30_000;
const STATE_ID = 'outbox';

interface RelayStateDoc {
  readonly _id: string;
  readonly resumeToken: unknown;
}

type OutboxChange = ChangeStreamDocument<OutboxRow>;

/**
 * Change-stream relay over `outbox` inserts with a periodic sweep fallback (ADR 0003).
 * Delivery is at-least-once: a row is marked dispatched and its resume token stored only after onEvent resolves.
 */
export class OutboxRelay {
  private readonly outbox: Collection<OutboxRow>;
  private readonly relayState: Collection<RelayStateDoc>;
  private readonly sweepMs: number;
  private readonly timers: NonNullable<OutboxRelayOptions['timers']>;
  private stream: ChangeStream<OutboxRow> | null = null;
  private pump: Promise<void> | null = null;
  private sweepHandle: unknown = null;

  constructor(private readonly options: OutboxRelayOptions) {
    this.outbox = options.db.collection<OutboxRow>('outbox');
    this.relayState = options.db.collection<RelayStateDoc>('relayState');
    this.sweepMs = options.sweepIntervalMs ?? DEFAULT_SWEEP_MS;
    this.timers = options.timers ?? {
      setInterval: (fn, ms) => setInterval(fn, ms),
      clearInterval: (handle) => clearInterval(handle as NodeJS.Timeout),
    };
  }

  async start(): Promise<void> {
    if (this.stream) return;
    const state = await this.relayState.findOne({ _id: STATE_ID });
    const stream = this.outbox.watch([{ $match: { operationType: 'insert' } }], {
      ...(state?.resumeToken ? { resumeAfter: state.resumeToken as never } : {}),
    });
    this.stream = stream;

    // tryNext opens the cursor on the server before start resolves, so inserts made afterwards are not missed.
    const first = await stream.tryNext();
    if (first) await this.handleChange(first);

    this.pump = this.runPump(stream);
    this.sweepHandle = this.timers.setInterval(() => {
      void this.sweep();
    }, this.sweepMs);
  }

  async stop(): Promise<void> {
    if (this.sweepHandle !== null) {
      this.timers.clearInterval(this.sweepHandle);
      this.sweepHandle = null;
    }
    const stream = this.stream;
    this.stream = null;
    if (stream) await stream.close();
    // Let an in-flight delivery finish so its resume token and dispatch mark are persisted.
    if (this.pump) await this.pump;
    this.pump = null;
  }

  /** Delivers every undispatched row once; returns the number delivered. */
  async sweep(): Promise<number> {
    const pending = await this.outbox.find({ dispatchedAt: null }).sort({ createdAt: 1, _id: 1 }).toArray();
    for (const row of pending) {
      await this.deliver(row);
    }
    return pending.length;
  }

  private async runPump(stream: ChangeStream<OutboxRow>): Promise<void> {
    try {
      for await (const change of stream) {
        await this.handleChange(change);
      }
    } catch {
      // Closing the stream in stop() ends the loop; any other error is left to the sweep fallback.
      if (this.stream === stream) this.stream = null;
    }
  }

  private async handleChange(change: OutboxChange): Promise<void> {
    if (change.operationType === 'insert') {
      await this.deliver(change.fullDocument);
    }
    await this.relayState.updateOne(
      { _id: STATE_ID },
      { $set: { resumeToken: change._id } },
      { upsert: true },
    );
  }

  private async deliver(row: OutboxRow): Promise<void> {
    await this.options.onEvent(row);
    await this.outbox.updateOne({ _id: row._id, dispatchedAt: null }, { $set: { dispatchedAt: new Date() } });
  }
}
