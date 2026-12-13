import { FormEvent, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  CheckCircle2,
  ClipboardPaste,
  Cpu,
  Link2,
  Loader2,
  Play,
  Terminal,
} from "lucide-react";
import { Phase1Player } from "./components/Phase1Player";
import type { ResolvedMedia } from "./types/media";
import { PLATFORM_BADGE_CLASSES, PLATFORM_LABELS } from "./types/media";

interface Phase0Health {
  app_name: string;
  target_os: string;
  target_arch: string;
  rust_version_note: string;
}

function App() {
  const [health, setHealth] = useState<Phase0Health | null>(null);
  const [urlInput, setUrlInput] = useState("");
  const [resolving, setResolving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [activeMedia, setActiveMedia] = useState<ResolvedMedia | null>(null);
  const [history, setHistory] = useState<ResolvedMedia[]>([]);

  useEffect(() => {
    invoke<Phase0Health>("phase0_health")
      .then(setHealth)
      .catch(() => {
        // Ignore outside Tauri preview.
      });
  }, []);

  const resolveInput = async (rawText: string) => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      setError("Paste a TikTok, Instagram, YouTube Shorts, or Facebook link first.");
      return;
    }

    setResolving(true);
    setError(null);
    setStatusMessage(null);

    try {
      const resolved = await invoke<ResolvedMedia>("resolve_url", {
        rawInput: trimmed,
      });
      setActiveMedia(resolved);
      setHistory((prev) => [
        resolved,
        ...prev.filter((item) => item.id !== resolved.id),
      ].slice(0, 8));
    } catch (err) {
      setError(String(err));
    } finally {
      setResolving(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void resolveInput(urlInput);
  };

  const handlePaste = async () => {
    setError(null);
    try {
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setError("Clipboard does not contain text.");
        return;
      }
      setUrlInput(text);
      await resolveInput(text);
    } catch (err) {
      setError(
        `Clipboard read blocked in WebView (${String(err)}). Paste directly into the input box.`
      );
    }
  };

  const handleMediaUpdated = (updated: ResolvedMedia) => {
    setActiveMedia(updated);
    setHistory((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item))
    );
  };

  return (
    <div className="min-h-screen bg-oled-canvas pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] text-slate-100">
      {/* Header */}
      <header className="border-b border-white/10 bg-surface-1/85 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <img
              src="/hermit-eyes-icon.png"
              alt="Hermit Eyes"
              className="h-9 w-9 rounded-xl border border-neon-blue/35 bg-black object-contain"
            />
            <div>
              <div className="flex items-center gap-2">
                <h1 className="bg-gradient-to-r from-neon-blue via-neon-violet to-neon-pink bg-clip-text text-lg font-bold tracking-tight text-transparent">
                  Hermit Eyes
                </h1>
                <span className="rounded-full border border-neon-blue/30 bg-neon-blue/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-neon-blue">
                  Phase 1 Proof
                </span>
              </div>
              <p className="text-xs text-slate-400">
                TikTok, Instagram, YouTube Shorts, and Facebook Reels player
              </p>
            </div>
          </div>

          {health && (
            <div className="flex items-center gap-2 rounded-full border border-white/10 bg-surface-2 px-3 py-1 text-xs text-slate-300">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
              <span className="font-mono">
                {health.target_os}/{health.target_arch}
              </span>
            </div>
          )}
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-6xl space-y-5 px-4 py-5">
        {/* Link Input Bar */}
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl border border-white/10 bg-surface-1 p-3.5 shadow-[0_0_30px_rgba(168,85,247,0.08)]"
        >
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <div className="relative flex-1">
              <Link2 className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="Paste link or share text (tiktok.com/t/..., instagram.com/reel/..., youtube.com/shorts/..., fb.watch/...)"
                className="w-full rounded-xl border border-white/10 bg-surface-2 py-2.5 pl-10 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-neon-blue focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handlePaste()}
                disabled={resolving}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-surface-2 px-3.5 py-2.5 text-sm font-medium text-slate-200 transition hover:border-neon-violet/50 hover:text-white disabled:opacity-50"
              >
                <ClipboardPaste className="h-4 w-4 text-neon-violet" />
                Paste
              </button>

              <button
                type="submit"
                disabled={resolving}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-neon-blue via-neon-violet to-neon-pink px-4 py-2.5 text-sm font-semibold text-white shadow-[0_0_20px_rgba(56,189,248,0.25)] transition hover:opacity-95 disabled:opacity-50 sm:flex-none"
              >
                {resolving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Resolving...
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 fill-current" />
                    Resolve &amp; Play
                  </>
                )}
              </button>
            </div>
          </div>

          {error && (
            <p className="mt-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </p>
          )}
          {statusMessage && (
            <p className="mt-2.5 rounded-xl border border-neon-blue/30 bg-neon-blue/10 px-3 py-2 text-xs text-sky-200">
              {statusMessage}
            </p>
          )}
        </form>

        {/* Session History Chips */}
        {history.length > 0 && (
          <div className="flex items-center gap-2 overflow-x-auto pb-1">
            <span className="shrink-0 text-[11px] font-medium uppercase tracking-wider text-slate-500">
              Recent:
            </span>
            {history.map((item) => {
              const selected = activeMedia?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveMedia(item);
                    setStatusMessage(null);
                  }}
                  className={`flex shrink-0 items-center gap-2 rounded-full border px-3 py-1 text-xs transition ${
                    selected
                      ? "border-neon-blue bg-neon-blue/15 text-white"
                      : "border-white/10 bg-surface-1 text-slate-300 hover:border-white/25"
                  }`}
                >
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${PLATFORM_BADGE_CLASSES[item.platform]}`}
                  >
                    {PLATFORM_LABELS[item.platform]}
                  </span>
                  <span className="max-w-[160px] truncate">{item.title}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Active Player & Diagnostics Stage */}
        {activeMedia ? (
          <div className="grid gap-6 lg:grid-cols-[400px_minmax(0,1fr)]">
            <Phase1Player
              media={activeMedia}
              onMediaUpdated={handleMediaUpdated}
              onStatusMessage={setStatusMessage}
            />

            <div className="space-y-4">
              {/* Metadata Card */}
              <section className="rounded-2xl border border-white/10 bg-surface-1 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${PLATFORM_BADGE_CLASSES[activeMedia.platform]}`}
                  >
                    {PLATFORM_LABELS[activeMedia.platform]}
                  </span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold ${
                      activeMedia.playback_mode === "direct_proxy"
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : "border-neon-violet/40 bg-neon-violet/15 text-purple-200"
                    }`}
                  >
                    Mode:{" "}
                    {activeMedia.playback_mode === "direct_proxy"
                      ? "DirectProxy"
                      : activeMedia.playback_mode === "local_cache"
                        ? "LocalCache"
                        : "EmbedFallback"}
                  </span>
                </div>

                <div>
                  <h2 className="text-base font-semibold text-white">
                    {activeMedia.title}
                  </h2>
                  {(activeMedia.author_name || activeMedia.author_handle) && (
                    <p className="mt-1 text-xs text-slate-400">
                      Creator:{" "}
                      <span className="text-slate-200">
                        {activeMedia.author_name ?? activeMedia.author_handle}
                      </span>
                      {activeMedia.author_handle &&
                        activeMedia.author_name && (
                          <span className="ml-1.5 font-mono text-slate-500">
                            @{activeMedia.author_handle}
                          </span>
                        )}
                    </p>
                  )}
                </div>

                <dl className="grid gap-2 border-t border-white/10 pt-3 text-xs sm:grid-cols-2">
                  <div>
                    <dt className="text-slate-500">Video ID</dt>
                    <dd className="font-mono text-slate-200">
                      {activeMedia.platform_video_id}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Duration</dt>
                    <dd className="font-mono text-slate-200">
                      {activeMedia.duration_secs !== null
                        ? `${activeMedia.duration_secs.toFixed(1)}s`
                        : "Unknown"}
                    </dd>
                  </div>
                  <div className="sm:col-span-2">
                    <dt className="text-slate-500">Canonical URL</dt>
                    <dd className="truncate font-mono text-neon-blue">
                      {activeMedia.canonical_url}
                    </dd>
                  </div>
                </dl>
              </section>

              {/* Diagnostics Readout */}
              <section className="rounded-2xl border border-white/10 bg-surface-1 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                    <Terminal className="h-4 w-4 text-neon-blue" />
                    Resolver Diagnostics
                  </h3>
                  <span className="flex items-center gap-1.5 font-mono text-[11px] text-slate-400">
                    <Cpu className="h-3.5 w-3.5 text-neon-pink" />
                    HTTP {activeMedia.diagnostics.http_status ?? "n/a"} | Direct:{" "}
                    {activeMedia.diagnostics.direct_stream_found ? "yes" : "no"}
                  </span>
                </div>

                <div className="space-y-2 text-xs">
                  <div className="rounded-xl border border-white/5 bg-surface-2 p-2.5">
                    <p className="mb-1 font-medium text-slate-400">
                      Stream Proxy URL
                    </p>
                    <p className="break-all font-mono text-[11px] text-sky-300">
                      {activeMedia.stream_proxy_url ?? "None (EmbedFallback)"}
                    </p>
                  </div>

                  <div className="rounded-xl border border-white/5 bg-surface-2 p-2.5">
                    <p className="mb-1 font-medium text-slate-400">Embed URL</p>
                    <p className="break-all font-mono text-[11px] text-purple-300">
                      {activeMedia.embed_url}
                    </p>
                  </div>

                  <div className="rounded-xl border border-white/5 bg-surface-2 p-2.5">
                    <p className="mb-1 font-medium text-slate-400">
                      Redirect Chain ({activeMedia.diagnostics.redirect_chain.length})
                    </p>
                    <ul className="space-y-1 font-mono text-[11px] text-slate-300">
                      {activeMedia.diagnostics.redirect_chain.map((hop, i) => (
                        <li key={`${hop}-${i}`} className="break-all">
                          {i + 1}. {hop}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-xl border border-white/5 bg-surface-2 p-2.5">
                    <p className="mb-1 font-medium text-slate-400">
                      Extractor Notes
                    </p>
                    <ul className="space-y-1 font-mono text-[11px] text-slate-300">
                      {activeMedia.diagnostics.extractor_notes.map((note, i) => (
                        <li key={`${note}-${i}`}>- {note}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </section>
            </div>
          </div>
        ) : (
          <section className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-white/15 bg-surface-1/60 px-6 py-14 text-center">
            <img
              src="/hermit-eyes-icon.png"
              alt="Hermit Eyes"
              className="mb-4 h-16 w-16 rounded-2xl border border-neon-blue/30 bg-black object-contain shadow-[0_0_25px_rgba(56,189,248,0.22)]"
            />
            <h2 className="text-lg font-semibold text-white">
              Ready to Resolve Short-Form Links
            </h2>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
              Paste a TikTok short link, Instagram Reel, YouTube Short, or Facebook
              Reel URL above to verify redirect resolution, Range-aware stream
              proxying, and automatic embed fallback.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              {(
                ["tiktok", "instagram", "youtube_shorts", "facebook_reels"] as const
              ).map((plat) => (
                <span
                  key={plat}
                  className={`rounded-full border px-3 py-1 text-xs font-medium ${PLATFORM_BADGE_CLASSES[plat]}`}
                >
                  {PLATFORM_LABELS[plat]}
                </span>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}

export default App;
