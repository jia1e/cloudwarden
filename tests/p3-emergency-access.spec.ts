import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import {
  get,
  login,
  postJson,
  putJson,
  request,
} from "./helpers/http";
import {
  computeClientHash,
  createTestUser,
  type TestUser,
} from "./helpers/users";
import { authHeader, createCipher, readJson, signInAs } from "./helpers/vault";
import { signEmergencyInviteToken } from "../src/services/emergency-access";

const EMAIL_NOT_CONFIGURED = "Email is not configured on this server";

interface SeedOptions {
  grantorUuid: string;
  granteeUuid?: string | null;
  email?: string | null;
  type?: number;
  status?: number;
  waitTimeDays?: number;
  keyEncrypted?: string | null;
  recoveryInitiatedAt?: string | null;
}

async function seedEmergencyAccess(options: SeedOptions): Promise<string> {
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO emergency_access
      (uuid, grantor_uuid, grantee_uuid, email, key_encrypted, atype, status,
       wait_time_days, recovery_initiated_at, last_notification_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      options.grantorUuid,
      options.granteeUuid ?? null,
      options.email ?? null,
      options.keyEncrypted ?? null,
      options.type ?? 1,
      options.status ?? 0,
      options.waitTimeDays ?? 1,
      options.recoveryInitiatedAt ?? null,
      options.recoveryInitiatedAt ?? null,
      now,
      now
    )
    .run();
  return id;
}

async function readEmergencyRow(
  id: string
): Promise<Record<string, unknown> | null> {
  return await env.DB.prepare(
    `SELECT uuid, grantor_uuid, grantee_uuid, email, key_encrypted, atype,
            status, wait_time_days, recovery_initiated_at, last_notification_at
       FROM emergency_access WHERE uuid = ?`
  )
    .bind(id)
    .first<Record<string, unknown>>();
}

async function signedIn(
  prefix: string,
  deviceId: string
): Promise<{ account: TestUser; email: string; token: string }> {
  const email = `${prefix}-${crypto.randomUUID()}@example.com`;
  const account = await createTestUser({ email });
  const token = await signInAs(account, deviceId);
  return { account, email, token };
}

describe("P3 emergency access", () => {
  it("returns an explicit error when email is not configured and validates input", async () => {
    const grantor = await signedIn("p3-ea-grantor", `grantor-${crypto.randomUUID()}`);
    const grantee = await signedIn("p3-ea-grantee", `grantee-${crypto.randomUUID()}`);

    const invite = await postJson(
      "/api/emergency-access/invite",
      { email: grantee.email, type: 1, waitTimeDays: 1 },
      authHeader(grantor.token)
    );
    expect(invite.status).toBe(400);
    expect((await readJson(invite)).message).toBe(EMAIL_NOT_CONFIGURED);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM emergency_access").first<{
      n: number;
    }>();
    expect(count?.n).toBe(0);

    const self = await postJson(
      "/api/emergency-access/invite",
      { email: grantor.email, type: 0, waitTimeDays: 7 },
      authHeader(grantor.token)
    );
    expect(self.status).toBe(400);
    expect((await readJson(self)).message).toBe(
      "You can not set yourself as an emergency contact."
    );

    const badWait = await postJson(
      "/api/emergency-access/invite",
      { email: grantee.email, type: 0, waitTimeDays: 0 },
      authHeader(grantor.token)
    );
    expect(badWait.status).toBe(400);
    expect((await readJson(badWait)).message).toBe(
      "Emergency access wait time is out-of-bounds!"
    );

    const badType = await postJson(
      "/api/emergency-access/invite",
      { email: grantee.email, type: "Nope", waitTimeDays: 7 },
      authHeader(grantor.token)
    );
    expect(badType.status).toBe(400);
    expect((await readJson(badType)).message).toBe("Invalid emergency access type.");

    const reinvite = await postJson(
      `/api/emergency-access/${crypto.randomUUID()}/reinvite`,
      {},
      authHeader(grantor.token)
    );
    expect(reinvite.status).toBe(400);
    expect((await readJson(reinvite)).message).toBe("Emergency access not valid.");
  });

  it("runs invited → accepted → confirmed → initiated → approved → takeover", async () => {
    const grantor = await signedIn("p3-ea-flow-grantor", `grantor-${crypto.randomUUID()}`);
    const grantee = await signedIn("p3-ea-flow-grantee", `grantee-${crypto.randomUUID()}`);
    const outsider = await signedIn("p3-ea-flow-outsider", `outsider-${crypto.randomUUID()}`);

    const id = await seedEmergencyAccess({
      grantorUuid: grantor.account.user.uuid,
      email: grantee.email,
      type: 1,
      status: 0,
      waitTimeDays: 1,
    });
    const path = `/api/emergency-access/${id}`;

    // trusted / granted 列表字段按 Vaultwarden。
    const trusted = await readJson(
      await get("/api/emergency-access/trusted", grantor.token)
    );
    expect(trusted.object).toBe("list");
    expect(trusted.continuationToken).toBeNull();
    expect(trusted.data).toHaveLength(1);
    expect((trusted.data as Array<Record<string, unknown>>)[0]).toMatchObject({
      id,
      status: 0,
      type: 1,
      waitTimeDays: 1,
      granteeId: grantee.account.user.uuid,
      email: grantee.email,
      name: grantee.account.user.name,
      object: "emergencyAccessGranteeDetails",
    });

    expect(
      (await readJson(await get("/api/emergency-access/granted", grantee.token))).data
    ).toEqual([]);
    expect((await get(path, grantee.token)).status).toBe(400);
    expect((await get(path, outsider.token)).status).toBe(400);

    // 只有被邀请邮箱的登录用户可以接受；没有 token 时用登录态证明邮箱归属。
    const outsiderAccept = await postJson(path + "/accept", {}, authHeader(outsider.token));
    expect(outsiderAccept.status).toBe(400);
    const accept = await postJson(path + "/accept", {}, authHeader(grantee.token));
    expect(accept.status).toBe(200);
    expect(await readEmergencyRow(id)).toMatchObject({
      status: 1,
      grantee_uuid: grantee.account.user.uuid,
      email: null,
    });
    expect(
      (await readJson(await get("/api/emergency-access/granted", grantee.token))).data
    ).toHaveLength(1);

    // confirm 只能由 grantor 完成，并写入 grantee 可解密的加密 key。
    expect((await postJson(path + "/confirm", { key: "k" }, authHeader(grantee.token))).status).toBe(400);
    expect((await postJson(path + "/confirm", { key: "k" }, authHeader(outsider.token))).status).toBe(400);
    const confirm = await postJson(path + "/confirm", { key: "wrapped-user-key" }, authHeader(grantor.token));
    expect(confirm.status).toBe(200);
    expect(await readJson(confirm)).toMatchObject({
      id,
      status: 2,
      type: 1,
      waitTimeDays: 1,
      object: "emergencyAccess",
    });
    expect(await readEmergencyRow(id)).toMatchObject({
      status: 2,
      key_encrypted: "wrapped-user-key",
    });

    // initiate 只能由 grantee 发起；grantor/越权用户都失败。
    expect((await postJson(path + "/initiate", {}, authHeader(grantor.token))).status).toBe(400);
    expect((await postJson(path + "/initiate", {}, authHeader(outsider.token))).status).toBe(400);
    const initiate = await postJson(path + "/initiate", {}, authHeader(grantee.token));
    expect(initiate.status).toBe(200);
    expect(await readJson(initiate)).toMatchObject({ status: 3 });
    const initiatedRow = await readEmergencyRow(id);
    expect(initiatedRow?.recovery_initiated_at).toEqual(expect.any(String));
    expect(initiatedRow?.last_notification_at).toEqual(expect.any(String));

    // 批准前不能读取 vault 或接管。
    expect((await postJson(path + "/takeover", {}, authHeader(grantee.token))).status).toBe(400);
    expect((await postJson(path + "/approve", {}, authHeader(grantee.token))).status).toBe(400);
    expect((await postJson(path + "/approve", {}, authHeader(outsider.token))).status).toBe(400);
    const approve = await postJson(path + "/approve", {}, authHeader(grantor.token));
    expect(approve.status).toBe(200);
    expect(await readJson(approve)).toMatchObject({ status: 4 });

    // takeover 返回 KDF 与加密 key；不包含 grantor 明文的 vault 内容。
    const takeover = await postJson(path + "/takeover", {}, authHeader(grantee.token));
    expect(takeover.status).toBe(200);
    const takeoverBody = await readJson(takeover);
    expect(takeoverBody).toMatchObject({
      kdf: grantor.account.user.client_kdf_type,
      kdfIterations: grantor.account.user.client_kdf_iter,
      kdfMemory: grantor.account.user.client_kdf_memory,
      kdfParallelism: grantor.account.user.client_kdf_parallelism,
      keyEncrypted: "wrapped-user-key",
      salt: grantor.email.toLowerCase(),
      object: "emergencyAccessTakeover",
    });

    const policies = await get(path + "/policies", grantee.token);
    expect(policies.status).toBe(200);
    expect(await readJson(policies)).toEqual({
      data: [],
      object: "list",
      continuationToken: null,
    });
  });

  it("enforces the waiting period and only exposes a view after approval", async () => {
    const grantor = await signedIn("p3-ea-view-grantor", `grantor-${crypto.randomUUID()}`);
    const grantee = await signedIn("p3-ea-view-grantee", `grantee-${crypto.randomUUID()}`);
    const outsider = await signedIn("p3-ea-view-outsider", `outsider-${crypto.randomUUID()}`);
    await createCipher(grantor.token, {
      type: 1,
      name: "p3-emergency-secret",
      login: { uris: [], username: "secret-user", password: "secret-pass" },
    });

    const id = await seedEmergencyAccess({
      grantorUuid: grantor.account.user.uuid,
      granteeUuid: grantee.account.user.uuid,
      email: null,
      type: 0,
      status: 2,
      waitTimeDays: 1,
      keyEncrypted: "wrapped-view-key",
    });
    const path = `/api/emergency-access/${id}`;

    // Confirmed 未发起恢复：不能 view，响应不能出现 vault 内容。
    const confirmedView = await postJson(path + "/view", {}, authHeader(grantee.token));
    expect(confirmedView.status).toBe(400);
    expect(await confirmedView.text()).not.toContain("p3-emergency-secret");

    // 发起后仍处于等待期：不能 view。
    const initiatedAt = new Date().toISOString();
    await env.DB.prepare(
      "UPDATE emergency_access SET status = ?, recovery_initiated_at = ? WHERE uuid = ?"
    )
      .bind(3, initiatedAt, id)
      .run();
    const waitingView = await postJson(path + "/view", {}, authHeader(grantee.token));
    expect(waitingView.status).toBe(400);
    expect(await waitingView.text()).not.toContain("p3-emergency-secret");

    // 等待期结束：读路径惰性批准，view 返回 grantor 的 cipher。
    await env.DB.prepare(
      "UPDATE emergency_access SET recovery_initiated_at = ? WHERE uuid = ?"
    )
      .bind(new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString(), id)
      .run();
    const view = await postJson(path + "/view", {}, authHeader(grantee.token));
    expect(view.status).toBe(200);
    const viewBody = await readJson(view);
    expect(viewBody.object).toBe("emergencyAccessView");
    expect(viewBody.keyEncrypted).toBe("wrapped-view-key");
    expect(viewBody.ciphers).toHaveLength(1);
    expect((viewBody.ciphers as Array<Record<string, unknown>>)[0]).toMatchObject({
      object: "cipherDetails",
      name: "p3-emergency-secret",
    });
    expect(await readEmergencyRow(id)).toMatchObject({ status: 4 });

    // grantor 列表反映惰性批准后的状态。
    const granted = await readJson(await get("/api/emergency-access/granted", grantee.token));
    expect((granted.data as Array<Record<string, unknown>>)[0]).toMatchObject({ status: 4 });

    // 越权/类型不匹配：grantor、outsider 都不能 view；view 类型不能 takeover。
    expect((await postJson(path + "/view", {}, authHeader(grantor.token))).status).toBe(400);
    expect((await postJson(path + "/view", {}, authHeader(outsider.token))).status).toBe(400);
    expect((await postJson(path + "/takeover", {}, authHeader(grantee.token))).status).toBe(400);
    expect((await get(path + "/policies", grantee.token)).status).toBe(400);
  });

  it("rejects, updates and deletes emergency access with correct permissions", async () => {
    const grantor = await signedIn("p3-ea-admin-grantor", `grantor-${crypto.randomUUID()}`);
    const grantee = await signedIn("p3-ea-admin-grantee", `grantee-${crypto.randomUUID()}`);
    const outsider = await signedIn("p3-ea-admin-outsider", `outsider-${crypto.randomUUID()}`);

    const id = await seedEmergencyAccess({
      grantorUuid: grantor.account.user.uuid,
      granteeUuid: grantee.account.user.uuid,
      type: 1,
      status: 3,
      waitTimeDays: 1,
      recoveryInitiatedAt: new Date().toISOString(),
      keyEncrypted: "before",
    });
    const path = `/api/emergency-access/${id}`;

    const reject = await postJson(path + "/reject", {}, authHeader(grantor.token));
    expect(reject.status).toBe(200);
    expect(await readJson(reject)).toMatchObject({ status: 2 });
    expect((await postJson(path + "/reject", {}, authHeader(grantee.token))).status).toBe(400);

    const updated = await putJson(
      path,
      { type: "View", waitTimeDays: 3, keyEncrypted: "after" },
      grantor.token
    );
    expect(updated.status).toBe(200);
    expect(await readJson(updated)).toMatchObject({
      id,
      type: 0,
      status: 2,
      waitTimeDays: 3,
      object: "emergencyAccess",
    });
    expect(await readEmergencyRow(id)).toMatchObject({
      atype: 0,
      wait_time_days: 3,
      key_encrypted: "after",
    });

    expect(
      (await putJson(path, { type: 0, waitTimeDays: 0 }, grantor.token)).status
    ).toBe(400);
    expect(
      (await putJson(path, { type: 9, waitTimeDays: 1 }, grantor.token)).status
    ).toBe(400);
    expect(
      (await putJson(path, { type: 0, waitTimeDays: 1 }, outsider.token)).status
    ).toBe(400);

    const outsiderDelete = await request(path, {
      method: "DELETE",
      headers: authHeader(outsider.token),
    });
    expect(outsiderDelete.status).toBe(400);

    const grantorDelete = await request(path, {
      method: "DELETE",
      headers: authHeader(grantor.token),
    });
    expect(grantorDelete.status).toBe(200);
    expect(await readEmergencyRow(id)).toBeNull();

    // grantee 也可以删除自己的授权。
    const secondId = await seedEmergencyAccess({
      grantorUuid: grantor.account.user.uuid,
      granteeUuid: grantee.account.user.uuid,
      status: 1,
      type: 1,
    });
    const granteeDelete = await request(`/api/emergency-access/${secondId}`, {
      method: "DELETE",
      headers: authHeader(grantee.token),
    });
    expect(granteeDelete.status).toBe(200);
    expect(await readEmergencyRow(secondId)).toBeNull();

    // reinvite 在邮件未配置时必须明确失败。
    const invitedId = await seedEmergencyAccess({
      grantorUuid: grantor.account.user.uuid,
      email: grantee.email,
      status: 0,
      type: 1,
    });
    const reinvite = await postJson(
      `/api/emergency-access/${invitedId}/reinvite`,
      {},
      authHeader(grantor.token)
    );
    expect(reinvite.status).toBe(400);
    expect((await readJson(reinvite)).message).toBe(EMAIL_NOT_CONFIGURED);
  });

  it("accepts a signed invite token and rejects invalid tokens", async () => {
    const grantor = await signedIn("p3-ea-token-grantor", `grantor-${crypto.randomUUID()}`);
    const grantee = await signedIn("p3-ea-token-grantee", `grantee-${crypto.randomUUID()}`);

    const id = await seedEmergencyAccess({
      grantorUuid: grantor.account.user.uuid,
      email: grantee.email,
      status: 0,
      type: 1,
    });
    const path = `/api/emergency-access/${id}`;

    const invalid = await postJson(
      path + "/accept",
      { token: "not-a-valid-token" },
      authHeader(grantee.token)
    );
    expect(invalid.status).toBe(400);

    const wrongEmailToken = await signEmergencyInviteToken(env.JWT_SECRET, {
      emerId: id,
      email: "someone-else@example.com",
      grantorName: grantor.account.user.name,
      grantorEmail: grantor.email,
    });
    expect(
      (
        await postJson(
          path + "/accept",
          { token: wrongEmailToken },
          authHeader(grantee.token)
        )
      ).status
    ).toBe(400);

    const token = await signEmergencyInviteToken(env.JWT_SECRET, {
      emerId: id,
      email: grantee.email,
      grantorName: grantor.account.user.name,
      grantorEmail: grantor.email,
    });
    const accepted = await postJson(
      path + "/accept",
      { token },
      authHeader(grantee.token)
    );
    expect(accepted.status).toBe(200);
    expect(await readEmergencyRow(id)).toMatchObject({
      status: 1,
      grantee_uuid: grantee.account.user.uuid,
    });

    const acceptedAgain = await postJson(
      path + "/accept",
      { token },
      authHeader(grantee.token)
    );
    expect(acceptedAgain.status).toBe(400);
    expect((await readJson(acceptedAgain)).message).toBe(
      "Emergency contact already accepted."
    );
  });

  it("resets the grantor password only after takeover is approved", async () => {
    const grantor = await signedIn("p3-ea-password-grantor", `grantor-${crypto.randomUUID()}`);
    const grantee = await signedIn("p3-ea-password-grantee", `grantee-${crypto.randomUUID()}`);

    const id = await seedEmergencyAccess({
      grantorUuid: grantor.account.user.uuid,
      granteeUuid: grantee.account.user.uuid,
      type: 1,
      status: 3,
      waitTimeDays: 1,
      recoveryInitiatedAt: new Date().toISOString(),
      keyEncrypted: "wrapped-key",
    });
    const path = `/api/emergency-access/${id}`;
    const newHash = await computeClientHash(grantor.email, "p3-new-password", 100_000);

    // 未批准时不能重置密码。
    const early = await postJson(
      path + "/password",
      { newMasterPasswordHash: newHash, key: "new-wrapped-key" },
      authHeader(grantee.token)
    );
    expect(early.status).toBe(400);

    // 批准后可用旧版扁平字段重置。
    expect((await postJson(path + "/approve", {}, authHeader(grantor.token))).status).toBe(200);
    const password = await postJson(
      path + "/password",
      { newMasterPasswordHash: newHash, key: "new-wrapped-key" },
      authHeader(grantee.token)
    );
    expect(password.status).toBe(200);

    const oldLogin = await login(grantor.email, grantor.account.clientHash, {
      deviceIdentifier: `old-${crypto.randomUUID()}`,
    });
    expect(oldLogin.status).toBe(400);
    const newLogin = await login(grantor.email, newHash, {
      deviceIdentifier: `new-${crypto.randomUUID()}`,
    });
    expect(newLogin.status).toBe(200);
    const grantorRow = await env.DB.prepare(
      "SELECT key FROM users WHERE uuid = ?"
    )
      .bind(grantor.account.user.uuid)
      .first<{ key: string }>();
    expect(grantorRow?.key).toBe("new-wrapped-key");

    // 当前 authenticationData/unlockData 结构也应被接受。
    const secondId = await seedEmergencyAccess({
      grantorUuid: grantor.account.user.uuid,
      granteeUuid: grantee.account.user.uuid,
      type: 1,
      status: 4,
      waitTimeDays: 1,
      recoveryInitiatedAt: new Date(Date.now() - 2 * 24 * 60 * 60_000).toISOString(),
      keyEncrypted: "wrapped-key-2",
    });
    const secondHash = await computeClientHash(grantor.email, "p3-nested-password", 100_000);
    const nested = await postJson(
      `/api/emergency-access/${secondId}/password`,
      {
        authenticationData: {
          kdf: { kdfType: 0, iterations: 100_000, memory: null, parallelism: null },
          masterPasswordAuthenticationHash: secondHash,
          salt: grantor.email,
        },
        unlockData: {
          kdf: { kdfType: 0, iterations: 100_000, memory: null, parallelism: null },
          masterKeyWrappedUserKey: "nested-wrapped-key",
          salt: grantor.email,
        },
      },
      authHeader(grantee.token)
    );
    expect(nested.status).toBe(200);
    expect(
      (
        await login(grantor.email, secondHash, {
          deviceIdentifier: `nested-${crypto.randomUUID()}`,
        })
      ).status
    ).toBe(200);

    // KDF 不一致 / 越权用户必须失败。
    const mismatch = await postJson(
      `/api/emergency-access/${secondId}/password`,
      {
        authenticationData: {
          kdf: { kdfType: 0, iterations: 100_000, memory: null, parallelism: null },
          masterPasswordAuthenticationHash: secondHash,
          salt: grantor.email,
        },
        unlockData: {
          kdf: { kdfType: 1, iterations: 3, memory: 65_536, parallelism: 4 },
          masterKeyWrappedUserKey: "key",
          salt: grantor.email,
        },
      },
      authHeader(grantee.token)
    );
    expect(mismatch.status).toBe(400);
  });
});
