import { useEffect, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { PLATFORM_LABELS, type Platform } from "../../types/media";

const PLATFORM_DOT_COLORS: Record<Platform, string> = {
  tiktok: "bg-neon-pink",
  instagram: "bg-neon-violet",
  youtube_shorts: "bg-rose-400",
  facebook_reels: "bg-neon-blue",
};

interface PlatformTagProps {
  platform: Platform;
  compact?: boolean;
  className?: string;
}

export function PlatformTag({
  platform,
  compact = false,
  className = "",
}: PlatformTagProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-black/80 px-2 py-0.5 text-[10px] font-medium tracking-wide text-slate-200 backdrop-blur-md ${className}`}
    >
      <span
        className={`h-1.5 w-1.5 shrink-0 rounded-full ${PLATFORM_DOT_COLORS[platform]}`}
      />
      <span className={compact ? "hidden sm:inline" : ""}>
        {PLATFORM_LABELS[platform]}
      </span>
    </span>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

interface ActionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: "sm" | "md";
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "border border-cta-fill bg-cta-fill text-white font-semibold hover:bg-cta-hover hover:border-cta-hover",
  secondary:
    "border border-white/15 bg-surface-2 text-slate-100 font-medium hover:border-white/25 hover:text-white",
  ghost:
    "border border-transparent bg-transparent text-slate-300 font-medium hover:bg-white/[0.06] hover:text-white",
  danger:
    "border border-rose-500/40 bg-rose-500/15 text-rose-200 font-medium hover:border-rose-400/60 hover:bg-rose-500/25",
};

export function ActionButton({
  variant = "secondary",
  size = "md",
  className = "",
  type = "button",
  ...rest
}: ActionButtonProps) {
  const sizing = size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-4 py-2 text-xs";
  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center gap-1.5 rounded-xl transition active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-45 ${sizing} ${BUTTON_VARIANTS[variant]} ${className}`}
      {...rest}
    />
  );
}

interface ToggleSwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label?: string;
}

export function ToggleSwitch({ checked, onChange, label }: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition ${
        checked
          ? "border-neon-blue/60 bg-neon-blue/90"
          : "border-white/25 bg-black"
      }`}
    >
      <span
        className={`inline-block h-4 w-4 rounded-full transition-transform ${
          checked
            ? "translate-x-5.5 bg-white"
            : "translate-x-1 bg-slate-400"
        }`}
      />
    </button>
  );
}

export interface SegmentOption<T extends string | number> {
  value: T;
  label: string;
}

interface SegmentedControlProps<T extends string | number> {
  options: ReadonlyArray<SegmentOption<T>>;
  value: T;
  onChange: (value: T) => void;
  mono?: boolean;
  ariaLabel?: string;
}

export function SegmentedControl<T extends string | number>({
  options,
  value,
  onChange,
  mono = false,
  ariaLabel,
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-white/[0.08] bg-black p-1"
    >
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={String(opt.value)}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
            className={`rounded-lg px-2.5 py-1 text-xs transition ${
              mono ? "font-mono tabular-nums" : "font-medium"
            } ${
              active
                ? "bg-surface-2 text-white ring-1 ring-white/15"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

interface ConfirmActionButtonProps {
  label: string;
  confirmLabel?: string;
  ariaLabel?: string;
  icon?: ReactNode;
  onConfirm: () => void | Promise<void>;
  disabled?: boolean;
  compact?: boolean;
}

export function ConfirmActionButton({
  label,
  confirmLabel = "Confirm?",
  ariaLabel,
  icon,
  onConfirm,
  disabled = false,
  compact = false,
}: ConfirmActionButtonProps) {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return;
    const timeoutId = window.setTimeout(() => {
      setArmed(false);
    }, 4000);
    return () => window.clearTimeout(timeoutId);
  }, [armed]);

  if (armed) {
    return (
      <button
        type="button"
        disabled={disabled}
        aria-label={confirmLabel}
        onClick={(e) => {
          e.stopPropagation();
          setArmed(false);
          void onConfirm();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            setArmed(false);
          }
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) {
            setArmed(false);
          }
        }}
        onMouseLeave={() => setArmed(false)}
        className={`inline-flex items-center justify-center gap-1 rounded-lg border border-rose-500/50 bg-rose-500/20 font-semibold text-rose-200 transition hover:bg-rose-500/30 ${
          compact
            ? "min-h-[44px] min-w-[44px] px-2 py-1 text-[10px] md:min-h-0 md:min-w-0"
            : "px-3 py-1.5 text-xs"
        }`}
      >
        {confirmLabel}
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={ariaLabel ?? label}
      onClick={(e) => {
        e.stopPropagation();
        setArmed(true);
      }}
      title={label}
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-surface-2 text-slate-400 transition hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-40 ${
        compact
          ? "min-h-[44px] min-w-[44px] p-1.5 text-[10px] md:min-h-0 md:min-w-0"
          : "px-3 py-1.5 text-xs font-medium"
      }`}
    >
      {icon}
      {!compact && <span>{label}</span>}
    </button>
  );
}

interface EmptyStateProps {
  icon?: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: EmptyStateProps) {
  return (
    <div className="rounded-2xl border border-white/[0.08] bg-surface-1 px-6 py-12 text-center">
      {icon && <div className="mb-3 flex justify-center">{icon}</div>}
      <h2 className="text-sm font-semibold text-white">{title}</h2>
      <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-slate-400">
        {description}
      </p>
      {action && (
        <div className="mt-4 flex flex-wrap justify-center gap-2">{action}</div>
      )}
    </div>
  );
}
