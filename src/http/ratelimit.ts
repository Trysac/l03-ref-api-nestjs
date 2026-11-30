import { monotonic } from '../infrastructure/clock';

/** Oracle `ratelimit.Decision`. */
export interface Decision {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetSeconds: number;
  /** `RateLimit-Policy`, `RateLimit` and, when refused, `Retry-After` (spec 3.5). */
  headers: Record<string, string>;
}

/** Oracle `ratelimit.RateLimiter`: fixed window per key (spec 3.5). `quota` is mutable for tests. */
export class RateLimiter {
  private readonly windows = new Map<string, { started: number; used: number }>();

  constructor(
    readonly name: string,
    public quota: number,
    readonly windowSeconds: number = 60,
    readonly now: () => number = monotonic,
  ) {}

  hit(key: string): Decision {
    const current = this.now();
    let window = this.windows.get(key) ?? { started: current, used: 0 };
    if (current - window.started >= this.windowSeconds) window = { started: current, used: 0 };
    const allowed = window.used < this.quota;
    if (allowed) window.used += 1;
    this.windows.set(key, window);
    const resetSeconds = Math.max(1, Math.ceil(this.windowSeconds - (current - window.started)));
    const remaining = Math.max(0, this.quota - window.used);
    const headers: Record<string, string> = {
      'RateLimit-Policy': `"${this.name}";q=${this.quota};w=${this.windowSeconds}`,
      RateLimit: `"${this.name}";r=${remaining};t=${resetSeconds}`,
    };
    if (!allowed) headers['Retry-After'] = String(resetSeconds);
    return { allowed, limit: this.quota, remaining, resetSeconds, headers };
  }

  clear(): void {
    this.windows.clear();
  }
}
