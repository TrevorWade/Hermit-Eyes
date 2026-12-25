import { useEffect, useState } from "react";
import { ChevronDown, ListVideo, Save, StickyNote } from "lucide-react";
import {
  formatBytes,
  formatDisplayTitle,
  formatTime,
  hasValidDuration,
} from "../../lib/format";
import { useAppStore } from "../../stores/useAppStore";
import {
  PLATFORM_LABELS,
  type CollectionSummary,
  type ResolvedMedia,
  type VideoRecord,
} from "../../types/media";
import { ActionButton, PlatformTag } from "../ui/primitives";

interface PlayerDrawerProps {
  media: ResolvedMedia;
  collections: CollectionSummary[];
  queueIds: string[];
  queueIndex: number;
  queueLabel: string;
  videos?: VideoRecord[];
  openOnMobile: boolean;
  onSaveNotes: (videoId: string, notes: string) => Promise<boolean | void>;
  onSelectQueueIndex: (index: number) => void;
}

export function PlayerDrawer({
  media,
  collections,
  queueIds,
  queueIndex,
  queueLabel,
  openOnMobile,
  onSaveNotes,
  onSelectQueueIndex,
}: PlayerDrawerProps) {
  const videosById = useAppStore((s) => s.videosById);
  const [notesDraft, setNotesDraft] = useState(media.notes ?? "");
  const [savingNotes, setSavingNotes] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);

  useEffect(() => {
    setNotesDraft(media.notes ?? "");
  }, [media.id, media.notes]);

  const assignedCollections = collections.filter((col) =>
    media.collection_ids.includes(col.id)
  );

  const queuedVideos = queueIds
    .map((id, idx) => ({ idx, video: videosById[id] }))
    .filter((entry): entry is { idx: number; video: VideoRecord } =>
      Boolean(entry.video)
    );

  const handleSaveNotes = async () => {
    setSavingNotes(true);
    try {
      await onSaveNotes(media.id, notesDraft);
    } finally {
      setSavingNotes(false);
    }
  };

  return (
    <aside
      id="player-drawer"
      aria-label="Video details and queue"
      className={`min-w-0 space-y-3 ${
        openOnMobile ? "block" : "hidden lg:block"
      }`}
    >
      <section className="space-y-3 rounded-2xl border border-white/[0.08] bg-surface-1 p-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <PlatformTag platform={media.platform} />
            {media.is_cached_offline && (
              <span className="rounded-md border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] tabular-nums text-emerald-300">
                {formatBytes(media.cached_file_size_bytes)}
              </span>
            )}
            <span className="ml-auto font-mono text-[11px] tabular-nums text-slate-400">
              {media.watch_count} {media.watch_count === 1 ? "play" : "plays"}
            </span>
          </div>

          <h2 className="break-words text-sm font-semibold leading-snug text-white">
            {formatDisplayTitle(media.title, media.author_handle)}
          </h2>

          {(media.author_name || media.author_handle) && (
            <p className="truncate text-xs text-slate-400">
              {media.author_name}
              {media.author_name && media.author_handle ? " | " : ""}
              {media.author_handle}
            </p>
          )}
        </div>

        {assignedCollections.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {assignedCollections.map((col) => (
              <span
                key={col.id}
                className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-surface-2 px-2 py-0.5 text-[11px] text-slate-200"
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ backgroundColor: col.accent_color }}
                />
                {col.name}
              </span>
            ))}
          </div>
        )}

        <div className="space-y-2 border-t border-white/[0.08] pt-3">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 font-medium text-slate-300">
              <StickyNote className="h-3.5 w-3.5 text-slate-400" />
              <span>Notes</span>
              <span className="font-mono text-[10px] text-slate-400">
                searchable library
              </span>
            </span>
            <ActionButton
              variant="secondary"
              size="sm"
              disabled={
                savingNotes || notesDraft.trim() === (media.notes ?? "").trim()
              }
              onClick={() => void handleSaveNotes()}
              className="px-2.5 py-1 text-[11px]"
            >
              <Save className="h-3 w-3" />
              <span>{savingNotes ? "Saving..." : "Save"}</span>
            </ActionButton>
          </div>

          <label htmlFor="player-notes" className="sr-only">
            Personal notes
          </label>
          <textarea
            id="player-notes"
            aria-label="Personal notes"
            rows={2}
            value={notesDraft}
            onChange={(e) => setNotesDraft(e.target.value)}
            placeholder="Add keywords, timestamps, or notes for your searchable library..."
            className="w-full resize-none rounded-xl border border-white/[0.08] bg-black px-3 py-2 text-xs text-white placeholder-slate-400 outline-none transition focus:border-neon-blue/60"
          />
        </div>

        <div className="hidden border-t border-white/[0.08] pt-2.5 font-mono text-[10px] text-slate-400 lg:block">
          Space play/pause, J/K or ↑/↓ next/prev, Left/Right seek 5s, M mute, C captions
        </div>

        <div className="border-t border-white/[0.08] pt-2.5">
          <button
            type="button"
            aria-expanded={showDiagnostics}
            aria-controls="player-diagnostics"
            onClick={() => setShowDiagnostics((open) => !open)}
            className="flex w-full items-center justify-between text-[11px] font-medium text-slate-400 transition hover:text-slate-200"
          >
            <span>Stream Diagnostics</span>
            <ChevronDown
              className={`h-3.5 w-3.5 transition ${
                showDiagnostics ? "rotate-180" : ""
              }`}
            />
          </button>

          {showDiagnostics && (
            <div
              id="player-diagnostics"
              className="mt-2 space-y-1 rounded-xl border border-white/[0.08] bg-black p-2.5 font-mono text-[10px] text-slate-400"
            >
              <p className="break-all">
                <span className="text-slate-400">Canonical:</span>{" "}
                {media.canonical_url}
              </p>
              <p>
                <span className="text-slate-400">Mode:</span>{" "}
                {media.playback_mode}
              </p>
              {media.diagnostics.http_status != null && (
                <p>
                  <span className="text-slate-400">HTTP:</span>{" "}
                  {media.diagnostics.http_status}
                </p>
              )}
              {media.diagnostics.extractor_notes.map((note, idx) => (
                <p key={idx} className="text-slate-300">
                  {note}
                </p>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="space-y-2.5 rounded-2xl border border-white/[0.08] bg-surface-1 p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-xs font-semibold text-white">
            <ListVideo className="h-4 w-4 shrink-0 text-neon-blue" />
            <span className="truncate">{queueLabel}</span>
          </div>
          <span className="shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
            {queueIds.length > 0 ? `${queueIndex + 1} / ${queueIds.length}` : "0"}
          </span>
        </div>

        {queuedVideos.length === 0 ? (
          <p className="rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-4 text-center text-xs text-slate-400">
            Add videos or open a collection to build a feed queue.
          </p>
        ) : (
          <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
            {queuedVideos.map(({ idx, video: item }) => {
              const isCurrent = idx === queueIndex && item.id === media.id;
              const thumbSrc = item.local_thumbnail_url ?? item.thumbnail_url;
              return (
                <button
                  key={`${item.id}-${idx}`}
                  type="button"
                  onClick={() => onSelectQueueIndex(idx)}
                  className={`flex w-full items-center gap-2.5 rounded-xl border p-2 text-left transition ${
                    isCurrent
                      ? "border-neon-blue/45 bg-neon-blue/10 text-white"
                      : "border-white/[0.08] bg-surface-2 text-slate-300 hover:border-white/20 hover:text-white"
                  }`}
                >
                  <div className="h-12 w-9 shrink-0 overflow-hidden rounded-lg border border-white/[0.06] bg-black">
                    {thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt=""
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center font-mono text-[10px] text-slate-600">
                        9:16
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">
                      {formatDisplayTitle(item.title, item.author_handle)}
                    </p>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-slate-400">
                      <span>{PLATFORM_LABELS[item.platform]}</span>
                      {hasValidDuration(item.duration_secs) && (
                        <span className="font-mono tabular-nums">
                          {formatTime(item.duration_secs)}
                        </span>
                      )}
                      {item.is_cached_offline && (
                        <span className="text-emerald-400">Offline</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </aside>
  );
}
