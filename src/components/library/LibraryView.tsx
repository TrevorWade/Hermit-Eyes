import { useEffect, useState } from "react";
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
import { PLATFORM_LABELS, type Platform, type VideoSort } from "../../types/media";
import { VideoCard } from "./VideoCard";

const PLATFORM_CHIPS: Array<{ value: Platform | null; label: string }> = [
  { value: null, label: "All Platforms" },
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

  const [localSearch, setLocalSearch] = useState(searchQuery);

  useEffect(() => {
    setLocalSearch(searchQuery);
  }, [searchQuery]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (localSearch !== useAppStore.getState().searchQuery) {
        setSearchQuery(localSearch);
        void refreshLibrary();
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [localSearch, setSearchQuery, refreshLibrary]);

  const activeCollection = collections.find((c) => c.id === activeCollectionId);

  const queueIds = videos.map((v) => v.id);
  const queueLabel = activeCollection
    ? activeCollection.name
    : searchQuery.trim()
    ? `Search: ${searchQuery.trim()}`
    : offlineOnly
    ? "Offline Library"
    : "Library Feed";

  return (
    <div className="mx-auto w-full max-w-7xl min-w-0 space-y-4 p-4 pb-24 md:p-6">
      {/* Header & Play Feed */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <LibraryIcon className="h-5 w-5 text-neon-blue" />
            <h1 className="text-lg font-semibold tracking-tight text-white">
              Saved Library
            </h1>
            <span className="rounded-full border border-white/[0.08] bg-surface-2 px-2 py-0.5 font-mono text-[11px] tabular-nums text-slate-300">
              {videos.length}
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Instant FTS5 prefix search across titles, creators, handles, and notes.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {videos.length > 0 && (
            <button
              type="button"
              onClick={() => void playFromQueue(queueIds, 0, queueLabel)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-neon-blue to-neon-violet px-3.5 py-2 text-xs font-semibold text-white shadow-[0_0_20px_rgba(56,189,248,0.25)] transition hover:brightness-110"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Play Feed ({videos.length})
            </button>
          )}
          <button
            type="button"
            onClick={() => setQuickAddOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-2 text-xs font-medium text-slate-200 hover:border-neon-blue/45 hover:text-white"
          >
            <Plus className="h-3.5 w-3.5 text-neon-pink" />
            Add Link
          </button>
        </div>
      </div>

      {/* Filter & FTS5 Search Toolbar */}
      <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-surface-1 p-3.5">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
          <div className="relative flex flex-1 items-center">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-500" />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search videos, @handles, notes, or platform..."
              className="w-full rounded-xl border border-white/[0.08] bg-black py-2 pl-9 pr-8 text-xs text-white placeholder-slate-500 outline-none focus:border-neon-blue/60"
            />
            {localSearch && (
              <button
                type="button"
                onClick={() => {
                  setLocalSearch("");
                  setSearchQuery("");
                  void refreshLibrary();
                }}
                className="absolute right-2.5 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setOfflineOnly(!offlineOnly);
                void refreshLibrary();
              }}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                offlineOnly
                  ? "border-emerald-500/45 bg-emerald-500/15 text-emerald-200"
                  : "border-white/[0.08] bg-surface-2 text-slate-300 hover:border-white/20"
              }`}
            >
              <HardDrive className="h-3.5 w-3.5" />
              Offline Only
            </button>

            <label className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-2.5 py-2 text-xs text-slate-300">
              <ArrowUpDown className="h-3.5 w-3.5 text-neon-blue" />
              <select
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value as VideoSort);
                  void refreshLibrary();
                }}
                className="bg-transparent text-xs font-medium text-white outline-none"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value} className="bg-surface-1">
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>

        {/* Platform Filter Chips + Active Collection Pill */}
        <div className="flex flex-wrap items-center gap-1.5">
          {PLATFORM_CHIPS.map((chip) => {
            const active = platformFilter === chip.value;
            return (
              <button
                key={chip.label}
                type="button"
                onClick={() => {
                  setPlatformFilter(chip.value);
                  void refreshLibrary();
                }}
                className={`rounded-full border px-3 py-1 text-[11px] font-medium transition ${
                  active
                    ? "border-neon-blue/50 bg-neon-blue/15 text-white"
                    : "border-white/[0.08] bg-black/50 text-slate-400 hover:border-white/20 hover:text-slate-200"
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
                void refreshLibrary();
              }}
              className="inline-flex items-center gap-1.5 rounded-full border border-neon-violet/50 bg-neon-violet/15 px-3 py-1 text-[11px] font-medium text-purple-100"
            >
              <span
                className="h-2 w-2 rounded-full"
                style={{ backgroundColor: activeCollection.accent_color }}
              />
              {activeCollection.name}
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Grid */}
      {libraryLoading ? (
        <div className="flex items-center justify-center py-20 text-xs text-slate-400">
          <Loader2 className="mr-2 h-5 w-5 animate-spin text-neon-blue" />
          Loading library...
        </div>
      ) : videos.length === 0 ? (
        <div className="rounded-3xl border border-white/[0.08] bg-surface-1 px-6 py-16 text-center">
          <p className="text-sm font-medium text-white">
            {searchQuery.trim() || platformFilter || offlineOnly || activeCollectionId
              ? "No videos match the active filters"
              : "Your Hermit Eyes library is empty"}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {searchQuery.trim() || platformFilter || offlineOnly || activeCollectionId
              ? "Clear filters or try another search term."
              : "Add any TikTok, Instagram Reel, YouTube Short, or Facebook Reel link to start building your hub."}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {(searchQuery.trim() || platformFilter || offlineOnly || activeCollectionId) && (
              <button
                type="button"
                onClick={() => {
                  setLocalSearch("");
                  setSearchQuery("");
                  setPlatformFilter(null);
                  setOfflineOnly(false);
                  setActiveCollectionId(null);
                  void refreshLibrary();
                }}
                className="rounded-xl border border-white/[0.08] bg-surface-2 px-4 py-2 text-xs text-slate-200 hover:border-neon-blue/40"
              >
                Reset Filters
              </button>
            )}
            <button
              type="button"
              onClick={() => setQuickAddOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-neon-blue to-neon-violet px-4 py-2 text-xs font-semibold text-white"
            >
              <Plus className="h-3.5 w-3.5" />
              Add First Link
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {videos.map((video, idx) => (
            <VideoCard
              key={video.id}
              video={video}
              onPlay={() => void playFromQueue(queueIds, idx, queueLabel)}
            />
          ))}
        </div>
      )}
    </div>
  );
}
