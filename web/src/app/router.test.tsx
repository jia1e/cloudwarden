import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import "../lib/i18n";
import { App } from "./App";

describe("public route shell", () => {
  it("renders the login shell at #/login", async () => {
    window.location.hash = "#/login";
    render(<App />);
    expect(await screen.findByRole("heading", { name: /欢迎回来|Welcome back/i })).toBeInTheDocument();
  });

  it("renders the delete-recover confirmation page", async () => {
    window.location.hash = "#/recover-delete?userId=user-1&token=t";
    render(<App />);
    expect(await screen.findByRole("heading", { name: /删除账户|Delete your account/i })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: /确认删除账户|Confirm account deletion/i })).toBeInTheDocument();
  });

  it("keeps official hash routes reachable", async () => {
    window.location.hash = "#/finish-signup/?email=a%40b.c&token=t";
    render(<App />);
    expect(await screen.findByRole("heading", { name: /完成账户创建|Finish creating/i })).toBeInTheDocument();
  });
});
