import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppBindings } from "../src/env";
import {
  isMailEnabled,
  registrationVerificationUrl,
  sendEmailChangeVerificationEmail,
  sendRegistrationVerificationEmail,
} from "../src/services/email";
import { isEmailConfigured, sendMail } from "../src/services/mail";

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
      BASE_ENV,
      "https://vault.example.com/",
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

describe("Resend email-change code", () => {
  it("sends the 6-digit code to the new address", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ id: "email_456" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    await sendEmailChangeVerificationEmail(
      {
        ...BASE_ENV,
        RESEND_API_KEY: "re_test",
        MAIL_FROM: "Cloudwarden <noreply@example.com>",
      },
      "new@example.com",
      "123456"
    );

    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(call[1].body)) as Record<string, unknown>;
    expect(body).toMatchObject({ to: "new@example.com" });
    expect(String(body.html)).toContain("123456");
    expect(String(body.text)).toContain("123456");
  });
});


describe("transactional mail adapter", () => {
  const resendEnv = {
    ...BASE_ENV,
    MAIL_ENABLED: "true",
    RESEND_API_KEY: "re_test",
    MAIL_FROM: "Cloudwarden <noreply@example.com>",
  } as AppBindings;

  it("treats Resend configuration as configured without a webhook", () => {
    expect(isEmailConfigured(resendEnv)).toBe(true);
    expect(
      isEmailConfigured({
        ...BASE_ENV,
        MAIL_ENABLED: "true",
        MAIL_WEBHOOK_URL: "https://mail.example.test/send",
      })
    ).toBe(true);
    expect(isEmailConfigured(BASE_ENV)).toBe(false);
  });

  it("falls back to Resend for emergency-style plain-text mail", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ id: "email_789" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    vi.stubGlobal("fetch", fetchMock);

    await sendMail(resendEnv, {
      to: "contact@example.com",
      subject: "Emergency access",
      text: "Accept the invitation",
      html: "<p>Accept the invitation</p>",
    });

    const call = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(call[0]).toBe("https://api.resend.com/emails");
    const body = JSON.parse(String(call[1].body)) as Record<string, unknown>;
    expect(body).toMatchObject({
      from: "Cloudwarden <noreply@example.com>",
      to: "contact@example.com",
      subject: "Emergency access",
      text: "Accept the invitation",
      html: "<p>Accept the invitation</p>",
    });
  });
});
