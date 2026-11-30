import type { Env, Settings } from './config';
import { notImplemented } from './domain/stub';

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

/**
 * Oracle `__main__.main`: parses `--host` / `--port`, refuses test mode on a non-loopback host (exit 2),
 * starts the server with log level `warning`, and returns the exit code.
 */
export function main(argv: readonly string[], deps: CliDeps = {}): Promise<number> {
  return notImplemented(`main(${argv.join(' ')}, ${Object.keys(deps).length})`);
}
