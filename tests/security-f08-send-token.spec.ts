import { env, SELF } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { postJson, putJson, request } from "./helpers/http";
import { createTestUser } from "./helpers/users";
import { authHeader, readJson, signInAs } from "./helpers/vault";

const HOUR_MS = 60 * 60 * 1000;
const PAYLOAD = new TextEncoder().encode("hello");

function uniqueEmail(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}@example.com`;
}

function deletionDate(): string {
  return new Date(Date.now() + HOUR_MS).toISOString();
}

interface FileSendFixture {
  token: string;
  sendId: string;
  fileId: string;
  accessId: string;
  downloadUrl: string;
}

async function createFileSendFixture(
  emailPrefix: string,
  overrides: Record<string, unknown> = {}
): Promise<FileSendFixture> {
  const account = await createTestUser({ email: uniqueEmail(emailPrefix) });
  const token = await signInAs(account, `device-${crypto.randomUUID()}`);

  const created = await readJson(
    await postJson(
      "/api/sends/file/v2",
      {
        type: 1,
        authType: 2,
        key: "enc-send-key",
        name: "enc-send-name",
        file: { fileName: "enc-send-file.bin" },
        fileLength: PAYLOAD.byteLength,
        maxAccessCount: null,
        expirationDate: null,
        deletionDate: deletionDate(),
        disabled: false,
        hideEmail: true,
        ...overrides,
      },
      authHeader(token)
    )
  );

  const sendResponse = created.sendResponse as Record<string, unknown>;
  const file = sendResponse.file as Record<string, unknown>;
  const sendId = String(sendResponse.id);
  const fileId = String(file.id);
  const accessId = String(sendResponse.accessId);

  const form = new FormData();
  form.set("data", new File([PAYLOAD], "enc-send-file.bin"));
  const upload = await request(`/api/sends/${sendId}/file/${fileId}`, {
    method: "POST",
    headers: authHeader(token),
    body: form,
  });
  expect(upload.status).toBe(200);

  const access = await readJson(
    await postJson(`/api/sends/access/file/${fileId}`, { accessId })
  );
  const downloadUrl = String(access.url);

  const download = await SELF.fetch(downloadUrl);
  expect(download.status).toBe(200);
  expect(await download.text()).toBe("hello");

  return { token, sendId, fileId, accessId, downloadUrl };
}

function updateBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    type: 1,
    authType: 2,
    key: "enc-send-key",
    name: "enc-send-name",
    fileLength: PAYLOAD.byteLength,
    maxAccessCount: null,
    expirationDate: null,
    deletionDate: deletionDate(),
    disabled: false,
    hideEmail: true,
    ...overrides,
  };
}

describe("F-08 revoked send must stop serving already-issued tokens", () => {
  it("rejects the previously issued download token after the send is disabled", async () => {
    const fixture = await createFileSendFixture("f08-disabled");

    const disabled = await putJson(
      `/api/sends/${fixture.sendId}`,
      updateBody({ disabled: true }),
      fixture.token
    );
    expect(disabled.status).toBe(200);

    // 控制组：新的匿名访问必须失败。
    const freshAccess = await postJson(`/api/sends/access/file/${fixture.fileId}`, {
      accessId: fixture.accessId,
    });
    expect(freshAccess.status).toBe(404);

    // 回归点：已签发的 120s 下载令牌也必须失效。
    const staleDownload = await SELF.fetch(fixture.downloadUrl);
    expect(staleDownload.status).toBe(404);
  });

  it("rejects the previously issued download token after the send expires", async () => {
    const fixture = await createFileSendFixture("f08-expired");

    await env.DB.prepare("UPDATE sends SET expiration_date = ? WHERE uuid = ?")
      .bind(new Date(Date.now() - 60_000).toISOString(), fixture.sendId)
      .run();

    const staleDownload = await SELF.fetch(fixture.downloadUrl);
    expect(staleDownload.status).toBe(404);
  });

  it("keeps serving a token that was issued for the final allowed access", async () => {
    // maxAccessCount 在签发时扣减；已签发的令牌不应因计数到顶而立刻失效，
    // 否则第一次下载就会 404。这里防止把 F-08 修过头。
    const fixture = await createFileSendFixture("f08-limit", { maxAccessCount: 1 });

    const secondAccess = await postJson(`/api/sends/access/file/${fixture.fileId}`, {
      accessId: fixture.accessId,
    });
    expect(secondAccess.status).toBe(404);

    const stillValid = await SELF.fetch(fixture.downloadUrl);
    expect(stillValid.status).toBe(200);
    expect(await stillValid.text()).toBe("hello");
  });
});
