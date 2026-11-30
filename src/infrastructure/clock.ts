import type { Clock } from '../application/ports';

/** Oracle `clock.SystemClock`. */
export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

/** Oracle `clock.FixedClock`: frozen at one instant (`AFORO_CLOCK_FIXED`); tests may move it. */
export class FixedClock implements Clock {
  constructor(public instant: Date) {}

  now(): Date {
    return this.instant;
  }
}

/** Oracle `clock.monotonic`: real elapsed seconds; rate limits and webhook retries always use real time. */
export function monotonic(): number {
  return performance.now() / 1000;
}

/** Oracle `clock.unix_seconds`: real wall-clock unix time, for webhook signature timestamps. */
export function unixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
