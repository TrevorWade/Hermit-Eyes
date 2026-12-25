import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  formatBytes,
  formatDisplayTitle,
  formatRelativeTime,
  formatTime,
  hasValidDuration,
} from "../format";

describe("formatTime", () => {
  it("returns 0:00 for nullish, non-finite, or negative inputs", () => {
    expect(formatTime(null)).toBe("0:00");
    expect(formatTime(undefined)).toBe("0:00");
    expect(formatTime(Number.NaN)).toBe("0:00");
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe("0:00");
    expect(formatTime(Number.NEGATIVE_INFINITY)).toBe("0:00");
    expect(formatTime(-1)).toBe("0:00");
    expect(formatTime(-42.8)).toBe("0:00");
  });

  it("floors fractional seconds and pads seconds below an hour", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(0.9)).toBe("0:00");
    expect(formatTime(5)).toBe("0:05");
    expect(formatTime(65.7)).toBe("1:05");
    expect(formatTime(3599)).toBe("59:59");
  });

  it("formats durations of an hour or more as h:mm:ss", () => {
    expect(formatTime(3600)).toBe("1:00:00");
    expect(formatTime(3661)).toBe("1:01:01");
    expect(formatTime(36000)).toBe("10:00:00");
  });
});

describe("formatBytes", () => {
  it("returns 0 B for nullish, non-finite, zero, or negative inputs", () => {
    expect(formatBytes(null)).toBe("0 B");
    expect(formatBytes(undefined)).toBe("0 B");
    expect(formatBytes(Number.NaN)).toBe("0 B");
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("0 B");
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(-512)).toBe("0 B");
  });

  it("formats B and KB without decimals", () => {
    expect(formatBytes(1)).toBe("1 B");
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1 KB");
    expect(formatBytes(1536)).toBe("2 KB");
    expect(formatBytes(500 * 1024)).toBe("500 KB");
  });

  it("formats MB, GB, and TB with 1 decimal below 100 and 0 decimals at or above 100", () => {
    expect(formatBytes(1024 * 1024)).toBe("1.0 MB");
    expect(formatBytes(1.5 * 1024 * 1024)).toBe("1.5 MB");
    expect(formatBytes(100 * 1024 * 1024)).toBe("100 MB");
    expect(formatBytes(2.5 * 1024 ** 3)).toBe("2.5 GB");
    expect(formatBytes(1.2 * 1024 ** 4)).toBe("1.2 TB");
    expect(formatBytes(2048 * 1024 ** 4)).toBe("2048 TB");
  });
});

describe("formatRelativeTime", () => {
  const fixedNowMs = Date.UTC(2026, 5, 15, 12, 0, 0);
  const nowSecs = Math.floor(fixedNowMs / 1000);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(fixedNowMs);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns Never for nullish, non-finite, zero, or negative timestamps", () => {
    expect(formatRelativeTime(null)).toBe("Never");
    expect(formatRelativeTime(undefined)).toBe("Never");
    expect(formatRelativeTime(Number.NaN)).toBe("Never");
    expect(formatRelativeTime(Number.POSITIVE_INFINITY)).toBe("Never");
    expect(formatRelativeTime(0)).toBe("Never");
    expect(formatRelativeTime(-100)).toBe("Never");
  });

  it("formats recent and future timestamps accurately", () => {
    expect(formatRelativeTime(nowSecs + 30)).toBe("Just now");
    expect(formatRelativeTime(nowSecs)).toBe("Just now");
    expect(formatRelativeTime(nowSecs - 59)).toBe("Just now");
    expect(formatRelativeTime(nowSecs - 60)).toBe("1m ago");
    expect(formatRelativeTime(nowSecs - 3599)).toBe("59m ago");
    expect(formatRelativeTime(nowSecs - 3600)).toBe("1h ago");
    expect(formatRelativeTime(nowSecs - 86399)).toBe("23h ago");
    expect(formatRelativeTime(nowSecs - 86400)).toBe("1d ago");
    expect(formatRelativeTime(nowSecs - 6 * 86400)).toBe("6d ago");
  });

  it("falls back to short locale date at 7 days or older", () => {
    const sevenDaysAgo = nowSecs - 7 * 86400;
    const expected = new Date(sevenDaysAgo * 1000).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
    });
    expect(formatRelativeTime(sevenDaysAgo)).toBe(expected);
  });
});

describe("hasValidDuration", () => {
  it("returns false for nullish, non-finite, negative, zero, or sub-second durations", () => {
    expect(hasValidDuration(null)).toBe(false);
    expect(hasValidDuration(undefined)).toBe(false);
    expect(hasValidDuration(Number.NaN)).toBe(false);
    expect(hasValidDuration(Number.POSITIVE_INFINITY)).toBe(false);
    expect(hasValidDuration(-5)).toBe(false);
    expect(hasValidDuration(0)).toBe(false);
    expect(hasValidDuration(0.99)).toBe(false);
  });

  it("returns true for finite durations >= 1", () => {
    expect(hasValidDuration(1)).toBe(true);
    expect(hasValidDuration(1.5)).toBe(true);
    expect(hasValidDuration(120)).toBe(true);
  });
});

describe("formatDisplayTitle", () => {
  it("falls back to Untitled Video for blank titles", () => {
    expect(formatDisplayTitle("")).toBe("Untitled Video");
    expect(formatDisplayTitle("   \t\n  ")).toBe("Untitled Video");
  });

  it("returns trimmed title when authorHandle is missing or empty", () => {
    expect(formatDisplayTitle("  My Clip  ")).toBe("My Clip");
    expect(formatDisplayTitle("My Clip", null)).toBe("My Clip");
    expect(formatDisplayTitle("My Clip", "   ")).toBe("My Clip");
    expect(formatDisplayTitle("My Clip", "@@@")).toBe("My Clip");
  });

  it("inserts a colon separator when title begins directly with authorHandle", () => {
    expect(formatDisplayTitle("janedoeCool dance", "@janedoe")).toBe(
      "janedoe: Cool dance"
    );
    expect(formatDisplayTitle("JaneDoeVlog #1", "janedoe")).toBe(
      "JaneDoe: Vlog #1"
    );
  });

  it("keeps title unchanged when already separated, equal to handle, or unrelated", () => {
    expect(formatDisplayTitle("janedoe: Cool dance", "@janedoe")).toBe(
      "janedoe: Cool dance"
    );
    expect(formatDisplayTitle("janedoe - Cool dance", "janedoe")).toBe(
      "janedoe - Cool dance"
    );
    expect(formatDisplayTitle("janedoe | Cool dance", "janedoe")).toBe(
      "janedoe | Cool dance"
    );
    expect(formatDisplayTitle("janedoe", "@janedoe")).toBe("janedoe");
    expect(formatDisplayTitle("Cool dance", "@janedoe")).toBe("Cool dance");
  });
});
