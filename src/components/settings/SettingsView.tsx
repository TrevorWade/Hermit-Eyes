import { useEffect, useState } from "react";
import {
  Cpu,
  Database,
  HardDrive,
  Keyboard,
  Settings as SettingsIcon,
  Sliders,
  Trash2,
} from "lucide-react";
import { formatBytes } from "../../lib/format";
import { useAppStore } from "../../stores/useAppStore";

const CAP_PRESETS_MB = [256, 512, 1024, 2048, 4096, 8192] as const;
const SPEED_PRESETS = [0.5, 1, 1.25, 1.5, 2] as const;

export function SettingsView() {
  const settings = useAppStore((s) => s.settings);
  const cacheStats = useAppStore((s) => s.cacheStats);
  const health = useAppStore((s) => s.health);
  const patchSettings = useAppStore((s) => s.patchSettings);
  const clearOfflineCache = useAppStore((s) => s.clearOfflineCache);

  const [capMb, setCapMb] = useState(settings.offline_cache_cap_mb);
  const [shortcutDraft, setShortcutDraft] = useState(settings.global_shortcut);
  const [confirmClearCache, setConfirmClearCache] = useState(false);

  useEffect(() => {
    setCapMb(settings.offline_cache_cap_mb);
    setShortcutDraft(settings.global_shortcut);
  }, [settings.offline_cache_cap_mb, settings.global_shortcut]);

  const usedBytes = cacheStats?.cached_video_bytes ?? 0;
  const capBytes = cacheStats?.cache_cap_bytes ?? capMb * 1024 * 1024;
  const pct = capBytes > 0 ? Math.min(100, Math.round((usedBytes / capBytes) * 100)) : 0;

  return (
    <div className="mx-auto w-full max-w-4xl min-w-0 space-y-5 p-4 pb-24 md:p-6">
      <div className="flex items-center gap-2.5">
        <SettingsIcon className="h-5 w-5 text-neon-blue" />
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">
            Settings & Offline Cache
          </h1>
          <p className="text-xs text-slate-400">
            Configure offline storage caps, playback defaults, and desktop intake preferences.
          </p>
        </div>
      </div>

      {/* Offline Storage Card */}
      <section className="space-y-4 rounded-3xl border border-white/[0.08] bg-surface-1 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <HardDrive className="h-4 w-4 text-neon-blue" />
            <h2 className="text-sm font-semibold text-white">
              Offline Video Cache
            </h2>
          </div>
          <span className="font-mono text-xs tabular-nums text-neon-blue">
            {formatBytes(usedBytes)} / {formatBytes(capBytes)} ({pct}%)
          </span>
        </div>

        <div className="h-2.5 overflow-hidden rounded-full bg-black">
          <div
            className="h-full rounded-full bg-gradient-to-r from-neon-blue via-neon-violet to-neon-pink transition-all"
            style={{ width: `${pct}%` }}
          />
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <div className="rounded-2xl border border-white/[0.08] bg-surface-2 p-3">
            <p className="text-[11px] text-slate-400">Offline Videos</p>
            <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-white">
              {cacheStats?.cached_video_count ?? 0}
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-surface-2 p-3">
            <p className="text-[11px] text-slate-400">Video Storage</p>
            <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-white">
              {formatBytes(cacheStats?.cached_video_bytes ?? 0)}
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-surface-2 p-3">
            <p className="text-[11px] text-slate-400">Thumbnails</p>
            <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-white">
              {cacheStats?.cached_thumbnail_count ?? 0}
            </p>
          </div>
          <div className="rounded-2xl border border-white/[0.08] bg-surface-2 p-3">
            <p className="text-[11px] text-slate-400">Thumb Storage</p>
            <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-white">
              {formatBytes(cacheStats?.cached_thumbnail_bytes ?? 0)}
            </p>
          </div>
        </div>

        <div className="space-y-2 border-t border-white/[0.08] pt-3">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-300">
              Cache Size Cap (LRU Eviction)
            </span>
            <span className="font-mono tabular-nums text-slate-200">
              {capMb >= 1024 ? `${(capMb / 1024).toFixed(1)} GB` : `${capMb} MB`}
            </span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CAP_PRESETS_MB.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  setCapMb(preset);
                  void patchSettings({ offline_cache_cap_mb: preset });
                }}
                className={`rounded-full border px-3 py-1 font-mono text-[11px] tabular-nums transition ${
                  capMb === preset
                    ? "border-neon-blue/50 bg-neon-blue/15 text-sky-100"
                    : "border-white/[0.08] bg-black/60 text-slate-400 hover:border-white/20 hover:text-white"
                }`}
              >
                {preset >= 1024 ? `${preset / 1024} GB` : `${preset} MB`}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] pt-3">
          <p className="text-[11px] text-slate-500">
            Clearing offline cache removes downloaded MP4 files while keeping metadata and thumbnails.
          </p>

          {confirmClearCache ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setConfirmClearCache(false);
                  void clearOfflineCache();
                }}
                className="rounded-xl border border-rose-500/50 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200"
              >
                Confirm Clear Cache
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearCache(false)}
                className="rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-1.5 text-xs text-slate-300"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              disabled={(cacheStats?.cached_video_count ?? 0) === 0}
              onClick={() => setConfirmClearCache(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-rose-500/45 hover:text-rose-200 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Offline Cache
            </button>
          )}
        </div>
      </section>

      {/* Playback & Intake Preferences */}
      <section className="space-y-4 rounded-3xl border border-white/[0.08] bg-surface-1 p-5">
        <div className="flex items-center gap-2">
          <Sliders className="h-4 w-4 text-neon-violet" />
          <h2 className="text-sm font-semibold text-white">
            Playback & Link Intake
          </h2>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-surface-2 p-3.5">
          <div>
            <p className="text-xs font-medium text-white">
              Auto-Advance Queue
            </p>
            <p className="text-[11px] text-slate-400">
              Automatically advance to the next video when playback finishes.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              void patchSettings({ auto_advance: !settings.auto_advance })
            }
            className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
              settings.auto_advance
                ? "border-neon-blue/50 bg-neon-blue/20 text-sky-100"
                : "border-white/15 bg-black/50 text-slate-400"
            }`}
          >
            {settings.auto_advance ? "On" : "Off"}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-surface-2 p-3.5">
          <div>
            <p className="text-xs font-medium text-white">
              Default Playback Speed
            </p>
            <p className="text-[11px] text-slate-400">
              Initial speed for new direct-stream playback sessions.
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SPEED_PRESETS.map((speed) => (
              <button
                key={speed}
                type="button"
                onClick={() =>
                  void patchSettings({ default_playback_speed: speed })
                }
                className={`rounded-full border px-2.5 py-1 font-mono text-xs tabular-nums transition ${
                  Math.abs(settings.default_playback_speed - speed) < 0.01
                    ? "border-neon-pink/50 bg-neon-pink/20 text-pink-100"
                    : "border-white/10 bg-black/60 text-slate-400 hover:text-white"
                }`}
              >
                {speed}x
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-surface-2 p-3.5">
          <div>
            <p className="text-xs font-medium text-white">
              Clipboard Auto-Detect on Window Focus
            </p>
            <p className="text-[11px] text-slate-400">
              Show a one-click Quick-Add banner when a supported link is copied on desktop.
            </p>
          </div>
          <button
            type="button"
            onClick={() =>
              void patchSettings({
                clipboard_auto_detect: !settings.clipboard_auto_detect,
              })
            }
            className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition ${
              settings.clipboard_auto_detect
                ? "border-neon-violet/50 bg-neon-violet/20 text-purple-100"
                : "border-white/15 bg-black/50 text-slate-400"
            }`}
          >
            {settings.clipboard_auto_detect ? "On" : "Off"}
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-surface-2 p-3.5">
          <div>
            <p className="flex items-center gap-1.5 text-xs font-medium text-white">
              <Keyboard className="h-3.5 w-3.5 text-neon-blue" />
              Desktop Quick-Add Hotkey
            </p>
            <p className="text-[11px] text-slate-400">
              Saved global shortcut label (default Ctrl+Shift+H).
            </p>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={shortcutDraft}
              onChange={(e) => setShortcutDraft(e.target.value)}
              className="w-36 rounded-xl border border-white/10 bg-black px-3 py-1.5 font-mono text-xs text-white outline-none focus:border-neon-blue/60"
            />
            <button
              type="button"
              disabled={
                !shortcutDraft.trim() ||
                shortcutDraft.trim() === settings.global_shortcut
              }
              onClick={() =>
                void patchSettings({ global_shortcut: shortcutDraft.trim() })
              }
              className="rounded-xl border border-neon-blue/40 bg-neon-blue/15 px-3 py-1.5 text-xs font-medium text-sky-200 disabled:opacity-40"
            >
              Save
            </button>
          </div>
        </div>
      </section>

      {/* Runtime Diagnostics */}
      <section className="space-y-2 rounded-3xl border border-white/[0.08] bg-surface-1 p-5 text-xs text-slate-400">
        <div className="flex items-center gap-2 text-white">
          <Cpu className="h-4 w-4 text-neon-pink" />
          <h2 className="text-sm font-semibold">Runtime Storage & Core</h2>
        </div>
        {health && (
          <div className="flex flex-wrap gap-2 pt-1 font-mono text-[11px]">
            <span className="rounded-lg border border-white/[0.08] bg-surface-2 px-2.5 py-1 text-slate-200">
              {health.app_name}
            </span>
            <span className="rounded-lg border border-white/[0.08] bg-surface-2 px-2.5 py-1 text-slate-200">
              {health.target_os} / {health.target_arch}
            </span>
            <span className="inline-flex items-center gap-1 rounded-lg border border-neon-blue/30 bg-neon-blue/10 px-2.5 py-1 text-sky-200">
              <Database className="h-3 w-3" />
              FTS5: {health.fts5_enabled ? "Enabled" : "Unavailable"}
            </span>
          </div>
        )}
        {cacheStats && (
          <div className="space-y-1 pt-2 font-mono text-[10px] text-slate-500">
            <p className="break-all">Videos Dir: {cacheStats.videos_dir}</p>
            <p className="break-all">Thumbs Dir: {cacheStats.thumbs_dir}</p>
          </div>
        )}
      </section>
    </div>
  );
}
