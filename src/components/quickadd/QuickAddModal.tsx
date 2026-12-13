import { FormEvent, useEffect, useRef, useState } from "react";
import { ClipboardPaste, Link2, Loader2, Play, X } from "lucide-react";
import {
  extractSupportedVideoUrl,
  readClipboardTextSafe,
} from "../../lib/intake";
import { useAppStore } from "../../stores/useAppStore";
import { PLATFORM_BADGE_CLASSES, PLATFORM_LABELS } from "../../types/media";

export function QuickAddModal() {
  const open = useAppStore((s) => s.quickAddOpen);
  const setOpen = useAppStore((s) => s.setQuickAddOpen);
  const resolveAndPlay = useAppStore((s) => s.resolveAndPlay);
  const resolvingUrl = useAppStore((s) => s.resolvingUrl);
  const pushToast = useAppStore((s) => s.pushToast);

  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 50);
    return () => window.clearTimeout(timer);
  }, [open]);

  if (!open) return null;

  const detected = extractSupportedVideoUrl(value);

  const handlePaste = async () => {
    try {
      const text = await readClipboardTextSafe();
      if (text.trim()) {
        setValue(text.trim());
      } else {
        pushToast("Clipboard is empty.", "warning");
      }
    } catch {
      pushToast("Clipboard permission unavailable.", "warning");
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!value.trim() || resolvingUrl) return;
    const result = await resolveAndPlay(value);
    if (result) {
      setValue("");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm md:items-center md:p-4"
      onClick={() => setOpen(false)}
    >
      <div
        className="safe-pb w-full max-w-lg rounded-t-3xl border border-white/15 bg-surface-1 p-5 shadow-[0_0_60px_rgba(56,189,248,0.22)] md:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <img
              src="/hermit-eyes-icon.png"
              alt="Hermit Eyes"
              className="h-8 w-8 rounded-xl border border-neon-blue/35 bg-black object-contain"
            />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Quick-Add Video Link
              </h2>
              <p className="text-xs text-slate-400">
                TikTok, Instagram Reels, YouTube Shorts, or Facebook Reels
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOpen(false)}
            aria-label="Close Quick-Add"
            className="rounded-xl border border-white/[0.08] bg-surface-2 p-2 text-slate-400 transition hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="relative flex items-center">
            <Link2 className="pointer-events-none absolute left-3.5 h-4 w-4 text-slate-500" />
            <input
              ref={inputRef}
              type="text"
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder="Paste URL or full share sheet message..."
              className="w-full rounded-xl border border-white/15 bg-black py-3 pl-10 pr-20 text-sm text-white placeholder-slate-500 outline-none focus:border-neon-blue/70 focus:shadow-[0_0_0_2px_rgba(56,189,248,0.18)]"
            />
            <button
              type="button"
              onClick={() => void handlePaste()}
              className="absolute right-2 inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-surface-2 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-neon-blue/40 hover:text-white"
            >
              <ClipboardPaste className="h-3 w-3 text-neon-blue" />
              Paste
            </button>
          </div>

          <div className="flex min-h-[28px] items-center justify-between gap-2 text-xs">
            {detected ? (
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                    PLATFORM_BADGE_CLASSES[detected.platform]
                  }`}
                >
                  {PLATFORM_LABELS[detected.platform]}
                </span>
                <span className="truncate font-mono text-[11px] text-slate-400">
                  {detected.url}
                </span>
              </div>
            ) : (
              <span className="text-[11px] text-slate-500">
                Supports short links including tiktok.com/t/, fb.watch, and youtu.be
              </span>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-xl border border-white/[0.08] bg-surface-2 px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={resolvingUrl || !value.trim()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-neon-blue via-neon-violet to-neon-pink px-5 py-2 text-xs font-semibold text-white shadow-[0_0_24px_rgba(56,189,248,0.3)] transition hover:brightness-110 disabled:opacity-50"
            >
              {resolvingUrl ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Play className="h-4 w-4 fill-current" />
              )}
              Resolve & Play
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
