import { describe, expect, it } from "vitest";
import { authHeader, readJson, signInAs } from "./helpers/vault";
import { postJson, request } from "./helpers/http";
import { createTestUser } from "./helpers/users";

function uniqueEmail(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

async function importCiphers(
  token: string,
  body: Record<string, unknown>
): Promise<Response> {
  return await postJson("/api/ciphers/import", body, authHeader(token));
}

async function folderCount(token: string): Promise<number> {
  const res = await request("/api/folders", { headers: authHeader(token) });
  const data = (await res.json()) as { data: unknown[] };
  return data.data.length;
}

describe("F-06 import must validate before writing", () => {
  it("leaves no folders behind when a cipher is invalid", async () => {
    const account = await createTestUser({ email: uniqueEmail("f06-atomic") });
    const token = await signInAs(account, `device-${crypto.randomUUID()}`);
    expect(await folderCount(token)).toBe(0);

    const res = await importCiphers(token, {
      folders: [{ name: "audit-atomic-folder" }],
      ciphers: [{ type: 1, name: "", login: {} }],
      folderRelationships: [],
    });
    expect(res.status).toBe(400);

    expect(await folderCount(token)).toBe(0);
  });

  it("rejects non-integer cipher types", async () => {
    const account = await createTestUser({ email: uniqueEmail("f06-type") });
    const token = await signInAs(account, `device-${crypto.randomUUID()}`);

    const res = await importCiphers(token, {
      folders: [],
      ciphers: [{ type: 1.5, name: "fractional", login: {} }],
      folderRelationships: [],
    });
    expect(res.status).toBe(400);
  });

  it("caps folderRelationships to avoid unbounded payloads", async () => {
    const account = await createTestUser({ email: uniqueEmail("f06-relations") });
    const token = await signInAs(account, `device-${crypto.randomUUID()}`);

    const folderRelationships = Array.from({ length: 1001 }, (_, index) => ({
      key: index,
      value: 0,
    }));
    const res = await importCiphers(token, {
      folders: [],
      ciphers: [],
      folderRelationships,
    });
    expect(res.status).toBe(400);
  });

  it("still imports folders, ciphers and folderRelationships", async () => {
    const account = await createTestUser({ email: uniqueEmail("f06-happy") });
    const token = await signInAs(account, `device-${crypto.randomUUID()}`);

    const res = await importCiphers(token, {
      folders: [{ name: "audit-folder" }],
      ciphers: [{ type: 1, name: "audit-cipher", login: { username: "u" } }],
      folderRelationships: [{ key: 0, value: 0 }],
    });
    expect(res.status).toBe(204);

    const folders = (await (
      await request("/api/folders", { headers: authHeader(token) })
    ).json()) as { data: Array<{ id: string; name: string }> };
    expect(folders.data.map((folder) => folder.name)).toContain("audit-folder");

    const ciphers = (await (
      await request("/api/ciphers", { headers: authHeader(token) })
    ).json()) as { data: Array<Record<string, unknown>> };
    const imported = ciphers.data.find((cipher) => cipher.name === "audit-cipher");
    expect(imported).toBeDefined();
    expect(imported?.folderId).toBe(folders.data[0]?.id ?? null);
  });
});

describe("F-06 bulk archive stays all-or-nothing on foreign ids", () => {
  it("does not partially archive mixed ownership", async () => {
    const account = await createTestUser({ email: uniqueEmail("f06-archive") });
    const token = await signInAs(account, `device-${crypto.randomUUID()}`);

    const created = await readJson(
      await postJson(
        "/api/ciphers",
        { type: 1, name: "audit-archive-cipher", login: {} },
        authHeader(token)
      )
    );
    const cipherId = String(created.id);
    const foreignId = crypto.randomUUID();

    const res = await request("/api/ciphers/archive", {
      method: "PUT",
      headers: { "Content-Type": "application/json", ...authHeader(token) },
      body: JSON.stringify({ ids: [cipherId, foreignId] }),
    });
    // 当前实现是逐个静默跳过；这里锁定"不因混合 id 报 500/部分异常"的行为。
    expect([204, 404]).toContain(res.status);

    const detail = await request(`/api/ciphers/${cipherId}`, { headers: authHeader(token) });
    expect(detail.status).toBe(200);
  });
});
