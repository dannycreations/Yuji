import { Context, Effect, Fiber, Layer, Schema, Stream } from 'effect';

import { MessageNotFoundError, ThreadNotFoundError } from '@yuji/client/app/Error';
import { Thread } from '@yuji/client/app/Schema';
import {
  branchThreadPath,
  createInitialThread,
  ensureAgentCapableMode,
  generateThreadTitle,
  getDescendantIds,
  getMessagePath,
  toThreadMetadata,
} from '@yuji/client/helpers/ThreadHelper';
import { accumulateToolCallDeltas, LLMProvider, synthesizeSystemPrompt } from '@yuji/client/providers/LLMProvider';
import { StorageService } from '@yuji/client/services/StorageService';
import { StoreService } from '@yuji/client/services/StoreService';
import { ToolService } from '@yuji/client/services/ToolService';
import { formatError, randomId } from '@yuji/client/utilities/CommonUtil';

import type {
  AppRuntimeState,
  Attachment,
  Mode,
  ThreadHeader,
  ThreadMessage,
  ThreadMetadata,
  ToolCall,
  ToolExecuteItem,
  ToolExecuteResponse,
} from '@yuji/client/app/Schema';

export interface ChatService {
  readonly createThread: (mode?: Mode) => Effect.Effect<ThreadMetadata, Error>;
  readonly deleteThreads: (ids: string | Iterable<string>) => Effect.Effect<void, Error>;
  readonly importThreads: (threads: Record<string, Thread>) => Effect.Effect<void, Error>;
  readonly deleteMessage: (threadId: string, messageId: string) => Effect.Effect<void, ThreadNotFoundError | MessageNotFoundError | Error>;
  readonly updateThread: (
    threadId: string,
    f: (thread: Thread, now: number) => Thread,
    options?: {
      readonly skipUpdateTimestamp?: boolean;
    },
  ) => Effect.Effect<void, ThreadNotFoundError | Error>;
  readonly updateThreadHeader: (
    threadId: string,
    f: (header: ThreadHeader, now: number) => ThreadHeader,
  ) => Effect.Effect<void, ThreadNotFoundError | Error>;
  readonly updateActiveThread: (
    f: (thread: Thread, now: number) => Thread,
    skipUpdateTimestamp?: boolean,
  ) => Effect.Effect<void, ThreadNotFoundError | Error>;
  readonly branchChat: (threadId: string, messageId: string) => Effect.Effect<ThreadMetadata, ThreadNotFoundError | MessageNotFoundError | Error>;
  readonly stop: (threadId?: string) => Effect.Effect<void>;
  readonly sendMessage: (
    content: string,
    attachments?: ReadonlyArray<Attachment>,
    options?: {
      readonly instruction?: string;
    },
  ) => Effect.Effect<void, ThreadNotFoundError | Error>;
  readonly regenerateMessage: (
    threadId: string,
    messageId: string,
    options?: {
      readonly instruction?: string;
    },
  ) => Effect.Effect<void, Error>;
  readonly editMessage: (
    threadId: string,
    messageId: string,
    content: string,
    options?: {
      readonly attachments?: ReadonlyArray<Attachment>;
      readonly generateNext?: boolean;
      readonly instruction?: string;
    },
  ) => Effect.Effect<void, Error>;
}

export const ChatService = Context.Service<ChatService>('@services/ChatService');

const UI_UPDATE_INTERVAL = 60;
const STORAGE_SAVE_INTERVAL = 3000;
const MAX_AGENT_TURNS = 20;

const withoutStreamingKey = (streamingContent: AppRuntimeState['streamingContent'], id?: string): AppRuntimeState['streamingContent'] => {
  if (!id || !Object.hasOwn(streamingContent, id)) {
    return streamingContent;
  }
  const next = { ...streamingContent };
  delete next[id];
  return next;
};

const commitMessagesToState = (
  curr: AppRuntimeState,
  threadId: string,
  options: {
    readonly messages: ReadonlyArray<ThreadMessage>;
    readonly activeMessageId?: string;
    readonly updatedAt?: number;
    readonly clearStreamingId?: string;
  },
): AppRuntimeState => {
  const nextStreaming = withoutStreamingKey(curr.streamingContent, options.clearStreamingId);
  const prevMeta = curr.threads[threadId];
  const nextThreads =
    prevMeta && (options.activeMessageId !== undefined || options.updatedAt !== undefined)
      ? {
          ...curr.threads,
          [threadId]: {
            ...prevMeta,
            activeMessageId: options.activeMessageId ?? prevMeta.activeMessageId,
            updatedAt: options.updatedAt ?? prevMeta.updatedAt,
          },
        }
      : curr.threads;

  let nextActive = curr.activeThread;
  if (
    curr.activeThreadId === threadId &&
    curr.activeThread?.id === threadId &&
    (options.messages.length > 0 || options.activeMessageId !== undefined || options.updatedAt !== undefined)
  ) {
    let nextMessages = curr.activeThread.messages;
    if (options.messages.length > 0) {
      const mutableMessages: Record<string, ThreadMessage> = { ...curr.activeThread.messages };
      for (const m of options.messages) {
        mutableMessages[m.id] = m;
      }
      nextMessages = mutableMessages;
    }
    nextActive = {
      ...curr.activeThread,
      messages: nextMessages,
      activeMessageId: options.activeMessageId ?? curr.activeThread.activeMessageId,
      updatedAt: options.updatedAt ?? curr.activeThread.updatedAt,
    };
  }

  if (nextStreaming === curr.streamingContent && nextThreads === curr.threads && nextActive === curr.activeThread) {
    return curr;
  }

  return { ...curr, streamingContent: nextStreaming, threads: nextThreads, activeThread: nextActive };
};

const applyThreadHeaderToState = (
  s: AppRuntimeState,
  threadId: string,
  header: ThreadHeader,
  skipUpdateTimestamp: boolean,
  nextActiveThread?: Thread,
): AppRuntimeState => {
  const isTargetActive = s.activeThreadId === threadId;
  const prevMeta = s.threads[threadId];

  const isMetadataChanged =
    !skipUpdateTimestamp ||
    !prevMeta ||
    header.title !== prevMeta.title ||
    header.mode !== prevMeta.mode ||
    header.activeMessageId !== prevMeta.activeMessageId ||
    header.archived !== prevMeta.archived ||
    header.updatedAt !== prevMeta.updatedAt;

  const nextThreads = isMetadataChanged ? { ...s.threads, [threadId]: toThreadMetadata(header) } : s.threads;
  const nextActive = isTargetActive
    ? (nextActiveThread ?? (s.activeThread ? { ...s.activeThread, ...header, messages: s.activeThread.messages } : null))
    : s.activeThread;

  if (nextThreads === s.threads && nextActive === s.activeThread) {
    return s;
  }

  const nextModel = header.general.model || s.settings.model;
  const nextSettings = isTargetActive && nextModel !== s.settings.model ? { ...s.settings, model: nextModel } : s.settings;

  return {
    ...s,
    threads: nextThreads,
    activeThread: nextActive,
    settings: nextSettings,
  };
};

export const ChatServiceLive = Layer.effect(
  ChatService,
  Effect.gen(function* () {
    const store = yield* StoreService;
    const storage = yield* StorageService;
    const llm = yield* LLMProvider;
    const tools = yield* ToolService;
    const fibers = new Map<string, Fiber.Fiber<void, never>>();

    const buildNewThread = (mode?: Mode): Thread => {
      const { settings, availableModels, availableTools } = store.getSnapshot();
      const finalMode = ensureAgentCapableMode(mode ?? settings.mode, availableTools);
      return createInitialThread({ ...settings, mode: finalMode }, availableModels);
    };

    const updateThread = (
      threadId: string,
      f: (thread: Thread, now: number) => Thread,
      options: {
        readonly skipUpdateTimestamp?: boolean;
      } = {},
    ) =>
      Effect.gen(function* () {
        const now = Date.now();
        const s = store.getSnapshot();
        const isActive = s.activeThreadId === threadId && s.activeThread?.id === threadId;
        const thread = isActive ? s.activeThread : yield* storage.getThread(threadId);

        if (!thread) {
          return yield* Effect.fail(new ThreadNotFoundError({ threadId }));
        }

        const updated = f(thread, now);
        const skipTs = !!options.skipUpdateTimestamp;
        const finalThread = skipTs ? updated : { ...updated, updatedAt: now };

        yield* store.update((curr) => applyThreadHeaderToState(curr, threadId, finalThread, skipTs, finalThread));

        if (skipTs) {
          return yield* storage.patchThread(threadId, {
            title: finalThread.title,
            mode: finalThread.mode,
            activeMessageId: finalThread.activeMessageId,
            archived: finalThread.archived,
          });
        }

        return yield* storage.saveThread(finalThread);
      });

    const updateThreadHeader = (threadId: string, f: (header: ThreadHeader, now: number) => ThreadHeader) =>
      Effect.gen(function* () {
        const now = Date.now();
        const header = yield* store.getThreadHeader(threadId);
        if (!header) {
          return yield* Effect.fail(new ThreadNotFoundError({ threadId }));
        }

        const finalHeader = { ...f(header, now), updatedAt: now };

        yield* store.update((curr) => applyThreadHeaderToState(curr, threadId, finalHeader, false));
        return yield* storage.saveThread(finalHeader);
      });

    const stop = (threadId?: string) =>
      Effect.gen(function* () {
        if (!threadId) {
          const running = Array.from(fibers.values());
          fibers.clear();
          return yield* Effect.all(running.map(Fiber.interrupt), { concurrency: 'unbounded', discard: true });
        }

        const fiber = fibers.get(threadId);
        if (!fiber) {
          return;
        }

        fibers.delete(threadId);
        yield* Fiber.interrupt(fiber);
      });

    const addMessage = (threadId: string, message: ThreadMessage) =>
      Effect.gen(function* () {
        const now = Date.now();
        const s = store.getSnapshot();
        const isActive = s.activeThreadId === threadId && s.activeThread?.id === threadId;
        const thread = isActive ? s.activeThread : yield* storage.getThread(threadId);

        if (!thread) {
          return yield* Effect.fail(new ThreadNotFoundError({ threadId }));
        }

        const nextMessages = { ...thread.messages };
        const upsert: ThreadMessage[] = [message];

        const p = message.parentId ? nextMessages[message.parentId] : undefined;
        if (p) {
          const parent: ThreadMessage = {
            ...p,
            childrenIds: p.childrenIds ? [...p.childrenIds, message.id] : [message.id],
          };
          nextMessages[p.id] = parent;
          upsert.push(parent);
        }

        nextMessages[message.id] = message;
        const nextThread: Thread = {
          ...thread,
          messages: nextMessages,
          activeMessageId: message.id,
          title: message.role === 'user' ? generateThreadTitle(thread, message) : thread.title,
          updatedAt: now,
        };

        yield* store.update((curr) => applyThreadHeaderToState(curr, threadId, nextThread, false, nextThread));
        yield* storage.applyMessageChanges(threadId, {
          headerPatch: {
            title: nextThread.title,
            activeMessageId: nextThread.activeMessageId,
            updatedAt: now,
          },
          upsert,
        });
      });

    const generate = (threadId: string, messagesToProcess: ReadonlyArray<ThreadMessage>, options: { readonly instruction?: string } = {}) =>
      Effect.gen(function* () {
        const initialSnapshot = store.getSnapshot();
        const settings = initialSnapshot.settings;
        const threadMeta = initialSnapshot.threads[threadId];

        if (!threadMeta) {
          return;
        }

        yield* stop(threadId);

        const threadHeader = yield* store.getThreadHeader(threadId);
        if (!threadHeader) {
          return;
        }

        yield* store.update((s) =>
          s.backgroundThreadIds.includes(threadId) ? s : { ...s, backgroundThreadIds: [...s.backgroundThreadIds, threadId] },
        );

        let lastCreatedMessageId: string | undefined;
        let currentTurnMsg: ThreadMessage | undefined;
        let currentTurnSavedContent = '';
        let currentTurnSettled = false;
        let completed = false;
        let ownFiber: Fiber.Fiber<void, never> | undefined;

        const baseSystemPrompt = (() => {
          const synthesized = synthesizeSystemPrompt(settings, threadHeader);
          return options.instruction ? `${synthesized}\n\n## Priority instruction for this response\n\n${options.instruction}` : synthesized;
        })();
        const model = threadHeader.general.model || settings.model;
        const activeTools =
          threadMeta.mode === 'agent' ? initialSnapshot.availableTools.filter((t) => !settings.disabledTools.includes(t.function.name)) : undefined;

        const streamEffect = Effect.gen(function* () {
          let currentPath = messagesToProcess;
          let turnCount = 0;

          while (turnCount < MAX_AGENT_TURNS) {
            turnCount++;
            const id = randomId();
            const parentMsg = currentPath[currentPath.length - 1];
            const turnStart = Date.now();

            const assistantMessage: ThreadMessage = {
              id,
              role: 'assistant',
              content: '',
              timestamp: turnStart,
              parentId: parentMsg?.id,
            };

            let parentToSave: ThreadMessage | undefined;

            yield* store.update((curr) => {
              const prevMeta = curr.threads[threadId];
              const nextThreads = prevMeta
                ? { ...curr.threads, [threadId]: { ...prevMeta, activeMessageId: id, updatedAt: turnStart } }
                : curr.threads;

              let nextActive = curr.activeThread;
              if (curr.activeThreadId === threadId && curr.activeThread?.id === threadId) {
                const nextMessages = { ...curr.activeThread.messages, [id]: assistantMessage };
                if (parentMsg) {
                  const liveParent = curr.activeThread.messages[parentMsg.id] ?? parentMsg;
                  parentToSave = {
                    ...liveParent,
                    childrenIds: liveParent.childrenIds ? [...liveParent.childrenIds, id] : [id],
                  };
                  nextMessages[liveParent.id] = parentToSave;
                }
                nextActive = {
                  ...curr.activeThread,
                  messages: nextMessages,
                  activeMessageId: id,
                  updatedAt: turnStart,
                };
              }

              return nextThreads === curr.threads && nextActive === curr.activeThread
                ? curr
                : { ...curr, threads: nextThreads, activeThread: nextActive };
            });

            if (!parentToSave && parentMsg) {
              parentToSave = { ...parentMsg, childrenIds: parentMsg.childrenIds ? [...parentMsg.childrenIds, id] : [id] };
            }

            lastCreatedMessageId = id;
            let currentAssistantMsg: ThreadMessage = assistantMessage;
            currentTurnMsg = assistantMessage;
            currentTurnSavedContent = '';
            currentTurnSettled = false;

            yield* storage.applyMessageChanges(threadId, {
              headerPatch: { activeMessageId: id, updatedAt: turnStart },
              upsert: parentToSave ? [parentToSave, assistantMessage] : [assistantMessage],
            });

            const stream = yield* llm.streamCompletion(
              currentPath,
              settings,
              {
                model,
                temperature: 0.7,
                tools: activeTools,
              },
              baseSystemPrompt,
            );

            let fullContent = '';
            let toolCallsAccumulator: ToolCall[] = [];
            let lastUITime = -UI_UPDATE_INTERVAL;
            let lastSaveTime = performance.now();

            yield* Stream.runForEach(stream, (event) =>
              Effect.gen(function* () {
                if (event._tag === 'ToolCallDeltas') {
                  toolCallsAccumulator = accumulateToolCallDeltas(toolCallsAccumulator, event.deltas);
                  return;
                }

                fullContent += event.content;
                currentAssistantMsg = { ...currentAssistantMsg, content: fullContent };
                currentTurnMsg = currentAssistantMsg;

                const now = performance.now();
                const isVisible = typeof document !== 'undefined' ? document.visibilityState === 'visible' : true;

                if (isVisible && now - lastUITime >= UI_UPDATE_INTERVAL) {
                  lastUITime = now;
                  const text = fullContent;
                  yield* store.update((curr) =>
                    curr.streamingContent[id] === text ? curr : { ...curr, streamingContent: { ...curr.streamingContent, [id]: text } },
                  );
                }

                if (now - lastSaveTime >= STORAGE_SAVE_INTERVAL) {
                  lastSaveTime = now;
                  currentTurnSavedContent = fullContent;
                  yield* storage.saveMessages(threadId, [currentAssistantMsg]);
                }
              }),
            );

            const cleanToolCalls = toolCallsAccumulator.filter(Boolean);
            const finishNow = Date.now();

            if (cleanToolCalls.length === 0) {
              currentTurnSettled = true;
              yield* store.update((curr) =>
                commitMessagesToState(curr, threadId, { messages: [currentAssistantMsg], updatedAt: finishNow, clearStreamingId: id }),
              );
              yield* storage.applyMessageChanges(threadId, {
                headerPatch: { updatedAt: finishNow },
                upsert: fullContent !== currentTurnSavedContent ? [currentAssistantMsg] : undefined,
              });
              break;
            }

            yield* store.update((curr) => commitMessagesToState(curr, threadId, { messages: [currentAssistantMsg], clearStreamingId: id }));
            if (fullContent !== currentTurnSavedContent) {
              currentTurnSavedContent = fullContent;
              yield* storage.saveMessages(threadId, [currentAssistantMsg]);
            }
            currentTurnSettled = true;

            currentAssistantMsg = { ...currentAssistantMsg, toolCalls: cleanToolCalls };

            const validRequests: ToolExecuteItem[] = [];
            const failedResults: Array<{ id?: string; error: string }> = [];

            for (const call of cleanToolCalls) {
              try {
                validRequests.push({
                  id: call.id,
                  name: call.function.name,
                  arguments: JSON.parse(call.function.arguments || '{}'),
                });
              } catch (e) {
                failedResults.push({
                  id: call.id,
                  error: `Invalid JSON in arguments: ${formatError(e)}`,
                });
              }
            }

            const toolResults = validRequests.length > 0 ? yield* tools.execute(validRequests, settings) : [];
            const finalResults: ToolExecuteResponse = [...toolResults, ...failedResults];

            const toolMessages: ThreadMessage[] = [];
            let prevMsg: ThreadMessage = currentAssistantMsg;
            let firstToolMsgId: string | undefined;

            for (const res of finalResults) {
              const body =
                res.error !== undefined ? `Error: ${res.error}` : typeof res.result === 'string' ? res.result : (JSON.stringify(res.result) ?? '');
              const toolId = randomId();
              const toolMessage: ThreadMessage = {
                id: toolId,
                role: 'tool',
                content: body,
                timestamp: Date.now(),
                parentId: prevMsg.id,
                toolCallId: res.id,
              };

              if (!firstToolMsgId) {
                firstToolMsgId = toolId;
              } else {
                toolMessages[toolMessages.length - 1] = { ...prevMsg, childrenIds: [toolId] };
              }

              toolMessages.push(toolMessage);
              prevMsg = toolMessage;
            }

            if (firstToolMsgId) {
              currentAssistantMsg = { ...currentAssistantMsg, childrenIds: [firstToolMsgId] };
            }

            const lastMsgId = toolMessages.length > 0 ? prevMsg.id : currentAssistantMsg.id;
            const turnEnd = Date.now();
            const messagesToPersist = [currentAssistantMsg, ...toolMessages];

            yield* store.update((curr) =>
              commitMessagesToState(curr, threadId, {
                messages: messagesToPersist,
                activeMessageId: lastMsgId,
                updatedAt: turnEnd,
              }),
            );

            yield* storage.applyMessageChanges(threadId, {
              headerPatch: { activeMessageId: lastMsgId, updatedAt: turnEnd },
              upsert: messagesToPersist,
            });

            if (toolMessages.length === 0) {
              break;
            }

            currentPath = [...currentPath, ...messagesToPersist];
          }

          completed = true;
        }).pipe(
          Effect.catch((err) =>
            Effect.gen(function* () {
              const msg = formatError(err);
              const errorContent = `*[Error: ${msg}]*`;

              if (lastCreatedMessageId) {
                const errId = lastCreatedMessageId;
                const s = store.getSnapshot();
                const existing = s.activeThread?.id === threadId ? s.activeThread.messages[errId] : undefined;
                const base = existing ?? currentTurnMsg;
                const errorMsg: ThreadMessage = base
                  ? { ...base, content: errorContent, isError: true }
                  : {
                      id: errId,
                      role: 'assistant',
                      content: errorContent,
                      timestamp: Date.now(),
                      isError: true,
                    };

                currentTurnSettled = true;
                yield* store.update((curr) => commitMessagesToState(curr, threadId, { messages: [errorMsg], clearStreamingId: errId }));
                yield* storage.saveMessages(threadId, [errorMsg]).pipe(Effect.catch(() => Effect.void));
              }

              yield* store.notify('error', `Chat error: ${msg}`);
            }),
          ),
          Effect.onInterrupt(() =>
            Effect.gen(function* () {
              if (currentTurnSettled || !currentTurnMsg) {
                return;
              }
              const pending = currentTurnMsg;
              currentTurnSettled = true;
              yield* store.update((curr) => commitMessagesToState(curr, threadId, { messages: [pending], clearStreamingId: pending.id }));
              if (pending.content !== currentTurnSavedContent) {
                currentTurnSavedContent = pending.content;
                yield* storage.saveMessages(threadId, [pending]).pipe(Effect.catch(() => Effect.void));
              }
            }),
          ),
          Effect.ensuring(
            Effect.gen(function* () {
              if (ownFiber && fibers.get(threadId) === ownFiber) {
                fibers.delete(threadId);
              }

              if (lastCreatedMessageId) {
                const idToClear = lastCreatedMessageId;
                yield* store.update((curr) => {
                  const nextStreaming = withoutStreamingKey(curr.streamingContent, idToClear);
                  return nextStreaming === curr.streamingContent ? curr : { ...curr, streamingContent: nextStreaming };
                });
              }

              if (fibers.has(threadId)) {
                return;
              }

              let wasActive = false;
              let title: string | undefined;
              yield* store.update((s) => {
                wasActive = s.activeThreadId === threadId;
                title = s.threads[threadId]?.title;
                return s.backgroundThreadIds.includes(threadId)
                  ? { ...s, backgroundThreadIds: s.backgroundThreadIds.filter((sid) => sid !== threadId) }
                  : s;
              });

              if (completed && title !== undefined && !wasActive) {
                yield* store.notify('success', `Response generated for "${title}"`);
              }
            }),
          ),
        );

        ownFiber = yield* Effect.forkDetach(streamEffect);
        fibers.set(threadId, ownFiber);
      });

    const chat: ChatService = ChatService.of({
      updateThread,
      updateThreadHeader,
      stop,
      sendMessage: (content, attachments = [], options) =>
        Effect.gen(function* () {
          const state = store.getSnapshot();
          const targetThreadId = state.activeThreadId;

          if (!targetThreadId) {
            const initialThread = buildNewThread();
            const userMessage: ThreadMessage = {
              id: randomId(),
              role: 'user',
              content,
              attachments: attachments.length > 0 ? attachments : undefined,
              timestamp: Date.now(),
            };
            const newThread: Thread = {
              ...initialThread,
              title: generateThreadTitle(initialThread, userMessage),
              messages: { [userMessage.id]: userMessage },
              activeMessageId: userMessage.id,
            };
            const metadata = toThreadMetadata(newThread);

            yield* store.update((s) => ({
              ...s,
              threads: { [newThread.id]: metadata, ...s.threads },
              activeThreadId: newThread.id,
              activeThread: newThread,
            }));
            yield* storage.saveThreadWithMessages(newThread);
            yield* generate(newThread.id, [userMessage], options);
            return;
          }

          const userMessage: ThreadMessage = {
            id: randomId(),
            role: 'user',
            content,
            attachments: attachments.length > 0 ? attachments : undefined,
            timestamp: Date.now(),
            parentId: state.activeThread?.activeMessageId,
          };

          yield* addMessage(targetThreadId, userMessage);
          const updatedActive = store.getSnapshot().activeThread;
          const history = updatedActive?.id === targetThreadId ? getMessagePath(updatedActive, userMessage.id) : [userMessage];
          yield* generate(targetThreadId, history, options);
        }),
      regenerateMessage: (threadId, messageId, options) =>
        Effect.gen(function* () {
          const { activeThread } = store.getSnapshot();
          if (activeThread?.id !== threadId || !activeThread.messages[messageId]) {
            return;
          }

          const history = getMessagePath(activeThread, messageId);
          if (history.length === 0) {
            return;
          }

          const lastMessage = history[history.length - 1];
          const context = lastMessage.role === 'assistant' ? history.slice(0, -1) : history;
          yield* generate(threadId, context, options);
        }),
      editMessage: (threadId, messageId, content, options) =>
        Effect.gen(function* () {
          const { activeThread } = store.getSnapshot();
          if (activeThread?.id !== threadId) {
            return;
          }

          const oldMessage = activeThread.messages[messageId];
          if (!oldMessage) {
            return;
          }

          const newMsgId = randomId();
          const newMessage: ThreadMessage = {
            ...oldMessage,
            id: newMsgId,
            content,
            attachments: options?.attachments ?? oldMessage.attachments,
            timestamp: Date.now(),
            parentId: oldMessage.parentId,
            childrenIds: [],
            isError: undefined,
          };

          yield* addMessage(threadId, newMessage);

          if (!options?.generateNext) {
            return;
          }

          const updatedActive = store.getSnapshot().activeThread;
          const history = updatedActive?.id === threadId ? getMessagePath(updatedActive, newMsgId) : [newMessage];
          yield* generate(threadId, history, options);
        }),
      createThread: (mode) =>
        Effect.gen(function* () {
          const newThread = buildNewThread(mode);
          const metadata = toThreadMetadata(newThread);

          yield* store.update((state) => ({
            ...state,
            threads: { [newThread.id]: metadata, ...state.threads },
            activeThreadId: newThread.id,
            activeThread: newThread,
          }));

          yield* storage.saveThread(newThread);
          return metadata;
        }),
      deleteThreads: (input) =>
        Effect.gen(function* () {
          const ids = typeof input === 'string' ? [input] : Array.from(input);
          if (ids.length === 0) {
            return;
          }

          yield* Effect.all(ids.map(stop), { concurrency: 'unbounded', discard: true });

          const idSet = new Set(ids);
          yield* store.update((state) => {
            const threads = { ...state.threads };
            for (const id of ids) delete threads[id];
            const activeId = state.activeThreadId;
            const isActiveDeleted = activeId !== null && idSet.has(activeId);
            const nextPinned = state.pinnedThreadIds.some((id) => idSet.has(id))
              ? state.pinnedThreadIds.filter((id) => !idSet.has(id))
              : state.pinnedThreadIds;
            const nextBackground = state.backgroundThreadIds.some((id) => idSet.has(id))
              ? state.backgroundThreadIds.filter((id) => !idSet.has(id))
              : state.backgroundThreadIds;

            return {
              ...state,
              threads,
              activeThreadId: isActiveDeleted ? null : activeId,
              activeThread: isActiveDeleted ? null : state.activeThread,
              pinnedThreadIds: nextPinned,
              backgroundThreadIds: nextBackground,
            };
          });

          yield* storage.deleteThreads(ids);
        }),
      importThreads: (threads) =>
        Effect.gen(function* () {
          const metadatas: Record<string, ThreadMetadata> = {};
          const threadList: Thread[] = [];

          for (const [id, thread] of Object.entries(threads)) {
            const decoded = yield* Schema.decodeUnknownEffect(Thread)(thread).pipe(
              Effect.mapError((e) => new Error(`Invalid thread "${id}": ${formatError(e)}`)),
            );
            metadatas[decoded.id] = toThreadMetadata(decoded);
            threadList.push(decoded);
          }

          if (threadList.length === 0) {
            return;
          }

          yield* store.update((s) => {
            const nextActive = s.activeThreadId ? (threadList.find((t) => t.id === s.activeThreadId) ?? s.activeThread) : s.activeThread;
            return {
              ...s,
              threads: { ...s.threads, ...metadatas },
              activeThread: nextActive,
            };
          });
          yield* storage.saveThreadsWithMessages(threadList);
        }),
      deleteMessage: (threadId, messageId) =>
        Effect.gen(function* () {
          const s = store.getSnapshot();
          const isActive = s.activeThreadId === threadId && s.activeThread?.id === threadId;
          const thread = isActive ? s.activeThread : yield* storage.getThread(threadId);
          if (!thread) {
            return yield* Effect.fail(new ThreadNotFoundError({ threadId }));
          }

          const messageToDelete = thread.messages[messageId];
          if (!messageToDelete) {
            return;
          }

          const idsToDelete = getDescendantIds(thread.messages, messageId);
          const nextMessages = { ...thread.messages };
          for (const id of idsToDelete) {
            delete nextMessages[id];
          }

          const parentId = messageToDelete.parentId;
          const p = parentId ? nextMessages[parentId] : undefined;
          let updatedParent: ThreadMessage | undefined;
          if (p) {
            updatedParent = {
              ...p,
              childrenIds: p.childrenIds?.filter((id) => id !== messageId),
            };
            nextMessages[p.id] = updatedParent;
          }

          let activeMessageId = thread.activeMessageId;
          if (activeMessageId && idsToDelete.includes(activeMessageId)) {
            activeMessageId = messageToDelete.parentId || Object.keys(nextMessages).pop();
          }

          const now = Date.now();
          const nextThread: Thread = {
            ...thread,
            messages: nextMessages,
            activeMessageId,
            updatedAt: now,
          };

          yield* store.update((curr) => applyThreadHeaderToState(curr, threadId, nextThread, false, nextThread));
          yield* storage.applyMessageChanges(threadId, {
            headerPatch: { activeMessageId, updatedAt: now },
            upsert: updatedParent ? [updatedParent] : undefined,
            deleteIds: idsToDelete,
          });
        }),
      updateActiveThread: (f: (thread: Thread, now: number) => Thread, skipUpdateTimestamp = false) =>
        Effect.gen(function* () {
          const activeId = store.getSnapshot().activeThreadId;
          if (!activeId) {
            return yield* Effect.fail(new ThreadNotFoundError({ threadId: 'active' }));
          }

          return yield* updateThread(activeId, f, { skipUpdateTimestamp });
        }),
      branchChat: (threadId, messageId) =>
        Effect.gen(function* () {
          const sourceThread = yield* store.getThread(threadId);
          if (!sourceThread) {
            return yield* Effect.fail(new ThreadNotFoundError({ threadId }));
          }

          if (!sourceThread.messages[messageId]) {
            return yield* Effect.fail(new MessageNotFoundError({ messageId }));
          }

          const { branchedMessages, newActiveMessageId } = branchThreadPath(sourceThread, messageId);
          const now = Date.now();
          const id = randomId();

          const newThread: Thread = {
            ...sourceThread,
            id,
            title: `${sourceThread.title} (Branch)`,
            messages: branchedMessages,
            activeMessageId: newActiveMessageId,
            createdAt: now,
            updatedAt: now,
          };
          const metadata = toThreadMetadata(newThread);

          yield* store.update((s) => {
            const nextModel = newThread.general.model || s.settings.model;
            return {
              ...s,
              threads: { [id]: metadata, ...s.threads },
              activeThreadId: id,
              activeThread: newThread,
              settings: nextModel !== s.settings.model ? { ...s.settings, model: nextModel } : s.settings,
            };
          });

          yield* storage.saveThreadWithMessages(newThread);
          return metadata;
        }),
    });

    // Handle thread resumption
    yield* Effect.gen(function* () {
      const state = store.getSnapshot();
      for (const threadId of state.backgroundThreadIds) {
        const thread = yield* store.getThread(threadId);
        if (!thread) {
          yield* store.update((s) => ({
            ...s,
            backgroundThreadIds: s.backgroundThreadIds.filter((id) => id !== threadId),
          }));
          continue;
        }

        const messages = Object.values(thread.messages).sort((a, b) => b.timestamp - a.timestamp);
        const lastMessage = messages[0];

        if (lastMessage?.role === 'assistant' && !lastMessage.isError) {
          const resumeTargetId = lastMessage.parentId ?? messages.find((m) => m.role === 'user')?.id;
          const rawPath = resumeTargetId ? getMessagePath(thread, resumeTargetId) : [];
          const path =
            rawPath.length > 0 && rawPath[rawPath.length - 1].childrenIds?.includes(lastMessage.id)
              ? [
                  ...rawPath.slice(0, -1),
                  {
                    ...rawPath[rawPath.length - 1],
                    childrenIds: rawPath[rawPath.length - 1].childrenIds?.filter((id) => id !== lastMessage.id),
                  },
                ]
              : rawPath;
          yield* chat.deleteMessage(threadId, lastMessage.id);
          if (path.length > 0) {
            yield* generate(threadId, path);
          } else {
            yield* store.update((s) => ({
              ...s,
              backgroundThreadIds: s.backgroundThreadIds.filter((id) => id !== threadId),
            }));
          }
        } else if (lastMessage?.role === 'user') {
          yield* generate(threadId, getMessagePath(thread, lastMessage.id));
        } else {
          yield* store.update((s) => ({
            ...s,
            backgroundThreadIds: s.backgroundThreadIds.filter((id) => id !== threadId),
          }));
        }
      }
    }).pipe(Effect.forkDetach);

    return chat;
  }),
);
