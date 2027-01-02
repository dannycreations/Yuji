import { cn } from 'cn';
import { ArrowUp, ChevronUp, Globe, Square } from 'lucide-react';
import { startTransition, useEffect, useMemo, useRef, useState } from 'react';

import { AttachmentGrid } from '@yuji/client/components/shared/AttachmentGrid';
import { ButtonInput, TextareaInput } from '@yuji/client/components/shared/InputArea';
import { FilePicker, ModelPicker } from '@yuji/client/components/shared/PickerArea';
import { getCurrentModelId, getModelName } from '@yuji/client/helpers/ModelHelper';
import { useAttachment } from '@yuji/client/hooks/useAttachment';
import { useChatAction, useStore, useStoreAction } from '@yuji/client/hooks/useStore';

import type { FC, KeyboardEvent } from 'react';
import type { Attachment, GlobalSetting } from '@yuji/client/app/Schema';

interface ChatInputProps {
  readonly onSend: (text: string, attachments: readonly Attachment[], options?: { readonly search?: boolean }) => void;
  readonly onStop: () => void;
  readonly isLoading: boolean;
  readonly initialInput?: string;
}

export const ChatInput: FC<ChatInputProps> = ({ onSend, onStop, isLoading, initialInput }) => {
  const [input, setInput] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (initialInput) {
      setInput(initialInput);
      textareaRef.current?.focus();
    }
  }, [initialInput]);

  const [isSearchEnabled, setIsSearchEnabled] = useState(false);
  const { attachments, onFileSelect, onPaste, removeAttachment, clearAttachments } = useAttachment();

  const settingsModel = useStore((s) => s.settings.model);
  const disabledModels = useStore((s) => s.settings.disabledModels);
  const enterToSend = useStore((s) => s.settings.enterToSend);
  const activeThreadId = useStore((s) => s.activeThreadId);
  const activeThreadModel = useStore((s) => s.activeThread?.general?.model);
  const availableModels = useStore((s) => s.availableModels);

  const updateSetting = useStoreAction((s, updates: Partial<GlobalSetting>) => s.updateSetting(updates));
  const updateThreadModel = useChatAction((c, tid: string, model: string) =>
    c.updateThreadHeader(tid, (h) => ({
      ...h,
      general: { ...h.general, model },
    })),
  );

  const [showModelPicker, setShowModelPicker] = useState(false);
  const [optimisticModelId, setOptimisticModelId] = useState<string | null>(null);
  const pickerRef = useRef<HTMLDivElement>(null);

  const currentModelId = useMemo(
    () => getCurrentModelId(activeThreadModel, settingsModel, disabledModels, availableModels),
    [activeThreadModel, settingsModel, disabledModels, availableModels],
  );

  const handleModelSelect = (modelId: string) => {
    setOptimisticModelId(modelId);
    setShowModelPicker(false);

    startTransition(() => {
      if (activeThreadId) {
        updateThreadModel(activeThreadId, modelId);
      } else {
        updateSetting({ model: modelId });
      }
    });
  };

  if (optimisticModelId !== null && optimisticModelId === currentModelId) {
    setOptimisticModelId(null);
  }

  const trimmedInput = input.trim();
  const canSubmit = isLoading || trimmedInput.length > 0 || attachments.length > 0;

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey && enterToSend) {
      e.preventDefault();
      handleSubmit();
    }
  };

  const handleSubmit = () => {
    if (isLoading) {
      onStop();
      return;
    }

    if (!trimmedInput && attachments.length === 0) {
      return;
    }

    onSend(trimmedInput, attachments, {
      search: isSearchEnabled,
    });
    setInput('');
    clearAttachments();
    setIsSearchEnabled(false);
  };

  return (
    <div className="chat-input-wrapper">
      <div className="chat-input-container shadow-2xl">
        <AttachmentGrid
          attachments={attachments}
          onRemove={removeAttachment}
          className="chat-input-attachments scrollbar-hide"
          itemClassName="chat-input-attachment-item"
          imgClassName="chat-input-attachment-img"
        />

        <TextareaInput
          ref={textareaRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={onPaste}
          placeholder="Type your message here..."
          className="chat-input-textarea"
          minRows={2}
          maxRows={6}
        />

        <div className="chat-input-actions">
          <div className="chat-input-action-group">
            <div className="relative" ref={pickerRef}>
              <ButtonInput onClick={() => setShowModelPicker(!showModelPicker)} title="Select Model" className="p-1! gap-1">
                <span className="text-xs font-bold text-text-secondary pl-1 truncate max-w-[120px]">
                  {getModelName(availableModels, optimisticModelId || currentModelId)}
                </span>
                <ChevronUp size={14} className="text-text-secondary" />
              </ButtonInput>

              <ModelPicker
                isOpen={showModelPicker}
                triggerRef={pickerRef}
                ignoreRef={pickerRef}
                className="model-picker-dropdown -translate-y-3"
                currentModel={currentModelId}
                onSelect={handleModelSelect}
                onClose={() => setShowModelPicker(false)}
              />
            </div>

            <FilePicker multiple accept="image/*" onFileSelect={onFileSelect} title="Attach Image" />

            <ButtonInput
              onClick={() => setIsSearchEnabled(!isSearchEnabled)}
              title="Search"
              className={cn('p-1!', isSearchEnabled && 'text-primary!')}
            >
              <Globe size={18} />
            </ButtonInput>
          </div>

          <button onClick={handleSubmit} disabled={!canSubmit} className={cn('chat-input-submit', canSubmit ? 'active' : 'inactive')}>
            {isLoading ? <Square size={16} fill="currentColor" /> : <ArrowUp size={20} />}
          </button>
        </div>
      </div>
    </div>
  );
};
