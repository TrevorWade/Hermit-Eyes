import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ResolvedMedia } from "../../../types/media";
import { EmbedFallbackPlayer } from "../EmbedFallbackPlayer";

function makeMedia(overrides: Partial<ResolvedMedia> = {}): ResolvedMedia {
  return {
    id: "vid-1",
    platform: "instagram",
    original_url: "https://www.instagram.com/reel/ABC123/",
    canonical_url: "https://www.instagram.com/reel/ABC123/",
    platform_video_id: "ABC123",
    title: "Test Instagram Reel",
    author_name: "Creator",
    author_handle: "@creator",
    notes: "",
    thumbnail_url: null,
    local_thumbnail_path: null,
    local_thumbnail_url: null,
    duration_secs: 20,
    embed_url: "https://www.instagram.com/reel/ABC123/embed/",
    is_cached_offline: false,
    cached_file_size_bytes: null,
    last_position_secs: 0,
    watch_count: 1,
    created_at: 1000,
    last_watched_at: null,
    collection_ids: [],
    playback_mode: "embed_fallback",
    stream_proxy_url: null,
    diagnostics: {
      redirect_chain: [],
      http_status: null,
      extractor_notes: [],
      direct_stream_found: false,
    },
    ...overrides,
  };
}

describe("EmbedFallbackPlayer", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses dark bg-surface-2 instead of bg-white for Instagram embed container", () => {
    const { container } = render(
      <EmbedFallbackPlayer
        media={makeMedia({ platform: "instagram" })}
        captionsEnabled={false}
        isRecovering={false}
        onRetryDirect={vi.fn()}
        onSwitchToDirect={vi.fn()}
      />
    );

    const iframe = screen.getByTitle("Test Instagram Reel");
    const wrapper = iframe.parentElement;
    expect(wrapper?.className).toContain("bg-surface-2");
    expect(container.innerHTML).not.toContain("bg-white");
  });

  it("applies sandbox attribute to the embed iframe", () => {
    render(
      <EmbedFallbackPlayer
        media={makeMedia()}
        captionsEnabled={false}
        isRecovering={false}
        onRetryDirect={vi.fn()}
        onSwitchToDirect={vi.fn()}
      />
    );

    const iframe = screen.getByTitle("Test Instagram Reel");
    const sandbox = iframe.getAttribute("sandbox");
    expect(sandbox).toBeTruthy();
    expect(sandbox).toContain("allow-scripts");
    expect(sandbox).toContain("allow-same-origin");
    expect(sandbox).toContain("allow-presentation");
    expect(sandbox).toContain("allow-popups");
  });

  it("shows loading state until iframe onLoad fires", () => {
    render(
      <EmbedFallbackPlayer
        media={makeMedia()}
        captionsEnabled={false}
        isRecovering={false}
        onRetryDirect={vi.fn()}
        onSwitchToDirect={vi.fn()}
      />
    );

    expect(screen.getByText(/loading embed/i)).toBeTruthy();

    const iframe = screen.getByTitle("Test Instagram Reel");
    fireEvent.load(iframe);

    expect(screen.queryByText(/loading embed/i)).toBeNull();
  });

  it("shows fallback message and safe Open Original link after 8s timeout", () => {
    vi.useFakeTimers();

    render(
      <EmbedFallbackPlayer
        media={makeMedia({
          canonical_url: "https://www.instagram.com/reel/ABC123/",
        })}
        captionsEnabled={false}
        isRecovering={false}
        onRetryDirect={vi.fn()}
        onSwitchToDirect={vi.fn()}
      />
    );

    expect(screen.getByText(/loading embed/i)).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(8000);
    });

    expect(screen.queryByText(/loading embed/i)).toBeNull();
    expect(screen.getByText(/taking longer than expected/i)).toBeTruthy();

    const links = screen.getAllByRole("link", { name: /open original/i });
    expect(links.length).toBeGreaterThanOrEqual(2);
    for (const link of links) {
      expect(link.getAttribute("href")).toBe(
        "https://www.instagram.com/reel/ABC123/"
      );
    }
  });
});
