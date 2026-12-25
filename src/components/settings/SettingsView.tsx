import { type FormEvent, useEffect, useState } from "react";
import { Cpu, HardDrive, Share2, Sliders, Trash2 } from "lucide-react";
import { formatBytes } from "../../lib/format";
import { SPEED_OPTIONS } from "../../lib/constants";
import { useAppStore } from "../../stores/useAppStore";
import {
  ActionButton,
  ConfirmActionButton,
  SegmentedControl,
  ToggleSwitch,
  type SegmentOption,
} from "../ui/primitives";
import {
  SettingsKeyValueRow,
  SettingsRow,
  SettingsSection,
} from "./SettingsSection";

const CACHE_CAP_OPTIONS: ReadonlyArray<SegmentOption<number>> = [
  { value: 256, label: "256 MB" },
  { value: 512, label: "512 MB" },
  { value: 1024, label: "1 GB" },
  { value: 2048, label: "2 GB" },
  { value: 4096, label: "4 GB" },
  { value: 8192, label: "8 GB" },
];

const SPEED_SEGMENT_OPTIONS: ReadonlyArray<SegmentOption<number>> =
  SPEED_OPTIONS.map((value) => ({ value, label: `${value}x` }));

export function SettingsView() {
  const settings = useAppStore((s) => s.settings);
  const cacheStats = useAppStore((s) => s.cacheStats);
  const health = useAppStore((s) => s.health);
  const patchSettings = useAppStore((s) => s.patchSettings);
  const clearOfflineCache = useAppStore((s) => s.clearOfflineCache);

  const [capMb, setCapMb] = useState(settings.offline_cache_cap_mb);
  const [shortcutDraft, setShortcutDraft] = useState(settings.global_shortcut);

  useEffect(() => {
    setCapMb(settings.offline_cache_cap_mb);
    setShortcutDraft(settings.global_shortcut);
  }, [settings.offline_cache_cap_mb, settings.global_shortcut]);

  const usedBytes = cacheStats?.cached_video_bytes ?? 0;
  const capBytes = cacheStats?.cache_cap_bytes ?? capMb * 1024 * 1024;
  const pct =
    capBytes > 0 ? Math.min(100, Math.round((usedBytes / capBytes) * 100)) : 0;
  const barWidthPct =
    usedBytes > 0 && capBytes > 0
      ? Math.max(1, Math.min(100, (usedBytes / capBytes) * 100))
      : 0;

  const selectedSpeed =
    SPEED_SEGMENT_OPTIONS.find(
      (opt) => Math.abs(opt.value - settings.default_playback_speed) < 0.01
    )?.value ?? settings.default_playback_speed;

  const trimmedShortcut = shortcutDraft.trim();
  const shortcutDirty =
    trimmedShortcut.length > 0 && trimmedShortcut !== settings.global_shortcut;

  const handleSaveShortcut = (e: FormEvent) => {
    e.preventDefault();
    if (!shortcutDirty) return;
    void patchSettings({ global_shortcut: trimmedShortcut });
  };

  const cacheSummaryCells = [
    { label: "Videos", value: String(cacheStats?.cached_video_count ?? 0) },
    {
      label: "Video Bytes",
      value: formatBytes(cacheStats?.cached_video_bytes ?? 0),
    },
    { label: "Thumbs", value: String(cacheStats?.cached_thumbnail_count ?? 0) },
    {
      label: "Thumb Bytes",
      value: formatBytes(cacheStats?.cached_thumbnail_bytes ?? 0),
    },
  ];

  const isDesktop =
    health != null &&
    health.target_os !== "android" &&
    health.target_os !== "ios";

  return (
    <div className="mx-auto w-full max-w-3xl min-w-0 space-y-6 p-4 pb-[calc(6rem+env(safe-area-inset-bottom,0px))] md:p-6 md:pb-8">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-base font-semibold tracking-tight text-white sm:text-lg">
          Settings
        </h1>
        {health?.app_name && (
          <span className="font-mono text-[11px] text-slate-400">
            {health.app_name}
          </span>
        )}
      </div>

      <SettingsSection
        title="Storage & Offline Cache"
        icon={<HardDrive className="h-3.5 w-3.5" />}
        meta={
          <span className="font-mono text-[11px] tabular-nums text-slate-300">
            {formatBytes(usedBytes)} / {formatBytes(capBytes)} ({pct}%)
          </span>
        }
      >
        <div className="space-y-2.5 px-4 py-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-white">Cache Usage</span>
            <span className="font-mono text-[11px] tabular-nums text-neon-blue">
              {pct}%
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full border border-white/[0.06] bg-black">
            <div
              className="h-full rounded-full bg-neon-blue transition-all duration-300"
              style={{ width: `${barWidthPct}%` }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-px bg-white/[0.08] sm:grid-cols-4">
          {cacheSummaryCells.map((cell) => (
            <div key={cell.label} className="bg-surface-1 px-4 py-3">
              <p className="text-[11px] text-slate-400">{cell.label}</p>
              <p className="mt-0.5 font-mono text-sm font-semibold tabular-nums text-white">
                {cell.value}
              </p>
            </div>
          ))}
        </div>

        <SettingsRow label="Cache Cap" description="LRU eviction limit" wrap>
          <SegmentedControl
            ariaLabel="Cache Cap"
            options={CACHE_CAP_OPTIONS}
            value={capMb}
            onChange={(nextCap) => {
              setCapMb(nextCap);
              void patchSettings({ offline_cache_cap_mb: nextCap }).then(
                (ok) => {
                  if (!ok) {
                    setCapMb(
                      useAppStore.getState().settings.offline_cache_cap_mb
                    );
                  }
                }
              );
            }}
            mono
          />
        </SettingsRow>

        <SettingsRow
          label="Clear Offline Cache"
          description="Removes cached MP4 files, keeps metadata"
          wrap
        >
          <ConfirmActionButton
            label="Clear Offline Cache"
            confirmLabel="Confirm Clear"
            icon={<Trash2 className="h-3.5 w-3.5" />}
            disabled={(cacheStats?.cached_video_count ?? 0) === 0}
            onConfirm={clearOfflineCache}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection
        title="Playback & Intake"
        icon={<Sliders className="h-3.5 w-3.5" />}
      >
        <SettingsRow label="Auto-Advance Queue">
          <ToggleSwitch
            checked={settings.auto_advance}
            label="Auto-Advance Queue"
            onChange={(next) => void patchSettings({ auto_advance: next })}
          />
        </SettingsRow>

        {isDesktop && (
          <SettingsRow label="Clipboard Auto-Detect on Focus">
            <ToggleSwitch
              checked={settings.clipboard_auto_detect}
              label="Clipboard Auto-Detect on Focus"
              onChange={(next) =>
                void patchSettings({ clipboard_auto_detect: next })
              }
            />
          </SettingsRow>
        )}

        <SettingsRow label="Default Playback Speed" wrap>
          <SegmentedControl
            ariaLabel="Default Playback Speed"
            options={SPEED_SEGMENT_OPTIONS}
            value={selectedSpeed}
            onChange={(speed) =>
              void patchSettings({ default_playback_speed: speed })
            }
            mono
          />
        </SettingsRow>

        {isDesktop ? (
          <SettingsRow label="Global Hotkey" wrap>
            <form onSubmit={handleSaveShortcut} className="flex items-center gap-2">
              <input
                type="text"
                value={shortcutDraft}
                onChange={(e) => setShortcutDraft(e.target.value)}
                aria-label="Global Hotkey"
                placeholder="Ctrl+Shift+H"
                className="h-11 w-36 rounded-xl border border-white/[0.1] bg-black px-3 py-1.5 font-mono text-xs text-white placeholder-slate-400/80 outline-none transition focus:border-neon-blue/60 md:h-auto"
              />
              <ActionButton
                type="submit"
                variant={shortcutDirty ? "primary" : "secondary"}
                size="sm"
                disabled={!shortcutDirty}
                className="min-h-[44px] md:min-h-0"
              >
                Save
              </ActionButton>
            </form>
          </SettingsRow>
        ) : (
          health != null && (
            <div className="flex items-start gap-3 px-4 py-3.5">
              <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-neon-blue/30 bg-neon-blue/10 text-neon-blue">
                <Share2 className="h-4 w-4" />
              </span>
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs font-medium text-white">
                  {health.target_os === "ios"
                    ? "iOS Share Sheet Intake"
                    : "Android Share Sheet Intake"}
                </p>
                <p className="text-[11px] leading-relaxed text-slate-400">
                  Desktop clipboard auto-detect and global hotkeys are replaced
                  by the native Share Sheet. Share any supported link straight
                  to Hermit Eyes to save and play.
                </p>
              </div>
            </div>
          )
        )}
      </SettingsSection>

      <SettingsSection
        title="Runtime Info"
        icon={<Cpu className="h-3.5 w-3.5" />}
      >
        <SettingsKeyValueRow
          label="Target OS / Arch"
          value={
            health
              ? `${health.target_os} / ${health.target_arch}`
              : "Unavailable"
          }
        />
        <SettingsKeyValueRow
          label="FTS5 Status"
          value={
            health
              ? health.fts5_enabled
                ? "Enabled"
                : "Unavailable"
              : "Unavailable"
          }
        />
        <SettingsKeyValueRow
          label="Videos Directory"
          value={cacheStats?.videos_dir || "Unavailable"}
          breakAll
        />
        <SettingsKeyValueRow
          label="Thumbs Directory"
          value={cacheStats?.thumbs_dir || "Unavailable"}
          breakAll
        />
      </SettingsSection>
    </div>
  );
}
