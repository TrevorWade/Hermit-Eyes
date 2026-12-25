import { Check, Download, HardDrive } from "lucide-react";
import { useAppStore } from "../../stores/useAppStore";
import type { CacheProgressEvent } from "../../types/media";

interface OfflineProgressButtonProps {
  isCached: boolean;
  progress?: CacheProgressEvent;
  onClick: () => void;
  compact?: boolean;
}

export interface ConnectedOfflineProgressButtonProps {
  videoId: string;
  isCached: boolean;
  onClick: () => void;
  compact?: boolean;
}

export function ConnectedOfflineProgressButton({
  videoId,
  isCached,
  onClick,
  compact = false,
}: ConnectedOfflineProgressButtonProps) {
  const progress = useAppStore((s) => s.downloadProgress[videoId]);
  return (
    <OfflineProgressButton
      isCached={isCached}
      progress={progress}
      onClick={onClick}
      compact={compact}
    />
  );
}

export function OfflineProgressButton({
  isCached,
  progress,
  onClick,
  compact = false,
}: OfflineProgressButtonProps) {
  const isDownloading =
    progress?.status === "starting" || progress?.status === "downloading";
  const pct =
    typeof progress?.percent === "number"
      ? Math.max(0, Math.min(100, progress.percent))
      : 15;

  const radius = 8;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (pct / 100) * circumference;

  const sizeClasses = compact
    ? "min-h-[44px] rounded-lg px-2 py-1 text-[10px] md:min-h-0"
    : "min-h-[44px] rounded-xl px-3 py-1.5 text-xs font-medium md:min-h-0";

  if (isDownloading) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
        }}
        disabled
        title="Downloading offline copy..."
        className={`inline-flex items-center gap-1.5 border border-neon-blue/40 bg-neon-blue/10 text-sky-200 ${sizeClasses}`}
      >
        <svg className="h-3.5 w-3.5 shrink-0 -rotate-90" viewBox="0 0 20 20">
          <circle
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            stroke="rgba(255,255,255,0.16)"
            strokeWidth="2.5"
          />
          <circle
            cx="10"
            cy="10"
            r={radius}
            fill="none"
            stroke="#2F91EB"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
          />
        </svg>
        <span className="font-mono tabular-nums">
          {progress?.percent != null ? `${Math.round(pct)}%` : "..."}
        </span>
      </button>
    );
  }

  if (isCached) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClick();
        }}
        title="Saved offline (click to remove offline copy)"
        className={`inline-flex items-center gap-1.5 border border-emerald-500/35 bg-emerald-500/10 text-emerald-300 transition hover:border-rose-500/45 hover:bg-rose-500/10 hover:text-rose-200 ${sizeClasses}`}
      >
        {compact ? (
          <HardDrive className="h-3 w-3" />
        ) : (
          <Check className="h-3.5 w-3.5" />
        )}
        <span>{compact ? "Offline" : "Saved Offline"}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title="Save video offline"
      className={`inline-flex items-center gap-1.5 border border-white/[0.08] bg-surface-2 text-slate-200 transition hover:border-white/25 hover:text-white ${sizeClasses}`}
    >
      <Download
        className={
          compact ? "h-3 w-3 text-neon-blue" : "h-3.5 w-3.5 text-neon-blue"
        }
      />
      <span>{compact ? "Save" : "Save Offline"}</span>
    </button>
  );
}
