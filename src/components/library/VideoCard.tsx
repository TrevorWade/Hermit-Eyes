import { useState } from "react";
import { Film, FolderPlus, Play, StickyNote, Trash2 } from "lucide-react";
import {
  formatBytes,
  formatDisplayTitle,
  formatRelativeTime,
  formatTime,
  hasValidDuration,
} from "../../lib/format";
import { useAppStore } from "../../stores/useAppStore";
import type { VideoRecord } from "../../types/media";
import { OfflineProgressButton } from "../player/OfflineProgressButton";
import { ConfirmActionButton, PlatformTag } from "../ui/primitives";

interface VideoCardProps {
  video: VideoRecord;
  onPlay: () => void;
}

export function VideoCard({ video, onPlay }: VideoCardProps) {
  const downloadProgress = useAppStore((s) => s.downloadProgress[video.id]);
  const toggleOffline = useAppStore((s) => s.toggleOffline);
  const setCollectionPickerVideoId = useAppStore(
    (s) => s.setCollectionPickerVideoId
  );
  const removeVideo = useAppStore((s) => s.removeVideo);

  const [failedThumbSrc, setFailedThumbSrc] = useState<string | null>(null);

  const thumbSrc = video.local_thumbnail_url ?? video.thumbnail_url ?? null;
  const showThumb = Boolean(thumbSrc && failedThumbSrc !== thumbSrc);

  const watchedRatio =
    hasValidDuration(video.duration_secs) && video.last_position_secs > 0
      ? Math.min(
          100,
          Math.round((video.last_position_secs / video.duration_secs) * 100)
        )
      : 0;

  const displayTitle = formatDisplayTitle(video.title, video.author_handle);
  const creatorLabel =
    video.author_handle ?? video.author_name ?? video.platform_video_id;
  const hasCollections = video.collection_ids.length > 0;
  const hasNotes = video.notes.trim().length > 0;

  return (
    <article className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-surface-1 transition-colors hover:border-white/20">
      {/* Poster-first 9:16 Thumbnail */}
      <div
        onClick={onPlay}
        role="button"
        tabIndex={0}
        aria-label={`Play ${displayTitle}`}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onPlay();
          }
        }}
        className="relative aspect-[9/16] w-full cursor-pointer overflow-hidden bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-neon-blue"
      >
        {showThumb && thumbSrc ? (
          <img
            src={thumbSrc}
            alt={displayTitle}
            loading="lazy"
            onError={() => setFailedThumbSrc(thumbSrc)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-surface-2 p-4 text-center text-slate-600">
            <Film className="h-5 w-5 opacity-50" />
            <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
              No preview
            </span>
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/85 via-transparent to-black/50" />

        {/* Top Badges */}
        <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-1.5">
          <PlatformTag platform={video.platform} compact />
          {hasValidDuration(video.duration_secs) && (
            <span className="shrink-0 rounded-md border border-white/[0.08] bg-black/80 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-slate-200 backdrop-blur-md">
              {formatTime(video.duration_secs)}
            </span>
          )}
        </div>

        {/* Subtle Hover Play Affordance */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition-opacity duration-150 group-hover:opacity-100">
          <span className="flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/75 text-white backdrop-blur-md">
            <Play className="ml-0.5 h-4 w-4 fill-current" />
          </span>
        </div>

        {/* Bottom Metadata Overlay */}
        <div className="absolute inset-x-2 bottom-2 flex items-center justify-between gap-1.5 text-[10px] text-slate-300">
          <span className="inline-flex min-w-0 items-center gap-1 truncate font-mono tabular-nums">
            {video.watch_count > 0 && (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-neon-blue"
                aria-hidden="true"
              />
            )}
            <span className="truncate">
              {video.watch_count > 0
                ? `${video.watch_count}x played`
                : formatRelativeTime(video.created_at)}
            </span>
          </span>
          <div className="flex shrink-0 items-center gap-1">
            {hasNotes && (
              <span
                title="Has notes"
                className="rounded-md border border-white/[0.08] bg-black/80 p-1 text-slate-300"
              >
                <StickyNote className="h-2.5 w-2.5" />
              </span>
            )}
            {video.is_cached_offline && (
              <span className="rounded-md border border-emerald-500/35 bg-black/80 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-emerald-300">
                {video.cached_file_size_bytes && video.cached_file_size_bytes > 0
                  ? formatBytes(video.cached_file_size_bytes)
                  : "Cached"}
              </span>
            )}
          </div>
        </div>

        {/* Bottom Watched Progress Hairline */}
        {watchedRatio > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-[2px] bg-white/15">
            <div
              className="h-full bg-neon-blue"
              style={{ width: `${watchedRatio}%` }}
            />
          </div>
        )}
      </div>

      {/* Title, Creator, and Compact Footer Bar */}
      <div className="flex flex-1 flex-col justify-between gap-2 p-2.5">
        <div className="min-w-0 space-y-0.5">
          <button
            type="button"
            onClick={onPlay}
            className="line-clamp-2 w-full text-left text-xs font-medium leading-snug text-slate-100 transition-colors hover:text-neon-blue focus-visible:text-neon-blue"
          >
            {displayTitle}
          </button>
          <p className="truncate text-[11px] text-slate-400">{creatorLabel}</p>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-white/[0.06] pt-2">
          <OfflineProgressButton
            compact
            isCached={video.is_cached_offline}
            progress={downloadProgress}
            onClick={() => void toggleOffline(video.id)}
          />

          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setCollectionPickerVideoId(video.id)}
              title="Add to collection"
              aria-label="Manage collections"
              className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border p-1.5 transition-colors md:min-h-0 md:min-w-0 ${
                hasCollections
                  ? "border-neon-blue/35 bg-neon-blue/10 text-neon-blue hover:border-neon-blue/60"
                  : "border-white/[0.08] bg-surface-2 text-slate-400 hover:border-white/20 hover:text-white"
              }`}
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>

            <ConfirmActionButton
              compact
              label="Remove from library"
              confirmLabel="Delete?"
              icon={<Trash2 className="h-3.5 w-3.5" />}
              onConfirm={() => removeVideo(video.id)}
            />
          </div>
        </div>
      </div>
    </article>
  );
}
