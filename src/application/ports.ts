import { type FieldError, ProblemError } from './errors';

/** Oracle `ports.Clock`: business notion of now. */
export interface Clock {
  now(): Date;
}

/** Oracle `ports.Validator`: validates an instance against a component schema of the contract. */
export interface Validator {
  errors(name: string, instance: unknown): FieldError[];
}

/** Oracle `ports.Notifier`: wakes the webhook dispatcher. */
export interface Notifier {
  wake(): void;
}

/** Oracle `ports.NullNotifier`. */
export class NullNotifier implements Notifier {
  wake(): void {}
}

/** Oracle `ports.Reply`: what a use case answers; the HTTP adapter serializes it. */
export interface Reply {
  status: number;
  body?: unknown;
  headers: Record<string, string>;
  raw?: Uint8Array | null;
  mediaType?: string;
}

/** Oracle `ports.Body`: lazily parsed request body so precedence (400 before 428/412 before 422) is kept. */
export class Body {
  private parsed: unknown = null;
  private done = false;

  constructor(
    readonly raw: Uint8Array,
    readonly validator: Validator,
  ) {}

  /** The parsed JSON, or `400 malformed-request`. */
  json(): unknown {
    if (!this.done) {
      try {
        this.parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(this.raw));
      } catch {
        throw new ProblemError('malformed-request', 'Body is not valid JSON');
      }
      this.done = true;
    }
    return this.parsed;
  }

  /** The body validated against a component schema, or `422 validation-failed`. */
  validated(schema: string): Record<string, unknown> {
    const data = this.json();
    const errors = this.validator.errors(schema, data);
    if (errors.length > 0) throw new ProblemError('validation-failed', null, errors);
    return data as Record<string, unknown>;
  }
}

export interface ContextInit {
  traceId: string;
  userId?: string | null;
  query?: Readonly<Record<string, string>>;
  headers?: Readonly<Record<string, string>>;
  clientIp?: string;
  path?: string;
}

/** Oracle `ports.Context`: per-request facts the use cases need (header names are lower-case). */
export class Context {
  readonly traceId: string;
  userId: string | null;
  readonly query: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly clientIp: string;
  readonly path: string;

  constructor(init: ContextInit) {
    this.traceId = init.traceId;
    this.userId = init.userId ?? null;
    this.query = init.query ?? {};
    this.headers = init.headers ?? {};
    this.clientIp = init.clientIp ?? 'unknown';
    this.path = init.path ?? '';
  }

  /** Case-insensitive header lookup. */
  header(name: string): string | null {
    return this.headers[name.toLowerCase()] ?? null;
  }
}

/** Oracle `ports.TokenIssuer`. */
export interface TokenIssuer {
  kid: string;
  issue(userId: string, now: Date): string;
  verify(token: string, now: Date): string | null;
  jwks(): { keys: Array<Record<string, unknown>> };
}

/** Oracle `ports.PasswordHasher`. */
export interface PasswordHasher {
  hash(password: string): Promise<string>;
  verify(passwordHash: string, password: string): Promise<boolean>;
}

/** Oracle `ports.Signer`. */
export interface Signer {
  sign(payload: Uint8Array): string;
  verify(token: string): Uint8Array | null;
}

/** Oracle `ports.SecretBox`. */
export interface SecretBox {
  seal(secret: string): Uint8Array;
  open(sealed: Uint8Array): string;
}

/** Oracle `ports.ProblemRenderer`. */
export type ProblemRenderer = (error: ProblemError, ctx: Context) => Record<string, unknown>;

/** Oracle `ports.HostResolver`: resolves a host name to its addresses (rejects when unknown). */
export type HostResolver = (host: string) => Promise<string[]>;
