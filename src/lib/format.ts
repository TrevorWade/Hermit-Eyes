export function formatTime(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0) {
    return "0:00";
  }
  const total = Math.floor(seconds);
  const hours = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hours > 0) {
    return `${hours}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  }
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return "0 B";
  }
  const units = ["B", "KB", "MB", "GB", "TB"];
  let val = bytes;
  let unitIdx = 0;
  while (val >= 1024 && unitIdx < units.length - 1) {
    val /= 1024;
    unitIdx += 1;
  }
  const decimals = unitIdx <= 1 ? 0 : val >= 100 ? 0 : 1;
  return `${val.toFixed(decimals)} ${units[unitIdx]}`;
}

export function formatRelativeTime(unixSecs: number | null | undefined): string {
  if (typeof unixSecs !== "number" || !Number.isFinite(unixSecs) || unixSecs <= 0) {
    return "Never";
  }
  const diffSecs = Math.max(0, Math.floor(Date.now() / 1000 - unixSecs));
  if (diffSecs < 60) return "Just now";
  if (diffSecs < 3600) return `${Math.floor(diffSecs / 60)}m ago`;
  if (diffSecs < 86400) return `${Math.floor(diffSecs / 3600)}h ago`;
  if (diffSecs < 86400 * 7) return `${Math.floor(diffSecs / 86400)}d ago`;
  return new Date(unixSecs * 1000).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });
}

export function hasValidDuration(
  seconds: number | null | undefined
): seconds is number {
  return (
    typeof seconds === "number" &&
    Number.isFinite(seconds) &&
    seconds >= 1
  );
}

export function formatDisplayTitle(
  title: string,
  authorHandle?: string | null
): string {
  const trimmedTitle = title.trim();
  if (!trimmedTitle) return "Untitled Video";

  const cleanHandle = authorHandle?.trim().replace(/^@+/, "");
  if (!cleanHandle) return trimmedTitle;

  if (
    trimmedTitle.length > cleanHandle.length &&
    trimmedTitle.toLowerCase().startsWith(cleanHandle.toLowerCase())
  ) {
    const rest = trimmedTitle.slice(cleanHandle.length);
    if (rest && !/^[\s:|/-]/.test(rest)) {
      return `${trimmedTitle.slice(0, cleanHandle.length)}: ${rest}`;
    }
  }
  return trimmedTitle;
}
