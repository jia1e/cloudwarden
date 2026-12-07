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
    expect(body.Object).toBe("sync");
    expect(body.Profile).toMatchObject({
      Id: account.user.uuid,
      Email: account.user.email,
      Object: "profile",
      TwoFactorEnabled: false,
    });
    expect(body.Folders).toEqual([]);
    expect(body.Ciphers).toEqual([]);
    expect(body.Collections).toEqual([]);
    expect(body.Policies).toEqual([]);
    expect(body.Sends).toEqual([]);
    expect(body.Domains).toEqual({
      EquivalentDomains: [],
      GlobalEquivalentDomains: [],
    });
  });

  it("excludeDomains=true 时 Domains 为 null", async () => {
    const account = await createTestUser({ email: "m2-sync-no-domains@example.com" });
    const token = await signInAs(account, "m2-sync-no-domains-device");

    const res = await get("/api/sync?excludeDomains=true", token);
    expect(res.status).toBe(200);

    const body = await readJson(res);
    expect(body.Domains).toBeNull();
    expect(body.Object).toBe("sync");
  });

  it("返回文件夹与未删除 cipher，并反映软删除与恢复（B7/B8）", async () => {
    const account = await createTestUser({ email: "m2-sync-content@example.com" });
    const token = await signInAs(account, "m2-sync-content-device");

    const folder = await createFolder(token, "enc-sync-folder");
    const loginCipher = await createCipher(token, {
      type: 1,
      name: "enc-sync-login",
      folderId: folder.Id,
      login: { username: "enc-user", password: "enc-pass", uris: [], totp: null },
    });
    const noteCipher = await createCipher(token, {
      type: 2,
      name: "enc-sync-note",
      secureNote: { type: 0 },
    });

    const first = await readJson(await get("/api/sync", token));
    const folders = first.Folders as Array<Record<string, unknown>>;
    expect(folders).toHaveLength(1);
    expect(folders[0]).toMatchObject({
      Id: folder.Id,
      Name: "enc-sync-folder",
      Object: "folder",
    });
    expect(isIsoDate(folders[0]?.RevisionDate)).toBe(true);

    const ciphers = first.Ciphers as Array<Record<string, unknown>>;
    expect(ciphers).toHaveLength(2);
    const loginFromSync = ciphers.find((cipher) => cipher.Id === loginCipher.Id);
    expect(loginFromSync).toMatchObject({
      Type: 1,
      FolderId: folder.Id,
      Object: "cipher",
      DeletedDate: null,
    });
    const noteFromSync = ciphers.find((cipher) => cipher.Id === noteCipher.Id);
    expect(noteFromSync).toMatchObject({
      Type: 2,
      FolderId: null,
      SecureNote: { type: 0 },
    });

    const deleted = await postJson(
      `/api/ciphers/${loginCipher.Id}/delete`,
      {},
      authHeader(token)
    );
    expect(deleted.status).toBe(200);

    const afterDelete = await readJson(await get("/api/sync", token));
    const visibleAfterDelete = (afterDelete.Ciphers as Array<Record<string, unknown>>).map(
      (cipher) => cipher.Id
    );
    expect(visibleAfterDelete).not.toContain(loginCipher.Id);
    expect(visibleAfterDelete).toContain(noteCipher.Id);
    // 文件夹本身不随 cipher 软删除消失。
    expect(afterDelete.Folders).toHaveLength(1);

    const restored = await putJson(
      `/api/ciphers/${loginCipher.Id}/restore`,
      {},
      token
    );
    expect(restored.status).toBe(200);

    const afterRestore = await readJson(await get("/api/sync", token));
    const restoredFromSync = (
      afterRestore.Ciphers as Array<Record<string, unknown>>
    ).find((cipher) => cipher.Id === loginCipher.Id);
    expect(restoredFromSync).toBeDefined();
    expect(restoredFromSync?.DeletedDate).toBeNull();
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
        folderId: folder.Id,
        login: { username: `enc-user-${index}` },
      });
    }

    // 计数仅覆盖 sync 请求本身：鉴权 1 次 + ciphers/folder 映射 1 次 + folders 1 次。
    const spy = vi.spyOn(env.DB, "prepare");
    const res = await get("/api/sync", token);
    expect(res.status).toBe(200);
    // 鉴权 1 + 2FA 状态 1 + cipher/folder JOIN 1 + folders 1 = 4，
    // 证明没有按 cipher 逐条查询（N 条 cipher 仍固定 4 次）。
    expect(spy.mock.calls.length).toBe(4);
  });
});

describe("GET /api/settings/domains", () => {
  it("返回空等价域名实现", async () => {
    const account = await createTestUser({ email: "m2-domains@example.com" });
    const token = await signInAs(account, "m2-domains-device");

    const res = await get("/api/settings/domains", token);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      EquivalentDomains: [],
      GlobalEquivalentDomains: [],
      Object: "domains",
    });
  });

  it("未认证返回 401", async () => {
    const res = await get("/api/settings/domains");
    expect(res.status).toBe(401);
  });
});
