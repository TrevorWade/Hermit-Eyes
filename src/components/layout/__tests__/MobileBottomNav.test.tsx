import { beforeEach, describe, expect, it } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useAppStore } from "../../../stores/useAppStore";
import { MobileBottomNav } from "../MobileBottomNav";

describe("MobileBottomNav", () => {
  beforeEach(() => {
    useAppStore.setState({
      activeView: "home",
      quickAddOpen: false,
      activeMedia: null,
    });
  });

  it("opens QuickAddModal when tapping center + button instead of clearing activeMedia", () => {
    const mockMedia = { id: "v1" } as NonNullable<
      ReturnType<typeof useAppStore.getState>["activeMedia"]
    >;
    useAppStore.setState({ activeMedia: mockMedia, quickAddOpen: false });

    render(<MobileBottomNav />);

    const addButton = screen.getByRole("button", { name: "Add video link" });
    expect(addButton.className).toContain("h-11");
    expect(addButton.className).toContain("w-12");

    fireEvent.click(addButton);

    expect(useAppStore.getState().quickAddOpen).toBe(true);
    expect(useAppStore.getState().activeMedia).toBe(mockMedia);
  });

  it("uses text-[11px] labels and marks only the active tab with aria-current='page'", () => {
    useAppStore.setState({ activeView: "library" });

    render(<MobileBottomNav />);

    const libraryBtn = screen.getByRole("button", { name: "Library" });
    const feedBtn = screen.getByRole("button", { name: "Feed" });

    expect(libraryBtn.getAttribute("aria-current")).toBe("page");
    expect(feedBtn.getAttribute("aria-current")).toBeNull();
    expect(libraryBtn.className).toContain("text-[11px]");
    expect(libraryBtn.className).toContain("min-h-[48px]");
  });

  it("does not highlight Feed as aria-current='page' while on Watch Home", () => {
    useAppStore.setState({ activeView: "home" });

    render(<MobileBottomNav />);

    const feedBtn = screen.getByRole("button", { name: "Feed" });
    const libraryBtn = screen.getByRole("button", { name: "Library" });
    const collectionsBtn = screen.getByRole("button", { name: "Collections" });
    const historyBtn = screen.getByRole("button", { name: "History" });

    expect(feedBtn.getAttribute("aria-current")).toBeNull();
    expect(libraryBtn.getAttribute("aria-current")).toBeNull();
    expect(collectionsBtn.getAttribute("aria-current")).toBeNull();
    expect(historyBtn.getAttribute("aria-current")).toBeNull();
  });
});
