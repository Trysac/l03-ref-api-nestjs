import { MongoClient } from 'mongodb';
import { MongoMemoryReplSet } from 'mongodb-memory-server';

export const MONGO_BINARY_VERSION = '8.0.4';

export interface ReplSetHandle {
  readonly uri: string;
  readonly stop: () => Promise<void>;
}

export type ReplSetStart =
  | { readonly ok: true; readonly handle: ReplSetHandle }
  | { readonly ok: false; readonly reason: string };

/**
 * Starts a single-node replica set on a real mongod (ADR 0004). Never fakes the server: when the
 * binary cannot start, the caller skips its suite and the reason is printed.
 */
export async function startReplSet(): Promise<ReplSetStart> {
  try {
    const set = await MongoMemoryReplSet.create({
      replSet: { count: 1, storageEngine: 'wiredTiger' },
      binary: { version: MONGO_BINARY_VERSION },
    });
    return {
      ok: true,
      handle: {
        uri: set.getUri(),
        stop: async () => {
          await set.stop();
        },
      },
    };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(`[mongo] real mongod ${MONGO_BINARY_VERSION} unavailable, suite skipped: ${reason}`);
    return { ok: false, reason };
  }
}

export async function connect(uri: string): Promise<MongoClient> {
  const client = new MongoClient(uri);
  await client.connect();
  return client;
}
