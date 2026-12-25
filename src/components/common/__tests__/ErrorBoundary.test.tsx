import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ErrorBoundary } from "../ErrorBoundary";

function ThrowOnFlag({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error("Boom test failure");
  }
  return <div>Healthy child content</div>;
}

describe("ErrorBoundary", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("renders fallbackTitle, error summary, Try Again and Reload App buttons when a child throws, and recovers on Try Again", () => {
    const onReset = vi.fn();
    let shouldThrow = true;

    const { rerender } = render(
      <ErrorBoundary fallbackTitle="Custom Crash Title" onReset={onReset}>
        <ThrowOnFlag shouldThrow={shouldThrow} />
      </ErrorBoundary>
    );

    expect(screen.getByText("Custom Crash Title")).toBeInTheDocument();
    expect(screen.getByText(/Boom test failure/)).toBeInTheDocument();

    const tryAgainBtn = screen.getByRole("button", { name: /try again/i });
    const reloadBtn = screen.getByRole("button", { name: /reload app/i });
    expect(tryAgainBtn).toBeInTheDocument();
    expect(reloadBtn).toBeInTheDocument();

    shouldThrow = false;
    rerender(
      <ErrorBoundary fallbackTitle="Custom Crash Title" onReset={onReset}>
        <ThrowOnFlag shouldThrow={shouldThrow} />
      </ErrorBoundary>
    );

    fireEvent.click(tryAgainBtn);

    expect(onReset).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Healthy child content")).toBeInTheDocument();
  });

  it("calls window.location.reload when Reload App is clicked", () => {
    const reloadSpy = vi.fn();
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      configurable: true,
      value: { ...originalLocation, reload: reloadSpy },
    });

    try {
      render(
        <ErrorBoundary>
          <ThrowOnFlag shouldThrow={true} />
        </ErrorBoundary>
      );

      fireEvent.click(screen.getByRole("button", { name: /reload app/i }));
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    } finally {
      Object.defineProperty(window, "location", {
        configurable: true,
        value: originalLocation,
      });
    }
  });
});
