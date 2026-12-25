import { useCallback, useRef, type TouchEvent } from "react";

export interface UseVerticalSwipeOptions {
  onNext: () => void;
  onPrev: () => void;
}

export function useVerticalSwipe({ onNext, onPrev }: UseVerticalSwipeOptions) {
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);

  const handleTouchStart = useCallback((e: TouchEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-no-swipe="true"]')) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  }, []);

  const handleTouchEnd = useCallback(
    (e: TouchEvent<HTMLDivElement>) => {
      if (!touchStartRef.current) return;
      const touch = e.changedTouches[0];
      if (!touch) {
        touchStartRef.current = null;
        return;
      }
      const deltaY = touch.clientY - touchStartRef.current.y;
      const deltaX = touch.clientX - touchStartRef.current.x;
      touchStartRef.current = null;

      if (Math.abs(deltaY) < 65 || Math.abs(deltaY) < Math.abs(deltaX) * 1.4) {
        return;
      }
      if (deltaY < 0) {
        onNext();
      } else {
        onPrev();
      }
    },
    [onNext, onPrev]
  );

  return {
    handleTouchStart,
    handleTouchEnd,
  };
}
