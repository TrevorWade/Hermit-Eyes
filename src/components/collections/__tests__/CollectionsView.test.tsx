import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { api } from "../../../lib/api";
import { useAppStore } from "../../../stores/useAppStore";
import type { CollectionSummary, VideoRecord } from "../../../types/media";
import { CollectionsView } from "../CollectionsView";

const SAMPLE_COLLECTION: CollectionSummary = {
  id: "col-1",
  name: "Favorites",
  accent_color: "#2F91EB",
  icon: null,
  created_at: 1700000000,
  video_count: 2,
};

describe("CollectionsView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAppStore.setState({
      collections: [SAMPLE_COLLECTION],
      createCollection: vi.fn().mockResolvedValue(null),
      renameCollection: vi.fn().mockResolvedValue(true),
      deleteCollection: vi.fn().mockResolvedValue(undefined),
      setActiveCollectionId: vi.fn(),
      setActiveView: vi.fn(),
      refreshLibrary: vi.fn().mockResolvedValue(undefined),
      upsertVideosInCache: vi.fn(),
      playFromQueue: vi.fn().mockResolvedValue(undefined),
      pushToast: vi.fn(),
    });
  });

  it("exposes radiogroup, radio, and aria-checked on edit color swatches", () => {
    render(<CollectionsView />);

    fireEvent.click(screen.getByRole("button", { name: "Rename Favorites" }));

    const editRadioGroup = screen.getByRole("radiogroup", {
      name: /edit collection color/i,
    });
    expect(editRadioGroup).toBeInTheDocument();

    const radios = Array.from(
      editRadioGroup.querySelectorAll('[role="radio"]')
    );
    expect(radios.length).toBeGreaterThan(0);

    const checked = radios.filter(
      (el) => el.getAttribute("aria-checked") === "true"
    );
    expect(checked).toHaveLength(1);
    expect(checked[0]).toHaveAttribute("aria-label", "Select color #2F91EB");

    const nextSwatch = radios.find(
      (el) => el.getAttribute("aria-label") === "Select color #A855F7"
    );
    expect(nextSwatch).toBeDefined();
    fireEvent.click(nextSwatch!);

    expect(nextSwatch).toHaveAttribute("aria-checked", "true");
    expect(checked[0]).toHaveAttribute("aria-checked", "false");
  });

  it("shows a loading spinner inside Play Feed while loading that collection", async () => {
    let resolveList!: (items: VideoRecord[]) => void;
    const listVideosSpy = vi.spyOn(api, "listVideos").mockImplementation(
      () =>
        new Promise<VideoRecord[]>((resolve) => {
          resolveList = resolve;
        })
    );

    render(<CollectionsView />);

    const playButton = screen.getByRole("button", { name: /Play Feed/i });
    expect(playButton).not.toBeDisabled();

    fireEvent.click(playButton);

    expect(playButton).toBeDisabled();
    expect(playButton.querySelector(".animate-spin")).not.toBeNull();
    expect(listVideosSpy).toHaveBeenCalledWith(
      { collection_id: "col-1" },
      "recent",
      200,
      0
    );

    await act(async () => {
      resolveList([]);
    });

    expect(playButton).not.toBeDisabled();
    expect(playButton.querySelector(".animate-spin")).toBeNull();
  });
});
