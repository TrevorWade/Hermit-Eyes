import { useState } from "react";
import { CheckCircle2, History, Play, Trash2 } from "lucide-react";
import {
  formatDisplayTitle,
  formatRelativeTime,
  formatTime,
  hasValidDuration,
} from "../../lib/format";
import { useAppStore } from "../../stores/useAppStore";
import {
  ConfirmActionButton,
  EmptyState,
  PlatformTag,
} from "../ui/primitives";

export function HistoryView() {
  const watchHistory = useAppStore((s) => s.watchHistory);
  const clearWatchHistory = useAppStore((s) => s.clearWatchHistory);
  const playFromQueue = useAppStore((s) => s.playFromQueue);

  const [failedThumbUrls, setFailedThumbUrls] = useState<Record<string, true>>(
    {}
  );

  const visibleHistory = watchHistory.filter(
    (entry, idx, arr) => idx === 0 || entry.video_id !== arr[idx - 1].video_id
  );

  const uniqueQueueIds = Array.from(
    new Set(visibleHistory.map((entry) => entry.video_id))
  );

  return (
    <div className="mx-auto w-full max-w-5xl min-w-0 space-y-4 p-4 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:p-6 md:pb-8">
      {/* Compact Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <h1 className="text-base font-semibold tracking-tight text-white sm:text-lg">
            Watch History
          </h1>
          <span className="rounded-md border border-white/[0.08] bg-surface-1 px-2 py-0.5 font-mono text-[11px] tabular-nums text-slate-400">
            {visibleHistory.length}
          </span>
        </div>

        {visibleHistory.length > 0 && (
          <ConfirmActionButton
            label="Clear History"
            confirmLabel="Confirm Clear?"
            icon={<Trash2 className="h-3.5 w-3.5" />}
            onConfirm={() => clearWatchHistory()}
          />
        )}
      </div>

      {/* Chronological List or Empty State */}
      {visibleHistory.length === 0 ? (
        <EmptyState
          icon={<History className="h-6 w-6 text-slate-400" />}
          title="No watch history yet"
          description="Videos you play appear here for one-click resume."
        />
      ) : (
        <div className="divide-y divide-white/[0.06] overflow-hidden rounded-2xl border border-white/[0.08] bg-surface-1">
          {visibleHistory.map((entry) => {
            const thumb =
              entry.video.local_thumbnail_url ??
              entry.video.thumbnail_url ??
              null;
            const showThumb = Boolean(thumb && !failedThumbUrls[thumb]);
            const queueIdx = uniqueQueueIds.indexOf(entry.video_id);
            const displayTitle = formatDisplayTitle(
              entry.video.title,
              entry.video.author_handle
            );
            const creatorLabel =
              entry.video.author_handle ??
              entry.video.author_name ??
              entry.video.canonical_url;

            return (
              <button
                key={entry.id}
                type="button"
                onClick={() =>
                  void playFromQueue(
                    uniqueQueueIds,
                    Math.max(0, queueIdx),
                    "Watch History"
                  )
                }
                className="group flex w-full min-w-0 items-center gap-3.5 px-3.5 py-2.5 text-left transition-colors hover:bg-surface-2 focus-visible:bg-surface-2"
              >
                <div className="relative aspect-[9/16] w-9 shrink-0 overflow-hidden rounded-lg border border-white/[0.08] bg-black">
                  {showThumb && thumb ? (
                    <img
                      src={thumb}
                      alt=""
                      loading="lazy"
                      onError={() =>
                        setFailedThumbUrls((prev) => ({
                          ...prev,
                          [thumb]: true,
                        }))
                      }
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-surface-2 text-slate-600">
                      <Play className="h-3 w-3" />
                    </div>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/45 opacity-0 transition-opacity group-hover:opacity-100">
                    <Play className="h-3.5 w-3.5 fill-current text-white" />
                  </span>
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <PlatformTag platform={entry.video.platform} />
                    {entry.completed ? (
                      <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-emerald-300">
                        <CheckCircle2 className="h-3 w-3" />
                        <span>Completed</span>
                      </span>
                    ) : entry.video.last_position_secs > 1 ? (
                      <span className="rounded-md border border-neon-blue/35 bg-neon-blue/10 px-1.5 py-0.5 font-mono text-[10px] tabular-nums text-neon-blue">
                        Resume {formatTime(entry.video.last_position_secs)}
                      </span>
                    ) : null}
                  </div>
                  <p className="truncate text-xs font-medium text-slate-100 group-hover:text-white">
                    {displayTitle}
                  </p>
                  <p className="truncate text-[11px] text-slate-400">
                    {creatorLabel}
                  </p>
                </div>

                <div className="shrink-0 text-right">
                  <p className="text-[11px] tabular-nums text-slate-400">
                    {formatRelativeTime(entry.watched_at)}
                  </p>
                  {hasValidDuration(entry.video.duration_secs) && (
                    <p className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-400">
                      {formatTime(entry.video.duration_secs)}
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
