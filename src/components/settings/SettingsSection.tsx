import type { ReactNode } from "react";

interface SettingsSectionProps {
  title: string;
  icon?: ReactNode;
  meta?: ReactNode;
  children: ReactNode;
}

/**
 * Grouped OLED settings container with hairline surface dividers.
 */
export function SettingsSection({
  title,
  icon,
  meta,
  children,
}: SettingsSectionProps) {
  return (
    <section className="space-y-2">
      <div className="flex items-center justify-between gap-2 px-1">
        <div className="flex items-center gap-2 text-slate-400">
          {icon}
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            {title}
          </h2>
        </div>
        {meta && <div className="shrink-0">{meta}</div>}
      </div>

      <div className="divide-y divide-white/[0.08] overflow-hidden rounded-2xl border border-white/[0.08] bg-surface-1">
        {children}
      </div>
    </section>
  );
}

interface SettingsRowProps {
  label: string;
  description?: string;
  wrap?: boolean;
  children: ReactNode;
}

/**
 * Single setting row inside a SettingsSection.
 */
export function SettingsRow({
  label,
  description,
  wrap = false,
  children,
}: SettingsRowProps) {
  return (
    <div
      className={`flex justify-between gap-3 px-4 py-3.5 ${
        wrap ? "flex-wrap items-center" : "items-center"
      }`}
    >
      <div className="min-w-0">
        <p className="text-xs font-medium text-white">{label}</p>
        {description && (
          <p className="mt-0.5 text-[11px] text-slate-500">{description}</p>
        )}
      </div>
      <div className={wrap ? "min-w-0 max-w-full" : "shrink-0"}>{children}</div>
    </div>
  );
}

interface SettingsKeyValueRowProps {
  label: string;
  value: string;
  breakAll?: boolean;
}

/**
 * Compact monochrome key-value readout row for runtime metadata.
 */
export function SettingsKeyValueRow({
  label,
  value,
  breakAll = false,
}: SettingsKeyValueRowProps) {
  return (
    <div className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <span className="shrink-0 text-xs text-slate-400">{label}</span>
      <span
        className={`min-w-0 font-mono text-[11px] text-slate-200 sm:text-right ${
          breakAll ? "break-all" : "truncate"
        }`}
      >
        {value}
      </span>
    </div>
  );
}
