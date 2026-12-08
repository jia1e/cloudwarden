import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { postJson, request } from "./helpers/http";
import { createTestUser } from "./helpers/users";
import { authHeader, createCipher, readJson, signInAs } from "./helpers/vault";
import { attachmentR2Key, findAttachmentForCipher, storeAttachmentBytes } from "../src/services/attachments";

const ORIGIN = "https://cloudwarden.test";

function multipart(
  path: string,
  token: string,
  fields: Record<string, string | File>,
  method = "POST"
): Promise<Response> {
  const body = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    body.set(key, value);
  }
  return request(path, {
    method,
    headers: authHeader(token),
    body,
  });
}

async function createTestCipher(token: string, name = "enc-attachment"): Promise<string> {
  const cipher = await createCipher(token, {
    type: 1,
    name,
    login: { username: "enc-user", password: "enc-pass" },
  });
  return String(cipher.id);
}

interface AttachmentJson {
  id: string;
  url: string;
  fileName: string;
  key: string | null;
  size: string;
  sizeName: string;
  object: string;
}

function attachmentsOf(cipher: Record<string, unknown>): AttachmentJson[] | null {
  return cipher.attachments as AttachmentJson[] | null;
}

describe("P3 attachments", () => {
  it("v2 metadata → upload → download → cipher/sync/list → delete", async () => {
    const account = await createTestUser({ email: "p3-att-crud@example.com" });
    const token = await signInAs(account, "p3-att-crud-device");
    const cipherId = await createTestCipher(token);

    const createRes = await request(`/api/ciphers/${cipherId}/attachment/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({ key: "enc-key", fileName: "enc-file.txt", fileSize: 5 }),
    });
    expect(createRes.status).toBe(200);
    const created = await readJson(createRes);
    expect(created).toMatchObject({
      object: "attachment-fileUpload",
      fileUploadType: 0,
      url: expect.stringMatching(/^\/ciphers\/.+\/attachment\/.+$/u),
    });
    expect(typeof created.attachmentId).toBe("string");
    const attachmentId = String(created.attachmentId);
    const cipherResponse = created.cipherResponse as Record<string, unknown>;
    expect(attachmentsOf(cipherResponse)?.[0]).toMatchObject({
      id: attachmentId,
      fileName: "enc-file.txt",
      size: "5",
      object: "attachment",
    });

    const uploadRes = await multipart(
      `/api/ciphers/${cipherId}/attachment/${attachmentId}`,
      token,
      { data: new File([new TextEncoder().encode("hello")], "enc-file.txt") }
    );
    expect(uploadRes.status).toBe(200);

    const key = attachmentR2Key(account.user.uuid, cipherId, attachmentId);
    const stored = await env.ATTACHMENTS.get(key);
    expect(stored).not.toBeNull();
    expect(await stored!.text()).toBe("hello");

    const infoRes = await request(
      `/api/ciphers/${cipherId}/attachment/${attachmentId}`,
      { headers: authHeader(token) }
    );
    expect(infoRes.status).toBe(200);
    const info = (await readJson(infoRes)) as unknown as AttachmentJson;
    expect(info).toEqual({
      id: attachmentId,
      url: `${ORIGIN}/attachments/${cipherId}/${attachmentId}`,
      fileName: "enc-file.txt",
      size: "5",
      sizeName: "5.00 bytes",
      key: "enc-key",
      object: "attachment",
    });

    const downloadRes = await request(
      `/api/ciphers/${cipherId}/attachment/${attachmentId}/download`,
      { headers: authHeader(token) }
    );
    expect(downloadRes.status).toBe(200);
    expect(await downloadRes.text()).toBe("hello");

    const vaultwardenDownload = await request(
      `/attachments/${cipherId}/${attachmentId}`,
      { headers: authHeader(token) }
    );
    expect(vaultwardenDownload.status).toBe(200);
    expect(await vaultwardenDownload.text()).toBe("hello");

    // 未认证下载必须拒绝。
    const unauthDownload = await request(
      `/api/ciphers/${cipherId}/attachment/${attachmentId}/download`
    );
    expect(unauthDownload.status).toBe(401);

    // GET cipher / list / sync 中都返回附件数组。
    const cipherRes = await request(`/api/ciphers/${cipherId}`, { headers: authHeader(token) });
    expect(cipherRes.status).toBe(200);
    expect(attachmentsOf(await readJson(cipherRes))?.[0]?.id).toBe(attachmentId);

    const listRes = await request("/api/ciphers", { headers: authHeader(token) });
    const listBody = await readJson(listRes);
    const listItem = (listBody.data as Array<Record<string, unknown>>)[0]!;
    expect(attachmentsOf(listItem)?.[0]?.id).toBe(attachmentId);

    const syncRes = await request("/api/sync", { headers: authHeader(token) });
    const syncBody = await readJson(syncRes);
    const syncCipher = (syncBody.ciphers as Array<Record<string, unknown>>)[0]!;
    expect(attachmentsOf(syncCipher)?.[0]?.id).toBe(attachmentId);

    const deleteRes = await request(
      `/api/ciphers/${cipherId}/attachment/${attachmentId}`,
      { method: "DELETE", headers: authHeader(token) }
    );
    expect(deleteRes.status).toBe(200);
    const deleted = await readJson(deleteRes);
    const deletedCipher = deleted.cipher as Record<string, unknown>;
    expect(attachmentsOf(deletedCipher)).toBeNull();
    expect(await env.ATTACHMENTS.get(key)).toBeNull();
  });

  it("legacy multipart upload returns updated cipher", async () => {
    const account = await createTestUser({ email: "p3-att-legacy@example.com" });
    const token = await signInAs(account, "p3-att-legacy-device");
    const cipherId = await createTestCipher(token);

    const res = await multipart(`/api/ciphers/${cipherId}/attachment`, token, {
      key: "legacy-key",
      data: new File([new TextEncoder().encode("legacy")], "legacy-enc.bin"),
    });
    expect(res.status).toBe(200);
    const cipher = await readJson(res);
    const attachments = attachmentsOf(cipher);
    expect(attachments).not.toBeNull();
    expect(attachments).toHaveLength(1);
    expect(attachments![0]).toMatchObject({
      fileName: "legacy-enc.bin",
      key: "legacy-key",
      size: "6",
      object: "attachment",
    });

    const info = await request(
      `/api/ciphers/${cipherId}/attachment/${attachments![0]!.id}`,
      { headers: authHeader(token) }
    );
    expect(info.status).toBe(200);
    const download = await request(
      new URL(attachments![0]!.url).pathname,
      { headers: authHeader(token) }
    );
    expect(await download.text()).toBe("legacy");
  });

  it("拒绝对他人 cipher/附件的越权访问（404）", async () => {
    const owner = await createTestUser({ email: "p3-att-owner@example.com" });
    const ownerToken = await signInAs(owner, "p3-att-owner-device");
    const cipherId = await createTestCipher(ownerToken);

    const createRes = await request(`/api/ciphers/${cipherId}/attachment/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(ownerToken) },
      body: JSON.stringify({ key: "k", fileName: "f", fileSize: 1 }),
    });
    const attachmentId = String((await readJson(createRes)).attachmentId);

    const other = await createTestUser({ email: "p3-att-other@example.com" });
    const otherToken = await signInAs(other, "p3-att-other-device");

    const info = await request(`/api/ciphers/${cipherId}/attachment/${attachmentId}`, {
      headers: authHeader(otherToken),
    });
    expect(info.status).toBe(404);

    const download = await request(
      `/api/ciphers/${cipherId}/attachment/${attachmentId}/download`,
      { headers: authHeader(otherToken) }
    );
    expect(download.status).toBe(404);

    const remove = await request(`/api/ciphers/${cipherId}/attachment/${attachmentId}`, {
      method: "DELETE",
      headers: authHeader(otherToken),
    });
    expect(remove.status).toBe(404);

    const create = await request(`/api/ciphers/${cipherId}/attachment/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(otherToken) },
      body: JSON.stringify({ key: "k", fileName: "f", fileSize: 1 }),
    });
    expect(create.status).toBe(404);

    const upload = await multipart(
      `/api/ciphers/${cipherId}/attachment/${attachmentId}`,
      otherToken,
      { data: new File([new Uint8Array([1])], "f") }
    );
    expect(upload.status).toBe(404);
  });

  it("拒绝超过单文件上限或用户配额", async () => {
    const account = await createTestUser({ email: "p3-att-quota@example.com" });
    const token = await signInAs(account, "p3-att-quota-device");
    const cipherId = await createTestCipher(token);

    // 测试配置：单文件上限 5 MiB，用户配额 1.5 MiB。
    const tooLarge = await request(`/api/ciphers/${cipherId}/attachment/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({ key: "k", fileName: "big", fileSize: 6 * 1024 * 1024 }),
    });
    expect(tooLarge.status).toBe(400);

    const overQuota = await request(`/api/ciphers/${cipherId}/attachment/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({ key: "k", fileName: "quota", fileSize: 2 * 1024 * 1024 }),
    });
    expect(overQuota.status).toBe(400);
    expect((await readJson(overQuota)).message).toContain("storage limit");
  });

  it("实际大小与登记大小偏差过大时删除元数据", async () => {
    const account = await createTestUser({ email: "p3-att-mismatch@example.com" });
    const token = await signInAs(account, "p3-att-mismatch-device");
    const cipherId = await createTestCipher(token);

    const createRes = await request(`/api/ciphers/${cipherId}/attachment/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({ key: "k", fileName: "mismatch", fileSize: 1000 }),
    });
    const attachmentId = String((await readJson(createRes)).attachmentId);

    // 1.2 MiB 大于登记值 + 1 MiB 的容忍窗口。
    const res = await multipart(
      `/api/ciphers/${cipherId}/attachment/${attachmentId}`,
      token,
      { data: new File([new Uint8Array(1_200_000)], "mismatch") }
    );
    expect(res.status).toBe(400);
    expect(await findAttachmentForCipher(env.DB, cipherId, attachmentId)).toBeNull();
  });

  it("R2 写入失败时回滚附件元数据", async () => {
    const account = await createTestUser({ email: "p3-att-r2-fail@example.com" });
    const token = await signInAs(account, "p3-att-r2-fail-device");
    const cipherId = await createTestCipher(token);

    const createRes = await request(`/api/ciphers/${cipherId}/attachment/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({ key: "k", fileName: "rollback", fileSize: 4 }),
    });
    const attachmentId = String((await readJson(createRes)).attachmentId);
    const row = await findAttachmentForCipher(env.DB, cipherId, attachmentId);
    expect(row).not.toBeNull();

    const failingBucket = {
      put: async () => {
        throw new Error("simulated R2 failure");
      },
    } as unknown as R2Bucket;

    await expect(
      storeAttachmentBytes(
        failingBucket,
        env.DB,
        account.user.uuid,
        row!,
        new Uint8Array([1, 2, 3, 4]).buffer
      )
    ).rejects.toThrow("simulated R2 failure");
    expect(await findAttachmentForCipher(env.DB, cipherId, attachmentId)).toBeNull();
  });

  it("删除账户时清理附件 R2 对象与元数据", async () => {
    const account = await createTestUser({ email: "p3-att-account-delete@example.com" });
    const token = await signInAs(account, "p3-att-account-delete-device");
    const cipherId = await createTestCipher(token);

    const createRes = await request(`/api/ciphers/${cipherId}/attachment/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({ key: "k", fileName: "account-delete", fileSize: 4 }),
    });
    const attachmentId = String((await readJson(createRes)).attachmentId);
    expect(
      (
        await multipart(`/api/ciphers/${cipherId}/attachment/${attachmentId}`, token, {
          data: new File([new Uint8Array([1, 2, 3, 4])], "account-delete"),
        })
      ).status
    ).toBe(200);
    const key = attachmentR2Key(account.user.uuid, cipherId, attachmentId);
    expect(await env.ATTACHMENTS.get(key)).not.toBeNull();

    const deleteAccount = await postJson(
      "/api/accounts/delete",
      { masterPasswordHash: account.clientHash },
      authHeader(token)
    );
    expect(deleteAccount.status).toBe(200);
    expect(await env.ATTACHMENTS.get(key)).toBeNull();
  });

  it("删除 cipher 时清理附件 R2 对象与元数据", async () => {
    const account = await createTestUser({ email: "p3-att-cipher-delete@example.com" });
    const token = await signInAs(account, "p3-att-cipher-delete-device");
    const cipherId = await createTestCipher(token);

    const createRes = await request(`/api/ciphers/${cipherId}/attachment/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({ key: "k", fileName: "cleanup", fileSize: 3 }),
    });
    const attachmentId = String((await readJson(createRes)).attachmentId);
    const upload = await multipart(
      `/api/ciphers/${cipherId}/attachment/${attachmentId}`,
      token,
      { data: new File([new Uint8Array([1, 2, 3])], "cleanup") }
    );
    expect(upload.status).toBe(200);
    const key = attachmentR2Key(account.user.uuid, cipherId, attachmentId);
    expect(await env.ATTACHMENTS.get(key)).not.toBeNull();

    const deleteCipherRes = await request(`/api/ciphers/${cipherId}`, {
      method: "DELETE",
      headers: authHeader(token),
    });
    expect(deleteCipherRes.status).toBe(204);
    expect(await env.ATTACHMENTS.get(key)).toBeNull();
    expect(await findAttachmentForCipher(env.DB, cipherId, attachmentId)).toBeNull();
  });
});

describe("P3 attachments2 update parity", () => {
  it("updates attachment key/fileName from a cipher PUT", async () => {
    const account = await createTestUser({ email: "p3-att-update-meta@example.com" });
    const token = await signInAs(account, "p3-att-update-meta-device");
    const cipherId = await createTestCipher(token, "p3-att-update-meta");

    const createRes = await request(`/api/ciphers/${cipherId}/attachment/v2`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({ key: "old-key", fileName: "old-name.txt", fileSize: 5 }),
    });
    const created = await readJson(createRes);
    const attachmentId = String(created.attachmentId);

    const updateRes = await request(`/api/ciphers/${cipherId}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({
        attachments2: {
          [attachmentId]: { key: "new-key", fileName: "new-name.txt", size: "5" },
        },
      }),
    });
    expect(updateRes.status).toBe(200);
    const updated = await readJson(updateRes);
    expect(attachmentsOf(updated)?.[0]).toMatchObject({
      id: attachmentId,
      key: "new-key",
      fileName: "new-name.txt",
    });

    const stored = await env.DB.prepare(
      "SELECT akey, file_name FROM attachments WHERE id = ?"
    )
      .bind(attachmentId)
      .first<Record<string, unknown>>();
    expect(stored).toMatchObject({ akey: "new-key", file_name: "new-name.txt" });
  });
});
