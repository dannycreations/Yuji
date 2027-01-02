import { useEffect, useRef, useState } from 'react';

const FRAME_INTERVAL_MS = 32;

export const useSmoothTyping = (targetText: string, isStreaming: boolean) => {
  const [displayedText, setDisplayedText] = useState(targetText);
  const targetTextRef = useRef(targetText);
  const displayedTextRef = useRef(targetText);
  const wasStreamingRef = useRef(isStreaming);
  const lastUpdateTimeRef = useRef(0);
  const requestRef = useRef<number | null>(null);

  useEffect(() => {
    const wasStreaming = wasStreamingRef.current;
    wasStreamingRef.current = isStreaming;
    targetTextRef.current = targetText;

    if (!isStreaming) {
      if (requestRef.current !== null) {
        cancelAnimationFrame(requestRef.current);
        requestRef.current = null;
      }
      displayedTextRef.current = targetText;
      return;
    }

    if (!wasStreaming || targetText.length < displayedTextRef.current.length) {
      if (requestRef.current !== null) {
        cancelAnimationFrame(requestRef.current);
        requestRef.current = null;
      }
      displayedTextRef.current = targetText;
      setDisplayedText(targetText);
      return;
    }

    if (displayedTextRef.current.length >= targetText.length || requestRef.current !== null) {
      return;
    }

    const animate = (time: number) => {
      const target = targetTextRef.current;
      const current = displayedTextRef.current;

      if (current.length >= target.length) {
        requestRef.current = null;
        return;
      }

      const elapsed = time - lastUpdateTimeRef.current;
      if (elapsed >= FRAME_INTERVAL_MS) {
        const diff = target.length - current.length;
        const speedMultiplier = Math.max(1, diff / 50);
        const targetRate = 60 * speedMultiplier;
        const charsToAdd = Math.ceil((targetRate * elapsed) / 1000);

        if (charsToAdd > 0) {
          const nextLength = Math.min(target.length, current.length + charsToAdd);
          const nextText = target.slice(0, nextLength);
          displayedTextRef.current = nextText;
          setDisplayedText(nextText);
          lastUpdateTimeRef.current = time;

          if (nextLength >= target.length) {
            requestRef.current = null;
            return;
          }
        }
      }

      requestRef.current = requestAnimationFrame(animate);
    };

    lastUpdateTimeRef.current = performance.now();
    requestRef.current = requestAnimationFrame(animate);
  }, [targetText, isStreaming]);

  useEffect(() => {
    return () => {
      if (requestRef.current !== null) {
        cancelAnimationFrame(requestRef.current);
        requestRef.current = null;
      }
    };
  }, []);

  return isStreaming ? displayedText : targetText;
};
