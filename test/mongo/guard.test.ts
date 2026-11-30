import { describe, expect, it } from 'vitest';
import { assertSafeMongoInput, UnsafeMongoInputError } from '../../src/infrastructure/mongo/guard';

describe('assertSafeMongoInput (operator injection guard)', () => {
  it('accepts plain scalars and nested plain objects', () => {
    expect(() => assertSafeMongoInput('0190f3a2-7c1d-7e3a-9b1e-2f4a6c8d0e1f')).not.toThrow();
    expect(() => assertSafeMongoInput({ name: 'ana', tags: ['a', 'b'], n: 1 })).not.toThrow();
  });

  it('rejects an object used as a value to smuggle an operator', () => {
    expect(() => assertSafeMongoInput({ $ne: null })).toThrow(UnsafeMongoInputError);
  });

  it('rejects keys starting with $ at any depth', () => {
    expect(() => assertSafeMongoInput({ filter: { nested: { $where: 'sleep(1)' } } })).toThrow(
      UnsafeMongoInputError,
    );
  });

  it('rejects keys containing a dot', () => {
    expect(() => assertSafeMongoInput({ 'user.role': 'owner' })).toThrow(UnsafeMongoInputError);
  });

  it('rejects an operator hidden inside an array', () => {
    expect(() => assertSafeMongoInput([{ $gt: '' }])).toThrow(UnsafeMongoInputError);
  });
});
