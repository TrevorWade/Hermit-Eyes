import { useEffect, useRef } from "react";
import { useAppStore } from "../../../stores/useAppStore";

export interface UsePlayerShortcutsOptions {
  enabled: boolean;
  menuOpen?: boolean;
  onCloseMenu?: () => void;
  onTogglePlay: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (deltaSeconds: number) => void;
  onToggleMute: () => void;
  onToggleCaptions: () => void;
}

export function usePlayerShortcuts({
  enabled,
  menuOpen = false,
  onCloseMenu,
  onTogglePlay,
  onNext,
  onPrev,
  onSeek,
  onToggleMute,
  onToggleCaptions,
}: UsePlayerShortcutsOptions): void {
  const callbacksRef = useRef({
    menuOpen,
    onCloseMenu,
    onTogglePlay,
    onNext,
    onPrev,
    onSeek,
    onToggleMute,
    onToggleCaptions,
  });

  useEffect(() => {
    callbacksRef.current = {
      menuOpen,
      onCloseMenu,
      onTogglePlay,
      onNext,
      onPrev,
      onSeek,
      onToggleMute,
      onToggleCaptions,
    };
  });

  useEffect(() => {
    if (!enabled) return;

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }

      const { quickAddOpen, collectionPickerVideoId } = useAppStore.getState();
      if (quickAddOpen || collectionPickerVideoId) {
        return;
      }

      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }

      const handlers = callbacksRef.current;

      if (e.key === "Escape" && handlers.menuOpen && handlers.onCloseMenu) {
        e.preventDefault();
        handlers.onCloseMenu();
        return;
      }

      if (e.code === "Space") {
        const isInteractive =
          tag === "button" ||
          tag === "a" ||
          target?.getAttribute?.("role") === "button" ||
          (typeof target?.closest === "function" &&
            Boolean(target.closest('button, a, [role="button"]')));
        if (isInteractive) {
          return;
        }
        e.preventDefault();
        handlers.onTogglePlay();
      } else if (e.key === "c" || e.key === "C") {
        e.preventDefault();
        handlers.onToggleCaptions();
      } else if (e.key === "j" || e.key === "J" || e.key === "ArrowDown") {
        e.preventDefault();
        handlers.onNext();
      } else if (e.key === "k" || e.key === "K" || e.key === "ArrowUp") {
        e.preventDefault();
        handlers.onPrev();
      } else if (e.key === "m" || e.key === "M") {
        e.preventDefault();
        handlers.onToggleMute();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlers.onSeek(-5);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handlers.onSeek(5);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enabled]);
}
