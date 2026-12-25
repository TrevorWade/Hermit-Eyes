import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import {
  ActionButton,
  ConfirmActionButton,
  SegmentedControl,
} from "../primitives";

describe("ActionButton", () => {
  it("uses AA cta-fill token instead of bg-neon-blue for primary variant", () => {
    render(<ActionButton variant="primary">Save Video</ActionButton>);

    const button = screen.getByRole("button", { name: "Save Video" });
    expect(button).toHaveClass("bg-cta-fill", "border-cta-fill", "hover:bg-cta-hover");
    expect(button).not.toHaveClass("bg-neon-blue");
  });

  it("uses lifted border-white/15 for secondary variant", () => {
    render(<ActionButton variant="secondary">Cancel</ActionButton>);

    const button = screen.getByRole("button", { name: "Cancel" });
    expect(button).toHaveClass("border-white/15");
  });
});

describe("SegmentedControl", () => {
  it("exposes role=group, aria-label, and aria-pressed state per option", () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="Playback speed"
        value={1}
        onChange={onChange}
        options={[
          { value: 0.5, label: "0.5x" },
          { value: 1, label: "1x" },
          { value: 1.5, label: "1.5x" },
        ]}
      />
    );

    const group = screen.getByRole("group", { name: "Playback speed" });
    expect(group).toBeInTheDocument();

    const btn05 = screen.getByRole("button", { name: "0.5x" });
    const btn1 = screen.getByRole("button", { name: "1x" });
    const btn15 = screen.getByRole("button", { name: "1.5x" });

    expect(btn05).toHaveAttribute("aria-pressed", "false");
    expect(btn1).toHaveAttribute("aria-pressed", "true");
    expect(btn15).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(btn15);
    expect(onChange).toHaveBeenCalledWith(1.5);
  });
});

describe("ConfirmActionButton", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("exposes accessible name in compact mode and arms on first click", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmActionButton
        compact
        label="Delete video"
        confirmLabel="Confirm delete"
        ariaLabel="Delete sample video"
        onConfirm={onConfirm}
      />
    );

    const button = screen.getByRole("button", { name: "Delete sample video" });
    fireEvent.click(button);

    expect(onConfirm).not.toHaveBeenCalled();
    const armedButton = screen.getByRole("button", { name: "Confirm delete" });
    expect(armedButton).toHaveTextContent("Confirm delete");

    fireEvent.click(armedButton);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("button", { name: "Delete sample video" })
    ).toBeInTheDocument();
  });

  it("falls back to label for aria-label in compact mode when ariaLabel is omitted", () => {
    render(
      <ConfirmActionButton
        compact
        label="Clear history"
        onConfirm={vi.fn()}
      />
    );

    expect(
      screen.getByRole("button", { name: "Clear history" })
    ).toHaveAttribute("aria-label", "Clear history");
  });

  it("cancels armed state on Escape", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmActionButton
        compact
        label="Delete"
        confirmLabel="Confirm?"
        onConfirm={onConfirm}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const armed = screen.getByRole("button", { name: "Confirm?" });

    fireEvent.keyDown(armed, { key: "Escape" });

    expect(onConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("cancels armed state on blur when focus leaves the button", () => {
    render(
      <ConfirmActionButton
        compact
        label="Delete"
        confirmLabel="Confirm?"
        onConfirm={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    const armed = screen.getByRole("button", { name: "Confirm?" });

    fireEvent.blur(armed, { relatedTarget: null });

    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("auto-resets armed state after 4000ms", () => {
    vi.useFakeTimers();
    render(
      <ConfirmActionButton
        compact
        label="Delete"
        confirmLabel="Confirm?"
        onConfirm={vi.fn()}
      />
    );

    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("button", { name: "Confirm?" })).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(3999);
    });
    expect(screen.getByRole("button", { name: "Confirm?" })).toBeInTheDocument();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.getByRole("button", { name: "Delete" })).toBeInTheDocument();
  });

  it("enlarges compact mobile touch targets to >=44px while staying compact on desktop", () => {
    render(
      <ConfirmActionButton
        compact
        label="Delete"
        confirmLabel="Confirm?"
        onConfirm={vi.fn()}
      />
    );

    const idleBtn = screen.getByRole("button", { name: "Delete" });
    expect(idleBtn.className).toContain("min-h-[44px]");
    expect(idleBtn.className).toContain("min-w-[44px]");
    expect(idleBtn.className).toContain("justify-center");
    expect(idleBtn.className).toContain("md:min-h-0");
    expect(idleBtn.className).toContain("md:min-w-0");

    fireEvent.click(idleBtn);

    const armedBtn = screen.getByRole("button", { name: "Confirm?" });
    expect(armedBtn.className).toContain("min-h-[44px]");
    expect(armedBtn.className).toContain("min-w-[44px]");
    expect(armedBtn.className).toContain("justify-center");
    expect(armedBtn.className).toContain("md:min-h-0");
    expect(armedBtn.className).toContain("md:min-w-0");
  });
});
