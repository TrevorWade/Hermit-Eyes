import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const refreshLibraryMock = vi.fn().mockResolvedValue(undefined);
const loadMoreVideosMock = vi.fn().mockResolvedValue(undefined);

vi.mock("../../../stores/useAppStore", async (importOriginal) => {
  return importOriginal<typeof import("../../../stores/useAppStore")>();
});

import { useAppStore } from "../../../stores/useAppStore";
import { LibraryView } from "../LibraryView";

describe("LibraryView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      videos: [],
      libraryLoading: false,
      searchQuery: "",
      platformFilter: null,
      offlineOnly: false,
      activeCollectionId: null,
      collections: [],
      sort: "recent",
      librarySearchFocusToken: 0,
      hasMoreVideos: false,
      refreshLibrary: refreshLibraryMock,
      loadMoreVideos: loadMoreVideosMock,
    });
  });

  it("consumes librarySearchFocusToken on mount so subsequent remounts do not autofocus search", () => {
    useAppStore.setState({ librarySearchFocusToken: 1 });

    const { unmount } = render(<LibraryView />);
    const firstInput = screen.getByLabelText("Search library");
    expect(document.activeElement).toBe(firstInput);
    expect(useAppStore.getState().librarySearchFocusToken).toBe(0);

    unmount();

    render(<LibraryView />);
    const secondInput = screen.getByLabelText("Search library");
    expect(document.activeElement).not.toBe(secondInput);
  });

  it("flushes un-debounced search input before refreshing when clicking a filter or sort control", () => {
    render(<LibraryView />);

    const searchInput = screen.getByLabelText("Search library");
    fireEvent.change(searchInput, { target: { value: "cats" } });

    // Before debounce fires, store still has empty searchQuery
    expect(useAppStore.getState().searchQuery).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "TikTok" }));

    expect(useAppStore.getState().searchQuery).toBe("cats");
    expect(useAppStore.getState().platformFilter).toBe("tiktok");
    expect(refreshLibraryMock).toHaveBeenCalledTimes(1);

    fireEvent.change(searchInput, { target: { value: "dogs" } });
    fireEvent.change(screen.getByLabelText("Sort videos"), {
      target: { value: "duration" },
    });

    expect(useAppStore.getState().searchQuery).toBe("dogs");
    expect(useAppStore.getState().sort).toBe("duration");
    expect(refreshLibraryMock).toHaveBeenCalledTimes(2);
  });

  it("renders tailored offline empty state when offlineOnly is true and videos is empty", () => {
    useAppStore.setState({
      offlineOnly: true,
      videos: [],
      libraryLoading: false,
    });

    render(<LibraryView />);

    expect(screen.getByText("No videos saved offline yet")).toBeInTheDocument();
  });

  it("renders Load More button when hasMoreVideos is true and calls loadMoreVideos", () => {
    useAppStore.setState({
      hasMoreVideos: true,
      videos: [
        {
          id: "v-1",
          platform: "tiktok",
          original_url: "https://www.tiktok.com/@a/video/1",
          canonical_url: "https://www.tiktok.com/@a/video/1",
          platform_video_id: "1",
          title: "Clip 1",
          author_name: "A",
          author_handle: "@a",
          notes: "",
          thumbnail_url: null,
          local_thumbnail_path: null,
          local_thumbnail_url: null,
          duration_secs: 15,
          embed_url: "https://www.tiktok.com/embed/v2/1",
          local_video_path: null,
          is_cached_offline: false,
          cached_file_size_bytes: null,
          last_position_secs: 0,
          watch_count: 1,
          created_at: 1700000000,
          last_watched_at: null,
          cached_at: null,
          last_accessed_at: null,
          collection_ids: [],
        },
      ],
    });

    render(<LibraryView />);

    const loadMoreBtn = screen.getByRole("button", { name: "Load More" });
    expect(loadMoreBtn).toBeInTheDocument();

    fireEvent.click(loadMoreBtn);
    expect(loadMoreVideosMock).toHaveBeenCalledTimes(1);
  });
});
