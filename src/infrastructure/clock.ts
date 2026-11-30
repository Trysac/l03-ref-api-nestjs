import type { Clock } from '../application/ports';
import { notImplemented } from '../domain/stub';

/** Oracle `clock.SystemClock`. */
export class SystemClock implements Clock {
  now(): Date {
    return notImplemented('SystemClock.now');
  }
}

/** Oracle `clock.FixedClock`: frozen at one instant (`AFORO_CLOCK_FIXED`); tests may move it. */
export class FixedClock implements Clock {
  constructor(public instant: Date) {}

  now(): Date {
    return notImplemented('FixedClock.now');
  }
}

/** Oracle `clock.monotonic`: real elapsed seconds; rate limits and webhook retries always use real time. */
export function monotonic(): number {
  return notImplemented('monotonic');
}

/** Oracle `clock.unix_seconds`: real wall-clock unix time, for webhook signature timestamps. */
export function unixSeconds(): number {
  return notImplemented('unixSeconds');
}
