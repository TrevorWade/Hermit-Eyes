import { useEffect, useRef, type RefObject } from "react";
import { setPlaybackWakeLock } from "../../../lib/wakeLock";

export interface UsePlaybackWakeLockOptions {
  active: boolean;
  mediaId: string | null;
  videoRef: RefObject<HTMLVideoElement | null>;
  onPause: () => void;
  saveProgress: (
    videoId: string,
    positionSecs: number,
    completed: boolean
  ) => Promise<unknown> | void;
}

export function usePlaybackWakeLock({
  active,
  mediaId,
  videoRef,
  onPause,
  saveProgress,
}: UsePlaybackWakeLockOptions): void {
  const mediaIdRef = useRef(mediaId);
  const videoRefRef = useRef(videoRef);
  const onPauseRef = useRef(onPause);
  const saveProgressRef = useRef(saveProgress);

  useEffect(() => {
    mediaIdRef.current = mediaId;
    videoRefRef.current = videoRef;
    onPauseRef.current = onPause;
    saveProgressRef.current = saveProgress;
  });

  useEffect(() => {
    void setPlaybackWakeLock(active && !document.hidden);
  }, [active]);

  useEffect(() => {
    const pauseAndRelease = () => {
      const video = videoRefRef.current.current;
      if (video && !video.paused) {
        video.pause();
        onPauseRef.current();
        if (mediaIdRef.current) {
          void saveProgressRef.current(
            mediaIdRef.current,
            video.currentTime,
            false
          );
        }
      }
      void setPlaybackWakeLock(false);
    };

    const onVisibilityChange = () => {
      if (document.hidden) {
        pauseAndRelease();
      }
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", pauseAndRelease);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", pauseAndRelease);
      void setPlaybackWakeLock(false);
    };
  }, []);
}
