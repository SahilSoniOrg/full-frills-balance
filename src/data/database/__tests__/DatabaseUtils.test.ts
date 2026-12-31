import type { Database } from '@nozbe/watermelondb';
import { database } from '@/src/data/database/Database';
import { flushDatabasePersistence } from '@/src/data/database/DatabaseUtils';

function mockDb(underlying: unknown): Database {
  return { adapter: { underlyingAdapter: underlying } } as unknown as Database;
}

function lokiAdapterWithSave(saveDatabase: jest.Mock) {
  return {
    constructor: { adapterType: 'loki' },
    _driver: { loki: { saveDatabase } },
  };
}

describe('flushDatabasePersistence', () => {
  test('flushes the real LokiJS database instance cleanly', async () => {
    const underlying = (
      database.adapter as unknown as {
        underlyingAdapter: {
          _driver: { loki: { saveDatabase: (cb: (err?: unknown) => void) => void } };
        };
      }
    ).underlyingAdapter;
    const saveSpy = jest.spyOn(underlying._driver.loki, 'saveDatabase');
    try {
      await expect(flushDatabasePersistence(database)).resolves.toBeUndefined();
      expect(saveSpy).toHaveBeenCalledTimes(1);
    } finally {
      saveSpy.mockRestore();
    }
  });

  test('waits for an already pending throttled LokiJS save and the follow-up save to finish', async () => {
    const underlying = (
      database.adapter as unknown as {
        underlyingAdapter: {
          _driver: {
            loki: {
              throttledSavePending: boolean;
              throttledCallbacks: ((err?: unknown) => void)[];
              saveDatabase: (cb?: (err?: unknown) => void) => void;
              saveDatabaseInternal: (cb?: (err?: unknown) => void) => void;
            };
          };
        };
      }
    ).underlyingAdapter;
    const loki = underlying._driver.loki;
    const callbacks: ((err?: unknown) => void)[] = [];
    const internalSpy = jest.spyOn(loki, 'saveDatabaseInternal').mockImplementation(cb => {
      if (cb) callbacks.push(cb);
    });
    try {
      let flushed = false;
      // Simulate an in-flight autosave that started before returning-device writes committed.
      loki.saveDatabase();
      expect(loki.throttledSavePending).toBe(true);
      expect(callbacks).toHaveLength(1);

      const flushPromise = flushDatabasePersistence(database).then(() => {
        flushed = true;
      });
      // Completing only the stale first save must NOT resolve our flush.
      callbacks[0](undefined);
      await new Promise(resolve => setTimeout(resolve, 10));
      expect(flushed).toBe(false);
      // LokiJS starts a second save to drain queued throttled callbacks.
      expect(callbacks).toHaveLength(2);

      callbacks[1](undefined);
      await flushPromise;
      expect(flushed).toBe(true);
    } finally {
      internalSpy.mockRestore();
    }
  });

  test('rejects when saveDatabase invokes its callback with an Error', async () => {
    const failure = new Error('disk full');
    const saveDatabase = jest.fn(cb => cb(failure));
    await expect(flushDatabasePersistence(mockDb(lokiAdapterWithSave(saveDatabase)))).rejects.toBe(
      failure,
    );
  });

  test('rejects with the underlying IndexedDB error extracted from an error event', async () => {
    const idbError = new Error('QuotaExceededError');
    const saveDatabase = jest.fn(cb => cb({ target: { error: idbError } }));
    await expect(flushDatabasePersistence(mockDb(lokiAdapterWithSave(saveDatabase)))).rejects.toBe(
      idbError,
    );
  });

  test('rejects when saveDatabase invokes its callback with a non-Error truthy value', async () => {
    const saveDatabase = jest.fn(cb => cb({ success: false }));
    await expect(
      flushDatabasePersistence(mockDb(lokiAdapterWithSave(saveDatabase))),
    ).rejects.toThrow('Database persistence failed');
  });

  test('rejects when saveDatabase throws synchronously (e.g. after fatal error)', async () => {
    const saveDatabase = jest.fn(() => {
      throw new Error('Illegal attempt to save Loki database after a fatal error');
    });
    await expect(
      flushDatabasePersistence(mockDb(lokiAdapterWithSave(saveDatabase))),
    ).rejects.toThrow('Illegal attempt to save Loki database after a fatal error');
  });

  test('ignores duplicate failure callbacks from IndexedDB error+abort events', async () => {
    const first = new Error('first failure');
    const saveDatabase = jest.fn(cb => {
      cb(first);
      cb(new Error('second failure'));
    });
    await expect(flushDatabasePersistence(mockDb(lokiAdapterWithSave(saveDatabase)))).rejects.toBe(
      first,
    );
  });

  test('fails closed when a LokiJS adapter has no initialized driver or saveDatabase method', async () => {
    await expect(
      flushDatabasePersistence(mockDb({ constructor: { adapterType: 'loki' } })),
    ).rejects.toThrow('LokiJS persistence is unavailable');
    await expect(
      flushDatabasePersistence(
        mockDb({ constructor: { adapterType: 'loki' }, _driver: { loki: {} } }),
      ),
    ).rejects.toThrow('LokiJS persistence is unavailable');
  });

  test('is a no-op for non-LokiJS adapters (e.g. native SQLite)', async () => {
    await expect(
      flushDatabasePersistence(mockDb({ constructor: { adapterType: 'sqlite' } })),
    ).resolves.toBeUndefined();
  });

  test('preserves `this` binding when calling loki.saveDatabase', async () => {
    const loki = {
      marker: 'ok',
      saveDatabase(cb: (err?: unknown) => void) {
        if (this.marker !== 'ok') {
          cb(new Error('lost this binding'));
          return;
        }
        cb();
      },
    };
    await expect(
      flushDatabasePersistence(mockDb({ constructor: { adapterType: 'loki' }, _driver: { loki } })),
    ).resolves.toBeUndefined();
  });
});
