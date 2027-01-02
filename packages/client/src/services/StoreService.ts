import { Context, Effect, Layer, Result } from 'effect';

import { DEFAULT_SETTINGS } from '@yuji/client/app/Constant';
import { ensureAgentCapableMode, ensureValidMode, hasKeys } from '@yuji/client/helpers/ThreadHelper';
import { StorageService } from '@yuji/client/services/StorageService';
import { formatError, randomId } from '@yuji/client/utilities/CommonUtil';

import type {
  AppRuntimeState,
  AppStoreState,
  ConfirmOptions,
  GlobalSetting,
  Mode,
  NotificationType,
  Thread,
  ThreadHeader,
  ThreadMessage,
  ThreadMetadata,
} from '@yuji/client/app/Schema';
import type { ThreadCursor } from '@yuji/client/services/StorageService';

export interface StoreService {
  readonly getSnapshot: () => AppRuntimeState;
  readonly update: (f: (state: AppRuntimeState) => AppRuntimeState) => Effect.Effect<void, never>;
  readonly setActiveThread: (threadOrId: Thread | string | null) => Effect.Effect<void, never>;
  readonly updateSetting: (updates: Partial<GlobalSetting>) => Effect.Effect<void, never>;
  readonly toggle: (key: keyof Pick<AppRuntimeState, 'isSidebarOpen' | 'isSettingOpen'>) => Effect.Effect<void, never>;
  readonly togglePin: (threadId: string) => Effect.Effect<void, never>;
  readonly toggleArchive: (threadId: string) => Effect.Effect<void, Error>;
  readonly setConfirm: (options: ConfirmOptions) => Effect.Effect<void, never>;
  readonly cancelConfirm: () => Effect.Effect<void, never>;
  readonly executeConfirm: (id: string) => Effect.Effect<void, never>;
  readonly notify: (type: NotificationType, message: string) => Effect.Effect<void, never>;
  readonly clearNotification: (id: string) => Effect.Effect<void, never>;
  readonly loadMessages: (threadId: string) => Effect.Effect<void, never>;
  readonly loadMoreThreads: () => Effect.Effect<void, never>;
  readonly loadAllThreads: () => Effect.Effect<void, never>;
  readonly searchThreads: (query: string) => Effect.Effect<void, never>;
  readonly deleteDatabase: () => Effect.Effect<void, Error>;
  readonly subscribe: (onStoreChange: () => void) => () => void;
  readonly getThread: (id: string) => Effect.Effect<Thread | null, Error>;
  readonly getThreads: (ids: ReadonlyArray<string>) => Effect.Effect<Record<string, Thread>, Error>;
  readonly getThreadHeader: (id: string) => Effect.Effect<ThreadHeader | null, Error>;
}

export const StoreService = Context.Service<StoreService>('@services/StoreService');

const MAX_NOTIFICATIONS = 5;
const THREAD_PAGE_SIZE = 30;

const createNotification = (
  type: NotificationType,
  message: string,
  existing: AppRuntimeState['notifications'],
): AppRuntimeState['notifications'] => {
  const isSame = (n: AppRuntimeState['notifications'][number]) => n.type === type && n.message === message;
  const head = existing[0];

  // Returning the existing array keeps the original id and timestamp, so an
  // identical notification does not restart its auto-dismiss timer.
  if (head && isSame(head)) {
    return existing;
  }

  const incoming: AppRuntimeState['notifications'][number] = { id: randomId(8), type, message, timestamp: Date.now() };

  return [incoming, ...existing.filter((n) => !isSame(n))].slice(0, MAX_NOTIFICATIONS);
};

const isMetadataEqual = (a: AppRuntimeState, b: AppRuntimeState): boolean =>
  a.activeThreadId === b.activeThreadId &&
  a.settings === b.settings &&
  a.availableModels === b.availableModels &&
  a.availableTools === b.availableTools &&
  a.pinnedThreadIds === b.pinnedThreadIds &&
  a.backgroundThreadIds === b.backgroundThreadIds;

const toAppStoreState = (s: AppRuntimeState): AppStoreState => ({
  activeThreadId: s.activeThreadId,
  settings: s.settings,
  availableModels: s.availableModels,
  availableTools: s.availableTools,
  pinnedThreadIds: s.pinnedThreadIds,
  backgroundThreadIds: s.backgroundThreadIds,
});

const withStreamingContent = (thread: Thread, streamingContent: AppRuntimeState['streamingContent']): Thread => {
  let messages: Record<string, ThreadMessage> | undefined;
  for (const messageId in streamingContent) {
    if (!Object.hasOwn(streamingContent, messageId)) {
      continue;
    }
    const existing = thread.messages[messageId];
    if (existing && existing.content !== streamingContent[messageId]) {
      messages ??= { ...thread.messages };
      messages[messageId] = { ...existing, content: streamingContent[messageId] };
    }
  }
  return messages ? { ...thread, messages } : thread;
};

const INITIAL_STATE: AppRuntimeState = {
  threads: {},
  activeThreadId: null,
  activeThread: null,
  streamingContent: {},
  settings: DEFAULT_SETTINGS,
  availableModels: [],
  availableTools: [],
  isSidebarOpen: typeof window !== 'undefined' ? window.innerWidth > 768 : true,
  isSettingOpen: false,
  confirm: {
    isOpen: false,
    title: '',
    message: '',
  },
  notifications: [],
  pinnedThreadIds: [],
  backgroundThreadIds: [],
  initializationError: undefined,
};

const withValidMode = <T extends { mode?: string | null }>(item: T): T & { mode: Mode } => ({
  ...item,
  mode: ensureValidMode(item.mode),
});

const withSettingsModel = (settings: GlobalSetting, model?: string): GlobalSetting =>
  model && model !== settings.model ? { ...settings, model } : settings;

const OnConfirmStore = new Map<string, () => void>();

export const StoreServiceLive = Layer.effect(
  StoreService,
  Effect.gen(function* () {
    const storage = yield* StorageService;

    const loadState = Effect.gen(function* () {
      const result = yield* Effect.all({
        metadata: storage.getMetadata(),
        threadHeaders: storage.getThreadsMetadata({ limit: THREAD_PAGE_SIZE }),
      }).pipe(Effect.timeout('5 seconds'), Effect.sandbox, Effect.result);

      if (Result.isFailure(result)) {
        const err = formatError(result.failure);
        yield* Effect.logError('Database initialization failed:', err);
        return {
          state: { ...INITIAL_STATE, initializationError: err },
          oldestCursor: null as ThreadCursor | null,
          hasMoreThreads: false,
        };
      }

      const { metadata, threadHeaders } = result.success;
      const lastHeader = threadHeaders.length > 0 ? threadHeaders[threadHeaders.length - 1] : undefined;
      const oldestCursor: ThreadCursor | null = lastHeader ? [lastHeader.updatedAt, lastHeader.id] : null;
      const hasMoreThreads = threadHeaders.length >= THREAD_PAGE_SIZE;
      const threads = Object.fromEntries(threadHeaders.map((h) => [h.id, withValidMode(h)]));

      if (!metadata) {
        return { state: { ...INITIAL_STATE, threads }, oldestCursor, hasMoreThreads };
      }

      const { activeThreadId, settings } = metadata;
      const baseSettings = withValidMode({ ...DEFAULT_SETTINGS, ...settings });

      const activeThread = activeThreadId ? yield* storage.getThread(activeThreadId).pipe(Effect.catch(() => Effect.succeed(null))) : null;

      return {
        state: {
          ...INITIAL_STATE,
          ...metadata,
          activeThreadId: activeThread ? activeThreadId : null,
          settings: withSettingsModel(baseSettings, activeThread?.general.model),
          activeThread: activeThread ? withValidMode(activeThread) : null,
          threads,
        },
        oldestCursor,
        hasMoreThreads,
      };
    });

    const loaded = yield* loadState;
    let currentState: AppRuntimeState = loaded.state;
    let oldestCursor: ThreadCursor | null = loaded.oldestCursor;
    let hasMoreThreads = loaded.hasMoreThreads;
    let isLoadingMore = false;
    let allThreadsLoaded = !loaded.hasMoreThreads;
    let isLoadingAll = false;

    const listeners = new Set<() => void>();
    const subscribe = (onStoreChange: () => void) => {
      listeners.add(onStoreChange);
      return () => {
        listeners.delete(onStoreChange);
      };
    };

    let pendingMetadata: AppStoreState | null = null;
    let isSavingMetadata = false;

    const flushMetadata: Effect.Effect<void, never> = Effect.gen(function* () {
      while (true) {
        const meta = pendingMetadata;
        if (meta === null) {
          isSavingMetadata = false;
          return;
        }
        pendingMetadata = null;
        yield* storage.saveMetadata(meta).pipe(Effect.catch((err) => Effect.logError('Failed to save metadata:', formatError(err))));
      }
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          isSavingMetadata = false;
        }),
      ),
    );

    const update = (f: (state: AppRuntimeState) => AppRuntimeState): Effect.Effect<void, never> =>
      Effect.gen(function* () {
        let next = f(currentState);
        if (Object.is(next, currentState)) {
          return;
        }

        // Agent mode needs tools to run, so it is unavailable until some are discovered.
        const mode = ensureAgentCapableMode(next.settings.mode, next.availableTools);
        if (mode !== next.settings.mode) {
          next = { ...next, settings: { ...next.settings, mode } };
        }

        const metaChanged = !isMetadataEqual(currentState, next);
        currentState = next;

        if (metaChanged) {
          pendingMetadata = toAppStoreState(next);
        }

        for (const listener of listeners) {
          listener();
        }

        if (metaChanged && !isSavingMetadata) {
          isSavingMetadata = true;
          yield* Effect.forkDetach(flushMetadata);
        }
      });

    const mergeMissingThreads = (incoming: ReadonlyArray<ThreadMetadata>) =>
      update((s) => {
        let nextThreads: Record<string, ThreadMetadata> | undefined;
        for (const t of incoming) {
          if (!Object.hasOwn(s.threads, t.id)) {
            nextThreads ??= { ...s.threads };
            nextThreads[t.id] = withValidMode(t);
          }
        }
        return nextThreads ? { ...s, threads: nextThreads } : s;
      });

    const getSnapshot = () => currentState;

    return StoreService.of({
      getSnapshot,
      update,
      subscribe,
      getThread: (id) =>
        Effect.gen(function* () {
          if (currentState.activeThreadId === id && currentState.activeThread?.id === id) {
            return withStreamingContent(currentState.activeThread, currentState.streamingContent);
          }
          const thread = yield* storage.getThread(id);
          if (thread && currentState.activeThreadId === id && currentState.activeThread?.id !== id) {
            yield* update((s) => (s.activeThreadId === id && s.activeThread?.id !== id ? { ...s, activeThread: thread } : s));
          }
          return thread ? withStreamingContent(thread, currentState.streamingContent) : null;
        }),
      getThreads: (ids) =>
        Effect.gen(function* () {
          if (ids.length === 0) {
            return {};
          }

          const result: Record<string, Thread> = {};
          const missingIds: string[] = [];
          const active = currentState.activeThread;

          for (const id of ids) {
            if (active?.id === id) {
              result[id] = withStreamingContent(active, currentState.streamingContent);
            } else {
              missingIds.push(id);
            }
          }

          if (missingIds.length > 0) {
            const loadedThreads = yield* storage.getThreads(missingIds);
            for (const id in loadedThreads) {
              if (Object.hasOwn(loadedThreads, id)) {
                result[id] = withStreamingContent(loadedThreads[id], currentState.streamingContent);
              }
            }
          }

          return result;
        }),
      getThreadHeader: (id) =>
        Effect.gen(function* () {
          if (currentState.activeThreadId === id && currentState.activeThread?.id === id) {
            return currentState.activeThread;
          }
          return yield* storage.getThreadHeader(id);
        }),
      setActiveThread: (activeThreadOrId) =>
        update((s) => {
          if (!activeThreadOrId) {
            return s.activeThreadId === null && s.activeThread === null ? s : { ...s, activeThreadId: null, activeThread: null };
          }

          const id = typeof activeThreadOrId === 'string' ? activeThreadOrId : activeThreadOrId.id;
          const thread = typeof activeThreadOrId === 'string' ? null : activeThreadOrId;

          if (id === s.activeThreadId && s.activeThread?.id === id) {
            return s;
          }

          return {
            ...s,
            activeThreadId: id,
            activeThread: thread,
            settings: withSettingsModel(s.settings, thread?.general.model),
          };
        }),
      updateSetting: (updates) => update((s) => ({ ...s, settings: { ...s.settings, ...updates } })),
      toggle: (key) => update((s) => ({ ...s, [key]: !s[key] })),
      togglePin: (id) =>
        update((s) => ({
          ...s,
          pinnedThreadIds: s.pinnedThreadIds.includes(id) ? s.pinnedThreadIds.filter((item) => item !== id) : [...s.pinnedThreadIds, id],
        })),
      toggleArchive: (threadId) =>
        Effect.gen(function* () {
          let archived: boolean | undefined;
          yield* update((s) => {
            const thread = s.threads[threadId];
            if (!thread) {
              return s;
            }
            archived = !thread.archived;
            const shouldClearActive = archived && s.activeThreadId === threadId;
            return {
              ...s,
              threads: {
                ...s.threads,
                [threadId]: { ...thread, archived },
              },
              activeThreadId: shouldClearActive ? null : s.activeThreadId,
              activeThread: shouldClearActive ? null : s.activeThread,
            };
          });

          if (archived !== undefined) {
            yield* storage.patchThread(threadId, { archived });
          }
        }),
      setConfirm: (options) =>
        Effect.gen(function* () {
          const { onConfirm, ...rest } = options;
          const prevId = currentState.confirm.id;
          if (prevId) {
            OnConfirmStore.delete(prevId);
          }
          const id = randomId(8);
          OnConfirmStore.set(id, onConfirm);
          yield* update((s) => ({ ...s, confirm: { ...rest, id, isOpen: true } }));
        }),
      cancelConfirm: () =>
        Effect.gen(function* () {
          const id = currentState.confirm.id;
          if (id) {
            OnConfirmStore.delete(id);
          }
          yield* update((s) => (s.confirm.isOpen || s.confirm.id ? { ...s, confirm: { ...s.confirm, id: undefined, isOpen: false } } : s));
        }),
      executeConfirm: (id) =>
        Effect.gen(function* () {
          const onConfirm = OnConfirmStore.get(id);
          OnConfirmStore.delete(id);
          if (onConfirm) {
            onConfirm();
          }

          yield* update((s) => (s.confirm.id === id ? { ...s, confirm: { ...s.confirm, id: undefined, isOpen: false } } : s));
        }),
      notify: (type, message) =>
        update((s) => ({
          ...s,
          notifications: createNotification(type, message, s.notifications),
        })),
      clearNotification: (id) =>
        update((s) => ({
          ...s,
          notifications: s.notifications.filter((n) => n.id !== id),
        })),
      loadMessages: (threadId) =>
        Effect.gen(function* () {
          // If the thread is already active and populated (e.g. streaming), do not
          // reload from storage and overwrite volatile live state.
          const isCurrentActive =
            currentState.activeThreadId === threadId && currentState.activeThread?.id === threadId && hasKeys(currentState.activeThread.messages);

          if (isCurrentActive) {
            return;
          }

          const loadedThread = yield* storage.getThread(threadId).pipe(Effect.catch(() => Effect.succeed(null)));
          if (!loadedThread) {
            return;
          }

          yield* update((s) => {
            if (s.activeThreadId !== threadId) {
              return s;
            }

            const liveMessages = s.activeThread?.id === threadId ? s.activeThread.messages : {};
            const hasLiveMessages = hasKeys(liveMessages);
            const mergedMessages = hasLiveMessages ? { ...loadedThread.messages, ...liveMessages } : loadedThread.messages;

            return {
              ...s,
              activeThread: withValidMode({ ...loadedThread, messages: mergedMessages }),
              settings: withSettingsModel(s.settings, loadedThread.general.model),
            };
          });
        }).pipe(Effect.orDie),
      loadMoreThreads: () =>
        Effect.gen(function* () {
          if (!hasMoreThreads || isLoadingMore || oldestCursor === null) {
            return;
          }

          isLoadingMore = true;
          const more = yield* storage.getThreadsMetadata({ lastKey: oldestCursor, limit: THREAD_PAGE_SIZE }).pipe(
            Effect.catch(() => Effect.succeed([])),
            Effect.ensuring(
              Effect.sync(() => {
                isLoadingMore = false;
              }),
            ),
          );

          if (more.length === 0) {
            hasMoreThreads = false;
            allThreadsLoaded = true;
            return;
          }

          const lastHeader = more[more.length - 1];
          oldestCursor = [lastHeader.updatedAt, lastHeader.id];
          if (more.length < THREAD_PAGE_SIZE) {
            hasMoreThreads = false;
            allThreadsLoaded = true;
          }

          yield* mergeMissingThreads(more);
        }),
      loadAllThreads: () =>
        Effect.gen(function* () {
          if (allThreadsLoaded || isLoadingAll) {
            return;
          }

          isLoadingAll = true;
          const all = yield* storage.getAllThreadsMetadata().pipe(
            Effect.catch(() => Effect.succeed(null)),
            Effect.ensuring(
              Effect.sync(() => {
                isLoadingAll = false;
              }),
            ),
          );

          if (all === null) {
            return;
          }

          allThreadsLoaded = true;
          hasMoreThreads = false;
          if (all.length > 0) {
            yield* mergeMissingThreads(all);
          }
        }),
      searchThreads: (query) =>
        Effect.gen(function* () {
          if (!query.trim()) {
            return;
          }

          const results = yield* storage.searchThreads(query, { limit: 50 }).pipe(Effect.catch(() => Effect.succeed([])));
          if (results.length === 0) {
            return;
          }

          yield* mergeMissingThreads(results);
        }),
      deleteDatabase: () => storage.deleteDatabase(),
    });
  }),
);
