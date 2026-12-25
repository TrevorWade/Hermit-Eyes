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
  const activeMedia = useAppStore((s) => s.activeMedia);
  const activeView = useAppStore((s) => s.activeView);

  const isFeedPlayback = Boolean(activeMedia && activeView === "feed");
  const positionClass = isFeedPlayback
    ? "top-[calc(4rem+env(safe-area-inset-top,0px))] md:top-auto md:bottom-5"
    : "bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] md:bottom-5";

  const politeToasts = toasts.filter(
    (toast) => toast.tone === "info" || toast.tone === "success"
  );
  const assertiveToasts = toasts.filter(
    (toast) => toast.tone === "error" || toast.tone === "warning"
  );

  const renderToast = (toast: (typeof toasts)[number]) => {
    const isAlert = toast.tone === "error" || toast.tone === "warning";
    return (
      <div
        key={toast.id}
        role={isAlert ? "alert" : "status"}
        className={`pointer-events-auto flex max-w-sm items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-xs shadow-2xl backdrop-blur-xl ${
          TONE_STYLES[toast.tone]
        }`}
      >
        {toast.tone === "success" ? (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
        ) : toast.tone === "error" ? (
          <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
        ) : toast.tone === "warning" ? (
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-300" />
        ) : (
          <Info className="h-4 w-4 shrink-0 text-neon-blue" />
        )}
        <span className="min-w-0 flex-1 break-words">{toast.message}</span>
        <button
          type="button"
          onClick={() => dismissToast(toast.id)}
          aria-label="Dismiss notification"
          className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded p-0.5 text-slate-400 hover:text-white md:min-h-0 md:min-w-0"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    );
  };

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 z-50 flex flex-col items-end gap-2 px-4 ${positionClass}`}
    >
      <div
        aria-live="polite"
        aria-relevant="additions text"
        className="flex flex-col items-end gap-2"
      >
        {politeToasts.map(renderToast)}
      </div>
      <div
        aria-live="assertive"
        aria-relevant="additions text"
        className="flex flex-col items-end gap-2"
      >
        {assertiveToasts.map(renderToast)}
      </div>
    </div>
  );
}
