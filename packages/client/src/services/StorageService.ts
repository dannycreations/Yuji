import { Context, Effect, Layer } from 'effect';
import { openDB } from 'idb';

import { toThreadMetadata } from '@yuji/client/helpers/ThreadHelper';

import type { IDBPDatabase } from 'idb';
import type { AppStoreState, Thread, ThreadHeader, ThreadMessage, ThreadMetadata } from '@yuji/client/app/Schema';

export type ThreadCursor = readonly [updatedAt: number, id: string];

export interface MessageChanges {
  readonly headerPatch?: Partial<ThreadHeader>;
  readonly upsert?: ReadonlyArray<ThreadMessage>;
  readonly deleteIds?: ReadonlyArray<string>;
}

export interface StorageService {
  readonly getMetadata: () => Effect.Effect<AppStoreState | null, Error>;
  readonly saveMetadata: (metadata: AppStoreState) => Effect.Effect<void, Error>;

  readonly getThreadsMetadata: (options?: { lastKey?: ThreadCursor; limit?: number }) => Effect.Effect<ReadonlyArray<ThreadMetadata>, Error>;
  readonly getAllThreadsMetadata: () => Effect.Effect<ReadonlyArray<ThreadMetadata>, Error>;
  readonly searchThreads: (query: string, options?: { limit?: number }) => Effect.Effect<ReadonlyArray<ThreadMetadata>, Error>;
  readonly getThread: (id: string) => Effect.Effect<Thread | null, Error>;
  readonly getThreads: (ids: ReadonlyArray<string>) => Effect.Effect<Record<string, Thread>, Error>;
  readonly getThreadHeader: (id: string) => Effect.Effect<ThreadHeader | null, Error>;
  readonly saveThread: (thread: ThreadHeader | Thread) => Effect.Effect<void, Error>;
  readonly saveThreadWithMessages: (thread: Thread) => Effect.Effect<void, Error>;
  readonly saveThreadsWithMessages: (threads: ReadonlyArray<Thread>) => Effect.Effect<void, Error>;
  readonly patchThread: (id: string, patch: Partial<ThreadHeader>) => Effect.Effect<void, Error>;
  readonly deleteThreads: (ids: ReadonlyArray<string>) => Effect.Effect<void, Error>;

  readonly saveMessages: (threadId: string, messages: ReadonlyArray<ThreadMessage>) => Effect.Effect<void, Error>;
  readonly applyMessageChanges: (threadId: string, changes: MessageChanges) => Effect.Effect<void, Error>;
  readonly deleteDatabase: () => Effect.Effect<void, Error>;
}

export const StorageService = Context.Service<StorageService>('@services/StorageService');

const DB_NAME = 'yuji-db';
const DB_VERSION = 2;

const STORES = {
  METADATA: 'metadata',
  THREADS: 'threads',
  MESSAGES: 'messages',
} as const;

type StoredThreadMessage = ThreadMessage & { threadId?: string };

const toError = (error: unknown): Error => (error instanceof Error ? error : new Error(String(error)));

const tryStorage = <A>(operation: () => Promise<A>): Effect.Effect<A, Error> =>
  Effect.tryPromise({
    try: operation,
    catch: toError,
  });

const threadMessagesRange = (threadId: string): IDBKeyRange => IDBKeyRange.bound([threadId, ''], [threadId, '\uffff']);

const stripMessages = (thread: ThreadHeader | Thread): ThreadHeader => {
  if (!('messages' in thread)) {
    return thread;
  }
  const { messages: _, ...header } = thread;
  return header;
};

const buildThread = (header: ThreadHeader, messages: ReadonlyArray<StoredThreadMessage>): Thread => {
  const messagesRecord: Record<string, ThreadMessage> = {};
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    delete m.threadId;
    messagesRecord[m.id] = m;
  }
  return { ...header, messages: messagesRecord };
};

export const StorageServiceLive = Layer.effect(
  StorageService,
  Effect.sync(() => {
    let cachedDB: IDBPDatabase | null = null;
    let openingDB: Promise<IDBPDatabase> | null = null;

    const getDB: Effect.Effect<IDBPDatabase, Error> = Effect.suspend(() => {
      if (cachedDB) {
        return Effect.succeed(cachedDB);
      }

      if (!openingDB) {
        openingDB = openDB(DB_NAME, DB_VERSION, {
          upgrade(db, oldVersion, _newVersion, tx) {
            if (oldVersion < 1) {
              db.createObjectStore(STORES.METADATA, { keyPath: 'id' });

              const threadStore = db.createObjectStore(STORES.THREADS, { keyPath: 'id' });
              threadStore.createIndex('updatedAt_id', ['updatedAt', 'id']);

              db.createObjectStore(STORES.MESSAGES, { keyPath: ['threadId', 'id'] });
              return;
            }

            if (oldVersion < 2) {
              const threadStore = tx.objectStore(STORES.THREADS);
              if (threadStore.indexNames.contains('title')) {
                threadStore.deleteIndex('title');
              }
              if (threadStore.indexNames.contains('updatedAt')) {
                threadStore.deleteIndex('updatedAt');
              }
              if (!threadStore.indexNames.contains('updatedAt_id')) {
                threadStore.createIndex('updatedAt_id', ['updatedAt', 'id']);
              }

              const messageStore = tx.objectStore(STORES.MESSAGES);
              if (messageStore.indexNames.contains('threadId_parentId')) {
                messageStore.deleteIndex('threadId_parentId');
              }
              if (messageStore.indexNames.contains('threadId_timestamp')) {
                messageStore.deleteIndex('threadId_timestamp');
              }
            }
          },
        }).then(
          (db) => {
            cachedDB = db;
            return db;
          },
          (error) => {
            openingDB = null;
            throw error;
          },
        );
      }

      return tryStorage(() => openingDB!);
    });

    const saveThreadsBatch = (threads: ReadonlyArray<Thread>) =>
      threads.length === 0
        ? Effect.void
        : Effect.gen(function* () {
            const db = yield* getDB;
            yield* tryStorage(async () => {
              const tx = db.transaction([STORES.THREADS, STORES.MESSAGES], 'readwrite');
              const threadStore = tx.objectStore(STORES.THREADS);
              const messageStore = tx.objectStore(STORES.MESSAGES);

              for (const thread of threads) {
                threadStore.put(stripMessages(thread));
                const messages = thread.messages;
                for (const id in messages) {
                  if (Object.hasOwn(messages, id)) {
                    messageStore.put({ ...messages[id], threadId: thread.id });
                  }
                }
              }

              await tx.done;
            });
          });

    return StorageService.of({
      getMetadata: () =>
        Effect.gen(function* () {
          const db = yield* getDB;
          const metadata = yield* tryStorage(() => db.get(STORES.METADATA, 'current'));
          if (!metadata) {
            return null;
          }
          delete (metadata as { id?: string }).id;
          return metadata as AppStoreState;
        }),

      saveMetadata: (metadata) =>
        Effect.gen(function* () {
          const db = yield* getDB;
          yield* tryStorage(() => db.put(STORES.METADATA, { ...metadata, id: 'current' }));
        }),

      getThreadsMetadata: (options) =>
        Effect.gen(function* () {
          const db = yield* getDB;
          const limit = options?.limit ?? 50;
          const lastKey = options?.lastKey;

          return yield* tryStorage(async () => {
            const tx = db.transaction(STORES.THREADS, 'readonly');
            const index = tx.store.index('updatedAt_id');
            const range = lastKey !== undefined ? IDBKeyRange.upperBound([lastKey[0], lastKey[1]], true) : null;
            const results: ThreadMetadata[] = [];

            let cursor = await index.openCursor(range, 'prev');
            while (cursor && results.length < limit) {
              results.push(toThreadMetadata(cursor.value as ThreadHeader));
              cursor = await cursor.continue();
            }

            return results;
          });
        }),

      getAllThreadsMetadata: () =>
        Effect.gen(function* () {
          const db = yield* getDB;
          return yield* tryStorage(async () => {
            const allThreads = (await db.getAll(STORES.THREADS)) as ThreadHeader[];
            return allThreads.map(toThreadMetadata);
          });
        }),

      searchThreads: (query, options) => {
        const normalizedQuery = query.trim().toLowerCase();
        if (!normalizedQuery) {
          return Effect.succeed([]);
        }

        const limit = options?.limit ?? 50;
        return Effect.gen(function* () {
          const db = yield* getDB;
          return yield* tryStorage(async () => {
            const allThreads = (await db.getAll(STORES.THREADS)) as ThreadHeader[];
            const matches: ThreadMetadata[] = [];

            for (let i = 0; i < allThreads.length; i++) {
              const thread = allThreads[i];
              if (thread.title.toLowerCase().includes(normalizedQuery)) {
                matches.push(toThreadMetadata(thread));
              }
            }

            matches.sort((a, b) => b.updatedAt - a.updatedAt);
            return matches.length > limit ? matches.slice(0, limit) : matches;
          });
        });
      },

      getThread: (id) =>
        Effect.gen(function* () {
          const db = yield* getDB;
          return yield* tryStorage(async () => {
            const tx = db.transaction([STORES.THREADS, STORES.MESSAGES], 'readonly');
            const [thread, messages] = await Promise.all([
              tx.objectStore(STORES.THREADS).get(id),
              tx.objectStore(STORES.MESSAGES).getAll(threadMessagesRange(id)),
            ]);
            if (!thread) {
              return null;
            }
            return buildThread(thread as ThreadHeader, messages as StoredThreadMessage[]);
          });
        }),

      getThreads: (ids) =>
        ids.length === 0
          ? Effect.succeed({})
          : Effect.gen(function* () {
              const db = yield* getDB;
              return yield* tryStorage(async () => {
                const tx = db.transaction([STORES.THREADS, STORES.MESSAGES], 'readonly');
                const threadStore = tx.objectStore(STORES.THREADS);
                const messageStore = tx.objectStore(STORES.MESSAGES);
                const entries = await Promise.all(
                  ids.map(async (id) => {
                    const [thread, messages] = await Promise.all([threadStore.get(id), messageStore.getAll(threadMessagesRange(id))]);
                    return thread ? ([id, buildThread(thread as ThreadHeader, messages as StoredThreadMessage[])] as const) : null;
                  }),
                );

                const result: Record<string, Thread> = {};
                for (const entry of entries) {
                  if (entry) {
                    result[entry[0]] = entry[1];
                  }
                }
                return result;
              });
            }),

      getThreadHeader: (id) =>
        Effect.gen(function* () {
          const db = yield* getDB;
          const header = yield* tryStorage(() => db.get(STORES.THREADS, id));
          return (header as ThreadHeader | undefined) ?? null;
        }),

      saveThread: (thread) =>
        Effect.gen(function* () {
          const db = yield* getDB;
          yield* tryStorage(() => db.put(STORES.THREADS, stripMessages(thread)));
        }),

      saveThreadWithMessages: (thread) => saveThreadsBatch([thread]),

      saveThreadsWithMessages: saveThreadsBatch,

      patchThread: (id, patch) =>
        Effect.gen(function* () {
          const db = yield* getDB;
          yield* tryStorage(async () => {
            const tx = db.transaction(STORES.THREADS, 'readwrite');
            const existing = await tx.store.get(id);
            if (existing) {
              tx.store.put({ ...existing, ...patch });
            }
            await tx.done;
          });
        }),

      deleteThreads: (ids) =>
        ids.length === 0
          ? Effect.void
          : Effect.gen(function* () {
              const db = yield* getDB;
              yield* tryStorage(async () => {
                const tx = db.transaction([STORES.THREADS, STORES.MESSAGES], 'readwrite');
                const threadStore = tx.objectStore(STORES.THREADS);
                const messageStore = tx.objectStore(STORES.MESSAGES);

                for (const id of ids) {
                  threadStore.delete(id);
                  messageStore.delete(threadMessagesRange(id));
                }
                await tx.done;
              });
            }),

      saveMessages: (threadId, messages) =>
        messages.length === 0
          ? Effect.void
          : Effect.gen(function* () {
              const db = yield* getDB;
              yield* tryStorage(async () => {
                const tx = db.transaction(STORES.MESSAGES, 'readwrite');
                const store = tx.store;
                for (const m of messages) {
                  store.put({ ...m, threadId });
                }
                await tx.done;
              });
            }),

      applyMessageChanges: (threadId, changes) => {
        const hasUpsert = !!changes.upsert && changes.upsert.length > 0;
        const hasDeletes = !!changes.deleteIds && changes.deleteIds.length > 0;
        const hasPatch = !!changes.headerPatch;
        if (!hasPatch && !hasUpsert && !hasDeletes) {
          return Effect.void;
        }

        return Effect.gen(function* () {
          const db = yield* getDB;
          yield* tryStorage(async () => {
            const stores = hasPatch ? [STORES.THREADS, STORES.MESSAGES] : [STORES.MESSAGES];
            const tx = db.transaction(stores, 'readwrite');

            const messageStore = tx.objectStore(STORES.MESSAGES);
            if (hasUpsert) {
              for (const m of changes.upsert!) {
                messageStore.put({ ...m, threadId });
              }
            }
            if (hasDeletes) {
              for (const id of changes.deleteIds!) {
                messageStore.delete([threadId, id]);
              }
            }

            if (hasPatch) {
              const threadStore = tx.objectStore(STORES.THREADS);
              const existing = await threadStore.get(threadId);
              if (existing) {
                threadStore.put({ ...existing, ...changes.headerPatch });
              }
            }

            await tx.done;
          });
        });
      },

      deleteDatabase: () =>
        Effect.callback<void>((resume) => {
          const request = indexedDB.deleteDatabase(DB_NAME);
          // Resolution never arrives when another tab still holds the database open.
          const timeout = setTimeout(() => resume(Effect.void), 2000);
          const settle = () => {
            clearTimeout(timeout);
            resume(Effect.void);
          };

          request.onsuccess = settle;
          request.onerror = settle;
          request.onblocked = settle;
        }).pipe(Effect.tap(() => Effect.sync(() => window.location.reload()))),
    });
  }),
);
