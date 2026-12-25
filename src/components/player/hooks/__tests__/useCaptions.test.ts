import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ResolvedMedia, VideoCaptionsResponse } from "../../../../types/media";

const getVideoCaptionsMock = vi.fn();

vi.mock("../../../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getVideoCaptions: (...args: unknown[]) => getVideoCaptionsMock(...args),
    },
  };
});

import { useAppStore } from "../../../../stores/useAppStore";
import { useCaptions } from "../useCaptions";

function makeMedia(id: string): ResolvedMedia {
  return {
    id,
    platform: "tiktok",
    original_url: `https://www.tiktok.com/@user/video/${id}`,
    canonical_url: `https://www.tiktok.com/@user/video/${id}`,
    platform_video_id: id,
    title: `Video ${id}`,
    author_name: "Author",
    author_handle: "@user",
    notes: "",
    thumbnail_url: null,
    local_thumbnail_path: null,
    local_thumbnail_url: null,
    duration_secs: 30,
    playback_mode: "direct_proxy",
    stream_proxy_url: `http://127.0.0.1:4567/stream/${id}`,
    embed_url: `https://www.tiktok.com/embed/v2/${id}`,
    is_cached_offline: false,
    cached_file_size_bytes: null,
    watch_count: 1,
    created_at: 1000,
    last_watched_at: null,
    last_position_secs: 0,
    collection_ids: [],
    diagnostics: {
      redirect_chain: [],
      extractor_notes: [],
      http_status: 200,
      direct_stream_found: true,
    },
  };
}

function makeCaptionsResponse(trackId: string): VideoCaptionsResponse {
  const track = {
    id: trackId,
    language: "en",
    label: "English",
    is_auto_generated: false,
  };
  return {
    available_tracks: [track],
    track,
    cues: [{ start_secs: 0, end_secs: 5, text: "Hello" }],
  };
}

describe("useCaptions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({ captionsEnabled: true, toasts: [] });
  });

  afterEach(() => {
    useAppStore.setState({ captionsEnabled: false, toasts: [] });
  });

  it("sends null trackId (not stale track from video A) when switching to video B", async () => {
    getVideoCaptionsMock.mockImplementation(
      async (videoId: string, trackId: string | null) =>
        makeCaptionsResponse(trackId ?? `default-${videoId}`)
    );

    const mediaA = makeMedia("vid-a");
    const mediaB = makeMedia("vid-b");

    const { result, rerender } = renderHook(
      ({ media }: { media: ResolvedMedia | null }) =>
        useCaptions({ media, viewMode: "direct", currentTime: 1 }),
      { initialProps: { media: mediaA } }
    );

    await waitFor(() => {
      expect(getVideoCaptionsMock).toHaveBeenCalledWith("vid-a", null);
      expect(result.current.captionsLoading).toBe(false);
    });

    await act(async () => {
      result.current.handleSelectCaptionTrack("track-from-a");
    });

    await waitFor(() => {
      expect(result.current.selectedCaptionTrackId).toBe("track-from-a");
      expect(result.current.captionsLoading).toBe(false);
    });

    getVideoCaptionsMock.mockClear();

    act(() => {
      rerender({ media: mediaB });
    });

    expect(result.current.selectedCaptionTrackId).toBeNull();

    await waitFor(() => {
      expect(getVideoCaptionsMock).toHaveBeenCalledWith("vid-b", null);
      expect(result.current.captionsLoading).toBe(false);
    });
    expect(getVideoCaptionsMock).not.toHaveBeenCalledWith(
      "vid-b",
      "track-from-a"
    );
  });
});
