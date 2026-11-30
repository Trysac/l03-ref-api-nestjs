import { describe, expect, it } from 'vitest';
import { SEED, useApi } from '../support/harness';

describe('smoke', () => {
  const suite = useApi();

  it('test_reset_restores_seed_fingerprint', async () => {
    const response = await suite.api.get('/__test__/fingerprint');
    expect(response.status).toBe(200);
    expect(response.json()).toEqual(SEED.fingerprint);
  });
});
