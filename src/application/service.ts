import { notImplemented } from '../domain/stub';
import type { Body, Clock, Context, HostResolver, Notifier, Reply, TokenIssuer } from './ports';
import type { Store } from './store';

/** Oracle `service._resolve_host`: the default resolver (system DNS). */
export const resolveHost: HostResolver = (host) => notImplemented(`resolveHost(${host})`);

/** Oracle `service.Oracle`: the whole application, state plus one method per operation. */
export class Oracle {
  /** Mutable clock (the tests move `clock.instant`). */
  clock!: Clock & { instant: Date };
  issuer!: TokenIssuer;
  store!: Store;
  /** Test mode switches off the SSRF guard (RN-12 / spec 3.6). Mutable for tests. */
  testMode!: boolean;
  /** Resolver used by the SSRF guard. Mutable for tests. */
  resolveHost!: HostResolver;
  /** Real elapsed seconds used for outbox due times. Mutable for tests. */
  monotonic!: () => number;
  notifier!: Notifier;

  /** Oracle `Oracle.now`: the business clock. */
  now(): Date {
    return notImplemented('Oracle.now');
  }

  /** Oracle `Oracle.get_me`. */
  getMe(ctx: Context): Reply {
    return notImplemented(`Oracle.getMe(${ctx.traceId})`);
  }

  /** Oracle `Oracle.create_booking` (RN-01..RN-06, RN-13). */
  createBooking(ctx: Context, orgId: string, eventId: string, body: Body): Reply {
    return notImplemented(`Oracle.createBooking(${ctx.traceId}, ${orgId}, ${eventId}, ${body.raw.length})`);
  }

  /** Oracle `Oracle.cancel_booking` (RN-06, RN-07). */
  cancelBooking(ctx: Context, orgId: string, bookingId: string): Reply {
    return notImplemented(`Oracle.cancelBooking(${ctx.traceId}, ${orgId}, ${bookingId})`);
  }
}
