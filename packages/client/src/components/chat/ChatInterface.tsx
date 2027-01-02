import { useVirtualizer } from '@tanstack/react-virtual';
import { cn } from 'cn';
import { Effect } from 'effect';
import { Bot } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { INITIAL_SUGGESTIONS, SEARCH_INSTRUCTION } from '@yuji/client/app/Constant';
import { ChatInput } from '@yuji/client/components/chat/ChatInput';
import { ChatMessageBubble } from '@yuji/client/components/chat/ChatMessageBubble';
import { getSiblingsById, getVisibleMessages, hasKeys } from '@yuji/client/helpers/ThreadHelper';
import { getGreeting } from '@yuji/client/helpers/UserHelper';
import { useResizeObserver } from '@yuji/client/hooks/useResizeObserver';
import { useChatAction, useStore, useStoreAction } from '@yuji/client/hooks/useStore';

import type { FC } from 'react';
import type { Attachment } from '@yuji/client/app/Schema';

const EMPTY_SIBLINGS: readonly string[] = [];
const EMPTY_SIBLINGS_MAP: ReadonlyMap<string, readonly string[]> = new Map();

export const ChatInterface: FC = () => {
  const activeThreadId = useStore((s) => s.activeThreadId);
  const activeThread = useStore((s) => s.activeThread);
  const showSuggestions = useStore((s) => s.settings.showSuggestions);
  const userName = useStore((s) => s.settings.personalisation.userName);

  const [pendingInput, setPendingInput] = useState<string | undefined>(undefined);

  const isLoading = useStore((s) => (s.activeThreadId ? s.backgroundThreadIds.includes(s.activeThreadId) : false));

  const onSend = useChatAction((c, content: string, attachments?: ReadonlyArray<Attachment>, options?: { readonly search?: boolean }) =>
    c.sendMessage(content, attachments, options?.search ? { instruction: SEARCH_INSTRUCTION } : undefined),
  );
  const onStop = useChatAction((c) => (activeThreadId ? c.stop(activeThreadId) : Effect.void));

  const loadMessages = useStoreAction((s, id: string) => s.loadMessages(id));

  const scrollAreaRef = useRef<HTMLDivElement>(null);
  const containerHeight = useResizeObserver(scrollAreaRef);

  const visibleMessages = useMemo(() => (activeThread ? getVisibleMessages(activeThread) : []), [activeThread]);
  const siblingsById = useMemo(
    () => (activeThread && visibleMessages.length > 0 ? getSiblingsById(activeThread, visibleMessages) : EMPTY_SIBLINGS_MAP),
    [activeThread, visibleMessages],
  );

  const handleSend = useCallback(
    (content: string, attachments?: ReadonlyArray<Attachment>, options?: { readonly search?: boolean }) => {
      setPendingInput(undefined);
      onSend(content, attachments, options);
    },
    [onSend],
  );

  const isAtBottomRef = useRef(true);
  const [isReady, setIsReady] = useState(false);
  const lastThreadId = useRef<string | null>(null);

  const isTransitioning = activeThreadId && (!activeThread || activeThread.id !== activeThreadId);
  const isEmpty = !activeThread || !hasKeys(activeThread.messages);

  const virtualizer = useVirtualizer({
    count: visibleMessages.length,
    getScrollElement: () => scrollAreaRef.current,
    estimateSize: () => 150,
    getItemKey: (index) => {
      const msg = visibleMessages[index];
      if (!msg) return `empty-${index}`;
      return msg.id;
    },
    overscan: 10,
  });

  const totalSize = virtualizer.getTotalSize();
  const virtualItems = virtualizer.getVirtualItems();

  // Reset ready state and scroll position on thread change
  useLayoutEffect(() => {
    const isNewThread = activeThreadId !== lastThreadId.current;

    if (!isNewThread) {
      return;
    }

    lastThreadId.current = activeThreadId;
    setIsReady(false);
    isAtBottomRef.current = true;

    // Force virtualizer to clear measurements and scroll position immediately on thread change
    virtualizer.scrollToOffset(0);
  }, [activeThreadId, virtualizer]);

  // Load messages for the active thread
  useEffect(() => {
    if (activeThreadId) {
      loadMessages(activeThreadId);
    }
  }, [activeThreadId, loadMessages]);

  // Handle initial scroll and ready state
  useLayoutEffect(() => {
    if (!containerHeight || isTransitioning || isEmpty || isReady) {
      return;
    }

    if (visibleMessages.length > 0) {
      virtualizer.scrollToIndex(visibleMessages.length - 1, { align: 'end' });
    }

    // Mark as ready after a short delay to allow measurements to stabilize
    const timer = setTimeout(() => setIsReady(true), 50);
    return () => clearTimeout(timer);
  }, [containerHeight, isReady, isTransitioning, isEmpty, visibleMessages.length, virtualizer]);

  // Keep scroll at bottom when content changes or during streaming
  useLayoutEffect(() => {
    if (!isReady || !isAtBottomRef.current || isTransitioning || visibleMessages.length === 0) {
      return;
    }

    virtualizer.scrollToIndex(visibleMessages.length - 1, { align: 'end' });
  }, [totalSize, visibleMessages.length, isReady, isTransitioning, virtualizer]);

  return (
    <main className="main-layout">
      <div
        className={cn('chat-scroll-area', (!containerHeight || (!isReady && !isEmpty)) && 'opacity-0')}
        ref={scrollAreaRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          // Use a slightly larger threshold for virtualization stability
          isAtBottomRef.current = el.scrollHeight - el.scrollTop <= el.clientHeight + 100;
        }}
      >
        {isTransitioning ? null : isEmpty ? (
          <div className="chat-empty-container">
            <div className="mb-3 flex flex-col items-center w-full select-none">
              <div className="chat-empty-icon-wrapper">
                <Bot size={24} className="text-background" />
              </div>
              <div className="chat-empty-title">{getGreeting(userName)}</div>
            </div>

            {showSuggestions && (
              <div className="suggestion-grid">
                {INITIAL_SUGGESTIONS.map((suggestion) => (
                  <button key={suggestion.label} onClick={() => setPendingInput(suggestion.prompt)} className="suggestion-item">
                    <suggestion.icon size={20} className="suggestion-item-icon text-text-tertiary" />
                    <div className="suggestion-item-label">{suggestion.label}</div>
                    <div className="suggestion-item-prompt">{suggestion.prompt}</div>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="message-list-container">
            <div style={{ height: totalSize, position: 'relative' }}>
              <div
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  transform: `translateY(${virtualItems[0]?.start ?? 0}px)`,
                }}
              >
                {virtualItems.map((virtualRow) => {
                  const message = visibleMessages[virtualRow.index];
                  if (!message) return null;
                  return (
                    <div key={virtualRow.key} ref={virtualizer.measureElement} data-index={virtualRow.index} className="w-full">
                      <ChatMessageBubble
                        message={message}
                        threadId={activeThread!.id}
                        siblings={siblingsById.get(message.id) ?? EMPTY_SIBLINGS}
                        isThinking={isLoading && virtualRow.index === visibleMessages.length - 1 && message.role === 'assistant'}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      <ChatInput onSend={handleSend} onStop={onStop} isLoading={isLoading} initialInput={pendingInput} />
    </main>
  );
};
