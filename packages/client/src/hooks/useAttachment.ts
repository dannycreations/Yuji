import { useCallback, useState } from 'react';

import { randomId } from '@yuji/client/utilities/CommonUtil';

import type { ChangeEvent, ClipboardEvent } from 'react';
import type { Attachment } from '@yuji/client/app/Schema';

const createImageAttachment = (file: File): Attachment => ({
  id: randomId(),
  type: 'image',
  url: URL.createObjectURL(file),
  name: file.name || 'Pasted Image',
});

export const useAttachment = (initialAttachments: readonly Attachment[] = []) => {
  const [attachments, setAttachments] = useState<readonly Attachment[]>(initialAttachments);

  const onFileSelect = useCallback((e: ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const added: Attachment[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      if (file.type.startsWith('image/')) {
        added.push(createImageAttachment(file));
      }
    }

    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
    }
  }, []);

  const onPaste = useCallback((e: ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items || items.length === 0) return;

    const added: Attachment[] = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          added.push(createImageAttachment(file));
        }
      }
    }

    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
    }
  }, []);

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const clearAttachments = useCallback(() => {
    setAttachments([]);
  }, []);

  return {
    attachments,
    setAttachments,
    onFileSelect,
    onPaste,
    removeAttachment,
    clearAttachments,
  };
};
