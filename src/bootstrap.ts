import { readFileSync } from 'node:fs';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify';
import type { Clock, HostResolver } from './application/ports';
import { Oracle } from './application/service';
import type { Settings } from './config';
import { HttpAdapter } from './http/adapter';
import { negotiate } from './http/i18n';
import { ProblemCatalog } from './http/problems';
import { RateLimiter } from './http/ratelimit';
import { HttpServer } from './http/server';
import { FixedClock, SystemClock } from './infrastructure/clock';
import { openapi, problems, SchemaValidator, seed } from './infrastructure/contract';
import { Dispatcher, type WebhookTransport } from './infrastructure/dispatcher';
import { PasswordHasher, SecretBox, Signer, TokenIssuer } from './infrastructure/security';

/** Oracle `app.Runtime`: what `app.state.runtime` exposed to the tests. */
export interface Runtime {
  settings: Settings;
  oracle: Oracle;
  catalog: ProblemCatalog;
  validator: SchemaValidator;
  dispatcher: Dispatcher;
  /** Per-user limiter (120 per 60 s); `quota` is mutable. */
  userLimiter: RateLimiter;
  ipLimiters: Record<string, RateLimiter>;
  opLimiters: Record<string, RateLimiter>;
  adapter: HttpAdapter;
  server: HttpServer;
  startDispatcher: boolean;
  openapiDocument: Record<string, unknown>;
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

/** The Nest root module: the HTTP surface lives on the Fastify instance (see `HttpServer`). */
@Module({})
class AppModule {}

/** Long enough for the wildcard parameter of any path (the Fastify default is 100 characters). */
const MAX_PARAM_LENGTH = 64 * 1024;

/** Oracle `create_app`: builds the Nest + Fastify application (not yet initialised or listening). */
export async function createApp(settings: Settings, deps: AppDeps = {}): Promise<CreatedApp> {
  const clock = deps.clock ?? (settings.clockFixed ? new FixedClock(settings.clockFixed) : new SystemClock());
  const catalog = new ProblemCatalog(problems());
  const seedData = seed();
  const hasher = new PasswordHasher();
  const defaults = seedData.defaults as { password: string };
  const passwordHash = deps.seedPasswordHash ?? (await hasher.hash(defaults.password));
  const pem = settings.jwtPrivateKeyFile ? readFileSync(settings.jwtPrivateKeyFile, 'utf8') : undefined;
  const oracle = new Oracle({
    clock,
    issuer: new TokenIssuer(pem),
    hasher,
    signer: new Signer(),
    box: new SecretBox(settings.webhookSecretKey),
    seed: seedData,
    seedPasswordHash: passwordHash,
    renderProblem: catalog.render,
    problemLanguage: (ctx) => negotiate(ctx.header('accept-language')),
    testMode: settings.testMode,
    resolveHost: deps.resolveHost,
  });
  const dispatcher = new Dispatcher(oracle, deps.webhookTransport);
  oracle.notifier = dispatcher;
  oracle.monotonic = () => dispatcher.monotonic();
  const startDispatcher = deps.startDispatcher ?? true;
  const partial = {
    settings,
    oracle,
    catalog,
    validator: new SchemaValidator(),
    dispatcher,
    userLimiter: new RateLimiter('user', 120),
    ipLimiters: {
      login: new RateLimiter('login', 10),
      register: new RateLimiter('register', 10),
      refresh: new RateLimiter('refresh', 30),
    },
    opLimiters: { invite: new RateLimiter('invite', 20, 600) },
    startDispatcher,
    openapiDocument: openapi(),
  };
  const adapter = new HttpAdapter(partial);
  const server = new HttpServer({ ...partial, adapter });
  const runtime: Runtime = { ...partial, adapter, server };

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({ routerOptions: { maxParamLength: MAX_PARAM_LENGTH } }),
    { bodyParser: false, logger: false },
  );
  const fastify = app.getHttpAdapter().getInstance();
  server.register(fastify);
  fastify.addHook('onReady', async () => {
    if (startDispatcher) dispatcher.start();
  });
  fastify.addHook('onClose', async () => {
    await dispatcher.stop();
  });
  return { app, runtime };
}
