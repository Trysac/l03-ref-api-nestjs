import { describe, expect, it } from 'vitest';
import { uuidV7 } from '../../src/infrastructure/mongo/ids';

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('uuidV7', () => {
  it('produces RFC 9562 version-7 strings', () => {
    for (let i = 0; i < 50; i++) expect(uuidV7()).toMatch(UUID_V7);
  });

  it('encodes the millisecond timestamp in the leading 48 bits so ids sort by time', () => {
    const early = uuidV7(1_700_000_000_000);
    const late = uuidV7(1_700_000_000_001);
    expect(early.replaceAll('-', '').slice(0, 12)).toBe((1_700_000_000_000).toString(16).padStart(12, '0'));
    expect(early < late).toBe(true);
  });

  it('is unique across a burst', () => {
    const ids = new Set(Array.from({ length: 10_000 }, () => uuidV7()));
    expect(ids.size).toBe(10_000);
  });
});
