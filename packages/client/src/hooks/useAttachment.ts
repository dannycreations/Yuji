import { useCallback, useRef, useState } from 'react';

import { randomId } from '@yuji/client/utilities/CommonUtil';

import type { ChangeEvent, ClipboardEvent } from 'react';
import type { Attachment } from '@yuji/client/app/Schema';

const EMPTY_ATTACHMENTS: readonly Attachment[] = [];

const createImageAttachment = (file: File): Attachment => ({
  id: randomId(),
  type: 'image',
  url: URL.createObjectURL(file),
  name: file.name || 'Pasted Image',
});

export const useAttachment = (initialAttachments: readonly Attachment[] = EMPTY_ATTACHMENTS) => {
  const [attachments, setAttachments] = useState<readonly Attachment[]>(initialAttachments);
  const createdUrlsRef = useRef<Set<string>>(new Set());

  const addImage = useCallback((file: File, target: Attachment[]) => {
    const attachment = createImageAttachment(file);
    createdUrlsRef.current.add(attachment.url);
    target.push(attachment);
  }, []);

  const onFileSelect = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (files && files.length > 0) {
        const added: Attachment[] = [];
        for (let i = 0; i < files.length; i++) {
          const file = files[i];
          if (file.type.startsWith('image/')) {
            addImage(file, added);
          }
        }
        if (added.length > 0) {
          setAttachments((prev) => [...prev, ...added]);
        }
      }
      e.target.value = '';
    },
    [addImage],
  );

  const onPaste = useCallback(
    (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items || items.length === 0) return;

      const added: Attachment[] = [];
      for (let i = 0; i < items.length; i++) {
        if (!items[i].type.startsWith('image/')) {
          continue;
        }
        const file = items[i].getAsFile();
        if (file) {
          addImage(file, added);
        }
      }
      if (added.length > 0) {
        setAttachments((prev) => [...prev, ...added]);
      }
    },
    [addImage],
  );

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => {
      const target = prev.find((a) => a.id === id);
      if (!target) {
        return prev;
      }
      if (createdUrlsRef.current.delete(target.url)) {
        URL.revokeObjectURL(target.url);
      }
      return prev.filter((a) => a.id !== id);
    });
  }, []);

  const clearAttachments = useCallback(() => {
    setAttachments(EMPTY_ATTACHMENTS);
  }, []);

  return {
    attachments,
    onFileSelect,
    onPaste,
    removeAttachment,
    clearAttachments,
  };
};
