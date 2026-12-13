import { Check, Download, HardDrive } from "lucide-react";
import type { CacheProgressEvent } from "../../types/media";

interface OfflineProgressButtonProps {
  isCached: boolean;
  progress?: CacheProgressEvent;
  onClick: () => void;
  compact?: boolean;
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

  if (isDownloading) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
        }}
        disabled
        title="Downloading offline copy..."
        className={`inline-flex items-center gap-1.5 rounded-full border border-neon-blue/45 bg-neon-blue/15 text-sky-200 ${
          compact ? "px-2 py-1 text-[10px]" : "px-3 py-1.5 text-xs"
        }`}
      >
        <svg className="h-4 w-4 -rotate-90" viewBox="0 0 20 20">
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
            stroke="#38BDF8"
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
        className={`inline-flex items-center gap-1.5 rounded-full border border-emerald-500/45 bg-emerald-500/15 text-emerald-200 transition hover:border-rose-400/50 hover:bg-rose-500/15 hover:text-rose-200 ${
          compact ? "px-2 py-1 text-[10px]" : "px-3 py-1.5 text-xs font-medium"
        }`}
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
      className={`inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-black/65 text-slate-200 transition hover:border-neon-blue/50 hover:text-white ${
        compact ? "px-2 py-1 text-[10px]" : "px-3 py-1.5 text-xs font-medium"
      }`}
    >
      <Download className={compact ? "h-3 w-3 text-neon-blue" : "h-3.5 w-3.5 text-neon-blue"} />
      <span>{compact ? "Save" : "Save Offline"}</span>
    </button>
  );
}
