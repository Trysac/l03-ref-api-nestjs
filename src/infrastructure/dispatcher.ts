import type { Notifier } from '../application/ports';
import type { Oracle } from '../application/service';
import { notImplemented } from '../domain/stub';

/** Oracle `dispatcher.RETRY_MINUTES`: backoff between attempts 1..6 and 2..7. */
export const RETRY_MINUTES: readonly number[] = [1, 2, 4, 8, 16, 32];

/** Oracle `dispatcher.MAX_ATTEMPTS`. */
export const MAX_ATTEMPTS = 7;

/** Oracle `dispatcher.TIMEOUT_SECONDS`. */
export const TIMEOUT_SECONDS = 10;

/** What the dispatcher POSTs (oracle: an httpx request). */
export interface WebhookRequest {
  url: string;
  method: 'POST';
  headers: Record<string, string>;
  body: Uint8Array;
}

/** The only part of the response the dispatcher needs. */
export interface WebhookResponse {
  status: number;
}

/** Oracle injected httpx client: a transport that never follows redirects. Rejects on transport errors. */
export type WebhookTransport = (request: WebhookRequest) => Promise<WebhookResponse>;

/** Oracle `dispatcher.Job`. */
export interface Job {
  deliveryId: string;
  webhookId: string;
  url: string;
  secret: string;
  eventType: string;
  body: Uint8Array;
}

export interface DispatcherClocks {
  /** Real elapsed seconds. */
  now?: () => number;
  /** Real unix seconds for the signature timestamp. */
  unix?: () => number;
}

/** Oracle `dispatcher.Dispatcher`: the outbox worker (spec 3.6). */
export class Dispatcher implements Notifier {
  constructor(
    readonly oracle: Oracle,
    readonly transport?: WebhookTransport,
    readonly clocks: DispatcherClocks = {},
  ) {}

  /** True while the background loop runs. */
  get alive(): boolean {
    return notImplemented('Dispatcher.alive');
  }

  /** Oracle `Dispatcher.monotonic`: the clock used for due times (shared with the oracle). */
  monotonic(): number {
    return notImplemented('Dispatcher.monotonic');
  }

  /** Notifier port. */
  wake(): void {
    notImplemented('Dispatcher.wake');
  }

  /** Oracle `Dispatcher.due_jobs`: due deliveries, one in flight per (webhook, resource). */
  dueJobs(): Job[] {
    return notImplemented('Dispatcher.dueJobs');
  }

  /** Oracle `Dispatcher.send`: one attempt; SSRF re-check, redirects never followed; null on transport error. */
  send(job: Job): Promise<number | null> {
    return notImplemented(`Dispatcher.send(${job.deliveryId})`);
  }

  /** Oracle `Dispatcher.record`: stores the attempt outcome and schedules the retry. */
  record(job: Job, status: number | null): void {
    notImplemented(`Dispatcher.record(${job.deliveryId}, ${status})`);
  }

  /** Oracle `Dispatcher.run_once`: attempts every due delivery; returns how many were attempted. */
  runOnce(): Promise<number> {
    return notImplemented('Dispatcher.runOnce');
  }

  /** Oracle `Dispatcher.start`. */
  start(): void {
    notImplemented('Dispatcher.start');
  }

  /** Oracle `Dispatcher.stop`. */
  stop(): Promise<void> {
    return notImplemented('Dispatcher.stop');
  }
}
