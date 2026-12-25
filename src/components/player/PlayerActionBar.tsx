import { ChevronDown, ChevronUp, ExternalLink, FolderPlus } from "lucide-react";
import { safeExternalUrl } from "../../lib/intake";
import { ConnectedOfflineProgressButton } from "./OfflineProgressButton";

export interface PlayerActionBarProps {
  videoId: string;
  isCachedOffline: boolean;
  canonicalUrl: string;
  canPrev: boolean;
  canNext: boolean;
  onToggleOffline: () => void;
  onOpenCollections: () => void;
  onPrev: () => void;
  onNext: () => void;
}

export function PlayerActionBar({
  videoId,
  isCachedOffline,
  canonicalUrl,
  canPrev,
  canNext,
  onToggleOffline,
  onOpenCollections,
  onPrev,
  onNext,
}: PlayerActionBarProps) {
  const safeOriginalUrl = safeExternalUrl(canonicalUrl);

  return (
    <div className="flex w-full max-w-[400px] flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/[0.08] bg-surface-1 p-2.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <ConnectedOfflineProgressButton
          videoId={videoId}
          isCached={isCachedOffline}
          onClick={onToggleOffline}
        />
        <button
          type="button"
          onClick={onOpenCollections}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-white/25 hover:text-white md:min-h-0"
        >
          <FolderPlus className="h-3.5 w-3.5 text-slate-400" />
          <span>Collections</span>
        </button>
        {safeOriginalUrl && (
          <a
            href={safeOriginalUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-surface-2 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:border-white/25 hover:text-white md:min-h-0"
          >
            <ExternalLink className="h-3.5 w-3.5 text-neon-blue" />
            <span>Original</span>
          </a>
        )}
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onPrev}
          disabled={!canPrev}
          title="Previous video (K or Up Arrow)"
          aria-label="Previous video"
          className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/[0.08] bg-surface-2 text-slate-200 transition hover:border-white/25 hover:text-white disabled:opacity-35 md:h-8 md:w-8"
        >
          <ChevronUp className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={onNext}
          disabled={!canNext}
          title="Next video (J or Down Arrow)"
          aria-label="Next video"
          className="flex h-11 w-11 items-center justify-center rounded-lg border border-white/[0.08] bg-surface-2 text-slate-200 transition hover:border-white/25 hover:text-white disabled:opacity-35 md:h-8 md:w-8"
        >
          <ChevronDown className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
