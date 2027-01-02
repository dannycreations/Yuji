import { cn } from 'cn';
import {
  ArrowUp,
  ArrowUpDown,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  GitFork,
  Globe,
  Lightbulb,
  Minimize2,
  Pencil,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';

import { SEARCH_INSTRUCTION } from '@yuji/client/app/Constant';
import { ChatMessageBlock, StreamingContext } from '@yuji/client/components/chat/ChatMessageBlock';
import { AttachmentGrid } from '@yuji/client/components/shared/AttachmentGrid';
import { Dropdown, DropdownItem } from '@yuji/client/components/shared/Dropdown';
import { ButtonInput, TextareaInput } from '@yuji/client/components/shared/InputArea';
import { FilePicker } from '@yuji/client/components/shared/PickerArea';
import { splitMarkdownBlocks } from '@yuji/client/helpers/MarkdownHelper';
import { findVersionLeaf } from '@yuji/client/helpers/ThreadHelper';
import { useAttachment } from '@yuji/client/hooks/useAttachment';
import { useCopy } from '@yuji/client/hooks/useCopy';
import { useSmoothTyping } from '@yuji/client/hooks/useSmoothTyping';
import { useChatAction, useStore, useStoreAction } from '@yuji/client/hooks/useStore';

import type { FC } from 'react';
import type { Components } from 'react-markdown';
import type { Attachment, ConfirmOptions, ThreadMessage } from '@yuji/client/app/Schema';

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [rehypeKatex];
const EMPTY_ATTACHMENTS: readonly Attachment[] = [];
const EMPTY_SIBLINGS: readonly string[] = [];
const LANGUAGE_RE = /language-([^\s]+)/;

const sharedMarkdownComponents: Components = {
  code({ node, className, children, ...props }) {
    const match = LANGUAGE_RE.exec(className || '');
    const rawContent = String(children ?? '');
    const value = rawContent.replace(/\n$/, '');

    if (match || value.includes('\n') || rawContent.endsWith('\n')) {
      return <ChatMessageBlock language={match ? match[1] : ''} value={value} />;
    }

    return (
      <code className={cn('code-inline', className)} {...props}>
        {children}
      </code>
    );
  },
  a: ({ node, ...props }) => <a target="_blank" rel="noopener noreferrer" {...props} />,
  table: ({ node, ...props }) => (
    <div className="prose-table">
      <table {...props} />
    </div>
  ),
  p: ({ node, ...props }) => <div className="prose-p" {...props} />,
};

const MarkdownBlock = memo(({ content, isStreaming }: { content: string; isStreaming: boolean }) => (
  <StreamingContext.Provider value={isStreaming}>
    <ReactMarkdown remarkPlugins={REMARK_PLUGINS} rehypePlugins={REHYPE_PLUGINS} components={sharedMarkdownComponents}>
      {content}
    </ReactMarkdown>
  </StreamingContext.Provider>
));

const Markdown = memo(({ content, isStreaming }: { content: string; isStreaming: boolean }) => {
  const blocks = useMemo(() => splitMarkdownBlocks(content), [content]);
  const lastIndex = blocks.length - 1;

  return (
    <>
      {blocks.map((block, index) => (
        <MarkdownBlock key={index} content={block} isStreaming={isStreaming && index === lastIndex} />
      ))}
    </>
  );
});

interface MessageEditorProps {
  readonly message: ThreadMessage;
  readonly threadId: string;
  readonly onClose: () => void;
  readonly onEditMessage: (
    tid: string,
    mid: string,
    content: string,
    options?: { attachments?: readonly Attachment[]; generateNext?: boolean; instruction?: string },
  ) => void;
  readonly onRegenerate: (tid: string, mid: string, options?: { instruction?: string }) => void;
}

const MessageEditor: FC<MessageEditorProps> = ({ message, threadId, onClose, onEditMessage, onRegenerate }) => {
  const saveAfterEditing = useStore((s) => s.settings.saveAfterEditing);
  const [editContent, setEditContent] = useState(message.content);
  const { attachments, onFileSelect, onPaste, removeAttachment } = useAttachment(message.attachments ?? EMPTY_ATTACHMENTS);
  const [isSearchEnabled, setIsSearchEnabled] = useState(false);

  const handleSaveEdit = () => {
    const contentChanged = editContent.trim() !== message.content.trim();
    const currentAttachments = message.attachments ?? EMPTY_ATTACHMENTS;
    const attachmentsChanged =
      attachments.length !== currentAttachments.length ||
      attachments.some((a, i) => a.id !== currentAttachments[i]?.id || a.url !== currentAttachments[i]?.url);

    const nextOptions = isSearchEnabled ? { instruction: SEARCH_INSTRUCTION } : undefined;

    if (!contentChanged && !attachmentsChanged) {
      if (!saveAfterEditing) {
        onRegenerate(threadId, message.id, nextOptions);
      }
      onClose();
      return;
    }

    onEditMessage(threadId, message.id, editContent, {
      attachments,
      generateNext: !saveAfterEditing,
      instruction: nextOptions?.instruction,
    });
    onClose();
  };

  return (
    <div className="chat-input-edit-container">
      <AttachmentGrid
        attachments={attachments}
        onRemove={removeAttachment}
        className="chat-input-attachments"
        itemClassName="chat-input-attachment-item"
        imgClassName="chat-input-attachment-img"
      />
      <TextareaInput
        value={editContent}
        onChange={(e) => setEditContent(e.target.value)}
        onPaste={onPaste}
        className="chat-input-textarea overflow-hidden"
        minRows={2}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            handleSaveEdit();
          } else if (e.key === 'Escape') {
            onClose();
          }
        }}
        autoFocus
      />
      <div className="chat-input-edit-actions flex-between">
        <div className="flex gap-1">
          <FilePicker multiple accept="image/*" onFileSelect={onFileSelect} title="Attach Image" />
          <ButtonInput onClick={() => setIsSearchEnabled(!isSearchEnabled)} title="Search" className={cn('p-1!', isSearchEnabled && 'text-primary!')}>
            <Globe size={18} />
          </ButtonInput>
        </div>
        <div className="flex gap-2">
          <ButtonInput variant="secondary" onClick={onClose}>
            Cancel
          </ButtonInput>
          <ButtonInput variant="primary" onClick={handleSaveEdit}>
            {saveAfterEditing ? 'Save' : 'Regenerate'}
          </ButtonInput>
        </div>
      </div>
    </div>
  );
};

interface ChatMessageBubbleProps {
  readonly message: ThreadMessage;
  readonly threadId: string;
  readonly siblings?: readonly string[];
  readonly isThinking?: boolean;
  readonly readOnly?: boolean;
}

export const ChatMessageBubble: FC<ChatMessageBubbleProps> = memo(({ message, threadId, siblings, isThinking, readOnly }) => {
  // System messages have no bubble of their own and share the assistant layout.
  const variant = message.role === 'user' ? 'user' : message.role === 'tool' ? 'tool' : 'assistant';
  const streaming = !!isThinking;

  const [copied, setCopy] = useCopy();
  const [isEditing, setIsEditing] = useState(false);
  const streamingText = useStore((s) => (streaming ? s.streamingContent[message.id] : undefined));
  const content = streamingText ?? message.content;
  const smoothedContent = useSmoothTyping(content, streaming);

  const [isRegenerateDropdownOpen, setIsRegenerateDropdownOpen] = useState(false);
  const [customInstruction, setCustomInstruction] = useState('');
  const regenerateTriggerRef = useRef<HTMLButtonElement>(null);

  const onBranch = useChatAction((c, tid: string, mid: string) => c.branchChat(tid, mid));
  const onSwitch = useChatAction((c, mid: string) => c.updateActiveThread((t) => ({ ...t, activeMessageId: findVersionLeaf(t, mid) }), true));
  const onDeleteMessage = useChatAction((c, tid: string, mid: string) => c.deleteMessage(tid, mid));
  const onRegenerate = useChatAction((c, tid: string, mid: string, options?: { instruction?: string }) => c.regenerateMessage(tid, mid, options));
  const onEditMessage = useChatAction(
    (c, tid: string, mid: string, content: string, options?: { attachments?: readonly Attachment[]; generateNext?: boolean; instruction?: string }) =>
      c.editMessage(tid, mid, content, options),
  );

  const regenerate = (options?: { readonly instruction?: string }) => {
    onRegenerate(threadId, message.id, options);
    setIsRegenerateDropdownOpen(false);
    setCustomInstruction('');
  };

  const trimmedInstruction = customInstruction.trim();
  const submitCustomInstruction = () => {
    if (trimmedInstruction) {
      regenerate({ instruction: trimmedInstruction });
    }
  };

  const siblingsList = siblings ?? EMPTY_SIBLINGS;
  const currentIndex = siblingsList.indexOf(message.id);

  const handleCopy = useCallback(() => setCopy(message.content), [message.content, setCopy]);

  const onConfirm = useStoreAction((s, config: ConfirmOptions) => s.setConfirm(config));

  const handleDelete = () =>
    onConfirm({
      title: 'Delete Message',
      message: 'Are you sure you want to delete this message?',
      confirmLabel: 'Delete',
      onConfirm: () => onDeleteMessage(threadId, message.id),
    });

  return (
    <div className="group w-full" data-message-id={message.id}>
      <div className={cn('message-row', variant)}>
        <div className={cn('message-container', variant, readOnly && 'no-actions')}>
          <div className={cn('message-content-wrapper', variant)}>
            {!isEditing && <AttachmentGrid attachments={message.attachments ?? EMPTY_ATTACHMENTS} className="message-attachment-grid mb-2" />}

            {isEditing ? (
              <MessageEditor
                message={message}
                threadId={threadId}
                onClose={() => setIsEditing(false)}
                onEditMessage={onEditMessage}
                onRegenerate={onRegenerate}
              />
            ) : (
              <div className={`message-bubble-${variant}`}>
                {streaming && !content ? (
                  <div className="message-thinking-container">
                    <div className="message-thinking-dot" />
                    <div className="message-thinking-dot message-thinking-dot-delay-1" />
                    <div className="message-thinking-dot message-thinking-dot-delay-2" />
                  </div>
                ) : (
                  <Markdown content={smoothedContent} isStreaming={streaming} />
                )}
              </div>
            )}
          </div>

          {!isEditing && !readOnly && (
            <div className={cn('message-action-bar', streaming && 'opacity-0 pointer-events-none')}>
              <div className="message-actions">
                {siblingsList.length > 1 && (
                  <div className="message-branch-navigation">
                    <ButtonInput disabled={currentIndex <= 0} onClick={() => onSwitch(siblingsList[currentIndex - 1])} title="Previous">
                      <ChevronLeft size={16} />
                    </ButtonInput>
                    <div className="message-branch-indicator">
                      {currentIndex + 1}
                      <span className="message-branch-indicator-slash">/</span>
                      {siblingsList.length}
                    </div>
                    <ButtonInput
                      disabled={currentIndex === siblingsList.length - 1}
                      onClick={() => onSwitch(siblingsList[currentIndex + 1])}
                      title="Next"
                    >
                      <ChevronRight size={16} />
                    </ButtonInput>
                  </div>
                )}

                <ButtonInput onClick={() => onBranch(threadId, message.id)} title="Branch">
                  <GitFork size={16} />
                </ButtonInput>

                <div className="relative">
                  <ButtonInput ref={regenerateTriggerRef} onClick={() => setIsRegenerateDropdownOpen((open) => !open)} title="Regenerate">
                    <RefreshCw size={16} />
                  </ButtonInput>

                  <Dropdown
                    isOpen={isRegenerateDropdownOpen}
                    onClose={() => {
                      setIsRegenerateDropdownOpen(false);
                      setCustomInstruction('');
                    }}
                    triggerRef={regenerateTriggerRef}
                    ignoreRef={regenerateTriggerRef}
                    className="w-55 p-0"
                  >
                    <div className="p-2 border-b border-separator/50">
                      <div className="regenerate-input-wrapper">
                        <input
                          type="text"
                          className="regenerate-input"
                          placeholder="Ask to change response"
                          value={customInstruction}
                          onChange={(e) => setCustomInstruction(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              submitCustomInstruction();
                            }
                          }}
                          autoFocus
                        />
                        <button
                          className={cn('regenerate-submit-btn', trimmedInstruction ? 'bg-primary text-background' : 'text-text-tertiary opacity-50')}
                          onClick={submitCustomInstruction}
                        >
                          <ArrowUp size={14} />
                        </button>
                      </div>
                    </div>
                    <div className="py-1">
                      <DropdownItem icon={RefreshCw} label="Try again" onClick={() => regenerate()} />
                      <DropdownItem
                        icon={ArrowUpDown}
                        label="Add details"
                        onClick={() => regenerate({ instruction: 'Add more details and be more comprehensive.' })}
                      />
                      <DropdownItem
                        icon={Minimize2}
                        label="More concise"
                        onClick={() => regenerate({ instruction: 'Make the response more concise and brief.' })}
                      />
                      <DropdownItem
                        icon={Lightbulb}
                        label="Think longer"
                        onClick={() => regenerate({ instruction: 'Think longer and provide a more deeply reasoned response.' })}
                      />
                    </div>
                  </Dropdown>
                </div>

                <ButtonInput onClick={handleCopy} title="Copy">
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                </ButtonInput>

                <ButtonInput onClick={() => setIsEditing(true)} title="Edit">
                  <Pencil size={16} />
                </ButtonInput>

                <ButtonInput
                  onClick={handleDelete}
                  variant="danger"
                  className="bg-transparent! text-text-secondary! hover:text-danger!"
                  title="Delete"
                >
                  <Trash2 size={16} />
                </ButtonInput>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
