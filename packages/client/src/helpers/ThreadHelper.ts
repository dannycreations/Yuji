import { DEFAULT_SYSTEM_PROMPT } from '@yuji/client/app/Constant';
import { MODE_IDS } from '@yuji/client/app/Schema';
import { getModelId } from '@yuji/client/helpers/ModelHelper';
import { randomId, truncate } from '@yuji/client/utilities/CommonUtil';

import type { GlobalSetting, Mode, Model, Thread, ThreadHeader, ThreadMessage, ThreadMetadata } from '@yuji/client/app/Schema';

const DAY_MS = 86_400_000;

export const ensureValidMode = (mode: string | undefined | null): Mode => MODE_IDS.find((id) => id === mode) ?? 'chat';

export const ensureAgentCapableMode = (mode: Mode, availableTools: ReadonlyArray<unknown>): Mode =>
  mode === 'agent' && availableTools.length === 0 ? 'chat' : mode;

export const hasKeys = (record: Record<string, unknown>): boolean => {
  for (const key in record) {
    if (Object.hasOwn(record, key)) {
      return true;
    }
  }
  return false;
};

export const toThreadMetadata = (thread: ThreadHeader | Thread): ThreadMetadata => ({
  id: thread.id,
  title: thread.title,
  mode: thread.mode,
  activeMessageId: thread.activeMessageId,
  archived: thread.archived,
  createdAt: thread.createdAt,
  updatedAt: thread.updatedAt,
});

export const createInitialThread = (settings: GlobalSetting, availableModels: readonly Model[]): Thread => {
  const now = Date.now();
  const { personalisation } = settings;

  return {
    id: randomId(),
    title: 'New Chat',
    mode: ensureValidMode(settings.mode),
    messages: {},
    createdAt: now,
    updatedAt: now,
    general: {
      model: getModelId(settings.model, settings.disabledModels, availableModels),
      overrideInstruction: false,
      overridePersonalisation: false,
    },
    instruction: { systemPrompt: DEFAULT_SYSTEM_PROMPT },
    personalisation: {
      ...personalisation,
      userOccupation: [...personalisation.userOccupation],
      assistantTraits: [...personalisation.assistantTraits],
    },
  };
};

const isEligibleForAutoTitle = (messages: Record<string, ThreadMessage>, messageId: string): boolean => {
  let count = 0;
  for (const key in messages) {
    if (!Object.hasOwn(messages, key)) {
      continue;
    }
    count++;
    if (count > 1) {
      return false;
    }
  }
  return count === 0 || Object.hasOwn(messages, messageId);
};

export const generateThreadTitle = (thread: Thread, message: ThreadMessage): string => {
  if (message.role !== 'user') {
    return thread.title;
  }

  const content = message.content.trim();
  if (!content) {
    return thread.title;
  }

  const isInitialState = thread.title === 'New Chat' || thread.title.endsWith('...');
  if (!isInitialState) {
    return thread.title;
  }

  if (!isEligibleForAutoTitle(thread.messages, message.id)) {
    return thread.title;
  }

  // Remove potential markdown headers/styling from the start of the first line
  const newlineIndex = content.indexOf('\n');
  const firstLine = newlineIndex === -1 ? content : content.slice(0, newlineIndex);
  const cleanLine = firstLine
    .replace(/^#+\s+/, '') // Remove h1-h6 prefixes
    .replace(/^>\s+/, '') // Remove blockquote prefix
    .replace(/^-\s+|^(\d+\.)\s+/, '') // Remove list prefixes
    .replace(/[*_`]/g, '') // Remove basic markdown emphasis characters
    .trim();

  return truncate(cleanLine || content, 40);
};

const byUpdatedAtDesc = <T extends ThreadMetadata | Thread>(a: T, b: T): number => b.updatedAt - a.updatedAt;

export const sortThreadsByDate = <T extends ThreadMetadata | Thread>(threads: T[]): T[] => {
  if (threads.length <= 1) return threads;
  return [...threads].sort(byUpdatedAtDesc);
};

export const getMessagePath = (thread: Thread, messageId: string): ReadonlyArray<ThreadMessage> => {
  const path: ThreadMessage[] = [];
  const visited = new Set<string>();
  let currentId: string | undefined = messageId;

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const msg: ThreadMessage | undefined = thread.messages[currentId];
    if (!msg) {
      break;
    }

    path.push(msg);
    currentId = msg.parentId;
  }

  return path.reverse();
};

export const getDescendantIds = (messages: Record<string, ThreadMessage>, rootId: string): string[] => {
  const parentToChildren = new Map<string, string[]>();
  for (const id in messages) {
    if (!Object.hasOwn(messages, id)) {
      continue;
    }
    const parentId = messages[id].parentId;
    if (!parentId) {
      continue;
    }
    const list = parentToChildren.get(parentId);
    if (list) {
      list.push(id);
    } else {
      parentToChildren.set(parentId, [id]);
    }
  }

  const results: string[] = [];
  const visited = new Set<string>([rootId]);
  const stack: string[] = [rootId];
  while (stack.length > 0) {
    const currentId = stack.pop()!;
    results.push(currentId);
    const children = parentToChildren.get(currentId);
    if (children) {
      for (const childId of children) {
        if (!visited.has(childId)) {
          visited.add(childId);
          stack.push(childId);
        }
      }
    }
  }
  return results;
};

export const getSiblingsById = (thread: Thread, visibleMessages: ReadonlyArray<ThreadMessage>): Map<string, readonly string[]> => {
  const { messages } = thread;
  const result = new Map<string, readonly string[]>();
  const byTimestampAsc = (a: string, b: string) => (messages[a]?.timestamp || 0) - (messages[b]?.timestamp || 0);
  let rootsByRole: Map<ThreadMessage['role'], string[]> | undefined;

  for (let i = 0; i < visibleMessages.length; i++) {
    const msg = visibleMessages[i];
    if (!msg.parentId) {
      if (!rootsByRole) {
        rootsByRole = new Map();
        for (const id in messages) {
          if (!Object.hasOwn(messages, id)) {
            continue;
          }
          const candidate = messages[id];
          if (candidate.parentId) {
            continue;
          }
          const list = rootsByRole.get(candidate.role);
          if (list) {
            list.push(id);
          } else {
            rootsByRole.set(candidate.role, [id]);
          }
        }
        for (const list of rootsByRole.values()) {
          if (list.length > 1) {
            list.sort(byTimestampAsc);
          }
        }
      }

      const roots = rootsByRole.get(msg.role);
      if (roots && roots.length > 1) {
        result.set(msg.id, roots);
      }
      continue;
    }

    const parent = messages[msg.parentId];
    const children = parent?.childrenIds;
    if (!children || children.length <= 1) {
      continue;
    }

    const siblings = children.filter((sid) => messages[sid]?.role === msg.role);
    if (siblings.length > 1) {
      siblings.sort(byTimestampAsc);
      result.set(msg.id, siblings);
    }
  }

  return result;
};

export const findVersionLeaf = (thread: Thread, versionId: string): string => {
  const versionMsg = thread.messages[versionId];
  if (!versionMsg) {
    return versionId;
  }

  const roleToAvoid = versionMsg.role;
  const visited = new Set<string>([versionId]);
  let currentId = versionId;
  let isFirstStep = true;

  while (true) {
    const msg = thread.messages[currentId];
    const children = msg?.childrenIds;
    if (!children || children.length === 0) {
      break;
    }

    let bestChildId: string | undefined;
    let maxTimestamp = -Infinity;

    for (let i = 0; i < children.length; i++) {
      const childId = children[i];
      if (visited.has(childId)) {
        continue;
      }
      const child = thread.messages[childId];
      if (!child) {
        continue;
      }

      if (isFirstStep && child.role === roleToAvoid) {
        continue;
      }

      if (child.timestamp > maxTimestamp) {
        maxTimestamp = child.timestamp;
        bestChildId = childId;
      }
    }

    if (!bestChildId) {
      break;
    }
    visited.add(bestChildId);
    currentId = bestChildId;
    isFirstStep = false;
  }

  return currentId;
};

export const getVisibleMessages = (thread: Thread): ReadonlyArray<ThreadMessage> => {
  const { activeMessageId, messages } = thread;

  if (activeMessageId) {
    return getMessagePath(thread, activeMessageId);
  }

  return Object.values(messages).sort((a, b) => a.timestamp - b.timestamp);
};

export const branchThreadPath = (
  sourceThread: Thread,
  messageId: string,
): {
  branchedMessages: Record<string, ThreadMessage>;
  newActiveMessageId: string;
} => {
  const path = getMessagePath(sourceThread, messageId);
  const branchedMessages: Record<string, ThreadMessage> = {};
  const ids = path.map(() => randomId());

  for (let i = 0; i < path.length; i++) {
    const m = path[i];
    const newMsgId = ids[i];
    branchedMessages[newMsgId] = {
      ...m,
      id: newMsgId,
      parentId: i > 0 ? ids[i - 1] : undefined,
      childrenIds: i + 1 < path.length ? [ids[i + 1]] : [],
    };
  }

  return {
    branchedMessages,
    newActiveMessageId: ids[ids.length - 1] ?? '',
  };
};

type ThreadSummary = ThreadMetadata | Thread;

type FlattenedThreadItem =
  | {
      readonly type: 'label';
      readonly label: string;
    }
  | {
      readonly type: 'thread';
      readonly thread: ThreadSummary;
    };

export const getFlattenedThreads = (
  threadsList: ReadonlyArray<ThreadSummary>,
  searchQuery: string,
  pinnedThreadIds: ReadonlyArray<string> = [],
): FlattenedThreadItem[] => {
  const query = searchQuery.trim().toLowerCase();
  const todayStart = new Date().setHours(0, 0, 0, 0);
  const yesterdayStart = todayStart - DAY_MS;
  const last7DaysStart = todayStart - 6 * DAY_MS;
  const pinnedSet = pinnedThreadIds.length > 0 ? new Set(pinnedThreadIds) : null;

  const pinned: ThreadSummary[] = [];
  const today: ThreadSummary[] = [];
  const yesterday: ThreadSummary[] = [];
  const last7Days: ThreadSummary[] = [];
  const last30Days: ThreadSummary[] = [];

  for (const thread of threadsList) {
    if (thread.archived) {
      continue;
    }

    if (query && !thread.title.toLowerCase().includes(query)) {
      continue;
    }

    if (pinnedSet?.has(thread.id)) {
      pinned.push(thread);
      continue;
    }

    const ts = thread.updatedAt;
    if (ts >= todayStart) {
      today.push(thread);
    } else if (ts >= yesterdayStart) {
      yesterday.push(thread);
    } else if (ts >= last7DaysStart) {
      last7Days.push(thread);
    } else {
      last30Days.push(thread);
    }
  }

  const result: FlattenedThreadItem[] = [];

  for (const [label, group] of [
    ['Pinned', pinned],
    ['Today', today],
    ['Yesterday', yesterday],
    ['Last 7 Days', last7Days],
    ['Last 30 Days', last30Days],
  ] as const) {
    if (group.length === 0) {
      continue;
    }

    if (group.length > 1) {
      group.sort(byUpdatedAtDesc);
    }

    result.push({ type: 'label', label });

    for (const thread of group) {
      result.push({ type: 'thread', thread });
    }
  }
  return result;
};
