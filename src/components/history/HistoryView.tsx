import { useState } from "react";
import { CheckCircle2, History, Play, Trash2 } from "lucide-react";
import { formatRelativeTime, formatTime } from "../../lib/format";
import { useAppStore } from "../../stores/useAppStore";
import { PLATFORM_BADGE_CLASSES, PLATFORM_LABELS } from "../../types/media";

export function HistoryView() {
  const watchHistory = useAppStore((s) => s.watchHistory);
  const clearWatchHistory = useAppStore((s) => s.clearWatchHistory);
  const playFromQueue = useAppStore((s) => s.playFromQueue);

  const [confirmClear, setConfirmClear] = useState(false);

  const uniqueQueueIds = Array.from(
    new Set(watchHistory.map((entry) => entry.video_id))
  );

  return (
    <div className="mx-auto w-full max-w-5xl min-w-0 space-y-4 p-4 pb-24 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <History className="h-5 w-5 text-neon-pink" />
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-white">
              Watch History
            </h1>
            <p className="text-xs text-slate-400">
              Chronological playback log with saved resume positions.
            </p>
          </div>
        </div>

        {watchHistory.length > 0 && (
          confirmClear ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmClear(false);
                  void clearWatchHistory();
                }}
                className="rounded-xl border border-rose-500/50 bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-200"
              >
                Confirm Clear History
              </button>
              <button
                type="button"
                onClick={() => setConfirmClear(false)}
                className="rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-2 text-xs text-slate-300"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-3.5 py-2 text-xs font-medium text-slate-300 hover:border-rose-500/45 hover:text-rose-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear History
            </button>
          )
        )}
      </div>

      {watchHistory.length === 0 ? (
        <div className="rounded-3xl border border-white/[0.08] bg-surface-1 px-6 py-14 text-center">
          <p className="text-sm font-medium text-white">No watch history yet</p>
          <p className="mt-1 text-xs text-slate-400">
            Videos you play inside Hermit Eyes appear here for quick resume.
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {watchHistory.map((entry) => {
            const thumb =
              entry.video.local_thumbnail_url ?? entry.video.thumbnail_url ?? null;
            const queueIdx = uniqueQueueIds.indexOf(entry.video_id);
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
                className="flex w-full min-w-0 items-center gap-3.5 rounded-2xl border border-white/[0.08] bg-surface-1 p-3 text-left transition hover:border-neon-blue/45 hover:bg-surface-2"
              >
                <div className="relative h-16 w-12 shrink-0 overflow-hidden rounded-xl bg-black">
                  {thumb ? (
                    <img
                      src={thumb}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[10px] text-slate-600">
                      9:16
                    </div>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/35 opacity-0 transition hover:opacity-100">
                    <Play className="h-4 w-4 fill-current text-white" />
                  </span>
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        PLATFORM_BADGE_CLASSES[entry.video.platform]
                      }`}
                    >
                      {PLATFORM_LABELS[entry.video.platform]}
                    </span>
                    {entry.completed ? (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2 py-0.5 text-[10px] text-emerald-200">
                        <CheckCircle2 className="h-3 w-3" />
                        Completed
                      </span>
                    ) : entry.video.last_position_secs > 1 ? (
                      <span className="rounded-full border border-neon-blue/35 bg-neon-blue/10 px-2 py-0.5 font-mono text-[10px] tabular-nums text-sky-200">
                        Resume {formatTime(entry.video.last_position_secs)}
                      </span>
                    ) : null}
                  </div>
                  <p className="truncate text-xs font-semibold text-white">
                    {entry.video.title}
                  </p>
                  <p className="truncate text-[11px] text-slate-400">
                    {entry.video.author_handle ??
                      entry.video.author_name ??
                      entry.video.canonical_url}
                  </p>
                </div>

                <div className="shrink-0 text-right">
                  <p className="text-[11px] font-medium text-slate-300">
                    {formatRelativeTime(entry.watched_at)}
                  </p>
                  {entry.video.duration_secs && (
                    <p className="mt-0.5 font-mono text-[10px] tabular-nums text-slate-500">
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
