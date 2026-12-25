import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowUpDown,
  HardDrive,
  Library as LibraryIcon,
  Loader2,
  Play,
  Plus,
  Search,
  X,
} from "lucide-react";
import { useAppStore } from "../../stores/useAppStore";
import {
  PLATFORM_LABELS,
  type Platform,
  type VideoSort,
} from "../../types/media";
import { ActionButton, EmptyState } from "../ui/primitives";
import { VideoCard } from "./VideoCard";

const PLATFORM_CHIPS: Array<{ value: Platform | null; label: string }> = [
  { value: null, label: "All" },
  { value: "tiktok", label: PLATFORM_LABELS.tiktok },
  { value: "instagram", label: PLATFORM_LABELS.instagram },
  { value: "youtube_shorts", label: PLATFORM_LABELS.youtube_shorts },
  { value: "facebook_reels", label: PLATFORM_LABELS.facebook_reels },
];

const SORT_OPTIONS: Array<{ value: VideoSort; label: string }> = [
  { value: "recent", label: "Recent" },
  { value: "last_watched", label: "Last Watched" },
  { value: "most_watched", label: "Most Watched" },
  { value: "duration", label: "Duration" },
];

export function LibraryView() {
  const videos = useAppStore((s) => s.videos);
  const libraryLoading = useAppStore((s) => s.libraryLoading);
  const hasMoreVideos = useAppStore((s) => s.hasMoreVideos);
  const loadMoreVideos = useAppStore((s) => s.loadMoreVideos);
  const searchQuery = useAppStore((s) => s.searchQuery);
  const setSearchQuery = useAppStore((s) => s.setSearchQuery);
  const platformFilter = useAppStore((s) => s.platformFilter);
  const setPlatformFilter = useAppStore((s) => s.setPlatformFilter);
  const offlineOnly = useAppStore((s) => s.offlineOnly);
  const setOfflineOnly = useAppStore((s) => s.setOfflineOnly);
  const activeCollectionId = useAppStore((s) => s.activeCollectionId);
  const setActiveCollectionId = useAppStore((s) => s.setActiveCollectionId);
  const collections = useAppStore((s) => s.collections);
  const sort = useAppStore((s) => s.sort);
  const setSort = useAppStore((s) => s.setSort);
  const refreshLibrary = useAppStore((s) => s.refreshLibrary);
  const playFromQueue = useAppStore((s) => s.playFromQueue);
  const setQuickAddOpen = useAppStore((s) => s.setQuickAddOpen);
  const librarySearchFocusToken = useAppStore(
    (s) => s.librarySearchFocusToken
  );
  const clearLibrarySearchFocus = useAppStore(
    (s) => s.clearLibrarySearchFocus
  );

  const [localSearch, setLocalSearch] = useState(searchQuery);
  const searchDebounceRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (librarySearchFocusToken > 0) {
      searchInputRef.current?.focus();
      clearLibrarySearchFocus();
    }
  }, [librarySearchFocusToken, clearLibrarySearchFocus]);

  const cancelSearchDebounce = useCallback(() => {
    if (searchDebounceRef.current !== null) {
      window.clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
  }, []);

  const refreshLibraryNow = useCallback(() => {
    cancelSearchDebounce();
    if (localSearch !== useAppStore.getState().searchQuery) {
      setSearchQuery(localSearch);
    }
    void refreshLibrary();
  }, [cancelSearchDebounce, localSearch, setSearchQuery, refreshLibrary]);

  useEffect(() => {
    setLocalSearch(searchQuery);
  }, [searchQuery]);

  useEffect(() => {
    cancelSearchDebounce();
    searchDebounceRef.current = window.setTimeout(() => {
      searchDebounceRef.current = null;
      if (localSearch !== useAppStore.getState().searchQuery) {
        setSearchQuery(localSearch);
        void refreshLibrary();
      }
    }, 150);
    return cancelSearchDebounce;
  }, [localSearch, setSearchQuery, refreshLibrary, cancelSearchDebounce]);

  const activeCollection = collections.find((c) => c.id === activeCollectionId);
  const hasFilters = Boolean(
    searchQuery.trim() || platformFilter || offlineOnly || activeCollectionId
  );

  const queueIds = videos.map((v) => v.id);
  const queueLabel = activeCollection
    ? activeCollection.name
    : searchQuery.trim()
    ? `Search: ${searchQuery.trim()}`
    : offlineOnly
    ? "Offline Library"
    : "Library Feed";

  const resetFilters = () => {
    cancelSearchDebounce();
    setLocalSearch("");
    setSearchQuery("");
    setPlatformFilter(null);
    setOfflineOnly(false);
    setActiveCollectionId(null);
    void refreshLibrary();
  };

  const isOfflineEmpty =
    offlineOnly &&
    !searchQuery.trim() &&
    !platformFilter &&
    !activeCollectionId;

  return (
    <div className="mx-auto w-full max-w-7xl min-w-0 space-y-4 p-4 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:p-6 md:pb-8">
      {/* Compact Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <h1 className="text-base font-semibold tracking-tight text-white sm:text-lg">
            Saved Library
          </h1>
          <span className="rounded-md border border-white/[0.08] bg-surface-1 px-2 py-0.5 font-mono text-[11px] tabular-nums text-slate-400">
            {videos.length}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {videos.length > 0 && (
            <ActionButton
              variant="primary"
              size="sm"
              onClick={() => void playFromQueue(queueIds, 0, queueLabel)}
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              <span>Play Feed</span>
            </ActionButton>
          )}
          <ActionButton
            variant="secondary"
            size="sm"
            onClick={() => setQuickAddOpen(true)}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Link</span>
          </ActionButton>
        </div>
      </div>

      {/* Single Sleek Filter Strip */}
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.08] bg-surface-1 p-2">
        <div className="relative flex min-w-[200px] flex-1 basis-full items-center lg:basis-60">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            ref={searchInputRef}
            type="text"
            inputMode="search"
            aria-label="Search library"
            value={localSearch}
            onChange={(e) => setLocalSearch(e.target.value)}
            placeholder="Search titles, @handles, notes..."
            className="h-11 w-full rounded-xl border border-white/[0.08] bg-black pl-8 pr-11 text-xs text-white placeholder-slate-400/80 outline-none transition-colors focus:border-neon-blue/60 md:h-8 md:pr-8"
          />
          {libraryLoading && videos.length > 0 ? (
            <Loader2 className="absolute right-2.5 h-3.5 w-3.5 animate-spin text-neon-blue" />
          ) : (
            localSearch && (
              <button
                type="button"
                aria-label="Clear search"
                onClick={() => {
                  cancelSearchDebounce();
                  setLocalSearch("");
                  setSearchQuery("");
                  void refreshLibrary();
                }}
                className="absolute right-0 flex h-11 w-11 items-center justify-center text-slate-400 transition-colors hover:text-white md:right-2.5 md:h-auto md:w-auto"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {PLATFORM_CHIPS.map((chip) => {
            const active = platformFilter === chip.value;
            return (
              <button
                key={chip.label}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setPlatformFilter(chip.value);
                  refreshLibraryNow();
                }}
                className={`min-h-[44px] rounded-xl border px-2.5 text-[11px] font-medium transition-colors md:min-h-0 md:h-8 ${
                  active
                    ? "border-neon-blue/50 bg-neon-blue/10 text-white"
                    : "border-white/[0.08] bg-black text-slate-400 hover:border-white/20 hover:text-slate-200"
                }`}
              >
                {chip.label}
              </button>
            );
          })}

          {activeCollection && (
            <button
              type="button"
              onClick={() => {
                setActiveCollectionId(null);
                refreshLibraryNow();
              }}
              title="Remove collection filter"
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/20 bg-surface-2 px-2.5 text-[11px] font-medium text-white transition-colors hover:border-white/35 md:min-h-0 md:h-8"
            >
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: activeCollection.accent_color }}
              />
              <span className="max-w-[140px] truncate">
                {activeCollection.name}
              </span>
              <X className="h-3 w-3 text-slate-400" />
            </button>
          )}
        </div>

        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-pressed={offlineOnly}
            onClick={() => {
              setOfflineOnly(!offlineOnly);
              refreshLibraryNow();
            }}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-medium transition-colors md:min-h-0 md:h-8 ${
              offlineOnly
                ? "border-neon-blue/50 bg-neon-blue/10 text-neon-blue"
                : "border-white/[0.08] bg-black text-slate-400 hover:border-white/20 hover:text-slate-200"
            }`}
          >
            <HardDrive className="h-3.5 w-3.5" />
            <span>Offline Only</span>
          </button>

          <label className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-black px-2.5 text-[11px] text-slate-400 focus-within:border-neon-blue/60 md:min-h-0 md:h-8">
            <ArrowUpDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
            <select
              aria-label="Sort videos"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value as VideoSort);
                refreshLibraryNow();
              }}
              className="h-full min-h-[44px] bg-transparent text-[11px] font-medium text-slate-200 outline-none md:min-h-0"
            >
              {SORT_OPTIONS.map((opt) => (
                <option
                  key={opt.value}
                  value={opt.value}
                  className="bg-surface-1 text-white"
                >
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Grid or Empty State */}
      {libraryLoading && videos.length === 0 ? (
        <div className="flex items-center justify-center py-20 text-xs text-slate-400">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-neon-blue" />
          <span>Loading library...</span>
        </div>
      ) : videos.length === 0 ? (
        <EmptyState
          icon={<LibraryIcon className="h-6 w-6 text-slate-400" />}
          title={
            isOfflineEmpty
              ? "No videos saved offline yet"
              : hasFilters
              ? "No matching videos"
              : "Library is empty"
          }
          description={
            isOfflineEmpty
              ? "Save videos from your library or player bar to watch them offline."
              : hasFilters
              ? "Try clearing filters or changing your search query."
              : "Add a supported video link to save it here."
          }
          action={
            <>
              {hasFilters && (
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={resetFilters}
                >
                  Reset Filters
                </ActionButton>
              )}
              <ActionButton
                variant="primary"
                size="sm"
                onClick={() => setQuickAddOpen(true)}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Link</span>
              </ActionButton>
            </>
          }
        />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {videos.map((video, idx) => (
              <VideoCard
                key={video.id}
                video={video}
                onPlay={() => void playFromQueue(queueIds, idx, queueLabel)}
              />
            ))}
          </div>

          {hasMoreVideos && (
            <div className="flex justify-center pt-2">
              <ActionButton
                variant="secondary"
                size="sm"
                disabled={libraryLoading}
                onClick={() => void loadMoreVideos()}
                className="min-h-[44px] px-5 md:min-h-0"
              >
                {libraryLoading && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-neon-blue" />
                )}
                <span>{libraryLoading ? "Loading..." : "Load More"}</span>
              </ActionButton>
            </div>
          )}
        </>
      )}
    </div>
  );
}
