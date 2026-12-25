import { AlertTriangle, ExternalLink, RefreshCw, Tv } from "lucide-react";
import { safeExternalUrl } from "../../lib/intake";
import type { ResolvedMedia } from "../../types/media";
import { PlatformTag } from "../ui/primitives";

export interface EmbedFallbackPlayerProps {
  media: ResolvedMedia;
  captionsEnabled: boolean;
  isRecovering: boolean;
  onRetryDirect: () => void;
  onSwitchToDirect: () => void;
}

export function EmbedFallbackPlayer({
  media,
  captionsEnabled,
  isRecovering,
  onRetryDirect,
  onSwitchToDirect,
}: EmbedFallbackPlayerProps) {
  const safeOriginalUrl = safeExternalUrl(media.canonical_url);
  const embedSrc =
    media.platform === "youtube_shorts" &&
    captionsEnabled &&
    !media.embed_url.includes("cc_load_policy=")
      ? `${media.embed_url}${media.embed_url.includes("?") ? "&" : "?"}cc_load_policy=1`
      : media.embed_url;

  return (
    <div className="flex flex-col">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-surface-1 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <PlatformTag platform={media.platform} />
          <span className="rounded-md border border-white/[0.1] bg-black px-2 py-0.5 font-mono text-[10px] font-medium text-slate-300">
            Embed
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onRetryDirect}
            disabled={isRecovering}
            className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-white/25 hover:text-white disabled:opacity-45"
          >
            <RefreshCw
              className={`h-3 w-3 ${isRecovering ? "animate-spin" : ""}`}
            />
            <span>Retry Direct</span>
          </button>
          {media.stream_proxy_url && (
            <button
              type="button"
              onClick={onSwitchToDirect}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-white/25 hover:text-white"
            >
              <Tv className="h-3 w-3" />
              <span>Direct</span>
            </button>
          )}
        </div>
      </div>

      <div
        className={
          media.platform === "instagram"
            ? "h-[620px] w-full bg-white sm:h-[700px]"
            : "aspect-[9/16] w-full bg-black"
        }
      >
        <iframe
          key={embedSrc}
          src={embedSrc}
          title={media.title}
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          className="h-full w-full border-0"
        />
      </div>

      <div className="flex items-center justify-between border-t border-white/[0.08] bg-surface-1 px-3 py-2 text-[11px] text-slate-400">
        <span className="flex items-center gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5 text-slate-400" />
          Official Embed Fallback
        </span>
        {safeOriginalUrl && (
          <a
            href={safeOriginalUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-neon-blue hover:underline"
          >
            <span>Open Original</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
    </div>
  );
}
