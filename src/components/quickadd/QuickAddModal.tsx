import { type FormEvent, useEffect, useRef, useState } from "react";
import { AlertCircle, ClipboardPaste, Link2, Loader2, Play, X } from "lucide-react";
import {
  extractSupportedVideoUrl,
  parseIncomingLink,
  readClipboardTextSafe,
} from "../../lib/intake";
import { useAppStore } from "../../stores/useAppStore";
import { ActionButton, PlatformTag } from "../ui/primitives";

export function QuickAddModal() {
  const open = useAppStore((s) => s.quickAddOpen);
  const setOpen = useAppStore((s) => s.setQuickAddOpen);
  const resolveAndPlay = useAppStore((s) => s.resolveAndPlay);
  const resolvingUrl = useAppStore((s) => s.resolvingUrl);
  const lastResolveError = useAppStore((s) => s.lastResolveError);
  const clearResolveError = useAppStore((s) => s.clearResolveError);
  const pushToast = useAppStore((s) => s.pushToast);

  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 50);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        clearResolveError();
        setOpen(false);
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open, setOpen, clearResolveError]);

  if (!open) return null;

  const detected = extractSupportedVideoUrl(value);
  const parsedUrl = detected ? null : parseIncomingLink(value);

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

  const closeModal = () => {
    clearResolveError();
    setOpen(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/80 backdrop-blur-sm md:items-start md:px-4 md:pt-[15vh]"
      onClick={closeModal}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="quick-add-title"
        className="safe-pb w-full max-w-lg rounded-t-2xl border-x border-t border-white/[0.1] bg-surface-1 md:rounded-2xl md:border"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3">
          <div className="flex items-center gap-2">
            <Link2 className="h-3.5 w-3.5 text-neon-blue" />
            <h2
              id="quick-add-title"
              className="text-xs font-semibold text-white"
            >
              Quick Add Link
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <kbd className="hidden rounded border border-white/[0.08] bg-black px-1.5 py-0.5 font-mono text-[10px] text-slate-500 md:inline-block">
              ESC
            </kbd>
            <button
              type="button"
              onClick={closeModal}
              aria-label="Close Quick-Add"
              className="rounded-lg p-1 text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3 p-4 pb-5 md:p-5">
          <div className="flex items-center gap-2 rounded-xl border border-white/[0.1] bg-black p-1.5 pl-3 transition focus-within:border-neon-blue/60">
            <input
              ref={inputRef}
              type="text"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                if (lastResolveError) clearResolveError();
              }}
              placeholder="Paste video URL or share text..."
              aria-label="Video link or share text"
              className="min-w-0 flex-1 bg-transparent py-1.5 text-sm text-white placeholder-slate-500 outline-none"
            />
            {value.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setValue("");
                  inputRef.current?.focus();
                }}
                aria-label="Clear link input"
                className="shrink-0 rounded-lg p-1.5 text-slate-500 transition hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <ActionButton
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void handlePaste()}
              className="shrink-0"
            >
              <ClipboardPaste className="h-3.5 w-3.5 text-neon-blue" />
              <span>Paste</span>
            </ActionButton>
          </div>

          <div className="flex min-h-[34px] items-center rounded-xl border border-white/[0.06] bg-black/50 px-3 py-1.5">
            {detected ? (
              <div className="flex min-w-0 items-center gap-2">
                <PlatformTag platform={detected.platform} className="shrink-0" />
                <span className="truncate font-mono text-[11px] text-slate-400">
                  {detected.url}
                </span>
              </div>
            ) : parsedUrl ? (
              <div className="flex min-w-0 items-center gap-2 text-[11px]">
                <span className="shrink-0 text-slate-400">
                  Unsupported host
                </span>
                <span className="truncate font-mono text-slate-500">
                  {parsedUrl}
                </span>
              </div>
            ) : (
              <span className="text-[11px] text-slate-500">
                TikTok, Instagram, YouTube Shorts, Facebook Reels
              </span>
            )}
          </div>

          {lastResolveError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-300" />
              <span className="leading-relaxed">{lastResolveError.message}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <ActionButton
              type="button"
              variant="ghost"
              onClick={closeModal}
            >
              Cancel
            </ActionButton>
            <ActionButton
              type="submit"
              variant="primary"
              disabled={resolvingUrl || !value.trim()}
            >
              {resolvingUrl ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current" />
              )}
              <span>Resolve &amp; Play</span>
            </ActionButton>
          </div>
        </form>
      </div>
    </div>
  );
}
