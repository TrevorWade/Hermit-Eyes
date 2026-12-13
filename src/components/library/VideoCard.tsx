import { useState } from "react";
import {
  FolderPlus,
  Play,
  StickyNote,
  Trash2,
} from "lucide-react";
import { formatBytes, formatRelativeTime, formatTime } from "../../lib/format";
import { useAppStore } from "../../stores/useAppStore";
import {
  PLATFORM_BADGE_CLASSES,
  PLATFORM_LABELS,
  type VideoRecord,
} from "../../types/media";
import { OfflineProgressButton } from "../player/OfflineProgressButton";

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

  const [confirmDelete, setConfirmDelete] = useState(false);

  const thumbSrc = video.local_thumbnail_url ?? video.thumbnail_url ?? null;
  const watchedRatio =
    video.duration_secs && video.duration_secs > 0 && video.last_position_secs > 0
      ? Math.min(100, Math.round((video.last_position_secs / video.duration_secs) * 100))
      : video.watch_count > 0
      ? 100
      : 0;

  return (
    <article className="group flex min-w-0 flex-col overflow-hidden rounded-2xl border border-white/[0.08] bg-surface-1 transition hover:border-neon-blue/40 hover:shadow-[0_0_28px_rgba(56,189,248,0.12)]">
      {/* 9:16 Thumbnail Preview */}
      <div
        onClick={onPlay}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onPlay();
          }
        }}
        className="relative aspect-[9/16] w-full cursor-pointer overflow-hidden bg-black"
      >
        {thumbSrc ? (
          <img
            src={thumbSrc}
            alt={video.title}
            loading="lazy"
            className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-b from-surface-2 to-black p-4 text-center">
            <img
              src="/hermit-eyes-icon.png"
              alt=""
              className="h-10 w-10 rounded-xl opacity-75"
            />
            <span className="text-[11px] text-slate-500">No Preview</span>
          </div>
        )}

        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/90 via-black/15 to-black/60" />

        {/* Top Badges */}
        <div className="absolute inset-x-2 top-2 flex items-center justify-between gap-1.5">
          <span
            className={`truncate rounded-full border px-2 py-0.5 text-[10px] font-semibold backdrop-blur-md ${PLATFORM_BADGE_CLASSES[video.platform]}`}
          >
            {PLATFORM_LABELS[video.platform]}
          </span>
          {video.duration_secs != null && video.duration_secs > 0 && (
            <span className="shrink-0 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-slate-200">
              {formatTime(video.duration_secs)}
            </span>
          )}
        </div>

        {/* Center Play Hover Pill */}
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-0 transition group-hover:opacity-100">
          <span className="flex h-12 w-12 items-center justify-center rounded-full border border-neon-blue/50 bg-black/75 text-neon-blue shadow-[0_0_24px_rgba(56,189,248,0.45)]">
            <Play className="ml-0.5 h-5 w-5 fill-current" />
          </span>
        </div>

        {/* Bottom Overlay Stats */}
        <div className="absolute inset-x-2.5 bottom-2.5 flex items-center justify-between gap-1.5 text-[10px] text-slate-300">
          <span className="font-mono tabular-nums">
            {video.watch_count > 0
              ? `${video.watch_count}x played`
              : formatRelativeTime(video.created_at)}
          </span>
          <div className="flex items-center gap-1">
            {video.notes.trim().length > 0 && (
              <span
                title="Has notes"
                className="rounded bg-black/75 p-1 text-neon-pink"
              >
                <StickyNote className="h-3 w-3" />
              </span>
            )}
            {video.is_cached_offline && (
              <span className="rounded-full border border-emerald-500/45 bg-emerald-500/20 px-1.5 py-0.5 font-mono text-[9px] tabular-nums text-emerald-200">
                {formatBytes(video.cached_file_size_bytes)}
              </span>
            )}
          </div>
        </div>

        {/* Watched Progress Indicator */}
        {watchedRatio > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-1 bg-white/10">
            <div
              className="h-full bg-gradient-to-r from-neon-blue to-neon-pink"
              style={{ width: `${watchedRatio}%` }}
            />
          </div>
        )}
      </div>

      {/* Card Body & Quick Actions */}
      <div className="flex flex-1 flex-col justify-between gap-2.5 p-3">
        <div className="min-w-0 space-y-0.5">
          <button
            type="button"
            onClick={onPlay}
            className="line-clamp-2 text-left text-xs font-semibold leading-snug text-white transition hover:text-neon-blue"
          >
            {video.title}
          </button>
          <p className="truncate text-[11px] text-slate-400">
            {video.author_handle ?? video.author_name ?? video.platform_video_id}
          </p>
        </div>

        <div className="flex items-center justify-between gap-1.5 border-t border-white/[0.06] pt-2">
          <OfflineProgressButton
            compact
            isCached={video.is_cached_offline}
            progress={downloadProgress}
            onClick={() => void toggleOffline(video.id)}
          />

          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setCollectionPickerVideoId(video.id)}
              title="Add to collection"
              className="rounded-lg border border-white/[0.08] bg-surface-2 p-1.5 text-slate-300 transition hover:border-neon-violet/45 hover:text-white"
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>

            {confirmDelete ? (
              <button
                type="button"
                onClick={() => {
                  setConfirmDelete(false);
                  void removeVideo(video.id);
                }}
                onMouseLeave={() => setConfirmDelete(false)}
                className="rounded-lg border border-rose-500/50 bg-rose-500/20 px-2 py-1 text-[10px] font-semibold text-rose-200"
              >
                Delete?
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                title="Remove from library"
                className="rounded-lg border border-white/[0.08] bg-surface-2 p-1.5 text-slate-400 transition hover:border-rose-500/45 hover:text-rose-300"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
