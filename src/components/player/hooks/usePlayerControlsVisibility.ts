import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";

export interface UsePlayerControlsVisibilityOptions {
  videoRef: RefObject<HTMLVideoElement | null>;
  viewMode: "direct" | "embed";
  isPlaying: boolean;
  isRecovering: boolean;
  sessionLoading: boolean;
}

export function usePlayerControlsVisibility({
  videoRef,
  viewMode,
  isPlaying,
  isRecovering,
  sessionLoading,
}: UsePlayerControlsVisibilityOptions) {
  const hideTimerRef = useRef<number | null>(null);
  const isScrubbingRef = useRef(false);

  const [controlsVisible, setControlsVisible] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);

  const clearHideTimer = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const scheduleHide = useCallback(
    (delayMs = 2200) => {
      clearHideTimer();
      const video = videoRef.current;
      if (
        !video ||
        video.paused ||
        video.ended ||
        menuOpen ||
        isScrubbingRef.current
      ) {
        return;
      }
      hideTimerRef.current = window.setTimeout(() => {
        setControlsVisible(false);
        setMenuOpen(false);
        hideTimerRef.current = null;
      }, delayMs);
    },
    [clearHideTimer, menuOpen, videoRef]
  );

  const revealControls = useCallback(
    (delayMs = 2600) => {
      setControlsVisible(true);
      scheduleHide(delayMs);
    },
    [scheduleHide]
  );

  useEffect(() => {
    return () => clearHideTimer();
  }, [clearHideTimer]);

  // Manage overlay auto-hide whenever playback, recovery, or menu states change.
  useEffect(() => {
    if (
      viewMode === "embed" ||
      !isPlaying ||
      isRecovering ||
      sessionLoading ||
      menuOpen ||
      isScrubbingRef.current
    ) {
      clearHideTimer();
      setControlsVisible(true);
      return;
    }
    scheduleHide(1800);
  }, [
    viewMode,
    isPlaying,
    isRecovering,
    sessionLoading,
    menuOpen,
    clearHideTimer,
    scheduleHide,
  ]);

  const handleDirectMouseMove = useCallback(
    (e: PointerEvent<HTMLDivElement>) => {
      if (e.pointerType !== "mouse") return;
      if (!isPlaying || isRecovering || sessionLoading) return;
      revealControls(2500);
    },
    [isPlaying, isRecovering, sessionLoading, revealControls]
  );

  const handleDirectMouseLeave = useCallback(() => {
    if (isPlaying && !menuOpen && !isScrubbingRef.current) {
      scheduleHide(300);
    }
  }, [isPlaying, menuOpen, scheduleHide]);

  const handleScrubStart = useCallback(() => {
    isScrubbingRef.current = true;
    clearHideTimer();
    setControlsVisible(true);
  }, [clearHideTimer]);

  const handleScrubEnd = useCallback(() => {
    isScrubbingRef.current = false;
    if (isPlaying) {
      scheduleHide(2200);
    }
  }, [isPlaying, scheduleHide]);

  return {
    controlsVisible,
    setControlsVisible,
    menuOpen,
    setMenuOpen,
    clearHideTimer,
    scheduleHide,
    revealControls,
    handleDirectMouseMove,
    handleDirectMouseLeave,
    handleScrubStart,
    handleScrubEnd,
  };
}
