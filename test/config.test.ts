import { describe, expect, it } from 'vitest';
import { isLoopback, settingsFromEnv } from '../src/config';

describe('settingsFromEnv', () => {
  it('honours the fixed clock only in test mode', () => {
    expect(
      settingsFromEnv({ AFORO_TEST_MODE: 'true', AFORO_CLOCK_FIXED: '2027-03-01T12:00:00Z' }).clockFixed,
    ).toEqual(new Date('2027-03-01T12:00:00Z'));
    expect(
      settingsFromEnv({ AFORO_TEST_MODE: 'false', AFORO_CLOCK_FIXED: '2027-03-01T12:00:00Z' }).clockFixed,
    ).toBeNull();
  });

  it('defaults to loopback 20380 and parses trusted proxies', () => {
    const s = settingsFromEnv({ AFORO_TRUSTED_PROXIES: ' 10.0.0.1, ,10.0.0.2' });
    expect([s.host, s.port, s.testMode]).toEqual(['127.0.0.1', 20380, false]);
    expect(s.trustedProxies).toEqual(['10.0.0.1', '10.0.0.2']);
  });

  it('recognises loopback hosts', () => {
    expect(['127.0.0.1', '::1', 'localhost', '127.4.5.6'].every(isLoopback)).toBe(true);
    expect(isLoopback('0.0.0.0')).toBe(false);
  });
});
