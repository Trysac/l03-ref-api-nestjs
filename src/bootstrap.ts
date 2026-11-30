import type { NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Clock, HostResolver } from './application/ports';
import type { Oracle } from './application/service';
import type { Settings } from './config';
import { notImplemented } from './domain/stub';
import type { HttpAdapter } from './http/adapter';
import type { RateLimiter } from './http/ratelimit';
import type { SchemaValidator } from './infrastructure/contract';
import type { Dispatcher, WebhookTransport } from './infrastructure/dispatcher';

/** Oracle `app.Runtime`: what `app.state.runtime` exposed to the tests. */
export interface Runtime {
  settings: Settings;
  oracle: Oracle;
  validator: SchemaValidator;
  dispatcher: Dispatcher;
  /** Per-user limiter (120 per 60 s); `quota` is mutable. */
  userLimiter: RateLimiter;
  ipLimiters: Record<string, RateLimiter>;
  opLimiters: Record<string, RateLimiter>;
  adapter: HttpAdapter;
}

/** Oracle `create_app` keyword arguments. */
export interface AppDeps {
  clock?: Clock;
  /** Replaces the network for webhook deliveries (oracle: `webhook_client`). */
  webhookTransport?: WebhookTransport;
  /** Default true; the tests drive the dispatcher by hand. */
  startDispatcher?: boolean;
  resolveHost?: HostResolver;
  /** Precomputed Argon2id hash shared by every seed user (keeps the suite fast). */
  seedPasswordHash?: string;
}

export interface CreatedApp {
  app: NestFastifyApplication;
  runtime: Runtime;
}

/** Oracle `create_app`: builds the Nest + Fastify application (not yet initialised or listening). */
export function createApp(settings: Settings, deps: AppDeps = {}): Promise<CreatedApp> {
  return notImplemented(`createApp(${settings.testMode}, ${Object.keys(deps).length})`);
}
