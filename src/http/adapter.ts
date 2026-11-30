import type { Body, Context, Reply } from '../application/ports';
import type { Oracle } from '../application/service';
import { notImplemented } from '../domain/stub';

export type Handler = (
  oracle: Oracle,
  ctx: Context,
  body: Body,
  path: Record<string, string>,
) => Reply | Promise<Reply>;

/** Oracle `app.Operation`. */
export interface Operation {
  method: string;
  path: string;
  handler: Handler;
  auth: boolean;
  ipLimit: string | null;
  userLimit: string | null;
  testOnly: boolean;
}

/** Oracle `app.OPERATIONS`: the 45 operations of `/api/v1` plus the test-only ones. */
export function operations(): readonly Operation[] {
  return notImplemented('operations');
}

/** Oracle `app.client_ip`: the peer address, or the right-most untrusted X-Forwarded-For entry behind a trusted proxy. */
export function clientIp(peer: string, forwardedFor: string | null, trusted: readonly string[]): string {
  return notImplemented(`clientIp(${peer}, ${forwardedFor}, ${trusted.length})`);
}

/** Oracle `app.HttpAdapter` (the part the tests call directly). */
export interface HttpAdapter {
  /** Oracle `HttpAdapter._process`: runs one operation (auth, limits, idempotency) without the HTTP layer. */
  processOperation(
    op: Operation,
    ctx: Context,
    body: Uint8Array,
    path: Record<string, string>,
  ): Promise<Reply>;
}
