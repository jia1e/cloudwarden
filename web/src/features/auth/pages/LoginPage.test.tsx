import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../../lib/i18n";
import { getClientConfig } from "../../../lib/api/config";
import { AuthProvider } from "../../../lib/auth/AuthProvider";
import { ThemeProvider } from "../../../lib/theme";
import { LoginPage } from "./LoginPage";

vi.mock("../../../lib/api/config", () => ({ getClientConfig: vi.fn() }));

const config = vi.mocked(getClientConfig);

function renderLogin() {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={["/login"]}>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe("LoginPage registration entry", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
  });

  it("shows a normal account creation link when registration is enabled", async () => {
    config.mockResolvedValue({ settings: { disableUserRegistration: false } });
    renderLogin();

    const link = await screen.findByRole("link", { name: /创建账户|Create account/i });
    expect(link).toHaveAttribute("href", "/signup");
  });

  it("hides the account creation link when registration is disabled", async () => {
    config.mockResolvedValue({ settings: { disableUserRegistration: true } });
    renderLogin();

    await screen.findByRole("heading", { name: /欢迎回来|Welcome back/i });
    await waitFor(() => {
      expect(screen.queryByRole("link", { name: /创建账户|Create account/i })).not.toBeInTheDocument();
    });
  });
});
