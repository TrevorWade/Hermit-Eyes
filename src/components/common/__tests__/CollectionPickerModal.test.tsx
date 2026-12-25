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

    const collectionRow = screen.getByRole("checkbox", { name: /Saved/i });
    expect(collectionRow).toHaveAttribute("aria-checked", "false");
    expect(collectionRow.className).not.toContain("border-neon-blue/50");

    fireEvent.click(collectionRow);
    expect(collectionRow).toHaveAttribute("aria-checked", "true");
    expect(collectionRow.className).toContain("border-neon-blue/50");

    await act(async () => {
      await useAppStore.getState().saveVideoProgress("v1", 5, false);
    });

    const refreshedRow = screen.getByRole("checkbox", { name: /Saved/i });
    expect(refreshedRow).toHaveAttribute("aria-checked", "true");
    expect(refreshedRow.className).toContain("border-neon-blue/50");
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

  it("exposes dialog ARIA attributes, accessible labels, and standardized design tokens", () => {
    const { container } = render(<CollectionPickerModal />);

    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    const labelledBy = dialog.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)).toHaveTextContent(
      "Add to Collections"
    );

    expect(
      screen.getByRole("button", { name: "Close collection picker" })
    ).toBeInTheDocument();
    expect(screen.getByLabelText("New collection name")).toBeInTheDocument();

    expect(dialog.className).toContain("rounded-2xl");
    expect(dialog.className).not.toContain("rounded-3xl");
    expect(container.innerHTML).not.toContain("neon-violet");

    const saveBtn = screen.getByRole("button", { name: /Save Membership/i });
    expect(saveBtn.className).toContain("bg-cta-fill");
  });

  it("closes on Escape key press", () => {
    render(<CollectionPickerModal />);

    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.keyDown(document, { key: "Escape" });

    expect(useAppStore.getState().collectionPickerVideoId).toBeNull();
  });

  it("auto-selects a newly created collection returned by createCollection", async () => {
    const created = {
      id: "c-new",
      name: "Favorites",
      accent_color: "#2F91EB",
      icon: null,
      created_at: 2,
    };
    mockedApi.createCollection.mockResolvedValueOnce(created);
    mockedApi.listCollections.mockResolvedValueOnce([
      {
        id: "c1",
        name: "Saved",
        accent_color: "#A855F7",
        icon: null,
        created_at: 1,
        video_count: 0,
      },
      { ...created, video_count: 0 },
    ]);

    render(<CollectionPickerModal />);

    const input = screen.getByLabelText("New collection name");
    fireEvent.change(input, { target: { value: "Favorites" } });
    fireEvent.click(screen.getByRole("button", { name: /Create/i }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    const newRow = screen.getByRole("checkbox", { name: /Favorites/i });
    expect(newRow).toHaveAttribute("aria-checked", "true");
    expect(input).toHaveValue("");
  });
});
