import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppBindings } from "../src/env";
import { ApiError } from "../src/lib/errors";
import {
  sendEmailChangeVerificationEmail,
  sendRegistrationVerificationEmail,
} from "../src/services/email";

const RESEND_ENV = {
  JWT_SECRET: "unused",
  PASSWORD_PEPPER: "unused",
  MAIL_ENABLED: "true",
  RESEND_API_KEY: "re_test",
  MAIL_FROM: "Cloudwarden <noreply@example.com>",
} as AppBindings;

const PROVIDER_MESSAGE =
  "Invalid `to` field. Please use our testing email address instead of domains like `example.com`.";

function failingResend(): ReturnType<typeof vi.fn> {
  return vi.fn(
    async () =>
      new Response(JSON.stringify({ statusCode: 403, name: "validation_error", message: PROVIDER_MESSAGE }), {
        status: 403,
        headers: { "Content-Type": "application/json" },
      })
  );
}

/** 断言错误为 503，且不包含上游供应商原文。 */
function expectRedactedProviderError(error: unknown): void {
  expect(error).toBeInstanceOf(ApiError);
  const apiError = error as ApiError;
  expect(apiError.status).toBe(503);
  expect(apiError.message).not.toContain(PROVIDER_MESSAGE);
  expect(apiError.message).not.toContain("Please use our testing email address");
  expect(apiError.message).not.toContain("Invalid `to` field");
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("F-01 upstream mail errors must not reach clients", () => {
  it("redacts the Resend error on registration verification mail", async () => {
    vi.stubGlobal("fetch", failingResend());

    await expect(
      sendRegistrationVerificationEmail(
        RESEND_ENV,
        "https://vault.example.com",
        "user@example.com",
        "verify-token"
      )
    ).rejects.toSatisfy((error: unknown) => {
      expectRedactedProviderError(error);
      return true;
    });
  });

  it("redacts the Resend error on email-change verification mail", async () => {
    vi.stubGlobal("fetch", failingResend());

    await expect(
      sendEmailChangeVerificationEmail(RESEND_ENV, "user@example.com", "123456")
    ).rejects.toSatisfy((error: unknown) => {
      expectRedactedProviderError(error);
      return true;
    });
  });
});
