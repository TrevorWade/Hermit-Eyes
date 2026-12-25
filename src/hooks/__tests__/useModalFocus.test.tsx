import { useRef, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { useModalFocus } from "../useModalFocus";

interface HarnessProps {
  initialOpen?: boolean;
  useInitialFocusRef?: boolean;
  onCloseSpy?: () => void;
}

function ModalHarness({
  initialOpen = false,
  useInitialFocusRef = false,
  onCloseSpy,
}: HarnessProps) {
  const [open, setOpen] = useState(initialOpen);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const initialFocusRef = useRef<HTMLInputElement | null>(null);

  useModalFocus(
    open,
    dialogRef,
    () => {
      onCloseSpy?.();
      setOpen(false);
    },
    useInitialFocusRef ? initialFocusRef : undefined
  );

  return (
    <div>
      <button type="button" onClick={() => setOpen(true)}>
        Open modal
      </button>
      {open && (
        <div ref={dialogRef} role="dialog" aria-modal="true" tabIndex={-1}>
          <button type="button">First action</button>
          <input ref={initialFocusRef} aria-label="Target input" />
          <button type="button">Last action</button>
        </div>
      )}
    </div>
  );
}

describe("useModalFocus", () => {
  it("focuses initialFocusRef when provided on open", () => {
    render(<ModalHarness initialOpen={false} useInitialFocusRef />);

    const trigger = screen.getByRole("button", { name: "Open modal" });
    trigger.focus();
    fireEvent.click(trigger);

    expect(screen.getByLabelText("Target input")).toHaveFocus();
  });

  it("focuses the first focusable element when initialFocusRef is omitted", () => {
    render(<ModalHarness initialOpen={false} />);

    const trigger = screen.getByRole("button", { name: "Open modal" });
    trigger.focus();
    fireEvent.click(trigger);

    expect(screen.getByRole("button", { name: "First action" })).toHaveFocus();
  });

  it("wraps Tab from last element to first and Shift+Tab from first to last", () => {
    render(<ModalHarness initialOpen />);

    const first = screen.getByRole("button", { name: "First action" });
    const last = screen.getByRole("button", { name: "Last action" });

    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(first).toHaveFocus();

    first.focus();
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(last).toHaveFocus();
  });

  it("calls onClose on Escape and restores focus to the trigger element", () => {
    const onCloseSpy = vi.fn();
    render(<ModalHarness initialOpen={false} onCloseSpy={onCloseSpy} />);

    const trigger = screen.getByRole("button", { name: "Open modal" });
    trigger.focus();
    fireEvent.click(trigger);

    expect(screen.getByRole("dialog")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(onCloseSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it("does not steal focus back when parent re-renders with a new inline onClose callback", () => {
    function ReRenderingHarness() {
      const [open, setOpen] = useState(true);
      const [value, setValue] = useState("");
      const dialogRef = useRef<HTMLDivElement | null>(null);
      const firstInputRef = useRef<HTMLInputElement | null>(null);

      useModalFocus(
        open,
        dialogRef,
        () => setOpen(false),
        firstInputRef
      );

      return (
        <div ref={dialogRef} role="dialog" aria-modal="true" tabIndex={-1}>
          <input ref={firstInputRef} aria-label="First input" />
          <input
            aria-label="Second input"
            value={value}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>
      );
    }

    render(<ReRenderingHarness />);
    const secondInput = screen.getByLabelText("Second input");
    secondInput.focus();
    fireEvent.change(secondInput, { target: { value: "hello" } });

    expect(secondInput).toHaveFocus();
  });

  it("does not throw if trigger element is unmounted before close", () => {
    function RemovableTrigger() {
      const [showTrigger, setShowTrigger] = useState(true);
      const [open, setOpen] = useState(false);
      const dialogRef = useRef<HTMLDivElement | null>(null);

      useModalFocus(open, dialogRef, () => setOpen(false));

      return (
        <div>
          {showTrigger && (
            <button
              type="button"
              onClick={() => {
                setOpen(true);
                setShowTrigger(false);
              }}
            >
              Trigger
            </button>
          )}
          {open && (
            <div ref={dialogRef} role="dialog" aria-modal="true" tabIndex={-1}>
              <button type="button">Inside</button>
            </div>
          )}
        </div>
      );
    }

    render(<RemovableTrigger />);
    const trigger = screen.getByRole("button", { name: "Trigger" });
    trigger.focus();
    fireEvent.click(trigger);

    expect(() => fireEvent.keyDown(document, { key: "Escape" })).not.toThrow();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
