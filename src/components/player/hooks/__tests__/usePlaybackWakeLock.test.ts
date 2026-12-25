import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";

const setPlaybackWakeLockMock = vi.fn().mockResolvedValue(undefined);

vi.mock("../../../../lib/wakeLock", () => ({
  setPlaybackWakeLock: (...args: unknown[]) => setPlaybackWakeLockMock(...args),
}));

import { usePlaybackWakeLock } from "../usePlaybackWakeLock";

describe("usePlaybackWakeLock", () => {
  const originalHidden = Object.getOwnPropertyDescriptor(document, "hidden");

  const setDocumentHidden = (hidden: boolean) => {
    Object.defineProperty(document, "hidden", {
      configurable: true,
      get: () => hidden,
    });
  };

  beforeEach(() => {
    setPlaybackWakeLockMock.mockClear();
    setDocumentHidden(false);
  });

  afterEach(() => {
    if (originalHidden) {
      Object.defineProperty(document, "hidden", originalHidden);
    } else {
      Reflect.deleteProperty(document, "hidden");
    }
    vi.restoreAllMocks();
  });

  it("never calls setPlaybackWakeLock(false) when rerendering with unchanged active/mediaId and new callbacks, and releases once on unmount", () => {
    const videoEl = {
      paused: false,
      currentTime: 12.5,
      pause: vi.fn(),
    } as unknown as HTMLVideoElement;
    const videoRef = { current: videoEl };

    const { rerender, unmount } = renderHook(
      ({ active, mediaId, onPause, saveProgress }) =>
        usePlaybackWakeLock({
          active,
          mediaId,
          videoRef,
          onPause,
          saveProgress,
        }),
      {
        initialProps: {
          active: true,
          mediaId: "vid-1",
          onPause: vi.fn(),
          saveProgress: vi.fn(),
        },
      }
    );

    expect(setPlaybackWakeLockMock).toHaveBeenCalledWith(true);
    expect(setPlaybackWakeLockMock).not.toHaveBeenCalledWith(false);

    // Simulate multiple 5-second progress saves cloning activeMedia / recreating callbacks.
    rerender({
      active: true,
      mediaId: "vid-1",
      onPause: vi.fn(),
      saveProgress: vi.fn(),
    });
    rerender({
      active: true,
      mediaId: "vid-1",
      onPause: vi.fn(),
      saveProgress: vi.fn(),
    });

    const falseCallsBeforeUnmount = setPlaybackWakeLockMock.mock.calls.filter(
      (call) => call[0] === false
    );
    expect(falseCallsBeforeUnmount).toHaveLength(0);

    unmount();

    const falseCallsAfterUnmount = setPlaybackWakeLockMock.mock.calls.filter(
      (call) => call[0] === false
    );
    expect(falseCallsAfterUnmount).toHaveLength(1);
  });

  it("releases wake lock and saves progress via latest refs on visibilitychange when hidden", () => {
    const pause = vi.fn();
    const videoEl = {
      paused: false,
      currentTime: 34.2,
      pause,
    } as unknown as HTMLVideoElement;
    const videoRef = { current: videoEl };

    const firstOnPause = vi.fn();
    const firstSave = vi.fn();
    const latestOnPause = vi.fn();
    const latestSave = vi.fn();

    const { rerender } = renderHook(
      ({ mediaId, onPause, saveProgress }) =>
        usePlaybackWakeLock({
          active: true,
          mediaId,
          videoRef,
          onPause,
          saveProgress,
        }),
      {
        initialProps: {
          mediaId: "vid-1",
          onPause: firstOnPause,
          saveProgress: firstSave,
        },
      }
    );

    rerender({
      mediaId: "vid-2",
      onPause: latestOnPause,
      saveProgress: latestSave,
    });

    setPlaybackWakeLockMock.mockClear();

    act(() => {
      setDocumentHidden(true);
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(pause).toHaveBeenCalledTimes(1);
    expect(firstOnPause).not.toHaveBeenCalled();
    expect(firstSave).not.toHaveBeenCalled();
    expect(latestOnPause).toHaveBeenCalledTimes(1);
    expect(latestSave).toHaveBeenCalledWith("vid-2", 34.2, false);
    expect(setPlaybackWakeLockMock).toHaveBeenCalledWith(false);
  });

  it("calls setPlaybackWakeLock(false) when active transitions from true to false", () => {
    const videoRef = { current: null };

    const { rerender } = renderHook(
      ({ active }) =>
        usePlaybackWakeLock({
          active,
          mediaId: "vid-1",
          videoRef,
          onPause: vi.fn(),
          saveProgress: vi.fn(),
        }),
      { initialProps: { active: true } }
    );

    setPlaybackWakeLockMock.mockClear();

    rerender({ active: false });

    expect(setPlaybackWakeLockMock).toHaveBeenCalledTimes(1);
    expect(setPlaybackWakeLockMock).toHaveBeenCalledWith(false);
  });
});
