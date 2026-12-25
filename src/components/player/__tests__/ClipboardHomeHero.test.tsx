import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { VideoRecord } from "../../../types/media";
import { ClipboardHomeHero } from "../ClipboardHomeHero";

function makeVideo(id: string, overrides: Partial<VideoRecord> = {}): VideoRecord {
  return {
    id,
    platform: "tiktok",
    original_url: `https://www.tiktok.com/@creator/video/${id}`,
    canonical_url: `https://www.tiktok.com/@creator/video/${id}`,
    platform_video_id: id,
    title: `Clip ${id}`,
    author_name: "Creator",
    author_handle: "@creator",
    notes: "",
    thumbnail_url: null,
    local_thumbnail_path: null,
    local_thumbnail_url: null,
    duration_secs: 30,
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

function renderHero(
  props: Partial<React.ComponentProps<typeof ClipboardHomeHero>> = {}
) {
  return render(
    <ClipboardHomeHero
      resolvingUrl={false}
      savedVideoCount={0}
      lastError={null}
      onWatchFromClipboard={vi.fn()}
      onOpenQuickAdd={vi.fn()}
      onPlaySavedLibrary={vi.fn()}
      onDismissError={vi.fn()}
      onRetryLastError={vi.fn()}
      onOpenOfflineLibrary={vi.fn()}
      {...props}
    />
  );
}

describe("ClipboardHomeHero", () => {
  it("renders supported platforms in a grid-cols-2 layout with zero literal slash separators", () => {
    const { container } = renderHero();

    const platformList = container.querySelector(".grid-cols-2");
    expect(platformList).not.toBeNull();
    expect(platformList?.textContent).toContain("TikTok");
    expect(platformList?.textContent).toContain("Instagram");
    expect(platformList?.textContent).toContain("YouTube Shorts");
    expect(platformList?.textContent).toContain("Facebook Reels");
    expect(platformList?.textContent).not.toContain("/");
  });

  it("does not render the duplicate hermit-eyes-icon.png inside the card", () => {
    const { container } = renderHero();

    const imgs = Array.from(container.querySelectorAll("img"));
    expect(
      imgs.some((img) => img.getAttribute("src")?.includes("hermit-eyes-icon.png"))
    ).toBe(false);
  });

  it("renders an inline detected clipboard preview pill when clipboardOffer is provided", () => {
    const onPlayOffer = vi.fn();
    const onDismissOffer = vi.fn();
    const offerUrl = "https://www.tiktok.com/@creator/video/7400000000000000001";

    renderHero({
      clipboardOffer: { url: offerUrl, platform: "tiktok" },
      onPlayOffer,
      onDismissOffer,
    });

    const pill = screen.getByTestId("clipboard-offer-pill");
    expect(within(pill).getByText("TikTok")).toBeTruthy();
    expect(within(pill).getByText(offerUrl)).toBeTruthy();

    fireEvent.click(within(pill).getByRole("button", { name: /play/i }));
    expect(onPlayOffer).toHaveBeenCalledWith(offerUrl);

    fireEvent.click(
      within(pill).getByRole("button", { name: /dismiss detected link/i })
    );
    expect(onDismissOffer).toHaveBeenCalledTimes(1);
  });

  it("shows Continue Watching / Recent Clips shelf when recentVideos has items", () => {
    const onOpenVideo = vi.fn();
    const videos = Array.from({ length: 7 }, (_, i) =>
      makeVideo(`v-${i}`, { title: `Saved Clip ${i}` })
    );

    renderHero({
      savedVideoCount: videos.length,
      recentVideos: videos,
      onOpenVideo,
    });

    expect(
      screen.getByRole("heading", { name: /continue watching/i })
    ).toBeTruthy();
    expect(screen.queryByText(/how it works/i)).toBeNull();

    // Renders at most 6 recent clips
    expect(screen.getByText("Saved Clip 0")).toBeTruthy();
    expect(screen.getByText("Saved Clip 5")).toBeTruthy();
    expect(screen.queryByText("Saved Clip 6")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /saved clip 0/i }));
    expect(onOpenVideo).toHaveBeenCalledWith("v-0");
  });

  it("shows a concise 3-step How it works strip when recentVideos is empty", () => {
    renderHero({ recentVideos: [] });

    const section = screen.getByRole("region", { name: /how it works/i });
    expect(within(section).getByText("Copy")).toBeTruthy();
    expect(within(section).getByText("Paste / Share")).toBeTruthy();
    expect(within(section).getByText("Watch Offline")).toBeTruthy();
  });
});
