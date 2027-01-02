import { Cause } from 'effect';

export const randomId = (size: number = 8): string => crypto.randomUUID().slice(0, size);

export const joinUrl = (base: string, path: string): string => `${base.replace(/\/+$/, '')}${path}`;

export const getFirstChar = (str: string): string => {
  const trimmed = str.trim();
  if (!trimmed) {
    return '';
  }

  const first = trimmed.codePointAt(0);
  return first ? String.fromCodePoint(first).toUpperCase() : '';
};

export const truncate = (str: string, length: number): string => {
  if (str.length <= length) {
    return str;
  }

  return str.slice(0, length).trim() + '...';
};

export const toTitleCase = (str: string): string => {
  let result = '';
  let capitalizeNext = true;

  for (let i = 0; i < str.length; i++) {
    const char = str[i];
    if (char === '-' || char === '_' || char === ' ') {
      if (result.length > 0 && result[result.length - 1] !== ' ') {
        result += ' ';
      }
      capitalizeNext = true;
    } else {
      result += capitalizeNext ? char.toUpperCase() : char.toLowerCase();
      capitalizeNext = false;
    }
  }

  return result;
};

export const formatError = (err: unknown): string => {
  if (Cause.isCause(err)) {
    return Cause.pretty(err);
  }

  if (err instanceof Error) {
    return err.message;
  }

  if (typeof err === 'string') {
    return err;
  }

  const msg = (err as { readonly message?: string } | null | undefined)?.message;
  if (msg) return msg;

  try {
    return JSON.stringify(err) ?? String(err);
  } catch {
    return String(err);
  }
};

export const downloadFile = (content: string, filename: string, type = 'text/plain') => {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
