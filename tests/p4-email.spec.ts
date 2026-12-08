import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppBindings } from "../src/env";
import {
  isMailEnabled,
  registrationVerificationUrl,
  sendRegistrationVerificationEmail,
} from "../src/services/email";

const BASE_ENV = {
  JWT_SECRET: "unused",
  PASSWORD_PEPPER: "unused",
} as AppBindings;

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Resend registration email", () => {
  it("requires MAIL_ENABLED, API key, and sender", () => {
    expect(isMailEnabled(BASE_ENV)).toBe(false);
    expect(
      isMailEnabled({
        ...BASE_ENV,
        MAIL_ENABLED: "true",
        RESEND_API_KEY: "re_test",
        MAIL_FROM: "Cloudwarden <noreply@example.com>",
      })
    ).toBe(true);
  });

  it("builds the Vaultwarden finish-signup URL with encoded parameters", () => {
    const url = registrationVerificationUrl(
      { ...BASE_ENV, PUBLIC_URL: "https://vault.example.com/" },
      "https://ignored.example.com",
      "user+tag@example.com",
      "token with spaces"
    );
    expect(url).toBe(
      "https://vault.example.com/#/finish-signup/?email=user%2Btag%40example.com&token=token+with+spaces&fromEmail=true"
    );
  });

  it("sends through the Resend API and includes the verification link", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ id: "email_123" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    await sendRegistrationVerificationEmail(
      {
        ...BASE_ENV,
        RESEND_API_KEY: "re_test",
        MAIL_FROM: "Cloudwarden <noreply@example.com>",
        MAIL_REPLY_TO: "support@example.com",
      },
      "https://vault.example.com",
      "user@example.com",
      "verify-token"
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const [url, init] = call;
    expect(url).toBe("https://api.resend.com/emails");
    const body = JSON.parse(String(init.body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      from: "Cloudwarden <noreply@example.com>",
      to: "user@example.com",
      reply_to: "support@example.com",
    });
    expect(String(body.html)).toContain("/#/finish-signup/?email=user%40example.com&amp;token=verify-token&amp;fromEmail=true");
  });
});
