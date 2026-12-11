import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import "../../../lib/i18n";
import { startRegistration } from "../../../lib/api/auth";
import { getClientConfig } from "../../../lib/api/config";
import { ThemeProvider } from "../../../lib/theme";
import { SignupPage } from "./SignupPage";

vi.mock("../../../lib/api/config", () => ({ getClientConfig: vi.fn() }));
vi.mock("../../../lib/api/auth", () => ({ startRegistration: vi.fn() }));

const config = vi.mocked(getClientConfig);
const start = vi.mocked(startRegistration);

function renderSignup() {
  return render(
    <ThemeProvider>
      <MemoryRouter initialEntries={["/signup"]}>
        <Routes>
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/finish-signup" element={<div>finish-signup destination</div>} />
        </Routes>
      </MemoryRouter>
    </ThemeProvider>
  );
}

describe("SignupPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    config.mockResolvedValue({ settings: { disableUserRegistration: false } });
  });

  it("shows the closed state when registration is disabled", async () => {
    config.mockResolvedValue({ settings: { disableUserRegistration: true } });
    renderSignup();

    expect(
      await screen.findByRole("heading", { name: /注册已关闭|Registration is closed/i })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/邮箱|Email/i)).not.toBeInTheDocument();
  });

  it("requests a verification email for a normal signup", async () => {
    start.mockResolvedValue({});
    const user = userEvent.setup();
    renderSignup();

    await user.type(await screen.findByLabelText(/邮箱|Email/i), "new@example.com");
    await user.click(screen.getByRole("button", { name: /发送验证邮件|Send verification email/i }));

    expect(start).toHaveBeenCalledWith({ email: "new@example.com" });
    expect(
      await screen.findByRole("heading", { name: /请检查邮箱|Check your email/i })
    ).toBeInTheDocument();
    expect(screen.getByText(/new@example.com/)).toBeInTheDocument();
  });

  it("continues directly to finish-signup when verification is not required", async () => {
    start.mockResolvedValue({ token: "registration-token" });
    const user = userEvent.setup();
    renderSignup();

    await user.type(await screen.findByLabelText(/邮箱|Email/i), "direct@example.com");
    await user.click(screen.getByRole("button", { name: /发送验证邮件|Send verification email/i }));

    expect(await screen.findByText("finish-signup destination")).toBeInTheDocument();
  });

  it("fails closed when the config cannot be loaded", async () => {
    config.mockRejectedValue(new Error("network"));
    renderSignup();

    expect(
      await screen.findByRole("heading", { name: /注册暂不可用|Registration unavailable/i })
    ).toBeInTheDocument();
    expect(screen.queryByLabelText(/邮箱|Email/i)).not.toBeInTheDocument();
  });
});
