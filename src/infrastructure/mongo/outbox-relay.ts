import type { Db } from 'mongodb';
import type { OutboxHandler } from './types';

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

/** Change-stream relay over `outbox` inserts with a periodic sweep fallback. */
export class OutboxRelay {
  constructor(_options: OutboxRelayOptions) {}

  async start(): Promise<void> {
    throw new Error('not implemented');
  }

  async stop(): Promise<void> {
    throw new Error('not implemented');
  }

  /** Delivers every undispatched row once; returns the number delivered. */
  async sweep(): Promise<number> {
    throw new Error('not implemented');
  }
}
