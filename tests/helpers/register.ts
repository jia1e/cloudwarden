import { postJson } from "./http";

export async function requestVerificationToken(
  email: string,
  name = "Test User",
  headers: Record<string, string> = {}
): Promise<string> {
  const res = await postJson(
    "/identity/accounts/register/send-verification-email",
    { email, name },
    { Accept: "application/json", ...headers }
  );
  if (res.status !== 200) {
    throw new Error(`verification token request failed: ${res.status} ${await res.text()}`);
  }
  const token = await res.json();
  if (typeof token !== "string" || token.length === 0) {
    throw new Error("verification token response was not a JSON string");
  }
  return token;
}

/**
 * 按 Vaultwarden 的两段注册流程创建用户：
 * send-verification-email -> register/finish。
 */
export async function registerViaFinish(
  body: Record<string, unknown>,
  options: {
    headers?: Record<string, string>;
    sendHeaders?: Record<string, string>;
  } = {}
): Promise<Response> {
  const email = String(body.email);
  const name = typeof body.name === "string" ? body.name : "Test User";
  const token =
    typeof body.emailVerificationToken === "string"
      ? body.emailVerificationToken
      : await requestVerificationToken(email, name.slice(0, 50), options.sendHeaders);
  return await postJson(
    "/identity/accounts/register/finish",
    { ...body, emailVerificationToken: token },
    options.headers
  );
}
