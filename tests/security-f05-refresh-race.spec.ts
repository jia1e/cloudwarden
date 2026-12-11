import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { login, postForm, readTokenPayload } from "./helpers/http";
import { createTestUser } from "./helpers/users";
import { randomToken, rotateSession } from "../src/services/sessions";

const DEVICE = {
  deviceType: 24,
  deviceName: "macos",
};

function uniqueEmail(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

describe("F-05 refresh token rotation race", () => {
  it("rotates a refresh token exactly once under concurrency", async () => {
    const { user, clientHash } = await createTestUser({ email: uniqueEmail("f05-race") });
    const first = await readTokenPayload(
      await login(user.email, clientHash, {
        ...DEVICE,
        deviceIdentifier: `device-${crypto.randomUUID()}`,
      })
    );

    const refresh = () =>
      postForm("/identity/connect/token", {
        grant_type: "refresh_token",
        refresh_token: first.refresh_token,
        client_id: "cli",
        scope: "api offline_access",
      });

    const responses = await Promise.all([refresh(), refresh()]);
    const statuses = responses.map((response) => response.status).sort();

    expect(statuses).toEqual([200, 400]);

    const active = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM sessions WHERE user_uuid = ? AND revoked_at IS NULL"
    )
      .bind(user.uuid)
      .first<{ count: number }>();
    // A single rotation must leave exactly one live session, not two.
    expect(active?.count).toBe(1);
  });

  it("refuses to rotate an already-revoked session id", async () => {
    const { user, clientHash } = await createTestUser({ email: uniqueEmail("f05-unit") });
    await login(user.email, clientHash, {
      ...DEVICE,
      deviceIdentifier: `device-${crypto.randomUUID()}`,
    });

    const session = await env.DB.prepare(
      "SELECT id FROM sessions WHERE user_uuid = ?"
    )
      .bind(user.uuid)
      .first<{ id: string }>();
    expect(session).not.toBeNull();

    const input = {
      userId: user.uuid,
      deviceId: `device-${crypto.randomUUID()}`,
      refreshToken: randomToken(32),
    };

    const firstRotation = await rotateSession(env.DB, session!.id, input);
    const secondRotation = await rotateSession(env.DB, session!.id, {
      ...input,
      refreshToken: randomToken(32),
    });

    expect(firstRotation).toBe(true);
    expect(secondRotation).toBe(false);
  });
});
