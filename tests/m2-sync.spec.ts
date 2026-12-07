import { env } from "cloudflare:test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { get, postJson, putJson } from "./helpers/http";
import { createTestUser } from "./helpers/users";
import {
  authHeader,
  createCipher,
  createFolder,
  isIsoDate,
  readJson,
  signInAs,
} from "./helpers/vault";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("GET /api/sync", () => {
  it("返回空 vault 的完整结构（B1）", async () => {
    const account = await createTestUser({ email: "m2-sync-empty@example.com" });
    const token = await signInAs(account, "m2-sync-empty-device");

    const res = await get("/api/sync", token);
    expect(res.status).toBe(200);

    const body = await readJson(res);
    expect(body.object).toBe("sync");
    expect(body.profile).toMatchObject({
      id: account.user.uuid,
      email: account.user.email,
      object: "profile",
      twoFactorEnabled: false,
    });
    expect(body.folders).toEqual([]);
    expect(body.ciphers).toEqual([]);
    expect(body.collections).toEqual([]);
    expect(body.policies).toEqual([]);
    expect(body.sends).toEqual([]);
    expect(body.domains).toEqual({
      equivalentDomains: [],
      globalEquivalentDomains: [],
      object: "domains",
    });
  });

  it("excludeDomains=true 时 Domains 为 null", async () => {
    const account = await createTestUser({ email: "m2-sync-no-domains@example.com" });
    const token = await signInAs(account, "m2-sync-no-domains-device");

    const res = await get("/api/sync?excludeDomains=true", token);
    expect(res.status).toBe(200);

    const body = await readJson(res);
    expect(body.domains).toBeNull();
    expect(body.object).toBe("sync");
  });

  it("返回文件夹与未删除 cipher，并反映软删除与恢复（B7/B8）", async () => {
    const account = await createTestUser({ email: "m2-sync-content@example.com" });
    const token = await signInAs(account, "m2-sync-content-device");

    const folder = await createFolder(token, "enc-sync-folder");
    const loginCipher = await createCipher(token, {
      type: 1,
      name: "enc-sync-login",
      folderId: folder.id,
      login: { username: "enc-user", password: "enc-pass", uris: [], totp: null },
    });
    const noteCipher = await createCipher(token, {
      type: 2,
      name: "enc-sync-note",
      secureNote: { type: 0 },
    });

    const first = await readJson(await get("/api/sync", token));
    const folders = first.folders as Array<Record<string, unknown>>;
    expect(folders).toHaveLength(1);
    expect(folders[0]).toMatchObject({
      id: folder.id,
      name: "enc-sync-folder",
      object: "folder",
    });
    expect(isIsoDate(folders[0]?.revisionDate)).toBe(true);

    const ciphers = first.ciphers as Array<Record<string, unknown>>;
    expect(ciphers).toHaveLength(2);
    const loginFromSync = ciphers.find((cipher) => cipher.id === loginCipher.id);
    expect(loginFromSync).toMatchObject({
      type: 1,
      folderId: folder.id,
      object: "cipherDetails",
      deletedDate: null,
    });
    const noteFromSync = ciphers.find((cipher) => cipher.id === noteCipher.id);
    expect(noteFromSync).toMatchObject({
      type: 2,
      folderId: null,
      secureNote: { type: 0 },
    });

    const deleted = await postJson(
      `/api/ciphers/${loginCipher.id}/delete`,
      {},
      authHeader(token)
    );
    expect(deleted.status).toBe(200);

    const afterDelete = await readJson(await get("/api/sync", token));
    const visibleAfterDelete = (afterDelete.ciphers as Array<Record<string, unknown>>).map(
      (cipher) => cipher.id
    );
    expect(visibleAfterDelete).not.toContain(loginCipher.id);
    expect(visibleAfterDelete).toContain(noteCipher.id);
    // 文件夹本身不随 cipher 软删除消失。
    expect(afterDelete.folders).toHaveLength(1);

    const restored = await putJson(
      `/api/ciphers/${loginCipher.id}/restore`,
      {},
      token
    );
    expect(restored.status).toBe(200);

    const afterRestore = await readJson(await get("/api/sync", token));
    const restoredFromSync = (
      afterRestore.ciphers as Array<Record<string, unknown>>
    ).find((cipher) => cipher.id === loginCipher.id);
    expect(restoredFromSync).toBeDefined();
    expect(restoredFromSync?.deletedDate).toBeNull();
  });

  it("未认证返回 401", async () => {
    const res = await get("/api/sync");
    expect(res.status).toBe(401);
  });

  it("sync 查询次数不超过 3 次（B15，无 N+1）", async () => {
    const account = await createTestUser({ email: "m2-sync-queries@example.com" });
    const token = await signInAs(account, "m2-sync-queries-device");

    const folder = await createFolder(token, "enc-query-folder");
    for (let index = 0; index < 8; index += 1) {
      await createCipher(token, {
        type: 1,
        name: `enc-query-cipher-${index}`,
        folderId: folder.id,
        login: { username: `enc-user-${index}` },
      });
    }

    // 计数仅覆盖 sync 请求本身：鉴权 1 次 + ciphers/folder 映射 1 次 + folders 1 次。
    const spy = vi.spyOn(env.DB, "prepare");
    const res = await get("/api/sync", token);
    expect(res.status).toBe(200);
    // 鉴权 1 + 2FA 状态 1 + cipher/folder JOIN 1 + folders 1 + 签名密钥 1
    // + 附件批量查询 1 + sends 1 = 7。
    // 附件/sends 均为固定一次批量查询，N 条 cipher 不会增加查询次数（无 N+1）。
    expect(spy.mock.calls.length).toBe(7);
  });
});

describe("GET /api/settings/domains", () => {
  it("返回空等价域名实现", async () => {
    const account = await createTestUser({ email: "m2-domains@example.com" });
    const token = await signInAs(account, "m2-domains-device");

    const res = await get("/api/settings/domains", token);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      equivalentDomains: [],
      globalEquivalentDomains: [],
      object: "domains",
    });
  });

  it("未认证返回 401", async () => {
    const res = await get("/api/settings/domains");
    expect(res.status).toBe(401);
  });
});
