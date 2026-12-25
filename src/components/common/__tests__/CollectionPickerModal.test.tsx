import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ResolvedMedia, VideoRecord } from "../../../types/media";

const mockedApi = vi.hoisted(() => ({
  updateVideoProgress: vi.fn(),
  setVideoCollections: vi.fn(),
  listCollections: vi.fn(),
  createCollection: vi.fn(),
  listVideos: vi.fn(),
}));

vi.mock("../../../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../../lib/api")>(
    "../../../lib/api"
  );
  return {
    ...actual,
    api: mockedApi,
  };
});

import { useAppStore } from "../../../stores/useAppStore";
import { CollectionPickerModal } from "../CollectionPickerModal";

function makeMedia(id: string, collectionIds: string[]): ResolvedMedia {
  return {
    id,
    platform: "tiktok",
    original_url: `https://www.tiktok.com/@c/video/${id}`,
    canonical_url: `https://www.tiktok.com/@c/video/${id}`,
    platform_video_id: id,
    title: "Test Clip",
    author_name: "Creator",
    author_handle: "@c",
    notes: "",
    thumbnail_url: null,
    local_thumbnail_path: null,
    local_thumbnail_url: null,
    duration_secs: 20,
    playback_mode: "direct_proxy",
    stream_proxy_url: `http://127.0.0.1/stream/${id}`,
    embed_url: `https://www.tiktok.com/embed/${id}`,
    is_cached_offline: false,
    cached_file_size_bytes: null,
    watch_count: 1,
    created_at: 1000,
    last_watched_at: null,
    last_position_secs: 0,
    collection_ids: collectionIds,
    diagnostics: {
      redirect_chain: [],
      extractor_notes: [],
      http_status: 200,
      direct_stream_found: true,
    },
  };
}

function makeVideo(id: string, overrides: Partial<VideoRecord> = {}): VideoRecord {
  return {
    id,
    platform: "tiktok",
    original_url: `https://www.tiktok.com/@c/video/${id}`,
    canonical_url: `https://www.tiktok.com/@c/video/${id}`,
    platform_video_id: id,
    title: "Test Clip",
    author_name: "Creator",
    author_handle: "@c",
    notes: "",
    thumbnail_url: null,
    local_thumbnail_path: null,
    local_thumbnail_url: null,
    duration_secs: 20,
    embed_url: `https://www.tiktok.com/embed/${id}`,
    local_video_path: null,
    is_cached_offline: false,
    cached_file_size_bytes: null,
    last_position_secs: 0,
    watch_count: 1,
    created_at: 1000,
    last_watched_at: null,
    cached_at: null,
    last_accessed_at: null,
    collection_ids: [],
    ...overrides,
  };
}

describe("CollectionPickerModal", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedApi.listCollections.mockResolvedValue([]);
    mockedApi.listVideos.mockResolvedValue([]);

    useAppStore.setState({
      activeView: "feed",
      collectionPickerVideoId: "v1",
      activeMedia: makeMedia("v1", []),
      videos: [makeVideo("v1", { collection_ids: [] })],
      videosById: { v1: makeVideo("v1", { collection_ids: [] }) },
      collections: [
        {
          id: "c1",
          name: "Saved",
          accent_color: "#A855F7",
          icon: null,
          created_at: 1,
          video_count: 0,
        },
      ],
      toasts: [],
    });
  });

  it("preserves unsaved toggle state when saveVideoProgress replaces activeMedia object identity", async () => {
    mockedApi.updateVideoProgress.mockResolvedValueOnce(
      makeVideo("v1", { last_position_secs: 5, collection_ids: [] })
    );

    render(<CollectionPickerModal />);

    const collectionBtn = screen.getByRole("button", { name: /Saved/i });
    expect(collectionBtn.className).not.toContain("border-neon-violet/50");

    fireEvent.click(collectionBtn);
    expect(collectionBtn.className).toContain("border-neon-violet/50");

    await act(async () => {
      await useAppStore.getState().saveVideoProgress("v1", 5, false);
    });

    expect(screen.getByRole("button", { name: /Saved/i }).className).toContain(
      "border-neon-violet/50"
    );
  });

  it("keeps the modal open when saveVideoCollections returns false", async () => {
    mockedApi.setVideoCollections.mockRejectedValueOnce({
      code: "storage",
      message: "Database busy",
    });

    render(<CollectionPickerModal />);

    fireEvent.click(screen.getByRole("button", { name: /Save Membership/i }));

    await act(async () => {
      await Promise.resolve();
    });

    expect(useAppStore.getState().collectionPickerVideoId).toBe("v1");
    expect(screen.getByText("Add to Collections")).toBeInTheDocument();
  });
});
