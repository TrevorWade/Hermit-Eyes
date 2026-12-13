import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import { useAppStore, type ToastTone } from "../../stores/useAppStore";

const TONE_STYLES: Record<ToastTone, string> = {
  info: "border-neon-blue/35 bg-surface-2/95 text-slate-100",
  success: "border-emerald-500/40 bg-surface-2/95 text-emerald-100",
  warning: "border-amber-500/40 bg-surface-2/95 text-amber-100",
  error: "border-rose-500/45 bg-surface-2/95 text-rose-100",
};

export function ToastHost() {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-end gap-2 px-4 md:bottom-5">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-xl ${
            TONE_STYLES[toast.tone]
          }`}
        >
          {toast.tone === "success" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
          ) : toast.tone === "error" || toast.tone === "warning" ? (
            <AlertCircle className="h-4 w-4 shrink-0 text-neon-pink" />
          ) : (
            <Info className="h-4 w-4 shrink-0 text-neon-blue" />
          )}
          <span className="min-w-0 flex-1 break-words">{toast.message}</span>
          <button
            type="button"
            onClick={() => dismissToast(toast.id)}
            aria-label="Dismiss notification"
            className="shrink-0 rounded p-0.5 text-slate-400 hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
