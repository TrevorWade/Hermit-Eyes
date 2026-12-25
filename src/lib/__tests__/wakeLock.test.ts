import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("setPlaybackWakeLock", () => {
  const originalWakeLock = Object.getOwnPropertyDescriptor(
    navigator,
    "wakeLock"
  );

  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    if (originalWakeLock) {
      Object.defineProperty(navigator, "wakeLock", originalWakeLock);
    } else {
      Reflect.deleteProperty(navigator, "wakeLock");
    }
    vi.restoreAllMocks();
  });

  it("releases sentinel immediately and does not retain it if deactivated before request resolves", async () => {
    const deferred = createDeferred<WakeLockSentinel>();
    const release = vi.fn().mockResolvedValue(undefined);
    const addEventListener = vi.fn();
    const sentinel = {
      released: false,
      type: "screen" as const,
      onrelease: null,
      release,
      addEventListener,
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    } satisfies WakeLockSentinel;

    const request = vi.fn().mockReturnValue(deferred.promise);
    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: { request },
    });

    const { setPlaybackWakeLock } = await import("../wakeLock");

    const activatePromise = setPlaybackWakeLock(true);
    await setPlaybackWakeLock(false);

    deferred.resolve(sentinel);
    await activatePromise;

    expect(release).toHaveBeenCalledTimes(1);
    expect(addEventListener).not.toHaveBeenCalled();

    // Subsequent activate must request a fresh sentinel because the stale one was not retained.
    const secondSentinel = {
      ...sentinel,
      release: vi.fn().mockResolvedValue(undefined),
      addEventListener: vi.fn(),
    } satisfies WakeLockSentinel;
    request.mockResolvedValueOnce(secondSentinel);

    await setPlaybackWakeLock(true);
    expect(request).toHaveBeenCalledTimes(2);
    expect(release).toHaveBeenCalledTimes(1);

    await setPlaybackWakeLock(false);
    expect(secondSentinel.release).toHaveBeenCalledTimes(1);
  });

  it("releases stale sentinel when toggled true -> false -> true before first request resolves", async () => {
    const firstDeferred = createDeferred<WakeLockSentinel>();
    const secondDeferred = createDeferred<WakeLockSentinel>();

    const firstRelease = vi.fn().mockResolvedValue(undefined);
    const secondRelease = vi.fn().mockResolvedValue(undefined);

    const makeSentinel = (releaseMock: ReturnType<typeof vi.fn>): WakeLockSentinel => ({
      released: false,
      type: "screen",
      onrelease: null,
      release: releaseMock as unknown as () => Promise<void>,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => true),
    });

    const firstSentinel = makeSentinel(firstRelease);
    const secondSentinel = makeSentinel(secondRelease);

    const request = vi
      .fn()
      .mockReturnValueOnce(firstDeferred.promise)
      .mockReturnValueOnce(secondDeferred.promise);

    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: { request },
    });

    const { setPlaybackWakeLock } = await import("../wakeLock");

    const p1 = setPlaybackWakeLock(true);
    await setPlaybackWakeLock(false);
    const p2 = setPlaybackWakeLock(true);

    firstDeferred.resolve(firstSentinel);
    await p1;

    expect(firstRelease).toHaveBeenCalledTimes(1);

    secondDeferred.resolve(secondSentinel);
    await p2;

    expect(secondRelease).not.toHaveBeenCalled();

    await setPlaybackWakeLock(false);
    expect(secondRelease).toHaveBeenCalledTimes(1);
    expect(firstRelease).toHaveBeenCalledTimes(1);
  });
});
