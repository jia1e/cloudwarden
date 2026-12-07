import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { postForm, postJson, request } from "./helpers/http";
import { createTestUser } from "./helpers/users";
import { authHeader, readJson, signInAs } from "./helpers/vault";
import { findSendByUuid, storeSendFileBytes } from "../src/services/sends";

const ORIGIN = "https://cloudwarden.test";
const DAY_MS = 24 * 60 * 60 * 1000;

function futureIso(offsetMs = DAY_MS): string {
  return new Date(Date.now() + offsetMs).toISOString();
}

function sendBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 0,
    authType: 2,
    key: "enc-send-key",
    name: "enc-send-name",
    notes: null,
    text: { text: "enc-secret-text" },
    maxAccessCount: null,
    expirationDate: null,
    deletionDate: futureIso(),
    disabled: false,
    hideEmail: false,
    emails: null,
    ...overrides,
  };
}

function fileSendBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return sendBody({
    type: 1,
    text: undefined,
    file: { fileName: "enc-send-file.bin" },
    fileLength: 5,
    ...overrides,
  });
}

async function createSend(
  token: string,
  body: Record<string, unknown> = sendBody()
): Promise<Record<string, unknown>> {
  const res = await postJson("/api/sends", body, authHeader(token));
  if (res.status !== 200) {
    throw new Error(`创建 send 失败: ${res.status} ${await res.text()}`);
  }
  return await readJson(res);
}

async function uploadSendFile(
  token: string,
  sendId: string,
  fileId: string,
  bytes: Uint8Array,
  name: string
): Promise<Response> {
  const body = new FormData();
  body.set("data", new File([bytes], name));
  return await request(`/api/sends/${sendId}/file/${fileId}`, {
    method: "POST",
    headers: authHeader(token),
    body,
  });
}

function accessBody(accessId: string, password?: string | null): Record<string, unknown> {
  return password === undefined ? { accessId } : { accessId, password };
}

describe("P3 sends", () => {
  it("文本 Send CRUD、列表、匿名访问与最大访问次数", async () => {
    const account = await createTestUser({ email: "p3-send-text@example.com" });
    const token = await signInAs(account, "p3-send-text-device");

    const created = await createSend(
      token,
      sendBody({ hideEmail: true, maxAccessCount: 2 })
    );
    expect(created).toMatchObject({
      type: 0,
      name: "enc-send-name",
      notes: null,
      key: "enc-send-key",
      maxAccessCount: 2,
      accessCount: 0,
      password: null,
      authType: 2,
      disabled: false,
      hideEmail: true,
      emails: null,
      text: { text: "enc-secret-text" },
      file: null,
      object: "send",
    });
    expect(typeof created.id).toBe("string");
    expect(typeof created.accessId).toBe("string");
    expect(created.revisionDate).toMatch(/\.\d{6}Z$/u);
    const sendId = String(created.id);
    const accessId = String(created.accessId);

    const list = await request("/api/sends", { headers: authHeader(token) });
    expect(list.status).toBe(200);
    const listBody = await readJson(list);
    expect(listBody.object).toBe("list");
    expect((listBody.data as Array<Record<string, unknown>>)[0]!.id).toBe(sendId);

    const detail = await request(`/api/sends/${sendId}`, { headers: authHeader(token) });
    expect(detail.status).toBe(200);
    expect((await readJson(detail)).object).toBe("send");

    // 匿名访问：不返回 key/notes/emails 等字段，hideEmail 时不泄露邮箱。
    const access1 = await postJson("/api/sends/access", accessBody(accessId));
    expect(access1.status).toBe(200);
    const accessJson = await readJson(access1);
    expect(accessJson).toEqual({
      id: accessId,
      type: 0,
      name: "enc-send-name",
      text: { text: "enc-secret-text" },
      file: null,
      expirationDate: null,
      creatorIdentifier: null,
      object: "send-access",
    });
    expect(accessJson).not.toHaveProperty("notes");
    expect(accessJson).not.toHaveProperty("emails");
    expect(accessJson).not.toHaveProperty("key");

    const afterAccess = await readJson(
      await request(`/api/sends/${sendId}`, { headers: authHeader(token) })
    );
    expect(afterAccess.accessCount).toBe(1);

    expect((await postJson("/api/sends/access", accessBody(accessId))).status).toBe(200);
    // 超过 maxAccessCount 后不可再访问。
    expect((await postJson("/api/sends/access", accessBody(accessId))).status).toBe(404);

    const updateRes = await request(`/api/sends/${sendId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify(sendBody({
        name: "enc-updated",
        text: { text: "enc-updated-text" },
        hideEmail: false,
      })),
    });
    expect(updateRes.status).toBe(200);
    const updated = await readJson(updateRes);
    expect(updated.name).toBe("enc-updated");
    expect(updated.text).toEqual({ text: "enc-updated-text" });
    expect(updated.accessCount).toBe(2);

    const typeChange = await request(`/api/sends/${sendId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify(sendBody({ type: 1 })),
    });
    expect(typeChange.status).toBe(400);

    // 非所有者访问详情/更新/删除均 404。
    const other = await createTestUser({ email: "p3-send-text-other@example.com" });
    const otherToken = await signInAs(other, "p3-send-text-other-device");
    expect(
      (await request(`/api/sends/${sendId}`, { headers: authHeader(otherToken) })).status
    ).toBe(404);
    expect(
      (
        await request(`/api/sends/${sendId}`, {
          method: "PUT",
          headers: { "Content-Type": "application/json", ...authHeader(otherToken) },
          body: JSON.stringify(sendBody()),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await request(`/api/sends/${sendId}`, {
          method: "DELETE",
          headers: authHeader(otherToken),
        })
      ).status
    ).toBe(404);

    const deleteRes = await request(`/api/sends/${sendId}`, {
      method: "DELETE",
      headers: authHeader(token),
    });
    expect(deleteRes.status).toBe(200);
    expect(
      (await request(`/api/sends/${sendId}`, { headers: authHeader(token) })).status
    ).toBe(404);
    expect((await postJson("/api/sends/access", accessBody(accessId))).status).toBe(404);
  });

  it("密码 Send：校验、remove-password 与 identity send_access token", async () => {
    const account = await createTestUser({ email: "p3-send-password@example.com" });
    const token = await signInAs(account, "p3-send-password-device");

    const created = await createSend(
      token,
      sendBody({ authType: 1, password: "send-password" })
    );
    expect(created.authType).toBe(1);
    expect(typeof created.password).toBe("string");
    const sendId = String(created.id);
    const accessId = String(created.accessId);

    expect((await postJson("/api/sends/access", accessBody(accessId))).status).toBe(401);
    expect(
      (await postJson("/api/sends/access", accessBody(accessId, "wrong"))).status
    ).toBe(400);
    expect(
      (await postJson("/api/sends/access", accessBody(accessId, "send-password"))).status
    ).toBe(200);

    // Identity grant_type=send_access（Vaultwarden 当前客户端流程）。
    const badToken = await postForm("/identity/connect/token", {
      grant_type: "send_access",
      client_id: "web",
      send_id: accessId,
      password_hash_b64: "wrong",
    });
    expect(badToken.status).toBe(404);

    const tokenRes = await postForm("/identity/connect/token", {
      grant_type: "send_access",
      client_id: "web",
      send_id: accessId,
      password_hash_b64: "send-password",
    });
    expect(tokenRes.status).toBe(200);
    const sendToken = (await readJson(tokenRes)) as {
      access_token: string;
      expires_in: number;
      token_type: string;
      scope: string;
    };
    expect(sendToken).toMatchObject({
      expires_in: 120,
      token_type: "Bearer",
      scope: "api.send.access",
    });
    const tokenAccess = await request("/api/sends/access", {
      method: "POST",
      headers: authHeader(sendToken.access_token),
    });
    expect(tokenAccess.status).toBe(200);
    const tokenAccessJson = await readJson(tokenAccess);
    expect(tokenAccessJson.object).toBe("send-access");

    // 错误 token 不被接受。
    const invalidToken = await request("/api/sends/access", {
      method: "POST",
      headers: authHeader("not-a-token"),
    });
    expect(invalidToken.status).toBe(401);

    const removeRes = await request(`/api/sends/${sendId}/remove-password`, {
      method: "PUT",
      headers: authHeader(token),
    });
    expect(removeRes.status).toBe(200);
    const removed = await readJson(removeRes);
    expect(removed.authType).toBe(2);
    expect(removed.password).toBeNull();
    expect((await postJson("/api/sends/access", accessBody(accessId))).status).toBe(200);
  });

  it("过期、删除日期已过、禁用与邮箱验证 Send 均不可访问", async () => {
    const account = await createTestUser({ email: "p3-send-expiry@example.com" });
    const token = await signInAs(account, "p3-send-expiry-device");

    const expired = await createSend(
      token,
      sendBody({ expirationDate: new Date(Date.now() - 60_000).toISOString() })
    );
    expect(
      (await postJson("/api/sends/access", accessBody(String(expired.accessId)))).status
    ).toBe(404);

    const deleted = await createSend(
      token,
      sendBody({ deletionDate: new Date(Date.now() - 60_000).toISOString() })
    );
    expect(
      (await postJson("/api/sends/access", accessBody(String(deleted.accessId)))).status
    ).toBe(404);

    const disabled = await createSend(token, sendBody({ disabled: true }));
    expect(
      (await postJson("/api/sends/access", accessBody(String(disabled.accessId)))).status
    ).toBe(404);

    // 未配置邮件：创建时带 emails 直接 400。
    const emailSend = await postJson(
      "/api/sends",
      sendBody({ authType: 0, emails: "a@example.com" }),
      authHeader(token)
    );
    expect(emailSend.status).toBe(400);

    // authType=email 但没有 emails 的 Send 在匿名访问时不可用（404）。
    const emailOnly = await createSend(token, sendBody({ authType: 0 }));
    expect(
      (await postJson("/api/sends/access", accessBody(String(emailOnly.accessId)))).status
    ).toBe(404);
  });

  it("文件 Send：登记、上传、匿名下载、R2 清理与删除", async () => {
    const account = await createTestUser({ email: "p3-send-file@example.com" });
    const token = await signInAs(account, "p3-send-file-device");

    const createRes = await postJson(
      "/api/sends/file/v2",
      fileSendBody(),
      authHeader(token)
    );
    expect(createRes.status).toBe(200);
    const created = await readJson(createRes);
    expect(created).toMatchObject({
      fileUploadType: 0,
      object: "send-fileUpload",
      url: expect.stringMatching(/^\/sends\/.+\/file\/.+$/u),
    });
    const sendResponse = created.sendResponse as Record<string, unknown>;
    expect(sendResponse.type).toBe(1);
    expect(sendResponse.text).toBeNull();
    const file = sendResponse.file as Record<string, unknown>;
    expect(file).toMatchObject({
      fileName: "enc-send-file.bin",
      size: "5",
      sizeName: "5.00 bytes",
    });
    const sendId = String(sendResponse.id);
    const fileId = String(file.id);

    const upload = await uploadSendFile(
      token,
      sendId,
      fileId,
      new TextEncoder().encode("hello"),
      "enc-send-file.bin"
    );
    expect(upload.status).toBe(200);
    const key = `sends/${account.user.uuid}/${sendId}/${fileId}`;
    expect(await (await env.ATTACHMENTS.get(key))!.text()).toBe("hello");

    // 文件 Send 的访问计数在 /sends/access/file/:fileId。
    const accessRes = await postJson(
      `/api/sends/access/file/${fileId}`,
      accessBody(String(sendResponse.accessId))
    );
    expect(accessRes.status).toBe(200);
    const accessJson = await readJson(accessRes);
    expect(accessJson).toMatchObject({
      object: "send-fileDownload",
      id: fileId,
    });
    const downloadUrl = String(accessJson.url);
    expect(downloadUrl).toContain(`/api/sends/${sendId}/${fileId}?t=`);

    const download = await SELF.fetch(downloadUrl);
    expect(download.status).toBe(200);
    expect(await download.text()).toBe("hello");

    const afterAccess = await readJson(
      await request(`/api/sends/${sendId}`, { headers: authHeader(token) })
    );
    expect(afterAccess.accessCount).toBe(1);

    // sync 中也包含 Send，且文件 size 为字符串。
    const sync = await readJson(await request("/api/sync", { headers: authHeader(token) }));
    const syncSend = (sync.sends as Array<Record<string, unknown>>)[0]!;
    expect(syncSend.id).toBe(sendId);
    expect((syncSend.file as Record<string, unknown>).size).toBe("5");

    // 删除后 R2 对象与元数据都清理。
    const deleteRes = await request(`/api/sends/${sendId}`, {
      method: "DELETE",
      headers: authHeader(token),
    });
    expect(deleteRes.status).toBe(200);
    expect(await env.ATTACHMENTS.get(key)).toBeNull();
    expect((await SELF.fetch(downloadUrl)).status).toBe(404);
  });

  it("文件 Send 的大小/配额限制与越权上传", async () => {
    const account = await createTestUser({ email: "p3-send-file-limit@example.com" });
    const token = await signInAs(account, "p3-send-file-limit-device");

    // 超过单文件上限（测试配置 5 MiB）。
    const tooLarge = await postJson(
      "/api/sends/file/v2",
      fileSendBody({ fileLength: 6 * 1024 * 1024 }),
      authHeader(token)
    );
    expect(tooLarge.status).toBe(400);

    // 超过用户配额（测试配置 1.5 MiB）。
    const overQuota = await postJson(
      "/api/sends/file/v2",
      fileSendBody({ fileLength: 2 * 1024 * 1024 }),
      authHeader(token)
    );
    expect(overQuota.status).toBe(400);

    const created = await readJson(
      await postJson("/api/sends/file/v2", fileSendBody(), authHeader(token))
    );
    const sendResponse = created.sendResponse as Record<string, unknown>;
    const sendId = String(sendResponse.id);
    const fileId = String((sendResponse.file as Record<string, unknown>).id);

    const other = await createTestUser({ email: "p3-send-file-other@example.com" });
    const otherToken = await signInAs(other, "p3-send-file-other-device");
    const unauthorized = await uploadSendFile(
      otherToken,
      sendId,
      fileId,
      new TextEncoder().encode("hello"),
      "enc-send-file.bin"
    );
    expect(unauthorized.status).toBe(404);

    // 声明大小与实际不符：返回 400 并删除 Send。
    const mismatch = await uploadSendFile(
      token,
      sendId,
      fileId,
      new TextEncoder().encode("hello-world"),
      "enc-send-file.bin"
    );
    expect(mismatch.status).toBe(400);
    expect(
      (await request(`/api/sends/${sendId}`, { headers: authHeader(token) })).status
    ).toBe(404);
  });

  it("R2 写入失败时回滚 Send 元数据", async () => {
    const account = await createTestUser({ email: "p3-send-r2-fail@example.com" });
    const token = await signInAs(account, "p3-send-r2-fail-device");
    const created = await readJson(
      await postJson("/api/sends/file/v2", fileSendBody(), authHeader(token))
    );
    const sendResponse = created.sendResponse as Record<string, unknown>;
    const sendId = String(sendResponse.id);
    const fileId = String((sendResponse.file as Record<string, unknown>).id);
    const row = await findSendByUuid(env.DB, sendId);
    expect(row).not.toBeNull();

    const failingBucket = {
      put: async () => {
        throw new Error("simulated R2 failure");
      },
      list: async () => ({ objects: [], truncated: false }),
      delete: async () => undefined,
    } as unknown as R2Bucket;

    await expect(
      storeSendFileBytes(
        failingBucket,
        env.DB,
        row!,
        fileId,
        new Uint8Array([1, 2, 3, 4, 5]).buffer
      )
    ).rejects.toThrow("simulated R2 failure");
    expect(await findSendByUuid(env.DB, sendId)).toBeNull();
  });

  it("删除账户时清理 Send 文件对象", async () => {
    const account = await createTestUser({ email: "p3-send-account-delete@example.com" });
    const token = await signInAs(account, "p3-send-account-delete-device");
    const created = await readJson(
      await postJson("/api/sends/file/v2", fileSendBody(), authHeader(token))
    );
    const sendResponse = created.sendResponse as Record<string, unknown>;
    const sendId = String(sendResponse.id);
    const fileId = String((sendResponse.file as Record<string, unknown>).id);
    expect(
      (
        await uploadSendFile(
          token,
          sendId,
          fileId,
          new TextEncoder().encode("hello"),
          "enc-send-file.bin"
        )
      ).status
    ).toBe(200);
    const key = `sends/${account.user.uuid}/${sendId}/${fileId}`;
    expect(await env.ATTACHMENTS.get(key)).not.toBeNull();

    const deleteAccount = await postJson(
      "/api/accounts/delete",
      { masterPasswordHash: account.clientHash },
      authHeader(token)
    );
    expect(deleteAccount.status).toBe(200);
    expect(await env.ATTACHMENTS.get(key)).toBeNull();
  });

  it("重复上传同一文件被拒绝", async () => {
    const account = await createTestUser({ email: "p3-send-file-twice@example.com" });
    const token = await signInAs(account, "p3-send-file-twice-device");
    const created = await readJson(
      await postJson("/api/sends/file/v2", fileSendBody(), authHeader(token))
    );
    const sendResponse = created.sendResponse as Record<string, unknown>;
    const sendId = String(sendResponse.id);
    const fileId = String((sendResponse.file as Record<string, unknown>).id);

    expect(
      (
        await uploadSendFile(
          token,
          sendId,
          fileId,
          new TextEncoder().encode("hello"),
          "enc-send-file.bin"
        )
      ).status
    ).toBe(200);
    const second = await uploadSendFile(
      token,
      sendId,
      fileId,
      new TextEncoder().encode("hello"),
      "enc-send-file.bin"
    );
    expect(second.status).toBe(400);
    expect((await readJson(second)).message).toContain("already been uploaded");
  });
});
