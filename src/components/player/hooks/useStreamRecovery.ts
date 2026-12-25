import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from "react";
import { api, formatApiError } from "../../../lib/api";
import { useAppStore } from "../../../stores/useAppStore";
import type { ResolvedMedia } from "../../../types/media";

export interface UseStreamRecoveryOptions {
  media: ResolvedMedia | null;
  pendingSeekRef: MutableRefObject<number | null>;
}

export interface UseStreamRecoveryResult {
  viewMode: "direct" | "embed";
  setViewMode: Dispatch<SetStateAction<"direct" | "embed">>;
  isRecovering: boolean;
  reloadNonce: number;
  triggerReResolve: (
    isAutomatic: boolean,
    resumePosition?: number
  ) => Promise<void>;
  resetRecoveryAttempt: () => void;
  hasAttemptedRecovery: (videoId: string) => boolean;
  markRecoveryAttempted: (videoId: string) => void;
}

function defaultViewMode(media: ResolvedMedia | null): "direct" | "embed" {
  if (!media) return "direct";
  return media.playback_mode !== "embed_fallback" &&
    Boolean(media.stream_proxy_url)
    ? "direct"
    : "embed";
}

export function useStreamRecovery({
  media,
  pendingSeekRef,
}: UseStreamRecoveryOptions): UseStreamRecoveryResult {
  const setActiveMedia = useAppStore((s) => s.setActiveMedia);
  const pushToast = useAppStore((s) => s.pushToast);

  const [viewMode, setViewMode] = useState<"direct" | "embed">(() =>
    defaultViewMode(media)
  );
  const [isRecovering, setIsRecovering] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);

  const prevSourceKeyRef = useRef<string | null>(null);
  const prevMediaIdRef = useRef<string | null>(null);
  const recoveryAttemptedForIdRef = useRef<string | null>(null);
  const recoveryReqRef = useRef(0);
  const isRecoveringRef = useRef(false);

  const sourceKey = media
    ? `${media.id}::${media.stream_proxy_url ?? media.embed_url}::${media.playback_mode}`
    : null;

  useEffect(() => {
    const nextId = media?.id ?? null;
    if (prevMediaIdRef.current !== nextId) {
      prevMediaIdRef.current = nextId;
      // Invalidate any in-flight recovery from the previously active video.
      recoveryReqRef.current += 1;
      isRecoveringRef.current = false;
      setIsRecovering(false);
      recoveryAttemptedForIdRef.current = null;
    }

    if (!media || !sourceKey) {
      prevSourceKeyRef.current = null;
      return;
    }
    if (prevSourceKeyRef.current === sourceKey) {
      return;
    }
    prevSourceKeyRef.current = sourceKey;

    setViewMode(defaultViewMode(media));
    isRecoveringRef.current = false;
    setIsRecovering(false);
  }, [sourceKey, media]);

  const triggerReResolve = useCallback(
    async (isAutomatic: boolean, resumePosition = 0) => {
      if (!media || isRecoveringRef.current) return;
      const requestedId = media.id;
      const reqId = ++recoveryReqRef.current;

      isRecoveringRef.current = true;
      setIsRecovering(true);
      pushToast(
        isAutomatic
          ? "Direct stream expired. Re-resolving URL once..."
          : "Refreshing video stream...",
        "info"
      );

      try {
        const updated = await api.reResolveVideo(requestedId);
        if (
          reqId !== recoveryReqRef.current ||
          useAppStore.getState().activeMedia?.id !== requestedId
        ) {
          return;
        }

        if (
          updated.playback_mode !== "embed_fallback" &&
          updated.stream_proxy_url
        ) {
          pendingSeekRef.current = resumePosition;
          setActiveMedia(updated);
          setViewMode("direct");
          setReloadNonce((n) => n + 1);
          pushToast("Stream refreshed.", "success");
        } else {
          setActiveMedia(updated);
          setViewMode("embed");
          pushToast(
            "Direct stream unavailable. Switched to Embed mode.",
            "warning"
          );
        }
      } catch (err) {
        if (
          reqId !== recoveryReqRef.current ||
          useAppStore.getState().activeMedia?.id !== requestedId
        ) {
          return;
        }
        setViewMode("embed");
        pushToast(
          `Re-resolve failed (${formatApiError(err)}). Using Embed mode.`,
          "warning"
        );
      } finally {
        if (reqId === recoveryReqRef.current) {
          isRecoveringRef.current = false;
          setIsRecovering(false);
        }
      }
    },
    [media, pendingSeekRef, pushToast, setActiveMedia]
  );

  const resetRecoveryAttempt = useCallback(() => {
    recoveryAttemptedForIdRef.current = null;
  }, []);

  const hasAttemptedRecovery = useCallback(
    (videoId: string) => recoveryAttemptedForIdRef.current === videoId,
    []
  );

  const markRecoveryAttempted = useCallback((videoId: string) => {
    recoveryAttemptedForIdRef.current = videoId;
  }, []);

  return {
    viewMode,
    setViewMode,
    isRecovering,
    reloadNonce,
    triggerReResolve,
    resetRecoveryAttempt,
    hasAttemptedRecovery,
    markRecoveryAttempted,
  };
}
