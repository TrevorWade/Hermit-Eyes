import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  CacheProgressEvent,
  Collection,
  ResolvedMedia,
  VideoRecord,
} from "../../types/media";

const mockedApi = vi.hoisted(() => ({
  health: vi.fn(),
  resolveAndSaveUrl: vi.fn(),
  reResolveVideo: vi.fn(),
  getPlaybackSession: vi.fn(),
  getVideoCaptions: vi.fn(),
  listVideos: vi.fn(),
  searchVideosFts: vi.fn(),
  updateVideoProgress: vi.fn(),
  updateVideoNotes: vi.fn(),
  deleteVideo: vi.fn(),
  listCollections: vi.fn(),
  createCollection: vi.fn(),
  renameCollection: vi.fn(),
  deleteCollection: vi.fn(),
  setVideoCollections: vi.fn(),
  listWatchHistory: vi.fn(),
  clearWatchHistory: vi.fn(),
  downloadVideoOffline: vi.fn(),
  removeOfflineVideo: vi.fn(),
  getCacheStats: vi.fn(),
  clearOfflineCache: vi.fn(),
  getSettings: vi.fn(),
  updateSettings: vi.fn(),
}));

vi.mock("../../lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../lib/api")>(
    "../../lib/api"
  );
  return {
    ...actual,
    api: mockedApi,
  };
});

import { formatApiError, isApiError } from "../../lib/api";
import { useAppStore } from "../useAppStore";

function makeVideo(id: string, overrides: Partial<VideoRecord> = {}): VideoRecord {
  return {
    id,
    platform: "tiktok",
    original_url: `https://www.tiktok.com/@creator/video/${id}`,
    canonical_url: `https://www.tiktok.com/@creator/video/${id}`,
    platform_video_id: id,
    title: `Video ${id}`,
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

function makeMedia(
  id: string,
  overrides: Partial<ResolvedMedia> = {}
): ResolvedMedia {
  return {
    id,
    platform: "tiktok",
    original_url: `https://www.tiktok.com/@creator/video/${id}`,
    canonical_url: `https://www.tiktok.com/@creator/video/${id}`,
    platform_video_id: id,
    title: `Media ${id}`,
    author_name: "Creator",
    author_handle: "@creator",
    notes: "",
    thumbnail_url: null,
    local_thumbnail_path: null,
    local_thumbnail_url: null,
    duration_secs: 30,
    playback_mode: "direct_proxy",
    stream_proxy_url: `http://127.0.0.1/stream/${id}`,
    embed_url: `https://www.tiktok.com/embed/${id}`,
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

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function resetStore() {
  useAppStore.setState({
    activeView: "home",
    health: null,
    sidebarCollapsed: false,
    quickAddOpen: false,
    collectionPickerVideoId: null,
    librarySearchFocusToken: 0,
    toasts: [],
    lastResolveError: null,
    videos: [],
    videosById: {},
    hasMoreVideos: false,
    historyDirty: false,
    isTauriRuntime: false,
    bootstrapError: null,
    libraryLoading: false,
    searchQuery: "",
    platformFilter: null,
    offlineOnly: false,
    activeCollectionId: null,
    sort: "recent",
    collections: [],
    watchHistory: [],
    settings: {
      offline_cache_cap_mb: 1024,
      auto_advance: true,
      default_playback_speed: 1,
      global_shortcut: "Ctrl+Shift+H",
      clipboard_auto_detect: true,
    },
    cacheStats: null,
    downloadProgress: {},
    queueIds: [],
    queueIndex: 0,
    queueLabel: "Queue",
    activeMedia: null,
    sessionLoading: false,
    resolvingUrl: false,
    autoAdvance: true,
    playbackSpeed: 1,
    volume: 1,
    muted: false,
    captionsEnabled: false,
  });
}

describe("useAppStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetStore();
    mockedApi.listVideos.mockResolvedValue([]);
    mockedApi.searchVideosFts.mockResolvedValue([]);
    mockedApi.listCollections.mockResolvedValue([]);
    mockedApi.listWatchHistory.mockResolvedValue([]);
    mockedApi.getCacheStats.mockResolvedValue({
      cached_video_count: 0,
      cached_video_bytes: 0,
      cached_thumbnail_count: 0,
      cached_thumbnail_bytes: 0,
      cache_cap_mb: 1024,
      cache_cap_bytes: 1024 * 1024 * 1024,
      videos_dir: "/tmp/videos",
      thumbs_dir: "/tmp/thumbs",
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("defaults activeView to home and increments librarySearchFocusToken", () => {
    expect(useAppStore.getInitialState().activeView).toBe("home");
    expect(useAppStore.getState().librarySearchFocusToken).toBe(0);
    useAppStore.getState().requestLibrarySearchFocus();
    expect(useAppStore.getState().librarySearchFocusToken).toBe(1);
    useAppStore.getState().requestLibrarySearchFocus();
    expect(useAppStore.getState().librarySearchFocusToken).toBe(2);
  });

  it("ignores a slow refreshLibrary response that resolves after a newer refreshLibrary", async () => {
    const first = createDeferred<VideoRecord[]>();
    const second = createDeferred<VideoRecord[]>();

    mockedApi.listVideos
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const p1 = useAppStore.getState().refreshLibrary();
    const p2 = useAppStore.getState().refreshLibrary();

    second.resolve([makeVideo("new")]);
    await p2;

    first.resolve([makeVideo("stale")]);
    await p1;

    expect(useAppStore.getState().videos.map((v) => v.id)).toEqual(["new"]);
    expect(useAppStore.getState().libraryLoading).toBe(false);
  });

  it("ignores a slow resolveAndPlay response that resolves after loadSessionForVideo", async () => {
    const resolveDeferred = createDeferred<ResolvedMedia>();
    const sessionDeferred = createDeferred<ResolvedMedia>();

    mockedApi.resolveAndSaveUrl.mockReturnValueOnce(resolveDeferred.promise);
    mockedApi.getPlaybackSession.mockReturnValueOnce(sessionDeferred.promise);

    useAppStore.setState({
      queueIds: ["v1", "v2"],
      queueIndex: 1,
      queueLabel: "My Collection",
    });

    const pResolve = useAppStore
      .getState()
      .resolveAndPlay("https://www.tiktok.com/@a/video/999");
    const pSession = useAppStore.getState().loadSessionForVideo("v2");

    sessionDeferred.resolve(makeMedia("v2"));
    await pSession;

    resolveDeferred.resolve(makeMedia("999"));
    await pResolve;

    const state = useAppStore.getState();
    expect(state.activeMedia?.id).toBe("v2");
    expect(state.queueIds).toEqual(["v1", "v2"]);
    expect(state.queueIndex).toBe(1);
    expect(state.queueLabel).toBe("My Collection");
    expect(state.resolvingUrl).toBe(false);
  });

  it("classifies structured ApiError codes accurately and formats ApiError messages", async () => {
    expect(isApiError({ code: "storage", message: "Disk full" })).toBe(true);
    expect(isApiError("plain string")).toBe(false);
    expect(formatApiError({ code: "storage", message: "Disk full" })).toBe(
      "Disk full"
    );
    expect(formatApiError({ code: "storage", message: "Disk full" })).not.toBe(
      "[object Object]"
    );
    expect(formatApiError("fallback text")).toBe("fallback text");

    const cases: Array<{
      code: string;
      message: string;
      expectedCategory: string;
    }> = [
      {
        code: "offline",
        message: "No network",
        expectedCategory: "offline",
      },
      {
        code: "rate_limited",
        message: "Too many requests",
        expectedCategory: "rate_limit",
      },
      {
        code: "private",
        message: "Video is private",
        expectedCategory: "private",
      },
      {
        code: "invalid_url",
        message: "Invalid URL",
        expectedCategory: "invalid",
      },
      {
        code: "unsupported_platform",
        message: "Unsupported host",
        expectedCategory: "invalid",
      },
    ];

    for (const c of cases) {
      mockedApi.resolveAndSaveUrl.mockRejectedValueOnce({
        code: c.code,
        message: c.message,
      });

      const result = await useAppStore
        .getState()
        .resolveAndPlay("https://example.com/v/1");
      expect(result).toBeNull();
      const err = useAppStore.getState().lastResolveError;
      expect(err?.category).toBe(c.expectedCategory);
      expect(err?.message).toBe(c.message);
      expect(err?.message).not.toContain("[object Object]");
    }
  });

  it("rolls back queueIndex in playNext, playPrev, and playFromQueue when getPlaybackSession rejects", async () => {
    mockedApi.getPlaybackSession.mockRejectedValue({
      code: "network",
      message: "Stream unavailable",
    });

    useAppStore.setState({
      queueIds: ["v1", "v2", "v3"],
      queueIndex: 1,
      queueLabel: "Origin",
      activeView: "collections",
    });

    await useAppStore.getState().playNext();
    expect(useAppStore.getState().queueIndex).toBe(1);

    await useAppStore.getState().playPrev();
    expect(useAppStore.getState().queueIndex).toBe(1);

    await useAppStore.getState().playFromQueue(["c1", "c2"], 0, "Col Feed");
    expect(useAppStore.getState().queueIds).toEqual(["v1", "v2", "v3"]);
    expect(useAppStore.getState().queueIndex).toBe(1);
    expect(useAppStore.getState().queueLabel).toBe("Origin");
    expect(useAppStore.getState().activeView).toBe("collections");
  });

  it("preserves queue items in videosById even when not present in state.videos", async () => {
    const colVideo = makeVideo("col-1", { title: "Collection Clip" });
    useAppStore.getState().upsertVideosInCache([colVideo]);

    mockedApi.getPlaybackSession.mockResolvedValueOnce(
      makeMedia("col-1", { title: "Collection Clip" })
    );

    await useAppStore.getState().playFromQueue(["col-1"], 0, "Saved");

    expect(useAppStore.getState().videos).toEqual([]);
    expect(useAppStore.getState().videosById["col-1"]?.title).toBe(
      "Collection Clip"
    );
  });

  it("marks historyDirty instead of calling listWatchHistory during saveVideoProgress off history view", async () => {
    const updated = makeVideo("v1", { last_position_secs: 12 });
    mockedApi.updateVideoProgress.mockResolvedValueOnce(updated);

    useAppStore.setState({ activeView: "feed", historyDirty: false });
    await useAppStore.getState().saveVideoProgress("v1", 12, false);

    expect(mockedApi.listWatchHistory).not.toHaveBeenCalled();
    expect(useAppStore.getState().historyDirty).toBe(true);
    expect(useAppStore.getState().videosById["v1"]?.last_position_secs).toBe(
      12
    );

    useAppStore.getState().setActiveView("history");
    await vi.waitFor(() => {
      expect(mockedApi.listWatchHistory).toHaveBeenCalledTimes(1);
    });
    expect(useAppStore.getState().historyDirty).toBe(false);
  });

  it("does not refresh cache stats or library when patchSettings omits offline_cache_cap_mb", async () => {
    const updatedSettings = {
      offline_cache_cap_mb: 1024,
      auto_advance: false,
      default_playback_speed: 1,
      global_shortcut: "Ctrl+Shift+H",
      clipboard_auto_detect: true,
    };
    mockedApi.updateSettings.mockResolvedValueOnce(updatedSettings);

    const ok = await useAppStore
      .getState()
      .patchSettings({ auto_advance: false });

    expect(ok).toBe(true);
    expect(mockedApi.getCacheStats).not.toHaveBeenCalled();
    expect(mockedApi.listVideos).not.toHaveBeenCalled();
    expect(useAppStore.getState().autoAdvance).toBe(false);
  });

  it("prunes terminal downloadProgress entries after completed or failed events", () => {
    const downloading: CacheProgressEvent = {
      video_id: "v1",
      bytes_downloaded: 50,
      total_bytes: 100,
      percent: 50,
      status: "downloading",
      error: null,
    };
    const completed: CacheProgressEvent = {
      video_id: "v1",
      bytes_downloaded: 100,
      total_bytes: 100,
      percent: 100,
      status: "completed",
      error: null,
    };
    const failed: CacheProgressEvent = {
      video_id: "v2",
      bytes_downloaded: 10,
      total_bytes: 100,
      percent: 10,
      status: "failed",
      error: "Disk full",
    };

    useAppStore.getState().handleCacheProgressEvent(downloading);
    expect(useAppStore.getState().downloadProgress["v1"]).toBeDefined();

    useAppStore.getState().handleCacheProgressEvent(completed);
    expect(useAppStore.getState().downloadProgress["v1"]).toBeUndefined();

    useAppStore.getState().handleCacheProgressEvent({
      ...downloading,
      video_id: "v2",
    });
    expect(useAppStore.getState().downloadProgress["v2"]).toBeDefined();

    useAppStore.getState().handleCacheProgressEvent(failed);
    expect(useAppStore.getState().downloadProgress["v2"]).toBeUndefined();
  });

  it("returns Collection | null from createCollection and boolean from mutating actions", async () => {
    const created: Collection = {
      id: "c1",
      name: "Favorites",
      accent_color: "#A855F7",
      icon: null,
      created_at: 1234,
    };
    mockedApi.createCollection.mockResolvedValueOnce(created);
    const col = await useAppStore
      .getState()
      .createCollection("Favorites", "#A855F7");
    expect(col).toEqual(created);

    mockedApi.createCollection.mockRejectedValueOnce({
      code: "validation",
      message: "Duplicate name",
    });
    const failedCol = await useAppStore.getState().createCollection("Dup");
    expect(failedCol).toBeNull();

    mockedApi.renameCollection.mockRejectedValueOnce({
      code: "validation",
      message: "Cannot rename",
    });
    expect(await useAppStore.getState().renameCollection("c1", "Bad")).toBe(
      false
    );

    mockedApi.updateVideoNotes.mockRejectedValueOnce({
      code: "storage",
      message: "Write failed",
    });
    expect(await useAppStore.getState().saveVideoNotes("v1", "note")).toBe(
      false
    );

    mockedApi.setVideoCollections.mockRejectedValueOnce({
      code: "storage",
      message: "Link failed",
    });
    expect(
      await useAppStore.getState().saveVideoCollections("v1", ["c1"])
    ).toBe(false);
  });

  it("passes collectionId and offset to searchVideosFts without client-side post-filtering", async () => {
    mockedApi.searchVideosFts.mockResolvedValueOnce([makeVideo("hit-1")]);
    useAppStore.setState({
      searchQuery: "cats",
      platformFilter: "tiktok",
      offlineOnly: true,
      activeCollectionId: "col-xyz",
    });

    await useAppStore.getState().refreshLibrary();

    expect(mockedApi.searchVideosFts).toHaveBeenCalledWith(
      "cats",
      "tiktok",
      true,
      "col-xyz",
      200,
      0
    );
    expect(useAppStore.getState().videos.map((v) => v.id)).toEqual(["hit-1"]);
  });

  it("clears tracked toast timer on dismissToast", () => {
    vi.useFakeTimers();
    const clearSpy = vi.spyOn(window, "clearTimeout");
    useAppStore.getState().pushToast("Hello", "info");
    const toast = useAppStore.getState().toasts[0];
    expect(toast).toBeDefined();
    useAppStore.getState().dismissToast(toast.id);
    expect(useAppStore.getState().toasts).toHaveLength(0);
    expect(clearSpy).toHaveBeenCalledTimes(1);
    vi.runAllTimers();
    expect(useAppStore.getState().toasts).toHaveLength(0);
    clearSpy.mockRestore();
  });

  it("paginates and deduplicates videos via loadMoreVideos using collectionId and offset", async () => {
    const firstPage = Array.from({ length: 200 }, (_, i) =>
      makeVideo(`v-${i}`)
    );
    const secondPage = [makeVideo("v-199"), makeVideo("v-200")];

    mockedApi.searchVideosFts
      .mockResolvedValueOnce(firstPage)
      .mockResolvedValueOnce(secondPage);

    useAppStore.setState({
      searchQuery: "clip",
      activeCollectionId: "col-1",
    });

    await useAppStore.getState().refreshLibrary();
    expect(useAppStore.getState().hasMoreVideos).toBe(true);
    expect(useAppStore.getState().videos).toHaveLength(200);

    await useAppStore.getState().loadMoreVideos();
    expect(mockedApi.searchVideosFts).toHaveBeenLastCalledWith(
      "clip",
      null,
      false,
      "col-1",
      200,
      200
    );
    expect(useAppStore.getState().videos).toHaveLength(201);
    expect(useAppStore.getState().videosById["v-200"]).toBeDefined();
    expect(useAppStore.getState().hasMoreVideos).toBe(false);
  });

  it("refreshes cache stats and library when patchSettings updates offline_cache_cap_mb", async () => {
    mockedApi.updateSettings.mockResolvedValueOnce({
      offline_cache_cap_mb: 512,
      auto_advance: true,
      default_playback_speed: 1,
      global_shortcut: "Ctrl+Shift+H",
      clipboard_auto_detect: true,
    });

    const ok = await useAppStore
      .getState()
      .patchSettings({ offline_cache_cap_mb: 512 });

    expect(ok).toBe(true);
    expect(mockedApi.getCacheStats).toHaveBeenCalledTimes(1);
    expect(mockedApi.listVideos).toHaveBeenCalledTimes(1);
  });

  it("sets bootstrapError when bootstrap fails inside Tauri runtime", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    try {
      mockedApi.health.mockRejectedValueOnce({
        code: "storage",
        message: "DB init failed",
      });
      mockedApi.getSettings.mockResolvedValueOnce({
        offline_cache_cap_mb: 1024,
        auto_advance: true,
        default_playback_speed: 1,
        global_shortcut: "Ctrl+Shift+H",
        clipboard_auto_detect: true,
      });

      await useAppStore.getState().bootstrap();

      expect(useAppStore.getState().isTauriRuntime).toBe(true);
      expect(useAppStore.getState().bootstrapError).toBe("DB init failed");
    } finally {
      delete (window as unknown as Record<string, unknown>)
        .__TAURI_INTERNALS__;
    }
  });

  it("keeps resolvingUrl true when an older overlapping resolveAndPlay settles (resolve or reject)", async () => {
    const firstResolve = createDeferred<ResolvedMedia>();
    const secondResolve = createDeferred<ResolvedMedia>();

    mockedApi.resolveAndSaveUrl
      .mockReturnValueOnce(firstResolve.promise)
      .mockReturnValueOnce(secondResolve.promise);

    const p1 = useAppStore
      .getState()
      .resolveAndPlay("https://www.tiktok.com/@a/video/1");
    const p2 = useAppStore
      .getState()
      .resolveAndPlay("https://www.tiktok.com/@a/video/2");

    expect(useAppStore.getState().resolvingUrl).toBe(true);

    // First stale resolve finishes while second is still in flight
    firstResolve.resolve(makeMedia("1"));
    await p1;
    expect(useAppStore.getState().resolvingUrl).toBe(true);

    // Second finishes and clears resolvingUrl
    secondResolve.resolve(makeMedia("2"));
    await p2;
    expect(useAppStore.getState().resolvingUrl).toBe(false);
    expect(useAppStore.getState().activeMedia?.id).toBe("2");

    // Also verify stale reject does not clear resolvingUrl prematurely
    const thirdReject = createDeferred<ResolvedMedia>();
    const fourthResolve = createDeferred<ResolvedMedia>();

    mockedApi.resolveAndSaveUrl
      .mockReturnValueOnce(thirdReject.promise)
      .mockReturnValueOnce(fourthResolve.promise);

    const p3 = useAppStore
      .getState()
      .resolveAndPlay("https://www.tiktok.com/@a/video/3");
    const p4 = useAppStore
      .getState()
      .resolveAndPlay("https://www.tiktok.com/@a/video/4");

    thirdReject.reject(new Error("boom"));
    await p3;
    expect(useAppStore.getState().resolvingUrl).toBe(true);

    fourthResolve.resolve(makeMedia("4"));
    await p4;
    expect(useAppStore.getState().resolvingUrl).toBe(false);
    expect(useAppStore.getState().activeMedia?.id).toBe("4");
  });

  it("rolls back queueIndex to the last confirmed index on rapid double playNext/playPrev failure", async () => {
    const step0 = createDeferred<ResolvedMedia>();
    const step1 = createDeferred<ResolvedMedia>();
    const step2 = createDeferred<ResolvedMedia>();

    mockedApi.getPlaybackSession
      .mockReturnValueOnce(step0.promise)
      .mockReturnValueOnce(step1.promise)
      .mockReturnValueOnce(step2.promise);

    // Confirm queue starts at index 0
    const initPlay = useAppStore
      .getState()
      .playFromQueue(["v0", "v1", "v2"], 0, "Feed");
    step0.resolve(makeMedia("v0"));
    await initPlay;
    expect(useAppStore.getState().queueIndex).toBe(0);

    // Rapid double playNext: 0 -> 1 -> 2, where 1 is stale and 2 fails
    const n1 = useAppStore.getState().playNext();
    const n2 = useAppStore.getState().playNext();
    expect(useAppStore.getState().queueIndex).toBe(2);

    step1.resolve(makeMedia("v1"));
    await n1;
    step2.reject(new Error("network error"));
    await n2;

    expect(useAppStore.getState().queueIndex).toBe(0);

    // Confirm moving to index 2 succeeds, then rapid double playPrev: 2 -> 1 -> 0 fails
    const go2 = createDeferred<ResolvedMedia>();
    const p1d = createDeferred<ResolvedMedia>();
    const p0d = createDeferred<ResolvedMedia>();

    mockedApi.getPlaybackSession
      .mockReturnValueOnce(go2.promise)
      .mockReturnValueOnce(p1d.promise)
      .mockReturnValueOnce(p0d.promise);

    const play2 = useAppStore
      .getState()
      .playFromQueue(["v0", "v1", "v2"], 2, "Feed");
    go2.resolve(makeMedia("v2"));
    await play2;
    expect(useAppStore.getState().queueIndex).toBe(2);

    const prev1 = useAppStore.getState().playPrev();
    const prev2 = useAppStore.getState().playPrev();
    expect(useAppStore.getState().queueIndex).toBe(0);

    p1d.resolve(makeMedia("v1"));
    await prev1;
    p0d.reject(new Error("network error"));
    await prev2;

    expect(useAppStore.getState().queueIndex).toBe(2);
  });
});
