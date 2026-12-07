import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { get, postJson, putJson, request } from "./helpers/http";
import { createTestUser } from "./helpers/users";
import {
  authHeader,
  createCipher,
  createFolder,
  isIsoDate,
  listData,
  readJson,
  signInAs,
} from "./helpers/vault";

describe("folders CRUD", () => {
  it("创建文件夹并在列表/详情/sync 中可见（B2）", async () => {
    const account = await createTestUser({ email: "m2-folder-create@example.com" });
    const token = await signInAs(account, "m2-folder-create-device");

    const res = await postJson(
      "/api/folders",
      { name: "enc-folder-create" },
      authHeader(token)
    );
    expect(res.status).toBe(200);
    const folder = await readJson(res);
    expect(typeof folder.Id).toBe("string");
    expect(folder.Name).toBe("enc-folder-create");
    expect(folder.Object).toBe("folder");
    expect(isIsoDate(folder.RevisionDate)).toBe(true);

    const list = await readJson(await get("/api/folders", token));
    expect(list.object).toBe("list");
    expect(list.continuationToken).toBeNull();
    expect(listData(list)).toHaveLength(1);
    expect(listData(list)[0]).toMatchObject({
      Id: folder.Id,
      Name: "enc-folder-create",
      Object: "folder",
    });

    const detail = await readJson(await get(`/api/folders/${folder.Id}`, token));
    expect(detail).toEqual(folder);

    const sync = await readJson(await get("/api/sync", token));
    const syncFolders = sync.Folders as Array<Record<string, unknown>>;
    expect(syncFolders.some((item) => item.Id === folder.Id)).toBe(true);
  });

  it("更新文件夹并推进 RevisionDate（B3）", async () => {
    const account = await createTestUser({ email: "m2-folder-update@example.com" });
    const token = await signInAs(account, "m2-folder-update-device");

    const created = await createFolder(token, "enc-folder-before");
    const beforeRevision = created.RevisionDate;
    expect(isIsoDate(beforeRevision)).toBe(true);

    const res = await putJson(
      `/api/folders/${created.Id}`,
      { name: "enc-folder-after" },
      token
    );
    expect(res.status).toBe(200);
    const updated = await readJson(res);
    expect(updated).toMatchObject({ Id: created.Id, Name: "enc-folder-after" });
    expect(isIsoDate(updated.RevisionDate)).toBe(true);
    expect(Date.parse(updated.RevisionDate as string)).toBeGreaterThan(
      Date.parse(beforeRevision as string)
    );

    // POST 别名与 PUT 等价。
    const postAlias = await postJson(
      `/api/folders/${created.Id}`,
      { name: "enc-folder-post" },
      authHeader(token)
    );
    expect(postAlias.status).toBe(200);
    expect((await readJson(postAlias)).Name).toBe("enc-folder-post");

    const sync = await readJson(await get("/api/sync", token));
    const syncFolder = (sync.Folders as Array<Record<string, unknown>>).find(
      (item) => item.Id === created.Id
    );
    expect(syncFolder?.Name).toBe("enc-folder-post");
  });

  it("删除文件夹后 cipher 仍存在且 FolderId=null（B3）", async () => {
    const account = await createTestUser({ email: "m2-folder-delete@example.com" });
    const token = await signInAs(account, "m2-folder-delete-device");

    const folder = await createFolder(token, "enc-folder-delete");
    const cipher = await createCipher(token, {
      type: 1,
      name: "enc-cipher-in-folder",
      folderId: folder.Id,
      login: { username: "enc-user" },
    });

    const res = await request(`/api/folders/${folder.Id}`, {
      method: "DELETE",
      headers: authHeader(token),
    });
    expect(res.status).toBe(204);

    expect((await get(`/api/folders/${folder.Id}`, token)).status).toBe(404);

    const sync = await readJson(await get("/api/sync", token));
    expect(sync.Folders).toEqual([]);
    const cipherFromSync = (sync.Ciphers as Array<Record<string, unknown>>).find(
      (item) => item.Id === cipher.Id
    );
    expect(cipherFromSync).toBeDefined();
    expect(cipherFromSync?.FolderId).toBeNull();

    const join = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM folders_ciphers WHERE folder_uuid = ?"
    )
      .bind(folder.Id)
      .first<{ count: number }>();
    expect(join?.count).toBe(0);
  });

  it("POST /api/folders/:id/delete 删除文件夹", async () => {
    const account = await createTestUser({ email: "m2-folder-post-delete@example.com" });
    const token = await signInAs(account, "m2-folder-post-delete-device");

    const folder = await createFolder(token, "enc-folder-post-delete");
    const res = await postJson(
      `/api/folders/${folder.Id}/delete`,
      {},
      authHeader(token)
    );
    expect(res.status).toBe(204);
    expect((await get(`/api/folders/${folder.Id}`, token)).status).toBe(404);
  });

  it("校验 name 缺失、空、空白与超长（B13）", async () => {
    const account = await createTestUser({ email: "m2-folder-invalid@example.com" });
    const token = await signInAs(account, "m2-folder-invalid-device");

    for (const body of [
      {},
      { name: "" },
      { name: "   " },
      { name: "x".repeat(1001) },
      { name: 123 },
    ]) {
      const res = await postJson("/api/folders", body, authHeader(token));
      expect(res.status).toBe(400);
    }

    const malformed = await request("/api/folders", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: "{",
    });
    expect(malformed.status).toBe(400);
  });

  it("跨用户访问文件夹一律 404（B12）", async () => {
    const owner = await createTestUser({ email: "m2-folder-owner@example.com" });
    const ownerToken = await signInAs(owner, "m2-folder-owner-device");
    const other = await createTestUser({ email: "m2-folder-other@example.com" });
    const otherToken = await signInAs(other, "m2-folder-other-device");

    const folder = await createFolder(ownerToken, "enc-owned-folder");

    expect((await get(`/api/folders/${folder.Id}`, otherToken)).status).toBe(404);
    expect(
      (
        await putJson(
          `/api/folders/${folder.Id}`,
          { name: "enc-hijacked" },
          otherToken
        )
      ).status
    ).toBe(404);
    expect(
      (
        await request(`/api/folders/${folder.Id}`, {
          method: "DELETE",
          headers: authHeader(otherToken),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await postJson(
          `/api/folders/${folder.Id}/delete`,
          {},
          authHeader(otherToken)
        )
      ).status
    ).toBe(404);

    // 原用户数据未被影响。
    const stillThere = await readJson(await get(`/api/folders/${folder.Id}`, ownerToken));
    expect(stillThere.Name).toBe("enc-owned-folder");
  });

  it("未认证返回 401", async () => {
    expect((await request("/api/folders")).status).toBe(401);
    expect((await postJson("/api/folders", { name: "enc-anon" })).status).toBe(401);
  });
});
