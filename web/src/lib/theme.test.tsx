import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ThemeProvider, useTheme } from "./theme";

function Probe() {
  const { preference, setPreference } = useTheme();
  return (
    <button type="button" onClick={() => setPreference("dark")}>
      {preference}
    </button>
  );
}

describe("ThemeProvider", () => {
  afterEach(() => {
    localStorage.clear();
    document.documentElement.classList.remove("dark");
  });

  it("persists and applies an explicit dark theme", () => {
    render(
      <ThemeProvider>
        <Probe />
      </ThemeProvider>
    );
    fireEvent.click(screen.getByRole("button"));
    expect(localStorage.getItem("cloudwarden.theme")).toBe("dark");
    expect(document.documentElement).toHaveClass("dark");
  });
});
