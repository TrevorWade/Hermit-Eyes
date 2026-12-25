import { useState } from "react";
import {
  AlertCircle,
  ClipboardPaste,
  Film,
  HardDrive,
  Link2,
  Loader2,
  Play,
  RefreshCw,
  X,
} from "lucide-react";
import { formatDisplayTitle } from "../../lib/format";
import type { ResolveErrorInfo } from "../../stores/useAppStore";
import type { Platform, VideoRecord } from "../../types/media";
import { ActionButton, PlatformTag } from "../ui/primitives";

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
  clipboardOffer?: { url: string; platform: Platform } | null;
  onPlayOffer?: (url: string) => void;
  onDismissOffer?: () => void;
  recentVideos?: VideoRecord[];
  onOpenVideo?: (videoId: string) => void;
}

const SUPPORTED_PLATFORMS: ReadonlyArray<{ platform: Platform; label: string }> =
  [
    { platform: "tiktok", label: "TikTok" },
    { platform: "instagram", label: "Instagram" },
    { platform: "youtube_shorts", label: "YouTube Shorts" },
    { platform: "facebook_reels", label: "Facebook Reels" },
  ];

const PLATFORM_DOT_COLORS: Record<Platform, string> = {
  tiktok: "bg-neon-pink",
  instagram: "bg-neon-violet",
  youtube_shorts: "bg-rose-400",
  facebook_reels: "bg-neon-blue",
};

const HOW_IT_WORKS_STEPS = [
  {
    step: "1",
    title: "Copy",
    description: "Grab a link from TikTok, Instagram, Shorts, or Reels.",
  },
  {
    step: "2",
    title: "Paste / Share",
    description: "Tap Watch Copied Link or share straight into Hermit Eyes.",
  },
  {
    step: "3",
    title: "Watch Offline",
    description: "Cache clips locally to replay cleanly anywhere.",
  },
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
  clipboardOffer = null,
  onPlayOffer,
  onDismissOffer,
  recentVideos = [],
  onOpenVideo,
}: ClipboardHomeHeroProps) {
  const [failedThumbs, setFailedThumbs] = useState<Record<string, string>>({});
  const clips = recentVideos.slice(0, 6);

  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-6 p-5 pb-24 md:p-8 md:pb-12">
      <div className="w-full max-w-md space-y-5 rounded-2xl border border-white/[0.08] bg-surface-1 p-6 text-center md:p-7">
        <div className="space-y-1.5">
          <h1 className="text-lg font-semibold tracking-tight text-white">
            Watch from Your Clipboard
          </h1>
          <p className="text-xs leading-relaxed text-slate-400">
            Copy a supported video link and tap below to play it cleanly inside Hermit Eyes.
          </p>
        </div>

        {clipboardOffer && (
          <div
            data-testid="clipboard-offer-pill"
            className="flex flex-col gap-2 rounded-xl border border-neon-blue/35 bg-neon-blue/10 p-3 text-left"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <PlatformTag platform={clipboardOffer.platform} />
                <span className="text-[11px] font-medium text-slate-200">
                  Link detected
                </span>
              </div>
              {onDismissOffer && (
                <button
                  type="button"
                  onClick={onDismissOffer}
                  aria-label="Dismiss detected link"
                  className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/[0.08] hover:text-white md:min-h-0 md:min-w-0 md:h-7 md:w-7"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
            <p className="truncate font-mono text-[11px] text-slate-300">
              {clipboardOffer.url}
            </p>
            {onPlayOffer && (
              <ActionButton
                variant="primary"
                size="sm"
                onClick={() => onPlayOffer(clipboardOffer.url)}
                disabled={resolvingUrl}
                className="w-full"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>Play Detected Link</span>
              </ActionButton>
            )}
          </div>
        )}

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
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded p-0.5 text-rose-300 hover:text-white md:min-h-0 md:min-w-0"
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

        <ul className="grid grid-cols-2 gap-2 border-t border-white/[0.08] pt-4 sm:flex sm:flex-wrap sm:justify-center">
          {SUPPORTED_PLATFORMS.map(({ platform, label }) => (
            <li
              key={platform}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-black/70 px-2.5 py-1.5 font-mono text-[11px] text-slate-400"
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${PLATFORM_DOT_COLORS[platform]}`}
              />
              <span>{label}</span>
            </li>
          ))}
        </ul>
      </div>

      {clips.length > 0 ? (
        <section
          aria-labelledby="recent-clips-heading"
          className="w-full max-w-4xl space-y-3"
        >
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h2
              id="recent-clips-heading"
              className="text-xs font-semibold uppercase tracking-wider text-slate-400"
            >
              Continue Watching / Recent Clips
            </h2>
            <span className="font-mono text-[11px] tabular-nums text-slate-400">
              {clips.length} shown
            </span>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-6">
            {clips.map((video) => {
              const displayTitle = formatDisplayTitle(
                video.title,
                video.author_handle
              );
              const thumbSrc =
                video.local_thumbnail_url ?? video.thumbnail_url ?? null;
              const showThumb = Boolean(
                thumbSrc && failedThumbs[video.id] !== thumbSrc
              );
              return (
                <button
                  key={video.id}
                  type="button"
                  onClick={() => onOpenVideo?.(video.id)}
                  className="group flex min-w-0 flex-col overflow-hidden rounded-xl border border-white/[0.08] bg-surface-1 text-left transition hover:border-white/25"
                >
                  <div className="relative aspect-[9/12] w-full overflow-hidden bg-black">
                    {showThumb && thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt=""
                        loading="lazy"
                        onError={() =>
                          setFailedThumbs((prev) => ({
                            ...prev,
                            [video.id]: thumbSrc,
                          }))
                        }
                        className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-surface-2 text-slate-400">
                        <Film className="h-5 w-5 opacity-60" />
                      </div>
                    )}
                    <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                    <div className="absolute left-1.5 top-1.5">
                      <PlatformTag platform={video.platform} compact />
                    </div>
                  </div>
                  <div className="p-2">
                    <p className="line-clamp-2 text-[11px] font-medium leading-snug text-slate-200 transition group-hover:text-neon-blue">
                      {displayTitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      ) : (
        <section
          aria-labelledby="how-it-works-heading"
          className="w-full max-w-2xl space-y-2.5"
        >
          <h2
            id="how-it-works-heading"
            className="text-center text-[11px] font-semibold uppercase tracking-wider text-slate-400"
          >
            How it works
          </h2>
          <ol className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {HOW_IT_WORKS_STEPS.map(({ step, title, description }) => (
              <li
                key={step}
                className="flex items-start gap-2.5 rounded-xl border border-white/[0.08] bg-surface-1 p-3 text-left"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-neon-blue/35 bg-neon-blue/10 font-mono text-[11px] font-semibold text-neon-blue">
                  {step}
                </span>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-semibold text-white">{title}</p>
                  <p className="text-[11px] leading-relaxed text-slate-400">
                    {description}
                  </p>
                </div>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}
