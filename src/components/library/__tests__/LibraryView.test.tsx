import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

const refreshLibraryMock = vi.fn().mockResolvedValue(undefined);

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
      refreshLibrary: refreshLibraryMock,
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
});
