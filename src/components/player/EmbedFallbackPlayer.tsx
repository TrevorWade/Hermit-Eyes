import { useEffect, useState } from "react";
import { AlertTriangle, ExternalLink, Loader2, RefreshCw, Tv } from "lucide-react";
import { safeExternalUrl } from "../../lib/intake";
import type { ResolvedMedia } from "../../types/media";
import { PlatformTag } from "../ui/primitives";

const EMBED_LOAD_TIMEOUT_MS = 8000;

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

  const [embedLoaded, setEmbedLoaded] = useState(false);
  const [embedTimedOut, setEmbedTimedOut] = useState(false);

  useEffect(() => {
    setEmbedLoaded(false);
    setEmbedTimedOut(false);
    const timer = window.setTimeout(() => {
      setEmbedTimedOut(true);
    }, EMBED_LOAD_TIMEOUT_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [embedSrc]);

  const handleEmbedLoad = () => {
    setEmbedLoaded(true);
    setEmbedTimedOut(false);
  };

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
            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-white/[0.1] bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-white/25 hover:text-white disabled:opacity-45 md:min-h-0"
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
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-white/[0.1] bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-white/25 hover:text-white md:min-h-0"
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
            ? "relative h-[620px] w-full bg-surface-2 sm:h-[700px]"
            : "relative aspect-[9/16] w-full bg-black"
        }
      >
        {/* Sandbox policy requires live WebView2 and Android WebView QA for all supported platforms. */}
        <iframe
          key={embedSrc}
          src={embedSrc}
          title={media.title}
          sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox"
          allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
          allowFullScreen
          referrerPolicy="strict-origin-when-cross-origin"
          onLoad={handleEmbedLoad}
          className="h-full w-full border-0"
        />

        {!embedLoaded && !embedTimedOut && (
          <div
            role="status"
            aria-label="Loading embed"
            className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-surface-2/95 text-slate-300"
          >
            <Loader2 className="h-6 w-6 animate-spin text-neon-blue" />
            <p className="text-xs font-medium text-slate-400">
              Loading embed...
            </p>
          </div>
        )}

        {!embedLoaded && embedTimedOut && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-surface-2/95 p-6 text-center">
            <AlertTriangle className="h-6 w-6 text-amber-400" />
            <p className="max-w-xs text-xs leading-relaxed text-slate-300">
              This embed is taking longer than expected. You may be offline or
              the platform may have blocked embedded playback.
            </p>
            {safeOriginalUrl && (
              <a
                href={safeOriginalUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-cta-fill px-4 py-2 text-xs font-medium text-white transition hover:bg-cta-hover md:min-h-0"
              >
                <span>Open Original</span>
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        )}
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
            className="inline-flex min-h-[44px] items-center gap-1 text-neon-blue hover:underline md:min-h-0"
          >
            <span>Open Original</span>
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
    </div>
  );
}
