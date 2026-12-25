import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useAppStore } from "../../../../stores/useAppStore";
import { usePlayerShortcuts } from "../usePlayerShortcuts";

function dispatchKey(
  key: string,
  options: {
    code?: string;
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    target?: EventTarget;
  } = {}
): KeyboardEvent {
  const event = new KeyboardEvent("keydown", {
    key,
    code: options.code ?? key,
    ctrlKey: options.ctrlKey ?? false,
    metaKey: options.metaKey ?? false,
    altKey: options.altKey ?? false,
    bubbles: true,
    cancelable: true,
  });
  (options.target ?? window).dispatchEvent(event);
  return event;
}

describe("usePlayerShortcuts", () => {
  const makeHandlers = () => ({
    onTogglePlay: vi.fn(),
    onNext: vi.fn(),
    onPrev: vi.fn(),
    onSeek: vi.fn(),
    onToggleMute: vi.fn(),
    onToggleCaptions: vi.fn(),
    onCloseMenu: vi.fn(),
  });

  beforeEach(() => {
    useAppStore.setState({
      quickAddOpen: false,
      collectionPickerVideoId: null,
    });
  });

  afterEach(() => {
    document.body.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("ignores modified shortcuts such as Ctrl+C, Cmd+C, and Alt+ArrowLeft", () => {
    const handlers = makeHandlers();
    renderHook(() => usePlayerShortcuts({ enabled: true, ...handlers }));

    const ctrlC = dispatchKey("c", { code: "KeyC", ctrlKey: true });
    const metaC = dispatchKey("c", { code: "KeyC", metaKey: true });
    const altLeft = dispatchKey("ArrowLeft", { altKey: true });

    expect(handlers.onToggleCaptions).not.toHaveBeenCalled();
    expect(handlers.onSeek).not.toHaveBeenCalled();
    expect(ctrlC.defaultPrevented).toBe(false);
    expect(metaC.defaultPrevented).toBe(false);
    expect(altLeft.defaultPrevented).toBe(false);
  });

  it("skips shortcuts when quickAddOpen or collectionPickerVideoId is set", () => {
    const handlers = makeHandlers();
    renderHook(() => usePlayerShortcuts({ enabled: true, ...handlers }));

    useAppStore.setState({ quickAddOpen: true });
    dispatchKey(" ", { code: "Space" });
    dispatchKey("c", { code: "KeyC" });
    expect(handlers.onTogglePlay).not.toHaveBeenCalled();
    expect(handlers.onToggleCaptions).not.toHaveBeenCalled();

    useAppStore.setState({
      quickAddOpen: false,
      collectionPickerVideoId: "vid-123",
    });
    dispatchKey("m", { code: "KeyM" });
    dispatchKey("j", { code: "KeyJ" });
    expect(handlers.onToggleMute).not.toHaveBeenCalled();
    expect(handlers.onNext).not.toHaveBeenCalled();
  });

  it("skips Space when focused on a button, anchor, or role=button", () => {
    const handlers = makeHandlers();
    renderHook(() => usePlayerShortcuts({ enabled: true, ...handlers }));

    const button = document.createElement("button");
    const link = document.createElement("a");
    const roleBtn = document.createElement("div");
    roleBtn.setAttribute("role", "button");
    document.body.append(button, link, roleBtn);

    const e1 = dispatchKey(" ", { code: "Space", target: button });
    const e2 = dispatchKey(" ", { code: "Space", target: link });
    const e3 = dispatchKey(" ", { code: "Space", target: roleBtn });

    expect(handlers.onTogglePlay).not.toHaveBeenCalled();
    expect(e1.defaultPrevented).toBe(false);
    expect(e2.defaultPrevented).toBe(false);
    expect(e3.defaultPrevented).toBe(false);
  });

  it("skips shortcuts when focused inside text inputs, textareas, selects, or contentEditable", () => {
    const handlers = makeHandlers();
    renderHook(() => usePlayerShortcuts({ enabled: true, ...handlers }));

    const input = document.createElement("input");
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    Object.defineProperty(editable, "isContentEditable", { value: true });
    document.body.append(input, textarea, select, editable);

    for (const el of [input, textarea, select, editable]) {
      dispatchKey(" ", { code: "Space", target: el });
      dispatchKey("c", { code: "KeyC", target: el });
      dispatchKey("j", { code: "KeyJ", target: el });
    }

    expect(handlers.onTogglePlay).not.toHaveBeenCalled();
    expect(handlers.onToggleCaptions).not.toHaveBeenCalled();
    expect(handlers.onNext).not.toHaveBeenCalled();
  });

  it("handles C, J, K, M, Space, ArrowLeft, ArrowRight, ArrowUp, ArrowDown normally when enabled", () => {
    const handlers = makeHandlers();
    renderHook(() => usePlayerShortcuts({ enabled: true, ...handlers }));

    dispatchKey(" ", { code: "Space" });
    dispatchKey("c", { code: "KeyC" });
    dispatchKey("j", { code: "KeyJ" });
    dispatchKey("ArrowDown");
    dispatchKey("k", { code: "KeyK" });
    dispatchKey("ArrowUp");
    dispatchKey("m", { code: "KeyM" });
    dispatchKey("ArrowLeft");
    dispatchKey("ArrowRight");

    expect(handlers.onTogglePlay).toHaveBeenCalledTimes(1);
    expect(handlers.onToggleCaptions).toHaveBeenCalledTimes(1);
    expect(handlers.onNext).toHaveBeenCalledTimes(2);
    expect(handlers.onPrev).toHaveBeenCalledTimes(2);
    expect(handlers.onToggleMute).toHaveBeenCalledTimes(1);
    expect(handlers.onSeek).toHaveBeenNthCalledWith(1, -5);
    expect(handlers.onSeek).toHaveBeenNthCalledWith(2, 5);
  });

  it("does nothing when enabled is false", () => {
    const handlers = makeHandlers();
    renderHook(() => usePlayerShortcuts({ enabled: false, ...handlers }));

    dispatchKey(" ", { code: "Space" });
    dispatchKey("c", { code: "KeyC" });
    dispatchKey("ArrowRight");

    expect(handlers.onTogglePlay).not.toHaveBeenCalled();
    expect(handlers.onToggleCaptions).not.toHaveBeenCalled();
    expect(handlers.onSeek).not.toHaveBeenCalled();
  });
});
