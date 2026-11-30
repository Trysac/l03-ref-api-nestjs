/** Rejects caller-supplied values that could be interpreted as Mongo operators (`$` keys) or dotted paths. */
export class UnsafeMongoInputError extends Error {
  constructor(readonly key: string) {
    super(`unsafe key for MongoDB input: ${key}`);
    this.name = 'UnsafeMongoInputError';
  }
}

export function assertSafeMongoInput(_value: unknown): void {
  throw new Error('not implemented');
}
