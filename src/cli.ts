import { parseArgs } from 'node:util';
import { createApp } from './bootstrap';
import { type Env, isLoopback, type Settings, settingsFromEnv } from './config';

export interface ListenOptions {
  host: string;
  port: number;
  logLevel: string;
  settings: Settings;
}

/** Injection points that replace the oracle's `uvicorn.run` and the slow seed hash in its tests. */
export interface CliDeps {
  env?: Env;
  /** Starts the server; the real one calls `app.listen`. */
  listen?: (options: ListenOptions) => Promise<void>;
  /** Writes to stderr. */
  stderr?: (message: string) => void;
  seedPasswordHash?: string;
}

/** The real listener: builds the app, closes it on SIGTERM/SIGINT and listens on `host:port`. */
async function serve(options: ListenOptions, seedPasswordHash?: string): Promise<void> {
  const { app } = await createApp(options.settings, { seedPasswordHash });
  app.enableShutdownHooks();
  await app.listen(options.port, options.host);
}

/**
 * Oracle `__main__.main`: parses `--host` / `--port`, refuses test mode on a non-loopback host (exit 2),
 * starts the server with log level `warning`, and returns the exit code.
 */
export async function main(argv: readonly string[], deps: CliDeps = {}): Promise<number> {
  const stderr = deps.stderr ?? ((message: string) => process.stderr.write(message));
  const settings = settingsFromEnv(deps.env ?? process.env);
  const { values } = parseArgs({
    args: [...argv],
    options: { host: { type: 'string' }, port: { type: 'string' } },
    strict: true,
  });
  const host = values.host ?? settings.host;
  const port = values.port === undefined ? settings.port : Number.parseInt(values.port, 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    stderr(`aforo: --port must be an integer between 0 and 65535, got ${values.port}\n`);
    return 2;
  }
  if (settings.testMode && !isLoopback(host)) {
    stderr(`aforo: test mode only listens on a loopback address, refusing ${host}\n`);
    return 2;
  }
  const listen = deps.listen ?? ((options: ListenOptions) => serve(options, deps.seedPasswordHash));
  await listen({ host, port, logLevel: 'warning', settings });
  return 0;
}
