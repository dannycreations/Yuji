import { useEffect, useRef, useState } from 'react';

import type { ChangeEvent } from 'react';

export const useLocalValue = <T extends HTMLInputElement | HTMLTextAreaElement>(
  value: string | number | readonly string[] | undefined,
  onChange?: (e: ChangeEvent<T>) => void,
  debounceMs: number = 300,
) => {
  const isDebounced = debounceMs > 0;
  const [localValue, setLocalValue] = useState(value ?? '');
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingEventRef = useRef<ChangeEvent<T> | null>(null);
  const onChangeRef = useRef(onChange);
  const lastEmittedRef = useRef(value ?? '');
  onChangeRef.current = onChange;

  useEffect(() => {
    if (!isDebounced) {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      pendingEventRef.current = null;
      lastEmittedRef.current = value ?? '';
      return;
    }

    const nextValue = value ?? '';
    // Ignore echoed values from our own debounced emission so rapid typing
    // after a flush is never overwritten.
    if (nextValue === lastEmittedRef.current) {
      return;
    }

    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    pendingEventRef.current = null;
    lastEmittedRef.current = nextValue;
    setLocalValue(nextValue);
  }, [value, isDebounced]);

  const handleChange = (e: ChangeEvent<T>) => {
    if (!isDebounced) {
      onChangeRef.current?.(e);
      return;
    }

    const newValue = e.target.value;
    setLocalValue(newValue);

    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
    }

    const eventAtKeystroke = { target: { value: newValue }, currentTarget: { value: newValue } } as ChangeEvent<T>;
    pendingEventRef.current = eventAtKeystroke;
    timeoutRef.current = setTimeout(() => {
      timeoutRef.current = null;
      pendingEventRef.current = null;
      lastEmittedRef.current = newValue;
      onChangeRef.current?.(eventAtKeystroke);
    }, debounceMs);
  };

  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
        timeoutRef.current = null;
      }
      const pending = pendingEventRef.current;
      if (pending) {
        pendingEventRef.current = null;
        lastEmittedRef.current = pending.target.value;
        onChangeRef.current?.(pending);
      }
    };
  }, []);

  return [isDebounced ? localValue : (value ?? ''), handleChange] as const;
};
