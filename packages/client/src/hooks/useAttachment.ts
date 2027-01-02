import { useCallback, useState } from 'react';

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

  const appendImages = useCallback((files: Iterable<File | null>) => {
    const added: Attachment[] = [];
    for (const file of files) {
      if (file && file.type.startsWith('image/')) {
        added.push(createImageAttachment(file));
      }
    }

    if (added.length > 0) {
      setAttachments((prev) => [...prev, ...added]);
    }
  }, []);

  const onFileSelect = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files;
      if (files && files.length > 0) {
        appendImages(files);
      }
    },
    [appendImages],
  );

  const onPaste = useCallback(
    (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items || items.length === 0) return;

      const files: Array<File | null> = [];
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith('image/')) {
          files.push(items[i].getAsFile());
        }
      }
      if (files.length > 0) {
        appendImages(files);
      }
    },
    [appendImages],
  );

  const removeAttachment = useCallback((id: string) => {
    setAttachments((prev) => prev.filter((a) => a.id !== id));
  }, []);

  const clearAttachments = useCallback(() => {
    setAttachments(EMPTY_ATTACHMENTS);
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
