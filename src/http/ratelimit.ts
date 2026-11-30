import { notImplemented } from '../domain/stub';

/** Oracle `ratelimit.Decision`. */
export interface Decision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
}

/** Oracle `ratelimit.RateLimiter`: fixed window per key (spec 3.5). `quota` is mutable for tests. */
export class RateLimiter {
  constructor(
    readonly name: string,
    public quota: number,
    readonly windowSeconds: number = 60,
    readonly now?: () => number,
  ) {}

  hit(key: string): Decision {
    return notImplemented(`RateLimiter.hit(${key})`);
  }

  clear(): void {
    notImplemented('RateLimiter.clear');
  }
}
