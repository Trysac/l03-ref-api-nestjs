import type { Notifier } from '../application/ports';
import type { Oracle } from '../application/service';
import { monotonic, unixSeconds } from './clock';
import { hmacSignature } from './security';

/** Oracle `dispatcher.RETRY_MINUTES`: backoff between attempts 1..6 and 2..7. */
export const RETRY_MINUTES: readonly number[] = [1, 2, 4, 8, 16, 32];

/** Oracle `dispatcher.MAX_ATTEMPTS`. */
export const MAX_ATTEMPTS = 7;

/** Oracle `dispatcher.TIMEOUT_SECONDS`. */
export const TIMEOUT_SECONDS = 10;

const POLL_MS = 250;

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

/** Default transport: `fetch` with manual redirects (never followed) and the 10 s timeout. */
const defaultTransport: WebhookTransport = async (request) => {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: Buffer.from(request.body),
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_SECONDS * 1000),
  });
  await response.body?.cancel();
  return { status: response.status };
};

/** Oracle `dispatcher.Dispatcher`: the outbox worker (spec 3.6). */
export class Dispatcher implements Notifier {
  private readonly now: () => number;
  private readonly unix: () => number;
  private readonly send_: WebhookTransport;
  private wakeUp: (() => void) | null = null;
  private stopping = false;
  private loop: Promise<void> | null = null;

  constructor(
    readonly oracle: Oracle,
    readonly transport?: WebhookTransport,
    readonly clocks: DispatcherClocks = {},
  ) {
    this.now = clocks.now ?? monotonic;
    this.unix = clocks.unix ?? unixSeconds;
    this.send_ = transport ?? defaultTransport;
  }

  /** True while the background loop runs. */
  get alive(): boolean {
    return this.loop !== null;
  }

  /** True once `stop` ran and until the next `start` (readiness reports the outbox down). */
  get stopped(): boolean {
    return this.stopping;
  }

  /** Oracle `Dispatcher.monotonic`: the clock used for due times (shared with the oracle). */
  monotonic(): number {
    return this.now();
  }

  /** Notifier port. */
  wake(): void {
    this.wakeUp?.();
  }

  /** Oracle `Dispatcher.due_jobs`: due deliveries, one in flight per (webhook, resource). */
  dueJobs(): Job[] {
    const current = this.now();
    const jobs: Job[] = [];
    const store = this.oracle.store;
    const heads = new Map<string, string>();
    for (const delivery of [...store.deliveries.values()].sort((a, b) => a.seq - b.seq)) {
      if (delivery.status !== 'pending') continue;
      const key = `${delivery.webhook_id}\u0000${delivery.resource_id}`;
      if (!heads.has(key)) heads.set(key, delivery.id);
    }
    for (const deliveryId of heads.values()) {
      const delivery = store.deliveries.get(deliveryId);
      if (!delivery) continue;
      const webhook = store.webhooks.get(delivery.webhook_id);
      if (!webhook || delivery.in_flight || delivery.due_monotonic > current) continue;
      delivery.in_flight = true;
      jobs.push({
        deliveryId: delivery.id,
        webhookId: webhook.id,
        url: webhook.url,
        secret: this.oracle.box.open(webhook.sealed_secret),
        eventType: delivery.event_type,
        body: delivery.body,
      });
    }
    return jobs;
  }

  /**
   * Oracle `Dispatcher.send`: one attempt. The SSRF guard runs again before every attempt (DNS
   * rebinding, spec 3.6); redirects are never followed. Null on a transport error.
   */
  async send(job: Job): Promise<number | null> {
    if (!(await this.oracle.webhookUrlAllowed(job.url))) return null;
    const headers = {
      'Content-Type': 'application/json',
      'Aforo-Event-Type': job.eventType,
      'Aforo-Delivery-Id': job.deliveryId,
      'Aforo-Signature': hmacSignature(job.secret, this.unix(), job.body),
    };
    try {
      const response = await this.send_({ url: job.url, method: 'POST', headers, body: job.body });
      return response.status;
    } catch {
      return null;
    }
  }

  /** Oracle `Dispatcher.record`: stores the attempt outcome and schedules the retry. */
  record(job: Job, status: number | null): void {
    const delivery = this.oracle.store.deliveries.get(job.deliveryId);
    if (!delivery) return; // dropped (webhook deleted or state reset) meanwhile
    const now = this.oracle.now();
    delivery.attempts += 1;
    delivery.response_status = status;
    delivery.last_attempt_at = now;
    if (status !== null && status >= 200 && status < 300) {
      delivery.status = 'succeeded';
      delivery.next_attempt_at = null;
    } else if (delivery.attempts >= MAX_ATTEMPTS) {
      delivery.status = 'failed';
      delivery.next_attempt_at = null;
    } else {
      const delay = (RETRY_MINUTES[delivery.attempts - 1] as number) * 60;
      delivery.due_monotonic = this.now() + delay;
      delivery.next_attempt_at = new Date(now.getTime() + delay * 1000);
    }
    delivery.in_flight = false;
    this.oracle.metrics.inc('aforo_webhook_attempts_total', { outcome: delivery.status });
    if (delivery.redeliver_requested) {
      // A redeliver arrived during this attempt: one more immediate attempt.
      delivery.redeliver_requested = false;
      delivery.status = 'pending';
      delivery.next_attempt_at = now;
      delivery.due_monotonic = this.now();
    }
  }

  /** Oracle `Dispatcher.run_once`: attempts every due delivery; returns how many were attempted. */
  async runOnce(): Promise<number> {
    const jobs = this.dueJobs();
    for (const job of jobs) this.record(job, await this.send(job));
    return jobs.length;
  }

  private async run(): Promise<void> {
    while (!this.stopping) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, POLL_MS);
        this.wakeUp = () => {
          clearTimeout(timer);
          resolve();
        };
      });
      this.wakeUp = null;
      if (this.stopping) break;
      try {
        await this.runOnce();
      } catch {
        // keep the worker alive
      }
    }
  }

  /** Oracle `Dispatcher.start`. */
  start(): void {
    if (this.loop) return;
    this.stopping = false;
    this.loop = this.run();
  }

  /** Oracle `Dispatcher.stop`. */
  async stop(): Promise<void> {
    this.stopping = true;
    this.wakeUp?.();
    const loop = this.loop;
    this.loop = null;
    await loop;
  }
}
