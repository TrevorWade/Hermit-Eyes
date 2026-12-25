import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { ResolvedMedia } from "../../../../types/media";

const reResolveVideoMock = vi.fn();

vi.mock("../../../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../../lib/api")>();
  return {
    ...actual,
    api: {
      ...actual.api,
      reResolveVideo: (...args: unknown[]) => reResolveVideoMock(...args),
    },
  };
});

import { useAppStore } from "../../../../stores/useAppStore";
import { useStreamRecovery } from "../useStreamRecovery";

function makeMedia(overrides: Partial<ResolvedMedia> = {}): ResolvedMedia {
  return {
    id: "vid-a",
    platform: "tiktok",
    original_url: "https://www.tiktok.com/@user/video/1",
    canonical_url: "https://www.tiktok.com/@user/video/1",
    platform_video_id: "1",
    title: "Video A",
    author_name: "Author",
    author_handle: "@user",
    notes: "",
    thumbnail_url: null,
    local_thumbnail_path: null,
    local_thumbnail_url: null,
    duration_secs: 30,
    playback_mode: "direct_proxy",
    stream_proxy_url: "http://127.0.0.1:4567/stream/a",
    embed_url: "https://www.tiktok.com/embed/v2/1",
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
    ...overrides,
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("useStreamRecovery", () => {
  beforeEach(() => {
    reResolveVideoMock.mockReset();
    useAppStore.setState({
      activeMedia: null,
      toasts: [],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("increments reloadNonce even when reResolveVideo returns the exact same stream_proxy_url", async () => {
    const mediaA = makeMedia();
    useAppStore.setState({ activeMedia: mediaA });
    reResolveVideoMock.mockResolvedValueOnce(makeMedia());

    const pendingSeekRef = { current: null as number | null };
    const { result } = renderHook(() =>
      useStreamRecovery({ media: mediaA, pendingSeekRef })
    );

    const initialNonce = result.current.reloadNonce;

    await act(async () => {
      await result.current.triggerReResolve(false, 7.5);
    });

    expect(result.current.reloadNonce).toBe(initialNonce + 1);
    expect(result.current.viewMode).toBe("direct");
    expect(result.current.isRecovering).toBe(false);
    expect(pendingSeekRef.current).toBe(7.5);
  });

  it("ignores stale reResolveVideo response if activeMedia switched to another video", async () => {
    const mediaA = makeMedia({ id: "vid-a", title: "Video A" });
    const mediaB = makeMedia({
      id: "vid-b",
      title: "Video B",
      stream_proxy_url: "http://127.0.0.1:4567/stream/b",
    });

    const deferred = createDeferred<ResolvedMedia>();
    reResolveVideoMock.mockReturnValueOnce(deferred.promise);

    useAppStore.setState({ activeMedia: mediaA });
    const pendingSeekRef = { current: null as number | null };

    const { result, rerender } = renderHook(
      ({ media }) => useStreamRecovery({ media, pendingSeekRef }),
      { initialProps: { media: mediaA } }
    );

    let promise!: Promise<void>;
    act(() => {
      promise = result.current.triggerReResolve(true, 10);
    });

    expect(result.current.isRecovering).toBe(true);

    // User switches to Video B before Video A's re-resolve completes.
    act(() => {
      useAppStore.setState({ activeMedia: mediaB });
    });
    rerender({ media: mediaB });

    const nonceOnB = result.current.reloadNonce;

    await act(async () => {
      deferred.resolve(makeMedia({ id: "vid-a", title: "Stale Video A" }));
      await promise;
    });

    expect(useAppStore.getState().activeMedia?.id).toBe("vid-b");
    expect(useAppStore.getState().activeMedia?.title).toBe("Video B");
    expect(result.current.reloadNonce).toBe(nonceOnB);
    expect(result.current.isRecovering).toBe(false);
  });

  it("uses formatted ApiError message in toast and switches to embed mode when reResolveVideo rejects", async () => {
    const mediaA = makeMedia();
    useAppStore.setState({ activeMedia: mediaA });
    reResolveVideoMock.mockRejectedValueOnce({
      code: "rate_limited",
      message: "Too many requests from platform.",
    });

    const pendingSeekRef = { current: null as number | null };
    const { result } = renderHook(() =>
      useStreamRecovery({ media: mediaA, pendingSeekRef })
    );

    await act(async () => {
      await result.current.triggerReResolve(true, 5);
    });

    expect(result.current.viewMode).toBe("embed");
    expect(result.current.isRecovering).toBe(false);

    const lastToast = useAppStore.getState().toasts.at(-1);
    expect(lastToast?.message).toContain("Too many requests from platform.");
    expect(lastToast?.message).not.toContain("[object Object]");
  });
});
