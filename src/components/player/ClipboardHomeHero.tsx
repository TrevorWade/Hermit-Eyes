import {
  AlertCircle,
  ClipboardPaste,
  HardDrive,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  X,
} from "lucide-react";
import type { ResolveErrorInfo } from "../../stores/useAppStore";
import { ActionButton } from "../ui/primitives";

interface ClipboardHomeHeroProps {
  resolvingUrl: boolean;
  savedVideoCount: number;
  lastError: ResolveErrorInfo | null;
  onWatchFromClipboard: () => void;
  onOpenQuickAdd: () => void;
  onPlaySavedLibrary: () => void;
  onDismissError: () => void;
  onRetryLastError: (rawInput: string) => void;
  onOpenOfflineLibrary: () => void;
}

const SUPPORTED_PLATFORMS = [
  "TikTok",
  "Instagram",
  "YouTube Shorts",
  "Facebook Reels",
] as const;

export function ClipboardHomeHero({
  resolvingUrl,
  savedVideoCount,
  lastError,
  onWatchFromClipboard,
  onOpenQuickAdd,
  onPlaySavedLibrary,
  onDismissError,
  onRetryLastError,
  onOpenOfflineLibrary,
}: ClipboardHomeHeroProps) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center p-5 pb-24 text-center md:p-8">
      <div className="w-full max-w-md space-y-5 rounded-2xl border border-white/[0.08] bg-surface-1 p-6 md:p-7">
        <div className="space-y-3">
          <img
            src="/hermit-eyes-icon.png"
            alt="Hermit Eyes"
            className="mx-auto h-12 w-12 rounded-xl border border-white/[0.08] bg-black object-contain"
          />
          <div className="space-y-1.5">
            <h1 className="text-base font-semibold tracking-tight text-white">
              Watch from Your Clipboard
            </h1>
            <p className="text-xs leading-relaxed text-slate-400">
              Copy a supported video link and tap below to play it cleanly inside Hermit Eyes.
            </p>
          </div>
        </div>

        {lastError && (
          <div className="space-y-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 p-3 text-left text-xs text-rose-100">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                <p className="leading-relaxed">{lastError.message}</p>
              </div>
              <button
                type="button"
                onClick={onDismissError}
                aria-label="Dismiss error"
                className="shrink-0 rounded p-0.5 text-rose-300 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              {lastError.category !== "invalid" && (
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={() => onRetryLastError(lastError.rawInput)}
                  className="px-2.5 py-1 text-[11px]"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>Try Again</span>
                </ActionButton>
              )}
              {lastError.category === "offline" && (
                <ActionButton
                  variant="secondary"
                  size="sm"
                  onClick={onOpenOfflineLibrary}
                  className="px-2.5 py-1 text-[11px]"
                >
                  <HardDrive className="h-3 w-3 text-emerald-400" />
                  <span>Offline Library</span>
                </ActionButton>
              )}
            </div>
          </div>
        )}

        <div className="space-y-2.5">
          <ActionButton
            variant="primary"
            onClick={onWatchFromClipboard}
            disabled={resolvingUrl}
            className="w-full py-3 text-sm"
          >
            {resolvingUrl ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ClipboardPaste className="h-4 w-4" />
            )}
            <span>{resolvingUrl ? "Loading Video..." : "Watch Copied Link"}</span>
          </ActionButton>

          <div className="flex flex-wrap items-center justify-center gap-2">
            <ActionButton variant="secondary" onClick={onOpenQuickAdd}>
              <Link2 className="h-3.5 w-3.5 text-slate-400" />
              <span>Manual Link</span>
            </ActionButton>
            {savedVideoCount > 0 && (
              <ActionButton variant="secondary" onClick={onPlaySavedLibrary}>
                <Play className="h-3.5 w-3.5 text-neon-blue" />
                <span>
                  Play Saved Library{" "}
                  <span className="font-mono tabular-nums text-slate-400">
                    ({savedVideoCount})
                  </span>
                </span>
              </ActionButton>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 border-t border-white/[0.08] pt-4 font-mono text-[11px] text-slate-500">
          {SUPPORTED_PLATFORMS.map((label, index) => (
            <span key={label} className="inline-flex items-center gap-3">
              {index > 0 && <span className="text-white/15">/</span>}
              <span>{label}</span>
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
