import { useEffect, useRef, useState } from 'react';

import type { RefObject } from 'react';

export const useResizeObserver = (ref: RefObject<HTMLElement | null>): number => {
  const [height, setHeight] = useState(0);
  const frameId = useRef<number | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) {
      setHeight(0);
      return;
    }

    let latestHeight = 0;

    const observer = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      latestHeight = entry.contentRect.height;

      if (frameId.current !== null) return;

      frameId.current = requestAnimationFrame(() => {
        setHeight(latestHeight);
        frameId.current = null;
      });
    });

    observer.observe(el);
    return () => {
      if (frameId.current !== null) {
        cancelAnimationFrame(frameId.current);
        frameId.current = null;
      }
      observer.disconnect();
    };
  }, [ref]);

  return height;
};
