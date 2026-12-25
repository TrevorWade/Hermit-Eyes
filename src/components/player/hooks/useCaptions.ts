import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api, formatApiError } from "../../../lib/api";
import { useAppStore } from "../../../stores/useAppStore";
import type {
  CaptionCue,
  CaptionTrackInfo,
  ResolvedMedia,
} from "../../../types/media";

export interface UseCaptionsOptions {
  media: ResolvedMedia | null;
  viewMode: "direct" | "embed";
  currentTime: number;
}

export function useCaptions({
  media,
  viewMode,
  currentTime,
}: UseCaptionsOptions) {
  const captionsEnabled = useAppStore((s) => s.captionsEnabled);
  const setCaptionsEnabled = useAppStore((s) => s.setCaptionsEnabled);
  const pushToast = useAppStore((s) => s.pushToast);

  const prevMediaIdRef = useRef<string | null>(null);
  const captionReqRef = useRef(0);

  const [captionTracks, setCaptionTracks] = useState<CaptionTrackInfo[]>([]);
  const [selectedTrack, setSelectedTrack] = useState<{
    videoId: string;
    id: string;
  } | null>(null);
  const [captionCues, setCaptionCues] = useState<CaptionCue[]>([]);
  const [captionsLoading, setCaptionsLoading] = useState(false);
  const [captionsCheckedForId, setCaptionsCheckedForId] = useState<
    string | null
  >(null);

  const mediaId = media?.id ?? null;
  const mediaCaptionTracks = media?.caption_tracks;
  const selectedCaptionTrackId =
    selectedTrack && mediaId && selectedTrack.videoId === mediaId
      ? selectedTrack.id
      : null;

  // Reset caption state cleanly when switching to a different video.
  useEffect(() => {
    if (prevMediaIdRef.current === mediaId) {
      if (mediaCaptionTracks?.length) {
        setCaptionTracks((prev) =>
          prev.length === 0 ? mediaCaptionTracks : prev
        );
      }
      return;
    }
    prevMediaIdRef.current = mediaId;
    captionReqRef.current += 1;
    setCaptionTracks(mediaCaptionTracks ?? []);
    setSelectedTrack(null);
    setCaptionCues([]);
    setCaptionsLoading(false);
    setCaptionsCheckedForId(null);
  }, [mediaId, mediaCaptionTracks]);

  const loadCaptions = useCallback(
    async (
      videoId: string,
      trackId: string | null,
      notifyIfEmpty: boolean
    ) => {
      const reqId = ++captionReqRef.current;
      setCaptionsLoading(true);
      try {
        const res = await api.getVideoCaptions(videoId, trackId);
        if (reqId !== captionReqRef.current) return;
        setCaptionTracks(res.available_tracks);
        setSelectedTrack(
          res.track?.id ? { videoId, id: res.track.id } : null
        );
        setCaptionCues(res.cues);
        setCaptionsCheckedForId(videoId);
        if (res.cues.length === 0 && notifyIfEmpty) {
          pushToast("No closed captions available for this video.", "info");
          setCaptionsEnabled(false);
        }
      } catch (err) {
        if (reqId !== captionReqRef.current) return;
        setCaptionsCheckedForId(videoId);
        if (notifyIfEmpty) {
          pushToast(
            `Could not load closed captions: ${formatApiError(err)}`,
            "warning"
          );
          setCaptionsEnabled(false);
        }
      } finally {
        if (reqId === captionReqRef.current) {
          setCaptionsLoading(false);
        }
      }
    },
    [pushToast, setCaptionsEnabled]
  );

  useEffect(() => {
    if (
      !mediaId ||
      !captionsEnabled ||
      viewMode !== "direct" ||
      captionsLoading ||
      captionsCheckedForId === mediaId
    ) {
      return;
    }
    void loadCaptions(mediaId, selectedCaptionTrackId, false);
  }, [
    mediaId,
    captionsEnabled,
    viewMode,
    captionsLoading,
    captionsCheckedForId,
    selectedCaptionTrackId,
    loadCaptions,
  ]);

  const handleToggleCaptions = useCallback(() => {
    if (!mediaId) return;
    if (captionsCheckedForId === mediaId && captionCues.length === 0) {
      setCaptionsEnabled(false);
      pushToast("No closed captions available for this video.", "info");
      return;
    }
    const next = !captionsEnabled;
    setCaptionsEnabled(next);
    if (next && captionsCheckedForId !== mediaId && !captionsLoading) {
      void loadCaptions(mediaId, selectedCaptionTrackId, true);
    }
  }, [
    mediaId,
    captionsCheckedForId,
    captionCues.length,
    captionsEnabled,
    captionsLoading,
    selectedCaptionTrackId,
    setCaptionsEnabled,
    pushToast,
    loadCaptions,
  ]);

  const handleSelectCaptionTrack = useCallback(
    (trackId: string) => {
      if (!mediaId) return;
      setSelectedTrack({ videoId: mediaId, id: trackId });
      if (!captionsEnabled) {
        setCaptionsEnabled(true);
      }
      void loadCaptions(mediaId, trackId, true);
    },
    [mediaId, captionsEnabled, setCaptionsEnabled, loadCaptions]
  );

  const activeCaptionText = useMemo(() => {
    if (!captionsEnabled || captionCues.length === 0) return null;
    const active = captionCues.filter(
      (cue) => currentTime >= cue.start_secs && currentTime <= cue.end_secs
    );
    if (active.length === 0) return null;
    const seen = new Set<string>();
    const lines: string[] = [];
    for (const cue of active) {
      const txt = cue.text.trim();
      if (txt && !seen.has(txt)) {
        seen.add(txt);
        lines.push(txt);
      }
      if (lines.length >= 2) break;
    }
    return lines.length > 0 ? lines.join("\n") : null;
  }, [captionsEnabled, captionCues, currentTime]);

  const captionsUnavailable = Boolean(
    mediaId && captionsCheckedForId === mediaId && captionCues.length === 0
  );

  return {
    captionsEnabled,
    captionTracks,
    selectedCaptionTrackId,
    captionsLoading,
    captionsUnavailable,
    activeCaptionText,
    handleToggleCaptions,
    handleSelectCaptionTrack,
  };
}
