import { env } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { get, postJson, putJson, request } from "./helpers/http";
import { createTestUser } from "./helpers/users";
import {
  authHeader,
  createCipher,
  createFolder,
  deleteJson,
  isIsoDate,
  listData,
  readJson,
  signInAs,
} from "./helpers/vault";

const LOGIN_DATA = {
  uris: [{ match: null, uri: "https://example.com" }],
  username: "enc-username",
  password: "enc-password",
  totp: null,
};

const FIELDS = [{ name: "enc-field", value: "enc-value", type: 0 }];
const PASSWORD_HISTORY = [
  { lastUsedDate: "2026-01-01T00:00:00.000Z", password: "enc-old-password" },
];

async function newAccount(email: string): Promise<{ token: string; userId: string }> {
  const account = await createTestUser({ email });
  const token = await signInAs(account, `${email}-device`);
  return { token, userId: account.user.uuid };
}

describe("ciphers 创建与读取", () => {
  it("创建 login cipher 并返回完整协议字段（B4/B19）", async () => {
    const { token } = await newAccount("m2-cipher-login@example.com");
    const folder = await createFolder(token, "enc-login-folder");

    const res = await postJson(
      "/api/ciphers",
      {
        type: 1,
        name: "enc-login-name",
        notes: "enc-login-notes",
        favorite: true,
        folderId: folder.id,
        login: LOGIN_DATA,
        fields: FIELDS,
        passwordHistory: PASSWORD_HISTORY,
        reprompt: 1,
        key: null,
      },
      authHeader(token)
    );
    expect(res.status).toBe(200);
    const cipher = await readJson(res);

    expect(typeof cipher.id).toBe("string");
    expect(cipher).toMatchObject({
      organizationId: null,
      folderId: folder.id,
      type: 1,
      name: "enc-login-name",
      notes: "enc-login-notes",
      favorite: true,
      reprompt: 1,
      card: null,
      identity: null,
      secureNote: null,
      sshKey: null,
      attachments: null,
      deletedDate: null,
      object: "cipherDetails",
      edit: true,
      viewPassword: true,
      key: null,
    });
    expect(cipher.login).toMatchObject(LOGIN_DATA);
    expect((cipher.login as Record<string, unknown>).uri).toBe("https://example.com");
    expect(cipher.fields).toEqual(FIELDS);
    expect(cipher.passwordHistory).toEqual(PASSWORD_HISTORY);
    for (const key of ["notes", "reprompt", "edit", "viewPassword"]) {
      expect(cipher[key]).toBeDefined();
    }
    expect(isIsoDate(cipher.revisionDate)).toBe(true);
    expect(isIsoDate(cipher.creationDate)).toBe(true);
    expect(cipher.permissions).toEqual({ delete: true, restore: true });
    expect(cipher.collectionIds).toEqual([]);

    const fetched = await readJson(await get(`/api/ciphers/${cipher.id}`, token));
    expect(fetched).toEqual(cipher);

    const list = await readJson(await get("/api/ciphers", token));
    expect(list.object).toBe("list");
    expect(list.continuationToken).toBeNull();
    expect(listData(list)).toHaveLength(1);
    expect(listData(list)[0]?.id).toBe(cipher.id);
  });

  it("支持 POST /api/ciphers/create 别名", async () => {
    const { token } = await newAccount("m2-cipher-create-alias@example.com");

    const res = await postJson(
      "/api/ciphers/create",
      { type: 2, name: "enc-alias-note", secureNote: { type: 0 } },
      authHeader(token)
    );
    expect(res.status).toBe(200);
    const cipher = await readJson(res);
    expect(cipher).toMatchObject({ type: 2, name: "enc-alias-note" });
    expect(cipher.secureNote).toEqual({ type: 0 });
  });

  it("创建 secure note/card 时类型字段不串（B5）", async () => {
    const { token } = await newAccount("m2-cipher-types@example.com");

    const note = await createCipher(token, {
      type: 2,
      name: "enc-secure-note",
      secureNote: { type: 0 },
    });
    expect(note).toMatchObject({ type: 2, login: null, card: null });
    expect(note.secureNote).toEqual({ type: 0 });

    const cardData = {
      cardholderName: "enc-cardholder",
      brand: null,
      number: null,
      expMonth: null,
      expYear: null,
      code: null,
    };
    const card = await createCipher(token, {
      type: 3,
      name: "enc-card",
      card: cardData,
    });
    expect(card).toMatchObject({ type: 3, login: null, secureNote: null });
    expect(card.card).toEqual(cardData);

    const noteAgain = await readJson(await get(`/api/ciphers/${note.id}`, token));
    expect(noteAgain.secureNote).toEqual({ type: 0 });
    expect(noteAgain.card).toBeNull();
  });
});

describe("ciphers 更新", () => {
  it("更新 cipher 后 RevisionDate 增大且 sync 反射（B6）", async () => {
    const { token } = await newAccount("m2-cipher-update@example.com");
    const folder = await createFolder(token, "enc-update-folder");
    const created = await createCipher(token, {
      type: 1,
      name: "enc-before",
      folderId: folder.id,
      login: LOGIN_DATA,
    });
    expect(isIsoDate(created.revisionDate)).toBe(true);

    const newLogin = {
      uris: [{ match: null, uri: "https://updated.example.com" }],
      username: "enc-updated-user",
      password: "enc-updated-pass",
      totp: null,
    };
    const res = await putJson(
      `/api/ciphers/${created.id}`,
      {
        type: 1,
        name: "enc-after",
        notes: "enc-updated-notes",
        favorite: false,
        folderId: null,
        login: newLogin,
        fields: [],
        passwordHistory: [],
        reprompt: 0,
        key: null,
        lastKnownRevisionDate: created.revisionDate,
      },
      token
    );
    expect(res.status).toBe(200);
    const updated = await readJson(res);
    expect(updated).toMatchObject({
      id: created.id,
      type: 1,
      name: "enc-after",
      notes: "enc-updated-notes",
      favorite: false,
      reprompt: 0,
      folderId: null,
    });
    expect(updated.login).toMatchObject(newLogin);
    expect((updated.login as Record<string, unknown>).uri).toBe("https://updated.example.com");
    expect(isIsoDate(updated.revisionDate)).toBe(true);
    expect(Date.parse(updated.revisionDate as string)).toBeGreaterThan(
      Date.parse(created.revisionDate as string)
    );

    const sync = await readJson(await get("/api/sync", token));
    const fromSync = (sync.ciphers as Array<Record<string, unknown>>).find(
      (cipher) => cipher.id === created.id
    );
    expect(fromSync?.name).toBe("enc-after");
    expect(fromSync?.folderId).toBeNull();
  });

  it("POST /api/ciphers/:id 与 PUT 等价，可局部更新", async () => {
    const { token } = await newAccount("m2-cipher-post-update@example.com");
    const created = await createCipher(token, {
      type: 2,
      name: "enc-partial-before",
      secureNote: { type: 0 },
    });

    const res = await postJson(
      `/api/ciphers/${created.id}`,
      { name: "enc-partial-after" },
      authHeader(token)
    );
    expect(res.status).toBe(200);
    const updated = await readJson(res);
    expect(updated.name).toBe("enc-partial-after");
    expect(updated.secureNote).toEqual({ type: 0 });
    expect(updated.type).toBe(2);
  });

  it("lastKnownRevisionDate 落后时返回 400，非法时间按 Vaultwarden 忽略", async () => {
    const { token } = await newAccount("m2-cipher-conflict@example.com");
    const created = await createCipher(token, {
      type: 1,
      name: "enc-conflict",
      login: LOGIN_DATA,
    });
    expect(isIsoDate(created.revisionDate)).toBe(true);

    const first = await putJson(
      `/api/ciphers/${created.id}`,
      { name: "enc-conflict-v1", lastKnownRevisionDate: created.revisionDate },
      token
    );
    expect(first.status).toBe(200);

    const stale = await putJson(
      `/api/ciphers/${created.id}`,
      {
        name: "enc-conflict-v2",
        lastKnownRevisionDate: new Date(Date.parse(String(created.revisionDate)) - 5000).toISOString(),
      },
      token
    );
    expect(stale.status).toBe(400);

    const invalid = await putJson(
      `/api/ciphers/${created.id}`,
      { name: "enc-conflict-v3", lastKnownRevisionDate: "not-a-date" },
      token
    );
    expect(invalid.status).toBe(200);
  });
});

describe("ciphers 软删除 / 恢复 / 永久删除", () => {
  it("软删除后列表与 sync 不可见，重复删除幂等（B7）", async () => {
    const { token } = await newAccount("m2-cipher-soft-delete@example.com");
    const created = await createCipher(token, {
      type: 1,
      name: "enc-soft-delete",
      login: LOGIN_DATA,
    });

    const res = await postJson(
      `/api/ciphers/${created.id}/delete`,
      {},
      authHeader(token)
    );
    expect(res.status).toBe(200);
    const deleted = await readJson(res);
    expect(deleted.id).toBe(created.id);
    expect(isIsoDate(deleted.deletedDate)).toBe(true);

    expect((await get(`/api/ciphers/${created.id}`, token)).status).toBe(404);
    expect(listData(await readJson(await get("/api/ciphers", token)))).toHaveLength(0);
    const sync = await readJson(await get("/api/sync", token));
    expect(sync.ciphers).toEqual([]);

    const again = await postJson(
      `/api/ciphers/${created.id}/delete`,
      {},
      authHeader(token)
    );
    expect(again.status).toBe(200);
    expect((await readJson(again)).deletedDate).toBe(deleted.deletedDate);

    // PUT 别名同样可用。
    const createdAgain = await createCipher(token, {
      type: 2,
      name: "enc-soft-delete-put",
      secureNote: { type: 0 },
    });
    const putRes = await putJson(
      `/api/ciphers/${createdAgain.id}/delete`,
      {},
      token
    );
    expect(putRes.status).toBe(200);
  });

  it("恢复后重新可见且 DeletedDate=null（B8）", async () => {
    const { token } = await newAccount("m2-cipher-restore@example.com");
    const created = await createCipher(token, {
      type: 1,
      name: "enc-restore",
      login: LOGIN_DATA,
    });
    await postJson(`/api/ciphers/${created.id}/delete`, {}, authHeader(token));

    const res = await putJson(`/api/ciphers/${created.id}/restore`, {}, token);
    expect(res.status).toBe(200);
    const restored = await readJson(res);
    expect(restored.deletedDate).toBeNull();

    const fetched = await get(`/api/ciphers/${created.id}`, token);
    expect(fetched.status).toBe(200);
    expect(listData(await readJson(await get("/api/ciphers", token)))).toHaveLength(1);
  });

  it("永久删除后 GET 404 且 join 行清理（B9）", async () => {
    const { token } = await newAccount("m2-cipher-permanent-delete@example.com");
    const folder = await createFolder(token, "enc-delete-folder");
    const created = await createCipher(token, {
      type: 1,
      name: "enc-permanent",
      folderId: folder.id,
      login: LOGIN_DATA,
    });

    const res = await request(`/api/ciphers/${created.id}`, {
      method: "DELETE",
      headers: authHeader(token),
    });
    expect(res.status).toBe(204);
    expect((await get(`/api/ciphers/${created.id}`, token)).status).toBe(404);

    const join = await env.DB.prepare(
      "SELECT COUNT(*) AS count FROM folders_ciphers WHERE cipher_uuid = ?"
    )
      .bind(created.id)
      .first<{ count: number }>();
    expect(join?.count).toBe(0);

    // 已软删除的条目也允许永久删除。
    const trashed = await createCipher(token, {
      type: 2,
      name: "enc-permanent-trash",
      secureNote: { type: 0 },
    });
    await postJson(`/api/ciphers/${trashed.id}/delete`, {}, authHeader(token));
    const purge = await request(`/api/ciphers/${trashed.id}`, {
      method: "DELETE",
      headers: authHeader(token),
    });
    expect(purge.status).toBe(204);
    expect((await get(`/api/ciphers/${trashed.id}`, token)).status).toBe(404);
  });
});

describe("ciphers 移动与批量操作", () => {
  it("移动 cipher 到文件夹及移出文件夹（B10）", async () => {
    const { token } = await newAccount("m2-cipher-move@example.com");
    const folderA = await createFolder(token, "enc-move-a");
    const folderB = await createFolder(token, "enc-move-b");
    const created = await createCipher(token, {
      type: 1,
      name: "enc-movable",
      folderId: folderA.id,
      login: LOGIN_DATA,
    });

    const moved = await postJson(
      "/api/ciphers/move",
      { ids: [created.id], folderId: folderB.id },
      authHeader(token)
    );
    expect(moved.status).toBe(204);
    const afterMove = await readJson(await get(`/api/ciphers/${created.id}`, token));
    expect(afterMove.folderId).toBe(folderB.id);

    const movedOut = await putJson(
      "/api/ciphers/move",
      { ids: [created.id], folderId: null },
      token
    );
    expect(movedOut.status).toBe(204);
    const afterMoveOut = await readJson(await get(`/api/ciphers/${created.id}`, token));
    expect(afterMoveOut.folderId).toBeNull();
  });

  it("批量删除只影响当前用户的 cipher（B11）", async () => {
    const first = await newAccount("m2-batch-delete-a@example.com");
    const second = await newAccount("m2-batch-delete-b@example.com");

    const a1 = await createCipher(first.token, {
      type: 1,
      name: "enc-batch-a1",
      login: LOGIN_DATA,
    });
    const a2 = await createCipher(first.token, {
      type: 2,
      name: "enc-batch-a2",
      secureNote: { type: 0 },
    });
    const b1 = await createCipher(second.token, {
      type: 1,
      name: "enc-batch-b1",
      login: LOGIN_DATA,
    });

    const res = await deleteJson(
      "/api/ciphers",
      { ids: [a1.id, a2.id] },
      first.token
    );
    expect(res.status).toBe(204);
    expect(listData(await readJson(await get("/api/ciphers", first.token)))).toHaveLength(0);
    expect((await get(`/api/ciphers/${b1.id}`, second.token)).status).toBe(200);

    // POST/PUT /api/ciphers/delete 别名。
    const a3 = await createCipher(first.token, {
      type: 1,
      name: "enc-batch-a3",
      login: LOGIN_DATA,
    });
    const postAlias = await postJson(
      "/api/ciphers/delete",
      { ids: [a3.id] },
      authHeader(first.token)
    );
    expect(postAlias.status).toBe(204);
    expect((await get(`/api/ciphers/${a3.id}`, first.token)).status).toBe(404);

    const a4 = await createCipher(first.token, {
      type: 1,
      name: "enc-batch-a4",
      login: LOGIN_DATA,
    });
    const putAlias = await putJson(
      "/api/ciphers/delete",
      { ids: [a4.id] },
      first.token
    );
    expect(putAlias.status).toBe(204);
    expect((await get(`/api/ciphers/${a4.id}`, first.token)).status).toBe(404);
  });

  it("批量操作包含他人 cipher 时返回 404 且不产生半写（B11/B12）", async () => {
    const first = await newAccount("m2-batch-cross-a@example.com");
    const second = await newAccount("m2-batch-cross-b@example.com");

    const own = await createCipher(first.token, {
      type: 1,
      name: "enc-own",
      login: LOGIN_DATA,
    });
    const foreign = await createCipher(second.token, {
      type: 1,
      name: "enc-foreign",
      login: LOGIN_DATA,
    });

    const move = await postJson(
      "/api/ciphers/move",
      { ids: [own.id, foreign.id], folderId: null },
      authHeader(first.token)
    );
    expect(move.status).toBe(404);

    const remove = await postJson(
      "/api/ciphers/delete",
      { ids: [own.id, foreign.id] },
      authHeader(first.token)
    );
    expect(remove.status).toBe(404);

    expect((await get(`/api/ciphers/${own.id}`, first.token)).status).toBe(200);
    expect((await get(`/api/ciphers/${foreign.id}`, second.token)).status).toBe(200);
  });

  it("ids 超过 500 时返回 400", async () => {
    const { token } = await newAccount("m2-batch-limit@example.com");
    const ids = Array.from({ length: 501 }, (_, index) => `cipher-${index}`);
    expect(
      (await postJson("/api/ciphers/delete", { ids }, authHeader(token))).status
    ).toBe(400);
    expect(
      (
        await postJson(
          "/api/ciphers/move",
          { ids, folderId: null },
          authHeader(token)
        )
      ).status
    ).toBe(400);
  });
});

describe("ciphers 越权与校验", () => {
  it("跨用户 cipher 的读/写/删/恢复一律 404（B12）", async () => {
    const owner = await newAccount("m2-cipher-owner@example.com");
    const other = await newAccount("m2-cipher-other@example.com");
    const created = await createCipher(owner.token, {
      type: 1,
      name: "enc-private",
      login: LOGIN_DATA,
    });

    expect((await get(`/api/ciphers/${created.id}`, other.token)).status).toBe(404);
    expect(
      (
        await putJson(
          `/api/ciphers/${created.id}`,
          { name: "enc-stolen" },
          other.token
        )
      ).status
    ).toBe(404);
    expect(
      (
        await postJson(
          `/api/ciphers/${created.id}`,
          { name: "enc-stolen" },
          authHeader(other.token)
        )
      ).status
    ).toBe(404);
    expect(
      (
        await request(`/api/ciphers/${created.id}`, {
          method: "DELETE",
          headers: authHeader(other.token),
        })
      ).status
    ).toBe(404);
    expect(
      (
        await postJson(
          `/api/ciphers/${created.id}/delete`,
          {},
          authHeader(other.token)
        )
      ).status
    ).toBe(404);
    expect(
      (
        await putJson(`/api/ciphers/${created.id}/restore`, {}, other.token)
      ).status
    ).toBe(404);

    expect((await get(`/api/ciphers/${created.id}`, owner.token)).status).toBe(200);
  });

  it("非法/缺失 type 与 name 返回 400（B13）", async () => {
    const { token } = await newAccount("m2-cipher-invalid@example.com");
    for (const body of [
      { name: "enc-missing-type" },
      { type: 1 },
      { type: 0, name: "enc-type-zero" },
      { type: 1, name: "" },
      { type: 1, name: 123 },
      { type: "1", name: "enc-type-string" },
    ]) {
      const res = await postJson("/api/ciphers", body, authHeader(token));
      expect(res.status).toBe(400);
    }
  });

  it("非法 folderId 返回 400（B14）", async () => {
    const owner = await newAccount("m2-cipher-folder-owner@example.com");
    const other = await newAccount("m2-cipher-folder-other@example.com");
    const otherFolder = await createFolder(other.token, "enc-foreign-folder");
    const missingFolderId = "00000000-0000-4000-8000-000000000000";

    expect(
      (
        await postJson(
          "/api/ciphers",
          { type: 1, name: "enc-missing-folder", folderId: missingFolderId },
          authHeader(owner.token)
        )
      ).status
    ).toBe(400);
    expect(
      (
        await postJson(
          "/api/ciphers",
          { type: 1, name: "enc-foreign-folder", folderId: otherFolder.id },
          authHeader(owner.token)
        )
      ).status
    ).toBe(400);

    const created = await createCipher(owner.token, {
      type: 1,
      name: "enc-valid",
      login: LOGIN_DATA,
    });
    expect(
      (
        await putJson(
          `/api/ciphers/${created.id}`,
          { folderId: missingFolderId },
          owner.token
        )
      ).status
    ).toBe(400);
    expect(
      (
        await postJson(
          "/api/ciphers/move",
          { ids: [created.id], folderId: missingFolderId },
          authHeader(owner.token)
        )
      ).status
    ).toBe(400);
    expect(
      (
        await postJson(
          "/api/ciphers/move",
          { ids: [created.id], folderId: otherFolder.id },
          authHeader(owner.token)
        )
      ).status
    ).toBe(400);

    const stillThere = await readJson(
      await get(`/api/ciphers/${created.id}`, owner.token)
    );
    expect(stillThere.folderId).toBeNull();
  });

  it("非法 JSON 与非 null organizationId 返回 400", async () => {
    const { token } = await newAccount("m2-cipher-invalid-json@example.com");

    const malformed = await request("/api/ciphers", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: "{",
    });
    expect(malformed.status).toBe(400);

    const organization = await postJson(
      "/api/ciphers",
      {
        type: 1,
        name: "enc-org",
        organizationId: "org-123",
        login: LOGIN_DATA,
      },
      authHeader(token)
    );
    expect(organization.status).toBe(400);
  });

  it("cipher 端点未认证返回 401", async () => {
    expect((await get("/api/ciphers")).status).toBe(401);
    expect((await postJson("/api/ciphers", { type: 1, name: "enc-anon" })).status).toBe(
      401
    );
  });
});
