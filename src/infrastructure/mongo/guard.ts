/** Rejects caller-supplied values that could be interpreted as Mongo operators (`$` keys) or dotted paths. */
export class UnsafeMongoInputError extends Error {
  constructor(readonly key: string) {
    super(`unsafe key for MongoDB input: ${key}`);
    this.name = 'UnsafeMongoInputError';
  }
}

export function assertSafeMongoInput(value: unknown): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) assertSafeMongoInput(item);
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key.startsWith('$') || key.includes('.')) throw new UnsafeMongoInputError(key);
    assertSafeMongoInput(child);
  }
}
